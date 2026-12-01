// The system's own scheduler: the user's crontab (Linux, WSL, macOS) and, where launchctl exists
// (macOS), the launchd agents in ~/Library/LaunchAgents. Not Claude Code's own jobs (scheduled.ts):
// what Claude adds with `crontab` or `launchctl` in its shell, and what was there already.
//
// Read with fixed commands (`crontab -l`, `launchctl list`, and `plutil` for a binary plist), each
// with execFile (no shell) and a timeout, never built from Claude's text: at the start, when the
// panel's System tab opens, while it shows (every SYSTEM_LOOK_MS), and after each call of Claude's that
// can change the scheduler (touchesScheduler). What a call of Claude's added or changed is told from
// the list before it: "by Claude". Those marks belong to the session whose call it was: kept with it
// (Kept.system, by each entry's key), so they come back on a restart or --resume, never in another
// session, and each goes once its entry is gone.
//
// The one write is removing a single entry, after you confirm it in its view: the crontab written
// again (`crontab -`) without that line, comments and settings kept, a copy of the old one saved
// first; a launch agent booted out and its plist moved to the Trash (or ~/.clued/removed), never
// deleted. Never `crontab -r`.

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { ToolUse } from './claude.ts'
import { clock, cronNext, cronWords, parseCron } from './scheduled.ts'

/** How long a command clued runs may take. */
export const RUN_TIMEOUT_MS = 5000
/** While the System tab shows, the scheduler is read again this often (for changes made outside). */
export const SYSTEM_LOOK_MS = 30_000

export type Run = { code: number | null; stdout: string; stderr: string; missing?: boolean; error?: string }
/** Runs `cmd` with `args` as they are (no shell), `input` on its stdin. */
export type Runner = (cmd: string, args: readonly string[], input?: string) => Promise<Run>

export const runFile: Runner = (cmd, args, input) =>
  new Promise(resolve => {
    const child = execFile(cmd, [...args], { timeout: RUN_TIMEOUT_MS, maxBuffer: 4 << 20, encoding: 'utf8', windowsHide: true }, (err: any, stdout, stderr) => {
      if (err?.code === 'ENOENT') return resolve({ code: null, stdout: '', stderr: '', missing: true })
      const code = !err ? 0 : typeof err.code === 'number' ? err.code : null
      resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), ...(err && code == null ? { error: err.killed ? 'timed out' : String(err.message ?? err) } : {}) })
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(input ?? '')
  })

export type SysEntry = {
  /** Stable while it doesn't change: a crontab line by its text (and which of the same lines it is), an agent by its file. */
  key: string
  kind: 'cron' | 'launchd'
  /** What its row shows: the command, or the agent's Label. */
  name: string
  /** What it runs. */
  command: string
  /** Changes when it does (its line, or its plist and whether it is loaded). */
  sig: string
  // ---- A crontab line.
  line?: string
  /** Its line number in the crontab (from 1), and which of the same lines it is (from 0). */
  lineNo?: number
  nth?: number
  /** Its five fields, or @reboot, @daily…; undefined when they can't be read. */
  schedule?: string
  /** The settings (NAME=value lines) above it, which it runs with. */
  env?: string[]
  // ---- A launch agent.
  label?: string
  file?: string
  program?: string
  interval?: number
  calendar?: Record<string, number>[]
  runAtLoad?: boolean
  keepAlive?: boolean
  disabled?: boolean
  loaded?: boolean
  pid?: number
  lastExit?: number
  /** Its plist couldn't be read: why. */
  bad?: string
}

// ---- What Claude's calls do -------------------------------------------------------------------

const CHANGE = /\blaunchctl\b[^\n;&|]*?\b(?:load|unload|bootstrap|bootout|enable|disable|remove|submit)\b/
/** A call that can change the scheduler: `crontab` in any form, launchctl load and the like, a plist written in LaunchAgents. */
export function touchesScheduler(tool: ToolUse): boolean {
  if (tool.name === 'Bash') {
    const c = String(tool.input.command ?? '')
    return /\bcrontab\b/.test(c) || CHANGE.test(c) || /LaunchAgents/.test(c)
  }
  if (tool.name === 'Write' || tool.name === 'Edit' || tool.name === 'MultiEdit') return /\/Library\/LaunchAgents\/[^/]+\.plist$/.test(String(tool.input.file_path ?? ''))
  return false
}

// ---- The crontab --------------------------------------------------------------------------

const hash = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 12)
const SPECIAL: Record<string, string | undefined> = { reboot: undefined, yearly: '0 0 1 1 *', annually: '0 0 1 1 *', monthly: '0 0 1 * *', weekly: '0 0 * * 0', daily: '0 0 * * *', midnight: '0 0 * * *', hourly: '0 * * * *' }

/** A crontab's entries, in order: each job line (with the settings above it); comments, blank and NAME=value lines are not entries. */
export function parseCrontab(text: string): SysEntry[] {
  const out: SysEntry[] = []
  const env: string[] = []
  const seen = new Map<string, number>()
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/\r$/, '')
    const t = line.trim()
    if (!t || t.startsWith('#')) return
    if (/^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(t)) {
      env.push(t)
      return
    }
    const nth = seen.get(line) ?? 0
    seen.set(line, nth + 1)
    const at = t.match(/^@(\w+)\s+(.*)$/)
    const five = t.match(/^(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.*)$/)
    let schedule: string | undefined
    let command = t
    if (at && at[1]!.toLowerCase() in SPECIAL) {
      schedule = `@${at[1]!.toLowerCase()}`
      command = at[2]!
    } else if (five && parseCron(five[1]!)) {
      schedule = five[1]!.replace(/\s+/g, ' ')
      command = five[2]!
    }
    out.push({ key: `cron:${nth}:${hash(line)}`, kind: 'cron', name: command, command, sig: line, line, lineNo: i + 1, nth, ...(schedule ? { schedule } : {}), ...(env.length ? { env: [...env] } : {}) })
  })
  return out
}

/** The crontab without the `nth` line that reads exactly `line`, everything else as it was; undefined when it isn't there. */
export function withoutLine(text: string, line: string, nth = 0): string | undefined {
  const lines = text.split('\n')
  let k = -1
  for (let i = 0, n = 0; i < lines.length; i++)
    if (lines[i]!.replace(/\r$/, '') === line && n++ === nth) {
      k = i
      break
    }
  if (k < 0) return undefined
  lines.splice(k, 1)
  const out = lines.join('\n')
  // cron wants the last line ended.
  return out.trim() ? (out.endsWith('\n') ? out : `${out}\n`) : ''
}

/** The cron expression a schedule runs on (@daily is 0 0 * * *); none for @reboot. */
const exprOf = (schedule: string) => (schedule.startsWith('@') ? SPECIAL[schedule.slice(1)] : schedule)

// ---- launchd ------------------------------------------------------------------------------

const ENTITY: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
const unescape = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITY[e] ?? m))

/** An XML property list's value (dict, array, string, number, boolean); undefined when it isn't one. */
export function parsePlist(xml: string): unknown {
  const body = xml.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/g, '')
  const tokens = [...body.matchAll(/<(\/?)([A-Za-z]+)[^>]*?(\/?)>|([^<]+)/g)]
  let i = 0
  const skip = () => {
    while (i < tokens.length && tokens[i]![4] != null && !tokens[i]![4]!.trim()) i++
  }
  const value = (): unknown => {
    skip()
    const t = tokens[i++]
    if (!t || t[4] != null || t[1]) throw new Error('bad plist')
    const tag = t[2]!
    if (t[3]) return tag === 'true' ? true : tag === 'false' ? false : tag === 'dict' ? {} : tag === 'array' ? [] : ''
    if (tag === 'plist') {
      const v = value()
      skip()
      i++
      return v
    }
    if (tag === 'dict') {
      const o: Record<string, unknown> = {}
      for (;;) {
        skip()
        const k = tokens[i]
        if (!k) throw new Error('bad plist')
        if (k[1] && k[2] === 'dict') {
          i++
          return o
        }
        const key = text('key')
        o[key] = value()
      }
    }
    if (tag === 'array') {
      const a: unknown[] = []
      for (;;) {
        skip()
        const k = tokens[i]
        if (!k) throw new Error('bad plist')
        if (k[1] && k[2] === 'array') {
          i++
          return a
        }
        a.push(value())
      }
    }
    i--
    const s = text(tag)
    return tag === 'integer' || tag === 'real' ? Number(s) : tag === 'true' ? true : tag === 'false' ? false : s
  }
  /** `<tag>text</tag>`, the text unescaped. */
  const text = (tag: string): string => {
    skip()
    const open = tokens[i++]
    if (!open || open[2] !== tag || open[1]) throw new Error('bad plist')
    if (open[3]) return ''
    let s = ''
    while (i < tokens.length && tokens[i]![4] != null) s += tokens[i++]![4]
    const close = tokens[i++]
    if (!close || !close[1] || close[2] !== tag) throw new Error('bad plist')
    return unescape(s)
  }
  try {
    return value()
  } catch {
    return undefined
  }
}

/** `launchctl list`: each loaded label, with its pid (running now) and its last exit status. */
export function parseLaunchctlList(text: string): Map<string, { pid?: number; status?: number }> {
  const out = new Map<string, { pid?: number; status?: number }>()
  for (const line of text.split('\n')) {
    const m = line.match(/^(\S+)\t(\S+)\t(.+)$/)
    if (!m || m[1] === 'PID') continue
    const pid = Number(m[1])
    const status = Number(m[2])
    out.set(m[3]!.trim(), { ...(Number.isFinite(pid) ? { pid } : {}), ...(Number.isFinite(status) ? { status } : {}) })
  }
  return out
}

const quoteArg = (a: string) => (/^[\w@%+=:,./~-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** A launch agent from its plist (its parsed dict) and `launchctl list`. */
export function agentEntry(file: string, content: string, dict: unknown, list: Map<string, { pid?: number; status?: number }>): SysEntry {
  const d = (dict && typeof dict === 'object' && !Array.isArray(dict) ? dict : {}) as Record<string, unknown>
  const label = typeof d.Label === 'string' && d.Label ? d.Label : basename(file).replace(/\.plist$/, '')
  const args = Array.isArray(d.ProgramArguments) ? d.ProgramArguments.map(String) : []
  const program = typeof d.Program === 'string' ? d.Program : args[0]
  const command = args.length ? args.map(quoteArg).join(' ') : program ?? ''
  const cal = Array.isArray(d.StartCalendarInterval) ? d.StartCalendarInterval : d.StartCalendarInterval && typeof d.StartCalendarInterval === 'object' ? [d.StartCalendarInterval] : []
  const calendar = cal.filter((c): c is Record<string, number> => !!c && typeof c === 'object').map(c => Object.fromEntries(Object.entries(c).filter(([, v]) => isNum(v))))
  const state = list.get(label)
  return {
    key: `launchd:${basename(file)}`,
    kind: 'launchd',
    name: label,
    command,
    sig: `${hash(content)}|${state ? 'loaded' : ''}`,
    label,
    file,
    ...(program ? { program } : {}),
    ...(isNum(d.StartInterval) ? { interval: d.StartInterval } : {}),
    ...(calendar.length ? { calendar } : {}),
    ...(d.RunAtLoad === true ? { runAtLoad: true } : {}),
    ...(d.KeepAlive === true || (d.KeepAlive && typeof d.KeepAlive === 'object') ? { keepAlive: true } : {}),
    ...(d.Disabled === true ? { disabled: true } : {}),
    loaded: !!state,
    ...(state?.pid != null ? { pid: state.pid } : {}),
    ...(state?.status != null ? { lastExit: state.status } : {}),
    ...(dict === undefined ? { bad: 'its plist could not be read' } : {}),
  }
}

/** A StartCalendarInterval dict as a cron expression (a missing key is any). */
export const calendarCron = (c: Record<string, number>) => [c.Minute, c.Hour, c.Day, c.Month, c.Weekday].map(v => (v == null ? '*' : String(v))).join(' ')

// ---- Claude Code's own ----------------------------------------------------------------------
//
// Claude Code's scheduled jobs are not the system's (Claude Code 2.1): CronCreate's run inside
// Claude Code, the durable ones kept in the project's .claude/scheduled_tasks.json; /loop's wakeups in
// memory; RemoteTrigger's in the cloud; Desktop's scheduled tasks in ~/.claude/scheduled-tasks/, run
// by the app. None is a crontab line or a launch agent, so none shows twice. Two things could:
// `claude daemon install`'s service (on macOS a launch agent labelled com.anthropic.claude-daemon; on
// Linux a systemd unit, which this doesn't list), and an entry that names a job of the Scheduled
// section by its id (CronCreate's 8 hex digits, as a word of its own).

export const DAEMON_LABEL = 'com.anthropic.claude-daemon'

/** What of Claude Code's an entry is: its background service, or a job the Scheduled section lists (by id). */
export function claudeCodeOwn(e: SysEntry, jobIds: Iterable<string>): { daemon: true } | { job: string } | undefined {
  if (e.kind === 'launchd' && e.label === DAEMON_LABEL) return { daemon: true }
  const text = `${e.line ?? e.command} ${e.label ?? ''} ${e.file ? basename(e.file) : ''}`
  for (const id of jobIds) if (/^[0-9a-f]{8}$/i.test(id) && new RegExp(`(?:^|[^0-9a-z])${id}(?:$|[^0-9a-z])`, 'i').test(text)) return { job: id }
  return undefined
}

// ---- In words -----------------------------------------------------------------------------

/** "every 30 s", "every 5 min", "every 2 h". */
export function intervalWords(s: number): string {
  if (s % 3600 === 0) return `every ${s / 3600} h`
  if (s % 60 === 0) return `every ${s / 60} min`
  return `every ${s} s`
}

/** Its schedule in words: "daily 09:00", "at reboot", "every 5 min"; "can't read this schedule". */
export function whenWords(e: SysEntry): string {
  if (e.kind === 'cron') {
    if (!e.schedule) return "can't read this schedule"
    if (e.schedule === '@reboot') return 'at reboot'
    if (e.schedule === '@yearly' || e.schedule === '@annually') return 'yearly, 1 Jan 00:00'
    return cronWords(exprOf(e.schedule)!, true)
  }
  const parts: string[] = []
  if (e.calendar?.length) parts.push(e.calendar.map(c => cronWords(calendarCron(c), true)).join('; '))
  if (e.interval) parts.push(intervalWords(e.interval))
  if (e.keepAlive) parts.push('kept running')
  if (e.runAtLoad) parts.push('at login')
  return parts.join(', ') || 'on demand'
}

const nexts = new WeakMap<SysEntry, number | null>()
/** When it runs next, worked out here (local time); undefined when its schedule doesn't say. */
export function nextRun(e: SysEntry, now: number): number | undefined {
  const was = nexts.get(e)
  if (was !== undefined && (was === null || was > now)) return was ?? undefined
  const exprs = e.kind === 'cron' ? (e.schedule && exprOf(e.schedule) ? [exprOf(e.schedule)!] : []) : (e.calendar ?? []).map(calendarCron)
  const all = exprs.map(x => cronNext(x, now)).filter((x): x is number => x != null)
  const next = all.length ? Math.min(...all) : undefined
  nexts.set(e, next ?? null)
  return next
}

/** Its second row: "daily 09:00 · next 09:00", "every 5 min · loaded · last exit 1". */
export function entryLine(e: SysEntry, now: number): string {
  const next = nextRun(e, now)
  const parts = [whenWords(e)]
  if (next != null) parts.push(`next ${clock(next, now)}`)
  if (e.kind === 'launchd') {
    parts.push(e.bad ? "can't read its plist" : e.loaded ? (e.pid != null ? 'running' : 'loaded') : 'not loaded')
    if (e.lastExit) parts.push(`last exit ${e.lastExit}`)
  }
  return parts.join(' · ')
}

/** ⏰ for a crontab line, ⌘ for a launch agent (with a space more: ⏰ takes two cells). */
export const entryMark = (e: SysEntry) => (e.kind === 'cron' ? '⏰ ' : '⌘  ')

// ---- Reading and removing ---------------------------------------------------------------------

export type SysOpts = {
  /** The commands, as names on PATH (tests: fakes). */
  crontab: string
  launchctl: string
  plutil: string
  home: string
  uid: number
  run?: Runner
  /** Something it shows changed. */
  onChange: () => void
  /** The session's marks changed (byClaude, isTouched): to keep with the session. */
  onMarks?: (m: SysMarks) => void
}

/** A session's marks on the scheduler, as kept with it: the entries its calls added or changed (by key), and that it ran something there. */
export type SysMarks = { byClaude: string[]; touched: boolean }

type Part = { state: 'unread' | 'ok' | 'none' | 'missing' | 'error'; note?: string; entries: SysEntry[] }

export class SystemJobs {
  cron: Part = { state: 'unread', entries: [] }
  /** Only where launchctl runs (macOS). */
  launchd: Part = { state: 'unread', entries: [] }
  /** The entries a call of Claude's added or changed, this session (by key; kept with the session, see useSession). */
  byClaude = new Set<string>()
  /** Claude ran something on the scheduler this session (the System tab shows from then on). */
  isTouched = false
  /** Bumped as the session changes: a read that started in the one before marks nothing in this one. */
  private session = 0
  /** Bumped by every change it shows: part of the panel's and the view's cache keys. */
  version = 0
  readAt = 0
  private run: Runner
  /** Claude's calls on the scheduler still running (by tool use id): the list is read again as each ends. */
  private calls = new Set<string>()
  /** Bumped as each such call starts and ends: a read that a call overlapped can't tell its change from one made outside. */
  private epoch = 0
  private chain: Promise<void> = Promise.resolve()
  private queued?: { why: 'look' | 'claude'; done: Promise<void> }

  private o: SysOpts

  constructor(o: SysOpts) {
    this.o = o
    this.run = o.run ?? runFile
  }

  get entries(): SysEntry[] {
    return [...this.cron.entries, ...this.launchd.entries]
  }

  find(key: string): SysEntry | undefined {
    return this.entries.find(e => e.key === key)
  }

  /** The session's marks, to keep with it. */
  get marks(): SysMarks {
    return { byClaude: [...this.byClaude], touched: this.isTouched }
  }

  /**
   * Another session (or the first): its marks as kept with it, none for a new one. A call of the
   * session before that is still running is no longer this one's.
   */
  useSession(m?: Partial<SysMarks>) {
    this.byClaude = new Set(m?.byClaude ?? [])
    this.isTouched = !!m?.touched || this.byClaude.size > 0
    this.calls.clear()
    this.epoch++
    this.session++
    this.bump()
  }

  /** A call Claude made; true when it can change the scheduler. */
  onCall(tool: ToolUse): boolean {
    if (!touchesScheduler(tool)) return false
    this.calls.add(tool.id)
    this.epoch++
    if (!this.isTouched) {
      this.isTouched = true
      this.o.onMarks?.(this.marks)
      this.bump()
    }
    return true
  }

  /** A call's result: the scheduler read again when it was one of those. */
  onResult(id: string): Promise<void> | undefined {
    if (!this.calls.delete(id)) return undefined
    this.epoch++
    return this.refresh('claude')
  }

  /** A call of Claude's on the scheduler is still running (a look now could take its change for one made outside). */
  get isBusy() {
    return this.calls.size > 0
  }

  /**
   * Reads the scheduler again. 'claude': after a call of Claude's, so what it added or changed is
   * marked. One read at a time; reads asked for meanwhile come as one more.
   */
  refresh(why: 'look' | 'claude'): Promise<void> {
    if (this.queued) {
      if (why === 'claude') this.queued.why = 'claude'
      return this.queued.done
    }
    const q = { why, done: Promise.resolve() }
    q.done = this.chain.then(() => {
      this.queued = undefined
      return this.read(q.why)
    })
    this.queued = q
    this.chain = q.done.catch(() => {})
    return q.done
  }

  private async read(why: 'look' | 'claude') {
    const before = new Map(this.entries.map(e => [e.key, e.sig]))
    const known = this.cron.state !== 'unread' && this.cron.state !== 'error'
    const e0 = this.epoch
    const s0 = this.session
    const busy = this.calls.size > 0
    const [cron, launchd] = await Promise.all([this.readCron(), this.launchd.state === 'missing' ? Promise.resolve(this.launchd) : this.readLaunchd()])
    const was = JSON.stringify([this.cron, this.launchd])
    const marked = JSON.stringify([...this.byClaude])
    this.cron = cron
    this.launchd = launchd
    this.readAt = Date.now()
    const now = new Set(this.entries.map(e => e.key))
    // A look that a call of Claude's on the scheduler overlapped sees what that call did: Claude's too.
    // Not when the session changed meanwhile: that call was the session before's.
    const isClaude = why === 'claude' || busy || this.calls.size > 0 || this.epoch !== e0
    if (isClaude && known && s0 === this.session) for (const e of this.entries) if (before.get(e.key) !== e.sig) this.byClaude.add(e.key)
    // A mark goes with its entry; a part that couldn't be read keeps its marks (its entries may well be there).
    for (const k of this.byClaude) if (!now.has(k) && (k.startsWith('launchd:') ? launchd : cron).state !== 'error') this.byClaude.delete(k)
    const isMarked = JSON.stringify([...this.byClaude]) !== marked
    if (isMarked) this.o.onMarks?.(this.marks)
    if (isMarked || JSON.stringify([this.cron, this.launchd]) !== was) this.bump()
  }

  private bump() {
    this.version++
    this.o.onChange()
  }

  private async readCron(): Promise<Part> {
    const r = await this.run(this.o.crontab, ['-l'])
    if (r.missing) return { state: 'missing', note: "crontab isn't installed here", entries: [] }
    if (r.code === 0) {
      const entries = parseCrontab(r.stdout)
      return { state: entries.length ? 'ok' : 'none', entries }
    }
    if (/no crontab for/i.test(r.stderr + r.stdout)) return { state: 'none', entries: [] }
    return { state: 'error', note: `crontab -l: ${(r.stderr.trim().split('\n')[0] || r.error || `exit ${r.code}`).slice(0, 120)}`, entries: this.cron.entries }
  }

  private async readLaunchd(): Promise<Part> {
    const r = await this.run(this.o.launchctl, ['list'])
    if (r.missing) return { state: 'missing', entries: [] }
    if (r.code !== 0) return { state: 'error', note: `launchctl list: ${(r.stderr.trim().split('\n')[0] || r.error || `exit ${r.code}`).slice(0, 120)}`, entries: this.launchd.entries }
    const list = parseLaunchctlList(r.stdout)
    const dir = join(this.o.home, 'Library', 'LaunchAgents')
    let names: string[] = []
    try {
      names = (await readdir(dir)).filter(n => n.endsWith('.plist')).sort()
    } catch {}
    const entries = await Promise.all(names.map(async n => {
      const file = join(dir, n)
      let content = ''
      try {
        content = await readFile(file, 'latin1')
      } catch {}
      return agentEntry(file, content, await this.plist(file, content), list)
    }))
    return { state: entries.length ? 'ok' : 'none', entries }
  }

  /** A plist's dict: XML as it is; binary through `plutil -convert xml1 -o - <file>`. */
  private async plist(file: string, content: string): Promise<unknown> {
    if (!content.startsWith('bplist')) return parsePlist(Buffer.from(content, 'latin1').toString('utf8'))
    const r = await this.run(this.o.plutil, ['-convert', 'xml1', '-o', '-', file])
    return r.code === 0 ? parsePlist(r.stdout) : undefined
  }

  /** One line in the status of the System tab when it lists nothing (or couldn't read). */
  get note(): string | undefined {
    if (this.cron.state === 'missing') return "crontab isn't installed here"
    if (this.cron.state === 'error') return this.cron.note
    if (this.launchd.state === 'error') return this.launchd.note
    return undefined
  }

  /** The folder a removed agent's plist, or a copy of the crontab before a removal, goes to. */
  private async keepDir(trash: boolean): Promise<string> {
    const t = join(this.o.home, '.Trash')
    if (trash && existsSync(t)) return t
    const d = join(this.o.home, '.clued', 'removed')
    await mkdir(d, { recursive: true })
    return d
  }

  /**
   * Removes one entry, as it reads now: a crontab line (the crontab written again without it), or a
   * launch agent (booted out, its plist moved away). Says what it did, or why it did nothing.
   */
  async remove(key: string): Promise<{ ok: boolean; message: string }> {
    const e = this.find(key)
    if (!e) return { ok: false, message: 'That entry is no longer there: nothing removed.' }
    const out = e.kind === 'cron' ? await this.removeCron(e) : await this.removeAgent(e)
    await this.refresh('look')
    return out
  }

  private async removeCron(e: SysEntry): Promise<{ ok: boolean; message: string }> {
    const r = await this.run(this.o.crontab, ['-l'])
    if (r.missing) return { ok: false, message: "crontab isn't installed here: nothing removed." }
    if (r.code !== 0) return { ok: false, message: 'Your crontab could not be read: nothing removed.' }
    const next = withoutLine(r.stdout, e.line!, e.nth)
    if (next == null) return { ok: false, message: 'That line is no longer in your crontab: nothing removed.' }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const copy = join(await this.keepDir(false), `crontab-${stamp}.txt`)
    await writeFile(copy, r.stdout)
    const w = await this.run(this.o.crontab, ['-'], next)
    if (w.code !== 0) return { ok: false, message: `crontab refused the new crontab: ${(w.stderr.trim() || w.error || `exit ${w.code}`).slice(0, 160)}. Nothing removed.` }
    return { ok: true, message: `Removed it from your crontab. The old crontab is in ${this.tilde(copy)}.` }
  }

  private async removeAgent(e: SysEntry): Promise<{ ok: boolean; message: string }> {
    const label = e.label ?? ''
    if (!/^[\w.@-]+$/.test(label)) return { ok: false, message: "Its label isn't one clued can pass to launchctl safely: nothing removed." }
    let content: string
    try {
      content = await readFile(e.file!, 'latin1')
    } catch {
      return { ok: false, message: 'Its plist is no longer there: nothing removed.' }
    }
    if (`${hash(content)}|` !== e.sig.slice(0, 13)) return { ok: false, message: 'Its plist changed since it was listed: look at it again first. Nothing removed.' }
    const listed = async () => parseLaunchctlList((await this.run(this.o.launchctl, ['list'])).stdout).has(label)
    if (await listed()) {
      const b = await this.run(this.o.launchctl, ['bootout', `gui/${this.o.uid}/${label}`])
      if (b.code !== 0 && (await listed())) return { ok: false, message: `launchctl bootout failed: ${(b.stderr.trim() || b.error || `exit ${b.code}`).slice(0, 160)}. Nothing removed.` }
    }
    const dir = await this.keepDir(true)
    let to = join(dir, basename(e.file!))
    if (existsSync(to)) to = join(dir, `${basename(e.file!, '.plist')} ${new Date().toISOString().replace(/[:.]/g, '-')}.plist`)
    try {
      await rename(e.file!, to)
    } catch (err: any) {
      // Another disk: copied, and only then the old one taken away.
      if (err?.code !== 'EXDEV') return { ok: false, message: `It was stopped, but its plist could not be moved (${err?.code ?? err}).` }
      await copyFile(e.file!, to)
      await unlink(e.file!)
    }
    return { ok: true, message: `Stopped ${label} and moved its plist to ${this.tilde(to)}.` }
  }

  private tilde(p: string) {
    return p.startsWith(this.o.home + '/') ? `~${p.slice(this.o.home.length)}` : p
  }
}
