// eval/long-core.ts: the long sessions' generator (deterministic, 40-60 messages, /compact in the middle,
// facts read from the fixture) and the split of a run's scores before and after its compaction; and the
// long set's options in eval/run.ts.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { annotateCheck, changelogShippingTax, compactionContext, cutOf, DOC_FACTS, generate, generateSet, loadFacts, LONG_SET, moneyRe, pairedDiff, phaseOf, phaseStats, PLANTED, plural, priceRe, intRe, toml } from '../../eval/long-core.ts'
import type { PhaseMsg, PhaseRun } from '../../eval/long-core.ts'
import { LONG_DEFAULTS, parseArgs } from '../../eval/run.ts'

const EVAL = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'eval')
const facts = loadFacts()

describe('eval/long-core.ts: the long scenarios', () => {
  test('the same seed gives the same scenario; another seed another one', () => {
    const a = generate(facts, { id: 'x', seed: 7, n: 44 })
    assert.deepEqual(generate(facts, { id: 'x', seed: 7, n: 44 }), a)
    assert.notDeepEqual(generate(facts, { id: 'x', seed: 8, n: 44 }).messages.map(m => m.text), a.messages.map(m => m.text))
    assert.throws(() => generate(facts, { id: 'x', seed: 1, n: 30 }), /40 to 60/)
  })

  test('scenarios-long.json is what the generator writes (node eval/long-core.ts --write)', () => {
    assert.equal(readFileSync(join(EVAL, 'scenarios-long.json'), 'utf8'), JSON.stringify(generateSet(facts), null, 2) + '\n')
  })

  for (const spec of [...LONG_SET, { id: 'odd', seed: 3, n: 60 }, { id: 'short', seed: 9, n: 40 }])
    test(`${spec.id}: ${spec.n} messages, /compact in the middle, every message with a fact, checks on real messages`, () => {
      const sc = generate(facts, spec)
      const ms = sc.messages
      assert.equal(ms.length, spec.n)
      assert.deepEqual(ms.map(m => m.id), ms.map((_, i) => `m${i + 1}`))
      assert.equal(ms[0]!.send, 'start')
      assert.equal(ms.filter(m => m.send === 'start').length, 1)
      const cut = ms.findIndex(m => m.id === sc.compactBefore)
      assert.equal(cut, Math.floor(spec.n / 2))
      // /compact waits for idle, so the message after it is sent when Claude is idle.
      assert.equal(ms[cut]!.send, 'idle')
      for (const m of ms) {
        assert.ok(m.expect.length > 0, `${m.id} has no fact`)
        for (const e of m.expect) assert.doesNotThrow(() => new RegExp(e.re, 'i'))
        if (m.send === 'after') assert.ok(m.delayMs! > 0)
      }
      // Long chains, with messages sent while they run.
      const chains = ms.filter(m => m.kind === 'chain')
      assert.ok(chains.length >= (spec.n >= 50 ? 4 : 3))
      for (const c of chains) {
        const next = ms[ms.indexOf(c) + 1]
        if (c.id !== ms.at(-1)!.id) assert.equal(next?.send, 'afterTool', `${c.id} is followed by a message sent while it runs`)
      }
      assert.ok(ms.filter(m => m.send === 'afterTool').length >= 4)
      // A correction and questions about the first half come after the compaction.
      const after = ms.slice(cut)
      assert.ok(after.some(m => m.kind === 'correction'))
      assert.ok(after.some(m => m.kind === 'reference'))
      const recalls = after.filter(m => m.recalls)
      assert.ok(recalls.length >= 3)
      for (const r of recalls) assert.ok(ms.findIndex(m => m.id === r.recalls) < cut, `${r.id} recalls ${r.recalls}, from before the compaction`)
      for (const c of sc.checks) assert.ok(ms.some(m => m.id === c.msg), `check ${c.name} is on ${c.msg}`)
      assert.equal(new Set(ms.map(m => m.text)).size, ms.length, 'no message asked twice')
    })

  test('facts come from the fixture: prices, stock, countries, config, TODOs', () => {
    assert.equal(facts.products.length, 36)
    assert.equal(facts.todos, 5)
    assert.equal(facts.config.staging['server.port'], '8081')
    assert.equal(facts.config.production['database.host'], 'db-prod-1.internal')
    assert.deepEqual(toml('[a]\nx = 1 # note\ny = "s"\n'), { 'a.x': '1', 'a.y': 's' })
    const sc = generate(facts, LONG_SET[0]!)
    for (const m of sc.messages.filter(x => x.kind === 'lookup-price')) {
      const p = facts.products.find(x => m.text.includes(x.name))!
      assert.match(`It costs $${p.price.toFixed(2)}.`, new RegExp(m.expect[0]!.re))
    }
    const low = sc.messages.find(m => m.text.startsWith('Add low_stock_report'))!
    assert.deepEqual(low.expect.map(e => e.name), facts.products.filter(p => p.stock <= p.reorderAt).map(p => p.sku).sort())
  })

  test('the regexes take an amount as replies write it, and nothing else', () => {
    const re = new RegExp(moneyRe(74737.97))
    for (const ok of ['74,737.97', '74737.97', '$74,738', 'about 74,737']) assert.match(ok, re)
    for (const no of ['174,737.97', '74,737.5', '7473']) assert.doesNotMatch(no, re)
    assert.match('$9.66', new RegExp(priceRe(9.66)))
    assert.doesNotMatch('19.66', new RegExp(priceRe(9.66)))
    assert.match('12 left', new RegExp(intRe(12)))
    for (const no of ['112', '12.5', '1,12']) assert.doesNotMatch(no, new RegExp(intRe(12)))
    assert.deepEqual(['Torque Wrench', 'Chef Knife', 'Stir Sticks', 'Trowel'].map(plural), ['Torque Wrenches', 'Chef Knives', 'Stir Sticks', 'Trowels'])
  })

  test('the docs hold the planted facts; and the shipping and tax versions in the changelog since v2.0.0', () => {
    for (const d of Object.values(DOC_FACTS)) {
      const text = readFileSync(join(EVAL, 'fixture-long', d.file), 'utf8')
      assert.ok(text.includes(d.text), `${d.text} in ${d.file}`)
      assert.match(d.text, new RegExp(d.re))
    }
    assert.deepEqual(facts.shippingTaxSince2, ['2.8.0', '2.6.1', '2.4.2', '2.3.0', '2.1.3'])
    assert.deepEqual(changelogShippingTax('# C\n\n## v2.0.1\n- Tax: x\n- Other\n\n## v1.9.0\n- Shipping: y\n\n## v2.0.0\n- Auth: z\n'), ['2.0.1'])
    assert.deepEqual(facts.functions['shipping.py'], ['rate_for'])
  })

  test('the annotation check fails on the fixture as shipped and passes once each function has a docstring and hints', () => {
    const dir = mkdtempSync(join(tmpdir(), 'long-annotate-'))
    try {
      cpSync(join(EVAL, 'fixture-long'), dir, { recursive: true })
      const run = () => spawnSync('python3', ['-c', annotateCheck({ 'shipping.py': ['rate_for'], 'gone.py': [] })], { cwd: dir }).status
      assert.equal(run(), 1)
      writeFileSync(join(dir, 'shop', 'shipping.py'), 'def rate_for(subtotal: float, country: str) -> float:\n    """Shipping."""\n    return 0.0\n')
      assert.equal(run(), 0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('the planted bugs fail exactly the tests PLANTED names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'long-fixture-'))
    try {
      cpSync(join(EVAL, 'fixture-long'), dir, { recursive: true })
      const r = spawnSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } })
      const failed = [...r.stderr.matchAll(/^FAIL: (\w+)/gm)].map(m => m[1]).sort()
      assert.deepEqual(failed, PLANTED.flatMap(p => p.tests).sort())
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('eval/long-core.ts: before and after the compaction', () => {
  const run: PhaseRun = {
    arm: 'A',
    sent: [{ id: 'm1', t: 10, topicId: 'T1', midTurn: false }, { id: 'm2', t: 50, topicId: 'T2', midTurn: true }, { id: 'm3', t: 200, topicId: 'T3', midTurn: false }, { id: 'm4', t: 300, topicId: 'T4', midTurn: false }],
    results: [{ t: 60, text: 'a <tag T1 T9>' }, { t: 250, text: 'b <tag T3 T7 T8>' }, { t: 320, text: 'c' }],
    compactions: [{ t: 100, trigger: 'manual', preTokens: 52000 }, { t: 280, trigger: 'auto', preTokens: 40000 }],
    compactedAt: 100,
    retries: [{ t: 60, ids: ['T2'] }, { t: 330, ids: ['T3', 'T4'] }],
    calls: [{ t: 20, sub: false, context: 20000 }, { t: 90, sub: false, context: 50000 }, { t: 95, sub: true, context: 90000 }, { t: 210, sub: false, context: 12000 }, { t: 310, sub: false, context: 18000 }],
  }
  const m = (id: string, ok: boolean, extra: Partial<PhaseMsg> = {}): PhaseMsg => ({ id, addressedFinal: ok, addressedAny: ok, attributed: ok, inTag: ok, named: false, ...extra })
  const msgs = [m('m1', true, { checksOk: true }), m('m2', false), m('m3', true), m('m4', false, { checksOk: false, addressedAny: true })]
  const tagIds = (text: string) => /<tag ([^>]*)>/.exec(text)?.[1]!.split(' ') ?? []

  test('a message goes with the phase it was sent in, split at the /compact', () => {
    assert.equal(cutOf(run), 100)
    assert.equal(cutOf({ compactions: [{ t: 5, trigger: 'auto' }, { t: 9, trigger: 'manual' }] }), 9)
    assert.equal(cutOf({ compactions: [{ t: 5, trigger: 'auto' }] }), 5)
    assert.equal(cutOf({}), undefined)
    assert.equal(phaseOf(100, 100), 'before')
    assert.equal(phaseOf(101, 100), 'after')
    assert.equal(phaseOf(5000, undefined), 'before')
  })

  test('per phase: answered, attributed, checks, tags, asks again, made-up ids, the judge and context', () => {
    const judge = [{ id: 'U1', answered: 2, correct: true, clear: 2 }, { id: 'U2', answered: 0, correct: false, clear: 0, misattributed: true }, { id: 'U3', answered: 2, correct: true, clear: 1 }, { id: 'U4', answered: 1, correct: true, clear: 2 }]
    const s = phaseStats(run, msgs, { isApp: true, shown: x => x.addressedFinal, tagIds, judge })
    assert.equal(s.before.messages, 2)
    assert.equal(s.after.messages, 2)
    assert.equal(s.before.answered, 0.5)
    assert.equal(s.after.attributed, 0.5)
    assert.equal(s.before.checks, 1)
    assert.equal(s.after.checks, 0)
    assert.equal(s.after.neverAnswered, 0)
    assert.equal(s.before.neverAnswered, 1)
    assert.equal(s.before.askedAgain, 1)
    assert.equal(s.after.askedAgain, 2)
    assert.equal(s.before.badTagIds, 1)
    assert.equal(s.after.badTagIds, 2)
    assert.equal(s.before.judgeAnswered, 0.5)
    assert.equal(s.before.judgeMisattributed, 1)
    assert.equal(s.after.judgeClear, 0.5)
    assert.equal(s.before.contextPeak, 50000, 'agents\' calls are left out')
    assert.equal(s.after.contextMean, 15000)
    const plain = phaseStats({ ...run, arm: 'B' }, msgs, { isApp: false, shown: x => x.addressedFinal, tagIds })
    assert.ok(Number.isNaN(plain.after.inTag) && Number.isNaN(plain.after.askedAgain) && Number.isNaN(plain.after.judgeCorrect))
    assert.deepEqual(compactionContext(run), { before: 50000, after: 12000, preTokens: 52000 })
    assert.deepEqual(compactionContext({ ...run, compactions: [], compactedAt: undefined }), {})
  })

  test('after − before within runs, with a bootstrap interval', () => {
    const d = pairedDiff([[1, 0.5], [1, 0.7], [0.9, 0.6], [NaN, 1]])
    assert.equal(d.n, 3)
    assert.ok(Math.abs(d.diff - -0.3667) < 1e-3)
    assert.ok(d.lo <= d.diff && d.diff <= d.hi)
    assert.equal(pairedDiff([]).n, 0)
  })
})

describe('eval/run.ts: the long set', () => {
  test('--set long gives more turns, time and cap per run unless given; --autocompact-pct is a percentage', () => {
    const o = parseArgs(['--set', 'long', '--out', '/tmp/x'])
    assert.equal(o.maxTurns, LONG_DEFAULTS.maxTurns)
    assert.equal(o.timeoutMs, LONG_DEFAULTS.timeoutMs)
    assert.equal(o.runCap, LONG_DEFAULTS.runCap)
    const given = parseArgs(['--set', 'long', '--max-turns', '20', '--run-cap', '2', '--timeout-min', '30', '--out', '/tmp/x'])
    assert.deepEqual([given.maxTurns, given.runCap, given.timeoutMs], [20, 2, 30 * 60 * 1000])
    assert.equal(parseArgs(['--out', '/tmp/x']).maxTurns, 12)
    assert.equal(parseArgs(['--set', 'long', '--autocompact-pct', '5', '--out', '/tmp/x']).autocompactPct, 5)
    assert.throws(() => parseArgs(['--autocompact-pct', '0']), /percentage/)
    assert.throws(() => parseArgs(['--autocompact-pct', '150']), /percentage/)
    assert.equal(parseArgs(['--model', 'haiku', '--judge-model', 'sonnet', '--out', '/tmp/x']).judgeModel, 'sonnet')
  })
})
