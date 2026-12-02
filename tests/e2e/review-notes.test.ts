// /review's notes: `a` puts a note on the lines picked, a thread or a comment, shown in place under it
// and counted in the header; nothing goes to Claude. `S` opens the send box (every note, and exactly what
// goes with them); Enter sends ONE message, each note with only its part, and Claude's answer to each
// lands under that note. Notes are kept per PR in ~/.clued/review-asks.json; nothing is posted to GitHub.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withApp } from './harness.ts'
import type { App } from './harness.ts'
import { fakeGh } from './fake-gh.ts'

const loaded = (t: string) => /Review threads +5/.test(t) && t.includes('? explain failure') && !t.includes('loading…') && !t.includes('refreshing…') && !t.includes('Loading the changes')
const told = (app: App) => app.claudeLog().filter(e => e.type === 'user').map(e => ({ text: String(e.message.content[0]?.text ?? ''), note: String(e.message.content[1]?.text ?? '') }))
const rowAt = (s: string, text: string) => s.split('\n').findIndex(l => l.includes(text))
const asks = (app: App) => JSON.parse(app.read('home/.clued/review-asks.json') || '{"prs":{}}')
const posted = (app: App) => app.read('gh.log').split('\n').filter(l => /^api (-X|graphql .*mutation)/.test(l))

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

describe('/review: notes, sent together', () => {
  test('a on lines and on a thread: kept in place, counted, nothing sent; S shows what goes; Enter sends one message; each answer lands under its note', () =>
    withApp({ width: 130, height: 60, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await pick(app)
      app.type('a')
      let s = await app.waitFor('◆ note · checkout.ts 42–45')
      assert.match(s, /◆ nothing is sent now · sent, it attaches src\/checkout\.ts 41–47, picked 42–45/)
      assert.match(s, /Enter keep the note \(nothing is sent\)/)
      app.type('rename taxable to afterDiscount')
      app.keys('Enter')
      s = await app.waitFor(/◆ note · checkout\.ts 42–45 · not sent/)
      assert.match(s, /│ {3}rename taxable to afterDiscount/)
      assert.match(s, /◆ 1 note · send ▸/)
      assert.ok(!s.includes('◂ 4 lines picked'))
      // On a thread: bob's on line 18 (a click in the panel selects it), then a.
      await app.click('checkout.ts:18 bob', { area: 'panel' })
      await app.waitFor(/▾ {2}B {2}bob · 2h ago +c fold/)
      app.type('a')
      await app.waitFor('◆ note · thread checkout.ts:18')
      app.type('is validUntil inclusive?')
      app.keys('Enter')
      s = await app.waitFor('◆ 2 notes · send ▸')
      assert.match(s, /S send 2 notes/)
      // Nothing went to Claude, nothing to GitHub; both kept on disk.
      assert.deepEqual(told(app), [])
      assert.deepEqual(asks(app).prs['acme/shop#152'].notes.map((n: any) => [n.label, n.text]), [['checkout.ts 42–45', 'rename taxable to afterDiscount'], ['thread checkout.ts:18', 'is validUntil inclusive?']])
      // S: the send box at the overview's top, every note and exactly what goes.
      app.type('S')
      s = await app.waitFor('◆ send 2 notes to Claude')
      assert.match(s, / 1 ◆ checkout\.ts 42–45 +rename taxable to afterDiscount/)
      assert.match(s, / 2 ◆ thread checkout\.ts:18 +is validUntil inclusive\?/)
      assert.match(s, /not on the PR's branch: Claude answers, edits nothing \(gh pr checkout 152 to let it\)/)
      assert.match(s, /│ Act on these notes/)
      assert.match(s, /📎 will attach src\/checkout\.ts 41–47, picked 42–45 · thread checkout\.ts:18, 2 comments\n/)
      assert.match(s, /│ {7}src\/checkout\.ts 12–20, diff\n/)
      assert.match(s, /nothing else from the PR/)
      assert.deepEqual(told(app), [])
      app.keys('Enter')
      await app.waitFor(() => told(app).length === 1)
      // One message: the two notes, only their parts.
      const m = told(app)
      assert.equal(m.length, 1)
      assert.equal(m[0]!.text, 'Act on these notes\n1. checkout.ts 42–45: rename taxable to afterDiscount\n2. thread checkout.ts:18: is validUntil inclusive?')
      assert.match(m[0]!.note, /The user sends 2 review notes together, from clued's review of PR #152 in acme\/shop/)
      assert.match(m[0]!.note, /T1\.1, on src\/checkout\.ts 41–47: rename taxable to afterDiscount/)
      assert.match(m[0]!.note, /T1\.2, on thread checkout\.ts:18 and src\/checkout\.ts 12–20: is validUntil inclusive\?/)
      assert.match(m[0]!.note, /<<reply T1\.1>>/)
      assert.match(m[0]!.note, /Don't edit files here/)
      assert.match(m[0]!.note, /Don't fetch or look up more of the PR yourself/)
      for (const word of ['Rounding tax', 'Customers can type', 'FAIL test/', 'export function isExpired', 'codeError?: string']) assert.ok(!m[0]!.note.includes(word), `“${word}” went to Claude`)
      // The answers: each under its own note, in the review (the send box was at the overview's top).
      app.type(']')
      s = await app.waitIdle('Note 2 done')
      assert.match(s, /◂ src\/checkout\.ts · 1 of 5/)
      assert.match(s, /▾ {2}Y {2}you · just now · thread checkout\.ts:18 {2}◆ note/)
      assert.ok(rowAt(s, 'Note 2 done: is validUntil inclusive?') > rowAt(s, 'Good catch. Is validUntil inclusive'))
      assert.ok(!s.includes('Note 1 done'))
      app.keys('PageDown')
      s = await app.waitFor('Note 1 done: rename taxable to afterDiscount')
      assert.ok(rowAt(s, 'Note 1 done') > rowAt(s, 'Then let us use it here too.'))
      assert.match(s, /checkout\.ts 42–45 {2}◆ note/)
      assert.ok(!s.includes('◆ 2 notes'))
      const kept = asks(app).prs['acme/shop#152']
      assert.equal(kept.notes, undefined)
      assert.deepEqual(kept.convs.map((c: any) => [c.title, c.msgs[0].sub, c.msgs[0].topic]), [['◆ note', 1, 'T1'], ['◆ note', 2, 'T1']])
      assert.match(kept.convs[1].msgs[0].a, /Note 2 done: is validUntil inclusive\?/)
      assert.ok(!kept.convs[1].msgs[0].a.includes('Note 1'))
      assert.deepEqual(posted(app), [])
    }))

  test('e edits a note, x removes it; Esc in the send box sends nothing; an answer for all of them at once shows in the chat', () =>
    withApp({ width: 130, height: 60, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await pick(app)
      app.type('a')
      await app.waitFor('◆ note · checkout.ts 42–45')
      app.type('first words')
      app.keys('Enter')
      await app.waitFor('◆ 1 note · send ▸')
      // Selected after it is kept: e opens its words again, selected.
      app.type('e')
      let s = await app.waitFor('◆ edit note · checkout.ts 42–45')
      assert.match(s, /│ first words/)
      app.type('better words')
      app.keys('Enter')
      s = await app.waitFor('│   better words')
      assert.ok(!s.includes('first words'))
      // A note on a comment, from the overview.
      app.type('o')
      await app.click('◆ note', { area: 'chat' })
      await app.waitFor('◆ note · comment by')
      app.type('drop me')
      app.keys('Enter')
      await app.waitFor('◆ 2 notes · send ▸')
      app.type('x')
      s = await app.waitFor('Note removed: it was never sent. 1 note left.')
      assert.ok(!s.includes('drop me'))
      // The send box, Esc: nothing sent.
      await app.click('send ▸', { area: 'chat' })
      await app.waitFor('◆ send 1 note to Claude')
      app.keys('Escape')
      await app.waitGone('◆ send 1 note')
      assert.deepEqual(told(app), [])
      app.type('S')
      await app.waitFor('◆ send 1 note to Claude')
      app.type('one answer please')
      app.keys('Enter')
      await app.waitFor(() => told(app).length === 1)
      app.type(']')
      s = await app.waitIdle('Claude answered the notes together, not one by one')
      // The chat has the answer.
      app.keys('Escape')
      await app.waitFor('Done, all 1 in one go.')
      assert.equal(told(app).length, 1)
      assert.deepEqual(posted(app), [])
    }))

  test('kept per PR: notes written before are there after a restart, under their part', () =>
    withApp({
      width: 130,
      height: 50,
      setup: ({ dir, home }) => {
        fakeGh(dir)
        mkdirSync(join(home, '.clued'), { recursive: true })
        const at = Date.now() - 3600_000
        writeFileSync(join(home, '.clued', 'review-asks.json'), JSON.stringify({ prs: { 'acme/shop#152': { at, convs: [], notes: [{ id: 'n1', where: { kind: 'unit', key: 't:T3' }, sha: 'abc123', label: 'thread checkout.ts:45', text: 'use roundMoney here', at }] } } }))
      },
    }, async app => {
      await app.send('/review 152')
      let s = await app.waitFor(loaded)
      assert.match(s, /◆ 1 note · send ▸/)
      // The panel lists it; a click goes to it.
      await app.click('◆ thread checkout.ts:45', { area: 'panel' })
      s = await app.waitFor(t => t.includes('use roundMoney here'))
      assert.ok(rowAt(s, '◆ note · thread checkout.ts:45') > rowAt(s, 'Then let us use it here too.'))
      assert.deepEqual(told(app), [])
    }))
})
