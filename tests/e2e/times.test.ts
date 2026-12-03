// Each message's time in the chat: yours when it went to Claude (none while it is held or in queue),
// Claude's when it wrote its reply, and a resumed session's from Claude Code's session file. The
// app's clock is frozen (frozenClock): Thursday 3 Dec 2026, 14:32 UTC.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { frozenClock, withApp, writeSession } from './harness.ts'

const NOW = Date.UTC(2026, 11, 3, 14, 32, 0)
const iso = (ms: number) => new Date(ms).toISOString()

/** The top border of the bubble whose first row has `text`. */
const borderOf = (screen: string, text: string) => {
  const lines = screen.split('\n')
  const at = lines.findIndex(l => l.includes(`│ ${text}`))
  assert.ok(at > 0, `no bubble with “${text}”`)
  return lines[at - 1]!
}

describe('message times', () => {
  test('a sent message gets its time; one in queue gets it only when it goes, at the time it went', () =>
    withApp({ env: { ...frozenClock(NOW), CLUED_QUEUE: '1' } }, async app => {
      await app.send('hello')
      let s = await app.waitFor('Echo: hello')
      assert.match(borderOf(s, 'hello'), /╭─+ 14:32 ─╮/)
      assert.match(s, /✻ {2}Claude · 14:32/)
      await app.send('hold on')
      await app.waitFor('Slow work')
      await app.send('next please')
      s = await app.waitFor('⏳ in queue')
      assert.match(borderOf(s, 'hold on'), /╭─+ 14:32 ─╮/)
      // Still in the app, not sent: no time on it.
      assert.match(borderOf(s, 'next please'), /╭─+╮/)
      // Five minutes on, Claude's turn ends and it goes: the time it went, not when it was written.
      writeFileSync(join(app.dir, 'clock-ahead'), String(5 * 60_000))
      // The app's clock has moved on once the slow work says how long it has run.
      await app.waitFor(/Working 5m \d+s/)
      app.release('slow')
      s = await app.waitFor('Echo: next please')
      assert.match(borderOf(s, 'next please'), /╭─+ 14:37 ─╮/)
      assert.match(borderOf(s, 'hold on'), /╭─+ 14:32 ─╮/)
      assert.match(s, /✻ {2}Claude · 14:37/)
    }))

  test('a resumed session shows the times from its session file; one it lacks shows none', () =>
    withApp({
      env: frozenClock(NOW),
      height: 60,
      args: ['--resume', 'old'],
      setup: ({ home, work }) => {
        const lastWeek = Date.UTC(2026, 10, 24, 10, 0)
        const tuesday = Date.UTC(2026, 11, 1, 9, 15)
        const morning = Date.UTC(2026, 11, 3, 8, 5)
        writeSession(home, work, 'old', [
          { type: 'user', timestamp: iso(lastWeek), message: { content: 'from last week' } },
          { type: 'assistant', timestamp: iso(lastWeek + 60_000), message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Answer one.' }] } },
          { type: 'user', timestamp: iso(tuesday), message: { content: 'from tuesday' } },
          { type: 'assistant', timestamp: iso(tuesday + 120_000), message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Answer two.' }] } },
          { type: 'user', message: { content: 'no time known' } },
          { type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Answer three.' }] } },
          { type: 'user', timestamp: iso(morning), message: { content: 'from this morning' } },
          { type: 'assistant', timestamp: iso(morning + 30_000), message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Answer four.' }] } },
        ])
      },
    }, async app => {
      const s = await app.waitFor('Answer four.')
      assert.match(borderOf(s, 'from last week'), /╭─+ 24 Nov 10:00 ─╮/)
      assert.match(borderOf(s, 'from tuesday'), /╭─+ Tue 09:15 ─╮/)
      assert.match(borderOf(s, 'no time known'), /╭─+╮/)
      assert.match(borderOf(s, 'from this morning'), /╭─+ 08:05 ─╮/)
      assert.match(s, /✻ {2}Claude · 24 Nov 10:01\n/)
      assert.match(s, /✻ {2}Claude · Tue 09:17\n/)
      assert.match(s, /✻ {2}Claude · 08:05\n/)
      // The reply to the message with no time: Claude's name alone.
      assert.match(s, /✻ {2}Claude\n/)
    }))
})
