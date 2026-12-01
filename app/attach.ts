#!/usr/bin/env node
// `clued` in a window, with sessions that keep running in the background: this is the window's side.
// The app itself runs in a holder (app/main.ts --serve <hid>), a process of its own with no terminal,
// started here and left running; this connects the window to it through its socket (app/term.ts,
// app/wire.ts): the keys go in, the frames come out. Closing the window, or the session's /detach,
// leaves it running; `clued attach <hid>` (or `clued` again) brings it back into a window.
//
//   node app/attach.ts [claude flags]   a new session, in a new holder, in this window
//   node app/attach.ts attach <hid>     this window takes holder <hid>
//
// Exit 76: no holder could be started here; bin/clued then runs the app in this window as it always did.

import { spawn } from 'node:child_process'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureDir, HID, isLive, logPath, newHid, readEntry, runDir } from './run-dir.ts'
import type { Entry } from './run-dir.ts'
import { Decoder, frame, json, T, termKeys, VERSION } from './wire.ts'
import type { Bye, Welcome } from './wire.ts'

const MAIN = join(dirname(fileURLToPath(import.meta.url)), 'main.ts')
/** The exit status that tells bin/clued to run the app in this window instead. */
export const DIRECT = 76
/** How long a new holder may take to listen. */
const START_MS = Number(process.env.CLUED_START_MS) || 20_000

const say = (s: string) => process.stderr.write(s.endsWith('\n') ? s : `${s}\n`)

/**
 * Starts a holder for a new session (claude flags `args`) in this folder; its entry once it listens.
 * It is its own session leader (setsid: no terminal, no hangup when this window closes), its output in
 * its log. It says "ready" on fd 3 once its socket listens.
 */
export function startHolder(args: string[]): Promise<Entry> {
  const dir = runDir()
  ensureDir(dir)
  const hid = newHid()
  const log = openSync(logPath(dir, hid), 'w', 0o600)
  const child = spawn(process.execPath, ['--no-warnings', MAIN, '--serve', hid, ...args], { cwd: process.cwd(), env: process.env, detached: true, stdio: ['ignore', log, log, 'pipe'] })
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

/**
 * Attaches this window to the holder: raw mode, keys in, frames out, until the holder says bye (the
 * session stopped, or left this window) or the window goes (a hangup, its input closed). Never returns.
 */
export function attach(e: Entry): void {
  const stdin = process.stdin
  const stdout = process.stdout
  const sock = connect(e.sock)
  const dec = new Decoder()
  let panic = ''
  let isDone = false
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
  stdin.setRawMode(true)
  stdin.on('data', (d: Buffer) => sock.write(frame(T.input, d)))
  stdin.on('end', vanish)
  stdin.on('error', vanish)
  stdout.on('error', vanish)
  stdout.on('resize', () => sock.write(frame(T.resize, { cols: stdout.columns, rows: stdout.rows })))
  // The window closed (or the SSH connection went): the holder notices the socket close and keeps running.
  process.on('SIGHUP', vanish)
  // `kill` on this client: the window is left as it was, the session keeps running.
  process.on('SIGTERM', () => {
    sock.write(frame(T.detach))
    // No bye in time: the terminal as it was, all the same.
    setTimeout(() => {
      stdout.write(panic)
      finish({ reason: 'detached' })
    }, 2000).unref()
  })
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
      else if (f.type === T.welcome) panic = json<Welcome>(f.payload)?.panic ?? ''
      else if (f.type === T.bye) return finish({ reason: 'stopped', ...json<Bye>(f.payload) })
    }
  })
  sock.on('error', () => {})
  sock.on('close', () => {
    if (isDone) return
    // No bye: the holder is gone (killed, or it couldn't say so). The terminal as it was, and why.
    stdout.write(panic)
    finish({ reason: 'crashed', print: `clued's background session ${e.hid} went without a word. Its log: ${logPath(runDir(), e.hid)}\n` })
  })
}

async function main(argv: string[]) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    say('clued needs a terminal.')
    process.exit(1)
  }
  if (argv[0] === 'attach') {
    const hid = argv[1] ?? ''
    const e = HID.test(hid) ? readEntry(runDir(), hid) : undefined
    if (!e || !(await isLive(e))) {
      say(`No clued ${hid || '(no id given)'} is running.`)
      process.exit(1)
    }
    return attach(e)
  }
  let e: Entry
  try {
    e = await startHolder(argv)
  } catch (err) {
    say(`clued couldn't keep running in the background (${(err as Error).message}): it runs in this window instead.`)
    process.exit(DIRECT)
  }
  attach(e)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) void main(process.argv.slice(2))
