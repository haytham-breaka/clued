// /review: a GitHub pull request, reviewed in the chat's place. Everything comes from the gh CLI
// (`gh pr view --json`, `gh pr diff`), fetched in the background: the view opens at once on a loading
// state. It shows the PR's overview (who, where, state, reviews, its description and its checks),
// then every file's diff in one scroll, each under its bar; the panel lists the files and the checks.
// What people said (review-talk.ts) comes in beside it: the PR's conversation in the overview, each
// review thread under the line it is on, the few log lines that show why a check failed. Threads and
// comments fold (c, C, a click on their head) and n / N go from one to the next. Files marked viewed
// are kept per PR and head commit in ~/.clued/reviews.json. Nothing of the PR goes to Claude until you
// ask about one part of it (review-ask.ts): a thread, a comment, a failing check, lines you pick, or
// the whole PR by name; the status line says what Claude has seen. Notes (review-notes.ts) collect on
// lines, threads and comments and go to Claude together, only when you send them. Replies drafted (by
// Claude aside, or by you) wait in their thread until you post them, after a y; so does resolving a thread.

import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeAtomic } from './atomic.ts'
import { K } from './code.ts'
import { markdown } from './markdown.ts'
import { patchLines, parsePatch, SPLIT_AT } from './patch.ts'
import type { PatchFile, PatchLine } from './patch.ts'
import { attachSpans, checkoutOf, commentPart, diffPart, failureParts, findLine, flat, lineAt, postReply, prRef, resolveThread, threadParts, whoAmI, wholeParts } from './review-ask.ts'
import type { Ask, AskWhere, Checkout, Git, LineAt, Part } from './review-ask.ts'
import { convKey, convRows, inputRows } from './review-inline.ts'
import type { Conv, Input, Qa, QaState, ReviewNote } from './review-inline.ts'
import { noteInputRows, noteKey, noteRows, notesCount, notesParts, SEND_KEY, sendRows } from './review-notes.ts'
import { chapterLabel, chapterRows, GUIDE_TITLE, groupFiles, guideParts, guideRow, isBig } from './review-guide.ts'
import type { Group, Guide } from './review-guide.ts'
import { bodyLines, colourOf, DIM, EDGE, fetchLog, fetchTalk, noteHead, personSpans, RESOLVED, runOf, SEL_BG, shutRow } from './review-talk.ts'
import type { Log, Note, NoteOpts, Talk, Thread } from './review-talk.ts'
import { C, cells, charCells, clip, clipLine, clipWords, lineCells, pad, wrap } from './text.ts'
import type { Line, Span, Style } from './text.ts'

// ---- What /review is asked for ---------------------------------------------------------

/** What `/review <arg>` names: '' the PR of the current branch, a number, or a PR's link. */
export type Ref = { arg: string; number?: number; url?: string }

const PR_URL = /^(https?:\/\/[^/\s]+\/[^/\s]+\/[^/\s]+\/pull\/(\d+))(?:[/?#]\S*)?$/

export function parseRef(arg: string): Ref | { error: string } {
  const a = arg.trim()
  if (!a) return { arg: '' }
  const n = a.match(/^#?(\d+)$/)
  if (n) return { arg: n[1]!, number: Number(n[1]) }
  const u = a.match(PR_URL)
  if (u) return { arg: u[1]!, number: Number(u[2]), url: u[1]! }
  return { error: 'Usage: /review (the PR of this branch), /review 152, or /review <link to a PR>' }
}

/** How the PR is named before it has loaded. */
export const refLabel = (r: Ref) => (r.number ? `PR #${r.number}` : 'PR of this branch')

// ---- gh -------------------------------------------------------------------------------------

export type GhResult = { ok: boolean; stdout: string; stderr: string; missing?: boolean }
export type Gh = (args: string[], cwd: string) => Promise<GhResult>

/** gh as a background process: never a prompt, no colours, no update notice. CLUED_GH names another gh (tests). */
export function ghRunner(bin = process.env.CLUED_GH || 'gh'): Gh {
  return (args, cwd) =>
    new Promise(done => {
      const env = { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', CLICOLOR: '0', GH_PAGER: '', PAGER: 'cat' }
      execFile(bin, args, { cwd, env, maxBuffer: 256 * 1024 * 1024, timeout: 120_000 }, (err: any, stdout, stderr) => {
        if (err?.code === 'ENOENT') return done({ ok: false, stdout: '', stderr: '', missing: true })
        done({ ok: !err, stdout: String(stdout ?? ''), stderr: String(stderr || (err && !Number.isInteger(err.code) ? err.message : '')) })
      })
    })
}

/** What went wrong, in words, with what to do about it. */
export function ghError(r: GhResult, ref: Ref): { title: string; hint: string } {
  const e = r.stderr.trim()
  if (r.missing) return { title: 'The GitHub CLI (gh) isn\'t installed.', hint: 'Install it from cli.github.com, run gh auth login, then r here to try again.' }
  if (/gh auth login|GH_TOKEN|not logged in|authentication required|HTTP 401|Bad credentials/i.test(e)) return { title: 'gh isn\'t signed in to GitHub.', hint: 'Run gh auth login in a terminal, then r here to try again.' }
  if (/not a git repository/i.test(e)) return { title: 'This folder isn\'t a git repository.', hint: ref.url ? 'r tries again.' : '/review 152 needs one with a GitHub remote; /review <link to a PR> works from anywhere.' }
  if (/no git remotes|none of the git remotes|not a known GitHub host|could not determine base repo/i.test(e)) return { title: 'This repository has no GitHub remote.', hint: '/review <link to a PR> works from anywhere.' }
  const branch = e.match(/no (?:open )?pull requests? found for branch "([^"]+)"/i)
  if (branch) return { title: `No pull request for the branch ${branch[1]}.`, hint: 'Push it and open one (gh pr create), or name one: /review 152.' }
  if (/could not determine current branch|detached HEAD/i.test(e)) return { title: 'This folder isn\'t on a branch.', hint: 'Name the PR: /review 152, or /review <link to a PR>.' }
  if (/Could not resolve to a PullRequest|Could not resolve to a Repository|HTTP 404/i.test(e)) return { title: ref.number ? `No pull request #${ref.number} here.` : 'No such pull request.', hint: 'Check the number or the link; r tries again.' }
  const first = e.split('\n').find(l => l.trim()) ?? 'it gave no reason'
  return { title: `gh couldn't load the PR: ${clip(first.trim(), 200)}`, hint: 'r tries again.' }
}

// ---- The PR, as gh gives it ----------------------------------------------------------------

export const PR_FIELDS = 'number,title,url,author,headRefName,baseRefName,state,isDraft,additions,deletions,changedFiles,body,createdAt,headRefOid,latestReviews,reviewRequests,statusCheckRollup,files'

export type CheckState = 'pass' | 'fail' | 'running' | 'queued' | 'skipped' | 'neutral' | 'cancelled'
export type Check = { name: string; state: CheckState; startedAt?: string; completedAt?: string; url?: string }
export type Review = { login: string; state: string }
export type PrFile = { path: string; additions: number; deletions: number }
export type Pr = {
  number: number
  title: string
  url: string
  /** owner/repo, from the link. */
  repo: string
  author: string
  isBot: boolean
  head: string
  base: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  isDraft: boolean
  additions: number
  deletions: number
  changedFiles: number
  body: string
  createdAt: string
  headSha: string
  reviews: Review[]
  requested: string[]
  checks: Check[]
  files: PrFile[]
}

const str = (x: unknown) => (typeof x === 'string' ? x : '')
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0)
const arr = (x: unknown): any[] => (Array.isArray(x) ? x : [])

/** `gh pr view --json` → a Pr; throws on text that isn't one. */
export function parsePr(json: string): Pr {
  const j = JSON.parse(json)
  if (!j || typeof j !== 'object' || typeof j.number !== 'number') throw new Error('not a pull request')
  const url = str(j.url)
  const repo = url.match(/^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\//)?.[1] ?? ''
  const login = str(j.author?.login) || 'ghost'
  const state = j.state === 'MERGED' || j.state === 'CLOSED' ? j.state : 'OPEN'
  return {
    number: j.number,
    title: str(j.title).replace(/\s+/g, ' ').trim(),
    url,
    repo,
    author: login,
    isBot: !!j.author?.is_bot || /\[bot\]$/.test(login) || login.startsWith('app/'),
    head: str(j.headRefName),
    base: str(j.baseRefName),
    state,
    isDraft: !!j.isDraft,
    additions: num(j.additions),
    deletions: num(j.deletions),
    changedFiles: num(j.changedFiles),
    body: str(j.body).replace(/\r/g, ''),
    createdAt: str(j.createdAt),
    headSha: str(j.headRefOid),
    reviews: arr(j.latestReviews).map(r => ({ login: str(r?.author?.login) || 'ghost', state: str(r?.state) })).filter(r => r.state && r.state !== 'PENDING'),
    requested: arr(j.reviewRequests).map(r => str(r?.login) || str(r?.slug) || str(r?.name)).filter(Boolean),
    checks: parseChecks(arr(j.statusCheckRollup)),
    files: arr(j.files).map(f => ({ path: str(f?.path), additions: num(f?.additions), deletions: num(f?.deletions) })).filter(f => f.path),
  }
}

/**
 * statusCheckRollup → checks: check runs and commit statuses alike. A check run again (a re-run, a
 * second workflow run on the same commit) comes once, its latest.
 */
export function parseChecks(rollup: any[]): Check[] {
  const latest = new Map<string, Check>()
  for (const c of rollup) {
    if (!c || typeof c !== 'object') continue
    const isStatus = c.__typename === 'StatusContext' || ('context' in c && !('conclusion' in c))
    const name = str(isStatus ? c.context : c.name) || 'check'
    let state: CheckState
    if (isStatus) {
      const s = str(c.state).toUpperCase()
      state = s === 'SUCCESS' ? 'pass' : s === 'FAILURE' || s === 'ERROR' ? 'fail' : s === 'PENDING' || s === 'EXPECTED' ? 'running' : 'neutral'
    } else {
      const st = str(c.status).toUpperCase()
      const co = str(c.conclusion).toUpperCase()
      if (st && st !== 'COMPLETED') state = st === 'IN_PROGRESS' ? 'running' : 'queued'
      else state = co === 'SUCCESS' ? 'pass' : co === 'SKIPPED' ? 'skipped' : co === 'NEUTRAL' ? 'neutral' : co === 'CANCELLED' ? 'cancelled' : co === 'STALE' ? 'neutral' : co ? 'fail' : 'queued'
    }
    const check: Check = { name, state, ...(str(c.startedAt) ? { startedAt: str(c.startedAt) } : {}), ...(str(c.completedAt) && !str(c.completedAt).startsWith('0001') ? { completedAt: str(c.completedAt) } : {}), ...(str(c.detailsUrl || c.targetUrl) ? { url: str(c.detailsUrl || c.targetUrl) } : {}) }
    const key = `${str(c.workflowName)}\0${name}`
    const was = latest.get(key)
    if (!was || (check.startedAt ?? '') >= (was.startedAt ?? '')) latest.set(key, check)
  }
  return [...latest.values()]
}

/** How long a check took (or has run so far): 48s, 2m 14s, 1h 05m. */
export function duration(c: Check, now: number): string {
  const from = c.startedAt ? Date.parse(c.startedAt) : NaN
  const to = c.completedAt ? Date.parse(c.completedAt) : c.state === 'running' ? now : NaN
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return ''
  const s = Math.round((to - from) / 1000)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`
}

/** How long ago: 5m ago, 3h ago, 2d ago. */
export function since(iso: string, now: number): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const m = Math.max(0, Math.round((now - t) / 60_000))
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : m < 60 * 24 * 60 ? `${Math.round(m / 1440)}d ago` : iso.slice(0, 10)
}

/** The checks counted: failing, running (queued too), passed, skipped and the rest. */
export function tally(checks: Check[]) {
  const n = { fail: 0, running: 0, pass: 0, other: 0 }
  for (const c of checks) {
    if (c.state === 'fail') n.fail++
    else if (c.state === 'running' || c.state === 'queued') n.running++
    else if (c.state === 'pass') n.pass++
    else n.other++
  }
  return n
}

// ---- Files: the PR's list, with each one's diff ----------------------------------------------

export type ReviewFile = { path: string; additions: number; deletions: number; patch?: PatchFile }

/** The PR's files in GitHub's order, each with its part of the diff (a file only in the diff comes last). */
export function mergeFiles(list: PrFile[], patches: PatchFile[] | undefined): ReviewFile[] {
  const byPath = new Map((patches ?? []).map(p => [p.path, p]))
  const out: ReviewFile[] = list.map(f => {
    const p = byPath.get(f.path)
    byPath.delete(f.path)
    return p ? { path: f.path, additions: p.added, deletions: p.removed, patch: p } : { ...f }
  })
  for (const p of byPath.values()) out.push({ path: p.path, additions: p.added, deletions: p.removed, patch: p })
  return out
}

// ---- Viewed files, kept per PR and head commit -----------------------------------------------

type Store = { viewed: Record<string, string[]> }
/** How many PRs' viewed files the store keeps (the latest ones). */
const KEEP_PRS = 200

export const viewedKey = (pr: Pr) => `${pr.repo}#${pr.number}@${pr.headSha}`

function readStore(path: string): Store {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8'))
    if (j && typeof j.viewed === 'object' && j.viewed) return { viewed: j.viewed }
  } catch {}
  return { viewed: {} }
}

export function loadViewed(path: string, key: string): Set<string> {
  const v = readStore(path).viewed[key]
  return new Set(Array.isArray(v) ? v.filter(x => typeof x === 'string') : [])
}

/** Writes this PR's viewed files (whole or not at all: see atomic.ts); false when it couldn't. */
export function saveViewed(path: string, key: string, viewed: Set<string>): boolean {
  const s = readStore(path)
  delete s.viewed[key]
  if (viewed.size) s.viewed[key] = [...viewed].sort()
  const keys = Object.keys(s.viewed)
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_PRS))) delete s.viewed[k]
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeAtomic(path, JSON.stringify(s, null, 1) + '\n')
    return true
  } catch {
    return false
  }
}

// ---- The view ----------------------------------------------------------------------------

export type Failure = { title: string; hint: string }
export type View = {
  ref: Ref
  cwd: string
  /** The PR's overview: loading until gh answers, then ready or failed. */
  pr?: Pr
  failed?: Failure
  /** The diff: loading after the overview, then its files (or why it couldn't load). */
  files?: ReviewFile[]
  diffFailed?: string
  isLoading: boolean
  /** A refresh (r) is on its way: what is shown stays until it comes. */
  isRefreshing: boolean
  /** The first body line shown (the pinned bar above it), in the layout at `width`. */
  top: number
  width: number
  /** Body rows shown under the pinned bar, as last drawn (for the page keys). */
  rows: number
  isDescOpen: boolean
  viewed: Set<string>
  /** Viewed files opened again by a click on their bar (viewed ones fold). */
  opened: Set<string>
  picker?: { q: string; at: number }
  /** What people said: loading after the overview, then the comments and threads (or why not). */
  talk?: Talk
  talkFailed?: string
  isTalkLoading: boolean
  /** Comments and threads folded (true) or open by your hand, by their unit's key; the rest as they start. */
  folds: Map<string, boolean>
  /** The comment or thread selected (n, N, a click), by its unit's key. */
  sel?: string
  /** Each failing check's log lines, by its link. */
  logs: Map<string, Log>
  /** Bumped by every change of what the layout shows. */
  version: number
  layout?: Layout
  /** A place to go back to once laid out again (new data, a file folded, another width). */
  restoreTo?: Anchor
  /** What Claude has seen of this PR in this session, in the order it went (the app keeps it). */
  seen: string[]
  /** Replies drafted, by Claude (aside) or by you, by their thread's or comment's key: never posted without your y. */
  drafts: Map<string, Draft>
  /** Your reply being written in the input box: for which thread or comment. */
  writing?: { key: string }
  /** A question before something goes to GitHub: y does it, n or Esc doesn't. */
  confirm?: Confirm
  /** Lines picked in a file (indexes into its diff's lines, see flat()), to ask Claude about. */
  pick?: { path: string; a: number; b: number }
  /** Whether the session's folder has the PR's branch checked out (✎ fix it needs it); undefined until known. */
  onBranch?: boolean
  /** Who gh is signed in as (asked before the first post). */
  login?: string
  /** A line said under a thread or comment (why fix it can't, a post that failed), by its key. */
  notice?: { key: string; text: string }
  /** The body's first line (in the layout) as last drawn: what a click on a row is on. */
  from: number
  /**
   * Opened from a message sent from the review: the part it asked about, to go to (and select, or
   * pick again) once what it needs has loaded; `sha` the PR's head commit when it was asked.
   */
  goal?: { where: AskWhere; sha?: string }
  /** A failing check gone to from a message: its row on a band, until the next key. */
  mark?: string
  /** The questions asked here and their answers, each under the part it is about (review-inline.ts). */
  convs: Conv[]
  /**
   * The input open under a conversation (`id`): a new one has no question yet, and `ask` has its parts.
   * Or under a note (`note`: its part, and what it will attach once sent), or the send box (`send`: the
   * parts that go, and whether Claude may edit files here).
   */
  typing?: { id: string; ask?: Ask; note?: { label: string; parts: Part[]; isEdit: boolean }; send?: NotesSend }
  /** Notes not sent yet, each under its part (review-notes.ts); S sends them together. */
  notes: ReviewNote[]
  /** The chapters Claude sorted the files into (review-guide.ts), and whether the files are in their order: set by the app. */
  guide?: Guide
  /** Keeps the conversations (a fold, a question sent): set by the app. */
  persist?: () => void
  /**
   * A question just sent (its conversation's key): as its answer grows the view follows its end, as
   * far as it can with the part it is about still in sight. Your next key or scroll stops it.
   */
  follow?: string
}

/**
 * A reply drafted: by Claude (its side answer streaming in `aside`, then its words) or by you;
 * posting after your y, or failed (its error said, the draft kept).
 */
export type Draft = { by: 'claude' | 'you'; text: string; state: 'drafting' | 'ready' | 'posting' | 'failed'; error?: string; aside?: { answer: string; state: string; error?: string }; /** What Claude was sent to draft it (the 📎 line under it). */ sent?: { label: string; detail?: string }[] }
/** The key of a new comment on the PR itself (its draft, its row): not a reply to anything. */
export const NEW = 'new'
export type Confirm = { kind: 'post' | 'resolve'; key: string; login?: string; error?: string; busy?: boolean }

/**
 * A comment or thread as laid out: its key (`t:` a thread's id, `c:` a comment's link, `earlier` the
 * row of earlier comments), the line of its head row, the line after its last, and whether it is folded.
 */
export type Unit = { key: string; from: number; to: number; shut: boolean }
/** A diff row: its file, its line (an index into flat()), and the gutter's width (a click there picks the line). */
export type Code = { path: string; idx: number; gw: number }
/** `spots`: the line of each failing check's row (`check:<link>`), to go to from a message. */
export type Layout = { key: string; lines: Line[]; bars: number[]; units: Unit[]; code: Map<number, Code>; spots: Map<string, number>; /** Where each question stood when laid out (see layout). */ asks?: string }

export function newView(ref: Ref, cwd: string): View {
  return { ref, cwd, isLoading: true, isRefreshing: false, top: 0, width: 0, rows: 20, isDescOpen: true, viewed: new Set(), opened: new Set(), isTalkLoading: false, folds: new Map(), logs: new Map(), version: 0, seen: [], drafts: new Map(), from: 0, convs: [], notes: [] }
}

export type LoadIo = { gh: Gh; viewedPath: string; draw: () => void; /** Whether the folder has the PR's branch checked out. */ onBranch?: (pr: Pr, cwd: string) => Promise<boolean> }

/**
 * Loads (or loads again) the PR: the overview first, drawn as soon as it comes, then the diff, the
 * comments and threads, and the logs of failing checks, each drawn as it comes. A refresh keeps the
 * place you were at: the same file, as far down it; and what you folded.
 */
export async function load(v: View, io: LoadIo): Promise<void> {
  const again = !!v.pr
  if (again) v.isRefreshing = true
  else v.isLoading = true
  const keep = again ? anchorOf(v) : undefined
  io.draw()
  const target = v.ref.url ?? (v.ref.number ? String(v.ref.number) : '')
  const r = await io.gh(['pr', 'view', ...(target ? [target] : []), '--json', PR_FIELDS], v.cwd)
  let pr: Pr | undefined
  if (r.ok) {
    try {
      pr = parsePr(r.stdout)
    } catch {
      v.failed = { title: 'gh gave something that isn\'t a pull request.', hint: 'r tries again.' }
    }
  } else v.failed = ghError(r, v.ref)
  if (!pr) {
    v.isLoading = false
    v.isRefreshing = false
    // A refresh that fails keeps what it had, and says why.
    if (again) v.diffFailed = v.failed?.title
    if (again) delete v.failed
    v.version++
    return io.draw()
  }
  delete v.failed
  const shaChanged = v.pr?.headSha !== pr.headSha
  v.pr = pr
  if (shaChanged) v.viewed = loadViewed(io.viewedPath, viewedKey(pr))
  if (!again) v.files = undefined
  v.isLoading = false
  v.version++
  io.draw()
  const talk = loadTalk(v, pr, io)
  const logs = loadLogs(v, pr, io)
  const branch = io.onBranch?.(pr, v.cwd).then(on => {
    if (v.onBranch !== on) v.version++
    v.onBranch = on
    io.draw()
  })
  const d = await io.gh(['pr', 'diff', pr.url || String(pr.number), '--color=never'], v.cwd)
  if (d.ok) {
    const patches = d.stdout.trim() ? parsePatch(d.stdout) : []
    v.files = mergeFiles(pr.files, patches)
    if (patches) delete v.diffFailed
    else v.diffFailed = 'gh pr diff gave something that isn\'t a diff.'
  } else {
    v.files = mergeFiles(pr.files, undefined)
    v.diffFailed = d.missing ? 'gh isn\'t there any more.' : clip(d.stderr.trim().split('\n')[0] || 'gh pr diff failed', 200)
  }
  v.isRefreshing = false
  v.version++
  if (keep) restore(v, keep)
  io.draw()
  await Promise.all([talk, logs, branch])
}

/** The comments and threads, in the background; where you are stays where it was when they come. */
export async function loadTalk(v: View, pr: Pr, io: Pick<LoadIo, 'gh' | 'draw'>): Promise<void> {
  v.isTalkLoading = true
  const got = await fetchTalk(io.gh, pr, v.cwd)
  v.isTalkLoading = false
  const keep = v.layout ? anchorOf(v) : undefined
  if ('error' in got) v.talkFailed = got.error
  else {
    v.talk = got
    delete v.talkFailed
  }
  v.version++
  if (keep && !v.restoreTo) restore(v, keep)
  io.draw()
}

/** The log lines of each failing GitHub Actions check (once per check's link, again if it failed). */
async function loadLogs(v: View, pr: Pr, io: LoadIo): Promise<void> {
  const todo = pr.checks.filter(c => c.state === 'fail' && runOf(c.url) && (!v.logs.has(c.url!) || 'error' in v.logs.get(c.url!)!))
  await Promise.all(
    todo.map(async c => {
      v.logs.set(c.url!, { loading: true })
      const log = await fetchLog(io.gh, pr.url, c, v.cwd)
      v.logs.set(c.url!, log)
      v.version++
      io.draw()
    }),
  )
}

// ---- Drawing helpers -----------------------------------------------------------------------

const t = (text: string, style?: Style, action?: () => void): Span => (action ? { text, ...(style ? { style } : {}), action } : { text, ...(style ? { style } : {}) })
/** The band under the row you are on (the panel's, the picker's). */
const ON_BG = 237
/** The pinned bar's shade, a step lighter than a file's own bar (K.headBg). */
const PINNED_BG = 239

/** Left spans and right spans on one row of `w` cells: the left cut when they don't fit. */
export function row(w: number, left: Span[], right: Span[] = []): Line {
  const rw = lineCells(right)
  const l = clipLine(left, Math.max(0, w - rw - (rw ? 1 : 0)))
  return [...l, pad(w - lineCells(l) - rw), ...right]
}
const fit = (l: Line, w: number): Line => {
  const c = clipLine(l, w)
  return [...c, pad(w - lineCells(c))]
}
const onBg = (l: Line, w: number, bg: number): Line => fit(l, w).map(s => ({ ...s, style: { ...s.style, bg: s.style?.bg ?? bg } }))
const rule = (w: number): Line => [t('─'.repeat(Math.max(0, w)), { fg: C.faint })]
const sep = (): Span => t(' · ', DIM)
/** +added −removed. */
export const counts = (a: number, r: number, bg?: number): Span[] => [t(`+${a}`, { fg: K.addSign, bold: true, ...(bg != null ? { bg } : {}) }), t(' ', bg != null ? { bg } : undefined), t(`−${r}`, { fg: K.delSign, bold: true, ...(bg != null ? { bg } : {}) })]
/** Key hints, `key what · key what`. */
export const hintSpans = (pairs: [string, string][]): Span[] => pairs.flatMap(([k, what], i) => [...(i ? [t(' · ', { fg: C.faint })] : []), t(k, { fg: C.white, bold: true }), t(` ${what}`, { fg: C.gray })])
/** A row widened to `w` on its last span's background (a diff row's fill). */
const widen = (l: Line, w: number): Line => (lineCells(l) >= w ? l : [...l, { ...pad(w - lineCells(l), { bg: l.at(-1)?.style?.bg ?? K.bg }), noCopy: true }])

export { colourOf, personSpans }

const CHECK_LOOK: Record<CheckState, { icon: string; fg: number }> = {
  pass: { icon: '✓', fg: C.green },
  fail: { icon: '✗', fg: C.red },
  running: { icon: '●', fg: C.yellow },
  queued: { icon: '●', fg: C.yellow },
  skipped: { icon: '−', fg: C.gray },
  neutral: { icon: '○', fg: C.gray },
  cancelled: { icon: '⊘', fg: C.gray },
}

const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1)

// ---- Layout: the overview, then every file -------------------------------------------------

/** What an ask is about: a thread or comment (by its key) to explain or fix, a failing check (by its link), the whole PR, the lines picked. */
export type AskWhat = { kind: 'explain' | 'fix'; key: string } | { kind: 'failure'; url: string } | { kind: 'review' } | { kind: 'lines' } | { kind: 'guide' }

export type Acts = {
  open: (url: string) => void
  draw: () => void
  goFile: (i: number) => void
  goOverview: () => void
  /** To a comment or thread (by its unit's key), selected. */
  goThread: (key: string) => void
  toggleViewed: (i: number) => void
  close: () => void
  /** Asks Claude about one part of the PR: to the chat, the box ready with the ask (nothing goes before Enter). */
  ask: (what: AskWhat) => void
  /** Claude drafts a reply to a thread, aside: it waits in the thread, not posted. */
  draft: (key: string) => void
  /** You write a reply to a thread or comment (or edit its draft) in the input box. */
  write: (key: string) => void
  /** Posts a draft, or resolves a thread: each asks y / n first. */
  post: (key: string) => void
  resolve: (key: string) => void
  discard: (key: string) => void
  /** Says something in a toast (going to a part of the PR from a message: why it can't be found). */
  toast?: (text: string) => void
  /** Where a question asked here stands (review-inline.ts): in queue, answering, answered, lost. */
  qa?: (m: Qa) => QaState
  /** The words in the input open under a conversation. */
  input?: () => Input
  /** ↩ reply: the input under conversation `id`, to follow up. */
  reply?: (id: string) => void
  /** ↗ in chat: the chat, at question `n` of conversation `id`. */
  inChat?: (id: string, n: number) => void
  /** ↻ ask again: question `n` of conversation `id`, whose reply never came. */
  again?: (id: string, n: number) => void
  /** A note on the lines picked, or on a thread or comment (by its key): its input under it. */
  note?: (on: NoteOn) => void
  /** ✎ edit, ✕ remove a note not sent yet. */
  editNote?: (id: string) => void
  removeNote?: (id: string) => void
  /** S, or `send ▸`: the send box, with every note and what goes with them. */
  sendNotes?: () => void
  /** The files in chapter order, or back in their usual order (G, once there are chapters). */
  guideOrder?: () => void
}

/** What a note is on: the lines picked, or a thread or comment by its unit's key. */
export type NoteOn = { kind: 'lines' } | { kind: 'unit'; key: string }
/** The notes about to be sent: the parts that go (each once), and whether Claude may edit files here. */
export type NotesSend = { parts: Part[]; on: string[][]; fix: boolean; checkout?: Checkout }

/** The PR's files in their usual order (GitHub's). */
const baseFiles = (v: View): ReviewFile[] => v.files ?? (v.pr ? mergeFiles(v.pr.files, undefined) : [])

/** Worked out once per files and guide (both are replaced, never changed in place). */
const grouped = new WeakMap<View, { files: ReviewFile[]; guide: Guide; groups?: Group[]; ordered?: ReviewFile[] }>()
function groupsMemo(v: View) {
  const g = v.guide
  if (!g?.chapters || !v.files) return undefined
  const known = grouped.get(v)
  if (known && known.files === v.files && known.guide === g) return known
  const groups = groupFiles(g.chapters, v.files.map(f => f.path))
  const byPath = new Map(v.files.map(f => [f.path, f]))
  const memo = { files: v.files, guide: g, ...(groups ? { groups, ordered: groups.flatMap(x => x.paths.map(p => byPath.get(p)!)) } : {}) }
  grouped.set(v, memo)
  return memo
}
/** The chapters, checked against the PR's files (review-guide.ts); undefined when there are none to show. */
export const groupsOf = (v: View): Group[] | undefined => groupsMemo(v)?.groups
/** Whether the files are shown by chapter. */
export const isChaptered = (v: View) => !!v.guide?.on && !!groupsOf(v)

/** The PR's files as the review shows them: in chapter order when Claude sorted them and you keep it so, else GitHub's. */
export function files(v: View): ReviewFile[] {
  if (v.guide?.on) {
    const m = groupsMemo(v)
    if (m?.ordered) return m.ordered
  }
  return baseFiles(v)
}
/** A chapter's fold key. */
const chapterKey = (n: number) => `ch:${n}`
/** Whether a file's chapter is folded (its files show only their bars). */
function chapterShut(v: View, f: ReviewFile): boolean {
  if (!isChaptered(v)) return false
  const n = groupsOf(v)!.findIndex(g => g.paths.includes(f.path))
  return n >= 0 && v.folds.get(chapterKey(n)) === true
}
/** A chapter's heading clicked (or its name in a file's bar): its files folded to their bars, or open again. */
function toggleChapter(v: View, n: number, acts: Acts) {
  const key = chapterKey(n)
  v.folds.set(key, !(v.folds.get(key) ?? false))
  for (const p of groupsOf(v)?.[n]?.paths ?? []) v.opened.delete(p)
  v.version++
  acts.draw()
}
const isFolded = (v: View, f: ReviewFile) => (v.viewed.has(f.path) || chapterShut(v, f)) && !v.opened.has(f.path)

/** The overview's lines: title, who and where, reviews, the description, the checks, the conversation. */
function overviewLines(v: View, w: number, now: number, acts: Acts, spin: string, units: Unit[], spots: Map<string, number>, cv: Place): Line[] {
  const out: Line[] = [[]]
  const pr = v.pr
  if (!pr) {
    if (v.failed) {
      out.push([t('✗ ', { fg: C.red, bold: true }), t(v.failed.title, { fg: C.white, bold: true })])
      out.push([t('  '), t(v.failed.hint, { fg: C.gray })])
      out.push([], [t('  r try again · Esc back to the chat', DIM)])
    } else out.push([t(`${spin} `, { fg: C.cyan }), t(`Loading ${v.ref.number ? `pull request #${v.ref.number}` : 'the pull request of this branch'} with gh…`, { fg: C.gray })])
    return out
  }
  out.push(...wrapTitle(pr, w))
  const who = personSpans(pr.author, { author: true, bot: pr.isBot })
  const where: Span[] = [t('  '), t(pr.head, { fg: C.cyan }), t(' → ', DIM), t(pr.base, { fg: C.cyan })]
  const state: Span = pr.state === 'MERGED' ? t('● merged', { fg: C.magenta }) : pr.state === 'CLOSED' ? t('● closed', { fg: C.red }) : pr.isDraft ? t('◌ draft', { fg: C.gray }) : t('● open', { fg: C.green })
  const size: Span[] = [state, sep(), ...counts(pr.additions, pr.deletions), t(` in ${pr.changedFiles} file${pr.changedFiles === 1 ? '' : 's'}`, DIM)]
  const meta = [...who, ...where, sep(), ...size]
  if (lineCells(meta) <= w) out.push(meta)
  else out.push(clipLine([...who, ...where], w), clipLine(size, w))
  // A big PR: ≡ guide me, what it sends; once sorted, the chapters and the way back to the usual order.
  const asking = v.typing?.ask?.guide === true
  out.push(...guideRow({ w, big: isBig(pr, baseFiles(v)), files: Math.max(pr.changedFiles, baseFiles(v).length), lines: pr.additions + pr.deletions, ...(v.files && groupsOf(v) ? { groups: groupsOf(v)! } : {}), on: isChaptered(v), ...(v.guide?.failed ? { failed: v.guide.failed } : {}), asking, ask: () => acts.ask({ kind: 'guide' }), toggle: () => acts.guideOrder?.() }))
  out.push(row(w, [t('Reviews  ', DIM), ...reviewSpans(pr)], [t('? review this PR', { fg: C.cyan }, () => acts.ask({ kind: 'review' }))]))
  // The notes about to be sent, with what goes with them: the send box.
  if (v.typing?.send && acts.input) {
    const send = v.typing.send
    const rows = sendRows(pendingNotes(v), acts.input(), Math.max(24, Math.min(110, w - 2)), { parts: send.parts, fix: send.fix, number: pr.number, go: id => acts.goThread(noteKey({ id })) })
    units.push({ key: SEND_KEY, from: out.length + 1, to: out.length + rows.length, shut: false })
    out.push(...rows.map(l => (l.length ? [pad(2), ...l] : l)))
  }
  // Questions about the whole PR, then those whose part is gone (outdated).
  for (const place of ['review', 'gone']) out.push(...cv(place, 2, out.length))
  out.push([])

  // The description: the PR's body as Markdown, folded with a click on its head.
  const fold = () => {
    v.isDescOpen = !v.isDescOpen
    v.version++
    acts.draw()
  }
  out.push(row(w, [t(`${v.isDescOpen ? '▾' : '▸'} `, DIM, fold), t('Description', { bold: true, fg: C.white }, fold)], [t(pr.author, { fg: colourOf(pr.author) }), ...(pr.createdAt ? [t(` · ${since(pr.createdAt, now)}`, DIM)] : [])]))
  if (v.isDescOpen) {
    const body = pr.body.trim()
    const lines = body ? markdown(body, Math.max(10, w - 4)) : [[t('No description.', { ...DIM, italic: true })]]
    for (const l of lines) out.push([t('│ ', EDGE), t(' '), ...l])
  }
  out.push([])

  // The checks.
  const n = tally(pr.checks)
  const sum: Span[] = []
  const add = (k: number, word: string, fg: number) => k && sum.push(...(sum.length ? [sep()] : []), t(`${k} ${word}`, { fg }))
  add(n.fail, 'failing', C.red)
  add(n.running, 'running', C.yellow)
  add(n.pass, 'passed', C.green)
  add(n.other, 'other', C.gray)
  out.push(row(w, [t('Checks', { bold: true, fg: C.white })], sum.length ? sum : [t('none', DIM)]))
  if (!pr.checks.length) out.push([t(' No checks ran on this PR.', { ...DIM, italic: true })])
  const nw = Math.min(Math.max(8, ...pr.checks.map(c => cells(c.name) + 2)), Math.max(8, Math.floor(w / 3)))
  for (const c of pr.checks) {
    const look = CHECK_LOOK[c.state]
    const name = clip(c.name, nw - 1)
    const open = c.url ? () => acts.open(c.url!) : undefined
    const log = c.state === 'fail' && c.url ? v.logs.get(c.url) : undefined
    const step = log && 'lines' in log ? log.step : undefined
    const failed: Span[] = step ? [t('failed at ', { fg: C.gray }), t(`"${clip(step, Math.max(8, w - nw - 30))}"`, { fg: 250 })] : [t('failed', { fg: C.red })]
    const detail: Span[] = c.state === 'running' ? [t('running…', { fg: C.yellow })] : c.state === 'queued' ? [t('queued', { fg: C.yellow })] : c.state === 'fail' ? failed : c.state === 'pass' ? [] : [t(c.state, DIM)]
    const checkRow = row(w, [t(' '), t(look.icon, { fg: look.fg, bold: c.state === 'fail' }), t(' '), t(name, { fg: C.white }, open), pad(nw - cells(name)), ...detail], [t(duration(c, now), DIM)])
    if (c.url) spots.set(`check:${c.url}`, out.length)
    // Gone to from a message about it: on a band, as a selected comment is.
    out.push(c.url && v.mark === `check:${c.url}` ? onBg(checkRow, w, SEL_BG) : checkRow)
    if (log) out.push(...logRows(log, w, open, c.url ? () => acts.ask({ kind: 'failure', url: c.url! }) : undefined))
    if (c.url) out.push(...cv(`check:${c.url}`, 3, out.length))
  }
  out.push([])
  out.push(...conversationLines(v, w, now, acts, units, out.length, spin, cv))
  return out
}

/** A failing check's log lines under it, a faint red rule at their left, then `? explain failure · ↗ full log`. */
function logRows(log: Log, w: number, open?: () => void, ask?: () => void): Line[] {
  const edge = t('│ ', { fg: 88 })
  const lead = [pad(3), edge]
  const room = Math.max(8, w - 5)
  if ('loading' in log) return [[...lead, t('loading the log…', { ...DIM, italic: true })]]
  const said = 'error' in log ? [[...lead, t(clip(log.error, room), { ...DIM, italic: true })]] : log.lines.map(l => [...lead, t(clip(l, room), { fg: 244 })])
  const explain: Span[] = ask && 'lines' in log && log.all ? [t('? explain failure', { fg: C.cyan }, ask), ...(open ? [t(' · ', DIM)] : [])] : []
  const links: Span[] = [...explain, ...(open ? [t('↗ full log', { fg: C.cyan }, open)] : [])]
  const note: Span[] = explain.length && lineCells(links) + 30 <= room ? [t('   sends this log to Claude', { ...DIM, italic: true })] : []
  return [...said, ...(links.length ? [[...lead, ...links, ...note]] : [])]
}

// ---- Comments and threads, folded or open ------------------------------------------------------

/** How many of the newest people's comments the conversation shows open; those before fold into one row. */
const NEWEST = 2

const noteOpts = (v: View, now: number): NoteOpts => ({ author: v.pr?.author ?? '', now, since })

/** Folds or opens a comment or thread, its head staying on the row it was on. */
export function toggleUnit(v: View, key: string) {
  const u = v.layout?.units.find(x => x.key === key)
  const shut = u ? u.shut : !!v.folds.get(key)
  v.folds.set(key, !shut)
  // A conversation's fold is kept with it.
  const c = key.startsWith('q:') ? v.convs.find(x => convKey(x) === key) : undefined
  if (c) {
    if (shut) delete c.folded
    else c.folded = true
    v.persist?.()
  }
  v.sel = key
  v.version++
  // The layout as it was stays till the next frame lays it out again (the version changed): the
  // footer, drawn first, still knows which file you are in.
  if (u) v.restoreTo = { unit: key, row: u.from - v.top }
}

/**
 * A comment or thread's rows, `w` wide: folded, one row (`shut`); open, each comment's head (▾ where
 * the rule starts, or the rule going on from the one above: `lead`) and its body, a faint rule down
 * the left. Selected, its head row on a band, "c fold" or "c unfold" at the right. A click on the head
 * folds or opens it. `units` learns where its head is (`at`: the line its rows start on).
 */
function unitRows(v: View, key: string, notes: Note[], w: number, o: NoteOpts, opts: { shut: boolean; total?: number; lead?: '▾' | '│'; tags?: Span[]; isResolved?: boolean; gap?: boolean; body: (n: Note, w: number) => Line[]; draw: () => void; extra?: (edge: (l: Span[]) => Line) => Line[] }, units: Unit[], at: number): Line[] {
  const isSel = v.sel === key
  const toggle = () => {
    toggleUnit(v, key)
    opts.draw()
  }
  const clickable = (l: Line): Line => l.map(s => (s.action ? s : { ...s, action: toggle }))
  const band = (l: Line): Line => (isSel ? onBg(l, w, SEL_BG) : l)
  const hint = (word: string): Span[] => (isSel ? [t(`c ${word}`, { fg: C.gray }), t(' ')] : [])
  if (opts.shut) {
    units.push({ key, from: at, to: at + 1, shut: true })
    return [clickable(band(shutRow(notes[0]!, Math.max(notes.length, opts.total ?? 0) - 1, w, o, { ...(opts.tags ? { tags: opts.tags } : {}), right: hint('unfold'), ...(opts.isResolved ? { isResolved: true } : {}) })))]
  }
  const edgeStyle: Style = isSel ? { fg: C.cyan } : EDGE
  const edge = (l: Span[]): Line => [t('│ ', edgeStyle), ...l]
  const out: Line[] = opts.gap ? [[]] : []
  const from = at + out.length
  notes.forEach((n, k) => {
    if (k) out.push(edge([]))
    const extra: Span[] = k ? [] : [...(opts.isResolved ? [t('  ✓ resolved', RESOLVED)] : []), ...(opts.tags ?? [])]
    const lead = k ? t('│ ', edgeStyle) : isSel || opts.lead !== '│' ? t('▾ ', isSel ? { fg: C.cyan } : DIM) : t('│ ', edgeStyle)
    const head = [lead, ...noteHead(n, o, extra)]
    const right = k ? [] : hint('fold')
    const l = right.length ? row(w, head, right) : head
    out.push(k ? l : clickable(band(l)))
    for (const b of opts.body(n, w - 6)) out.push(edge([pad(4), ...b]))
  })
  const more = (opts.total ?? 0) - notes.length
  if (more > 0) out.push(edge([]), edge([pad(4), t(`${more} more on GitHub`, { ...DIM, italic: true })]))
  if (opts.extra) out.push(...opts.extra(edge))
  out.push(edge([]))
  units.push({ key, from, to: at + out.length, shut: false })
  return out
}

/** An action under a thread or comment: cyan, or faint when it can't be done here. */
const actSpan = (text: string, act: () => void, isOff = false): Span => t(text, { fg: isOff ? C.faint : C.cyan }, act)
const actRow = (spans: Span[]): Span[] => spans.flatMap((s, i) => (i ? [t(' · ', DIM), s] : [s]))

/** The question before something goes to GitHub, as it shows in the thread and the footer. */
export function confirmSpans(c: Confirm): Span[] {
  if (c.error) return [t('✗ ', { fg: C.red, bold: true }), t(c.error, { fg: C.red }), t('  Esc', { fg: C.white, bold: true }), t(' closes', { fg: C.gray })]
  if (c.busy) return [t(c.kind === 'post' ? 'Posting to GitHub…' : 'Resolving on GitHub…', { fg: C.yellow, italic: true })]
  if (!c.login) return [t('Asking gh who you are…', { fg: C.gray, italic: true })]
  const what = c.kind === 'resolve' ? 'Resolve this thread on GitHub' : c.key === NEW ? 'Post this comment to GitHub' : 'Post this reply to GitHub'
  return [t(`${what} as @${c.login}? `, { fg: C.yellow, bold: true }), t('y', { fg: C.white, bold: true }), t(' / ', { fg: C.gray }), t('n', { fg: C.white, bold: true })]
}

/** A draft's words as they are now: Claude's streaming in, or settled. */
export function draftText(d: Draft): string {
  if (d.aside && d.state === 'drafting') {
    if (d.aside.state === 'answered') {
      d.text = d.aside.answer
      d.state = 'ready'
      delete d.aside
    } else if (d.aside.state === 'failed') {
      d.state = 'failed'
      d.error = d.aside.error || 'No draft came back.'
      delete d.aside
    } else return d.aside.answer
  }
  return d.text
}

/**
 * What goes under a thread's or comment's comments: its draft (Claude's or yours, "not posted", with
 * ↑ post · ✎ edit · ✕ discard, or the question before posting), a line said about it, and its actions:
 * a thread's `? explain · ✎ fix it · ↩ draft a reply · ✓ resolve`, a comment's `↩ reply · ? explain`.
 */
function talkExtra(v: View, key: string, kind: 'thread' | 'comment', w: number, acts: Acts, opts: { isResolved?: boolean; showActs: boolean; spin: string }): ((edge: (l: Span[]) => Line) => Line[]) | undefined {
  const d = v.drafts.get(key)
  const isWriting = v.writing?.key === key
  const notice = v.notice?.key === key ? v.notice.text : ''
  const c = v.confirm?.key === key ? v.confirm : undefined
  if (!d && !isWriting && !notice && !opts.showActs && !c) return undefined
  return edge => {
    const out: Line[] = []
    const bw = Math.max(10, w - 6)
    // A new comment on the PR is a comment; the rest are replies.
    const word = key === NEW ? 'comment' : 'reply'
    if (isWriting) out.push(edge([]), edge([t(' Y ', { bg: C.cyan, fg: 16, bold: true }), t(' you', { fg: C.cyan, bold: true }), t(` · writing a ${word} in the box below`, { fg: C.yellow })]))
    else if (d) {
      const text = draftText(d)
      const who = d.by === 'claude' ? [t(' ✻ ', { bg: C.claude, fg: 231, bold: true }), t(' Claude', { fg: C.claudeName, bold: true })] : [t(' Y ', { bg: C.cyan, fg: 16, bold: true }), t(' you', { fg: C.cyan, bold: true })]
      const state = d.state === 'drafting' ? t(` · ${opts.spin} drafting a ${word} aside…`, { fg: C.cyan, italic: true }) : d.state === 'posting' ? t(' · posting…', { fg: C.yellow, italic: true }) : t(d.by === 'claude' ? ` · draft ${word} · not posted` : ' · draft · not posted', DIM)
      out.push(edge([]), edge([...who, state]))
      // What Claude was sent to draft it: exactly those parts, as a message's 📎 line says.
      if (d.sent?.length) for (const l of wrap([t('📎 sent to Claude: ', { fg: C.gray }), ...attachSpans(d.sent)], bw)) out.push(edge([pad(4), ...l]))
      const body = text.trim() ? bodyLines({ login: '', isBot: false, body: text, at: '', url: '' }, bw) : d.state === 'drafting' ? [] : [[t('(no words)', { ...DIM, italic: true })]]
      for (const b of body) out.push(edge([pad(4), ...b]))
      if (d.state === 'failed' && d.error) out.push(edge([pad(4), t('✗ ', { fg: C.red, bold: true }), t(clip(d.error, bw - 2), { fg: C.red })]))
      if (c?.kind === 'post') out.push(edge([]), edge([pad(4), ...confirmSpans(c)]))
      else if (d.state === 'ready' || (d.state === 'failed' && text.trim()))
        out.push(edge([]), edge([pad(4), ...actRow([actSpan('↑ post', () => acts.post(key)), actSpan('✎ edit', () => acts.write(key)), actSpan('✕ discard', () => acts.discard(key))])]))
      else if (d.state === 'failed') out.push(edge([]), edge([pad(4), ...actRow([actSpan('↩ draft again', () => acts.draft(key)), actSpan('✕ discard', () => acts.discard(key))])]))
    }
    if (notice) out.push(edge([]), ...clipWrap(notice, bw).map(l => edge([pad(4), t(l, { fg: C.yellow })])))
    if (c?.kind === 'resolve') out.push(edge([]), edge([pad(4), ...confirmSpans(c)]))
    if (opts.showActs) {
      const ask = (k: 'explain' | 'fix') => () => acts.ask({ kind: k, key })
      // A note on it, kept here until you send your notes (not on a new comment of yours).
      const note: Span[] = acts.note && key !== NEW ? [actSpan('◆ note', () => acts.note?.({ kind: 'unit', key }))] : []
      const row: Span[] =
        kind === 'comment'
          ? [actSpan('↩ reply', () => acts.write(key)), actSpan('? explain', ask('explain')), ...note]
          : opts.isResolved
          ? [actSpan('? explain', ask('explain')), ...note, actSpan('↩ draft a reply', () => acts.draft(key))]
          : [actSpan('? explain', ask('explain')), actSpan('✎ fix it', ask('fix'), v.onBranch === false), ...note, actSpan('↩ draft a reply', () => acts.draft(key)), actSpan('✓ resolve', () => acts.resolve(key))]
      out.push(edge([]), edge([pad(4), ...actRow(row)]))
    }
    return out
  }
}

/** Plain words wrapped to `w` cells. */
function clipWrap(text: string, w: number): string[] {
  const out: string[] = []
  let cur = ''
  for (const word of text.split(' ')) {
    const next = cur ? `${cur} ${word}` : word
    if (cells(next) > w && cur) {
      out.push(cur)
      cur = word
    } else cur = next
  }
  if (cur) out.push(clip(cur, w))
  return out
}

/** How many of the conversation's first comments fold into one row: up to the last person's comment before the newest few people's. */
function earlierCount(list: Note[]): number {
  const people = list.flatMap((n, i) => (n.isBot ? [] : [i]))
  const open = people.length > NEWEST ? people[people.length - NEWEST]! : 0
  const end = people.filter(i => i < open).at(-1) ?? -1
  return end >= 1 ? end + 1 : 0
}

/** The conversation: the newest comments open, the earlier ones folded into one row, bots folded. */
function conversationLines(v: View, w: number, now: number, acts: Acts, units: Unit[], at: number, spin: string, cv: Place): Line[] {
  const out: Line[] = []
  const list = v.talk?.comments ?? []
  const head = (right: Span[]) => out.push(row(w, [t('Conversation', { bold: true, fg: C.white })], right))
  if (!v.talk) {
    if (v.talkFailed) {
      head([])
      out.push([t(' ✗ ', { fg: C.red }), t(clip(`Couldn't load the comments: ${v.talkFailed}`, w - 4), { fg: C.gray })])
    } else head([t('loading…', DIM)])
    return out
  }
  head([t(list.length ? `${list.length} comment${list.length === 1 ? '' : 's'}` : 'none', DIM)])
  if (!list.length) out.push([t(' No comments yet.', { ...DIM, italic: true })])
  const earlier = list.slice(0, earlierCount(list))
  const o = noteOpts(v, now)
  const draw = acts.draw
  let shown = list.slice(earlier.length)
  if (earlier.length) {
    const isShut = v.folds.get('earlier') ?? true
    const isSel = v.sel === 'earlier'
    const toggle = () => {
      toggleUnit(v, 'earlier')
      draw()
    }
    const names = [...new Set(earlier.map(n => n.login))]
    const lead: Span[] = [t(isShut ? '▸ ' : '▾ ', isSel ? { fg: C.cyan } : DIM), t(`${earlier.length} earlier comments  `, DIM), ...names.flatMap((n, i) => [...(i ? [t(', ', DIM)] : []), t(n, { fg: colourOf(n) })])]
    const l = row(w, lead, isSel ? [t(`c ${isShut ? 'unfold' : 'fold'}`, { fg: C.gray }), t(' ')] : [])
    units.push({ key: 'earlier', from: at + out.length, to: at + out.length + 1, shut: isShut })
    out.push((isSel ? onBg(l, w, SEL_BG) : clipLine(l, w)).map(s => ({ ...s, action: toggle })))
    if (!isShut) shown = list
    // Folded away, their questions show under the row.
    else for (const n of earlier) out.push(...cv(`unit:c:${n.url || list.indexOf(n)}`, 2, at + out.length))
  }
  let prevOpen = false
  const keyOf = (n: Note) => `c:${n.url || list.indexOf(n)}`
  const isOpen = (n: Note) => !(v.folds.get(keyOf(n)) ?? n.isBot)
  // The actions go under the comment selected, else under the newest one open.
  const actsOn = shown.some(n => keyOf(n) === v.sel && isOpen(n)) ? v.sel : [...shown].reverse().find(isOpen) && keyOf([...shown].reverse().find(isOpen)!)
  for (const n of shown) {
    const key = keyOf(n)
    const shut = !isOpen(n)
    const extra = talkExtra(v, key, 'comment', w, acts, { showActs: key === actsOn, spin })
    out.push(...unitRows(v, key, [n], w, o, { shut, lead: prevOpen ? '│' : '▾', body: (x, bw) => bodyLines(x, bw), draw, ...(extra ? { extra } : {}), ...(shut && v.drafts.has(key) ? { tags: [t('  ✎ draft', { fg: C.claude })] } : {}) }, units, at + out.length))
    const asked = cv(`unit:${key}`, 2, at + out.length)
    out.push(...asked)
    prevOpen = !shut && !asked.length
  }
  out.push(...newCommentRows(v, w, acts, units, at + out.length, spin))
  return out
}

/**
 * A new comment on the PR itself, at the conversation's end: `＋ comment on the PR` (w) and `✻ draft
 * it with Claude` (d, which says what it sends); once written or drafted, its draft, "not posted",
 * with ↑ post · ✎ edit · ✕ discard. Selected (n reaches it), on a band.
 */
function newCommentRows(v: View, w: number, acts: Acts, units: Unit[], at: number, spin: string): Line[] {
  const isSel = v.sel === NEW
  const out: Line[] = [[]]
  const from = at + out.length
  const extra = v.drafts.has(NEW) || v.writing?.key === NEW || v.confirm?.key === NEW ? talkExtra(v, NEW, 'comment', w, acts, { showActs: false, spin }) : undefined
  if (extra) {
    const edgeStyle: Style = isSel ? { fg: C.cyan } : EDGE
    const rows = extra(l => [t('│ ', edgeStyle), ...l]).slice(1)
    out.push(...rows.map((l, k) => (k === 0 && isSel ? onBg(l, w, SEL_BG) : l)))
  } else {
    const write = () => acts.write(NEW)
    const draft = () => acts.draft(NEW)
    const lead: Span[] = [t(isSel ? '▸ ' : '  ', { fg: C.cyan }), t('＋ comment on the PR', { fg: C.cyan, bold: isSel }, write)]
    const claude: Span[] = [t('   ', {}), t('✻ draft it with Claude', { fg: C.cyan }, draft)]
    const note: Span[] = [t('  sends it the whole diff, the description and the comments', { ...DIM, italic: true })]
    const hint: Span[] = isSel ? [t('w write · d draft', { fg: C.gray }), t(' ')] : []
    const room = w - lineCells(hint) - (hint.length ? 1 : 0)
    const left = [[...lead, ...claude, ...note], [...lead, ...claude], lead].find(l => lineCells(l) <= room) ?? lead
    const l = row(w, left, hint)
    out.push(isSel ? onBg(l, w, SEL_BG) : l)
  }
  units.push({ key: NEW, from, to: at + out.length, shut: true })
  return out
}

/** Each thread's file and place, in the order the review shows them: by file, then by line. */
export function threadsInOrder(v: View): Thread[] {
  const order = new Map(files(v).map((f, i) => [f.path, i]))
  const line = (th: Thread) => th.line ?? th.originalLine ?? 0
  return [...(v.talk?.threads ?? [])].sort((a, b) => (order.get(a.path) ?? 1e9) - (order.get(b.path) ?? 1e9) || a.path.localeCompare(b.path) || line(a) - line(b))
}
const threadsOf = (v: View, path: string) => threadsInOrder(v).filter(th => th.path === path)

/** Whether a patch line is the one a thread is on: LEFT by the old file's number, RIGHT by the new's. */
const isOn = (th: Thread, l: PatchLine) => th.line != null && (th.side === 'LEFT' ? l.kind !== '+' && l.old === th.line : l.kind !== '-' && l.new === th.line)

/** The lines a suggestion replaces: the thread's lines on the new side, when the diff has them all. */
function replacedBy(th: Thread, p: PatchFile): { from: number; lines: string[] } | undefined {
  if (th.side !== 'RIGHT' || th.line == null) return undefined
  const from = th.startLine ?? th.line
  const lines = p.hunks.flatMap(h => h.lines).filter(l => l.kind !== '-' && l.new != null && l.new >= from && l.new <= th.line!)
  return lines.length === th.line - from + 1 ? { from, lines: lines.map(l => l.text) } : undefined
}

/** A thread's rows under its line (or at its file's top when its line isn't in the diff), `indent` in. */
function threadRows(v: View, th: Thread, w: number, now: number, acts: Acts, units: Unit[], at: number, opts: { indent: number; placed: boolean; patch?: PatchFile; isLost?: boolean; spin: string }): Line[] {
  const key = `t:${th.id}`
  const shut = v.folds.get(key) ?? (th.isResolved || !opts.placed)
  const where = th.line ?? th.originalLine
  const tags: Span[] = opts.isLost
    ? [t(`  ${basename(th.path)}${where != null ? `:${where}` : ''}`, { fg: C.cyan })]
    : opts.placed
    ? []
    : th.isOutdated || where != null
    ? [t('  outdated', { fg: 180 }), ...(where != null ? [t(` · line ${where}`, DIM)] : [])]
    : [t('  on the file', DIM)]
  const tw = Math.max(20, Math.min(110, w - opts.indent))
  const extra = talkExtra(v, key, 'thread', tw, acts, { showActs: true, spin: opts.spin, isResolved: th.isResolved })
  if (shut && v.drafts.has(key)) tags.push(t('  ✎ draft', { fg: C.claude }))
  const lines = unitRows(v, key, th.notes, tw, noteOpts(v, now), {
    shut,
    total: th.total,
    tags,
    ...(extra ? { extra } : {}),
    isResolved: th.isResolved,
    gap: true,
    body: (n, bw) => bodyLines(n, bw, th.path, opts.patch ? replacedBy(th, opts.patch) : undefined),
    draw: acts.draw,
  }, units, at)
  return lines.map(l => (l.length ? [pad(opts.indent), ...l] : l))
}

/** The title in bold, its number after it; a long title wraps at words. */
function wrapTitle(pr: Pr, w: number): Line[] {
  const words = pr.title.split(' ')
  const out: Line[] = []
  let cur = ''
  for (const word of words) {
    const next = cur ? `${cur} ${word}` : word
    if (cells(next) > w && cur) {
      out.push([t(cur, { bold: true, fg: C.white })])
      cur = word
    } else cur = next
  }
  const num = `  #${pr.number}`
  if (cells(cur) + cells(num) <= w) out.push([t(cur, { bold: true, fg: C.white }), t(num, DIM)])
  else out.push([t(clip(cur, w), { bold: true, fg: C.white })], [t(num.trim(), DIM)])
  return out
}

/** Each reviewer's latest review: approved in green, changes requested in red; those asked and not yet. */
function reviewSpans(pr: Pr): Span[] {
  const out: Span[] = []
  for (const r of pr.reviews) {
    if (out.length) out.push(sep())
    const name = t(r.login, { fg: colourOf(r.login), bold: true })
    if (r.state === 'APPROVED') out.push(name, t(' ✓ approved', { fg: C.green }))
    else if (r.state === 'CHANGES_REQUESTED') out.push(name, t(' ✎ changes requested', { fg: C.red }))
    else if (r.state === 'DISMISSED') out.push(name, t(' dismissed', DIM))
    else out.push(name, t(' commented', { fg: C.gray }))
  }
  const waiting = pr.requested.filter(x => !pr.reviews.some(r => r.login === x))
  if (waiting.length) out.push(...(out.length ? [sep()] : []), t('waiting on ', DIM), ...waiting.flatMap((x, i) => [...(i ? [t(', ', DIM)] : []), t(x, { fg: colourOf(x) })]))
  return out.length ? out : [t('none yet', DIM)]
}

/** A file's bar: ◂ path · i of n · +a −r … ☐ viewed ▸ (pinned: a shade lighter, at the top). */
export function fileBar(v: View, i: number, w: number, acts: Acts, opts: { pinned?: boolean } = {}): Line {
  const list = files(v)
  const f = list[i]!
  const folded = isFolded(v, f)
  const bg = opts.pinned ? PINNED_BG : K.headBg
  const isViewed = v.viewed.has(f.path)
  const unfold = isViewed || chapterShut(v, f)
    ? () => {
        if (v.opened.has(f.path)) v.opened.delete(f.path)
        else v.opened.add(f.path)
        v.version++
        acts.goFile(i)
      }
    : undefined
  const talk = threadsOf(v, f.path).length
  const pos: Span[] = [t(` · ${i + 1} of ${list.length} · `, { fg: C.gray, bg }), ...counts(f.additions, f.deletions, bg)]
  const rest: Span[] = [...(talk ? [t(' · ', { fg: C.gray, bg }), t(`💬${talk}`, { fg: C.cyan, bg })] : []), ...(folded ? [t(' · folded', { fg: 243, bg })] : []), ...(opts.pinned && v.isRefreshing ? [t(' · refreshing…', { fg: C.gray, bg })] : [])]
  // By chapter: the file's chapter too (a click folds it), when there is room beside the path.
  const n = isChaptered(v) ? groupsOf(v)!.findIndex(g => g.paths.includes(f.path)) : -1
  const chapter: Span[] = n >= 0 ? [t(' · ', { fg: C.gray, bg }), t(chapterLabel(groupsOf(v)![n]!, n + 1), { fg: C.magenta, bg }, () => toggleChapter(v, n, acts))] : []
  const fits = w - 16 - lineCells([...pos, ...chapter, ...rest]) >= Math.min(cells(f.path), 24)
  const tail: Span[] = [...pos, ...(fits ? chapter : []), ...rest]
  const right: Span[] = [
    isViewed ? t('✓ viewed', { fg: C.green, bg }, () => acts.toggleViewed(i)) : t('☐ viewed', { fg: 244, bg }, () => acts.toggleViewed(i)),
    t(' ▸ ', { fg: i < list.length - 1 ? C.cyan : 242, bold: true, bg }, () => i < list.length - 1 && acts.goFile(i + 1)),
  ]
  const lead = folded ? t(' ▸ ', { fg: C.gray, bold: true, bg }, unfold) : t(' ◂ ', { fg: C.cyan, bold: true, bg }, () => (i > 0 ? acts.goFile(i - 1) : acts.goOverview()))
  const room = Math.max(4, w - lineCells(right) - 1 - 3 - lineCells(tail))
  // A long path keeps its end: the file's name.
  const path = cells(f.path) <= room ? f.path : '…' + [...f.path].reverse().reduce((s, ch) => (cells(s) + charCells(ch) < room ? ch + s : s), '')
  const left: Span[] = [lead, t(path, { fg: folded ? C.gray : C.white, bold: true, bg }, unfold), ...tail]
  return onBg(row(w, left, right), w, bg)
}

/** The overview's bar: ◂ Overview, and what comes next. Not numbered: the files are 1 to n. */
export function overviewBar(v: View, w: number, acts: Acts): Line {
  const bg = PINNED_BG
  const first = files(v)[0]
  const next = first ? () => acts.goFile(0) : undefined
  const left: Span[] = [t(' ◂ ', { fg: 242, bold: true, bg }), t('Overview', { fg: C.white, bold: true, bg }), ...(v.isRefreshing ? [t(' · refreshing…', { fg: C.gray, bg })] : [])]
  const arrow = t(' ▸ ', { fg: first ? C.cyan : 242, bold: true, bg }, next)
  const wide: Span[] = first ? [t('next ', { fg: 243, bg }, next), t(clip(first.path, Math.max(8, Math.floor(w / 3))), { fg: C.gray, bg }, next), arrow] : [arrow]
  return onBg(row(w, left, w < 80 ? [arrow] : wide), w, bg)
}

/**
 * Every line of the review, at width `w`: the overview, then each file under its bar (a viewed one
 * folded to its bar). `bars`: the line of each file's bar. Laid out again only when something it
 * shows changed (see View.version).
 */
export function layout(v: View, w: number, now: number, acts: Acts, spin = '⠋'): Layout {
  // The minute is in the key: the times in it ("3h ago", a running check) follow the clock.
  // A draft coming in aside is drawn as it comes, its spinner turning.
  const drafting = [...v.drafts.values()].filter(d => d.state === 'drafting').map(d => `${d.aside?.state}:${d.aside?.answer.length}`).join(',')
  // So are the questions asked here: where each stands, an answer as it streams, the words being typed.
  const state = (m: Qa): QaState => acts.qa?.(m) ?? (m.a != null ? { kind: 'answered', text: m.a } : { kind: 'lost', text: '' })
  const asks = v.convs.map(c => `${c.id}${c.folded ? '-' : ''}:${c.msgs.map(m => { const x = state(m); return `${x.kind}${x.text.length}` }).join(',')}`).join(';')
  const typed = v.typing ? JSON.stringify([v.typing.id, acts.input?.()]) : ''
  const isBusy = /(streaming|sending)/.test(asks)
  const key = `${w}|${v.version}|${v.isLoading || (v.pr && !v.files) || drafting || isBusy ? spin : ''}|${Math.floor(now / 60_000)}|${drafting}|${asks}|${typed}`
  if (v.layout?.key === key) return v.layout
  // An answer growing (or one coming in) moves nothing above it: the place you were at stays.
  if (v.layout && v.width === w && v.layout.asks !== asks && !v.restoreTo && !v.follow) {
    const a = placeAnchor(v)
    if (a) v.restoreTo = a
  }
  const units: Unit[] = []
  const code = new Map<number, Code>()
  const spots = new Map<string, number>()
  const cv = convPlacer(v, w, now, acts, spin, units, state)
  const lines = overviewLines(v, w, now, acts, spin, units, spots, cv)
  const bars: number[] = []
  const list = files(v)
  if (v.pr && !v.files) lines.push([], [t(`${spin} `, { fg: C.cyan }), t('Loading the changes (gh pr diff)…', { fg: C.gray })])
  if (v.diffFailed) lines.push([], [t('✗ ', { fg: C.red, bold: true }), t(clip(v.diffFailed, w - 2), { fg: C.gray })])
  if (v.files) {
    // Unified, never side by side: the review is read down the page.
    const wide = Math.min(w, SPLIT_AT - 1)
    // By chapter: each chapter's heading before its first file; a click folds its files to their bars.
    const groups = isChaptered(v) ? groupsOf(v)! : undefined
    const firstOf = new Map(groups?.map((g, n) => [g.paths[0]!, n]) ?? [])
    list.forEach((f, i) => {
      const n = firstOf.get(f.path)
      if (groups && n != null) lines.push(...chapterRows(groups[n]!, n + 1, w, { shut: v.folds.get(chapterKey(n)) === true, toggle: () => toggleChapter(v, n, acts) }))
      lines.push([])
      bars.push(lines.length)
      lines.push(fileBar(v, i, w, acts))
      if (isFolded(v, f)) return
      const p = f.patch
      const threads = threadsOf(v, f.path)
      const hasLines = !!p && !p.isBinary && p.hunks.some(h => h.lines.length)
      const isPlaced = (th: Thread) => hasLines && !th.isOutdated && p!.hunks.some(h => h.lines.some(l => isOn(th, l)))
      // A thread's rows go in under the code: the gutter's width in, as the code starts.
      const maxNo = Math.max(1, ...(p?.hunks ?? []).flatMap(h => h.lines.map(l => Math.max(l.old ?? 0, l.new ?? 0))))
      const indent = hasLines ? String(maxNo).length + 4 : 2
      const put = (th: Thread, placed: boolean) => {
        lines.push(...threadRows(v, th, w, now, acts, units, lines.length, { indent, placed, spin, ...(p ? { patch: p } : {}) }))
        lines.push(...cv(`unit:t:${th.id}`, indent, lines.length))
      }
      // Those whose line isn't in the diff (outdated), folded at the file's top; and the questions
      // about lines it no longer has.
      for (const th of threads) if (!isPlaced(th)) put(th, false)
      lines.push(...cv(`top:${f.path}`, indent, lines.length))
      if (!p) return void lines.push([t('  No changes to show here', { ...DIM, italic: true }), t(v.diffFailed ? '' : ' (GitHub doesn\'t give a diff for it)', DIM)])
      if (p.isBinary) return void lines.push([t('  A binary file: not shown', { ...DIM, italic: true })])
      if (!hasLines) return void lines.push([t(p.from && p.to && p.from !== p.to ? `  Renamed from ${p.from}, no changes inside` : '  No changes inside (its mode changed)', { ...DIM, italic: true })])
      // The rest under the line they are on: after its last row (a long line wraps).
      const under = new Map<number, Thread[]>()
      const placed = threads.filter(isPlaced)
      // Each row's diff line (a long one wraps over several rows), for picking lines with the mouse.
      const idxOf = new Map(flat(p).map((x, i) => [x.l, i]))
      const rowIdx: number[] = []
      const rows = patchLines(`review:${v.pr?.url}:${f.path}`, [p], w, wide, undefined, false, (l, end) => {
        while (rowIdx.length < end) rowIdx.push(idxOf.get(l) ?? -1)
        const here = placed.filter(th => isOn(th, l) && ![...under.values()].some(list => list.includes(th)))
        if (here.length) under.set(end, here)
      })
      const gw = String(maxNo).length + 3
      const pick = v.pick?.path === f.path ? v.pick : undefined
      const lo = pick ? Math.min(pick.a, pick.b) : -1
      const hi = pick ? Math.max(pick.a, pick.b) : -2
      const lastRow = pick ? rowIdx.lastIndexOf(hi) : -1
      // The diff renderer's own header row is the bar above.
      rows.forEach((l, k) => {
        if (!k) return
        // A hunk's ⋯ line N ⋯ row comes before its first line's rows.
        const idx = l[0]?.text.startsWith(' ⋯ line ') ? -1 : rowIdx[k] ?? -1
        let shown = widen(l, w)
        if (idx >= lo && idx <= hi) shown = pickMark(shown, k === lastRow ? hi - lo + 1 : 0, w)
        if (idx >= 0) code.set(lines.length, { path: f.path, idx, gw })
        lines.push(shown)
        for (const th of under.get(k + 1) ?? []) put(th, true)
        // Under a line's last row: the questions about lines ending there.
        if (idx >= 0 && rowIdx[k + 1] !== idx) lines.push(...cv(`lines:${f.path}:${idx}`, indent, lines.length))
      })
    })
    if (list.length) lines.push([], [t(`  End of the changes · ${list.length} file${list.length === 1 ? '' : 's'}, ${v.viewed.size} viewed`, DIM)])
  }
  // Threads on files the PR no longer has, last: folded, with their path.
  const known = new Set(list.map(f => f.path))
  const lost = v.files ? threadsInOrder(v).filter(th => !known.has(th.path)) : []
  if (lost.length) lines.push([], [t('  On files no longer in the PR', { ...DIM, italic: true })])
  for (const th of lost) {
    lines.push(...threadRows(v, th, w, now, acts, units, lines.length, { indent: 2, placed: false, isLost: true, spin }))
    lines.push(...cv(`unit:t:${th.id}`, 2, lines.length))
  }
  v.layout = { key, lines, bars, units, code, spots, asks }
  return v.layout
}

/** Draws the conversations placed at `place` (see placeOf), `indent` in, their first line at `at`. */
type Place = (place: string, indent: number, at: number) => Line[]

/**
 * Where a conversation shows: under the whole PR's row (`review`), a thread or comment (`unit:<key>`),
 * a check (`check:<link>`), the last of the lines it is about (`lines:<path>:<index>`); or, when its
 * part is gone, outdated, at its file's top (`top:<path>`: the lines aren't there, or read differently
 * at the new head) or the overview's (`gone`). Undefined while what it needs is still loading.
 */
export function placeOf(v: View, c: Pick<Conv, 'where' | 'sha' | 'lines'>): { at: string; outdated?: string } | undefined {
  const w = c.where
  if (w.kind === 'review') return { at: 'review' }
  if (w.kind === 'unit') {
    if (!v.talk) return v.talkFailed ? { at: 'gone', outdated: 'the comments couldn\'t load' } : undefined
    const isThread = w.key.startsWith('t:')
    const there = isThread ? v.talk.threads.some(x => `t:${x.id}` === w.key) : v.talk.comments.some((n, i) => `c:${n.url || i}` === w.key)
    return there ? { at: `unit:${w.key}` } : { at: 'gone', outdated: isThread ? 'the thread isn\'t on the PR any more' : 'the comment isn\'t on the PR any more' }
  }
  if (w.kind === 'failure') {
    const ch = v.pr?.checks.find(x => x.url === w.url) ?? v.pr?.checks.find(x => x.name === w.name && x.url)
    return ch ? { at: `check:${ch.url}` } : v.pr ? { at: 'gone', outdated: `${w.name} isn't among the checks now` } : undefined
  }
  if (!v.files) return undefined
  const f = files(v).find(x => x.path === w.path)
  const range = lineNo(w.a) === lineNo(w.b) ? `line ${lineNo(w.a)}` : `lines ${lineNo(w.a)}–${lineNo(w.b)}`
  if (!f) return { at: 'gone', outdated: `${basename(w.path)} isn't in the PR now` }
  const p = f.patch
  const a = p ? findLine(p, w.a) : -1
  const b = p ? findLine(p, w.b) : -1
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  // At another head the same numbers can be other lines: they count only if they read the same.
  const all = p ? flat(p) : []
  const same = !c.sha || !v.pr?.headSha || c.sha === v.pr.headSha || (!!c.lines && c.lines.length === hi - lo + 1 && c.lines.every((x, i) => all[lo + i]?.l.text === x))
  return a >= 0 && b >= 0 && same ? { at: `lines:${w.path}:${hi}` } : { at: `top:${w.path}`, outdated: `${range} changed` }
}

/** The conversations' drawer for one layout: each placed once, its unit noted (n / N, c). */
function convPlacer(v: View, w: number, now: number, acts: Acts, spin: string, units: Unit[], state: (m: Qa) => QaState): Place {
  const at = new Map<string, { c: Conv; outdated?: string }[]>()
  for (const c of [...v.convs].sort((a, b) => a.at - b.at)) {
    const p = placeOf(v, c)
    if (p) at.set(p.at, [...(at.get(p.at) ?? []), { c, ...(p.outdated ? { outdated: p.outdated } : {}) }])
  }
  // The notes not sent yet: after the conversations at the same place.
  const noted = new Map<string, { n: ReviewNote; outdated?: string }[]>()
  for (const n of v.notes) {
    const p = placeOf(v, n)
    if (p) noted.set(p.at, [...(noted.get(p.at) ?? []), { n, ...(p.outdated ? { outdated: p.outdated } : {}) }])
  }
  return (place, indent, from) => {
    const list = at.get(place) ?? []
    const notes = noted.get(place) ?? []
    if (!list.length && !notes.length) return []
    at.delete(place)
    noted.delete(place)
    const out: Line[] = []
    const tw = Math.max(24, Math.min(110, w - indent))
    const shift = (l: Line): Line => (l.length ? [pad(indent), ...l] : l)
    for (const { c, outdated } of list) {
      const key = convKey(c)
      const typing = v.typing?.id === c.id ? v.typing : undefined
      const input = typing && acts.input ? acts.input() : undefined
      // A new one, its first question being written: only the input.
      if (!c.msgs.length) {
        if (!input) continue
        const rows: Line[] = [[], ...inputRows(input, tw, `${c.title} · ${c.label}`, typing!.ask?.parts, typing!.ask?.guide ? { tail: 'no code, nothing else from the PR' } : {})]
        units.push({ key, from: from + out.length + 1, to: from + out.length + rows.length, shut: false })
        out.push(...rows.map(shift))
        continue
      }
      const shut = v.folds.get(key) ?? !!c.folded
      const r = convRows(c, {
        w: tw,
        now,
        spin,
        isSel: v.sel === key,
        shut,
        state,
        acts: {
          toggle: () => {
            toggleUnit(v, key)
            acts.draw()
          },
          reply: () => acts.reply?.(c.id),
          inChat: n => acts.inChat?.(c.id, n),
          again: n => acts.again?.(c.id, n),
        },
        ...(input ? { input: { input, title: '↩ follow up · Claude keeps the context' } } : {}),
        ...(outdated != null ? { outdated } : {}),
      })
      units.push({ key, from: from + out.length + r.head, to: from + out.length + r.lines.length, shut: shut && !input })
      out.push(...r.lines.map(shift))
    }
    for (const { n, outdated } of notes) {
      const key = noteKey(n)
      const typing = v.typing?.id === n.id && v.typing.note ? v.typing.note : undefined
      const input = typing && acts.input ? acts.input() : undefined
      if (typing && input) {
        const rows: Line[] = [[], ...noteInputRows(input, tw, n.label, typing.parts, typing.isEdit)]
        units.push({ key, from: from + out.length + 1, to: from + out.length + rows.length, shut: false })
        out.push(...rows.map(shift))
        continue
      }
      if (!n.text.trim()) continue
      const select = () => {
        v.sel = key
        v.version++
        acts.draw()
      }
      const r = noteRows(n, { w: tw, isSel: v.sel === key, ...(outdated != null ? { outdated } : {}), acts: { edit: () => acts.editNote?.(n.id), remove: () => acts.removeNote?.(n.id), select } })
      units.push({ key, from: from + out.length + r.head, to: from + out.length + r.lines.length, shut: false })
      out.push(...r.lines.map(shift))
    }
    return out
  }
}

/** The highest the top goes to follow a conversation's answer: its part's first row (a line picked, the thread or comment), a row above it. */
function partTop(v: View, c: Conv, head: number): number {
  const w = c.where
  const l = v.layout!
  let at = head
  if (w.kind === 'lines') {
    const p = files(v).find(f => f.path === w.path)?.patch
    const a = p ? findLine(p, w.a) : -1
    const b = p ? findLine(p, w.b) : -1
    for (const [line, x] of l.code) if (x.path === w.path && x.idx === Math.min(a, b) && line < at) at = line
  } else if (w.kind === 'unit') {
    const u = l.units.find(x => x.key === w.key)
    if (u) at = Math.min(at, u.from)
  } else if (w.kind === 'failure') {
    const line = l.spots.get(placeOf(v, c)?.at ?? '')
    if (line != null) at = Math.min(at, line)
  }
  return Math.max(0, at - 1)
}

/** The nearest diff line or comment head at or above the top: what an answer growing below it doesn't move. */
function placeAnchor(v: View): Anchor | undefined {
  const l = v.layout
  if (!l) return undefined
  let best: Anchor | undefined
  let line = -1
  for (const [at, c] of l.code) if (at <= v.top && at > line) [line, best] = [at, { code: { path: c.path, idx: c.idx }, row: at - v.top }]
  for (const u of l.units) if (u.from <= v.top && u.from > line) [line, best] = [u.from, { unit: u.key, row: u.from - v.top }]
  return best
}

/** A picked line's row: a yellow bar at its left; the last one's end says how many are picked. */
function pickMark(l: Line, count: number, w: number): Line {
  const [first, ...rest] = l
  if (!first) return l
  let out: Line = [{ ...first, text: '▌' }, { ...first, text: first.text.slice(1) }, ...rest]
  out[0] = { ...out[0]!, style: { ...first.style, fg: C.yellow, bold: true } }
  if (count) {
    const tag = ` ◂ ${count} line${count === 1 ? '' : 's'} picked `
    const bg = rest.at(-1)?.style?.bg ?? first.style?.bg
    out = [...clipLine(out, Math.max(0, w - cells(tag))), t(tag, { fg: C.yellow, bold: true, ...(bg != null ? { bg } : {}) })]
  }
  return out
}

// ---- Where you are, and moving ---------------------------------------------------------------

/** The section at the top: -1 the overview, else a file's index. */
export function sectionAt(bars: number[], top: number): number {
  let s = -1
  for (let i = 0; i < bars.length && bars[i]! <= top; i++) s = i
  return s
}

/** The furthest down the body scrolls: the end in view, or the last file's bar at the top. */
export const maxTop = (lines: number, bars: number[], rows: number) => Math.max(0, lines - rows, (bars.at(-1) ?? -1) + 1)

/**
 * Where you are, to come back to after the layout changes: the section, and how far into it; or a
 * comment or thread (by its unit's key), its head `row` lines under the top.
 */
type Anchor = { path: string | null; offset: number } | { unit: string; row: number } | { end: string } | { spot: string; row: number } | { code: { path: string; idx: number }; row: number }
function anchorOf(v: View): Anchor {
  const bars = v.layout?.bars ?? []
  const s = sectionAt(bars, v.top)
  if (s < 0) return { path: null, offset: v.top }
  return { path: files(v)[s]?.path ?? null, offset: v.top - bars[s]! - 1 }
}
/** The next frame shows the end of the thread or comment `key` (where its reply is written), if it is below the view. */
export function showEnd(v: View, key: string) {
  if (!v.restoreTo) v.restoreTo = { end: key }
}
/** Every caller changed the version, so the next frame lays it out again, then goes back to `a`. */
function restore(v: View, a: Anchor) {
  v.restoreTo = a
}

// ---- The screen's pieces -----------------------------------------------------------------------

/** The pinned header: ← back, the PR's chip, branch → base, the checks; whole pieces drop when narrow. */
export function bannerLine(v: View, w: number, acts: Acts): Line {
  const back = t('← back', { fg: C.cyan, bold: true }, acts.close)
  const pr = v.pr
  const chipStyle: Style = { bg: v.failed ? C.red : pr ? C.green : C.yellow, fg: 16, bold: true }
  const head = pr ? `PR #${pr.number}` : refLabel(v.ref)
  const chip = (title: string) => t(` ${head}${title ? ` · ${title}` : ''} `, chipStyle, pr ? () => acts.open(pr.url) : undefined)
  if (!pr) return clipLine([back, t(' '), chip(v.failed ? 'couldn\'t load' : 'loading…')], w)
  const branch: Span[] = [t(`  ${pr.head} → ${pr.base}`, { fg: C.gray })]
  const checks = checkSpans(pr.checks)
  const rest: Span[] = checks.length ? [t(' · ', { fg: C.faint }), ...checks] : []
  const n = v.talk?.threads.length ?? 0
  const first = threadsInOrder(v)[0]
  const talk: Span[] = n ? [t(' · ', { fg: C.faint }), t(`${n} review thread${n === 1 ? '' : 's'}`, { fg: C.cyan }, first ? () => acts.goThread(`t:${first.id}`) : undefined)] : []
  // The notes not sent yet, counted, and send ▸: kept as long as anything after the title is.
  const k = pendingNotes(v).length
  const notes: Span[] = k ? [t('  '), t(`◆ ${notesCount(k)}`, { fg: C.yellow, bold: true }, acts.sendNotes), t(' · ', { fg: C.faint }), t('send ▸', { fg: C.cyan, bold: true }, acts.sendNotes)] : []
  const base = [back, t(' '), chip(pr.title), ...notes]
  for (const l of [[...base, ...branch, ...rest, ...talk], [...base, ...branch, ...rest], [...base, ...(checks.length ? [t('  '), ...checks] : [])], [...base, ...branch], base]) if (lineCells(l) <= w) return l
  // Even the title doesn't fit: cut at a word.
  const room = w - lineCells([back, t(' '), ...notes]) - cells(` ${head} · `) - 1
  const title = clipWords(pr.title, room)
  return clipLine([back, t(' '), chip(title), ...notes], w)
}

/** The checks in a few words: each by name when there are few, else counted. */
function checkSpans(checks: Check[]): Span[] {
  if (!checks.length) return []
  if (checks.length <= 3)
    return checks.flatMap((c, i) => {
      const look = CHECK_LOOK[c.state]
      return [...(i ? [t('  ')] : []), t(`${look.icon} ${c.name}`, { fg: look.fg })]
    })
  const n = tally(checks)
  const out: Span[] = []
  const add = (k: number, icon: string, fg: number) => k && out.push(...(out.length ? [t('  ')] : []), t(`${icon} ${k}`, { fg }))
  add(n.pass, '✓', C.green)
  add(n.fail, '✗', C.red)
  add(n.running, '●', C.yellow)
  add(n.other, '○', C.gray)
  return out
}

/** The footer's key hints for where you are: whole hints drop, from the end, as the room runs out. */
export function footerLine(v: View, w: number, onFile: boolean): Line {
  // A question before something goes to GitHub: only it.
  if (v.confirm) return row(w, confirmSpans(v.confirm))
  // Asking under a part: its keys only.
  if (v.typing) {
    const keys: [string, string][] = [['Enter', v.typing.note ? 'keep the note (nothing is sent)' : 'send to Claude'], ['Alt+Enter', 'new line'], ['Esc', 'cancel']]
    for (let n = keys.length; n > 0; n--) if (lineCells(hintSpans(keys.slice(0, n))) <= w) return row(w, hintSpans(keys.slice(0, n)))
    return row(w, [])
  }
  // The keys for what is picked or selected first: they are what you'd do next.
  const sel = v.sel
  const th = sel?.startsWith('t:') ? v.talk?.threads.find(x => `t:${x.id}` === sel) : undefined
  const isComment = !!sel?.startsWith('c:')
  const isNew = sel === NEW
  const d = sel ? v.drafts.get(sel) : undefined
  // The footer is drawn before the layout: a draft that just came is settled here.
  if (d) draftText(d)
  const isConv = !!sel?.startsWith('q:')
  const isNote = !!sel?.startsWith('note:')
  const now: [string, string][] = v.pick
    ? [['?', 'ask Claude about these lines'], ['a', 'add a note']]
    : isNote
    ? [['e', 'edit note'], ['x', 'remove']]
    : isConv
    ? [['r', 'follow up']]
    : d && d.state !== 'drafting' && d.state !== 'posting'
    ? [['p', 'post'], ['e', 'edit'], ['x', 'discard']]
    : th
    ? (th.isResolved ? [['?', 'explain'], ['d', 'draft a reply'], ['w', 'reply'], ['a', 'note']] : [['?', 'explain'], ['f', 'fix it'], ['d', 'draft a reply'], ['R', 'resolve'], ['w', 'reply'], ['a', 'note']])
    : isComment
    ? [['?', 'explain'], ['w', 'reply'], ['a', 'note']]
    : isNew
    ? [['w', 'write a comment'], ['d', 'Claude drafts one']]
    : []
  // On the overview with nothing selected: how to explain a comment, and write one, first.
  const hasComments = !!v.talk?.comments.length
  const start: [string, string][] = !onFile && !sel && !v.pick && v.talk ? [...(hasComments ? ([['n', 'select a comment'], ['?', 'explain']] as [string, string][]) : []), ['w', 'comment on the PR']] : []
  // The comments' keys once there are some.
  const talk: [string, string][] = isConv ? [['c', 'fold/unfold'], ['n', 'next']] : v.talk && (v.talk.comments.length || v.talk.threads.length) ? (onFile ? [['c', 'fold/unfold thread'], ['C', 'all threads'], ['n', 'next comment']] : [['c', w < 80 ? 'fold' : 'fold/unfold'], ['C', 'all'], ...(hasComments && start.length ? [] : ([['n', 'next comment']] as [string, string][]))]) : []
  // Notes waiting: S sends them, right after what you'd do here.
  const k = pendingNotes(v).length
  const send: [string, string][] = k ? [['S', `send ${notesCount(k)}`]] : []
  // A big PR: G guides; once sorted, G switches the order.
  const sorted = v.files ? groupsOf(v) : undefined
  const guide: [string, string][] = sorted ? [['G', isChaptered(v) ? 'usual order' : 'chapter order']] : v.pr && v.files && isBig(v.pr, v.files) && !onFile ? [['G', 'guide me']] : []
  const keys: [string, string][] = v.picker
    ? [['↑↓', 'choose'], ['Enter', 'go to it'], ['Esc', 'close']]
    : !v.pr
    ? [['r', 'try again']]
    : now.length
    ? [...now, ...send, ...talk, ['[ ]', 'prev/next file'], ['o', 'overview'], ['g', 'GitHub'], ...(isConv ? [] : ([['r', 'refresh']] as [string, string][]))]
    : onFile
    ? [...send, ['↑↓', 'lines'], ...talk, ['[ ]', 'prev/next file'], ['v', 'viewed'], ...guide, ['Ctrl+P', 'go to file'], ['o', 'overview'], ['g', 'GitHub'], ['r', 'refresh']]
    : [...start, ...send, ...guide, ['↑↓', 'move'], ...talk, [']', w < 80 ? 'files' : 'first file'], ['o', 'overview'], ['Ctrl+P', 'go to'], ['g', 'GitHub'], ['r', 'refresh']]
  const right = hintSpans([['Esc', v.pick ? 'clear' : 'back']])
  for (let n = keys.length; n > 0; n--) {
    const left = hintSpans(keys.slice(0, n))
    if (lineCells(left) + lineCells(right) + 2 <= w) return row(w, left, right)
  }
  return row(w, [], right)
}

/**
 * The status line's note: what Claude has seen of this PR in this session, each part you sent it,
 * cut to `max` cells (the review's panel lists them all); or that it has seen none of it.
 */
export function seenSpans(seen: string[], max = 80): Span[] {
  if (!seen.length) return [t('◌ ', { fg: C.faint }), t('Claude hasn’t seen this PR', { fg: 243, italic: true })]
  const head: Span[] = [t('◉ ', { fg: C.claude }), t('Claude has seen: ', { fg: C.gray })]
  for (let n = seen.length; n > 0; n--) {
    const more = seen.length - n
    const l: Span[] = [...head, t(seen.slice(0, n).join(' · '), { fg: C.white }), ...(more ? [t(` +${more} more`, { fg: C.gray })] : [])]
    if (lineCells(l) <= max) return l
  }
  return clipLine([...head, t(`${seen.length} parts`, { fg: C.white })], max)
}

/** The panel in the review: the PR, the overview, the files (viewed ones ticked), the review threads, the checks. */
export function panelRows(v: View, pw: number, h: number, acts: Acts, claude: Span[], now: number): Line[] {
  const pr = v.pr
  const s = sectionAt(v.layout?.bars ?? [], v.top)
  const head: Line[] = [row(pw, [t(`≡ ${pr ? `PR #${pr.number}` : refLabel(v.ref)}`, { bold: true, fg: C.cyan })], claude), row(pw, [t(pr ? pr.title : v.failed ? 'couldn\'t load' : 'loading…', { fg: C.gray })]), rule(pw)]
  if (!pr) return head
  const ov = row(pw, [s < 0 ? t('▸ ', { fg: C.cyan, bold: true }) : t('  '), t('Overview', s < 0 ? { bold: true, fg: C.white } : {}, acts.goOverview)], [t('o', { fg: 244 })])
  const list = files(v)
  const threads = threadsInOrder(v)
  const talkOf = new Map<string, number>()
  for (const th of threads) talkOf.set(th.path, (talkOf.get(th.path) ?? 0) + 1)
  // In a wide panel the counts line up, a file's 💬 or not.
  const lineUp = pw >= 30 && talkOf.size > 0
  const fileLines: Line[] = list.map((f, i) => {
    const isOn = i === s
    const isViewed = v.viewed.has(f.path)
    const name = pw < 30 ? basename(f.path) : f.path
    const lead = isOn ? t('▸ ', { fg: C.cyan, bold: true }) : isViewed ? t('✓ ', { fg: C.green }) : t('  ')
    const n = talkOf.get(f.path) ?? 0
    const l = row(pw, [lead, t(name, isOn ? { bold: true, fg: C.white } : isViewed ? { fg: C.gray } : {}, () => acts.goFile(i))], [...counts(f.additions, f.deletions), ...(n ? [t(` 💬${n}`, { fg: C.cyan })] : lineUp ? [t('    ')] : [])])
    return isOn ? onBg(l, pw, ON_BG) : l
  })
  // By chapter: each chapter's title (numbered, dim) before its first file. `at`: each file's row.
  const groups = isChaptered(v) ? groupsOf(v)! : undefined
  const firstOf = new Map(groups?.map((g, n) => [g.paths[0]!, n]) ?? [])
  const fileRows: Line[] = []
  const rowOfFile: number[] = []
  list.forEach((f, i) => {
    const n = firstOf.get(f.path)
    if (groups && n != null) fileRows.push([t(clip(`${groups[n]!.isOther ? '' : `${n + 1} · `}${groups[n]!.title}`, pw), { fg: C.magenta, bold: true })])
    rowOfFile.push(fileRows.length)
    fileRows.push(fileLines[i]!)
  })
  // The review threads: where, who, open or resolved (those last); a click goes to one.
  const threadRows: Line[] = [...threads.filter(th => !th.isResolved), ...threads.filter(th => th.isResolved)].map(th => {
    const where = `${basename(th.path)}:${th.line ?? th.originalLine ?? ''}`.replace(/:$/, '')
    const login = th.notes[0]?.login ?? ''
    const go = () => acts.goThread(`t:${th.id}`)
    // Who started it in their own colour, as in the review (a name is never grey).
    const who: Span[] = pw < 30 || !login ? [] : [t(' ', {}, go), t(login, { fg: colourOf(login) }, go)]
    const l = th.isResolved
      ? row(pw, [t(' ✓ ', { fg: C.faint }), t(where, { fg: C.faint }, go), ...who], [t('resolved', { fg: C.faint })])
      : row(pw, [t(' ● ', { fg: C.gray }), t(where, { fg: C.cyan }, go), ...who], [th.isOutdated ? t('outdated', { fg: C.gray }) : t('open', { fg: C.cyan })])
    return v.sel === `t:${th.id}` ? onBg(l, pw, ON_BG) : l
  })
  const talkHead = row(pw, [t('Review threads', { bold: true })], [!v.talk ? t(v.talkFailed ? 'couldn\'t load' : 'loading…', { fg: C.faint }) : t(String(threads.length), { fg: C.faint })])
  const showTalk = !v.talk ? v.isTalkLoading || !!v.talkFailed : threads.length > 0
  const MAX_THREADS = 6
  const shownThreads = threadRows.length > MAX_THREADS ? [...threadRows.slice(0, MAX_THREADS - 1), [t(`  ↓ ${threadRows.length - MAX_THREADS + 1} more: n goes through them`, { fg: C.faint })]] : threadRows
  const talkRows: Line[] = showTalk ? [rule(pw), talkHead, ...shownThreads] : []
  const checks = pr.checks
  const n = tally(checks)
  const checkHead = row(pw, [t('Checks', { bold: true })], n.fail ? [t(`${n.fail} failed`, { fg: C.red })] : n.running ? [t(`${n.running} running`, { fg: C.yellow })] : checks.length ? [t(`${n.pass} passed`, { fg: C.green })] : [t('none', { fg: C.faint })])
  const checkRows = checks.map(c => {
    const look = CHECK_LOOK[c.state]
    const time = c.state === 'running' ? t('running…', { fg: C.yellow }) : c.state === 'queued' ? t('queued', { fg: C.yellow }) : t(duration(c, now), { fg: C.faint })
    return row(pw, [t(` ${look.icon} `, { fg: look.fg }), t(c.name, {}, c.url ? () => acts.open(c.url!) : undefined)], [time])
  })
  const filesHead = row(pw, [t('Files', { bold: true })], [t(`${list.filter(f => v.viewed.has(f.path)).length} of ${list.length} viewed`, { fg: C.faint })])
  // The notes not sent yet: where each is (a click goes to it), and send ▸.
  const pend = pendingNotes(v)
  const MAX_NOTES = 4
  const noteList: Line[] = pend.slice(0, pend.length > MAX_NOTES ? MAX_NOTES - 1 : MAX_NOTES).map(n => {
    const go = () => acts.goThread(noteKey(n))
    const l = row(pw, [t(' ◆ ', { fg: C.yellow }, go), t(n.label, { fg: C.gray }, go)])
    return v.sel === noteKey(n) ? onBg(l, pw, ON_BG) : l
  })
  if (pend.length > MAX_NOTES) noteList.push([t(`  ↓ ${pend.length - MAX_NOTES + 1} more: n goes through them`, { fg: C.faint })])
  const notesRows: Line[] = pend.length ? [rule(pw), row(pw, [t('Notes', { bold: true }), t(` ${pend.length}`, { fg: C.faint })], [t('send ▸', { fg: C.cyan, bold: true }, acts.sendNotes)]), ...noteList] : []
  // The files' box fits what room the rest leaves, the file you are on in it.
  const fixed = head.length + 2 + 1 + 1 + Math.min(checkRows.length, 6) + 1 + talkRows.length + notesRows.length + (v.seen.length ? Math.min(v.seen.length, 4) + 2 : 0)
  const room = Math.max(3, h - fixed)
  let shownFiles = fileRows
  if (fileRows.length > room) {
    const from = Math.max(0, Math.min(Math.max(0, rowOfFile[s] ?? 0) - Math.floor(room / 2), fileRows.length - room + 1))
    const cut = fileRows.slice(from, from + room - 1)
    const more = fileRows.length - from - cut.length
    shownFiles = [...(from ? [[t(`  ↑ ${from} more`, { fg: C.faint })]] : []), ...cut.slice(from ? 1 : 0), ...(more > 0 ? [[t(`  ↓ ${more} more`, { fg: C.faint })]] : [])]
  }
  // What Claude has seen of the PR: each part, in the order it went.
  const seenRows: Line[] = v.seen.length ? [rule(pw), row(pw, [t('Claude has seen', { bold: true })], [t(String(v.seen.length), { fg: C.faint })]), ...v.seen.map(x => row(pw, [t(' ◉ ', { fg: C.claude }), t(x, { fg: C.gray })]))] : []
  return [...head, s < 0 ? onBg(ov, pw, ON_BG) : ov, filesHead, ...(v.files ? shownFiles : [[t('  loading…', { fg: C.faint })]]), ...notesRows, ...talkRows, rule(pw), checkHead, ...checkRows, ...seenRows]
}

// ---- Ctrl+P: go to a file --------------------------------------------------------------------

/** `q`'s letters in `text`, in order (case aside): where they are, and how well it matches (higher better). */
export function fuzzy(text: string, q: string): { score: number; at: number[] } | undefined {
  if (!q) return { score: 0, at: [] }
  const low = text.toLowerCase()
  const lq = q.toLowerCase()
  const name = low.lastIndexOf('/') + 1
  // A run of the letters together scores best, in the file's own name better still.
  const inName = low.indexOf(lq, name)
  const any = inName >= 0 ? inName : low.indexOf(lq)
  if (any >= 0) return { score: 1000 + (inName >= 0 ? 500 : 0) - any, at: Array.from({ length: lq.length }, (_, k) => any + k) }
  const at: number[] = []
  let from = 0
  for (const ch of lq) {
    const i = low.indexOf(ch, from)
    if (i < 0) return undefined
    at.push(i)
    from = i + 1
  }
  let gaps = 0
  for (let k = 1; k < at.length; k++) gaps += at[k]! - at[k - 1]! - 1
  return { score: 500 - gaps - at[0]!, at }
}

/** The files that match the picker's words, best first. */
export function pickerMatches(v: View): { i: number; at: number[] }[] {
  const q = v.picker?.q ?? ''
  const out: { i: number; at: number[]; score: number }[] = []
  files(v).forEach((f, i) => {
    const m = fuzzy(f.path, q)
    if (m) out.push({ i, at: m.at, score: m.score })
  })
  return out.sort((a, b) => b.score - a.score || a.i - b.i)
}

/** The picker's box: its lines, `inner` + 4 wide, for at most `h` rows. */
export function pickerBox(v: View, inner: number, h: number, acts: Acts): Line[] {
  const p = v.picker!
  const list = files(v)
  const ms = pickerMatches(v)
  p.at = Math.max(0, Math.min(p.at, ms.length - 1))
  const border: Style = { fg: C.cyan }
  const body: Line[] = [
    row(inner, [t('⌕ ', { fg: C.cyan, bold: true }), t(p.q, { bold: true }), t('▍', { fg: C.cyan })], [t(`${ms.length} of ${list.length} file${list.length === 1 ? '' : 's'}`, { fg: C.faint })]),
    rule(inner),
    row(inner, [t('Files', { fg: C.yellow, bold: true })], [t('+/−      viewed', { fg: C.faint })]),
  ]
  const room = Math.max(1, h - 2 - body.length - 3)
  const from = Math.max(0, Math.min(p.at - Math.floor(room / 2), ms.length - room))
  ms.slice(from, from + room).forEach((m, k) => {
    const f = list[m.i]!
    const isOn = from + k === p.at
    const name: Span[] = []
    const marks = new Set(m.at)
    let run = ''
    let runOn = false
    const flush = () => run && name.push(t(run, runOn ? { fg: C.yellow, bold: true, underline: true } : isOn ? { fg: C.white, bold: true } : {}))
    ;[...f.path].forEach((ch, idx) => {
      // Indexes are UTF-16 positions: a character outside the BMP takes two.
      const pos = [...f.path].slice(0, idx).join('').length
      const on = marks.has(pos)
      if (on !== runOn) {
        flush()
        run = ''
        runOn = on
      }
      run += ch
    })
    flush()
    const go = () => acts.goFile(m.i)
    const l = row(inner, [isOn ? t('▸ ', { fg: C.cyan, bold: true }) : t('  '), ...name.map(s => ({ ...s, action: go }))], [...counts(f.additions, f.deletions), t(v.viewed.has(f.path) ? '  ✓ viewed' : '  ☐       ', { fg: v.viewed.has(f.path) ? C.green : C.faint })])
    body.push(isOn ? onBg(l, inner, ON_BG) : l)
  })
  if (!ms.length) body.push([t('  No file matches.', { fg: C.faint, italic: true })])
  const miss = list.filter((_, i) => !ms.some(m => m.i === i))
  if (miss.length && p.q) body.push([t(clip(`  ${miss.length} more don’t match: ${miss.map(f => basename(f.path)).join(', ')}`, inner), { fg: C.faint, italic: true })])
  body.push(rule(inner), hintSpans([['↑↓', 'choose'], ['Enter', 'go to it'], ['Esc', 'close']]))
  const title = ' Go to file '
  const tag = ' Ctrl+P '
  return [
    [t('╭─', border), t(title, { fg: C.cyan, bold: true }), t('─'.repeat(Math.max(0, inner + 2 - 1 - cells(title) - cells(tag) - 1)), border), t(tag, { fg: C.faint }), t('─╮', border)],
    ...body.map(l => [t('│ ', border), ...fit(l, inner), t(' │', border)]),
    [t('╰' + '─'.repeat(inner + 2) + '╯', border)],
  ]
}

type Cell = { ch: string; span: Span; w: number }
function toCells(l: Line): Cell[] {
  const out: Cell[] = []
  for (const s of l)
    for (const ch of s.text) {
      const w = charCells(ch)
      if (w === 0 && out.length) {
        out.at(-1)!.ch += ch
        continue
      }
      out.push({ ch, span: s, w })
      if (w === 2) out.push({ ch: '', span: s, w: 0 })
    }
  return out
}
function fromCells(cs: Cell[]): Line {
  const out: Line = []
  let src: Span | undefined
  for (const c of cs) {
    if (c.w === 0 && !c.ch) continue
    if (src === c.span) out.at(-1)!.text += c.ch
    else out.push({ ...c.span, text: c.ch })
    src = c.span
  }
  return out
}
/** `box` drawn over `base` from row `top`, column `left`; a wide character its edge cuts becomes a space. */
export function overlay(base: Line[], box: Line[], top: number, left: number, w: number): Line[] {
  return base.map((l, r) => {
    if (r < top || r >= top + box.length) return l
    const cs = toCells(fit(l, w))
    const b = toCells(box[r - top]!)
    const blank = (i: number) => {
      if (cs[i]?.w === 0) {
        cs[i - 1] = { ch: ' ', span: cs[i - 1]!.span, w: 1 }
        cs[i] = { ch: ' ', span: cs[i]!.span, w: 1 }
      }
    }
    blank(left)
    blank(left + b.length)
    cs.splice(left, b.length, ...b)
    return fromCells(cs)
  })
}
/** Lines dimmed behind the picker, their clicks off. */
export const dimLines = (ls: Line[]): Line[] => ls.map(l => l.map(s => ({ text: s.text, style: { fg: 240, ...(s.style?.bg != null ? { bg: 234 } : {}) } })))

// ---- The frame -------------------------------------------------------------------------------

/**
 * The chat area of the review, `rows` lines of `w` cells: the pinned bar (the overview's or the file's
 * you are in), then the body from `top`. The picker, when open, over it all.
 */
export function chatArea(v: View, w: number, rows: number, now: number, acts: Acts, spin: string): Line[] {
  // Another width: the place you were at, from the layout it was laid out in.
  if (!v.restoreTo && v.width && v.width !== w && v.layout) v.restoreTo = anchorOf(v)
  const { lines, bars } = layout(v, w, now, acts, spin)
  v.rows = Math.max(1, rows - 1)
  if (v.restoreTo) {
    const a = v.restoreTo
    delete v.restoreTo
    if ('unit' in a) {
      const u = v.layout!.units.find(x => x.key === a.unit)
      if (u) v.top = Math.max(0, u.from - a.row)
    } else if ('end' in a) {
      // Its last row in sight, above a toast's row (what you write, its draft, the question before
      // posting), moving no more than that.
      const u = v.layout!.units.find(x => x.key === a.end)
      if (u && u.to + 1 > v.top + v.rows) v.top = Math.max(0, u.to + 1 - v.rows)
    } else if ('spot' in a) {
      const at = v.layout!.spots.get(a.spot)
      if (at != null) v.top = Math.max(0, at - a.row)
    } else if ('code' in a) {
      for (const [line, c] of v.layout!.code)
        if (c.path === a.code.path && c.idx === a.code.idx) {
          v.top = Math.max(0, line - a.row)
          break
        }
    } else {
      const i = a.path == null ? -1 : files(v).findIndex(f => f.path === a.path)
      v.top = a.path == null ? Math.min(a.offset, (bars[0] ?? lines.length) - 1) : i >= 0 ? bars[i]! + 1 + Math.max(0, a.offset) : 0
    }
  }
  // An answer coming in under a question just sent: its end in sight, the part it is about never pushed off the top.
  if (v.follow) {
    const u = v.layout!.units.find(x => x.key === v.follow)
    const c = v.convs.find(x => convKey(x) === v.follow)
    if (!u || !c) delete v.follow
    else if (u.to + 1 > v.top + v.rows) v.top = Math.max(v.top, Math.min(u.to + 1 - v.rows, partTop(v, c, u.from)))
  }
  v.width = w
  v.top = Math.max(0, Math.min(v.top, maxTop(lines.length, bars, v.rows)))
  const s = sectionAt(bars, v.top)
  // On a file's own bar, the pinned one stands for it: the body starts under it.
  const from = bars[s] === v.top ? v.top + 1 : v.top
  v.from = from
  const pinned = s < 0 ? overviewBar(v, w, acts) : fileBar(v, s, w, acts, { pinned: true })
  const body = lines.slice(from, from + v.rows)
  let out: Line[] = [pinned, ...body, ...Array.from({ length: Math.max(0, v.rows - body.length) }, () => [] as Line)]
  if (v.picker && files(v).length) {
    const inner = Math.max(20, Math.min(80, w - 6))
    const box = pickerBox(v, inner, Math.max(8, rows - 2), acts)
    out = overlay(dimLines(out), box, Math.min(3, Math.max(0, rows - box.length)), Math.max(0, Math.floor((w - inner - 4) / 2)), w)
  }
  return out
}

// ---- Keys ------------------------------------------------------------------------------------

export function currentFile(v: View): number {
  return sectionAt(v.layout?.bars ?? [], v.top)
}

/** To the top of file `i` (its bar pinned). */
export function goFile(v: View, i: number) {
  const bars = v.layout?.bars ?? []
  if (bars[i] == null) return
  v.top = bars[i]! + 1
}

export function goOverview(v: View) {
  v.top = 0
}

/** To a comment or thread, selected: its file opened if it was folded, its head a little under the top. */
export function goUnit(v: View, key: string) {
  const th = key.startsWith('t:') ? v.talk?.threads.find(x => `t:${x.id}` === key) : undefined
  if (th && v.viewed.has(th.path)) v.opened.add(th.path)
  v.sel = key
  v.version++
  v.restoreTo = { unit: key, row: 2 }
}

/** A line's number as a range says it: the new file's, else (a removed line) the old's. */
const lineNo = (at: LineAt) => at.new ?? at.old ?? 0

/**
 * Opened from a message sent from the review (View.goal): once the PR, its diff, comments and logs
 * have loaded (a refresh included, so nothing moves after), to the part the message asked about,
 * as it was then: the lines picked again, the thread or comment selected (opened if it was folded,
 * and the earlier comments with it), the failing check on a band, or the overview. What can't be
 * found any more (the PR changed since) is said with `say`, the review left at the file or overview.
 */
export function reachGoal(v: View, say: (text: string) => void) {
  const g = v.goal
  if (!g) return
  if (!v.pr) {
    if (v.failed) delete v.goal
    return
  }
  const isLogLoading = [...v.logs.values()].some(l => 'loading' in l)
  if (!v.files || v.isLoading || v.isRefreshing || v.isTalkLoading || (!v.talk && !v.talkFailed) || isLogLoading) return
  const pr = v.pr
  delete v.goal
  delete v.pick
  delete v.mark
  delete v.notice
  delete v.sel
  v.version++
  const w = g.where
  const moved = !!g.sha && !!pr.headSha && g.sha !== pr.headSha
  const overview = () => (v.restoreTo = { path: null, offset: 0 })
  if (w.kind === 'review') return void overview()
  if (w.kind === 'unit') {
    const list = v.talk?.comments ?? []
    const th = w.key.startsWith('t:') ? v.talk?.threads.find(x => `t:${x.id}` === w.key) : undefined
    const at = w.key.startsWith('c:') ? list.findIndex((n, i) => `c:${n.url || i}` === w.key) : -1
    if (!th && at < 0) {
      overview()
      return say(!v.talk ? 'The comments couldn\'t load: r tries again.' : th === undefined && w.key.startsWith('t:') ? 'That thread isn\'t on the PR any more.' : 'That comment isn\'t on the PR any more.')
    }
    // Open, to read: folded (a bot's, a resolved thread) or among the earlier comments.
    v.folds.set(w.key, false)
    if (at >= 0 && at < earlierCount(list)) v.folds.set('earlier', false)
    return goUnit(v, w.key)
  }
  if (w.kind === 'failure') {
    // A run again has a new link: the same check by its name then.
    const c = pr.checks.find(x => x.url === w.url) ?? pr.checks.find(x => x.name === w.name && x.url)
    if (!c) {
      overview()
      return say(`${w.name} isn't among the PR's checks any more.`)
    }
    v.mark = `check:${c.url}`
    v.restoreTo = { spot: v.mark, row: 2 }
    if (c.state !== 'fail') say(c.state === 'pass' ? `${c.name} passes now.` : c.state === 'running' || c.state === 'queued' ? `${c.name} is running again.` : `${c.name} is ${c.state} now.`)
    return
  }
  const list = files(v)
  const f = list.find(x => x.path === w.path)
  const range = lineNo(w.a) === lineNo(w.b) ? `Line ${lineNo(w.a)}` : `Lines ${lineNo(w.a)}–${lineNo(w.b)}`
  if (!f) {
    overview()
    return say(`${w.path} isn't in the PR now${moved ? ': the PR changed since' : ''}.`)
  }
  if (v.viewed.has(f.path)) v.opened.add(f.path)
  const a = f.patch ? findLine(f.patch, w.a) : -1
  const b = f.patch ? findLine(f.patch, w.b) : -1
  if (a < 0 || b < 0) {
    v.restoreTo = { path: f.path, offset: 0 }
    return say(`${range} of ${basename(f.path)} ${lineNo(w.a) === lineNo(w.b) ? 'isn\'t' : 'aren\'t'} in the diff now${moved ? ': the PR changed since' : ''}.`)
  }
  v.pick = { path: f.path, a, b }
  v.restoreTo = { code: { path: f.path, idx: Math.min(a, b) }, row: 3 }
  if (moved) say(`The PR has new commits since: ${range.toLowerCase()} may read differently now.`)
}

/** n / N: the next (or previous) comment or thread, in the order they are on the screen, selected and in view. */
export function stepUnit(v: View, d: 1 | -1): string {
  // Comments and threads: not the new comment's row (w writes one).
  const units = (v.layout?.units ?? []).filter(u => u.key !== NEW && u.key !== SEND_KEY)
  if (!units.length) return !v.talk ? (v.talkFailed ? 'The comments couldn\'t load: r tries again.' : 'The comments are still loading.') : 'No comments or threads to go to.'
  // From the one selected while it is in sight; else from what is on the screen.
  const at = units.findIndex(u => u.key === v.sel && u.to > v.top && u.from < v.top + v.rows)
  let next: Unit | undefined
  if (at >= 0) next = units[at + d]
  else next = d > 0 ? units.find(u => u.from >= v.top) ?? units.at(-1) : [...units].reverse().find(u => u.from < v.top + v.rows) ?? units[0]
  if (!next) return d > 0 ? 'That\'s the last comment.' : 'That\'s the first comment.'
  v.sel = next.key
  v.version++
  // In view: the whole of it when it fits, else its head a little under the top.
  if (next.from < v.top || next.to > v.top + v.rows) v.top = Math.max(0, next.from - 2)
  return ''
}

/** c: folds or opens the selected comment or thread, or else the first one on the screen. */
export function foldOne(v: View): string {
  // The new comment's row doesn't fold, nor does a note.
  const units = (v.layout?.units ?? []).filter(u => u.key !== NEW && u.key !== SEND_KEY && !u.key.startsWith('note:'))
  const shown = (u: Unit) => u.to > v.top && u.from < v.top + v.rows
  const u = units.find(x => x.key === v.sel) ?? units.find(x => x.from >= v.top && shown(x)) ?? units.find(shown)
  if (!u) return units.length ? 'No comment on the screen: n goes to the next one.' : !v.talk ? 'The comments are still loading.' : 'No comments or threads to fold.'
  toggleUnit(v, u.key)
  return ''
}

/** C: every comment and thread folded, or (when all are) opened. */
export function foldAll(v: View): string {
  const talk = v.talk
  const convs = v.convs.filter(c => c.msgs.length)
  if ((!talk || (!talk.comments.length && !talk.threads.length)) && !convs.length) return talk ? 'No comments or threads to fold.' : 'The comments are still loading.'
  const isAnyOpen = (v.layout?.units ?? []).some(u => !u.shut && u.key !== 'earlier' && u.key !== NEW)
  const keys = [...(talk ? ['earlier', ...talk.comments.map((n, i) => `c:${n.url || i}`), ...talk.threads.map(th => `t:${th.id}`)] : []), ...convs.map(convKey)]
  for (const k of keys) v.folds.set(k, isAnyOpen)
  for (const c of convs) {
    if (isAnyOpen) c.folded = true
    else delete c.folded
  }
  if (convs.length) v.persist?.()
  v.version++
  const keep = anchorOf(v)
  restore(v, keep)
  return ''
}

/** v: the file you are in marked viewed (it folds), or not; kept for this PR and its head commit. */
export function toggleViewed(v: View, i: number, viewedPath: string): string {
  const f = files(v)[i]
  if (!f || !v.pr) return ''
  if (v.viewed.has(f.path)) v.viewed.delete(f.path)
  else v.viewed.add(f.path)
  v.opened.delete(f.path)
  v.version++
  restore(v, { path: f.path, offset: -1 })
  const ok = saveViewed(viewedPath, viewedKey(v.pr), v.viewed)
  return ok ? '' : 'Couldn\'t save the viewed files in ~/.clued.'
}

export type KeyIo = Acts & {
  toast: (text: string) => void
  refresh: () => void
  viewedPath: string
  /** Your reply in the box: Enter keeps it as a draft, Esc drops it. */
  saveWriting: () => void
  cancelWriting: () => void
  /** The answer to the question before posting or resolving. */
  answer: (yes: boolean) => void
  /** The input under a part: Enter sends the question, Esc drops it. */
  sendTyping?: () => void
  cancelTyping?: () => void
}

/**
 * A key in the review. False: not the review's (Ctrl+C, Ctrl+D, Shift+Tab, Claude's permission and
 * question keys), for the app to handle; every other key is the review's, so none reaches the box.
 */
export function reviewKey(v: View, k: string, io: KeyIo, waiting: { permission: boolean; ask: boolean }): boolean {
  if (k === '\x03' || k === '\x04' || k === '\x1b[Z' || k === '\x07') return false
  // Your key: the view no longer follows an answer coming in.
  delete v.follow
  // A check gone to from a message keeps its band until the next key.
  if (v.mark) {
    delete v.mark
    v.version++
  }
  // Asking under a part: the input has the keys, but Enter (sent) and Esc (dropped).
  if (v.typing) {
    if (k === '\r') io.sendTyping?.()
    else if (k === '\x1b') io.cancelTyping?.()
    else return false
    io.draw()
    return true
  }
  // Writing a reply: the box has the keys, but Enter (kept as a draft) and Esc (dropped).
  if (v.writing) {
    if (k === '\r') io.saveWriting()
    else if (k === '\x1b') io.cancelWriting()
    else return false
    io.draw()
    return true
  }
  if (waiting.permission && /^[yYnN]$/.test(k)) return false
  if (waiting.ask && (/^[1-9]$/.test(k) || k === '\r')) return false
  // The question before posting or resolving: only y does it.
  if (v.confirm) {
    if (k === 'y' || k === 'Y') io.answer(true)
    else if (k === 'n' || k === 'N' || k === '\x1b') io.answer(false)
    else if (!v.confirm.busy) io.toast(v.confirm.error ? 'Esc closes it.' : 'y goes ahead, n or Esc doesn\'t.')
    io.draw()
    return true
  }
  const p = v.picker
  if (p) {
    if (k === '\x1b' || k === '\x10') delete v.picker
    else if (k === '\x1b[A') p.at = Math.max(0, p.at - 1)
    else if (k === '\x1b[B') p.at++
    else if (k === '\r') {
      const m = pickerMatches(v)[p.at]
      delete v.picker
      if (m) io.goFile(m.i)
    } else if (k === '\x7f' || k === '\b') {
      p.q = [...p.q].slice(0, -1).join('')
      p.at = 0
    } else if (!k.startsWith('\x1b') && k >= ' ') {
      p.q += k.replace(/[\x00-\x1f]/g, '')
      p.at = 0
    }
    io.draw()
    return true
  }
  if (k === '\x1b') {
    // Lines picked, or a line said: Esc clears it first.
    if (v.pick || v.notice) {
      delete v.pick
      delete v.notice
      v.version++
      io.draw()
    } else io.close()
    return true
  }
  const bars = v.layout?.bars ?? []
  const lines = v.layout?.lines.length ?? 0
  const page = Math.max(1, v.rows - 2)
  const scroll = (d: number) => (v.top = Math.max(0, Math.min(v.top + d, maxTop(lines, bars, v.rows))))
  switch (k) {
    case '\x1b[A':
      scroll(-1)
      break
    case '\x1b[B':
      scroll(1)
      break
    case '\x1b[5~':
      scroll(-page)
      break
    case '\x1b[6~':
    case ' ':
      scroll(page)
      break
    case '\x1b[H':
    case '\x1b[1~':
      v.top = 0
      break
    case '\x1b[F':
    case '\x1b[4~':
      v.top = maxTop(lines, bars, v.rows)
      break
    case '\x10':
      if (!files(v).length) io.toast(v.pr ? 'No files in this PR yet.' : 'The PR is still loading.')
      else v.picker = { q: '', at: Math.max(0, currentFile(v)) }
      break
    default:
      // Typed fast, keys come as one string: each of them.
      for (const one of k.startsWith('\x1b') ? [] : [...k]) letter(v, one, io)
  }
  io.draw()
  return true
}

function letter(v: View, k: string, io: KeyIo) {
  const s = currentFile(v)
  const n = files(v).length
  if (k === ']') {
    if (!n) return io.toast(v.pr ? 'No files yet.' : 'The PR is still loading.')
    if (s >= n - 1) return io.toast('That\'s the last file.')
    io.goFile(s + 1)
  } else if (k === '[') {
    if (s < 0) return io.toast('This is the overview: ] goes to the first file.')
    if (s === 0) io.goOverview()
    else io.goFile(s - 1)
  } else if (k === 'o') io.goOverview()
  else if (k === 'v') {
    if (s < 0) return io.toast(n ? 'v marks the file you are in as viewed: ] goes to the first file.' : 'No files yet.')
    io.toggleViewed(s)
  } else if (k === 'n' || k === 'N' || k === 'c' || k === 'C') {
    const said = k === 'n' ? stepUnit(v, 1) : k === 'N' ? stepUnit(v, -1) : k === 'c' ? foldOne(v) : foldAll(v)
    if (said) io.toast(said)
  } else if (k === 'g') {
    if (!v.pr) return io.toast('The PR is still loading.')
    io.open(v.pr.url)
    io.toast(`Opening ${v.pr.url}`)
  } else if (k === 'r' && v.sel?.startsWith('q:')) {
    // On a conversation: ↩ reply, a follow-up under it.
    io.reply?.(v.sel.slice(2))
  } else if (k === 'r') {
    if (v.isLoading || v.isRefreshing) return io.toast('Already loading.')
    io.refresh()
  } else if (k === 'a') {
    if (v.pick) return io.note?.({ kind: 'lines' })
    if (v.sel?.startsWith('t:') || v.sel?.startsWith('c:')) return io.note?.({ kind: 'unit', key: v.sel })
    if (v.sel?.startsWith('note:')) return io.toast('This is a note: e edits it, x removes it.')
    io.toast(v.pr ? 'Pick lines (click a line number; Shift+click or drag for more) or select a thread or comment (n), then a adds a note.' : 'The PR is still loading.')
  } else if (k === 'S') {
    io.sendNotes?.()
  } else if (k === 'G') {
    if (!v.pr || !v.files) return io.toast(v.pr ? 'The changes are still loading.' : 'The PR is still loading.')
    if (groupsOf(v)) return io.guideOrder?.()
    if (!isBig(v.pr, v.files)) return io.toast(`This PR is small (${v.files.length} files, ${v.pr.additions + v.pr.deletions} lines): its files are read in their order. ≡ guide me is for big ones.`)
    io.ask({ kind: 'guide' })
  } else if (v.sel?.startsWith('note:') && 'ex?'.includes(k)) {
    const id = v.sel.slice(5)
    if (k === 'e') io.editNote?.(id)
    else if (k === 'x') io.removeNote?.(id)
    else io.toast('This is a note: S sends your notes together; e edits it.')
  } else if (k === '?') {
    if (v.pick) return io.ask({ kind: 'lines' })
    if (v.sel?.startsWith('q:')) return io.reply?.(v.sel.slice(2))
    // The earlier comments' row, or the new comment's: no one comment to explain (never the whole PR).
    if (v.sel === 'earlier') return io.toast('c unfolds the earlier comments; then n selects one, and ? explains it.')
    if (v.sel === NEW) return io.toast('? explains a comment or thread: n selects one. Here, w writes a comment and d has Claude draft one.')
    if (v.sel?.startsWith('t:') || v.sel?.startsWith('c:')) return io.ask({ kind: 'explain', key: v.sel })
    if (s < 0 && v.pr) return io.ask({ kind: 'review' })
    io.toast(v.pr ? 'Pick lines (click a line number; Shift+click or drag for more) or select a thread (n), then ? asks Claude about it.' : 'The PR is still loading.')
  } else if ('fdRwpex'.includes(k)) unitKey(v, k, io)
}

/** f, d, R, w on the selected thread or comment; p, e, x on its draft. */
function unitKey(v: View, k: string, io: KeyIo) {
  // On the overview with nothing selected, w writes a new comment on the PR.
  const key = !v.sel && k === 'w' && currentFile(v) < 0 && v.talk ? NEW : v.sel
  const th = key?.startsWith('t:') ? v.talk?.threads.find(x => `t:${x.id}` === key) : undefined
  const isComment = !!key?.startsWith('c:') || key === NEW
  if (!key || (!th && !isComment)) return io.toast(v.talk ? (key === 'earlier' ? 'c unfolds the earlier comments; then n selects one.' : 'Select a thread or comment first: n goes to the next one.') : 'The comments are still loading.')
  const d = v.drafts.get(key)
  if ('pex'.includes(k)) {
    if (!d) return io.toast('No draft here: d drafts a reply, w writes one.')
    if (d.state === 'drafting' || d.state === 'posting') return io.toast(d.state === 'drafting' ? 'Claude is still drafting it.' : 'It is being posted.')
    return k === 'p' ? io.post(key) : k === 'e' ? io.write(key) : io.discard(key)
  }
  if (k === 'w') return io.write(key)
  if (key === NEW) return k === 'd' ? io.draft(NEW) : io.toast(k === 'f' ? 'Fix it is for a review thread.' : 'Only a review thread can be resolved.')
  if (!th) return io.toast(k === 'f' ? 'Fix it is for a review thread; ? explains a comment.' : k === 'd' ? 'Drafting is for a review thread: w writes a reply here.' : 'Only a review thread can be resolved.')
  if (k === 'f') return io.ask({ kind: 'fix', key })
  if (k === 'd') return io.draft(key)
  if (th.isResolved) return io.toast('This thread is resolved already.')
  io.resolve(key)
}

// ---- Asking Claude: one part of the PR (review-ask.ts) ---------------------------------------------

/** The diff of a file in the PR. */
const patchOf = (v: View, path: string) => files(v).find(f => f.path === path)?.patch

/**
 * What `? explain`, `✎ fix it`, `? explain failure`, `? review this PR` or `?` on picked lines asks, with
 * its parts; or why it can't. With `git`, it also says how the folder stands to the PR (checkoutOf), for
 * the note.
 */
export async function buildAsk(v: View, what: AskWhat, gh: Gh, git?: Git): Promise<Ask | { error: string }> {
  const ask = await askOf(v, what, gh)
  if ('error' in ask || !git || !v.pr) return ask
  return { ...ask, checkout: await checkoutOf(git, v.cwd, ask.pr, v.pr.headSha) }
}

async function askOf(v: View, what: AskWhat, gh: Gh): Promise<Ask | { error: string }> {
  const pr = v.pr
  if (!pr) return { error: 'The PR is still loading.' }
  const ref = prRef(pr)
  const sha = pr.headSha ? { sha: pr.headSha } : {}
  if (what.kind === 'review') {
    if (!v.files) return { error: 'The changes are still loading.' }
    return { title: '? review this PR', prompt: 'Review this PR', parts: wholeParts(pr, baseFiles(v)), pr: ref, where: { kind: 'review' }, ...sha }
  }
  if (what.kind === 'guide') {
    if (!v.files) return { error: 'The changes are still loading.' }
    return { title: GUIDE_TITLE, prompt: 'Sort the files into chapters', parts: guideParts(pr, baseFiles(v)), pr: ref, where: { kind: 'review' }, guide: true, ...sha }
  }
  if (what.kind === 'lines') {
    const pick = v.pick
    const p = pick ? patchOf(v, pick.path) : undefined
    if (!pick || !p) return { error: 'Pick lines first: click a line number (Shift+click or drag for more).' }
    const all = flat(p)
    const lo = Math.min(pick.a, pick.b)
    const hi = Math.max(pick.a, pick.b)
    const nums = all.slice(lo, hi + 1).map(x => (x.l.kind === '-' ? x.l.old : x.l.new) ?? 0)
    const n = hi - lo + 1
    const picked = nums.length > 1 ? `${nums[0]}–${nums.at(-1)}` : `${nums[0]}`
    const part = diffPart(pick.path, p, lo, hi, 3, { detail: `picked ${picked}`, about: `the user picked ${n === 1 ? `line ${picked}` : `lines ${picked}`}; the rest are around them` })
    const where: AskWhere = { kind: 'lines', path: pick.path, a: lineAt(all[lo]!.l), b: lineAt(all[hi]!.l) }
    return { title: '? ask about lines', prompt: n === 1 ? 'Explain this line' : 'Explain these lines', parts: [part], pr: ref, where, ...sha }
  }
  if (what.kind === 'failure') {
    const check = pr.checks.find(c => c.url === what.url)
    const log = v.logs.get(what.url)
    if (!check || !log || !('lines' in log) || !log.all) return { error: 'The check\'s log isn\'t here: r loads it again.' }
    const parts = await failureParts(check, { all: log.all, at: log.at ?? 0 }, pr, files(v), gh, v.cwd)
    return { title: '? explain failure', prompt: `Why does ${check.name} fail?`, parts, pr: ref, where: { kind: 'failure', url: what.url, name: check.name }, ...sha }
  }
  const key = what.key
  const where: AskWhere = { kind: 'unit', key }
  if (key.startsWith('c:')) {
    const n = v.talk?.comments.find((x, i) => `c:${x.url || i}` === key)
    if (!n) return { error: 'That comment is gone: r loads the PR again.' }
    if (what.kind === 'fix') return { error: 'Fix it is for a review thread.' }
    return { title: '? explain', prompt: 'Explain this comment', parts: [commentPart(n, pr.author)], pr: ref, where, ...sha }
  }
  const th = v.talk?.threads.find(x => `t:${x.id}` === key)
  if (!th) return { error: 'That thread is gone: r loads the PR again.' }
  const parts = threadParts(th, patchOf(v, th.path), pr.author)
  if (what.kind === 'explain') return { title: '? explain', prompt: 'Explain this thread', parts, pr: ref, where, ...sha }
  if (v.onBranch !== true)
    return { error: v.onBranch === undefined ? 'Still checking which branch this folder is on: try again in a moment.' : `To have Claude fix it here, check out the PR's branch first: gh pr checkout ${pr.number}. clued never checks it out for you.` }
  return { title: '✎ fix it', prompt: 'Fix what this thread asks for', parts, pr: ref, fix: true, where, ...sha }
}

/**
 * A new conversation for an ask, its first question not written yet: where it is, what it is about in
 * a few words (the 📎 line's first part, or the lines' file and numbers), and for lines picked, their
 * text (at a new head the same numbers count only if they read the same).
 */
export function newConv(v: View, a: Ask, id: string, now: number): Conv {
  const where: AskWhere = a.where ?? { kind: 'review' }
  let label = a.parts[0]?.label ?? 'the PR'
  let lines: string[] | undefined
  if (where.kind === 'review') label = a.guide ? 'the file list' : 'the whole PR'
  else if (where.kind === 'failure') label = where.name
  else if (where.kind === 'lines') {
    const p = patchOf(v, where.path)
    const lo = p ? findLine(p, where.a) : -1
    const hi = p ? findLine(p, where.b) : -1
    if (p && lo >= 0 && hi >= 0) lines = flat(p).slice(Math.min(lo, hi), Math.max(lo, hi) + 1).map(x => x.l.text)
    label = `${basename(where.path)} ${lineNo(where.a) === lineNo(where.b) ? lineNo(where.a) : `${lineNo(where.a)}–${lineNo(where.b)}`}`
  }
  return { id, where, ...(a.sha ? { sha: a.sha } : {}), title: a.title, label, ...(lines ? { lines } : {}), at: now, msgs: [] }
}

// ---- Notes, sent together (review-notes.ts) ------------------------------------------------------------

/** The notes with words (one being written for the first time has none yet). */
export const pendingNotes = (v: View): ReviewNote[] => v.notes.filter(n => n.text.trim())

const rangeOf = (a: LineAt, b: LineAt) => (lineNo(a) === lineNo(b) ? `${lineNo(a)}` : `${lineNo(a)}–${lineNo(b)}`)

/**
 * A new note, its words not written yet: on the lines picked (their text kept, to know them again at a
 * new head), or on a thread or comment; named as `?` names that part. Or why it can't be.
 */
export function newNote(v: View, on: NoteOn, id: string, now: number): ReviewNote | { error: string } {
  const pr = v.pr
  if (!pr) return { error: 'The PR is still loading.' }
  const sha = pr.headSha ? { sha: pr.headSha } : {}
  if (on.kind === 'lines') {
    const pick = v.pick
    const p = pick ? patchOf(v, pick.path) : undefined
    if (!pick || !p) return { error: 'Pick lines first: click a line number (Shift+click or drag for more).' }
    const all = flat(p)
    const lo = Math.min(pick.a, pick.b)
    const hi = Math.max(pick.a, pick.b)
    const where: AskWhere = { kind: 'lines', path: pick.path, a: lineAt(all[lo]!.l), b: lineAt(all[hi]!.l) }
    return { id, where, ...sha, label: `${basename(pick.path)} ${rangeOf(where.a, where.b)}`, lines: all.slice(lo, hi + 1).map(x => x.l.text), text: '', at: now }
  }
  const key = on.key
  if (key.startsWith('c:')) {
    const n = v.talk?.comments.find((x, i) => `c:${x.url || i}` === key)
    if (!n) return { error: 'That comment is gone: r loads the PR again.' }
    return { id, where: { kind: 'unit', key }, ...sha, label: `comment by ${n.login}`, text: '', at: now }
  }
  const th = v.talk?.threads.find(x => `t:${x.id}` === key)
  if (!th) return { error: 'That thread is gone: r loads the PR again.' }
  const at = th.line ?? th.originalLine
  return { id, where: { kind: 'unit', key }, ...sha, label: `thread ${basename(th.path)}${at != null ? `:${at}` : ''}`, text: '', at: now }
}

/**
 * The parts a note sends, as `?` on the same part would: the lines with 3 around them, a thread's
 * comments and the diff around its line, a comment. Or why not: its lines aren't in the diff now (or
 * read differently at the PR's new head), its thread or comment is gone.
 */
export function noteParts(v: View, n: ReviewNote): Part[] | { error: string } {
  const pr = v.pr
  if (!pr) return { error: 'The PR is still loading.' }
  const w = n.where
  const place = placeOf(v, n)
  if (!place) return { error: 'The PR is still loading.' }
  if (place.outdated != null) return { error: `Your note on ${n.label}: ${place.outdated}. e edits it, x removes it.` }
  if (w.kind === 'lines') {
    const p = patchOf(v, w.path)!
    const a = findLine(p, w.a)
    const b = findLine(p, w.b)
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    const range = rangeOf(w.a, w.b)
    return [diffPart(w.path, p, lo, hi, 3, { detail: `picked ${range}`, about: `the note is on ${lo === hi ? `line ${range}` : `lines ${range}`}; the rest are around them` })]
  }
  if (w.kind !== 'unit') return { error: 'A note is on lines, a thread or a comment.' }
  if (w.key.startsWith('c:')) {
    const c = v.talk!.comments.find((x, i) => `c:${x.url || i}` === w.key)!
    return [commentPart(c, pr.author)]
  }
  const th = v.talk!.threads.find(x => `t:${x.id}` === w.key)!
  return threadParts(th, patchOf(v, th.path), pr.author)
}

/**
 * What sending the notes takes: every note's parts, each part once, and whether Claude may edit files
 * here (the folder has the PR's branch checked out, as ✎ fix it needs). With `git`, how the folder
 * stands to the PR too. Or why not (no notes, a note whose part is gone).
 */
export async function buildSend(v: View, git?: Git): Promise<NotesSend | { error: string }> {
  const notes = pendingNotes(v)
  if (!notes.length) return { error: 'No notes yet: pick lines or select a thread or comment, then a adds one.' }
  const each: Part[][] = []
  for (const n of notes) {
    const p = noteParts(v, n)
    if ('error' in p) return p
    each.push(p)
  }
  const { parts, on } = notesParts(each)
  const checkout = git && v.pr ? await checkoutOf(git, v.cwd, prRef(v.pr), v.pr.headSha) : undefined
  return { parts, on, fix: v.onBranch === true, ...(checkout ? { checkout } : {}) }
}

// ---- Picking lines with the mouse --------------------------------------------------------------------

/**
 * A press on the review's chat area, `row` rows under its top (the pinned bar is row 0) and `col`
 * cells in: on a diff row's line number it picks that line (`start`); Shift+click (`extend`) or a
 * drag (`drag`) takes the picked lines to the row under the pointer, in the same file. True when it
 * was a pick (so it doesn't select text).
 */
export function pickAt(v: View, row: number, col: number, how: 'start' | 'extend' | 'drag'): boolean {
  const c = row >= 1 ? v.layout?.code.get(v.from + row - 1) : undefined
  if (how === 'drag') {
    if (c && v.pick && c.path === v.pick.path && v.pick.b !== c.idx) {
      v.pick.b = c.idx
      v.version++
    }
    return true
  }
  if (!c || (how === 'start' && col > c.gw)) return false
  if (how === 'extend' && v.pick?.path === c.path) v.pick.b = c.idx
  else v.pick = { path: c.path, a: c.idx, b: c.idx }
  delete v.notice
  v.version++
  return true
}

// ---- To GitHub: a reply posted, a thread resolved, after y -------------------------------------------

export type PostIo = { gh: Gh; draw: () => void; toast: (text: string) => void }

/** Opens the question before posting a draft (`post`) or resolving a thread; asks gh who you are first, once. */
export async function openConfirm(v: View, kind: 'post' | 'resolve', key: string, io: PostIo): Promise<void> {
  const pr = v.pr
  if (!pr) return io.toast('The PR is still loading.')
  if (kind === 'post') {
    const d = v.drafts.get(key)
    if (!d || !draftText(d).trim() || d.state === 'drafting' || d.state === 'posting') return io.toast(d?.state === 'drafting' ? 'Claude is still drafting it.' : 'No draft to post here.')
  } else {
    const th = v.talk?.threads.find(x => `t:${x.id}` === key)
    if (!th) return io.toast('That thread is gone: r loads the PR again.')
    if (th.isResolved) return io.toast('This thread is resolved already.')
  }
  const c: Confirm = { kind, key, ...(v.login ? { login: v.login } : {}) }
  v.confirm = c
  showEnd(v, key)
  v.sel = key
  v.version++
  io.draw()
  if (v.login) return
  const me = await whoAmI(io.gh, pr.url, v.cwd)
  if (v.confirm !== c) return
  if ('login' in me) v.login = c.login = me.login
  else c.error = `Couldn't ask gh who you are: ${me.error}`
  v.version++
  io.draw()
}

/** y: the draft posted (or the thread resolved), then the comments loaded again; n: nothing goes. A failure keeps the draft, with gh's words. */
export async function answerConfirm(v: View, yes: boolean, io: PostIo): Promise<void> {
  const c = v.confirm
  if (!c || c.busy) return
  if (!yes || c.error || !c.login || !v.pr) {
    delete v.confirm
    v.version++
    if (!yes) io.toast(c.kind === 'post' ? 'Not posted: the draft stays here.' : 'Not resolved.')
    return io.draw()
  }
  const pr = v.pr
  c.busy = true
  v.version++
  io.draw()
  let r: { ok: true } | { error: string }
  const d = v.drafts.get(c.key)
  if (c.kind === 'post') {
    if (!d) r = { error: 'The draft is gone.' }
    else {
      d.state = 'posting'
      const body = draftText(d).trim()
      r = await postReply(io.gh, pr, c.key.startsWith('t:') ? { thread: c.key.slice(2) } : { conversation: true }, body, v.cwd)
    }
  } else r = await resolveThread(io.gh, pr.url, c.key.slice(2), v.cwd)
  delete v.confirm
  v.version++
  if ('error' in r) {
    if (d && c.kind === 'post') {
      d.state = 'failed'
      d.error = `Couldn't post it: ${r.error}`
    } else v.notice = { key: c.key, text: `Couldn't resolve it: ${r.error}` }
    io.toast(c.kind === 'post' ? 'Not posted: gh said why, under the draft.' : 'Not resolved: gh said why, under the thread.')
    return io.draw()
  }
  if (c.kind === 'post') v.drafts.delete(c.key)
  io.toast(c.kind === 'post' ? `Posted to GitHub as @${c.login}.` : `Resolved on GitHub as @${c.login}.`)
  io.draw()
  await loadTalk(v, pr, io)
}

/** ✕ discard: the draft goes (nothing was posted). */
export function discardDraft(v: View, key: string) {
  if (!v.drafts.delete(key)) return
  if (v.confirm?.key === key) delete v.confirm
  v.version++
}
