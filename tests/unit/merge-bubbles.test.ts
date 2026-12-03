// Claude's reply parts on the same message, one right after the other in the chat, drawn as one bubble
// (replyGroups, chatLines): which parts join, what sits between that keeps them apart, where ● new
// goes, what the row under the bubble acts on, and the panel's one row per bubble.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyBoard, keyOf } from '../../hooks/model.ts'
import { chatLines, foldedUpdates, replyGroups, rowsPerBubble } from '../../app/chat.ts'
import type { ChatCtx, TurnCache } from '../../app/chat.ts'
import type { Reaction, Turn } from '../../app/session.ts'
import type { Line } from '../../app/text.ts'
import { msgTime } from '../../app/times.ts'

const NOW = Date.UTC(2026, 11, 3, 14, 32)
const noop = () => {}
const turn = (text: string, extra: Partial<Turn> = {}): Turn => ({ key: keyOf(text), text, at: NOW, steps: [], live: '', pending: '', isDone: true, isOpen: false, ...extra })
const step = (extra: Partial<Turn['steps'][number]> = {}): Turn['steps'][number] => ({ tool: { id: 's', name: 'Bash', input: { command: 'make' } }, result: 'ok', ...extra })
const part = (key: string, i: number, to: string[], text: string) => ({ to, text, id: `${key}:${i}` })
/** Your message T5, answered by `parts` (each [to, text]). */
const ask = (text: string, id: string, parts: [string[], string][], extra: Partial<Turn> = {}) => {
  const t = turn(text, { topicId: id, durationMs: 60_000, ...extra })
  t.parts = parts.map(([to, x], i) => part(t.key, i, to, x))
  t.answer = parts.map(([, x]) => x).join('\n\n')
  return t
}
/** An update Claude wrote by itself on `on`. */
const update = (key: string, on: Turn, parts: [string[], string][], extra: Partial<Turn> = {}) => {
  const t = turn('', { key, followUp: [on.key], at: NOW + 120_000, durationMs: 1000, ...extra })
  t.parts = parts.map(([to, x], i) => part(key, i, to, x))
  t.answer = parts.map(([, x]) => x).join('\n\n')
  return t
}
const ctxOf = (turns: Turn[], extra: Partial<ChatCtx> = {}, reactions: Record<string, Reaction[]> = {}): ChatCtx => ({
  turns, kept: { board: emptyBoard(), reactions, links: {}, saved: [] }, isResultsOnly: false, cwd: '/tmp/w', now: NOW + 600_000, spin: '⠋',
  toggle: noop, reply: noop, replying: new Set(), react: noop, jump: noop, copy: noop, hover: '', unread: new Set(), waiting: new Set(),
  messageOf: id => turns.find(t => t.topicId === id), replyOf: () => undefined, isLost: () => false, chainOf: () => 0, openChain: noop, askAgain: noop, work: 'folded', poke: noop,
  isWorking: false, agentName: () => undefined, openAgent: noop, setRead: noop, dismiss: noop,
  ...extra,
})
const plain = (l: Line) => l.map(s => s.text).join('').trimEnd()
const shown = (lines: Line[]) => lines.map(plain).join('\n')
const draw = (turns: Turn[], extra: Partial<ChatCtx> = {}, reactions: Record<string, Reaction[]> = {}) => chatLines(ctxOf(turns, extra, reactions), 100)
/** Reply bubbles drawn: their top borders, left of the chat's middle. */
const bubbles = (s: string) => s.split('\n').filter(l => /^ {4}╭/.test(l)).length
const ids = (turns: Turn[], opts = {}) => [...new Set(replyGroups(turns, opts).of.values())].map(g => g.map(m => m.id))

describe('which parts are one bubble', () => {
  test('the same message, one right after the other, in one turn: one; different messages: their own', () => {
    const a = ask('it is now shown', 'T5', [[['T5'], 'Good.'], [['T5'], 'The longer one.'], [['T4'], 'About T4.']])
    assert.deepEqual(ids([a]), [[`${a.key}:0`, `${a.key}:1`], [`${a.key}:2`]])
    assert.equal(replyGroups([a]).runs.get(a), 2)
  })

  test('across turns: an update on the message just answered joins; its work folded into a line is no gap', () => {
    const a = ask('it is now shown', 'T5', [[['T5'], 'Good.']])
    const u = update('follow-1', a, [[['T5'], 'CI passed.']], { steps: [step(), step({ said: 'Let me check the CI run.' })] })
    assert.deepEqual(ids([a, u]), [[`${a.key}:0`, 'follow-1:0']])
  })

  test('your message between keeps them apart, and so does a line of their own between', () => {
    const a = ask('first', 'T5', [[['T5'], 'One.']])
    // Your next message (even one Claude answers on T5 too).
    const b = ask('second', 'T6', [[['T5'], 'Two.']])
    assert.equal(ids([a, b]).length, 2)
    const apart = (extra: Partial<Turn>, opts = {}) => ids([a, update('follow-x', a, [[['T5'], 'Later.']], extra)], opts).length
    // A card between: words meant for you (a link), its steps listed, thinking out loud shown whole, a scheduled job's line, an error.
    assert.equal(apart({ steps: [step({ said: 'The report: https://ci.example.dev/r/1' })] }), 2)
    assert.equal(apart({ steps: [step()], isOpen: true }), 2)
    assert.equal(apart({ steps: [step({ said: 'Let me look at the logs.', isSaidOpen: true })] }), 2)
    assert.equal(apart({ fired: { prompt: 'check CI' } }), 2)
    assert.equal(apart({}, { away: { key: 'follow-x', isNew: true, label: 'while you were away' } }), 2)
    assert.equal(ids([ask('first', 'T5', [[['T5'], 'One.']], { error: 'API Error' }), update('follow-x', a, [[['T5'], 'Later.']])]).length, 2)
    // The row under an answer of several parts sits after its last.
    const several = ask('both', 'T5', [[['T4'], 'Four.'], [['T5'], 'Five.']])
    assert.equal(ids([several, update('follow-y', several, [[['T5'], 'More on five.']])]).length, 3)
    // A part that names no message never joins.
    const bare = turn('x', { answer: 'Plain.', parts: [{ to: [], text: 'Plain.' }] })
    assert.equal(ids([bare, update('follow-z', bare, [[[], 'Plainer.']])]).length, 2)
  })

  test('a part being written joins the bubble above it, in its turn or the one before', () => {
    const a = ask('it is now shown', 'T5', [[['T5'], 'Good.']])
    const u = turn('', { key: 'follow-1', followUp: [a.key], isDone: false, live: '<<reply T5>>\nThe check is' })
    const g = replyGroups([a, u])
    assert.deepEqual(ids([a, u]), [[`${a.key}:0`, 'live:follow-1:0']])
    assert.ok(g.moving.has(a), 'laid out on every frame while the part is written')
    const one = turn('go', { topicId: 'T7', isDone: false, parts: [part(keyOf('go'), 0, ['T7'], 'Early.')], live: '<<reply T7>>\nAnd more' })
    assert.deepEqual(ids([one]), [[`${one.key}:0`, `live:${one.key}:0`]])
  })

  test('updates on the same message one right after the other join instead of folding; ones apart still fold', () => {
    const a = ask('run the agents', 'T1', [[['T1'], 'Both are running.']])
    const one = update('follow-a1', a, [[['T1'], 'The first is done.']], { folds: true })
    const two = update('follow-a2', a, [[['T1'], 'The second is done.']])
    const g = replyGroups([a, one, two])
    assert.equal(g.foldedInto.size, 0)
    assert.deepEqual(ids([a, one, two]), [[`${a.key}:0`, 'follow-a1:0', 'follow-a2:0']])
    // Apart (a link for you before the second's bubble): it folds, as before.
    two.steps = [step({ said: 'The report: https://ci.example.dev/r/1' })]
    assert.equal(replyGroups([a, one, two]).foldedInto.get(one), two)
    // foldedUpdates alone (no joins given) folds as it did.
    two.steps = []
    assert.equal(foldedUpdates([a, one, two]).foldedInto.get(one), two)
  })
})

describe('the bubble drawn', () => {
  const setup = () => {
    const a = ask('it is now shown', 'T5', [[['T5'], 'Good — glad it is back.']])
    const u = update('follow-1', a, [[['T5'], 'The longer one: the panel draws it again.']])
    return { a, u, turns: [a, u] }
  }

  test('one bubble, every word, a blank line between; the update has no line of its own; the latest time on the right', () => {
    const { a, turns } = setup()
    const out = draw(turns)
    const s = shown(out.lines)
    assert.equal(bubbles(s), 1)
    assert.match(s, new RegExp(`╭─ ↩ “it is now shown” ─+ ${msgTime(NOW + 121_000, NOW + 600_000)} ─╮`))
    assert.match(s, /╭─ ↩ “it is now shown” ─+ [^─]+ ─╮\n {4}│ Good — glad it is back\. +│\n {4}│ +│\n {4}│ The longer one: the panel draws it again\. +│\n {4}╰─+╯\n {6}↩ reply/)
    assert.ok(!s.includes('followed up'))
    // Each part's anchors at its own lines: a jump goes to it, reading it counts as before.
    const top = s.split('\n').findIndex(l => l.includes('╭─ ↩'))
    assert.equal(out.anchors[`part:${a.key}:0`], top)
    assert.equal(out.anchors[`partEnd:${a.key}:0`], top + 2)
    assert.equal(out.anchors['part:follow-1:0'], top + 3)
    assert.equal(out.anchors['partEnd:follow-1:0'], top + 5)
    assert.equal(out.anchors['claude:follow-1'], top + 3)
  })

  test('● new: in the tag when any part is unread, and on the line where the unread words start', () => {
    const { a, turns } = setup()
    let s = shown(draw(turns, { unread: new Set(['follow-1:0']) }).lines)
    assert.match(s, /╭─ ● new {2}↩ “it is now shown”[^\n]*\n {4}│ Good — glad it is back\. +│\n {4}│ ● new +│\n {4}│ The longer one/)
    // All new: the tag says it; no line inside.
    s = shown(draw(turns, { unread: new Set([`${a.key}:0`, 'follow-1:0']) }).lines)
    assert.match(s, /╭─ ● new {2}↩/)
    assert.ok(!/│ ● new +│/.test(s))
    // Only the first unread: the new words start at the top.
    s = shown(draw(turns, { unread: new Set([`${a.key}:0`]) }).lines)
    assert.ok(/╭─ ● new {2}↩/.test(s) && !/│ ● new +│/.test(s))
  })

  test('the row under it: reply and reactions on the latest part, copy and save all of it, mark read all of them', () => {
    const { a, u, turns } = setup()
    const got: unknown[] = []
    const out = draw(turns, {
      hover: 'part:follow-1:0',
      reply: (who, t, parts) => got.push(['reply', who, t.key, parts]),
      react: (t, e, p) => got.push(['react', t.key, e, p]),
      copy: text => got.push(['copy', text]),
      save: (anchor, who, text) => got.push(['save', anchor, who, text]),
      setRead: (ids, isRead) => got.push(['read', ids, isRead]),
    })
    const row = out.lines.find(l => plain(l).includes('⧉ copy'))!
    const click = (text: string) => row.find(sp => sp.text.startsWith(text))!.action!()
    for (const x of ['↩ reply', '👍', '⧉ copy', '☆ save', '● mark unread']) click(x)
    const all = `${a.parts![0]!.text}\n\n${u.parts![0]!.text}`
    assert.deepEqual(got, [
      ['reply', 'claude', 'follow-1', [0]],
      ['react', 'follow-1', '👍', 0],
      ['copy', all],
      ['save', 'part:follow-1:0', 'claude', all],
      ['read', [`${a.key}:0`, 'follow-1:0'], false],
    ])
    // One row only: no row under the first part, no answer row.
    assert.equal(out.lines.filter(l => plain(l).includes('↩ reply')).length, 1)
  })

  test('a reaction or a save given before they joined shows on the bubble, and a click takes it back from where it is', () => {
    const { a, turns } = setup()
    const got: unknown[] = []
    const reactions = { [`claude:${a.key}`]: [{ emoji: '👍', by: 'me' as const }] }
    const out = draw(turns, { react: (t, e, p) => got.push([t.key, e, p]), save: (anchor) => got.push(['save', anchor]) }, reactions)
    const s = shown(out.lines)
    assert.match(s, /╰─+ 👍 ─╯/)
    out.lines.find(l => plain(l).endsWith('👍 ─╯'))!.find(sp => sp.text === '👍')!.action!()
    assert.deepEqual(got, [[a.key, '👍', undefined]])
    // Saved on its first part: ★ saved, and a click unsaves that one.
    const saved = chatLines({ ...ctxOf(turns, { save: (anchor) => got.push(['save', anchor]) }), kept: { board: emptyBoard(), reactions: {}, links: {}, saved: [{ anchor: `part:${a.key}:0`, who: 'claude', text: 'x', at: NOW }] } }, 100)
    const star = saved.lines.flat().find(sp => sp.text.startsWith('★ saved'))!
    star.action!()
    assert.deepEqual(got.at(-1), ['save', `part:${a.key}:0`])
  })

  test('two parts of one turn on one message: one bubble, its row, no answer row', () => {
    const a = ask('it is now shown', 'T5', [[['T5'], 'Good.'], [['T5'], 'The longer one.']])
    const s = shown(draw([a]).lines)
    assert.equal(bubbles(s), 1)
    assert.equal(s.split('\n').filter(l => l.includes('↩ reply')).length, 1)
    assert.ok(!s.includes('reply to all'))
    // No time in the border: the ✻ Claude line above has it.
    assert.match(s, /╭─ ↩ “it is now shown” ─*╮/)
  })

  test('a part being written goes on in the bubble above, a caret at its end; a frame kept from before is not reused', () => {
    const a = ask('it is now shown', 'T5', [[['T5'], 'Good.']])
    const u = turn('', { key: 'follow-1', followUp: [a.key], isDone: false, at: NOW + 60_000, live: '<<reply T5>>\nThe check is' })
    const cache: TurnCache = { epoch: 'e1', segs: new WeakMap() }
    let s = shown(chatLines(ctxOf([a, u], { cache, isWorking: true }), 100).lines)
    assert.equal(bubbles(s), 1)
    assert.match(s, /│ Good\. +│\n {4}│ +│\n {4}│ The check is▍ +│/)
    // More words, the same epoch (only streaming changed): the bubble above has them.
    u.live = '<<reply T5>>\nThe check is green.'
    s = shown(chatLines(ctxOf([a, u], { cache, isWorking: true }), 100).lines)
    assert.match(s, /│ The check is green\.▍ +│/)
    assert.equal(bubbles(s), 1)
  })

  test('a question in it keeps its ✋ row under the bubble', () => {
    const a = ask('it is now shown', 'T5', [[['T5'], 'Good.'], [['T5'], 'Shall I merge it?']])
    const s = shown(draw([a], { waiting: new Set([`${a.key}:1`]) }).lines)
    assert.equal(bubbles(s), 1)
    assert.match(s, /╰─+╯\n {6}✋ waiting for your answer/)
  })
})

describe("the panel's rows", () => {
  test('one row per bubble: the first part listed, the others with it', () => {
    const a = ask('it is now shown', 'T5', [[['T5'], 'Good.'], [['T5'], 'The longer one.'], [['T4'], 'About T4.']])
    const of = replyGroups([a]).of
    const list = a.parts!.map(p => ({ id: p.id!, preview: p.text }))
    assert.deepEqual(rowsPerBubble(list, of), [{ id: `${a.key}:0`, preview: 'Good.', also: [`${a.key}:1`] }, { id: `${a.key}:2`, preview: 'About T4.' }])
    // A row's `also` from before never sticks.
    assert.deepEqual(rowsPerBubble([{ id: 'x', also: ['y'] }], new Map()), [{ id: 'x' }])
  })
})
