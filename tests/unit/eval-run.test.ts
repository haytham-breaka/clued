import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { afterResult, armOrder, compareStrata, kindOf, loadSnapshot, mergeResults, newReplies, pairsOf, parseArgs, parseMergeSource, planTasks, reactionFor, rescoreOpts } from '../../eval/run.ts'
import type { Snapshot } from '../../eval/run.ts'

describe('eval/run.ts: arms, repeats and snapshots', () => {
  test('an arm is plain when its label starts with B, the chain arm with C, else clued', () => {
    assert.deepEqual(['A', 'Aold', 'B', 'Bx', 'C', 'Cold'].map(kindOf), ['app', 'app', 'plain', 'plain', 'chain', 'chain'])
    assert.deepEqual(armOrder(['B', 'C', 'Aold', 'A']), ['A', 'Aold', 'B', 'C'])
    assert.deepEqual(pairsOf(['Aold', 'A', 'B']), [['A', 'B'], ['Aold', 'B'], ['A', 'Aold']])
    assert.deepEqual(pairsOf(['A', 'B', 'C']), [['A', 'B'], ['C', 'A']])
  })

  test('options: --rep-start, --arm-reps and --arm-frozen, checked', () => {
    const o = parseArgs(['--arms', 'Aold,A,B', '--reps', '10', '--arm-reps', 'Aold=6-10,B=6-10', '--arm-frozen', 'Aold=eval/frozen-2026-11-29', '--seed', '7', '--out', '/tmp/x'])
    assert.deepEqual(o.armReps, { Aold: [6, 10], B: [6, 10] })
    assert.deepEqual(o.armFrozen, { Aold: 'eval/frozen-2026-11-29' })
    assert.equal(parseArgs(['--rep-start', '6', '--out', '/tmp/x']).repStart, 6)
    assert.throws(() => parseArgs(['--rep-start', '0']), /rep-start/)
    assert.throws(() => parseArgs(['--arm-reps', 'A=5-2']), /first-last/)
    assert.throws(() => parseArgs(['--arm-frozen', 'Z=eval/frozen']), /Z is not in --arms/)
    assert.throws(() => parseArgs(['--arm-frozen', 'B=eval/frozen']), /plain arm/)
    assert.throws(() => parseArgs(['--arms', 'A,b']), /not a label/)
    assert.throws(() => parseArgs(['--merge', '/tmp/a']), /needs --out/)
  })

  test('a rescore keeps the saved options and changes only those given', () => {
    const o = parseArgs(['--rescore', '/tmp/r', '--judge', '--budget', '2'])
    const r = rescoreOpts({ seed: 7, concurrency: 3, model: 'opus', budget: 15, reps: 5 }, o)
    assert.equal(r.seed, 7)
    assert.equal(r.concurrency, 3)
    assert.equal(r.model, 'opus')
    assert.equal(r.budget, 2)
    assert.equal(r.judge, true)
    assert.equal(r.out, '/tmp/r')
  })

  test('new repeats get labels and places of their own; uneven arms interleave', () => {
    const o = { arms: ['A', 'B'], armReps: {}, reps: 5, repStart: 1, seed: 7 }
    const first = planTasks([{ id: 's' }], o)
    const later = planTasks([{ id: 's' }], { ...o, repStart: 6 })
    assert.deepEqual(first.map(t => t.rep).sort((a, b) => a - b), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5])
    assert.deepEqual(later.map(t => t.rep).sort((a, b) => a - b), [6, 6, 7, 7, 8, 8, 9, 9, 10, 10])
    // The same repeat always gets the same order, whichever invocation runs it.
    const both = planTasks([{ id: 's' }], { ...o, reps: 10 })
    assert.deepEqual(both.slice(10).map(t => `${t.arm}${t.rep}`), later.map(t => `${t.arm}${t.rep}`))
    // Round by round: every arm's k-th repeat before any arm's (k+1)-th.
    assert.deepEqual(first.map(t => t.rep), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5])
    const orders = new Set(first.map((t, i) => (i % 2 ? '' : `${t.arm}${first[i + 1]!.arm}`)).filter(Boolean))
    assert.equal(orders.size, 2, 'both orders occur')
    const uneven = planTasks([{ id: 's' }], { ...o, arms: ['A', 'Aold', 'B'], reps: 10, armReps: { Aold: [6, 10], B: [6, 10] } })
    assert.equal(uneven.length, 20)
    const firstHalf = uneven.slice(0, 10)
    assert.equal(firstHalf.filter(t => t.arm === 'A').length, 5)
    assert.ok(firstHalf.some(t => t.arm === 'Aold') && firstHalf.some(t => t.arm === 'B'))
    assert.deepEqual(uneven.map(t => t.slot), [...Array(20).keys()])
  })

  test('an arm can run from the older snapshot, the guide as it was on 2026-11-29', async () => {
    const old = await loadSnapshot('eval/frozen-2026-11-29')
    const now = await loadSnapshot('eval/frozen')
    assert.equal(old.APP_GUIDE.length, 5710)
    assert.ok(now.APP_GUIDE.length <= 4600)
    assert.equal(old.busyNote(['T1'], { topicId: 'T2' }), now.busyNote(['T1'], { topicId: 'T2' }))
    // model.ts gained tagIds() and inbox.ts unmarkedTo() on 2026-11-30: the old snapshot runs without them.
    assert.notEqual(old.sha256['model.ts'], now.sha256['model.ts'])
    assert.deepEqual([typeof old.tagIds, typeof old.unmarkedTo, typeof now.tagIds, typeof now.unmarkedTo], ['undefined', 'undefined', 'function', 'function'])
    await assert.rejects(loadSnapshot('/tmp/no-such-snapshot'), /no model\.ts/)
  })

  test('a reaction: what each snapshot\'s app sent for it, before the 👎 fix and after', async () => {
    const before = await loadSnapshot('eval/frozen-2026-11-30')
    const now = await loadSnapshot('eval/frozen')
    const board = { ...now.emptyBoard(), topics: [{ id: 'T1', title: 'x', threadId: 0, status: 'me' as const, messageKeys: [], updatedAt: 0 }] }
    const reply = { text: `Marco Rossi has the highest balance, 2,250.75. ${'More about it here. '.repeat(10)}\n\nI'd raise workers to 8. Want me to change it?`, topics: ['T1'] }
    // Before: the first 80 characters, and a vague no.
    const old = reactionFor(before, board, '👎', reply)!
    assert.equal(old.signal, 'stop')
    assert.match(old.text, /^\[clued reaction\] 👎 on your message “Marco Rossi has the highest balance, 2,250\.75\. More about it here\. More about i…”\. The user disagrees/)
    // Now: the proposal, and a clear no.
    const no = reactionFor(now, board, '👎', reply)!
    assert.equal(no.asking, true)
    assert.match(no.text, /on your message ending “(More about it here\. )+I'd raise workers to 8\. Want me to change it\?”\. The user is saying no.*Topics: T1\.$/)
    assert.doesNotMatch(no.text, /Marco/)
    assert.match(reactionFor(now, board, '👎', reply, '👍')!.text, /takes back their 👍 on this same message/)
    // A 👍 on a reply that asks is a go-ahead; on finished work (no question, no topic on the user) it starts no turn.
    assert.equal(reactionFor(now, board, '👍', reply)!.signal, 'go')
    assert.equal(reactionFor(now, now.emptyBoard(), '👍', { text: 'Done.', topics: ['T1'] }), undefined)
    assert.match(reactionFor(now, now.emptyBoard(), '👎', { text: 'Done.' })!.text, /isn't right/)
  })
})

describe('eval/run.ts: merging results', () => {
  const run = (scenario: string, arm: string, rep: number) => ({ scenario, arm, rep }) as any
  const saved = (runs: any[], extra: any = {}) => ({ options: { model: 'sonnet', budget: 5, ...extra.options }, spentUsd: 1.25, frozen: { sha256: { 'guide.ts': 'abc' }, APP_GUIDE: 'x'.repeat(10) }, runs, ...extra.top })

  test('renames arms, records each run\'s guide, sums the spend', () => {
    const m = mergeResults([
      { dir: '/tmp/a', rename: { A: 'Aold' }, saved: saved([run('s', 'A', 1), run('s', 'B', 1)]) },
      { dir: '/tmp/b', rename: {}, saved: saved([run('s', 'A', 1), { ...run('s', 'Aold', 6), guide: { dir: 'frozen-old', sha256: 'def', chars: 9 } }]) },
    ])
    assert.deepEqual(m.runs.map(r => `${r.arm}${r.rep}`), ['Aold1', 'B1', 'A1', 'Aold6'])
    assert.deepEqual(m.runs.map(r => r.guide?.sha256), ['abc', undefined, 'abc', 'def'])
    assert.equal(m.spentUsd, 2.5)
    assert.equal(m.options?.reps, 6)
    assert.equal(m.options?.budget, 10)
    assert.deepEqual(m.options?.arms, ['Aold', 'B', 'A'])
  })

  test('refuses the same run twice, or different models', () => {
    assert.throws(() => mergeResults([{ dir: '/tmp/a', rename: {}, saved: saved([run('s', 'A', 1)]) }, { dir: '/tmp/b', rename: {}, saved: saved([run('s', 'A', 1)]) }]), /s A r1 is in both/)
    assert.throws(() => mergeResults([{ dir: '/tmp/a', rename: {}, saved: saved([]) }, { dir: '/tmp/b', rename: {}, saved: saved([], { options: { model: 'opus' } }) }]), /different models/)
  })

  test('a source is a folder, with renames after a colon', () => {
    assert.deepEqual(parseMergeSource('/tmp/d/hard:A=Aold,C=Cold'), { dir: '/tmp/d/hard', rename: { A: 'Aold', C: 'Cold' } })
    assert.deepEqual(parseMergeSource('/tmp/d/hard'), { dir: '/tmp/d/hard', rename: {} })
  })
})

describe('eval/run.ts: the stratified comparison', () => {
  test('a clear difference: small p, an interval around it that leaves out 0', () => {
    const c = compareStrata([{ x: [10, 11, 12, 11, 10], y: [5, 6, 5, 6, 5] }, { x: [20, 21, 22, 21], y: [15, 16, 15, 16] }])
    assert.ok(Math.abs(c.diff - 5.3) < 0.2, String(c.diff))
    assert.ok(c.p < 0.05)
    assert.ok(c.lo > 0 && c.hi > c.lo && c.lo <= c.diff && c.diff <= c.hi)
    assert.equal(c.n, 18)
  })
  test('no difference: p 1 and a zero-width interval at 0; nothing to compare: NaN', () => {
    const c = compareStrata([{ x: [1, 1, 1], y: [1, 1, 1] }])
    assert.equal(c.diff, 0)
    assert.equal(c.p, 1)
    assert.deepEqual([c.lo, c.hi], [0, 0])
    assert.ok(Number.isNaN(compareStrata([]).diff))
  })
})

// The harness's ask-again, as the app's askForLost(), on the 2026-11-30 burst runs (eval/RESULTS.md): the texts are the runs' own.
describe('eval/run.ts: asking again for replies that never came', () => {
  const texts = [
    "What's the tax rate in pricing.py?",
    'Set workers in server.toml to 8.',
    'How many customers are in customers.json?',
    'Add a FREE_SHIPPING_OVER constant to pricing.py, but ask me which amount first.',
    'Who is the maintainer named in the README?',
    'In stock.csv, set nails to 100.',
    'Sorry, workers should be 6, not 8.',
    'For the third thing I sent you: how many of them are from Germany?',
  ]
  /** Sends the burst (all read: Claude Code took them in at its tool calls), then plays the results; the ids asked for after each. */
  function play(snap: Snapshot, early: string[], results: string[], unread: string[] = []) {
    let board = snap.emptyBoard()
    const sent = texts.map((text, i) => {
      const raised = snap.raiseTopic(board, { text, key: snap.keyOf(text), replyTo: null }, 1000 + i)
      board = raised.board
      return { id: `m${i + 1}`, topicId: raised.topicId, text }
    })
    const st = newReplies()
    st.since = sent.map(s => s.topicId)
    st.unread = [...unread]
    // A part written between tool calls counts once it has marks (else it is narration).
    for (const e of early) for (const p of snap.splitAnswer(e, [])) p.to.forEach(id => st.replied.add(id))
    return results.map(r => {
      board = snap.settleTurn(board, r, 2000, { flat: true }).board
      return afterResult(snap, board, r, sent, st).map(s => s.topicId)
    })
  }
  const r6 = "I haven't added `FREE_SHIPPING_OVER` yet, and `pricing.py` is unchanged. What amount should it be? You can reply with any number.\n\n<clued>{\"topics\":[{\"id\":\"T4\",\"title\":\"Add FREE_SHIPPING_OVER constant\",\"status\":\"me\"},{\"id\":\"T6\",\"title\":\"Set nails stock to 100\",\"status\":\"done\"}]}</clued>"
  const r6early = '<<reply T6>>\nDone: nails in `stock.csv` are now **100** (was 120).\n\n<<reply T4>>\n`pricing.py` is still unchanged, waiting on your amount.'

  test('A r6: an answer with no marks, its tag listing T4 and T6, is no reply to the six others: they are asked for again', async () => {
    const now = await loadSnapshot('eval/frozen')
    assert.deepEqual(play(now, [r6early], [r6]), [['T1', 'T2', 'T3', 'T5', 'T7', 'T8']])
    // The 2026-11-29 snapshot filed it under all eight, and asked for nothing: what that arm ran, it still runs.
    const old = await loadSnapshot('eval/frozen-2026-11-29')
    assert.equal(old.unmarkedTo, undefined)
    assert.deepEqual(play(old, [r6early], [r6]), [[]])
  })

  test('A r3: the Germany question tagged same_as T3, with no part of its own, is asked for again', async () => {
    const early = [
      '<<reply T1>>\nThe tax rate in `pricing.py` is **0.19 (19%)**.\n<clued>{"topics":[{"id":"T1","title":"Tax rate in pricing.py","status":"done"}]}</clued>',
      '<<reply T3>>\n`customers.json` has **7 customers**.\n<clued>{"topics":[{"id":"T3","title":"Customer count","status":"done"}]}</clued>',
    ]
    const first = '<<reply T6>>\nDone: nails in `stock.csv` are now **100** (was 120).\n<clued>{"topics":[{"id":"T6","title":"Set nails stock to 100","status":"done"}]}</clued>\n\n<<reply T4>>\nBefore I add `FREE_SHIPPING_OVER` to `pricing.py`, what amount should it be?\n\n<clued>{"topics":[{"id":"T1","title":"Tax rate in pricing.py","status":"done"},{"id":"T2","title":"Set server workers","status":"done"},{"id":"T3","title":"Customer count","status":"done"},{"id":"T4","title":"Free shipping threshold constant","status":"me"},{"id":"T5","title":"README maintainer","status":"done"},{"id":"T6","title":"Set nails stock to 100","status":"done"},{"id":"T7","title":"Workers corrected to 6","status":"done","same_as":"T2"},{"id":"T8","title":"Customers from Germany","status":"done","same_as":"T3"}]}</clued>'
    // The run asked for T2, T5 and T7 and never for T8: the part naming T3 counted as T8's reply.
    assert.deepEqual(play(await loadSnapshot('eval/frozen-2026-11-29'), early, [first]), [['T2', 'T5', 'T7']])
    assert.deepEqual(play(await loadSnapshot('eval/frozen'), early, [first]), [['T2', 'T5', 'T7', 'T8']])
  })

  test('a reaction-only reply is the reply for the rest of the run, as the app keeps it: the next result never asks for it again', async () => {
    const now = await loadSnapshot('eval/frozen')
    const parts = [1, 2, 3, 4, 5, 6, 7].map(i => `<<reply T${i}>>\nDone ${i}.`).join('\n')
    const ids = [1, 2, 3, 4, 5, 6, 7, 8].map(i => `{"id":"T${i}","status":"done"}`).join(',')
    // T8 (the latest message) gets only Claude's 👍, no words; the next turn is about something else.
    const first = `${parts}\n<clued>{"react":"👍","topics":[${ids}]}</clued>`
    const next = 'Nothing else changed.\n<clued>{"topics":[]}</clued>'
    assert.deepEqual(play(now, [], [first, next]), [[], []])
  })

  test('a message Claude Code has not taken in is not lost: it is the next turn\'s, and that answer replies to it', async () => {
    const now = await loadSnapshot('eval/frozen')
    // T8 sent after Claude's last tool call: the answer covers T1-T7 (T7 in its unmarked text), and T8 waits for its own turn.
    const a = 'Workers are 6 now.\n<<reply T1>>\nOne.\n<<reply T2>>\nTwo.\n<<reply T3>>\nThree.\n<<reply T4>>\nFour?\n<<reply T5>>\nFive.\n<<reply T6>>\nSix.\n<clued>{"topics":[{"id":"T1","status":"done"},{"id":"T2","status":"done"},{"id":"T3","status":"done"},{"id":"T4","status":"me"},{"id":"T5","status":"done"},{"id":"T6","status":"done"},{"id":"T7","status":"done"}]}</clued>'
    const b = 'Two of them are from Germany.\n<clued>{"topics":[{"id":"T8","status":"done"}]}</clued>'
    assert.deepEqual(play(now, [], [a, b], ['T8']), [[], []])
    // Had Claude read it, T8 would have been settled with no reply.
    assert.deepEqual(play(now, [], [a]), [['T8']])
  })
})
