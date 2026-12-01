// The terminal the app draws in and reads keys from. Run in a window (`clued` with background
// sessions off) it is the process's own: stdin and stdout (TtyTerm). Kept running in the background
// (app/main.ts --serve) it is a window's for as long as one is attached: a Unix socket to `clued` in
// that window (app/attach.ts), which passes the keys in and the frames out (SocketTerm). Either way the
// app sees the same thing: bytes to write, a size, the terminal's environment, keys coming in.

import { createServer } from 'node:net'
import type { Server, Socket } from 'node:net'
import { StringDecoder } from 'node:string_decoder'
import { timingSafeEqual } from 'node:crypto'
import { Decoder, frame, json, sizeOf, T, VERSION, withTerm } from './wire.ts'
import type { Bye, Hello, Size } from './wire.ts'

export type TermHandlers = {
  /** What the terminal sent: keys, the mouse, a paste, answers to the app's questions. */
  data(d: string): void
  /** The window changed size. */
  resize(): void
}

export interface Term {
  /** The environment the app reads this terminal from (wire.ts withTerm). */
  readonly env: Record<string, string | undefined>
  readonly cols: number | undefined
  readonly rows: number | undefined
  /** The app runs in this terminal's own process: a suspend (Ctrl+Z from the shell) stops it. */
  readonly isLocal: boolean
  write(s: string): void
  /** Raw input on, keys and resizes to `h`. */
  open(h: TermHandlers): void
  /** Input off: raw mode off, nothing more is read. */
  close(): void
  /** The terminal given back: `bye.print` for the shell after it. */
  end(bye: Bye): void
}

/** The process's own terminal. */
export class TtyTerm implements Term {
  readonly isLocal = true
  private readonly stdin: NodeJS.ReadStream
  private readonly stdout: NodeJS.WriteStream
  readonly env: Record<string, string | undefined>
  constructor(stdin: NodeJS.ReadStream, stdout: NodeJS.WriteStream, env: Record<string, string | undefined>) {
    this.stdin = stdin
    this.stdout = stdout
    this.env = env
  }

  get cols() {
    return this.stdout.columns
  }
  get rows() {
    return this.stdout.rows
  }
  write(s: string) {
    this.stdout.write(s)
  }
  open(h: TermHandlers) {
    this.stdin.setRawMode(true)
    this.stdin.setEncoding('utf8')
    this.stdin.on('data', (d: string) => h.data(d))
    this.stdout.on('resize', () => h.resize())
  }
  close() {
    if (this.stdin.isTTY) this.stdin.setRawMode(false)
    this.stdin.pause()
  }
  end(bye: Bye) {
    if (bye.print) (bye.reason === 'crashed' ? process.stderr : this.stdout).write(bye.print)
  }
}

/** Stops writing to a window that reads nothing (a suspended client): it is let go instead. */
const MAX_BACKLOG = 64 << 20

/** A window attached through a socket (its client is app/attach.ts). */
export class SocketTerm implements Term {
  readonly isLocal = false
  /** The connection is gone (the window closed, the client was killed, a bye was sent). */
  isGone = false
  private size: Size
  private h: TermHandlers | undefined
  private readonly text = new StringDecoder('utf8')
  /** Asked by the client: leave the window, the session keeps running. */
  onDetach: () => void = () => {}
  /** The window asks the holder to start again on newer code (the same session), if nothing runs. */
  onReload: () => void = () => {}
  /** Asked by the client: stop the session. */
  onStop: (confirm: boolean) => void = () => {}
  /** The connection went, without a bye. */
  onGone: () => void = () => {}

  private readonly socket: Socket
  readonly env: Record<string, string | undefined>

  constructor(socket: Socket, env: Record<string, string | undefined>, size: Size) {
    this.socket = socket
    this.env = env
    this.size = size
  }

  get cols() {
    return this.size.cols
  }
  get rows() {
    return this.size.rows
  }
  write(s: string) {
    if (this.isGone || !s) return
    if (this.socket.writableLength > MAX_BACKLOG) return void this.socket.destroy()
    this.socket.write(frame(T.output, s))
  }
  open(h: TermHandlers) {
    this.h = h
  }
  close() {
    this.h = undefined
  }
  end(bye: Bye) {
    if (this.isGone) return
    this.isGone = true
    this.h = undefined
    this.socket.end(frame(T.bye, bye))
  }

  /** A frame from the client, after its hello. */
  take(type: number, payload: Buffer) {
    if (this.isGone) return
    if (type === T.input) {
      const d = this.text.write(payload)
      if (d) this.h?.data(d)
    } else if (type === T.resize) {
      const s = sizeOf(json(payload))
      if (s && (s.cols !== this.size.cols || s.rows !== this.size.rows)) {
        this.size = s
        this.h?.resize()
      }
    } else if (type === T.detach) this.onDetach()
    else if (type === T.reload) this.onReload()
    else if (type === T.stop) this.onStop(!!json<{ confirm: boolean }>(payload)?.confirm)
  }

  /** The connection closed. */
  gone() {
    if (this.isGone) return
    this.isGone = true
    this.h = undefined
    this.onGone()
  }
}

export type ServeOpts = {
  sock: string
  token: string
  /** The terminal's restore string for a window with this environment, sent in the welcome (see wire.ts Welcome). */
  panic: (env: Record<string, string | undefined>) => string
  /** A window attached (its hello was right). */
  attach: (t: SocketTerm) => void
  /** How long a connection may take to say hello. */
  helloMs?: number
}

const sameToken = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * Listens on `sock` for windows. A connection's first frame must be a hello with the token (from the
 * 0600 .json), within helloMs, else it is closed. Resolves once listening.
 */
export function serve(opts: ServeOpts): Promise<Server> {
  const server = createServer(socket => {
    const dec = new Decoder()
    let term: SocketTerm | undefined
    const timer = setTimeout(() => socket.destroy(), opts.helloMs ?? 5000)
    socket.on('error', () => {})
    socket.on('close', () => {
      clearTimeout(timer)
      term?.gone()
    })
    socket.on('data', chunk => {
      let frames
      try {
        frames = dec.push(chunk)
      } catch {
        return void socket.destroy()
      }
      for (const f of frames) {
        if (term) {
          term.take(f.type, f.payload)
          continue
        }
        const hello = f.type === T.hello ? json<Hello>(f.payload) : undefined
        const size = sizeOf(hello)
        if (!hello || typeof hello.v !== 'number' || hello.v < 1 || typeof hello.token !== 'string' || !sameToken(hello.token, opts.token) || !size) return void socket.destroy()
        clearTimeout(timer)
        const env = hello.env && typeof hello.env === 'object' ? (hello.env as Record<string, unknown>) : {}
        term = new SocketTerm(socket, withTerm(process.env, env), size)
        socket.write(frame(T.welcome, { v: VERSION, panic: opts.panic(term.env) }))
        opts.attach(term)
      }
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    // The socket is made 0600 as it is bound (listen binds before it returns): never readable by
    // others, even for a moment. Only around the bind: what Claude Code writes keeps your umask.
    const umask = process.umask(0o077)
    try {
      server.listen(opts.sock, () => {
        server.off('error', reject)
        resolve(server)
      })
    } finally {
      process.umask(umask)
    }
  })
}
