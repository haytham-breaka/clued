// A narrow window (the usability eval's 100 columns): the panel starts narrower, the hints drop whole
// pieces instead of cutting their ends, and a panel row cut to fit shows whole when Alt+↑/↓ picks it
// (never under the pointer), wrapped onto more lines inside the panel, without the frame caches keeping
// a stale one.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { withApp } from './harness.ts'
import { cells } from '../../app/text.ts'

const LONG = 'Migrate the invoices table so that its total splits into net and tax'
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
/** The panel's part of a screen line (left of its divider). */
const left = (l: string, div: number) => { let s = ''; for (const ch of l) { if (cells(s + ch) >= div) break; s += ch } return s }
/** Every panel line ends at the divider: nothing of a row runs on into the chat. */
const inPanel = (lines: string[], div: number) => lines.every(l => !l.trim() || [...l].some((_, i) => cells(l.slice(0, i)) === div - 1 && l.slice(i).startsWith('│')) || cells(l) < div)
/** The message's row shown whole: its words wrapped in place under it, in the panel. */
const isGrown = (lines: string[], row: number, div: number) =>
  /✓ Migrate the invoices/.test(left(lines[row - 1]!, div)) && /^[ ▐│]\s{3}\S/.test(left(lines[row]!, div)) && /table/.test(left(lines[row]!, div))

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
      s = await app.waitFor('⏳ in queue · ➤ send now · ↪ add to current (Tab) · ✎ edit · ✕ delete')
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
      await app.waitFor('⏳ in queue: goes when Claude finishes · ➤ send now · ↪ add to current (Tab) · ✎ edit · ✕ delete')
      app.release('slow')
      await app.waitIdle('Echo: next please')
    }))

  // Unfocused: no reply counts as read, so Unread keeps its rows and nothing moves under the pointer.
  test('pointing at panel rows grows none: every row keeps its one line, the panel as it was', () =>
    withApp({ width: 100, height: 35, unfocused: true }, async app => {
      await app.send(LONG)
      await app.waitIdle('Echo: Migrate the')
      await app.send('hi')
      await app.waitIdle('Echo: hi')
      await app.settle()
      const div = app.divider()
      assert.equal(div, 27)
      const row = app.find('✓ Migrate the', { area: 'panel' })!
      assert.ok(row)
      assert.match(left(app.lines()[row.row - 1]!, div), /…/)
      const panel = () => app.lines().map(l => left(l, div)).join('\n')
      const before = panel()
      // Every row of the panel, the cut one and its answer's gist among them: nothing grows or moves.
      for (let r = 1; r <= 35; r++) {
        await app.hover({ row: r, col: 8 })
        await app.settle(150)
        assert.equal(panel(), before, `pointing at row ${r} changed the panel`)
      }
      assert.ok(!isGrown(app.lines(), row.row, div))
      assert.equal(app.find('→ Echo: Migrate', { area: 'panel' })!.row, row.row + 1)
    }))

  test('while Claude works (frames that only turn the spinner), the picked row stays whole and then goes', () =>
    withApp({ width: 100, height: 35, unfocused: true }, async app => {
      await app.send(LONG)
      await app.waitIdle('Echo: Migrate the')
      await app.send('hold on')
      await app.waitFor('Slow work')
      await app.settle()
      const div = app.divider()
      // The newest first: Alt+↑ picks "hold on", Alt+↓ the long one under it.
      app.keys('M-Up')
      await app.waitFor(s => s.includes('›'))
      app.keys('M-Down')
      const at = () => app.find('›✓ Migrate the', { area: 'panel' })?.row ?? 0
      await app.waitFor(() => at() > 0 && isGrown(app.lines(), at(), div))
      const row = at()
      // Spinner frames come and go: it is there in each capture, a second and a half long.
      for (let i = 0; i < 6; i++, await sleep(250)) {
        assert.ok(isGrown(app.lines(), row, div))
        assert.ok(inPanel(app.lines(), div))
      }
      // Esc lets go of the message: back to one line, in every frame after.
      app.keys('Escape')
      await app.waitFor(() => !isGrown(app.lines(), row, div))
      for (let i = 0; i < 6; i++, await sleep(250)) assert.ok(!isGrown(app.lines(), row, div))
      app.release('slow')
    }))

  test('the wheel scrolls a box under the pointer, and no row grows under it after', () =>
    withApp({ width: 100, height: 22, unfocused: true }, async app => {
      for (let i = 0; i < 12; i++) {
        const text = i === 6 ? LONG : `short ${i}`
        await app.send(text)
        await app.waitIdle(`Echo: ${text.slice(0, 12)}`)
      }
      await app.waitFor('12 next ▸')
      await app.settle()
      const div = app.divider()
      const row = app.find('✓ Migrate the', { area: 'panel' })!
      await app.hover({ row: row.row, col: 8 })
      await app.settle()
      assert.ok(!isGrown(app.lines(), row.row, div))
      // Down the list: the box moves on; back up: the long row is there again, cut, on one line.
      app.wheel(row.row, 8, false)
      await app.waitFor(() => !app.find('✓ short 11', { area: 'panel' }))
      assert.ok(inPanel(app.lines(), div))
      app.wheel(row.row, 8, true)
      await app.waitFor(() => app.find('✓ Migrate the', { area: 'panel' })?.row === row.row)
      await app.settle()
      assert.ok(!isGrown(app.lines(), row.row, div))
      assert.match(left(app.lines()[row.row - 1]!, div), /…/)
    }))

  for (const width of [100, 160])
    test(`at ${width} columns, the long message Alt+↑ picks shows whole in the panel while the box is empty; typing puts it back`, () =>
      withApp({ width, height: 35 }, async app => {
        await app.send(LONG)
        await app.waitIdle('Echo: Migrate the')
        await app.send('hi')
        await app.waitIdle('Echo: hi')
        const div = app.divider()
        assert.equal(div, width < 120 ? 27 : 35)
        // The newest first: Alt+↑ picks "hi", Alt+↓ the long one under it.
        app.keys('M-Up')
        await app.waitFor(s => s.includes('›✓ hi'))
        app.keys('M-Down')
        const at = () => app.find('›✓ Migrate the', { area: 'panel' })?.row ?? 0
        await app.waitFor(() => at() > 0 && isGrown(app.lines(), at(), div))
        const ls = app.lines()
        assert.ok(inPanel(ls, div), ls.join('\n'))
        assert.match(left(ls[at() - 1]!, div), /↩ \d\d:\d\d\s*$|↩\s*$/)
        // Nothing of it in the chat's columns, on any row.
        assert.ok(ls.every(l => !/^.{0,40}Migrate the invoices table so that its total/.test(l.slice(l.indexOf('│') + 1)) || !l.includes('›')))
        app.type('x')
        await app.waitFor(() => !isGrown(app.lines(), at() || 1, div) && /…/.test(left(app.lines()[at() - 1] ?? '', div)))
      }))

})
