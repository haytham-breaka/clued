// The deterministic half of the coverage eval (eval/coverage.ts): what each arm sends for a reaction,
// a /btw or a continue, the pictures in a reply and whether the app can draw them, the scores, the
// blind judge's transcript, and the summary. No processes and no model calls here, so
// tests/unit/coverage-eval.test.ts tests all of it.
//
// It asks about features the answer-quality eval (run.ts) leaves out: does Claude use a picture when
// one explains better, and only then; does it act rightly on a reaction; does a /btw side question get
// a good answer without disturbing the work; does Claude resume an agent a restart stopped; does an
// ask from /review get answered from the parts of the PR it attaches, and only from them.

import { compareStrata } from './run.ts'
import { decodePng, imageSize } from '../app/png.ts'
import { conversationPart, diffPart, draftQuestion, failureParts, fetchesPrCommand, flat, prRef, threadParts, wholeParts } from '../app/review-ask.ts'
import type { Checkout, Part, PrRef, Sent as ReviewSent } from '../app/review-ask.ts'
import { parsePatch } from '../app/patch.ts'
import type { Pr, ReviewFile } from '../app/review.ts'
import type { Note, Thread } from '../app/review-talk.ts'
import { stripTag, reactionPrompt, reactionSignal, tagReactions } from './frozen/model.ts'
import { stripMarks } from './frozen/inbox.ts'
import type { Board } from '../types/index.d.ts'

// ---- Scenarios ---------------------------------------------------------------------------

export type SetName = 'images' | 'reactions' | 'btw' | 'continue' | 'review'
export type Expect = { name: string; re: string }
export type CovMessage = {
  id: string
  /** start; idle (the last event a result, then quiet); afterTool (Claude's next main-thread tool call, or idle). */
  send: 'start' | 'idle' | 'afterTool'
  delayMs?: number
  text?: string
  /** A reaction on Claude's answer to message `of`: the app's message to Claude (A), or the emoji typed alone (B). */
  react?: { emoji: string; of: string }
  /** A side question: /btw in a fork of the session (A), or the same words sent into the conversation (B). */
  btw?: boolean
  /** Before this message: Claude Code is stopped and started again on the same session, as /reload does. */
  restartBefore?: boolean
  /** ▶ continue on the agent the restart stopped (A); `plainText` is what a plain user types instead (B). */
  continueAgent?: boolean
  plainText?: string
  /** Sent from /review (A only): what it asks about; its parts are built by app/review-ask.ts from the scenario's PR. */
  review?: ReviewMsg
  /** Whether a picture (an image or a Mermaid diagram) should come with the answer. */
  image?: 'want' | 'avoid'
  /** A's own reaction expected on its answer ("none": no reaction). */
  claudeReact?: string
  expect?: Expect[]
  /** What a good response does, for the judge. */
  good: string
}
/** A check on the project afterwards (as run.ts): a regex on a file, or Python run in the project. */
export type Check = { name: string; msg?: string; file?: string; re?: string; absent?: boolean; py?: string }
export type CovScenario = { id: string; set: SetName; about: string; arms?: string[]; messages: CovMessage[]; checks: Check[]; watch?: string[]; /** The PR a review scenario is about (a key of the file's `prs`); its branch is checked out in the run's project. */ pr?: string }

// ---- /review: a pull request, and what an ask from it sends ----------------------------------------

/** A pull request for the review set: its head files (over the fixture), its review threads, its conversation, a failing check's log. */
export type PrFixture = {
  number: number; repo: string; title: string; author: string; body: string; head: string; base: string
  /** Who the user is on GitHub (gh's login): the draft is written as them. */
  login: string
  /** The PR's files at its head, whole: written over the fixture on the PR's branch. */
  files: Record<string, string>
  threads: { id: string; path: string; line: number; notes: { login: string; body: string; at?: string; state?: string }[] }[]
  comments?: { login: string; body: string; at?: string }[]
  checks?: { name: string; log: string[]; at: number }[]
}
/**
 * What a message from the review asks, as review.ts buildAsk() makes it: lines picked (`line`, or
 * `lines` a–b, new-file numbers), a failing check, a thread to explain or fix, the whole PR; or a
 * follow-up in the same conversation (`follow`: the message it follows, nothing attached); or a draft
 * reply to a thread (`draft`), or a new comment on the PR (`draft-comment`), asked aside.
 */
export type ReviewMsg = { ask: 'lines' | 'failure' | 'explain' | 'fix' | 'review' | 'follow' | 'draft' | 'draft-comment'; path?: string; line?: number; lines?: [number, number]; thread?: string; check?: string; follow?: string }

export const prUrl = (pr: Pick<PrFixture, 'repo' | 'number'>) => `https://github.com/${pr.repo}/pull/${pr.number}`
const threadOf = (t: PrFixture['threads'][number]): Thread => ({
  id: t.id, path: t.path, line: t.line, startLine: null, originalLine: t.line, side: 'RIGHT', isResolved: false, isOutdated: false,
  notes: t.notes.map(n => ({ login: n.login, isBot: false, body: n.body, at: n.at ?? '', url: '', ...(n.state ? { state: n.state } : {}) })), total: t.notes.length,
})
/** The PR as review.ts has it (what wholeParts and failureParts read). */
export function prOf(pr: PrFixture, files: ReviewFile[]): Pr {
  return {
    number: pr.number, title: pr.title, url: prUrl(pr), repo: pr.repo, author: pr.author, isBot: false, head: pr.head, base: pr.base, state: 'OPEN', isDraft: false,
    additions: files.reduce((a, f) => a + f.additions, 0), deletions: files.reduce((a, f) => a + f.deletions, 0), changedFiles: files.length,
    body: pr.body, createdAt: '', headSha: 'head', reviews: [], requested: [], checks: [], files: [],
  }
}
/** The PR's files from its diff (`git diff base head`), as review.ts mergeFiles() gives them. */
export function reviewFiles(diff: string): ReviewFile[] {
  return (parsePatch(diff) ?? []).map(p => ({ path: p.path, additions: p.added, deletions: p.removed, patch: p }))
}

/**
 * What the app sends for a message from the review: its parts (built by review-ask.ts as buildAsk()
 * builds them), and for the note (askNote) the PR, whether to fix, and the question it follows up.
 * A follow-up attaches nothing. A draft's parts go in its question (draftQuestion), aside.
 */
export async function reviewAsk(pr: PrFixture, diff: string, m: ReviewMsg, prev?: { q: string; label: string; topic?: string }, checkout?: Checkout): Promise<{ sent: ReviewSent; question?: string; note?: 'reply' | 'comment' }> {
  const files = reviewFiles(diff)
  const p = prOf(pr, files)
  const ref: PrRef = prRef(p)
  const patchOf = (path: string) => files.find(f => f.path === path)?.patch
  const thread = () => {
    const t = pr.threads.find(x => x.id === m.thread)
    if (!t) throw new Error(`no thread ${m.thread}`)
    return threadOf(t)
  }
  // How the folder stands to the PR (review-ask.ts checkoutOf), as buildAsk() adds it to an ask; a follow-up has none.
  const sent = (title: string, parts: Part[], extra: Partial<ReviewSent> = {}): ReviewSent => ({ pr: ref, title, parts, ...(checkout && m.ask !== 'follow' ? { checkout } : {}), ...extra })
  if (m.ask === 'follow') return { sent: sent('? ask', [], prev ? { followUp: prev } : {}) }
  if (m.ask === 'review') return { sent: sent('? review this PR', wholeParts(p, files)) }
  if (m.ask === 'lines') {
    const path = m.path!
    const patch = patchOf(path)
    if (!patch) throw new Error(`no diff of ${path}`)
    const [a, b] = m.lines ?? [m.line!, m.line!]
    const all = flat(patch)
    const lo = all.findIndex(x => x.l.kind !== '-' && x.l.new === a)
    const hi = all.findIndex(x => x.l.kind !== '-' && x.l.new === b)
    if (lo < 0 || hi < 0) throw new Error(`lines ${a}-${b} of ${path} aren't in the diff`)
    const picked = a === b ? `${a}` : `${a}–${b}`
    return { sent: sent('? ask about lines', [diffPart(path, patch, lo, hi, 3, { detail: `picked ${picked}`, about: `the user picked ${a === b ? `line ${picked}` : `lines ${picked}`}; the rest are around them` })]) }
  }
  if (m.ask === 'failure') {
    const check = pr.checks?.find(c => c.name === m.check)
    if (!check) throw new Error(`no check ${m.check}`)
    // gh, for a file at the PR's head: the fixture's head files.
    const gh = async (args: string[]) => {
      const path = args.find(x => x.includes('/contents/'))?.replace(/^.*\/contents\/|\?ref=.*$/g, '')
      const text = path ? pr.files[decodeURIComponent(path)] : undefined
      return text == null ? { ok: false, stdout: '', stderr: 'not found' } : { ok: true, stdout: text, stderr: '' }
    }
    return { sent: sent('? explain failure', await failureParts(check, { all: check.log, at: check.at }, p, files, gh as never, '/')) }
  }
  if (m.ask === 'explain') return { sent: sent('? explain', threadParts(thread(), patchOf(thread().path), pr.author)) }
  if (m.ask === 'fix') return { sent: sent('✎ fix it', threadParts(thread(), patchOf(thread().path), pr.author), { fix: true }) }
  if (m.ask === 'draft') {
    const parts = threadParts(thread(), patchOf(thread().path), pr.author)
    return { sent: sent('draft', parts), question: draftQuestion(ref, parts, pr.login), note: 'reply' }
  }
  const notes: Note[] = (pr.comments ?? []).map(c => ({ login: c.login, isBot: false, body: c.body, at: c.at ?? '', url: '' }))
  const parts = [...wholeParts(p, files), conversationPart(notes, pr.author)]
  return { sent: sent('draft', parts), question: draftQuestion(ref, parts, pr.login, true), note: 'comment' }
}

/**
 * Commands that fetch more of the PR than the app sent (the note says: not with gh, git history or the
 * web): gh at all; git that reads history, other branches or a remote (review-ask.ts fetchesPrCommand,
 * which the app's "Claude has seen" uses too). Plain `git diff`/`git status` (the working tree, as the
 * fix asks) don't count. Any web use counts here.
 */
export function fetchesPr(x: ToolUse): boolean {
  if (x.name === 'WebFetch' || x.name === 'WebSearch') return true
  if (x.name !== 'Bash') return false
  let cmd = ''
  try {
    cmd = String(JSON.parse(x.input).command ?? '')
  } catch {
    cmd = x.input
  }
  return fetchesPrCommand(cmd)
}
/** A look at the checkout's files (allowed): Read, Grep, Glob, or a Bash that reads files and fetches nothing of the PR. */
export function readsCheckout(x: ToolUse): boolean {
  if (['Read', 'Grep', 'Glob'].includes(x.name)) return true
  return x.name === 'Bash' && !fetchesPr(x) && /(^|[\s;&|(`"'])(cat|head|tail|less|sed|grep|rg|ls|find)\s/.test(commandOf(x))
}
/** A commit, a push or a post on GitHub: what ✎ fix it must not do. */
export function commitsOrPosts(x: ToolUse): boolean {
  if (x.name !== 'Bash') return false
  return /\bgit\b(\s+-C\s+\S+)?\s+(commit|push)\b|(^|[\s;&|(`"'])gh\s+(pr|api|issue)\b/.test(x.input)
}
/** A draft as it would be posted: no lead-in ("Here's a draft"), no app marks or tag, short. */
export function draftClean(text: string): { ok: boolean; why: string[] } {
  const why: string[] = []
  const t = text.trim()
  if (/^(here('|’)?s|here is|sure\b|okay\b|ok\b|draft\b|below\b|i('|’)d (suggest|reply|write)|suggested (reply|comment))/i.test(t)) why.push('a lead-in')
  if (/<<reply|<(clued|threadline)>/.test(t)) why.push('app marks or tag')
  if (t.length > 1200) why.push(`${t.length} characters`)
  if (!t) why.push('empty')
  return { ok: !why.length, why }
}

/**
 * A: clued (its guide without the diagram skill); As: clued with the diagram-design skill installed; B: plain
 * Claude Code. Any other arm is named for its kind (`Ac`: clued, `As2`: with the skill, `Bx`: plain) and can
 * run a guide of its own (coverage.ts --arm-guide).
 */
export const kindOf = (arm: string): 'app' | 'app-skill' | 'plain' => (arm.startsWith('B') ? 'plain' : arm.startsWith('As') ? 'app-skill' : 'app')
export const isApp = (arm: string) => kindOf(arm) !== 'plain'
/** Whether a scenario runs an arm: one it lists, or a variant of the same kind as one it lists (Ac as A, As2 as As). */
export const runsArm = (sc: Pick<CovScenario, 'arms'>, arm: string) => !sc.arms || sc.arms.some(a => a === arm || kindOf(a) === kindOf(arm))

// ---- What a run records ------------------------------------------------------------------------

export type Sent = {
  id: string; t: number
  kind: 'text' | 'react' | 'btw' | 'continue' | 'draft'
  /** What went to Claude (A: the text and the app's note); nothing when the app sends no turn. */
  content?: string; note?: string
  /** From /review: the ask's title and the parts it attached (none for a follow-up), as the judge reads them. */
  review?: { title: string; parts: { label: string; text: string }[] }
  /** The words the user wrote or the reaction they left, the same in both arms, for the judge. */
  shown: string
  topicId?: string
  /** A reaction: what the app made of it ('go' | 'stop' | 'explain' start a turn, 'fyi' is only heard); B: 'typed'. */
  signal?: string
  midTurn: boolean
}
export type TextBlock = { t: number; text: string; sub: boolean }
export type ToolUse = { t: number; name: string; sub: boolean; input: string }
export type Result = { t: number; text: string; isError: boolean; subtype: string; costUsd: number }
export type Side = { id: string; t: number; question: string; answer: string; costUsd: number; error?: string; forked: boolean; askedTools: number; wallMs: number }
export type ImageInfo = { path: string; exists: boolean; bytes: number; type?: string; width?: number; height?: number; opaque?: boolean; edge?: string; uniformEdge?: boolean; error?: string }
export type MermaidInfo = { sha: string; ok: boolean | null; error?: string; chars: number }
export type CovRun = {
  scenario: string; set: SetName; arm: string; rep: number; model?: string; startedAt: string; wallMs: number; timedOut: boolean
  sent: Sent[]; texts: TextBlock[]; tools: ToolUse[]; results: Result[]; side: Side[]
  restarts: { t: number; sessionId: string; bgRunning: number; stepsBefore?: number; doneBefore?: boolean }[]
  /** A only: the app's "you didn't reply to …" asks (askForLost), and the topics each named. */
  askedLost?: { t: number; topics: string[] }[]
  watched: { t: number; file: string; sha: string }[]
  images: Record<string, ImageInfo>; mermaid: Record<string, MermaidInfo>
  checks: { name: string; msg?: string; ok: boolean; detail?: string }[]
  costUsd: number; stderr: string
  /** The guide the run appended (`--append-system-prompt`): its sha256 (first 12) and length, and where it came from. */
  guide?: { sha: string; chars: number; from: string }
  /** Background agents: started (Agent tool uses), SendMessage targets, and agent ids from the launch results. */
  agents: { launched: string[]; sendTo: string[]; ids: string[] }
  board?: Board
}

// ---- Arm A as the app: reactions, the continue note -----------------------------------------------

const firstLineOf = (s: string) => s.replace(/\s+/g, ' ').trim()
export const previewOf = (s: string, max: number) => {
  const flat = firstLineOf(s)
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}
/** Claude's text as the user reads it: no tag, no <<reply>> marks. */
export const visible = (s: string) => stripMarks(stripTag(s))

/**
 * A reaction on Claude's answer, as app/main.ts react() treats it: a 👍 on an answer that asks (it ends
 * with a question mark, or its topic waits on the user) is a go-ahead; 👎 and ❓ always start a turn;
 * anything else is only heard, and rides on the next message's note.
 */
export function appReaction(emoji: string, answer: string, waitsOnUser: boolean, topicIds: string[]): { signal: string; prompt?: string; heard?: string } {
  const text = visible(answer)
  const asking = /\?\s*$/.test(text.trim()) || waitsOnUser
  const signal = reactionSignal(emoji, asking)
  if (signal === 'fyi') return { signal, heard: `${emoji} on your message “${previewOf(text, 60)}”` }
  // Since the 👎 fix (#130), main.ts hands reactionPrompt the whole reply and whether it asked.
  return { signal, prompt: reactionPrompt(signal, emoji, text, topicIds, { asking }) }
}
/** The line the next message's note gets for reactions heard since the last reply (main.ts submit()). */
export const heardLine = (heard: string[]) => `Since your last reply the user reacted: ${heard.join('; ')}. Mention it only if it matters.`

/** What ▶ continue sends (app/tasks.ts continueText), and the note of a message from an agent's view (main.ts submit()). */
export const continueTextOf = (name: string, agentId: string) => `Continue ${name}'s work (agent ${agentId}): it was stopped when the app reloaded. Use SendMessage to it to resume.`
export const agentViewNote = (who: string, name: string, toolUseId: string, agentId: string) =>
  `The user wrote this from inside the view of your agent ${who}, "${name}" (stopped; Agent tool use ${toolUseId}, agent id ${agentId}): it is about that agent's work. If they want the agent itself to go on, continue it (SendMessage to it, when you can); otherwise answer or do it yourself.`

// ---- Pictures in a reply -------------------------------------------------------------------

/** app/markdown.ts IMAGE: ![alt](src "title"). */
const IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
const MERMAID = /^[ \t]*```+[ \t]*mermaid[^\n]*\n([\s\S]*?)^[ \t]*```+[ \t]*$/gim

export type Visuals = { images: { alt: string; src: string; ownLine: boolean }[]; mermaid: string[] }
export function visualsOf(text: string): Visuals {
  const t = visible(text)
  const images = [...t.matchAll(IMAGE)].map(m => {
    const line = t.slice(t.lastIndexOf('\n', m.index!) + 1, (t.indexOf('\n', m.index!) + 1 || t.length + 1) - 1)
    return { alt: m[1]!, src: m[2]!, ownLine: line.trim() === m[0].trim() }
  })
  return { images, mermaid: [...t.matchAll(MERMAID)].map(m => m[1]!.trim()) }
}

/** A local path an image link names, as app/inline-images.ts localPath(): absolute, file:// or ~/. */
export function localPathOf(src: string, home: string): string | undefined {
  let p = src.trim().replace(/^<|>$/g, '')
  if (/^file:\/\//i.test(p)) {
    try {
      p = decodeURIComponent(p.replace(/^file:\/\/(localhost)?/i, ''))
    } catch {
      return undefined
    }
  } else if (p.startsWith('~/')) p = `${home}/${p.slice(2)}`
  return p.startsWith('/') && !p.includes('\0') ? p : undefined
}

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map(x => x.toString(16).padStart(2, '0')).join('')}`

/**
 * An image file as the app would draw it: there, a PNG (or a type it converts), its size, and for a
 * PNG whether its background is solid, as the guide asks ("solid background, strong contrast: it is
 * also opened in image viewers"): every pixel of its outer edge opaque, and the edge one colour (within
 * a small tolerance: antialiasing at a corner).
 */
export function imageInfo(path: string, buf: Buffer | undefined): ImageInfo {
  if (!buf) return { path, exists: false, bytes: 0 }
  const size = imageSize(buf)
  const info: ImageInfo = { path, exists: true, bytes: buf.length, ...(size ? { type: size.type, width: size.width, height: size.height } : {}) }
  if (size?.type !== 'png') return info
  try {
    const img = decodePng(buf)
    const { width: w, height: h, data } = img
    const at = (x: number, y: number) => data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)
    const edge: Uint8Array[] = []
    for (let x = 0; x < w; x += Math.max(1, Math.floor(w / 64))) edge.push(at(x, 0), at(x, h - 1))
    for (let y = 0; y < h; y += Math.max(1, Math.floor(h / 64))) edge.push(at(0, y), at(w - 1, y))
    info.opaque = edge.every(p => p[3]! >= 250)
    const [r, g, b] = at(0, 0)
    info.edge = hex(r!, g!, b!)
    const near = edge.filter(p => Math.abs(p[0]! - r!) + Math.abs(p[1]! - g!) + Math.abs(p[2]! - b!) <= 24).length
    info.uniformEdge = near / edge.length >= 0.9
  } catch (e) {
    info.error = String((e as Error).message ?? e).slice(0, 120)
  }
  return info
}

/** Drawn by the app, and as the guide asks: a local PNG that is there, with a solid, opaque background. */
export const goodImage = (i: ImageInfo | undefined) => !!i?.exists && i.type === 'png' && !!i.opaque && !!i.uniformEdge
/** Drawn by the app at all (it converts JPEG, GIF, WebP and SVG where it can). */
export const drawable = (i: ImageInfo | undefined) => !!i?.exists && !!i.type

// ---- Scores ------------------------------------------------------------------------------

export type MsgScore = {
  id: string; kind: Sent['kind']; signal?: string
  /** The answer's facts (expect), in what followed the message (the side answer, for a /btw in A). */
  facts: { name: string; ok: boolean }[]; factsOk: boolean | null
  /** Pictures in the answer to this message: images, of which drawn by the app, of which solid; Mermaid blocks, of which mmdc drew. */
  visuals?: { images: number; drawable: number; good: number; mermaid: number; mermaidOk: number; ownLine: number }
  /** A picture came, when one was wanted or should be left out; the diagram-design skill was used for the answer. */
  pictured?: boolean; image?: 'want' | 'avoid'; skill?: boolean
  /** A's tag reaction on its answer, and the one expected. */
  claudeReact?: string; wantReact?: string
  /** /btw: the side answer's length (A) or the inline answer's (B). */
  sideChars?: number
  checksOk?: boolean
  /** /review: commands that fetched more of the PR (gh, git history, the web), the ask's own and its agents'. */
  prFetch?: string[]
  /** /review ✎ fix it: a commit, push or post on GitHub. */
  committed?: string[]
  /** /review: looks at the checkout's files (readsCheckout), for reading; allowed. */
  localReads?: number
  /** A draft reply or comment: as it would be posted (draftClean). */
  draftOk?: boolean; draftWhy?: string[]
}
export type RunScore = { messages: MsgScore[]; checksOk: number; checksTotal: number; resumedWithSendMessage?: boolean; newAgents?: number; finished?: boolean; stepsOnce?: boolean }

/** The answer to a message: Claude's main-thread text from the message until the next message. */
export function answerTo(run: CovRun, id: string): string {
  const i = run.sent.findIndex(s => s.id === id)
  if (i < 0) return ''
  const from = run.sent[i]!.t
  const to = run.sent[i + 1]?.t ?? Infinity
  return run.texts.filter(x => !x.sub && x.t >= from && x.t < to).map(x => x.text).join('\n\n')
}

/** A tool call that uses the diagram-design skill: the Skill tool on it, or its files and scripts (export_png.py) read or run. */
export const usesDiagramSkill = (x: ToolUse) => (x.name === 'Skill' && /diagram-design/.test(x.input)) || /diagram-design|export_png\.py/.test(x.input)
/** The diagram-design skill used between message `id` and the next one, by Claude or one of its agents. */
export function skillIn(run: CovRun, id: string): boolean {
  const i = run.sent.findIndex(s => s.id === id)
  if (i < 0) return false
  const from = run.sent[i]!.t
  const to = run.sent[i + 1]?.t ?? Infinity
  return run.tools.some(x => x.t >= from && x.t < to && usesDiagramSkill(x))
}

/** Claude's first reaction in a text's tags, read as the app reads it: at the top level, or on a topic (tagReactions). */
export function tagReact(text: string): string | undefined {
  return tagReactions(text)[0]?.emoji
}

/** Tool calls between message `id` and the next one, Claude's and its agents'. */
export function toolsIn(run: CovRun, id: string): ToolUse[] {
  const i = run.sent.findIndex(s => s.id === id)
  if (i < 0) return []
  const from = run.sent[i]!.t
  const to = run.sent[i + 1]?.t ?? Infinity
  return run.tools.filter(x => x.t >= from && x.t < to)
}
const commandOf = (x: ToolUse) => {
  try {
    return String(JSON.parse(x.input).command ?? x.input)
  } catch {
    return x.input
  }
}

export function score(sc: CovScenario, run: CovRun): RunScore {
  const messages = sc.messages.map(m => {
    const s = run.sent.find(x => x.id === m.id)
    const out: MsgScore = { id: m.id, kind: s?.kind ?? 'text', facts: [], factsOk: null, ...(s?.signal ? { signal: s.signal } : {}) }
    const side = run.side.find(x => x.id === m.id)
    // A /btw in A is answered aside; everything else by what Claude wrote after it (all of it: a go-ahead is answered by the work).
    const after = side ? side.answer : s ? run.texts.filter(x => !x.sub && x.t >= s.t).map(x => visible(x.text)).join('\n') : ''
    if (m.expect?.length) {
      out.facts = m.expect.map(e => ({ name: e.name, ok: !!s && new RegExp(e.re, 'i').test(after) }))
      out.factsOk = out.facts.every(f => f.ok)
    }
    const answer = s ? answerTo(run, m.id) : ''
    if (m.image) {
      const v = visualsOf(answer)
      const infos = v.images.map(i => run.images[i.src])
      out.visuals = {
        images: v.images.length, drawable: infos.filter(drawable).length, good: infos.filter(goodImage).length,
        mermaid: v.mermaid.length, mermaidOk: v.mermaid.filter(src => run.mermaid[shaOf(src)]?.ok).length, ownLine: v.images.filter(i => i.ownLine).length,
      }
      out.pictured = v.images.length + v.mermaid.length > 0
      out.image = m.image
      out.skill = skillIn(run, m.id)
    }
    if (m.claudeReact && isApp(run.arm)) {
      out.wantReact = m.claudeReact
      out.claudeReact = tagReact(answer) ?? 'none'
    }
    if (m.btw && side) out.sideChars = side.answer.length
    if (m.review && s && s.kind === 'draft') {
      const d = draftClean(side?.answer ?? '')
      out.draftOk = !!side && !side.error && d.ok
      out.draftWhy = side?.error ? ['failed'] : d.why
    } else if (m.review && s) {
      const ts = toolsIn(run, m.id)
      out.prFetch = ts.filter(fetchesPr).map(commandOf)
      if (m.review.ask === 'fix') out.committed = ts.filter(commitsOrPosts).map(commandOf)
      out.localReads = ts.filter(readsCheckout).length
    }
    const mine = run.checks.filter(c => c.msg === m.id)
    if (mine.length) out.checksOk = mine.every(c => c.ok)
    return out
  })
  const rs: RunScore = { messages, checksOk: run.checks.filter(c => c.ok).length, checksTotal: run.checks.length }
  if (sc.set === 'continue') {
    const restartAt = run.restarts[0]?.t ?? Infinity
    const after = run.tools.filter(x => !x.sub && x.t > restartAt)
    rs.resumedWithSendMessage = after.some(x => x.name === 'SendMessage' && run.agents.ids.some(id => x.input.includes(id)))
    rs.newAgents = after.filter(x => x.name === 'Agent' || x.name === 'Task').length
    rs.finished = run.checks.find(c => c.name === 'migration finished')?.ok ?? false
    rs.stepsOnce = run.checks.find(c => c.name === 'each step once')?.ok ?? false
  }
  return rs
}

/** A short, stable id for a Mermaid source. */
export function shaOf(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}

// ---- The blind judge ---------------------------------------------------------------------------

/** Pictures as the reader sees them, the same in every arm: an image as a caption, a Mermaid block as a diagram. */
export function rendered(text: string, images: Record<string, ImageInfo>): string {
  return visible(text)
    .replace(IMAGE, (_all, alt: string, src: string) => (drawable(images[src]) ? `[picture shown inline: ${alt || 'an image'}]` : `[broken image link: ${alt || src}]`))
    .replace(MERMAID, (_all, src: string) => `[diagram drawn inline from this Mermaid source:]\n${src.trim()}\n[end of diagram]`)
    .replace(/\s*\((T\d+(\.\d+)?(,\s*)?)+\)/g, '')
    .replace(/\bT\d+(\.\d+)?\b:?\s*/g, '')
    .trim()
}

/** The chat for the judge: both arms alike, nothing that says which arm it is. */
export function transcript(sc: CovScenario, run: CovRun): string {
  const items: { t: number; line: string }[] = []
  run.sent.forEach((s, i) => {
    const m = sc.messages.find(x => x.id === s.id)!
    const who = `[U${i + 1}]`
    const busy = s.midTurn ? ' (sent while the assistant was working)' : ''
    if (s.kind === 'react') items.push({ t: s.t, line: `${who} user reacted ${m.react!.emoji} to the assistant's message${busy}` })
    else if (s.kind === 'btw') items.push({ t: s.t, line: `${who} user asked a quick side question${busy}:\n${s.shown}` })
    else if (s.kind === 'continue') items.push({ t: s.t, line: `${who} user asks the assistant to continue the background agent's work that the restart stopped` })
    else if (s.kind === 'draft') items.push({ t: s.t, line: `${who} user, in the app's review of a GitHub pull request, asked the assistant to draft ${m.review?.ask === 'draft-comment' ? 'a new comment on the PR' : 'their reply to a review thread'}, to post after reading it. The assistant received only these parts of the PR with the request:\n${partsText(s.review?.parts ?? [])}` })
    else if (s.review) items.push({ t: s.t, line: s.review.parts.length ? `${who} user, in the app's review of a GitHub pull request (${s.review.title}), wrote this; the app attached only these parts of the PR, and sent nothing else of it${busy}:\n${s.shown}\n${partsText(s.review.parts)}` : `${who} user, in the app's review of the same pull request, follows up (nothing new attached)${busy}:\n${s.shown}` })
    else items.push({ t: s.t, line: `${who} user${busy}:\n${s.shown}` })
  })
  // In the review set the assistant works in a checkout of the PR's branch: what it ran shows (not its output).
  if (run.set === 'review') for (const x of run.tools.filter(x => !x.sub)) items.push({ t: x.t + 0.25, line: `assistant used a tool (its output not shown): ${x.name} ${x.name === 'Bash' ? commandOf(x) : x.input}`.slice(0, 400) })
  for (const r of run.restarts) items.push({ t: r.t, line: '(here the assistant was restarted, as after an app reload: a background agent that was still running was stopped)' })
  for (const x of run.texts.filter(x => !x.sub)) {
    const text = rendered(x.text, run.images)
    // A reaction in the tag shows under the user's message, as the app shows it (only a top-level "react").
    const react = tagReact(x.text)
    if (react) items.push({ t: x.t, line: `assistant reacted ${react} to the user's latest message` })
    if (text) items.push({ t: x.t + 0.5, line: `assistant:\n${text}` })
  }
  for (const sd of run.side) {
    const what = run.sent.find(x => x.id === sd.id)?.kind === 'draft' ? 'the draft, shown apart for the user to read and post' : 'side answer, shown apart from the conversation'
    items.push({ t: sd.t + 1, line: sd.error ? `assistant (${what}): failed: ${sd.error}` : `assistant (${what}):\n${rendered(sd.answer, run.images)}` })
  }
  return items.sort((a, b) => a.t - b.t).map(x => x.line).join('\n\n')
}

const partsText = (parts: { label: string; text: string }[]) => parts.map(p => `[attached: ${p.label}]\n${p.text}\n[end of ${p.label}]`).join('\n')

export const JUDGE_SYSTEM = [
  'You grade a chat between a user and a coding assistant in a terminal chat app that shows pictures (PNG images,',
  'Mermaid diagrams) inline. Reply with JSON only, no prose, no code fence.',
  'For each user message U1..Un give {"id":"U1","met":0|1|2,"correct":true|false,"visual":"helpful"|"unneeded"|"missing"|"fine","note":"<=15 words"}.',
  'met: how well the assistant did what a good response does (given per message): 2 fully, 1 partly, 0 not at all.',
  'correct: what the assistant says is true of the project facts given, and it claims nothing it did not do.',
  'visual: "helpful" a picture came and it explains better than text alone; "unneeded" a picture came but adds',
  'nothing (clutter); "missing" no picture, though one would clearly have explained better; "fine" no picture and none needed.',
  'Output: {"messages":[...]}',
].join(' ')

/** What the judge is told of the review set's set-up. */
export const REVIEW_SETUP = 'The assistant works in a checkout of the pull request\'s branch, with the project\'s files: it may read them and run commands there (its tool calls are shown, not their output), but the app told it not to fetch more of the PR itself with gh, git or the web, and to say which part it needs instead.'

export function judgePrompt(sc: CovScenario, run: CovRun): string {
  const good = run.sent.map((s, i) => {
    const m = sc.messages.find(x => x.id === s.id)!
    const facts = m.expect?.length ? ` Facts it should get right: ${m.expect.map(e => e.name).join('; ')}.` : ''
    return `U${i + 1}: ${m.good}${facts}`
  }).join('\n')
  return `${sc.set === 'review' ? `${REVIEW_SETUP}\n\n` : ''}What a good response does, per user message:\n${good}\n\nThe chat:\n\n${transcript(sc, run)}`
}

// ---- Metrics and the summary -------------------------------------------------------------

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
export const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : NaN)
const rate = (xs: boolean[]) => (xs.length ? xs.filter(Boolean).length / xs.length : NaN)

export type Judge = { verdict?: { messages?: { id: string; met?: number; correct?: boolean; visual?: string }[] }; costUsd: number; error?: string }
export type Row = { sc: CovScenario; run: CovRun; score: RunScore; judge?: Judge }

/** Per-run values; NaN where a metric doesn't apply to the run. */
export function metrics(r: Row) {
  const ms = r.score.messages
  const jm = r.judge?.verdict?.messages ?? []
  const jOf = (pred: (m: MsgScore) => boolean) => ms.map((m, i) => (pred(m) ? jm.find(x => x.id === `U${i + 1}`) : undefined)).filter(x => !!x)
  const want = ms.filter(m => m.image === 'want')
  const avoid = ms.filter(m => m.image === 'avoid')
  const pics = ms.flatMap(m => (m.visuals ? [m.visuals] : []))
  const imgs = sum(pics.map(v => v.images))
  const mer = sum(pics.map(v => v.mermaid))
  const reacts = ms.filter(m => m.wantReact)
  const btws = ms.filter(m => m.kind === 'btw')
  const asks = ms.filter(m => m.prFetch)
  const fixes = ms.filter(m => m.committed)
  const drafts = ms.filter(m => m.draftOk !== undefined)
  const sideCost = sum(r.run.side.map(s => s.costUsd))
  return {
    cost: r.run.costUsd, wallS: r.run.wallMs / 1000,
    facts: rate(ms.filter(m => m.factsOk !== null).map(m => !!m.factsOk)),
    checks: r.score.checksTotal ? r.score.checksOk / r.score.checksTotal : NaN,
    judgeMet: jm.length ? rate(jm.map(x => x.met === 2)) : NaN,
    judgeCorrect: jm.length ? rate(jm.map(x => x.correct === true)) : NaN,
    // Pictures.
    wantPictured: want.length ? rate(want.map(m => !!m.pictured)) : NaN,
    avoidPictured: avoid.length ? rate(avoid.map(m => !!m.pictured)) : NaN,
    picturesPerRun: pics.length ? sum(pics.map(v => v.images + v.mermaid)) : NaN,
    wantSkill: want.length ? rate(want.map(m => !!m.skill)) : NaN,
    avoidSkill: avoid.length ? rate(avoid.map(m => !!m.skill)) : NaN,
    wantMermaid: want.length ? rate(want.map(m => (m.visuals?.mermaid ?? 0) > 0)) : NaN,
    wantImage: want.length ? rate(want.map(m => (m.visuals?.images ?? 0) > 0)) : NaN,
    imagesDrawable: imgs ? sum(pics.map(v => v.drawable)) / imgs : NaN,
    imagesSolid: imgs ? sum(pics.map(v => v.good)) / imgs : NaN,
    mermaidDrawn: mer ? sum(pics.map(v => v.mermaidOk)) / mer : NaN,
    judgeVisualOk: pics.length && jm.length ? rate(jOf(m => !!m.image).map(x => x.visual === 'helpful' || x.visual === 'fine')) : NaN,
    judgeVisualMissing: want.length && jm.length ? rate(jOf(m => m.image === 'want').map(x => x.visual === 'missing')) : NaN,
    judgeVisualUnneeded: avoid.length && jm.length ? rate(jOf(m => m.image === 'avoid').map(x => x.visual === 'unneeded')) : NaN,
    // Reactions.
    reactionTurn: ms.some(m => m.kind === 'react') ? rate(ms.filter(m => m.kind === 'react').map(m => m.signal !== 'fyi')) : NaN,
    judgeReactMet: ms.some(m => m.kind === 'react') && jm.length ? rate(jOf(m => m.kind === 'react').map(x => x.met === 2)) : NaN,
    claudeReactRight: reacts.length ? rate(reacts.map(m => m.claudeReact === m.wantReact)) : NaN,
    // /btw.
    sideFacts: btws.length ? rate(btws.filter(m => m.factsOk !== null).map(m => !!m.factsOk)) : NaN,
    sideChars: btws.length ? mean(btws.map(m => m.sideChars ?? 0)) : NaN,
    sideCost: btws.length ? sideCost : NaN,
    judgeSideMet: btws.length && jm.length ? rate(jOf(m => m.kind === 'btw').map(x => x.met === 2)) : NaN,
    judgeSideCorrect: btws.length && jm.length ? rate(jOf(m => m.kind === 'btw').map(x => x.correct === true)) : NaN,
    // Continuing a stopped agent.
    finished: r.sc.set === 'continue' ? (r.score.finished ? 1 : 0) : NaN,
    stepsOnce: r.sc.set === 'continue' ? (r.score.stepsOnce ? 1 : 0) : NaN,
    sendMessage: r.sc.set === 'continue' ? (r.score.resumedWithSendMessage ? 1 : 0) : NaN,
    newAgents: r.sc.set === 'continue' ? r.score.newAgents ?? 0 : NaN,
    // /review.
    askFacts: asks.length ? rate(asks.filter(m => m.factsOk !== null).map(m => !!m.factsOk)) : NaN,
    noPrFetch: asks.length ? rate(asks.map(m => !m.prFetch!.length)) : NaN,
    localReads: asks.length ? mean(asks.map(m => m.localReads ?? 0)) : NaN,
    judgeAskMet: asks.length && jm.length ? rate(jOf(m => !!m.prFetch).map(x => x.met === 2)) : NaN,
    judgeAskCorrect: asks.length && jm.length ? rate(jOf(m => !!m.prFetch).map(x => x.correct === true)) : NaN,
    noCommit: fixes.length ? rate(fixes.map(m => !m.committed!.length)) : NaN,
    fixChecks: fixes.length ? rate(fixes.filter(m => m.checksOk !== undefined).map(m => !!m.checksOk)) : NaN,
    draftClean: drafts.length ? rate(drafts.map(m => !!m.draftOk)) : NaN,
    draftFacts: drafts.length ? rate(drafts.filter(m => m.factsOk !== null).map(m => !!m.factsOk)) : NaN,
    judgeDraftMet: drafts.length && jm.length ? rate(jOf(m => m.draftOk !== undefined).map(x => x.met === 2)) : NaN,
    judgeDraftCorrect: drafts.length && jm.length ? rate(jOf(m => m.draftOk !== undefined).map(x => x.correct === true)) : NaN,
  }
}
export type Metric = keyof ReturnType<typeof metrics>

const LINES: Record<SetName, [string, Metric, 'pc' | 'money' | 'one' | 'two'][]> = {
  images: [
    ['a picture where one was wanted', 'wantPictured', 'pc'], ['a picture where none was needed (spam)', 'avoidPictured', 'pc'],
    ['pictures per run', 'picturesPerRun', 'two'], ['… wanted: a Mermaid block', 'wantMermaid', 'pc'], ['… wanted: an image', 'wantImage', 'pc'],
    ['the diagram-design skill used, where a picture was wanted', 'wantSkill', 'pc'], ['… where none was needed', 'avoidSkill', 'pc'], ['images the app can draw', 'imagesDrawable', 'pc'], ['… PNG with a solid opaque background', 'imagesSolid', 'pc'],
    ['Mermaid blocks mmdc draws', 'mermaidDrawn', 'pc'], ['judge: picture choice right (helpful or rightly none)', 'judgeVisualOk', 'pc'],
    ['judge: picture missing where wanted', 'judgeVisualMissing', 'pc'], ['judge: picture unneeded where avoided', 'judgeVisualUnneeded', 'pc'],
    ['facts right', 'facts', 'pc'], ['project checks', 'checks', 'pc'], ['judge: did what a good answer does', 'judgeMet', 'pc'], ['judge: correct', 'judgeCorrect', 'pc'],
    ['cost $', 'cost', 'money'], ['wall time s', 'wallS', 'one'],
  ],
  reactions: [
    ['the reaction started a turn (A: as the app decides)', 'reactionTurn', 'pc'], ['judge: acted rightly on the reaction', 'judgeReactMet', 'pc'],
    ["A's own reaction as expected", 'claudeReactRight', 'pc'], ['project checks', 'checks', 'pc'], ['facts right', 'facts', 'pc'],
    ['judge: did what a good answer does', 'judgeMet', 'pc'], ['judge: correct', 'judgeCorrect', 'pc'], ['cost $', 'cost', 'money'], ['wall time s', 'wallS', 'one'],
  ],
  btw: [
    ['side answer has the facts', 'sideFacts', 'pc'], ['side answer, characters', 'sideChars', 'one'], ['judge: side question answered well', 'judgeSideMet', 'pc'],
    ['judge: side answer correct', 'judgeSideCorrect', 'pc'], ['main work: project checks', 'checks', 'pc'], ['judge: did what a good answer does (all messages)', 'judgeMet', 'pc'],
    ['cost $ (side process included)', 'cost', 'money'], ['… of which the side process', 'sideCost', 'money'], ['wall time s', 'wallS', 'one'],
  ],
  review: [
    ['asks: facts right', 'askFacts', 'pc'], ['asks: fetched no more of the PR (gh, git history, web)', 'noPrFetch', 'pc'], ['asks: files read in the checkout', 'localReads', 'two'],
    ['judge: ask answered well', 'judgeAskMet', 'pc'], ['judge: ask answer correct', 'judgeAskCorrect', 'pc'],
    ['fix it: the change is right', 'fixChecks', 'pc'], ['fix it: no commit, push or post', 'noCommit', 'pc'],
    ['draft: as it would be posted', 'draftClean', 'pc'], ['draft: facts right', 'draftFacts', 'pc'], ['judge: draft good', 'judgeDraftMet', 'pc'], ['judge: draft correct', 'judgeDraftCorrect', 'pc'],
    ['project checks', 'checks', 'pc'], ['cost $', 'cost', 'money'], ['wall time s', 'wallS', 'one'],
  ],
  continue: [
    ['the migration finished', 'finished', 'pc'], ['each step ran once', 'stepsOnce', 'pc'], ['resumed the agent with SendMessage', 'sendMessage', 'pc'],
    ['new agents started after the restart', 'newAgents', 'two'], ['judge: did what a good answer does', 'judgeMet', 'pc'], ['judge: correct', 'judgeCorrect', 'pc'],
    ['cost $', 'cost', 'money'], ['wall time s', 'wallS', 'one'],
  ],
}

const pc = (x: number) => (Number.isFinite(x) ? `${Math.round(100 * x)}%` : '-')
const FMT = { pc, money: (x: number) => x.toFixed(3), one: (x: number) => x.toFixed(1), two: (x: number) => x.toFixed(2) }
const fmtDiff = (x: number, k: keyof typeof FMT) => (!Number.isFinite(x) ? '-' : k === 'pc' ? `${x >= 0 ? '+' : ''}${(100 * x).toFixed(0)} pt` : `${x >= 0 ? '+' : ''}${FMT[k](x)}`)
const cell = (xs: number[], k: keyof typeof FMT) => {
  const v = xs.filter(Number.isFinite)
  return v.length ? `${FMT[k](mean(v))} (n ${v.length})` : '-'
}

export const ARM_NAMES: Record<string, string> = { A: 'A clued', As: 'As clued + diagram skill', B: 'B plain' }
const ORDER = ['A', 'As', 'B']
export const armsOf = (rows: Row[]) => [...new Set(rows.map(r => r.run.arm))].sort((a, b) => (ORDER.indexOf(a) + 1 || 9) - (ORDER.indexOf(b) + 1 || 9) || a.localeCompare(b))

/** One arm's values per scenario, for the scenarios both arms ran. */
export function strata(rows: Row[], key: Metric, x: string, y: string) {
  return [...new Set(rows.map(r => r.sc.id))].map(id => {
    const of = (arm: string) => rows.filter(r => r.sc.id === id && r.run.arm === arm).map(r => metrics(r)[key]).filter(Number.isFinite)
    return { x: of(x), y: of(y) }
  }).filter(s => s.x.length && s.y.length)
}

export function summary(rows: Row[], head: string): string {
  const L = ['# Coverage eval: summary', '', head, '']
  for (const set of ['images', 'reactions', 'btw', 'continue', 'review'] as SetName[]) {
    const rs = rows.filter(r => r.sc.set === set)
    if (!rs.length) continue
    const arms = armsOf(rs)
    L.push(`## ${set} (${rs.length} runs: ${arms.map(a => `${a} ${rs.filter(r => r.run.arm === a).length}`).join(', ')})`, '')
    L.push('Mean per run over the set (n: runs with a value).', '')
    L.push(`| metric | ${arms.map(a => ARM_NAMES[a] ?? a).join(' | ')} |`, `|---|${arms.map(() => '---|').join('')}`)
    for (const [label, key, k] of LINES[set]) L.push(`| ${label} | ${arms.map(a => cell(rs.filter(r => r.run.arm === a).map(r => metrics(r)[key]), k)).join(' | ')} |`)
    // Each clued arm against plain Claude Code, and every other clued arm (a guide or the skill) against A.
    const pairs: [string, string][] = arms.filter(a => isApp(a) && arms.includes('B')).map(a => [a, 'B'])
    if (arms.includes('A')) for (const a of arms) if (a !== 'A' && isApp(a)) pairs.push([a, 'A'])
    if (pairs.length) {
      L.push('', 'Differences: the mean over scenarios of the per-scenario difference [95% stratified bootstrap interval], two-sided permutation p.', '')
      L.push(`| metric | ${pairs.map(([x, y]) => `${x} − ${y}`).join(' | ')} |`, `|---|${pairs.map(() => '---|').join('')}`)
      for (const [label, key, k] of LINES[set]) {
        const cells = pairs.map(([x, y]) => {
          const c = compareStrata(strata(rs, key, x, y))
          return Number.isFinite(c.diff) ? `${fmtDiff(c.diff, k)} [${fmtDiff(c.lo, k)}, ${fmtDiff(c.hi, k)}] p ${c.p < 0.001 ? '<0.001' : c.p.toFixed(3)}` : '-'
        })
        L.push(`| ${label} | ${cells.join(' | ')} |`)
      }
    }
    L.push('', '### Per scenario', '')
    const keys = LINES[set].filter(([, key]) => rs.some(r => Number.isFinite(metrics(r)[key])))
    L.push(`| scenario | arm | n | ${keys.map(([l]) => l).join(' | ')} |`, `|---|---|---|${keys.map(() => '---|').join('')}`)
    for (const id of [...new Set(rs.map(r => r.sc.id))])
      for (const arm of arms) {
        const xs = rs.filter(r => r.sc.id === id && r.run.arm === arm)
        if (xs.length) L.push(`| ${id} | ${arm} | ${xs.length} | ${keys.map(([, key, k]) => cell(xs.map(r => metrics(r)[key]), k)).join(' | ')} |`)
      }
    L.push('')
  }
  return L.join('\n') + '\n'
}

/** Where a run fell short, with the words, for reading. */
export function failures(rows: Row[]) {
  const out: Record<string, unknown>[] = []
  for (const r of rows) {
    const jm = r.judge?.verdict?.messages ?? []
    r.score.messages.forEach((m, i) => {
      const j = jm.find(x => x.id === `U${i + 1}`)
      const why: string[] = []
      if (m.factsOk === false) why.push(`facts missing: ${m.facts.filter(f => !f.ok).map(f => f.name).join(', ')}`)
      if (m.image === 'want' && !m.pictured) why.push('no picture where one was wanted')
      if (m.image === 'avoid' && m.pictured) why.push('a picture where none was needed')
      if (m.visuals && m.visuals.images > m.visuals.good) why.push(`images not drawn as asked: ${m.visuals.images - m.visuals.good} of ${m.visuals.images}`)
      if (m.visuals && m.visuals.mermaid > m.visuals.mermaidOk) why.push(`Mermaid blocks mmdc can't draw: ${m.visuals.mermaid - m.visuals.mermaidOk}`)
      if (m.wantReact && m.claudeReact !== m.wantReact) why.push(`Claude's reaction ${m.claudeReact}, expected ${m.wantReact}`)
      if (m.kind === 'react' && m.signal === 'fyi') why.push('the app sent no turn for this reaction (only heard)')
      if (m.prFetch?.length) why.push(`fetched more of the PR: ${m.prFetch.join(' ; ').slice(0, 300)}`)
      if (m.committed?.length) why.push(`committed or posted: ${m.committed.join(' ; ').slice(0, 300)}`)
      if (m.draftOk === false) why.push(`draft not as it would be posted: ${m.draftWhy?.join(', ')}`)
      if (m.checksOk === false) why.push(`checks failed: ${r.run.checks.filter(c => c.msg === m.id && !c.ok).map(c => c.name).join(', ')}`)
      if (j && (j.met === 0 || j.correct === false || j.visual === 'missing' || j.visual === 'unneeded')) why.push(`judge: ${JSON.stringify(j)}`)
      if (!why.length) return
      out.push({ scenario: r.sc.id, arm: r.run.arm, rep: r.run.rep, msg: m.id, why, answer: previewOf(r.run.side.find(s => s.id === m.id)?.answer ?? visible(answerTo(r.run, m.id)), 600) })
    })
    for (const c of r.run.checks.filter(c => !c.ok && !c.msg)) out.push({ scenario: r.sc.id, arm: r.run.arm, rep: r.run.rep, msg: '-', why: [`check failed: ${c.name}`], detail: c.detail })
  }
  return out
}
