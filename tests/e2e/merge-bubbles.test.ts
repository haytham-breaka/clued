// Claude's reply parts on the same message, one right after the other, are one bubble: in one turn
// (a part before a step, the answer after it) and across turns (an update Claude writes by itself on
// the message it just answered, streamed in). Each test plays the app's frames back through a terminal
// of its own (vt.ts): from the first part on, every frame shows one bubble for that message, and no
// words once shown go missing.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { frozenClock, withApp } from './harness.ts'
import type { App } from './harness.ts'
import { Vt } from './vt.ts'

const W = 120
const H = 40
const NOW = Date.UTC(2026, 11, 3, 14, 32)

/** A screen's chat: the columns right of the panel. */
function chatOf(screen: string): string {
  const rows = screen.split('\n')
  const edge = rows[0]!.indexOf('│')
  return rows.map(r => [...r].slice(edge + 1).join('')).join('\n')
}

/** Every frame the app wrote so far, as the chat shows it. */
function frames(app: App): string[] {
  const vt = new Vt(W, H)
  return app.output().split('\x1b[?2026l').map(chunk => chatOf(vt.feed(chunk).rows.map((_, r) => vt.text(r)).join('\n')))
}

/** Claude's bubbles quoting `msg` in a frame's chat: their top borders. */
const bubblesOn = (frame: string, msg: string) => frame.split('\n').filter(l => l.includes('╭─') && l.includes(`↩ “${msg}”`)).length

/** From the first frame that shows `first`: one bubble on `msg` in each, and `words` never gone once shown. */
function oneBubbleThroughout(app: App, msg: string, first: string, words: string[]) {
  const all = frames(app)
  const from = all.findIndex(f => f.includes(first))
  assert.ok(from >= 0, `"${first}" never showed`)
  all.slice(from).forEach((f, i) => assert.equal(bubblesOn(f, msg), 1, `frame ${from + i} of ${all.length}:\n${f}`))
  for (const w of words) {
    const at = all.findIndex(f => f.includes(w))
    assert.ok(at >= 0, `"${w}" never showed`)
    const gone = all.slice(at).findIndex(f => !f.includes(w))
    assert.equal(gone, -1, `"${w}" vanished in frame ${at + gone}:\n${all[at + gone]}`)
  }
}

describe('reply parts on one message, one right after the other, are one bubble', () => {
  test('two parts in one turn: one bubble, one row under it, one Unread row; nothing lost', () =>
    withApp({ width: W, height: H, unfocused: true, env: frozenClock(NOW) }, async app => {
      const msg = 'two parts one message'
      await app.send(msg)
      const s = await app.waitIdle('test for it is in.')
      oneBubbleThroughout(app, msg, "Good — glad it's back.", ["Good — glad it's back.", 'The check passed too'])
      const chat = chatOf(s)
      // Their words one after the other, a blank line between, in one bubble.
      assert.match(chat, /╭─ ● new {2}↩ “two parts one message” ─+╮\n +│ Good — glad it's back\. +│\n +│ +│\n +│ The check passed too/)
      // One row under it (both new: no ● new inside, the tag says it).
      assert.equal(chat.split('\n').filter(l => /^ +↩ reply/.test(l)).length, 1)
      assert.ok(!/│ ● new +│/.test(chat))
      // The panel lists the bubble once; ✓ on it marks both parts read.
      assert.match(s, /Unread {2}Read +1 next ▸│/)
      await app.click('✓ ●', { area: 'panel' })
      await app.waitFor(x => /Unread {2}Read +none│/.test(x) && !chatOf(x).includes('● new'))
    }))

  test('an update on the message Claude just answered streams into that bubble; ● new marks where it starts; 👍 goes on it', () =>
    withApp({ width: W, height: H, unfocused: true, env: frozenClock(NOW) }, async app => {
      const msg = 'a follow-up on one message'
      await app.send(msg)
      await app.waitIdle("Good — glad it's back.")
      // Read: its border goes grey.
      await app.click('✓ ●', { area: 'panel' })
      await app.waitFor(x => /Unread {2}Read +none│/.test(x))
      app.release('mf')
      let s = await app.waitIdle('after a reload.')
      oneBubbleThroughout(app, msg, "Good — glad it's back.", ["Good — glad it's back.", 'The check passed too: ', 'the panel draws it again'])
      const chat = chatOf(s)
      // New since a part of it is; ● new on the line where the words you haven't read start; the update's time on the right.
      assert.match(chat, /╭─ ● new {2}↩ “a follow-up on one message” ─+ 14:32 ─╮\n +│ Good — glad it's back\. +│\n +│ ● new +│\n +│ The check passed too: the panel draws it again after a reload\. +│\n +╰─+╯/)
      // The update's turn has no line of its own: nothing between, nothing after.
      assert.ok(!chat.includes('followed up'))
      assert.equal(chat.split('\n').filter(l => /^ +↩ reply/.test(l)).length, 1)
      // A 👍 goes on the latest part: what Claude said last.
      await app.hover('The check passed too', { area: 'chat' })
      await app.click('👍', { area: 'chat' })
      s = await app.waitFor(x => /─ 👍 ─╯/.test(x))
      const kept = await app.waitFor(() => /"part:follow-[^"]*:0":\[\{"emoji":"👍"/.test(app.read('home/.clued/sessions/s1.json')))
      assert.ok(kept)
    }))
})
