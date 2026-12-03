// The PRs you are reviewing in the chat's panel (its PRs tab), a new comment on the PR itself (written by
// you or drafted by Claude, posted only after y), and ? explain on the conversation's folded comments
// (the earlier ones, a bot's), against the fake gh (fake-gh.ts) and the fake Claude Code.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rowOf, withApp } from './harness.ts'
import type { App } from './harness.ts'
import { fakeGh } from './fake-gh.ts'

const loaded = (t: string) => /Review threads +5/.test(t) && t.includes('? explain failure') && !t.includes('loading…') && !t.includes('refreshing…') && !t.includes('Loading the changes')
const ghLog = (app: App) => app.read('gh.log').split('\n').filter(Boolean)
const posts = (app: App) => ghLog(app).filter(l => /addPullRequestReviewThreadReply|resolveReviewThread|^api -X POST/.test(l))
const told = (app: App) => app.claudeLog().filter(e => e.type === 'user').map(e => ({ text: String(e.message.content[0]?.text ?? ''), note: String(e.message.content[1]?.text ?? '') }))
const kept = (app: App) => JSON.parse(readFileSync(join(app.home, '.clued', 'reviewing.json'), 'utf8')).reviewing as any[]

describe('/review: the PRs list in the chat\'s panel', () => {
  test('a PR opened with /review is listed (status, new comments); a click opens it; ✓ done under the pointer takes it off, nothing sent', () => {
    const old = Date.now() - 3600_000
    return withApp({
      width: 120,
      height: 50,
      setup: ({ dir, home }) => {
        fakeGh(dir)
        // Another repository's PR, its status an hour old: looked up again (gh pr view), its comments counted.
        mkdirSync(join(home, '.clued'), { recursive: true })
        writeFileSync(join(home, '.clued', 'reviewing.json'), JSON.stringify({ reviewing: [{ url: 'https://github.com/bob/tools/pull/12', repo: 'bob/tools', number: 12, title: 'Fix the build', state: 'OPEN', checks: 'running', comments: 1, seen: 1, openedAt: old, checkedAt: old }] }))
      },
    }, async app => {
      // In the tab row: PRs, with its count; a click opens it above the row.
      await app.waitFor(/PRs 1/)
      await app.openTab('PRs')
      let s = await app.waitFor(/PRs +.*✕ close/)
      assert.match(s, /bob\/tools#12 /)
      // Its status was old: gh looked it up (pr.json's: a failing check).
      await app.waitFor(() => ghLog(app).some(l => l.startsWith('pr view https://github.com/bob/tools/pull/12 --json state,isDraft,title,statusCheckRollup,comments,reviews')))
      s = await app.waitFor(/✗ bob\/tools#12 Add discount cod/)
      await app.send('/review 152')
      await app.waitFor(loaded)
      app.keys('Escape')
      // The tab stays open (kept with the session).
      s = await app.waitFor(/PRs 2/)
      s = await app.waitFor(/PRs +.*✕ close/)
      // This folder's PR by its number; the other with its repository; the newest opened on top.
      const rows = s.split('\n')
      const at = rows.findIndex(l => /^PRs +.*✕ close/.test(l))
      assert.match(rows[at + 1]!, / ✗ #152 Add discount codes/)
      assert.match(rows[at + 2]!, / ✗ bob\/tools#12 Add discount cod/)
      assert.deepEqual(kept(app).map(x => [x.number, x.comments, x.seen]), [[152, 6, 6], [12, 1, 1]])
      // A click opens it again.
      await app.click('#152 Add discount codes', { area: 'panel' })
      await app.waitFor(loaded)
      app.keys('Escape')
      await app.waitFor(/PRs +.*✕ close/)
      // Under the pointer: ✓ done; a click takes it off, here only.
      await app.hover('#152 Add discount codes', { area: 'panel' })
      s = await app.waitFor(/#152 Add discount c.* ✓ done/)
      const before = ghLog(app).length
      await app.click('✓ done', { area: 'panel' })
      s = await app.waitFor('Done with #152 Add discount codes: off your list (nothing changed on GitHub).')
      assert.match(s, /PRs 1/)
      assert.deepEqual(kept(app).map(x => x.number), [12])
      assert.equal(ghLog(app).length, before)
      assert.deepEqual(posts(app), [])
    })
  })
})

describe('/review: a new comment on the PR itself', () => {
  test('w on the overview writes it; kept as a draft; p asks first, n posts nothing, y posts it to the conversation', () =>
    withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      let s = await app.waitFor(loaded)
      assert.match(s, /n select a comment · \? explain · w comment on the PR/)
      await app.scrollTo('＋ comment on the PR')
      app.type('w')
      s = await app.waitFor('＋ your comment on PR #152 · a draft until you post it')
      assert.match(s, /Y {2}you · writing a comment in the box below/)
      app.type('Looks good once the expiry check lands.')
      await app.waitFor('lands.')
      app.keys('Enter')
      s = await app.waitFor('you · draft · not posted')
      assert.match(s, /│ {5}Looks good once the expiry check lands\./)
      assert.match(s, /↑ post · ✎ edit · ✕ discard/)
      assert.ok(!s.includes('＋ comment on the PR'))
      app.type('p')
      s = await app.waitFor('Post this comment to GitHub as @alice? y / n')
      app.type('n')
      await app.waitFor('Not posted: the draft stays here.')
      assert.deepEqual(posts(app), [])
      await app.click('↑ post', { area: 'chat' })
      await app.waitFor('Post this comment to GitHub as @alice? y / n')
      assert.deepEqual(posts(app), [])
      app.type('y')
      await app.waitFor('Posted to GitHub as @alice.')
      assert.deepEqual(posts(app), ['api -X POST repos/acme/shop/issues/152/comments -f body=Looks good once the expiry check lands.'])
      await app.waitFor('＋ comment on the PR')
      assert.deepEqual(told(app), [])
    }))

  test('✻ draft it with Claude: aside, with the diff, description and comments, said under it; a click on ＋ writes your own', () =>
    withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      await app.waitFor(loaded)
      await app.scrollTo('＋ comment on the PR')
      await app.click('✻ draft it with Claude', { area: 'chat' })
      let s = await app.waitFor('Claude · draft comment · not posted')
      assert.match(s, /📎 sent to Claude: whole diff, 5 files · description · conversation, 6/)
      assert.match(s, /Looks good once the expiry check lands; the macOS job needs a look too\./)
      const side = app.read('side.log')
      assert.match(side, /Draft a new comment on PR #152 in acme\/shop/)
      assert.match(side, /export function isExpired/)
      assert.deepEqual(told(app), [])
      assert.match(rowOf(s, 'Fake 1.0'), /◉ Claude has seen: whole diff · description · conversation/)
      // Discarded: the row again; a click on it writes your own.
      app.type('x')
      await app.waitFor('Draft discarded: nothing was posted.')
      await app.click('＋ comment on the PR', { area: 'chat' })
      await app.waitFor('＋ your comment on PR #152')
      app.keys('Escape')
      await app.waitGone('＋ your comment on PR #152')
      assert.deepEqual(posts(app), [])
    }))
})

describe('/review: ? explain on the conversation\'s folded comments', () => {
  test('the earlier ones unfolded, then n and ?; a bot\'s once unfolded; ? on the earlier row asks nothing', () =>
    withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      await app.waitFor(loaded)
      // n: the earlier comments' row first; ? there asks nothing.
      app.type('n')
      await app.waitFor(/▸ 3 earlier comments .* c unfold/)
      app.type('?')
      await app.waitFor('c unfolds the earlier comments; then n selects one, and ? explains it.')
      assert.ok(!app.screen().includes('will attach'))
      app.type('c')
      await app.waitFor('Taking a look this afternoon.')
      app.type('n')
      await app.waitFor(/▾ {2}C {2}carol · 5h ago +c fold/)
      app.type('?')
      let s = await app.waitFor('will attach')
      assert.match(rowOf(s, 'will attach'), /📎 will attach comment by carol · nothing else from the PR/)
      app.keys('Enter')
      await app.waitIdle('Echo: Explain this comment')
      assert.match(told(app)[0]!.note, /Taking a look this afternoon\./)
      // The bot's, unfolded: ? explain under it (from the question just answered, three on).
      app.type('n')
      app.type('n')
      app.type('n')
      s = await app.waitFor(/▸ {2}C {2}codecov {2}bot .* c unfold/)
      app.type('c')
      s = await app.waitFor(/▾ {2}C {2}codecov {2}bot/)
      app.type('?')
      s = await app.waitFor('will attach')
      assert.match(rowOf(s, 'will attach'), /📎 will attach comment by codecov · nothing else from the PR/)
      app.keys('Enter')
      // The first ask's echo is still on the screen: wait for the second message itself to reach Claude.
      await app.waitFor(s => told(app).length >= 2 && s.includes('○ idle'))
      assert.match(told(app)[1]!.note, /codecov \(a bot\)/)
      assert.match(told(app)[1]!.note, /Coverage 91\.2%/)
    }))
})
