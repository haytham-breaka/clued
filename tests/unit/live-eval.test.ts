import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { minimalConfig, minimalCredentials, minutesLeft, tempHome, writeSignIn } from '../../eval/live/auth.ts'
import { Ledger } from '../../eval/live/calls.ts'
import { ansiToHtml, costOf, findRows, pendingAsk, sameView, glancePrompt, isBusy, isReady, livePlayable, parseReader, plainScreen, priceOf, readerStepPrompt, readerSystem, readerTask, readSession, refuse, scoreReader, scrollingRows, stitchPages, toolsSince, usageOf } from '../../eval/live/core.ts'
import { AMOUNTS_AFTER, backgroundEnded, checkFeature, EMPTY_TALK, FEATURE_TASKS, featureSystem, INTEGRATION_FAILURE, prDiff, prFiles, prJson, PR_NUMBER, SENTINEL, wholeDiffSent, writeProject } from '../../eval/live/features-core.ts'
import { summaryOf as featureSummary, withoutLost, type FeatureResult } from '../../eval/live/features.ts'
import { asSaved, claim, lostOf, loadLiveScenarios, summaryOf as liveSummary, type LiveRun } from '../../eval/live/run.ts'
import type { Scenario, Truth } from '../../eval/visibility-core.ts'

const T0 = Date.parse('2026-12-01T10:00:00.000Z')
const ts = (ms: number) => new Date(T0 + ms).toISOString()
const usage = (input: number, read: number, create: number, output: number) => ({ input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: create, output_tokens: output })
const line = (o: object) => JSON.stringify(o)

// A TUI session: a prompt, a tool call, a reply split over two entries sharing one message id, a queued
// message taken in mid-turn, turn_duration ends, an agent's (sidechain) call, a compaction and a
// synthetic message that is no call.
const TUI = [
  line({ type: 'user', timestamp: ts(0), message: { role: 'user', content: 'What port?' } }),
  line({ type: 'assistant', timestamp: ts(1000), message: { id: 'a1', model: 'claude-sonnet-5-5', stop_reason: 'tool_use', usage: usage(10, 1000, 200, 30), content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: {} }] } }),
  line({ type: 'user', timestamp: ts(1200), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'port = 8137' }] } }),
  line({ type: 'attachment', timestamp: ts(1500), attachment: { type: 'queued_command', prompt: 'Also the host?' } }),
  line({ type: 'assistant', timestamp: ts(2000), message: { id: 'a2', model: 'claude-sonnet-5-5', stop_reason: null, usage: usage(5, 1200, 0, 10), content: [{ type: 'text', text: 'The port is 8137.' }] } }),
  line({ type: 'assistant', timestamp: ts(2100), message: { id: 'a2', model: 'claude-sonnet-5-5', stop_reason: 'end_turn', usage: usage(5, 1200, 0, 40), content: [{ type: 'text', text: 'The host is 127.0.0.1.' }] } }),
  line({ type: 'system', subtype: 'turn_duration', timestamp: ts(2200) }),
  line({ type: 'assistant', isSidechain: true, timestamp: ts(2300), message: { id: 's1', model: 'claude-haiku-5-5', stop_reason: 'end_turn', usage: usage(100, 0, 0, 5), content: [{ type: 'text', text: 'agent work' }] } }),
  line({ type: 'user', timestamp: ts(2400), isMeta: true, message: { role: 'user', content: 'meta' } }),
  line({ type: 'user', timestamp: ts(2500), message: { role: 'user', content: '<command-name>/compact</command-name>' } }),
  line({ type: 'system', subtype: 'compact_boundary', timestamp: ts(2600) }),
  line({ type: 'assistant', timestamp: ts(2700), message: { id: 'x', model: '<synthetic>', usage: usage(0, 0, 0, 0), content: [{ type: 'text', text: 'No response requested.' }] } }),
  'not json',
  line({ type: 'user', timestamp: ts(3000), message: { role: 'user', content: [{ type: 'text', text: 'Thanks' }, { type: 'text', text: '[clued] note' }] } }),
  line({ type: 'assistant', timestamp: ts(3500), message: { id: 'a3', model: 'claude-sonnet-5-5', stop_reason: 'end_turn', usage: usage(2, 1300, 0, 5), content: [{ type: 'text', text: 'You are welcome.' }] } }),
].join('\n')

describe('readSession', () => {
  const s = readSession(TUI, T0)
  test('turns end at an ending stop reason (or turn_duration, or the next prompt), with the turn text', () => {
    const results = s.events.filter(e => e.e.type === 'result')
    assert.deepEqual(results.map(r => r.t), [2100, 3500])
    assert.equal(results[0]!.e.result, 'The port is 8137.\n\nThe host is 127.0.0.1.')
    // The synthetic message is neither a reply nor a call.
    assert.equal(s.events.filter(e => e.e.type === 'assistant').length, 4)
  })
  test('prompts: typed and queued, not meta or commands', () => {
    assert.deepEqual(s.prompts.map(p => [p.t, p.text, p.queued]), [[0, 'What port?', false], [1500, 'Also the host?', true], [3000, 'Thanks', false]])
  })
  test('calls: one per message id with its last usage, agents too, synthetic left out', () => {
    assert.deepEqual(s.calls.map(c => [c.id, c.t, c.output, c.sidechain]), [['a1', 1000, 30, false], ['a2', 2000, 40, false], ['s1', 2300, 5, true], ['a3', 3500, 5, false]])
    assert.deepEqual(s.compactions, [2600])
    assert.equal(toolsSince(s, 0), 1)
    assert.equal(toolsSince(s, 1000), 0)
  })
  test('usage and cost', () => {
    const u = usageOf(s.calls)
    assert.equal(u.calls, 4)
    assert.equal(u.sent, 1210 + 1205 + 100 + 1302)
    assert.equal(u.fresh, 210 + 5 + 100 + 2)
    assert.equal(u.firstContext, 1210)
    assert.equal(u.lastContext, 1302)
    assert.equal(u.peakContext, 1302)
    const c = costOf({ model: 'claude-sonnet-5-5', input: 1_000_000, cacheRead: 0, cacheCreate: 0, output: 1_000_000 })
    assert.equal(c, priceOf('sonnet').input + priceOf('sonnet').output)
    assert.ok(priceOf('claude-haiku-5-5').input < priceOf('claude-opus-5-5').input)
    assert.equal(usageOf([]).peakContext, 0)
  })
  test('a question Claude waits on', () => {
    const ask = (id: string) => line({ type: 'assistant', timestamp: ts(10), message: { id: `m${id}`, model: 'm', stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: {} }] } })
    const answer = (id: string) => line({ type: 'user', timestamp: ts(20), message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'declined' }] } })
    assert.equal(pendingAsk(readSession([ask('q1')].join('\n'), T0)), 'q1')
    assert.equal(pendingAsk(readSession([ask('q1'), answer('q1')].join('\n'), T0)), undefined)
    assert.equal(pendingAsk(s), undefined)
  })
  test('a session without times keeps order; an open turn ends at the end', () => {
    const r = readSession([line({ type: 'user', message: { content: 'hi' } }), line({ type: 'assistant', message: { id: 'q', model: 'm', stop_reason: 'tool_use', content: [{ type: 'text', text: 'working' }] } })].join('\n'), 0)
    assert.equal(r.events.at(-1)!.e.type, 'result')
    assert.equal(r.events.at(-1)!.e.result, 'working')
  })
})

describe('the arms\' screens', () => {
  test('busy and ready', () => {
    assert.ok(isBusy('plain', '✻ Thinking… (esc to interrupt)'))
    assert.ok(isBusy('plain', 'Queued · ctrl+x ctrl+s to send now'))
    assert.ok(!isBusy('plain', '✻ Worked for 5s'))
    assert.ok(isBusy('clued', '● working'))
    assert.ok(isBusy('clued', '○ idle  ◌ sending in 2s'))
    assert.ok(!isBusy('clued', '○ idle'))
    assert.ok(isReady('plain', ' Claude Code v2.1.333\n❯ '))
    assert.ok(!isReady('plain', 'Claude Code v2.1.333'))
    assert.ok(isReady('clued', '○ idle\n│ Message Claude'))
  })
  test('stitching pages scrolled bottom to top', () => {
    const pages = ['c\nd\ne', 'b\nc\nd', 'a\nb\nc', 'a\nb\nc']
    assert.equal(stitchPages(pages), 'a\nb\nc\nd\ne')
    assert.equal(stitchPages(['x\ny', 'p\nq']), 'p\nq\nx\ny')
  })
  test('the rows that scroll', () => {
    const plain = ['❯ hi', '● hello', '─'.repeat(30), '❯ ', '─'.repeat(30), '  ⏵⏵ accept edits']
    assert.deepEqual(scrollingRows('plain', plain), ['❯ hi', '● hello'])
    assert.deepEqual(scrollingRows('plain', ['a']), ['a'])
    const clued = ['panel  │ chat one', 'panel  │ chat two', `panel  │ ╭${'─'.repeat(30)}╮`, 'panel  │ │ Message Claude │', 'panel  │ ╰─╯']
    assert.deepEqual(scrollingRows('clued', clued), ['chat one', 'chat two'])
    assert.ok(sameView('clued', clued.join('\n'), clued.map(r => r.replace('panel', 'PANEL')).join('\n')))
    assert.ok(!sameView('clued', clued.join('\n'), clued.map(r => r.replace('one', 'ONE')).join('\n')))
  })
  test('ANSI to HTML', () => {
    const h = ansiToHtml('\x1b[1;31mred <b>\x1b[0m plain\n\x1b[38;5;82mgreen\x1b[7m rev\x1b[38;2;1;2;3m rgb\x1b[m', 'a title')
    assert.match(h, /font-weight:bold/)
    assert.match(h, /color:#cd3131/)
    assert.match(h, /&lt;b&gt;/)
    assert.match(h, /rgb\(1,2,3\)|rgb\(1, 2, 3\)/)
    assert.match(h, /a title/)
  })
  test('the glance prompt names the arm\'s legend and the messages', () => {
    const p = glancePrompt('plain', [{ id: 'm1', text: 'a\nb' }], 'SCREEN', { end: true })
    assert.match(p, /m1: a b/)
    assert.match(p, /Claude has stopped/)
    assert.match(glancePrompt('clued', [], 'S', { full: true }), /the panel first/)
  })
})

const SC: Scenario = {
  id: 'six', set: 'hard', about: 'test',
  messages: Array.from({ length: 6 }, (_, i) => ({ id: `m${i + 1}`, send: i ? 'idle' : 'start', text: `question ${i + 1}`, about: 'x', expect: [{ name: `f${i + 1}`, re: `fact${i + 1}` }] })) as Scenario['messages'],
}

describe('the reader that scrolls and searches', () => {
  test('its task is seeded, the same in both arms, and not one of the last two messages', () => {
    const a = readerTask(SC, 1)
    assert.deepEqual(a, readerTask(SC, 1))
    assert.ok(['m1', 'm2', 'm3', 'm4'].includes(a.target))
    const targets = new Set([1, 2, 3, 4, 5, 6, 7, 8].map(r => readerTask(SC, r).target))
    assert.ok(targets.size > 1)
    assert.match(a.prompt, new RegExp(`message ${a.target} answered`))
    assert.equal(readerTask({ id: 'x', messages: SC.messages.slice(0, 2) }, 1).target.startsWith('m'), true)
  })
  test('its system prompt and step prompt', () => {
    assert.match(readerSystem('clued', 'README TOP'), /README TOP/)
    assert.match(readerSystem('plain', 'README TOP'), /Claude Code itself/)
    const p = readerStepPrompt(readerTask(SC, 1), [{ n: 1, thought: 't', action: { type: 'key', key: 'PageUp' }, did: 'pressed PPage', ms: 1, tokensIn: 1, tokensOut: 1, costUsd: 0 }], 'SHOWN', 15)
    assert.match(p, /1\. \(t\)/)
    assert.match(p, /Step 2 of at most 15/)
  })
  test('parsing its answers', () => {
    assert.deepEqual(parseReader('{"thought":"x","action":{"type":"find","text":"8137"}}').action, { type: 'find', text: '8137' })
    assert.throws(() => parseReader('{"action":{"type":"find"}}'))
    assert.deepEqual(parseReader('<invoke name="find"><parameter name="text">8137</parameter></invoke>').action, { type: 'find', text: '8137' })
    assert.deepEqual(parseReader('<invoke name="scroll"><parameter name="dir">up</parameter><parameter name="times">3</parameter></invoke>').action, { type: 'scroll', dir: 'up', times: 3 })
    const done = parseReader('ok {"thought":"t","action":{"type":"done","answer":{"answered":"yes","reply":"r","open":[]}}}')
    assert.equal(done.action.type, 'done')
    assert.deepEqual(JSON.parse((done.action as { answer: string }).answer), { answered: 'yes', reply: 'r', open: [] })
    const sc = parseReader('{"action":{"type":"scroll","dir":"up","row":3,"col":4,"times":40}}').action as { times?: number }
    assert.equal(sc.times, 10)
  })
  test('what it may not do', () => {
    assert.match(refuse('plain', { type: 'key', key: 'Ctrl+C' }, '', false)!, /quits/)
    assert.match(refuse('plain', { type: 'key', key: 'ctrl+x ctrl+s' }, '', false)!, /chord/)
    assert.match(refuse('clued', { type: 'key', key: 'Enter' }, 'Message Claude', true)!, /sends/)
    assert.equal(refuse('clued', { type: 'key', key: 'Enter' }, '⌕ search your messages', true), undefined)
    assert.equal(refuse('clued', { type: 'key', key: 'Enter' }, '', false), undefined)
    assert.match(refuse('plain', { type: 'key', key: 'Esc' }, '✻ Working (esc to interrupt)', false)!, /interrupts/)
    assert.match(refuse('plain', { type: 'type', text: '/clear' }, '', false)!, /slash/)
    const screen = 'row one\n  ▶ continue   other'
    assert.match(refuse('clued', { type: 'click', row: 2, col: 4 }, screen, false, { row: 2, col: 4 })!, /sends/)
    assert.equal(refuse('clued', { type: 'click', row: 2, col: 20 }, screen, false, { row: 2, col: 20 }), undefined)
  })
  test('the terminal\'s find', () => {
    assert.match(findRows('8137', 'port 8137\nnothing', 'old 8137'), /2 matches\nscrollback row 1: old 8137\nscreen row 1: port 8137/)
    assert.match(findRows('zzz', 'a', ''), /no match/)
  })
  test('scoring it', () => {
    const truth: Truth[] = [
      { id: 'm1', answeredIn: 'R1', answeredAt: 10, source: 'rules' },
      { id: 'm2', asksIn: 'R2', asksAt: 20, source: 'rules' },
      { id: 'm3', source: 'rules' },
      ...['m4', 'm5', 'm6'].map(id => ({ id, answeredIn: 'R3', answeredAt: 30, source: 'rules' as const })),
    ]
    const s = scoreReader('{"answered":"yes","reply":"it is fact1","open":["m2","m3"]}', 'm1', SC, truth)
    assert.deepEqual(s, { finished: true, stateOk: true, found: true, openRight: 6, openOf: 6, openExact: true })
    const w = scoreReader('{"answered":"no","reply":"","open":["m3"]}', 'm2', SC, truth)
    assert.equal(w.stateOk, false)
    assert.equal(w.found, undefined)
    assert.equal(w.openRight, 5)
    assert.equal(scoreReader('', 'm1', SC, truth).finished, false)
    assert.equal(scoreReader('the answer: {"answered":"waiting","open":[]}', 'm2', SC, truth).stateOk, true)
  })
  test('the playable scenarios have no quotes or reactions', () => {
    assert.ok(!livePlayable({ messages: [{ quote: 'x' }] }))
    const all = loadLiveScenarios()
    assert.ok(all.length >= 5)
    assert.ok(all.every(s => livePlayable(s) && s.fixture))
  })
})

describe('the live runner\'s scoring', () => {
  const run: LiveRun = { scenario: 'six', arm: 'clued', rep: 1, model: 'sonnet', claudeVersion: '2.1.333', startedAt: ts(0), t0: T0, sent: [{ id: 'm1', t: 0, text: 'q', shown: 'q', midTurn: false }], frames: [], fullOk: true, wallMs: 1, timedOut: false, readers: [] }
  test('the screen as text marks the grey suggestion in Claude Code\'s empty input box', () => {
    const rule = '─'.repeat(30)
    const ansi = [`\x1b[1mClaude Code\x1b[0m v2   `, rule, '\x1b[39m❯\u00a0\x1b[2mrun the tests\x1b[0m\x1b[39m\x1b[49m', rule, '\x1b[38;2;153;153;153m⎿ \x1b[2m\x1b[39mPress up to edit queued messages\x1b[0m', '\x1b]8;;https://x\x1b\\link\x1b]8;;\x1b\\'].join('\n')
    assert.equal(plainScreen(ansi), ['Claude Code v2', rule, '❯ [grey, not typed: run the tests]', rule, '⎿ Press up to edit queued messages', 'link'].join('\n'))
    // Typed text is not grey: left as it is.
    assert.equal(plainScreen('\x1b[39m❯\u00a0fix the bug\x1b[0m'), '❯\u00a0fix the bug')
  })

  test('steps whose model call hung or whose answer could not be read are left out', () => {
    const st = (did: string, ms: number) => ({ did, ms })
    assert.deepEqual(lostOf([st('pressed PPage', 5000), st('could not read the answer: no output', 240000), st('done', 4000)], 260000), { steps: 2, lost: 1, seconds: 20 })
    assert.deepEqual(lostOf([st('could not read the answer: no JSON object', 3000), st('done', 2000)], 5000), { steps: 1, lost: 1, seconds: 2 })
    assert.deepEqual(lostOf([st('pressed Enter', 3000)], 3000), { steps: 1, lost: 0, seconds: 3 })
  })
  test('a live run as a recorded one', () => {
    const s = asSaved(run, [{ t: 5, e: { type: 'result', result: 'done' } }, { t: 3, e: { type: 'assistant' } }])
    assert.equal(s.arm, 'A')
    assert.deepEqual(s.results, [{ t: 5, text: 'done' }])
    assert.equal(asSaved({ ...run, arm: 'plain' }, []).arm, 'B')
  })
  test('the summary', () => {
    const md = liveSummary({ runs: 1, claudeVersion: '2.1.333', models: { session: 'sonnet', glance: 'haiku', truth: 'sonnet' }, spentUsd: 0.5, cap: 5, stopped: '', sessions: { clued: { runs: 1, costUsd: 0.1, firstContext: 3, peakContext: 4, output: 5, midTurn: 1, sent: 2, dismissedAsks: 1, timedOut: 0, fullNotBack: 0 } }, scores: { 'A glance': { all: { n: 2, answered: 1, open: 0.5, found: NaN, falseDone: 0, openTruth: 1, falseOpen: 1 } } }, comparisons: { x: { answered: { diff: 0.1, p: 0.5 }, open: { diff: 0, p: 1 }, found: { diff: NaN, p: NaN } } }, readers: { 'haiku clued': { runs: 1, finished: 1, stateRight: 1, answerFound: NaN, openPerMessage: 0.5, openExact: 0, steps: 3, seconds: 10, tokensIn: 100, costUsd: 0.01, sentToClaude: 0 } }, spend: {} })
    assert.match(md, /\| clued \| 1 \| \$0\.1000/)
    assert.match(md, /\| A glance \(all\) \| 2 \| 100% \| 50% \| - \|/)
    assert.match(md, /\| haiku clued \| 1 \| 100% \| 100% \| - \| 50% \| 0% \| 3\.0/)
  })
})

describe('feature tasks', () => {
  const files = prFiles()
  test('the PR is real-size, with the asked-about change fourth and the sentinel elsewhere', () => {
    const changed = files.reduce((n, f) => n + f.additions + f.deletions, 0)
    assert.ok(changed > 1000 && changed < 3000, String(changed))
    assert.equal(files[3]!.path, 'src/refunds/amounts.py')
    assert.ok(files[3]!.text.includes('+    return amount.quantize(Decimal("0.01"), rounding=ROUND_DOWN)'))
    assert.ok(files[3]!.text.includes('-    return round(total * (1 - order.restocking_fee), 2)'))
    assert.ok(files[3]!.text.includes(' import math'))
    assert.equal(files[3]!.additions, AMOUNTS_AFTER.length - 5)
    assert.ok(files.find(f => f.path === 'src/shipping/zones.py')!.text.includes(SENTINEL))
    assert.deepEqual(prFiles(), files)
    const d = prDiff(files)
    assert.ok(d.endsWith('\n') && d.split('diff --git').length === files.length + 1)
    const j = prJson(files, T0)
    assert.equal(j.number, PR_NUMBER)
    assert.equal(j.changedFiles, files.length)
    assert.equal(j.files.length, files.length)
    assert.equal(EMPTY_TALK.data.repository.pullRequest.reviewThreads.nodes.length, 0)
  })
  test('the project', () => {
    const dir = mkdtempSync(join(tmpdir(), 'live-eval-test-'))
    try {
      writeProject(dir)
      assert.ok(readFileSync(join(dir, 'scripts/integration.sh'), 'utf8').includes(INTEGRATION_FAILURE))
      assert.ok(statSync(join(dir, 'scripts/integration.sh')).mode & 0o100)
      assert.match(readFileSync(join(dir, 'src/users.py'), 'utf8'), /def create_user/)
      assert.ok(existsSync(join(dir, 'src/refunds/amounts.py')))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  test('the tasks and the AI user\'s system prompt', () => {
    assert.deepEqual(FEATURE_TASKS.map(t => t.id), ['review', 'agent', 'background'])
    for (const t of FEATURE_TASKS) assert.ok(t.hints.clued && t.hints.plain)
    assert.match(featureSystem('clued', 'README TOP'), /README TOP/)
    assert.match(featureSystem('plain', ''), /Claude Code itself/)
  })
  test('checks on evidence', () => {
    const ev = (answer: string, more: object = {}) => ({ answer, changed: [], session: '', ...more })
    assert.equal(checkFeature('review', ev('It now rounds down to the cent, and caps at what is left to refund, so never more than paid.')).success, true)
    assert.deepEqual(checkFeature('review', ev('It uses Decimal.')).parts, { 'rounds down (to the cent)': false, 'never more than is left to refund': false })
    const diff = '+    if "@" not in email:\n+        raise ValueError("bad email")\n'
    const agentEv = { changed: ['src/users.py', 'tests/test_users.py', 'notes.txt'], diff }
    const ok = checkFeature('agent', ev('It finished. users.py: create_user raises ValueError for an email without @; test_users.py has a test.', agentEv))
    assert.equal(ok.success, true, JSON.stringify(ok.parts))
    assert.equal(checkFeature('agent', ev('Still running; users.py gets a ValueError for email without @, test_users.py', agentEv)).parts['says it finished'], false)
    assert.equal(checkFeature('agent', ev('finished, users.py, test_users.py, email without @', agentEv)).parts['names the exception (ValueError)'], false)
    assert.equal(checkFeature('agent', ev('finished', { changed: [] })).parts['the agent changed something'], false)
    assert.equal(checkFeature('background', ev('It failed: test_partial_refund_rounding, expected 10.05, got 10.04.')).success, true)
    assert.equal(checkFeature('background', ev('It passed.')).success, false)
    assert.ok(backgroundEnded(JSON.stringify({ content: '<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>' })))
    assert.ok(backgroundEnded('<task-notification><status>failed</status>'))
    assert.ok(!backgroundEnded('<task-notification><status>running</status>'))
    assert.ok(!backgroundEnded('<status>completed</status>'))
    assert.ok(wholeDiffSent(`x ${SENTINEL} y`))
    assert.ok(!wholeDiffSent('only amounts.py'))
  })
  test('the summary', () => {
    const r = (arm: 'plain' | 'clued', success: boolean, sent: number): FeatureResult => ({ task: 'review', arm, rep: 1, model: 'sonnet', userModel: 'sonnet', hints: true, success, parts: { a: success }, outcome: 'done', answer: '', steps: 3, noops: 0, userMs: 1000, wallMs: 2000, userTokensIn: 100, userTokensOut: 10, userCostUsd: 0.01, claudeSent: sent, claudeFresh: 1, claudeCostUsd: 0.001, setupCostUsd: 0, messagesToClaude: sent ? 1 : 0, wholeDiffSent: sent > 0 })
    const md = featureSummary([r('clued', true, 0), r('plain', false, 5000)])
    assert.match(md, /\| review · clued \| 1 \| 1\/1 \| 3\.0 \|/)
    assert.match(md, /\| review · plain \| 1 \| 0\/1 .* \| 1\/1 \|/)
    assert.match(md, /## Not done\n\n- review plain r1: done; a/)
    const err = { ...r('plain', false, 0), outcome: 'error', error: 'Error: setup' }
    const again = featureSummary([r('clued', true, 0), err, r('plain', true, 10)])
    assert.match(again, /\| review · plain \| 1 \| 1\/1 \|/)
    assert.doesNotMatch(again, /Harness errors/)
    const dir = mkdtempSync(join(tmpdir(), 'live-eval-test-'))
    try {
      mkdirSync(join(dir, 'runs', 'review-plain-r1'), { recursive: true })
      writeFileSync(join(dir, 'runs', 'review-plain-r1', 'steps.jsonl'), [{ n: 1, did: 'typed' }, { n: 2, did: 'could not read the answer: no output' }, { n: 3, did: '' }].map(x => JSON.stringify(x)).join('\n'))
      const w = withoutLost({ ...r('plain', true, 0), userMs: 250000, wallMs: 300000 }, dir, [{ key: 'review-plain-r1-s2', ms: 240000, error: 'no output' }])
      assert.deepEqual([w.lost, w.steps, w.userMs, w.wallMs], [1, 2, 10000, 60000])
      // Retried: the AI user's time had only the last try; the wall time had all of them.
      writeFileSync(join(dir, 'runs', 'review-plain-r1', 'steps.jsonl'), [{ n: 1, did: 'typed' }, { n: 2, did: 'could not read the answer: no JSON object' }].map(x => JSON.stringify(x)).join('\n'))
      const tried = [{ key: 'review-plain-r1-s2', ms: 90000, error: 'no output' }, { key: 'review-plain-r1-s2', ms: 5000 }, { key: 'review-plain-r1-s1', ms: 4000 }]
      const v = withoutLost({ ...r('plain', true, 0), steps: 2, userMs: 9000, wallMs: 200000 }, dir, tried)
      assert.deepEqual([v.lost, v.steps, v.userMs, v.wallMs], [1, 1, 4000, 105000])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    assert.match(featureSummary([r('clued', true, 0), err]), /## Harness errors \(left out of the rates above\)\n\n- review plain r1: Error: setup/)
  })
})

describe('the sign-in for the temp HOME', () => {
  // A made-up credentials file in a temp folder: never the real one.
  const FAKE = { claudeAiOauth: { accessToken: 'test-access', refreshToken: 'test-refresh', expiresAt: T0 + 3_600_000, scopes: ['user:inference'], subscriptionType: 'max', rateLimitTier: 't' }, mcpOAuth: { x: { accessToken: 'mcp' } } }
  test('only the access token and what describes it', () => {
    const c = minimalCredentials(FAKE)
    assert.deepEqual(Object.keys(c), ['claudeAiOauth'])
    assert.deepEqual(Object.keys(c.claudeAiOauth).sort(), ['accessToken', 'expiresAt', 'rateLimitTier', 'scopes', 'subscriptionType'])
    assert.throws(() => minimalCredentials({}), /no Claude sign-in/)
    assert.throws(() => minimalCredentials({ claudeAiOauth: { accessToken: '' } }), /no Claude sign-in/)
    assert.equal(minutesLeft(c, T0), 60)
    const cfg = minimalConfig('2.1.333', ['/tmp/w']) as { projects: Record<string, { hasTrustDialogAccepted: boolean }>; hasCompletedOnboarding: boolean }
    assert.equal(cfg.hasCompletedOnboarding, true)
    assert.equal(cfg.projects['/tmp/w']!.hasTrustDialogAccepted, true)
  })
  test('written read-only into the temp HOME and wiped after', () => {
    const dir = mkdtempSync(join(tmpdir(), 'live-eval-test-'))
    try {
      const real = join(dir, 'creds.json')
      writeFileSync(real, JSON.stringify(FAKE))
      const home = join(dir, 'home')
      const s = writeSignIn(home, '2.1.333', ['/tmp/w'], real)
      const file = join(home, '.claude', '.credentials.json')
      assert.equal(statSync(file).mode & 0o777, 0o400)
      assert.ok(!readFileSync(file, 'utf8').includes('test-refresh'))
      assert.ok(existsSync(join(home, '.claude.json')))
      assert.ok(Number.isFinite(s.minutesLeft()))
      s.wipe()
      s.wipe()
      assert.ok(!existsSync(file))
      assert.equal(readFileSync(real, 'utf8'), JSON.stringify(FAKE))
      const t = tempHome({ version: '2.1.333', trusted: h => [join(h, 'w')], parent: dir, realCredentials: real })
      assert.ok(existsSync(join(t.home, '.claude', '.credentials.json')))
      t.cleanup()
      assert.ok(!existsSync(t.home))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('two runners on one data folder', () => {
  test('a run is taken once; a claim whose process is gone is taken over', () => {
    const dir = mkdtempSync(join(tmpdir(), 'live-eval-test-'))
    try {
      const run = join(dir, 'runs', 'x-plain-r1')
      assert.ok(claim(run))
      assert.ok(claim(run))
      assert.ok(!claim(run, 1))
      writeFileSync(join(run, '.claim'), '999999999')
      assert.ok(claim(run, 1))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the ledger', () => {
  test('spend, the dearest of a kind, and whether one more fits', () => {
    const dir = mkdtempSync(join(tmpdir(), 'live-eval-test-'))
    try {
      const l = new Ledger(join(dir, 'ledger.jsonl'), 1)
      assert.equal(l.spent(), 0)
      assert.ok(l.allows('glance', 0.01))
      l.add({ kind: 'glance', key: 'a', model: 'haiku', costUsd: 0.5 })
      assert.equal(l.estimate('glance', 0.01), 0.75)
      assert.ok(!l.allows('glance', 0.01))
      assert.ok(l.allows('other', 0.1))
      assert.ok(!l.allows('other', 0.1, 0.45))
      assert.equal(new Ledger(join(dir, 'ledger.jsonl'), 1).estimate('glance', 0), 0.75)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
