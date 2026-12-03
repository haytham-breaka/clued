// /review's questions asked and answered in place: ? opens a small input under the part (its words
// ready and selected), Enter sends it to the session's Claude with only that part, the answer streams
// in under it without leaving the review, ↩ reply (r) stacks a follow-up there, c folds it, n / N go
// to it. While Claude works on something else it waits "in queue" there; a reply that never comes
// shows as lost, with ↻ ask again. The same messages are in the chat, with their 📎 line. Kept per PR
// in ~/.clued/review-asks.json: there again after a restart, outdated at the file's top when the lines
// are gone from the PR's new head.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rowOf, withApp } from './harness.ts'
import type { App } from './harness.ts'
import { fakeGh, prJson } from './fake-gh.ts'

const loaded = (t: string) => /Review threads +5/.test(t) && t.includes('? explain failure') && !t.includes('loading…') && !t.includes('refreshing…') && !t.includes('Loading the changes')
/** The user messages Claude Code got: each one's words and its hidden note. */
const told = (app: App) => app.claudeLog().filter(e => e.type === 'user').map(e => ({ text: String(e.message.content[0]?.text ?? ''), note: String(e.message.content[1]?.text ?? '') }))
const rowAt = (s: string, text: string) => s.split('\n').findIndex(l => l.includes(text))
const asks = (app: App) => JSON.parse(app.read('home/.clued/review-asks.json') || '{"prs":{}}')

/** /review 152, its first file, lines 42 to 45 picked. */
async function pick(app: App) {
  await app.send('/review 152')
  await app.waitFor(loaded)
  app.type(']')
  await app.waitFor(t => /◂ src\/checkout\.ts · 1 of 5/.test(t) && t.includes(' 45 +'))
  await app.click(' 42 +', { area: 'chat' })
  await app.waitFor('◂ 1 line picked')
  const to = await app.at(' 45 +', { area: 'chat' })
  app.raw(`\x1b[<4;${to.col};${to.row}M\x1b[<4;${to.col};${to.row}m`)
  await app.waitFor('◂ 4 lines picked')
}

describe('/review: asked and answered in place', () => {
  test('? on picked lines: the input under them; the answer streams in there, the review never left; a follow-up stacks; c folds; the chat has both, with 📎', () =>
    withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await pick(app)
      app.type('?')
      let s = await app.waitFor('will attach')
      assert.match(s, /╭─ \? ask about lines · checkout\.ts 42–45 ─/)
      assert.match(s, /│ Explain these lines +│/)
      assert.match(s, /📎 will attach src\/checkout\.ts 41–47, picked 42–45\s+│\s+nothing else from the PR +Enter send · Esc cancel/)
      // Under the last line picked; the input box at the bottom isn't there (the footer has the keys).
      assert.ok(rowAt(s, '╭─ ? ask about lines') > rowAt(s, '▌45 +'))
      assert.match(s, /Enter send to Claude · Alt\+Enter new line · Esc cancel/)
      assert.ok(!/Message Claude/.test(s))
      // Its words are selected: typing replaces them.
      app.type('walk me through these lines')
      s = await app.waitFor('│ walk me through these lines')
      assert.ok(!s.includes('Explain these lines'))
      assert.deepEqual(told(app), [])
      app.keys('Enter')
      // The answer streams in under the question, in the review.
      s = await app.waitFor(t => t.includes('answering…') && t.includes('These lines work out the discount before tax'))
      assert.match(s, /◂ src\/checkout\.ts · 1 of 5/)
      assert.match(s, /▾ {2}Y {2}you · just now · checkout\.ts 42–45/)
      assert.match(s, /│ {5}walk me through these lines/)
      assert.match(s, /│ {2}✻ {2}Claude · . answering…/)
      const line = rowAt(s, ' 42 +')
      app.release('walk')
      // The last words can be drawn before the turn ends: wait for the answer to be done, not only its text.
      s = await app.waitFor(t => t.includes('a cent off') && !t.includes('answering…'))
      assert.match(s, /│ {2}✻ {2}Claude · just now +↗ in chat/)
      assert.match(s, /│ {5}• taxable is what is left after it/)
      assert.match(s, /│ {5}↩ reply/)
      // The view followed the answer as far as the lines could stay in sight: never down, never off the top.
      assert.ok(rowAt(s, ' 42 +') <= line && rowAt(s, ' 42 +') >= 2, `line 42 went from row ${line} to ${rowAt(s, ' 42 +')}`)
      // Only the lines (and a few around them) went.
      let m = told(app)
      assert.equal(m.length, 1)
      assert.equal(m[0]!.text, 'walk me through these lines')
      assert.match(m[0]!.note, /the user picked lines 42–45/)
      assert.match(m[0]!.note, /43 \+ {3}const taxable = subtotal - discount/)
      for (const word of ['export function applyCode', 'validUntil', 'Rounding tax', 'Customers can type', 'FAIL test/']) assert.ok(!m[0]!.note.includes(word), `“${word}” went to Claude`)
      assert.match(rowOf(s, 'Fake 1.0'), /◉ Claude has seen: src\/checkout\.ts 41–47$/)
      // r: a follow-up, under it; nothing more of the PR goes, Claude told what it follows up on.
      app.type('r')
      s = await app.waitFor('↩ follow up · Claude keeps the context')
      assert.match(s, /Ask a follow-up…/)
      assert.match(s, /a follow-up: nothing more of the PR goes with it/)
      app.type('and why round twice?')
      app.keys('Enter')
      s = await app.waitIdle('Echo: and why round twice?')
      const rows = ['walk me through these lines', 'a cent off', 'and why round twice?', 'Echo: and why round twice?'].map(x => rowAt(s, x))
      assert.deepEqual([...rows].sort((a, b) => a - b), rows)
      assert.ok(rows[0]! > 0)
      m = told(app)
      assert.equal(m.length, 2)
      assert.match(m[1]!.note, /follows up, from clued's review of PR #152 in acme\/shop, on their question T1 "walk me through these lines" about checkout\.ts 42–45/)
      assert.ok(!m[1]!.note.includes('const taxable'))
      assert.match(rowOf(s, 'Fake 1.0'), /◉ Claude has seen: src\/checkout\.ts 41–47$/)
      // c folds it to one row; c again opens it.
      app.type('c')
      s = await app.waitFor(/▸ {2}✻ {2}Claude explained · just now · These lines[^·]*… · \+1 follow-up *$/m)
      assert.ok(!s.includes('Echo: and why round twice?'))
      app.type('c')
      await app.waitFor('Echo: and why round twice?')
      // Kept, with the answers.
      const kept = asks(app).prs['acme/shop#152'].convs
      assert.equal(kept.length, 1)
      assert.deepEqual(kept[0].msgs.map((x: any) => [x.q, x.topic]), [['walk me through these lines', 'T1'], ['and why round twice?', 'T2']])
      assert.match(kept[0].msgs[0].a, /a cent off/)
      assert.deepEqual(kept[0].where, { kind: 'lines', path: 'src/checkout.ts', a: { new: 42 }, b: { new: 45 } })
      // The chat has both messages, the first with what it attached; ↗ in chat goes to it, Esc back.
      await app.click('↗ in chat', { area: 'chat' })
      s = await app.waitFor('← back to the review')
      assert.match(s, /📎 src\/checkout\.ts 41–47, picked 42–45/)
      assert.match(s, /Echo: and why round twice\?/)
      app.keys('Escape')
      await app.waitFor(t => t.includes('◂ src/checkout.ts') && t.includes('a cent off'))
    }))

  test('n / N go through the questions too; ? on a thread asked there before follows up in its conversation; Esc drops a question not sent', () =>
    withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      await app.waitFor(loaded)
      app.type(']')
      await app.waitFor(t => /◂ src\/checkout\.ts · 1 of 5/.test(t))
      app.type('n')
      app.type('n')
      await app.waitFor(/▾ {2}B {2}bob · 2h ago +c fold/)
      app.type('?')
      await app.waitFor('│ Explain this thread')
      app.keys('Enter')
      let s = await app.waitIdle('Echo: Explain this thread')
      assert.match(s, /▾ {2}Y {2}you · just now · thread checkout\.ts:18 +c fold/)
      // N: back to the thread; n: to its question again; n: on to the next thread.
      app.type('N')
      await app.waitFor(/▾ {2}B {2}bob · 2h ago +c fold/)
      app.type('n')
      s = await app.waitFor(/▾ {2}Y {2}you · just now · thread checkout\.ts:18 +c fold/)
      assert.match(s, /r follow up/)
      app.type('n')
      await app.waitFor(/▾ {2}B {2}bob · 50m ago +c fold/)
      // Back on the thread, ? asks in its conversation: a follow-up, its words ready.
      app.type('N')
      app.type('N')
      await app.waitFor(/▾ {2}B {2}bob · 2h ago +c fold/)
      app.type('?')
      s = await app.waitFor('↩ follow up · Claude keeps the context')
      assert.match(s, /│ Explain this thread +│/)
      // Esc: nothing sent, the conversation as it was.
      app.keys('Escape')
      await app.waitGone('↩ follow up')
      assert.equal(told(app).length, 1)
      assert.equal(asks(app).prs['acme/shop#152'].convs[0].msgs.length, 1)
    }))

  test('while Claude works on something else: ⏳ in queue under the question, the answer once Claude gets to it', () =>
    withApp({ width: 120, height: 50, env: { CLUED_QUEUE: '1' }, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('hold on, slow work')
      await app.waitFor('Starting the slow work.')
      await app.send('/review 152')
      await app.waitFor(loaded)
      await app.click('? explain', { area: 'chat', nth: 1 })
      await app.waitFor('│ Explain this comment')
      app.keys('Enter')
      let s = await app.waitFor('⏳ in queue')
      assert.match(s, /│ {2}✻ {2}Claude · ⏳ in queue · Claude answers once it finishes what it is on/)
      assert.equal(told(app).length, 1)
      app.release('slow')
      s = await app.waitIdle('Echo: Explain this comment')
      assert.ok(!s.includes('in queue'))
      assert.match(s, /◂ Overview/)
      const m = told(app)
      assert.equal(m.length, 2)
      assert.match(m[1]!.note, /Fixing the expiry check now/)
    }))

  test('a reply that never came: lost, with ↻ ask again, which asks Claude for it', () =>
    withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      await app.waitFor(loaded)
      await app.click('? explain', { area: 'chat', nth: 1 })
      await app.waitFor('│ Explain this comment')
      app.type('lose my reply')
      app.keys('Enter')
      let s = await app.waitIdle('⚠ no reply arrived')
      assert.match(s, /│ {5}↻ ask again {2}the question goes to Claude again/)
      const before = told(app).length
      await app.click('↻ ask again', { area: 'chat' })
      await app.waitFor(() => told(app).length > before)
      const last = told(app).at(-1)!
      assert.match(last.text, /Your reply to this message \(T1\) never reached the app/)
    }))
})

describe('/review: questions kept per PR', () => {
  const URL = 'https://github.com/acme/shop/pull/152'
  test('after a restart: shown again under their part, answered; lines gone from the new head at the file\'s top, outdated', () => {
    const at = Date.now() - 2 * 3600_000
    const store = {
      prs: {
        'acme/shop#152': {
          at,
          convs: [
            { id: 'c1', where: { kind: 'unit', key: 't:T2' }, sha: 'abc123', title: '? explain', label: 'thread checkout.ts:18', at, msgs: [{ q: 'Explain this thread', at, key: 'k1', sentAt: at, session: 'gone', a: 'Bob wants **validUntil** checked.', aAt: at + 5000 }] },
            { id: 'c2', where: { kind: 'lines', path: 'src/checkout.ts', a: { new: 91 }, b: { new: 92 } }, sha: 'old111', title: '? ask about lines', label: 'checkout.ts 91–92', lines: ['a', 'b'], at: at + 1, msgs: [{ q: 'Explain these lines', at: at + 1, a: 'They round the tax.', aAt: at + 9000 }, { q: 'why?', at: at + 2 }] },
            { id: 'c3', where: { kind: 'review' }, title: '? review this PR', label: 'the whole PR', at: at + 2, folded: true, msgs: [{ q: 'Review this PR', at: at + 2, a: 'It looks fine apart from the expiry check.', aAt: at + 9000 }] },
          ],
        },
        'other/repo#1': { at, convs: [{ id: 'x', where: { kind: 'review' }, title: '? review this PR', label: 'the whole PR', at, msgs: [{ q: 'Review this PR', at, a: 'Fine.' }] }] },
      },
    }
    return withApp({
      width: 120,
      height: 50,
      setup: ({ dir, home }) => {
        fakeGh(dir, { json: prJson(Date.now(), { headRefOid: 'def456' }) })
        mkdirSync(join(home, '.clued'), { recursive: true })
        writeFileSync(join(home, '.clued', 'review-asks.json'), JSON.stringify(store))
      },
    }, async app => {
      await app.send('/review 152')
      let s = await app.waitFor(loaded)
      // The whole PR's, folded as it was left, at the overview's top.
      assert.match(s, /▸ {2}✻ {2}Claude explained · 2h ago · It looks fine apart from the expiry check\./)
      assert.ok(rowAt(s, 'It looks fine') < rowAt(s, 'Description'))
      // The thread's, under it, answered (its message isn't in this session: no ↗ in chat to it).
      app.type(']')
      s = await app.waitFor(t => /◂ src\/checkout\.ts · 1 of 5/.test(t) && t.includes('validUntil checked'))
      assert.ok(rowAt(s, 'Bob wants validUntil checked.') > rowAt(s, 'Good catch. Is validUntil inclusive'))
      // The lines' (gone at the new head): at the file's top, outdated; the follow-up that never went, lost.
      assert.match(s, /▾ {2}Y {2}you · 2h ago · checkout\.ts 91–92 {2}outdated · lines 91–92 changed/)
      assert.ok(rowAt(s, 'checkout.ts 91–92') < rowAt(s, ' 11 +'))
      assert.match(s, /They round the tax\./)
      assert.match(s, /⚠ no reply arrived/)
      await app.click('↗ in chat', { area: 'chat' })
      await app.waitFor('It was asked in another session: its answer is kept here.')
      // A fold is kept; the other PR's questions are left as they were.
      app.type('n')
      app.type('c')
      await app.waitFor(() => asks(app).prs['acme/shop#152'].convs.some((c: any) => c.id !== 'c3' && c.folded))
      assert.equal(asks(app).prs['other/repo#1'].convs[0].msgs[0].a, 'Fine.')
      assert.ok(URL)
    })
  })
})
