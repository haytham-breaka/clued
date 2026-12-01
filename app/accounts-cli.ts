// `clued accounts`: your Claude accounts (app/accounts.ts), in the shell.
//
//   clued accounts                     each account (name · email · plan), its folder, its sessions running, and
//                                      any shared file it has a copy of its own of (with how it differs)
//   clued accounts add <name>          adds one and signs it in (claude auth login, in this window)
//   clued accounts rm <name> [--delete]  signs it out and stops listing it; its folder (its sessions) stays,
//                                      unless --delete; refused while a session of it runs
//   clued accounts relink <name> [item]  shares an item with ~/.claude again (its own copy kept as <item>.own)

import { homedir } from 'node:os'
import { addAccount, claudeEnv, deleteAccount, findAccount, forgetAccount, homeOf, linkStates, listAccounts, noteDetails, overrideVar, ownDiff, relink, SHARED } from './accounts.ts'
import type { Account } from './accounts.ts'
import { headText, tilde } from './background.ts'
import type { Paint } from './background.ts'
import type { Entry } from './run-dir.ts'
import { parseStatus, planOf } from './login.ts'

export type AccountsIo = {
  /** `claude auth <args>` as account `a`: its exit status and output. `inherit`: in this window (a sign-in). */
  auth: (args: string[], env: NodeJS.ProcessEnv, inherit?: boolean) => { code: number | null; stdout: string }
  out: (s: string) => void
  env?: NodeJS.ProcessEnv
  home?: string
}

/** The sessions running as account `a` (an entry with no account runs as the default one). */
const holders = (a: Account, live: Entry[], all: Account[]) => live.filter(e => (e.account ?? all[0]!.name) === a.name)

/** `clued accounts …`: its exit status. */
export function accountsCommand(args: string[], live: Entry[], p: Paint, io: AccountsIo): number {
  const home = io.home ?? homedir()
  const env = io.env ?? process.env
  const [verb, name, ...rest] = args
  const all = listAccounts(home)
  const find = (n: string | undefined) => {
    const a = n ? findAccount(n, home) : undefined
    if (!a) io.out(`${n ? `No account “${n}”` : 'Which account?'}: ${all.map(x => x.name).join(', ')}.\n`)
    return a
  }
  const warn = () => {
    const v = overrideVar(env)
    if (v) io.out(p.yellow(`⚠ ${v} is set: Claude Code signs in with it whatever the account, so every account uses it.\n`))
  }

  if (!verb || verb === 'ls' || verb === 'list') {
    const L: string[] = [p.bold(`${all.length} Claude account${all.length === 1 ? '' : 's'}`), '']
    for (const a of all) {
      const n = holders(a, live, all).length
      L.push(headText(a, p), `  ${p.dim(tilde(homeOf(a, home), home))}${n ? ` · ${n} session${n === 1 ? '' : 's'} running` : ''}${a.dir ? '' : p.dim(' · Claude Code\'s own folder, plain claude too')}`)
      for (const s of linkStates(a, home)) {
        if (s.state === 'ok') continue
        if (s.state === 'own') {
          L.push(p.yellow(`  ⚠ ${s.item} is a copy of its own now (Claude Code wrote it), not ~/.claude's:`))
          for (const d of ownDiff(a, s.item, home)) L.push(`      ${d.startsWith('+') ? p.green(d) : d.startsWith('-') ? p.yellow(d) : p.dim(d)}`)
        } else L.push(p.yellow(`  ⚠ ${s.item} ${s.state === 'unshared' ? 'is in ~/.claude, not shared with it yet' : 'links somewhere else'}:`))
        L.push(`    ${p.cyan(`clued accounts relink ${a.name} ${s.item}`)} shares ~/.claude's${s.state === 'own' ? ` (its copy kept as ${s.item}.own)` : ''}`)
      }
      L.push('')
    }
    L.push(`${p.cyan('clued --account <name>')} starts a session as one · ${p.cyan('/account <name>')} in clued does too`)
    L.push(`${p.cyan('clued accounts add <name>')} (or ${p.cyan('/login add')}) adds one · ${p.cyan('clued accounts rm <name>')} signs one out`)
    io.out(L.join('\n') + '\n')
    warn()
    return 0
  }

  if (verb === 'add') {
    if (!name) return io.out('clued accounts add takes a name: work, a client…\n'), 2
    warn()
    const a = addAccount(name, home)
    if (typeof a === 'string') return io.out(`${a}\n`), 1
    io.out(`Signing in as ${p.bold(a.name)} (its own sign-in, in ${tilde(a.dir!, home)})…\n`)
    const login = io.auth(['login', ...rest], claudeEnv(a, env), true)
    if (login.code !== 0) {
      deleteAccount(a)
      return io.out(`The sign-in didn't finish: no account “${a.name}” was added.\n`), 1
    }
    const st = parseStatus(io.auth(['status', '--json'], claudeEnv(a, env)).stdout)
    if (st) noteDetails(a, { email: st.email ?? null, plan: planOf(st), org: st.orgName ?? null }, home)
    const got = findAccount(a.name, home) ?? a
    io.out(`${p.green(`✔ Added the account “${a.name}”`)}${got.email ? `: ${[got.email, got.plan, got.org].filter(Boolean).join(' · ')}` : ''}.\n${p.cyan(`clued --account ${a.name}`)} starts a session as it.\n`)
    return 0
  }

  if (verb === 'rm' || verb === 'remove') {
    const a = find(name)
    if (!a) return 1
    if (!a.dir) return io.out(`“${a.name}” is Claude Code's own account (~/.claude), not one clued added: /logout in clued signs it out.\n`), 1
    const running = holders(a, live, all)
    if (running.length) return io.out(`${running.length} session${running.length === 1 ? '' : 's'} of ${a.name} still run${running.length === 1 ? 's' : ''} (${running.map(e => e.hid.slice(0, 4)).join(', ')}): clued stop <id> first.\n`), 1
    const out = io.auth(['logout'], claudeEnv(a, env))
    if (out.code !== 0) io.out(p.yellow(`claude auth logout didn't say it signed out (exit ${out.code}); going on.\n`))
    if (rest.includes('--delete')) {
      deleteAccount(a)
      io.out(`Removed the account “${a.name}”, and its folder with its sessions.\n`)
    } else {
      forgetAccount(a)
      io.out(`Signed out and removed the account “${a.name}”. Its folder stays, with its sessions: ${tilde(a.dir, home)} (${p.cyan(`clued accounts rm ${a.name} --delete`)} would have deleted it; ${p.cyan(`clued accounts add ${a.name}`)} brings it back).\n`)
    }
    return 0
  }

  if (verb === 'relink') {
    const a = find(name)
    if (!a) return 1
    const items = rest.length ? rest : linkStates(a, home).filter(s => s.state !== 'ok').map(s => s.item)
    if (!items.length) return io.out(`${a.name} shares ${SHARED.join(', ')} with ~/.claude already (what ~/.claude has of them).\n`), 0
    let code = 0
    for (const item of items) {
      const why = relink(a, item, home)
      if (why) (code = 1), io.out(`${why}\n`)
      else io.out(`${item}: shared with ~/.claude again.\n`)
    }
    return code
  }

  io.out(`clued accounts [add <name> | rm <name> [--delete] | relink <name> [item]]\n`)
  return 2
}
