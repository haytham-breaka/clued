import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { connect } from 'node:net'
import type { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve, TtyTerm } from '../../app/term.ts'
import type { SocketTerm } from '../../app/term.ts'
import { Decoder, frame, json, T } from '../../app/wire.ts'
import type { Frame } from '../../app/wire.ts'

const temp = () => realpathSync(mkdtempSync(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'clued-term-')))
const TOKEN = 'a'.repeat(64)

/** A client: what it sent, the frames it got, whether it was closed. */
function client(sock: string) {
  const c: Socket = connect(sock)
  const dec = new Decoder()
  const got: Frame[] = []
  let closed = false
  c.on('data', d => got.push(...dec.push(d)))
  c.on('close', () => (closed = true))
  c.on('error', () => {})
  const until = async (f: () => boolean) => {
    for (let i = 0; i < 200 && !f(); i++) await new Promise(r => setTimeout(r, 10))
    assert.ok(f(), 'timed out')
  }
  return { c, got, until, closed: () => closed, send: (type: number, payload?: object | string | Uint8Array) => c.write(frame(type, payload)) }
}

test('serve: a hello with the token attaches a window as a terminal; its frames are its keys, size and asks', async () => {
  const t = temp()
  const sock = join(t, 's.sock')
  const terms: SocketTerm[] = []
  const server = await serve({ sock, token: TOKEN, panic: env => `panic:${env.TERM}`, attach: term => terms.push(term) })
  try {
    assert.equal(statSync(sock).mode & 0o077, 0, 'the socket is yours alone')
    const k = client(sock)
    // The hello and the first keys in one write, an é cut between two frames.
    k.c.write(Buffer.concat([frame(T.hello, { v: 1, token: TOKEN, env: { TERM: 'xterm-kitty', HOME: '/tmp/x' }, cols: 90, rows: 30 }), frame(T.input, Buffer.from([0x61, 0xc3])), frame(T.input, Buffer.from([0xa9]))]))
    await k.until(() => terms.length === 1)
    const term = terms[0]!
    assert.equal(term.env.TERM, 'xterm-kitty')
    assert.notEqual(term.env.HOME, '/tmp/x')
    assert.equal(term.cols, 90)
    assert.equal(term.rows, 30)
    assert.equal(term.isLocal, false)
    const keys: string[] = []
    let resizes = 0
    // Keys that come before the app opens the terminal go nowhere (the app opens it as it attaches, before any).
    term.open({ data: d => keys.push(d), resize: () => resizes++ })
    k.send(T.input, 'b')
    await k.until(() => keys.join('') === 'b')
    k.send(T.resize, { cols: 100, rows: 40 })
    k.send(T.resize, { cols: 100, rows: 40 })
    k.send(T.resize, { cols: -1, rows: 40 })
    await k.until(() => resizes === 1)
    assert.equal(term.cols, 100)
    let detached = 0
    let stopped: boolean | undefined
    term.onDetach = () => detached++
    term.onStop = c => (stopped = c)
    k.send(T.detach)
    k.send(T.stop, { confirm: true })
    await k.until(() => detached === 1 && stopped === true)
    // The welcome came first, with the restore string for its terminal; then what the app draws.
    term.write('frame')
    term.write('')
    await k.until(() => k.got.length === 2)
    assert.equal(k.got[0]!.type, T.welcome)
    assert.deepEqual(json(k.got[0]!.payload), { v: 1, panic: 'panic:xterm-kitty' })
    assert.equal(k.got[1]!.payload.toString(), 'frame')
    // Closed: nothing more is read; the bye goes, then the connection closes.
    term.close()
    k.send(T.input, 'lost')
    term.end({ reason: 'detached', print: 'bye\n' })
    term.write('after')
    term.end({ reason: 'stopped' })
    await k.until(k.closed)
    assert.deepEqual(json(k.got.at(-1)!.payload), { reason: 'detached', print: 'bye\n' })
    assert.equal(k.got.length, 3)
    assert.deepEqual(keys, ['b'])
  } finally {
    server.close()
    rmSync(t, { recursive: true, force: true })
  }
})

test('serve: no token, a wrong one, no hello in time, or a frame too big: closed, nothing said', async () => {
  const t = temp()
  const sock = join(t, 's.sock')
  let attached = 0
  const server = await serve({ sock, token: TOKEN, panic: () => '', attach: () => attached++, helloMs: 100 })
  try {
    for (const send of [
      (k: ReturnType<typeof client>) => k.send(T.hello, { v: 1, token: 'b'.repeat(64), env: {}, cols: 80, rows: 24 }),
      (k: ReturnType<typeof client>) => k.send(T.hello, { v: 1, env: {}, cols: 80, rows: 24 }),
      (k: ReturnType<typeof client>) => k.send(T.hello, { v: 1, token: TOKEN, env: {}, cols: 0, rows: 24 }),
      (k: ReturnType<typeof client>) => k.send(T.input, 'x'),
      (k: ReturnType<typeof client>) => k.c.write(Buffer.from([T.hello, 0xff, 0xff, 0xff, 0xff])),
      () => {},
    ]) {
      const k = client(sock)
      await new Promise(r => k.c.on('connect', r))
      send(k)
      await k.until(k.closed)
      assert.equal(k.got.length, 0)
    }
    assert.equal(attached, 0)
  } finally {
    server.close()
    rmSync(t, { recursive: true, force: true })
  }
})

test('serve: a window that goes without a bye is told to the app once', async () => {
  const t = temp()
  const sock = join(t, 's.sock')
  const terms: SocketTerm[] = []
  const server = await serve({ sock, token: TOKEN, panic: () => '', attach: term => terms.push(term) })
  try {
    const k = client(sock)
    k.send(T.hello, { v: 1, token: TOKEN, cols: 80, rows: 24 })
    await k.until(() => terms.length === 1)
    let gone = 0
    terms[0]!.onGone = () => gone++
    k.c.destroy()
    await k.until(() => gone === 1)
    terms[0]!.gone()
    terms[0]!.write('nobody')
    assert.equal(gone, 1)
    assert.equal(terms[0]!.isGone, true)
    // Its frames after that: none read.
    terms[0]!.take(T.detach, Buffer.alloc(0))
  } finally {
    server.close()
    rmSync(t, { recursive: true, force: true })
  }
})

test('serve: refuses a socket path that is taken', async () => {
  const t = temp()
  const sock = join(t, 's.sock')
  const a = await serve({ sock, token: TOKEN, panic: () => '', attach: () => {} })
  try {
    await assert.rejects(serve({ sock, token: TOKEN, panic: () => '', attach: () => {} }), /EADDRINUSE/)
  } finally {
    a.close()
    rmSync(t, { recursive: true, force: true })
  }
})

test('TtyTerm: the process terminal, raw while open, its last line to stdout (or stderr for an error)', () => {
  const calls: string[] = []
  const stdin = Object.assign(new EventEmitter(), {
    isTTY: true,
    setRawMode: (on: boolean) => calls.push(`raw ${on}`),
    setEncoding: (e: string) => calls.push(`enc ${e}`),
    pause: () => calls.push('pause'),
  })
  const stdout = Object.assign(new EventEmitter(), { columns: 77, rows: 22, write: (s: string) => calls.push(`out ${s}`) })
  const term = new TtyTerm(stdin as never, stdout as never, { TERM: 'xterm' })
  assert.equal(term.cols, 77)
  assert.equal(term.rows, 22)
  assert.equal(term.isLocal, true)
  const keys: string[] = []
  let resizes = 0
  term.open({ data: d => keys.push(d), resize: () => resizes++ })
  stdin.emit('data', 'k')
  stdout.emit('resize')
  term.write('x')
  term.close()
  term.end({ reason: 'stopped', print: 'resume\n' })
  term.end({ reason: 'stopped' })
  assert.deepEqual(keys, ['k'])
  assert.equal(resizes, 1)
  assert.deepEqual(calls, ['raw true', 'enc utf8', 'out x', 'raw false', 'pause', 'out resume\n'])
  const err: string[] = []
  const write = process.stderr.write
  process.stderr.write = ((s: string) => (err.push(s), true)) as never
  try {
    term.end({ reason: 'crashed', print: 'oops\n' })
  } finally {
    process.stderr.write = write
  }
  assert.deepEqual(err, ['oops\n'])
})
