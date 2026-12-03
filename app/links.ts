// Links in Claude's words: every http(s) URL, and a markdown link's text, is a click target that
// opens in the default browser (feedback.ts's urlOpener: explorer.exe from WSL, `open` on macOS,
// `xdg-open` elsewhere). Where the terminal knows them, the cells also carry an OSC 8 hyperlink, so
// its own link handling (hover, copy link) works too. A URL wrapped over rows is one link on each.

import { spawn } from 'node:child_process'
import { C } from './text.ts'
import type { Span, Style } from './text.ts'
import type { Cmd } from './feedback.ts'

/** A bare URL as written: greedy, its sentence's punctuation taken off by trimUrl. */
export const BARE_URL = /(?<![\w/@.-])https?:\/\/[^\s<>`]+/
/** `<https://…>`: a markdown autolink, drawn without its brackets. */
export const AUTOLINK = /<(https?:\/\/[^\s<>`]+)>/

const count = (s: string, ch: string) => s.split(ch).length - 1
/** Punctuation that ends a sentence (or a quote) rather than the URL before it. */
const TRAILING = /[.,;:!?'"*_~”’»›…،؛؟]$/
const PAIRS: Record<string, string> = { ')': '(', ']': '[', '}': '{' }

/**
 * A URL as written, without what ends its sentence: a full stop, a comma, a closing quote, and a
 * closing bracket that has no opening one in the URL (`(see https://x.io/a_(b))` keeps its own).
 */
export function trimUrl(url: string): string {
  let s = url
  for (;;) {
    const last = s.at(-1) ?? ''
    if (TRAILING.test(last)) s = s.slice(0, -1)
    else if (PAIRS[last] && count(s, PAIRS[last]!) < count(s, last)) s = s.slice(0, -1)
    else return s
  }
}

/** Whether it is a URL a browser opens: http or https, with a host. */
export function isWebUrl(url: string): boolean {
  if (!/^https?:\/\/[^\s/?#]/i.test(url)) return false
  try {
    return !!new URL(url).host
  } catch {
    return false
  }
}

/** The host a link opens, for the status line (`↗ opened github.com`). */
export function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

// ---- Spans -----------------------------------------------------------------------------------

/** Who opens a clicked link: the app sets it once (main.ts); a link drawn before then opens with it too. */
let opener: ((url: string) => void) | undefined
export function onLinkClick(open: ((url: string) => void) | undefined) {
  opener = open
}

/** Shown as a link: blue and underlined, as links in the app are. */
export const LINK: Style = { fg: C.blue, underline: true }

/**
 * A span that opens `url` on a click, underlined in `style` (a markdown link's title is blue, its URL
 * after it gray). `ltr`: a URL stays left to right, whole, inside right-to-left words.
 */
export function linkSpan(text: string, url: string, style: Style = LINK, ltr = true): Span {
  return { text, style: { ...style, underline: true }, ...(ltr ? { ltr: true } : {}), link: url, action: () => opener?.(url) }
}

// ---- OSC 8 -----------------------------------------------------------------------------------

/**
 * Whether the terminal takes OSC 8 hyperlinks: iTerm2, WezTerm, kitty, Ghostty, Windows Terminal,
 * VTE 0.50 and later (GNOME Terminal, Tilix…). Not inside tmux or screen, which may strip them or pass
 * them on to a terminal that draws them as text. CLUED_HYPERLINKS=on or off decides it.
 */
export function hyperlinks(env: Record<string, string | undefined>): boolean {
  const set = env.CLUED_HYPERLINKS?.toLowerCase()
  if (set === 'on' || set === '1') return true
  if (set === 'off' || set === '0') return false
  if (env.TMUX || env.STY || /^(screen|tmux)/.test(env.TERM ?? '')) return false
  if (['iTerm.app', 'WezTerm', 'ghostty'].includes(env.TERM_PROGRAM ?? '')) return true
  if (env.KITTY_WINDOW_ID || env.TERM === 'xterm-kitty' || env.TERM === 'xterm-ghostty' || env.GHOSTTY_RESOURCES_DIR || env.WEZTERM_PANE || env.WT_SESSION) return true
  return Number(env.VTE_VERSION ?? 0) >= 5000
}

/** Longest URL put in an OSC 8 (VTE and others drop longer ones): a longer link is only clickable. */
const MAX_HREF = 2000

/** What goes in the sequence: printable ASCII only (the URL parser escapes the rest), or '' for none. */
export function hrefOf(url: string): string {
  try {
    const h = new URL(url).href
    return h.length <= MAX_HREF && /^[\x21-\x7e]+$/.test(h) ? h : ''
  } catch {
    return ''
  }
}

/** One id per URL: the pieces of a wrapped URL are one link to the terminal (they light up together). */
function idOf(href: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < href.length; i++) h = Math.imul(h ^ href.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(36)
}

/**
 * `text` (already styled) as an OSC 8 hyperlink to `url`. The sequences take no cells: the text's
 * width is the same with or without them. BEL ends each, as the app's other OSC sequences do.
 */
export function osc8(url: string, text: string): string {
  const href = hrefOf(url)
  return href ? `\x1b]8;id=${idOf(href)};${href}\x07${text}\x1b]8;;\x07` : text
}

// ---- Opening ---------------------------------------------------------------------------------

export type Opened = { ok: true } | { ok: false; error: string }

/** How long an opener may run before it is taken as opened (xdg-open can stay with a browser it started). */
const SETTLE_MS = 2000

/**
 * Runs the command that opens a link. Opened: it exited 0, or it is still running after a moment
 * (left to run on). Failed: it isn't installed, or it exited with an error (its first line of stderr
 * says why). explorer.exe exits 1 even when it opened the link: only not starting is a failure there.
 */
export function openUrl(c: Cmd, settleMs = SETTLE_MS): Promise<Opened> {
  return new Promise(done => {
    let settled = false
    const finish = (r: Opened) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      done(r)
    }
    let err = ''
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(c.cmd, c.args, { stdio: ['ignore', 'ignore', 'pipe'], detached: true })
    } catch (e: any) {
      return done({ ok: false, error: String(e?.message ?? e) })
    }
    const timer = setTimeout(() => {
      child.stderr?.destroy()
      child.unref()
      finish({ ok: true })
    }, settleMs)
    child.stderr!.on('data', d => (err += d))
    child.on('error', (e: NodeJS.ErrnoException) => finish({ ok: false, error: e.code === 'ENOENT' ? `${c.cmd} isn't installed` : e.message }))
    child.on('close', code => {
      if (code === 0 || /(^|\/)explorer\.exe$/.test(c.cmd)) return finish({ ok: true })
      finish({ ok: false, error: err.trim().split('\n')[0] || `${c.cmd} exited with ${code}` })
    })
  })
}
