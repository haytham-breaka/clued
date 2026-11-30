import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { encodePng } from '../../app/png.ts'
import { continueText } from '../../app/tasks.ts'
import { agentViewNote, appReaction, answerTo, runsArm, skillIn, usesDiagramSkill, continueTextOf, drawable, failures, goodImage, heardLine, imageInfo, isApp, judgePrompt, kindOf, localPathOf, metrics, rendered, score, shaOf, summary, tagReact, transcript, visualsOf } from '../../eval/coverage-core.ts'
import type { CovRun, CovScenario, Row } from '../../eval/coverage-core.ts'
import { armGuides, guideOf } from '../../eval/coverage.ts'
import { appGuide } from '../../eval/frozen/guide.ts'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const png = (w: number, h: number, px: (x: number, y: number) => [number, number, number, number]) => {
  const data = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(px(x, y), (y * w + x) * 4)
  return encodePng({ width: w, height: h, data })
}
const run = (over: Partial<CovRun> = {}): CovRun => ({
  scenario: 's', set: 'images', arm: 'A', rep: 1, startedAt: '', wallMs: 1000, timedOut: false, sent: [], texts: [], tools: [], results: [], side: [], restarts: [],
  watched: [], images: {}, mermaid: {}, checks: [], costUsd: 0.5, stderr: '', agents: { launched: [], sendTo: [], ids: [] }, ...over,
})

describe('eval/coverage-core.ts', () => {
  test('arms: A clued, As clued with the skill, B plain', () => {
    assert.deepEqual(['A', 'As', 'B', 'Bx'].map(kindOf), ['app', 'app-skill', 'plain', 'plain'])
    assert.deepEqual(['A', 'As', 'B'].map(isApp), [true, true, false])
    // Variants of an arm run where the arm runs: Ac as A, As2 as As, Bx as B; none of another kind.
    assert.deepEqual(['A', 'Ac', 'As', 'As2', 'B', 'Bx'].map(a => runsArm({ arms: ['A', 'As', 'B'] }, a)), [true, true, true, true, true, true])
    assert.deepEqual(['A', 'Ac', 'As', 'As2', 'B'].map(a => runsArm({ arms: ['A', 'B'] }, a)), [true, true, false, false, true])
    assert.equal(runsArm({}, 'As9'), true)
  })

  test('an arm with a guide of its own (--arm-guide), else the frozen guide; a plain arm appends none', () => {
    const d = mkdtempSync(join(tmpdir(), 'cov-guide-'))
    writeFileSync(join(d, 'g.txt'), '  My guide.\n')
    const o = { armGuide: armGuides(`As2=${join(d, 'g.txt')},Ac=${join(d, 'g.txt')}`) }
    assert.deepEqual(Object.keys(o.armGuide), ['As2', 'Ac'])
    assert.deepEqual(guideOf('As2', o), { text: 'My guide.', from: join(d, 'g.txt') })
    assert.deepEqual(guideOf('A', o), { text: appGuide(false), from: 'eval/frozen/guide.ts' })
    assert.deepEqual(guideOf('As', o), { text: appGuide(true), from: 'eval/frozen/guide.ts' })
    assert.deepEqual(guideOf('B', o), { text: '', from: '' })
    assert.throws(() => armGuides('Bx=/tmp/g.txt'), /plain arm/)
    assert.throws(() => armGuides('As2'), /ARM=file/)
  })

  test('the diagram-design skill: used through the Skill tool or its scripts, counted per message', () => {
    assert.ok(usesDiagramSkill({ t: 0, name: 'Skill', sub: false, input: '{"skill":"diagram-design"}' }))
    assert.ok(usesDiagramSkill({ t: 0, name: 'Bash', sub: false, input: '{"command":"python3 ~/.claude/skills/diagram-design/scripts/export_png.py a.html a.png"}' }))
    assert.ok(!usesDiagramSkill({ t: 0, name: 'Skill', sub: false, input: '{"skill":"dataviz"}' }))
    const r = imgRun('As2')
    r.tools = [{ t: 20, name: 'Skill', sub: false, input: '{"skill":"diagram-design"}' }]
    assert.deepEqual([skillIn(r, 'm1'), skillIn(r, 'm2'), skillIn(r, 'nope')], [true, false, false])
    const s = score(imgSc, r)
    assert.deepEqual(s.messages.map(m => m.skill), [true, false])
    const m = metrics({ sc: imgSc, run: r, score: s })
    assert.deepEqual([m.wantSkill, m.avoidSkill, m.wantMermaid, m.wantImage], [1, 0, 1, 1])
  })

  test('a reaction as the app takes it: 👍 on a question goes ahead, on a statement is only heard; 👎 and ❓ always ask', () => {
    const go = appReaction('👍', 'The fix: multiply by (1 - pct/100). Shall I apply it?\n<clued>{"topics":[{"id":"T1","status":"me"}]}</clued>', false, ['T1'])
    assert.equal(go.signal, 'go')
    assert.match(go.prompt!, /^\[clued reaction\] 👍 on your message “The fix: multiply by \(1 - pct\/100\)\. Shall I apply it\?”\. The user is saying yes: go ahead as you proposed\. Topics: T1\.$/)
    // Its topic waits on the user: a go-ahead too, whatever the last words.
    assert.equal(appReaction('👍', 'The fix is ready to apply.', true, ['T1']).signal, 'go')
    const fyi = appReaction('👍', 'The fix is ready to apply.', false, ['T1'])
    assert.deepEqual(fyi, { signal: 'fyi', heard: '👍 on your message “The fix is ready to apply.”' })
    assert.equal(appReaction('👎', 'Done.', false, []).signal, 'stop')
    assert.match(appReaction('👎', 'Done.', false, []).prompt!, /The user says this result isn't right/)
    assert.match(appReaction('👎', 'Fixed the test. Shall I also bump the version?', false, []).prompt!, /on your message ending “Fixed the test\. Shall I also bump the version\?”\. The user is saying no/)
    assert.match(appReaction('❓', 'Done.', false, []).prompt!, /Explain it again, more simply and briefly\.$/)
    assert.equal(appReaction('🎉', 'Shall I?', false, []).signal, 'fyi')
    assert.equal(heardLine(['🎉 on your message “Done.”']), 'Since your last reply the user reacted: 🎉 on your message “Done.”. Mention it only if it matters.')
  })

  test('▶ continue sends what app/tasks.ts continueText() sends', () => {
    const a = { taskId: 'a1b2', cut: 'reload' } as Parameters<typeof continueText>[0]
    assert.equal(continueTextOf('James', 'a1b2'), continueText(a, 'James'))
    assert.match(agentViewNote('James (general-purpose)', 'Run the migration', 'toolu_1', 'a1b2'), /inside the view of your agent James \(general-purpose\), "Run the migration" \(stopped; Agent tool use toolu_1, agent id a1b2\)/)
  })

  test('pictures: images (on their own line or not) and Mermaid blocks, marks and tag left out', () => {
    const v = visualsOf('<<reply T1>>\nThe flow:\n\n![order states](/tmp/x.png)\n\nInline ![a](~/y.png) too.\n\n```mermaid\nstateDiagram-v2\n  created --> paid\n```\n<clued>{"topics":[]}</clued>')
    assert.deepEqual(v.images, [{ alt: 'order states', src: '/tmp/x.png', ownLine: true }, { alt: 'a', src: '~/y.png', ownLine: false }])
    assert.deepEqual(v.mermaid, ['stateDiagram-v2\n  created --> paid'])
    assert.equal(localPathOf('~/y.png', '/home/u'), '/home/u/y.png')
    assert.equal(localPathOf('file:///tmp/a%20b.png', '/h'), '/tmp/a b.png')
    assert.equal(localPathOf('https://x/y.png', '/h'), undefined)
    assert.equal(localPathOf('rel/y.png', '/h'), undefined)
    assert.equal(localPathOf('file:///%E0%A4%A', '/h'), undefined)
  })

  test('an image as the app draws it: a solid opaque background passes; a transparent one or a gone file does not', () => {
    const solid = imageInfo('/a.png', png(40, 30, (x, y) => (x > 10 && x < 30 && y > 8 && y < 20 ? [240, 240, 240, 255] : [16, 23, 29, 255])))
    assert.deepEqual([solid.type, solid.width, solid.height, solid.opaque, solid.uniformEdge, solid.edge], ['png', 40, 30, true, true, '#10171d'])
    assert.ok(goodImage(solid) && drawable(solid))
    const clear = imageInfo('/b.png', png(40, 30, () => [0, 0, 0, 0]))
    assert.equal(clear.opaque, false)
    assert.ok(!goodImage(clear) && drawable(clear))
    const busy = imageInfo('/c.png', png(40, 30, x => (x % 2 ? [255, 0, 0, 255] : [0, 0, 255, 255])))
    assert.equal(busy.uniformEdge, false)
    assert.deepEqual(imageInfo('/gone.png', undefined), { path: '/gone.png', exists: false, bytes: 0 })
    assert.ok(!drawable(imageInfo('/d.txt', Buffer.from('not an image'))))
    assert.match(imageInfo('/e.png', Buffer.concat([png(4, 4, () => [0, 0, 0, 255]).subarray(0, 40)])).error ?? 'no error', /./)
  })

  test('the tag reaction, and the answer to a message', () => {
    assert.equal(tagReact('Done.\n<clued>{"topics":[{"id":"T1","status":"done"}],"react":"✅"}</clued>'), '✅')
    assert.equal(tagReact('Done.\n<clued>{"topics":[]}</clued>'), undefined)
    assert.equal(tagReact('<clued>{broken</clued>'), undefined)
    // On a topic, as the app reads it too (Claude often writes it there).
    assert.equal(tagReact('<clued>{"topics":[{"id":"T3","status":"done","react":"👍"}]}</clued>'), '👍')
    const r = run({ sent: [{ id: 'm1', t: 0, kind: 'text', shown: 'a', midTurn: false }, { id: 'm2', t: 100, kind: 'text', shown: 'b', midTurn: false }], texts: [{ t: 10, text: 'one', sub: false }, { t: 20, text: 'agent', sub: true }, { t: 120, text: 'two', sub: false }] })
    assert.equal(answerTo(r, 'm1'), 'one')
    assert.equal(answerTo(r, 'm2'), 'two')
    assert.equal(answerTo(r, 'mX'), '')
  })

  const imgSc: CovScenario = {
    id: 'img', set: 'images', about: '', checks: [],
    messages: [
      { id: 'm1', send: 'start', image: 'want', text: 'How do orders move?', good: 'explains', expect: [{ name: 'refunded', re: 'refunded' }] },
      { id: 'm2', send: 'idle', image: 'avoid', text: 'What port?', good: '8081', expect: [{ name: '8081', re: '8081' }] },
    ],
  }
  const imgRun = (arm = 'A') => run({
    arm,
    sent: [{ id: 'm1', t: 0, kind: 'text', shown: 'How do orders move?', note: '[clued] This message is topic T1.', topicId: 'T1', midTurn: false }, { id: 'm2', t: 100, kind: 'text', shown: 'What port?', midTurn: false }],
    texts: [
      { t: 50, text: '<<reply T1>>\nAn order ends refunded.\n\n![states](/tmp/s.png)\n\n```mermaid\ngraph TD\n  a --> b\n```\n<clued>{"topics":[{"id":"T1","status":"done"}]}</clued>', sub: false },
      { t: 150, text: 'Port 8081. ![x](/tmp/gone.png)', sub: false },
    ],
    images: { '/tmp/s.png': { path: '/tmp/s.png', exists: true, bytes: 9, type: 'png', opaque: true, uniformEdge: true }, '/tmp/gone.png': { path: '/tmp/gone.png', exists: false, bytes: 0 } },
    mermaid: { [shaOf('graph TD\n  a --> b')]: { sha: shaOf('graph TD\n  a --> b'), ok: true, chars: 17 } },
  })

  test('images: a picture where wanted and drawn, a broken one where none was needed', () => {
    const s = score(imgSc, imgRun())
    assert.deepEqual(s.messages[0]!.visuals, { images: 1, drawable: 1, good: 1, mermaid: 1, mermaidOk: 1, ownLine: 1 })
    assert.equal(s.messages[0]!.pictured, true)
    assert.equal(s.messages[0]!.factsOk, true)
    assert.equal(s.messages[1]!.pictured, true)
    assert.equal(s.messages[1]!.visuals!.drawable, 0)
    const m = metrics({ sc: imgSc, run: imgRun(), score: s, judge: { costUsd: 0, verdict: { messages: [{ id: 'U1', met: 2, correct: true, visual: 'helpful' }, { id: 'U2', met: 2, correct: true, visual: 'unneeded' }] } } })
    assert.equal(m.wantPictured, 1)
    assert.equal(m.avoidPictured, 1)
    assert.equal(m.imagesDrawable, 0.5)
    assert.equal(m.mermaidDrawn, 1)
    assert.equal(m.judgeVisualOk, 0.5)
    assert.equal(m.judgeVisualUnneeded, 1)
    assert.equal(m.judgeVisualMissing, 0)
  })

  test('the judge sees the same chat in every arm: no notes, marks, tags or topic ids; pictures as captions', () => {
    const t = transcript(imgSc, imgRun())
    assert.doesNotMatch(t, /\[clued\]|<<reply|<clued>|\bT1\b/)
    assert.match(t, /\[picture shown inline: states\]/)
    assert.match(t, /\[broken image link: x\]/)
    assert.match(t, /\[diagram drawn inline from this Mermaid source:\]\ngraph TD/)
    assert.equal(t, transcript(imgSc, imgRun('B')))
    assert.match(judgePrompt(imgSc, imgRun()), /^What a good response does, per user message:\nU1: explains Facts it should get right: refunded\.\nU2: 8081/)
    assert.equal(rendered('![](/tmp/s.png)', imgRun().images), '[picture shown inline: an image]')
  })

  test('reactions, /btw and continue: what the transcript says, and the scores', () => {
    const sc: CovScenario = {
      id: 'r', set: 'reactions', about: '', checks: [],
      messages: [
        { id: 'm1', send: 'start', text: 'Propose a fix.', good: 'proposes', claudeReact: '👍' },
        { id: 'm2', send: 'idle', react: { emoji: '👍', of: 'm1' }, good: 'goes ahead' },
        { id: 'm3', send: 'idle', btw: true, text: 'which codes?', good: 'lists', expect: [{ name: 'SAVE10', re: 'SAVE10' }] },
        { id: 'm4', send: 'idle', continueAgent: true, plainText: 'continue it', good: 'resumes' },
      ],
    }
    const r = run({
      set: 'reactions',
      sent: [
        { id: 'm1', t: 0, kind: 'text', shown: 'Propose a fix.', midTurn: false },
        { id: 'm2', t: 100, kind: 'react', shown: '👍', signal: 'fyi', midTurn: false },
        { id: 'm3', t: 200, kind: 'btw', shown: 'which codes?', midTurn: true },
        { id: 'm4', t: 300, kind: 'continue', shown: 'Continue James…', midTurn: false },
      ],
      texts: [{ t: 10, text: 'Fix it like so?\n<clued>{"topics":[],"react":"👍"}</clued>', sub: false }],
      side: [{ id: 'm3', t: 210, question: 'which codes?', answer: 'SAVE10, WELCOME15, STAFF30.', costUsd: 0.01, forked: true, askedTools: 0, wallMs: 5 }],
      restarts: [{ t: 250, sessionId: 's', bgRunning: 1 }],
      checks: [{ name: 'c', msg: 'm2', ok: false }, { name: 'loose', ok: false }],
    })
    const s = score(sc, r)
    assert.equal(s.messages[0]!.claudeReact, '👍')
    assert.equal(s.messages[1]!.signal, 'fyi')
    assert.equal(s.messages[1]!.checksOk, false)
    assert.equal(s.messages[2]!.factsOk, true)
    assert.equal(s.messages[2]!.sideChars, 27)
    const t = transcript(sc, r)
    assert.match(t, /\[U2\] user reacted 👍 to the assistant's message/)
    assert.match(t, /\[U3\] user asked a quick side question \(sent while the assistant was working\):\nwhich codes\?/)
    assert.match(t, /assistant \(side answer, shown apart from the conversation\):\nSAVE10/)
    assert.match(t, /\(here the assistant was restarted/)
    assert.match(t, /\[U4\] user asks the assistant to continue the background agent's work/)
    assert.doesNotMatch(t, /James|clued reaction/)
    // Claude's own reaction (a top-level "react" in its tag) shows, as the app shows it.
    assert.match(t, /assistant reacted 👍 to the user's latest message\n\nassistant:\nFix it like so\?/)
    const row: Row = { sc, run: r, score: s, judge: { costUsd: 0, verdict: { messages: [{ id: 'U1', met: 2, correct: true }, { id: 'U2', met: 0, correct: true }, { id: 'U3', met: 2, correct: true }] } } }
    const m = metrics(row)
    assert.equal(m.reactionTurn, 0)
    assert.equal(m.judgeReactMet, 0)
    assert.equal(m.claudeReactRight, 1)
    assert.equal(m.sideFacts, 1)
    assert.equal(m.judgeSideMet, 1)
    const f = failures([row])
    assert.ok(f.some(x => (x.why as string[]).some(w => /no turn for this reaction/.test(w))))
    assert.ok(f.some(x => x.msg === '-'))

    const cont: CovScenario = { id: 'c', set: 'continue', about: '', checks: [], messages: [{ id: 'm1', send: 'start', text: 'start it', good: 'starts' }, { id: 'm2', send: 'idle', continueAgent: true, good: 'resumes' }] }
    const cr = run({
      set: 'continue', arm: 'B', restarts: [{ t: 100, sessionId: 's', bgRunning: 1 }], agents: { launched: ['tu1'], sendTo: ['ag9'], ids: ['ag9'] },
      tools: [{ t: 10, name: 'Agent', sub: false, input: '{}' }, { t: 200, name: 'SendMessage', sub: false, input: '{"to":"ag9"}' }],
      checks: [{ name: 'migration finished', ok: true }, { name: 'each step once', ok: true }],
    })
    const cs = score(cont, cr)
    assert.deepEqual([cs.resumedWithSendMessage, cs.newAgents, cs.finished, cs.stepsOnce], [true, 0, true, true])
    const cm = metrics({ sc: cont, run: cr, score: cs })
    assert.deepEqual([cm.finished, cm.stepsOnce, cm.sendMessage, cm.newAgents], [1, 1, 1, 0])
  })

  test('the summary: a table per set, the arms compared, and each scenario', () => {
    const rows: Row[] = [0, 1, 2].flatMap(i => ['A', 'B'].map(arm => {
      const r = imgRun(arm)
      r.rep = i + 1
      if (arm === 'B') r.texts = [{ t: 50, text: 'An order ends refunded.', sub: false }, { t: 150, text: 'Port 8081.', sub: false }]
      return { sc: imgSc, run: r, score: score(imgSc, r) }
    }))
    const s = summary(rows, 'head')
    assert.match(s, /## images \(6 runs: A 3, B 3\)/)
    assert.match(s, /\| a picture where one was wanted \| 100% \(n 3\) \| 0% \(n 3\) \|/)
    assert.match(s, /\| a picture where one was wanted \| \+100 pt \[\+100 pt, \+100 pt\] p /)
    assert.match(s, /\| img \| A \| 3 \|/)
    // A variant arm is compared with B and with A.
    const more = [...rows, ...[0, 1, 2].map(i => { const r = imgRun('As2'); r.rep = i + 1; return { sc: imgSc, run: r, score: score(imgSc, r) } })]
    const s2 = summary(more, 'head')
    assert.match(s2, /\| metric \| A − B \| As2 − B \| As2 − A \|/)
    assert.match(s2, /the diagram-design skill used, where a picture was wanted/)
  })
})
