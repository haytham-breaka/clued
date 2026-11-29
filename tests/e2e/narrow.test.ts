// A narrow window (the usability eval's 100 columns): the panel starts narrower, the hints drop whole
// pieces instead of cutting their ends, and a panel row cut to fit shows whole under the pointer, or
// when Alt+↑/↓ picks it, without the frame caches keeping a stale tooltip.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { withApp } from './harness.ts'

const LONG = 'Migrate the invoices table so that its total splits into net and tax'
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
/** The row starts with the message whole, run on past the panel's edge (not the chat's own copy of it). */
const TIP = /^[ ▐│›]*✓ Migrate the invoices table so that its total splits into net and tax/

describe('narrow window', () => {
  test('below 120 columns the panel starts at 26; 34 from 120; a width you drag to is kept', () =>
    withApp({ width: 100, height: 35 }, async app => {
      assert.equal(app.divider(), 27)
      app.resize(160, 35)
      await app.waitFor(() => app.divider() === 35)
      app.resize(100, 35)
      await app.waitFor(() => app.divider() === 27)
      // Dragged: that width, whatever the window.
      await app.drag({ row: 10, col: 27 }, { row: 10, col: 31 })
      await app.waitFor(() => app.read('home/.clued/panel.json').includes('"width":30'))
      app.resize(160, 35)
      await sleep(300)
      await app.waitFor(() => app.divider() === 31)
    }))

  test('the hints drop whole pieces: Esc interrupts and Ctrl+G stay, and a queued message keeps ✕ delete', () =>
    withApp({ width: 100, height: 35, env: { CLUED_QUEUE: '' } }, async app => {
      let s = await app.waitFor('Message Claude   (/ commands · Esc cancels a reply)')
      assert.match(s, /⏵ default mode: asks before edits and commands \(shift\+tab to cycle\)/)
      await app.send('hold on')
      s = await app.waitFor('Claude is working… (Esc interrupts · Ctrl+G to play)')
      assert.doesNotMatch(s, /interru…|to c…/)
      await app.send('next please')
      s = await app.waitFor('⏳ in queue · ➤ send now · ✎ edit · ✕ delete')
      app.release('slow')
      await app.waitIdle('Echo: next please')
    }))

  test('at 160 columns, everything as before', () =>
    withApp({ width: 160, height: 35, env: { CLUED_QUEUE: '' } }, async app => {
      assert.equal(app.divider(), 35)
      await app.waitFor('Message Claude   (/ commands · Alt+Enter new line · Esc cancels a reply)')
      await app.send('hold on')
      await app.waitFor('Claude is working… you can still send messages (Esc interrupts · Ctrl+G to play)')
      await app.send('next please')
      await app.waitFor('⏳ in queue: goes when Claude finishes · ➤ send now · ✎ edit · ✕ delete')
      app.release('slow')
      await app.waitIdle('Echo: next please')
    }))

  // Unfocused: no reply counts as read, so Unread keeps its rows and nothing moves under the pointer.
  test('a cut panel row shows whole under the pointer, and goes when the pointer leaves it', () =>
    withApp({ width: 100, height: 35, unfocused: true }, async app => {
      await app.send(LONG)
      await app.waitIdle('Echo: Migrate the')
      await app.send('hi')
      await app.waitIdle('Echo: hi')
      await app.settle()
      const row = app.find('✓ Migrate the', { area: 'panel' })!
      assert.ok(row)
      const whole = () => app.lines()[row.row - 1]!
      assert.doesNotMatch(whole(), TIP)
      await app.hover({ row: row.row, col: 8 })
      await app.waitFor(() => TIP.test(whole()))
      // Off the row (onto one that shows whole): the tooltip goes, nothing of it left on screen.
      const hi = app.find(' hi ', { area: 'panel' })!
      await app.hover({ row: hi.row, col: 8 })
      await app.waitFor(() => !TIP.test(whole()) && /^[^│]*…[^│]*│/.test(whole()))
      await app.hover({ row: row.row, col: 8 })
      await app.waitFor(() => TIP.test(whole()))
      // Into the chat: gone.
      await app.hover({ row: 5, col: 60 })
      await app.waitFor(() => !TIP.test(whole()))
    }))

  test('while Claude works (frames that only turn the spinner), the tooltip stays and then goes', () =>
    withApp({ width: 100, height: 35, unfocused: true }, async app => {
      await app.send(LONG)
      await app.waitIdle('Echo: Migrate the')
      await app.send('hold on')
      await app.waitFor('Slow work')
      await app.settle()
      const row = app.find('✓ Migrate the', { area: 'panel' })!
      const whole = () => app.lines()[row.row - 1]!
      await app.hover({ row: row.row, col: 8 })
      await app.waitFor(() => TIP.test(whole()))
      // Spinner frames come and go: it is there in each capture, a second and a half long.
      for (let i = 0; i < 6; i++, await sleep(250)) assert.match(whole(), TIP)
      await app.hover({ row: 5, col: 60 })
      await app.waitFor(() => !TIP.test(whole()))
      for (let i = 0; i < 6; i++, await sleep(250)) assert.doesNotMatch(whole(), TIP)
      app.release('slow')
    }))

  test('the message Alt+↑ picks shows whole while the box is empty; typing puts it back', () =>
    withApp({ width: 100, height: 35 }, async app => {
      await app.send(LONG)
      await app.waitIdle('Echo: Migrate the')
      app.keys('M-Up')
      await app.waitFor(s => /›✓ Migrate the invoices table so that its total splits into net and tax/.test(s))
      app.type('x')
      await app.waitFor(s => !/›✓ Migrate the invoices table so/.test(s))
    }))
})
