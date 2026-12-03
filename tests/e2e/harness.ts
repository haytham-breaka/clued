// Drives the real app in a private tmux server, with a fake `claude` (fake-claude.ts) first on PATH
// and HOME in a temp dir, so nothing touches your own ~/.claude, ~/.clued, clipboard or notifications.
// When NODE_V8_COVERAGE is set (c8 sets it), the app writes its coverage there as it exits.

import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cells } from '../../app/text.ts'
import { entries, pidAlive, runDir } from '../../app/run-dir.ts'
import type { Entry } from '../../app/run-dir.ts'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const FAKE = join(REPO, 'tests', 'e2e', 'fake-claude.ts')
/** CI machines are slower: the default wait for the screen. */
export const WAIT_MS = Number(process.env.E2E_WAIT_MS ?? 15_000)

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export type LaunchOpts = {
  args?: string[]
  width?: number
  height?: number
  /** Runs before the app starts: write session files, settings, images. */
  setup?: (app: { dir: string; home: string; work: string }) => void
  env?: Record<string, string>
  /**
   * PATH is only the fakes, node, /usr/bin and /bin: none of this machine's own tools (an mmdc
   * installed next to node, say) or Windows' (WSL's /mnt/c/…).
   */
  isolatePath?: boolean
  /**
   * After the app exits, the shell it would leave the terminal to reads what the terminal still sends
   * for a moment (raw, as a shell's line editor would get it): leftover() has it. The pane's exit
   * status stays the app's.
   */
  leftover?: boolean
  /**
   * Kept running in the background: the pane runs the window's client (app/attach.ts), which starts the
   * app as a holder of its own (main.ts --serve). holders() lists them, hangup() closes the window,
   * reattach() attaches another; stop() stops every holder too.
   */
  served?: boolean
}

export type App = Awaited<ReturnType<typeof launch>>
type Find = { nth?: number; area?: 'chat' | 'panel'; dx?: number }


/**
 * Where each app's temp dir goes. macOS's own temp dir is /var/folders/…/T/ (/private/var/… once its
 * symlink is resolved, as the app's cwd is): a path that long doesn't fit in the screen's rows.
 */
const TMP = process.platform === 'darwin' ? '/tmp' : tmpdir()

export async function launch(opts: LaunchOpts = {}) {
  const dir = realpathSync(mkdtempSync(join(TMP, 'clued-e2e-')))
  const bin = join(dir, 'bin')
  const home = join(dir, 'home')
  const work = join(dir, 'work')
  for (const d of [bin, home, work]) mkdirSync(d, { recursive: true })
  const script = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  // The fake Claude Code; its own process writes no coverage.
  script('claude', `unset NODE_V8_COVERAGE\nexec node --no-warnings ${q(FAKE)} "$@"`)
  // Windows toasts and clipboard (WSL), Linux and macOS notifications, sounds and clipboard: logged, never real.
  for (const name of ['notify-send', 'canberra-gtk-play', 'paplay'])
    script(name, `printf '%s\\n' "$0 $*" >> ${q(join(dir, 'notify.log'))}\ncase "$*" in *GetImage*) [ -f ${q(join(dir, 'clip.png'))} ] && echo 'C:\\fake\\clip.png' ;; esac\nexit 0`)
  // With a file named ps-blocked there, powershell.exe never starts, as when antivirus blocks it (WSL says "Invalid argument").
  script('powershell.exe', `printf '%s\\n' "$0 $*" >> ${q(join(dir, 'notify.log'))}\n[ -f ${q(join(dir, 'ps-blocked'))} ] && { echo "$0: Invalid argument" >&2; exit 1; }\ncase "$*" in *GetImage*) [ -f ${q(join(dir, 'clip.png'))} ] && echo 'C:\\fake\\clip.png' ;; esac\nexit 0`)
  // Windows' %LOCALAPPDATA% (win/Local here, through wslpath -u) and the registry, for the click handler: logged.
  script('cmd.exe', `printf '%s\\n' "$0 $*" >> ${q(join(dir, 'notify.log'))}\nprintf 'C:\\\\fake\\\\Local;C:\\\\WINDOWS\\r\\n'`)
  script('reg.exe', `printf '%s\\n' "$0 $*" >> ${q(join(dir, 'notify.log'))}\n[ "$1" = query ] && { echo 'ERROR: The system was unable to find the specified registry key or value.' >&2; exit 1; }\nexit 0`)
  // macOS: the clipboard's PNG (clip.png, when there is one) written to the file in the script's
  // \`POSIX file "…"\`, as AppleScript would; anything else is a notification.
  script('osascript', `printf '%s\\n' "$0 $*" >> ${q(join(dir, 'notify.log'))}\ncase "$*" in *PNGf*) [ -f ${q(join(dir, 'clip.png'))} ] || exit 1; a="$*"; f="\${a#*POSIX file \\\"}"; cp ${q(join(dir, 'clip.png'))} "\${f%%\\\"*}" ;; esac\nexit 0`)
  // -w: a Windows path to the file, as WSL gives one (\\wsl.localhost\<distro>\…).
  script('wslpath', `[ "$1" = -w ] && { printf '%s%s\\n' '\\\\wsl.localhost\\Fake' "$(printf %s "$2" | tr / '\\\\')"; exit 0; }\n[ "$1" = -u ] && shift; case "$1" in 'C:\\fake\\clip.png') echo ${q(join(dir, 'clip.png'))} ;; 'C:\\fake\\Local') echo ${q(join(dir, 'win', 'Local'))} ;; *) echo "$1" ;; esac`)
  script('wl-paste', `[ -f ${q(join(dir, 'clip.png'))} ] && cat ${q(join(dir, 'clip.png'))} || exit 1`)
  script('xclip', `exit 1`)
  // Opening a file in the system's viewer (macOS, Linux): logged, never real.
  // And links and folders in the browser or Explorer (WSL), images on the clipboard (Wayland): the same.
  for (const name of ['open', 'xdg-open', 'explorer.exe', 'wl-copy']) script(name, `printf '%s\\n' "$(basename "$0") $*" >> ${q(join(dir, 'open.log'))}`)
  // The system's scheduler, never the real one: a crontab kept in crontab.txt (none until a test or
  // the fake Claude writes one), and launchctl's loaded agents in launchctl.txt (label, status). Each
  // call is logged; -r is refused (clued never uses it).
  const cronFile = q(join(dir, 'crontab.txt'))
  script('crontab', `printf '%s\\n' "crontab $*" >> ${q(join(dir, 'crontab.log'))}\ncase "$1" in\n-l) [ -f ${cronFile} ] && exec cat ${cronFile}; echo "no crontab for fake" >&2; exit 1 ;;\n-) cat > ${cronFile} ;;\n-r) echo "fake crontab: -r refused" >&2; exit 9 ;;\n-e) echo "fake crontab: no editor here" >&2; exit 1 ;;\n*) [ -f "$1" ] && cp "$1" ${cronFile} || exit 1 ;;\nesac`)
  const agents = q(join(dir, 'launchctl.txt'))
  script('launchctl', `printf '%s\\n' "launchctl $*" >> ${q(join(dir, 'launchctl.log'))}\ncase "$1" in\nlist) printf 'PID\\tStatus\\tLabel\\n'; [ -f ${agents} ] && awk '{ printf "-\\t%s\\t%s\\n", $2, $1 }' ${agents}; exit 0 ;;\nbootout) l="\${2##*/}"; [ -f ${agents} ] && grep -v "^$l " ${agents} > ${agents}.new; mv ${agents}.new ${agents} 2>/dev/null; exit 0 ;;\n*) exit 0 ;;\nesac`)
  script('plutil', `exit 1`)
  opts.setup?.({ dir, home, work })

  const W = opts.width ?? 120
  const H = opts.height ?? 34
  const cov = process.env.NODE_V8_COVERAGE
  let path = `${bin}:${process.env.PATH}`
  if (opts.isolatePath) {
    const nodeBin = join(dir, 'node-bin')
    mkdirSync(nodeBin)
    symlinkSync(process.execPath, join(nodeBin, 'node'))
    path = `${bin}:${nodeBin}:/usr/bin:/bin`
  }
  const env: Record<string, string> = {
    PATH: path,
    HOME: home,
    CLUED_CLIPBOARD: 'osc52',
    // Messages go at once (no hold to edit or delete them first) unless a test sets it: '' is the app's default.
    CLUED_HOLD_MS: '0',
    // And a message sent while Claude works goes at once too (Claude Code folds it in), unless a test sets it.
    CLUED_QUEUE: '0',
    // And the smart queue doesn't ask Haiku (the fake's classifier) unless a test sets it.
    CLUED_SMART: '0',
    // A toast stays up (it goes after 3.5 s in the app): its row going moves the chat down a row, and
    // a click on its way, at a place looked up a moment before, would land a row off.
    CLUED_TOAST_MS: '600000',
    // Updates (update.ts): clued's clone is <dir>/clone (from the app's cwd, <dir>/work: short, as
    // /feedback lists the CLUED_* settings), there only when a test's setup makes one (of a temp remote),
    // never this repo's own clone; and no daily check on GitHub unless a test sets it.
    CLUED_UPDATE_REPO: '../clone',
    CLUED_UPDATE_CHECK: 'off',
    FAKE_DIR: dir,
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    // The tests' time zone: a test that works out a day or an hour gets the app's.
    ...(process.env.TZ ? { TZ: process.env.TZ } : {}),
    ...(cov ? { NODE_V8_COVERAGE: cov } : {}),
    ...opts.env,
  }
  const envArgs = Object.entries(env).map(([k, v]) => `${k}=${q(v)}`).join(' ')
  const args = (opts.args ?? []).map(q).join(' ')
  const reader = join(dir, 'leftover.mjs')
  if (opts.leftover) writeFileSync(reader, `import { writeFileSync } from 'node:fs'\nlet got = ''\nprocess.stdin.setRawMode(true)\nprocess.stdin.on('data', d => { got += d })\nsetTimeout(() => { writeFileSync(${JSON.stringify(join(dir, 'leftover.log'))}, got); process.exit(0) }, 800)\n`)
  const then = opts.leftover ? `; s=$?; ${q(process.execPath)} ${q(reader)}; exit $s` : ''
  // E2E_SERVED=1: every test runs the app kept in the background, as the window's client (parity),
  // except those that say served: false.
  const served = opts.served ?? process.env.E2E_SERVED === '1'
  const entry = join(REPO, 'app', served ? 'attach.ts' : 'main.ts')
  const command = (envArgs: string, args: string, then = '') => `cd ${q(work)} && ${then ? '' : 'exec '}env -u TERM_PROGRAM -u KITTY_WINDOW_ID -u WT_SESSION ${envArgs} node --no-warnings ${q(entry)} ${args}${then}`
  const cmd = command(envArgs, args, then)
  const tmuxEnv = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', TERM: 'xterm-256color', SHELL: '/bin/sh', ...(process.env.TZ ? { TZ: process.env.TZ } : {}) }
  const tmux = (...a: string[]) => execFileSync('tmux', ['-u', '-S', join(dir, 'tmux.sock'), '-f', '/dev/null', ...a], { encoding: 'utf8', env: tmuxEnv })
  // remain-on-exit keeps the pane (and its exit status) once the app quits; set-clipboard on puts
  // what the app copies (OSC 52) in a tmux buffer, for clipboard().
  tmux('start-server', ';', 'set-option', '-g', 'remain-on-exit', 'on', ';', 'set-option', '-g', 'set-clipboard', 'on', ';', 'new-session', '-d', '-x', String(W), '-y', String(H), cmd)
  // The pane the test looks at and types in: the first window's, or the last one reattach() opened.
  let pane = tmux('display-message', '-p', '#{pane_id}').trim()
  let pid = Number(tmux('display-message', '-t', pane, '-p', '#{pane_pid}').trim())
  // Everything the app writes, raw: what it prints as it quits doesn't stay on tmux's screen.
  let outLog = join(dir, 'output.log')
  tmux('pipe-pane', '-t', pane, '-O', `cat > ${q(outLog)}`)

  const screen = () => tmux('capture-pane', '-t', pane, '-p').replace(/\s+$/gm, '')
  /**
   * The screen, and whether it is a whole frame. The app writes each frame at once, top row to bottom
   * row with the cursor hidden, then shows the cursor in the input box (none while a permission prompt
   * or the session picker is up: it stays on the last row). But tmux takes a big frame in in pieces,
   * so a capture can catch one half drawn (this frame's rows above, the last one's below), its cursor
   * hidden on a row above the last. Both come from one tmux command: tmux takes in nothing between.
   */
  const capture = () => {
    const o = tmux('display-message', '-t', pane, '-p', '#{cursor_flag} #{cursor_y} #{pane_height}', ';', 'capture-pane', '-t', pane, '-p')
    const nl = o.indexOf('\n')
    const [shown, y, h] = o.slice(0, nl).split(' ').map(Number)
    return { isWhole: shown === 1 || y === h! - 1, screen: o.slice(nl + 1).replace(/\s+$/gm, '') }
  }
  const lines = () => screen().split('\n')
  /** The screen with its colours: each row's SGR escapes as tmux keeps them. */
  const styled = () => tmux('capture-pane', '-t', pane, '-e', '-p').split('\n')

  let lastClick = { row: 0, col: 0 }
  let windows = 0
  /** Every holder this test started, stopped (SIGTERM, then SIGKILL after 10 s), and waited for. */
  const stopHolders = async () => {
    const hs = entries(runDir(home)).filter(h => pidAlive(h.pid))
    for (const h of hs) {
      try {
        process.kill(h.pid, 'SIGTERM')
      } catch {}
    }
    const until = Date.now() + 10_000
    while (hs.some(h => pidAlive(h.pid)) && Date.now() < until) await sleep(50)
    for (const h of hs.filter(h => pidAlive(h.pid))) {
      try {
        process.kill(h.pid, 'SIGKILL')
      } catch {}
    }
  }
  const app = {
    dir,
    home,
    work,
    /** The pid of the pane's process: the app, or (served) its window's client. */
    get pid() {
      return pid
    },
    screen,
    lines,
    styled,
    /** Types text as keys, literally. */
    type(text: string) {
      tmux('send-keys', '-t', pane, '-l', text)
    },
    /** tmux key names: Enter, Escape, C-o, M-Up… */
    keys(...k: string[]) {
      tmux('send-keys', '-t', pane, ...k)
    },
    /** Makes the window `w` × `h` cells, as dragging its corner does. */
    resize(w: number, h: number) {
      tmux('resize-window', '-t', pane, '-x', String(w), '-y', String(h))
    },
    /** Raw bytes to the app (escape sequences: mouse, focus, paste). */
    raw(s: string) {
      tmux('send-keys', '-t', pane, '-l', s)
    },
    async send(text: string) {
      app.type(text)
      await sleep(30)
      app.keys('Enter')
    },
    /** Waits until the screen shows `what`; returns the screen. */
    async waitFor(what: string | RegExp | ((s: string) => boolean), ms = WAIT_MS): Promise<string> {
      const test = typeof what === 'function' ? what : typeof what === 'string' ? (s: string) => s.includes(what) : (s: string) => what.test(s)
      const until = Date.now() + ms
      let s = ''
      while (Date.now() < until) {
        const c = capture()
        s = c.screen
        // Only a whole frame counts.
        if (c.isWhole && test(s)) return s
        await sleep(50)
      }
      throw new Error(`Timed out waiting for ${String(what)}. Screen:\n${s}`)
    },
    /**
     * Waits until the screen shows `what` and Claude's turn is over (○ idle, atop the panel). A reply's
     * words show while Claude writes them ("Claude is typing…"); its quote, its actions on hover and
     * the footer of the message it answers come once the turn ends, and can move what is on screen.
     */
    async waitIdle(what: string, ms = WAIT_MS) {
      return app.waitFor(s => s.includes(what) && s.includes('○ idle'), ms)
    },
    /** Waits until the screen no longer shows `what`. */
    async waitGone(what: string | RegExp, ms = WAIT_MS) {
      return app.waitFor(s => (typeof what === 'string' ? !s.includes(what) : !what.test(s)), ms)
    },
    /** Waits for a line in the fake Claude's log that passes `test`. */
    async waitLog(test: (e: any) => boolean, ms = WAIT_MS) {
      const until = Date.now() + ms
      while (Date.now() < until) {
        const hit = app.claudeLog().find(test)
        if (hit) return hit
        await sleep(50)
      }
      throw new Error(`Timed out waiting for a claude.log line.\n${readIf(join(dir, 'claude.log'))}`)
    },
    /** Every line the fake Claude got (and its start line with args). */
    claudeLog(): any[] {
      return jsonLines(readIf(join(dir, 'claude.log')))
    },
    /** The user messages the app sent Claude: their visible text and hidden note. */
    sent(): { text: string; note: string; images: number }[] {
      return app.claudeLog().filter(e => e.type === 'user').map(e => {
        const c = e.message.content
        const blocks: any[] = Array.isArray(c) ? c : [{ type: 'text', text: c }]
        const texts = blocks.filter(b => b.type === 'text').map(b => b.text)
        return { text: texts[0] ?? '', note: texts[1] ?? '', images: blocks.filter(b => b.type === 'image').length }
      })
    },
    /** What the app wrote to the terminal so far, escape sequences and all (the pane looked at). */
    output: () => readIf(outLog),
    /** Waits until what was written to the pane looked at matches `re` (what is printed after the app leaves the alternate screen doesn't stay on tmux's screen). */
    async waitOutput(re: RegExp, ms = WAIT_MS) {
      const until = Date.now() + ms
      while (Date.now() < until) {
        if (re.test(app.output())) return app.output()
        await sleep(50)
      }
      throw new Error(`Timed out waiting for ${re} in the output:\n${JSON.stringify(app.output().slice(-2000))}`)
    },
    /** Where the terminal's cursor is: 1-based row and column, in cells. */
    cursor(): { row: number; col: number } {
      const [x, y] = tmux('display-message', '-t', pane, '-p', '#{cursor_x} #{cursor_y}').trim().split(' ').map(Number)
      return { row: y! + 1, col: x! + 1 }
    },
    /** The window title the app set (OSC 2). */
    title: () => tmux('display-message', '-t', pane, '-p', '#{pane_title}').trim(),
    /** The text the app last copied (through OSC 52), '' when none. */
    clipboard(): string {
      try {
        return tmux('show-buffer')
      } catch {
        return ''
      }
    },
    /** Waits until the app has copied `text`. */
    async waitClipboard(text: string, ms = WAIT_MS) {
      const until = Date.now() + ms
      while (Date.now() < until) {
        if (app.clipboard() === text) return
        await sleep(50)
      }
      throw new Error(`Clipboard is ${JSON.stringify(app.clipboard())}, not ${JSON.stringify(text)}`)
    },
    /** Lets a waiting scenario go on (fake-claude.ts: release-<name>). */
    release(name: string) {
      writeFileSync(join(dir, `release-${name}`), '')
    },
    read: (rel: string) => readIf(join(dir, rel)),
    /** What the terminal sent after the app exited (LaunchOpts.leftover); undefined until it was read. */
    leftover: () => (existsSync(join(dir, 'leftover.log')) ? readIf(join(dir, 'leftover.log')) : undefined),
    /** The column of the panel's divider (0 when there is no panel). */
    divider(): number {
      const first = lines()[0] ?? ''
      const i = first.indexOf('│')
      return i < 0 ? 0 : cells(first.slice(0, i)) + 1
    },
    /**
     * Where `text` is on screen: 1-based row and column, in cells. `nth` picks a later match (0 = first),
     * `area` only looks left of the panel's divider (panel) or right of it (chat).
     */
    find(text: string, opts: Find = {}): { row: number; col: number } | undefined {
      let n = 0
      const ls = lines()
      const div = opts.area ? app.divider() : 0
      for (let r = 0; r < ls.length; r++) {
        let from = 0
        for (let i = ls[r]!.indexOf(text, from); i >= 0; i = ls[r]!.indexOf(text, from)) {
          from = i + text.length
          const col = cells(ls[r]!.slice(0, i)) + 1
          if ((opts.area === 'chat' && col <= div) || (opts.area === 'panel' && col >= div)) continue
          if (n++ === (opts.nth ?? 0)) return { row: r + 1, col }
        }
      }
      return undefined
    },
    /**
     * Waits for the screen to hold still (two equal captures in a row, the second a whole frame), at
     * most `ms`: a toast or a redraw still on its way can move the layout under a position about to be
     * clicked. A spinner never holds still, hence the limit.
     */
    async settle(ms = 400) {
      const until = Date.now() + ms
      let last = still(screen())
      while (Date.now() < until) {
        await sleep(40)
        const now = capture()
        if (still(now.screen) === last && now.isWhole) return
        last = still(now.screen)
      }
    },
    /** Where `text` is, once the screen holds still (or a given position); throws when it isn't there. */
    async at(at: string | { row: number; col: number }, opts: Find = {}) {
      if (typeof at === 'string') await app.settle()
      const p = typeof at === 'string' ? app.find(at, opts) : at
      if (!p) throw new Error(`Not on screen: ${String(at)} ${JSON.stringify(opts)}\n${screen()}`)
      return { row: p.row, col: p.col + (opts.dx ?? 0) }
    },
    /** Clicks (press and release) on the first cell of `text` (plus `dx`), or at a row and column. */
    async click(at: string | { row: number; col: number }, opts: Find = {}) {
      const p = await app.at(at, opts)
      // Two clicks on one spot within 400 ms are a double-click to the app (it selects a word), timed as
      // it reads them: on a busy machine it reads the last one late. Its effect was waited for since,
      // so it has read it by now: the next goes 450 ms from now.
      if (lastClick.row === p.row && Math.abs(lastClick.col - p.col) <= 1) await sleep(450)
      lastClick = p
      app.raw(`\x1b[<0;${p.col};${p.row}M\x1b[<0;${p.col};${p.row}m`)
      await sleep(80)
      return p
    },
    /**
     * Clicks a tab in the panel's tab row (its last row): ★ (Saved), Art (Artifacts), PRs, ⏰
     * (Scheduled), Sess (Other sessions), as the row names them at any width but the narrowest.
     */
    async openTab(name: '★' | 'Art' | 'PRs' | '⏰' | 'Sess') {
      // Where it is in the tab row (the panel's last row with anything on it), once it is there.
      const find = () => {
        const div = app.divider()
        const ls = lines()
        const r = ls.length - 1 - [...ls].reverse().findIndex(l => !!l.trim())
        const panel = [...ls[r]!].join('')
        const i = panel.indexOf(name)
        return i < 0 || cells(panel.slice(0, i)) + 1 >= div ? null : { row: r + 1, col: cells(panel.slice(0, i)) + 1 }
      }
      await app.settle()
      await app.waitFor(() => !!find()).catch(() => { throw new Error(`No ${name} tab in the tab row:\n${screen()}`) })
      return app.click(find()!)
    },
    /** Moves the pointer over a cell (no button). */
    async hover(at: string | { row: number; col: number }, opts: Find = {}) {
      const p = await app.at(at, opts)
      app.raw(`\x1b[<35;${p.col};${p.row}M`)
      await sleep(80)
      return p
    },
    /** Presses at one place, drags to another and lets go. */
    async drag(from: { row: number; col: number }, to: { row: number; col: number }) {
      app.raw(`\x1b[<0;${from.col};${from.row}M`)
      app.raw(`\x1b[<32;${to.col};${to.row}M`)
      await sleep(40)
      app.raw(`\x1b[<0;${to.col};${to.row}m`)
      await sleep(80)
    },
    /**
     * Pages the chat up until `text` is on screen. Each page is looked at once it is drawn: on a busy
     * machine a look at the page before would page on past the text. A page that doesn't move is the top.
     * Drawn is told by the count on the chat's ↓ tag (0 at the bottom), which only a scroll changes: any
     * change of the screen let the next PageUp go when a redraw for something else (a reply counted
     * read) came first, and two pages went by at once, past the text, or one more came after it.
     */
    async scrollTo(text: string, pages = 12) {
      const up = (s: string) => Number(/↓ (\d+) more lines/.exec(s)?.[1] ?? 0)
      for (let i = 0; i < pages && !screen().includes(text); i++) {
        const was = up(screen())
        app.keys('PageUp')
        const moved = await app.waitFor(s => up(s) !== was, 2000).then(() => true, () => false)
        if (!moved) break
      }
      return app.waitFor(text, 2000)
    },
    wheel(row: number, col: number, up: boolean) {
      app.raw(`\x1b[<${up ? 64 : 65};${col};${row}M`)
    },
    /** Whether the app has exited, and its exit status. */
    exitStatus(): number | undefined {
      const [dead, status] = tmux('display-message', '-t', pane, '-p', '#{pane_dead} #{pane_dead_status}').trim().split(' ')
      // The pane can read as dead a moment before its status is filled in.
      if (dead === '1' && status) return Number(status)
      // tmux 3.2 sometimes leaves the exited app unreaped for a long while. A zombie's exit status is
      // in /proc: the 52nd field of its stat, as waitpid reports it.
      try {
        const f = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')
        if (f[0] === 'Z') return Number(f[49]) >> 8
      } catch {}
      return undefined
    },
    async waitExit(ms = WAIT_MS): Promise<number> {
      const until = Date.now() + ms
      while (Date.now() < until) {
        const s = app.exitStatus()
        if (s != null) return s
        await sleep(50)
      }
      throw new Error('The app did not exit.')
    },
    /** The holders running in the background (served), oldest first: their entries in the run folder. */
    holders(): Entry[] {
      return entries(runDir(home))
    },
    /** Waits until `n` holders are running. */
    async waitHolders(n: number, ms = WAIT_MS): Promise<Entry[]> {
      const until = Date.now() + ms
      while (Date.now() < until) {
        const hs = app.holders().filter(h => pidAlive(h.pid))
        if (hs.length === n) return hs
        await sleep(50)
      }
      throw new Error(`Not ${n} holders: ${JSON.stringify(app.holders())}`)
    },
    /** The window closed (served): its client gets a hangup, as when a terminal window is closed. */
    hangup() {
      process.kill(pid, 'SIGHUP')
    },
    /**
     * Another window, in the same tmux server, HOME and folder: `args` for the client (attach <hid>…),
     * `env` over the first window's (another TERM_PROGRAM, WT_SESSION…). The test looks at it from now on.
     */
    reattach(more: { args?: string[]; env?: Record<string, string>; width?: number; height?: number } = {}) {
      const e = Object.entries({ ...env, ...more.env }).map(([k, v]) => `${k}=${q(v)}`).join(' ')
      const n = ++windows
      pane = tmux('new-window', '-P', '-F', '#{pane_id}', command(e, (more.args ?? []).map(q).join(' '))).trim()
      if (more.width || more.height) tmux('resize-window', '-t', pane, '-x', String(more.width ?? W), '-y', String(more.height ?? H))
      pid = Number(tmux('display-message', '-t', pane, '-p', '#{pane_pid}').trim())
      outLog = join(dir, `output-${n}.log`)
      tmux('pipe-pane', '-t', pane, '-O', `cat > ${q(outLog)}`)
    },
    /** Looks at (and types in) the first window again, or the nth reattach() opened. */
    look(n = 0) {
      outLog = join(dir, n ? `output-${n}.log` : 'output.log')
      pane = tmux('display-message', '-t', `:${n}`, '-p', '#{pane_id}').trim()
      pid = Number(tmux('display-message', '-t', pane, '-p', '#{pane_pid}').trim())
    },
    /** Quits the app (so it writes its coverage), stops tmux and removes the temp dir. */
    async stop() {
      try {
        // Holders first: each quits as on SIGTERM, writes its coverage, and its window's client exits.
        await stopHolders()
        if (app.exitStatus() == null) {
          try {
            process.kill(pid, 'SIGTERM')
          } catch {}
          await app.waitExit(10_000).catch(() => {
            try {
              process.kill(pid, 'SIGKILL')
            } catch {}
          })
        }
      } finally {
        try {
          tmux('kill-server')
        } catch {}
        rmSync(dir, { recursive: true, force: true })
      }
    },
  }
  return app
}

/**
 * The screen with what moves on its own made still: the spinners' frames and the numbers (times,
 * counts). What is left changes only when the layout does.
 */
const still = (s: string) => s.replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g, '⠋').replace(/\d+/g, '0')

function readIf(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

/**
 * The lines of a log the fakes append JSON lines to, parsed. A read can come while a line is being
 * written (a long one goes in more than one write): what follows the last newline isn't a line yet.
 */
export function jsonLines(text: string): any[] {
  return text.slice(0, text.lastIndexOf('\n') + 1).split('\n').filter(Boolean).map(l => JSON.parse(l))
}

/**
 * A frozen clock for the app (the fake Claude keeps the real one), in UTC: its time starts at `at` and runs on from
 * there; writing milliseconds to <dir>/clock-ahead moves it on (fake-clock.ts). Spread into `env`.
 */
export const frozenClock = (at: number): Record<string, string> => ({
  NODE_OPTIONS: `--import=${pathToFileURL(join(REPO, 'tests', 'e2e', 'fake-clock.ts')).href}`,
  FAKE_NOW: String(at),
  TZ: 'UTC',
})

/** A Claude Code session file for the fake HOME, so -c and --resume have history. */
export function writeSession(home: string, cwd: string, id: string, lines: unknown[]) {
  const d = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, `${id}.jsonl`), lines.map(l => JSON.stringify(l)).join('\n') + '\n')
}

/**
 * Runs `fn` against a started app (Claude's init seen) and always stops it after. With `unfocused`,
 * the window reports focus lost first, so replies stay unread while the test looks at them.
 */
export async function withApp(opts: LaunchOpts & { unfocused?: boolean; ready?: string | false }, fn: (app: App) => Promise<void>) {
  const app = await launch(opts)
  try {
    if (opts.ready !== false) await app.waitFor(opts.ready ?? 'Fake 1.0')
    if (opts.unfocused) app.raw('\x1b[O')
    await fn(app)
  } finally {
    await app.stop()
  }
}

/** The screen's row holding `text`, as a string (for checking what sits on the same line). */
export const rowOf = (screen: string, text: string) => screen.split('\n').find(l => l.includes(text)) ?? ''
/** How many rows of the chat (right of the panel) show `text`. */
export const chatRowsWith = (screen: string, text: string) => {
  const edge = screen.split('\n')[0]!.indexOf('│') // the panel's edge, on its first row
  return screen.split('\n').filter(l => [...l].slice(edge + 1).join('').includes(text)).length
}
