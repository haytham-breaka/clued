// Esc out of a view, then Esc again: while Claude works the second one only says "Esc again to
// interrupt Claude", in every view (game, agent, request, job, command, /setup, /feedback, the legend,
// search), and the message waiting in queue stays there. A fresh Esc after that interrupts.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { withApp } from './harness.ts'
import type { App } from './harness.ts'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const GUARD = 'Esc again to interrupt Claude'
const interrupts = (app: App) => app.claudeLog().filter(e => e.type === 'control_request' && e.request?.subtype === 'interrupt').length

/** Each view: how to open it, and what shows while it is open. */
const VIEWS: [string, (app: App) => Promise<unknown>, string | RegExp][] = [
  ['the game', async app => app.keys('C-g'), 'Playing Comet'],
  ["Claude's own view", app => app.click('Claude (lead)', { area: 'panel' }), '← back'],
  ['a request', app => app.click('⛓ chain', { area: 'chat' }), '← back'],
  ['a tab of the panel', app => app.openTab('⏰'), '✕ close'],
  ['a scheduled job', async app => {
    await app.openTab('⏰')
    await app.click('Check the deploy', { area: 'panel' })
  }, 'What it is for'],
  ['a background command', app => app.click('Run the slow tes', { area: 'panel' }), '$ Background · Run the slow tests'],
  ['/setup', app => app.send('/setup'), 'Esc back to chat'],
  ['/feedback', app => app.send('/feedback'), '⚑ feedback'],
  ['the legend', app => app.click('?', { area: 'panel' }), 'Claude is on it, no reply yet'],
  ['the search', async app => app.keys('C-f'), '⌕ search your messages'],
]

describe('Esc after a view', () => {
  test('in every view: Esc closes it, the next Esc only warns, nothing queued is sent; a fresh one interrupts', () =>
    withApp({ width: 150, height: 44, env: { CLUED_QUEUE: '1', CLUED_TOAST_MS: '1500' } }, async app => {
      await app.send('please schedule jobs')
      await app.waitIdle('Scheduled them.')
      // (The fake waits for its cron to fire before it takes the next message.)
      app.release('fire')
      await app.waitIdle('The deploy is green.')
      await app.send('start a background command')
      await app.waitIdle('Started the slow tests in the background.')
      // It ends (the fake takes no other message while it runs); its row and view stay.
      app.release('bsh-more')
      app.release('bsh-end')
      await app.waitFor(/└ ✓ Run the slow/)
      await app.waitFor('○ idle')
      await sleep(1500)
      await app.send('hold on')
      await app.waitFor('Slow work')
      await app.send('next please')
      await app.waitFor('⏳ in queue')
      for (const [name, open, shows] of VIEWS) {
        await app.waitGone(GUARD)
        await open(app)
        await app.waitFor(shows)
        app.keys('Escape')
        await app.waitGone(shows)
        app.keys('Escape')
        await app.waitFor(GUARD)
        await sleep(150)
        assert.equal(interrupts(app), 0, `${name}: Claude was not interrupted`)
        assert.match(app.screen(), /⏳ in queue/, `${name}: the queued message waits`)
        assert.deepEqual(app.sent().map(m => m.text).filter(t => t === 'next please'), [], `${name}: nothing queued was sent`)
      }
      // A fresh Esc, once the guard has passed: it interrupts.
      await sleep(1100)
      app.keys('Escape')
      await app.waitFor('Interrupted.')
      await app.waitLog(e => e.type === 'control_request' && e.request?.subtype === 'interrupt')
    }))

  test('a second after ← back, or after an Esc that closed something, Esc warns; past both it interrupts', () =>
    withApp({ env: { CLUED_TOAST_MS: '1500' } }, async app => {
      await app.send('hold on')
      await app.waitFor('Slow work')
      // ← back (a click, not an Esc): only the second after it is guarded.
      app.keys('C-g')
      await app.waitFor('Playing Comet')
      await app.click('← back')
      await app.waitGone('Playing Comet')
      app.keys('Escape')
      await app.waitFor(GUARD)
      assert.equal(interrupts(app), 0)
      // An Esc that closed the game, then a wait past the second: the next Esc still only warns.
      await app.waitGone(GUARD)
      app.keys('C-g')
      await app.waitFor('Playing Comet')
      app.keys('Escape')
      await app.waitGone('Playing Comet')
      await sleep(1200)
      app.keys('Escape')
      await app.waitFor(GUARD)
      assert.equal(interrupts(app), 0)
      // That one closed nothing: past the second, the next interrupts.
      await sleep(1100)
      app.keys('Escape')
      await app.waitFor('Interrupted.')
      await app.waitLog(e => e.type === 'control_request' && e.request?.subtype === 'interrupt')
    }))

  test('Esc mashed out of the game (key repeat) never interrupts', () =>
    withApp({ env: { CLUED_TOAST_MS: '1500' } }, async app => {
      await app.send('hold on')
      await app.waitFor('Slow work')
      app.keys('C-g')
      await app.waitFor('Playing Comet')
      for (let i = 0; i < 6; i++) app.keys('Escape')
      await app.waitFor(GUARD)
      await sleep(300)
      assert.equal(interrupts(app), 0)
      assert.match(app.screen(), /● working/)
      app.release('slow')
    }))
})
