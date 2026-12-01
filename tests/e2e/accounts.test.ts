// Several Claude accounts (app/accounts.ts): /login's "Add another account" (a name, its own sign-in
// in a config folder of its own), a session as it (CLAUDE_CONFIG_DIR for its Claude Code, its name on
// the mode row), /account, clued --account, and clued ls, the folder's picker and clued accounts
// grouped by account. The fake claude keeps each account's sign-in and sessions in its own folder.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { jsonLines, rowOf, withApp } from './harness.ts'
import type { App } from './harness.ts'

const plain = (s: string) => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/\r/g, '')
const starts = (app: App) => app.claudeLog().filter(e => e.args)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
async function until(f: () => boolean, ms = 15_000) {
  const end = Date.now() + ms
  while (!f() && Date.now() < end) await sleep(50)
  assert.ok(f(), 'timed out')
}

/** ~/.claude with settings to share; an account "work" added (and signed in) as clued adds one. */
function withWork({ home }: { home: string }) {
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeFileSync(join(home, '.claude', 'settings.json'), '{}\n')
  const dir = join(home, '.claude-accounts', 'work')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(join(dir, 'clued-account.json'), JSON.stringify({ name: 'work', email: 'work@example.com', plan: 'Claude Team' }))
  writeFileSync(join(dir, 'fake-auth.json'), JSON.stringify({ loggedIn: true, method: 'claudeai' }))
}

test('/login → Add another account: a name, its own sign-in; then a session as it here, and /account back', () =>
  withApp({ setup: ({ home }) => {
    mkdirSync(join(home, '.claude', 'skills'), { recursive: true })
    writeFileSync(join(home, '.claude', 'settings.json'), '{}\n')
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { docs: { command: 'docs-mcp' } } }))
  } }, async app => {
    await app.send('/login')
    let s = await app.waitFor('Add another account')
    assert.match(rowOf(s, 'Add another account'), /4\. Add another account +its own sign-in, beside this one/)
    assert.ok(!/personal ·/.test(s), 'one account: not named on the mode row')
    app.keys('4')
    s = await app.waitFor('a name for the account')
    assert.match(s, /Add another account · a Claude Code sign-in of its own/)
    app.type('Work')
    await app.waitFor(/a name for the account[^]*Work/)
    app.keys('Enter')
    s = await app.waitFor('Sign in as work')
    const dir = join(app.home, '.claude-accounts', 'work')
    assert.ok(lstatSync(join(dir, 'settings.json')).isSymbolicLink())
    assert.ok(lstatSync(join(dir, 'skills')).isSymbolicLink())
    assert.deepEqual(JSON.parse(readFileSync(join(dir, '.claude.json'), 'utf8')), { mcpServers: { docs: { command: 'docs-mcp' } } })
    // Two accounts now: this session's is named on the mode row.
    await app.waitFor(/personal · .*default mode/)
    app.keys('Enter')
    await app.waitFor('Signing in as work')
    const auth = () => jsonLines(app.read('auth.log'))
    await until(() => auth().some(e => e.args?.[0] === 'login'))
    assert.equal(auth().find(e => e.args?.[0] === 'login').configDir, dir)
    writeFileSync(join(app.dir, 'release-login'), '')
    s = await app.waitFor('Added the account “work”: work@example.com · Claude Team · Example Org.')
    assert.match(s, /added the account work · Claude subscription/)
    assert.match(s, /This session stays on personal\./)
    assert.match(JSON.parse(readFileSync(join(dir, 'clued-account.json'), 'utf8')).email, /^work@example\.com$/)
    assert.equal(starts(app).length, 1, 'this session goes on as it was')
    // Start a session as work here: a new Claude Code, in work's folder.
    await app.click('→ Start a session as work here')
    await app.waitFor(/work · .*default mode/)
    await until(() => starts(app).length === 2)
    assert.equal(starts(app)[1].configDir, dir)
    await app.send('hello from work')
    await app.waitIdle('Echo: hello from work')
    // /account: the accounts, this one marked; /account personal: a new session as personal.
    await app.send('/account')
    s = await app.waitFor('2 accounts: this session is work\'s')
    assert.match(rowOf(s, '● work'), /work · work@example\.com · Claude Team · Example Org +this session/)
    assert.match(rowOf(s, '○ personal'), /personal · you@example\.com · Claude Max +\/account personal/)
    await app.send('/account work')
    await app.waitFor('This session is work\'s already')
    await app.send('/account nobody')
    await app.waitFor('No account “nobody”: personal, work.')
    await app.send('/account personal')
    await app.waitFor(/personal · .*default mode/)
    await until(() => starts(app).length === 3)
    assert.equal(starts(app)[2].configDir, undefined)
    // /status says which.
    await app.send('/status')
    await app.waitFor(/Account +personal · you@example\.com/)
  }))

test('clued --account, clued ls and the picker by account, clued accounts', async () => {
  await withApp({ served: true, setup: withWork, args: ['--account', 'work'] }, async app => {
    const [w] = await app.waitHolders(1)
    await app.waitFor(/work · .*default mode/)
    await app.send('the work one')
    await app.waitIdle('Echo: the work one')
    await until(() => app.holders().some(e => e.account === 'work' && !!e.title))
    assert.equal(starts(app)[0].configDir, join(app.home, '.claude-accounts', 'work'))
    app.hangup()
    await app.waitExit()
    // A personal one in the same folder.
    app.reattach({ args: ['new'] })
    await app.waitFor(/personal · .*default mode/)
    await app.send('the personal one')
    await app.waitIdle('Echo: the personal one')
    await until(() => app.holders().filter(e => !!e.title).length === 2)
    app.hangup()
    await app.waitExit()
    // clued ls: under each account, with who it is.
    app.reattach({ args: ['ls'] })
    let out = plain(await app.waitOutput(/lists them/))
    assert.match(out, /\npersonal · you@example\.com · Claude Max\n[^\n]*the personal one[^]*\n\nwork · work@example\.com · Claude Team\n[^\n]*the work one/)
    assert.match(out, /clued --account <name> starts one as an account · clued accounts lists them/)
    assert.equal(await app.waitExit(), 0)
    // The folder's picker: by account too, numbered in that order; 2 is work's.
    app.reattach()
    out = plain(await app.waitFor('Which one?'))
    assert.match(out, /personal · you@example\.com[^]*1 .*the personal one[^]*work · work@example\.com[^]*2 .*the work one/)
    assert.match(out, /n\s+a new session here \(as personal; clued new --account <name> for another\)/)
    app.type('2')
    await app.waitIdle('Echo: the work one')
    app.hangup()
    await app.waitExit()
    // clued accounts: each one and its sessions; rm refused while work's runs.
    app.reattach({ args: ['accounts'] })
    out = plain(await app.waitOutput(/signs one out/))
    assert.match(out, /2 Claude accounts\n\npersonal · you@example\.com · Claude Max\n {2}~\/\.claude · 1 session running[^\n]*\n\nwork · work@example\.com · Claude Team\n {2}~\/\.claude-accounts\/work · 1 session running/)
    assert.equal(await app.waitExit(), 0)
    app.reattach({ args: ['accounts', 'rm', 'work'] })
    out = plain(await app.waitOutput(/first\./))
    assert.match(out, /1 session of work still runs/)
    assert.equal(await app.waitExit(), 1)
    // An account clued doesn't have: said before anything starts.
    app.reattach({ args: ['--account', 'nobody'] })
    out = plain(await app.waitOutput(/adds one\)/))
    assert.match(out, /no account “nobody”: personal, work/)
    assert.equal(await app.waitExit(), 2)
  })
})

/** A session of work's in this folder, newer than any of personal's. */
function workSession(a: { home: string; work: string }) {
  withWork(a)
  const d = join(a.home, '.claude-accounts', 'work', 'projects', a.work.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, 'wsess.jsonl'), [
    { type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: 'the work question' } },
    { type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'The work answer.' }] } },
  ].map(l => JSON.stringify(l)).join('\n') + '\n')
}

for (const args of [['-c'], ['--resume', 'wsess', '--account', 'personal']])
  test(`${args.join(' ')}: a session goes on as the account it was started with`, () =>
    withApp({ setup: workSession, args }, async app => {
      await app.waitFor('The work answer.')
      await app.waitFor(/work · .*default mode/)
      const st = starts(app)[0]
      assert.equal(st.configDir, join(app.home, '.claude-accounts', 'work'))
      assert.ok(st.args.join(' ').includes('--resume wsess'))
      // Noted with the session, so it opens as work again first.
      await until(() => {
        try {
          return JSON.parse(readFileSync(join(app.home, '.clued', 'sessions', 'wsess.json'), 'utf8')).account === 'work'
        } catch {
          return false
        }
      })
    }))
