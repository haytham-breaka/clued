// /review: a pull request reviewed in the chat's place, against a fake gh (fake-gh.ts) that answers
// with a canned PR and diff. Loading in the background, the overview, moving between files, viewed
// files kept on disk, the Ctrl+P picker, a narrow window, Arabic, refresh, and gh's errors. Nothing
// of the PR may reach Claude.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rowOf, withApp } from './harness.ts'
import type { App } from './harness.ts'
import { fakeGh, prJson } from './fake-gh.ts'

/** The chat area's rows (right of the panel's divider). */
const chat = (app: App, s: string) => {
  const div = app.divider()
  return s.split('\n').map(l => [...l].slice(div).join(''))
}
/** The panel's rows (left of the divider). */
const panel = (app: App, s: string) => {
  const div = app.divider()
  return s.split('\n').map(l => [...l].slice(0, Math.max(0, div - 1)).join(''))
}
/** The pinned bar: the second row of the chat area. */
const bar = (app: App, s: string) => chat(app, s)[1] ?? ''

/** The PR, its diff and its comments loaded, no refresh on its way (the panel says loading… until they are in). */
const loaded = (t: string) => (t.includes('1 failing · 1 running') || /Checks +1 failed/.test(t)) && !t.includes('loading…') && !t.includes('refreshing…') && !t.includes('Loading the changes')

/** Nothing of the PR went to Claude: no message, no words of it in Claude Code's start line. */
function nothingSent(app: App) {
  assert.deepEqual(app.sent(), [])
  const start = JSON.stringify(app.claudeLog().filter(e => e.type !== 'user'))
  for (const word of ['discount', 'Add discount codes', 'applyCode', 'acme/shop']) assert.ok(!start.includes(word), `“${word}” went to Claude`)
}

describe('/review', () => {
  test('opens at once on a loading state, typing goes on; then the overview, the panel and the status note', () =>
    withApp({ setup: ({ dir }) => (fakeGh(dir), writeFileSync(join(dir, 'gh-hold'), '')) }, async app => {
      await app.send('/review 152')
      let s = await app.waitFor('Loading pull request #152 with gh…')
      assert.match(rowOf(s, '← back'), /← back {2}PR #152 · loading…/)
      assert.match(s, /◌ Claude hasn’t seen this PR/)
      // Back to the chat while gh works: the box takes a message, and Claude answers it.
      app.keys('Escape')
      await app.waitGone('Loading pull request')
      await app.send('hello')
      await app.waitIdle('Echo: hello')
      // gh answers; /review again shows the review it left, loaded.
      rmSync(join(app.dir, 'gh-hold'))
      await app.send('/review 152')
      s = await app.waitFor(loaded)
      const c = chat(app, s)
      assert.match(c[0]!, /← back {2}PR #152 · Add discount codes {3}✓ test {2}✗ test \(macos\) {2}● lint$/)
      assert.match(bar(app, s), /◂ Overview +next src\/checkout\.ts ▸/)
      assert.ok(c.some(l => /^ Add discount codes {2}#152/.test(l)))
      assert.ok(c.some(l => / A {2}alice {2}author {3}discount-codes → main · ● open · \+75 −3 in 5 files/.test(l)))
      assert.ok(c.some(l => /Reviews {2}carol ✓ approved · bob ✎ changes requested/.test(l)))
      assert.ok(c.some(l => /▾ Description +alice · 3h ago/.test(l)))
      assert.ok(c.some(l => /│ {2}Customers can type a discount code at checkout\./.test(l)))
      assert.ok(c.some(l => /✗ test \(macos\) {2}failed( at "npm test")? +3m 02s/.test(l)))
      assert.ok(c.some(l => /Conversation +6 comments/.test(l)))
      // Nothing selected on the overview: how to explain a comment, and write one, first.
      assert.match(s, /n select a comment · \? explain · w comment on the PR · ↑↓ move +Esc back/)
      assert.match(rowOf(s, 'Fake 1.0'), /Fake 1\.0 .* ◌ Claude hasn’t seen this PR/)
      const p = panel(app, s)
      assert.match(p[0]!, /≡ PR #152 +○ idle/)
      assert.match(p[3]!, /▸ Overview +o/)
      assert.match(p[4]!, /Files +0 of 5 viewed/)
      assert.ok(p.some(l => /Checks +1 failed/.test(l)))
      assert.ok(p.some(l => / ● lint +running…/.test(l)))
      // The description folds with a click on its head.
      await app.click('Description', { area: 'chat' })
      s = await app.waitFor('▸ Description')
      assert.ok(!s.includes('Customers can type'))
      const log = readFileSync(join(app.dir, 'gh.log'), 'utf8').split('\n').filter(Boolean)
      assert.ok(log.every(l => l.startsWith('pr view 152 --json ') || l === 'pr diff https://github.com/acme/shop/pull/152 --color=never' || l.startsWith('api graphql -f query=') || l === 'run view 2 --log-failed --job 3 -R acme/shop'), log.join('\n'))
      // Esc: back to the chat, as it was.
      app.keys('Escape')
      s = await app.waitGone('← back')
      assert.match(s, /Echo: hello/)
      // Only the message typed in the chat went to Claude, and nothing of the PR.
      assert.deepEqual(app.sent().map(m => m.text), ['hello'])
      const all = JSON.stringify(app.claudeLog())
      for (const word of ['discount', 'applyCode', 'acme/shop']) assert.ok(!all.includes(word), `“${word}” went to Claude`)
    }))

  test('moving: ] [ o, the arrows and pages, the panel follows; g opens it on GitHub; r refreshes', () =>
    withApp({ setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review https://github.com/acme/shop/pull/152')
      await app.waitFor(loaded)
      app.type(']')
      let s = await app.waitFor(t => /◂ src\/checkout\.ts · 1 of 5/.test(bar(app, t)))
      assert.match(chat(app, s)[2]!, /⋯ line 9 ⋯/)
      assert.match(s, /↑↓ lines · c fold\/unfold thread · C all threads · n next comment +Esc back/)
      assert.ok(panel(app, s).some(l => /▸ src\/checkout\.ts/.test(l)))
      app.type(']]')
      s = await app.waitFor(t => /◂ src\/types\.ts · 3 of 5 · \+2 −0/.test(bar(app, t)))
      app.type('[')
      s = await app.waitFor(t => /◂ src\/cart\.ts · 2 of 5/.test(bar(app, t)))
      // ↓ a line at a time, PgDn a page: into the next file, its bar pinned.
      app.keys('Down')
      app.keys('PageDown')
      s = await app.waitFor(t => /◂ src\/(types|discounts)\.ts/.test(bar(app, t)))
      app.type('o')
      s = await app.waitFor(t => /◂ Overview/.test(bar(app, t)))
      // The wheel scrolls too.
      app.wheel(20, 60, false)
      app.wheel(20, 60, false)
      await app.waitFor(t => !t.includes('Add discount codes  #152'))
      // A click on a file in the panel goes to it.
      await app.click('src/discounts.ts', { area: 'panel' })
      await app.waitFor(t => /◂ src\/discounts\.ts · 4 of 5/.test(bar(app, t)))
      app.type('g')
      await app.waitFor(() => app.read('open.log').includes('https://github.com/acme/shop/pull/152'))
      // A new title on GitHub: r shows it, and you stay in the same file.
      writeFileSync(join(app.dir, 'pr.json'), JSON.stringify(prJson(Date.now(), { title: 'Add discount codes, take two' })))
      app.type('r')
      s = await app.waitFor(t => loaded(t) && t.includes('PR #152 · Add discount codes, take two'))
      assert.match(bar(app, s), /◂ src\/discounts\.ts · 4 of 5/)
      nothingSent(app)
    }))

  test('v marks a file viewed, kept for this PR and head commit; it folds; a new push starts afresh', () =>
    withApp({
      setup: ({ dir, home }) => {
        fakeGh(dir)
        mkdirSync(join(home, '.clued'), { recursive: true })
        writeFileSync(join(home, '.clued', 'reviews.json'), JSON.stringify({ viewed: { 'acme/shop#152@abc123': ['src/types.ts'], 'acme/shop#9@x': ['a'] } }))
      },
    }, async app => {
      await app.send('/review 152')
      let s = await app.waitFor(t => loaded(t) && t.includes('1 of 5 viewed'))
      assert.ok(panel(app, s).some(l => /✓ src\/types\.ts/.test(l)))
      app.type(']v')
      s = await app.waitFor('2 of 5 viewed')
      assert.match(bar(app, s), /▸ src\/checkout\.ts · 1 of 5 · \+14 −2 · 💬3 · folded +✓ viewed ▸/)
      const kept = () => JSON.parse(app.read('home/.clued/reviews.json')).viewed
      await app.waitFor(() => kept()['acme/shop#152@abc123']?.length === 2)
      assert.deepEqual(kept()['acme/shop#152@abc123'], ['src/checkout.ts', 'src/types.ts'])
      assert.deepEqual(kept()['acme/shop#9@x'], ['a'])
      // Viewed again: open, and off the list.
      app.type('v')
      s = await app.waitFor('1 of 5 viewed')
      assert.match(bar(app, s), /◂ src\/checkout\.ts · 1 of 5 · \+14 −2 · 💬3 +☐ viewed ▸/)
      assert.deepEqual(kept()['acme/shop#152@abc123'], ['src/types.ts'])
      // A click on ☐ viewed in the bar marks it too.
      await app.click('☐ viewed', { area: 'chat' })
      await app.waitFor('2 of 5 viewed')
      // A new head commit: nothing viewed yet.
      writeFileSync(join(app.dir, 'pr.json'), JSON.stringify(prJson(Date.now(), { headRefOid: 'def456' })))
      app.type('r')
      s = await app.waitFor(t => loaded(t) && t.includes('0 of 5 viewed'))
      assert.ok(!panel(app, s).some(l => l.includes('✓ src/')))
    }))

  test('Ctrl+P: type a few letters, ↑↓, Enter goes to the file; Esc closes it', () =>
    withApp({ width: 160, height: 45, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      await app.waitFor(loaded)
      app.keys('C-p')
      let s = await app.waitFor('Go to file')
      assert.match(s, /⌕ ▍ +5 of 5 files/)
      app.type('che')
      s = await app.waitFor('2 of 5 files')
      assert.match(s, /▸ src\/checkout\.ts +\+14 −2/)
      assert.match(s, /test\/checkout\.test\.ts +\+31 −0/)
      assert.match(s, /3 more don’t match: cart\.ts, types\.ts, discounts\.ts/)
      assert.match(s, /↑↓ choose · Enter go to it · Esc close/)
      app.keys('Down')
      app.keys('Enter')
      s = await app.waitFor(t => /◂ test\/checkout\.test\.ts · 5 of 5/.test(bar(app, t)))
      assert.ok(!s.includes('Go to file'))
      app.keys('C-p')
      await app.waitFor('Go to file')
      app.type('cart')
      await app.waitFor('1 of 5 files')
      app.keys('Escape')
      s = await app.waitGone('Go to file')
      // Still in the review: Esc closed only the picker.
      assert.match(bar(app, s), /test\/checkout\.test\.ts/)
      // A click on a file in the picker goes to it.
      app.keys('C-p')
      await app.waitFor('Go to file')
      await app.click('src/cart.ts', { area: 'chat' })
      await app.waitFor(t => /◂ src\/cart\.ts · 2 of 5/.test(bar(app, t)))
    }))

  test('at 100 columns and narrower: the panel\'s 26 columns, whole pieces dropped, never a cut word', () =>
    withApp({ width: 100, height: 40, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      let s = await app.waitFor(loaded)
      assert.equal(app.divider(), 27)
      const p = panel(app, s)
      assert.ok(p.some(l => /^ {2}checkout\.ts +\+14 −2/.test(l)), p.join('\n'))
      assert.ok(p.some(l => /^ {2}checkout\.test\.ts +\+31 −0/.test(l)))
      assert.match(chat(app, s)[0]!, /← back {2}PR #152 · Add discount codes {3}✓ test {2}✗ test \(macos\) {2}● lint$/)
      assert.match(bar(app, s), /◂ Overview +▸$/)
      assert.match(s, /n select a comment · \? explain · w comment on the PR · ↑↓ move +Esc back/)
      app.resize(80, 40)
      s = await app.waitFor(t => t.split('\n')[0]!.indexOf('│') === 26 && /PR #152 · Add discount codes {3}discount-codes → main$|PR #152 · Add discount codes $/.test(chat(app, t)[0]!.trimEnd() + ' '))
      for (const l of chat(app, s)) assert.ok(!/\S…\S/.test(l), l)
      // No panel under 60 columns: the review takes the whole width.
      app.resize(56, 40)
      s = await app.waitFor(t => !t.split('\n')[0]!.includes('│') && /^ ?← back {2}PR #152 · Add discount codes/.test(t.split('\n')[0]!))
      app.type(']')
      s = await app.waitFor('1 of 5')
      assert.match(s, /◂ src\/checkout\.ts · 1 of 5/)
    }))

  test('Arabic in the title and the description reads from the right', () =>
    withApp({
      env: { CLUED_BIDI: 'app' },
      setup: ({ dir }) => fakeGh(dir, { json: prJson(Date.now(), { title: 'إضافة رموز الخصم', body: 'يستطيع العملاء كتابة رمز الخصم عند الدفع.' }) }),
    }, async app => {
      await app.send('/review 152')
      const s = (await app.waitFor(loaded)).normalize('NFKC')
      const vis = (t: string) => (t.match(/ل[اأإآ]\p{M}*|\P{M}\p{M}*/gu) ?? []).reverse().join('')
      assert.ok(rowOf(s, '← back').includes(vis('إضافة رموز الخصم')), rowOf(s, '← back'))
      assert.ok(s.includes(`${vis('إضافة رموز الخصم')}  #152`))
      const desc = s.split('\n').find(l => l.includes(vis('عند الدفع.')))
      assert.ok(desc, s)
      // Its paragraph on the right of the description's column.
      assert.match(desc!, /│ +\S/)
    }))

  test('gh\'s errors, each in words with what to do', async () => {
    const cases: { mode?: string; env?: Record<string, string>; arg: string; want: RegExp; hint: RegExp }[] = [
      { env: { CLUED_GH: '/nonexistent/gh' }, arg: '152', want: /The GitHub CLI \(gh\) isn't installed\./, hint: /cli\.github\.com/ },
      { mode: 'auth', arg: '152', want: /gh isn't signed in to GitHub\./, hint: /gh auth login/ },
      { mode: 'nopr', arg: '', want: /No pull request for the branch discount-codes\./, hint: /gh pr create/ },
      { mode: 'notgit', arg: '', want: /This folder isn't a git repository\./, hint: /link to a PR/ },
      { mode: 'noremote', arg: '7', want: /This repository has no GitHub remote\./, hint: /link to a PR/ },
    ]
    for (const c of cases)
      await withApp({ ...(c.env ? { env: c.env } : {}), setup: ({ dir }) => fakeGh(dir, c.mode ? { mode: c.mode } : {}) }, async app => {
        await app.send(c.arg ? `/review ${c.arg}` : '/review')
        const s = await app.waitFor(c.want)
        assert.match(s, c.hint)
        assert.match(rowOf(s, '← back'), /couldn't load/)
        assert.match(s, /r try again +Esc back/)
        // r tries again; once gh works, the PR shows.
        if (c.mode) {
          rmSync(join(app.dir, 'gh-mode'))
          app.type('r')
          await app.waitFor(loaded)
        }
        nothingSent(app)
      })
  })

  test('a word that is no PR: how to use it, and no view', () =>
    withApp({ setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review the big one')
      const s = await app.waitFor('Usage: /review')
      assert.ok(!s.includes('← back'))
      // The / menu has it, with its words.
      app.type('/revi')
      await app.waitFor(/review +review a GitHub pull request here/)
    }))

  test('the diff gh couldn\'t give: the files still listed, the reason said', () =>
    withApp({ height: 70, setup: ({ dir }) => (fakeGh(dir), writeFileSync(join(dir, 'gh-diff-fails'), '')) }, async app => {
      await app.send('/review 152')
      const s = await app.waitFor('HTTP 406')
      assert.match(s, /◂ src\/checkout\.ts · 1 of 5 · \+14 −2/)
      assert.match(s, /No changes to show here/)
    }))
})
