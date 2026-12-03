// The panel's Artifacts tab (what Claude made in this session, beside ★ Saved), in its sub-tabs
// (Artifacts, Images, Links, Files), and the PRs section's PRs Claude opened: listed live as Claude
// works and again on resume, switched by a click and by ←/→, opened, gone to in the chat, removed
// (kept with the session, back with undo or show, per sub-tab), with the keys, and at a narrow width.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { frozenClock, rowOf, withApp, writeSession } from './harness.ts'
import type { App } from './harness.ts'
import { fakeGh, prJson } from './fake-gh.ts'

/** A small PNG of one colour. */
function png(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (b: Buffer) => {
    let c = 0xffffffff
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(8 + data.length + 4)
    out.writeUInt32BE(data.length, 0)
    t.copy(out, 4)
    out.writeUInt32BE(crc(t), 8 + data.length)
    return out
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc((w * 3 + 1) * h, 90)
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** What the stubbed viewers and browser were asked to open (open.log, or Windows' through notify.log on WSL). */
const opened = (app: App) => app.read('open.log') + app.read('notify.log')
const kept = (home: string, id: string) => (existsSync(join(home, '.clued', 'sessions', `${id}.json`)) ? JSON.parse(readFileSync(join(home, '.clued', 'sessions', `${id}.json`), 'utf8')) : {})
/** The panel's part of the screen (left of its divider). */
const panelOf = (app: App, s: string) => s.split('\n').map(l => [...l].slice(0, app.divider()).join('')).join('\n')
/** The panel's last row: its tab row. */
const lastRow = (s: string) => s.split('\n').filter(l => l.trim()).at(-1) ?? ''

const setup = ({ dir }: { dir: string }) => {
  writeFileSync(join(dir, 'shot.png'), png(40, 20))
  fakeGh(dir)
  writeFileSync(join(dir, 'pr.json'), JSON.stringify(prJson(Date.now(), { number: 164, title: 'Reject expired coupon codes', url: 'https://github.com/acme/shop/pull/164', state: 'MERGED' })))
}

describe('the Artifacts tab', () => {
  test('what Claude made, live, in sub-tabs: Artifacts, Images, Links, Files, each with its count; a click switches; only the links that are its result; its PR in PRs', () =>
    withApp({ setup, height: 46 }, async app => {
      await app.send('make the artifacts')
      await app.waitFor('Opened PR #164')
      // In the tab row (nothing saved: no ★ tab), counting all of it; a click opens it over the row.
      await app.waitFor(/Artifacts 8/)
      await app.openTab('Art')
      let s = panelOf(app, await app.waitFor('◈ Coupon rules'))
      assert.match(rowOf(s, 'Artifacts'), /^Artifacts +✕ close│/)
      assert.match(lastRow(s), /^ Artifacts 8 /)
      assert.ok(!s.includes('★'))
      // Under its title, the sub-tabs: Artifacts (the claude.ai page) open and first, the others by their
      // marks, each with its count and a • (not seen yet).
      assert.match(rowOf(s, '▢ 4'), /^ {2}Artifacts 1 {2}▢ 4• ↗ 1• ▤ 2• *│/)
      assert.ok(!s.includes('Throughput chart') && !s.includes('Load test report'))
      // A click on Images: the reply's diagram, chart and image (later in the reply first), then the screenshot by its file name.
      await app.click('▢ 4', { area: 'panel' })
      s = panelOf(app, await app.waitFor('▥ Throughput chart'))
      assert.match(rowOf(s, 'Images 4'), /^ ◈ 1 {2}Images 4 {2}↗ 1• ▤ 2• *│/)
      const order = ['◇ A code moves', '▥ Throughput chart', '▣ Checkout and', '▢ home.png'].map(t => s.indexOf(t))
      assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1]!)), s)
      assert.ok(!s.includes('Coupon rules'))
      // Links: the result link; a reference inside a sentence and the PR's link are not results here.
      await app.click('↗ 1', { area: 'panel' })
      s = panelOf(app, await app.waitFor('↗ Load test report'))
      assert.ok(!s.includes('k6.io') && !s.includes('pull/164'))
      // Files: the documents Claude created, not folded; not the one in code or the one it only edited.
      await app.click('▤ 2', { area: 'panel' })
      s = panelOf(app, await app.waitFor('▤ docs/report.md'))
      assert.match(s, /▤ summary\.csv/)
      assert.match(s, /created by Claude · no code/)
      assert.ok(!s.includes('gen.md') && !s.includes('notes.txt'))
      assert.match(rowOf(s, 'Files 2'), /^ ◈ 1 ▢ 4 ↗ 1 {2}Files 2 *│/)
      // The PR gh opened: in the PRs tab, marked, with what gh says of it (merged, dimmed).
      await app.openTab('PRs')
      s = panelOf(app, await app.waitFor('opened by Claude'))
      assert.match(s, /\nPRs /)
      assert.match(rowOf(s, '#164'), /#164 Reject/)
      await app.waitFor(s => rowOf(panelOf(app, s), '#164 ').includes('merged') || rowOf(panelOf(app, s), '#164 ').includes('Reject'))
      // Back to Artifacts: on the sub-tab chosen last.
      await app.openTab('Art')
      s = panelOf(app, await app.waitFor('▤ docs/report.md'))
      // A click on a title opens it: the page in the browser, an image in the viewer, a document in its app.
      await app.click('docs/report.md', { area: 'panel' })
      await app.waitFor(() => opened(app).includes('report.md'))
      await app.click('◈ 1', { area: 'panel' })
      await app.click('Coupon rules', { area: 'panel' })
      await app.waitFor(() => app.read('open.log').includes('https://claude.ai/code/artifact/abc123'))
      await app.click('▢ 4', { area: 'panel' })
      await app.click('Throughput chart', { area: 'panel' })
      await app.waitFor(() => opened(app).includes('chart.png'))
      // A click on a sub-tab gives it the keys, on its first row (shown whole); a click elsewhere takes them back.
      await app.click('▤ 2', { area: 'panel' })
      await app.waitFor('created · CSV')
      await app.click({ row: 3, col: 90 })
      await app.waitGone('created · CSV')
      // The pointer on a row changes nothing: no row grows, nothing moves.
      await app.settle()
      const still = panelOf(app, app.screen())
      await app.hover('summary.csv', { area: 'panel' })
      await app.settle()
      assert.equal(panelOf(app, app.screen()), still)
      assert.ok(!still.includes('created · CSV'))
      // A click on its mark: the row picked, what it is under it, its actions; again: closed.
      await app.click('▤ summary.csv', { area: 'panel' })
      s = panelOf(app, await app.waitFor('created · CSV'))
      assert.match(s, /↗ open +↩ in chat +✕ remove/)
      await app.click('▤ summary.csv', { area: 'panel' })
      await app.waitGone('created · CSV')
      await app.click('▤ summary.csv', { area: 'panel' })
      await app.waitFor('created · CSV')
      // ✕ remove: "removed · undo" in its place, out of the counts; undo brings it back.
      await app.click('✕ remove', { area: 'panel' })
      await app.waitFor('Removed from this list only: the file stays on disk')
      s = panelOf(app, await app.waitFor('removed · undo'))
      assert.match(lastRow(s), / Artifacts 7 /)
      assert.match(s, /Files 1 /)
      await app.click('undo', { area: 'panel' })
      await app.waitGone('removed · undo')
      // Back, on one line; a click on its mark opens it again, and Esc closes it.
      await app.waitFor('▤ summary.csv')
      await app.click('▤ summary.csv', { area: 'panel' })
      await app.waitFor('created · CSV')
      app.keys('Escape')
      await app.waitGone('created · CSV')
      await app.waitFor('summary.csv')
    }))

  test('the keys: ←→ switch sub-tabs, ↑↓ move, Enter opens, j goes to the reply, x removes, u undoes, Esc back to typing; any other key types; opened again, the sub-tab with something new', () =>
    withApp({ setup, height: 46 }, async app => {
      await app.send('make the artifacts')
      await app.waitFor('Opened PR #164')
      // Opened from the tab row, it has the keys, on the first row of its first sub-tab.
      await app.openTab('Art')
      await app.hover({ row: 1, col: 100 })
      let s = await app.waitFor('↑↓ move')
      assert.match(s, /Artifacts {2}↑↓ move · ←→ tabs · Enter open · j in chat/)
      assert.match(panelOf(app, s), /▸◈ Coupon rules/)
      // Enter opens the page.
      app.keys('Enter')
      await app.waitFor(() => app.read('open.log').includes('https://claude.ai/code/artifact/abc123'))
      // ← at the first stays; → Images, on its first row; ↓ to the chart, Enter opens it.
      app.keys('Left')
      await app.settle()
      assert.match(panelOf(app, app.screen()), /▸◈ Coupon rules/)
      app.keys('Right')
      s = await app.waitFor(/▸◇ A code moves/)
      assert.match(panelOf(app, s), /Images 4 /)
      app.keys('Down')
      await app.waitFor(/▸▥ Throughput chart/)
      app.keys('Enter')
      await app.waitFor(() => opened(app).includes('chart.png'))
      // x: removed from the list only; the hint says so, u brings it back.
      app.keys('x')
      s = await app.waitFor('Removed from this list only: the chart stays in the chat · u undo')
      assert.match(panelOf(app, s), /▸▣ Checkout and coupons/)
      app.keys('u')
      await app.waitFor(/▸▥ Throughput chart/)
      // Enter on a diagram with no mmdc goes to it in the chat and says why.
      app.keys('Up')
      await app.waitFor(/▸◇ A code moves/)
      app.keys('Enter')
      await app.waitFor(/The diagram isn't drawn here|still being drawn|Couldn't draw/)
      // → Links; j: the chat at the reply.
      app.keys('Right')
      await app.waitFor(/▸↗ Load test report/)
      app.keys('j')
      await app.settle()
      // Esc: back to typing (the hint goes, nothing interrupted); the tab folds, as it was just opened.
      app.keys('Escape')
      await app.waitGone('↑↓ move')
      await app.waitGone('↗ Load test report')
      // Opened again: on Files, the one with something new (never seen yet).
      await app.openTab('Art')
      s = await app.waitFor('↑↓ move')
      assert.match(panelOf(app, s), /▸▤ /)
      assert.match(panelOf(app, s), /Files 2 /)
      // Any other key, while it has the keys, types instead; the tab stays open.
      app.type('hello')
      s = await app.waitFor('│ hello')
      assert.ok(!s.includes('↑↓ move'))
      assert.ok(s.includes('▤ summary.csv'))
      // A click on a row's mark gives them again; a click elsewhere takes them back too: j and x type.
      app.keys('C-u')
      await app.click('▤ summary.csv', { area: 'panel' })
      await app.waitFor('↑↓ move')
      await app.click({ row: 3, col: 90 })
      await app.waitGone('↑↓ move')
      app.type('jx')
      await app.waitFor('│ jx')
    }))

  test('the sub-tab chosen and what was removed stay after a restart; "N removed · show" in its own sub-tab brings them back; a narrow panel keeps ↩ only', async () => {
    // The app's clock is frozen at mid-day (frozenClock), the session an hour before: its rows say the
    // time alone ("13:32"), never a weekday, which a real clock just past midnight would add.
    const NOW = Date.UTC(2026, 11, 3, 14, 32)
    const t0 = NOW - 3600_000
    const at = (min: number) => new Date(t0 + min * 60_000).toISOString()
    const history = (work: string) => [
      { type: 'user', timestamp: at(0), message: { content: 'Draw the checkout flow and give me the report.' } },
      { type: 'assistant', timestamp: at(2), message: { content: [{ type: 'tool_use', id: 'b-1', name: 'Bash', input: { command: 'gh pr create --title "Faster checkout" --fill' } }] } },
      { type: 'user', timestamp: at(3), message: { content: [{ type: 'tool_result', tool_use_id: 'b-1', content: 'https://github.com/acme/shop/pull/170' }] } },
      { type: 'assistant', timestamp: at(4), message: { stop_reason: 'end_turn', content: [{ type: 'text', text: `![Checkout flow with the coupon service in the middle](${work}/flow.png)\n\nReport: https://perf.example.dev/runs/2041\n\nThe PR: https://github.com/acme/shop/pull/170` }] } },
    ]
    let saved: unknown
    await withApp({
      args: ['--resume', 'art'], height: 40, env: frozenClock(NOW), setup: ({ dir, home, work }) => {
        fakeGh(dir)
        writeFileSync(join(dir, 'pr.json'), JSON.stringify(prJson(NOW, { number: 170, title: 'Faster checkout', url: 'https://github.com/acme/shop/pull/170' })))
        writeFileSync(join(work, 'flow.png'), png(30, 20))
        writeSession(home, work, 'art', history(work))
      },
    }, async app => {
      await app.waitFor(/Artifacts 2/)
      await app.openTab('Art')
      // No published page: Images first, then Links.
      let s = panelOf(app, await app.waitFor('▣ Checkout flow with'))
      assert.match(rowOf(s, 'Images 1'), /^ {2}Images 1 {2}· Links 1• *│/)
      assert.match(rowOf(s, '▣ Checkout'), / 13:36 ↩/)
      // ✓ done (under the pointer) takes Claude's PR off the list, for good in this session.
      await app.openTab('PRs')
      s = panelOf(app, await app.waitFor('opened by Claude'))
      assert.match(s, /✻ opened by Claude/)
      // (Its failing check is in Waiting on you too: the PR's own row is the one with its title.)
      await app.hover('Faster checkout', { area: 'panel' })
      await app.click('✓ done', { area: 'panel' })
      await app.waitGone('opened by Claude')
      // Nothing left in PRs: its tab goes; Artifacts again, on Links: it has something new.
      await app.openTab('Art')
      // It has the keys, on its first row: shown whole, with its actions.
      s = panelOf(app, await app.waitFor('✕ remove'))
      assert.match(s, /▸↗ Report/)
      assert.match(rowOf(s, 'Links 1'), /^ Images 1 · {2}Links 1 *│/)
      await app.click('✕ remove', { area: 'panel' })
      await app.waitFor('Removed from this list only: the link stays online')
      await app.waitFor(() => kept(app.home, 'art').artifacts?.removed?.length === 1 && kept(app.home, 'art').artifacts?.sub === 'links' && kept(app.home, 'art').prs?.['https://github.com/acme/shop/pull/170']?.done === true)
      saved = kept(app.home, 'art')
    })
    await withApp({
      args: ['--resume', 'art'], width: 100, height: 40, env: frozenClock(NOW), setup: ({ dir, home, work }) => {
        fakeGh(dir)
        writeFileSync(join(work, 'flow.png'), png(30, 20))
        writeSession(home, work, 'art', history(work))
        mkdirSync(join(home, '.clued', 'sessions'), { recursive: true })
        writeFileSync(join(home, '.clued', 'sessions', 'art.json'), JSON.stringify(saved))
      },
    }, async app => {
      // The tab open when it quit is open again, on the sub-tab chosen: Links, its one removed under it.
      let s = panelOf(app, await app.waitFor('1 removed · show'))
      assert.ok(!s.includes('Report'))
      assert.match(s, /nothing left to show/)
      assert.ok(!s.includes('opened by Claude'))
      // (Its image's file is in another folder in this run: Images has something new, •.)
      assert.match(rowOf(s, 'Links 0'), /^ Images 1•? · {2}Links 0 *│/)
      // Images: nothing removed there. Narrow: no times, only ↩ (its first row, picked by the click, back on one line once the keys are taken back).
      await app.click('Images 1', { area: 'panel' })
      await app.waitFor('↗ open ↩ chat ✕ remove')
      await app.click({ row: 3, col: 80 })
      s = panelOf(app, await app.waitGone('↗ open ↩ chat ✕ remove'))
      assert.ok(!s.includes('removed · show'))
      assert.match(rowOf(s, '▣ Checkout'), /…\s*↩/)
      assert.doesNotMatch(rowOf(s, '▣ Checkout'), /\d\d:\d\d/)
      // Links again: show brings its one back.
      await app.click('Links 0', { area: 'panel' })
      await app.click('1 removed · show', { area: 'panel', dx: 12 })
      s = panelOf(app, await app.waitFor('↗ Report'))
      assert.match(rowOf(s, 'Links 1'), /^ Images 1 · {2}Links 1 *│/)
      await app.click('Images 1', { area: 'panel' })
      s = panelOf(app, await app.waitFor('↗ open ↩ chat ✕ remove'))
      assert.match(s, /coupon service in\s.*\n.*the middle/)
      // ↩ goes to the reply in the chat.
      await app.click('↩ chat', { area: 'panel' })
      await app.settle()
    })
  })
})
