// /review: a GitHub pull request, reviewed in the chat's place. Everything comes from the gh CLI
// (`gh pr view --json`, `gh pr diff`), fetched in the background: the view opens at once on a loading
// state. It shows the PR's overview (who, where, state, reviews, its description and its checks),
// then every file's diff in one scroll, each under its bar; the panel lists the files and the checks.
// Files marked viewed are kept per PR and head commit in ~/.clued/reviews.json. Nothing of the PR
// goes to Claude: the status line says so.

import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeAtomic } from './atomic.ts'
import { K } from './code.ts'
import { markdown } from './markdown.ts'
import { patchLines, parsePatch, SPLIT_AT } from './patch.ts'
import type { PatchFile } from './patch.ts'
import { C, cells, charCells, clip, clipLine, clipWords, lineCells, pad } from './text.ts'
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
  /** Bumped by every change of what the layout shows. */
  version: number
  layout?: { key: string; lines: Line[]; bars: number[] }
  /** A place to go back to once laid out again (new data, a file folded, another width). */
  restoreTo?: Anchor
}

export function newView(ref: Ref, cwd: string): View {
  return { ref, cwd, isLoading: true, isRefreshing: false, top: 0, width: 0, rows: 20, isDescOpen: true, viewed: new Set(), opened: new Set(), version: 0 }
}

export type LoadIo = { gh: Gh; viewedPath: string; draw: () => void }

/**
 * Loads (or loads again) the PR: the overview first, drawn as soon as it comes, then the diff. A
 * refresh keeps the place you were at: the same file, as far down it.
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
}

// ---- Drawing helpers -----------------------------------------------------------------------

const t = (text: string, style?: Style, action?: () => void): Span => (action ? { text, ...(style ? { style } : {}), action } : { text, ...(style ? { style } : {}) })
const DIM: Style = { fg: 243 }
const EDGE: Style = { fg: 240 }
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

/** A person's colour, the same for a name every time. */
const PALETTE = [C.blue, C.magenta, 179, C.cyan, C.green, 209, 141, 37]
export function colourOf(login: string): number {
  let h = 0
  for (const ch of login) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  return PALETTE[h % PALETTE.length]!
}
/** A person: a coloured block with their initial, their name in bold in that colour; the author and bot tags. */
export function personSpans(login: string, opts: { author?: boolean; bot?: boolean } = {}): Span[] {
  const fg = opts.bot ? 250 : colourOf(login)
  const initial = [...login.replace(/^app\//, '')][0]?.toUpperCase() ?? '?'
  return [
    t(` ${initial} `, { bg: opts.bot ? 246 : fg, fg: 16, bold: true }),
    t(` ${login}`, { fg, bold: true }),
    ...(opts.author ? [t(' '), t(' author ', { bg: C.magenta, fg: 16, bold: true })] : []),
    ...(opts.bot ? [t(' '), t(' bot ', { bg: 240, fg: 252 })] : []),
  ]
}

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

export type Acts = {
  open: (url: string) => void
  draw: () => void
  goFile: (i: number) => void
  goOverview: () => void
  toggleViewed: (i: number) => void
  close: () => void
}

export function files(v: View): ReviewFile[] {
  return v.files ?? (v.pr ? mergeFiles(v.pr.files, undefined) : [])
}
const isFolded = (v: View, f: ReviewFile) => v.viewed.has(f.path) && !v.opened.has(f.path)

/** The overview's lines: title, who and where, reviews, the description, the checks. */
function overviewLines(v: View, w: number, now: number, acts: Acts, spin: string): Line[] {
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
  out.push(clipLine([t('Reviews  ', DIM), ...reviewSpans(pr)], w))
  out.push([])

  // The description: the PR's body as Markdown, folded with a click on its head.
  const fold = () => {
    v.isDescOpen = !v.isDescOpen
    v.version++
    acts.draw()
  }
  out.push(row(w, [t(`${v.isDescOpen ? '▾' : '▸'} `, DIM, fold), t('Description', { bold: true, fg: C.white }, fold)], [t(`${pr.author}${pr.createdAt ? ` · ${since(pr.createdAt, now)}` : ''}`, DIM)]))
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
    const detail: Span[] = c.state === 'running' ? [t('running…', { fg: C.yellow })] : c.state === 'queued' ? [t('queued', { fg: C.yellow })] : c.state === 'fail' ? [t('failed', { fg: C.red })] : c.state === 'pass' ? [] : [t(c.state, DIM)]
    out.push(row(w, [t(' '), t(look.icon, { fg: look.fg, bold: c.state === 'fail' }), t(' '), t(name, { fg: C.white }, open), pad(nw - cells(name)), ...detail], [t(duration(c, now), DIM)]))
  }
  return out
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
  if (waiting.length) out.push(...(out.length ? [sep()] : []), t(`waiting on ${waiting.join(', ')}`, DIM))
  return out.length ? out : [t('none yet', DIM)]
}

/** A file's bar: ◂ path · i of n · +a −r … ☐ viewed ▸ (pinned: a shade lighter, at the top). */
export function fileBar(v: View, i: number, w: number, acts: Acts, opts: { pinned?: boolean } = {}): Line {
  const list = files(v)
  const f = list[i]!
  const folded = isFolded(v, f)
  const bg = opts.pinned ? PINNED_BG : K.headBg
  const isViewed = v.viewed.has(f.path)
  const unfold = isViewed
    ? () => {
        if (v.opened.has(f.path)) v.opened.delete(f.path)
        else v.opened.add(f.path)
        v.version++
        acts.goFile(i)
      }
    : undefined
  const tail: Span[] = [t(` · ${i + 1} of ${list.length} · `, { fg: C.gray, bg }), ...counts(f.additions, f.deletions, bg), ...(folded ? [t(' · folded', { fg: 243, bg })] : []), ...(opts.pinned && v.isRefreshing ? [t(' · refreshing…', { fg: C.gray, bg })] : [])]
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
export function layout(v: View, w: number, now: number, acts: Acts, spin = '⠋'): { lines: Line[]; bars: number[] } {
  // The minute is in the key: the times in it ("3h ago", a running check) follow the clock.
  const key = `${w}|${v.version}|${v.isLoading || (v.pr && !v.files) ? spin : ''}|${Math.floor(now / 60_000)}`
  if (v.layout?.key === key) return v.layout
  const lines = overviewLines(v, w, now, acts, spin)
  const bars: number[] = []
  const list = files(v)
  if (v.pr && !v.files) lines.push([], [t(`${spin} `, { fg: C.cyan }), t('Loading the changes (gh pr diff)…', { fg: C.gray })])
  if (v.diffFailed) lines.push([], [t('✗ ', { fg: C.red, bold: true }), t(clip(v.diffFailed, w - 2), { fg: C.gray })])
  if (v.files) {
    // Unified, never side by side: the review is read down the page.
    const wide = Math.min(w, SPLIT_AT - 1)
    list.forEach((f, i) => {
      lines.push([])
      bars.push(lines.length)
      lines.push(fileBar(v, i, w, acts))
      if (isFolded(v, f)) return
      const p = f.patch
      if (!p) return void lines.push([t('  No changes to show here', { ...DIM, italic: true }), t(v.diffFailed ? '' : ' (GitHub doesn\'t give a diff for it)', DIM)])
      if (p.isBinary) return void lines.push([t('  A binary file: not shown', { ...DIM, italic: true })])
      if (!p.hunks.some(h => h.lines.length)) return void lines.push([t(p.from && p.to && p.from !== p.to ? `  Renamed from ${p.from}, no changes inside` : '  No changes inside (its mode changed)', { ...DIM, italic: true })])
      // The diff renderer's own header row is the bar above.
      for (const l of patchLines(`review:${v.pr?.url}:${f.path}`, [p], w, wide, undefined, false).slice(1)) lines.push(widen(l, w))
    })
    if (list.length) lines.push([], [t(`  End of the changes · ${list.length} file${list.length === 1 ? '' : 's'}, ${v.viewed.size} viewed`, DIM)])
  }
  v.layout = { key, lines, bars }
  return v.layout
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

/** Where you are, to come back to after the layout changes: the section, and how far into it. */
type Anchor = { path: string | null; offset: number }
function anchorOf(v: View): Anchor {
  const bars = v.layout?.bars ?? []
  const s = sectionAt(bars, v.top)
  if (s < 0) return { path: null, offset: v.top }
  return { path: files(v)[s]?.path ?? null, offset: v.top - bars[s]! - 1 }
}
function restore(v: View, a: Anchor) {
  v.layout = undefined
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
  const base = [back, t(' '), chip(pr.title)]
  for (const l of [[...base, ...branch, ...rest], [...base, ...(checks.length ? [t('  '), ...checks] : [])], [...base, ...branch], base]) if (lineCells(l) <= w) return l
  // Even the title doesn't fit: cut at a word.
  const room = w - lineCells([back, t(' ')]) - cells(` ${head} · `) - 1
  const title = clipWords(pr.title, room)
  return clipLine([back, t(' '), chip(title)], w)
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
  const keys: [string, string][] = v.picker
    ? [['↑↓', 'choose'], ['Enter', 'go to it'], ['Esc', 'close']]
    : !v.pr
    ? [['r', 'try again']]
    : onFile
    ? [['↑↓', 'lines'], ['[ ]', 'prev/next file'], ['v', 'viewed'], ['Ctrl+P', 'go to file'], ['o', 'overview'], ['g', 'GitHub'], ['r', 'refresh']]
    : [['↑↓', 'move'], [']', w < 80 ? 'files' : 'first file'], ['o', 'overview'], ['Ctrl+P', 'go to'], ['g', 'GitHub'], ['r', 'refresh']]
  const right = hintSpans([['Esc', 'back']])
  for (let n = keys.length; n > 0; n--) {
    const left = hintSpans(keys.slice(0, n))
    if (lineCells(left) + lineCells(right) + 2 <= w) return row(w, left, right)
  }
  return row(w, [], right)
}

/** The status line's note: what Claude has of this PR (nothing, in this part). */
export const unseenSpans = (): Span[] => [t('◌ ', { fg: C.faint }), t('Claude hasn’t seen this PR', { fg: 243, italic: true })]

/** The panel in the review: the PR, the overview, the files (viewed ones ticked), the checks. */
export function panelRows(v: View, pw: number, h: number, acts: Acts, claude: Span[], now: number): Line[] {
  const pr = v.pr
  const s = sectionAt(v.layout?.bars ?? [], v.top)
  const head: Line[] = [row(pw, [t(`≡ ${pr ? `PR #${pr.number}` : refLabel(v.ref)}`, { bold: true, fg: C.cyan })], claude), row(pw, [t(pr ? pr.title : v.failed ? 'couldn\'t load' : 'loading…', { fg: C.gray })]), rule(pw)]
  if (!pr) return head
  const ov = row(pw, [s < 0 ? t('▸ ', { fg: C.cyan, bold: true }) : t('  '), t('Overview', s < 0 ? { bold: true, fg: C.white } : {}, acts.goOverview)], [t('o', { fg: 244 })])
  const list = files(v)
  const fileRows: Line[] = list.map((f, i) => {
    const isOn = i === s
    const isViewed = v.viewed.has(f.path)
    const name = pw < 30 ? basename(f.path) : f.path
    const lead = isOn ? t('▸ ', { fg: C.cyan, bold: true }) : isViewed ? t('✓ ', { fg: C.green }) : t('  ')
    const l = row(pw, [lead, t(name, isOn ? { bold: true, fg: C.white } : isViewed ? { fg: C.gray } : {}, () => acts.goFile(i))], counts(f.additions, f.deletions))
    return isOn ? onBg(l, pw, ON_BG) : l
  })
  const checks = pr.checks
  const n = tally(checks)
  const checkHead = row(pw, [t('Checks', { bold: true })], n.fail ? [t(`${n.fail} failed`, { fg: C.red })] : n.running ? [t(`${n.running} running`, { fg: C.yellow })] : checks.length ? [t(`${n.pass} passed`, { fg: C.green })] : [t('none', { fg: C.faint })])
  const checkRows = checks.map(c => {
    const look = CHECK_LOOK[c.state]
    const time = c.state === 'running' ? t('running…', { fg: C.yellow }) : c.state === 'queued' ? t('queued', { fg: C.yellow }) : t(duration(c, now), { fg: C.faint })
    return row(pw, [t(` ${look.icon} `, { fg: look.fg }), t(c.name, {}, c.url ? () => acts.open(c.url!) : undefined)], [time])
  })
  const filesHead = row(pw, [t('Files', { bold: true })], [t(`${list.filter(f => v.viewed.has(f.path)).length} of ${list.length} viewed`, { fg: C.faint })])
  // The files' box fits what room the rest leaves, the file you are on in it.
  const fixed = head.length + 2 + 1 + 1 + Math.min(checkRows.length, 6) + 1
  const room = Math.max(3, h - fixed)
  let shownFiles = fileRows
  if (fileRows.length > room) {
    const from = Math.max(0, Math.min(Math.max(0, s) - Math.floor(room / 2), fileRows.length - room + 1))
    const cut = fileRows.slice(from, from + room - 1)
    const more = fileRows.length - from - cut.length
    shownFiles = [...(from ? [[t(`  ↑ ${from} more`, { fg: C.faint })]] : []), ...cut.slice(from ? 1 : 0), ...(more > 0 ? [[t(`  ↓ ${more} more`, { fg: C.faint })]] : [])]
  }
  return [...head, s < 0 ? onBg(ov, pw, ON_BG) : ov, filesHead, ...(v.files ? shownFiles : [[t('  loading…', { fg: C.faint })]]), rule(pw), checkHead, ...checkRows]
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
    const i = a.path == null ? -1 : files(v).findIndex(f => f.path === a.path)
    v.top = a.path == null ? Math.min(a.offset, (bars[0] ?? lines.length) - 1) : i >= 0 ? bars[i]! + 1 + Math.max(0, a.offset) : 0
  }
  v.width = w
  v.top = Math.max(0, Math.min(v.top, maxTop(lines.length, bars, v.rows)))
  const s = sectionAt(bars, v.top)
  // On a file's own bar, the pinned one stands for it: the body starts under it.
  const from = bars[s] === v.top ? v.top + 1 : v.top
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

export type KeyIo = Acts & { toast: (text: string) => void; refresh: () => void; viewedPath: string }

/**
 * A key in the review. False: not the review's (Ctrl+C, Ctrl+D, Shift+Tab, Claude's permission and
 * question keys), for the app to handle; every other key is the review's, so none reaches the box.
 */
export function reviewKey(v: View, k: string, io: KeyIo, waiting: { permission: boolean; ask: boolean }): boolean {
  if (k === '\x03' || k === '\x04' || k === '\x1b[Z' || k === '\x07') return false
  if (waiting.permission && /^[yYnN]$/.test(k)) return false
  if (waiting.ask && (/^[1-9]$/.test(k) || k === '\r')) return false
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
    io.close()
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
  } else if (k === 'g') {
    if (!v.pr) return io.toast('The PR is still loading.')
    io.open(v.pr.url)
    io.toast(`Opening ${v.pr.url}`)
  } else if (k === 'r') {
    if (v.isLoading || v.isRefreshing) return io.toast('Already loading.')
    io.refresh()
  }
}
