// /review's conversation, against the fake gh (fake-gh.ts): the threads under their lines in the
// files, folded and opened (c, C, a click), n going from one to the next, the panel's threads, the
// overview's conversation and the failing check's log lines, gh failing for them, Arabic in a comment,
// a narrow window. None of it may reach Claude.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withApp } from './harness.ts'
import type { App } from './harness.ts'
import { fakeGh, talkJson } from './fake-gh.ts'
import { charCells } from '../../app/text.ts'

/** A row cut at `col` cells (a 💬 in the panel takes two). */
const splitAt = (l: string, col: number): [string, string] => {
  let w = 0
  let i = 0
  const cs = [...l]
  while (i < cs.length && w < col) w += charCells(cs[i++]!)
  return [cs.slice(0, i).join(''), cs.slice(i).join('')]
}
const chat = (app: App, s: string) => {
  const div = app.divider()
  return s.split('\n').map(l => splitAt(l, div)[1])
}
const panel = (app: App, s: string) => {
  const div = app.divider()
  return s.split('\n').map(l => splitAt(l, Math.max(0, div - 1))[0])
}
const bar = (app: App, s: string) => chat(app, s)[1] ?? ''
/** The PR, its diff and its comments loaded (the panel lists the threads), no refresh on its way. */
const loaded = (t: string) => /Review threads +5/.test(t) && !t.includes('loading…') && !t.includes('refreshing…') && !t.includes('Loading the changes')

/** Nothing of the PR or what people said went to Claude. */
function nothingSent(app: App) {
  assert.deepEqual(app.sent(), [])
  const all = JSON.stringify(app.claudeLog())
  for (const word of ['discount', 'acme/shop', 'validUntil', 'Coverage 91.2%', 'Rounding tax', 'Expected: false', 'admin sheet']) assert.ok(!all.includes(word), `“${word}” went to Claude`)
}

describe('/review: comments and threads', () => {
  test('threads under their lines: n selects, c folds and opens, a click on the head, C all; the panel goes to one; r keeps the folds', () =>
    withApp({ width: 160, height: 45, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      let s = await app.waitFor(loaded)
      assert.match(chat(app, s)[0]!, /● lint · 5 review threads$/)
      const p = panel(app, s)
      const i = p.findIndex(l => l.startsWith('Review threads'))
      assert.deepEqual(p.slice(i, i + 6).map(l => l.trimEnd()), ['Review threads                   5', ' ● checkout.ts:18 bob         open', ' ● checkout.ts:45 bob         open', ' ● cart.ts:22 carol           open', ' ● types.ts:5 bob         outdated', ' ✓ checkout.ts:12 carol   resolved'])
      assert.ok(p.some(l => /src\/checkout\.ts +\+14 −2 💬3/.test(l)))
      app.type(']')
      s = await app.waitFor(t => /◂ src\/checkout\.ts · 1 of 5 · \+14 −2 · 💬3/.test(bar(app, t)))
      let c = chat(app, s)
      const after = (re: RegExp) => c[c.findIndex(l => re.test(l)) + 1] ?? ''
      assert.match(after(/^  12 \+ {3}const key/), /^ {7}▸ {2}C {2}carol {2}✓ resolved {2}\+1 reply {2}nit: codes from the admin sheet/)
      assert.match(after(/^  18 \+ {3}return/), /^$/)
      assert.ok(c.some(l => /^ {7}▾ {2}B {2}bob · 2h ago$/.test(l)))
      assert.ok(c.some(l => /^ {7}│ {5}This breaks when the code is expired; we should check validUntil\.$/.test(l)))
      assert.ok(c.some(l => /^ {7}│ {2}A {2}alice {2}author {2}· 1h ago$/.test(l)))
      // n: the first thread from here, selected; c opens it, the suggestion a small diff.
      app.type('n')
      s = await app.waitFor(t => /▸ {2}C {2}carol {2}✓ resolved.*… +c unfold/.test(t))
      app.type('c')
      s = await app.waitFor('suggested change')
      assert.match(s, /▾ {2}C {2}carol {2}✓ resolved · 3h ago +c fold/)
      assert.match(s, /12 - {3}const key = input\.trim\(\)\.toUpperCase\(\)/)
      assert.match(s, /12 \+ {3}const key = input\.trim\(\)\n/)
      // n: the next; c folds it.
      app.type('n')
      s = await app.waitFor(/▾ {2}B {2}bob · 2h ago +c fold/)
      app.type('c')
      s = await app.waitFor(/▸ {2}B {2}bob {2}\+1 reply {2}This breaks when the code is expired.* c unfold/)
      assert.ok(!s.includes('Good catch.'))
      // A click on its row opens it again.
      await app.click('This breaks when', { area: 'chat' })
      s = await app.waitFor('Good catch. Is validUntil inclusive')
      // C folds them all, and again opens them all.
      app.type('C')
      s = await app.waitFor(t => !t.includes('Good catch.') && !t.includes('suggested change') && /▸ {2}B {2}bob {2}\+1 reply/.test(t))
      app.type('C')
      s = await app.waitFor(t => t.includes('Good catch.') && t.includes('suggested change'))
      // The panel: a click on a thread goes to it, selected.
      await app.click('cart.ts:22', { area: 'panel' })
      s = await app.waitFor(t => /◂ src\/cart\.ts · 2 of 5/.test(bar(app, t)) && /▾ {2}C {2}carol · 2h ago +c fold/.test(t))
      c = chat(app, s)
      const left = c.findIndex(l => /^  22 - {3}return/.test(l))
      assert.match(c[left + 2]!, /▾ {2}C {2}carol/)
      // Folded, then refreshed: still folded.
      app.type('c')
      await app.waitFor(/▸ {2}C {2}carol {2}Was the filter here wrong/)
      writeFileSync(join(app.dir, 'talk.json'), JSON.stringify(talkJson(Date.now())))
      app.type('r')
      s = await app.waitFor(t => /Review threads +4/.test(t) && !t.includes('refreshing…'))
      assert.match(s, /▸ {2}C {2}carol {2}Was the filter here wrong/)
      // A resize keeps it folded too.
      app.resize(120, 45)
      s = await app.waitFor(t => t.split('\n')[0]!.indexOf('│') === 34 && /▸ {2}C {2}carol {2}Was the filter/.test(t))
      nothingSent(app)
    }))

  test('the overview: the conversation, earlier comments folded into one row, a bot folded; the failing check\'s log lines', () =>
    withApp({ width: 120, height: 60, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      let s = await app.waitFor(t => loaded(t) && t.includes('failed at "npm test"'))
      const c = chat(app, s).map(l => l.trimEnd())
      const k = c.findIndex(l => /✗ test \(macos\) {2}failed at "npm test" +3m 02s/.test(l))
      assert.deepEqual(c.slice(k + 1, k + 5), ['    │ FAIL test/checkout.test.ts › keeps a code through its last day', '    │   Expected: false   Received: true', '    │   at test/checkout.test.ts:24:41', '    │ ? explain failure · ↗ full log   sends this log to Claude'])
      const v = c.findIndex(l => /^ Conversation +6 comments$/.test(l))
      assert.ok(v > k, c.join('\n'))
      assert.equal(c[v + 1], ' ▸ 3 earlier comments  carol, bob, alice')
      assert.match(c[v + 2]!, /^ ▸ {2}C {2}codecov {2}bot {3}Coverage 91\.2% \(\+0\.8%\) · 5 files changed/)
      assert.equal(c[v + 3], ' ▾  B  bob  ✎ changes requested · 40m ago')
      assert.match(c[v + 4]!, /^ │ {5}Close\. Two things before I approve: expired codes still apply \(see$/)
      assert.ok(c.some(l => l === ' │  A  alice  author  · 12m ago'))
      await app.click('↗ full log', { area: 'chat' })
      await app.waitFor(() => app.read('open.log').includes('https://github.com/acme/shop/actions/runs/2/job/3'))
      // A click on the earlier comments' row opens them.
      await app.click('3 earlier comments', { area: 'chat' })
      s = await app.waitFor('Taking a look this afternoon.')
      assert.match(s, /▾ 3 earlier comments/)
      assert.match(s, /│ {5}Can we get a test for an empty code\?/)
      // The bot's comment opens with a click too.
      await app.click('codecov', { area: 'chat' })
      s = await app.waitFor(/▾ {2}C {2}codecov {2}bot/)
      // Narrower: the panel's 26 columns, the rows cut at a word with … to fit.
      app.resize(100, 60)
      s = await app.waitFor(t => t.split('\n')[0]!.indexOf('│') === 26)
      assert.ok(panel(app, s).some(l => / ✓ checkout\.ts:12 resolved$/.test(l)), s)
      assert.ok(chat(app, s).some(l => /^ │ {5}Coverage 91\.2% \(\+0\.8%\) · 5 files changed · discounts\.ts 100% ·$/.test(l.trimEnd())), s)
      nothingSent(app)
    }))

  test('gh failing for the comments and the log: each says why; r tries again', () =>
    withApp({
      width: 120,
      height: 60,
      setup: ({ dir }) => {
        fakeGh(dir)
        writeFileSync(join(dir, 'gh-talk-fails'), '')
        writeFileSync(join(dir, 'gh-log-fails'), '')
      },
    }, async app => {
      await app.send('/review 152')
      let s = await app.waitFor(t => t.includes('Couldn\'t load the comments') && t.includes('Couldn\'t fetch the log'))
      assert.match(s, /✗ Couldn't load the comments: API rate limit exceeded/)
      assert.match(s, /│ Couldn't fetch the log: HTTP 410: logs have expired/)
      assert.match(s, /✗ test \(macos\) {2}failed +3m 02s/)
      assert.ok(panel(app, s).some(l => /^Review threads +couldn't load/.test(l)))
      app.type('n')
      await app.waitFor('The comments couldn\'t load: r tries again.')
      rmSync(join(app.dir, 'gh-talk-fails'))
      rmSync(join(app.dir, 'gh-log-fails'))
      app.type('r')
      s = await app.waitFor(t => loaded(t) && t.includes('failed at "npm test"'))
      assert.ok(!s.includes('Couldn\'t'))
    }))

  test('Arabic in a comment reads from the right', () =>
    withApp({
      width: 120,
      height: 50,
      env: { CLUED_BIDI: 'app' },
      setup: ({ dir }) => {
        const talk = talkJson(Date.now()) as any
        talk.data.repository.pullRequest.reviewThreads.nodes[1].comments.nodes[0].body = 'هذا لا يعمل عندما تنتهي صلاحية الرمز.'
        fakeGh(dir, { talk })
      },
    }, async app => {
      await app.send('/review 152')
      await app.waitFor(t => /Review threads +4/.test(t) && !t.includes('loading…'))
      app.type(']')
      const s = (await app.waitFor('Good catch.')).normalize('NFKC')
      const vis = (t: string) => (t.match(/ل[اأإآ]\p{M}*|\P{M}\p{M}*/gu) ?? []).reverse().join('')
      const row = s.split('\n').find(l => l.includes(vis('صلاحية الرمز.')))
      assert.ok(row, s)
      // On the right of the comment's column, the rule at its left.
      assert.match(row!, /│ +\S/)
    }))
})
