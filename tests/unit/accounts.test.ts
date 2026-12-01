import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accountHead, accountsDir, addAccount, claudeEnv, claudeHome, currentAccount, DEFAULT_NAME, deleteAccount, findAccount, forgetAccount, homeOf, lastSessionAnywhere, linkStates, listAccounts, noteDetails, overrideVar, ownDiff, relink, sessionAccount, slug, useAccount } from '../../app/accounts.ts'
import { accountsCommand } from '../../app/accounts-cli.ts'
import type { AccountsIo } from '../../app/accounts-cli.ts'
import { PLAIN } from '../../app/background.ts'
import type { Entry } from '../../app/run-dir.ts'

/** A temp home with a ~/.claude that has settings, CLAUDE.md, skills, and MCP servers in ~/.claude.json. */
function home() {
  const h = mkdtempSync(join(tmpdir(), 'clued-accounts-'))
  mkdirSync(join(h, '.claude', 'skills', 'x'), { recursive: true })
  writeFileSync(join(h, '.claude', 'settings.json'), '{\n  "model": "opus"\n}\n')
  writeFileSync(join(h, '.claude', 'CLAUDE.md'), 'Be brief.\n')
  writeFileSync(join(h, '.claude.json'), JSON.stringify({ mcpServers: { docs: { command: 'docs-mcp' } }, oauthAccount: { emailAddress: 'secret@example.com' } }))
  return { h, done: () => rmSync(h, { recursive: true, force: true }) }
}

const session = (dir: string, cwd: string, sid: string, mtime?: number) => {
  const d = join(dir, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, `${sid}.jsonl`), '{}\n')
  if (mtime) utimesSync(join(d, `${sid}.jsonl`), mtime / 1000, mtime / 1000)
}

describe('accounts', () => {
  test('slug: lowercase letters, digits and dashes', () => {
    assert.equal(slug('  Work Stuff! '), 'work-stuff')
    assert.equal(slug('Client/ACME 2'), 'client-acme-2')
    assert.equal(slug('!!!'), '')
    assert.equal(slug('a'.repeat(31) + ' b'), 'a'.repeat(31))
  })

  test('one account at first: personal, Claude Code\'s own ~/.claude', () => {
    const { h, done } = home()
    assert.deepEqual(listAccounts(h), [{ name: DEFAULT_NAME }])
    assert.equal(homeOf(listAccounts(h)[0]!, h), join(h, '.claude'))
    assert.equal(claudeHome({}, h), join(h, '.claude'))
    assert.equal(claudeHome({ CLAUDE_CONFIG_DIR: '/x' }, h), '/x')
    assert.equal(currentAccount({}, h).name, DEFAULT_NAME)
    done()
  })

  test('adding one: its folder (0700), links to what it shares, MCP servers copied (nothing else of .claude.json), its marker', () => {
    const { h, done } = home()
    const a = addAccount('Work', h, 1000)
    assert.ok(typeof a === 'object')
    assert.deepEqual(a, { name: 'work', dir: join(accountsDir(h), 'work'), addedAt: 1000 })
    assert.equal(statSync(a.dir!).mode & 0o777, 0o700)
    assert.equal(readlinkSync(join(a.dir!, 'settings.json')), join(h, '.claude', 'settings.json'))
    assert.ok(lstatSync(join(a.dir!, 'skills')).isSymbolicLink())
    assert.ok(!existsSync(join(a.dir!, 'agents')), 'what ~/.claude has not is not linked')
    assert.deepEqual(JSON.parse(readFileSync(join(a.dir!, '.claude.json'), 'utf8')), { mcpServers: { docs: { command: 'docs-mcp' } } })
    assert.equal(statSync(join(a.dir!, 'clued-account.json')).mode & 0o777, 0o600)
    assert.deepEqual(listAccounts(h).map(x => x.name), ['personal', 'work'])
    assert.equal(findAccount('WORK', h)?.dir, a.dir)
    assert.equal(findAccount('', h), undefined)
    // Not twice, not personal, not nothing; a folder that isn't clued's is said so.
    assert.match(addAccount('work', h) as string, /There's an account “work” already\.$/)
    assert.match(addAccount('Personal', h) as string, /is your first account already/)
    assert.match(addAccount('?!', h) as string, /needs a letter or a digit/)
    mkdirSync(join(accountsDir(h), 'stray'))
    assert.match(addAccount('stray', h) as string, /is there, but not clued's/)
    assert.deepEqual(listAccounts(h).map(x => x.name), ['personal', 'work'], 'a folder with no marker is no account')
    // No MCP servers: no .claude.json of its own.
    rmSync(join(h, '.claude.json'))
    const b = addAccount('b', h) as { dir: string }
    assert.ok(!existsSync(join(b.dir, '.claude.json')))
    done()
  })

  test('which account runs: CLAUDE_CONFIG_DIR, through useAccount and claudeEnv; a folder clued did not add is named after itself', () => {
    const { h, done } = home()
    const a = addAccount('work', h) as { name: string; dir: string }
    assert.equal(currentAccount({ CLAUDE_CONFIG_DIR: a.dir + '/' }, h).name, 'work')
    assert.deepEqual(currentAccount({ CLAUDE_CONFIG_DIR: '/tmp/mine' }, h), { name: 'mine', dir: '/tmp/mine' })
    const env: NodeJS.ProcessEnv = { PATH: '/bin' }
    useAccount(a, env)
    assert.equal(env.CLAUDE_CONFIG_DIR, a.dir)
    assert.deepEqual(claudeEnv({ name: 'personal' }, env), { PATH: '/bin' })
    useAccount({ name: 'personal' }, env)
    assert.ok(!('CLAUDE_CONFIG_DIR' in env))
    assert.deepEqual(claudeEnv(a, env), { PATH: '/bin', CLAUDE_CONFIG_DIR: a.dir })
    assert.equal(overrideVar({}), undefined)
    assert.equal(overrideVar({ CLAUDE_CODE_OAUTH_TOKEN: 't' }), 'CLAUDE_CODE_OAUTH_TOKEN')
    assert.equal(overrideVar({ ANTHROPIC_API_KEY: 'k' }), 'ANTHROPIC_API_KEY')
    done()
  })

  test('who each is: noted from claude auth status (the default one in ~/.clued), never in a folder clued did not add', () => {
    const { h, done } = home()
    const a = addAccount('work', h) as { name: string; dir: string }
    noteDetails(a, { email: 'w@example.com', plan: 'Claude Team', org: 'Org' }, h)
    noteDetails(a, { email: 'w@example.com', plan: 'Claude Team', org: 'Org' }, h)
    noteDetails({ name: 'personal' }, { email: 'me@example.com', plan: 'Claude Max', org: null }, h)
    const [p, w] = listAccounts(h)
    assert.deepEqual(p, { name: 'personal', email: 'me@example.com', plan: 'Claude Max' })
    assert.equal(w!.email, 'w@example.com')
    assert.equal(w!.org, 'Org')
    assert.equal(accountHead(w!), 'work · w@example.com · Claude Team')
    assert.equal(accountHead({ name: 'x' }), 'x')
    mkdirSync(join(h, 'mine'))
    noteDetails({ name: 'mine', dir: join(h, 'mine') }, { email: 'x@example.com' }, h)
    assert.ok(!existsSync(join(h, 'mine', 'clued-account.json')))
    done()
  })

  test('a shared file Claude Code wrote over: own, with how it differs; relink puts the link back and keeps the copy', () => {
    const { h, done } = home()
    const a = addAccount('work', h) as { name: string; dir: string }
    assert.deepEqual(linkStates(a, h).map(s => s.state), ['ok', 'ok', 'ok'])
    assert.deepEqual(linkStates({ name: 'personal' }, h), [])
    rmSync(join(a.dir, 'settings.json'))
    writeFileSync(join(a.dir, 'settings.json'), '{\n  "model": "sonnet"\n}\n')
    mkdirSync(join(h, '.claude', 'agents'))
    writeFileSync(join(h, 'elsewhere.md'), '')
    rmSync(join(a.dir, 'CLAUDE.md'))
    symlinkSync(join(h, 'elsewhere.md'), join(a.dir, 'CLAUDE.md'))
    assert.deepEqual(linkStates(a, h), [{ item: 'settings.json', state: 'own' }, { item: 'CLAUDE.md', state: 'elsewhere' }, { item: 'skills', state: 'ok' }, { item: 'agents', state: 'unshared' }])
    assert.deepEqual(ownDiff(a, 'settings.json', h), ['+ "model": "sonnet"', '- "model": "opus"'])
    assert.deepEqual(ownDiff(a, 'skills', h), [])
    assert.deepEqual(ownDiff({ name: 'personal' }, 'settings.json', h), [])
    writeFileSync(join(a.dir, 'settings.json'), Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n'))
    const long = ownDiff(a, 'settings.json', h)
    assert.equal(long.length, 8)
    assert.match(long.at(-1)!, /^… \d+ more lines$/)
    assert.equal(relink(a, 'settings.json', h), '')
    assert.ok(existsSync(join(a.dir, 'settings.json.own')))
    assert.equal(relink(a, 'settings.json', h), 'settings.json is linked already.')
    assert.equal(relink(a, 'agents', h), '')
    assert.match(relink(a, 'history.jsonl', h), /isn't shared/)
    assert.match(relink(a, 'hooks', h), /~\/\.claude has no hooks/)
    assert.match(relink({ name: 'personal' }, 'settings.json', h), /nothing to link/)
    assert.equal(linkStates(a, h).filter(s => s.state !== 'ok').length, 1)
    done()
  })

  test('a session\'s account: the one noted for it if its folder has it, else whichever has it; -c takes the newest of any', () => {
    const { h, done } = home()
    const a = addAccount('work', h) as { name: string; dir: string }
    const cwd = '/tmp/code/shop'
    session(join(h, '.claude'), cwd, 's-old', 1_700_000_000_000)
    session(a.dir, cwd, 's-new', 1_800_000_000_000)
    assert.equal(sessionAccount('s-old', cwd, h)?.name, 'personal')
    assert.equal(sessionAccount('s-new', cwd, h)?.name, 'work')
    assert.equal(sessionAccount('nope', cwd, h), undefined)
    // Noted as work but only personal has it (copied?): the folder wins; noted and there: that one.
    mkdirSync(join(h, '.clued', 'sessions'), { recursive: true })
    writeFileSync(join(h, '.clued', 'sessions', 's-old.json'), JSON.stringify({ account: 'work' }))
    assert.equal(sessionAccount('s-old', cwd, h)?.name, 'personal')
    session(a.dir, cwd, 's-old')
    assert.equal(sessionAccount('s-old', cwd, h)?.name, 'work')
    assert.deepEqual(lastSessionAnywhere(cwd, h), { id: 's-new', account: listAccounts(h)[1] })
    assert.equal(lastSessionAnywhere('/tmp/none', h), undefined)
    done()
  })

  test('gone: deleted with its folder, or forgotten (the folder stays) and added again with its sessions', () => {
    const { h, done } = home()
    const a = addAccount('work', h) as { name: string; dir: string }
    session(a.dir, '/x', 's1')
    forgetAccount(a)
    assert.deepEqual(listAccounts(h).map(x => x.name), ['personal'])
    assert.ok(existsSync(join(a.dir, 'projects')))
    const again = addAccount('work', h) as { name: string; dir: string }
    assert.equal(again.dir, a.dir)
    assert.ok(existsSync(join(a.dir, 'projects', '-x', 's1.jsonl')), 'its sessions are back')
    deleteAccount(again)
    assert.ok(!existsSync(a.dir))
    assert.ok(existsSync(join(h, '.claude', 'settings.json')), 'links are removed, never followed')
    assert.throws(() => deleteAccount({ name: 'personal' }))
    assert.throws(() => forgetAccount({ name: 'x', dir: join(h, 'none') }))
    done()
  })
})

describe('clued accounts', () => {
  const run = (h: string, args: string[], live: Entry[] = [], answers: Record<string, { code: number | null; stdout: string }> = {}, env: NodeJS.ProcessEnv = {}) => {
    let out = ''
    const calls: { args: string; dir?: string; inherit: boolean }[] = []
    const io: AccountsIo = {
      auth: (a, e, inherit = false) => {
        calls.push({ args: a.join(' '), ...(e.CLAUDE_CONFIG_DIR ? { dir: e.CLAUDE_CONFIG_DIR } : {}), inherit })
        return answers[a.join(' ')] ?? { code: 0, stdout: JSON.stringify({ loggedIn: true, email: 'w@example.com', subscriptionType: 'team', orgName: 'Org' }) }
      },
      out: s => void (out += s),
      env,
      home: h,
    }
    const code = accountsCommand(args, live, PLAIN, io)
    return { code, out, calls }
  }
  const holder = (hid: string, account?: string): Entry => ({ hid, pid: 1, cwd: '/x', sock: '', token: '', v: 1, startedAt: 0, attached: false, ...(account ? { account } : {}) })

  test('add signs it in in this window, notes who it is; a sign-in that does not finish adds nothing', () => {
    const { h, done } = home()
    let r = run(h, ['add', 'Work'])
    assert.equal(r.code, 0)
    assert.deepEqual(r.calls, [{ args: 'login', dir: join(accountsDir(h), 'work'), inherit: true }, { args: 'status --json', dir: join(accountsDir(h), 'work'), inherit: false }])
    assert.match(r.out, /✔ Added the account “work”: w@example\.com · Claude Team · Org\.\nclued --account work starts a session as it\./)
    r = run(h, ['add', 'b'], [], { login: { code: 1, stdout: '' } })
    assert.equal(r.code, 1)
    assert.match(r.out, /no account “b” was added/)
    assert.ok(!existsSync(join(accountsDir(h), 'b')))
    assert.equal(run(h, ['add']).code, 2)
    assert.equal(run(h, ['add', 'work']).code, 1)
    // A variable that overrides every account: said.
    assert.match(run(h, ['add', 'c'], [], {}, { ANTHROPIC_API_KEY: 'k' }).out, /⚠ ANTHROPIC_API_KEY is set/)
    done()
  })

  test('the list: each account, its folder, its sessions running, a shared file it has its own copy of', () => {
    const { h, done } = home()
    run(h, ['add', 'work'])
    const dir = join(accountsDir(h), 'work')
    rmSync(join(dir, 'settings.json'))
    writeFileSync(join(dir, 'settings.json'), '{\n  "model": "sonnet"\n}\n')
    mkdirSync(join(h, '.claude', 'agents'))
    const r = run(h, [], [holder('aaaaaaaa'), holder('bbbbbbbb', 'work'), holder('cccccccc', 'work')])
    assert.equal(r.code, 0)
    assert.match(r.out, /^2 Claude accounts\n\npersonal\n {2}~\/\.claude · 1 session running · Claude Code's own folder, plain claude too\n\nwork · w@example\.com · Claude Team\n {2}~\/\.claude-accounts\/work · 2 sessions running\n/)
    assert.match(r.out, /⚠ settings\.json is a copy of its own now[^\n]*\n {6}\+ "model": "sonnet"\n {6}- "model": "opus"\n {4}clued accounts relink work settings\.json shares ~\/\.claude's \(its copy kept as settings\.json\.own\)/)
    assert.match(r.out, /⚠ agents is in ~\/\.claude, not shared with it yet:\n {4}clued accounts relink work agents shares ~\/\.claude's\n/)
    assert.match(run(h, ['ls']).out, /clued --account <name> starts a session as one/)
    // relink alone: all that aren't linked; again: nothing to do.
    let x = run(h, ['relink', 'work'])
    assert.match(x.out, /settings\.json: shared with ~\/\.claude again\.\nagents: shared with ~\/\.claude again\./)
    assert.match(run(h, ['relink', 'work']).out, /shares .* already/)
    x = run(h, ['relink', 'work', 'nope'])
    assert.equal(x.code, 1)
    assert.equal(run(h, ['relink', 'zzz']).code, 1)
    assert.match(run(h, ['relink']).out, /^Which account\?: personal, work\./)
    assert.equal(run(h, ['what']).code, 2)
    done()
  })

  test('rm: refused while its sessions run, and for personal; signs out; the folder goes only with --delete', () => {
    const { h, done } = home()
    run(h, ['add', 'work'])
    const dir = join(accountsDir(h), 'work')
    let r = run(h, ['rm', 'work'], [holder('bbbbbbbb', 'work')])
    assert.equal(r.code, 1)
    assert.match(r.out, /1 session of work still runs \(bbbb\): clued stop <id> first\./)
    assert.deepEqual(r.calls, [])
    assert.match(run(h, ['rm', 'personal']).out, /\/logout in clued signs it out/)
    assert.equal(run(h, ['rm', 'nobody']).code, 1)
    r = run(h, ['rm', 'work'], [holder('aaaaaaaa')], { logout: { code: 1, stdout: '' } })
    assert.equal(r.code, 0)
    assert.deepEqual(r.calls, [{ args: 'logout', dir, inherit: false }])
    assert.match(r.out, /didn't say it signed out[^]*Signed out and removed the account “work”\. Its folder stays/)
    assert.ok(existsSync(dir))
    assert.deepEqual(listAccounts(h).map(a => a.name), ['personal'])
    run(h, ['add', 'work'])
    r = run(h, ['rm', 'work', '--delete'])
    assert.match(r.out, /and its folder with its sessions/)
    assert.ok(!existsSync(dir))
    done()
  })
})
