// The pull requests you are reviewing: every PR opened with /review, listed in the chat's panel
// (Reviews) until you mark it done. Kept in ~/.clued/reviewing.json, written whole or not at all
// (atomic.ts), for every session and folder: a PR opened with /review <link> from another folder is
// still one you are reviewing, so it is listed everywhere, named with its repository when that isn't
// this folder's. Done is local: nothing goes to GitHub. Each PR's status (open, merged, closed; its
// checks; how many comments its conversation has) is what the review last showed, or what a light
// `gh pr view` found since; new comments are those that came after you last had the review open.

import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeAtomic } from './atomic.ts'
import { parseChecks, tally } from './review.ts'
import type { Check, Gh, Pr } from './review.ts'
import { C, clip } from './text.ts'
import type { Span } from './text.ts'

export type Checks = 'fail' | 'running' | 'pass' | 'none'
/**
 * A PR you are reviewing. `comments`: its conversation's comments, as last counted; `seen`: as many as
 * there were when you last had it open. `folder`: where it was opened by number (or as the branch's
 * PR), so that folder's repository is its. `checkedAt`: when its status was last had.
 */
export type Reviewing = {
  url: string
  repo: string
  number: number
  title: string
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  isDraft?: boolean
  checks: Checks
  /** Its first failing check's name, while one fails ("test (macos)"). */
  failed?: string
  comments: number
  seen: number
  /** Who wrote the newest comment or review in its conversation (their login). */
  lastBy?: string
  openedAt: number
  checkedAt: number
  folder?: string
}

/** How many PRs the list keeps (the latest opened). */
const KEEP = 100

/** The checks in one word: any failing, else any running, else passed, else none. */
export function checksOf(checks: Check[]): Checks {
  const n = tally(checks)
  return n.fail ? 'fail' : n.running ? 'running' : n.pass ? 'pass' : 'none'
}

/** The first failing check's name, if one fails. */
export const failedOf = (checks: Check[]): string | undefined => checks.find(c => c.state === 'fail')?.name

const isEntry = (x: any): x is Reviewing => !!x && typeof x.url === 'string' && typeof x.number === 'number'

export function loadReviewing(path: string): Reviewing[] {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8'))
    if (Array.isArray(j?.reviewing))
      return j.reviewing.filter(isEntry).map((x: any) => ({
        url: x.url,
        repo: typeof x.repo === 'string' ? x.repo : '',
        number: x.number,
        title: typeof x.title === 'string' ? x.title : '',
        state: x.state === 'MERGED' || x.state === 'CLOSED' ? x.state : 'OPEN',
        ...(x.isDraft ? { isDraft: true } : {}),
        checks: ['fail', 'running', 'pass'].includes(x.checks) ? x.checks : 'none',
        ...(typeof x.failed === 'string' && x.failed ? { failed: x.failed } : {}),
        comments: Number.isFinite(x.comments) ? x.comments : 0,
        seen: Number.isFinite(x.seen) ? x.seen : 0,
        ...(typeof x.lastBy === 'string' && x.lastBy ? { lastBy: x.lastBy } : {}),
        openedAt: Number.isFinite(x.openedAt) ? x.openedAt : 0,
        checkedAt: Number.isFinite(x.checkedAt) ? x.checkedAt : 0,
        ...(typeof x.folder === 'string' ? { folder: x.folder } : {}),
      }))
  } catch {}
  return []
}

/** Writes the list (whole or not at all); false when it couldn't. */
export function saveReviewing(path: string, list: Reviewing[]): boolean {
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeAtomic(path, JSON.stringify({ reviewing: [...list].sort((a, b) => b.openedAt - a.openedAt).slice(0, KEEP) }, null, 1) + '\n')
    return true
  } catch {
    return false
  }
}

/**
 * The review is open on this PR: it is in the list (added, or brought up to date), its comments all
 * seen. Read and written again each time, so two clued windows don't undo each other's changes.
 * `opened`: just opened (else only the status changed). Undefined when nothing changed.
 */
export function noteReview(path: string, pr: Pr, comments: number | undefined, now: number, opts: { folder?: string; opened?: boolean } = {}): Reviewing[] | undefined {
  const list = loadReviewing(path)
  const was = list.find(x => x.url === pr.url)
  const count = comments ?? was?.comments ?? 0
  const next: Reviewing = {
    url: pr.url,
    repo: pr.repo,
    number: pr.number,
    title: pr.title,
    state: pr.state,
    ...(pr.isDraft ? { isDraft: true } : {}),
    checks: checksOf(pr.checks),
    ...(failedOf(pr.checks) ? { failed: failedOf(pr.checks)! } : {}),
    comments: count,
    seen: count,
    ...(was?.lastBy ? { lastBy: was.lastBy } : {}),
    openedAt: opts.opened || !was ? now : was.openedAt,
    checkedAt: now,
    ...(opts.folder ? { folder: opts.folder } : was?.folder ? { folder: was.folder } : {}),
  }
  const same = (a: Reviewing, b: Reviewing) => JSON.stringify({ ...a, checkedAt: 0 }) === JSON.stringify({ ...b, checkedAt: 0 })
  if (was && same(was, next)) return undefined
  const out = [next, ...list.filter(x => x.url !== pr.url)]
  return saveReviewing(path, out) ? out : undefined
}

/** ✓ done: the PR leaves the list (nothing goes to GitHub). */
export function markDone(path: string, url: string): Reviewing[] {
  const list = loadReviewing(path).filter(x => x.url !== url)
  saveReviewing(path, list)
  return list
}

/**
 * The status of a PR from `gh pr view --json state,isDraft,title,statusCheckRollup,comments,reviews`:
 * what of it gh gave (a field it left out keeps what was known).
 */
export type Status = Partial<Pick<Reviewing, 'state' | 'isDraft' | 'title' | 'checks' | 'failed' | 'comments' | 'lastBy'>>
export function parseStatus(json: string): Status | undefined {
  let j: any
  try {
    j = JSON.parse(json)
  } catch {
    return undefined
  }
  if (!j || typeof j !== 'object') return undefined
  const out: Status = {}
  if (typeof j.state === 'string') out.state = j.state === 'MERGED' || j.state === 'CLOSED' ? j.state : 'OPEN'
  if (typeof j.isDraft === 'boolean') out.isDraft = j.isDraft
  if (typeof j.title === 'string' && j.title.trim()) out.title = j.title.replace(/\s+/g, ' ').trim()
  if (Array.isArray(j.statusCheckRollup)) {
    const checks = parseChecks(j.statusCheckRollup)
    out.checks = checksOf(checks)
    // Present even when none fails: the one known before is gone.
    out.failed = failedOf(checks)
  }
  // The conversation as the review counts it: the comments, and the reviews that say something; and who wrote the newest.
  if (Array.isArray(j.comments) && Array.isArray(j.reviews)) {
    const said = [...j.comments, ...j.reviews.filter((r: any) => typeof r?.body === 'string' && r.body.trim() && r.state !== 'PENDING')]
    out.comments = said.length
    const at = (x: any) => String(x?.createdAt ?? x?.submittedAt ?? '')
    const newest = said.filter(x => typeof x?.author?.login === 'string').sort((a, b) => at(a).localeCompare(at(b))).at(-1)
    if (newest) out.lastBy = newest.author.login
  }
  return out
}

export const STATUS_FIELDS = 'state,isDraft,title,statusCheckRollup,comments,reviews'
/** A PR's status is looked up again after this long (only while it is open, and listed). */
export const STALE_MS = 5 * 60_000

/**
 * The listed PRs still open whose status is older than STALE_MS, looked up again with gh, one at a
 * time (at most `max`), each saved as it comes. `skip`: the PR the review has open (it is up to date).
 */
export async function refreshStatus(gh: Gh, path: string, cwd: string, now: number, opts: { skip?: string; max?: number; changed?: () => void } = {}): Promise<number> {
  const todo = loadReviewing(path)
    .filter(x => x.state === 'OPEN' && x.url !== opts.skip && now - x.checkedAt >= STALE_MS)
    .slice(0, opts.max ?? 8)
  let n = 0
  for (const x of todo) {
    const r = await gh(['pr', 'view', x.url, '--json', STATUS_FIELDS], cwd)
    const got = r.ok ? parseStatus(r.stdout) : undefined
    // Read again: the list may have changed meanwhile (marked done, opened again).
    const list = loadReviewing(path)
    const at = list.findIndex(y => y.url === x.url)
    if (at < 0) continue
    // Failed or not: not again till it is stale again.
    list[at] = { ...list[at]!, ...(got ?? {}), checkedAt: now }
    if (got?.isDraft === false) delete list[at]!.isDraft
    if (got && !got.failed) delete list[at]!.failed
    saveReviewing(path, list)
    if (got) n++
    opts.changed?.()
  }
  return n
}

/** The repositories a folder is known to be: those its git remotes name, and those of PRs opened there by number. */
export function reposOf(remotes: string | undefined, list: Reviewing[], folder: string): Set<string> {
  const out = new Set<string>()
  for (const m of (remotes ?? '').matchAll(/github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\s|$)/gi)) out.add(`${m[1]}/${m[2]}`.toLowerCase())
  for (const x of list) if (x.folder === folder && x.repo) out.add(x.repo.toLowerCase())
  return out
}

/** The list as the panel shows it: open ones first, each by when you last opened it, newest first. */
export function shownReviews(list: Reviewing[]): Reviewing[] {
  const open = (x: Reviewing) => (x.state === 'OPEN' ? 0 : 1)
  return [...list].sort((a, b) => open(a) - open(b) || b.openedAt - a.openedAt)
}

const t = (text: string, style?: Span['style'], action?: () => void): Span => ({ text, ...(style ? { style } : {}), ...(action ? { action } : {}) })

/**
 * One PR's row in the panel, `w` wide: its checks' mark (✗ failing, ● running, ✓ passed; merged and
 * closed ones dimmed, with the word), its number (with its repository when it isn't this folder's),
 * its title, and at the right how many comments came since you last opened it. Under the pointer,
 * `✓ done` at the right, which takes it off the list.
 */
export function reviewRow(x: Reviewing, w: number, opts: { here: Set<string>; isHover: boolean; open: () => void; done: () => void }): { left: Span[]; right: Span[] } {
  const isOpen = x.state === 'OPEN'
  const mark = !isOpen ? t(' ● ', { fg: C.faint }) : x.checks === 'fail' ? t(' ✗ ', { fg: C.red, bold: true }) : x.checks === 'running' ? t(' ● ', { fg: C.yellow }) : x.checks === 'pass' ? t(' ✓ ', { fg: C.green }) : t(' ○ ', { fg: C.faint })
  const other = !!x.repo && !opts.here.has(x.repo.toLowerCase())
  const name = `${other && w >= 30 ? x.repo : ''}#${x.number}`
  const dim = !isOpen
  const left: Span[] = [{ ...mark, action: opts.open }, t(name, { fg: dim ? C.faint : C.cyan, bold: !dim }, opts.open), t(` ${x.title}`, dim ? { fg: C.faint } : {}, opts.open)]
  const fresh = Math.max(0, x.comments - x.seen)
  const right: Span[] = opts.isHover
    ? [t('✓ done', { fg: C.cyan, bold: true }, opts.done)]
    : !isOpen
    ? [t(x.state === 'MERGED' ? 'merged' : 'closed', { fg: C.faint }, opts.open)]
    : fresh
    ? [t(w < 30 ? `💬${fresh}` : `💬${fresh} new`, { fg: C.magenta }, opts.open)]
    : x.isDraft && w >= 30
    ? [t('draft', { fg: C.faint }, opts.open)]
    : []
  return { left, right }
}

/** A PR as a toast names it: "#152 Add discount codes". */
export const rowName = (x: Reviewing) => clip(`#${x.number} ${x.title}`, 60)
