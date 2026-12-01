// Sessions kept running in the background, over time: clued updated under them (an idle one with no
// window starts again on the new code by itself; a window coming back to an older idle one has it do
// so; `clued ls` marks one still on the older clued), one that stopped on an error (`clued ls` says
// so once, with how to open it again), and the memory each takes.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { withApp, writeSession } from './harness.ts'
import type { App } from './harness.ts'

const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'init.defaultBranch=main', ...args], { encoding: 'utf8', env }).trim()
/** A session in the folder, with history (a reload comes back to it), and clued's clone. */
function setup(a: { dir: string; home: string; work: string }) {
  writeSession(a.home, a.work, 'orig', [
    { type: 'user', timestamp: new Date(Date.now() - 60_000).toISOString(), message: { role: 'user', content: 'pick a database' } },
    { type: 'assistant', timestamp: new Date(Date.now() - 58_000).toISOString(), message: { content: [{ type: 'text', text: 'Postgres, I would say.' }] } },
  ])
  clone(a.dir)
}
/** clued's clone (where the harness points CLUED_UPDATE_REPO): one commit of app code. */
function clone(dir: string) {
  const c = join(dir, 'clone')
  git(dir, 'init', '-q', c)
  commit(c, 'app/main.ts', 'v1\n', 'The first clued')
}
function commit(repo: string, file: string, text: string, subject: string) {
  mkdirSync(dirname(join(repo, file)), { recursive: true })
  writeFileSync(join(repo, file), text)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', subject)
}
const head = (app: App) => git(join(app.dir, 'clone'), 'rev-parse', 'HEAD')
const plain = (s: string) => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]|\r/g, '')
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
async function until(f: () => boolean, what: string, ms = 20_000) {
  const end = Date.now() + ms
  while (!f() && Date.now() < end) await sleep(50)
  assert.ok(f(), `timed out: ${what}`)
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('clued updated: ls marks the session on the older one; with no window and nothing running it starts again on the new code, the same session', async () => {
  await withApp({ served: true, setup, args: ['--resume', 'orig'], env: { CLUED_UPDATE_POLL_MS: '200', CLUED_UPDATE_SETTLE_MS: '400' } }, async app => {
    const [h] = await app.waitHolders(1)
    await app.waitIdle('Postgres, I would say.')
    await until(() => app.holders()[0]?.commit === head(app), 'its commit noted')
    commit(join(app.dir, 'clone'), 'app/main.ts', 'v2\n', 'A newer clued')
    // With a window it waits for you (the mode row says so); ls says it runs an older clued.
    await app.waitFor('clued was updated')
    app.reattach({ args: ['ls'] })
    assert.match(plain(await app.waitOutput(/stops one/)), new RegExp(`${h!.hid.slice(0, 4)}  in a window · older clued: updates once idle`))
    await app.waitExit()
    assert.ok(alive(h!.pid))
    // No window now: it starts again by itself, the same id and session, on the new commit.
    app.reattach()
    await app.waitIdle('Postgres, I would say.')
    app.hangup()
    await app.waitExit()
    await until(() => app.holders().some(e => e.hid === h!.hid && e.pid !== h!.pid && e.commit === head(app)), 'started again on the new code')
    await until(() => !alive(h!.pid), 'the old one gone')
    const args: string[] = app.claudeLog().filter(e => e.args).at(-1).args
    assert.equal(args[args.indexOf('--resume') + 1], 'orig')
    app.reattach()
    await app.waitIdle('Postgres, I would say.')
  })
})

test('a window coming back to an idle session on an older clued has it start again on the new one, and stays on it', async () => {
  await withApp({ served: true, setup, args: ['--resume', 'orig'], env: { CLUED_UPDATE_POLL_MS: '200', CLUED_UPDATE_SETTLE_MS: '600000' } }, async app => {
    const [h] = await app.waitHolders(1)
    await app.waitIdle('Postgres, I would say.')
    await until(() => app.holders()[0]?.commit === head(app), 'its commit noted')
    app.hangup()
    await app.waitExit()
    commit(join(app.dir, 'clone'), 'app/main.ts', 'v2\n', 'A newer clued')
    app.reattach()
    await until(() => app.holders().some(e => e.hid === h!.hid && e.pid !== h!.pid), 'started again')
    await app.waitIdle('Postgres, I would say.')
    assert.equal(app.exitStatus(), undefined, 'the window stayed on it')
    await until(() => app.holders()[0]?.commit === head(app), 'on the new commit')
    await app.send('and after')
    await app.waitIdle('Echo: and after')
  })
})

test('a session that stopped on an error: clued ls says so once, with the error and how to open it again; ls shows the memory each takes', async () => {
  await withApp({ served: true, env: { CLUED_TEST_CRASH: 'crash me later' } }, async app => {
    const [h] = await app.waitHolders(1)
    await app.send('hello')
    await app.waitIdle('Echo: hello')
    await until(() => (app.holders()[0]?.rss ?? 0) > 1_000_000, 'its memory noted')
    app.reattach({ args: ['ls'] })
    assert.match(plain(await app.waitOutput(/stops one/)), /COST\s+MEMORY\s+ID\n.*\d+ MB  [a-z2-7]{4}/)
    await app.waitExit()
    // Back in it, the error comes (3 s after this message).
    app.reattach()
    await app.waitIdle('Echo: hello')
    await app.send('crash me later')
    await app.waitOutput(/a test crash/)
    await until(() => !app.holders().some(e => e.hid === h!.hid), 'the holder gone', 15_000)
    app.reattach({ args: ['ls'] })
    const out = plain(await app.waitOutput(/stops one/))
    assert.match(out, /0 sessions running/)
    assert.match(out, /·\s+ended[^]*stopped on an error \(a test crash\): clued --resume s1/)
    app.reattach({ args: ['ls'] })
    assert.match(plain(await app.waitOutput(/background\./)), /No clued sessions running in the background\./)
  })
})
