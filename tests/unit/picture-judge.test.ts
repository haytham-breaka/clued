import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { answerBlocks, askOf, madeBySkill, pairsOf, pairTable, parseJson, picturesOf, ratingTable, savedName, shuffled, sideScore } from '../../eval/picture-judge-core.ts'
import type { Block, Picture } from '../../eval/picture-judge-core.ts'
import type { CovRun, CovScenario } from '../../eval/coverage-core.ts'

const sc: CovScenario = {
  id: 'img-arch', set: 'images', about: '', checks: [],
  messages: [
    { id: 'm1', send: 'start', image: 'avoid', text: 'What port?', good: '8081' },
    { id: 'm2', send: 'idle', image: 'want', text: 'Big picture?', good: 'api calls pricing' },
  ],
}
const run = (arm: string, rep: number, over: Partial<CovRun> = {}): CovRun => ({
  scenario: 'img-arch', set: 'images', arm, rep, startedAt: '', wallMs: 1, timedOut: false,
  sent: [{ id: 'm1', t: 0, kind: 'text', shown: 'What port?', midTurn: false }, { id: 'm2', t: 100, kind: 'text', shown: 'Big picture?', midTurn: false }],
  texts: [], tools: [], results: [], side: [], restarts: [], watched: [], images: {}, mermaid: {}, checks: [], costUsd: 0, stderr: '', agents: { launched: [], sendTo: [], ids: [] }, ...over,
})

describe('eval/picture-judge-core.ts', () => {
  test('the pictures of a run: Mermaid blocks, and images the skill exported or not; none from a message that needed none', () => {
    const r = run('As2', 3, {
      texts: [
        { t: 10, text: 'Port 8081.\n```mermaid\ngraph LR\n a-->b\n```', sub: false },
        { t: 150, text: '<<reply T2>>\n![arch](/tmp/d/shop.png)\n\n```mermaid\ngraph TD\n api-->pricing\n```\n![chart](/tmp/c.png)\n![gone](/tmp/gone.png)\n<clued>{"topics":[]}</clued>', sub: false },
      ],
      tools: [{ t: 120, name: 'Bash', sub: false, input: '{"command":"python3 ~/.claude/skills/diagram-design/scripts/export_png.py /tmp/d/shop.html /tmp/d/shop.png"}' }],
      images: { '/tmp/d/shop.png': { path: '/tmp/d/shop.png', exists: true, bytes: 9 }, '/tmp/c.png': { path: '/tmp/c.png', exists: true, bytes: 9 }, '/tmp/gone.png': { path: '/tmp/gone.png', exists: false, bytes: 0 } },
    })
    const ps = picturesOf(sc, r)
    assert.deepEqual(ps.map(p => [p.id, p.maker, p.file]), [
      ['img-arch-As2-r3-m2-1', 'mermaid', undefined],
      ['img-arch-As2-r3-m2-2', 'skill', 'images/img-arch-As2-r3/_tmp_d_shop.png'],
      ['img-arch-As2-r3-m2-3', 'skill', 'images/img-arch-As2-r3/_tmp_c.png'],
    ])
    assert.equal(ps[0]!.src, 'graph TD\n api-->pricing')
    // Without the skill in the answer, an image is just an image.
    assert.deepEqual(picturesOf(sc, { ...r, tools: [] }).map(p => p.maker), ['mermaid', 'image', 'image'])
    // With `all`, the message that needed no picture counts too.
    assert.equal(picturesOf(sc, r, true).length, 4)
    assert.equal(picturesOf(sc, run('A', 1, { sent: [] })).length, 0)
    assert.equal(savedName('/tmp/a b/c.png'), '_tmp_a_b_c.png')
    assert.ok(madeBySkill(r, 100, Infinity))
    assert.ok(!madeBySkill(r, 130, Infinity))
  })

  test('pairs: one picture per run on each side, matched by repeat, the sides in a seeded order', () => {
    const pic = (arm: string, rep: number, maker: Picture['maker'], n = 1): Picture => ({ id: `${arm}-${rep}-${n}`, scenario: 'img-arch', arm, rep, msg: 'm2', maker, src: 'x' })
    const pics = [pic('As2', 1, 'skill'), pic('As2', 1, 'mermaid', 2), pic('As2', 2, 'mermaid'), pic('A', 1, 'mermaid'), pic('A', 2, 'mermaid'), pic('A', 3, 'mermaid')]
    const ps = pairsOf(pics, 'As2', 'A', 7)
    assert.equal(ps.length, 2)
    for (const p of ps) {
      const mine = p.a.arm === 'As2' ? p.a : p.b
      const theirs = p.a.arm === 'As2' ? p.b : p.a
      assert.equal(theirs.arm, 'A')
      assert.equal(mine.rep, theirs.rep)
    }
    // Only the skill's pictures.
    assert.deepEqual(pairsOf(pics, 'As2', 'A', 7, 'skill').map(p => [p.a.id, p.b.id].sort()), [['A-1-1', 'As2-1-1']])
    // The same seed, the same order; no base pictures, no pairs.
    assert.deepEqual(pairsOf(pics, 'As2', 'A', 7), ps)
    assert.deepEqual(pairsOf(pics, 'As2', 'B', 7), [])
    // A side picked by repeat when the base has fewer runs.
    assert.equal(pairsOf([pic('As2', 5, 'skill'), pic('A', 1, 'mermaid')], 'As2', 'A', 1).length, 1)
    assert.deepEqual(shuffled([1, 2, 3, 4], 3).sort(), [1, 2, 3, 4])
    assert.deepEqual(shuffled([1, 2, 3, 4], 3), shuffled([1, 2, 3, 4], 3))
  })

  test('an answer as the user sees it: text and pictures in order, marks and topic ids left out', () => {
    const img = (kind: 'mermaid' | 'image', src: string): Block => ({ type: 'text', text: `<${kind}:${src}>` })
    const b = answerBlocks('<<reply T1>>\nRevenue grew (T1).\n\n```mermaid\nxychart-beta\n  bar [1,2]\n```\nJuly dipped.\n![c](/tmp/c.png)\n<clued>{"topics":[]}</clued>', img)
    assert.deepEqual(b, [
      { type: 'text', text: 'Revenue grew.' },
      { type: 'text', text: '<mermaid:xychart-beta\n  bar [1,2]>' },
      { type: 'text', text: 'July dipped.' },
      { type: 'text', text: '<image:/tmp/c.png>' },
    ])
    assert.deepEqual(answerBlocks('Just text.', img), [{ type: 'text', text: 'Just text.' }])
    assert.match(askOf(sc, 'm2'), /^The user asked: Big picture\?\nWhat a good answer gets right: api calls pricing$/)
    assert.match(askOf(sc, 'nope'), /The user asked: \n/)
  })

  test('verdicts: JSON in a fence or not, which side won, and the tables', () => {
    assert.deepEqual(parseJson('```json\n{"overall":"1"}\n```'), { overall: '1' })
    assert.equal(parseJson('no json'), undefined)
    assert.equal(parseJson('{broken'), undefined)
    assert.deepEqual([sideScore('1', true), sideScore('1', false), sideScore('2', false), sideScore('same', true), sideScore(undefined, true)], [1, -1, 1, 0, 0])
    const p = (arm: string): Picture => ({ id: arm, scenario: 'img-arch', arm, rep: 1, msg: 'm2', maker: arm === 'A' ? 'mermaid' : 'skill', src: '' })
    const rt = ratingTable([
      { pic: p('A'), rating: { readability: 4, layout: 3, contrast: 5, accuracy: 4, overall: 3 } },
      { pic: p('A'), rating: { readability: 2, layout: 3, contrast: 5, accuracy: 4, overall: 4 } },
      { pic: p('As2'), rating: { readability: 5, layout: 5, contrast: 4, accuracy: 5, overall: 5 } },
      { pic: p('As2') },
    ])
    assert.match(rt, /\| img-arch \| A \| mermaid \| 2 \| 3\.0 \| 3\.0 \| 5\.0 \| 4\.0 \| 3\.5 \|/)
    assert.match(rt, /\| img-arch \| As2 \| skill \| 1 \| 5\.0 \| 5\.0 \| 4\.0 \| 5\.0 \| 5\.0 \|/)
    const pt = pairTable([
      { pair: { a: p('As2'), b: p('A'), scenario: 'img-arch', msg: 'm2' }, verdict: { overall: '1', readability: 'same', layout: '1', contrast: '2' } },
      { pair: { a: p('A'), b: p('As2'), scenario: 'img-arch', msg: 'm2' }, verdict: { overall: '2', readability: '1', layout: 'same', contrast: 'same' } },
      { pair: { a: p('A'), b: p('As2'), scenario: 'img-arch', msg: 'm2' } },
    ], 'As2')
    assert.match(pt, /\| img-arch \| 2 \| overall \| 2 \| 0 \| 0 \|/)
    assert.match(pt, /\| img-arch \| 2 \| readability \| 0 \| 1 \| 1 \|/)
    assert.match(pt, /\| img-arch \| 2 \| contrast \| 0 \| 1 \| 1 \|/)
  })
})
