// The chat's per-message cache (TurnCache): a message's lines are copied from the last frame only
// while the app's epoch and the width stay, and never for a message at work or one that reads the
// time or the spinner. Whatever is copied reads the same as a fresh layout, anchors and owners too.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyBoard, keyOf } from '../../hooks/model.ts'
import { chatLines } from '../../app/chat.ts'
import type { ChatCtx, TurnCache } from '../../app/chat.ts'
import type { Turn } from '../../app/session.ts'
import type { Line } from '../../app/text.ts'
import { C, cells } from '../../app/text.ts'

const NOW = 1_700_000_000_000
const noop = () => {}
const turn = (text: string, extra: Partial<Turn> = {}): Turn => ({ key: keyOf(text), text, at: NOW, steps: [], live: '', pending: '', isDone: true, isOpen: false, ...extra })
const ctxOf = (turns: Turn[], extra: Partial<ChatCtx> = {}): ChatCtx => ({
  turns, kept: { board: emptyBoard(), reactions: {}, links: {} }, isResultsOnly: false, cwd: '/tmp/w', now: NOW, spin: '⠋',
  toggle: noop, reply: noop, replying: new Set(), react: noop, jump: noop, copy: noop, hover: '', unread: new Set(), waiting: new Set(),
  messageOf: () => undefined, replyOf: () => undefined, isLost: () => false, chainOf: () => 0, openChain: noop, askAgain: noop, work: 'folded', poke: noop,
  isWorking: true, agentName: () => undefined, openAgent: noop, setRead: noop, dismiss: noop,
  ...extra,
})
const text = (lines: Line[]) => lines.map(l => l.map(s => s.text).join('').trimEnd())
const same = (a: ReturnType<typeof chatLines>, b: ReturnType<typeof chatLines>) => {
  assert.deepEqual(text(a.lines), text(b.lines))
  assert.deepEqual(a.anchors, b.anchors)
  assert.deepEqual([...a.owners], [...b.owners])
}

function setup() {
  const one = turn('first question', { answer: 'First answer, with `code`.' })
  const two = turn('second question', { answer: 'Second answer.' })
  const live = turn('third question', { isDone: false, live: 'Writing the third' })
  const after = turn('a later one, done', { answer: 'Its answer.' })
  return { one, two, live, after, turns: [one, two, live, after] }
}

describe('the chat keeps each message laid out (TurnCache)', () => {
  test('a kept frame reads the same as a fresh one; done messages are copied, the one at work laid out again', () => {
    const { one, live, turns } = setup()
    const cache: TurnCache = { epoch: '1', segs: new WeakMap() }
    const first = chatLines(ctxOf(turns, { cache }), 100)
    same(first, chatLines(ctxOf(turns), 100))
    assert.ok(cache.segs.has(one))
    assert.ok(!cache.segs.has(live), 'not done: never kept')
    // More words stream in: they show, and the messages after the one at work keep their anchors right.
    live.live += ' answer, now two lines long.\nAnd a third line.'
    const next = chatLines(ctxOf(turns, { cache }), 100)
    same(next, chatLines(ctxOf(turns), 100))
    assert.ok(text(next.lines).some(l => l.includes('And a third line.')))
    // The first message's lines are the very ones of the frame before.
    assert.equal(next.lines[first.anchors[`me:${one.key}`]!], first.lines[first.anchors[`me:${one.key}`]!])
  })

  test('a new epoch or another width lays every message out again', () => {
    const { one, turns } = setup()
    const cache: TurnCache = { epoch: '1', segs: new WeakMap() }
    chatLines(ctxOf(turns, { cache }), 100)
    // The pointer on the first message: the app draws, so the epoch is new, and its actions show.
    const hovered = chatLines(ctxOf(turns, { cache: { ...cache, epoch: '2' }, hover: `me:${one.key}` }), 100)
    same(hovered, chatLines(ctxOf(turns, { hover: `me:${one.key}` }), 100))
    assert.ok(text(hovered.lines).some(l => l.includes('⧉ copy  ↩ reply')))
    const narrow = chatLines(ctxOf(turns, { cache: { ...cache, epoch: '2' } }), 60)
    same(narrow, chatLines(ctxOf(turns), 60))
  })

  test('a question waiting on you: ↩ answer starts the answer, ✓ answering while you write it, never stale', () => {
    const q = turn('set up caching', { answer: 'Should the cache be per user or global?', parts: [{ to: ['T1'], text: 'Should the cache be per user or global?', id: 'p1' }] })
    const turns = [turn('before', { answer: 'Before.' }), q]
    const answered: [Turn, number][] = []
    const base = { waiting: new Set(['p1']), answer: (t: Turn, i: number) => answered.push([t, i]), isWorking: false }
    const cache: TurnCache = { epoch: '1', segs: new WeakMap() }
    const first = chatLines(ctxOf(turns, { ...base, cache }), 100)
    const at = text(first.lines).findIndex(l => l.includes('✋ waiting for your answer'))
    assert.match(text(first.lines)[at]!, /✋ waiting for your answer {3}↩ answer +✕ dismiss$/)
    first.lines[at]!.find(sp => sp.text.startsWith('↩ answer'))!.action!()
    assert.deepEqual(answered, [[q, 0]])
    // Replying to it (the app draws: a new epoch): the kept lines give way, and it says so.
    const replying = chatLines(ctxOf(turns, { ...base, cache: { ...cache, epoch: '2' }, replying: new Set(['part:p1']) }), 100)
    same(replying, chatLines(ctxOf(turns, { ...base, replying: new Set(['part:p1']) }), 100))
    assert.match(text(replying.lines).find(l => l.includes('✋'))!, /✓ answering +✕ dismiss$/)
    // Without an answer handler (an agent's view): the line as before.
    assert.match(text(chatLines(ctxOf(turns, { waiting: new Set(['p1']) }), 100).lines).find(l => l.includes('✋'))!, /✋ waiting for your answer {3}✕ dismiss$/)
  })

  test('↩ reply shows under every reply of Claude\'s, dim off hover, in the same column on hover; never stale', () => {
    const one = turn('which port?', { answer: 'Port 9412.' })
    const two = turn('two things', { answer: 'A and B', parts: [{ to: ['T1'], text: 'First: A.', id: 'pa' }, { to: ['T2'], text: 'Second: B.', id: 'pb' }] })
    const turns = [one, two]
    const replies: unknown[][] = []
    const cache: TurnCache = { epoch: '1', segs: new WeakMap() }
    const off = chatLines(ctxOf(turns, { cache, reply: (...a: unknown[]) => replies.push(a), isWorking: false }), 100)
    const rows = text(off.lines)
    const spans = (l: Line) => l.filter(sp => sp.text.trim() === '↩ reply')
    // Off hover: one ↩ reply under the single reply, one under each part, dim; nothing else of the hover row.
    const withReply = off.lines.filter(l => spans(l).length)
    assert.equal(withReply.length, 3)
    for (const l of withReply) assert.equal(spans(l)[0]!.style?.fg, C.faint)
    assert.ok(!rows.some(l => l.includes('⧉ copy')))
    // A click replies: to the whole single reply, to just that part of several.
    spans(withReply[0]!)[0]!.action!()
    spans(withReply[2]!)[0]!.action!()
    assert.deepEqual(replies.map(r => [r[0], (r[1] as Turn).key, r[2]]), [['claude', one.key, undefined], ['claude', two.key, [1]]])
    // On hover (a draw: a new epoch), the rest shows beside it and ↩ reply stays in its column.
    const col = (l: Line) => cells(l.slice(0, l.findIndex(sp => sp.text.trim() === '↩ reply')).map(sp => sp.text).join(''))
    const on = chatLines(ctxOf(turns, { cache: { ...cache, epoch: '2' }, hover: `claude:${one.key}`, isWorking: false }), 100)
    same(on, chatLines(ctxOf(turns, { hover: `claude:${one.key}`, isWorking: false }), 100))
    const hoverRow = on.lines.find(l => spans(l).length && l.some(sp => sp.text === '⧉ copy'))!
    assert.equal(col(hoverRow), col(withReply[0]!))
    assert.equal(spans(hoverRow)[0]!.style?.fg, C.gray)
    // And back off hover: the kept frame is not reused across the epoch, so the row is dim again.
    const back = chatLines(ctxOf(turns, { cache: { ...cache, epoch: '3' }, isWorking: false }), 100)
    assert.deepEqual(text(back.lines), rows)
  })

  test('a message that reads the time or the spinner is laid out on every frame', () => {
    const thinking = turn('think about it', { isDone: false })
    const working = turn('run it', { isDone: false, steps: [{ tool: { id: 't', name: 'Bash', input: { command: 'make', description: 'Build' } }, at: NOW }] })
    const turns = [turn('before', { answer: 'Before.' }), thinking]
    const cache: TurnCache = { epoch: '1', segs: new WeakMap() }
    assert.ok(text(chatLines(ctxOf(turns, { cache, now: NOW + 1000 }), 100).lines).some(l => l.includes('is thinking… 1s')))
    const later = chatLines(ctxOf(turns, { cache, now: NOW + 5000 }), 100)
    assert.ok(text(later.lines).some(l => l.includes('is thinking… 5s')))
    const spun = chatLines(ctxOf([working], { cache, now: NOW + 3000, spin: '⠙' }), 100)
    assert.ok(text(spun.lines).some(l => l.startsWith('    ⠙ Working 3s')))
    // A done message that still reads them (work carried on under a later one, still running) isn't kept either.
    const carried = turn('carried', { continued: true, steps: [{ tool: { id: 'c', name: 'Bash', input: { command: 'sleep 9', description: 'Wait' } }, at: NOW }] })
    const end = turn('the next one', { isDone: false })
    chatLines(ctxOf([carried, end], { cache }), 100)
    assert.ok(!cache.segs.has(carried), 'it read the spinner: not kept')
  })

  test('a big session opened on its last part: the line to load earlier ones comes first, and kept messages stay in place under it', () => {
    const { one, turns } = setup()
    const cache: TurnCache = { epoch: '1', segs: new WeakMap() }
    const earlier = { bytes: 5_000_000, more: noop }
    chatLines(ctxOf(turns, { cache }), 100)
    // Loading earlier messages changes the turns and what comes first: the app's epoch is new.
    const cut = chatLines(ctxOf(turns, { cache: { ...cache, epoch: '2' }, earlier }), 100)
    same(cut, chatLines(ctxOf(turns, { earlier }), 100))
    assert.match(text(cut.lines)[0]!, /earlier messages not loaded/)
    const again = chatLines(ctxOf(turns, { cache: { ...cache, epoch: '2' }, earlier }), 100)
    same(again, cut)
    assert.equal(again.lines[cut.anchors[`me:${one.key}`]!], cut.lines[cut.anchors[`me:${one.key}`]!])
  })

  test('without a cache, the same layout each time', () => {
    const { turns } = setup()
    same(chatLines(ctxOf(turns), 100), chatLines(ctxOf(turns), 100))
  })
})
