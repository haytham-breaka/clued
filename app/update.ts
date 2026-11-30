// Updates: clued runs straight from its git clone, so a `git pull` changes the code on disk while a
// clued keeps running the old one. Three things here:
//  - The notice: clued knows the commit it started on. When the clone's HEAD moves (a pull) and code
//    clued runs changed with it (not only docs or tests), a quiet line on the mode row says
//    "↻ clued was updated: /reload to use it", or what /reload would stop. Cheap: a few stats of the
//    clone's ref files each minute (POLL_MS); git only runs when one of them changed.
//  - The daily check: at most once a day (~/.clued/update.json), `git fetch` in the background,
//    quietly, with a timeout, never asking for credentials. When origin's default branch is ahead,
//    the line says "↑ clued update available (N new): /update". CLUED_UPDATE_CHECK=off turns it off.
//  - /update: what will come in, then on a yes a fast-forward (never a merge or a rebase), then a
//    /reload: at once when nothing runs, else when it all finishes, or now, as you choose. Never on
//    its own: a /reload stops running agents and background commands.
// A clone with local changes, local commits, or on another branch is never touched: update by hand.

import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { writeAtomic } from './atomic.ts'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { C, cells, clip } from './text.ts'
import type { Line, Span } from './text.ts'

/** How often the clone's refs are looked at (CLUED_UPDATE_POLL_MS, for the tests). */
export const POLL_MS = 60_000
/** The daily check: once a day; after a failed one (no network), again an hour later. */
export const DAY_MS = 86_400_000
export const RETRY_MS = 3_600_000
/** A fetch that takes longer than this is given up. */
export const FETCH_MS = 30_000
/** "Reload when they finish": nothing running for this long first (Claude follows up on an agent's result a moment after it ends). */
export const SETTLE_MS = 5_000
/** At most this many commit subjects are listed, then "and N more". */
export const MAX_SUBJECTS = 10

type Env = Record<string, string | undefined>
const ms = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d)
export const pollMs = (env: Env) => ms(env.CLUED_UPDATE_POLL_MS, POLL_MS) || POLL_MS
export const settleMs = (env: Env) => ms(env.CLUED_UPDATE_SETTLE_MS, SETTLE_MS)
/** CLUED_UPDATE_CHECK=off: no daily check on GitHub (/update still checks when you ask). */
export const checkOff = (env: Env) => /^(off|0|no|false)$/i.test(env.CLUED_UPDATE_CHECK ?? '')

/** clued's clone: the folder app/ is in (CLUED_UPDATE_REPO stands in for it in the tests). */
export const cloneDir = (env: Env) => env.CLUED_UPDATE_REPO || dirname(dirname(fileURLToPath(import.meta.url)))
const tilde = (p: string) => (p.startsWith(homedir() + '/') ? `~${p.slice(homedir().length)}` : p)

// ---- git ------------------------------------------------------------------------------------

export type GitResult = { ok: boolean; out: string; err: string; timedOut?: boolean }
export type Git = (args: string[], timeoutMs?: number) => Promise<GitResult>

/**
 * git in `dir`, never asking anything: no terminal prompt, no askpass, Git Credential Manager told
 * not to, and in a session of its own (no controlling terminal, so ssh can't ask on /dev/tty, the
 * terminal clued draws on). Past the timeout, it and whatever it started are stopped.
 */
export function gitIn(dir: string, env: Env = process.env, bin = 'git'): Git {
  return (args, timeoutMs = 10_000) =>
    new Promise(resolve => {
      let out = ''
      let err = ''
      let timedOut = false
      const child = spawn(bin, ['-c', 'credential.interactive=false', '-C', dir, ...args], {
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
        env: { ...env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '' },
      })
      const timer = setTimeout(() => {
        timedOut = true
        try {
          process.kill(-child.pid!, 'SIGKILL')
        } catch {}
      }, timeoutMs)
      child.stdout.on('data', d => (out += d))
      child.stderr.on('data', d => (err += d))
      child.on('error', e => {
        clearTimeout(timer)
        resolve({ ok: false, out, err: e.message })
      })
      child.on('close', code => {
        clearTimeout(timer)
        resolve({ ok: code === 0 && !timedOut, out, err: timedOut ? `git ${args[0]} took longer than ${Math.round(timeoutMs / 1000)} s` : err, ...(timedOut ? { timedOut } : {}) })
      })
    })
}

/** The clone as it is now. */
export type Repo = {
  head: string
  /** The branch checked out ('' when HEAD is detached). */
  branch: string
  /** origin's default branch (origin/HEAD, else main or master, whichever origin has; '' if neither). */
  main: string
  /** Uncommitted changes to tracked files. */
  dirty: boolean
  /** Commits on origin's default branch that HEAD doesn't have, and commits HEAD has that it doesn't. */
  incoming: number
  outgoing: number
  /** origin's tip, and the subjects of the newest incoming commits (MAX_SUBJECTS at most), newest first. */
  target: string
  subjects: string[]
}

/** Where git keeps HEAD and the refs (a worktree's HEAD is in its own git dir, the refs in the common one). */
export type Places = { gitDir: string; commonDir: string }

export async function placesOf(git: Git): Promise<Places | null> {
  const r = await git(['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'])
  const [gitDir, commonDir] = r.out.trim().split('\n')
  return r.ok && gitDir && commonDir ? { gitDir, commonDir } : null
}

export async function readRepo(git: Git): Promise<Repo | null> {
  const [head, branch, originHead, status] = await Promise.all([
    git(['rev-parse', '--verify', '-q', 'HEAD']),
    git(['symbolic-ref', '-q', '--short', 'HEAD']),
    git(['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']),
    git(['--no-optional-locks', 'status', '--porcelain', '--untracked-files=no']),
  ])
  if (!head.ok) return null
  let main = originHead.ok ? originHead.out.trim().replace(/^origin\//, '') : ''
  if (!main)
    for (const b of ['main', 'master'])
      if ((await git(['rev-parse', '--verify', '-q', `refs/remotes/origin/${b}`])).ok) {
        main = b
        break
      }
  const repo: Repo = { head: head.out.trim(), branch: branch.ok ? branch.out.trim() : '', main, dirty: !status.ok || status.out.trim() !== '', incoming: 0, outgoing: 0, target: '', subjects: [] }
  if (!main) return repo
  const [counts, tip] = await Promise.all([git(['rev-list', '--left-right', '--count', `HEAD...refs/remotes/origin/${main}`]), git(['rev-parse', '--verify', '-q', `refs/remotes/origin/${main}`])])
  const [outgoing, incoming] = counts.out.trim().split(/\s+/).map(Number)
  repo.outgoing = outgoing || 0
  repo.incoming = incoming || 0
  repo.target = tip.ok ? tip.out.trim() : ''
  if (repo.incoming) repo.subjects = (await git(['log', '--format=%s', '-n', String(MAX_SUBJECTS), `HEAD..${repo.target}`])).out.split('\n').filter(Boolean)
  return repo
}

/** Why the clone can't be updated from here ('' when it can): it is never touched then. */
export function blockerOf(r: Repo): string {
  if (!r.main) return 'its git clone has no origin/main to update from'
  if (!r.branch) return `its git clone isn't on a branch (it should be on ${r.main})`
  if (r.branch !== r.main) return `its git clone is on the branch ${r.branch}, not ${r.main}`
  if (r.dirty) return 'its git clone has local changes'
  if (r.outgoing) return `its git clone has ${r.outgoing} local commit${r.outgoing === 1 ? '' : 's'} that origin doesn't`
  return ''
}

/** Files clued runs (not its docs, tests or tooling): a change to one is worth a /reload. */
export const isRuntime = (path: string) => !/^(docs|tests|eval|scripts|\.github|\.githooks)\/|\.md$|^LICENSE$|^\.gitignore$/.test(path)
/** The launcher (bin/): a /reload keeps the one that started clued, so a new one takes a quit and a start. */
export const isLauncher = (path: string) => path.startsWith('bin/')

/** The files changed from one commit to another. */
export async function changedFiles(git: Git, from: string, to: string): Promise<string[]> {
  const r = await git(['diff', '--name-only', from, to])
  return r.ok ? r.out.split('\n').filter(Boolean) : []
}

/** A stamp of the ref files a pull or a fetch changes: HEAD, its branch, origin's default branch, packed refs. */
export function refStamp(p: Places): string {
  const stat = (f: string) => {
    try {
      const s = statSync(f)
      return `${s.ino}:${s.size}:${s.mtimeMs}`
    } catch {
      return '-'
    }
  }
  let ref = ''
  try {
    ref = readFileSync(join(p.gitDir, 'HEAD'), 'utf8').match(/^ref: (\S+)/)?.[1] ?? ''
  } catch {}
  const files = [join(p.gitDir, 'HEAD'), join(p.commonDir, 'packed-refs'), join(p.commonDir, 'refs', 'remotes', 'origin', 'HEAD'), join(p.commonDir, 'refs', 'remotes', 'origin', 'main'), join(p.commonDir, 'refs', 'remotes', 'origin', 'master'), ...(ref ? [join(p.commonDir, ref)] : [])]
  return `${ref}|${files.map(stat).join('|')}`
}

// ---- The daily check ---------------------------------------------------------------------------

export type Checked = { at: number; ok: boolean }
export const checkFile = (home: string) => join(home, '.clued', 'update.json')

export function readChecked(home: string): Checked | null {
  try {
    const j = JSON.parse(readFileSync(checkFile(home), 'utf8'))
    return typeof j.at === 'number' ? { at: j.at, ok: j.ok !== false } : null
  } catch {
    return null
  }
}

export function writeChecked(home: string, c: Checked) {
  try {
    mkdirSync(join(home, '.clued'), { recursive: true })
    writeAtomic(checkFile(home), JSON.stringify(c))
  } catch {}
}

/** Whether the daily check is due: never done, a day since one that worked, an hour since one that didn't, or a clock set back. */
export function checkDue(last: Checked | null, now: number): boolean {
  if (!last || last.at > now) return true
  return now - last.at >= (last.ok ? DAY_MS : RETRY_MS)
}

// ---- What runs, and reloading once it's done ----------------------------------------------------

export type Running = { working: boolean; agents: number; shells: number }
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "Claude's turn, 2 running agents and 1 background command" ('' when nothing runs). */
export function runningWords(r: Running): string {
  const parts = [...(r.working ? ["Claude's turn"] : []), ...(r.agents ? [plural(r.agents, 'running agent')] : []), ...(r.shells ? [plural(r.shells, 'background command')] : [])]
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? ''
}
export const isBusy = (r: Running) => r.working || r.agents > 0 || r.shells > 0

/** A /reload waiting for nothing to run (since: when that started; undefined while something runs). */
export type Pending = { since?: number }

/**
 * The pending reload, a moment later: it goes once nothing has run for `settle` ms, and the box is
 * empty (a reload would lose what you are writing).
 */
export function nextPending(p: Pending, busy: boolean, typing: boolean, now: number, settle: number): { pending: Pending; go: boolean } {
  if (busy || typing) return { pending: {}, go: false }
  const since = p.since ?? now
  return { pending: { since }, go: now - since >= settle }
}

// ---- The notice ---------------------------------------------------------------------------------

export type Notice =
  | { kind: 'pending'; running: string; typing: boolean }
  | { kind: 'changed'; running: string }
  | { kind: 'available'; count: number; subject: string }

/** The notice for how things are, if any: a pending reload, then new code on disk, then an update on GitHub. */
export function noticeOf(u: { pending: Pending | null; changed: boolean; repo: Repo | null; offerUpdate: boolean }, run: Running, typing: boolean): Notice | null {
  if (u.pending) return { kind: 'pending', running: runningWords(run), typing }
  if (u.changed) return { kind: 'changed', running: runningWords(run) }
  if (u.offerUpdate && u.repo?.incoming && !blockerOf(u.repo)) return { kind: 'available', count: u.repo.incoming, subject: u.repo.subjects[0] ?? '' }
  return null
}

/** The notice's spans, for the right of the mode row: its words run the command they name. */
export function noticeSpans(n: Notice, act: { reload: () => void; update: () => void; cancel: () => void }): Line {
  const quiet = { fg: C.gray }
  const cmd = { fg: C.cyan }
  if (n.kind === 'pending')
    return [
      { text: '↻ ', style: cmd, action: act.reload },
      { text: n.running ? `clued reloads when nothing runs (${n.running})` : n.typing ? 'clued reloads once the box is empty' : 'clued reloads in a moment', style: quiet },
      { text: ' · ', style: { fg: C.faint } },
      { text: 'reload now', style: cmd, action: act.reload },
      { text: '  ', style: {} },
      { text: '✕', style: { fg: C.faint }, action: act.cancel },
    ]
  if (n.kind === 'changed')
    return [
      { text: '↻ ', style: cmd, action: act.reload },
      { text: 'clued was updated: ', style: quiet, action: act.reload },
      { text: '/reload', style: cmd, action: act.reload },
      { text: n.running ? ` stops ${n.running}` : ' to use it', style: n.running ? { fg: C.yellow } : quiet, action: act.reload },
    ]
  return [
    { text: '↑ ', style: cmd, action: act.update },
    { text: `clued update available (${n.count} new): `, style: quiet, action: act.update },
    { text: '/update', style: cmd, action: act.update },
    ...(n.subject ? [{ text: ` · ${n.subject}`, style: { fg: C.faint }, action: act.update }] : []),
  ]
}

/** The notice in `width` cells: its longest words clipped first, so the commands at its end stay. */
export function fitNotice(line: Line, width: number): Line {
  const want = line.reduce((n, sp) => n + cells(sp.text), 0)
  if (want <= width) return line
  let i = 0
  line.forEach((sp, j) => cells(sp.text) > cells(line[i]!.text) && (i = j))
  const keep = cells(line[i]!.text) - (want - width)
  return keep >= 4 ? line.map((sp, j) => (j === i ? { ...sp, text: clip(sp.text, keep) } : sp)) : line
}

// ---- The /update card -----------------------------------------------------------------------------

export type View =
  | { phase: 'checking' }
  | { phase: 'none' }
  | { phase: 'blocked'; reason: string; dir: string }
  | { phase: 'failed'; error: string; dir: string }
  | { phase: 'current'; head: string; changed: boolean; running: string; pending: boolean }
  | { phase: 'ready'; count: number; subjects: string[]; target: string; running: string; stale?: string; launcher?: boolean }
  | { phase: 'pulling' }
  | { phase: 'pullFailed'; error: string; dir: string }
  | { phase: 'pulled'; count: number; runtime: boolean; launcher: boolean; running: string; pending: boolean }

/** The subjects, then "and N more" past MAX_SUBJECTS. */
export function subjectLines(subjects: string[], total: number): string[] {
  const shown = subjects.slice(0, MAX_SUBJECTS)
  return [...shown.map(s => `• ${s}`), ...(total > shown.length ? [`and ${total - shown.length} more`] : [])]
}

const byHand = (dir: string) => `Update it by hand: git -C ${tilde(dir)} pull --ff-only`

/** What the card's actions do: update, reload when nothing runs, reload now, cancel that pending reload. */
export type ActionId = 'update' | 'wait' | 'now' | 'cancel'
export type Action = { id: ActionId; label: string }
type Text = { lines: { text: string; tone?: 'warn' | 'quiet' | 'list' }[]; actions: Action[] }

/** Once the new code is on disk: reload now, or when nothing runs (or cancel that, when it waits already). */
function reloadChoice(running: string, pending: boolean): Text {
  if (pending) return { lines: [{ text: `clued reloads once nothing runs${running ? ` (now: ${running})` : ''}.`, tone: 'quiet' }], actions: [{ id: 'now', label: '↻ reload now' }, { id: 'cancel', label: 'cancel the reload' }] }
  if (running) return { lines: [{ text: `Still running: ${running}. Reload when they finish, or now, which stops them.`, tone: 'warn' }], actions: [{ id: 'wait', label: '↻ reload when they finish' }, { id: 'now', label: '↻ reload now (stops them)' }] }
  return { lines: [], actions: [{ id: 'now', label: '↻ reload now' }] }
}

/** What the card says, as plain paragraphs (the app wraps them), and its actions. */
export function viewText(v: View): Text {
  switch (v.phase) {
    case 'checking':
      return { lines: [{ text: 'Checking GitHub for a newer clued…', tone: 'quiet' }], actions: [] }
    case 'none':
      return { lines: [{ text: "This clued doesn't run from a git clone: update it the way you installed it." }], actions: [] }
    case 'blocked':
      return { lines: [{ text: `Not updating: ${v.reason}, and clued never touches those.`, tone: 'warn' }, { text: byHand(v.dir) }], actions: [] }
    case 'failed':
      return { lines: [{ text: `Couldn't check GitHub: ${v.error}`, tone: 'warn' }, { text: `Try /update again later. ${byHand(v.dir)}`, tone: 'quiet' }], actions: [] }
    case 'current': {
      if (!v.changed) return { lines: [{ text: `clued is up to date (${v.head.slice(0, 7)}).` }], actions: [] }
      const c = reloadChoice(v.running, v.pending)
      return { lines: [{ text: `clued is up to date (${v.head.slice(0, 7)}), and newer on disk than this running clued: a reload uses it.` }, ...c.lines], actions: c.actions }
    }
    case 'ready':
      return {
        lines: [
          ...(v.stale ? [{ text: `Couldn't reach GitHub just now (${v.stale}): these came with the last check.`, tone: 'quiet' as const }] : []),
          { text: `${plural(v.count, 'new commit')} on GitHub:` },
          ...subjectLines(v.subjects, v.count).map(text => ({ text, tone: 'list' as const })),
          { text: `Updating fast-forwards the clone (no merge, no rebase), then ${v.launcher ? 'asks you to quit and start clued again: bin/clued changes' : v.running ? `asks before it reloads: ${v.running} would stop` : 'reloads clued on this session'}.`, tone: 'quiet' },
        ],
        actions: [{ id: 'update', label: v.running || v.launcher ? '↓ update' : '↓ update and reload' }],
      }
    case 'pulling':
      return { lines: [{ text: 'Updating…', tone: 'quiet' }], actions: [] }
    case 'pullFailed':
      return { lines: [{ text: `Couldn't fast-forward, so nothing was changed: ${v.error}`, tone: 'warn' }, { text: byHand(v.dir) }], actions: [] }
    case 'pulled': {
      if (!v.runtime) return { lines: [{ text: `Updated: ${plural(v.count, 'commit')}, only docs and tests: nothing to reload.` }], actions: [] }
      const c = reloadChoice(v.running, v.pending)
      return { lines: [{ text: `Updated: ${plural(v.count, 'commit')}.${v.launcher ? ' bin/clued changed too: quit and start clued again to use all of it.' : ''}` }, ...c.lines], actions: c.actions }
    }
  }
}

/** The card's body lines. */
export function viewLines(v: View, width: number, wrap: (spans: Span[], w: number) => Line[]): Line[] {
  return viewText(v).lines.flatMap(l =>
    wrap([{ text: l.text, style: l.tone === 'warn' ? { fg: C.yellow } : l.tone === 'quiet' ? { fg: C.gray } : l.tone === 'list' ? { fg: C.faint } : {} }], width),
  )
}

// ---- The updater: what the app keeps of all this --------------------------------------------------

/** delayMs: its first look at the clone waits this long (the app's start comes first). */
export type UpdaterOpts = { dir: string; home: string; env: Env; git?: Git; now?: () => number; changed: () => void; delayMs?: number }

export class Updater {
  readonly dir: string
  private home: string
  private env: Env
  private git: Git
  private now: () => number
  private onChange: () => void
  places: Places | null = null
  /** The commit clued started on ('' until known, or when it doesn't run from a clone). */
  startHead = ''
  repo: Repo | null = null
  /** Code clued runs changed on disk since it started, and the files that changed (at the commit filesAt). */
  changed = false
  files: string[] = []
  pending: Pending | null = null
  /** origin's tip as /update last showed it: the line doesn't offer that one again. */
  private seenTarget = ''
  private filesAt = ''
  private stamp = ''
  private fetching: Promise<GitResult> | null = null
  /** The daily check under way: a poll that comes meanwhile doesn't start another. */
  private checking: Promise<void> | null = null
  private ready: Promise<void>

  constructor(o: UpdaterOpts) {
    this.dir = o.dir
    this.home = o.home
    this.env = o.env
    this.git = o.git ?? gitIn(o.dir, o.env)
    this.now = o.now ?? Date.now
    this.onChange = o.changed
    this.ready = o.delayMs ? new Promise<void>(r => setTimeout(r, o.delayMs).unref()).then(() => this.start()) : this.start()
  }

  private async start() {
    const before = this.shown()
    this.places = await placesOf(this.git)
    if (!this.places) return
    this.stamp = refStamp(this.places)
    this.repo = await readRepo(this.git)
    this.startHead = this.repo?.head ?? ''
    // origin may be ahead already (another clued fetched, or you did): the line shows now, not at
    // whatever draws the screen next.
    if (this.shown() !== before) this.onChange()
  }

  /** The line offers an update: origin is ahead (whoever fetched), not one /update showed, and the daily check isn't off. */
  get offerUpdate(): boolean {
    return !checkOff(this.env) && !!this.repo?.incoming && this.repo.target !== this.seenTarget
  }

  /** Once it knows where things stand at the start. */
  started() {
    return this.ready
  }

  /** The refs looked at again: when they changed, the clone read again. Then the daily check, when due. */
  async poll() {
    await this.ready
    if (!this.places) return
    const stamp = refStamp(this.places)
    if (stamp !== this.stamp) {
      this.stamp = stamp
      await this.refresh()
    }
    await this.daily()
  }

  /** The clone read again: new code on disk, and what origin has. */
  async refresh() {
    const before = this.shown()
    this.repo = await readRepo(this.git)
    if (this.repo && this.startHead && this.repo.head !== this.startHead) {
      if (this.filesAt !== this.repo.head) {
        this.files = await changedFiles(this.git, this.startHead, this.repo.head)
        this.filesAt = this.repo.head
      }
      this.changed = this.files.some(isRuntime)
    } else {
      this.changed = false
      this.files = []
      this.filesAt = ''
    }
    if (this.shown() !== before) this.onChange()
  }

  /** What the line depends on. */
  private shown() {
    return JSON.stringify([this.changed, this.offerUpdate, this.repo?.incoming, this.repo?.subjects[0], this.repo && blockerOf(this.repo)])
  }

  /**
   * The daily check: a quiet fetch, when it's due and the clone is one to update. One at a time: polls
   * can overlap (the first one and the first interval, or a slow fetch), and each would find it due
   * until the first has noted it, a fetch later.
   */
  daily(): Promise<void> {
    this.checking ??= this.check().finally(() => (this.checking = null))
    return this.checking
  }

  private async check() {
    if (checkOff(this.env) || !this.places || this.fetching) return
    const now = this.now()
    if (!checkDue(readChecked(this.home), now)) return
    // Read again first: local changes made since the refs last moved count too.
    await this.refresh()
    if (!this.repo || blockerOf(this.repo)) return
    // Taken first, so other clueds running don't all fetch: they see the refs move.
    writeChecked(this.home, { at: now, ok: false })
    const r = await this.fetch()
    writeChecked(this.home, { at: now, ok: r.ok })
    if (!r.ok) return
    await this.refresh()
  }

  private fetch(): Promise<GitResult> {
    if (!this.repo?.main) return Promise.resolve({ ok: false, out: '', err: 'no origin/main' })
    this.fetching ??= this.git(['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', 'origin', this.repo.main], FETCH_MS).finally(() => (this.fetching = null))
    return this.fetching
  }

  /** /update's first step: GitHub asked (unless the clone is one never to touch), and what would come in. */
  async prepare(run: Running): Promise<View> {
    await this.ready
    if (!this.places) return { phase: 'none' }
    this.repo = await readRepo(this.git)
    if (!this.repo) return { phase: 'none' }
    const blocked = blockerOf(this.repo)
    if (blocked) return { phase: 'blocked', reason: blocked, dir: this.dir }
    const f = await this.fetch()
    if (f.ok) writeChecked(this.home, { at: this.now(), ok: true })
    await this.refresh()
    const repo = this.repo
    if (!repo) return { phase: 'none' }
    const running = runningWords(run)
    if (!repo.incoming) return f.ok ? { phase: 'current', head: repo.head, changed: this.changed, running, pending: !!this.pending } : { phase: 'failed', error: firstLine(f.err) || 'git fetch failed', dir: this.dir }
    // Seen here: the line stops offering it.
    this.seenTarget = repo.target
    this.onChange()
    // A new bin/clued: the reload alone doesn't use it, so the card says before ↓ update.
    const launcher = (await changedFiles(this.git, repo.head, repo.target)).some(isLauncher)
    return { phase: 'ready', count: repo.incoming, subjects: repo.subjects, target: repo.target, running, ...(launcher ? { launcher } : {}), ...(f.ok ? {} : { stale: firstLine(f.err) || 'git fetch failed' }) }
  }

  /** The fast-forward to `target` (what the card showed), the clone checked again first. */
  async pull(target: string): Promise<{ ok: true; count: number; runtime: boolean; launcher: boolean } | { ok: false; error: string; blocked?: boolean }> {
    const repo = await readRepo(this.git)
    if (!repo) return { ok: false, error: "the clone can't be read" }
    const blocked = blockerOf(repo)
    if (blocked) return { ok: false, error: blocked, blocked: true }
    const count = Number((await this.git(['rev-list', '--count', `HEAD..${target}`])).out.trim()) || 0
    const r = await this.git(['merge', '--ff-only', '--no-edit', '--quiet', target], 60_000)
    if (!r.ok) return { ok: false, error: firstLine(r.err.replace(/^(fatal|error): /m, '')) || 'git merge --ff-only failed' }
    if (this.places) this.stamp = refStamp(this.places)
    await this.refresh()
    // Against the commit this clued started on: an earlier pull not reloaded yet counts too.
    return { ok: true, count, runtime: this.changed, launcher: this.files.some(isLauncher) }
  }
}

const firstLine = (s: string) => s.trim().split('\n').find(l => l.trim())?.trim() ?? ''

// ---- clued update, from the shell ------------------------------------------------------------------

/** `clued update`: fetch, fast-forward, and say what came in. The exit code: 0 updated or up to date, 1 not. */
export async function cliUpdate(dir: string, print: (line: string) => void, o: { git?: Git; home?: string } = {}): Promise<number> {
  const u = new Updater({ dir, home: o.home ?? homedir(), env: { CLUED_UPDATE_CHECK: 'off' }, git: o.git ?? gitIn(dir), changed: () => {} })
  print('Checking GitHub for a newer clued…')
  const v = await u.prepare({ working: false, agents: 0, shells: 0 })
  if (v.phase === 'ready') {
    if (v.stale) {
      print(`Couldn't reach GitHub: ${v.stale}`)
      return 1
    }
    print(`${plural(v.count, 'new commit')}:`)
    for (const l of subjectLines(v.subjects, v.count)) print(`  ${l}`)
    const r = await u.pull(v.target)
    if (!r.ok) {
      print(`Couldn't fast-forward, so nothing was changed: ${r.error}`)
      print(byHand(dir))
      return 1
    }
    print(`Updated ${tilde(dir)} to ${v.target.slice(0, 7)}.${r.runtime ? ' A clued already running says "↻ clued was updated": /reload in it to use the new code.' : ' Only docs and tests changed.'}`)
    return 0
  }
  for (const l of viewText(v).lines) print(l.text)
  return v.phase === 'current' ? 0 : 1
}
