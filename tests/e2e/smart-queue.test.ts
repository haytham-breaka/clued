// The smart queue: while Claude works on a message of yours, one that adds to it goes into the running
// turn at once and a new request waits in queue. The fake Claude Code plays both the session and the
// classifier (started with --model haiku: it answers by words in the new message, see fake-claude.ts).
// The harness sends at once (no hold) and turns the smart queue off: SMART turns it and the queue on.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { rowOf, withApp } from './harness.ts'
import type { App } from './harness.ts'
import { smartPrompt, SMART_SYSTEM } from '../../app/smart-queue.ts'

const SMART = { CLUED_QUEUE: '', CLUED_SMART: '' }
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** What the fake classifier got: its start line, then each input. */
const classified = (app: App) => app.read('classify.log').split('\n').filter(Boolean).map(l => JSON.parse(l))
const inputs = (app: App) => classified(app).filter(e => e.input).map(e => e.input as string)
async function waitInputs(app: App, n: number) {
  await app.waitFor(() => inputs(app).length >= n)
  return inputs(app)
}

/** Claude busy on "hold on" (a slow Bash step). */
async function busy(app: App) {
  await app.send('hold on')
  await app.waitFor('Slow work')
}

describe('smart queue', () => {
  test('related: Haiku is given just the two messages, and it goes into the running turn at once', () =>
    withApp({ env: SMART }, async app => {
      await busy(app)
      const text = 'please write the summary in French zrel'
      await app.send(text)
      // Written to Claude Code at once, for Claude's next step, as an addition to "hold on".
      await app.waitLog(e => e.type === 'user' && e.message?.content?.[0]?.text === text)
      let s = await app.waitFor('↪ added to your message “hold on”')
      assert.match(s, /↪ send as its own turn instead \(Tab\)/)
      assert.ok(!s.includes('⏳ in queue'))
      const sent = app.sent()
      assert.deepEqual(sent.map(m => m.text), ['hold on', text])
      assert.match(sent[1]!.note, /while you were working on T1 \("hold on"\), as an addition to it/)
      assert.doesNotMatch(sent[1]!.note, /answer it in its own part/)
      // The classifier: Haiku through Claude Code, no tools, MCP, hooks or session file, in the temp folder.
      const [start] = classified(app)
      const flag = (n: string) => start.args[start.args.indexOf(n) + 1]
      assert.equal(flag('--model'), 'haiku')
      assert.equal(flag('--tools'), '')
      assert.equal(flag('--system-prompt'), SMART_SYSTEM)
      for (const f of ['--strict-mcp-config', '--no-session-persistence', '--safe-mode', '--disable-slash-commands']) assert.ok(start.args.includes(f), f)
      // The system's temp folder, never the session's own (no project CLAUDE.md or settings come along).
      assert.ok(!start.cwd.startsWith(app.dir), start.cwd)
      // Exactly the message Claude is on, what it is doing, and the new one: nothing else of the chat.
      assert.deepEqual(inputs(app), [smartPrompt(['hold on'], text, 'Bash · sleep 100')])
      app.release('slow')
      s = await app.waitFor(`Also got: ${text}`)
      // Counts only in the log, never the classifier's text.
      const log = app.read('home/.clued/sent.log')
      assert.match(log, /smart \{"session":"s1","classified":1,"related":1,"unrelated":0,"unsure":0,"timeouts":0,"errors":0,"fast":0,"tab":0\}/)
      assert.match(log, /added \{"session":"s1","how":"haiku"\}/)
      assert.ok(!log.includes('<A>'))
    }))

  test('unrelated, unsure, or Haiku failing: it waits in queue for a turn of its own', () =>
    withApp({ env: SMART }, async app => {
      await busy(app)
      for (const m of ['what is the weather like in Paris today', 'tell me something zunsure about the moon', 'one more request zcrash for the classifier']) await app.send(m)
      await waitInputs(app, 3)
      await sleep(300)
      let s = await app.waitFor(s => s.split('⏳ in queue').length === 4)
      assert.deepEqual(app.sent().map(m => m.text), ['hold on'])
      assert.match(s, /↪ add to current \(Tab\)/)
      assert.match(rowOf(s, '⏳ what is the weather'), /in queue│/)
      app.release('slow')
      s = await app.waitFor('Echo: what is the weather like in Paris today')
      assert.ok(!s.includes('Also got:'))
      assert.match(app.read('home/.clued/sent.log'), /"unrelated":1,"unsure":1,"timeouts":0,"errors":1/)
    }))

  test('no answer within 3 s: queued as before, and a late answer changes nothing', () =>
    withApp({ env: SMART }, async app => {
      await busy(app)
      await app.send('tell me later zslow about the history of Rome')
      await waitInputs(app, 1)
      await app.waitFor('⏳ in queue')
      await sleep(3500)
      assert.deepEqual(app.sent().map(m => m.text), ['hold on'])
      assert.match(app.screen(), /⏳ in queue/)
      await app.waitFor(() => /"timeouts":1/.test(app.read('home/.clued/sent.log')))
      app.release('slow')
      await app.waitFor('Echo: tell me later zslow about the history of Rome')
    }))

  test('obvious from its first words: added without asking Haiku; /queue smart off asks nothing', () =>
    withApp({ env: SMART }, async app => {
      await busy(app)
      await app.send('actually make the summary much shorter please')
      await app.waitFor('↪ added to your message “hold on”')
      assert.equal(inputs(app).length, 0)
      assert.match(app.read('home/.clued/sent.log'), /added \{"session":"s1","how":"fast"\}/)
      app.type('/queue smart off')
      app.keys('Enter')
      await app.waitFor('Smart queue off')
      assert.match(app.read('home/.clued/panel.json'), /"smartQueue":false/)
      await app.send('also add the table of contents zrel')
      await app.waitFor('⏳ in queue')
      await sleep(300)
      assert.equal(inputs(app).length, 0)
      app.type('/queue smart maybe')
      app.keys('Enter')
      await app.waitFor('Usage: /queue smart on | off')
      app.type('/queue smart on')
      app.keys('Enter')
      await app.waitFor('Smart queue on')
      assert.match(app.screen(), /1 told by their first words/)
    }))

  test('Tab adds a queued message to the work; Tab again sends it as its own turn instead', () =>
    withApp({ env: SMART }, async app => {
      await busy(app)
      const text = 'what is the weather like in Paris today'
      await app.send(text)
      await waitInputs(app, 1)
      await sleep(300)
      await app.waitFor('↪ add to current (Tab)')
      app.keys('Tab')
      await app.waitLog(e => e.type === 'user' && e.message?.content?.[0]?.text === text)
      let s = await app.waitFor('↪ added to your message “hold on”')
      assert.ok(!s.includes('⏳ in queue'))
      assert.match(app.read('home/.clued/sent.log'), /added \{"session":"s1","how":"tab"\}/)
      // Not taken in yet: Tab takes it out again, Claude Code drops it, and it waits for its own turn.
      app.keys('Tab')
      const cancel = await app.waitLog(e => e.type === 'control_request' && e.request?.subtype === 'cancel_async_message')
      assert.equal(cancel.request.message_uuid, app.claudeLog().filter(e => e.type === 'user').at(-1).uuid)
      s = await app.waitFor('It waits in queue for a turn of its own.')
      await app.waitFor('⏳ in queue')
      assert.ok(!app.screen().includes('↪ added to your message'))
      app.release('slow')
      s = await app.waitFor(`Echo: ${text}`)
      assert.ok(!s.includes(`Also got: ${text}`))
    }))

  test('↪ send as its own turn instead, clicked on a message Haiku added', () =>
    withApp({ env: SMART }, async app => {
      await busy(app)
      const text = 'please write the summary in French zrel'
      await app.send(text)
      await app.waitFor('↪ send as its own turn instead')
      await app.click('↪ send as its own turn instead', { area: 'chat' })
      await app.waitFor('It waits in queue for a turn of its own.')
      await app.waitFor('⏳ in queue')
      // In queue it stays: the classifier isn't asked again.
      await sleep(300)
      assert.equal(inputs(app).length, 1)
      app.release('slow')
      await app.waitFor(`Echo: ${text}`)
      assert.deepEqual(app.sent().filter(m => m.text === text).length, 2)
    }))

  test('with the hold: it says where it goes while it can be taken back, and Tab keeps it for its own turn', () =>
    withApp({ env: { ...SMART, CLUED_HOLD_MS: '' } }, async app => {
      app.type('/hold 0')
      app.keys('Enter')
      await app.waitFor('Messages go at once.')
      await busy(app)
      app.type('/hold 3')
      app.keys('Enter')
      await app.waitFor('Messages wait 3 s')
      await app.send('please write the summary in French zrel')
      await app.waitFor('◌ adds to “hold on”')
      await app.waitFor('↪ send as its own turn instead (Tab)')
      app.keys('Tab')
      await app.waitFor('↪ add to current (Tab)')
      await sleep(3300)
      assert.deepEqual(app.sent().map(m => m.text), ['hold on'])
      assert.match(app.screen(), /⏳ in queue/)
      // Tab again: into the work at once.
      app.keys('Tab')
      await app.waitFor('↪ added to your message “hold on”')
      assert.deepEqual(app.sent().map(m => m.text), ['hold on', 'please write the summary in French zrel'])
    }))
})
