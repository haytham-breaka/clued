// One live app in its own tmux server: the real interactive Claude Code TUI (`plain`) or clued on the
// real Claude Code (`clued`), each with a temp HOME signed in through auth.ts, its own copy of the
// project, a PATH of stubs (notifications, openers, clipboard: logged, never real) and, when a task
// needs it, a fake gh. Nothing of the owner's ~/.claude, ~/.claude.json or ~/.clued is touched.

import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeSignIn } from './auth.ts'
import { plainScreen } from './core.ts'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export type ArmKind = 'plain' | 'clued'

/** The project's own permission settings, the same in both arms: no prompts for file tools and shell, no web. */
export const PROJECT_SETTINGS = {
  permissions: {
    defaultMode: 'acceptEdits',
    allow: ['Read', 'Edit', 'Write', 'MultiEdit', 'Glob', 'Grep', 'Bash', 'Agent', 'Task', 'TodoWrite', 'NotebookEdit'],
    deny: ['WebFetch', 'WebSearch', 'Bash(curl:*)', 'Bash(wget:*)', 'Bash(ssh:*)', 'Bash(scp:*)', 'Bash(git push:*)', 'Bash(npm install:*)', 'Bash(pip install:*)', 'Bash(pip3 install:*)'],
  },
  /** No claude.ai connectors (with ENABLE_CLAUDEAI_MCP_SERVERS=false in the env). */
  disableClaudeAiConnectors: true,
}

let realClaude = ''
/** The real `claude` binary (resolved once), and its version. */
export function claudeBinary(): { path: string; version: string } {
  if (!realClaude) realClaude = realpathSync(execFileSync('bash', ['-lc', 'command -v claude'], { encoding: 'utf8' }).trim())
  const version = execFileSync(realClaude, ['--version'], { encoding: 'utf8' }).trim().split(/\s+/)[0]!
  return { path: realClaude, version }
}

export type LiveOpts = {
  arm: ArmKind
  model: string
  /** A folder copied as the project (work/), or undefined for an empty one. */
  fixture?: string
  width?: number
  height?: number
  /** Runs before the app starts: a fake gh, files in the project. */
  setup?: (t: { dir: string; home: string; work: string; bin: string }) => void
  /** clued's own settings (CLUED_HOLD_MS, CLUED_QUEUE …); '' keeps the app's default. */
  cluedEnv?: Record<string, string>
  /** More environment for both arms (CLAUDE_AUTOCOMPACT_PCT_OVERRIDE …). */
  env?: Record<string, string>
  /** Keep the temp dir after stop() (it holds a copy of the sign-in only until stop wipes it). */
  keep?: boolean
}

export type Live = Awaited<ReturnType<typeof startLive>>

const STUBS = ['notify-send', 'canberra-gtk-play', 'paplay', 'powershell.exe', 'cmd.exe', 'reg.exe', 'osascript', 'xdg-open', 'open', 'explorer.exe', 'wl-copy', 'wl-paste', 'xclip', 'clip.exe']

export async function startLive(o: LiveOpts) {
  const { path: claudePath, version } = claudeBinary()
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'clued-live-')))
  chmodSync(dir, 0o700)
  const home = join(dir, 'home')
  const work = join(dir, 'work')
  const bin = join(dir, 'bin')
  for (const d of [home, work, bin]) mkdirSync(d, { recursive: true })
  if (o.fixture) cpSync(o.fixture, work, { recursive: true })
  mkdirSync(join(work, '.claude'), { recursive: true })
  writeFileSync(join(work, '.claude', 'settings.json'), JSON.stringify(PROJECT_SETTINGS, null, 2))
  const signIn = writeSignIn(home, version, [work])
  const script = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  for (const s of STUBS) script(s, `printf '%s\\n' "$(basename "$0") $*" >> ${q(join(dir, 'stubs.log'))}\nexit 0`)
  script('wslpath', `[ "$1" = -w ] && { printf '\\\\\\\\wsl.localhost\\\\Fake%s\\n' "$2"; exit 0; }\n[ "$1" = -u ] && shift; echo "$1"`)
  // clued starts `claude` from PATH: the real one.
  script('claude', `exec ${q(claudePath)} "$@"`)
  const nodeBin = join(dir, 'node-bin')
  mkdirSync(nodeBin)
  symlinkSync(process.execPath, join(nodeBin, 'node'))
  o.setup?.({ dir, home, work, bin })

  const W = o.width ?? 120
  const H = o.height ?? 40
  const env: Record<string, string> = {
    HOME: home,
    PATH: `${bin}:${nodeBin}:/usr/bin:/bin`,
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    SHELL: '/bin/bash',
    USER: 'eval',
    TMPDIR: join(dir, 'tmp'),
    DISABLE_AUTOUPDATER: '1',
    // The account's claude.ai connectors (Docs, GitHub…) stay out: the 2026-12-01 pass had them listed as
    // deferred tools in both arms (never called); a run is cleaner without them.
    ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
    ...(process.env.TZ ? { TZ: process.env.TZ } : {}),
    ...(o.arm === 'clued'
      ? { CLUED_UPDATE_CHECK: 'off', CLUED_BACKGROUND: 'off', CLUED_CLIPBOARD: 'osc52', ...Object.fromEntries(Object.entries(o.cluedEnv ?? {}).filter(([, v]) => v !== '')) }
      : {}),
    ...o.env,
  }
  mkdirSync(env.TMPDIR!, { recursive: true })
  const envArgs = Object.entries(env).map(([k, v]) => `${k}=${q(v)}`).join(' ')
  const app = o.arm === 'plain' ? `${q(claudePath)} --model ${q(o.model)}` : `node --no-warnings ${q(join(REPO, 'app', 'main.ts'))} --model ${q(o.model)}`
  // env -i: nothing of this process's environment (CLAUDE*, the owner's HOME) reaches the app.
  const cmd = `cd ${q(work)} && exec env -i ${envArgs} ${app}`
  const tmuxEnv = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', TERM: 'xterm-256color', SHELL: '/bin/sh' }
  const sock = join(dir, 'tmux.sock')
  const tmux = (...a: string[]) => execFileSync('tmux', ['-u', '-S', sock, '-f', '/dev/null', ...a], { encoding: 'utf8', env: tmuxEnv })
  tmux('start-server', ';', 'set-option', '-g', 'remain-on-exit', 'on', ';', 'set-option', '-g', 'history-limit', '50000', ';', 'new-session', '-d', '-x', String(W), '-y', String(H), cmd)
  const pane = tmux('display-message', '-p', '#{pane_id}').trim()
  const t0 = Date.now()

  /** The screen with its colours (SGR escapes), for the PNGs. */
  const styled = () => tmux('capture-pane', '-t', pane, '-p', '-e')
  /** The screen as text, grey suggestions in the input box marked as not typed. */
  const screen = () => plainScreen(styled())
  /** Everything tmux keeps: the history above the screen too (empty for an app on the alternate screen). */
  const history = () => tmux('capture-pane', '-t', pane, '-p', '-S', '-', '-E', '-').replace(/\s+$/gm, '')
  const flags = () => {
    const [alt, mouse, hist, dead] = tmux('display-message', '-t', pane, '-p', '#{alternate_on} #{mouse_any_flag} #{history_size} #{pane_dead}').trim().split(' ')
    return { alternate: alt === '1', mouse: mouse === '1', history: Number(hist), dead: dead === '1' }
  }
  const live = {
    arm: o.arm,
    dir,
    home,
    work,
    bin,
    t0,
    width: W,
    height: H,
    claudeVersion: version,
    minutesLeft: signIn.minutesLeft,
    screen,
    styled,
    history,
    flags,
    type(text: string) {
      if (text.includes('\n')) {
        // Several lines go in as a paste (bracketed), as a terminal pastes them.
        tmux('set-buffer', '-b', 'msg', text)
        tmux('paste-buffer', '-p', '-d', '-b', 'msg', '-t', pane)
      } else tmux('send-keys', '-t', pane, '-l', text)
    },
    keys(...k: string[]) {
      tmux('send-keys', '-t', pane, ...k)
    },
    raw(s: string) {
      tmux('send-keys', '-t', pane, '-l', s)
    },
    async send(text: string) {
      live.type(text)
      await sleep(120)
      live.keys('Enter')
    },
    async click(at: { row: number; col: number }) {
      live.raw(`\x1b[<0;${at.col};${at.row}M\x1b[<0;${at.col};${at.row}m`)
      await sleep(80)
    },
    async hover(at: { row: number; col: number }) {
      live.raw(`\x1b[<35;${at.col};${at.row}M`)
      await sleep(80)
    },
    wheel(row: number, col: number, up: boolean) {
      live.raw(`\x1b[<${up ? 64 : 65};${col};${row}M`)
    },
    async waitFor(test: (s: string) => boolean, ms: number): Promise<string> {
      const until = Date.now() + ms
      let s = ''
      while (Date.now() < until) {
        s = screen()
        if (test(s)) return s
        await sleep(150)
      }
      throw new Error(`timed out after ${ms} ms; screen:\n${s}`)
    },
    /** Waits for two equal screens in a row (numbers and spinners aside), at most `ms`. */
    async settle(ms = 1200) {
      const still = (s: string) => s.replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏✻✶✳✢·*◐◓◑◒]/g, '·').replace(/\d+/g, '0')
      const until = Date.now() + ms
      let last = still(screen())
      while (Date.now() < until) {
        await sleep(150)
        const now = still(screen())
        if (now === last) return
        last = now
      }
    },
    /** The main session file Claude Code writes (newest .jsonl under ~/.claude/projects), or ''. */
    sessionFile(): string {
      const root = join(home, '.claude', 'projects')
      if (!existsSync(root)) return ''
      const files = readdirSync(root).flatMap(d => (statSync(join(root, d)).isDirectory() ? readdirSync(join(root, d)).filter(f => f.endsWith('.jsonl')).map(f => join(root, d, f)) : []))
      return files.sort((a, b) => statSync(b).size - statSync(a).size)[0] ?? ''
    },
    session(): string {
      const f = live.sessionFile()
      return f ? readFileSync(f, 'utf8') : ''
    },
    /** Every session file (agents' transcripts too), by path relative to ~/.claude/projects. */
    sessions(): Record<string, string> {
      const root = join(home, '.claude', 'projects')
      const out: Record<string, string> = {}
      const walk = (d: string) => {
        if (!existsSync(d)) return
        for (const f of readdirSync(d)) {
          const p = join(d, f)
          if (statSync(p).isDirectory()) walk(p)
          else if (f.endsWith('.jsonl')) out[p.slice(root.length + 1)] = readFileSync(p, 'utf8')
        }
      }
      walk(root)
      return out
    },
    read: (rel: string) => (existsSync(join(dir, rel)) ? readFileSync(join(dir, rel), 'utf8') : ''),
    async stop() {
      try {
        tmux('kill-server')
      } catch {}
      await sleep(300)
      signIn.wipe()
      if (!o.keep) rmSync(dir, { recursive: true, force: true })
    },
  }
  return live
}
