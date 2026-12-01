// /review's conversation: what people said on the pull request, from gh. The PR's comments and its
// reviews' summaries (one GraphQL query, paged), the review threads on its lines, and for a failing
// GitHub Actions check the few lines of its log that say why (`gh run view --log-failed`). Here they
// are parsed, and each comment drawn: a coloured initial, the name in bold, the body as Markdown under
// it, a faint rule down the left; folded, a thread is one row. Where they go is review.ts's layout.

import { markdown } from './markdown.ts'
import { C, cells, clip, lineCells, pad } from './text.ts'
import type { Line, Span, Style } from './text.ts'
import type { Gh } from './review.ts'

// ---- What gh gives ---------------------------------------------------------------------------

/** One comment: a PR comment, a review's summary (with its state), or a comment in a thread. */
export type Note = { login: string; isBot: boolean; body: string; at: string; url: string; state?: string }
export type Side = 'LEFT' | 'RIGHT'
export type Thread = {
  id: string
  path: string
  /** The line it is on now (null when outdated, or on the whole file); RIGHT counts the new file's lines, LEFT the old's. */
  line: number | null
  startLine: number | null
  originalLine: number | null
  side: Side
  isResolved: boolean
  isOutdated: boolean
  notes: Note[]
  /** Its comments, all of them (only the first 100 are fetched). */
  total: number
}
/** The PR's conversation (comments and reviews with words, oldest first) and its review threads. */
export type Talk = { comments: Note[]; threads: Thread[] }

const str = (x: unknown) => (typeof x === 'string' ? x : '')
const arr = (x: unknown): any[] => (Array.isArray(x) ? x : [])
const int = (x: unknown) => (typeof x === 'number' && Number.isInteger(x) ? x : null)

/** A comment from GraphQL; a bot by its type, or a login ending [bot] (shown without it). */
export function noteOf(n: any, state?: string): Note {
  const raw = str(n?.author?.login) || 'ghost'
  const isBot = n?.author?.__typename === 'Bot' || /\[bot\]$/.test(raw)
  return { login: raw.replace(/\[bot\]$/, ''), isBot, body: str(n?.body).replace(/\r/g, ''), at: str(n?.createdAt) || str(n?.submittedAt), url: str(n?.url), ...(state ? { state } : {}) }
}

export function threadOf(n: any): Thread {
  const notes = arr(n?.comments?.nodes).map(c => noteOf(c))
  return {
    id: str(n?.id) || `${str(n?.path)}:${int(n?.originalLine) ?? ''}:${notes[0]?.url ?? ''}`,
    path: str(n?.path),
    line: int(n?.line),
    startLine: int(n?.startLine),
    originalLine: int(n?.originalLine),
    side: n?.diffSide === 'LEFT' ? 'LEFT' : 'RIGHT',
    isResolved: !!n?.isResolved,
    isOutdated: !!n?.isOutdated,
    notes,
    total: Math.max(notes.length, int(n?.comments?.totalCount) ?? 0),
  }
}

const NODES = 'author { __typename login } body createdAt url'
const PAGE = 'pageInfo { hasNextPage endCursor }'
/** One query for every page: each connection asked for only while it has more (its @include). */
const TALK_QUERY = `query($owner: String!, $name: String!, $number: Int!, $comments: String, $reviews: String, $threads: String, $c: Boolean!, $r: Boolean!, $t: Boolean!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      comments(first: 100, after: $comments) @include(if: $c) { ${PAGE} nodes { ${NODES} } }
      reviews(first: 100, after: $reviews) @include(if: $r) { ${PAGE} nodes { author { __typename login } body state submittedAt url } }
      reviewThreads(first: 50, after: $threads) @include(if: $t) { ${PAGE} nodes { id isResolved isOutdated path line originalLine startLine diffSide comments(first: 100) { totalCount nodes { ${NODES} } } } }
    }
  }
}`

type Conn = 'comments' | 'reviews' | 'threads'
/** One page of the query's answer: what came, and where each connection goes on (when it does). */
export function parseTalkPage(json: string): { comments: Note[]; reviews: Note[]; threads: Thread[]; next: Partial<Record<Conn, string>> } {
  const j = JSON.parse(json)
  const pr = j?.data?.repository?.pullRequest
  if (!pr || typeof pr !== 'object') throw new Error(str(arr(j?.errors)[0]?.message) || 'no pull request in the answer')
  const next: Partial<Record<Conn, string>> = {}
  const more = (c: any, name: Conn) => c?.pageInfo?.hasNextPage && str(c.pageInfo.endCursor) && (next[name] = str(c.pageInfo.endCursor))
  more(pr.comments, 'comments')
  more(pr.reviews, 'reviews')
  more(pr.reviewThreads, 'threads')
  return {
    comments: arr(pr.comments?.nodes).map(n => noteOf(n)),
    reviews: arr(pr.reviews?.nodes).map(n => noteOf(n, str(n?.state))),
    threads: arr(pr.reviewThreads?.nodes).map(threadOf).filter(t => t.path && t.notes.length),
    next,
  }
}

/** The conversation: the comments and the reviews that say something, oldest first. */
export function conversation(comments: Note[], reviews: Note[]): Note[] {
  const said = reviews.filter(r => r.body.trim() && r.state !== 'PENDING')
  return [...comments, ...said].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
}

/** The PR's host, owner and name, from its link. */
export function repoOf(url: string): { host: string; owner: string; name: string } | undefined {
  const m = url.match(/^https?:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\//)
  return m ? { host: m[1]!, owner: m[2]!, name: m[3]! } : undefined
}

/** Every page of the PR's comments, reviews and threads (at most 20 rounds), or why not. */
export async function fetchTalk(gh: Gh, pr: { url: string; number: number }, cwd: string): Promise<Talk | { error: string }> {
  const repo = repoOf(pr.url)
  if (!repo) return { error: 'The PR has no link to ask GitHub about.' }
  const base = ['api', 'graphql', ...(repo.host !== 'github.com' ? ['--hostname', repo.host] : []), '-f', `query=${TALK_QUERY}`, '-f', `owner=${repo.owner}`, '-f', `name=${repo.name}`, '-F', `number=${pr.number}`]
  const comments: Note[] = []
  const reviews: Note[] = []
  const threads: Thread[] = []
  let want: Partial<Record<Conn, string | null>> = { comments: null, reviews: null, threads: null }
  for (let round = 0; round < 20 && Object.keys(want).length; round++) {
    const args = [...base]
    for (const [flag, c] of [['c', 'comments'], ['r', 'reviews'], ['t', 'threads']] as const) {
      args.push('-F', `${flag}=${c in want}`)
      if (want[c]) args.push('-f', `${c}=${want[c]}`)
    }
    const r = await gh(args, cwd)
    if (!r.ok) return { error: r.missing ? 'gh isn\'t there any more.' : clip(r.stderr.trim().split('\n').find(l => l.trim())?.replace(/^gh: /, '') || 'gh api graphql failed', 200) }
    let page
    try {
      page = parseTalkPage(r.stdout)
    } catch (e) {
      return { error: `GitHub's answer had no comments in it: ${clip((e as Error).message, 120)}` }
    }
    if ('comments' in want) comments.push(...page.comments)
    if ('reviews' in want) reviews.push(...page.reviews)
    if ('threads' in want) threads.push(...page.threads)
    want = Object.fromEntries(Object.entries(page.next).filter(([c]) => c in want))
  }
  return { comments: conversation(comments, reviews), threads }
}

// ---- A failing check's log ------------------------------------------------------------------------

/** A GitHub Actions run (and job) from a check's link; undefined for any other check. */
export function runOf(url: string | undefined): { run: string; job?: string } | undefined {
  const m = url?.match(/\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/)
  return m ? { run: m[1]!, ...(m[2] ? { job: m[2] } : {}) } : undefined
}

/**
 * What a failing check's log says: the lines that show the failure, and the step it failed in; the
 * log's lines (`all`, noise taken off) and where in them the failure starts (`at`), for `? explain failure`.
 */
export type Log = { lines: string[]; step?: string; all?: string[]; at?: number } | { error: string } | { loading: true }

/** `gh run view --log-failed`'s lines: job, step and time taken off, colours too. */
export function logLines(text: string, job?: string): { step: string; text: string }[] {
  const out: { step: string; text: string; job: string }[] = []
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const parts = raw.split('\t')
    const [jobName, step, rest] = parts.length >= 3 ? [parts[0]!, parts[1]!, parts.slice(2).join('\t')] : ['', '', raw]
    const line = rest.replace(/^﻿/, '').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\t/g, '  ').trimEnd()
    out.push({ job: jobName, step, text: line })
  }
  const mine = job ? out.filter(l => l.job === job) : []
  return (mine.length ? mine : out).map(({ step, text }) => ({ step, text }))
}

const NOISE = /^\s*(##\[(group|endgroup|debug)\]|::(group|endgroup|debug)::|Post job cleanup|Cleaning up orphan)|^\s*$/
const EXIT = /Process completed with exit code|^\s*Error: Process completed/
/** Lines that start a failure, best first. */
const STRONG = /^\s*(FAIL|FAILED|not ok)\b|✗|✖|❌|\bAssertionError\b|\bAssertError\b|panicked at|^\s*Traceback|\berror TS\d+|^\s*●\s|^\s*-{3,} FAIL/
/** Lines that start the next test's failure: where one failure's lines end. */
const NEXT = /^\s*(FAIL|FAILED|not ok)\b|✗|✖|❌|^\s*●\s/
const WEAK = /\b\w*Error\b:|\berror(\[\w+\])?:|##\[error\]|npm ERR!|\bfailed\b/i
/** Lines that say more about one: what was expected, what came, where. */
const DETAIL = /Expected|Received|\bexpected\b|\bactual\b|^\s+at\s|^\s+[-+]\s|assert|Error\b|^\s+\S+:\d+|^\s+File "/i

/**
 * The 2 to 4 lines of a failing log that show the failure: the first line that starts one (a FAIL, an
 * assertion, ✗, not ok, an error…), then the lines after it that say more (Expected, Received, at …).
 * With none of those, the last lines before the step gave up. Indents kept, the common one taken off.
 */
export function failureLines(lines: { step: string; text: string }[]): { lines: string[]; step?: string; at: number } {
  const rows = lines.filter(l => !NOISE.test(l.text))
  const real = rows.filter(l => !EXIT.test(l.text))
  let at = real.findIndex(l => STRONG.test(l.text))
  if (at < 0) at = real.findIndex(l => WEAK.test(l.text))
  let picked: { step: string; text: string }[]
  if (at < 0) picked = real.slice(-3)
  else {
    picked = [real[at]!]
    for (let k = at + 1; k < Math.min(real.length, at + 12) && picked.length < 4 && !NEXT.test(real[k]!.text); k++) if (DETAIL.test(real[k]!.text)) picked.push(real[k]!)
    for (let k = at + 1; picked.length < 2 && k < real.length; k++) if (!picked.includes(real[k]!)) picked.push(real[k]!)
    picked.sort((a, b) => real.indexOf(a) - real.indexOf(b))
  }
  const indent = Math.min(...picked.map(l => l.text.match(/^ */)![0].length))
  const step = (at >= 0 ? real[at]?.step : picked.at(-1)?.step) || undefined
  return { lines: picked.map(l => clip(l.text.slice(indent), 300)), ...(step ? { step } : {}), at: Math.max(0, lines.indexOf(picked[0]!)) }
}

/** The failing lines of a GitHub Actions check (its job's, when the link names it), or why not. */
export async function fetchLog(gh: Gh, prUrl: string, check: { name: string; url?: string }, cwd: string): Promise<Log> {
  const run = runOf(check.url)
  const repo = repoOf(prUrl)
  if (!run || !repo) return { error: 'Not a GitHub Actions check: no log to show.' }
  const r = await gh(['run', 'view', run.run, '--log-failed', ...(run.job ? ['--job', run.job] : []), '-R', `${repo.host === 'github.com' ? '' : `${repo.host}/`}${repo.owner}/${repo.name}`], cwd)
  if (!r.ok) return { error: `Couldn't fetch the log${r.missing ? '' : `: ${clip(r.stderr.trim().split('\n').find(l => l.trim())?.replace(/^gh: /, '') || 'gh run view failed', 120)}`}` }
  const all = logLines(r.stdout, run.job ? undefined : check.name).filter(l => !NOISE.test(l.text))
  const found = failureLines(all)
  return found.lines.length ? { ...found, all: all.map(l => l.text) } : { error: 'The log has no lines that say what failed.' }
}

// ---- Drawing ----------------------------------------------------------------------------------

const t = (text: string, style?: Style, action?: () => void): Span => (action ? { text, ...(style ? { style } : {}), action } : { text, ...(style ? { style } : {}) })
export const DIM: Style = { fg: 243 }
export const EDGE: Style = { fg: 240 }
const WHITE = 255
/** A resolved thread's mark: a dim green. */
export const RESOLVED: Style = { fg: 71 }
export const SEL_BG = 237

/** A person's colour, the same for a name every time. */
const PALETTE = [C.blue, C.magenta, 179, C.cyan, C.green, 209, 141, 37]
export function colourOf(login: string): number {
  let h = 0
  for (const ch of login) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  return PALETTE[h % PALETTE.length]!
}
/**
 * A person: a coloured block with their initial, their name in bold in that colour; the author and
 * bot tags. A bot gets its colour from the palette like anyone (never grey): its tag says it is one.
 */
export function personSpans(login: string, opts: { author?: boolean; bot?: boolean } = {}): Span[] {
  const fg = colourOf(login)
  const initial = [...login.replace(/^app\//, '')][0]?.toUpperCase() ?? '?'
  return [
    t(` ${initial} `, { bg: fg, fg: 16, bold: true }),
    t(` ${login}`, { fg, bold: true }),
    ...(opts.author ? [t(' '), t(' author ', { bg: C.magenta, fg: 16, bold: true })] : []),
    ...(opts.bot ? [t(' '), t(' bot ', { bg: fg, fg: 16 })] : []),
  ]
}

/** A review's state as a tag after the name: ✓ approved, ✎ changes requested. */
export function stateSpans(state: string | undefined): Span[] {
  if (state === 'APPROVED') return [t('  ✓ approved', { fg: C.green })]
  if (state === 'CHANGES_REQUESTED') return [t('  ✎ changes requested', { fg: C.red })]
  if (state === 'DISMISSED') return [t('  dismissed', DIM)]
  return []
}

/** A comment's first words, on one line: the Markdown marks off, a suggestion named. */
export function gist(body: string): string {
  return body
    .replace(/```suggestion[^\n]*\n[\s\S]*?(```|$)/g, ' (suggested change) ')
    .replace(/```[^\n]*\n([\s\S]*?)(```|$)/g, ' $1 ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(\*\*|__|`|~~)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** `text` cut to `w` cells, at a word when it can be, with … after it. */
export function cut(text: string, w: number): string {
  if (cells(text) <= w) return text
  if (w <= 1) return w === 1 ? '…' : ''
  const head = clip(text, w).replace(/…$/, '')
  const atWord = head.replace(/\s+\S*$/, '')
  const keep = cells(atWord) >= (w - 1) * 0.6 ? atWord : head
  return keep.replace(/[\s,.;:·]+$/, '') + '…'
}

/**
 * A comment's body as Markdown in `w` cells, plain text white. A ```suggestion block becomes a small
 * diff, "suggested change": the lines it replaces (`replaced`, when known) and the ones it offers.
 */
export function bodyLines(n: Note, w: number, path?: string, replaced?: { from: number; lines: string[] }): Line[] {
  let src = n.body.trim()
  if (!src) return [[t('(no words)', { ...DIM, italic: true })]]
  src = src.replace(/```suggestion[^\n]*\n([\s\S]*?)(?:```|$)/g, (_, body: string) => {
    const offered = body.replace(/\n$/, '').split('\n')
    const gone = replaced?.lines ?? []
    const from = replaced?.from ?? 1
    const name = path ?? 'file'
    const hunk = [`--- a/${name}`, `+++ b/${name}`, `@@ -${from},${gone.length} +${from},${offered.length} @@`, ...gone.map(l => `-${l}`), ...offered.map(l => `+${l}`)].join('\n')
    return `\n\n*suggested change*\n\`\`\`diff\n${hunk}\n\`\`\`\n`
  })
  return markdown(src, Math.max(10, w)).map(l => l.map(s => (s.style?.fg == null && s.style?.bg == null ? { ...s, style: { ...s.style, fg: WHITE } } : s)))
}

export type NoteOpts = { author: string; now: number; since: (iso: string, now: number) => string }
/** A comment's head: initial, name, tags, its time; then its body under the name. */
export function noteHead(n: Note, o: NoteOpts, extra: Span[] = []): Span[] {
  const when = n.at ? o.since(n.at, o.now) : ''
  return [...personSpans(n.login, { author: n.login === o.author && !n.isBot, bot: n.isBot }), ...stateSpans(n.state), ...extra, ...(when ? [t(` · ${when}`, DIM)] : [])]
}

/**
 * A folded comment or thread, on one row of `w` cells: ▸, the first comment's person and tags,
 * "+2 replies", the first words cut with …; `right` (when selected: "c unfold") at the row's end.
 */
export function shutRow(n: Note, replies: number, w: number, o: NoteOpts, opts: { tags?: Span[]; right?: Span[]; isResolved?: boolean } = {}): Line {
  const lead: Span[] = [t('▸ ', DIM), ...personSpans(n.login, { author: n.login === o.author && !n.isBot, bot: n.isBot }), ...stateSpans(n.state)]
  if (opts.isResolved) lead.push(t('  ✓ resolved', RESOLVED))
  if (opts.tags) lead.push(...opts.tags)
  if (replies) lead.push(t(`  +${replies} repl${replies > 1 ? 'ies' : 'y'}`, DIM))
  lead.push(t('  '))
  const right = opts.right ?? []
  const room = w - lineCells(lead) - (right.length ? lineCells(right) + 2 : 0)
  const words = room >= 4 ? [t(cut(gist(n.body), room), { fg: opts.isResolved ? 245 : 250 })] : []
  const left = [...lead, ...words]
  return right.length ? [...left, pad(w - lineCells(left) - lineCells(right)), ...right] : left
}
