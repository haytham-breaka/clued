// Dismissing a request from Not started: its row's ✕ and `✕ dismiss`, the status line with undo,
// the request counting as done (⊘, not ✓) whatever Claude's tags say until you write about it again,
// the note your next message carries, and ↺ restore in the request's view.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyBoard, keyOf, raiseTopic, settleTurn } from '../../hooks/model.ts'
import { requestLines } from '../../app/chat.ts'
import type { ChatCtx } from '../../app/chat.ts'
import { assignParts, droppedNote, inbox } from '../../app/inbox.ts'
import type { MessageRef } from '../../app/inbox.ts'
import { notStarted, panelLines } from '../../app/panel.ts'
import type { PanelCtx } from '../../app/panel.ts'
import type { Turn } from '../../app/session.ts'
import type { Line } from '../../app/text.ts'
import type { Board, Topic } from '../../types/index.d.ts'

const NOW = 1_700_000_000_000
const noop = () => {}
const plain = (l: Line) => l.map(s => s.text).join('')
const turn = (text: string, extra: Partial<Turn> = {}): Turn => ({ key: keyOf(text), text, at: NOW, steps: [], live: '', pending: '', isDone: true, isOpen: false, ...extra })
const topic = (id: string, keys: string[], status: Topic['status'], extra: Partial<Topic> = {}): Topic => ({ id, title: 'Write the docs', threadId: 0, status, messageKeys: keys, updatedAt: NOW, ...extra })
const boardOf = (...topics: Topic[]): Board => ({ ...emptyBoard(), topics })

/** A request Claude said it still owes ("I'll write them after this"), its topic as given. */
function owed(extra: Partial<Topic> = {}) {
  const t = turn('please write the docs', { topicId: 'T7', answer: "<<reply T7>>\nI'll write them after this." })
  const board = boardOf(topic('T7', [t.key], 'claude', extra))
  assignParts([t], board)
  return { t, board, ref: (b = board) => inbox([t], b, new Set(), { isWorking: false, busy: new Set(), now: NOW }).messages[0]! }
}

function ctx(messages: MessageRef[], extra: Partial<PanelCtx> = {}): PanelCtx {
  return {
    isResultsOnly: false, isWorking: false, isFolded: false, hscroll: 0, results: noop, fold: noop, side: noop,
    openPart: noop, dismiss: noop, openMessage: noop, openWork: noop,
    picked: '', query: null, search: noop, isLegend: false, legend: noop, next: noop, readParts: noop, unreadParts: noop,
    readList: [], isReadTab: false, readTab: noop, work: 'folded', setWork: noop, agents: [], turnOf: () => undefined,
    openAgent: noop, agentView: '', jumpTo: noop, openRequest: noop, requestView: '', jobs: [], openJob: noop, jobView: '', scroll: {}, height: 60,
    topicTitle: (id: string) => (id === 'T7' ? 'Write the docs' : undefined), startRequest: noop,
    box: { unread: [], waiting: [], messages },
    ...extra,
  } as PanelCtx
}

describe('dismiss a request that is not started', () => {
  test('its row: ✕ on the left, ✕ dismiss beside ▶ start (or + queue), one line; both drop that request', () => {
    const { ref } = owed()
    const m = { ...ref(), updatedAt: Date.now() - 12 * 60_000 }
    const dropped: MessageRef[] = []
    const lines = panelLines(ctx([m], { dropRequest: x => dropped.push(x) }), 50).lines
    const text = lines.map(plain)
    const at = text.findIndex(l => l.startsWith('Not started'))
    assert.match(text[at]!, /^Not started +1$/)
    assert.match(text[at + 1]!, /^ {2}✕ ▷ Write the docs +▶ start ✕ dismiss 12m$/)
    // One line: the next is the rule before the next section.
    assert.match(text[at + 2]!, /^─+$/)
    lines[at + 1]!.find(sp => sp.text === ' ✕')!.action!()
    lines[at + 1]!.find(sp => sp.text === '✕ dismiss')!.action!()
    assert.deepEqual(dropped, [m, m])
    // Claude busy: + queue, and ✕ dismiss beside it.
    const busy = panelLines(ctx([m], { dropRequest: noop, isWorking: true }), 50).lines.map(plain)
    assert.match(busy[busy.findIndex(l => l.startsWith('Not started')) + 1]!, /▷ Write the docs +\+ queue ✕ dismiss 12m$/)
    // Narrow: the ✕ on the left alone, ▶ start kept.
    const narrow = panelLines(ctx([m], { dropRequest: noop }), 28).lines.map(plain)
    const row = narrow[narrow.findIndex(l => l.startsWith('Not started')) + 1]!
    assert.match(row, /^ {2}✕ ▷ .*▶ start$/)
    assert.ok(!row.includes('dismiss'))
    // Without dropRequest (an older caller): the row as before.
    const before = panelLines(ctx([m]), 50).lines.map(plain)
    assert.match(before[before.findIndex(l => l.startsWith('Not started')) + 1]!, /^ {2}▷ Write the docs +▶ start 12m$/)
  })

  test('the status line under it: what happens next and undo, also once the list is empty', () => {
    const { ref } = owed()
    let undone = 0
    const lines = panelLines(ctx([ref()], { dropRequest: noop, justDropped: { undo: () => undone++ } }), 70).lines
    const text = lines.map(plain)
    const at = text.findIndex(l => l.startsWith('  dismissed: '))
    assert.match(text[at]!, /^ {2}dismissed: Claude is told with your next message · undo +$/)
    lines[at]!.find(sp => sp.text === 'undo')!.action!()
    assert.equal(undone, 1)
    // The only one was dismissed: the section stays, with no count, for its status line.
    const empty = panelLines(ctx([], { justDropped: { undo: noop } }), 70).lines.map(plain)
    const head = empty.findIndex(l => l.startsWith('Not started'))
    assert.match(empty[head]!, /^Not started +$/)
    assert.match(empty[head + 1]!, /dismissed: Claude is told with your next message · undo/)
    // Narrow: undo kept whole at the right.
    const tight = panelLines(ctx([], { justDropped: { undo: noop } }), 40).lines.map(plain)
    assert.match(tight.find(l => l.includes('dismissed:'))!, /dismissed: Claude is told.* · undo$/)
    // Gone after its few seconds: no section at all.
    assert.ok(!panelLines(ctx([]), 70).lines.map(plain).some(l => l.startsWith('Not started')))
  })

  test('dismissed: done, marked ⊘ (dimmed), not under Not started, whatever Claude tags it', () => {
    const { ref } = owed({ dropped: true })
    const m = ref()
    assert.equal(m.state, 'done')
    assert.equal(m.dropped, true)
    assert.deepEqual(notStarted([m], new Set()), [])
    const text = panelLines(ctx([m]), 50).lines.map(plain)
    assert.ok(!text.some(l => l.startsWith('Not started')))
    const row = text.find(l => l.includes('please write the docs'))!
    assert.match(row, /⊘ please write the docs/)
    assert.ok(!row.includes('✓'))
    // An answered one keeps its ✓; the legend says what ⊘ is.
    const plainDone = owed({ dropped: undefined, status: 'done' }).ref()
    assert.equal(plainDone.dropped, undefined)
    assert.match(panelLines(ctx([plainDone]), 50).lines.map(plain).find(l => l.includes('please write the docs'))!, /✓ please write the docs/)
    assert.ok(panelLines(ctx([m], { isLegend: true }), 50).lines.map(plain).some(l => l.includes('⊘ dismissed: you dropped it')))
    // A question about it waits on you as before.
    assert.equal(owed({ dropped: true, status: 'me' }).ref().state, 'me')
  })

  test('Claude reporting it owed again keeps it dismissed; a message of yours joining it brings it back', () => {
    const { t, board } = owed({ dropped: true })
    const tagged = settleTurn(board, `Still on it.\n<clued>{"topics":[{"id":"T7","status":"claude"}]}</clued>`, NOW + 5, { flat: true }).board
    assert.equal(tagged.topics.find(x => x.id === 'T7')!.dropped, true)
    // You write about it again (the follow-up folds into it): it is owed again.
    const raised = raiseTopic(tagged, { text: 'actually do write them', key: keyOf('actually do write them'), replyTo: null }, NOW + 9)
    const back = settleTurn(raised.board, `<<reply ${raised.topicId}>>\nOK.\n<clued>{"topics":[{"id":"${raised.topicId}","same_as":"T7","status":"claude"}]}</clued>`, NOW + 10, { flat: true }).board
    const home = back.topics.find(x => x.id === 'T7')!
    assert.equal(home.dropped, undefined)
    assert.ok(home.messageKeys.includes(t.key))
  })

  test('the note: short, names each request by id and title, says not to do it nor report it owed', () => {
    assert.equal(droppedNote([{ id: 'T7', title: 'Write the docs' }]), 'The user dismissed their request T7 (“Write the docs”): don\'t do that work, and stop reporting it as owed (tag it "done").')
    assert.equal(droppedNote([{ id: 'T7', title: 'Write the docs' }, { id: 'T9', title: 'Bump the version' }]), 'The user dismissed their requests T7 (“Write the docs”), T9 (“Bump the version”): don\'t do that work, and stop reporting them as owed (tag them "done").')
  })

  test("the request's view: ⊘ dismissed, whether Claude knows, ↺ restore (no ask for status)", () => {
    const req = turn('please write the docs')
    const chatCtx = { turns: [], kept: { board: emptyBoard(), reactions: {}, links: {} }, isResultsOnly: false, cwd: '/tmp/w', spin: '⠋', toggle: noop, reply: noop, replying: new Set(), react: noop, jump: noop, copy: noop, hover: '', unread: new Set(), waiting: new Set(), messageOf: () => undefined, replyOf: () => undefined, isLost: () => false, chainOf: () => 0, openChain: noop, askAgain: noop, work: 'folded', poke: noop, isWorking: false, agentName: () => undefined, openAgent: noop, setRead: noop, dismiss: noop, now: NOW } as unknown as ChatCtx
    let restored = 0
    const info = (isTold: boolean) => ({ state: 'dismissed', mark: '⊘', isStale: false, ids: ['T7'], agents: [], turns: [req], keys: new Set([req.key]), dropped: { isTold, restore: () => restored++ } })
    const lines = requestLines(req, info(false), { ...chatCtx, askStatus: noop }, 100).lines
    const text = lines.map(plain)
    assert.match(text[1]!, /⊘ dismissed .* ↺ restore $/)
    assert.ok(!text.some(l => l.includes('ask for status')))
    assert.ok(text.some(l => l.includes('Claude is told with your next message')), text.join('\n'))
    lines[1]!.find(sp => sp.text.includes('restore'))!.action!()
    assert.equal(restored, 1)
    assert.ok(requestLines(req, info(true), { ...chatCtx, askStatus: noop }, 100).lines.map(plain).some(l => l.includes('Claude was told to drop it')))
  })
})
