// The wire between `clued` in a window (app/attach.ts, the client) and the clued that keeps running in
// the background (app/main.ts --serve, the holder): frames over a Unix socket. Pure: no I/O here.
//
// A frame is its type (one byte), its payload's length (four bytes, big-endian), then the payload:
// raw bytes for what the terminal sends and what the app draws, JSON for the rest.
//
// Version 1 is frozen: a later version only adds fields (a reader ignores the ones it doesn't know),
// and adds types (a reader skips a type it doesn't know).

export const VERSION = 1

/** Frame types. Client to holder below 16, holder to client from 16. */
export const T = {
  /** {v, token, env, cols, rows}: the first frame a client sends. */
  hello: 1,
  /** Bytes the terminal sent: keys, the mouse, a paste, answers to the app's questions. */
  input: 2,
  /** {cols, rows}: the window changed size. */
  resize: 3,
  /** Leave this window; the session keeps running in the background. */
  detach: 4,
  /** {confirm}: stop the session. */
  stop: 5,
  /** Asks for the holder's state. */
  state: 6,
  /** Asks the holder to start again on newer code (the same session). */
  reload: 7,
  /** What the app draws: bytes for the terminal. */
  output: 16,
  /** {v, panic}: the hello was taken. */
  welcome: 17,
  /** {reason, print, code}: the holder is done with this window. */
  bye: 18,
  /** {…}: the answer to `state`. */
  stateReply: 19,
} as const

export type Frame = { type: number; payload: Buffer }

export type Hello = { v: number; token: string; env: Record<string, string>; cols: number; rows: number }
/** `panic`: what the client writes to give the terminal back if the connection drops without a bye. */
export type Welcome = { v: number; panic: string }
export type ByeReason = 'detached' | 'stopped' | 'taken' | 'crashed' | 'reload' | 'switch'
/**
 * `print`: a line for the shell once the terminal is given back; `code`: the client's exit status.
 * `to` (switch): the holder the window attaches to next (the all-sessions screen's Enter).
 */
export type Bye = { reason: ByeReason; print?: string; code?: number; to?: string }
export type Size = { cols: number; rows: number }

/** The most one frame may carry: a frame of a long chat is about 13 KB, a paste or an image more. */
export const MAX_FRAME = 64 << 20

/** A frame: `payload` as bytes, text, or an object sent as JSON. */
export function frame(type: number, payload: Uint8Array | string | object = ''): Buffer {
  const body = payload instanceof Uint8Array ? Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength) : Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf8')
  const head = Buffer.alloc(5)
  head[0] = type
  head.writeUInt32BE(body.length, 1)
  return Buffer.concat([head, body])
}

/** Reads frames out of a stream of chunks, however they are cut. */
export class Decoder {
  private buf = Buffer.alloc(0)

  /** The frames complete with this chunk; throws on a frame bigger than MAX_FRAME (a bad peer). */
  push(chunk: Uint8Array): Frame[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk)
    const frames: Frame[] = []
    while (this.buf.length >= 5) {
      const len = this.buf.readUInt32BE(1)
      if (len > MAX_FRAME) throw new Error(`frame of ${len} bytes`)
      if (this.buf.length < 5 + len) break
      frames.push({ type: this.buf[0]!, payload: this.buf.subarray(5, 5 + len) })
      this.buf = this.buf.subarray(5 + len)
    }
    return frames
  }
}

/** A JSON payload as an object; undefined when it isn't one. */
export function json<V extends object>(payload: Uint8Array): Partial<V> | undefined {
  try {
    const v = JSON.parse(Buffer.from(payload).toString('utf8'))
    return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined
  } catch {
    return undefined
  }
}

/** A window size from a payload, kept to sane bounds; undefined when it isn't one. */
export function sizeOf(v: { cols?: unknown; rows?: unknown } | undefined): Size | undefined {
  const ok = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 10_000
  return v && ok(v.cols) && ok(v.rows) ? { cols: v.cols as number, rows: v.rows as number } : undefined
}

/**
 * What the app learns of a terminal from its environment: the client sends these, and only these,
 * in its hello. The holder's own environment stays as it was for Claude Code and what it runs.
 */
export const TERM_KEYS = [
  'TERM',
  'COLORTERM',
  'TERM_PROGRAM',
  'TERM_PROGRAM_VERSION',
  'LC_TERMINAL',
  'LC_TERMINAL_VERSION',
  'WT_SESSION',
  'KITTY_WINDOW_ID',
  'GHOSTTY_RESOURCES_DIR',
  'WEZTERM_PANE',
  'KONSOLE_VERSION',
  'VTE_VERSION',
  'MLTERM',
  'TMUX',
  'STY',
  'SSH_CONNECTION',
  'SSH_TTY',
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'WSL_INTEROP',
  'CLUED_BIDI',
  'CLUED_ARABIC',
  'CLUED_KEYS',
  'CLUED_IMAGES',
  'CLUED_IMAGE_CELL',
  'CLUED_CLIPBOARD',
  'CLUED_HYPERLINKS',
] as const

/** The terminal's keys of an environment (those set), as a hello carries them. */
export function termKeys(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of TERM_KEYS) if (typeof env[k] === 'string') out[k] = env[k]!
  return out
}

/**
 * The environment the app reads a terminal from: the holder's own, with every terminal key replaced
 * by the client's (one the client doesn't have is gone). Anything else in a hello is ignored.
 */
export function withTerm(own: Record<string, string | undefined>, client: Record<string, unknown>): Record<string, string | undefined> {
  const env = { ...own }
  for (const k of TERM_KEYS) {
    const v = client[k]
    if (typeof v === 'string') env[k] = v
    else delete env[k]
  }
  return env
}
