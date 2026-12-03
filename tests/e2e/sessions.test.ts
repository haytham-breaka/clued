// Every session (app/sessions.ts): Ctrl+T and /sessions in the chat's place, with the others running in
// the background and those stopped lately; Enter takes this window to one (this one keeps running), x
// stops one (asked first while it waits on you), Enter on a stopped one starts it again; the panel's
// Sessions tab, and the one waiting on you in its Waiting on you. Served mode, as clued runs by default.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withApp } from './harness.ts'
import type { App } from './harness.ts'

/** The screen right of the panel: the view. */
const view = (s: string) => s.split('\n').map(l => l.slice(l.indexOf('│') + 1)).join('\n')
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
async function until(f: () => boolean, ms = 15_000) {
  const end = Date.now() + ms
  while (!f() && Date.now() < end) await sleep(50)
  assert.ok(f(), 'timed out')
}

/** ↓ until the session with `title` is picked (▸). */
async function pick(app: App, title: string) {
  for (let i = 0; i < 8 && !new RegExp(`▸[^\\n]*${title}`).test(app.screen()); i++) {
    app.keys('Down')
    await sleep(200)
  }
  await app.waitFor(new RegExp(`▸[^\\n]*${title}`))
}

/** A new background session here that got `msg` (and its reply), then this window lets go of it. */
async function another(app: App, id: string, msg: string, reply = `Echo: ${msg}`) {
  app.reattach({ args: ['new', '--session-id', id] })
  await app.waitFor('Fake 1.0')
  await app.send(msg)
  await app.waitIdle(reply)
  app.hangup()
  await app.waitExit()
}

test('Ctrl+T: every session; Enter takes this window to another; x stops one; a stopped one opens again', () =>
  withApp({ served: true, width: 120, height: 36, args: ['--session-id', 'first'] }, async app => {
    await app.waitHolders(1)
    await app.send('the first one')
    await app.waitIdle('Echo: the first one')
    app.hangup()
    await app.waitExit()
    await another(app, 'asks', 'notify-case ask Which database should I use?', 'waiting for your answer')
    await another(app, 'second', 'the second one')
    // Back to the first (the folder asks which).
    app.reattach({ args: ['--resume', 'first'] })
    await app.waitIdle('Echo: the first one')
    // The one that waits on you is in the panel's Waiting on you. Their state is read a moment after
    // the panel shows (a session first reads "nothing sent yet"): wait for it, not the tab.
    let s = await app.waitFor(/Waiting on you +1│[^\n]*\n *✕ ✋ work · “Which database/)
    // The others running: in the panel's Sessions tab, its footer pointing to Ctrl+T.
    await app.openTab('Sess')
    s = await app.waitFor(/all sessions {2}Ctrl\+T/)
    assert.match(s, /Other sessions +✋1 ✕ close/)
    await app.openTab('Sess')
    await app.waitGone('all sessions')
    app.keys('C-t')
    // The same in the list: all three read, the one that waits on you under Waiting on you.
    s = await app.waitFor(t => /Sessions {3}3 across 1 folder · 3 running/.test(t) && /Waiting on you +1\n[^\n]*▸ ✋ +work · notify-case ask Which database/.test(t))
    assert.match(s, /← back/)
    assert.match(s, /“Which database should I use\?”/)
    assert.match(s, /the first one[^\n]*\n[^\n]*this window/)
    assert.match(s, /↑↓ move · Enter open here · t new tab · w waiting only · x stop · Esc back/)
    // w: waiting only; a: all again; a search.
    app.type('w')
    s = await app.waitFor(s => !view(s).includes('the second one'))
    assert.match(view(s), /Which database/)
    app.type('a')
    await app.waitFor(s => view(s).includes('the second one'))
    app.type('/')
    app.type('second')
    s = await app.waitFor(s => s.includes('⌕ second') && !view(s).includes('Which database'))
    app.keys('Escape')
    await app.waitFor(s => view(s).includes('Which database'))
    // Esc closes it; /sessions opens it again.
    app.keys('Escape')
    await app.waitGone('← back')
    await app.send('/sessions')
    await app.waitFor('← back')
    // x on the one asking: asked first; y stops it.
    app.type('x')
    await app.waitFor('y stops it · n keeps it')
    app.type('n')
    await app.waitFor('x stop')
    app.type('x')
    await app.waitFor('y stops it')
    app.type('y')
    await app.waitFor('Stopped “notify-case ask Which database')
    await until(() => app.holders().length === 2)
    s = await app.waitFor(/not running/)
    assert.match(s, /Idle and recent/)
    // Enter on the second: this window goes there, the first keeps running.
    app.keys('C-t')
    await app.waitGone('← back')
    app.keys('C-t')
    await app.waitFor('← back')
    await pick(app, 'the second one')
    app.keys('Enter')
    await app.waitFor(s => s.includes('Echo: the second one') && !s.includes('← back') && s.includes('Fake 1.0  second'))
    await until(() => app.holders().find(e => e.sessionId === 'second')?.attached === true)
    assert.equal(app.holders().find(e => e.sessionId === 'first')?.attached, false)
    // The stopped one: Enter starts it again, in the background, and this window goes there.
    app.keys('C-t')
    await app.waitFor('← back')
    await pick(app, 'Which database')
    app.keys('Enter')
    await app.waitFor(s => s.includes('Fake 1.0  asks') && !s.includes('← back'), 30_000)
    await until(() => app.holders().length === 3)
    assert.ok(app.claudeLog().some(e => e.args?.join(' ').includes('--resume asks')))
  }))

test('Ctrl+T in clued --direct: this session only; Esc and Ctrl+T close it', () =>
  withApp({ served: false, width: 110, height: 30 }, async app => {
    await app.waitFor('Fake 1.0')
    app.keys('C-t')
    await app.waitFor('No other sessions: clued in a folder starts one')
    app.keys('Escape')
    await app.waitGone('← back')
    await app.send('/sessions')
    await app.waitFor('← back')
    app.keys('C-t')
    await app.waitGone('← back')
  }))
