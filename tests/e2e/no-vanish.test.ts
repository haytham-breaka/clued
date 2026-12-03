// Words Claude wrote never vanish from the chat once shown. Each test plays the app's frames back,
// one by one, through a terminal of its own (vt.ts) and checks the chat (right of the panel) of every
// frame after the words first showed: words written before a step, an answer the stream broke off,
// an update folded under a later one (only once read), a link given before a step. Words with no
// reply mark stream as thinking out loud, never in a bubble; they go into one once they turn out to
// be for you, and never leave it. A tag or a reply mark streamed a piece at a time ("<", "<clued")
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

/** Claude's side of a frame's chat: from its name to the message box (your message's bubble is above it). */
const claudeOf = (frame: string) => frame.slice(Math.max(0, frame.indexOf('✻  Claude'))).split(/\n ╭─+╮\n │ (?:Claude is|Message|Answer)/)[0]!

/** The lines the app wrote to sent.log about words it took away or moved. */
const unshown = (app: App) => app.read('home/.clued/sent.log').split('\n').filter(l => l.includes(' unshown '))

describe('words never vanish once shown', () => {
  test('thinking out loud before a step stays, whole while Claude works, then folds to its first row as before', () =>
    withApp({ width: W, height: H }, async app => {
      await app.send('narrate then work')
      await app.waitIdle('All green now.')
      const all = frames(app)
      neverGone(all, 'Checking the build first.')
      // Whole while it is Claude's latest words, through the next step; then its first row and ▸.
      neverGone(all, 'Then the tests, one by one.', 'Checking the build first. ▸')
      const working = all.filter(f => f.includes('Checking the build first.') && f.includes('Working'))
      assert.ok(working.some(f => f.includes('Read README.md')), 'still whole while the step after it runs')
      assert.equal(working.find(f => !f.includes('All green') && !f.includes('Then the tests, one by one.')), undefined)
      // They streamed as thinking out loud, never in a bubble: the only bubble is the answer's.
      const bubbled = all.find(f => f.includes('Checking the build first') && claudeOf(f).includes('╭') && !f.includes('All green now'))
      assert.equal(bubbled, undefined, 'no bubble before the answer')
      assert.match(claudeOf(app.screen()), /╭─[^\n]*\n[^\n]*│ All green now\. +│/)
      // The tag's first letters never showed, nor its mark.
      assert.ok(!all.some(f => f.includes('<clu') || /<▍/.test(f)), 'no piece of the tag showed')
      let s = app.screen()
      assert.match(s, /▎ Checking the build first\. ▸/)
      assert.ok(!s.includes('Then the tests, one by one.'))
      await app.click('Checking the build first.', { area: 'chat' })
      s = await app.waitFor('Then the tests, one by one.')
      assert.deepEqual(unshown(app), [], 'nothing was taken away')
    }))

  test('words meant for you before a step (a link to open) stay whole, every frame after, and are in Pages & links', () =>
    withApp({ width: W, height: H }, async app => {
      await app.send('share a link')
      const s = await app.waitIdle('Did the preview page load for you?')
      const all = frames(app)
      neverGone(all, 'https://preview.example.dev/run/42')
      neverGone(all, 'The preview is up:')
      neverGone(all, 'Open it to check the new page.')
      neverGone(all, 'Now the screenshots.')
      // They streamed as thinking out loud does, with no bubble; the step after them showed they are
      // for you (a link handed over): a bubble of their own then, and since. Nothing left a bubble.
      const streaming = all.filter(f => /The preview is up:|preview\.example|Open it to/.test(f) && /▍/.test(claudeOf(f)) && !f.includes('Now the'))
      assert.ok(streaming.length && streaming.every(f => !claudeOf(f).includes('╭')), 'no bubble while it streamed')
      assert.match(claudeOf(s), /│ The preview is up: https:\/\/preview\.example\.dev\/run\/42 +│/)
      // Thinking out loud after it never was in a bubble; the answer, with no mark, is.
      assert.ok(!all.some(f => /│ Now the screenshots\./.test(f)))
      assert.match(claudeOf(s), /│ Did the preview page load for you\? +│/)
      const chat = chatOf(s).split('\n')
      assert.ok(chat.findIndex(l => l.includes('preview.example.dev/run/42')) < chat.findIndex(l => l.includes('Did the preview page load')), 'above the question')
      // The Artifacts tab lists its link, as it would a reply's.
      await app.openTab('Art')
      await app.waitFor(x => /↗ (?:preview\.example\.dev|Topic)/.test(x) && x.includes('Pages & links'))
    }))

  test('an answer the stream broke off stays, with the error under it', () =>
    withApp({ width: W, height: H }, async app => {
      await app.send('answer breaks off')
      const s = await app.waitIdle('API Error: Overloaded')
      assert.match(s, /Halfway through the answer/)
      neverGone(frames(app), 'Halfway through the answer')
      assert.deepEqual(unshown(app), [], 'nothing was taken away')
    }))

  test("Claude's own turns: a tag alone never shows; an update you haven't read never folds, nor one meant for you", () =>
    withApp({ width: W, height: H, unfocused: true }, async app => {
      const readAll = async () => {
        // Two or more: one link marks them all; one: its ✓.
        await app.click(app.screen().includes('mark all read') ? 'mark all read' : '✓ ●', { area: 'panel' })
        await app.waitFor(x => /Unread  Read +none│/.test(x))
      }
      await app.send('updates fold')
      await app.waitIdle('Started the job.')
      const from = frames(app).length
      app.release('fold')
      await app.waitIdle('Waiting for CI to finish.')
      // The next update comes before you read this one: it stays, as it was.
      app.release('fold2')
      let s = await app.waitIdle('Still waiting on CI.')
      assert.match(chatOf(s), /Waiting for CI to finish\./)
      assert.ok(!s.includes('earlier update'), 'nothing folded')
      // Read, they fold under the next: thinking out loud, they may (a line keeps their words).
      await readAll()
      app.release('fold3')
      s = await app.waitIdle('ci.example.dev/runs/7')
      assert.match(chatOf(s), /▸ 2 earlier updates: “Still waiting on CI\.”/)
      // That one hands you a link: read or not, it never folds.
      await readAll()
      app.release('fold4')
      s = await app.waitIdle('CI is green, merged.')
      assert.match(chatOf(s), /CI is running: https:\/\/ci\.example\.dev\/runs\/7/)
      const all = frames(app).slice(from)
      assert.ok(!all.some(f => /<▍|<clued/.test(f)), 'the tag, streamed a piece at a time, never showed')
      neverGone(all, 'https://ci.example.dev/runs/7')
      neverGone(all, 'Waiting for CI to finish.', '▸ 2 earlier updates')
      await app.click('▸ 2 earlier updates', { area: 'chat' })
      await app.waitFor(x => x.includes('▾ hide 2 earlier updates (above)') && x.includes('Waiting for CI to finish.'))
      // sent.log says so, with counts only.
      const log = unshown(app)
      assert.equal(log.length, 2, log.join('\n'))
      assert.ok(log.every(l => l.includes('"why":"update-folded"') && !l.includes('Waiting') && !l.includes('example')), 'never the words')
    }))
})
