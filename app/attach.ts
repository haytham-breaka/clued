#!/usr/bin/env node
// `clued` in the shell, with sessions that keep running in the background (bin/clued runs this unless
// CLUED_BACKGROUND=off). The app itself runs in a holder (app/main.ts --serve <hid>), a process of its
// own with no terminal; this is the window's side of it: it picks or starts a holder and connects the
// window to it through its socket (app/term.ts, app/wire.ts): the keys go in, the frames come out.
// Closing the window, or /detach, leaves the session running; `clued` in its folder brings it back.
//
//   clued [flags]            this folder's session if one runs (a choice when several do), else a new one
//   clued new [flags]        a new session (-n too)
//   clued -c | --resume <id> that session: its holder if it runs, else it opens in a new one
//   clued attach <id>        that session, from any folder (an id from `clued ls`, or a session id)
//   clued ls [--json]        the sessions running in the background
//   clued stop <id>          stops one (asks first when Claude is at work or waits on you)
//   clued --account <name>   a new session as that Claude account (app/accounts.ts)
//   clued accounts …         your Claude accounts (app/accounts-cli.ts)
//
// Exit 76: no holder could be started here; bin/clued then runs the app in this window as it always did.

import { spawn, spawnSync } from 'node:child_process'
import { closeSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { connect } from 'node:net'
import type { Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { byId, chooseText, COLOURS, lsText, PLAIN, plan, stopQuestion } from './background.ts'
import { findAccount, homeOf, lastSessionAnywhere, listAccounts } from './accounts.ts'
import { accountsCommand } from './accounts-cli.ts'
import type { Row } from './background.ts'
import { ended, ensureDir, HID, isLive, logPath, newHid, pidAlive, readEntry, runDir, sweep } from './run-dir.ts'
import type { Entry } from './run-dir.ts'
import { listSessions } from './session.ts'
import { cloneDir } from './update.ts'
import { Decoder, frame, json, T, termKeys, VERSION } from './wire.ts'
import type { Bye, Welcome } from './wire.ts'

const MAIN = join(dirname(fileURLToPath(import.meta.url)), 'main.ts')
/** The exit status that tells bin/clued to run the app in this window instead. */
export const DIRECT = 76
/** How long a new holder may take to listen. */
const START_MS = Number(process.env.CLUED_START_MS) || 20_000
/** How long a window waits for its session to come back from a /reload. */
const RELOAD_MS = 10_000

const say = (s: string) => process.stderr.write(s.endsWith('\n') ? s : `${s}\n`)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const paint = () => (process.stdout.isTTY ? COLOURS : PLAIN)

/**
 * Starts a holder for a new session (claude flags `args`) in this folder; its entry once it listens.
 * It is its own session leader (setsid: no terminal, no hangup when this window closes), its output in
 * its log. It says "ready" on fd 3 (CLUED_READY_FD) once its socket listens.
 */
/**
 * The holder's command line. Where logind stops a user's processes as they log out (KillUserProcesses=yes,
 * some distros' default), it runs in a systemd scope of its own, which logind leaves alone:
 * `systemd-run --user --scope`. CLUED_SCOPE=on always, off never.
 */
export function holderCommand(argv: string[], env: NodeJS.ProcessEnv = process.env, ask = (cmd: string, args: string[]) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 3000 }).stdout ?? '', platform = process.platform): string[] {
  const want = env.CLUED_SCOPE ?? 'auto'
  if (want === 'off' || platform !== 'linux') return argv
  if (want !== 'on' && ask('loginctl', ['show-user', String(process.getuid?.() ?? ''), '-p', 'KillUserProcesses', '--value']).trim() !== 'yes') return argv
  return ['systemd-run', '--user', '--scope', '--quiet', '--collect', ...argv]
}

export function startHolder(args: string[], scoped = true): Promise<Entry> {
  const dir = runDir()
  ensureDir(dir)
  const hid = newHid()
  const log = openSync(logPath(dir, hid), 'w', 0o600)
  const base = [process.execPath, '--no-warnings', MAIN, '--serve', hid, ...args]
  const [cmd, ...rest] = scoped ? holderCommand(base) : base
  const child = spawn(cmd!, rest, { cwd: process.cwd(), env: { ...process.env, CLUED_READY_FD: '3' }, detached: true, stdio: ['ignore', log, log, 'pipe'] })
  closeSync(log)
  return new Promise((resolve, reject) => {
    let said = ''
    const fail = (why: string) => {
      clearTimeout(timer)
      reject(new Error(why))
    }
    const timer = setTimeout(() => {
      // Not left running unseen: it quits (as on any SIGTERM), its files with it.
      child.kill('SIGTERM')
      fail(`it didn't start in ${Math.round(START_MS / 1000)} s`)
    }, START_MS)
    child.on('error', err => fail(err.message))
    child.on('exit', code => fail(`it stopped as it started (${code ?? 'signal'}): ${lastLine(logPath(dir, hid))}`))
    const ready = child.stdio[3] as NodeJS.ReadableStream
    ready.on('data', (d: Buffer) => {
      said += d.toString()
      if (!said.includes('ready')) return
      clearTimeout(timer)
      child.removeAllListeners('exit')
      child.unref()
      ;(ready as unknown as { destroy(): void }).destroy()
      const e = readEntry(dir, hid)
      if (e) resolve(e)
      else reject(new Error('it left no entry'))
    })
  })
}

/** The error a holder wrote as it stopped: its log's first line that names one, else its last line. */
const lastLine = (path: string) => {
  try {
    const lines = readFileSync(path, 'utf8').trim().split('\n')
    return lines.find(l => /\b\w*Error\b/.test(l))?.trim() || lines.pop() || 'no error written'
  } catch {
    return 'no log'
  }
}

/** Holder `hid` once it listens again (after a /reload), within `ms`; undefined if it doesn't. */
async function comeBack(hid: string, ms: number): Promise<Entry | undefined> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    const e = readEntry(runDir(), hid)
    if (e && (await isLive(e))) return e
    await sleep(100)
  }
  return undefined
}

/**
 * Attaches this window to the holder: raw mode, keys in, frames out, until the holder says bye (the
 * session stopped, or left this window) or the window goes (a hangup, its input closed). A /reload's
 * bye: the same holder id, started again on newer code, is attached again. Never returns.
 */
export function attach(first: Entry): void {
  const stdin = process.stdin
  const stdout = process.stdout
  let e = first
  // A holder on an older clued than the clone has now: asked to start again on it (it does unless something runs).
  let upgrade = isOld(first)
  let sock: Socket
  let panic = ''
  let isDone = false
  let isReloading = false
  const restore = () => {
    if (stdin.isTTY) stdin.setRawMode(false)
    stdin.pause()
  }
  /** Gone quietly: the window is closed, or its input is (nothing to write to, nothing to restore). */
  const vanish = () => {
    if (isDone) return
    isDone = true
    sock.destroy()
    process.exit(0)
  }
  const finish = (bye: Bye) => {
    if (isDone) return
    isDone = true
    restore()
    sock.destroy()
    const code = Number.isInteger(bye.code) ? bye.code! : bye.reason === 'crashed' ? 1 : 0
    const out = bye.reason === 'crashed' ? process.stderr : stdout
    if (bye.print) out.write(bye.print, () => process.exit(code))
    else process.exit(code)
  }
  const reload = async () => {
    isReloading = true
    sock.destroy()
    const back = await comeBack(e.hid, RELOAD_MS)
    isReloading = false
    if (back) {
      e = back
      return open()
    }
    stdout.write(panic)
    finish({ reason: 'crashed', print: `clued didn't come back from its reload. Its log: ${logPath(runDir(), e.hid)}\n` })
  }
  /** The holder sent this window to another session (the all-sessions screen): it attaches there. */
  const moveTo = async (to: string) => {
    isReloading = true
    sock.destroy()
    const next = await comeBack(to, START_MS)
    isReloading = false
    if (next) {
      e = next
      upgrade = isOld(next)
      return open()
    }
    stdout.write(panic)
    finish({ reason: 'crashed', print: `The session ${to} isn't running any more: clued ls lists those that are.\n` })
  }
  const open = () => {
    const dec = new Decoder()
    sock = connect(e.sock)
    sock.on('connect', () => {
      sock.write(frame(T.hello, { v: VERSION, token: e.token, env: termKeys(process.env), cols: stdout.columns || 80, rows: stdout.rows || 24 }))
    })
    sock.on('data', chunk => {
      let frames
      try {
        frames = dec.push(chunk)
      } catch {
        return sock.destroy()
      }
      for (const f of frames) {
        if (f.type === T.output) stdout.write(f.payload)
        else if (f.type === T.welcome) {
          panic = json<Welcome>(f.payload)?.panic ?? ''
          if (upgrade) sock.write(frame(T.reload))
          upgrade = false
        }
        else if (f.type === T.bye) {
          const bye: Bye = { reason: 'stopped', ...json<Bye>(f.payload) }
          if (bye.reason === 'switch' && bye.to && HID.test(bye.to)) return void moveTo(bye.to)
          return void (bye.reason === 'reload' ? reload() : finish(bye))
        }
      }
    })
    sock.on('error', () => {})
    sock.on('close', () => {
      if (isDone || isReloading) return
      // No bye: the holder is gone (killed, or it couldn't say so). The terminal as it was, and why.
      stdout.write(panic)
      finish({ reason: 'crashed', print: `clued's background session ${e.hid} went without a word. Its log: ${logPath(runDir(), e.hid)}\n` })
    })
  }
  stdin.setRawMode(true)
  stdin.on('data', (d: Buffer) => isReloading || sock.write(frame(T.input, d)))
  // Paused by the folder's question (oneKey), a stream stays paused with a listener added: it goes on.
  stdin.resume()
  stdin.on('end', vanish)
  stdin.on('error', vanish)
  stdout.on('error', vanish)
  stdout.on('resize', () => isReloading || sock.write(frame(T.resize, { cols: stdout.columns, rows: stdout.rows })))
  // The window closed (or the SSH connection went): the holder notices the socket close and keeps running.
  process.on('SIGHUP', vanish)
  // `kill` on this client: the window is left as it was, the session keeps running.
  process.on('SIGTERM', () => {
    if (isReloading) return finish({ reason: 'detached', print: panic })
    sock.write(frame(T.detach))
    // No bye in time: the terminal as it was, all the same.
    setTimeout(() => {
      stdout.write(panic)
      finish({ reason: 'detached' })
    }, 2000).unref()
  })
  open()
}

/** The commit clued's clone is on now ('' when it isn't a clone, or git isn't there). */
let head: string | undefined
export function cloneHead(): string {
  if (head == null) {
    const r = spawnSync('git', ['-C', cloneDir(process.env), 'rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 5000 })
    const h = (r.stdout ?? '').trim()
    head = /^[0-9a-f]{40}$/.test(h) ? h : ''
  }
  return head
}
/** A holder that runs an older clued than the clone has now. */
const isOld = (e: Entry) => !!e.commit && !!cloneHead() && e.commit !== cloneHead()

/** One key from the terminal (raw, not echoed); '' when its input closes. */
function oneKey(): Promise<string> {
  return new Promise(resolve => {
    const stdin = process.stdin
    if (stdin.isTTY) stdin.setRawMode(true)
    stdin.resume()
    const done = (k: string) => {
      stdin.off('data', on)
      stdin.off('end', end)
      if (stdin.isTTY) stdin.setRawMode(false)
      stdin.pause()
      resolve(k)
    }
    const on = (d: Buffer) => done(d.toString())
    const end = () => done('')
    stdin.on('data', on)
    stdin.on('end', end)
  })
}

/** Several sessions run in this folder: which one (a number), or a new one (n). */
async function choose(list: Entry[], now: number): Promise<Entry | 'new' | undefined> {
  const { text, order } = chooseText(list, now, process.stdout.columns || 100, paint(), heads())
  process.stdout.write(text)
  const k = await oneKey()
  if (k === 'n' || k === 'N') return 'new'
  const i = Number(k)
  return Number.isInteger(i) && i >= 1 && i <= order.length ? order[i - 1] : undefined
}

/** The accounts, as the lists head their sessions. */
const heads = () => listAccounts().map(a => ({ name: a.name, ...(a.email ? { email: a.email } : {}), ...(a.plan ? { plan: a.plan } : {}) }))

/** `clued stop <id>`: asks first when Claude is at work or waits on you, then stops it (SIGTERM: it quits as /exit would). */
async function stop(e: Entry): Promise<number> {
  const p = paint()
  const ask = stopQuestion(e, p)
  if (ask) {
    if (!process.stdin.isTTY) {
      say(`${e.title || e.hid} is still at work: run clued stop ${e.hid} in a terminal to confirm.`)
      return 1
    }
    process.stdout.write(ask)
    const k = await oneKey()
    process.stdout.write(`${k === 'y' || k === 'Y' ? 'y' : 'n'}\n`)
    if (k !== 'y' && k !== 'Y') return 1
  }
  try {
    process.kill(e.pid, 'SIGTERM')
  } catch {}
  const until = Date.now() + 10_000
  while (pidAlive(e.pid) && Date.now() < until) await sleep(50)
  process.stdout.write(`Stopped${e.title ? ` “${e.title}”` : ''}.${e.sessionId ? ` ${p.cyan(`clued --resume ${e.sessionId}`)} opens it again.` : ''}\n`)
  return 0
}

/** Starts a holder and attaches to it; one that can't start: exit 76, the app runs in this window. */
async function startHere(args: string[]) {
  let e: Entry
  try {
    // In a systemd scope (holderCommand) when that's wanted; if it can't start there (no user manager), without.
    e = await startHolder(args).catch(err => (holderCommand(['x'])[0] === 'x' ? Promise.reject(err) : startHolder(args, false)))
  } catch (err) {
    say(`clued couldn't keep running in the background (${(err as Error).message}): it runs in this window instead.`)
    process.exit(DIRECT)
  }
  attach(e)
}

const needTerminal = () => {
  if (process.stdin.isTTY && process.stdout.isTTY) return
  say('clued needs a terminal.')
  process.exit(1)
}

async function main(argv: string[]) {
  const dir = runDir()
  let cwd = process.cwd()
  try {
    cwd = realpathSync(cwd)
  } catch {}
  let live: Entry[]
  try {
    ensureDir(dir)
    live = await sweep(dir)
  } catch {
    live = []
  }
  if (argv[0] === 'accounts') {
    const auth = (args: string[], env: NodeJS.ProcessEnv, inherit = false) => {
      const r = spawnSync('claude', ['auth', ...args], { env, encoding: 'utf8', stdio: inherit ? 'inherit' : 'pipe', timeout: inherit ? undefined : 60_000 })
      return { code: r.error ? null : r.status, stdout: r.stdout ?? '' }
    }
    process.exit(accountsCommand(argv.slice(1), live, paint(), { auth, out: s => process.stdout.write(s) }))
  }
  // --account <name>: a session as that account; one clued has no account of: said here, before a holder starts.
  const at = argv.indexOf('--account')
  const acct = at >= 0 ? findAccount(argv[at + 1] ?? '') : undefined
  if (at >= 0 && !acct) {
    say(`clued: no account “${argv[at + 1] ?? ''}”: ${listAccounts().map(a => a.name).join(', ')} (clued accounts add <name> adds one)`)
    process.exit(2)
  }
  // -c: the folder's last session, of that account, or of any.
  const what = plan(argv, live, cwd, () => (acct ? listSessions(cwd, homeOf(acct))[0]?.id : lastSessionAnywhere(cwd)?.id))
  if (what.do === 'error') {
    say(what.message)
    process.exit(2)
  }
  if (what.do === 'ls') {
    const rows: Row[] = [...live.map(e => (isOld(e) ? { ...e, isOld: true } : e)), ...ended(dir).map(e => ({ ...e, ended: true }))]
    if (what.json) process.stdout.write(JSON.stringify(rows.map(({ token, ...r }) => r), null, 2) + '\n')
    else process.stdout.write(lsText(rows, Date.now(), process.stdout.columns || 100, paint(), undefined, heads()))
    return
  }
  if (what.do === 'stop' || what.do === 'attach-id') {
    const e = byId(live, what.id)
    if (e === 'many') {
      say(`More than one session's id starts with ${what.id}: clued ls shows them.`)
      process.exit(1)
    }
    if (!e) {
      say(`No clued session ${what.id} is running (clued ls lists them).`)
      process.exit(1)
    }
    if (what.do === 'stop') process.exit(await stop(e))
    needTerminal()
    return attach(e)
  }
  // No terminal (output piped, say): the app in this process, as it always ran there.
  if (!process.stdin.isTTY || !process.stdout.isTTY) process.exit(DIRECT)
  if (what.do === 'attach') return attach(what.e)
  if (what.do === 'choose') {
    const c = await choose(what.list, Date.now())
    if (!c) return
    if (c !== 'new') return attach(c)
  }
  await startHere(what.do === 'new' ? what.args : [])
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) void main(process.argv.slice(2))
