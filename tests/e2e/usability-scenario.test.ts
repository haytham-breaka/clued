// The usability eval's prepared session (eval/usability/scenario.ts on tests/e2e/fake-usability.ts):
// everything its tasks rely on is on screen and in the app's state, so a change to the app or the fake
// that breaks a task's starting point fails here, in CI, and not only in a paid eval run.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { prepare } from '../../eval/usability/scenario.ts'
import { viewOf } from '../../eval/usability/core.ts'
import { sideQuestions } from '../../eval/usability/run.ts'
import { rowOf } from './harness.ts'
import type { App } from './harness.ts'

// The app's kept state. saveKept() writes the file in place, so a read while it writes can see half of
// it: inside a wait that is "not yet", not an error.
function keptOf(home: string): any {
  try {
    return JSON.parse(readFileSync(join(home, '.clued', 'sessions', 's1.json'), 'utf8'))
  } catch {
    return { board: { topics: [] } }
  }
}

/**
 * The panel's rows held where they are, for a click on one: a long reply on screen counts as read up
 * to a minute after the setup (the time to read it), and Unread losing its row then moves every
 * section under it, between finding a row and clicking it. Out of focus, nothing more is read.
 */
async function holdPanel(app: App) {
  app.raw('\x1b[O')
  await app.settle()
}

// Each test prepares its own app (its own tmux server, HOME and fake Claude), and most of a setup is
// waiting on the app's own clocks (the hold on each message, the time to read a reply): they run at once.
describe('the usability scenario', { concurrency: true }, () => {
  test('history, an agent, a diff, a question, background work, a long turn and a queued message', async () => {
    const { app } = await prepare({ width: 160, height: 45, variant: 'busy' })
    try {
      let s = app.screen()
      // The panel: the question waiting on you is one of the messages; the agents; the background command.
      assert.match(s, /James \(reviewer\)/)
      assert.match(s, /Jake \(implementer\)/)
      assert.match(s, /Background +1 running/)
      // The test run, with its command running in the background, is in progress and bg's: not "not started", not "waiting".
      assert.doesNotMatch(s, /Not started|▶ start/)
      assert.match(s, /Run the full test[^│\n]* bg│/)
      assert.match(s, /⏳ Also rename the env… in queue/)
      assert.match(rowOf(s, 'Also rename the env var to LOG_LEVL'), /LOG_LEVL/)
      assert.match(s, /✎ edit/)
      assert.equal(viewOf(s), 'chat')
      // The review agent's view says what it changed; Esc goes back.
      await holdPanel(app)
      await app.click('James (reviewer)', { area: 'panel' })
      s = await app.waitFor('Edited src/payments/refund.ts')
      assert.equal(viewOf(s), 'view: James (reviewer)')
      app.keys('Escape')
      s = await app.waitFor(x => viewOf(x) === 'chat')
      // The diff's headers count each file's lines: cache.ts changes the most.
      s = await app.scrollTo('src/cache.ts')
      assert.match(rowOf(s, 'src/cache.ts'), /\+19 −9/)
      // The message that waited in queue goes once the long turn ends.
      app.release('logger')
      await app.waitFor(x => x.includes('○ idle') && !x.includes('in queue'))
      await app.waitFor(() => app.sent().some(m => m.text === 'Also rename the env var to LOG_LEVL'))
      const kept = keptOf(app.home)
      const cache = kept.board.topics.find((t: any) => /^Set up caching/.test(t.title))
      assert.ok(cache, 'the cache question is a topic')
      assert.ok(app.sent().some(m => m.text === 'Which port does staging use?'))
    } finally {
      await app.stop()
    }
  })

  test('↩ answer on the question, and the box saying what you type answers it (fix 4)', async () => {
    const { app } = await prepare({ width: 100, height: 35, variant: 'idle' })
    try {
      const kept = () => keptOf(app.home)
      // One question open, the box empty: it says what you type answers it, cut whole to the box. It was
      // asked several replies up, so the box says so (else it reads as the reply just above asking it).
      let s = await app.waitFor('Answer the earlier question: “Before I start')
      assert.match(rowOf(s, 'Answer the earlier'), /│ Answer the earlier question: “Before I start: should the cache be …” │/)
      // The question's line: ↩ answer between the wait and ✕ dismiss.
      s = await app.scrollTo('✋ waiting for your answer')
      assert.match(rowOf(s, '✋ waiting for your answer'), /✋ waiting for your answer   ↩ answer +✕ dismiss/)
      await app.click('↩ answer', { area: 'chat' })
      s = await app.waitFor('Type your answer to Claude')
      assert.match(s, /↩ Answering Claude Before I start: should the cache be/)
      assert.match(rowOf(s, '✋ waiting for your answer'), /✓ answering/)
      app.type('Per user, please.')
      app.keys('Enter')
      const hit = await app.waitLog(e => e.type === 'user' && /Per user, please/.test(JSON.stringify(e)))
      assert.ok(hit)
      const sent = app.sent().find(m => m.text === 'Per user, please.')!
      // Attributed to the question, as a reply: its note quotes it, and the question is no longer waiting.
      assert.match(sent.note, /The user is replying to your message:\n\(your reply to T\d+\)\n> Before I start: should the cache be \*\*per user\*\*/)
      await app.waitFor('Per user it is')
      await app.waitFor(() => kept().board.topics.find((t: any) => /^Set up caching/.test(t.title))?.status === 'claude')
      await app.waitFor(t => !t.includes('Answer Claude') && !t.includes('Answer the earlier'))
    } finally {
      await app.stop()
    }
  })

  test('a click on the question under Waiting on you starts the answer too', async () => {
    const { app } = await prepare({ width: 160, height: 45, variant: 'idle' })
    try {
      await holdPanel(app)
      await app.click('Before I start: should the', { area: 'panel' })
      const s = await app.waitFor('Type your answer to Claude')
      assert.match(s, /↩ Answering Claude Before I start: should the cache be per user or global\?/)
      // Esc cancels the answer; the box says again that a plain message answers it.
      app.keys('Escape')
      await app.waitFor('Answer the earlier question: “Before I start')
    } finally {
      await app.stop()
    }
  })

  test('an answer to the cache question is taken up, and anything else gets a plain answer', async () => {
    const { app } = await prepare({ width: 120, height: 40, variant: 'idle' })
    try {
      assert.match(app.screen(), /Waiting on you +1/)
      await app.send('per user please')
      await app.waitFor('Per user it is')
      await app.send('hello there')
      await app.waitFor('Got it: “hello there”')
      await app.waitFor(() => {
        const kept = keptOf(app.home)
        return kept.board.topics.find((t: any) => /^Set up caching/.test(t.title))?.status === 'claude'
      })
    } finally {
      await app.stop()
    }
  })

  test('the tasks of 2026-11-30: a 👍 on the proposal goes ahead; /btw while busy goes to a side Claude; the chart opens', async () => {
    const { app } = await prepare({ width: 160, height: 45, variant: 'proposal' })
    try {
      // k-react: the proposal waits on you, and 👍 under it reaches Claude as a go-ahead.
      let s = await app.waitFor('Shall I go ahead?')
      assert.match(s, /Waiting on you +2/)
      await app.hover('Shall I go ahead?', { area: 'chat' })
      await app.click('👍', { area: 'chat' })
      const go = await app.waitLog(e => e.type === 'user' && JSON.stringify(e).includes('[clued reaction] 👍'))
      assert.match(JSON.stringify(go), /on your message “Nothing has called the three \/v1 routes since March\.[^”]*”\. The user is saying yes: go ahead as you proposed\./)
      // m-image: the chart's caption opens the file in the (stubbed) viewer. Once Claude has answered
      // the 👍: its reply coming in moves a chat scrolled up (rows are counted from the bottom).
      await app.waitIdle('Got it: “[clued reaction]')
      await app.scrollTo('[image: p95 latency per endpoint]')
      await app.click('[image: p95 latency per endpoint]', { area: 'chat' })
      await app.waitFor(() => /chart\.png/.test(app.read('open.log') + app.read('notify.log')))
    } finally {
      await app.stop()
    }
  })

  test('l-btw: a side question while the long turn runs reaches a side Claude, not the conversation', async () => {
    const { app } = await prepare({ width: 120, height: 40, variant: 'busy' })
    try {
      await app.send('/btw what does loadConfig() throw on a bad port?')
      // The fake keeps no transcript, so the side Claude starts fresh (with one, it forks the session).
      await app.waitFor('Side answer to “what does loadConfig() throw on a bad port?”')
      const side = sideQuestions(app.read('side.log'))
      assert.deepEqual(side.map(x => x.text), ['what does loadConfig() throw on a bad port?'])
      assert.ok(side[0]!.args.includes('--no-session-persistence'))
      assert.ok(!app.sent().some(m => /bad port/.test(m.text)))
    } finally {
      await app.stop()
    }
  })
})
