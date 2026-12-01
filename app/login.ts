// /login and /logout. Headless Claude Code refuses its own /login ("isn't available in this
// environment"), so clued runs Claude Code's CLI for them: `claude auth login` as a child process it
// drives from its own screen, and `claude auth logout`.
//
// What `claude auth login` does with no terminal (seen in 2.1.333): it prints "Opening browser to sign
// in…", "If the browser didn't open, visit:" and the link to sign in by hand (its last page shows a
// code), then "Paste code here if prompted > " with no newline, and reads lines on its stdin. At the
// same time it listens on localhost and opens the browser, with $BROWSER, on a second link whose last
// page comes back to it: then it needs no code. A line that isn't a whole code gets a line on stderr
// ("That doesn't look like the full code…") and it waits for another; a code it refuses, "Couldn't log
// in: …" on stderr and exit 1; signed in, "Login successful." and exit 0. Its stdin ending doesn't stop
// it (the browser can still come back), so clued kills it on Esc and as it quits.
//
// clued sets BROWSER to a script of its own that only writes that link down, and opens it itself (the
// Windows browser on WSL, as clued opens every link). A pasted code goes to the CLI's stdin and nowhere
// else: never the input box's text, sent.log, the chat or the screen (it is drawn as dots).

import { execFile, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Account } from './accounts.ts'
import type { Card, Cards } from './local.ts'
import { C, cells, clip, pad, wrap } from './text.ts'
import type { Line, Span } from './text.ts'

export const AUTH_COMMANDS = ['login', 'logout']

/** The line a turn ends with when Claude Code isn't signed in, or its sign-in ran out. */
export const NOT_SIGNED_IN = 'Not signed in to Claude Code: /login'

export type Method = 'claudeai' | 'console' | 'sso'
export const METHODS: { id: Method; name: string; about: string }[] = [
  { id: 'claudeai', name: 'Claude subscription', about: 'Pro, Max, Team or Enterprise' },
  { id: 'console', name: 'Anthropic Console', about: 'API usage billing' },
  { id: 'sso', name: 'SSO', about: 'your organization\'s single sign-on' },
]
/** What `/login <word>` signs in with. */
const METHOD_WORDS: Record<string, Method> = { claudeai: 'claudeai', claude: 'claudeai', subscription: 'claudeai', console: 'console', api: 'console', sso: 'sso' }
export const LOGIN_ARGS = ['claudeai', 'console', 'sso']
const USAGE = 'Usage: /login (then pick), /login console, /login sso or /login claudeai; /logout'

/**
 * Whether Claude Code's words say it isn't signed in or its sign-in is gone: "Not logged in · Please run
 * /login", "OAuth token has expired", "Login expired · Please run /login", an API key it refuses…
 */
export function isAuthError(text: string): boolean {
  return /Not logged in|Please run \/login|claude auth login|OAuth token (?:has expired|revoked)|Login expired|Invalid API key|authentication_failed/i.test(text)
}

// ---- What the CLI says ---------------------------------------------------------------------

/** The CLI's words without colours and terminal links (OSC 8): plain text. */
export const plain = (s: string) => s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '')

/** The first link in the text. */
export function linkIn(text: string): string | undefined {
  return /https?:\/\/[^\s"'<>]+/.exec(plain(text))?.[0]
}

/** What `claude auth status --json` says (the parts clued reads). */
export type AuthStatus = { loggedIn?: boolean; authMethod?: string; apiProvider?: string; apiKeySource?: string; email?: string | null; orgName?: string | null; subscriptionType?: string | null }

const PLANS: Record<string, string> = { free: 'Claude Free', pro: 'Claude Pro', max: 'Claude Max', team: 'Claude Team', enterprise: 'Claude Enterprise' }

/** The plan, or how it bills: "Claude Max", "Anthropic Console", "API key (ANTHROPIC_API_KEY)", "bedrock". */
export function planOf(st: AuthStatus): string {
  if (st.subscriptionType) return PLANS[st.subscriptionType.toLowerCase()] ?? st.subscriptionType
  if (st.authMethod === 'api_key') return st.apiKeySource && st.apiKeySource !== '/login managed key' ? `API key (${st.apiKeySource})` : 'Anthropic Console'
  if (st.authMethod === 'third_party' && st.apiProvider) return st.apiProvider
  return ''
}

/** "Signed in as tester@example.com · Claude Max · Example Org", or that it isn't. */
export function signedInLine(st: AuthStatus): string {
  if (!st.loggedIn) return 'Not signed in'
  return [st.email ? `Signed in as ${st.email}` : 'Signed in', planOf(st), st.orgName ?? ''].filter(Boolean).join(' · ')
}

/** /status's Account row from the CLI: the account, plan and organization, or how to sign in. */
export function accountLine(st: AuthStatus): string {
  if (!st.loggedIn) return 'not signed in: /login'
  return [st.email ?? '', planOf(st), st.orgName ?? ''].filter(Boolean).join(' · ') || st.authMethod || 'signed in'
}

export function parseStatus(stdout: string): AuthStatus | undefined {
  try {
    const st = JSON.parse(stdout)
    return st && typeof st === 'object' && typeof st.loggedIn === 'boolean' ? (st as AuthStatus) : undefined
  } catch {
    return undefined
  }
}

/** What the CLI ran to. `error`: it couldn't run at all (no claude, a timeout). */
export type Ran = { code: number | null; stdout: string; stderr: string; error?: string }

/** Why the CLI failed: its last words ("Couldn't log in: …"), else its exit. */
export function whyFailed(r: Ran): string {
  if (r.error) return r.error
  const lines = plain(`${r.stderr}\n${r.stdout}`).split('\n').map(l => l.trim()).filter(Boolean)
  return lines.findLast(l => /^(?:Couldn't|Error)/i.test(l)) ?? lines.at(-1) ?? `exit ${r.code}`
}

// ---- Running the CLI -----------------------------------------------------------------------

/** `env`: on top of clued's own (an account's CLAUDE_CONFIG_DIR). */
export type RunAuth = (args: string[], done: (r: Ran) => void, env?: Record<string, string>) => void

/** `claude auth <args>`: status and logout, which end by themselves. */
export const runAuth: RunAuth = (args, done, env) => {
  execFile('claude', ['auth', ...args], { timeout: 60_000, maxBuffer: 1024 * 1024, ...(env ? { env: { ...process.env, ...env } } : {}) }, (err: any, stdout, stderr) => {
    const code = err ? (typeof err.code === 'number' ? err.code : null) : 0
    done({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), ...(err && typeof err.code !== 'number' ? { error: err.code === 'ENOENT' ? 'the claude command is not on PATH' : err.killed ? 'it took too long and was stopped' : String(err.message ?? err) } : {}) })
  })
}

/** The running `claude auth login`: a line to its stdin, and stopping it. */
export type LoginChild = { write: (text: string) => void; kill: () => void }
export type LoginEvents = { out: (s: string) => void; err: (s: string) => void; exit: (code: number | null, error?: string) => void }
export type SpawnLogin = (args: string[], env: Record<string, string>, on: LoginEvents) => LoginChild

/** `claude auth login <args>` with pipes, no terminal: `env` on top of clued's own. */
export const spawnLogin: SpawnLogin = (args, env, on) => {
  let ended = false
  const end = (code: number | null, error?: string) => {
    if (ended) return
    ended = true
    process.off('exit', kill)
    on.exit(code, error)
  }
  const child = spawn('claude', ['auth', 'login', ...args], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] })
  // Whatever happens to clued, the CLI (listening on a port, waiting for the browser) goes with it.
  const kill = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
  }
  process.once('exit', kill)
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', on.out)
  child.stderr.on('data', on.err)
  child.stdin.on('error', () => {})
  child.on('error', (e: any) => end(null, e?.code === 'ENOENT' ? 'the claude command is not on PATH' : String(e?.message ?? e)))
  // Its last words are read first ('close'), unless something it started keeps its output open.
  child.on('exit', code => setTimeout(() => end(code), 500).unref())
  child.on('close', code => end(code))
  return { write: text => void (child.stdin.writable && child.stdin.write(text)), kill }
}

// ---- /login and /logout ------------------------------------------------------------------

export type AuthCtx = {
  /** The chat's last message: a card goes after it. */
  after: () => string
  toast: (text: string) => void
  /** A card was added: the chat goes to it. */
  shown: (card: Card) => void
  /** Opens a link in the browser. */
  open: (url: string) => void
  copy: (text: string, note: string) => void
  draw: () => void
  /** Claude at work (its turn, agents, background commands): a restart waits until it isn't. */
  isBusy: () => boolean
  /** A Claude Code is running now. */
  isRunning: () => boolean
  /** Claude Code again on this session: it reads the sign-in afresh, and the conversation goes on. */
  restart: () => void
  /** Several accounts (app/accounts.ts): the one this session runs as, and whether there are others. */
  accounts?: () => { current: string; isDefault: boolean; many: boolean }
  /** Adds an account (its folder, links, MCP servers): the account, or why it can't. */
  addAccount?: (name: string) => Account | string
  /** An account whose first sign-in failed or was cancelled: its folder goes. */
  dropAccount?: (a: Account) => void
  /** What `claude auth status` said of an account, noted for the lists. */
  noted?: (a: Account | undefined, st: AuthStatus) => void
  /** A new session here, as account `name`. */
  useAccount?: (name: string) => void
  /** A variable that signs Claude Code in whatever the account (ANTHROPIC_API_KEY…). */
  override?: () => string | undefined
}

export type AuthIo = {
  spawn: SpawnLogin
  run: RunAuth
  /** How often to look for the browser link the CLI wrote down, and whether Claude's turn is over. */
  pollMs: number
  /** The CLI gave no browser link in this long after its own: clued opens that one. */
  openAfterMs: number
  /** A sign-in left waiting this long is stopped. */
  timeoutMs: number
  tmp: string
}

const DEFAULT_IO: AuthIo = { spawn: spawnLogin, run: runAuth, pollMs: 150, openAfterMs: 3000, timeoutMs: 15 * 60_000, tmp: tmpdir() }

type Running = {
  step: 'running'
  method: Method
  /** Signing in a new account (its own config folder), not this session's. */
  for?: Account
  child: LoginChild
  /** What it printed, and where its temp folder (the browser script, the link it wrote) is. */
  out: string
  err: string
  dir: string
  /** The link to sign in by hand (its page shows a code), and the one the CLI opens the browser on. */
  manual?: string
  manualAt?: number
  auto?: string
  /** The link clued opened. */
  opened?: string
  /** The CLI's last words about a code it didn't take. */
  problem?: string
  /** The code as you paste it: only ever drawn as dots, and only ever sent to the CLI. */
  code: string
  isChecking: boolean
  timers: NodeJS.Timeout[]
}
type Flow = { step: 'choose'; at: number; for?: Account } | { step: 'name'; text: string; problem?: string } | { step: 'logout' } | Running

/** The choice after the ways to sign in: another account, beside this one. */
const ADD = { name: 'Add another account', about: 'its own sign-in, beside this one' }

/** After a sign-in or out: Claude Code restarts with it (once Claude's turn is over), or nothing runs. */
type Restart = 'waiting' | 'done' | 'none'

export class Auth {
  flow: Flow | undefined
  private cards: Cards
  private ctx: AuthCtx
  private io: AuthIo
  constructor(cards: Cards, ctx: AuthCtx, io: Partial<AuthIo> = {}) {
    this.cards = cards
    this.ctx = ctx
    this.io = { ...DEFAULT_IO, ...io }
  }

  /** `/login …` or `/logout`: true when it is one of these. */
  command(cmd: string, arg: string): boolean {
    if (!AUTH_COMMANDS.includes(cmd)) return false
    if (this.flow?.step === 'running') return this.ctx.toast('Signing in already: finish in the browser, or Esc to cancel.'), true
    const word = arg.trim().toLowerCase()
    if (cmd === 'logout') {
      if (word) return this.ctx.toast(USAGE), true
      this.flow = { step: 'logout' }
    } else if (!word) this.flow = { step: 'choose', at: 0 }
    else if (word === 'add' && this.ctx.addAccount) this.flow = { step: 'name', text: '' }
    else if (METHOD_WORDS[word]) this.login(METHOD_WORDS[word]!)
    else this.ctx.toast(USAGE)
    this.ctx.draw()
    return true
  }

  /** The ways to sign in, and another account when accounts can be added (not while signing one in). */
  private choices(f: { for?: Account }) {
    return [...METHODS, ...(!f.for && this.ctx.addAccount ? [ADD] : [])]
  }

  /** Enter on the name: the account is added, then signed in (its folder goes if that doesn't happen). */
  private addNamed() {
    const f = this.flow
    if (f?.step !== 'name') return
    if (!f.text.trim()) return void (f.problem = 'Type a name first: work, a client…')
    const a = this.ctx.addAccount!(f.text)
    if (typeof a === 'string') return void (f.problem = a)
    this.flow = { step: 'choose', at: 0, for: a }
  }

  /** Starts `claude auth login --<method>`, its browser link written down by a script of clued's own. */
  login(method: Method, forAcct?: Account) {
    const dir = mkdtempSync(join(this.io.tmp, 'clued-login-'))
    const script = join(dir, 'open-url')
    writeFileSync(script, '#!/bin/sh\nprintf \'%s\\n\' "$1" > "$CLUED_LOGIN_URL"\n')
    chmodSync(script, 0o755)
    const r: Running = { step: 'running', method, ...(forAcct ? { for: forAcct } : {}), child: { write: () => {}, kill: () => {} }, out: '', err: '', dir, code: '', isChecking: false, timers: [] }
    this.flow = r
    const live = () => this.flow === r
    r.child = this.io.spawn([`--${method}`], { BROWSER: script, CLUED_LOGIN_URL: join(dir, 'url'), ...(forAcct?.dir ? { CLAUDE_CONFIG_DIR: forAcct.dir } : {}) }, {
      out: s => {
        if (!live()) return
        r.out += s
        if (!r.manual && (r.manual = linkIn(r.out))) r.manualAt = Date.now()
        this.ctx.draw()
      },
      err: s => {
        if (!live()) return
        r.err += s
        // A line about the code it didn't take: the box is yours again.
        const line = plain(r.err).split('\n').map(l => l.trim()).filter(Boolean).at(-1)
        if (line && s.includes('\n')) {
          r.problem = line
          r.isChecking = false
          this.ctx.draw()
        }
      },
      exit: (code, error) => {
        if (!live()) return
        this.end(r)
        if (code === 0) return r.for ? this.added(r.for, method) : this.signedIn(method)
        if (r.for) this.ctx.dropAccount?.(r.for)
        this.failed(whyFailed({ code, stdout: r.out, stderr: r.err, ...(error ? { error } : {}) }), r.for)
      },
    })
    // The link the CLI opens the browser on, once its script has written it; or its own, if it never does.
    const look = () => {
      if (!live()) return
      if (!r.auto) {
        try {
          const url = existsSync(join(dir, 'url')) ? readFileSync(join(dir, 'url'), 'utf8').trim() : ''
          if (url) r.auto = url
        } catch {}
      }
      const url = r.auto ?? (r.manual && Date.now() - r.manualAt! >= this.io.openAfterMs ? r.manual : undefined)
      if (url && !r.opened) {
        r.opened = url
        this.ctx.open(url)
        this.ctx.draw()
      }
    }
    r.timers.push(setInterval(look, this.io.pollMs))
    r.timers.push(setTimeout(() => {
      if (!live()) return
      r.child.kill()
      this.end(r)
      if (r.for) this.ctx.dropAccount?.(r.for)
      this.failed('it waited too long for the browser and was stopped', r.for)
    }, this.io.timeoutMs))
    for (const t of r.timers) t.unref()
    this.ctx.draw()
  }

  /** The sign-in is over: the CLI's temp folder goes, and the box is the message box again. */
  private end(r: Running) {
    for (const t of r.timers) clearTimeout(t)
    try {
      rmSync(r.dir, { recursive: true, force: true })
    } catch {}
    r.code = ''
    if (this.flow === r) this.flow = undefined
  }

  /** Esc: the CLI is stopped, nothing changes. */
  cancel() {
    const f = this.flow
    this.flow = undefined
    const gone = f && 'for' in f && f.for
    if (gone) this.ctx.dropAccount?.(gone)
    if (f?.step === 'running') {
      f.child.kill()
      this.end(f)
      this.ctx.toast(gone ? `Cancelled: no account “${gone.name}” was added.` : 'Sign-in cancelled: nothing changed.')
    } else if (gone) this.ctx.toast(`Cancelled: no account “${gone.name}” was added.`)
    else if (f?.step === 'logout') this.ctx.toast('Still signed in: nothing changed.')
    this.ctx.draw()
  }

  /** As clued quits: a sign-in still waiting is stopped. */
  stop() {
    const f = this.flow
    if (f?.step === 'running') {
      f.child.kill()
      this.end(f)
    }
    if (f && 'for' in f && f.for) this.ctx.dropAccount?.(f.for)
    this.flow = undefined
  }

  private card(title: string, about: string, body: (w: number) => Line[], actions?: Card['actions']): Card {
    const card = this.cards.add({ title, about, after: this.ctx.after(), body, ...(actions ? { actions } : {}) })
    this.ctx.shown(card)
    return card
  }

  /** Redraws the card, or brings it back when a restart on a new session cleared the cards. */
  private redo(card: Card): Card {
    if (this.cards.list.includes(card)) this.cards.redo(card.id)
    else card = this.cards.add({ title: card.title, about: card.about, after: card.after, body: card.body, ...(card.actions ? { actions: card.actions } : {}) })
    return card
  }

  /** A new account signed in: noted, and a session as it is one click (or /account) away. */
  private added(a: Account, method: Method) {
    let status: AuthStatus | undefined
    const start = () => this.ctx.useAccount?.(a.name)
    let card = this.card('login', `added the account ${a.name} · ${METHODS.find(m => m.id === method)!.name}`, w => {
      const who = status ? signedInLine(status).replace(/^Signed in as /, '') : ''
      const out = wrap([{ text: `✔ Added the account “${a.name}”${who ? `: ${who}` : ''}.`, style: { fg: C.green } }], w)
      out.push(...wrap([{ text: `This session stays on ${this.ctx.accounts?.().current ?? 'its account'}. `, style: { fg: C.gray } }, { text: `/account ${a.name}`, style: { fg: C.cyan }, action: start }, { text: ' starts one as it here, and ', style: { fg: C.gray } }, { text: `clued --account ${a.name}`, style: { fg: C.cyan } }, { text: ' in a shell.', style: { fg: C.gray } }], w))
      return out
    }, [{ label: `→ Start a session as ${a.name} here`, run: start }])
    this.io.run(['status', '--json'], r => {
      status = parseStatus(r.stdout)
      if (status) this.ctx.noted?.(a, status)
      card = this.redo(card)
    }, a.dir ? { CLAUDE_CONFIG_DIR: a.dir } : undefined)
  }

  private signedIn(method: Method) {
    let status: AuthStatus | undefined
    let restart: Restart | undefined
    let card = this.card('login', `signed in with ${METHODS.find(m => m.id === method)!.name}`, w => doneLines(status ? signedInLine(status) : 'Signed in.', restart, w, 'in'))
    this.io.run(['status', '--json'], r => {
      status = parseStatus(r.stdout)
      if (status) this.ctx.noted?.(undefined, status)
      card = this.redo(card)
    })
    this.restartWhenIdle('in', to => {
      restart = to
      card = this.redo(card)
    })
  }

  private failed(why: string, forAcct?: Account) {
    const said = /^Couldn't log in/.test(why) ? why : `Couldn't log in: ${why}`
    const after = forAcct ? `No account “${forAcct.name}” was added. /login add tries again.` : 'Nothing changed. /login tries again.'
    this.card('login', 'the sign-in failed', w => wrap([{ text: `✘ ${said}`, style: { fg: C.red } }], w).concat(wrap([{ text: after, style: { fg: C.gray } }], w)), [{ label: forAcct ? '→ /login add' : '→ /login', run: () => this.command('login', forAcct ? 'add' : '') }])
    this.ctx.toast(`Sign-in failed: ${clip(why, 80)}`)
  }

  /** Claude Code starts again on this session once nothing runs, so it uses the sign-in as it is now. */
  private restartWhenIdle(way: 'in' | 'out', said: (r: Restart) => void) {
    const head = way === 'in' ? 'Signed in' : 'Logged out'
    if (!this.ctx.isRunning()) {
      this.ctx.toast(`${head}: Claude Code uses it from your next message.`)
      return said('none')
    }
    const go = (later: boolean) => {
      this.ctx.restart()
      this.ctx.toast(later ? `Claude Code restarted ${way === 'in' ? 'with the new sign-in' : 'signed out'}.` : `${head}: Claude Code restarted ${way === 'in' ? 'with it' : 'signed out'}.`)
      said('done')
    }
    if (!this.ctx.isBusy()) return go(false)
    this.ctx.toast(`${head}: Claude Code restarts once Claude's work is over.`)
    said('waiting')
    const wait = () => (this.ctx.isBusy() ? void setTimeout(wait, this.io.pollMs).unref() : go(true))
    setTimeout(wait, this.io.pollMs).unref()
  }

  /** y on the question: `claude auth logout`, then Claude Code restarts signed out. */
  private logout() {
    this.flow = undefined
    let ran: Ran | undefined
    let restart: Restart | undefined
    let card = this.card('logout', 'claude auth logout', w => {
      if (!ran) return [[{ text: 'Logging out…', style: { fg: C.faint, italic: true } }]]
      if (ran.code !== 0) return wrap([{ text: `✘ Couldn't log out: ${whyFailed(ran).replace(/^Couldn't log out: /, '')}`, style: { fg: C.red } }], w)
      const acc = this.ctx.accounts?.()
      return doneLines(acc?.many ? `Logged out of the account “${acc.current}”. Its sessions can't talk to Claude until you sign in again: /login.` : 'Logged out of Claude Code on this machine. clued can\'t talk to Claude until you sign in again: /login.', restart, w, 'out')
    }, [{ label: '→ /login', run: () => this.command('login', '') }])
    this.io.run(['logout'], r => {
      ran = r
      card = this.redo(card)
      if (r.code !== 0) return this.ctx.toast(`Couldn't log out: ${clip(whyFailed(r), 80)}`)
      this.restartWhenIdle('out', to => {
        restart = to
        card = this.redo(card)
      })
    })
    this.ctx.draw()
  }

  /** /status's Account row, from `claude auth status --json`: undefined when the CLI can't say. */
  account(done: (line: string | undefined) => void) {
    this.io.run(['status', '--json'], r => {
      const st = parseStatus(r.stdout)
      done(st ? accountLine(st) : undefined)
    })
  }

  // ---- Keys and the box ----

  /** A key while a step is up: true when it took it (it takes them all, but the chat's scroll keys). */
  key(k: string): boolean {
    const f = this.flow
    if (!f) return false
    if (k === '\x1b[5~' || k === '\x1b[6~') return false
    if (k === '\x1b' || k === '\x03') return this.cancel(), true
    if (f.step === 'choose') {
      const n = this.choices(f).length
      if (k === '\x1b[A') f.at = (f.at + n - 1) % n
      else if (k === '\x1b[B' || k === '\t') f.at = (f.at + 1) % n
      else if (/^[1-9]$/.test(k) && Number(k) <= n) f.at = Number(k) - 1
      if (k === '\r' || (/^[1-9]$/.test(k) && Number(k) <= n)) return this.pick(f.at), true
    } else if (f.step === 'name') {
      if (k === '\r') this.addNamed()
      else if (k === '\x7f' || k === '\b') f.text = f.text.slice(0, -1)
      else if (k === '\x15' || k === '\x17') f.text = ''
      else if (!/[\x00-\x1f\x7f]/.test(k)) this.paste(k)
    } else if (f.step === 'logout') {
      if (k === 'y' || k === 'Y') return this.logout(), true
      if (k === 'n' || k === 'N') return this.cancel(), true
    } else {
      if (k === '\r') return this.sendCode(), true
      if (k === '\x7f' || k === '\b') f.code = f.code.slice(0, -1)
      else if (k === '\x15' || k === '\x17' || k === '\x1b\x7f' || k === '\x1b\b') f.code = ''
      else if (!/[\x00-\x1f\x7f]/.test(k)) this.paste(k)
    }
    this.ctx.draw()
    return true
  }

  /** Pasted text: the code, when one is wanted (spaces and line breaks dropped); swallowed in the other steps. */
  paste(text: string): boolean {
    const f = this.flow
    if (!f) return false
    if (f.step === 'name') {
      f.text = (f.text + plain(text).replace(/[\r\n\t]+/g, ' ')).slice(0, 40)
      f.problem = undefined
      this.ctx.draw()
    } else if (f.step === 'running') {
      f.code += plain(text).replace(/\s+/g, '')
      f.problem = undefined
      this.ctx.draw()
    }
    return true
  }

  /** Choice `at` on the first step: a way to sign in (this session's account, or the one being added), or another account. */
  private pick(at: number) {
    const f = this.flow
    if (f?.step !== 'choose') return
    if (at >= METHODS.length) {
      this.flow = { step: 'name', text: '' }
      return this.ctx.draw()
    }
    this.login(METHODS[at]!.id, f.for)
  }

  private sendCode() {
    const f = this.flow
    if (f?.step !== 'running') return
    if (!f.code) return this.ctx.toast('Paste the code the browser shows, then Enter. Esc cancels.')
    f.child.write(`${f.code}\n`)
    f.code = ''
    f.problem = undefined
    f.isChecking = true
    this.ctx.draw()
  }

  /** The input box while a code is wanted: its label and hint, and the code as dots. */
  box(): { label: string; hint: string; dots: string } | undefined {
    const f = this.flow
    if (f?.step === 'name') return { label: ' a name for the account ', hint: 'work, a client… · Enter goes on · Esc cancels', dots: f.text }
    if (f?.step !== 'running') return undefined
    return { label: ' sign-in code · hidden ', hint: 'Paste the code from the browser · Enter sends · Esc cancels', dots: '•'.repeat(cells(f.code)) }
  }

  /** What goes above the input box while a step is up. */
  panel(w: number): Line[] {
    const f = this.flow
    if (!f) return []
    const edge = { fg: C.cyan }
    const bar: Span = { text: '│ ', style: edge }
    const close: Span = { text: ' ✕ ', style: { bold: true }, action: () => this.cancel() }
    const head = (title: string, about: string): Line => {
      const lead: Line = [{ text: '╭─ ', style: edge }, { text: title, style: { fg: C.cyan, bold: true } }]
      const used = cells('╭─ ') + cells(title)
      const a = clip(about, Math.max(0, w - used - cells(close.text)))
      return [...lead, { text: a, style: { fg: C.gray } }, pad(Math.max(0, w - used - cells(a) - cells(close.text))), close]
    }
    const foot = (spans: Span[]): Line => [{ text: '╰─ ', style: edge }, ...spans]
    const text = (spans: Span[]) => wrap(spans, Math.max(10, w - 2)).map(l => [bar, ...l])
    const acc = this.ctx.accounts?.()
    if (f.step === 'name') {
      const L: Line[] = [head('Add another account', ' · a Claude Code sign-in of its own')]
      L.push(...text([{ text: 'Its sessions run signed in as it, beside your other accounts\' sessions. It shares your settings, CLAUDE.md, skills, agents, commands, hooks and plugins; your MCP servers are copied once.', style: { fg: C.gray } }]))
      const v = this.ctx.override?.()
      if (v) L.push(...text([{ text: `⚠ ${v} is set: Claude Code signs in with it whatever the account, so every account would use it.`, style: { fg: C.yellow } }]))
      if (f.problem) L.push(...text([{ text: `⚠ ${f.problem}`, style: { fg: C.yellow } }]))
      L.push(foot([{ text: clip('Type its name below · Enter goes on · Esc cancel', w - 3), style: { fg: C.faint } }]))
      return L
    }
    if (f.step === 'choose') {
      const L: Line[] = [f.for ? head(`Sign in as ${f.for.name}`, ' · its own sign-in, separate from your others') : head('Sign in to Claude Code', acc?.many ? ` · the account “${acc.current}”` : ' · plain claude too, on this machine')]
      const list = this.choices(f)
      const nameW = Math.max(...list.map(m => cells(m.name))) + 3
      list.forEach((m, i) => {
        const isOn = i === f.at
        const act = () => this.pick(i)
        const lead = `${isOn ? '▸' : ' '} ${i + 1}. `
        L.push([
          bar,
          { text: lead, style: isOn ? { fg: C.cyan, bold: true } : { fg: C.gray }, action: act },
          { text: m.name, style: isOn ? { fg: C.cyan, bold: true } : { bold: true }, action: act },
          { ...pad(nameW - cells(m.name)), action: act },
          { text: clip(m.about, Math.max(0, w - 2 - cells(lead) - nameW)), style: { fg: C.gray }, action: act },
        ])
      })
      L.push(foot([{ text: clip('↑↓ choose · Enter sign in · Esc cancel', w - 3), style: { fg: C.faint } }]))
      return L
    }
    if (f.step === 'logout') {
      const q = acc?.many ? `Log out of the account “${acc.current}”?` : 'Log out of Claude Code on this machine?'
      const about = !acc?.many ? 'This signs out plain claude too.' : acc.isDefault ? 'This signs out plain claude too; your other accounts stay signed in.' : 'Your other accounts, and plain claude, stay signed in.'
      return [
        [{ text: '╭─ ', style: { fg: C.yellow } }, { text: q, style: { fg: C.yellow, bold: true } }],
        ...wrap([{ text: about, style: { fg: C.gray } }], Math.max(10, w - 2)).map(l => [{ text: '│ ', style: { fg: C.yellow } }, ...l]),
        [
          { text: '╰─ ', style: { fg: C.yellow } },
          { text: ' Log out (y) ', style: { bg: C.red, fg: 16, bold: true }, action: () => this.logout() },
          pad(2),
          { text: ' Keep (n) ', style: { bg: C.green, fg: 16, bold: true }, action: () => this.cancel() },
        ],
      ]
    }
    const name = METHODS.find(m => m.id === f.method)!.name
    const L: Line[] = [head(f.for ? `Signing in as ${f.for.name}` : 'Signing in', ` · ${name}`)]
    if (!f.manual) L.push(...text([{ text: 'Starting claude auth login…', style: { fg: C.faint, italic: true } }]))
    else {
      L.push(...text([{ text: f.opened ? 'Your browser opened to sign in: clued goes on by itself once you have.' : 'Opening your browser to sign in…', style: { fg: C.white } }]))
      L.push(...text([{ text: 'If it didn\'t open, or can\'t come back here, open this link and paste the code its last page shows below:', style: { fg: C.gray } }]))
      const open = () => this.ctx.open(f.manual!)
      L.push(...text([{ text: f.manual, style: { fg: C.blue, underline: true }, action: open }]))
    }
    if (f.problem) L.push(...text([{ text: `⚠ ${f.problem}`, style: { fg: C.yellow } }]))
    if (f.isChecking) L.push(...text([{ text: 'Checking the code…', style: { fg: C.faint, italic: true } }]))
    const tips: Span[] = []
    if (f.manual) tips.push({ text: 'open link', style: { fg: C.cyan }, action: () => this.ctx.open(f.manual!) }, { text: ' · ', style: { fg: C.faint } }, { text: 'copy link', style: { fg: C.cyan }, action: () => this.ctx.copy(f.manual!, 'the sign-in link') }, { text: ' · ', style: { fg: C.faint } })
    tips.push({ text: 'Esc cancel', style: { fg: C.faint }, action: () => this.cancel() })
    L.push(foot(tips))
    return L
  }
}

/** A finished sign-in or out, and the restart that puts it in force. */
function doneLines(said: string, restart: Restart | undefined, w: number, way: 'in' | 'out'): Line[] {
  const out: Line[] = wrap([{ text: `✔ ${said}`, style: { fg: way === 'in' ? C.green : C.white } }], w)
  const r =
    restart === 'waiting' ? { text: `Claude Code restarts ${way === 'in' ? 'with the new sign-in' : 'signed out'} once Claude's work is over.`, style: { fg: C.yellow } }
    : restart === 'done' ? { text: `Claude Code restarted on this session ${way === 'in' ? 'with the new sign-in' : 'signed out'}; the conversation goes on.`, style: { fg: C.gray } }
    : restart === 'none' ? { text: `Claude Code isn't running: it starts ${way === 'in' ? 'with the new sign-in' : 'signed out'} with your next message.`, style: { fg: C.gray } }
    : undefined
  if (r) out.push(...wrap([r], w))
  return out
}
