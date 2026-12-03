// Dismissing a request under Not started, in the app with the fake Claude: by its ✕ or `✕ dismiss`,
// the status line and its undo, the next message telling Claude (and only that one), a ▶ start
// waiting in queue taken out with it, and a /reload and resume keeping it dismissed.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { frozenClock, rowOf, withApp, writeSession } from './harness.ts'
import type { App } from './harness.ts'

/** Thursday 3 Dec 2026, 14:32 UTC. */
const NOW = Date.UTC(2026, 11, 3, 14, 32)
const STATUS = 'dismissed: Claude is told with your next message · undo'
const NOTE = 'The user dismissed their request T1 (“Topic T1”): don\'t do that work, and stop reporting it as owed (tag it "done").'

/** A saved panel width (prefs), wide enough for the row's actions and the status line in full. */
const widePanel = ({ home }: { home: string }) => {
  mkdirSync(join(home, '.clued'), { recursive: true })
  writeFileSync(join(home, '.clued', 'panel.json'), JSON.stringify({ width: 60 }))
}
const kept = (app: App, id = 's1') => JSON.parse(readFileSync(join(app.home, '.clued', 'sessions', `${id}.json`), 'utf8'))
/** What the app kept for the session, once it says `ok` (it writes a moment after a change). */
const keptWhen = async (app: App, ok: (k: any) => boolean, id = 's1') => {
  await app.waitFor(() => { try { return ok(kept(app, id)) } catch { return false } })
  return kept(app, id)
}
/** Moves the app's frozen clock on by `ms` (past the undo's few seconds). */
const ahead = (app: App, ms: number) => writeFileSync(join(app.dir, 'clock-ahead'), String(ms))

describe('dismiss a request under Not started', () => {
  test('✕ on its row: it leaves at once, ⊘ in your messages, the status line; your next message tells Claude, once', () =>
    withApp({ setup: widePanel, width: 160, height: 44, env: frozenClock(NOW) }, async app => {
      await app.send('please do it later')
      let s = await app.waitFor('▷ Topic T1')
      assert.match(rowOf(s, '▷ Topic T1'), /✕ ▷ Topic T1 +▶ start ✕ dismiss \d+s│/)
      await app.click('✕ ▷ Topic T1', { area: 'panel' })
      s = await app.waitFor(STATUS)
      assert.ok(!s.includes('▷ Topic T1'), 'the row left at once')
      assert.match(s, /Not started +│/)
      // Done, but not answered: ⊘, not ✓.
      assert.match(s, /⊘ please do it later/)
      assert.ok(!/✓ please do it later/.test(s))
      const k = await keptWhen(app, k => k.drops?.length === 1)
      assert.deepEqual(k.drops, ['T1'])
      assert.equal(k.board.topics.find((t: any) => t.id === 'T1').dropped, true)
      // Nothing sent for it on its own: the only message Claude has is the request itself.
      assert.deepEqual(app.sent().map(m => m.text), ['please do it later'])
      // Its few seconds go by: the status line with them.
      ahead(app, 10_000)
      await app.send('what time is it')
      s = await app.waitFor(s => s.includes('Echo: what time is it') && !s.includes(STATUS))
      assert.ok(!s.includes('Not started'))
      assert.ok(app.sent().at(-1)!.note.includes(NOTE), app.sent().at(-1)!.note)
      await keptWhen(app, k => !k.drops)
      // Told once: the message after it doesn't say it again.
      await app.send('and the date')
      await app.waitIdle('Echo: and the date')
      assert.ok(!app.sent().at(-1)!.note.includes('dismissed their request'))
      // Still dismissed: its view says so, and Claude was told.
      await app.click('⊘', { area: 'panel' })
      s = await app.waitFor('▣ Request T1')
      assert.match(s, /⊘ dismissed/)
      assert.match(s, /You dismissed it from Not started: Claude was told to drop it\./)
      // ↺ restore: listed again, owed again.
      await app.click('↺ restore', { area: 'chat' })
      app.keys('Escape')
      s = await app.waitFor('▷ Topic T1')
      assert.match(s, /Not started +1│/)
    }))

  test('✕ dismiss, then undo: the row is back, and Claude never hears of it', () =>
    withApp({ setup: widePanel, width: 160, height: 44, env: frozenClock(NOW) }, async app => {
      await app.send('please do it later')
      await app.waitFor('▷ Topic T1')
      await app.click('✕ dismiss', { area: 'panel' })
      let s = await app.waitFor(STATUS)
      assert.ok(!s.includes('▷ Topic T1'))
      await app.click('undo', { area: 'panel' })
      s = await app.waitFor('▷ Topic T1')
      assert.ok(!s.includes(STATUS))
      assert.match(s, /Not started +1│/)
      await keptWhen(app, k => !k.drops?.length && !k.board.topics.find((t: any) => t.id === 'T1').dropped)
      await app.send('something else')
      await app.waitIdle('Echo: something else')
      assert.ok(!app.sent().at(-1)!.note.includes('dismissed their request'))
      assert.match(app.screen(), /▷ Topic T1/)
    }))

  test('written about inside its view: yours again, and Claude is not told to drop it', () =>
    withApp({ setup: widePanel, width: 160, height: 44, env: frozenClock(NOW) }, async app => {
      await app.send('please do it later')
      await app.waitFor('▷ Topic T1')
      await app.click('✕ dismiss', { area: 'panel' })
      await app.waitFor('⊘ please do it later')
      await app.click('⊘', { area: 'panel' })
      await app.waitFor('Claude is told with your next message')
      await app.send('actually, do it with tests')
      await app.waitFor(() => app.sent().length === 2)
      const note = app.sent().at(-1)!.note
      assert.ok(!note.includes('dismissed their request'), note)
      assert.match(note, /from inside the view of their request T1/)
      await keptWhen(app, k => !k.drops && !k.board.topics.find((t: any) => t.id === 'T1').dropped)
    }))

  test('queued with + queue: dismissing takes the ▶ start out of the queue too', () =>
    withApp({ setup: widePanel, width: 160, height: 44, env: frozenClock(NOW) }, async app => {
      await app.send('please do it later')
      await app.waitFor('▷ Topic T1')
      await app.send('hold on')
      await app.waitFor(s => /▷ Topic T1 +\+ queue ✕ dismiss \d+s│/.test(s) && s.includes('Slow work'))
      await app.click('+ queue', { area: 'panel' })
      await app.waitFor(/⏳ Please start on T1 now\. +in queue/)
      await app.click('✕ dismiss', { area: 'panel' })
      let s = await app.waitFor('✕ deleted “Please start on T1 now.” · taken back before Claude read it')
      assert.match(s, new RegExp(STATUS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      assert.ok(!s.includes('in queue'))
      app.release('slow')
      s = await app.waitIdle('The slow work is done.')
      // Claude never started on it.
      assert.ok(!s.includes('Started on it.'))
      assert.ok(!s.includes('▷ Topic T1'))
      await app.send('next thing')
      await app.waitIdle('Echo: next thing')
      assert.ok(app.sent().at(-1)!.note.includes(NOTE), app.sent().at(-1)!.note)
    }))

  test('a /reload and a resume keep it dismissed, and the note still goes with the next message', async () => {
    let saved = ''
    await withApp({ setup: widePanel, width: 160, height: 44, env: frozenClock(NOW) }, async app => {
      await app.send('please do it later')
      await app.waitFor('▷ Topic T1')
      await app.click('✕ dismiss', { area: 'panel' })
      await app.waitFor(STATUS)
      await keptWhen(app, k => k.drops?.length === 1)
      await app.send('/reload')
      assert.equal(await app.waitExit(), 75)
      saved = JSON.stringify(await keptWhen(app, k => k.drops?.[0] === 'T1'))
    })
    const setup = ({ home, work }: { home: string; work: string }) => {
      widePanel({ home })
      const at = (min: number) => new Date(NOW - min * 60_000).toISOString()
      writeSession(home, work, 'old-1', [
        { type: 'user', timestamp: at(5), message: { content: [{ type: 'text', text: 'please do it later' }, { type: 'text', text: '[clued] This message is topic T1.' }] } },
        { type: 'assistant', timestamp: at(4), message: { content: [{ type: 'text', text: '<<reply T1>>\nOK, I\'ll get to it after the current work.\n<clued>{"topics":[{"id":"T1","title":"Topic T1","status":"claude"}]}</clued>' }] } },
      ])
      mkdirSync(join(home, '.clued', 'sessions'), { recursive: true })
      writeFileSync(join(home, '.clued', 'sessions', 'old-1.json'), saved)
    }
    await withApp({ setup, args: ['--resume', 'old-1'], width: 160, height: 44, env: frozenClock(NOW) }, async app => {
      let s = await app.waitFor('⊘ please do it later')
      assert.ok(!s.includes('Not started'))
      assert.ok(!s.includes(STATUS))
      await app.click('⊘', { area: 'panel' })
      s = await app.waitFor('▣ Request T1')
      assert.match(s, /Claude is told with your next message/)
      app.keys('Escape')
      await app.waitGone('▣ Request T1')
      await app.send('hello again')
      await app.waitIdle('Echo: hello again')
      assert.ok(app.sent().at(-1)!.note.includes(NOTE), app.sent().at(-1)!.note)
      await keptWhen(app, k => !k.drops && k.board.topics.find((t: any) => t.id === 'T1').dropped === true, 'old-1')
    })
  })
})
