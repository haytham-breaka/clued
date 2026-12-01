// Where the sessions that keep running in the background are found: ~/.clued/run/. Each holder (the
// clued that keeps a session running, app/main.ts --serve) has three files there, named by its id:
//
//   <hid>.sock   the Unix socket a window attaches through (0600)
//   <hid>.json   what `clued` and `clued ls` read without asking it: its pid, folder, session, state,
//                and the token a window must show to attach (0600, written whole: atomic.ts)
//   <hid>.log    what it prints (errors), never message text; started again each time it starts
//
// The folder is the barrier: 0700, owned by you, not a symlink, else clued refuses to use it. A socket
// path longer than a Unix socket takes (104 bytes on macOS) goes to $XDG_RUNTIME_DIR/clued or
// /tmp/clued-<uid> instead, checked the same way; its .json says where.

import { randomBytes } from 'node:crypto'
import { chmodSync, closeSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { writeAtomic } from './atomic.ts'

/** A holder's id: 8 characters of base32, lower case (what a clued-focus: link may carry, too). */
export const HID = /^[a-z2-7]{8}$/
const B32 = 'abcdefghijklmnopqrstuvwxyz234567'

/** A new holder id: 40 random bits. */
export function newHid(): string {
  const b = randomBytes(5)
  let bits = 0n
  for (const x of b) bits = (bits << 8n) | BigInt(x)
  let s = ''
  for (let i = 7; i >= 0; i--) s += B32[Number((bits >> BigInt(i * 5)) & 31n)]
  return s
}

/** The token a window shows in its hello: 32 random bytes, as hex. */
export const newToken = () => randomBytes(32).toString('hex')

export const runDir = (home = homedir()) => join(home, '.clued', 'run')

const uid = () => process.getuid?.() ?? -1

/**
 * Makes `dir` (0700) if it isn't there, and checks it is safe to keep sockets in: a real folder (not a
 * symlink), yours, that no one else can read or write. A folder of yours with looser permissions is
 * tightened; anything else throws.
 */
export function ensureDir(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const st = lstatSync(dir)
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`${dir} is not a folder`)
  if (uid() >= 0 && st.uid !== uid()) throw new Error(`${dir} belongs to someone else`)
  if (st.mode & 0o077) chmodSync(dir, 0o700)
}

/** The longest socket path used: macOS takes 104 bytes, Linux 108. */
export const MAX_SOCK = 100

/** Where holder `hid`'s socket goes: in the run folder, or a shorter folder when that path is too long. */
export function sockPath(dir: string, hid: string, env: Record<string, string | undefined> = process.env): string {
  const p = join(dir, `${hid}.sock`)
  if (Buffer.byteLength(p) <= MAX_SOCK) return p
  const alt = env.XDG_RUNTIME_DIR ? join(env.XDG_RUNTIME_DIR, 'clued') : `/tmp/clued-${uid()}`
  ensureDir(alt)
  return join(alt, `${hid}.sock`)
}

/** What a holder says about itself in <hid>.json. */
export type Entry = {
  hid: string
  pid: number
  /** The folder it runs in (its real path). */
  cwd: string
  sock: string
  token: string
  /** The wire's version it speaks (wire.ts). */
  v: number
  startedAt: number
  attached: boolean
  sessionId?: string
  /** The session's first message (its first line). */
  title?: string
  /** working: Claude's turn, agents or background commands run; waiting: on you; done: replies came while no window had it. */
  state?: 'working' | 'waiting' | 'done' | 'idle'
  /** Since when it is in that state. */
  stateSince?: number
  /** What it waits on you for: Claude's question, or what it asks permission for. */
  waitText?: string
  /** Replies not read yet. */
  unread?: number
  /** What runs, in words ("Claude's turn and 1 running agent"). */
  busy?: string
  costUsd?: number
  lastChangeAt?: number
  /** The clued commit it runs. */
  commit?: string
  /** Memory it and its Claude Code take, in bytes (resident). */
  rss?: number
  /** An ended one that stopped on an error: the error. */
  error?: string
  /** The Claude account it runs as (app/accounts.ts); none: the default one. */
  account?: string
  /** The first line of Claude's last reply, for the all-sessions screen (app/sessions.ts). */
  lastReply?: string
  /** What it is doing while it works: "Bash · npm test · 2 agents". */
  doing?: string
}

const entryPath = (dir: string, hid: string) => join(dir, `${hid}.json`)
export const logPath = (dir: string, hid: string) => join(dir, `${hid}.log`)

export function writeEntry(dir: string, e: Entry) {
  writeAtomic(entryPath(dir, e.hid), JSON.stringify(e), 0o600)
}

/** Holder `hid`'s entry; undefined when there is none, or it isn't one. */
export function readEntry(dir: string, hid: string): Entry | undefined {
  if (!HID.test(hid)) return undefined
  try {
    const e = JSON.parse(readFileSync(entryPath(dir, hid), 'utf8'))
    return e && e.hid === hid && Number.isInteger(e.pid) && typeof e.sock === 'string' && typeof e.token === 'string' ? e : undefined
  } catch {
    return undefined
  }
}

/** Every holder's entry in the run folder, oldest first. */
export function entries(dir: string): Entry[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  return names
    .filter(n => n.endsWith('.json'))
    .map(n => readEntry(dir, n.slice(0, -5)))
    .filter((e): e is Entry => !!e)
    .sort((a, b) => a.startedAt - b.startedAt)
}

/** A holder's files gone: its entry, its socket and (unless `keepLog`) its log. */
export function removeEntry(dir: string, e: Pick<Entry, 'hid' | 'sock'>, keepLog = false) {
  for (const p of [entryPath(dir, e.hid), e.sock, ...(keepLog ? [] : [logPath(dir, e.hid)])]) rmSync(p, { force: true })
}

const endedDir = (dir: string) => join(dir, 'ended')
const recentDir = (dir: string) => join(dir, 'recent')
/** How many stopped sessions the all-sessions screen keeps, and for how long. */
const RECENT_MAX = 30
const RECENT_MS = 14 * 86_400_000

/**
 * A holder that stopped as asked (/exit, clued stop): its entry kept in run/recent by its session, so
 * the all-sessions screen lists it as not running, with how to open it again. The newest 30, two weeks.
 */
export function noteRecent(dir: string, e: Entry, now = Date.now()) {
  if (!e.sessionId || !/^[\w-]{1,100}$/.test(e.sessionId)) return
  try {
    ensureDir(recentDir(dir))
    writeAtomic(join(recentDir(dir), `${e.sessionId}.json`), JSON.stringify({ ...e, token: '', attached: false, lastChangeAt: now }), 0o600)
    const all = recentEntries(dir, now)
    for (const old of all.slice(RECENT_MAX)) forgetRecent(dir, old.sessionId!)
  } catch {}
}

/** The stopped sessions run/recent keeps, newest first (older than two weeks: gone). */
export function recentEntries(dir: string, now = Date.now()): Entry[] {
  let names: string[]
  try {
    names = readdirSync(recentDir(dir))
  } catch {
    return []
  }
  const out: Entry[] = []
  for (const n of names.filter(n => n.endsWith('.json'))) {
    try {
      const e = JSON.parse(readFileSync(join(recentDir(dir), n), 'utf8')) as Entry
      if (!e || typeof e.cwd !== 'string' || e.sessionId !== n.slice(0, -5)) continue
      if (now - (e.lastChangeAt ?? 0) > RECENT_MS) rmSync(join(recentDir(dir), n), { force: true })
      else out.push(e)
    } catch {}
  }
  return out.sort((a, b) => (b.lastChangeAt ?? 0) - (a.lastChangeAt ?? 0))
}

/** A session running again (or opened): no longer listed as stopped. */
export function forgetRecent(dir: string, sid: string) {
  if (/^[\w-]{1,100}$/.test(sid)) rmSync(join(recentDir(dir), `${sid}.json`), { force: true })
}

/**
 * The entries of holders that ended without stopping (the machine restarted, one was killed), each
 * once: `clued ls` shows them with how to open their session again. Read, then gone.
 */
export function ended(dir: string): Entry[] {
  let names: string[]
  try {
    names = readdirSync(endedDir(dir))
  } catch {
    return []
  }
  const out: Entry[] = []
  for (const n of names.filter(n => n.endsWith('.json'))) {
    const e = readEntry(endedDir(dir), n.slice(0, -5))
    if (e) out.push(e)
    rmSync(join(endedDir(dir), n), { force: true })
  }
  return out.sort((a, b) => a.startedAt - b.startedAt)
}

/**
 * One holder per session: run/by-session/<session id> holds the id of the holder that has it, made
 * with O_EXCL. True when this holder has it now; a file left by a holder no longer running is taken over.
 */
export function claimSession(dir: string, sid: string, hid: string, isMine = (other: string) => other === hid): boolean {
  if (!/^[\w-]{1,128}$/.test(sid)) return false
  const d = join(dir, 'by-session')
  ensureDir(d)
  const p = join(d, sid)
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(p, 'wx', 0o600)
      writeSync(fd, hid)
      closeSync(fd)
      return true
    } catch {
      let other = ''
      try {
        other = readFileSync(p, 'utf8').trim()
      } catch {}
      if (isMine(other)) return true
      const e = readEntry(dir, other)
      if (e && pidAlive(e.pid)) return false
      rmSync(p, { force: true })
    }
  }
  return false
}

/** Gives the session up (as its holder stops), if this holder has it. */
export function releaseSession(dir: string, sid: string, hid: string) {
  const p = join(dir, 'by-session', sid)
  try {
    if (readFileSync(p, 'utf8').trim() === hid) rmSync(p, { force: true })
  } catch {}
}

/** Whether a process with this pid is there (one of someone else's counts). */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Whether something listens on this socket (a connection made, then closed at once). */
export function canConnect(sock: string, ms = 1000): Promise<boolean> {
  return new Promise(resolve => {
    const c = connect(sock)
    const done = (ok: boolean) => {
      clearTimeout(timer)
      c.destroy()
      resolve(ok)
    }
    const timer = setTimeout(() => done(false), ms)
    c.on('connect', () => done(true))
    c.on('error', () => done(false))
  })
}

/** Whether a holder still runs: its pid is alive and its socket answers (a pid can be reused). */
export async function isLive(e: Entry): Promise<boolean> {
  return pidAlive(e.pid) && (await canConnect(e.sock))
}

/**
 * The holders that still run. The files of those that don't are removed; one that had a session is
 * kept as ended (see ended()), for `clued ls` to say once how to open it again.
 */
/** A holder that ended without being stopped (gone, or on an error): `clued ls` shows it once (ended), its session freed. */
export function markEnded(dir: string, e: Entry) {
  try {
    ensureDir(endedDir(dir))
    writeAtomic(join(endedDir(dir), `${e.hid}.json`), JSON.stringify({ ...e, token: '' }), 0o600)
  } catch {}
  if (e.sessionId) releaseSession(dir, e.sessionId, e.hid)
}

export async function sweep(dir: string): Promise<Entry[]> {
  const all = entries(dir)
  const live = await Promise.all(all.map(isLive))
  all.forEach((e, i) => {
    if (live[i]) return
    if (e.sessionId) markEnded(dir, e)
    removeEntry(dir, e)
  })
  return all.filter((_, i) => live[i])
}
