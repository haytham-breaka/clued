// An agent that stopped its turn with background work of its own still running (a CI watch, a merge
// script, an eval run, a Monitor) is waiting, not done: Claude Code's notices of it, the state it is
// in through waiting → waiting → finished and waiting → a message → finished, how the panel, its view
// and a request's view draw it, and what is said of it. All notices here are synthetic, in the shape
// Claude Code 2.1.33x writes them.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { keyOf } from '../../hooks/model.ts'
import { agentLines, requestLines } from '../../app/chat.ts'
import type { ChatCtx } from '../../app/chat.ts'
import type { MessageRef } from '../../app/inbox.ts'
import { panelLines, PANEL_NARROW, PANEL_WIDE, workersOf } from '../../app/panel.ts'
import type { Agent, PanelCtx } from '../../app/panel.ts'
import { agentEndsIn, isWaitingNotice } from '../../app/session.ts'
import type { AgentEnd, Turn } from '../../app/session.ts'
import { canRerun, newShells, onShellCall, onShellResult, onShellTask, shellsFromTurns } from '../../app/shells.ts'
import type { Shell } from '../../app/shells.ts'
import { agentsFromTurns, busyFor, endRun, firstTask, isQuiet, isWaiting, QUIET_MS, resume, sendTask, stateWord, stateWords, wait } from '../../app/tasks.ts'
import { cells } from '../../app/text.ts'
import type { Line } from '../../app/text.ts'

const NOW = 1_700_000_000_000
const noop = () => {}
const plain = (l: Line) => l.map(s => s.text).join('')

/** Claude Code's notice of an agent's stop: waiting on its own background work, or finished. */
const notice = (taskId: string, words: string, isWaiting: boolean, extra = '') =>
  `<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>tu-${taskId}</tool-use-id>\n<output-file>/tmp/x/${taskId}.output</output-file>\n<status>completed</status>\n` +
  `<summary>Agent "Land the PR" ${isWaiting ? 'is waiting on its own background work' : 'finished'}</summary>\n` +
  `<note>${isWaiting ? 'This agent stopped with background work of its own still running. It may resume on its own when that work completes or reports, and the same task-id notifies again if it does; the result below may be interim.' : 'A task-notification fires each time this agent stops with no live background children of its own.'}</note>\n` +
  `<result>${words}</result>${extra}\n<usage><subagent_tokens>10</subagent_tokens><tool_uses>2</tool_uses><duration_ms>900</duration_ms></usage>\n</task-notification>`

function agent(extra: Partial<Agent> = {}): Agent {
  return {
    id: 'a1', name: 'Land the PR', type: 'general-purpose', isBackground: true, for: ['k1'], startedAt: NOW, state: 'running', steps: 2, last: 'Bash',
    prompt: 'Land it.', log: [], tasks: [firstTask({ description: 'Land the PR', prompt: 'Land it.' }, NOW, ['k1'], 'a1')], taskId: 'ag-1', person: 'Maya', ...extra,
  }
}

describe('the notices', () => {
  test('waiting: its summary or its note says so; its own words are the result', () => {
    const [w] = agentEndsIn(notice('ag-1', "I'll wait for CI to finish.", true), 5, 2)
    assert.deepEqual(w, { taskId: 'ag-1', toolUseId: 'tu-ag-1', status: 'completed', summary: 'Agent "Land the PR" is waiting on its own background work', at: 5, after: 2, isWaiting: true, result: "I'll wait for CI to finish." })
    const [f] = agentEndsIn(notice('ag-1', 'Merged PR 9.', false), 6, 0)
    assert.equal(f!.isWaiting, undefined)
    assert.equal(f!.result, 'Merged PR 9.')
    assert.equal(f!.summary, 'Agent "Land the PR" finished')
    // Either sign alone is enough; a name with quotes in it still reads.
    assert.equal(isWaitingNotice('Agent "say "hi"" is waiting on its own background work'), true)
    assert.equal(isWaitingNotice('', 'This agent stopped with background work of its own still running.'), true)
    assert.equal(isWaitingNotice('Agent "x" finished', 'A task-notification fires each time this agent stops'), false)
    assert.equal(isWaitingNotice(), false)
    // A failed or stopped one is not waiting, whatever it says.
    const failed = notice('ag-1', 'x', true).replace('<status>completed</status>', '<status>failed</status>')
    assert.equal(agentEndsIn(failed, 0, 0)[0]!.isWaiting, undefined)
  })
  test("a Monitor's event has no status: 'event', no end; its end has one", () => {
    const ev = agentEndsIn('<task-notification>\n<task-id>bm1</task-id>\n<summary>Monitor event: "CI"</summary>\n<event>checks pass</event>\n</task-notification>', 1, 0)
    assert.equal(ev[0]!.status, 'event')
    const endText = '<task-notification>\n<task-id>bm1</task-id>\n<tool-use-id>tm-1</tool-use-id>\n<status>completed</status>\n<summary>Monitor "CI" stream ended</summary>\n<event>finished</event>\n</task-notification>'
    assert.equal(agentEndsIn(endText, 1, 0)[0]!.status, 'completed')
    // No status and no event: as before, an end.
    assert.equal(agentEndsIn('<task-notification><task-id>z</task-id></task-notification>', 1, 0)[0]!.status, 'completed')
  })
})

describe('the state: waiting is still at work', () => {
  test('waiting → waiting → finished', () => {
    const a = agent()
    wait(a, NOW + 10, "I'll wait for CI to finish.\nIt takes a while.")
    assert.equal(a.state, 'running')
    assert.ok(isWaiting(a))
    assert.deepEqual(a.waiting, { since: NOW + 10, note: "I'll wait for CI to finish." })
    assert.equal(a.tasks[0]!.state, 'running')
    assert.equal(stateWords(a), 'waiting on its background work')
    assert.equal(stateWord(a), 'waiting')
    // Claude Code woke it (its work reported), and it stopped again with more running.
    resume(a, NOW + 20)
    assert.ok(!isWaiting(a))
    assert.equal(stateWords(a), 'running')
    wait(a, NOW + 30, '')
    assert.deepEqual(a.waiting, { since: NOW + 30, note: '' })
    // Its last stop, with nothing of its own left running: done, and no longer waiting.
    endRun(a, 'done', NOW + 40)
    assert.equal(a.state, 'done')
    assert.equal(a.waiting, undefined)
    assert.equal(a.tasks[0]!.state, 'done')
    assert.equal(stateWords(a), 'done')
    assert.equal(stateWord(a), 'done')
  })
  test('waiting → a message from Claude (SendMessage) wakes it: it runs the new task at once → finished', () => {
    const a = agent()
    wait(a, NOW + 10, 'Waiting on the eval run.')
    const t = sendTask(a, { to: 'ag-1', message: 'Report the pass rate.' }, NOW + 20, ['k2'], 'sm-1')
    assert.equal(t.state, 'running', 'not queued: its turn had stopped')
    assert.equal(a.state, 'running')
    assert.ok(!isWaiting(a))
    assert.equal(a.startedAt, NOW + 20)
    endRun(a, 'done', NOW + 30)
    assert.deepEqual(a.tasks.map(x => x.state), ['done', 'done'])
  })
  test('a stop taken for an end, then said to be a wait: it and the tasks that run covered run on', () => {
    const a = agent()
    a.tasks.push({ ...firstTask({ description: 'old' }, NOW, ['k0']), state: 'done', endedAt: NOW - 1 })
    a.tasks.push({ ...firstTask({ description: 'next' }, NOW, ['k3']), state: 'queued' })
    endRun(a, 'done', NOW + 5)
    a.result = 'Waiting on the eval run.'
    wait(a, NOW + 5, 'Waiting on the eval run.')
    assert.equal(a.state, 'running')
    assert.equal(a.endedAt, undefined)
    assert.equal(a.result, undefined, 'its words were interim, not what it hands back')
    assert.deepEqual(a.tasks.map(x => x.state), ['running', 'done', 'queued'])
  })
  test('a waiting agent is never "quiet", and its messages are still being worked on', () => {
    const a = agent({ lastStepAt: NOW })
    const later = NOW + QUIET_MS + 1000
    assert.ok(isQuiet(a, later))
    wait(a, NOW + 1, 'CI')
    assert.ok(!isQuiet(a, later))
    assert.deepEqual([...busyFor([a], [], later, 0)], ['k1'])
  })
})

describe('from the session file', () => {
  const turn = (key: string, extra: Partial<Turn>): Turn => ({ key, text: key, at: NOW, steps: [], live: '', pending: '', isDone: true, isOpen: false, ...extra })
  const call = { tool: { id: 'tu-ag-1', name: 'Agent', input: { description: 'Land the PR', subagent_type: 'general-purpose', prompt: 'Land it.', run_in_background: true } }, result: 'Async agent launched successfully. agentId: ag-1', at: NOW }
  const ends = (...e: [string, boolean, number][]): AgentEnd[] => e.flatMap(([w, isW, at]) => agentEndsIn(notice('ag-1', w, isW), at, 0))
  test('waiting → waiting → finished: done, with its last words', () => {
    const [a] = agentsFromTurns([turn('k1', { steps: [call] }), turn('f1', { agentEnds: ends(['CI first.', true, NOW + 10], ['Then the merge.', true, NOW + 20], ['Merged.', false, NOW + 30]) })])
    assert.equal(a!.state, 'done')
    assert.equal(a!.result, 'Agent "Land the PR" finished')
    assert.equal(a!.endedAt, NOW + 30)
  })
  test('waiting → SendMessage → finished: two tasks, both done', () => {
    const send = { tool: { id: 'sm-1', name: 'SendMessage', input: { to: 'ag-1', message: 'Merge when green.' } }, result: 'sent', at: NOW + 15 }
    const [a] = agentsFromTurns([turn('k1', { steps: [call] }), turn('f1', { agentEnds: ends(['CI first.', true, NOW + 10]) }), turn('k2', { steps: [send] }), turn('f2', { agentEnds: ends(['Merged.', false, NOW + 30]) })])
    assert.equal(a!.state, 'done')
    assert.deepEqual(a!.tasks.map(t => t.state), ['done', 'done'])
  })
  test('still waiting when the file ends: its Claude Code exited, and its work went with it', () => {
    const [a] = agentsFromTurns([turn('k1', { steps: [call] }), turn('f1', { agentEnds: ends(['CI first.', true, NOW + 10]) })])
    assert.equal(a!.state, 'stopped')
    assert.equal(a!.cut, 'exit')
    assert.equal(a!.waiting, undefined)
  })
  test("a Monitor's event in the file is no end of anything", () => {
    const ev: AgentEnd = { taskId: 'ag-1', status: 'event', at: NOW + 5, after: 0 }
    const [a] = agentsFromTurns([turn('k1', { steps: [call] }), turn('f1', { agentEnds: [ev], at: NOW + 50 })])
    // Cut by the file's end, not ended by the event.
    assert.equal(a!.cut, 'exit')
    assert.equal(a!.endedAt, NOW + 50)
  })
})

describe('Monitors are background commands too', () => {
  test('its call lists it at once; its result names its task; an event is no end; its end is', () => {
    const sh = newShells()
    onShellCall(sh, { id: 'tm-1', name: 'Monitor', input: { command: 'until gh pr checks 9; do sleep 30; done', description: 'CI for PR 9', timeout_ms: 1_800_000 } }, NOW, { by: 'a1', for: ['k1'] })
    assert.equal(sh.list.length, 1)
    assert.equal(sh.list[0]!.isMonitor, true)
    onShellResult(sh, 'tm-1', 'Monitor started (task bm1, expires in 30m unless the source ends first). You will be notified on each event.', false, undefined, NOW + 1)
    assert.equal(sh.list[0]!.taskId, 'bm1')
    onShellTask(sh, { phase: 'done', taskId: 'bm1', status: 'event', text: 'Monitor event: "CI for PR 9"' }, NOW + 2, { for: [] })
    assert.equal(sh.list[0]!.state, 'running')
    assert.equal(sh.list[0]!.note, undefined)
    onShellTask(sh, { phase: 'done', taskId: 'bm1', toolUseId: 'tm-1', status: 'failed', text: 'Monitor "CI for PR 9" script failed (exit 1)' }, NOW + 3, { for: [] })
    assert.equal(sh.list[0]!.state, 'failed')
    assert.equal(canRerun(sh.list[0]!), false, 'a watch is not run again as a command')
    // Its structured result names it too; one that failed to start, or names no task, is no command.
    onShellCall(sh, { id: 'tm-2', name: 'Monitor', input: { command: 'tail -f x' } }, NOW, { for: [] })
    onShellResult(sh, 'tm-2', 'ok', false, { taskId: 'bm2' }, NOW)
    assert.equal(sh.list.find(s => s.id === 'tm-2')!.taskId, 'bm2')
    onShellCall(sh, { id: 'tm-3', name: 'Monitor', input: { command: 'tail -f y' } }, NOW, { for: [] })
    onShellResult(sh, 'tm-3', 'Monitor failed to start', true, undefined, NOW)
    assert.ok(!sh.list.some(s => s.id === 'tm-3'))
    onShellResult(sh, 'tm-x', 'unknown call', false, undefined, NOW)
  })
  test('from the session file: one still watching when it ends was stopped with its Claude Code', () => {
    const t: Turn = { key: 'k', text: 'k', at: NOW, steps: [{ tool: { id: 'tm-1', name: 'Monitor', input: { command: 'watch', description: 'Watch' } }, result: 'Monitor started (task bm1, expires in 30m).', at: NOW }], live: '', pending: '', isDone: true, isOpen: false, agentEnds: [{ taskId: 'bm1', status: 'event', at: NOW + 1, after: 1 }] }
    const sh = shellsFromTurns([t])
    assert.equal(sh.list[0]!.state, 'stopped')
    assert.equal(sh.list[0]!.isCut, true)
  })
})

describe('drawn', () => {
  // The panel goes by the clock.
  const T = Date.now()
  const ciShell = (extra: Partial<Shell> = {}): Shell => ({ id: 'tu-b1', taskId: 'bci1', command: 'gh pr checks 9 --watch\nexit', description: 'Watch CI', state: 'running', startedAt: T - 90_000, for: ['k1'], by: 'a1', ...extra })
  const turn = (text: string): Turn => ({ key: keyOf(text), text, at: NOW, steps: [], live: '', pending: '', isDone: true, isOpen: false })
  function ctx(agents: Agent[], shells: Shell[] = [], extra: Partial<PanelCtx> = {}): PanelCtx {
    return {
      isResultsOnly: false, isWorking: false, isFolded: false, hscroll: 0, results: noop, fold: noop, side: noop,
      box: { unread: [], waiting: [], messages: [] }, openPart: noop, dismiss: noop, openMessage: noop, openWork: noop,
      picked: '', query: null, search: noop, isLegend: false, legend: noop, next: noop, readParts: noop, unreadParts: noop,
      readList: [], isReadTab: false, readTab: noop, work: 'folded', setWork: noop, agents, turnOf: () => undefined,
      openAgent: noop, agentView: '', jumpTo: noop, openRequest: noop, requestView: '', jobs: [], openJob: noop, jobView: '', scroll: {}, height: 80,
      shells: shells.map(s => ({ shell: s, by: 'Maya (implementer)' })), ...extra,
    } as PanelCtx
  }
  const waiting = () => {
    const a = agent()
    wait(a, T - 3 * 60_000, "I'll wait for CI to finish.")
    return a
  }

  test('under Agents: ◷, "waiting 3m 0s", its words, and the command it waits on with its command line; the header counts it apart', () => {
    const running = agent({ id: 'a2', taskId: 'ag-2', person: 'Leo', name: 'Fix the docs', startedAt: T - 5000 })
    const opened: string[] = []
    const p = ctx([waiting(), running], [ciShell(), ciShell({ id: 'tu-b2', by: 'a2', description: 'Other' }), ciShell({ id: 'tu-b3', state: 'done', description: 'Old' })], { main: { for: [], last: 'thinking' }, openShell: id => opened.push(id) })
    const lines = panelLines(p, 60).lines.map(plain)
    const head = lines.find(l => l.startsWith('Agents'))!
    assert.match(head, /Agents +2 running · 1 waiting$/)
    const at = lines.findIndex(l => l.includes('Maya (implementer)') && l.includes('◷'))
    assert.match(lines[at]!, /^ +◷ Maya \(implementer\) · Land the PR bg +waiting 3m 0s *$/)
    assert.match(lines[at + 1]!, /^ +waiting · I'll wait for CI to finish\. *$/)
    assert.match(lines[at + 2]!, /^ {3}└ ◐ Watch CI +1m *$/)
    assert.match(lines[at + 3]!, /^ {7}\$ gh pr checks 9 --watch *$/)
    // Leo works, so he is above her; each one's commands move with it.
    const leo = lines.findIndex(l => l.includes('Leo'))
    assert.ok(leo < at, lines.join('\n'))
    // Only its own commands: not another agent's (under that agent); one of its own that ended is listed, as ended.
    const mine = lines.slice(at)
    assert.ok(!mine.some(l => /Other/.test(l)))
    assert.ok(mine.some(l => /└ ✓ Old +done/.test(l)), mine.join('\n'))
    assert.ok(lines.slice(leo, at).some(l => /└ ◐ Other/.test(l)))
    // The running one is as it was.
    assert.match(lines.find(l => l.includes('Leo'))!, /◐ Leo \(implementer\)/)
    // A click on the command opens it.
    const line = panelLines(p, 60).lines[at + 2]!
    line.find(s => s.text.includes('Watch CI'))!.action!()
    assert.deepEqual(opened, ['tu-b1'])
  })
  test('narrow: every row fits; the header and its note shorten; a command with no description shows no command line twice', () => {
    for (const width of [PANEL_WIDE, PANEL_NARROW, 24]) {
      const p = ctx([waiting()], [ciShell({ description: '' })], { main: { for: [], last: 'thinking' } })
      const lines = panelLines(p, width).lines.map(plain)
      assert.ok(lines.every(l => cells(l) <= width), `${width}:\n${lines.join('\n')}`)
      const head = lines.find(l => l.startsWith('Agents'))!
      assert.match(head, width >= PANEL_WIDE ? /1 running · 1 waiting/ : /1 waiting/)
      // The word too, but narrow, where its ◷ says it (its name shortens first).
      assert.ok(lines.some(l => (width >= 30 ? /◷ .+… +waiting 3m 0s/ : /◷ .+ 3m 0s/).test(l)), `${width}:\n${lines.join('\n')}`)
      assert.ok(!lines.some(l => l.includes('$ gh pr')), 'its name is its command already')
    }
    // Only waiting ones (Claude idle): just how many wait.
    const lines = panelLines(ctx([waiting()]), 60).lines.map(plain)
    assert.match(lines.find(l => l.startsWith('Agents'))!, /Agents +1 waiting$/)
    // No words of its own: what it waits on.
    const quiet = agent()
    wait(quiet, T - 1000, '')
    assert.ok(panelLines(ctx([quiet]), 60).lines.map(plain).some(l => l.includes('waiting · on its own background work')))
  })
  test('your recent messages: "Maya · waiting" is on it, in progress', () => {
    const t = turn('land the PR')
    const a = waiting()
    a.for = [t.key]
    a.tasks[0]!.for = [t.key]
    const m: MessageRef = { turn: t, state: 'progress', updatedAt: NOW, event: 'sent' }
    assert.deepEqual(workersOf(m, undefined, [a], [m]), ['Maya · waiting'])
    a.tasks.push({ ...firstTask({ description: 'more' }, NOW, [t.key]), state: 'running' })
    a.tasks[0]!.state = 'done'
    assert.deepEqual(workersOf(m, undefined, [a], [m]), ['Maya · task 2 · waiting'])
    endRun(a, 'done', NOW)
    assert.deepEqual(workersOf(m, undefined, [a], [m]), [])
  })
  const chatCtx = (extra: Partial<ChatCtx> = {}): ChatCtx => ({
    turns: [], kept: { board: { threads: [], topics: [], turnTopics: [] } as any, reactions: {}, links: {} }, isResultsOnly: false, cwd: '/tmp/w', spin: '⠋',
    toggle: noop, reply: noop, replying: new Set(), react: noop, jump: noop, copy: noop, hover: '', unread: new Set(), waiting: new Set(),
    messageOf: () => undefined, replyOf: () => undefined, isLost: () => false, chainOf: () => 0, openChain: noop, askAgain: noop, work: 'folded', poke: noop,
    isWorking: false, agentName: () => undefined, openAgent: noop, setRead: noop, dismiss: noop, ...extra, now: T,
  })
  test("its view: waiting on its background work, for how long, its words; nothing handed back yet", () => {
    const a = waiting()
    const lines = agentLines(a, [], chatCtx(), 100).lines.map(plain)
    assert.ok(lines.some(l => /Maya \(implementer\) · Land the PR is waiting on its background work · 3m/.test(l)), lines.join('\n'))
    assert.ok(lines.some(l => l.includes('◷ waiting on its own background work for 3m 0s: it goes on when that work reports.')))
    assert.ok(lines.some(l => l.includes("“I'll wait for CI to finish.”")))
    assert.ok(!lines.some(l => l.includes('handed back')))
    const quiet = agent()
    wait(quiet, T, '')
    assert.ok(!agentLines(quiet, [], chatCtx(), 100).lines.map(plain).some(l => l.includes('“')))
  })
  test("a request's view names it waiting, with ◷", () => {
    const req = turn('land the PR')
    const lines = requestLines(req, { state: 'in progress', mark: '◐', isStale: false, ids: [], agents: [waiting()], turns: [req], keys: new Set([req.key]) }, { ...chatCtx(), askStatus: noop }, 100).lines.map(plain)
    assert.ok(lines.some(l => /◷ ◇ Maya \(implementer\) · Land the PR {2}waiting/.test(l)), lines.join('\n'))
  })
})
