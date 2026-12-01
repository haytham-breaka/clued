// /feedback (also /bug, /report and /issue, and `clued feedback` or `clued bug` in the shell): a bug
// report or an idea for clued, written in clued, that becomes a new issue on GitHub only once you
// submit it there yourself. clued never posts anything: after a preview of exactly what goes, it
// opens GitHub's new-issue page with the title and body filled in, and you check it and press
// Submit. The repository is public, so so is the issue.
//
// What goes in: the title and description you type, and (unless you switch them off) diagnostics that
// are safe to show anyone: versions, the OS and terminal, clued's own settings, the window's size,
// /setup's statuses. Never the conversation, file contents, session ids, tokens, other environment
// values, your name or your home folder: $HOME is ~, user names in paths are <user>, emails <email>.
// The repo's own privacy patterns (scripts/check-private.sh, the commit hook) are run over what you
// typed; what they flag is highlighted, and nothing opens until you edit it out.
//
// Images: GitHub takes them only by a drop or a paste on its page (no URL parameter, no API for an
// issue's attachments), and they would be public anywhere else, so they are copied to one folder
// (~/.clued/bug/<time>/, cleaned after 7 days by retention.ts), that folder is opened with them
// selected, and on macOS and Linux the first is put on the clipboard, to drag or paste in.

import { execFile, spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Ran } from './notify.ts'
import { C, clip, wrap } from './text.ts'
import type { Hint, Line, Span, Style } from './text.ts'

export const REPO = 'haytham-breaka/clued'
export const NEW_ISSUE = `https://github.com/${REPO}/issues/new`
export const PUBLIC_NOTE = `This will open a PUBLIC issue on github.com/${REPO}. Check it for anything private before you submit.`
export const DRAG_NOTE = 'Drag the images from the folder that just opened into the issue\'s text box on GitHub (or paste with Cmd+V on Mac). GitHub uploads them when you do.'
export const IMAGES_WARN = 'Images aren\'t checked or blurred: they can show private things too (names, paths, other windows). Look at each before you drag it in.'
export const SCREENSHOTS = '**Screenshots:** (drag them here)'
export const CUT_NOTE = '_(The description was cut here to fit in a link: paste the rest in.)_'
/**
 * The longest new-issue link: GitHub answers 414 a little past 8 KB, and Windows hands a program at
 * most 32 K characters of command line. The description is cut to fit.
 */
export const MAX_URL = 8000
/** Pasted images and diagrams the folder copies may be: kept for 7 days (retention.ts). */
export const BUG_DIR = '.clued/bug'

/** clued's own folder (this file's parent's). */
export const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

// ---- Privacy: the repo's own patterns -----------------------------------------------------

export type Patterns = { email: RegExp; safe: RegExp; secrets: RegExp; home: RegExp }

/** The same patterns as scripts/check-private.sh, for when it can't be read (and checked against it in the tests). */
export const BUILT_IN = {
  email: '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}',
  safe: 'users\\.noreply\\.github\\.com|noreply@anthropic\\.com|@example\\.(com|org)|@[a-z.]*\\.example',
  secrets: 'sk-ant-[A-Za-z0-9_-]{10,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[abpr]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----',
  home: '/(home|Users)/[a-z][a-z0-9_-]+/|C:\\\\\\\\Users\\\\\\\\[A-Za-z]',
}

/** The patterns' sources, as scripts/check-private.sh writes them (`name='…'`); missing ones from BUILT_IN. */
export function patternSources(script: string | undefined): typeof BUILT_IN {
  const out = { ...BUILT_IN }
  for (const name of Object.keys(out) as (keyof typeof BUILT_IN)[]) {
    const m = new RegExp(`^${name}='([^']*)'$`, 'm').exec(script ?? '')
    if (m) out[name] = m[1]!
  }
  return out
}

/** The patterns, read from the repo's privacy check. */
export function loadPatterns(script = join(APP_DIR, 'scripts', 'check-private.sh')): Patterns {
  let text: string | undefined
  try {
    text = readFileSync(script, 'utf8')
  } catch {}
  const s = patternSources(text)
  return { email: new RegExp(s.email, 'g'), safe: new RegExp(s.safe), secrets: new RegExp(s.secrets, 'g'), home: new RegExp(s.home, 'g') }
}

export type Flag = { at: number; end: number; what: string }

/** Windows paths with a user's folder, written with one backslash (the hook's own pattern is for JSON's two). */
const WIN_HOME = /[A-Za-z]:\\Users\\[A-Za-z][^\\\s]*/g

/**
 * What in `text` the privacy check would stop: emails (not the safe kinds), tokens and keys, home-folder
 * paths, and `literal` strings (your git email, your home folder). Sorted, none overlapping.
 */
export function findPrivate(text: string, p: Patterns, literal: string[] = []): Flag[] {
  const found: Flag[] = []
  const all = (re: RegExp, what: string, keep: (m: string) => boolean = () => true) => {
    for (const m of text.matchAll(new RegExp(re.source, 'g'))) if (m[0] && keep(m[0])) found.push({ at: m.index!, end: m.index! + m[0].length, what })
  }
  all(p.email, 'an email address', m => !p.safe.test(m))
  all(p.secrets, 'a token or key')
  all(p.home, 'a home-folder path')
  all(WIN_HOME, 'a home-folder path')
  for (const l of literal) {
    if (!l || l.length < 3) continue
    for (let i = text.indexOf(l); i >= 0; i = text.indexOf(l, i + l.length)) found.push({ at: i, end: i + l.length, what: l.includes('@') ? 'your git email' : 'your home folder' })
  }
  found.sort((a, b) => a.at - b.at || b.end - a.end)
  const out: Flag[] = []
  for (const f of found) {
    const last = out.at(-1)
    if (last && f.at < last.end) last.end = Math.max(last.end, f.end)
    else out.push({ ...f })
  }
  return out
}

/** The flags, said in a line: "an email address (…), a home-folder path (…)". */
export function flagsSaid(text: string, flags: Flag[]): string {
  return flags.map(f => `${f.what} (${clip(text.slice(f.at, f.end), 40)})`).join(', ')
}

export type Who = { home: string; user: string }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A diagnostics value made safe for a public page: your home folder is ~, any user's folder
 * (/home/x, /Users/x, C:\Users\x, \\wsl…\home\x) is <user>'s, emails are <email>, anything that looks
 * like a token is <token>, and your user name anywhere else is <user>.
 */
export function scrub(text: string, who: Who, p: Patterns = loadPatterns()): string {
  let s = text
  if (who.home && who.home !== '/') s = s.split(who.home.replace(/\/+$/, '')).join('~')
  s = s.replace(/\/(home|Users)\/[^/\s]+/g, '/$1/<user>')
  s = s.replace(/([A-Za-z]:\\+Users\\+)[^\\\s]+/gi, '$1<user>')
  s = s.replace(/(\\+home\\+)[^\\\s]+/g, '$1<user>')
  s = s.replace(new RegExp(p.email.source, 'g'), '<email>')
  s = s.replace(new RegExp(p.secrets.source, 'g'), '<token>')
  // Long runs of letters and digits with both in them: keys, ids, hashes.
  s = s.replace(/[A-Za-z0-9_]{20,}/g, m => (/\d/.test(m) && /[A-Za-z]/.test(m) ? '<token>' : m))
  if (who.user.length >= 3) s = s.replace(new RegExp(`(?<![A-Za-z0-9])${esc(who.user)}(?![A-Za-z0-9])`, 'gi'), '<user>')
  return s
}

// ---- Diagnostics ------------------------------------------------------------------------

export type Row = [label: string, value: string]

/** What the diagnostics are made of: the app gives what it knows; the rest is asked of the system. */
export type Facts = {
  version: string
  commit: string
  os: string
  isWsl: boolean
  env: Record<string, string | undefined>
  /** The image protocol this terminal gets. */
  images: string
  node: string
  claude: string
  model: string
  cols?: number
  rows?: number
  /** /setup's statuses, as `✓ Diagrams`. */
  setup?: string[]
}

/** The diagnostics rows, every value scrubbed. Only these environment variables are read: TERM_PROGRAM, WT_SESSION (set or not), TMUX (set or not) and CLUED_*. */
export function diagnostics(f: Facts, who: Who, p: Patterns = loadPatterns()): Row[] {
  const yes = (v: unknown) => (v ? 'yes' : 'no')
  const clued = Object.keys(f.env).filter(k => k.startsWith('CLUED_') && f.env[k] != null).sort().map(k => `${k}=${clip(f.env[k]!, 60)}`)
  const rows: Row[] = [
    ['clued', `${f.version || '?'}${f.commit ? ` (${f.commit})` : ''}`],
    ['OS', `${f.os} · WSL: ${yes(f.isWsl)}`],
    ['Terminal', `TERM_PROGRAM=${f.env.TERM_PROGRAM || '(none)'} · WT_SESSION: ${yes(f.env.WT_SESSION)} · images: ${f.images} · tmux: ${yes(f.env.TMUX)}`],
    ['Node', f.node],
    ['Claude Code', f.claude || 'not known'],
    ['Model', f.model || 'default'],
    ['Settings', clued.length ? clued.join(' · ') : 'none (no CLUED_* set)'],
  ]
  if (f.cols && f.rows) rows.push(['Window', `${f.cols}×${f.rows}`])
  if (f.setup?.length) rows.push(['Setup', f.setup.join(', ')])
  return rows.map(([l, v]) => [l, scrub(v, who, p)])
}

const STATE_WORDS: Record<string, string> = { ok: 'ok', missing: 'missing', na: 'n/a', error: 'unknown' }

/** /setup's statuses in a few words: "Diagrams: ok, Arabic font: n/a". The information-only ones are said elsewhere. */
export const setupSaid = (rows: { name: string; state: string }[]) => rows.filter(r => r.state !== 'info').map(r => `${r.name}: ${STATE_WORDS[r.state] ?? r.state}`)

/** The OS and its version: macOS's from sw_vers, Linux's from /etc/os-release too. */
export async function osName(io: Pick<DiagIo, 'platform' | 'release' | 'exec' | 'read'>): Promise<string> {
  if (io.platform === 'darwin') {
    const r = await io.exec('sw_vers', ['-productVersion'])
    return `macOS ${r.ok && r.stdout.trim() ? r.stdout.trim() : `(Darwin ${io.release})`}`
  }
  if (io.platform === 'linux') {
    const pretty = /^PRETTY_NAME="?([^"\n]*)"?/m.exec(io.read('/etc/os-release') ?? '')?.[1]
    return `Linux ${io.release}${pretty ? ` (${pretty})` : ''}`
  }
  return `${io.platform} ${io.release}`
}

/** What gathering the diagnostics needs of the system: the tests give fakes. */
export type DiagIo = {
  env: Record<string, string | undefined>
  platform: string
  release: string
  isWsl: boolean
  exec: (cmd: string, args: string[]) => Promise<Ran>
  read: (path: string) => string | undefined
}

/** clued's commit, short; '' when it isn't a git checkout. */
export async function commitOf(io: Pick<DiagIo, 'exec'>, dir = APP_DIR): Promise<string> {
  const r = await io.exec('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'])
  return r.ok ? r.stdout.trim() : ''
}

/** `claude --version`'s first line. */
export async function claudeVersion(io: Pick<DiagIo, 'exec'>): Promise<string> {
  const r = await io.exec('claude', ['--version'])
  return r.ok ? clip(r.stdout.trim().split('\n')[0] ?? '', 60) : ''
}

/** Your global git email: the privacy check flags it anywhere, as the commit hook does. */
export async function gitEmail(io: Pick<DiagIo, 'exec'>): Promise<string> {
  const r = await io.exec('git', ['config', '--global', 'user.email'])
  return r.ok ? r.stdout.trim() : ''
}

// ---- The issue ----------------------------------------------------------------------------

export type Report = { title: string; description: string; diag?: Row[]; images: number }

/** A title: one line, at most 256 characters (GitHub's limit). */
export const oneLine = (s: string) => [...s.replace(/\s*\n\s*/g, ' ').trim()].slice(0, 256).join('')

/** The issue's body, in GitHub's Markdown. `cut`: the description was cut to fit. */
export function issueBody(r: Report, cut = false): string {
  const parts = [r.description.trim() || '_(No description.)_']
  if (cut) parts.push(CUT_NOTE)
  if (r.images) parts.push(SCREENSHOTS)
  if (r.diag?.length) {
    const w = Math.max(...r.diag.map(([l]) => l.length)) + 2
    parts.push(`### Diagnostics\n\n\`\`\`text\n${r.diag.map(([l, v]) => `${l.padEnd(w)}${v}`).join('\n')}\n\`\`\``)
  }
  parts.push('<sub>Opened from clued\'s /feedback.</sub>')
  return parts.join('\n\n')
}

/** GitHub's new-issue page with the title, the body and the bug label filled in. */
export function issueUrl(title: string, body: string): string {
  return `${NEW_ISSUE}?title=${encodeURIComponent(title)}&labels=bug&body=${encodeURIComponent(body)}`
}

export type Fitted = { title: string; body: string; url: string; cut: boolean }

/** The issue as it will be opened: the description cut (with a note) when the link would be longer than `max`. */
export function fitIssue(r: Report, max = MAX_URL): Fitted {
  const title = oneLine(r.title)
  const whole = issueBody(r)
  const full = issueUrl(title, whole)
  if (full.length <= max) return { title, body: whole, url: full, cut: false }
  const chars = [...r.description.trim()]
  const at = (n: number) => {
    const body = issueBody({ ...r, description: `${chars.slice(0, n).join('').trimEnd()} …` }, true)
    return { body, url: issueUrl(title, body) }
  }
  let lo = 0
  let hi = chars.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (at(mid).url.length <= max) lo = mid
    else hi = mid - 1
  }
  const best = at(lo)
  return { title, ...best, cut: true }
}

// ---- Opening it, and the images -----------------------------------------------------------

export type Cmd = { cmd: string; args: string[]; /** A file given on stdin. */ stdin?: string }

/**
 * The command that opens a link in the browser: on WSL (and Windows) explorer.exe, which hands it to
 * the default browser (no PowerShell: antivirus kills it), `open` on macOS, `xdg-open` elsewhere.
 */
export function urlOpener(url: string, platform: string, isWsl: boolean): Cmd {
  if (isWsl || platform === 'win32') return { cmd: 'explorer.exe', args: [url] }
  if (platform === 'darwin') return { cmd: 'open', args: [url] }
  return { cmd: 'xdg-open', args: [url] }
}

/**
 * The commands that show the copied images, ready to drag: Explorer with the first one selected (WSL:
 * its Windows path), Finder with them revealed, the folder in the file manager on Linux.
 */
export function revealCommands(files: string[], dir: string, platform: string, isWsl: boolean, winPath: (p: string) => string | undefined = p => p): Cmd[] {
  if (!files.length) return []
  if (isWsl || platform === 'win32') {
    const w = winPath(files[0]!)
    return w ? [{ cmd: 'explorer.exe', args: [`/select,${w}`] }] : []
  }
  if (platform === 'darwin') return [{ cmd: 'open', args: ['-R', ...files] }]
  return [{ cmd: 'xdg-open', args: [dir] }]
}

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
const MAC_CLASS: Record<string, string> = { '.png': 'PNGf', '.jpg': 'JPEG', '.jpeg': 'JPEG', '.gif': 'GIFf' }

/**
 * The command that puts an image on the clipboard, so a paste in GitHub's box uploads it: osascript on
 * macOS, wl-copy (Wayland) or xclip (X) on Linux when there. None on WSL: that would need PowerShell.
 */
export function clipboardCommand(file: string, platform: string, isWsl: boolean, env: Record<string, string | undefined>, has: (cmd: string) => boolean): Cmd | undefined {
  const ext = extname(file).toLowerCase()
  if (isWsl || platform === 'win32') return undefined
  if (platform === 'darwin') {
    const cls = MAC_CLASS[ext]
    if (!cls) return undefined
    return { cmd: 'osascript', args: ['-e', `set the clipboard to (read (POSIX file "${file.replace(/[\\"]/g, '\\$&')}") as «class ${cls}»)`] }
  }
  const mime = MIME[ext]
  if (!mime) return undefined
  if (env.WAYLAND_DISPLAY && has('wl-copy')) return { cmd: 'wl-copy', args: ['--type', mime], stdin: file }
  if (env.DISPLAY && has('xclip')) return { cmd: 'xclip', args: ['-selection', 'clipboard', '-t', mime, '-i', file] }
  return undefined
}

export type Attached = { path: string; name: string; bytes: number; from: 'pasted' | 'chat' | 'file'; about?: string }

/** An image file to attach, or why it can't be. */
export function attachable(path: string, from: Attached['from'], about?: string): Attached | string {
  if (!MIME[extname(path).toLowerCase()]) return 'Only PNG, JPEG, GIF and WebP images can be attached.'
  try {
    const st = statSync(path)
    if (!st.isFile()) return 'That isn\'t a file.'
    return { path, name: basename(path), bytes: st.size, from, ...(about ? { about } : {}) }
  } catch {
    return 'There is no file there.'
  }
}

/** The time as a folder's name: 2026-11-29T10-20-30. */
export const stamp = (d: Date) => d.toISOString().slice(0, 19).replace(/:/g, '-')

/** Copies the images to a folder of their own (`<root>/<time>/1-name.png`, …), to drag from. */
export function stageImages(images: Attached[], root: string, now = new Date()): { dir: string; files: string[] } {
  const dir = join(root, stamp(now))
  mkdirSync(dir, { recursive: true })
  const files = images.map((im, i) => {
    const to = join(dir, `${i + 1}-${im.name}`)
    copyFileSync(im.path, to)
    return to
  })
  return { dir, files }
}

/** Runs a command to its end (errors are its answer, never thrown). */
export function runCmd(c: Cmd): Promise<Ran> {
  return new Promise(done => {
    if (c.stdin) {
      let child
      try {
        child = spawn(c.cmd, c.args, { stdio: ['pipe', 'ignore', 'pipe'] })
      } catch (e: any) {
        return done({ ok: false, code: null, stdout: '', stderr: String(e?.message ?? e) })
      }
      let err = ''
      child.stderr!.on('data', d => (err += d))
      child.on('error', (e: any) => done({ ok: false, code: e.code ?? null, stdout: '', stderr: String(e.message) }))
      child.on('close', code => done({ ok: code === 0, code, stdout: '', stderr: err }))
      child.stdin!.on('error', () => {})
      try {
        child.stdin!.end(readFileSync(c.stdin))
      } catch {
        child.stdin!.end()
      }
      return
    }
    execFile(c.cmd, c.args, { timeout: 30_000 }, (err: any, stdout, stderr) =>
      done({ ok: !err, code: err ? (err.code ?? null) : 0, stdout: String(stdout ?? ''), stderr: String(stderr || (err && !Number.isInteger(err.code) ? err.message : '')) }),
    )
  })
}

/** Whether a command was there to run: explorer.exe exits 1 even when it opened what it was given. */
export const ran = (r: Ran) => r.code !== 'ENOENT'

export type OpenIo = {
  platform: string
  isWsl: boolean
  env: Record<string, string | undefined>
  home: string
  run: (c: Cmd) => Promise<Ran>
  has: (cmd: string) => boolean
  /** WSL: a Linux path's Windows one (wslpath -w). */
  winPath: (p: string) => string | undefined
  now: () => Date
}

export type Opened = { url: string; opened: boolean; opener: string; folder?: string; revealed: boolean; clipboard: boolean; cut: boolean }

/** Opens the issue's page; with images, copies them to a folder and shows it, the first on the clipboard where it can. */
export async function openIssue(r: Report, images: Attached[], io: OpenIo): Promise<Opened> {
  const f = fitIssue(r)
  const o = urlOpener(f.url, io.platform, io.isWsl)
  const res = await io.run(o)
  const out: Opened = { url: f.url, opened: ran(res), opener: o.cmd, revealed: false, clipboard: false, cut: f.cut }
  if (!images.length) return out
  const staged = stageImages(images, join(io.home, BUG_DIR), io.now())
  out.folder = staged.dir
  for (const c of revealCommands(staged.files, staged.dir, io.platform, io.isWsl, io.winPath)) out.revealed = ran(await io.run(c)) || out.revealed
  const clip = clipboardCommand(staged.files[0]!, io.platform, io.isWsl, io.env, io.has)
  if (clip) out.clipboard = (await io.run(clip)).ok
  return out
}

// ---- The /feedback view -------------------------------------------------------------

export type Field = 'title' | 'description' | 'images' | 'diagnostics'
export const FIELDS: Field[] = ['title', 'description', 'images', 'diagnostics']
/** The fields whose text is edited in the input box: the images field's is a path to add. */
export const TEXT_FIELDS: Field[] = ['title', 'description', 'images']

export type View = {
  step: 'edit' | 'preview'
  field: Field
  /** Each text field's text, while another is in the box. */
  text: Record<'title' | 'description' | 'images', string>
  images: Attached[]
  /** Images pasted in this chat, to pick from (newest last), and the one picked. */
  chat: { path: string; about: string }[]
  chatAt: number
  /** The diagnostics go with it. */
  attach: boolean
  /** Undefined while they are worked out. */
  diag?: Row[]
}

export type Box = { text: string; cursor: number }

export function newView(description = '', chat: View['chat'] = []): View {
  return { step: 'edit', field: 'title', text: { title: '', description, images: '' }, images: [], chat, chatAt: Math.max(0, chat.length - 1), attach: true }
}

/** The text of a field, the one in the box given by `box`. */
export function fieldText(v: View, box: Box, f: 'title' | 'description' | 'images'): string {
  return v.field === f && v.step === 'edit' ? box.text : v.text[f]
}

/** To the preview and back: in the preview the box is empty (it says what y and n do), the field's text kept. */
export function setStep(v: View, box: Box, step: View['step']) {
  if (v.step === step) return
  if (step === 'preview') {
    if (v.field !== 'diagnostics') v.text[v.field] = box.text
    box.text = ''
  } else box.text = v.field === 'diagnostics' ? '' : v.text[v.field]
  box.cursor = box.text.length
  v.step = step
}

/** Moves to another field: the box's text is kept in the one left, the new one's comes into the box. */
export function focus(v: View, box: Box, f: Field) {
  setStep(v, box, 'edit')
  if (v.field !== 'diagnostics') v.text[v.field] = box.text
  v.field = f
  box.text = f === 'diagnostics' ? '' : v.text[f]
  box.cursor = box.text.length
}

/** The report as it stands. */
export function reportOf(v: View, box: Box): Report {
  return { title: fieldText(v, box, 'title'), description: fieldText(v, box, 'description'), ...(v.attach && v.diag ? { diag: v.diag } : {}), images: v.images.length }
}

/** An image picked from the chat goes in, or out if it is in. */
export function toggleChat(v: View, i = v.chatAt): string {
  const c = v.chat[i]
  if (!c) return 'No images in this chat yet.'
  const at = v.images.findIndex(im => im.path === c.path)
  if (at >= 0) {
    v.images.splice(at, 1)
    return `Left out ${c.about}.`
  }
  const a = attachable(c.path, 'chat', c.about)
  if (typeof a === 'string') return a
  v.images.push(a)
  return `Attached ${c.about}.`
}

/**
 * What a key does in the view: `pass` gives it to the input box (typing in the field), the others the
 * app does. Ctrl+C and Ctrl+D always pass.
 */
export type KeyAction = 'pass' | 'done' | 'close' | 'preview' | 'open' | 'edit' | 'up' | 'down' | 'add-path' | 'toggle-chat' | 'drop-last' | 'toggle-diag'

/** Keys that do something else in the chat (pick a message, take one back, the game…): none here. */
const BLOCKED = new Set(['\x1a', '\x07', '\x0f', '\x0e', '\x06', '\x1bs', '\x1br', '\x1bR', '\x1b[1;3A', '\x1b[1;9A', '\x1b[1;5A', '\x1b\x1b[A', '\x1b[1;3B', '\x1b[1;9B', '\x1b[1;5B', '\x1b\x1b[B', '\x1bb', '\x1bf', '\x1b[1;3D', '\x1b[1;3C'])

export function bugKey(v: View, k: string, box: Box): KeyAction {
  if (k === '\x03' || k === '\x04') return 'pass'
  if (v.step === 'preview') {
    if (k === 'y' || k === 'Y' || k === '\r') return 'open'
    if (k === 'n' || k === 'N' || k === '\x1b') return 'edit'
    return 'done'
  }
  if (k === '\x1b') return 'close'
  const at = FIELDS.indexOf(v.field)
  if (k === '\t' || k === '\x1b[Z') {
    focus(v, box, FIELDS[(at + (k === '\t' ? 1 : FIELDS.length - 1)) % FIELDS.length]!)
    return 'done'
  }
  if (k === '\x1b[A') return 'up'
  if (k === '\x1b[B') return 'down'
  if (BLOCKED.has(k)) return 'done'
  if (k === '\r') {
    if (v.field === 'title') return focus(v, box, 'description'), 'done'
    if (v.field === 'images' && box.text.trim()) return 'add-path'
    return 'preview'
  }
  if (v.field === 'diagnostics') return k === ' ' ? 'toggle-diag' : 'done'
  if (v.field === 'title' && (k === '\x1b\r' || k === '\n')) return 'done'
  if (v.field === 'images' && !box.text) {
    if (k === ' ') return 'toggle-chat'
    if (k === '\x7f') return 'drop-last'
    if (k === '\x1b\r' || k === '\n') return 'done'
  }
  return 'pass'
}

/** ↑ / ↓ that didn't move inside the field's text: the picked chat image in the images field, else the field before or after. */
export function stepField(v: View, box: Box, by: -1 | 1) {
  if (v.field === 'images' && v.chat.length && !box.text) {
    const to = v.chatAt + by
    if (to >= 0 && to < v.chat.length) return void (v.chatAt = to)
  }
  const at = FIELDS.indexOf(v.field) + by
  if (at >= 0 && at < FIELDS.length) focus(v, box, FIELDS[at]!)
}

/** The input box's hint for the field, in pieces that go whole when the box is narrow (fitHint). */
export function placeholder(v: View): Hint {
  const h = (lead: string, more: string, ...tips: [string, number][]): Hint => ({ lead: [{ text: lead, keep: 9 }, ...(more ? [{ text: more, keep: 2 }] : [])], tips: tips.map(([text, keep]) => ({ text, keep })) })
  if (v.step === 'preview') return { lead: [{ text: 'y or Enter opens it on GitHub for you to submit', keep: 9 }, { text: ' · n or Esc back to editing', keep: 8 }], tips: [] }
  if (v.field === 'title') return h('Feedback: its title', '', ['Enter next', 5], ['Tab fields', 4], ['Esc back to chat', 8])
  if (v.field === 'description') return h('What happened, or your idea', ' (for a bug: what you expected)', ['Alt+Enter new line', 4], ['Enter preview', 6])
  if (v.field === 'images') return v.chat.length ? { lead: [{ text: 'An image\'s path, then Enter', keep: 9 }, { text: '; Ctrl+V pastes one', keep: 3 }, { text: '; ↑↓ and Space pick one from the chat', keep: 5 }], tips: [] } : h('An image\'s path, then Enter', '; Ctrl+V or Alt+V pastes one', ['Enter preview', 6])
  return h('Space switches the diagnostics on or off', '', ['Enter preview', 6], ['Esc back to chat', 8])
}

export const size = (b: number) => (b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)

export type ViewActions = {
  focus: (f: Field) => void
  toggleDiag: () => void
  toggleChat: (i: number) => void
  drop: (i: number) => void
  preview: () => void
  open: () => void
  edit: () => void
  /** An image's rows drawn inline (inline-images.ts), or undefined where the terminal draws none. */
  thumb?: (name: string, path: string, width: number) => Line[] | undefined
}

const FIELD_NAMES: Record<Field, string> = { title: 'Title', description: 'Description', images: 'Images', diagnostics: 'Diagnostics' }

/** The view's lines: the form, or the preview of exactly what will be opened. */
export function viewLines(v: View, box: Box, width: number, act: ViewActions, flags: (text: string) => Flag[] = () => []): Line[] {
  const w = Math.max(30, width)
  const L: Line[] = [[]]
  const say = (t: string, style: Style = { fg: C.gray }, indent = 2) => wrap([{ text: t, style }], w - indent).map(l => [{ text: ' '.repeat(indent) }, ...l])
  if (v.step === 'preview') return previewLines(v, box, w, act, flags)
  L.push(...say('Report a bug or suggest an idea for clued. It opens a new issue on GitHub, filled in, for you to check and submit there: nothing is sent from here.'))
  L.push(...say('Tab or ↑↓ between fields · Enter preview · Esc back', { fg: C.faint }), [])
  const nameW = 15
  const head = (f: Field): Span[] => {
    const on = v.field === f
    const go = { action: () => act.focus(f) }
    return [{ text: on ? ' ▸ ' : '   ', style: { fg: C.cyan, bold: true }, ...go }, { text: FIELD_NAMES[f].padEnd(nameW - 3), style: { bold: on, ...(on ? { fg: C.cyan } : { fg: C.gray }) }, ...go }]
  }
  const room = w - nameW
  const under = (lines: Line[]) => lines.map(l => [{ text: ' '.repeat(nameW) }, ...l])
  const text = (f: 'title' | 'description', empty: string) => {
    const t = fieldText(v, box, f)
    const ls = t ? t.split('\n').flatMap(p => wrap([{ text: p }], room)) : [[{ text: empty, style: { fg: C.faint, italic: true } }]]
    const [first, ...rest] = ls
    L.push([...head(f), ...first!], ...under(rest))
  }
  text('title', 'a few words: what goes wrong, or the idea')
  L.push([])
  text('description', 'what you did, what you expected, what you saw; or your idea')
  L.push([])
  // Images: the attached ones, then the chat's to pick from.
  const imgs = v.images.map((im, i): Line => [
    { text: `${i + 1}. `, style: { fg: C.gray } },
    { text: clip(im.about ?? im.name, Math.max(8, room - 22)), style: { fg: C.white } },
    { text: ` · ${size(im.bytes)}  `, style: { fg: C.gray } },
    { text: '✕ remove', style: { fg: C.red }, action: () => act.drop(i) },
  ])
  const path = fieldText(v, box, 'images')
  const none: Line = [{ text: path ? `+ ${path}` : 'none: Ctrl+V pastes one, or type a file\'s path', style: { fg: path ? C.white : C.faint, italic: !path } }]
  const [i0, ...iRest] = imgs.length ? imgs : [none]
  L.push([...head('images'), ...i0!], ...under(iRest))
  if (imgs.length && path) L.push(...under([none]))
  if (v.chat.length) {
    L.push(...under([[{ text: 'From this chat (Space picks):', style: { fg: C.gray } }]]))
    v.chat.forEach((c, i) => {
      const isIn = v.images.some(im => im.path === c.path)
      const on = v.field === 'images' && i === v.chatAt
      L.push(...under([[{ text: `${on ? '▸' : ' '} [${isIn ? 'x' : ' '}] ${clip(c.about, Math.max(8, room - 8))}`, style: { fg: on ? C.cyan : C.gray }, action: () => act.toggleChat(i) }]]))
    })
  }
  if (v.images.length) L.push(...under(wrap([{ text: IMAGES_WARN, style: { fg: C.yellow } }], room)))
  L.push([])
  // Diagnostics: all of them, to read, and the switch.
  L.push([...head('diagnostics'), { text: v.attach ? '[x] attached' : '[ ] left out', style: { fg: v.attach ? C.green : C.gray, bold: true }, action: act.toggleDiag }, { text: '  (Space or a click switches)', style: { fg: C.faint } }])
  if (!v.diag) L.push(...under([[{ text: '◌ working them out…', style: { fg: C.gray, italic: true } }]]))
  else {
    const lw = Math.max(...v.diag.map(([l]) => l.length)) + 2
    for (const [l, val] of v.diag) {
      const ls = wrap([{ text: val, style: { fg: v.attach ? C.gray : C.faint } }], Math.max(8, room - lw))
      ls.forEach((x, k) => L.push(...under([[{ text: (k ? '' : l).padEnd(lw), style: { fg: C.faint } }, ...x]])))
    }
    L.push(...under(wrap([{ text: 'Safe for a public page: versions and settings only, ~ for your home folder, no names, emails, tokens or conversation.', style: { fg: C.faint, italic: true } }], room)))
  }
  L.push([], [{ text: '  ' }, { text: ' Preview (Enter) ', style: { bg: C.cyan, fg: 16, bold: true }, action: act.preview }])
  return L
}

/** Text with its flagged parts marked, as lines of at most `w` cells. */
function marked(text: string, flags: Flag[], base: Style, w: number): Line[] {
  const out: Line[] = []
  let at = 0
  for (const para of text.split('\n')) {
    const end = at + para.length
    const spans: Span[] = []
    let i = at
    for (const f of flags) {
      if (f.end <= at || f.at >= end) continue
      const a = Math.max(f.at, at)
      const b = Math.min(f.end, end)
      if (a > i) spans.push({ text: text.slice(i, a), style: base })
      spans.push({ text: text.slice(a, b), style: { ...base, bg: C.red, fg: 16, bold: true } })
      i = b
    }
    if (end > i) spans.push({ text: text.slice(i, end), style: base })
    out.push(...(spans.length ? wrap(spans, w) : [[]]))
    at = end + 1
  }
  return out
}

function previewLines(v: View, box: Box, w: number, act: ViewActions, flags: (text: string) => Flag[]): Line[] {
  const r = reportOf(v, box)
  const f = fitIssue(r)
  const L: Line[] = [[]]
  const pad = (ls: Line[], n = 4) => ls.map(l => [{ text: ' '.repeat(n) }, ...l])
  L.push(...wrap([{ text: `⚠ ${PUBLIC_NOTE}`, style: { fg: C.yellow, bold: true } }], w - 2).map(l => [{ text: '  ' }, ...l]), [])
  const tf = flags(f.title)
  const bf = flags(f.body)
  L.push([{ text: '  Title', style: { fg: C.gray, bold: true } }])
  L.push(...pad(f.title ? marked(f.title, tf, { fg: C.white, bold: true }, w - 4) : [[{ text: '(none yet: a title is needed)', style: { fg: C.red, italic: true } }]]))
  L.push([], [{ text: '  Body', style: { fg: C.gray, bold: true } }, { text: '  (GitHub Markdown, exactly as it will be filled in)', style: { fg: C.faint } }])
  L.push(...pad(marked(f.body, bf, { fg: C.white }, w - 6), 4))
  if (f.cut) L.push([], ...wrap([{ text: 'The description is too long for a link: it is cut where the note says, so paste the rest in on GitHub.', style: { fg: C.yellow } }], w - 4).map(l => [{ text: '  ' }, ...l]))
  if (v.images.length) {
    L.push([], [{ text: '  Images', style: { fg: C.gray, bold: true } }, { text: '  not in the link: you drag them in on GitHub', style: { fg: C.faint } }])
    v.images.forEach((im, i) => {
      L.push([{ text: `    ${i + 1}. ` }, { text: clip(im.name, w - 24), style: { fg: C.white } }, { text: ` · ${size(im.bytes)}`, style: { fg: C.gray } }])
      const t = act.thumb?.(im.name, im.path, Math.min(40, w - 8))
      if (t) L.push(...pad(t, 7))
    })
    L.push(...wrap([{ text: DRAG_NOTE, style: { fg: C.cyan } }], w - 4).map(l => [{ text: '    ' }, ...l]))
    L.push(...wrap([{ text: IMAGES_WARN, style: { fg: C.yellow } }], w - 4).map(l => [{ text: '    ' }, ...l]))
  }
  const found = [...tf.map(x => ({ ...x, in: f.title })), ...bf.map(x => ({ ...x, in: f.body }))]
  L.push([])
  if (found.length) {
    const what = [...new Set(found.map(x => `${x.what} (${clip(x.in.slice(x.at, x.end), 40)})`))].join(', ')
    L.push(...wrap([{ text: `⚠ This looks private: ${what}. Edit it out (n) before it can be opened: clued doesn't change your text for you.`, style: { fg: C.red, bold: true } }], w - 4).map(l => [{ text: '  ' }, ...l]), [])
  }
  L.push(...wrap([{ text: PUBLIC_NOTE, style: { fg: C.yellow } }], w - 4).map(l => [{ text: '  ' }, ...l]), [])
  L.push([
    { text: '  ' },
    { text: ' Open on GitHub (y) ', style: { bg: found.length || !f.title ? C.faint : C.green, fg: 16, bold: true }, action: act.open },
    { text: '  ' },
    { text: ' Edit (n) ', style: { bg: C.faint, fg: 16, bold: true }, action: act.edit },
  ])
  return L
}

/** Why the issue can't be opened yet, or undefined. */
export function blocker(v: View, box: Box, flags: (text: string) => Flag[]): string | undefined {
  const f = fitIssue(reportOf(v, box))
  if (!f.title) return 'A title first: n, then type one.'
  const all = [...flags(f.title), ...flags(f.body)]
  if (all.length) return 'Edit out what is highlighted first: it looks private.'
  return undefined
}
