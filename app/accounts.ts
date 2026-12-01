// Several Claude accounts: each one a Claude Code config folder of its own (CLAUDE_CONFIG_DIR), so a
// session runs signed in as the account it started with, next to sessions of the others.
//
// The default account ("personal") is Claude Code as it always was here: CLAUDE_CONFIG_DIR unset, its
// folder ~/.claude. Setting the variable to ~/.claude instead would not be the same: Claude Code then
// keeps its sign-in under another Keychain name and reads .claude.json from the folder, not the home
// folder, and so looks signed out. Each other account is ~/.claude-accounts/<name>/ (0700; outside
// ~/.clued, so that deleting ~/.clued never signs anyone out), with clued-account.json saying who it is.
//
// An account shares your settings, CLAUDE.md, skills, agents, commands, output styles, hooks and plugins
// with ~/.claude through symlinks (SHARED), and nothing else: its sign-in, .claude.json, sessions and
// history are its own. Your MCP servers (.claude.json's mcpServers) are copied once as it is added.
// Claude Code saves settings.json by writing a new file over the link: then the account has a copy of
// its own, which `clued accounts` shows (with how it differs) and `clued accounts relink` puts back.

import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { writeAtomic } from './atomic.ts'

/** The account Claude Code's own folder is: CLAUDE_CONFIG_DIR unset. */
export const DEFAULT_NAME = 'personal'
/** What an account shares with ~/.claude (symlinks); anything else is its own. */
export const SHARED = ['settings.json', 'settings.local.json', 'CLAUDE.md', 'skills', 'agents', 'commands', 'output-styles', 'hooks', 'plugins']
const MARKER = 'clued-account.json'
/** What the marker becomes when `clued accounts rm` keeps the folder: no longer listed, back with /login add. */
const REMOVED = 'clued-account.removed.json'

export type Account = {
  name: string
  /** Its config folder; undefined for the default account (CLAUDE_CONFIG_DIR unset, ~/.claude). */
  dir?: string
  email?: string
  plan?: string
  org?: string
  addedAt?: number
}

export const accountsDir = (home = homedir()) => join(home, '.claude-accounts')
/** Where the default account's sign-in details are noted (it has no marker of its own: ~/.claude isn't clued's). */
const defaultNote = (home: string) => join(home, '.clued', 'default-account.json')

/** Claude Code's config folder for this environment: CLAUDE_CONFIG_DIR, else ~/.claude. */
export const claudeHome = (env: NodeJS.ProcessEnv = process.env, home = homedir()) => env.CLAUDE_CONFIG_DIR || join(home, '.claude')
/** An account's config folder. */
export const homeOf = (a: Account, home = homedir()) => a.dir ?? join(home, '.claude')

/** A name as an account's folder takes it: lowercase letters, digits and dashes, up to 32. */
export function slug(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '')
}

const readJson = (path: string): Record<string, any> | undefined => {
  try {
    const v = JSON.parse(readFileSync(path, 'utf8'))
    return v && typeof v === 'object' ? v : undefined
  } catch {
    return undefined
  }
}
const details = (m: Record<string, any> | undefined) => ({
  ...(typeof m?.email === 'string' && m.email ? { email: m.email } : {}),
  ...(typeof m?.plan === 'string' && m.plan ? { plan: m.plan } : {}),
  ...(typeof m?.org === 'string' && m.org ? { org: m.org } : {}),
  ...(typeof m?.addedAt === 'number' ? { addedAt: m.addedAt } : {}),
})

/** The accounts: the default one first, then those added, by name. */
export function listAccounts(home = homedir()): Account[] {
  const out: Account[] = [{ name: DEFAULT_NAME, ...details(readJson(defaultNote(home))) }]
  let names: string[] = []
  try {
    names = readdirSync(accountsDir(home)).sort()
  } catch {}
  for (const n of names) {
    const dir = join(accountsDir(home), n)
    const m = readJson(join(dir, MARKER))
    if (m && n === slug(n) && n !== DEFAULT_NAME) out.push({ name: n, dir, ...details(m) })
  }
  return out
}

export const findAccount = (name: string, home = homedir()) => listAccounts(home).find(a => a.name === slug(name) && slug(name) !== '')

/** The account this environment runs as (its CLAUDE_CONFIG_DIR); a folder clued didn't add is named after itself. */
export function currentAccount(env: NodeJS.ProcessEnv = process.env, home = homedir()): Account {
  const dir = env.CLAUDE_CONFIG_DIR
  const all = listAccounts(home)
  if (!dir) return all[0]!
  const real = (p: string) => {
    try {
      return realpathSync(p)
    } catch {
      return p
    }
  }
  return all.find(a => a.dir && real(a.dir) === real(dir)) ?? { name: dir.replace(/\/+$/, '').split('/').pop() || dir, dir }
}

/**
 * The environment a `claude` runs in as account `a`: `base` with its CLAUDE_CONFIG_DIR, or without the
 * variable for the default account. Every claude clued starts (the session, /btw, plugin and auth
 * commands, the status line) gets this, through process.env (useAccount) or by name (a sign-in of
 * another account).
 */
export function claudeEnv(a: Account, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const { CLAUDE_CONFIG_DIR: _, ...rest } = base
  return a.dir ? { ...rest, CLAUDE_CONFIG_DIR: a.dir } : rest
}

/** Runs as account `a` from now on: Claude Code and everything clued starts inherit it (claudeEnv). */
export function useAccount(a: Account, env: NodeJS.ProcessEnv = process.env) {
  const next = claudeEnv(a, env)
  if (next.CLAUDE_CONFIG_DIR) env.CLAUDE_CONFIG_DIR = next.CLAUDE_CONFIG_DIR
  else delete env.CLAUDE_CONFIG_DIR
}

/** A variable that signs Claude Code in whatever its folder: every account would use it. */
export function overrideVar(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'].find(k => !!env[k])
}

/** What `claude auth status --json` said of an account, noted for `clued ls` and the others. */
export function noteDetails(a: Account, d: { email?: string | null; plan?: string; org?: string | null }, home = homedir()) {
  const path = a.dir ? join(a.dir, MARKER) : defaultNote(home)
  // A config folder clued didn't add (your own CLAUDE_CONFIG_DIR) isn't written to.
  if (a.dir && !existsSync(path)) return
  const was = readJson(path) ?? {}
  const next = { ...was, ...(a.dir ? { name: a.name } : {}), email: d.email ?? undefined, plan: d.plan || undefined, org: d.org ?? undefined }
  if (JSON.stringify(next) === JSON.stringify(was)) return
  mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 })
  writeAtomic(path, JSON.stringify(next, null, 2) + '\n', 0o600)
}

/**
 * Adds account `name`: its folder (0700), the links to what it shares, your MCP servers copied, and
 * its marker. A string says why it can't.
 */
export function addAccount(name: string, home = homedir(), now = Date.now()): Account | string {
  const n = slug(name)
  if (!n) return 'A name needs a letter or a digit.'
  if (n === DEFAULT_NAME) return `“${DEFAULT_NAME}” is your first account already (Claude Code's own ~/.claude).`
  const dir = join(accountsDir(home), n)
  // A folder `clued accounts rm` left (its sessions): the account comes back with them.
  const again = existsSync(join(dir, REMOVED))
  if (existsSync(dir) && !again) return `There's an account “${n}” already${readJson(join(dir, MARKER)) ? '' : ` (${dir} is there, but not clued's)`}.`
  mkdirSync(accountsDir(home), { recursive: true, mode: 0o700 })
  if (!again) mkdirSync(dir, { mode: 0o700 })
  const base = join(home, '.claude')
  for (const item of SHARED) if (has(join(base, item)) && !has(join(dir, item))) symlinkSync(join(base, item), join(dir, item))
  // Your MCP servers, as Claude Code keeps them for the default account (~/.claude.json), copied once.
  const servers = readJson(join(home, '.claude.json'))?.mcpServers
  if (!again && servers && typeof servers === 'object' && Object.keys(servers).length) writeAtomic(join(dir, '.claude.json'), JSON.stringify({ mcpServers: servers }, null, 2) + '\n', 0o600)
  writeAtomic(join(dir, MARKER), JSON.stringify({ name: n, addedAt: now }, null, 2) + '\n', 0o600)
  if (again) rmSync(join(dir, REMOVED), { force: true })
  return { name: n, dir, addedAt: now }
}

/** An account's folder goes, and its sign-in with it (links are removed, never followed). */
export function deleteAccount(a: Account) {
  if (!a.dir || !existsSync(join(a.dir, MARKER))) throw new Error(`${a.name} isn't an account clued added`)
  rmSync(a.dir, { recursive: true, force: true })
}

/** An account no longer listed; its folder (its sessions, history) stays, and /login add with its name brings it back. */
export function forgetAccount(a: Account) {
  if (!a.dir || !existsSync(join(a.dir, MARKER))) throw new Error(`${a.name} isn't an account clued added`)
  renameSync(join(a.dir, MARKER), join(a.dir, REMOVED))
}

const has = (p: string) => {
  try {
    lstatSync(p)
    return true
  } catch {
    return false
  }
}

/**
 * How each shared item stands in account `a`: ok (linked), own (a copy of its own: Claude Code wrote
 * over the link), unshared (~/.claude has it now, the account doesn't), elsewhere (a link to somewhere else).
 */
export type LinkState = { item: string; state: 'ok' | 'own' | 'unshared' | 'elsewhere' }
export function linkStates(a: Account, home = homedir()): LinkState[] {
  if (!a.dir) return []
  const out: LinkState[] = []
  for (const item of SHARED) {
    const p = join(a.dir, item)
    const target = join(home, '.claude', item)
    let st: ReturnType<typeof lstatSync> | undefined
    try {
      st = lstatSync(p)
    } catch {}
    if (!st) {
      if (has(target)) out.push({ item, state: 'unshared' })
    } else if (st.isSymbolicLink()) out.push({ item, state: readlinkSync(p) === target ? 'ok' : 'elsewhere' })
    else out.push({ item, state: 'own' })
  }
  return out
}

/** Links `item` of account `a` to ~/.claude again; a copy of its own is kept beside it as <item>.own. */
export function relink(a: Account, item: string, home = homedir()): string {
  if (!a.dir) return `${a.name} is ~/.claude itself: nothing to link.`
  if (!SHARED.includes(item)) return `${item} isn't shared (${SHARED.join(', ')} are).`
  const p = join(a.dir, item)
  const target = join(home, '.claude', item)
  if (!has(target)) return `~/.claude has no ${item} to link to.`
  if (has(p)) {
    if (lstatSync(p).isSymbolicLink() && readlinkSync(p) === target) return `${item} is linked already.`
    renameSync(p, `${p}.own`)
  }
  symlinkSync(target, p)
  return ''
}

/** How an account's own copy of a shared file differs from ~/.claude's: its lines (+) and the shared ones (-). */
export function ownDiff(a: Account, item: string, home = homedir(), max = 8): string[] {
  if (!a.dir) return []
  const read = (p: string) => {
    try {
      return statSync(p).isFile() ? readFileSync(p, 'utf8').split('\n') : undefined
    } catch {
      return undefined
    }
  }
  const own = read(join(a.dir, item))
  const shared = read(join(home, '.claude', item))
  if (!own || !shared) return []
  const ownSet = new Set(own.map(l => l.trim()))
  const sharedSet = new Set(shared.map(l => l.trim()))
  const out = [...own.filter(l => l.trim() && !sharedSet.has(l.trim())).map(l => `+ ${l.trim()}`), ...shared.filter(l => l.trim() && !ownSet.has(l.trim())).map(l => `- ${l.trim()}`)]
  return out.length > max ? [...out.slice(0, max - 1), `… ${out.length - max + 1} more lines`] : out
}

const mangle = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-')

/**
 * The account whose Claude Code has session `sid` for folder `cwd`: the one ~/.clued/sessions/<sid>.json
 * noted (Kept.account) if its folder still has the session, else whichever account's has it.
 */
export function sessionAccount(sid: string, cwd: string, home = homedir()): Account | undefined {
  const all = listAccounts(home)
  const holds = (a: Account) => existsSync(join(homeOf(a, home), 'projects', mangle(cwd), `${sid}.jsonl`))
  const noted = /^[\w-]+$/.test(sid) ? readJson(join(home, '.clued', 'sessions', `${sid}.json`))?.account : undefined
  const cached = all.find(a => a.name === noted)
  return cached && holds(cached) ? cached : all.find(holds)
}

/** The newest session in folder `cwd`, of any account: what -c goes on with. */
export function lastSessionAnywhere(cwd: string, home = homedir()): { id: string; account: Account } | undefined {
  let best: { id: string; account: Account; mtime: number } | undefined
  for (const a of listAccounts(home)) {
    const dir = join(homeOf(a, home), 'projects', mangle(cwd))
    let files: string[] = []
    try {
      files = readdirSync(dir).filter(f => f.endsWith('.jsonl'))
    } catch {}
    for (const f of files) {
      try {
        const mtime = statSync(join(dir, f)).mtimeMs
        if (!best || mtime > best.mtime) best = { id: f.slice(0, -6), account: a, mtime }
      } catch {}
    }
  }
  return best && { id: best.id, account: best.account }
}

/** "work · work@example.com · Claude Team": an account as the lists head it. */
export const accountHead = (a: Pick<Account, 'name' | 'email' | 'plan'>) => [a.name, a.email ?? '', a.plan ?? ''].filter(Boolean).join(' · ')
