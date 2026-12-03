// How the chat shows the smart queue: a held message about to be added to the work Claude is on, one
// in queue with ↪ add to current, and one added to the running turn with ↪ send as its own turn instead.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyBoard, keyOf } from '../../hooks/model.ts'
import { chatLines, heldLines } from '../../app/chat.ts'
import type { ChatCtx } from '../../app/chat.ts'
import type { Turn } from '../../app/session.ts'
import type { Line, Span } from '../../app/text.ts'

const NOW = new Date(2026, 11, 3, 14, 32).getTime()
const noop = () => {}
const text = (l: Line) => l.map(s => s.text).join('')
const turn = (t: string, extra: Partial<Turn> = {}): Turn => ({ key: keyOf(t), text: t, at: NOW, steps: [], live: '', pending: '', isDone: true, isOpen: false, ...extra })
const ctxOf = (turns: Turn[], extra: Partial<ChatCtx> = {}): ChatCtx => ({
  turns, kept: { board: emptyBoard(), reactions: {}, links: {} }, isResultsOnly: false, cwd: '/tmp/w', now: NOW, spin: '⠋',
  toggle: noop, reply: noop, replying: new Set(), react: noop, jump: noop, copy: noop, hover: '', unread: new Set(), waiting: new Set(),
  messageOf: () => undefined, replyOf: () => undefined, isLost: () => false, chainOf: () => 0, openChain: noop, askAgain: noop, work: 'folded', poke: noop,
  isWorking: true, agentName: () => undefined, openAgent: noop, setRead: noop, dismiss: noop,
  ...extra,
})
const spanOf = (lines: Line[], words: string): Span | undefined => lines.flat().find(s => s.text === words)

describe('held messages while Claude works', () => {
  test('about to be added: where it goes, the time left, and Tab to keep it for its own turn', () => {
    let moved = 0
    const out = heldLines([{ id: 'h1', text: 'use zod, not yup', secs: 2, adds: 'Refactor the login form', move: { label: '↪ send as its own turn instead', act: () => moved++ }, isTabbed: true, edit: noop, drop: noop }], 110)
    const foot = text(out.lines.at(-1)!)
    assert.match(foot, /◌ adds to “Refactor the login form” in 2s · ↪ send as its own turn instead \(Tab\) · ✎ edit · ✕ delete$/)
    assert.ok(!foot.includes('in queue'))
    spanOf(out.lines, '↪ send as its own turn instead')!.action!()
    assert.equal(moved, 1)
  })

  test('in queue: ↪ add to current (Tab) beside ➤ send now; narrow, the words and ➤ send now go first', () => {
    let added = 0
    const h = { id: 'h2', text: 'what about the weather', secs: 0, queued: true, sendNow: noop, move: { label: '↪ add to current', act: () => added++ }, isTabbed: true, edit: noop, drop: noop }
    const wide = text(heldLines([h], 120).lines.at(-1)!)
    assert.match(wide, /⏳ in queue: goes when Claude finishes · ➤ send now · ↪ add to current \(Tab\) · ✎ edit · ✕ delete$/)
    const narrow = text(heldLines([h], 64).lines.at(-1)!)
    assert.match(narrow, /⏳ in queue · ↪ add to current \(Tab\) · ✎ edit · ✕ delete$/)
    spanOf(heldLines([h], 64).lines, '↪ add to current')!.action!()
    assert.equal(added, 1)
    // Not the one Tab moves: no (Tab) on it.
    assert.ok(!text(heldLines([{ ...h, isTabbed: false }], 120).lines.at(-1)!).includes('(Tab)'))
  })
})

describe('a message added to the running turn', () => {
  const first = turn('Refactor the login form', { isDone: false })
  const added = turn('use zod, not yup', { isDone: false, queued: true, delivery: 'sent', uuid: 'u1', topicId: 'T2' })
  const kept = { board: emptyBoard(), reactions: {}, links: { [added.key]: { key: first.key, who: 'me' as const, text: 'Refactor the login form', anchor: `me:${first.key}`, added: true } } }

  test('says which message it was added to, and, until Claude takes it in, ↪ send as its own turn instead', () => {
    const own: Turn[] = []
    const out = chatLines(ctxOf([first, added], { kept, unsend: noop, ownTurn: t => own.push(t), tabTurn: added.key }), 100)
    const rows = out.lines.map(text)
    assert.ok(rows.some(r => r.includes('↪ added to your message “Refactor the login form”')), rows.join('\n'))
    const at = rows.findIndex(r => r.includes('↪ send as its own turn instead'))
    assert.match(rows[at]!, /^ +↪ send as its own turn instead \(Tab\)$/)
    assert.match(rows[at - 1]!, /⏸ queued: Claude reads it at its next step {2}✕ delete · ✓ sent$/)
    spanOf(out.lines, '↪ send as its own turn instead')!.action!()
    assert.deepEqual(own, [added])
  })

  test('taken in (✓✓), or with no way to take it out: the mark stays, the action goes', () => {
    const taken = { ...added, delivery: undefined }
    const rows = chatLines(ctxOf([first, taken], { kept, unsend: noop, ownTurn: noop }), 100).lines.map(text)
    assert.ok(rows.some(r => r.includes('↪ added to your message')))
    assert.ok(!rows.some(r => r.includes('send as its own turn')))
    const noEcho = chatLines(ctxOf([first, added], { kept }), 100).lines.map(text)
    assert.ok(!noEcho.some(r => r.includes('send as its own turn')))
    // A plain message sent mid-turn (a reply, ➤ send now) shows neither.
    const plain = chatLines(ctxOf([first, added], { unsend: noop, ownTurn: noop }), 100).lines.map(text)
    assert.ok(!plain.some(r => r.includes('↪ added') || r.includes('send as its own turn')))
  })
})
