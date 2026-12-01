// /login and /logout: headless Claude Code refuses its own /login, so clued drives `claude auth login`
// itself (the fake's prints a link, opens $BROWSER, and takes a pasted code) and runs `claude auth
// logout`. A pasted code goes only to the CLI: never the screen, sent.log, the chat or Claude.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { jsonLines, rowOf, withApp, writeSession } from './harness.ts'
import type { App } from './harness.ts'

const CODE = 'good#S3CRETc0de42'
const authLog = (app: App) => jsonLines(app.read('auth.log'))
const logins = (app: App) => authLog(app).filter(e => e.args?.[0] === 'login').map(e => e.args.join(' '))
const starts = (app: App) => app.claudeLog().filter(e => e.args)
const opened = (app: App) => app.read('open.log')
const paste = (app: App, text: string) => app.raw(`\x1b[200~${text}\x1b[201~`)

describe('/login', () => {
  test('the card, the browser on the CLI\'s link, a masked code that only the CLI gets, then Claude Code restarts on the session', () =>
    withApp({ args: ['--resume', 'orig'], setup: ({ home, work }) => writeSession(home, work, 'orig', [
      { type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: 'pick a database' } },
      { type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Postgres, I would say.' }] } },
    ]) }, async app => {
      // In the / menu, with what each does.
      app.type('/log')
      let s = await app.waitFor(/\/logout +sign out of Claude Code/)
      assert.match(rowOf(s, '/login'), /\/login +sign in to Claude Code/)
      app.keys('C-u')
      await app.send('/login')
      s = await app.waitFor('Sign in to Claude Code')
      assert.match(rowOf(s, 'Claude subscription'), /▸ 1\. Claude subscription +Pro, Max, Team or Enterprise/)
      assert.match(rowOf(s, 'Anthropic Console'), /2\. Anthropic Console +API usage billing/)
      assert.match(s, /3\. SSO/)
      assert.match(s, /↑↓ choose · Enter sign in · Esc cancel/)
      // ↓↑ move; Enter signs in with the one picked.
      app.keys('Down', 'Up', 'Enter')
      s = await app.waitFor('Your browser opened to sign in')
      assert.deepEqual(logins(app), ['login --claudeai'])
      assert.equal(authLog(app)[0].browser, 'set', 'the CLI is given clued\'s own BROWSER')
      // clued opened the CLI's own browser link (the one that comes back by itself), once.
      await app.waitFor(() => opened(app).includes('http://localhost:45454/callback-start?mode=claudeai'))
      assert.equal(opened(app).split('\n').filter(l => l.includes('callback-start')).length, 1)
      // The link to sign in by hand, clean of the CLI's terminal-link escapes, and the code box.
      assert.match(s, /https:\/\/claude\.example\.com\/oauth\/authorize\?code=true&mode=claudeai&redirect=manual/)
      assert.match(s, /sign-in code · hidden/)
      assert.match(s, /Paste the code from the browser · Enter sends · Esc cancels/)
      // A click on the link opens it.
      await app.click('https://claude.example.com', { area: 'chat' })
      await app.waitFor(() => opened(app).includes('redirect=manual'))
      // Not the whole code: the CLI says so, and the box is free again.
      app.type('half')
      await app.waitFor('••••')
      app.keys('Enter')
      await app.waitFor('⚠ That doesn\'t look like the full code.')
      // Pasted: dots only.
      paste(app, ` ${CODE}\n`)
      s = await app.waitFor('•'.repeat(CODE.length))
      assert.ok(!s.includes('S3CRET'))
      app.keys('Enter')
      s = await app.waitFor('Signed in as you@example.com · Claude Max · Example Org')
      await app.waitFor('Claude Code restarted on this session with the new sign-in;')
      await app.waitFor('Signed in: Claude Code restarted with it.')
      assert.match(s, /Postgres, I would say\./, 'the conversation is still there')
      // The CLI got it, on its stdin…
      assert.deepEqual(authLog(app).filter(e => 'code' in e).map(e => e.code), ['half', CODE])
      // …and nothing else did: the screen, what the app drew, sent.log, Claude, the input history.
      app.keys('Up')
      await app.settle()
      assert.ok(!app.screen().includes('S3CRET'))
      assert.ok(!app.output().includes('S3CRET'), 'never drawn')
      assert.ok(!app.read('home/.clued/sent.log').includes('S3CRET'), 'never in sent.log')
      assert.ok(!JSON.stringify(app.claudeLog()).includes('S3CRET'), 'never sent to Claude')
      assert.deepEqual(app.sent(), [])
      // Claude Code started again on the same session, which goes on.
      await app.waitFor(() => starts(app).length === 2)
      const st = starts(app)
      assert.ok(st[1].args.join(' ').includes('--resume orig'))
      app.keys('C-u')
      await app.send('still here?')
      await app.waitIdle('Echo: still here?')
      // /status says who is signed in, as the CLI says it now.
      await app.send('/status')
      s = await app.waitFor(x => rowOf(x, 'Account').includes('Example Org'))
      assert.match(rowOf(s, 'Account'), /you@example\.com · Claude Max · Example Org/)
    }))

  test('/login console and /login sso go straight; Esc stops the CLI; a refused code says why; mid-turn the restart waits', () =>
    withApp({}, async app => {
      app.type('/login c')
      await app.waitFor(/\/login console +Anthropic Console/)
      app.keys('C-u')
      await app.send('/login console')
      await app.waitFor('Signing in · Anthropic Console')
      await app.waitFor(() => opened(app).includes('mode=console'))
      app.keys('Escape')
      await app.waitFor('Sign-in cancelled: nothing changed.')
      await app.waitGone('Signing in')
      await app.waitFor(() => authLog(app).some(e => e.killed))
      // Refused by the CLI: its words, and nothing changed.
      await app.send('/login sso')
      await app.waitFor('Signing in · SSO')
      paste(app, 'bad#code')
      app.keys('Enter')
      let s = await app.waitFor('✘ Couldn\'t log in: That code wasn\'t accepted.')
      assert.match(s, /Nothing changed\. \/login tries again\./)
      assert.deepEqual(logins(app), ['login --console', 'login --sso'])
      // While Claude works, the new sign-in waits for its turn to end before Claude Code restarts.
      await app.send('hold on')
      await app.waitFor('Starting the slow work.')
      await app.send('/login')
      await app.waitFor('Sign in to Claude Code')
      app.keys('2')
      await app.waitFor('Signing in · Anthropic Console')
      // The browser came back to the CLI: signed in with no code.
      app.release('login')
      s = await app.waitFor('Signed in as builder@example.com · Anthropic Console · Example Org')
      await app.waitFor('Claude Code restarts with the new sign-in once Claude\'s work')
      await app.waitFor('Signed in: Claude Code restarts once Claude\'s work is over.')
      await new Promise(r => setTimeout(r, 800))
      assert.equal(starts(app).length, 1)
      app.release('slow')
      await app.waitFor('Claude Code restarted with the new sign-in.')
      await app.waitFor(() => starts(app).length === 2)
    }))
})

describe('/logout', () => {
  test('asks first (n keeps the sign-in), y logs out; then Claude says it isn\'t signed in, and /status too', () =>
    withApp({}, async app => {
      await app.send('/logout')
      let s = await app.waitFor('Log out of Claude Code on this machine?')
      assert.match(s, /This signs out plain claude too\./)
      assert.match(s, /Log out \(y\) +Keep \(n\)/)
      app.type('n')
      await app.waitFor('Still signed in: nothing changed.')
      await app.waitGone('Log out of Claude Code on this machine?')
      assert.deepEqual(authLog(app).filter(e => e.args?.[0] === 'logout'), [])
      await app.send('/logout')
      await app.waitFor('Log out of Claude Code on this machine?')
      app.type('y')
      s = await app.waitFor('✔ Logged out of Claude Code on this machine.')
      assert.match(s, /clued can't talk to Claude until\s/)
      await app.waitFor('Logged out: Claude Code restarted signed out.')
      await app.send('hello')
      s = await app.waitIdle('✕ Not signed in to Claude Code: /login')
      assert.ok(!s.includes('Please run /login'), 'Claude Code\'s own words are not shown as a reply')
      await app.send('/status')
      s = await app.waitFor('not signed in: /login')
      assert.match(rowOf(s, 'Account'), /not signed in: \/login/)
    }))

  test('a logout that fails says why; a sign-in that ran out, or a Claude Code that stops unsigned, says how to sign in', () =>
    withApp({ env: { FAKE_LOGOUT_FAIL: '1' } }, async app => {
      await app.send('/logout')
      await app.waitFor('Log out of Claude Code on this machine?')
      await app.click('Log out (y)')
      await app.waitFor('✘ Couldn\'t log out: the config file couldn\'t be saved')
      await app.send('token expired')
      let s = await app.waitIdle('✕ Not signed in to Claude Code: /login')
      assert.ok(!s.includes('OAuth token has expired'))
      await app.send('auth crash')
      s = await app.waitFor(s => s.split('✕ Not signed in to Claude Code: /login').length === 3)
      assert.ok(!s.includes('Claude Code stopped'))
    }))

  test('signed out from the start: the first message says so', () =>
    withApp({ setup: ({ dir }) => writeFileSync(join(dir, 'auth.json'), JSON.stringify({ loggedIn: false })) }, async app => {
      await app.send('hi')
      await app.waitIdle('✕ Not signed in to Claude Code: /login')
    }))
})
