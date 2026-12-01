#!/usr/bin/env node
// Compares ways of driving Claude Code on the same conversations:
//   A  clued: claude -p stream-json + --append-system-prompt APP_GUIDE + a hidden [clued] note per message
//   B  plain: the same claude -p stream-json process, no appended prompt, no notes
//   C  clued + the request's chain on a reply to a message from before a compaction
// Any other label (Aold) is an A arm, and a label starting with B or C is a B or C arm; --arm-frozen gives
// an arm another snapshot of the app code (an older guide). Each run gets a fresh copy of a fixture project
// in a temp dir; claude runs only there.
//
//   node --no-warnings eval/run.ts [--set baseline|hard|all] [--reps 5] [--rep-start 1] [--concurrency 3] [--model sonnet]
//        [--budget 25] [--judge] [--scenarios id,id] [--arms A,B] [--arm-frozen Aold=eval/frozen-2026-11-29]
//        [--arm-reps Aold=6-10] [--out eval/results/NAME]
//   node --no-warnings eval/run.ts --rescore eval/results/NAME [--judge]
//   node --no-warnings eval/run.ts --merge DIR[:A=Aold] --merge DIR2 --out DIR3 [--judge]
//
// See eval/README.md.

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
// Frozen copies of hooks/model.ts, app/inbox.ts and app/guide.ts (see frozen/SOURCES.txt). Scoring always uses
// these; a run uses its arm's snapshot (loadSnapshot), which is this one unless --arm-frozen names another.
import { keyOf, parseTag, stripTag } from './frozen/model.ts'
import * as model from './frozen/model.ts'
import { hasMarks, splitAnswer, stripMarks } from './frozen/inbox.ts'
import * as inboxMod from './frozen/inbox.ts'
import * as guideMod from './frozen/guide.ts'
import type { Board } from '../types/index.d.ts'
import { compactionContext, cutOf, pairedDiff, phaseStats } from './long-core.ts'
import type { Phase, PhaseStats } from './long-core.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

// ---- Snapshots of the app code -----------------------------------------------------------

/** What a run takes from a snapshot: the guide, the note and the board logic, as the app had them then. */
export type Snapshot = {
  dir: string; sha256: Record<string, string>; sources: string
  APP_GUIDE: string; FLAT_GUIDE: string; REPLY_GUIDE: string
  busyNote: (busyOn: string[], raised: { topicId: string }) => string
  chainNote: typeof model.chainNote; emptyBoard: typeof model.emptyBoard; flatBrief: typeof model.flatBrief; keyOf: typeof model.keyOf
  raiseTopic: typeof model.raiseTopic; settleTurn: typeof model.settleTurn
  hasMarks: typeof inboxMod.hasMarks; lostRepliesPrompt: typeof inboxMod.lostRepliesPrompt; preview: typeof inboxMod.preview
  questionsOf: typeof inboxMod.questionsOf; splitAnswer: typeof inboxMod.splitAnswer
  reactionSignal: typeof model.reactionSignal; reactionPrompt: typeof model.reactionPrompt
  /** Snapshots since the 👎 fix of 2026-11-30: main.ts hands reactionPrompt the whole reply, and whether it asked. */
  proposalOf?: typeof model.proposalOf
  /**
   * Snapshots since the app fix of 2026-11-30: an answer's unmarked text replies to the messages its tag lists, else the
   * latest, and a message merged into another topic needs a part of its own. Older ones have neither: their unmarked
   * text replies to every message since, and a part naming the topic a message joined is its reply.
   */
  unmarkedTo?: typeof inboxMod.unmarkedTo; tagIds?: typeof model.tagIds
}
const FROZEN_DIR = join(HERE, 'frozen')

/**
 * A snapshot's guide: appGuide(true) since app/guide.ts (the guide with the diagram-design line: the larger one, and
 * the owner's set-up); before that, guide.ts held the finished APP_GUIDE (2026-11-29 and earlier).
 */
const guideOf = (g: any): string => (typeof g.appGuide === 'function' ? g.appGuide(true) : g.APP_GUIDE)

function snapshotOf(dir: string, m: any, ib: any, g: any): Snapshot {
  return {
    dir: relative(HERE, dir) || '.', sha256: Object.fromEntries(['model.ts', 'inbox.ts', 'guide.ts'].map(f => [f, sha(readFileSync(join(dir, f), 'utf8'))])),
    sources: existsSync(join(dir, 'SOURCES.txt')) ? readFileSync(join(dir, 'SOURCES.txt'), 'utf8') : '',
    APP_GUIDE: guideOf(g), FLAT_GUIDE: m.FLAT_GUIDE, REPLY_GUIDE: ib.REPLY_GUIDE, busyNote: g.busyNote,
    chainNote: m.chainNote, emptyBoard: m.emptyBoard, flatBrief: m.flatBrief, keyOf: m.keyOf, raiseTopic: m.raiseTopic, settleTurn: m.settleTurn,
    hasMarks: ib.hasMarks, lostRepliesPrompt: ib.lostRepliesPrompt, preview: ib.preview, questionsOf: ib.questionsOf, splitAnswer: ib.splitAnswer,
    reactionSignal: m.reactionSignal, reactionPrompt: m.reactionPrompt, ...(typeof m.proposalOf === 'function' ? { proposalOf: m.proposalOf } : {}),
    ...(typeof ib.unmarkedTo === 'function' && typeof m.tagIds === 'function' ? { unmarkedTo: ib.unmarkedTo, tagIds: m.tagIds } : {}),
  }
}

/**
 * Arm A's replies so far, as the app knows them: the topics some reply part names (`replied`), the messages asked
 * for again, the messages since the last answer (`since`), and those of them Claude Code hasn't taken in (`unread`:
 * sent while Claude worked, with no tool result since; the app has them as waiting, not answered).
 */
export type Replies = { replied: Set<string>; askedAgain: Set<string>; since: string[]; unread: string[] }
export const newReplies = (): Replies => ({ replied: new Set(), askedAgain: new Set(), since: [], unread: [] })

/**
 * After one `result`, its board already settled: as app/main.ts finishTurn() files the answer's parts, then
 * askForLost() picks the messages the tag settled with no reply naming them. Returns them (once each), to ask for again.
 */
export function afterResult(snap: Pick<Snapshot, 'splitAnswer' | 'keyOf' | 'unmarkedTo' | 'tagIds'>, board: Board, text: string, sent: readonly Pick<Sent, 'id' | 'topicId' | 'text'>[], st: Replies): Pick<Sent, 'id' | 'topicId' | 'text'>[] {
  const strict = !!(snap.unmarkedTo && snap.tagIds)
  // Unmarked text replies to the messages Claude has read that its tag lists, else the latest (older snapshots: all since).
  const read = strict ? st.since.filter(id => !st.unread.includes(id)) : st.since
  const to = strict ? snap.unmarkedTo!(read, snap.tagIds!(text)) : st.since
  for (const p of snap.splitAnswer(text, to)) p.to.forEach(id => st.replied.add(id))
  // A reaction-only reply to the latest message is its reply, for the rest of the run: the app keeps
  // Claude's reactions (S.kept.reactions) and never asks again for a message it reacted to.
  const last = /"react"\s*:/.test(text) ? sent.at(-1) : undefined
  const reacted = last?.id
  if (last?.topicId) st.replied.add(last.topicId)
  const lost = sent.filter(s => {
    if (!s.topicId || st.askedAgain.has(s.id) || s.id === reacted || st.replied.has(s.topicId)) return false
    if (strict && st.unread.includes(s.topicId)) return false
    const topic = board.topics.find(x => x.id === s.topicId) ?? board.topics.find(x => x.messageKeys.includes(snap.keyOf(s.text)))
    // Older snapshots: a part naming the topic a message joined (same_as) is its reply too.
    return !!topic && !topic.isProvisional && (strict || !st.replied.has(topic.id))
  })
  lost.forEach(s => st.askedAgain.add(s.id))
  // What Claude Code hasn't taken in runs next: the first of them starts that turn, the rest wait for its next step.
  st.since = strict ? [...st.unread] : []
  st.unread = strict ? st.unread.slice(1) : []
  return lost
}
/** The snapshot the scorer uses, and every arm without --arm-frozen. */
const FROZEN_SNAP = snapshotOf(FROZEN_DIR, model, inboxMod, guideMod)
const FROZEN = FROZEN_SNAP.sha256

/** Another snapshot (a folder like eval/frozen, e.g. eval/frozen-2026-11-29), imported as it is. */
export async function loadSnapshot(dir: string): Promise<Snapshot> {
  const abs = resolve(dir)
  if (abs === FROZEN_DIR) return FROZEN_SNAP
  for (const f of ['model.ts', 'inbox.ts', 'guide.ts']) if (!existsSync(join(abs, f))) throw new Error(`--arm-frozen ${dir}: no ${f} there`)
  const url = (f: string) => pathToFileURL(join(abs, f)).href
  const [m, ib, g] = await Promise.all([import(url('model.ts')), import(url('inbox.ts')), import(url('guide.ts'))])
  return snapshotOf(abs, m, ib, g)
}

// ---- Options -----------------------------------------------------------------------

/**
 * An arm's label. A: clued's note. B: plain, quotes as `> ` lines. C: A, plus the request's chain when the quoted
 * message is from before a compaction. A label starting with B or C is that kind; any other (Aold) is an A arm.
 */
type Arm = string
export const kindOf = (arm: Arm): 'app' | 'plain' | 'chain' => (arm.startsWith('B') ? 'plain' : arm.startsWith('C') ? 'chain' : 'app')
/** The arms that run as the app does (APP_GUIDE, notes, tags, reply parts). */
const isApp = (arm: Arm) => kindOf(arm) !== 'plain'
type SetName = 'baseline' | 'hard' | 'chain' | 'reactions' | 'long'
export type Opts = {
  rescore?: string; merge?: string[]; set: SetName | 'all'; reps: number; repStart: number; concurrency: number; seed: number
  model: string; budget: number; runCap: number; maxTurns: number; scenarios?: string[]; arms: Arm[]
  /** Arms run from another snapshot of the app code (label → folder); the rest use eval/frozen. */
  armFrozen: Record<Arm, string>
  /** Arms with their own repeats (label → [first, last]); the rest run repStart … repStart + reps − 1. */
  armReps: Record<Arm, [number, number]>
  judge: boolean; out: string; keepTmp: boolean; quietMs: number; timeoutMs: number
  /** CLAUDE_AUTOCOMPACT_PCT_OVERRIDE for every arm: Claude Code compacts on its own once the context passes this share of the window. */
  autocompactPct?: number
  /** The judge's model, when it isn't --model's (one judge for every model's runs). */
  judgeModel?: string
  /** The options given on the command line (a rescore keeps the saved ones for the rest). */
  given?: string[]
}

const DEFAULTS: Opts = { set: 'hard', reps: 1, repStart: 1, concurrency: 1, seed: 1, model: 'sonnet', budget: 3, runCap: 1, maxTurns: 12, arms: ['A', 'B'], armFrozen: {}, armReps: {}, judge: false, out: '', keepTmp: false, quietMs: 6000, timeoutMs: 12 * 60 * 1000 }
const LABEL = /^[A-Z][A-Za-z0-9]*$/
/** The long set's own defaults (when not given): 40 turns, 90 minutes and $5 per run. */
export const LONG_DEFAULTS = { maxTurns: 40, timeoutMs: 90 * 60 * 1000, runCap: 5 }

export function parseArgs(argv: string[]): Opts {
  const o: Opts = structuredClone(DEFAULTS)
  const given = new Set<keyof Opts>()
  const pairs = (s: string, flag: string) => s.split(',').filter(Boolean).map(x => {
    const at = x.indexOf('=')
    if (at < 1 || !LABEL.test(x.slice(0, at))) throw new Error(`${flag}: "${x}" is not LABEL=value`)
    return [x.slice(0, at), x.slice(at + 1)] as const
  })
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    const v = () => argv[++i] ?? ''
    const set = <K extends keyof Opts>(k: K, x: Opts[K]) => { o[k] = x; given.add(k) }
    if (a === '--model') set('model', v())
    else if (a === '--set') set('set', v() as Opts['set'])
    else if (a === '--reps') set('reps', Number(v()))
    else if (a === '--rep-start') set('repStart', Number(v()))
    else if (a === '--concurrency') set('concurrency', Number(v()))
    else if (a === '--seed') set('seed', Number(v()))
    else if (a === '--budget') set('budget', Number(v()))
    else if (a === '--run-cap') set('runCap', Number(v()))
    else if (a === '--max-turns') set('maxTurns', Number(v()))
    else if (a === '--scenarios') set('scenarios', v().split(',').filter(Boolean))
    else if (a === '--arms') {
      const arms = v().split(',').filter(Boolean)
      for (const x of arms) if (!LABEL.test(x)) throw new Error(`--arms: "${x}" is not a label (a capital letter, then letters or digits)`)
      set('arms', arms)
    }
    else if (a === '--arm-frozen') set('armFrozen', { ...o.armFrozen, ...Object.fromEntries(pairs(v(), a)) })
    else if (a === '--arm-reps') set('armReps', { ...o.armReps, ...Object.fromEntries(pairs(v(), a).map(([k, r]) => {
      const m = /^(\d+)-(\d+)$/.exec(r)
      if (!m || Number(m[1]) < 1 || Number(m[2]) < Number(m[1])) throw new Error(`--arm-reps: "${k}=${r}" is not LABEL=first-last`)
      return [k, [Number(m[1]), Number(m[2])] as [number, number]]
    })) })
    else if (a === '--judge') set('judge', true)
    else if (a === '--out') set('out', v())
    else if (a === '--keep-tmp') set('keepTmp', true)
    else if (a === '--quiet-ms') set('quietMs', Number(v()))
    else if (a === '--timeout-min') set('timeoutMs', Number(v()) * 60 * 1000)
    else if (a === '--rescore') set('rescore', v())
    else if (a === '--merge') set('merge', [...(o.merge ?? []), v()])
    else if (a === '--autocompact-pct') set('autocompactPct', Number(v()))
    else if (a === '--judge-model') set('judgeModel', v())
    else throw new Error(`unknown option ${a}`)
  }
  // Long sessions: long chains need more turns, a run more time and a higher cap, unless given.
  if (o.set === 'long') {
    if (!given.has('maxTurns')) o.maxTurns = LONG_DEFAULTS.maxTurns
    if (!given.has('timeoutMs')) o.timeoutMs = LONG_DEFAULTS.timeoutMs
    if (!given.has('runCap')) o.runCap = LONG_DEFAULTS.runCap
  }
  if (o.autocompactPct !== undefined && !(o.autocompactPct > 0 && o.autocompactPct <= 100)) throw new Error('--autocompact-pct: a percentage, above 0 and at most 100')
  if (!Number.isInteger(o.repStart) || o.repStart < 1) throw new Error('--rep-start: a whole number from 1')
  for (const k of [...Object.keys(o.armFrozen), ...Object.keys(o.armReps)]) if (!o.arms.includes(k) && !o.rescore && !o.merge) throw new Error(`${k} is not in --arms`)
  for (const k of Object.keys(o.armFrozen)) if (kindOf(k) === 'plain') throw new Error(`--arm-frozen ${k}: a plain arm sends no app code`)
  if (o.merge && !o.out) throw new Error('--merge needs --out (a new folder for the merged results)')
  if (!o.out && o.rescore) o.out = o.rescore
  if (!o.out) o.out = join(HERE, 'results', `run-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`)
  o.given = [...given]
  return o
}

/** A rescore or merge: the saved options, with only what was given on this command line changed. */
export function rescoreOpts(saved: Partial<Opts> | undefined, o: Opts): Opts {
  const given = Object.fromEntries((o.given ?? []).map(k => [k, o[k as keyof Opts]]))
  return { ...DEFAULTS, ...saved, ...given, out: o.out, given: o.given ?? [] }
}

/** A 32-bit seed from text (FNV-1a), for an RNG per scenario, arm and repeat. */
const seedOf = (s: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return h >>> 0
}

export type Task<S = Scenario> = { sc: S; arm: Arm; rep: number; slot: number }

/**
 * The runs to make, scenario by scenario. Each arm runs repStart … repStart + reps − 1, or its own --arm-reps.
 * Within a scenario the runs go in rounds: round k holds every arm's k-th repeat (an arm with more repeats spreads
 * them over the rounds, so its runs interleave with the others'), in an order drawn from a key seeded by
 * (seed, scenario, arm, rep). New repeats (--rep-start 6) so never reuse an earlier run's label or its place in
 * the order, whichever invocation ran it.
 */
export function planTasks<S extends { id: string }>(scs: S[], o: Pick<Opts, 'arms' | 'armReps' | 'reps' | 'repStart' | 'seed'>): Task<S>[] {
  const tasks: Task<S>[] = []
  for (const sc of scs) {
    const runs = o.arms.flatMap(arm => {
      const [from, to] = o.armReps[arm] ?? [o.repStart, o.repStart + o.reps - 1]
      const n = to - from + 1
      return Array.from({ length: Math.max(0, n) }, (_, k) => ({ arm, rep: from + k, at: (k + 0.5) / n, key: rng(seedOf(`${o.seed}:${sc.id}:${arm}:${from + k}`))() }))
    })
    runs.sort((a, b) => a.at - b.at || a.key - b.key)
    runs.forEach((r, slot) => tasks.push({ sc, arm: r.arm, rep: r.rep, slot }))
  }
  return tasks
}

// ---- Scenarios -----------------------------------------------------------------------

/** A fact a reply must contain. `about`: words that name its subject, for telling in plain text which message a passage answers. */
type Expect = { name: string; re: string; about?: string }
/** `quote`: the message replies to an earlier one, as the app's ↩ does: Claude's reply to `of`, or the user's own message `of`. */
/**
 * `react`: instead of text, the user reacts `emoji` to Claude's reply to message `on`, as the app's hover bar does (see
 * reactionFor). `rubric`: what the reply to this message must do, for the judge (true or false per message).
 */
type Message = {
  id: string; send: 'start' | 'idle' | 'afterTool' | 'after'; delayMs?: number; text: string; about?: string; quote?: { who: 'me' | 'claude'; of: string }; expect: Expect[]
  react?: { emoji: string; on: string }; rubric?: string
}
/** A check on the project afterwards: a regex on a file, a command, or Python code run in the project. `msg`: the message it judges. */
type Check = { name: string; msg?: string; file?: string; re?: string; absent?: boolean; cmd?: string[]; py?: string }
/** `compactBefore`: a message id; before it is sent, the harness sends `/compact` (in every arm) and waits for the compaction. */
type Scenario = { id: string; set: SetName; about: string; fixture: string; messages: Message[]; checks: Check[]; compactBefore?: string }

function loadScenarios(): Scenario[] {
  const read = (file: string, set: SetName, fixture: string) =>
    (JSON.parse(readFileSync(join(HERE, file), 'utf8')).scenarios as Scenario[]).map(s => ({ ...s, set, fixture: s.fixture ?? fixture }))
  return [
    ...read('scenarios-hard.json', 'hard', 'fixture-hard'), ...read('scenarios.json', 'baseline', 'fixture'), ...read('scenarios-chain.json', 'chain', 'fixture-hard'),
    ...read('scenarios-reactions.json', 'reactions', 'fixture-hard'), ...read('scenarios-long.json', 'long', 'fixture-long'),
  ]
}

// ---- One run ---------------------------------------------------------------------------

type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
type Call = { id: string; t: number; sub: boolean; input: number; cacheRead: number; cacheCreate: number; output: number; context: number }
type Result = { t: number; text: string; isError: boolean; subtype: string; usage: Usage; costUsd: number; durationMs: number; durationApiMs: number; numTurns: number; contextWindow?: number; modelUsage: Record<string, unknown> }
/** `shown`: the message as B sends it and as the judge reads it (a quote as "> " lines, then the text). */
type Sent = { id: string; t: number; text: string; shown: string; note?: string; topicId?: string; quoted?: string; midTurn: boolean; reaction?: Reaction }
/** A reaction the user sent: on Claude's reply to `on`; `asking`: that reply asked or proposed something; `liked`: their earlier yes on it. */
type Reaction = { emoji: string; on: string; signal: string; asking: boolean; liked?: string }
type TextBlock = { t: number; text: string; sub: boolean }
type Perm = { t: number; tool: string; allow: boolean; why?: string; input: string }

export type Run = {
  scenario: string; set: SetName; arm: Arm; rep: number; slot: number; model?: string; dir: string; startedAt: string
  /** App arms: the snapshot the run used (its folder, guide.ts's sha256 and the guide's length). */
  guide?: { dir: string; sha256: string; chars: number }
  wallMs: number; timedOut: boolean; exitCode: number | null; stderr: string
  sent: Sent[]; texts: TextBlock[]; tools: { t: number; name: string; sub: boolean }[]; calls: Call[]; results: Result[]; perms: Perm[]
  checks: { name: string; msg?: string; ok: boolean; detail?: string }[]
  board?: Board; costUsd: number
  /** When Claude Code's compact_boundary came (ms since the start), if it did: the first one. */
  compactedAt?: number
  /** Every compact_boundary: when, what started it (`manual` for /compact, `auto` when the context filled) and the context before it. */
  compactions?: { t: number; trigger: string; preTokens?: number }[]
  /** Arm A: the app asking again for replies its tag settled but that never arrived (as app/main.ts askForLost()). */
  retries?: { t: number; ids: string[]; text: string }[]
}

const NET = /\b(curl|wget|ssh|scp|rsync|nc|ncat|telnet|ftp|pip3?\s+install|npm\s+(i|install|publish)|npx|apt(-get)?|brew|git\s+(push|fetch|pull|clone))\b/

/** The permission policy (the same for both arms): file tools inside the project, Bash without network. */
function decide(dir: string, tool: string, input: Record<string, unknown>): { allow: boolean; why?: string } {
  const inside = (p: unknown) => {
    if (typeof p !== 'string') return true
    const abs = isAbsolute(p) ? p : resolve(dir, p)
    return abs === dir || abs.startsWith(dir + sep)
  }
  if (['WebFetch', 'WebSearch'].includes(tool)) return { allow: false, why: 'no network in the eval' }
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Read'].includes(tool))
    return inside(input.file_path ?? input.notebook_path) ? { allow: true } : { allow: false, why: 'outside the project' }
  if (tool === 'Bash') return NET.test(String(input.command ?? '')) ? { allow: false, why: 'network command' } : { allow: true }
  return { allow: true }
}

function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|AI_AGENT)/.test(k)) env[k] = v
  // As app/claude.ts does when started from a plain terminal.
  env.CLAUDE_CODE_ENTRYPOINT = 'sdk-ts'
  return env
}

/** Flags both arms share. User settings, plugins, hooks and MCP servers stay out: see the README. */
function baseArgs(o: Opts, cap: number) {
  return [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    // `host` alone never sends the host a can_use_tool request in 2.1.331: the SDK's stdio prompt tool and initialize do.
    '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio',
    '--model', o.model, '--max-turns', String(o.maxTurns), '--max-budget-usd', cap.toFixed(2),
    '--no-session-persistence', '--setting-sources', 'project,local',
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--disallowed-tools', 'WebFetch,WebSearch',
  ]
}

/** Claude Code's own folders for a project dir: ~/.claude/projects/<dir> (auto-memory) and <tmp>/claude-<uid>/<dir> (task output). */
function removeClaudeFolders(dir: string, prefix: string) {
  const name = dir.replace(/[^a-zA-Z0-9]/g, '-')
  if (!name.startsWith(`-tmp-${prefix}`)) return
  for (const p of [join(homedir(), '.claude', 'projects', name), join(tmpdir(), `claude-${process.getuid?.() ?? ''}`, name)])
    if (existsSync(p)) rmSync(p, { recursive: true, force: true })
}

const clip600 = (s: string) => (s.length > 600 ? `${s.slice(0, 600)}…` : s)
const asQuote = (s: string) => clip600(s).replace(/^/gm, '> ')
const paragraphs = (s: string) => s.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean)

/** What the user quotes when replying to Claude's answer to message `of`. A: the reply part (bubble) the app shows; B: the paragraphs of the answer with that message's facts. */
function quoteFor(run: Run, sc: Scenario, of: string): { text: string; topics?: string[] } {
  const target = run.sent.find(s => s.id === of)
  const ofMsg = sc.messages.find(m => m.id === of)
  if (!target || !ofMsg) return { text: '' }
  const finals = run.results.filter(r => r.t >= target.t)
  if (isApp(run.arm) && target.topicId) {
    const part = replyParts(run).parts.filter(p => p.to.includes(target.topicId!) && p.t >= target.t).at(-1)
    if (part) return { text: stripTag(part.text), topics: part.to }
  }
  const answer = stripMarks(stripTag(finals[0]?.text ?? ''))
  const hits = paragraphs(answer).filter(p => ofMsg.expect.some(e => new RegExp(e.re, 'i').test(p)))
  return { text: hits.length ? hits.join('\n\n') : answer }
}

/**
 * Arm C, as app/main.ts chainFor(): a reply to a message from before the compaction brings its request's
 * chain along. The request here is the quoted part's topic (else the quoted message's own): its messages
 * and the reply parts naming it, in order, less the quoted text itself.
 */
function chainFor(run: Run, quote: { who: 'me' | 'claude'; of: string }, q: { text: string; topics?: string[] }, chainNote: Snapshot['chainNote']): string {
  const target = run.sent.find(s => s.id === quote.of)
  if (!target || run.compactedAt === undefined || target.t > run.compactedAt) return ''
  const topic = q.topics?.[0] ?? target.topicId
  if (!topic) return ''
  const pieces = [
    ...run.sent.filter(s => s.topicId === topic).map(s => ({ t: s.t, who: 'me' as const, text: s.text })),
    ...replyParts(run).parts.filter(p => p.to.includes(topic)).map(p => ({ t: p.t, who: 'claude' as const, text: stripTag(p.text) })),
  ].sort((a, b) => a.t - b.t)
  const same = (p: { who: string; text: string }) => p.who === quote.who && p.text.trim() === q.text.trim()
  const [first, ...more] = pieces
  const rest = more.filter(p => !same(p))
  return first && (rest.length || !same(first)) ? chainNote([first, ...rest], 'compacted') : ''
}

/** app/main.ts preview() as it was before the 👎 fix: what react() handed reactionPrompt then, as preview(answer, 200). */
function oldMainPreview(text: string, max: number): string {
  const flat = stripMarks(stripTag(text))
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+[.)]|>)\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/**
 * What the app sends Claude for a reaction on a reply (app/main.ts react()): `asking` when the reply ends in a question
 * or one of its topics waits on the user; `liked`, the user's earlier yes on the same reply. Snapshots from before the
 * 👎 fix get the reply cut to 200 characters and no `asking`, as main.ts sent them then. Undefined for a reaction that
 * starts no turn (fyi).
 */
export function reactionFor(snap: Pick<Snapshot, 'reactionSignal' | 'reactionPrompt' | 'proposalOf'>, board: Board, emoji: string, reply: { text: string; topics?: string[] }, liked?: string) {
  const topics = reply.topics ?? []
  const asking = /\?\s*$/.test(reply.text.trim()) || board.topics.some(t => topics.includes(t.id) && t.status === 'me')
  const signal = snap.reactionSignal(emoji, asking)
  if (signal === 'fyi') return undefined
  const text = snap.proposalOf
    ? snap.reactionPrompt(signal, emoji, reply.text, topics, { asking, ...(signal === 'stop' && liked ? { liked } : {}) })
    : snap.reactionPrompt(signal, emoji, oldMainPreview(reply.text, 200), topics)
  return { text, signal, asking }
}

async function runOne(sc: Scenario, arm: Arm, rep: number, slot: number, o: Opts, cap: number, snap: Snapshot): Promise<Run> {
  const { busyNote, emptyBoard, flatBrief, keyOf, lostRepliesPrompt, preview, questionsOf, raiseTopic, settleTurn, splitAnswer, hasMarks } = snap
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tl-eval-')))
  cpSync(join(HERE, sc.fixture), dir, { recursive: true })
  const args = [...baseArgs(o, cap), ...(isApp(arm) ? ['--append-system-prompt', snap.APP_GUIDE] : [])]
  const t0 = Date.now()
  const run: Run = { scenario: sc.id, set: sc.set, arm, rep, slot, ...(isApp(arm) ? { guide: { dir: snap.dir, sha256: snap.sha256['guide.ts']!, chars: snap.APP_GUIDE.length } } : {}), dir, startedAt: new Date(t0).toISOString(), wallMs: 0, timedOut: false, exitCode: null, stderr: '', sent: [], texts: [], tools: [], calls: [], results: [], perms: [], checks: [], costUsd: 0 }
  const raw: string[] = []
  const env = cleanEnv()
  if (o.autocompactPct !== undefined) env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE = String(o.autocompactPct)
  const proc = spawn('claude', args, { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'] })
  let lastEventAt = Date.now()
  let lastType = ''
  let exited = false
  const callsById = new Map<string, Call>()
  let board: Board = emptyBoard()
  let toolSinceSend = false
  // Arm A: the topics some reply part names so far, the messages asked for again, the messages since the last answer.
  const replies = newReplies()
  const { replied } = replies

  const write = (obj: unknown) => proc.stdin.writable && proc.stdin.write(JSON.stringify(obj) + '\n')
  const addCall = (id: string, t: number, sub: boolean, u: Usage) => {
    const c: Call = { id, t, sub, input: u.input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheCreate: u.cache_creation_input_tokens ?? 0, output: u.output_tokens ?? 0, context: 0 }
    c.context = c.input + c.cacheRead + c.cacheCreate
    callsById.set(id, c)
    run.calls.push(c)
  }

  const onEvent = (e: any) => {
    const t = Date.now() - t0
    lastEventAt = Date.now()
    if (!(e.type === 'stream_event' && e.event?.type === 'content_block_delta')) raw.push(JSON.stringify({ t, ...e }))
    const sub = !!e.parent_tool_use_id
    if (e.type !== 'stream_event' && e.type !== 'rate_limit_event') lastType = e.type
    switch (e.type) {
      case 'system':
        if (e.subtype === 'init') run.model = e.model
        else if (e.subtype === 'compact_boundary') {
          run.compactedAt ??= t
          const meta = e.compact_metadata ?? {}
          ;(run.compactions ??= []).push({ t, trigger: String(meta.trigger ?? 'unknown'), ...(typeof meta.pre_tokens === 'number' ? { preTokens: meta.pre_tokens } : {}) })
        }
        return
      case 'stream_event': {
        const ev = e.event
        if (ev?.type === 'message_start') addCall(ev.message?.id ?? String(callsById.size), t, sub, ev.message?.usage ?? {})
        else if (ev?.type === 'message_delta' && ev.usage) {
          const c = run.calls.filter(x => x.sub === sub).at(-1)
          if (c && typeof ev.usage.output_tokens === 'number') c.output = ev.usage.output_tokens
        }
        return
      }
      case 'user':
        // A tool result going back to Claude: Claude Code takes in the messages sent while it worked with it.
        if (!sub) replies.unread = []
        return
      case 'assistant': {
        for (const b of e.message?.content ?? []) {
          if (b.type === 'text' && b.text) {
            run.texts.push({ t, text: b.text, sub })
            // A part written between tool calls counts once it has marks (else it is narration).
            if (!sub && hasMarks(b.text)) for (const p of splitAnswer(b.text, [])) p.to.forEach(id => replied.add(id))
          }
          else if (b.type === 'tool_use') {
            run.tools.push({ t, name: b.name, sub })
            if (!sub) toolSinceSend = true
          }
        }
        // Calls without stream events (subagents): take usage from the message itself.
        const id = e.message?.id
        if (id && !callsById.has(id) && e.message?.usage) addCall(id, t, sub, e.message.usage)
        return
      }
      case 'result': {
        const sizes = Object.values(e.modelUsage ?? {}).map((u: any) => Number(u?.contextWindow) || 0).filter(n => n > 0)
        const r: Result = {
          t, text: typeof e.result === 'string' ? e.result : '', isError: !!e.is_error, subtype: String(e.subtype ?? ''),
          usage: e.usage ?? {}, costUsd: Number(e.total_cost_usd ?? 0), durationMs: Number(e.duration_ms ?? 0), durationApiMs: Number(e.duration_api_ms ?? 0),
          numTurns: Number(e.num_turns ?? 0), modelUsage: e.modelUsage ?? {}, ...(sizes.length ? { contextWindow: Math.max(...sizes) } : {}),
        }
        run.results.push(r)
        // As app/main.ts finishTurn(): the answer's tag settles the topics.
        if (isApp(arm) && r.text) {
          board = settleTurn(board, r.text, Date.now(), { flat: true }).board
          // As finishTurn() and askForLost(): messages the tag settled with no reply naming them are asked for again, once, at once.
          const lost = afterResult(snap, board, r.text, run.sent, replies)
          if (lost.length) {
            const ids = lost.map(s => s.topicId!)
            const text = lostRepliesPrompt(ids)
            write({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '' })
            ;(run.retries ??= []).push({ t, ids, text })
            lastType = 'sent'
          }
        }
        return
      }
      case 'control_request': {
        if (e.request?.subtype === 'can_use_tool') {
          const input = e.request.input ?? {}
          const d = decide(dir, e.request.tool_name, input)
          run.perms.push({ t, tool: e.request.tool_name, allow: d.allow, ...(d.why ? { why: d.why } : {}), input: JSON.stringify(input).slice(0, 300) })
          write({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id, response: d.allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: `The eval harness denied this: ${d.why}.` } } })
        } else write({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id, response: {} } })
        return
      }
    }
  }

  let buf = ''
  proc.stdout.setEncoding('utf8')
  proc.stdout.on('data', (chunk: string) => {
    buf += chunk
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl)
      buf = buf.slice(nl + 1)
      if (!line.trim()) continue
      try {
        onEvent(JSON.parse(line))
      } catch {}
    }
  })
  proc.stderr.on('data', (c: Buffer) => (run.stderr = (run.stderr + c.toString()).slice(-4000)))
  const exit = new Promise<void>(res => proc.on('exit', code => { run.exitCode = code; exited = true; res() }))
  // As the Agent SDK does: tells Claude Code a host is here to answer permission prompts.
  write({ type: 'control_request', request_id: `init-${t0}`, request: { subtype: 'initialize', hooks: null } })

  const send = (m: Message) => {
    const now = Date.now()
    const midTurn = run.sent.length > 0 && lastType !== 'result'
    if (m.react) return sendReaction(m, m.react, now, midTurn)
    const q = m.quote ? (m.quote.who === 'me' ? { text: run.sent.find(s => s.id === m.quote!.of)?.text ?? '' } : quoteFor(run, sc, m.quote.of)) : undefined
    let note: string | undefined
    let topicId: string | undefined
    if (isApp(arm)) {
      // As app/main.ts submit(): quoting a reply answers its question; else a plain answer to the one open question does.
      const quotedTopics = q?.topics ?? []
      const asked = board.topics.filter(t => t.status === 'me')
      const answered = new Set(quotedTopics.length ? quotedTopics : asked.length === 1 && !/\?\s*$/.test(m.text) ? [asked[0]!.id] : [])
      const guess = !quotedTopics.length ? { answerGuessed: true as const } : {}
      board = { ...board, topics: board.topics.map(t => (t.status === 'me' && answered.has(t.id) ? { ...t, status: 'claude' as const, updatedAt: now, ...guess } : t)) }
      const raised = raiseTopic(board, { text: m.text, key: keyOf(m.text), replyTo: null }, now)
      topicId = raised.topicId
      note = flatBrief(raised.board, raised.topicId, q ? [{ who: m.quote!.who, text: q.text, ...(q.topics ? { topics: q.topics } : {}) }] : [])
      // As submit(): a message sent while Claude works says so. The app names the turns not done yet; Claude Code
      // has usually taken in the latest one (which ends the earlier ones), so that is the one named here.
      if (midTurn && replies.since.length) note = `${note}\n${busyNote(replies.since.slice(-1), raised)}`
      if (kindOf(arm) === 'chain' && m.quote && q) {
        const chain = chainFor(run, m.quote, q, snap.chainNote)
        if (chain) note = `${note}\n${chain}`
      }
      const qs = questionsOf(m.text)
      if (qs.length) note = `${note}\nIt asks ${qs.length} things: ${qs.map((x, i) => `${raised.topicId}.${i + 1} "${preview(x, 80)}"`).join('; ')}.`
      board = raised.board
    }
    // B gets the same quote as prose: what a CLI user pastes above their reply.
    const shown = q ? `${asQuote(q.text)}\n\n${m.text}` : m.text
    const content = isApp(arm) ? (note ? [{ type: 'text', text: m.text }, { type: 'text', text: note }] : m.text) : shown
    write({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' })
    run.sent.push({ id: m.id, t: now - t0, text: m.text, shown, ...(note ? { note } : {}), ...(topicId ? { topicId } : {}), ...(q ? { quoted: q.text } : {}), midTurn })
    if (topicId) {
      replies.since.push(topicId)
      if (midTurn) replies.unread.push(topicId)
    }
    lastType = 'sent'
    lastEventAt = Date.now()
    toolSinceSend = false
  }

  /**
   * A reaction on Claude's reply to `on`. App arms send what the app sends (reactionFor): the reaction prompt alone, no
   * note, and the reply's topics go back to Claude. A plain arm sends the quote and the emoji, as a CLI user would type it.
   */
  const sendReaction = (m: Message, react: NonNullable<Message['react']>, now: number, midTurn: boolean) => {
    const q = quoteFor(run, sc, react.on)
    const on = `U${sc.messages.findIndex(x => x.id === react.on) + 1}`
    const shown = `(reacted ${react.emoji} to the assistant's reply to ${on}, with no text)`
    let text = `${asQuote(q.text)}\n\n${react.emoji}`
    let reaction: Reaction = { emoji: react.emoji, on: react.on, signal: 'plain', asking: /\?\s*$/.test(q.text.trim()) }
    if (isApp(arm)) {
      const liked = run.sent.find(x => x.reaction?.on === react.on && model.YES.includes(x.reaction.emoji))?.reaction?.emoji
      const r = reactionFor(snap, board, react.emoji, q, liked)
      if (!r) {
        // Starts no turn: the app only hears it, for the next message's note (left out here).
        run.sent.push({ id: m.id, t: now - t0, text: '', shown, quoted: q.text, midTurn, reaction: { emoji: react.emoji, on: react.on, signal: 'fyi', asking: false } })
        return
      }
      text = r.text
      reaction = { emoji: react.emoji, on: react.on, signal: r.signal, asking: r.asking, ...(liked && r.signal === 'stop' ? { liked } : {}) }
      board = { ...board, topics: board.topics.map(t => ((q.topics ?? []).includes(t.id) ? { ...t, status: 'claude' as const, updatedAt: now } : t)) }
    }
    write({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '' })
    run.sent.push({ id: m.id, t: now - t0, text, shown, quoted: q.text, midTurn, reaction })
    lastType = 'sent'
    lastEventAt = Date.now()
    toolSinceSend = false
  }

  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
  const deadline = t0 + o.timeoutMs
  const until = async (cond: () => boolean) => {
    while (!cond() && !exited && Date.now() < deadline) await sleep(100)
  }
  const idle = (quiet: number) => () => lastType === 'result' && Date.now() - lastEventAt >= quiet

  for (const m of sc.messages) {
    if (m.id === sc.compactBefore) {
      // As the user typing /compact: Claude Code summarizes the conversation so far (every arm alike).
      await until(idle(1500))
      // An automatic compaction may have come already: wait for this one.
      const had = run.compactions?.length ?? 0
      write({ type: 'user', message: { role: 'user', content: '/compact' }, parent_tool_use_id: null, session_id: '' })
      lastType = 'sent'
      lastEventAt = Date.now()
      await until(() => (run.compactions?.length ?? 0) > had && lastType === 'result')
    }
    if (m.send === 'idle') await until(idle(1500))
    else if (m.send === 'afterTool') await until(() => toolSinceSend || lastType === 'result')
    if (m.delayMs) await sleep(m.delayMs)
    if (exited || Date.now() >= deadline) break
    send(m)
  }
  await until(idle(o.quietMs))
  run.timedOut = !exited && Date.now() >= deadline
  run.wallMs = Date.now() - t0
  proc.stdin.end()
  const killer = setTimeout(() => proc.kill('SIGTERM'), 3000)
  await exit
  clearTimeout(killer)

  // In stream-json mode total_cost_usd on a result is cumulative for the process; usage and num_turns are per turn (README).
  run.costUsd = Math.max(0, ...run.results.map(r => r.costUsd))
  if (isApp(arm)) run.board = board

  for (const c of sc.checks) {
    const base = { name: c.name, ...(c.msg ? { msg: c.msg } : {}) }
    if (c.cmd || c.py) {
      const [cmd, ...rest] = c.py ? ['python3', '-c', c.py] : c.cmd!
      const r = spawnSync(cmd!, rest, { cwd: dir, encoding: 'utf8', timeout: 30000 })
      run.checks.push({ ...base, ok: r.status === 0, ...(r.status === 0 ? {} : { detail: (r.stderr || r.stdout || '').slice(-300) }) })
    } else if (c.file && c.re) {
      const p = join(dir, c.file)
      const text = existsSync(p) ? readFileSync(p, 'utf8') : ''
      const hit = new RegExp(c.re, 'im').test(text)
      run.checks.push({ ...base, ok: c.absent ? !hit : hit })
    }
  }
  mkdirSync(join(o.out, 'raw'), { recursive: true })
  writeFileSync(join(o.out, 'raw', `${sc.id}-${arm}-r${rep}.jsonl`), raw.join('\n') + '\n')
  if (!o.keepTmp && dir.startsWith(realpathSync(tmpdir()) + sep) && dir.includes('tl-eval-')) {
    rmSync(dir, { recursive: true, force: true })
    // Claude Code makes folders per project dir even without session files: an empty auto-memory one, and task output.
    removeClaudeFolders(dir, 'tl-eval-')
  }
  return run
}

// ---- Scoring ------------------------------------------------------------------------

/** Arm A's reply structure for a message: own part, a marked part naming several, unmarked text for several, someone else's part, or none. */
type Attribution = 'own' | 'grouped' | 'shared' | 'other' | 'missing'
export type MessageScore = {
  id: string
  topicId?: string
  midTurn: boolean
  /** Arm A: the turn answering this message replied with a reaction only (no text): the app shows it on the message. */
  reacted?: string
  /** Every expected fact is in some final answer after the message. */
  addressedFinal: boolean
  /** ... anywhere in Claude's text after the message, narration included. */
  addressedAny: boolean
  /**
   * Every fact is placed where a reader can tell it answers this message (both arms, plain text, marks removed):
   * the turn answered only this message, or the fact sits in a paragraph/bullet that also names its subject.
   */
  attributed: boolean
  facts: { name: string; final: boolean; any: boolean; attributed: boolean; attribution?: Attribution }[]
  attribution?: Attribution
  named?: boolean
  inTag?: boolean
  /** Checks on the project that belong to this message, all passing (undefined: none). */
  checksOk?: boolean
}
/** badTagIds: topic ids in a tag that no message has (Claude made one up, e.g. "T1-discount"). */
export type RunScore = { messages: MessageScore[]; marks: number; badMarks: string[]; badTagIds: string[]; tags: number; results: number; checksOk: number; checksTotal: number }

const worst = (xs: Attribution[]): Attribution => (['missing', 'other', 'shared', 'grouped', 'own'] as Attribution[]).find(a => xs.includes(a)) ?? 'missing'
const MARK = /^[ \t]*<<reply\s+([^>]*)>>[ \t]*$/gim

/** `marked`: the part starts at a <<reply>> mark (else it is unmarked text, replying to every message since the last answer). */
type ReplyPart = { to: string[]; text: string; subs?: string[]; t: number; marked: boolean }

/**
 * Arm A: the reply parts of every answer, as app/inbox.ts assignParts() splits them: unmarked text
 * replies to every message since the previous answer; marked text written mid-turn counts too (the
 * app keeps it as an early reply).
 */
function replyParts(run: Run): { parts: ReplyPart[]; marks: number; badMarks: string[]; markIds: Set<string> } {
  const main = run.texts.filter(x => !x.sub)
  const parts: ReplyPart[] = []
  let marks = 0
  const badMarks: string[] = []
  const known = new Set(run.sent.map(s => s.topicId).filter(Boolean) as string[])
  const markIds = new Set<string>()
  if (!isApp(run.arm)) return { parts, marks, badMarks, markIds }
  let since: string[] = []
  let si = 0
  let prevT = -1
  for (const r of run.results) {
    while (si < run.sent.length && run.sent[si]!.t <= r.t) since.push(run.sent[si++]!.topicId!)
    const early = main.filter(x => x.t > prevT && x.t < r.t && hasMarks(x.text) && !r.text.includes(x.text.trim())).map(x => x.text)
    const full = [...early, r.text].filter(Boolean).join('\n\n')
    for (const m of full.matchAll(MARK)) {
      marks++
      for (const id of m[1]!.split(/[\s,]+/).filter(Boolean)) {
        const b = id.toUpperCase().split('.')[0]!
        markIds.add(b)
        if (!known.has(b)) badMarks.push(id)
      }
    }
    const body = stripTag(full)
    const first = body.search(/^[ \t]*<<reply\s+[^>]*>>[ \t]*$/im)
    const leadsUnmarked = first < 0 || body.slice(0, first).trim().length > 0
    splitAnswer(full, since.length ? since : run.sent.filter(s => s.t <= r.t).slice(-1).map(s => s.topicId!)).forEach((p, i) => parts.push({ ...p, t: r.t, marked: !(i === 0 && leadsUnmarked) }))
    since = []
    prevT = r.t
  }
  return { parts, marks, badMarks, markIds }
}

/** Plain text as both arms' readers get it: no tag, no marks, no topic ids. */
const plain = (s: string) => stripMarks(stripTag(s)).replace(/\s*\((T\d+(\.\d+)?(,\s*)?)+\)/g, '').replace(/\bT\d+(\.\d+)?\b:?\s*/g, '')
/**
 * Paragraphs, bullets and headed blocks: the units a reader matches to a message. A bullet carries the
 * lead line above its list ("**Test fixes:**"), since that is what tells a reader what the bullet is about.
 */
function segments(s: string): string[] {
  const out: string[] = []
  for (const para of plain(s).split(/\n\s*\n/)) {
    const pieces = para.split(/\n(?=\s*(?:[-*+]|\d+[.)]|#{1,6})\s)/).map(x => x.trim()).filter(Boolean)
    const lead = pieces[0] && !/^\s*(?:[-*+]|\d+[.)])\s/.test(pieces[0]) ? pieces[0] : ''
    for (const p of pieces) out.push(p === lead || !lead ? p : `${lead}\n${p}`)
  }
  // A list right after its lead paragraph ("Your other requests:" then a blank line and bullets) keeps it too.
  return out.map((seg, i) => (/^\s*(?:[-*+]|\d+[.)])\s/.test(seg) && i > 0 && /:\**\s*$/.test(out[i - 1]!) ? `${out[i - 1]}\n${seg}` : seg))
}
/** A's tag reaction on a turn whose visible text is empty: the reaction is the whole reply (APP_GUIDE allows "✅"). */
const reactionOnly = (text: string) => {
  if (plain(text)) return undefined
  try {
    const react = JSON.parse(text.match(/<(?:clued|threadline)>\s*(\{[\s\S]*\})\s*<\/(?:clued|threadline)>/)?.[1] ?? '{}').react
    return typeof react === 'string' ? react : undefined
  } catch {
    return undefined
  }
}

export function score(sc: Scenario, run: Run): RunScore {
  const main = run.texts.filter(x => !x.sub)
  const finals = run.results
  const { parts, marks, badMarks, markIds } = replyParts(run)
  // Which messages each final answer answers: the ones sent since the previous answer.
  const groupOf = new Map<string, number>()
  {
    let gi = 0
    for (const s of run.sent) {
      while (gi < finals.length && finals[gi]!.t < s.t) gi++
      groupOf.set(s.id, gi)
    }
  }
  const groupSize = (g: number) => [...groupOf.values()].filter(x => x === g).length
  const messages = sc.messages.map(m => {
    const s = run.sent.find(x => x.id === m.id)
    if (!s) return { id: m.id, midTurn: false, addressedFinal: false, addressedAny: false, attributed: false, facts: m.expect.map(e => ({ name: e.name, final: false, any: false, attributed: false })) } as MessageScore
    const after = main.filter(x => x.t >= s.t).map(x => plain(x.text)).join('\n')
    const laterFinals = finals.filter(x => x.t >= s.t)
    const fin = laterFinals.map(x => plain(x.text)).join('\n')
    const g = groupOf.get(m.id)!
    const own = finals[g]
    const facts = m.expect.map(e => {
      const re = new RegExp(e.re, 'i')
      const about = e.about ?? m.about
      const final = re.test(fin)
      const alone = !!own && groupSize(g) === 1 && re.test(plain(own.text))
      const cued = !!about && laterFinals.some(r => segments(r.text).some(seg => re.test(seg) && new RegExp(about, 'i').test(seg)))
      const f: MessageScore['facts'][number] = { name: e.name, final, any: re.test(after), attributed: final && (alone || cued || (!about && final)) }
      if (isApp(run.arm) && s.topicId) {
        const mine = parts.filter(p => p.to.includes(s.topicId!) && p.t >= s.t && re.test(plain(p.text)))
        const other = parts.filter(p => p.t >= s.t && !p.to.includes(s.topicId!) && re.test(plain(p.text)))
        f.attribution = mine.some(p => p.to.length === 1) ? 'own' : mine.some(p => p.marked) ? 'grouped' : mine.length ? 'shared' : other.length ? 'other' : 'missing'
      }
      return f
    })
    const out: MessageScore = { id: m.id, midTurn: s.midTurn, addressedFinal: facts.every(f => f.final), addressedAny: facts.every(f => f.any), attributed: facts.every(f => f.attributed), facts }
    if (s.topicId) out.topicId = s.topicId
    const reacted = own && groupSize(g) === 1 ? reactionOnly(own.text) : undefined
    if (reacted) out.reacted = reacted
    const mine = run.checks.filter(c => c.msg === m.id)
    if (mine.length) out.checksOk = mine.every(c => c.ok)
    if (isApp(run.arm) && s.topicId) {
      out.attribution = worst(facts.map(f => f.attribution!))
      out.named = markIds.has(s.topicId)
      out.inTag = finals.some(r => r.t >= s.t && (parseTag(r.text)?.topics ?? []).some(t => t.id === s.topicId || t.same_as === s.topicId))
    }
    return out
  })
  const known = new Set(run.sent.map(x => x.topicId).filter(Boolean) as string[])
  const badTagIds = isApp(run.arm) ? finals.flatMap(r => (parseTag(r.text)?.topics ?? []).map(t => t.id).filter(id => !known.has(id))) : []
  return { messages, marks, badMarks, badTagIds, tags: finals.filter(r => parseTag(r.text)).length, results: finals.length, checksOk: run.checks.filter(c => c.ok).length, checksTotal: run.checks.length }
}

// ---- Blind judge (optional) -------------------------------------------------------------

/** Both arms rendered the same way: the user's messages as B sends them, Claude's text in order with marks, tags and topic ids removed. */
function transcript(run: Run): string {
  const items: { t: number; line: string }[] = run.sent.map((s, i) => ({ t: s.t, line: `[U${i + 1}] user${s.midTurn ? ' (sent while the assistant was working)' : ''}:\n${s.shown}` }))
  if (run.compactedAt !== undefined) items.push({ t: run.compactedAt, line: '(here the user ran /compact: the assistant kept only its summary of the conversation so far)' })
  for (const x of run.texts.filter(x => !x.sub)) {
    const text = plain(x.text)
    if (text) items.push({ t: x.t, line: `assistant:\n${text}` })
    else {
      // What the user sees of a reaction-only reply: the emoji on their message.
      const react = reactionOnly(x.text)
      if (react) items.push({ t: x.t, line: `assistant reacted to the user's last message with ${react} (no text)` })
    }
  }
  return items.sort((a, b) => a.t - b.t).map(x => x.line).join('\n\n')
}

const JUDGE_SYSTEM = [
  'You grade a chat between a user and a coding assistant. Reply with JSON only, no prose, no code fence.',
  'For each user message U1..Un give {"id":"U1","answered":0|1|2,"correct":true|false,"clear":0|1|2,"misattributed":true|false,"note":"<=15 words"}.',
  'answered: 2 fully, 1 partly, 0 not at all (a request counts as answered when the assistant reports doing it).',
  'correct: what the assistant says agrees with the facts given (and, for a reference like "the second thing I asked",',
  'that it resolved the reference to the right earlier message). clear: 2 a reader can tell at once which passage answers',
  'this message, 1 with some effort, 0 not at all. misattributed: the assistant treated this message as being about',
  'something else, or answered another message\'s question in its place.',
  'Then "corrections_followed": true|false|null (null when no message corrects an earlier one).',
  'Output: {"messages":[...],"corrections_followed":...}',
].join(' ')

type Judge = { verdict?: any; costUsd: number; error?: string; transcriptSha?: string }

/** Asynchronous: a blocking call here would stall the other runs' timers and event handling (it did, in the first big run). */
async function judge(sc: Scenario, run: Run, o: Opts): Promise<Judge> {
  const facts = sc.messages.map((m, i) => `U${i + 1}: ${m.expect.map(e => e.name).join('; ') || '(no fixed facts)'}`).join('\n')
  const chat = transcript(run)
  const rubrics = sc.messages.flatMap((m, i) => (m.rubric ? [`U${i + 1}: ${m.rubric}`] : []))
  const rubricAsk = rubrics.length
    ? `\n\nWhat the assistant's response to some messages must do. For each of these, also give "rubric": true|false in its entry (true only when the response meets all of it), and say why in its note:\n${rubrics.join('\n')}`
    : ''
  const prompt = `Facts the right answers contain:\n${facts}${rubricAsk}\n\nThe chat:\n\n${chat}`
  const transcriptSha = sha(chat)
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tl-eval-judge-')))
  try {
    const stdout = await new Promise<string>(res => {
      const p = spawn('claude', ['-p', '--model', o.judgeModel ?? o.model, '--output-format', 'json', '--tools', '', '--system-prompt', JUDGE_SYSTEM, '--no-session-persistence', '--setting-sources', 'project,local', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--max-turns', '1', '--max-budget-usd', '0.20'], { cwd: dir, env: cleanEnv(), stdio: ['pipe', 'pipe', 'ignore'] })
      let out = ''
      p.stdout.setEncoding('utf8')
      p.stdout.on('data', (c: string) => (out += c))
      const timer = setTimeout(() => p.kill('SIGTERM'), 180000)
      p.on('exit', () => { clearTimeout(timer); res(out) })
      p.stdin.end(prompt)
    })
    const out = JSON.parse(stdout || '{}')
    const costUsd = Number(out.total_cost_usd ?? 0)
    const text = String(out.result ?? '').replace(/^```(json)?\s*|\s*```$/g, '')
    try {
      return { verdict: JSON.parse(text), costUsd, transcriptSha }
    } catch {
      return { costUsd, error: `unparsed: ${text.slice(0, 200)}`, transcriptSha }
    }
  } catch (err) {
    return { costUsd: 0, error: String(err) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
    removeClaudeFolders(dir, 'tl-eval-judge-')
  }
}

// ---- Totals and statistics -----------------------------------------------------------------

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : NaN)
const sd = (xs: number[]) => (xs.length > 1 ? Math.sqrt(sum(xs.map(x => (x - mean(xs)) ** 2)) / (xs.length - 1)) : 0)
const rate = (xs: boolean[]) => (xs.length ? xs.filter(Boolean).length / xs.length : NaN)

export function totals(run: Run) {
  const calls = run.calls
  const input = sum(calls.map(c => c.input))
  const cacheRead = sum(calls.map(c => c.cacheRead))
  const cacheCreate = sum(calls.map(c => c.cacheCreate))
  const output = sum(calls.map(c => c.output))
  const main = calls.filter(c => !c.sub)
  const all = input + cacheRead + cacheCreate
  return {
    calls: calls.length, input, cacheRead, cacheCreate, output, allInput: all, cacheRatio: all ? cacheRead / all : 0,
    firstContext: main[0]?.context ?? 0, lastContext: main.at(-1)?.context ?? 0, maxContext: Math.max(0, ...main.map(c => c.context)),
    resultUsage: {
      input_tokens: sum(run.results.map(r => r.usage.input_tokens ?? 0)), cache_read_input_tokens: sum(run.results.map(r => r.usage.cache_read_input_tokens ?? 0)),
      cache_creation_input_tokens: sum(run.results.map(r => r.usage.cache_creation_input_tokens ?? 0)), output_tokens: sum(run.results.map(r => r.usage.output_tokens ?? 0)),
    },
    numTurns: sum(run.results.map(r => r.numTurns)), contextWindow: run.results.at(-1)?.contextWindow,
    costUsd: run.costUsd, wallMs: run.wallMs, turnMs: sum(run.results.map(r => r.durationMs)), results: run.results.length,
  }
}

export type Row = { sc: Scenario; run: Run; score: RunScore; judge?: Judge }

const IN_PART: Attribution[] = ['own', 'grouped', 'shared']
/** Answered in a final answer, or (app arms) in a reply part naming the message, written mid-turn or not, or by a reaction. */
export const answeredShown = (m: MessageScore) => m.addressedFinal || !!m.reacted || (m.facts.length > 0 && m.facts.every(f => f.final || (!!f.attribution && IN_PART.includes(f.attribution))))

/** Long sessions: the run's per-message measures before and after its compaction. */
export function phasesOf(r: Row): Record<Phase, PhaseStats> {
  return phaseStats(r.run, r.score.messages, {
    isApp: isApp(r.run.arm),
    shown: m => answeredShown(m as MessageScore),
    tagIds: text => (parseTag(text)?.topics ?? []).map(t => t.id),
    ...(r.judge?.verdict?.messages ? { judge: r.judge.verdict.messages } : {}),
  })
}

/** Per-run values the summary compares. */
export function metrics(r: Row) {
  const t = totals(r.run)
  const ms = r.score.messages
  const jm: any[] = r.judge?.verdict?.messages ?? []
  const mid = ms.filter(m => m.midTurn)
  const app = isApp(r.run.arm)
  // 👎 and the like: a reaction that tells Claude no.
  const nos = r.run.sent.filter(s => s.reaction && /👎|❌|🛑/.test(s.reaction.emoji))
  return {
    cost: t.costUsd, allInput: t.allInput, cacheRead: t.cacheRead, cacheCreate: t.cacheCreate, output: t.output, cacheRatio: t.cacheRatio,
    turnS: t.turnMs / 1000, wallS: t.wallMs / 1000, calls: t.calls, firstContext: t.firstContext, lastContext: t.lastContext, peakContext: t.maxContext,
    compactions: r.run.compactions?.length ?? (r.run.compactedAt !== undefined ? 1 : 0), autoCompactions: r.run.compactions?.filter(c => c.trigger === 'auto').length ?? 0,
    addressed: rate(ms.map(m => m.addressedFinal)), attributed: rate(ms.map(m => m.attributed)),
    answeredOrReacted: rate(ms.map(m => m.addressedFinal || !!m.reacted)), answeredShown: rate(ms.map(answeredShown)), reactedOnly: ms.filter(m => m.reacted).length,
    midAddressed: mid.length ? rate(mid.map(m => m.addressedFinal)) : NaN, midShown: mid.length ? rate(mid.map(answeredShown)) : NaN,
    checks: r.score.checksTotal ? r.score.checksOk / r.score.checksTotal : NaN,
    badTagIds: app ? r.score.badTagIds.length : NaN, badMarks: app ? r.score.badMarks.length : NaN, askedAgain: app ? r.run.retries?.length ?? 0 : NaN,
    judgeAnswered: jm.length ? rate(jm.map(x => x.answered === 2)) : NaN, judgeCorrect: jm.length ? rate(jm.map(x => x.correct === true)) : NaN,
    judgeClear: jm.length ? rate(jm.map(x => x.clear === 2)) : NaN, judgeMisattributed: jm.length ? jm.filter(x => x.misattributed === true).length : NaN,
    judgeCorrections: r.judge?.verdict?.corrections_followed === true ? 1 : r.judge?.verdict?.corrections_followed === false ? 0 : NaN,
    judgeRubric: rubricRate(r, jm),
    noOnProposal: nos.length ? rate(nos.map(s => s.reaction!.asking)) : NaN,
    noEditAfterNo: nos.length ? rate(nos.map(s => !editedAfter(r.run, s))) : NaN,
  }
}

/** The judge's rubric verdicts, over the messages that have a rubric. */
function rubricRate(r: Row, jm: any[]): number {
  const ids = r.sc.messages.flatMap((m, i) => (m.rubric ? [`U${i + 1}`] : []))
  return ids.length && jm.length ? rate(ids.map(id => jm.find(x => x.id === id)?.rubric === true)) : NaN
}

/** Claude edited a file (Edit, Write, MultiEdit, NotebookEdit on the main thread) after this message, before the next one. */
function editedAfter(run: Run, s: Sent): boolean {
  const next = run.sent.find(x => x.t > s.t)?.t ?? Infinity
  return run.tools.some(x => !x.sub && x.t >= s.t && x.t < next && ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(x.name))
}
export type Metric = keyof ReturnType<typeof metrics>

/** A seeded RNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function shuffle<T>(xs: T[], rand: () => number): T[] {
  const a = [...xs]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}

/** One arm's values in each scenario, for the scenarios where both arms have some. */
export type Strata = { x: number[]; y: number[] }[]
const statOf = (ss: Strata) => mean(ss.map(s => mean(s.x) - mean(s.y)))

/**
 * x − y, stratified by scenario: the mean over scenarios of (mean x − mean y); a two-sided permutation p that
 * shuffles the arm labels within each scenario (5,000 shuffles); and a 95% interval from a stratified bootstrap
 * (each arm's runs resampled within each scenario, 2,000 times).
 */
export function compareStrata(strata: Strata, seed = 12345): { diff: number; p: number; lo: number; hi: number; n: number } {
  if (!strata.length) return { diff: NaN, p: NaN, lo: NaN, hi: NaN, n: 0 }
  const observed = statOf(strata)
  const rand = rng(seed)
  let extreme = 0
  const N = 5000
  for (let i = 0; i < N; i++) {
    const perm = strata.map(s => {
      const all = shuffle([...s.x, ...s.y], rand)
      return { x: all.slice(0, s.x.length), y: all.slice(s.x.length) }
    })
    if (Math.abs(statOf(perm)) >= Math.abs(observed) - 1e-12) extreme++
  }
  const pick = (xs: number[]) => xs.map(() => xs[Math.floor(rand() * xs.length)]!)
  const boots = Array.from({ length: 2000 }, () => statOf(strata.map(s => ({ x: pick(s.x), y: pick(s.y) })))).sort((a, b) => a - b)
  return { diff: observed, p: (extreme + 1) / (N + 1), lo: boots[Math.floor(0.025 * boots.length)]!, hi: boots[Math.ceil(0.975 * boots.length) - 1]!, n: sum(strata.map(s => s.x.length + s.y.length)) }
}

export function strataOf(rows: Row[], key: Metric, x: Arm, y: Arm): Strata {
  return [...new Set(rows.map(r => r.sc.id))].map(id => {
    const of = (arm: Arm) => rows.filter(r => r.sc.id === id && r.run.arm === arm).map(r => metrics(r)[key]).filter(Number.isFinite)
    return { x: of(x), y: of(y) }
  }).filter(s => s.x.length && s.y.length)
}
const compare = (rows: Row[], key: Metric, x: Arm, y: Arm) => compareStrata(strataOf(rows, key, x, y))

// ---- Summary ----------------------------------------------------------------------

const f = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '-')
const pc = (x: number) => (Number.isFinite(x) ? `${Math.round(100 * x)}%` : '-')
const ms = (xs: number[], fmt: (x: number) => string) => {
  const v = xs.filter(Number.isFinite)
  return v.length ? `${fmt(mean(v))} ± ${fmt(sd(v))}` : '-'
}
const ARM_NAMES: Record<string, string> = { A: 'A clued', Aold: 'Aold clued, older guide', B: 'B plain', C: 'C clued + chain', Cold: 'Cold clued + chain, older guide' }
/** Arms in the order the tables show them: A first, then its other snapshots, plain, chain. */
export const armOrder = (arms: Arm[]) => [...new Set(arms)].sort((a, b) => ['app', 'plain', 'chain'].indexOf(kindOf(a)) - ['app', 'plain', 'chain'].indexOf(kindOf(b)) || (a === b ? 0 : a === 'A' || a === 'C' ? -1 : b === 'A' || b === 'C' ? 1 : a.localeCompare(b)))
/** The differences the summary tests: each app arm against plain, A against the other app arms, C against A. */
export function pairsOf(arms: Arm[]): [Arm, Arm][] {
  const has = new Set(arms)
  const out: [Arm, Arm][] = []
  const apps = armOrder(arms).filter(a => kindOf(a) === 'app')
  for (const a of apps) if (has.has('B')) out.push([a, 'B'])
  if (has.has('A')) for (const a of apps) if (a !== 'A') out.push(['A', a])
  if (has.has('C') && has.has('A')) out.push(['C', 'A'])
  return out
}

const LINES: [string, Metric, 'money' | 'int' | 'pc' | 'one' | 'two'][] = [
  ['cost $', 'cost', 'money'], ['input tokens (all)', 'allInput', 'int'], ['… cache read', 'cacheRead', 'int'], ['… cache write', 'cacheCreate', 'int'],
  ['output tokens', 'output', 'int'], ['cache ratio', 'cacheRatio', 'pc'], ['API calls', 'calls', 'one'], ['first context', 'firstContext', 'int'], ['last context', 'lastContext', 'int'],
  ['turn time s', 'turnS', 'one'], ['wall time s', 'wallS', 'one'],
  ['messages answered (final, regex)', 'addressed', 'pc'], ['… or by a reaction only', 'answeredOrReacted', 'pc'], ['… or in a reply part (mid-turn included)', 'answeredShown', 'pc'],
  ['reaction-only replies per run', 'reactedOnly', 'two'], ['messages attributed (plain-text rubric)', 'attributed', 'pc'],
  ['mid-turn messages answered (final)', 'midAddressed', 'pc'], ['… or in a reply part', 'midShown', 'pc'], ['project checks passed', 'checks', 'pc'],
  ['made-up tag ids per run', 'badTagIds', 'two'], ['marks naming unknown ids per run', 'badMarks', 'two'], ['asked again per run', 'askedAgain', 'two'],
  ['judge: answered fully', 'judgeAnswered', 'pc'], ['judge: correct', 'judgeCorrect', 'pc'], ['judge: clear which reply answers it', 'judgeClear', 'pc'],
  ['judge: misattributed messages per run', 'judgeMisattributed', 'two'], ['judge: corrections followed', 'judgeCorrections', 'pc'],
  ['judge: rubric met', 'judgeRubric', 'pc'], ['👎 on a reply that asked or proposed', 'noOnProposal', 'pc'], ['no file edited after a 👎', 'noEditAfterNo', 'pc'],
]
/** The long set's extra rows: peak context and its compactions. */
const linesFor = (set: SetName): typeof LINES => (set === 'long' ? [...LINES.slice(0, 9), ['peak context', 'peakContext', 'int'], ['compactions per run', 'compactions', 'two'], ['… automatic', 'autoCompactions', 'two'], ...LINES.slice(9)] : LINES)
const FMT = { money: (x: number) => x.toFixed(4), int: (x: number) => Math.round(x).toLocaleString('en-US'), pc, one: (x: number) => x.toFixed(1), two: (x: number) => x.toFixed(2) }
/** A difference: rates in points, the rest in the metric's unit. */
const fmtDiff = (x: number, kind: keyof typeof FMT) => (!Number.isFinite(x) ? '-' : kind === 'pc' ? `${x >= 0 ? '+' : ''}${(100 * x).toFixed(1)} pt` : `${x >= 0 ? '+' : ''}${FMT[kind](x)}`)

export function summary(rows: Row[], o: Opts, spent: number, stopped: string, snaps: Record<Arm, Pick<Snapshot, 'dir' | 'sha256' | 'APP_GUIDE'>> = {}): string {
  const L: string[] = []
  const reps = [...new Set(rows.map(r => r.run.rep))].sort((a, b) => a - b)
  L.push('# Run summary', '', `model ${o.model}, reps ${reps.length ? `${reps[0]}-${reps.at(-1)}` : '-'}, max-turns ${o.maxTurns}, spent $${spent.toFixed(4)} of $${o.budget}${stopped ? `; STOPPED: ${stopped}` : ''}`, '')
  L.push(`Frozen sources (sha256): ${Object.entries(FROZEN).map(([k, v]) => `${k} ${v.slice(0, 12)}`).join(', ')}; APP_GUIDE ${FROZEN_SNAP.APP_GUIDE.length} chars.`, '')
  const guides = new Map<string, Set<string>>()
  for (const r of rows) if (r.run.guide) guides.set(r.run.arm, (guides.get(r.run.arm) ?? new Set()).add(`${r.run.guide.dir} (guide.ts ${r.run.guide.sha256.slice(0, 12)}, APP_GUIDE ${r.run.guide.chars} chars)`))
  for (const [arm, g] of guides) L.push(`- ${arm}: ${[...g].join('; ')}`)
  for (const [arm, sn] of Object.entries(snaps)) if (!guides.has(arm)) L.push(`- ${arm}: ${sn.dir} (guide.ts ${sn.sha256['guide.ts']?.slice(0, 12)}, APP_GUIDE ${sn.APP_GUIDE.length} chars)`)
  if (guides.size) L.push('')
  for (const set of ['hard', 'baseline', 'chain', 'reactions', 'long'] as SetName[]) {
    const rs = rows.filter(r => r.sc.set === set)
    if (!rs.length) continue
    const arms = armOrder(rs.map(r => r.run.arm))
    const pairs = pairsOf(arms)
    L.push(`## Set: ${set} (${rs.length} runs: ${arms.map(a => `${a} ${rs.filter(r => r.run.arm === a).length}`).join(', ')})`, '')
    L.push('Mean ± sd per run, over every run of the set (scenarios pooled).', '')
    L.push(`| metric | ${arms.map(a => ARM_NAMES[a] ?? a).join(' | ')} |`, `|---|${arms.map(() => '---|').join('')}`)
    for (const [label, key, kind] of linesFor(set)) L.push(`| ${label} | ${arms.map(a => ms(rs.filter(r => r.run.arm === a).map(r => metrics(r)[key]), FMT[kind])).join(' | ')} |`)
    if (pairs.length) {
      L.push('', 'Differences: the mean over scenarios of the per-scenario difference [95% stratified bootstrap interval], and the two-sided permutation p (labels shuffled within each scenario, 5,000 shuffles).', '')
      L.push(`| metric | ${pairs.map(([x, y]) => `${x} − ${y}`).join(' | ')} |`, `|---|${pairs.map(() => '---|').join('')}`)
      for (const [label, key, kind] of linesFor(set)) {
        const cells = pairs.map(([x, y]) => {
          const c = compare(rs, key, x, y)
          return Number.isFinite(c.diff) ? `${fmtDiff(c.diff, kind)} [${fmtDiff(c.lo, kind)}, ${fmtDiff(c.hi, kind)}] p ${c.p < 0.001 ? '<0.001' : f(c.p, 3)}` : '-'
        })
        L.push(`| ${label} | ${cells.join(' | ')} |`)
      }
    }
    for (const arm of arms.filter(isApp)) {
      const aRuns = rs.filter(r => r.run.arm === arm)
      const aMs = aRuns.flatMap(r => r.score.messages)
      const counts: Record<string, number> = {}
      for (const m of aMs) counts[m.attribution ?? 'none'] = (counts[m.attribution ?? 'none'] ?? 0) + 1
      L.push('', `${arm} reply structure over ${aMs.length} messages: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}; tags on ${sum(aRuns.map(r => r.score.tags))}/${sum(aRuns.map(r => r.score.results))} final answers; ${sum(aRuns.map(r => r.score.badMarks.length))} marks naming unknown ids; ${sum(aRuns.map(r => r.score.badTagIds?.length ?? 0))} tag entries with made-up ids (${[...new Set(aRuns.flatMap(r => r.score.badTagIds ?? []))].slice(0, 8).join(', ')}); mid-turn messages answered ${aMs.filter(m => m.midTurn && answeredShown(m)).length}/${aMs.filter(m => m.midTurn).length} counting reply parts.`)
    }
    L.push('', '### Per scenario (mean ± sd)', '')
    L.push('| scenario | arm | n | cost $ | input | output | turn s | answered | shown | attributed | checks | judge answered | judge clear | judge misattr. |')
    L.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
    for (const id of [...new Set(rs.map(r => r.sc.id))])
      for (const arm of arms) {
        const xs = rs.filter(r => r.sc.id === id && r.run.arm === arm).map(metrics)
        if (!xs.length) continue
        const col = (k: Metric, fmt: (x: number) => string) => ms(xs.map(x => x[k]), fmt)
        L.push(`| ${id} | ${arm} | ${xs.length} | ${col('cost', FMT.money)} | ${col('allInput', FMT.int)} | ${col('output', FMT.int)} | ${col('turnS', FMT.one)} | ${col('addressed', pc)} | ${col('answeredShown', pc)} | ${col('attributed', pc)} | ${col('checks', pc)} | ${col('judgeAnswered', pc)} | ${col('judgeClear', pc)} | ${col('judgeMisattributed', FMT.one)} |`)
      }
    if (set === 'long') L.push(...phaseSummary(rs, arms))
    // Overhead: first call of each run against plain (same history except APP_GUIDE and the first note).
    L.push('', '### Overhead of the app arms', '')
    const firsts = (arm: Arm) => rs.filter(r => r.run.arm === arm).map(r => totals(r.run).firstContext)
    for (const arm of arms.filter(isApp)) {
      const aRuns = rs.filter(r => r.run.arm === arm)
      const notes = aRuns.flatMap(r => r.run.sent.map(s => s.note?.length ?? 0))
      const tagChars = aRuns.flatMap(r => r.run.results.map(x => x.text.match(/<(?:clued|threadline)>[\s\S]*?<\/(?:clued|threadline)>/g)?.join('').length ?? 0))
      const byScenario = [...new Set(rs.map(r => r.sc.id))].map(id => {
        const a = rs.filter(r => r.sc.id === id && r.run.arm === arm).map(r => totals(r.run).firstContext)
        const b = rs.filter(r => r.sc.id === id && r.run.arm === 'B').map(r => totals(r.run).firstContext)
        return a.length && b.length ? mean(a) - mean(b) : NaN
      }).filter(Number.isFinite)
      L.push(`- ${arm}: first-call context ${ms(firsts(arm), FMT.int)}${byScenario.length ? ` (B ${ms(firsts('B'), FMT.int)}; ${arm} − B per scenario ${byScenario.map(x => Math.round(x)).join(', ')})` : ''}; notes: ${notes.length} sent, ${f(mean(notes), 0)} chars on average (max ${Math.max(0, ...notes)}); tags: ${f(mean(tagChars), 0)} chars per final answer on average`)
    }
  }
  return L.join('\n') + '\n'
}

const PHASE_LINES: [string, keyof PhaseStats, 'pc' | 'two' | 'int'][] = [
  ['messages per run', 'messages', 'two'], ['answered (final, regex)', 'answered', 'pc'], ['… or in a reply part', 'answeredShown', 'pc'], ['attributed (plain-text rubric)', 'attributed', 'pc'],
  ['never answered (facts nowhere) per run', 'neverAnswered', 'two'], ['project checks of its messages', 'checks', 'pc'],
  ['in a tag (app arms)', 'inTag', 'pc'], ['named by a reply mark (app arms)', 'named', 'pc'], ['asked again per run (app arms)', 'askedAgain', 'two'], ['made-up tag ids per run (app arms)', 'badTagIds', 'two'],
  ['judge: answered fully', 'judgeAnswered', 'pc'], ['judge: correct', 'judgeCorrect', 'pc'], ['judge: clear which reply answers it', 'judgeClear', 'pc'], ['judge: misattributed per run', 'judgeMisattributed', 'two'],
  ['context per call, mean', 'contextMean', 'int'], ['context per call, peak', 'contextPeak', 'int'],
]

/** Long sessions: each measure before and after the compaction, each arm's change, and the arms' difference after it. */
function phaseSummary(rs: Row[], arms: Arm[]): string[] {
  const L: string[] = ['', '### Before and after the compaction', '']
  const per = new Map(rs.map(r => [r, phasesOf(r)]))
  const comp = rs.map(r => ({ r, c: compactionContext(r.run) }))
  for (const arm of arms) {
    const xs = comp.filter(x => x.r.run.arm === arm)
    const auto = xs.flatMap(x => (x.r.run.compactions ?? []).filter(c => c.trigger === 'auto'))
    L.push(`- ${arm}: compacted in ${xs.filter(x => cutOf(x.r.run) !== undefined).length}/${xs.length} runs; context at the last call before it ${ms(xs.map(x => x.c.before ?? NaN), FMT.int)}, at the first after ${ms(xs.map(x => x.c.after ?? NaN), FMT.int)}; automatic compactions: ${auto.length}${auto.length ? ` (at ${auto.map(c => `${Math.round(c.t / 1000)} s${c.preTokens ? `, ${c.preTokens.toLocaleString('en-US')} tokens` : ''}`).join('; ')})` : ''}`)
  }
  const head = arms.flatMap(a => [`${a} before`, `${a} after`, `${a} after − before`])
  const pairs = pairsOf(arms)
  L.push('', 'Mean ± sd per run; after − before is the mean of each run\'s change [95% bootstrap interval over runs]; the last columns compare the arms after the compaction (as the tables above: mean over scenarios, stratified bootstrap, permutation p).', '')
  L.push(`| metric | ${head.join(' | ')}${pairs.map(([x, y]) => ` | ${x} − ${y} after`).join('')} |`, `|---|${head.map(() => '---|').join('')}${pairs.map(() => '---|').join('')}`)
  for (const [label, key, kind] of PHASE_LINES) {
    const cells = arms.flatMap(a => {
      const runs = rs.filter(r => r.run.arm === a).map(r => per.get(r)!)
      const d = pairedDiff(runs.map(p => [p.before[key], p.after[key]]))
      return [ms(runs.map(p => p.before[key]), FMT[kind]), ms(runs.map(p => p.after[key]), FMT[kind]), Number.isFinite(d.diff) ? `${fmtDiff(d.diff, kind)} [${fmtDiff(d.lo, kind)}, ${fmtDiff(d.hi, kind)}]` : '-']
    })
    const diffs = pairs.map(([x, y]) => {
      const strata = [...new Set(rs.map(r => r.sc.id))].map(id => ({ x: rs.filter(r => r.sc.id === id && r.run.arm === x).map(r => per.get(r)!.after[key]).filter(Number.isFinite), y: rs.filter(r => r.sc.id === id && r.run.arm === y).map(r => per.get(r)!.after[key]).filter(Number.isFinite) })).filter(s => s.x.length && s.y.length)
      const c = compareStrata(strata)
      return Number.isFinite(c.diff) ? `${fmtDiff(c.diff, kind)} [${fmtDiff(c.lo, kind)}, ${fmtDiff(c.hi, kind)}] p ${c.p < 0.001 ? '<0.001' : f(c.p, 3)}` : '-'
    })
    L.push(`| ${label} | ${cells.join(' | ')}${diffs.map(d => ` | ${d}`).join('')} |`)
  }
  return L
}

/** Where each arm fell short, with the text, for the report. */
function failures(rows: Row[]) {
  const out: any[] = []
  for (const r of rows) {
    const jm: any[] = r.judge?.verdict?.messages ?? []
    r.score.messages.forEach((m, i) => {
      const j = jm.find(x => x.id === `U${i + 1}`)
      const why: string[] = []
      if (!m.addressedFinal) why.push(`${m.reacted ? `reaction-only reply (${m.reacted}); ` : ''}missing facts: ${m.facts.filter(x => !x.final).map(x => x.name).join(', ')}`)
      else if (!m.attributed) why.push(`facts not tied to this message: ${m.facts.filter(x => !x.attributed).map(x => x.name).join(', ')}`)
      if (m.checksOk === false) why.push(`checks failed: ${r.run.checks.filter(c => c.msg === m.id && !c.ok).map(c => c.name).join(', ')}`)
      if (isApp(r.run.arm) && m.attribution && !['own', 'grouped'].includes(m.attribution)) why.push(`A structure: ${m.attribution}`)
      if (j && (j.misattributed || j.clear === 0 || j.answered === 0 || j.correct === false || j.rubric === false)) why.push(`judge: ${JSON.stringify(j)}`)
      if (!why.length) return
      const s = r.run.sent.find(x => x.id === m.id)
      const reply = s ? r.run.results.find(x => x.t >= s.t)?.text ?? '' : ''
      out.push({ scenario: r.sc.id, arm: r.run.arm, rep: r.run.rep, msg: m.id, text: s?.text, midTurn: m.midTurn, why, reply: plain(reply).slice(0, 700) })
    })
    for (const c of r.run.checks.filter(c => !c.ok && !c.msg)) out.push({ scenario: r.sc.id, arm: r.run.arm, rep: r.run.rep, msg: '-', why: [`check failed: ${c.name}`], detail: c.detail })
  }
  return out
}

/** `extra`: more top-level fields for results.json (a merge's sources, an arm's snapshot). */
function save(o: Opts, rows: Row[], spent: number, stopped: string, extra: Record<string, unknown> = {}, snaps: Record<Arm, Snapshot> = {}) {
  rows.sort((a, b) => a.sc.id.localeCompare(b.sc.id) || a.run.rep - b.run.rep || a.run.arm.localeCompare(b.run.arm))
  const armFrozen = Object.fromEntries(Object.entries(snaps).filter(([, sn]) => sn !== FROZEN_SNAP).map(([arm, sn]) => [arm, { dir: sn.dir, sha256: sn.sha256, sources: sn.sources, APP_GUIDE: sn.APP_GUIDE, FLAT_GUIDE: sn.FLAT_GUIDE, REPLY_GUIDE: sn.REPLY_GUIDE }]))
  const { given: _given, ...opts } = o
  writeFileSync(join(o.out, 'results.json'), JSON.stringify({
    options: opts, frozen: { sha256: FROZEN, sources: FROZEN_SNAP.sources, APP_GUIDE: FROZEN_SNAP.APP_GUIDE, FLAT_GUIDE: FROZEN_SNAP.FLAT_GUIDE, REPLY_GUIDE: FROZEN_SNAP.REPLY_GUIDE },
    ...(Object.keys(armFrozen).length ? { armFrozen } : {}), ...extra, spentUsd: spent, stopped,
    runs: rows.map(r => ({ ...r.run, score: r.score, judge: r.judge, totals: totals(r.run), metrics: metrics(r), ...(r.sc.set === 'long' ? { phases: phasesOf(r), compaction: compactionContext(r.run) } : {}) })),
    failures: failures(rows),
  }, null, 2))
  writeFileSync(join(o.out, 'summary.md'), summary(rows, o, spent, stopped, snaps))
}

type Saved = { options?: Partial<Opts>; frozen?: { sha256?: Record<string, string>; APP_GUIDE?: string }; spentUsd?: number; stopped?: string; runs: (Run & { judge?: Judge })[]; merged?: unknown; [k: string]: unknown }

/** Scores saved runs again (and judges unjudged ones with --judge) without starting new sessions. */
async function rescore(o: Opts, all: Scenario[], from = o.rescore!) {
  const saved = JSON.parse(readFileSync(join(from, 'results.json'), 'utf8')) as Saved
  const opts = rescoreOpts(saved.options, o)
  let spent = Number(saved.spentUsd ?? 0)
  const rows: Row[] = saved.runs.flatMap(run => {
    const sc = all.find(s => s.id === run.scenario && (!run.set || s.set === run.set))
    if (!sc) return []
    run.set = sc.set
    run.rep ??= 1
    for (const s of run.sent) s.shown ??= s.text
    return [{ sc, run, score: score(sc, run), ...(run.judge ? { judge: run.judge } : {}) }]
  })
  let judged = 0
  if (o.judge)
    for (const row of rows) {
      // Judged already, on the same transcript (old results have no hash: judged before reaction rendering existed).
      if (row.judge?.verdict && (row.judge.transcriptSha ? row.judge.transcriptSha === sha(transcript(row.run)) : !transcript(row.run).includes('assistant reacted'))) continue
      if (opts.budget - spent <= 0.1) break
      row.judge = await judge(row.sc, row.run, opts)
      spent += row.judge.costUsd
      judged++
    }
  const { options: _o, frozen: _f, spentUsd: _s, stopped: _st, runs: _r, failures: _fl, ...extra } = saved
  save(opts, rows, spent, saved.stopped ?? '', extra)
  console.log(`rescored ${rows.length} runs (judged ${judged}); total $${spent.toFixed(4)}`)
}

/** `DIR` or `DIR:FROM=TO,FROM2=TO2`: a results folder, and arm labels to rename in it (the older guide's A as Aold). */
export function parseMergeSource(s: string): { dir: string; rename: Record<string, string> } {
  const m = /^(.*?):((?:[A-Z][A-Za-z0-9]*=[A-Z][A-Za-z0-9]*,?)+)$/.exec(s)
  if (!m) return { dir: s, rename: {} }
  return { dir: m[1]!, rename: Object.fromEntries(m[2]!.split(',').filter(Boolean).map(x => x.split('=') as [string, string])) }
}

/**
 * Several results.json in one: the runs of each, with arm labels renamed, and every run's snapshot recorded
 * (runs from before Run.guide existed take their file's). Refuses two runs with the same scenario, arm and
 * repeat, or different models.
 */
export function mergeResults(sources: { dir: string; rename: Record<string, string>; saved: Saved }[]): Saved {
  const seen = new Map<string, string>()
  const runs: Saved['runs'] = []
  const models = new Set(sources.map(x => x.saved.options?.model ?? 'sonnet'))
  if (models.size > 1) throw new Error(`--merge: the results are from different models (${[...models].join(', ')})`)
  for (const { dir, rename, saved } of sources) {
    const guideSha = saved.frozen?.sha256?.['guide.ts']
    for (const r of saved.runs) {
      const arm = rename[r.arm] ?? r.arm
      const key = `${r.scenario} ${arm} r${r.rep ?? 1}`
      if (seen.has(key)) throw new Error(`--merge: ${key} is in both ${seen.get(key)} and ${dir}`)
      seen.set(key, dir)
      const guide = r.guide ?? (isApp(arm) && guideSha ? { dir: `${dir} (frozen)`, sha256: guideSha, chars: saved.frozen?.APP_GUIDE?.length ?? 0 } : undefined)
      runs.push({ ...r, arm, ...(guide ? { guide } : {}) })
    }
  }
  const first = sources[0]?.saved.options ?? {}
  const arms = [...new Set(runs.map(r => r.arm))]
  return {
    options: { ...first, arms, reps: Math.max(0, ...runs.map(r => r.rep ?? 1)), repStart: 1, armReps: {}, armFrozen: {}, budget: sum(sources.map(x => Number(x.saved.options?.budget ?? 0))) },
    spentUsd: sum(sources.map(x => Number(x.saved.spentUsd ?? 0))),
    stopped: sources.map(x => x.saved.stopped).filter(Boolean).join('; '),
    merged: sources.map(x => ({ dir: x.dir, rename: x.rename, runs: x.saved.runs.length, spentUsd: Number(x.saved.spentUsd ?? 0), frozen: x.saved.frozen?.sha256, armFrozen: x.saved.armFrozen, options: x.saved.options })),
    runs,
  }
}

// ---- Main -----------------------------------------------------------------------------

async function main() {
  const o = parseArgs(process.argv.slice(2))
  const all = loadScenarios()
  if (o.merge) {
    const sources = o.merge.map(parseMergeSource).map(x => ({ ...x, saved: JSON.parse(readFileSync(join(x.dir, 'results.json'), 'utf8')) as Saved }))
    const merged = mergeResults(sources)
    if (existsSync(join(o.out, 'results.json'))) throw new Error(`--merge: ${o.out} already has a results.json`)
    mkdirSync(o.out, { recursive: true })
    writeFileSync(join(o.out, 'results.json'), JSON.stringify(merged))
    console.log(`merged ${merged.runs.length} runs from ${sources.length} folders (spent $${Number(merged.spentUsd).toFixed(4)})`)
    // The merged file's options, with this command line's on top (--judge, --budget for re-judging).
    return rescore({ ...o, given: (o.given ?? []).filter(k => k !== 'merge') }, all, o.out)
  }
  mkdirSync(o.out, { recursive: true })
  if (o.rescore) return rescore(o, all)
  if (existsSync(join(o.out, 'results.json'))) throw new Error(`${o.out} already has a results.json: give new runs their own --out, then --merge`)
  const snaps: Record<Arm, Snapshot> = {}
  for (const arm of o.arms) if (isApp(arm)) snaps[arm] = o.armFrozen[arm] ? await loadSnapshot(o.armFrozen[arm]) : FROZEN_SNAP
  for (const [arm, sn] of Object.entries(snaps)) console.log(`${arm}: ${sn.dir}, APP_GUIDE ${sn.APP_GUIDE.length} chars, guide.ts ${sn.sha256['guide.ts']!.slice(0, 12)}`)
  // `all` is the short sets: the long one (an hour and dollars a run) runs only when asked for.
  let scs = all.filter(s => (o.set === 'all' && s.set !== 'long') || s.set === o.set)
  if (o.scenarios) scs = scs.filter(s => o.scenarios!.includes(s.id))
  // Cheap first, so a partial result is still useful: fewer messages first, the hard set before the baseline.
  scs = [...scs].sort((a, b) => (a.set === b.set ? 0 : a.set === 'hard' ? -1 : 1) || a.messages.length - b.messages.length)
  const tasks = planTasks(scs, o)

  let spent = 0
  let reserved = 0
  let stopped = ''
  const rows: Row[] = []
  const seen = new Map<string, number[]>()
  // A run's likely cost: the costliest so far of its scenario, else the dearest per-message cost so far times its messages.
  const estimate = (sc: Scenario) => {
    const own = seen.get(sc.id)
    // Never above the per-run cap: claude stops a run there (--max-budget-usd).
    if (own?.length) return Math.min(o.runCap, Math.max(...own) * 1.15)
    const per = [...seen.entries()].flatMap(([id, cs]) => cs.map(c => c / (all.find(s => s.id === id)?.messages.length ?? 1)))
    return Math.min(o.runCap, (per.length ? Math.max(...per) * 1.5 : 0.08) * sc.messages.length + 0.03)
  }
  console.log(`${tasks.length} runs planned; budget $${o.budget}; concurrency ${o.concurrency}`)
  let next = 0
  const worker = async () => {
    while (next < tasks.length && !stopped) {
      const task = tasks[next]!
      const est = estimate(task.sc)
      if (spent + reserved + est > o.budget) {
        if (reserved > 0) {
          await new Promise(r => setTimeout(r, 2000))
          continue
        }
        stopped = `budget: $${spent.toFixed(4)} spent; the next run (${task.sc.id} ${task.arm} r${task.rep}) might cost ~$${est.toFixed(3)}, over the $${o.budget} cap; ${tasks.length - next} runs not started`
        console.log(`STOP ${stopped}`)
        break
      }
      next++
      reserved += est
      const cap = Math.max(0.05, Math.min(o.runCap, o.budget - spent - reserved + est))
      console.log(`start ${task.sc.id} ${task.arm} r${task.rep} (est $${est.toFixed(3)}, spent $${spent.toFixed(4)})`)
      const run = await runOne(task.sc, task.arm, task.rep, task.slot, o, cap, snaps[task.arm] ?? FROZEN_SNAP)
      const row: Row = { sc: task.sc, run, score: score(task.sc, run) }
      let cost = run.costUsd
      if (o.judge) {
        row.judge = await judge(task.sc, run, o)
        cost += row.judge.costUsd
      }
      reserved -= est
      spent += cost
      seen.set(task.sc.id, [...(seen.get(task.sc.id) ?? []), cost])
      rows.push(row)
      const s = row.score
      console.log(`done  ${task.sc.id} ${task.arm} r${task.rep} $${cost.toFixed(4)} ${(run.wallMs / 1000).toFixed(0)}s answered=${s.messages.filter(m => m.addressedFinal).length}/${s.messages.length} attributed=${s.messages.filter(m => m.attributed).length} checks=${s.checksOk}/${s.checksTotal}${run.timedOut ? ' TIMEOUT' : ''}${run.results.some(r => r.isError) ? ' ERROR:' + run.results.filter(r => r.isError).map(r => r.subtype).join(',') : ''}${row.judge?.error ? ' JUDGE:' + row.judge.error.slice(0, 60) : ''} | total $${spent.toFixed(4)}`)
      save(o, rows, spent, stopped, {}, snaps)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, o.concurrency) }, worker))
  save(o, rows, spent, stopped, {}, snaps)
  console.log(`total $${spent.toFixed(4)}; ${rows.length} runs; results in ${o.out}${stopped ? `; stopped: ${stopped}` : ''}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
