// The /review hint: a dim line under a message of yours that names a GitHub PR ("PR #214", "pull
// request 214", "#214" in a message about a PR, a github.com/…/pull/214 link), saying that /review
// shows it in the app. Asked straight off, Claude reads the whole PR itself (93–160k tokens in the
// eval, eval/RESULTS.md); /review shows the PR here and sends Claude only the parts asked about
// (about 10k). The message goes to Claude as it is: the PR is looked up with gh in the background
// once the message is on its way, and the line shows only when gh finds it, once per PR in a session.
// Enter in an empty box (on your latest message, or the one Alt+↑/↓ picked) or a click opens the review;
// the line Enter opens ends in a faint "· enter".

import type { Gh } from './review.ts'
import { C, cells, clipLine, clipWords, lineCells } from './text.ts'
import type { Line, Span } from './text.ts'

/** A PR a message names: its number, and for a link, the link and its repository (owner/name, lower-case). */
export type Mention = { number: number; url?: string; repo?: string }

/** A hint shown under a message (Kept.reviewHints, by turn key): when it was sent, the PR, what /review is given; used once opened. */
export type ReviewHint = { at: number; url: string; arg: string; used?: boolean }

const LINK = /https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/gi
/** "PR 214", "PR #214", "PR#214", "pull request 214", "pull-request #214". */
const NAMED = /\b(?:PRs?|pull[- ]requests?)\s*#?\s?(\d+)\b/gi
/** "gh pr view 214", and gh's other verbs on one PR. */
const GH_CMD = /\bgh\s+pr\s+(?:view|diff|checkout|checks|review|comment|merge|edit|close|reopen|ready)\s+#?(\d+)\b/gi
/** "#214" on its own: a PR only in a message that speaks of one (it could be an issue). */
const HASH = /(?<![\w&/#-])#(\d+)\b/g
const PR_WORDS = /\b(?:PRs?|pull[- ]?requests?)\b/i
/** "#214" just after these is something else. */
const NOT_A_PR = /\b(?:issues?|bugs?|tickets?|tasks?|items?|steps?|lines?|commits?)\s*$/i
/** "PR 2 weeks ago": a count, not a number. */
const A_COUNT = /^\s*(?:%|(?:weeks?|days?|hours?|minutes?|mins?|seconds?|times?)\b)/i

/** The PRs a message names, in the order it names them, each once; code blocks don't count. */
export function prMentions(text: string): Mention[] {
  const prose = text.replace(/```[\s\S]*?(?:```|$)/g, ' ')
  const found: { at: number; m: Mention }[] = []
  for (const x of prose.matchAll(LINK)) {
    const repo = `${x[1]}/${x[2]}`.toLowerCase()
    found.push({ at: x.index, m: { number: Number(x[3]), url: `https://github.com/${x[1]}/${x[2]}/pull/${x[3]}`, repo } })
  }
  // The rest of the text without its links, so a link's own digits never count twice.
  const bare = prose.replace(LINK, l => ' '.repeat(l.length))
  const add = (at: number, n: string, after: string) => {
    if (!A_COUNT.test(after)) found.push({ at, m: { number: Number(n) } })
  }
  for (const x of bare.matchAll(NAMED)) add(x.index, x[1]!, bare.slice(x.index + x[0].length))
  for (const x of bare.matchAll(GH_CMD)) add(x.index, x[1]!, '')
  if (PR_WORDS.test(bare))
    for (const x of bare.matchAll(HASH)) if (!NOT_A_PR.test(bare.slice(0, x.index))) add(x.index, x[1]!, bare.slice(x.index + x[0].length))
  const seen = new Set<string>()
  return found
    .sort((a, b) => a.at - b.at)
    .map(f => f.m)
    .filter(m => m.number > 0 && m.number < 1e7)
    .filter(m => {
      const k = m.url?.toLowerCase() ?? `#${m.number}`
      return !seen.has(k) && !!seen.add(k)
    })
}

/** What /review is given for it: the number for a PR of this folder's repositories (`here`), else its link. */
export const reviewArg = (m: Mention, here: ReadonlySet<string>) => (m.url && !here.has(m.repo!) ? m.url : String(m.number))

/** The hint's words. */
export const hintText = (arg: string) => `Tip: /review ${arg} shows this PR here; Claude sees only the parts you ask about`

/** The same link, however it was written. */
export const sameUrl = (a: string, b: string) => a.replace(/\/+$/, '').toLowerCase() === b.replace(/\/+$/, '').toLowerCase()

/** The hint of a message (by its key and time: two messages can have the same words), if it has one. */
export function hintFor(hints: Record<string, ReviewHint> | undefined, key: string, at: number): ReviewHint | undefined {
  const h = hints?.[key]
  return h && Math.abs(h.at - at) < 10 * 60_000 ? h : undefined
}

/** The key cue at the end of the hint Enter opens: fainter than the hint, as the app's other key cues. */
export const ENTER_CUE = ' · enter'

/**
 * The hint's line: dim, the command in its colour, all of it opening the review. `enter`: Enter opens
 * this one (see enterHint in main.ts), and the line ends in a faint "· enter". One line of at most
 * `width` cells: the words are cut (at a word where they can be), never the cue.
 */
export function hintLine(arg: string, open: () => void, opts: { width?: number; enter?: boolean } = {}): Line {
  const cue: Span[] = opts.enter ? [{ text: ENTER_CUE, style: { fg: C.faint }, action: open }] : []
  const room = (opts.width ?? Infinity) - lineCells(cue)
  const head: Line = [
    { text: 'Tip: ', style: { fg: C.faint }, action: open },
    { text: `/review ${arg}`, style: { fg: C.cyan }, action: open },
  ]
  const rest = ' shows this PR here; Claude sees only the parts you ask about'
  const left = room - lineCells(head)
  const words = cells(rest) <= left ? rest : clipWords(rest, left).replace(/;…$/, '…')
  if (!words.trim() && left < cells(rest)) return [...clipLine(head, room), ...cue]
  return [...head, { text: words, style: { fg: C.gray }, action: open }, ...cue]
}

/** How many PRs of one message are looked up, at most. */
const MAX_LOOKUPS = 3

/**
 * Finds a message's PR with gh: `gh pr view <number or link> --json number,url`, in the background.
 * Each PR is looked up once in the app's life (what gh said is kept, found or not); once gh is found
 * missing, nothing more is looked up.
 */
export class PrFinder {
  #gh: Gh
  #known = new Map<string, Promise<string | undefined>>()
  #noGh = false
  constructor(gh: Gh) {
    this.#gh = gh
  }

  /** The link of the PR, as gh gives it, or undefined: gh missing, signed out, no such PR, not a GitHub repository. */
  lookUp(m: Mention, cwd: string): Promise<string | undefined> {
    if (this.#noGh) return Promise.resolve(undefined)
    const key = m.url ? m.url.toLowerCase() : `${cwd}#${m.number}`
    let p = this.#known.get(key)
    if (!p) {
      p = this.#gh(['pr', 'view', m.url ?? String(m.number), '--json', 'number,url'], cwd).then(r => {
        if (r.missing) this.#noGh = true
        if (!r.ok) return undefined
        try {
          const j = JSON.parse(r.stdout) as { number?: unknown; url?: unknown }
          return j.number === m.number && typeof j.url === 'string' && /\/pull\/\d+$/.test(j.url) ? j.url : undefined
        } catch {
          return undefined
        }
      })
      this.#known.set(key, p)
    }
    return p
  }

  /**
   * The hint for a message, if it gets one: its first PR (of the first few named) that gh finds and
   * that `isKnown` doesn't already have (a hint shown in this session, a PR reviewed in it).
   */
  async hint(text: string, cwd: string, here: ReadonlySet<string>, isKnown: (url: string) => boolean): Promise<{ url: string; arg: string } | undefined> {
    for (const m of prMentions(text).slice(0, MAX_LOOKUPS)) {
      if (m.url && isKnown(m.url)) continue
      const url = await this.lookUp(m, cwd)
      if (url && !isKnown(url)) return { url, arg: reviewArg(m, here) }
    }
    return undefined
  }
}
