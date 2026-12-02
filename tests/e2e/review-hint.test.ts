// The /review hint: a message that names a PR goes to Claude as always, and once gh has found the
// PR, a dim line under the message says /review shows it here. Enter in an empty box or a click
// opens the review. Once per PR in a session; a bare "#152" isn't a PR; with no gh there's no line.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { chatRowsWith, withApp } from './harness.ts'
import { fakeGh } from './fake-gh.ts'

const HINT = 'Tip: /review 152 shows this PR here; Claude sees only the parts you ask about'
const loaded = (t: string) => /Review threads +5/.test(t) && !t.includes('loading…') && !t.includes('refreshing…') && !t.includes('Loading the changes')
/** The lookups the hint made (gh pr view … --json number,url), from the fake gh's log. */
const lookups = (log: string) => log.split('\n').filter(l => l.includes('--json number,url'))

describe('/review hint', () => {
  test('a message naming a PR: sent as it is, then the hint; Enter opens the review; once per PR; a click opens it again', () =>
    withApp({ width: 160, height: 44, setup: ({ dir }) => fakeGh(dir) }, async app => {
      // A bare "#152": could be an issue, so gh isn't even asked.
      await app.send('what does #152 do?')
      await app.waitIdle('Echo: what does #152 do?')
      await app.settle()
      assert.deepEqual(lookups(app.read('gh.log')), [])
      assert.ok(!app.screen().includes('Tip: /review'))

      const ask = 'use gh to look at PR #152, what does its change to applyCode() do?'
      await app.send(ask)
      let s = await app.waitFor(t => t.includes(HINT) && t.includes(`Echo: ${ask}`))
      // Claude got the message as typed, nothing held back or added about the PR.
      assert.equal(app.sent().at(-1)!.text, ask)
      assert.deepEqual(lookups(app.read('gh.log')), ['pr view 152 --json number,url'])
      // Under the message, dim.
      const rows = s.split('\n')
      assert.ok(rows.findIndex(l => l.includes(HINT)) > rows.findIndex(l => l.includes(ask)))

      // Enter, nothing typed: the review of that PR.
      app.keys('Enter')
      await app.waitFor(loaded)
      app.keys('Escape')
      s = await app.waitFor(HINT)

      // The same PR again: no second hint, no second lookup; Enter in the empty box no longer opens it.
      await app.send('and PR 152 again: what about cart.ts?')
      s = await app.waitIdle('Echo: and PR 152 again: what about cart.ts?')
      await app.settle()
      assert.equal(chatRowsWith(app.screen(), 'Tip: /review'), 1)
      assert.equal(lookups(app.read('gh.log')).length, 1)
      app.keys('Enter')
      await app.settle()
      assert.ok(!loaded(app.screen()))

      // A click on the hint still opens it.
      await app.click('Tip: /review 152', { area: 'chat' })
      await app.waitFor(loaded)
    }))

  test('no gh: the message goes, no hint, and Enter opens nothing', () =>
    withApp({ width: 160, height: 44, env: { CLUED_GH: '/nonexistent/gh' } }, async app => {
      await app.send('use gh to look at PR #152, what does its change to applyCode() do?')
      await app.waitIdle('Echo: use gh to look at PR #152')
      await app.send('and the pull request #152 tests?')
      await app.waitIdle('Echo: and the pull request #152 tests?')
      await app.settle()
      assert.ok(!app.screen().includes('Tip: /review'))
      assert.equal(app.sent().length, 2)
      app.keys('Enter')
      await app.settle()
      assert.ok(!app.screen().includes('Loading'))
      assert.ok(!app.screen().includes('Tip: /review'))
    }))

  test('a message from the review (back in the chat from it) gets no hint: it is about the PR already', () =>
    withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      await app.waitFor(loaded)
      await app.click('? explain failure', { area: 'chat' })
      await app.waitFor('will attach')
      app.keys('Enter')
      await app.waitIdle('Echo: Why does test (macos) fail?')
      await app.click('↗ in chat', { area: 'chat' })
      await app.waitFor('← back to the review')
      await app.send('and is PR #152 flaky?')
      await app.waitIdle('Echo: and is PR #152 flaky?')
      await app.settle()
      assert.ok(!app.screen().includes('Tip: /review'))
      assert.deepEqual(lookups(app.read('gh.log')), [])
    }))

  test('a PR gh can\'t find gets no hint', () =>
    withApp({ width: 160, height: 44, setup: ({ dir }) => fakeGh(dir, { mode: 'notfound' }) }, async app => {
      await app.send('what does PR #999 change?')
      await app.waitIdle('Echo: what does PR #999 change?')
      await app.settle()
      assert.deepEqual(lookups(app.read('gh.log')), ['pr view 999 --json number,url'])
      assert.ok(!app.screen().includes('Tip: /review'))
    }))
})
