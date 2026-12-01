// Back in a session kept running in the background: "while you were away" before what came meanwhile;
// and the notifications it sends with no window: Claude finished, a question, a crash, each through
// the system's notifier, a Windows toast whose click opens a new tab attached to it.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withApp } from './harness.ts'
import type { App } from './harness.ts'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
async function until(f: () => boolean, what: string, ms = 15_000) {
  const end = Date.now() + ms
  while (!f() && Date.now() < end) await sleep(50)
  assert.ok(f(), `timed out: ${what}`)
}

/** Every notification the system's notifiers were asked for, as text: notify-send's or osascript's arguments, a toast's XML. */
const sent = (app: App) =>
  app
    .read('notify.log')
    // One call per line, a line break in its arguments going on to the next (not starting with a path).
    .split(/\n(?=\/)/)
    .flatMap(l => {
      const toasts = [...l.matchAll(/FromBase64String\('([^']*)'\)/g)].map(m => Buffer.from(m[1]!, 'base64').toString('utf8')).filter(x => x.startsWith('<toast'))
      return toasts.length ? toasts : /\/(notify-send|osascript) /.test(l) ? [l] : []
    })

test('back after Claude worked meanwhile: "while you were away" over what came, the chat there; it goes once you send; a finished turn notified', async () => {
  await withApp({ served: true }, async app => {
    await app.waitHolders(1)
    await app.send('first, quickly')
    await app.waitIdle('Echo: first, quickly')
    await app.send('hold on, this takes a while')
    await app.waitFor('Starting the slow work.')
    app.type('/detach')
    app.keys('Enter')
    await app.waitExit()
    app.release('slow')
    // Claude finished, with no window: the system's notifier, with how to come back.
    await until(() => sent(app).some(s => s.includes('Claude finished · work')), 'Claude finished notified')
    const done = sent(app).find(s => s.includes('Claude finished · work'))!
    assert.match(done, /The slow work is done\./)
    assert.match(done, /clued in \S*work to return/)
    app.reattach()
    const s = await app.waitIdle('The slow work is done.')
    // The chat's side of the screen (right of the panel's edge).
    const lines = s.split('\n').map(l => l.slice(l.indexOf('│') + 1))
    const at = lines.findIndex(l => /── while you were away · \d+ s ──/.test(l))
    assert.ok(at >= 0, s)
    // Before Claude's side of the turn that went on (your message was there before you left).
    assert.ok(lines.findIndex(l => l.includes('hold on, this takes a while')) < at, s)
    assert.ok(lines.findIndex(l => l.includes('The slow work is done.')) > at, s)
    // Nothing more notified while you're back; the divider goes with your next message.
    await app.send('thanks')
    await app.waitIdle('Echo: thanks')
    assert.ok(!app.screen().includes('while you were away'))
    // Away again with nothing new: no divider.
    app.hangup()
    await app.waitExit()
    app.reattach()
    await app.waitIdle('Echo: thanks')
    assert.ok(!app.screen().includes('while you were away'))
    assert.equal(sent(app).filter(s => s.includes('Claude finished')).length, 1)
  })
})

test('WSL in Windows Terminal, no window: the toast for a question opens a new tab attached to the session when its tab is gone', async () => {
  await withApp({ served: true, env: { WSL_DISTRO_NAME: 'Fake', WT_SESSION: '0b7c0b6e-0000-4000-8000-000000000001' } }, async app => {
    const [h] = await app.waitHolders(1)
    await app.send('notify-case later ask Which database should I use?')
    await app.waitFor('Claude is working')
    app.hangup()
    await app.waitExit()
    app.release('notify')
    await until(() => sent(app).some(s => s.includes('Claude asks you · work')), 'the question notified')
    const toast = sent(app).find(s => s.includes('Claude asks you · work'))!
    assert.match(toast, new RegExp(`launch="clued-focus:\\?id=[0-9a-f]{4}&amp;where=work&amp;attach=${h!.hid}&amp;distro=Fake"`))
    // The click there: what the handler runs comes from the registry, set up with this node and attach.ts.
    const log = app.read('notify.log')
    assert.match(log, new RegExp(`reg\\.exe add HKCU\\\\Software\\\\Classes\\\\clued-focus /v CluedNode /d ${process.execPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} /f`))
    assert.match(log, /reg\.exe add HKCU\\Software\\Classes\\clued-focus \/v CluedApp \/d \S+\/app\/attach\.ts \/f/)
    assert.ok(!toast.includes('to return'), 'a click comes back: no words needed')
  })
})

test('a crash with no window attached: a notification that clued stopped, with how to open the session again', async () => {
  await withApp({ served: true, env: { CLUED_TEST_CRASH: 'crash me later' } }, async app => {
    const [h] = await app.waitHolders(1)
    await app.send('crash me later')
    await app.waitIdle('Echo: crash me later')
    app.type('/detach')
    app.keys('Enter')
    await app.waitExit()
    await until(() => sent(app).some(s => s.includes('clued stopped on an error · work')), 'the crash notified')
    const n = sent(app).find(s => s.includes('clued stopped on an error'))!
    assert.match(n, /a test crash/)
    assert.match(n, /clued --resume \S+ opens it again/)
    assert.ok(!n.includes('to return'))
    await until(() => !app.holders().some(e => e.hid === h!.hid), 'the holder gone')
  })
})
