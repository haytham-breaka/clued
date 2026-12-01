import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { Cards } from '../../app/local.ts'
import { accountLine, Auth, isAuthError, linkIn, parseStatus, planOf, plain, runAuth, signedInLine, spawnLogin, whyFailed } from '../../app/login.ts'
import type { AuthCtx, LoginEvents, Ran } from '../../app/login.ts'
import type { Line } from '../../app/text.ts'

const text = (l: Line) => l.map(s => s.text).join('')
const card = (cards: Cards) => cards.list.at(-1)!.body(90).map(text).join('\n')
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const until = async (ok: () => boolean, ms = 3000) => {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out')
    await sleep(5)
  }
}

const SIGNED_IN = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'tester@example.com', orgName: 'Example Org', subscriptionType: 'pro' })

/** An Auth with a fake `claude auth login` (its events in `on`, what it got in `wrote`) and fake status/logout. */
function setup(opts: { busy?: boolean; running?: boolean; answers?: Record<string, Ran>; ctx?: Partial<AuthCtx> } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'clued-login-test-'))
  const cards = new Cards(() => {})
  const toasts: string[] = []
  const opened: string[] = []
  const copied: string[] = []
  const wrote: string[] = []
  const spawned: { args: string[]; env: Record<string, string> }[] = []
  let killed = 0
  let restarts = 0
  let on!: LoginEvents
  const state = { busy: !!opts.busy, running: opts.running ?? true }
  const ctx: AuthCtx = {
    after: () => 'k1',
    toast: t => void toasts.push(t),
    shown: () => {},
    open: url => void opened.push(url),
    copy: t => void copied.push(t),
    draw: () => {},
    isBusy: () => state.busy,
    isRunning: () => state.running,
    restart: () => void restarts++,
    ...opts.ctx,
  }
  const calls: string[] = []
  const runEnvs: (Record<string, string> | undefined)[] = []
  const auth = new Auth(cards, ctx, {
    spawn: (args, env, events) => {
      spawned.push({ args, env })
      on = events
      return { write: t => void wrote.push(t), kill: () => void killed++ }
    },
    run: (args, done, env) => {
      calls.push(args.join(' '))
      runEnvs.push(env)
      done(opts.answers?.[args.join(' ')] ?? { code: 0, stdout: SIGNED_IN, stderr: '' })
    },
    pollMs: 5,
    openAfterMs: 30,
    timeoutMs: 60_000,
    tmp,
  })
  return { auth, cards, toasts, opened, copied, wrote, spawned, calls, runEnvs, state, tmp, on: () => on, killed: () => killed, restarts: () => restarts, done: () => rmSync(tmp, { recursive: true, force: true }) }
}

const PRINTED = 'Opening browser to sign in…\nIf the browser didn\'t open, visit:\n\x1b]8;;https://claude.example.com/oauth/x?a=1&b=2\x07https://claude.example.com/oauth/x?a=1&b=2\x1b]8;;\x07\nPaste code here if prompted > '

describe('login: what the CLI says', () => {
  test('its link, clean of colours and terminal links; its errors; the status lines', () => {
    assert.equal(plain('\x1b[32mok\x1b[0m\r'), 'ok')
    assert.equal(linkIn(PRINTED), 'https://claude.example.com/oauth/x?a=1&b=2')
    assert.equal(linkIn('no link'), undefined)
    assert.ok(isAuthError('Not logged in · Please run /login'))
    assert.ok(isAuthError('OAuth token has expired. Please obtain a new token'))
    assert.ok(isAuthError('API Error: 401 Invalid API key · Please run /login'))
    assert.ok(!isAuthError('Something went wrong on purpose'))
    assert.equal(whyFailed({ code: 1, stdout: '', stderr: 'noise\nCouldn\'t log in: nope\nmore\n' }), 'Couldn\'t log in: nope')
    assert.equal(whyFailed({ code: 1, stdout: 'last thing\n', stderr: '' }), 'last thing')
    assert.equal(whyFailed({ code: 3, stdout: '', stderr: '' }), 'exit 3')
    assert.equal(whyFailed({ code: null, stdout: '', stderr: '', error: 'gone' }), 'gone')
    const st = parseStatus(SIGNED_IN)!
    assert.equal(signedInLine(st), 'Signed in as tester@example.com · Claude Pro · Example Org')
    assert.equal(accountLine(st), 'tester@example.com · Claude Pro · Example Org')
    assert.equal(parseStatus('nope'), undefined)
    assert.equal(parseStatus('{"x":1}'), undefined)
    assert.equal(signedInLine({ loggedIn: false }), 'Not signed in')
    assert.equal(accountLine({ loggedIn: false }), 'not signed in: /login')
    assert.equal(signedInLine({ loggedIn: true }), 'Signed in')
    assert.equal(accountLine({ loggedIn: true, authMethod: 'oauth_token' }), 'oauth_token')
    assert.equal(accountLine({ loggedIn: true }), 'signed in')
    assert.equal(planOf({ subscriptionType: 'odd' }), 'odd')
    assert.equal(planOf({ authMethod: 'api_key', apiKeySource: '/login managed key' }), 'Anthropic Console')
    assert.equal(planOf({ authMethod: 'api_key', apiKeySource: 'ANTHROPIC_API_KEY' }), 'API key (ANTHROPIC_API_KEY)')
    assert.equal(planOf({ authMethod: 'third_party', apiProvider: 'bedrock' }), 'bedrock')
    assert.equal(planOf({}), '')
  })
})

describe('login: the flow', () => {
  test('not these commands; the card; Enter signs in with the one picked, the CLI given clued\'s own BROWSER', async () => {
    const t = setup()
    assert.ok(!t.auth.command('help', ''))
    assert.ok(t.auth.command('login', ''))
    assert.equal(t.auth.flow?.step, 'choose')
    const shown = t.auth.panel(80).map(text).join('\n')
    assert.match(shown, /Sign in to Claude Code/)
    assert.match(shown, /▸ 1\. Claude subscription +Pro, Max, Team or Enterprise/)
    t.auth.key('\x1b[A')
    assert.match(t.auth.panel(80).map(text).join('\n'), /▸ 3\. SSO/)
    t.auth.key('\x1b[B')
    t.auth.key('\t')
    t.auth.key('x')
    assert.ok(!t.auth.key('\x1b[5~'), 'the chat still scrolls')
    assert.ok(t.auth.paste('ignored'))
    t.auth.key('\r')
    assert.deepEqual(t.spawned[0]!.args, ['--console'])
    const env = t.spawned[0]!.env
    assert.ok(env.BROWSER && env.CLUED_LOGIN_URL)
    // The script the CLI runs as its browser writes the link down; clued opens it.
    execFileSync(env.BROWSER!, ['http://localhost:1/callback?x=1'], { env: { ...process.env, CLUED_LOGIN_URL: env.CLUED_LOGIN_URL! } })
    t.on().out(PRINTED)
    await until(() => t.opened.length === 1)
    assert.deepEqual(t.opened, ['http://localhost:1/callback?x=1'])
    const lines = t.auth.panel(80)
    assert.match(lines.map(text).join('\n'), /Signing in · Anthropic Console[\s\S]*Your browser opened to sign in[\s\S]*https:\/\/claude\.example\.com\/oauth\/x\?a=1&b=2/)
    // The link and the foot's words act.
    lines.flat().find(s => s.text.startsWith('https://'))!.action!()
    lines.flat().find(s => s.text === 'copy link')!.action!()
    lines.flat().find(s => s.text === 'open link')!.action!()
    assert.deepEqual(t.opened.slice(1), ['https://claude.example.com/oauth/x?a=1&b=2', 'https://claude.example.com/oauth/x?a=1&b=2'])
    assert.deepEqual(t.copied, ['https://claude.example.com/oauth/x?a=1&b=2'])
    // A second /login while one runs: said, not started.
    t.auth.command('login', 'sso')
    assert.match(t.toasts.at(-1)!, /Signing in already/)
    assert.equal(t.spawned.length, 1)
    t.auth.stop()
    assert.equal(t.killed(), 1)
    assert.equal(t.auth.flow, undefined)
    assert.deepEqual(readdirSync(t.tmp), [], 'its temp folder is gone')
    t.done()
  })

  test('a code typed and pasted: dots in the box, only the CLI gets it; a line it doesn\'t take; then signed in, and Claude Code restarts', async () => {
    const t = setup()
    t.auth.command('login', 'claude')
    assert.deepEqual(t.spawned[0]!.args, ['--claudeai'])
    assert.match(t.auth.panel(80).map(text).join('\n'), /Starting claude auth login…/)
    assert.equal(t.auth.box()!.dots, '')
    t.auth.key('\r')
    assert.match(t.toasts.at(-1)!, /Paste the code the browser shows/)
    t.auth.key('ab')
    t.auth.key('\x7f')
    t.auth.key('\x1b[D')
    t.auth.paste(' cd\n#ef ')
    assert.equal(t.auth.box()!.dots, '••••••')
    assert.match(t.auth.box()!.hint, /Paste the code from the browser/)
    t.auth.key('\x15')
    assert.equal(t.auth.box()!.dots, '')
    t.auth.paste('half')
    t.auth.key('\r')
    assert.deepEqual(t.wrote, ['half\n'])
    assert.match(t.auth.panel(80).map(text).join('\n'), /Checking the code…/)
    t.on().err('That doesn\'t look like the full code.')
    t.on().err(' Copy all of it.\n')
    assert.match(t.auth.panel(80).map(text).join('\n'), /⚠ That doesn't look like the full code\. Copy all of it\./)
    t.auth.paste('good#secret')
    t.auth.key('\r')
    assert.deepEqual(t.wrote, ['half\n', 'good#secret\n'])
    // With no browser link of the CLI's, clued opens its own after a while.
    t.on().out(PRINTED)
    await until(() => t.opened.length === 1)
    assert.deepEqual(t.opened, ['https://claude.example.com/oauth/x?a=1&b=2'])
    t.on().out('\nLogin successful.\n')
    t.on().exit(0)
    assert.equal(t.auth.flow, undefined)
    assert.equal(t.auth.box(), undefined)
    assert.deepEqual(t.calls, ['status --json'])
    assert.match(card(t.cards), /✔ Signed in as tester@example\.com · Claude Pro · Example Org\nClaude Code restarted on this session with the new sign-in; the conversation goes on\./)
    assert.equal(t.restarts(), 1)
    assert.match(t.toasts.at(-1)!, /Signed in: Claude Code restarted with it\./)
    // Late words from it change nothing.
    t.on().out('more')
    t.on().exit(1)
    assert.equal(t.cards.list.length, 1)
    t.done()
  })

  test('busy: the restart waits for Claude\'s work to end; nothing running: no restart; a card cleared by a restart comes back', async () => {
    const t = setup({ busy: true })
    t.auth.command('login', 'sso')
    t.on().exit(0)
    assert.match(card(t.cards), /Claude Code restarts with the new sign-in once Claude's work is over\./)
    await sleep(30)
    assert.equal(t.restarts(), 0)
    t.cards.clear()
    t.state.busy = false
    await until(() => t.restarts() === 1)
    assert.match(card(t.cards), /restarted on this session with the new sign-in/)
    assert.match(t.toasts.at(-1)!, /^Claude Code restarted with the new sign-in\.$/)
    t.done()
    const u = setup({ running: false, answers: { 'status --json': { code: 1, stdout: 'not json', stderr: '' } } })
    u.auth.command('login', 'api')
    u.on().exit(0)
    assert.match(card(u.cards), /^✔ Signed in\.\nClaude Code isn't running: it starts with the new sign-in with your next message\.$/)
    assert.equal(u.restarts(), 0)
    u.done()
  })

  test('refused, couldn\'t run, Esc; a bad /login word', () => {
    const t = setup()
    t.auth.command('login', 'nonsense')
    assert.match(t.toasts.at(-1)!, /^Usage: \/login/)
    assert.equal(t.auth.flow, undefined)
    t.auth.command('login', 'sso')
    t.on().err('Couldn\'t log in: That code wasn\'t accepted.\n')
    t.on().exit(1)
    assert.match(card(t.cards), /✘ Couldn't log in: That code wasn't accepted\.\nNothing changed\. \/login tries again\./)
    assert.match(t.toasts.at(-1)!, /Sign-in failed: Couldn't log in/)
    // Its → /login opens the card again.
    t.cards.list.at(-1)!.actions![0]!.run()
    assert.equal((t.auth.flow as { step: string } | undefined)?.step, 'choose')
    t.auth.key('2')
    t.on().exit(null, 'the claude command is not on PATH')
    assert.match(card(t.cards), /✘ Couldn't log in: the claude command is not on PATH/)
    t.auth.command('login', '')
    t.auth.key('3')
    t.auth.key('\x1b')
    assert.equal(t.killed(), 1)
    assert.match(t.toasts.at(-1)!, /Sign-in cancelled: nothing changed\./)
    // Words after the cancel are not heard.
    t.on().exit(0)
    assert.equal(t.restarts(), 0)
    // The panel's ✕ cancels the card too.
    t.auth.command('login', '')
    t.auth.panel(60).flat().find(s => s.text === ' ✕ ')!.action!()
    assert.equal(t.auth.flow, undefined)
    assert.deepEqual(t.auth.panel(60), [])
    assert.ok(!t.auth.key('a'))
    assert.ok(!t.auth.paste('a'))
    t.done()
  })

  test('a sign-in left waiting is stopped', async () => {
    const t = setup()
    const auth = new Auth(t.cards, { after: () => '', toast: () => {}, shown: () => {}, open: () => {}, copy: () => {}, draw: () => {}, isBusy: () => false, isRunning: () => true, restart: () => {} }, {
      spawn: () => ({ write: () => {}, kill: () => {} }),
      run: (_a, done) => done({ code: 0, stdout: '', stderr: '' }),
      pollMs: 5,
      openAfterMs: 5,
      timeoutMs: 20,
      tmp: t.tmp,
    })
    auth.command('login', 'console')
    await until(() => !auth.flow)
    assert.match(card(t.cards), /Couldn't log in: it waited too long for the browser and was stopped/)
    t.done()
  })
})

describe('logout', () => {
  test('asks first: n and Esc keep it; y logs out and Claude Code restarts; a failure says why', () => {
    const t = setup({ answers: { logout: { code: 0, stdout: 'Successfully logged out from your Anthropic account.\n', stderr: '' } } })
    t.auth.command('logout', 'now')
    assert.match(t.toasts.at(-1)!, /^Usage/)
    t.auth.command('logout', '')
    const shown = t.auth.panel(80).map(text).join('\n')
    assert.match(shown, /Log out of Claude Code on this machine\?\n│ This signs out plain claude too\.\n╰─  Log out \(y\) {4}Keep \(n\)/)
    t.auth.key('q')
    assert.equal(t.auth.flow?.step, 'logout')
    t.auth.key('n')
    assert.match(t.toasts.at(-1)!, /Still signed in: nothing changed\./)
    t.auth.command('logout', '')
    t.auth.key('\x03')
    assert.equal(t.auth.flow, undefined)
    assert.deepEqual(t.calls, [])
    t.auth.command('logout', '')
    t.auth.panel(80).flat().find(s => s.text === ' Keep (n) ')!.action!()
    t.auth.command('logout', '')
    t.auth.key('y')
    assert.deepEqual(t.calls, ['logout'])
    assert.match(card(t.cards), /✔ Logged out of Claude Code on this machine\.\sclued\scan't\stalk\sto\sClaude\suntil\syou\ssign\sin\sagain:\s\/login\.\nClaude Code restarted on this session signed out/)
    assert.equal(t.restarts(), 1)
    t.done()
    const u = setup({ answers: { logout: { code: 1, stdout: '', stderr: 'Couldn\'t log out: read-only\n' } } })
    u.auth.command('logout', '')
    u.auth.panel(80).flat().find(s => s.text === ' Log out (y) ')!.action!()
    assert.match(card(u.cards), /^✘ Couldn't log out: read-only$/)
    assert.match(u.toasts.at(-1)!, /Couldn't log out/)
    assert.equal(u.restarts(), 0)
    u.done()
  })

  test('/status\'s account from the CLI', () => {
    const t = setup({ answers: { 'status --json': { code: 1, stdout: '{"loggedIn":false}', stderr: '' } } })
    let line: string | undefined = 'x'
    t.auth.account(l => (line = l))
    assert.equal(line, 'not signed in: /login')
    t.done()
    const u = setup({ answers: { 'status --json': { code: 1, stdout: '', stderr: 'unknown command' } } })
    u.auth.account(l => (line = l))
    assert.equal(line, undefined)
    u.done()
  })
})

describe('login: the real child process', () => {
  // A `claude` on PATH that plays `claude auth …`: never the real one.
  const dir = mkdtempSync(join(tmpdir(), 'clued-login-bin-'))
  writeFileSync(join(dir, 'claude'), `#!/bin/sh
if [ "$2" = status ]; then echo '{"loggedIn":true}'; exit 0; fi
if [ "$2" = logout ]; then echo "Couldn't log out: nope" >&2; exit 1; fi
printf 'If the browser didn'"'"'t open, visit:\\nhttps://claude.example.com/x\\nPaste code here if prompted > '
read code
if [ "$code" = "good#1" ]; then echo 'Login successful.'; exit 0; fi
echo "Couldn't log in: $code" >&2
exit 1
`)
  chmodSync(join(dir, 'claude'), 0o755)

  test('spawnLogin: what it prints, a line to its stdin, its end; killed; no claude', async () => {
    const path = process.env.PATH
    process.env.PATH = `${dir}:${path}`
    try {
      let out = ''
      let ended: [number | null, string | undefined] | undefined
      const child = spawnLogin([], {}, { out: s => void (out += s), err: () => {}, exit: (c, e) => void (ended = [c, e]) })
      await until(() => out.includes('Paste code here'))
      child.write('good#1\n')
      await until(() => !!ended)
      assert.deepEqual(ended, [0, undefined])
      assert.match(out, /Login successful\./)
      let err = ''
      ended = undefined
      const other = spawnLogin([], {}, { out: () => {}, err: s => void (err += s), exit: (c, e) => void (ended = [c, e]) })
      other.write('bad\n')
      await until(() => !!ended)
      assert.equal(ended![0], 1)
      assert.match(err, /Couldn't log in: bad/)
      ended = undefined
      const third = spawnLogin([], {}, { out: () => {}, err: () => {}, exit: (c, e) => void (ended = [c, e]) })
      third.kill()
      await until(() => !!ended)
      assert.equal(ended![0], null)
      third.kill()
      // runAuth: its answer, and a failure's words.
      const st = await new Promise<Ran>(r => runAuth(['status', '--json'], r))
      assert.deepEqual(parseStatus(st.stdout), { loggedIn: true })
      const lo = await new Promise<Ran>(r => runAuth(['logout'], r))
      assert.equal(lo.code, 1)
      assert.equal(whyFailed(lo), 'Couldn\'t log out: nope')
      process.env.PATH = '/nonexistent'
      ended = undefined
      spawnLogin([], {}, { out: () => {}, err: () => {}, exit: (c, e) => void (ended = [c, e]) })
      await until(() => !!ended)
      assert.deepEqual(ended, [null, 'the claude command is not on PATH'])
      const none = await new Promise<Ran>(r => runAuth(['status'], r))
      assert.equal(none.error, 'the claude command is not on PATH')
    } finally {
      process.env.PATH = path
      rmSync(dir, { recursive: true, force: true })
    }
    assert.ok(!existsSync(dir))
  })
})

describe('login: another account', () => {
  /** An Auth that can add accounts: what it added, dropped, noted and started. */
  function withAccounts(answers?: Record<string, Ran>, override?: string) {
    const added: string[] = []
    const dropped: string[] = []
    const noted: string[] = []
    const used: string[] = []
    const acc = { current: 'personal', isDefault: true, many: false }
    const t = setup({
      ...(answers ? { answers } : {}),
      ctx: {
        accounts: () => acc,
        addAccount: name => {
          if (name === 'taken') return 'There\'s an account “taken” already.'
          added.push(name)
          acc.many = true
          return { name: name.toLowerCase(), dir: `/tmp/acc/${name.toLowerCase()}` }
        },
        dropAccount: a => void dropped.push(a.name),
        noted: (a, st) => void noted.push(`${a?.name ?? 'this'}: ${st.email}`),
        useAccount: name => void used.push(name),
        override: () => override,
      },
    })
    return { t, added, dropped, noted, used, acc }
  }

  test('4. Add another account: a name, then its own sign-in (CLAUDE_CONFIG_DIR), noted; a session as it is a click away', async () => {
    const { t, added, noted, used } = withAccounts()
    t.auth.command('login', '')
    let shown = t.auth.panel(90).map(text).join('\n')
    assert.match(shown, /4\. Add another account +its own sign-in, beside this one/)
    t.auth.key('4')
    assert.equal(t.auth.flow?.step, 'name')
    shown = t.auth.panel(90).map(text).join('\n')
    assert.match(shown, /Add another account · a Claude Code sign-in of its own +✕ \n│ Its sessions run signed in as it/)
    assert.match(shown, /Type its name below · Enter goes on · Esc cancel/)
    assert.deepEqual(t.auth.box(), { label: ' a name for the account ', hint: 'work, a client… · Enter goes on · Esc cancels', dots: '' })
    // Enter with no name, then a taken one: said, it stays.
    t.auth.key('\r')
    assert.match(t.auth.panel(90).map(text).join('\n'), /⚠ Type a name first/)
    for (const k of 'taken') t.auth.key(k)
    t.auth.key('\r')
    assert.match(t.auth.panel(90).map(text).join('\n'), /⚠ There's an account “taken” already\./)
    t.auth.key('\x15')
    t.auth.paste('Wark\n')
    t.auth.key('\x7f')
    t.auth.key('\x7f')
    t.auth.key('k')
    assert.equal(t.auth.box()!.dots, 'Wark')
    t.auth.key('\r')
    assert.deepEqual(added, ['Wark'])
    // Its ways to sign in, without "another account".
    shown = t.auth.panel(90).map(text).join('\n')
    assert.match(shown, /Sign in as wark · its own sign-in, separate from your others/)
    assert.ok(!shown.includes('Add another account'))
    t.auth.key('\r')
    assert.deepEqual(t.spawned[0]!.args, ['--claudeai'])
    assert.equal(t.spawned[0]!.env.CLAUDE_CONFIG_DIR, '/tmp/acc/wark')
    assert.match(t.auth.panel(90).map(text).join('\n'), /Signing in as wark · Claude subscription/)
    t.on().exit(0)
    assert.deepEqual(t.calls, ['status --json'])
    assert.deepEqual(t.runEnvs, [{ CLAUDE_CONFIG_DIR: '/tmp/acc/wark' }])
    assert.deepEqual(noted, ['wark: tester@example.com'])
    assert.equal(t.restarts(), 0, 'this session goes on as it was')
    const body = card(t.cards)
    assert.match(body, /✔ Added the account “wark”: tester@example\.com · Claude Pro · Example Org\.\nThis session stays on personal\. \/account wark starts one as it here, and clued --account\swark in a shell\./)
    assert.match(t.cards.list.at(-1)!.about, /added the account wark · Claude subscription/)
    t.cards.list.at(-1)!.body(90).flat().find(s => s.text.startsWith('/account'))!.action!()
    t.cards.list.at(-1)!.actions!.find(a => /Start a session as wark here/.test(a.label))!.run()
    assert.deepEqual(used, ['wark', 'wark'])
    t.done()
  })

  test('/login add goes to the name; Esc, a failed or timed-out sign-in, or quitting: the account goes again', async () => {
    const { t, dropped } = withAccounts(undefined, 'ANTHROPIC_API_KEY')
    t.auth.command('login', 'add')
    assert.equal(t.auth.flow?.step, 'name')
    assert.match(t.auth.panel(90).map(text).join('\n'), /⚠ ANTHROPIC_API_KEY is set: Claude Code signs in with it whatever the account/)
    t.auth.key('\x1b')
    assert.equal(t.auth.flow, undefined)
    assert.deepEqual(dropped, [])
    // Added, then Esc on its ways to sign in.
    t.auth.command('login', 'add')
    t.auth.paste('a')
    t.auth.key('\r')
    t.auth.key('\x1b')
    assert.deepEqual(dropped, ['a'])
    assert.match(t.toasts.at(-1)!, /Cancelled: no account “a” was added\./)
    // Signing in, Esc.
    t.auth.command('login', 'add')
    t.auth.paste('b')
    t.auth.key('\r')
    t.auth.key('2')
    assert.deepEqual(t.spawned.at(-1)!.args, ['--console'])
    t.auth.key('\x1b')
    assert.deepEqual(dropped, ['a', 'b'])
    // The CLI fails.
    t.auth.command('login', 'add')
    t.auth.paste('c')
    t.auth.key('\r')
    t.auth.key('\r')
    t.on().err('Couldn\'t log in: denied\n')
    t.on().exit(1)
    assert.deepEqual(dropped, ['a', 'b', 'c'])
    assert.match(card(t.cards), /✘ Couldn't log in: denied\nNo account “c” was added\. \/login add tries again\./)
    t.cards.list.at(-1)!.actions![0]!.run()
    assert.equal((t.auth.flow as { step: string } | undefined)?.step, 'name')
    // Quitting while it waits.
    t.auth.paste('d')
    t.auth.key('\r')
    t.auth.key('\r')
    t.auth.stop()
    assert.deepEqual(dropped, ['a', 'b', 'c', 'd'])
    t.done()
  })

  test('with several accounts: /login and /logout name this session\'s', () => {
    const { t, acc } = withAccounts({ logout: { code: 0, stdout: '', stderr: '' } })
    acc.many = true
    t.auth.command('login', '')
    assert.match(t.auth.panel(90).map(text).join('\n'), /Sign in to Claude Code · the account “personal”/)
    t.auth.key('\x1b')
    t.auth.command('logout', '')
    assert.match(t.auth.panel(90).map(text).join('\n'), /Log out of the account “personal”\?\n│ This signs out plain claude too; your other accounts stay signed in\./)
    t.auth.key('y')
    assert.match(card(t.cards), /Logged out of the account “personal”\. Its sessions can't talk to Claude/)
    acc.current = 'work'
    acc.isDefault = false
    t.auth.command('logout', '')
    assert.match(t.auth.panel(90).map(text).join('\n'), /Your other accounts, and plain claude, stay signed in\./)
    t.done()
  })
})
