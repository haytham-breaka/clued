import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { armOrder, compareStrata, kindOf, loadSnapshot, mergeResults, pairsOf, parseArgs, parseMergeSource, planTasks, rescoreOpts } from '../../eval/run.ts'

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
    assert.ok(now.APP_GUIDE.length < 4500)
    assert.equal(old.busyNote(['T1'], { topicId: 'T2' }), now.busyNote(['T1'], { topicId: 'T2' }))
    assert.equal(old.sha256['model.ts'], now.sha256['model.ts'])
    await assert.rejects(loadSnapshot('/tmp/no-such-snapshot'), /no model\.ts/)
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
