// Words Claude wrote never vanish from the chat once shown. Each test plays the app's frames back,
// one by one, through a terminal of its own (vt.ts) and checks the chat (right of the panel) of every
// frame after the words first showed: words written before a step, an answer the stream broke off,
// an update folded under a later one. A tag or a reply mark streamed a piece at a time ("<", "<clued")
// never shows in the first place.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { withApp } from './harness.ts'
import type { App } from './harness.ts'
import { Vt } from './vt.ts'

const W = 120
const H = 40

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

/** `words` showed, and every frame since still shows them (or `trace`, a line saying where they went). */
function neverGone(all: string[], words: string, trace?: string) {
  const first = all.findIndex(f => f.includes(words))
  assert.ok(first >= 0, `"${words}" never showed`)
  const gone = all.slice(first).findIndex(f => !f.includes(words) && !(trace && f.includes(trace)))
  assert.equal(gone, -1, `"${words}" vanished in frame ${first + gone} of ${all.length}:\n${all[first + gone]}`)
}

/** The lines the app wrote to sent.log about words it took away or moved. */
const unshown = (app: App) => app.read('home/.clued/sent.log').split('\n').filter(l => l.includes(' unshown '))

describe('words never vanish once shown', () => {
  test('words written before a step stay, whole while Claude works, then as a line a click opens', () =>
    withApp({ width: W, height: H }, async app => {
      await app.send('narrate then work')
      await app.waitIdle('All green now.')
      const all = frames(app)
      neverGone(all, 'Checking the build first.')
      // Whole while it is Claude's latest words, its second line too, through the next step.
      neverGone(all, 'Then the tests, one by one.', 'Checking the build first. ▸')
      const working = all.filter(f => f.includes('Checking the build first.') && f.includes('Working'))
      assert.ok(working.some(f => f.includes('Read README.md')), 'still whole while the step after it runs')
      const bad = working.find(f => !f.includes('All green') && !f.includes('Then the tests, one by one.'))
      assert.equal(bad, undefined, 'whole while Claude works, until it writes again')
      // The tag's first letters never showed, nor its mark.
      assert.ok(!all.some(f => f.includes('<clu') || /<▍/.test(f)), 'no piece of the tag showed')
      // Once the answer is in: the words a line, above it; a click shows them whole.
      let s = app.screen()
      assert.match(s, /▎ Checking the build first\. ▸/)
      assert.ok(!s.includes('Then the tests, one by one.'))
      await app.click('Checking the build first.', { area: 'chat' })
      s = await app.waitFor('Then the tests, one by one.')
      const chat = chatOf(s).split('\n')
      assert.ok(chat.findIndex(l => l.includes('Checking the build first.')) < chat.findIndex(l => l.includes('All green now.')), 'where they were: above the answer')
      assert.deepEqual(unshown(app), [], 'nothing was taken away')
    }))

  test('an answer the stream broke off stays, with the error under it', () =>
    withApp({ width: W, height: H }, async app => {
      await app.send('answer breaks off')
      const s = await app.waitIdle('API Error: Overloaded')
      assert.match(s, /Halfway through the answer/)
      neverGone(frames(app), 'Halfway through the answer')
      assert.deepEqual(unshown(app), [], 'nothing was taken away')
    }))

  test("Claude's own turns: a tag alone never shows; an update folded under a later one leaves a line with its words", () =>
    withApp({ width: W, height: H }, async app => {
      await app.send('updates fold')
      await app.waitIdle('Started the job.')
      const from = frames(app).length
      app.release('fold')
      await app.waitIdle('CI is green, merged.')
      const all = frames(app).slice(from)
      assert.ok(!all.some(f => /<▍|<clued/.test(f)), 'the tag, streamed a piece at a time, never showed')
      // The first update showed, then folded under the second: the fold's line quotes it.
      neverGone(all, 'Waiting for CI to finish.', '▸ 1 earlier update: “Waiting for CI to finish.”')
      const s = app.screen()
      assert.match(s, /▸ 1 earlier update: “Waiting for CI to finish\.”/)
      await app.click('▸ 1 earlier update', { area: 'chat' })
      await app.waitFor(x => x.includes('▾ hide 1 earlier update (above)') && x.includes('Waiting for CI to finish.'))
      // sent.log says so, with counts only.
      const log = unshown(app)
      assert.equal(log.length, 1, log.join('\n'))
      assert.match(log[0]!, /"why":"update-folded"/)
      assert.match(log[0]!, /"parts":1,"chars":25\}/)
      assert.ok(!log[0]!.includes('Waiting'), 'never the words')
    }))
})
