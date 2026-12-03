// Your reactions on Claude's replies: what the status line says a click does, and where the reaction
// shows on the reply (its bubble's bottom border, on hover or not), with the emoji's hit area.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyBoard, keyOf, reactionStatus, takenBackStatus } from '../../hooks/model.ts'
import { chatLines } from '../../app/chat.ts'
import type { ChatCtx } from '../../app/chat.ts'
import type { Reaction, Turn } from '../../app/session.ts'
import type { Line, Span } from '../../app/text.ts'

const NOW = 1_700_000_000_000
const noop = () => {}
const turn = (text: string, extra: Partial<Turn> = {}): Turn => ({ key: keyOf(text), text, at: NOW, steps: [], live: '', pending: '', isDone: true, isOpen: false, ...extra })
const ctxOf = (turns: Turn[], reactions: Record<string, Reaction[]>, extra: Partial<ChatCtx> = {}): ChatCtx => ({
  turns, kept: { board: emptyBoard(), reactions, links: {} }, isResultsOnly: false, cwd: '/tmp/w', now: NOW, spin: '⠋',
  toggle: noop, reply: noop, replying: new Set(), react: noop, jump: noop, copy: noop, hover: '', unread: new Set(), waiting: new Set(),
  messageOf: () => undefined, replyOf: () => undefined, isLost: () => false, chainOf: () => 0, openChain: noop, askAgain: noop, work: 'folded', poke: noop,
  isWorking: false, agentName: () => undefined, openAgent: noop, setRead: noop, dismiss: noop,
  ...extra,
})
const plain = (l: Line) => l.map(s => s.text).join('').trimEnd()
const shown = (lines: Line[]) => lines.map(plain).join('\n')
const like: Reaction[] = [{ emoji: '👍', by: 'me' }]
/** Each span of a line with the column it starts at (0-based). */
const placed = (l: Line) => {
  let at = 0
  return l.map(s => {
    const p = { span: s, at }
    at += [...s.text].reduce((n, ch) => n + (/\p{Extended_Pictographic}/u.test(ch) ? 2 : 1), 0)
    return p
  })
}

describe('the status line a reaction gives', () => {
  test('says what Claude does with it, and when', () => {
    assert.equal(reactionStatus('👍', 'go'), '👍 sent: Claude takes it as a yes')
    assert.equal(reactionStatus('👍', 'fyi'), '👍 noted: Claude sees it with your next message')
    assert.equal(reactionStatus('👀', 'fyi', { busy: true }), '👀 noted: Claude sees it with your next message')
    assert.equal(reactionStatus('👎', 'stop', { asking: true }), '👎 sent: Claude takes it as a no')
    assert.equal(reactionStatus('👎', 'stop'), "👎 sent: Claude asks what's wrong with it")
    assert.equal(reactionStatus('❓', 'explain'), '❓ sent: Claude explains it again, more simply')
    assert.equal(reactionStatus('👍', 'go', { busy: true }), '👍 sent: Claude takes it as a yes, at its next step')
  })

  test('taking one back: before Claude heard of it, it never does', () => {
    assert.equal(takenBackStatus('👍', true), "👍 taken back: Claude won't hear of it")
    assert.equal(takenBackStatus('👍', false), '👍 taken back here: Claude already has it')
  })
})

describe('a reaction on the reply', () => {
  test('a single reply: in its bottom border, off hover too; a click on it takes it back', () => {
    const me = turn('tell me')
    const t = turn('tell me', { answer: 'Echo: tell me', parts: [{ to: [], text: 'Echo: tell me', id: `${me.key}:0` }] })
    const got: unknown[] = []
    const lines = chatLines(ctxOf([t], { [`claude:${t.key}`]: like }, { react: (_t, e, part) => got.push([e, part]) }), 100).lines
    const s = shown(lines)
    assert.match(s, /╰─+ 👍 ─╯/)
    // Off hover the row keeps ↩ reply and ☆ save in place, not the reaction again.
    assert.ok(!/👍 you/.test(s))
    const row = lines.find(l => /╰─+ 👍 ─╯/.test(plain(l)))!
    row.find(sp => sp.text === '👍')!.action!()
    assert.deepEqual(got, [['👍', undefined]])
  })

  test('a single reply reacted to while it was still being written (kept on its part) shows it too, once', () => {
    const t = turn('go on', { answer: 'Done.', parts: [{ to: [], text: 'Done.' }] })
    const s = shown(chatLines(ctxOf([t], { [`part:${t.key}:0`]: like, [`claude:${t.key}`]: like }), 100).lines)
    assert.equal(s.match(/👍/g)?.length, 1)
    assert.match(s, /─ 👍 ─╯/)
  })

  test('several parts: each part its own; one on the whole reply on its last part', () => {
    const t = turn('split', { answer: 'One.\n\nTwo.', parts: [{ to: [], text: 'One. The first part.' }, { to: [], text: 'Two. The second part.' }] })
    const s = shown(chatLines(ctxOf([t], { [`part:${t.key}:0`]: [{ emoji: '❓', by: 'me' }], [`claude:${t.key}`]: like, [t.key]: [{ emoji: '✅', by: 'claude' }] }), 100).lines)
    const rows = s.split('\n')
    const first = rows.findIndex(r => r.includes('The first part.'))
    const second = rows.findIndex(r => r.includes('The second part.'))
    assert.match(rows[first + 1]!, /─ ❓ ─╯/)
    assert.match(rows[second + 1]!, /─ 👍 ─╯/)
    // Claude's own reaction (on your message, under it) is never taken for yours.
    assert.ok(!rows.some(r => r.includes('╯') && r.includes('✅')))
  })

  test('beside ✓ in your reply, as room allows: the reaction first', () => {
    const t = turn('split', { answer: 'x', parts: [{ to: [], text: 'A long first part, wide enough.' }, { to: [], text: 'Hi.' }] })
    const ctx = ctxOf([t], { [`part:${t.key}:0`]: like, [`part:${t.key}:1`]: like }, { replying: new Set([`part:${t.key}:0`, `part:${t.key}:1`]) })
    const s = shown(chatLines(ctx, 100).lines)
    assert.match(s, /─ 👍 · ✓ in your reply ─╯/)
    // "Hi." is too narrow for both: the reaction stays, the separator never ends the border.
    assert.match(s, /│ Hi\. +│\n +╰─+ 👍 ─╯/)
  })

  test('the blank after each emoji is its too: a click just off its edge reacts', () => {
    const t = turn('tell me', { answer: 'Echo: tell me', parts: [{ to: [], text: 'Echo: tell me' }] })
    const got: string[] = []
    const lines = chatLines(ctxOf([t], {}, { hover: `claude:${t.key}`, react: (_t, e) => got.push(e) }), 100).lines
    const row = lines.find(l => l.some(sp => sp.text === '👍'))!
    const spans = placed(row)
    const at = spans.findIndex(p => p.span.text === '👍')
    const after = spans[at + 1]!
    assert.equal(after.span.text, ' ')
    assert.equal(after.at, spans[at]!.at + 2)
    after.span.action!()
    // 👎's blank is 👎's.
    spans.find(p => p.span.text === '👎')!.span.action!()
    spans[spans.findIndex(p => p.span.text === '👎') + 1]!.span.action!()
    assert.deepEqual(got, ['👍', '👎', '👎'])
  })

  test('a reply written early, while Claude still works: its own row, so it can be reacted to at once', () => {
    const t = turn('do it', { isDone: false, early: ['Here is an early answer.'], parts: [{ to: [], text: 'Here is an early answer.' }] })
    const got: unknown[] = []
    const ctx = ctxOf([t], { [`part:${t.key}:0`]: like }, { isWorking: true, hover: `part:${t.key}:0`, react: (_t, e, part) => got.push([e, part]) })
    const lines = chatLines(ctx, 100).lines
    assert.match(shown(lines), /─ 👍 ─╯/)
    const row = lines.find(l => l.some((sp: Span) => sp.text === '👎'))!
    row.find(sp => sp.text === '👎')!.action!()
    assert.deepEqual(got, [['👎', 0]])
  })
})
