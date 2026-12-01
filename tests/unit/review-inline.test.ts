// /review's questions asked and answered in place (app/review-inline.ts, and where review.ts puts
// them): kept per PR on disk, written whole; the input under a part (its cursor, its selection, what it
// will attach); a conversation open or folded, each answer where it stands; where each goes (under its
// lines, thread, comment or check, the whole PR's at the top, outdated at a file's top); the keys, the
// footer, folding, n / N, and the view following an answer as it comes.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chatArea, files, foldAll, footerLine, layout, mergeFiles, newConv, newView, parsePr, placeOf, reviewKey, stepUnit, toggleUnit } from '../../app/review.ts'
import type { Acts, KeyIo, View } from '../../app/review.ts'
import { ago, convKey, convRows, firstWords, inputRows, loadConvs, prKey, sameWhere, saveConvs } from '../../app/review-inline.ts'
import type { Conv, ConvOpts, Qa, QaState } from '../../app/review-inline.ts'
import { askNote, findLine } from '../../app/review-ask.ts'
import type { Ask } from '../../app/review-ask.ts'
import { conversation, failureLines, logLines, parseTalkPage } from '../../app/review-talk.ts'
import { parsePatch } from '../../app/patch.ts'
import { lineCells } from '../../app/text.ts'
import type { Line } from '../../app/text.ts'
import { prJson, PR_DIFF, RUN_LOG, talkJson, talkJson2 } from '../e2e/fake-gh.ts'

const plain = (l: Line) => l.map(s => s.text).join('')
const NOW = Date.parse('2026-12-01T12:00:00Z')
const JOB = 'https://github.com/acme/shop/actions/runs/2/job/3'
const tmp = () => mkdtempSync(join(tmpdir(), 'clued-inline-'))

function acts(log: string[] = [], states: Map<Qa, QaState> = new Map(), input?: { text: string; cursor: number }): Acts {
  return {
    open: url => log.push(`open ${url}`),
    draw: () => log.push('draw'),
    goFile: i => log.push(`file ${i}`),
    goOverview: () => log.push('overview'),
    goThread: k => log.push(`thread ${k}`),
    toggleViewed: i => log.push(`viewed ${i}`),
    close: () => log.push('close'),
    ask: w => log.push(`ask ${JSON.stringify(w)}`),
    draft: k => log.push(`draft ${k}`),
    write: k => log.push(`write ${k}`),
    post: k => log.push(`post ${k}`),
    resolve: k => log.push(`resolve ${k}`),
    discard: k => log.push(`discard ${k}`),
    qa: m => states.get(m) ?? (m.a != null ? { kind: 'answered', text: m.a } : { kind: 'lost', text: '' }),
    ...(input ? { input: () => input } : {}),
    reply: id => log.push(`reply ${id}`),
    inChat: (id, n) => log.push(`chat ${id} ${n}`),
    again: (id, n) => log.push(`again ${id} ${n}`),
  }
}

function keyIo(log: string[]): KeyIo {
  return { ...acts(log), toast: t => log.push(`toast ${t}`), refresh: () => log.push('refresh'), viewedPath: '/dev/null', saveWriting: () => log.push('save'), cancelWriting: () => log.push('cancel'), answer: y => log.push(`answer ${y}`), sendTyping: () => log.push('send'), cancelTyping: () => log.push('drop') }
}

/** The test PR, its diff, comments, threads and the failing check's log, loaded. */
function ready(over: Record<string, unknown> = {}): View {
  const v = newView({ arg: '152', number: 152 }, '/tmp')
  v.pr = parsePr(JSON.stringify(prJson(NOW, over)))
  v.files = mergeFiles(v.pr.files, parsePatch(PR_DIFF))
  v.isLoading = false
  const a = parseTalkPage(JSON.stringify(talkJson(NOW)))
  const b = parseTalkPage(JSON.stringify(talkJson2(NOW)))
  v.talk = { comments: conversation(a.comments, a.reviews), threads: [...a.threads, ...b.threads] }
  v.logs.set(JOB, failureLines(logLines(RUN_LOG)))
  return v
}

const conv = (over: Partial<Conv> = {}): Conv => ({ id: 'c1', where: { kind: 'review' }, title: '? review this PR', label: 'the whole PR', at: NOW - 3600_000, msgs: [{ q: 'Review this PR', at: NOW - 3600_000, a: 'It looks **fine**.', aAt: NOW - 3500_000 }], ...over })
const lines = (v: View, a: Acts, w = 110) => layout(v, w, NOW, a).lines.map(plain)
const find = (ls: string[], re: RegExp) => ls.findIndex(l => re.test(l))
const linesWhere = (path: string, a: number, b: number) => ({ kind: 'lines' as const, path, a: { new: a }, b: { new: b } })

describe('kept per PR', () => {
  test('written whole, read back; a conversation with no question isn\'t kept; other PRs stay; junk is left out', () => {
    const d = tmp()
    const path = join(d, 'deep', 'review-asks.json')
    const c = conv()
    assert.ok(saveConvs(path, 'acme/shop#152', [c, conv({ id: 'empty', msgs: [] })], NOW))
    assert.ok(saveConvs(path, 'bob/tools#1', [conv({ id: 'b1' })], NOW + 1))
    assert.deepEqual(loadConvs(path, 'acme/shop#152'), [c])
    assert.equal(loadConvs(path, 'bob/tools#1')[0]!.id, 'b1')
    assert.deepEqual(loadConvs(path, 'nope#1'), [])
    // No temp file left beside it.
    assert.deepEqual(readdirSync(join(d, 'deep')), ['review-asks.json'])
    // A PR with none left goes from the file.
    assert.ok(saveConvs(path, 'bob/tools#1', [], NOW + 2))
    assert.ok(!('bob/tools#1' in JSON.parse(readFileSync(path, 'utf8')).prs))
    // What doesn't look like a conversation is left out; the rest read as they were, oldest first.
    writeFileSync(path, JSON.stringify({ prs: { k: { at: 1, convs: [
      { id: 'late', where: { kind: 'unit', key: 't:T2' }, at: 9, msgs: [{ q: 'b', at: 9, topic: 'T4', key: 'k', sentAt: 9, session: 's', a: 'x', aAt: 10 }] },
      { id: 'early', where: { kind: 'lines', path: 'a.ts', a: { old: 3 }, b: { new: 4 } }, lines: ['x'], folded: true, msgs: [{ q: 'a', at: 1 }, { q: 3 }] },
      { id: 'f', where: { kind: 'failure', url: 'u', name: 'n' }, title: 't', label: 'l', at: 5, msgs: [{ q: 'c', at: 5 }] },
      { id: 'bad-where', where: { kind: 'lines', path: 'a.ts', a: {}, b: { new: 1 } }, msgs: [{ q: 'a', at: 1 }] },
      { id: 'no-msgs', where: { kind: 'review' }, msgs: [] },
      { where: { kind: 'review' }, msgs: [{ q: 'a', at: 1 }] },
      null,
    ] } } }))
    const back = loadConvs(path, 'k')
    assert.deepEqual(back.map(x => x.id), ['early', 'f', 'late'])
    assert.deepEqual(back[0], { id: 'early', where: { kind: 'lines', path: 'a.ts', a: { old: 3 }, b: { new: 4 } }, title: '? ask', label: '', lines: ['x'], at: 1, folded: true, msgs: [{ q: 'a', at: 1 }] })
    assert.deepEqual(back[2]!.msgs[0], { q: 'b', at: 9, topic: 'T4', key: 'k', session: 's', a: 'x', sentAt: 9, aAt: 10 })
    // A broken file reads as none; a folder in its place can't be written.
    writeFileSync(path, '{')
    assert.deepEqual(loadConvs(path, 'k'), [])
    mkdirSync(join(d, 'dir.json'))
    assert.equal(saveConvs(join(d, 'dir.json'), 'k', [c]), false)
  })

  test('the newest 200 PRs are kept', () => {
    const path = join(tmp(), 'review-asks.json')
    for (let i = 0; i < 203; i++) saveConvs(path, `r#${i}`, [conv()], NOW + i)
    const prs = Object.keys(JSON.parse(readFileSync(path, 'utf8')).prs)
    assert.equal(prs.length, 200)
    assert.ok(!prs.includes('r#0') && !prs.includes('r#2') && prs.includes('r#202'))
  })

  test('a PR\'s key, a conversation\'s, the same place, its time and first words', () => {
    assert.equal(prKey({ repo: 'acme/shop', number: 152 }), 'acme/shop#152')
    assert.equal(prKey({ repo: '', number: 3, url: 'https://x/pull/3' }), 'https://x/pull/3#3')
    assert.equal(convKey({ id: 'ab' }), 'q:ab')
    assert.ok(sameWhere(linesWhere('a', 1, 2), linesWhere('a', 1, 2)))
    assert.ok(!sameWhere(linesWhere('a', 1, 2), linesWhere('a', 1, 3)))
    assert.deepEqual([10_000, 120_000, 3 * 3600_000, 3 * 86400_000].map(d => ago(NOW - d, NOW)), ['just now', '2m ago', '3h ago', '3d ago'])
    assert.equal(firstWords('# Head\n- **bold** and `code`\n```ts\nx()\n```\n[a link](http://x)'), 'Head bold and code x() a link')
  })
})

describe('the input under a part', () => {
  test('its title in the border; the cursor a block, the selected words on a band; what it attaches and the keys on one row', () => {
    const rows = inputRows({ text: 'Explain these lines', cursor: 19, sel: [0, 19] }, 110, '? ask about lines · checkout.ts 42–45', [{ label: 'src/checkout.ts 41–47', detail: 'picked 42–45' }])
    const t = rows.map(plain)
    assert.match(t[0]!, /^╭─ \? ask about lines · checkout\.ts 42–45 ─+╮$/)
    assert.match(t[1]!, /^│ Explain these lines {2,}│$/)
    assert.match(t[2]!, /^╰─+╯$/)
    assert.match(t[3]!, /^ 📎 will attach src\/checkout\.ts 41–47, picked 42–45 · nothing else from the PR +Enter send · Esc cancel$/)
    for (const r of rows.slice(0, 3)) assert.equal(lineCells(r), 110)
    // The selection on a band; the cursor (at the end) a block after the words.
    const words = rows[1]!.filter(s => s.style?.bg != null)
    assert.equal(words.map(s => s.text).join(''), 'Explain these lines')
    assert.ok(rows[1]!.some(s => s.text === ' ' && s.style?.inverse))
    // The cursor inside the words: that character in inverse.
    const mid = inputRows({ text: 'abc', cursor: 1 }, 40, 't', undefined)
    assert.equal(mid[1]!.find(s => s.style?.inverse)!.text, 'b')
  })

  test('long words wrap, a new line starts a row; only the rows round the cursor show; empty: the placeholder', () => {
    const text = `${'x'.repeat(30)}\n${'y'.repeat(70)}`
    const rows = inputRows({ text, cursor: text.length }, 30, 't', undefined, { max: 2 }).map(plain)
    assert.equal(rows.filter(l => l.startsWith('│')).length, 2)
    assert.match(rows[1]!, /^│ y{26} │$/)
    assert.match(rows[2]!, /^│ y{18} +│$/)
    const top = inputRows({ text, cursor: 0 }, 30, 't', undefined, { max: 2 }).map(plain)
    assert.match(top[1]!, /^│ x{26} │$/)
    const empty = inputRows({ text: '', cursor: 0 }, 40, '↩ follow up', undefined, { placeholder: 'Ask a follow-up…' })
    assert.match(plain(empty[1]!), /^│ {2}Ask a follow-up… +│$/)
    // A follow-up: nothing more of the PR goes.
    assert.match(empty.slice(3).map(plain).join(' '), /a follow-up: nothing more of the PR +goes with it/)
  })

  test('narrow: what it attaches wraps, "nothing else from the PR" whole on the next row, then the keys', () => {
    const parts = [{ label: 'thread checkout.ts:18', detail: '2 comments' }, { label: 'src/checkout.ts 12–20', detail: 'diff' }]
    const t = inputRows({ text: 'Explain', cursor: 7 }, 60, 't', parts).map(plain)
    assert.match(t[3]!, /^ 📎 will attach thread checkout\.ts:18, 2 comments/)
    assert.ok(t.some(l => l.includes('src/checkout.ts 12–20, diff')))
    assert.ok(t.some(l => /^ {4}nothing else from the PR +Enter send · Esc cancel$/.test(l)))
    const tiny = inputRows({ text: 'Explain', cursor: 7 }, 30, 't', parts).map(plain)
    assert.match(tiny.at(-2)!, /nothing else from the PR$/)
    assert.match(tiny.at(-1)!, /^ Enter send · Esc cancel$/)
    const tinyFollow = inputRows({ text: '', cursor: 0 }, 24, 't', undefined).map(plain)
    assert.match(tinyFollow.at(-1)!, /^ Enter send · Esc cancel$/)
  })
})

describe('a conversation', () => {
  const opts = (over: Partial<ConvOpts> = {}, log: string[] = [], states = new Map<Qa, QaState>()): ConvOpts => ({
    w: 90,
    now: NOW,
    spin: '⠋',
    isSel: false,
    shut: false,
    state: m => states.get(m) ?? (m.a != null ? { kind: 'answered', text: m.a } : { kind: 'lost', text: '' }),
    acts: { toggle: () => log.push('toggle'), reply: () => log.push('reply'), inChat: n => log.push(`chat ${n}`), again: n => log.push(`again ${n}`) },
    ...over,
  })

  test('open: you and your words, then ✻ Claude and the answer as Markdown, ↗ in chat; ↩ reply under it all', () => {
    const c = conv({ msgs: [{ q: 'Review this PR', at: NOW - 3600_000, key: 'k', a: 'It looks **fine**.', aAt: NOW - 3500_000 }, { q: 'and the tests?', at: NOW - 60_000, key: 'k2', a: '- one\n- two', aAt: NOW - 30_000 }] })
    const log: string[] = []
    const r = convRows(c, opts({}, log))
    const t = r.lines.map(plain)
    assert.equal(r.head, 1)
    assert.equal(t[0], '')
    assert.match(t[1]!, /^▾ {2}Y {2}you · 1h ago · the whole PR$/)
    assert.match(t[2]!, /^│ {5}Review this PR$/)
    assert.match(t[4]!, /^│ {2}✻ {2}Claude · 58m ago +↗ in chat$/)
    assert.equal(lineCells(r.lines[4]!), 90)
    assert.match(t[5]!, /^│ {5}It looks fine\.$/)
    assert.match(t[7]!, /^│ {2}Y {2}you · 1m ago$/)
    assert.ok(t.includes('│     • one'))
    assert.match(t.at(-2)!, /^│ {5}↩ reply$/)
    // Its actions.
    r.lines[4]!.find(s => s.text === '↗ in chat')!.action!()
    r.lines.at(-2)!.find(s => s.text === '↩ reply')!.action!()
    r.lines[1]!.find(s => s.text.includes('you'))!.action!()
    assert.deepEqual(log, ['chat 0', 'reply', 'toggle'])
  })

  test('where each answer stands: sending, in queue, answering (the words so far, a caret), lost with ↻ ask again', () => {
    const msgs: Qa[] = [{ q: 'a', at: NOW }, { q: 'b', at: NOW }, { q: 'c', at: NOW, key: 'k' }, { q: 'd', at: NOW, key: 'k2' }]
    const states = new Map<Qa, QaState>([[msgs[0]!, { kind: 'sending', text: '' }], [msgs[1]!, { kind: 'queue', text: '' }], [msgs[2]!, { kind: 'streaming', text: 'So far' }], [msgs[3]!, { kind: 'lost', text: '' }]])
    const log: string[] = []
    const r = convRows(conv({ msgs }), opts({}, log, states))
    const t = r.lines.map(plain)
    assert.ok(t.some(l => /✻ {2}Claude · ⠋ sending…$/.test(l)))
    assert.ok(t.some(l => /✻ {2}Claude · ⏳ in queue · Claude answers once it finishes what it is on$/.test(l)))
    assert.ok(t.some(l => /✻ {2}Claude · ⠋ answering… +↗ in chat$/.test(l)))
    assert.ok(t.includes('│     So far▍'))
    assert.ok(t.some(l => /✻ {2}Claude · ⚠ no reply arrived +↗ in chat$/.test(l)))
    const again = r.lines.find(l => l.some(s => s.text === '↻ ask again'))!
    again.find(s => s.text === '↻ ask again')!.action!()
    assert.deepEqual(log, ['again 3'])
    // A caret on its own row when the words fill theirs.
    const full = convRows(conv({ msgs: [{ q: 'a', at: NOW }] }), opts({ w: 30 }, [], new Map([[undefined as unknown as Qa, { kind: 'lost', text: '' }]])))
    assert.ok(full.lines.length > 3)
  })

  test('folded: one row, ▸ ✻ Claude explained · when · its first words… · +N follow-ups; selected, on a band with c unfold', () => {
    const c = conv({ msgs: [{ q: 'q1', at: NOW - 7200_000, a: 'The **tax** is rounded twice, which loses a cent.', aAt: NOW - 7200_000 }, { q: 'q2', at: NOW, a: 'b' }, { q: 'q3', at: NOW, a: 'c' }] })
    const r = convRows(c, opts({ shut: true, isSel: true }))
    assert.equal(r.lines.length, 2)
    const row = plain(r.lines[1]!)
    assert.match(row, /^▸ {2}✻ {2}Claude explained · 2h ago · The tax is rounded twice.* · \+2 follow-ups +c unfold $/)
    assert.equal(lineCells(r.lines[1]!), 90)
    assert.ok(r.lines[1]!.every(s => s.style?.bg != null))
    // Not answered yet: where it stands; outdated, said.
    const q = conv({ msgs: [{ q: 'Why?', at: NOW }] })
    const r2 = convRows(q, opts({ shut: true, outdated: 'lines 3–4 changed' }, [], new Map([[q.msgs[0]!, { kind: 'queue', text: '' }]])))
    assert.match(plain(r2.lines[1]!), /^▸ {2}✻ {2}Claude · ⏳ in queue · Claude answers once it finishes what it is on · Why\? {2}outdated · lines 3–4 changed$|^▸ {2}✻ {2}Claude · ⏳ in queue.*outdated/)
    // The input open under it unfolds it.
    const r3 = convRows(c, opts({ shut: true, input: { input: { text: '', cursor: 0 }, title: '↩ follow up' } }))
    assert.ok(r3.lines.length > 3)
    assert.ok(r3.lines.map(plain).some(l => l.includes('Ask a follow-up…')))
  })

  test('selected: the head on a band, c fold, the edge cyan, the r hint; outdated said on the head', () => {
    const r = convRows(conv(), opts({ isSel: true, outdated: '' }))
    const t = r.lines.map(plain)
    assert.match(t[1]!, /^▾ {2}Y {2}you · 1h ago · the whole PR {2}outdated +c fold $/)
    assert.ok(t.some(l => /↩ reply {2}r follows up here: Claude keeps the context/.test(l)))
  })
})

describe('where each conversation goes, in the review', () => {
  test('placeOf: the whole PR; a thread or comment; a check (by link, or by name after a run again); lines, or outdated; what isn\'t there', () => {
    const v = ready()
    assert.deepEqual(placeOf(v, conv()), { at: 'review' })
    assert.deepEqual(placeOf(v, conv({ where: { kind: 'unit', key: 't:T2' } })), { at: 'unit:t:T2' })
    assert.deepEqual(placeOf(v, conv({ where: { kind: 'unit', key: 't:nope' } })), { at: 'gone', outdated: 'the thread isn\'t on the PR any more' })
    assert.deepEqual(placeOf(v, conv({ where: { kind: 'unit', key: 'c:nope' } })), { at: 'gone', outdated: 'the comment isn\'t on the PR any more' })
    assert.deepEqual(placeOf(v, conv({ where: { kind: 'failure', url: JOB, name: 'test (macos)' } })), { at: `check:${JOB}` })
    assert.deepEqual(placeOf(v, conv({ where: { kind: 'failure', url: 'old', name: 'test (macos)' } })), { at: `check:${JOB}` })
    assert.deepEqual(placeOf(v, conv({ where: { kind: 'failure', url: 'old', name: 'gone' } })), { at: 'gone', outdated: 'gone isn\'t among the checks now' })
    assert.deepEqual(placeOf(v, conv({ where: linesWhere('src/checkout.ts', 42, 45) })), { at: `lines:src/checkout.ts:${findLine(files(v)[0]!.patch!, { new: 45 })}` })
    assert.deepEqual(placeOf(v, conv({ where: linesWhere('src/checkout.ts', 91, 92) })), { at: 'top:src/checkout.ts', outdated: 'lines 91–92 changed' })
    assert.deepEqual(placeOf(v, conv({ where: linesWhere('src/gone.ts', 1, 1) })), { at: 'gone', outdated: 'gone.ts isn\'t in the PR now' })
    // At another head the same numbers count only if they read the same.
    const p = files(v)[0]!.patch!
    const a = findLine(p, { new: 43 })
    const text = [p.hunks.flatMap(h => h.lines)[a]!.text]
    assert.equal(placeOf(v, conv({ sha: 'old', lines: text, where: linesWhere('src/checkout.ts', 43, 43) }))!.outdated, undefined)
    assert.equal(placeOf(v, conv({ sha: 'old', lines: ['other'], where: linesWhere('src/checkout.ts', 43, 43) }))!.outdated, 'line 43 changed')
    // Still loading: nowhere yet; the comments failed: gone.
    const w = ready()
    w.talk = undefined
    assert.equal(placeOf(w, conv({ where: { kind: 'unit', key: 't:T2' } })), undefined)
    w.talkFailed = 'boom'
    assert.equal(placeOf(w, conv({ where: { kind: 'unit', key: 't:T2' } }))!.at, 'gone')
    w.files = undefined
    assert.equal(placeOf(w, conv({ where: linesWhere('src/checkout.ts', 42, 45) })), undefined)
    w.pr = undefined
    assert.equal(placeOf(w, conv({ where: { kind: 'failure', url: 'x', name: 'y' } })), undefined)
  })

  test('the layout: each under its part, its unit noted; the whole PR\'s and the gone ones at the overview\'s top; outdated lines at the file\'s top', () => {
    const v = ready()
    v.convs = [
      conv({ id: 'pr' }),
      conv({ id: 'gone', where: { kind: 'unit', key: 't:nope' }, label: 'thread x', msgs: [{ q: 'Gone?', at: NOW, a: 'Yes.' }] }),
      conv({ id: 'th', where: { kind: 'unit', key: 't:T2' }, label: 'thread checkout.ts:18', msgs: [{ q: 'Explain this thread', at: NOW, a: 'Bob asks for validUntil.' }] }),
      conv({ id: 'cm', where: { kind: 'unit', key: 'c:https://github.com/acme/shop/pull/152#issuecomment-4' }, label: 'comment by codecov', msgs: [{ q: 'Explain this comment', at: NOW, a: 'Coverage went up.' }] }),
      conv({ id: 'ck', where: { kind: 'failure', url: JOB, name: 'test (macos)' }, label: 'test (macos)', msgs: [{ q: 'Why does it fail?', at: NOW, a: 'The last day.' }] }),
      conv({ id: 'ln', where: linesWhere('src/checkout.ts', 42, 45), label: 'checkout.ts 42–45', msgs: [{ q: 'Explain these lines', at: NOW, a: 'They round.' }] }),
      conv({ id: 'old', where: linesWhere('src/checkout.ts', 91, 92), label: 'checkout.ts 91–92', msgs: [{ q: 'And these?', at: NOW, a: 'Old ones.' }] }),
    ]
    const t = lines(v, acts())
    const r = (re: RegExp) => find(t, re)
    assert.ok(r(/It looks fine\./) > r(/\? review this PR/) && r(/It looks fine\./) < r(/Description/))
    assert.ok(r(/Yes\./) > r(/It looks fine\./) && r(/thread x {2}outdated · the thread isn't on the PR any more/) > 0)
    assert.ok(r(/The last day\./) > r(/↗ full log/) && r(/The last day\./) < r(/● lint/))
    assert.ok(r(/Coverage went up\./) > r(/codecov/) && r(/Coverage went up\./) < r(/B {2}bob {2}✎ changes requested/))
    assert.ok(r(/Bob asks for validUntil\./) > r(/Good catch\. Is validUntil inclusive/))
    assert.ok(r(/They round\./) > r(/^ ?45 \+/) && r(/They round\./) > r(/Then let us use it here too\./))
    assert.ok(r(/checkout\.ts 91–92 {2}outdated · lines 91–92 changed/) < r(/^ {1,2}9 /) && r(/Old ones\./) > r(/◂ src\/checkout\.ts|src\/checkout\.ts · 1 of 5/))
    const keys = v.layout!.units.map(u => u.key)
    for (const id of ['pr', 'gone', 'th', 'cm', 'ck', 'ln', 'old']) assert.ok(keys.includes(`q:${id}`), id)
    // In the order of the screen: n / N go through them with the threads and comments.
    assert.ok(keys.indexOf('q:th') === keys.indexOf('t:T2') + 1)
    assert.ok(keys.indexOf('q:cm') === keys.indexOf('c:https://github.com/acme/shop/pull/152#issuecomment-4') + 1)
    // Folded (its own fold kept): one row.
    v.convs[0]!.folded = true
    v.version++
    const f = lines(v, acts())
    assert.ok(f.some(l => /▸ {2}✻ {2}Claude explained · 58m ago · It looks fine\./.test(l)))
  })

  test('a comment among the earlier ones, folded away: its question shows under their row', () => {
    const v = ready()
    const first = v.talk!.comments[0]!
    v.convs = [conv({ id: 'e', where: { kind: 'unit', key: `c:${first.url || 0}` }, msgs: [{ q: 'And this one?', at: NOW, a: 'An early note.' }] })]
    const t = lines(v, acts())
    assert.ok(find(t, /An early note\./) > find(t, /earlier comments/))
  })

  test('the input under a part: a new conversation has only it; under one asked before, the follow-up input; what is typed is laid out again', () => {
    const v = ready()
    const input = { text: 'Explain these lines', cursor: 19 }
    v.pick = { path: 'src/checkout.ts', a: findLine(files(v)[0]!.patch!, { new: 42 }), b: findLine(files(v)[0]!.patch!, { new: 45 }) }
    const a: Ask = { title: '? ask about lines', prompt: 'Explain these lines', parts: [{ label: 'src/checkout.ts 41–47', detail: 'picked 42–45', text: '…' }], pr: { number: 152, url: '', repo: 'acme/shop', head: 'h' }, where: linesWhere('src/checkout.ts', 42, 45), sha: 'abc123' }
    const c = newConv(v, a, 'n1', NOW)
    assert.deepEqual({ ...c, lines: c.lines?.length }, { id: 'n1', where: a.where, sha: 'abc123', title: '? ask about lines', label: 'checkout.ts 42–45', lines: 4, at: NOW, msgs: [] })
    v.convs.push(c)
    v.typing = { id: 'n1', ask: a }
    let t = lines(v, acts([], new Map(), input))
    assert.ok(find(t, /╭─ \? ask about lines · checkout\.ts 42–45 ─/) > find(t, /Then let us use it here too\./))
    assert.ok(t.some(l => /│ Explain these lines +│/.test(l)))
    assert.ok(v.layout!.units.some(u => u.key === 'q:n1'))
    input.text = 'Explain these lines, please'
    input.cursor = input.text.length
    t = lines(v, acts([], new Map(), input))
    assert.ok(t.some(l => /│ Explain these lines, please +│/.test(l)))
    // Without the input (another app's acts), a new one shows nothing.
    assert.ok(!lines(v, acts()).some(l => l.includes('╭─ ? ask about lines')))
    // Under one with questions: the follow-up input.
    c.msgs.push({ q: 'Explain these lines', at: NOW, a: 'They round.' })
    v.typing = { id: 'n1' }
    input.text = ''
    input.cursor = 0
    t = lines(v, acts([], new Map(), input))
    assert.ok(t.some(l => l.includes('╭─ ↩ follow up · Claude keeps the context')))
    // The other kinds' labels.
    assert.equal(newConv(v, { ...a, where: { kind: 'review' } }, 'x', NOW).label, 'the whole PR')
    assert.equal(newConv(v, { ...a, where: { kind: 'failure', url: JOB, name: 'test (macos)' } }, 'x', NOW).label, 'test (macos)')
    assert.equal(newConv(v, { ...a, parts: [{ label: 'thread checkout.ts:18', text: '' }], where: { kind: 'unit', key: 't:T2' } }, 'x', NOW).label, 'thread checkout.ts:18')
    assert.equal(newConv(v, { ...a, where: linesWhere('src/checkout.ts', 43, 43) }, 'x', NOW).label, 'checkout.ts 43')
    const { where: _, ...noWhere } = a
    assert.equal(newConv(v, noWhere, 'x', NOW).where.kind, 'review')
  })
})

describe('keys, footer, folding, and the view as an answer comes', () => {
  test('typing: Enter sends, Esc drops, the rest are the input\'s; the footer says so', () => {
    const v = ready()
    v.convs = [conv()]
    v.typing = { id: 'c1' }
    const log: string[] = []
    assert.equal(reviewKey(v, '\r', keyIo(log), { permission: false, ask: false }), true)
    assert.equal(reviewKey(v, '\x1b', keyIo(log), { permission: false, ask: false }), true)
    assert.equal(reviewKey(v, 'x', keyIo(log), { permission: false, ask: false }), false)
    assert.deepEqual(log.filter(l => l !== 'draw'), ['send', 'drop'])
    assert.equal(plain(footerLine(v, 110, true)).trim(), 'Enter send to Claude · Alt+Enter new line · Esc cancel')
    assert.equal(plain(footerLine(v, 30, true)).trim(), 'Enter send to Claude')
    assert.equal(plain(footerLine(v, 5, true)).trim(), '')
  })

  test('on a conversation: r and ? follow up (r refreshes elsewhere); the footer leads with r', () => {
    const v = ready()
    v.convs = [conv()]
    layout(v, 110, NOW, acts())
    v.sel = 'q:c1'
    const log: string[] = []
    reviewKey(v, 'r', keyIo(log), { permission: false, ask: false })
    reviewKey(v, '?', keyIo(log), { permission: false, ask: false })
    assert.deepEqual(log.filter(l => l !== 'draw'), ['reply c1', 'reply c1'])
    assert.match(plain(footerLine(v, 110, false)), /^r follow up · /)
    v.sel = undefined
    reviewKey(v, 'r', keyIo(log), { permission: false, ask: false })
    assert.equal(log.filter(l => l !== 'draw').at(-1), 'refresh')
  })

  test('c folds one (kept with it), C all of them with the threads; n / N reach them, from the screen when the selected one is out of sight', () => {
    const v = ready()
    let saved = 0
    v.persist = () => saved++
    v.convs = [conv(), conv({ id: 'th', where: { kind: 'unit', key: 't:T2' }, msgs: [{ q: 'q', at: NOW, a: 'a' }] })]
    v.rows = 30
    layout(v, 110, NOW, acts())
    toggleUnit(v, 'q:c1')
    assert.equal(v.convs[0]!.folded, true)
    assert.equal(saved, 1)
    layout(v, 110, NOW, acts())
    toggleUnit(v, 'q:c1')
    assert.equal(v.convs[0]!.folded, undefined)
    layout(v, 110, NOW, acts())
    assert.equal(foldAll(v), '')
    assert.ok(v.convs.every(c => c.folded))
    layout(v, 110, NOW, acts())
    assert.equal(foldAll(v), '')
    assert.ok(v.convs.every(c => !c.folded))
    assert.equal(saved, 4)
    // Questions only, no comments yet: C still folds them.
    const q = ready()
    q.talk = { comments: [], threads: [] }
    q.convs = [conv()]
    layout(q, 110, NOW, acts())
    assert.equal(foldAll(q), '')
    // n from the top: the whole PR's question first.
    const w = ready()
    w.convs = [conv()]
    w.rows = 20
    layout(w, 110, NOW, acts())
    assert.equal(stepUnit(w, 1), '')
    assert.equal(w.sel, 'q:c1')
    // Selected far away: n starts from what is on the screen.
    const l = layout(w, 110, NOW, acts())
    w.top = l.units.find(u => u.key === 't:T2')!.from - 1
    assert.equal(stepUnit(w, 1), '')
    assert.equal(w.sel, 't:T2')
  })

  test('as an answer grows the view follows its end, the part never off the top; your key stops it; otherwise the place you were at stays', () => {
    const v = ready()
    const m: Qa = { q: 'Explain these lines', at: NOW, key: 'k' }
    const c = conv({ id: 'ln', where: linesWhere('src/checkout.ts', 42, 45), msgs: [m] })
    v.convs = [c]
    const states = new Map<Qa, QaState>([[m, { kind: 'streaming', text: 'one' }]])
    const a = acts([], states)
    chatArea(v, 110, 20, NOW, a, '⠋')
    const line42 = () => v.layout!.lines.findIndex(l => /^ ?42 \+/.test(plain(l)))
    const unit = () => v.layout!.units.find(u => u.key === 'q:ln')!
    v.top = line42() - 5
    v.follow = 'q:ln'
    states.set(m, { kind: 'streaming', text: Array.from({ length: 30 }, (_, i) => `word ${i}`).join('\n\n') })
    chatArea(v, 110, 20, NOW, a, '⠋')
    // Moved down to follow, but line 42 still in sight, a row under the top.
    assert.equal(v.top, line42() - 1)
    assert.ok(unit().to + 1 > v.top + v.rows)
    // A key stops it; then growth keeps the place (the nearest line above the top stays put).
    reviewKey(v, '\x1b[A', keyIo([]), { permission: false, ask: false })
    assert.equal(v.follow, undefined)
    const top = v.top
    const firstShown = plain(v.layout!.lines[top]!)
    states.set(m, { kind: 'streaming', text: 'short now' })
    chatArea(v, 110, 20, NOW, a, '⠋')
    assert.equal(plain(v.layout!.lines[v.top]!), firstShown)
    // Following one gone: it stops.
    v.follow = 'q:nope'
    chatArea(v, 110, 20, NOW, a, '⠋')
    assert.equal(v.follow, undefined)
    // A thread's or a check's conversation follows as far as its thread or check row.
    const t = ready()
    const mt: Qa = { q: 'q', at: NOW }
    t.convs = [conv({ id: 'th', where: { kind: 'unit', key: 't:T2' }, msgs: [mt] }), conv({ id: 'ck', where: { kind: 'failure', url: JOB, name: 'test (macos)' }, msgs: [{ q: 'q', at: NOW }] })]
    const ts = new Map<Qa, QaState>([[mt, { kind: 'streaming', text: Array.from({ length: 40 }, (_, i) => `w${i}`).join('\n\n') }]])
    chatArea(t, 110, 20, NOW, acts([], ts), '⠋')
    t.follow = 'q:th'
    t.top = t.layout!.units.find(u => u.key === 't:T2')!.from - 3
    chatArea(t, 110, 20, NOW, acts([], ts), '⠋')
    assert.equal(t.top, t.layout!.units.find(u => u.key === 't:T2')!.from - 1)
    t.follow = 'q:ck'
    t.top = 0
    chatArea(t, 110, 20, NOW, acts([], ts), '⠋')
    assert.ok(t.top <= t.layout!.spots.get(`check:${JOB}`)!)
  })

  test('a follow-up tells Claude what it follows up on, and what it has seen', () => {
    const pr = { number: 152, url: 'u', repo: 'acme/shop', head: 'h' }
    const n = askNote({ pr, title: '? ask about lines', parts: [], followUp: { q: 'walk me\nthrough', label: 'checkout.ts 42–45', topic: 'T3' } }, ['src/checkout.ts 41–47'])
    assert.match(n, /^The user follows up, from clued's review of PR #152 in acme\/shop, on their question T3 "walk me through" about checkout\.ts 42–45: answer in that context\. Of the PR you have seen only what the app sent: src\/checkout\.ts 41–47\. Don't fetch more/)
    const plainNote = askNote({ pr, title: '', parts: [], followUp: { q: 'a', label: 'b' } }, [])
    assert.match(plainNote, /on their question "a" about b: .*nothing yet\./)
  })
})
