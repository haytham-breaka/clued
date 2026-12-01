// Keeping a session running in the background (on by default): the quit card while Claude works,
// /detach, `clued` in a folder finding its session (or a choice of several), -c, `clued ls`,
// `clued stop`, /reload keeping the window, and a session that ended without stopping.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { launch, withApp, writeSession } from './harness.ts'
import type { App } from './harness.ts'

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
/** A session in this folder, with history: -c and /reload come back to it. */
const history = (a: { home: string; work: string }) =>
  writeSession(a.home, a.work, 'orig', [
    { type: 'user', timestamp: new Date(Date.now() - 60_000).toISOString(), message: { role: 'user', content: 'pick a database' } },
    { type: 'assistant', timestamp: new Date(Date.now() - 58_000).toISOString(), message: { content: [{ type: 'text', text: 'Postgres, I would say.' }] } },
  ])
/** Strips colours: what the shell shows as words. */
const plain = (s: string) => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
async function until(f: () => boolean, ms = 15_000) {
  const end = Date.now() + ms
  while (!f() && Date.now() < end) await sleep(50)
  assert.ok(f(), 'timed out')
}
/** The holders' entries once they say `test` (written at most once a second). */
async function entryWhere(app: App, test: (e: ReturnType<App['holders']>[number]) => boolean) {
  await until(() => app.holders().some(test))
  return app.holders().find(test)!
}

test('quitting while Claude works asks first: Enter does nothing, Esc goes back, k keeps it running, mid-turn', async () => {
  await withApp({ served: true }, async app => {
    const [h] = await app.waitHolders(1)
    await app.send('hold on, this takes a while')
    await app.waitFor('Starting the slow work.')
    app.type('/exit')
    app.keys('Enter')
    let s = await app.waitFor('Claude is still working · you are quitting clued')
    // (The card wraps at the chat's width.)
    const card = s.replace(/\s*│ │ /g, ' ')
    assert.match(card, /Running: Claude's turn, on “hold on, this takes a while”\. Keep it running in the background\?/)
    assert.match(s, /Keep running \(k\)\s+Stop it \(s\)\s+Cancel \(Esc\)/)
    // Enter chooses nothing; other keys wait too.
    app.keys('Enter')
    await app.waitFor('k keeps it running in the background, s stops it')
    app.type('x')
    app.keys('Escape')
    await app.waitGone('you are quitting clued')
    assert.ok(!app.screen().includes('│ x'), 'the x went nowhere')
    // Ctrl+D in an empty box: the card again. k: the window goes, Claude goes on.
    app.keys('C-d')
    await app.waitFor('you are quitting clued')
    app.type('k')
    assert.equal(await app.waitExit(), 0)
    const out = plain(await app.waitOutput(/stops this one/))
    assert.match(out, /clued: Claude keeps working in the background \(Claude's turn\)\.\s+You get a notification when Claude asks you something\.\s+Run clued here to come back · clued ls lists sessions · clued stop [a-z2-7]{8} stops this one/)
    assert.ok(alive(h!.pid))
    const e = await entryWhere(app, e => !e.attached && e.state === 'working')
    assert.equal(e.busy, "Claude's turn")
    assert.equal(e.title, 'hold on, this takes a while')
    // The turn ends with no window: its reply is unread, the session done.
    app.release('slow')
    await entryWhere(app, e => e.state === 'done' && (e.unread ?? 0) >= 1)
    // `clued` in the folder: back in it.
    app.reattach()
    await app.waitIdle('The slow work is done.')
    assert.equal(app.holders().length, 1)
  })
})

test('s on the quit card stops it; with nothing running, /exit stops at once; /detach leaves it running idle', async () => {
  await withApp({ served: true }, async app => {
    const [h] = await app.waitHolders(1)
    app.type('/detach')
    app.keys('Enter')
    assert.equal(await app.waitExit(), 0)
    assert.match(plain(await app.waitOutput(/stops this one/)), /This session keeps running in the background\./)
    assert.ok(alive(h!.pid))
    app.reattach()
    await app.waitFor('Fake 1.0')
    await app.send('hold on, again')
    await app.waitFor('Starting the slow work.')
    app.keys('C-c')
    await app.waitFor('Interrupted.')
    await app.waitIdle('hold on, again')
    app.keys('C-c')
    app.keys('C-c')
    // Nothing runs now: no card, it stops.
    assert.equal(await app.waitExit(), 0)
    await app.waitOutput(/Resume this conversation with: clued --resume/)
    await until(() => !alive(h!.pid))
  })
})

test('clued in a folder: its one session, a choice of several, clued new; -c attaches to the session running', async () => {
  await withApp({ served: true, setup: history, args: ['--resume', 'orig'] }, async app => {
    const [first] = await app.waitHolders(1)
    await app.waitIdle('Postgres, I would say.')
    const sid = (await entryWhere(app, e => !!e.sessionId)).sessionId!
    assert.equal(sid, 'orig')
    app.hangup()
    await app.waitExit()
    // -c: the folder's last session, running: attached, not opened a second time.
    app.reattach({ args: ['-c'] })
    await app.waitIdle('Postgres, I would say.')
    assert.equal(app.holders().length, 1)
    assert.ok(!app.claudeLog().some(e => e.args?.includes('--continue')))
    app.hangup()
    await app.waitExit()
    // clued new: a second one, here.
    app.reattach({ args: ['new'] })
    await app.waitFor('Fake 1.0')
    await app.waitHolders(2)
    app.hangup()
    await app.waitExit()
    // clued: which one? 1 attaches the first (oldest).
    app.reattach()
    let s = await app.waitFor('2 sessions run in this folder. Which one?')
    assert.match(s, /1 .*pick a database/)
    assert.match(s, /n\s+a new session here/)
    app.type('1')
    await app.waitIdle('Postgres, I would say.')
    // Its keys reach it (the question paused the window's input).
    await app.send('after the choice')
    await app.waitIdle('Echo: after the choice')
    const attached = await entryWhere(app, e => e.attached)
    assert.equal(attached.hid, first!.hid)
    assert.equal(attached.sessionId, sid)
    // Esc: none.
    app.reattach()
    await app.waitFor('Which one?')
    app.keys('Escape')
    assert.equal(await app.waitExit(), 0)
    // Esc attached nothing: the one chosen before is still in its window.
    assert.equal(app.holders().filter(e => e.attached).length, 1)
  })
})

test('clued ls lists them; clued stop asks while Claude works, stops when told; ended ones show once', async () => {
  await withApp({ served: true }, async app => {
    const [h] = await app.waitHolders(1)
    await app.send('hold on, listed')
    await app.waitFor('Starting the slow work.')
    await entryWhere(app, e => e.state === 'working' && !!e.title)
    app.reattach({ args: ['ls'] })
    let out = plain(await app.waitOutput(/stops one/))
    assert.match(out, /1 session running · 1 open in a window/)
    assert.match(out, new RegExp(`⏳ working\\s+\\d+s\\s+work\\s+hold on, listed\\s+(\\$\\S+\\s+)?${h!.hid.slice(0, 4)}\\s+in a window`))
    assert.equal(await app.waitExit(), 0)
    // --json: everything but the token.
    app.reattach({ args: ['ls', '--json'] })
    out = await app.waitOutput(/\]\s*$/)
    assert.equal(await app.waitExit(), 0)
    const rows = JSON.parse(out.slice(out.indexOf('['), out.lastIndexOf(']') + 1).replace(/\r/g, ''))
    assert.equal(rows[0].hid, h!.hid)
    assert.ok(!('token' in rows[0]))
    // Stop while it works: asked; n keeps it.
    app.reattach({ args: ['stop', h!.hid.slice(0, 4)] })
    await app.waitOutput(/Claude is still working \(Claude's turn\)\.[^]*Stop it\? \[y\/N\]/)
    app.type('n')
    assert.equal(await app.waitExit(), 1)
    assert.ok(alive(h!.pid))
    app.reattach({ args: ['stop', h!.hid] })
    await app.waitOutput(/Stop it\? \[y\/N\]/)
    app.type('y')
    await app.waitOutput(/Stopped “hold on, listed”\. .*clued --resume \S+.* opens it again\./)
    assert.equal(await app.waitExit(), 0)
    assert.ok(!alive(h!.pid))
    // A new one, killed outright (as a restart would): ls shows it ended, once, with how to open it again.
    app.reattach({ args: ['new'] })
    await app.waitFor('Fake 1.0')
    await app.send('to be cut off')
    await app.waitIdle('Echo: to be cut off')
    const e = await entryWhere(app, e => !!e.sessionId && e.hid !== h!.hid)
    process.kill(e.pid, 'SIGKILL')
    await app.waitExit()
    app.reattach({ args: ['ls'] })
    out = plain(await app.waitOutput(/stops one/))
    assert.match(out, /0 sessions running/)
    assert.match(out, new RegExp(`ended .*to be cut off[^]*clued --resume ${e.sessionId}`))
    app.reattach({ args: ['ls'] })
    out = plain(await app.waitOutput(/background\./))
    assert.match(out, /No clued sessions running in the background\./)
  })
})

test('/reload keeps the window: the same holder starts again on the same session', async () => {
  await withApp({ served: true, setup: history, args: ['--resume', 'orig'] }, async app => {
    const [h] = await app.waitHolders(1)
    await app.waitIdle('Postgres, I would say.')
    app.type('/reload')
    app.keys('Enter')
    await until(() => app.holders().some(e => e.hid === h!.hid && e.pid !== h!.pid))
    await app.waitIdle('Postgres, I would say.')
    assert.equal(app.exitStatus(), undefined, 'the window is still attached')
    const now = app.holders()
    assert.equal(now.length, 1)
    await until(() => !alive(h!.pid), 3000)
    // The new Claude Code was started on the same session.
    await until(() => app.claudeLog().filter(e => e.args).length === 2)
    const args: string[] = app.claudeLog().filter(e => e.args).at(-1).args
    assert.equal(args[args.indexOf('--resume') + 1], 'orig')
    assert.equal(args.filter(a => a === '--resume').length, 1)
    await app.send('after the reload')
    await app.waitIdle('Echo: after the reload')
  })
})

test('stop, attach: an id no session has, or one that fits several', async () => {
  const app = await launch({ served: true, args: ['ls'] })
  try {
    await app.waitOutput(/No clued sessions running in the background\./)
    assert.equal(await app.waitExit(), 0)
    app.reattach({ args: ['stop', 'zzzz'] })
    await app.waitOutput(/No clued session zzzz is running/)
    assert.equal(await app.waitExit(), 1)
    app.reattach({ args: ['stop'] })
    await app.waitOutput(/clued stop takes the id/)
    assert.equal(await app.waitExit(), 2)
  } finally {
    await app.stop()
  }
})

test('a session running in the background with no window still notifies when Claude asks you something, and ls says so', async () => {
  await withApp({ served: true }, async app => {
    await app.send('notify-case later ask Which database should I use?')
    await app.waitFor('Claude is working')
    app.keys('C-d')
    await app.waitFor('you are quitting clued')
    app.type('k')
    assert.equal(await app.waitExit(), 0)
    await entryWhere(app, e => !e.attached)
    app.release('notify')
    // The system's notifier (no terminal to post it): a toast from WSL, notify-send, osascript.
    await until(() => /\/(notify-send|osascript|powershell\.exe) /.test(app.read('notify.log')))
    const e = await entryWhere(app, e => e.state === 'waiting')
    assert.equal(e.waitText, 'Which database should I use?')
    app.reattach({ args: ['ls'] })
    const out = plain(await app.waitOutput(/stops one/))
    assert.match(out, /1 session running · 1 waits on you/)
    assert.match(out, /✋ waiting on you[^]*“Which database should I use\?”/)
  })
})

test('a session in the background with no window stops when told: clued stop, or SIGTERM', async () => {
  await withApp({ served: true }, async app => {
    const [h] = await app.waitHolders(1)
    app.type('/detach')
    app.keys('Enter')
    await app.waitExit()
    await entryWhere(app, e => !e.attached)
    app.reattach({ args: ['stop', h!.hid] })
    await app.waitOutput(/Stopped\./)
    assert.ok(!alive(h!.pid), 'gone before clued stop said so')
    app.reattach({ args: ['new'] })
    await app.waitFor('Fake 1.0')
    const [e] = await app.waitHolders(1)
    app.hangup()
    await app.waitExit()
    await entryWhere(app, e => !e.attached)
    process.kill(e!.pid, 'SIGTERM')
    await until(() => !alive(e!.pid), 3000)
  })
})
