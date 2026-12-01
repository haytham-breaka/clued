// /review's asks and what goes to GitHub, against the fake gh (fake-gh.ts) and the fake Claude Code:
// nothing of the PR goes to Claude until you ask about one part of it, and then only that part (the
// 📎 line says what, "Claude has seen" adds it up); ← back (or Esc) opens the review where it was;
// Claude drafts a reply aside; a reply or a resolve goes to GitHub only after y; ✎ fix it only on
// the PR's own branch; lines picked with the mouse.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rowOf, withApp } from './harness.ts'
import type { App } from './harness.ts'
import { fakeGh } from './fake-gh.ts'

/** The PR, its diff, comments and log loaded (the panel lists the threads), no refresh on its way. */
const loaded = (t: string) => /Review threads +5/.test(t) && t.includes('? explain failure') && !t.includes('loading…') && !t.includes('refreshing…') && !t.includes('Loading the changes')
/** The user messages Claude Code got: each one's words and its hidden note. */
const told = (app: App) => app.claudeLog().filter(e => e.type === 'user').map(e => ({ text: String(e.message.content[0]?.text ?? ''), note: String(e.message.content[1]?.text ?? '') }))
const ghLog = (app: App) => app.read('gh.log').split('\n').filter(Boolean)
/** What went to GitHub (a post, a resolve), from gh.log. */
const posts = (app: App) => ghLog(app).filter(l => /addPullRequestReviewThreadReply|resolveReviewThread|^api -X POST/.test(l))
/** Nothing of the PR reached Claude Code: no message, no words of it anywhere in what it got. */
function nothingSent(app: App) {
  assert.deepEqual(told(app), [])
  const all = JSON.stringify(app.claudeLog())
  for (const word of ['discount', 'acme/shop', 'validUntil', 'Rounding tax', 'Expected: false', 'admin sheet']) assert.ok(!all.includes(word), `“${word}” went to Claude`)
}

describe('/review: asking Claude about one part of the PR', () => {
  test('? explain failure: the chat, the box ready and what it attaches; Enter sends only that; Claude has seen adds up; ← back keeps the place', () =>
    withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      let s = await app.waitFor(loaded)
      assert.match(rowOf(s, 'Fake 1.0'), /◌ Claude hasn’t seen this PR/)
      await app.click('? explain failure', { area: 'chat' })
      s = await app.waitFor('will attach')
      // The chat, the way back, and what will go (nothing yet).
      assert.match(rowOf(s, '← back to the review'), /← back to the review +PR #152 · Add discount codes +overview/)
      assert.match(rowOf(s, 'will attach'), /📎 will attach test \(macos\) log, 8 lines · test\/checkout\.test\.ts 12–30/)
      assert.match(s, /nothing else from the PR +Esc back to the review/)
      assert.match(s, /╭─ \? explain failure · PR #152 ─/)
      assert.match(s, /│ Why does test \(macos\) fail\? +│/)
      // The panel still shows the PR.
      assert.match(s, /≡ PR #152/)
      nothingSent(app)
      app.keys('Enter')
      s = await app.waitIdle('Echo: Why does test (macos) fail?')
      assert.match(s, /─ asked from the review of PR #152 ─/)
      assert.match(s, /╭─ \? explain failure · PR #152 ─/)
      assert.match(s, /│ 📎 test \(macos\) log, 8 lines · test\/checkout\.test\.ts 12–30 │/)
      assert.match(s, /│ nothing else from the PR +│/)
      assert.match(rowOf(s, 'Fake 1.0'), /◉ Claude has seen: test \(macos\) log · test\/checkout\.test\.ts 12–30$/)
      // Claude got the log around the failure and the test's lines 12 to 30, and nothing else of the PR.
      let m = told(app)
      assert.equal(m.length, 1)
      assert.equal(m[0]!.text, 'Why does test (macos) fail?')
      assert.match(m[0]!.note, /FAIL test\/checkout\.test\.ts › keeps a code through its last day/)
      assert.match(m[0]!.note, /test\/checkout\.test\.ts, lines 12–30 at the PR's head \(the log points at line 24\)/)
      assert.match(m[0]!.note, /^24 {2}test\('case 22'/m)
      for (const word of ['validUntil', 'Customers can type', 'Rounding tax', 'admin sheet', 'codeError', 'export function', 'case 29']) assert.ok(!m[0]!.note.includes(word), `“${word}” went to Claude`)
      // A message after it, in the chat: about the PR, nothing of it attached, and Claude told what it has seen.
      await app.send('and is it flaky?')
      s = await app.waitIdle('Echo: and is it flaky?')
      assert.match(s, /╭─ PR #152 ─/)
      assert.match(s, /│ no part of the PR attached +│/)
      m = told(app)
      assert.match(m[1]!.note, /Of the PR you have seen only what the app sent: test \(macos\) log · test\/checkout\.test\.ts 12–30\./)
      assert.ok(!m[1]!.note.includes('FAIL test/'))
      // Esc with the box empty: the review again, where it was, not loaded again.
      const views = ghLog(app).filter(l => l.startsWith('pr view')).length
      app.keys('Escape')
      s = await app.waitFor(t => t.includes('? explain failure') && t.includes('◂ Overview'))
      assert.equal(ghLog(app).filter(l => l.startsWith('pr view')).length, views)
      assert.match(s, /Claude has seen +2│.*\n ◉ test \(macos\) log/)
      // A thread next: n to it, ? asks; Claude has seen adds it up.
      app.type(']')
      await app.waitFor(t => /◂ src\/checkout\.ts · 1 of 5/.test(t))
      app.type('n')
      await app.waitFor(/▸ {2}C {2}carol {2}✓ resolved.* c unfold/)
      app.type('n')
      s = await app.waitFor(/▾ {2}B {2}bob · 2h ago +c fold/)
      assert.match(s, /\? explain · f fix it · d draft a reply · R resolve · w reply/)
      const before = s.split('\n').findIndex(l => l.includes('▾  B  bob · 2h ago'))
      app.type('?')
      s = await app.waitFor('will attach')
      assert.match(rowOf(s, 'will attach'), /📎 will attach thread checkout\.ts:18, 2 comments · src\/checkout\.ts 12–20, diff/)
      assert.match(s, /╭─ \? explain · PR #152 ─/)
      app.keys('Enter')
      s = await app.waitIdle('Echo: Explain this thread')
      m = told(app)
      assert.match(m[2]!.note, /This breaks when the code is expired; we should check validUntil\./)
      assert.match(m[2]!.note, /Good catch\. Is validUntil inclusive/)
      assert.match(m[2]!.note, /18 \+ {3}return \{ \.\.\.cart, code, codeError: undefined \}/)
      for (const word of ['Rounding tax', 'admin sheet', 'Was the filter', 'Customers can type', 'FAIL test/', 'const taxable']) assert.ok(!m[2]!.note.includes(word), `“${word}” went to Claude`)
      // The status line cuts the list; the review's panel has it all.
      assert.match(rowOf(s, 'Fake 1.0'), /◉ Claude has seen: .*\+\d more/)
      // ← back (a click): the same thread selected, on the same row; the earlier one still folded.
      await app.click('← back to the review')
      s = await app.waitFor(/▾ {2}B {2}bob · 2h ago +c fold/)
      assert.equal(s.split('\n').findIndex(l => l.includes('▾  B  bob · 2h ago')), before)
      assert.match(s, /▸ {2}C {2}carol {2}✓ resolved/)
      assert.match(s, /Claude has seen +4/)
      for (const item of ['test (macos) log', 'test/checkout.test.ts 12–30', 'thread checkout.ts:18', 'src/checkout.ts 12–20']) assert.ok(s.includes(`◉ ${item}`), item)
    }))

  test('an ask not sent goes nowhere: Esc back to the review; ? on a comment, and ? review this PR, say what they attach', () =>
    withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      await app.waitFor(loaded)
      // ? explain under the newest comment.
      await app.click('? explain', { area: 'chat', nth: 1 })
      let s = await app.waitFor('will attach')
      assert.match(rowOf(s, 'will attach'), /📎 will attach comment by alice · nothing else from the PR/)
      assert.match(s, /│ Explain this comment +│/)
      // Esc: dropped, the box as it was, back in the review.
      app.keys('Escape')
      s = await app.waitFor(t => t.includes('? explain failure') && !t.includes('will attach'))
      nothingSent(app)
      // The whole PR, asked for by name.
      await app.click('? review this PR', { area: 'chat' })
      s = await app.waitFor('will attach')
      assert.match(rowOf(s, 'will attach'), /📎 will attach whole diff, 5 files · description/)
      assert.match(s, /╭─ \? review this PR · PR #152 ─/)
      nothingSent(app)
      app.keys('Enter')
      s = await app.waitIdle('Echo: Review this PR')
      assert.match(s, /│ 📎 whole diff, 5 files · description +│/)
      const m = told(app)
      assert.equal(m.length, 1)
      assert.match(m[0]!.note, /Customers can type a discount code at checkout\./)
      assert.match(m[0]!.note, /\+export function isExpired/)
      assert.match(m[0]!.note, /\+\+\+ b\/test\/checkout\.test\.ts/)
      // Not what people said: that is asked for on its own.
      assert.ok(!m[0]!.note.includes('This breaks when the code is expired'))
      assert.match(rowOf(s, 'Fake 1.0'), /◉ Claude has seen: whole diff · description$/)
    }))

  test('Claude drafts a reply aside; posting asks y first (n posts nothing), a failed post keeps the draft; resolve the same', () =>
    withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      await app.waitFor(loaded)
      app.type(']')
      await app.waitFor(t => /◂ src\/checkout\.ts · 1 of 5/.test(t))
      app.type('n')
      await app.waitFor(/▸ {2}C {2}carol {2}✓ resolved.* c unfold/)
      app.type('n')
      await app.waitFor(/▾ {2}B {2}bob · 2h ago +c fold/)
      app.type('d')
      let s = await app.waitFor('draft reply · not posted')
      assert.match(s, /✻ {2}Claude · draft reply · not posted/)
      assert.match(s, /│ {5}Good catch: I will check validUntil before applying the code/)
      assert.match(s, /│ {5}↑ post · ✎ edit · ✕ discard/)
      assert.match(s, /p post · e edit · x discard/)
      // Aside: the main session got nothing; the side Claude got the thread and its hunk, and Claude has seen them.
      assert.deepEqual(told(app), [])
      const side = app.read('side.log')
      assert.match(side, /Draft a reply to this review thread on PR #152/)
      assert.match(side, /This breaks when the code is expired/)
      assert.ok(!side.includes('Rounding tax'))
      assert.match(rowOf(s, 'Fake 1.0'), /◉ Claude has seen: thread checkout\.ts:18 · src\/checkout\.ts 12–20$/)
      // p: the question first; n posts nothing.
      app.type('p')
      s = await app.waitFor('Post this reply to GitHub as @alice? y / n')
      assert.ok(ghLog(app).includes('api user'))
      app.type('q')
      await app.waitFor('y goes ahead, n or Esc doesn\'t.')
      app.type('n')
      s = await app.waitFor('Not posted: the draft stays here.')
      assert.match(s, /↑ post · ✎ edit · ✕ discard/)
      assert.deepEqual(posts(app), [])
      // Esc cancels it too.
      app.type('p')
      await app.waitFor('Post this reply to GitHub as @alice? y / n')
      app.keys('Escape')
      await app.waitGone('Post this reply to GitHub')
      assert.deepEqual(posts(app), [])
      // y, and gh fails: its words under the draft, the draft kept.
      writeFileSync(join(app.dir, 'gh-post-fails'), '')
      app.type('p')
      await app.waitFor('y / n')
      app.type('y')
      s = await app.waitFor('Couldn\'t post it: GraphQL: Resource not accessible by integration')
      assert.match(s, /Good catch: I will check validUntil/)
      assert.equal(posts(app).length, 1)
      rmSync(join(app.dir, 'gh-post-fails'))
      // y again: posted, the draft gone, the comments loaded again.
      const talks = ghLog(app).filter(l => l.startsWith('api graphql -f query=query')).length
      app.type('p')
      await app.waitFor('y / n')
      app.type('y')
      s = await app.waitFor('Posted to GitHub as @alice.')
      await app.waitFor(t => !t.includes('draft reply · not posted'))
      assert.match(posts(app)[1]!, /addPullRequestReviewThreadReply.* -f thread=T2 -f body=Good catch: I will check validUntil before applying the code, and add a test for the last day\.$/)
      await app.waitFor(() => ghLog(app).filter(l => l.startsWith('api graphql -f query=query')).length > talks)
      // R: resolve asks too; n doesn't, y does.
      app.type('R')
      await app.waitFor('Resolve this thread on GitHub as @alice? y / n')
      app.type('n')
      await app.waitFor('Not resolved.')
      assert.equal(posts(app).length, 2)
      app.type('R')
      await app.waitFor('Resolve this thread on GitHub as @alice? y / n')
      app.type('y')
      await app.waitFor('Resolved on GitHub as @alice.')
      assert.match(posts(app)[2]!, /resolveReviewThread.* -f thread=T2$/)
      assert.equal(posts(app).length, 3)
    }))

  test('your reply to a comment: written in the box (@name first), kept as a draft, edited, discarded or posted after y', () =>
    withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      await app.waitFor(loaded)
      await app.click('↩ reply', { area: 'chat' })
      let s = await app.waitFor('↩ your reply to alice')
      assert.match(s, /│ {2}Y {2}you · writing a reply in the box below/)
      assert.match(s, /│ @alice +│/)
      app.type('it fails on the last evening in Los Angeles.')
      await app.waitFor('Los Angeles.')
      app.keys('Enter')
      s = await app.waitFor('you · draft · not posted')
      assert.match(s, /│ {5}@alice it fails on the last evening in Los Angeles\./)
      // e: the box again, with it; Esc leaves it as it was.
      app.type('e')
      await app.waitFor('↩ your reply to alice')
      app.keys('Escape')
      s = await app.waitFor(t => t.includes('you · draft · not posted') && !t.includes('your reply to alice'))
      // x: gone, nothing posted; w writes another.
      app.type('x')
      await app.waitFor('Draft discarded: nothing was posted.')
      app.type('w')
      await app.waitFor('↩ your reply to alice')
      app.type('Thanks, looking.')
      app.keys('Enter')
      await app.waitFor('you · draft · not posted')
      assert.deepEqual(posts(app), [])
      app.type('p')
      await app.waitFor('Post this reply to GitHub as @alice? y / n')
      app.type('y')
      await app.waitFor('Posted to GitHub as @alice.')
      assert.deepEqual(posts(app), ['api -X POST repos/acme/shop/issues/152/comments -f body=@alice Thanks, looking.'])
      nothingSent(app)
    }))

  test('lines: a click on a line number, Shift+click for more, ? asks about them; a drag picks too; Esc clears', () =>
    withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      await app.waitFor(loaded)
      app.type(']')
      await app.waitFor(t => /◂ src\/checkout\.ts · 1 of 5/.test(t) && t.includes(' 45 +'))
      await app.click(' 42 +', { area: 'chat' })
      await app.waitFor('◂ 1 line picked')
      const to = await app.at(' 45 +', { area: 'chat' })
      app.raw(`\x1b[<4;${to.col};${to.row}M\x1b[<4;${to.col};${to.row}m`)
      let s = await app.waitFor('◂ 4 lines picked')
      for (const n of [42, 43, 44, 45]) assert.match(s, new RegExp(`▌${n} \\+`))
      assert.match(s, /\? ask Claude about these lines .* Esc clear/)
      nothingSent(app)
      app.type('?')
      s = await app.waitFor('will attach')
      assert.match(rowOf(s, 'will attach'), /📎 will attach src\/checkout\.ts 41–47, picked 42–45/)
      app.keys('Enter')
      await app.waitIdle('Echo: Explain these lines')
      const m = told(app)
      assert.match(m[0]!.note, /the user picked lines 42–45/)
      assert.match(m[0]!.note, /43 \+ {3}const taxable = subtotal - discount/)
      for (const word of ['export function applyCode', 'validUntil', 'Rounding tax']) assert.ok(!m[0]!.note.includes(word), `“${word}” went to Claude`)
      // Back: still picked; Esc clears it, then a drag picks again.
      app.keys('Escape')
      await app.waitFor('◂ 4 lines picked')
      app.keys('Escape')
      await app.waitGone('lines picked')
      const a = await app.at(' 43 +', { area: 'chat' })
      const b = await app.at(' 45 +', { area: 'chat' })
      await app.drag(a, b)
      s = await app.waitFor('◂ 3 lines picked')
      assert.match(s, /▌45 \+/)
      assert.ok(!/▌42 \+/.test(s))
    }))

  test('✎ fix it: refused off the PR\'s branch (gh pr checkout, nothing sent or checked out); on it, the box asks Claude to make the change', async () => {
    await withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      await app.waitFor(loaded)
      app.type(']')
      await app.waitFor(t => /◂ src\/checkout\.ts · 1 of 5/.test(t))
      app.type('n')
      app.type('n')
      await app.waitFor(/▾ {2}B {2}bob · 2h ago +c fold/)
      app.type('f')
      const s = await app.waitFor('check out the PR\'s branch first: gh pr')
      assert.match(s, /│ {5}To have Claude fix it here, check out the PR's branch first: gh pr/)
      assert.ok(!s.includes('will attach'))
      nothingSent(app)
      assert.ok(!ghLog(app).some(l => l.startsWith('pr checkout')))
    })
    await withApp({
      width: 120,
      height: 50,
      setup: ({ dir, work }) => {
        fakeGh(dir)
        const git = (...a: string[]) => execFileSync('git', a, { cwd: work, stdio: 'ignore' })
        git('init', '-q', '-b', 'discount-codes')
        git('remote', 'add', 'origin', 'https://github.com/acme/shop.git')
      },
    }, async app => {
      await app.send('/review 152')
      await app.waitFor(loaded)
      app.type(']')
      await app.waitFor(t => /◂ src\/checkout\.ts · 1 of 5/.test(t))
      app.type('n')
      app.type('n')
      await app.waitFor(/▾ {2}B {2}bob · 2h ago +c fold/)
      app.type('f')
      let s = await app.waitFor('will attach')
      assert.match(s, /╭─ ✎ fix it · PR #152 ─/)
      assert.match(s, /│ Fix what this thread asks for +│/)
      app.keys('Enter')
      s = await app.waitIdle('Echo: Fix what this thread asks for')
      const m = told(app)
      assert.match(m[0]!.note, /Make the change this thread asks for in the working tree here, where the PR's branch discount-codes is checked out/)
      assert.match(m[0]!.note, /Don't commit, push, or post anything on GitHub\./)
    })
  })
})
