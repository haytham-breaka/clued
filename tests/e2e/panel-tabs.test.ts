// The panel's layout, live (app/panel.ts, app/main.ts): what needs you now always shown (Waiting on you
// with a PR's failed check promoted into it, Agents with each one's background commands under it), and
// one tab row at the foot (Artifacts, PRs…), a tab opening above it and folding again with Esc, ✕ close
// or a second click, remembered with the session.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { rowOf, withApp, writeSession } from './harness.ts'
import type { App } from './harness.ts'
import { fakeGh, prJson } from './fake-gh.ts'

/** A small grey PNG. */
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

/** The panel's part of the screen (left of its divider). */
const panelOf = (app: App, s: string) => s.split('\n').map(l => [...l].slice(0, app.divider() - 1).join('')).join('\n')
const lastRow = (s: string) => s.split('\n').filter(l => l.trim()).at(-1) ?? ''
const kept = (home: string) => {
  const dir = join(home, '.clued', 'sessions')
  const f = existsSync(dir) ? readdirSync(dir).find(x => x.endsWith('.json')) : undefined
  return f ? JSON.parse(readFileSync(join(dir, f), 'utf8')) : {}
}

// The PR Claude opens (#164): open, its test (macos) check failing (fake-gh's PR).
const setup = ({ dir }: { dir: string }) => {
  writeFileSync(join(dir, 'shot.png'), png(40, 20))
  fakeGh(dir)
  writeFileSync(join(dir, 'pr.json'), JSON.stringify(prJson(Date.now(), { number: 164, title: 'Reject expired coupon codes', url: 'https://github.com/acme/shop/pull/164' })))
}

describe('the panel: what needs you now, and one tab row', () => {
  test('a failing PR check in Waiting on you, commands under their owners in Agents, Artifacts opened from the tab row and closed with Esc', () =>
    withApp({ setup, height: 46, width: 130 }, async app => {
      await app.send('make the artifacts')
      await app.waitFor('Opened PR #164')
      // The PR's failed check needs you: in Waiting on you, not only in its tab.
      let s = panelOf(app, await app.waitFor('PR #164: test (macos) failed'))
      assert.match(rowOf(s, 'Waiting on you'), /Waiting on you +1/)
      // What Claude made and its PR: in the tab row only, Artifacts with a • (new since you last looked).
      assert.match(lastRow(s), /Artifacts 5• · PRs 1•?/)
      assert.ok(!s.includes('Images & diagrams'))
      assert.ok(!/^PRs /m.test(s))
      // Claude's own background commands, and an agent's: each under whoever started it, no Background section.
      await app.send('more commands')
      await app.waitFor('I stopped the dev server.')
      await app.send('the agent waits on its own work')
      await app.waitFor('Started the PR helper.')
      app.release('wo-stop')
      await app.waitFor('Noted: the PR helper waits on CI.')
      s = panelOf(app, await app.waitFor(/└ ◐ Watch CI/))
      assert.ok(!/^Background/m.test(s), s)
      const rows = s.split('\n')
      const at = (re: RegExp) => rows.findIndex(l => re.test(l))
      assert.ok(at(/✻ Claude/) >= 0 && at(/✻ Claude/) < at(/└ ✕ Lint every/), s)
      assert.ok(at(/└ ✕ Lint every.* failed/) < at(/└ ◐ Wait a long time/), s)
      assert.ok(at(/└ ◐ Wait a long time/) < at(/James \(implementer\)/), s)
      assert.ok(at(/James \(implementer\)/) < at(/└ ◐ Watch CI/), s)
      const order = ['Waiting on you', 'Unread', 'Agents', 'Your recent messages'].map(h => at(new RegExp(`^${h}`)))
      assert.deepEqual([...order].sort((a, b) => a - b), order, s)
      // Open Artifacts from the tab row: above it, its title and ✕ close; the row shows it open, its • gone.
      await app.openTab('Art')
      s = panelOf(app, await app.waitFor('✕ close'))
      assert.match(rowOf(s, '✕ close'), /^Artifacts +✕ close/)
      assert.match(s, /Images & diagrams/)
      assert.ok(at(/Agents/) < s.split('\n').findIndex(l => l.startsWith('Artifacts')))
      assert.match(lastRow(s), /Artifacts 5 /)
      assert.ok(!/Artifacts 5 *•/.test(lastRow(s)))
      // It gives the keys, as a click on the tab always did; Esc folds it.
      await app.waitFor('↑↓ move')
      app.keys('Escape')
      s = panelOf(app, await app.waitGone('✕ close'))
      assert.ok(!s.includes('Images & diagrams'))
      assert.match(lastRow(s), /Artifacts 5 · PRs 1/)
      // Esc folded it: Claude was not interrupted.
      assert.ok(!app.screen().includes('Interrupted'))
      // The PRs tab: the PR there too; ✕ on the promoted row drops it from Waiting on you only.
      await app.openTab('PRs')
      s = panelOf(app, await app.waitFor(/PRs +.*✕ close/))
      assert.match(s, /#164 Reject expired/)
      await app.click('✕ ✗ PR #164', { area: 'panel' })
      s = panelOf(app, await app.waitGone('PR #164: test (macos) failed'))
      assert.ok(!s.includes('Waiting on you'))
      assert.match(s, /#164 Reject expired/)
      // Another tab switches; a second click on the open one folds it.
      await app.openTab('Art')
      s = panelOf(app, await app.waitFor('Images & diagrams'))
      assert.ok(!s.includes('#164 Reject'))
      await app.openTab('Art')
      await app.waitGone('Images & diagrams')
      app.release('wo-ci')
      app.release('wo-done')
    }))

  test('Alt+1… opens the tabs by their place in the row; the open tab is kept with the session, and is open again on resume', async () => {
    await withApp({ setup, height: 46, width: 130 }, async app => {
      await app.send('make the artifacts')
      await app.waitFor('Opened PR #164')
      await app.waitFor(s => /Artifacts 5•? · PRs 1/.test(lastRow(s)))
      app.raw('\x1b2')
      let s = panelOf(app, await app.waitFor(/PRs +.*✕ close/))
      assert.match(s, /#164 Reject expired/)
      app.raw('\x1b1')
      s = panelOf(app, await app.waitFor('Images & diagrams'))
      assert.ok(!s.includes('#164 Reject'))
      // Kept with the session.
      await app.waitFor(() => kept(app.home).panel?.tab === 'artifacts')
      app.keys('Escape')
      await app.waitGone('Images & diagrams')
      await app.waitFor(() => !kept(app.home).panel?.tab)
      // A place with no tab: says so.
      app.raw('\x1b5')
      await app.waitFor('The tab row has 2 tabs')
    })
    // Resumed with a tab open: open again, its • gone (seen as it is).
    await withApp({
      args: ['--resume', 'tabs'], height: 40, setup: ({ home, work }) => {
        const at = (min: number) => new Date(Date.now() - 3600_000 + min * 60_000).toISOString()
        writeSession(home, work, 'tabs', [
          { type: 'user', timestamp: at(0), message: { content: 'Run the load test and give me the report.' } },
          { type: 'assistant', timestamp: at(4), message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Report: https://perf.example.dev/runs/2041' }] } },
        ])
        mkdirSync(join(home, '.clued', 'sessions'), { recursive: true })
        writeFileSync(join(home, '.clued', 'sessions', 'tabs.json'), JSON.stringify({ board: {}, reactions: {}, links: {}, panel: { tab: 'artifacts' } }))
      },
    }, async app => {
      const s = panelOf(app, await app.waitFor('↗ Report'))
      assert.match(rowOf(s, '✕ close'), /^Artifacts +✕ close/)
      assert.match(lastRow(s), /Artifacts 1 /)
    })
  })
})
