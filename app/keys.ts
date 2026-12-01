// Keys that tell more: the kitty keyboard protocol (sw.kovidgoyal.net/kitty/keyboard-protocol).
//
// iTerm2 (with Option left as "Normal", its default) sends a plain DEL for ⌥⌫, the same byte as ⌫,
// so the app can't tell them apart. Asked for the protocol's first level ("disambiguate", CSI > 1 u),
// it sends ⌥⌫ as CSI 127;3u, while ⌥ and a letter still type the character macOS makes of them (∫ for
// ⌥b). kitty, WezTerm, Ghostty, foot, Alacritty and Windows Terminal 1.25+ do the same.
//
// The terminal is asked first (CSI ? u, which only a terminal that has the protocol answers, then the
// device attributes, CSI c, which every terminal answers, in order): the protocol goes on only when the
// first answer comes. Nothing waits for it: keys typed before it go on as they always did. The app
// turns it off whenever it gives the terminal back (leave, a suspend, any exit), and on again after a
// suspend. tmux answers for itself: one that doesn't have the protocol (none do yet) never says so,
// and it stays off there.
//
// Once on, some keys come as CSI u (Esc as CSI 27u, Ctrl+C as CSI 99;5u): normalizeKey turns each back
// into the bytes the app has always read, so nothing past the input reads a new key, except the ones
// the app was waiting for (Alt+Backspace, Ctrl+Backspace, Shift+Enter).
//
// CLUED_KEYS=legacy never asks (a terminal that misbehaves with it); CLUED_KEYS=kitty turns it on
// without asking (a terminal that has it but whose answer doesn't get through).

/** Asks whether the terminal has the protocol, then for its device attributes (the sentinel). */
export const QUERY = '\x1b[?u\x1b[c'
/** Turns on "disambiguate escape codes" (flag 1), on the terminal's stack. */
export const PUSH = '\x1b[>1u'
/** Takes it off the stack: the terminal is as it was before. */
export const POP = '\x1b[<u'
/** How long to wait for an answer before taking it as no. Every terminal answers CSI c long before. */
export const ASK_MS = 2000

export type KeysMode = 'auto' | 'legacy' | 'kitty'

/** CLUED_KEYS: legacy (or off) never asks, kitty (or on) doesn't ask; anything else asks. */
export function keysMode(env: Record<string, string | undefined>): KeysMode {
  const v = env.CLUED_KEYS?.trim().toLowerCase()
  if (v === 'legacy' || v === 'off') return 'legacy'
  if (v === 'kitty' || v === 'on') return 'kitty'
  return 'auto'
}

/** What the protocol needs of the process: its signals (suspend and resume, exit) and stopping itself. */
export type Proc = {
  on(event: 'SIGTSTP' | 'SIGCONT' | 'exit', f: () => void): unknown
  off(event: 'SIGTSTP' | 'SIGCONT' | 'exit', f: () => void): unknown
  kill(pid: number, signal: 'SIGSTOP'): unknown
  pid: number
}

export type KeysOpts = {
  write: (s: string) => void
  mode?: KeysMode
  proc?: Proc
  askMs?: number
}

/**
 * The protocol's state: idle (not asked yet), asking, on (pushed), off (no, or given back), or
 * stopped (pushed, popped for a suspend, pushed again on resume).
 */
export class KeyProtocol {
  state: 'idle' | 'asking' | 'on' | 'off' | 'stopped' = 'idle'
  private readonly write: (s: string) => void
  private readonly mode: KeysMode
  private readonly proc: Proc | undefined
  private readonly askMs: number
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(opts: KeysOpts) {
    this.write = opts.write
    this.mode = opts.mode ?? 'auto'
    this.proc = opts.proc
    this.askMs = opts.askMs ?? ASK_MS
  }

  /** Asks the terminal (or, with CLUED_KEYS=kitty, turns it on; with legacy, does nothing). */
  start() {
    if (this.state !== 'idle') return
    if (this.mode === 'legacy') {
      this.state = 'off'
      return
    }
    if (this.mode === 'kitty') return this.push()
    this.state = 'asking'
    this.write(QUERY)
    this.timer = setTimeout(() => {
      if (this.state === 'asking') this.state = 'off'
    }, this.askMs)
    this.timer.unref?.()
  }

  /** Whether a device-attributes answer to the app's question is still to come. */
  get isAsking() {
    return this.state === 'asking'
  }

  /** Whether the terminal now sends keys with the protocol. */
  get isOn() {
    return this.state === 'on'
  }

  /**
   * Reads a terminal's answer at the start of input. Its answer to CSI ? u: skipped (returns its
   * length), and the protocol goes on. Device attributes first (no answer to CSI ? u): it stays off;
   * returns 0, as the images (inline-images.ts) read that answer too.
   */
  reply(s: string): number {
    if (!s.startsWith('\x1b[?')) return 0
    const m = s.match(/^\x1b\[\?\d*u/)
    if (m) {
      if (this.state === 'asking') {
        this.stopTimer()
        this.push()
      }
      return m[0].length
    }
    if (this.state === 'asking' && /^\x1b\[\?[\d;]*c/.test(s)) {
      this.stopTimer()
      this.state = 'off'
    }
    return 0
  }

  /** What turns the protocol off as the app gives the terminal back ('' when it isn't on); after it, off for good. */
  leave(): string {
    this.stopTimer()
    const was = this.state
    this.state = 'off'
    this.unhook()
    return was === 'on' ? POP : ''
  }

  private push() {
    this.state = 'on'
    this.write(PUSH)
    this.proc?.on('SIGTSTP', this.onStop)
    this.proc?.on('SIGCONT', this.onCont)
    this.proc?.on('exit', this.onExit)
  }

  private unhook() {
    this.proc?.off('SIGTSTP', this.onStop)
    this.proc?.off('SIGCONT', this.onCont)
    this.proc?.off('exit', this.onExit)
  }

  private stopTimer() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
  }

  /** Suspended (kill -TSTP): the shell gets its keys back as they were, then the app stops. */
  private onStop = () => {
    if (this.state === 'on') {
      this.write(POP)
      this.state = 'stopped'
    }
    this.proc?.kill(this.proc.pid, 'SIGSTOP')
  }

  /** Resumed: the protocol on again. */
  private onCont = () => {
    if (this.state !== 'stopped') return
    this.state = 'on'
    this.write(PUSH)
  }

  /** An exit that didn't go through leave: never leave the terminal sending keys the shell can't read. */
  private onExit = () => {
    if (this.state === 'on') this.write(POP)
    this.state = 'off'
  }
}

// ---- Keys back to the bytes the app reads -------------------------------------------

const SHIFT = 1
const ALT = 2
const CTRL = 4
/** Super, Hyper, Meta: no legacy byte has them. */
const OTHER = 8 | 16 | 32
/** Caps Lock and Num Lock: they change no key the app reads. */
const LOCKS = 64 | 128

/** A key with Shift on a US keyboard (the protocol's first level says only which key, not what it types). */
const SHIFTED: Record<string, string> = Object.fromEntries([...'`1234567890-=[]\\;\',./'].map((c, i) => [c, '~!@#$%^&*()_+{}|:"<>?'[i]!]))

/** Ctrl and a key, as a terminal without the protocol sends it (xterm's table). */
function ctrlChar(ch: string): string | undefined {
  const c = ch.toLowerCase()
  if (c >= 'a' && c <= 'z') return String.fromCharCode(c.charCodeAt(0) - 96)
  const table: Record<string, number> = { '@': 0, ' ': 0, '2': 0, '[': 27, '3': 27, '\\': 28, '4': 28, ']': 29, '5': 29, '^': 30, '6': 30, '~': 30, '_': 31, '7': 31, '/': 31, '-': 31, '8': 127, '?': 127 }
  return ch in table ? String.fromCharCode(table[ch]!) : undefined
}

/** CSI with a number and a final, its modifiers as a terminal without the protocol sends them (none: no parameter). */
const csi = (num: string, final: string, mods: number) =>
  mods ? `\x1b[${num || '1'};${mods + 1}${final}` : `\x1b[${final === '~' ? num : ''}${final}`

/** The keypad's own key numbers (57399–57427): what the same key sends off the keypad. */
const KEYPAD: Record<number, string | [string, string]> = {
  57399: '0', 57400: '1', 57401: '2', 57402: '3', 57403: '4', 57404: '5', 57405: '6', 57406: '7', 57407: '8', 57408: '9',
  57409: '.', 57410: '/', 57411: '*', 57412: '-', 57413: '+', 57414: '\r', 57415: '=', 57416: ',',
  57417: ['', 'D'], 57418: ['', 'C'], 57419: ['', 'A'], 57420: ['', 'B'], 57421: ['5', '~'], 57422: ['6', '~'],
  57423: ['', 'H'], 57424: ['', 'F'], 57425: ['2', '~'], 57426: ['3', '~'], 57427: ['', 'E'],
}

/** A key by its code point and modifiers (Shift 1, Alt 2, Ctrl 4), as the legacy bytes. */
function legacy(code: number, mods: number): string {
  const alt = mods & ALT ? '\x1b' : ''
  switch (code) {
    case 27:
      return alt + '\x1b'
    case 13:
      return mods === SHIFT ? SHIFT_ENTER : alt + '\r'
    case 9:
      return mods & SHIFT ? '\x1b[Z' : alt + '\t'
    case 127:
    case 8:
      // The keys the app reads apart: Ctrl+Backspace and Alt+Backspace delete a word.
      return mods & CTRL ? '\x1b[127;5u' : mods & ALT ? '\x1b[127;3u' : '\x7f'
  }
  const pad = KEYPAD[code]
  if (pad !== undefined) {
    if (Array.isArray(pad)) return csi(pad[0], pad[1], mods)
    return legacy(pad.charCodeAt(0), mods)
  }
  // The protocol's other private keys (F13 and on, media keys, the modifiers alone): nothing the app reads.
  if (code >= 0xe000 && code <= 0xf8ff) return ''
  let ch = String.fromCodePoint(code)
  if (mods & SHIFT) ch = SHIFTED[ch] ?? ch.toUpperCase()
  if (mods & CTRL) ch = ctrlChar(ch) ?? ch
  return alt + ch
}

/**
 * Shift+Enter, kept apart from Enter: a new line where you type (main.ts). Only a terminal that tells
 * it apart sends it: with the protocol on (CSI 13;2u), or with xterm's modifyOtherKeys (CSI 27;2;13~,
 * tmux with extended-keys). Every other terminal sends Shift+Enter as Enter, a plain CR.
 */
export const SHIFT_ENTER = '\x1b[13;2u'

/** Esc and an arrow, Home, End or Delete: Alt and that key (only these: Esc then a paste or a click stays two). */
const ESC_CSI = /^\x1b\x1b\[(?:([ABCDHF])|(3)~)$/

/**
 * A key sequence as the app reads it: a kitty CSI u key back to the bytes a terminal without the
 * protocol sends (Ctrl+C CSI 99;5u is ^C, Esc CSI 27u is Esc, Shift+Tab CSI 9;2u is CSI Z), the keys
 * the app reads apart kept (Alt+Backspace CSI 127;3u, Ctrl+Backspace CSI 127;5u, Shift+Enter CSI
 * 13;2u). xterm's modifyOtherKeys form of a key (CSI 27;2;13~ for Shift+Enter) as its CSI u. A key's release,
 * and a key with Super, Hyper or Meta, is '' (no key). A CSI key with Caps Lock or Num Lock in its
 * modifiers (CSI 1;65A) without them, and Alt and a CSI key as Esc and it (ESC CSI D, from Terminal.app
 * with Option as Meta) as CSI 1;3D. Anything else as it is.
 */
export function normalizeKey(seq: string): string {
  let m = seq.match(/^\x1b\[(\d+)(?::[\d:]*)?(?:;(\d*)(?::(\d+))?)?(?:;[\d:]*)?u$/)
  if (m) {
    if (m[3] === '3') return ''
    const mods = (Number(m[2] || 1) - 1) & ~LOCKS
    if (mods & OTHER) return ''
    return legacy(Number(m[1]), mods)
  }
  m = seq.match(/^\x1b\[27;(\d+);(\d+)~$/)
  if (m) {
    const mods = (Number(m[1]) - 1) & ~LOCKS
    return mods & OTHER ? '' : legacy(Number(m[2]), mods)
  }
  m = seq.match(/^\x1b\[(\d*);(\d+)(?::(\d+))?([A-Z~])$/)
  if (m) {
    if (m[3] === '3') return ''
    const mods = (Number(m[2]) - 1) & ~LOCKS
    return csi(m[1]!, m[4]!, mods)
  }
  m = seq.match(ESC_CSI)
  if (m) return m[1] ? csi('', m[1], ALT) : csi('3', '~', ALT)
  return seq
}
