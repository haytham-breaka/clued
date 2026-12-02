// /review's ≡ guide me (app/review-guide.ts, and where review.ts, review-ask.ts and review-inline.ts take
// it): which PRs offer it; exactly what it sends (the file list, hunk headers and description, no code);
// what it tells Claude; reading the chapters back from the <clued> tag and checking them against the PR's
// files (each once, "Other" for the rest); kept per PR; the files drawn by chapter, folding, the bar, the
// overview row, the footer, the panel and the G key.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAsk, fileBar, files, footerLine, groupsOf, isChaptered, layout, mergeFiles, newConv, newView, panelRows, parsePr, reviewKey } from '../../app/review.ts'
import type { Acts, KeyIo, View } from '../../app/review.ts'
import { loadConvs, loadGuide, saveConvs } from '../../app/review-inline.ts'
import { askNote, prRef } from '../../app/review-ask.ts'
import type { Ask, Sent } from '../../app/review-ask.ts'
import { chapterLabel, chapterRows, chaptersIn, chaptersOf, GUIDE_AGAIN, GUIDE_FILES, GUIDE_LINES, GUIDE_NOTE, GUIDE_TITLE, groupFiles, guideParts, guideRow, isBig } from '../../app/review-guide.ts'
import type { Chapter } from '../../app/review-guide.ts'
import { parsePatch } from '../../app/patch.ts'
import type { Line } from '../../app/text.ts'
import { BIG_FILES, bigPr, prJson, PR_DIFF } from '../e2e/fake-gh.ts'

const plain = (l: Line) => l.map(s => s.text).join('')
const text = (ls: Line[]) => ls.map(plain).join('\n')
const NOW = Date.parse('2026-12-01T12:00:00Z')
const tmp = () => mkdtempSync(join(tmpdir(), 'clued-guide-'))

function acts(log: string[] = []): Acts {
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
    guideOrder: () => log.push('order'),
  }
}
const keyIo = (log: string[]): KeyIo => ({ ...acts(log), toast: t => log.push(`toast ${t}`), refresh: () => log.push('refresh'), viewedPath: '/dev/null', saveWriting: () => {}, cancelWriting: () => {}, answer: () => {}, sendTyping: () => log.push('enter'), cancelTyping: () => log.push('esc') })
const W = { permission: false, ask: false }
const noGh = async () => {
  throw new Error('gh was called')
}

/** PR 153: ten files, each one hunk (`function partN()`), the code under it CODE-LINE. */
function big(): View {
  const v = newView({ arg: '153', number: 153 }, '/tmp')
  const { json, diff } = bigPr(NOW)
  v.pr = parsePr(JSON.stringify(json))
  v.files = mergeFiles(v.pr.files, parsePatch(diff))
  v.isLoading = false
  v.talk = { comments: [], threads: [] }
  return v
}
function small(): View {
  const v = newView({ arg: '152', number: 152 }, '/tmp')
  v.pr = parsePr(JSON.stringify(prJson(NOW)))
  v.files = mergeFiles(v.pr.files, parsePatch(PR_DIFF))
  v.isLoading = false
  v.talk = { comments: [], threads: [] }
  return v
}
const CH: Chapter[] = [
  { title: 'The API', why: 'where codes are checked', files: ['src/api/codes.ts', 'src/api/cart.ts'] },
  { title: 'Screens', why: 'what the shopper sees', files: ['src/ui/Total.tsx', 'src/ui/CodeInput.tsx'] },
]
const ok = <T,>(x: T | { error: string }): T => {
  if (x && typeof x === 'object' && 'error' in x) throw new Error(x.error)
  return x as T
}

describe('which PRs offer ≡ guide me', () => {
  test(`more than ${GUIDE_FILES} files, or more than ${GUIDE_LINES} lines changed; never a small one`, () => {
    assert.equal(isBig({ changedFiles: 9, additions: 10, deletions: 0 }, []), true)
    assert.equal(isBig({ changedFiles: 8, additions: 300, deletions: 100 }, []), false)
    assert.equal(isBig({ changedFiles: 2, additions: 300, deletions: 101 }, []), true)
    // The diff's files count when GitHub's count is short.
    assert.equal(isBig({ changedFiles: 3, additions: 1, deletions: 1 }, { length: 9 }), true)
    assert.equal(isBig(small().pr!, small().files!), false)
    assert.equal(isBig(big().pr!, big().files!), true)
  })
})

describe('what ≡ guide me sends', () => {
  test('exactly the file list with lines added and removed, each file\'s hunk headers, and the description: no line of code', () => {
    const v = big()
    const parts = guideParts(v.pr!, v.files!)
    assert.deepEqual(parts.map(p => [p.label, p.detail]), [['file list', '10 files'], ['hunk headers', '10 hunks'], ['PR description', undefined]])
    assert.equal(parts[0]!.text, `The files the PR changes (10 files, +120 −10), each with its lines added and removed:\n${BIG_FILES.map(p => `${p} +12 −1`).join('\n')}`)
    assert.equal(parts[1]!.text.split('\n')[0], 'Each file\'s hunk headers, the @@ lines of its diff with the function or section each hunk is in (no line of the code itself):')
    assert.deepEqual(parts[1]!.text.split('\n').slice(1, 5), ['src/api/codes.ts:', '  @@ -1,3 +1,14 @@ function part0()', 'src/api/cart.ts:', '  @@ -2,3 +2,14 @@ function part1()'])
    assert.equal(parts[2]!.text, `The PR's title and description, by alice:\nDiscount codes, end to end\n\n${v.pr!.body}`)
    for (const p of parts) assert.ok(!p.text.includes('CODE-LINE') && !p.text.includes('keep 0'), `${p.label} has code`)
  })

  test('a binary file, or one with no hunks, is said so; no description says so', () => {
    const v = big()
    v.pr = { ...v.pr!, body: '  ' }
    const f = v.files!
    const fs = [{ ...f[0]!, patch: { ...f[0]!.patch!, isBinary: true } }, { ...f[1]!, patch: undefined }, ...f.slice(2)] as typeof f
    const parts = guideParts(v.pr, fs)
    assert.match(parts[1]!.text, /\nsrc\/api\/codes\.ts: \(a binary file\)\nsrc\/api\/cart\.ts: \(no hunks\)\n/)
    assert.equal(parts[1]!.detail, '8 hunks')
    assert.match(parts[2]!.text, /\n\(no description\)$/)
  })

  test('the ask: ≡ guide me on the file list, the files in their usual order whatever is shown; gh never called', async () => {
    const v = big()
    v.guide = { at: NOW, chapters: CH, on: true }
    const a = ok(await buildAsk(v, { kind: 'guide' }, noGh))
    assert.equal(a.title, GUIDE_TITLE)
    assert.equal(a.prompt, 'Sort the files into chapters')
    assert.equal(a.guide, true)
    assert.deepEqual(a.where, { kind: 'review' })
    assert.equal(a.parts[0]!.text.split('\n')[1], 'src/api/codes.ts +12 −1')
    assert.equal(a.parts[0]!.text.split('\n')[5], 'src/db/migrate.ts +12 −1')
    assert.equal(newConv(v, a, 'g1', NOW).label, 'the file list')
    const w = { ...big(), files: undefined } as View
    assert.deepEqual(await buildAsk(w, { kind: 'guide' }, noGh), { error: 'The changes are still loading.' })
  })

  test('what Claude is told: the parts, to sort them into chapters in its <clued> tag, from these parts alone; a follow-up puts changed chapters in the tag again', async () => {
    const v = big()
    const a = ok(await buildAsk(v, { kind: 'guide' }, noGh)) as Ask
    const s: Sent = { pr: a.pr, title: a.title, parts: a.parts, where: a.where!, guide: true }
    const note = askNote(s, [], 'T4')
    assert.ok(note.includes(GUIDE_NOTE))
    assert.match(GUIDE_NOTE, /2 to 6\), most important first/)
    assert.match(GUIDE_NOTE, /"chapters":\[\{"title":"…","why":"…","files":\["path",…\]\}\]/)
    assert.match(GUIDE_NOTE, /don't read the files or the diff/)
    assert.match(note, /Don't fetch or look up more of the PR yourself/)
    assert.match(note, /src\/ui\/Total\.tsx:\n {2}@@ -4,3 \+4,14 @@ function part3\(\)/)
    assert.ok(!note.includes('CODE-LINE'))
    assert.ok(!note.includes('Make the change'))
    const f = askNote({ pr: prRef(v.pr!), title: GUIDE_TITLE, parts: [], followUp: { q: 'Sort the files into chapters', label: 'the file list', topic: 'T4', isGuide: true } }, ['file list'], 'T5')
    assert.ok(f.includes(GUIDE_AGAIN))
    assert.ok(!f.includes(GUIDE_NOTE))
    assert.ok(!askNote({ ...s, guide: false }, []).includes(GUIDE_NOTE))
  })
})

describe('reading the chapters back', () => {
  test('from the last <clued> tag that has chapters; a broken tag or none is undefined', () => {
    const tag = (x: unknown) => `<clued>${JSON.stringify(x)}</clued>`
    assert.deepEqual(chaptersIn(`Here.\n${tag({ topics: [], chapters: CH })}`), CH)
    assert.deepEqual(chaptersIn(`${tag({ chapters: [CH[0]] })} then ${tag({ chapters: CH })} ${tag({ topics: [] })}`), CH)
    assert.deepEqual(chaptersIn(`<threadline>${JSON.stringify({ chapters: [CH[1]] })}</threadline>`), [CH[1]])
    assert.equal(chaptersIn('I would read the API first.'), undefined)
    assert.equal(chaptersIn('<clued>{"chapters": [</clued>'), undefined)
    assert.equal(chaptersIn(tag({ chapters: 'API first' })), undefined)
    assert.equal(chaptersIn(tag({ chapters: [] })), undefined)
  })

  test('what does not look like a chapter is left out; titles and whys tidied', () => {
    assert.deepEqual(chaptersOf([null, 3, { title: 'No files' }, { title: 'Empty', files: [] }, { title: '  Two\n words ', why: ' a\n why ', files: [' a.ts ', 7, '', 'b.ts'] }, { files: ['c.ts'] }]), [
      { title: 'Two words', why: 'a why', files: ['a.ts', 'b.ts'] },
      { title: 'Chapter', why: '', files: ['c.ts'] },
    ])
    assert.equal(chaptersOf([{ title: 'x'.repeat(99), files: ['a'] }])![0]!.title.length, 60)
    assert.equal(chaptersOf({}), undefined)
    assert.equal(chaptersOf([{}]), undefined)
  })

  test('checked against the PR\'s files: each file once, in its first chapter, in Claude\'s order; paths written loosely found', () => {
    const paths = ['src/a.ts', 'src/b.ts', 'src/c.ts']
    const g = groupFiles([{ title: 'One', why: 'w1', files: ['./src/b.ts', '`src/a.ts`'] }, { title: 'Two', why: 'w2', files: ['b/src/a.ts', 'a/src/c.ts'] }], paths)!
    assert.deepEqual(g, [
      { title: 'One', why: 'w1', paths: ['src/b.ts', 'src/a.ts'] },
      { title: 'Two', why: 'w2', paths: ['src/c.ts'] },
    ])
  })

  test('files no chapter took go in Other, last, in their usual order; paths the PR doesn\'t have are said there; a chapter left with none goes', () => {
    const paths = ['a.ts', 'b.ts', 'c.ts', 'd.ts']
    const g = groupFiles([{ title: 'One', why: '', files: ['c.ts', 'ghost.ts'] }, { title: 'Gone', why: '', files: ['nope.ts'] }, { title: 'Dup', why: '', files: ['c.ts'] }], paths)!
    assert.deepEqual(g.map(x => [x.title, x.paths, !!x.isOther]), [['One', ['c.ts'], false], ['Other', ['a.ts', 'b.ts', 'd.ts'], true]])
    assert.equal(g[1]!.why, 'the files no chapter took; it also named 2 files the PR doesn\'t have (ghost.ts, nope.ts)')
    assert.equal(groupFiles([{ title: 'One', why: '', files: ['a.ts', 'b.ts', 'c.ts', 'd.ts'] }], paths)!.length, 1)
    assert.equal(groupFiles([{ title: 'One', why: '', files: ['x.ts'] }], paths), undefined)
  })
})

describe('kept per PR', () => {
  test('a guide alone keeps the PR\'s entry; read back as written, with its order; other entries untouched', () => {
    const path = join(tmp(), 'review-asks.json')
    writeFileSync(path, JSON.stringify({ prs: { 'acme/shop#1': { at: NOW, convs: [] } } }))
    assert.ok(saveConvs(path, 'acme/shop#153', [], NOW, [], { at: NOW, chapters: CH, on: true }))
    assert.deepEqual(loadGuide(path, 'acme/shop#153'), { at: NOW, chapters: CH, on: true })
    assert.ok(saveConvs(path, 'acme/shop#153', [], NOW, [], { at: NOW, chapters: CH, on: false }))
    assert.deepEqual(loadGuide(path, 'acme/shop#153'), { at: NOW, chapters: CH })
    assert.deepEqual(loadConvs(path, 'acme/shop#153'), [])
    assert.ok(JSON.parse(readFileSync(path, 'utf8')).prs['acme/shop#1'])
    // Failed, nothing before: only why.
    assert.ok(saveConvs(path, 'acme/shop#153', [], NOW, [], { at: NOW, failed: 'Claude\'s answer had no chapters to read' }))
    assert.deepEqual(loadGuide(path, 'acme/shop#153'), { at: NOW, failed: 'Claude\'s answer had no chapters to read' })
    // No guide, no convs, no notes: the entry goes.
    assert.ok(saveConvs(path, 'acme/shop#153', [], NOW))
    assert.equal(loadGuide(path, 'acme/shop#153'), undefined)
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).prs['acme/shop#153'], undefined)
  })

  test('a guide that doesn\'t look like one is not read; chapters that don\'t, dropped (and the order with them)', () => {
    const path = join(tmp(), 'review-asks.json')
    writeFileSync(path, JSON.stringify({ prs: { a: { at: NOW, convs: [], guide: 'x' }, b: { at: NOW, convs: [], guide: { chapters: CH } }, c: { at: NOW, convs: [], guide: { at: NOW, chapters: [{ title: 'x' }], on: true } } } }))
    assert.equal(loadGuide(path, 'a'), undefined)
    assert.equal(loadGuide(path, 'b'), undefined)
    assert.deepEqual(loadGuide(path, 'c'), { at: NOW })
    assert.equal(loadGuide(join(tmp(), 'none.json'), 'a'), undefined)
  })
})

describe('the files by chapter', () => {
  test('in chapter order, Other last, while on; in their usual order when off, or with no chapter the PR has', () => {
    const v = big()
    const usual = files(v).map(f => f.path)
    assert.deepEqual(usual, BIG_FILES)
    v.guide = { at: NOW, chapters: CH, on: true }
    assert.ok(isChaptered(v))
    assert.deepEqual(files(v).map(f => f.path), ['src/api/codes.ts', 'src/api/cart.ts', 'src/ui/Total.tsx', 'src/ui/CodeInput.tsx', 'src/db/migrate.ts', 'src/db/schema.ts', 'test/api.test.ts', 'test/ui.test.ts', 'docs/discounts.md', 'package.json'])
    assert.equal(files(v), files(v), 'worked out once')
    v.guide = { ...v.guide, on: false }
    assert.ok(!isChaptered(v))
    assert.deepEqual(files(v).map(f => f.path), usual)
    assert.equal(groupsOf(v)!.length, 3)
    v.guide = { at: NOW, chapters: [{ title: 'x', why: '', files: ['nope.ts'] }], on: true }
    assert.equal(groupsOf(v), undefined)
    assert.deepEqual(files(v).map(f => f.path), usual)
  })

  test('each chapter\'s heading before its first file, its why under it; a click folds its files to their bars', () => {
    const v = big()
    v.guide = { at: NOW, chapters: CH, on: true }
    const log: string[] = []
    let l = layout(v, 100, NOW, acts(log))
    let s = text(l.lines)
    const at = (x: string) => l.lines.findIndex(r => plain(r).includes(x))
    assert.ok(at('▾ 1 · The API · 2 files') < l.bars[0]!)
    assert.ok(at('▾ 2 · Screens · 2 files') < l.bars[2]! && at('▾ 2 · Screens') > l.bars[1]!)
    assert.ok(at('▾ Other · 6 files') < l.bars[4]! && at('▾ Other') > l.bars[3]!)
    assert.match(s, /\n {2}where codes are checked\n/)
    assert.match(s, /\n {2}the files no chapter took\n/)
    assert.ok(s.includes('CODE-LINE 0.0'))
    const head = l.lines[at('▾ 1 · The API')]!
    head.find(x => x.text.includes('The API'))!.action!()
    assert.deepEqual(log, ['draw'])
    l = layout(v, 100, NOW, acts())
    s = text(l.lines)
    assert.ok(s.includes('▸ 1 · The API'))
    assert.ok(!s.includes('CODE-LINE 0.0') && !s.includes('CODE-LINE 1.0'))
    assert.ok(s.includes('CODE-LINE 2.0'))
    assert.match(plain(fileBar(v, 0, 100, acts())), /^ ▸ src\/api\/codes\.ts · 1 of 10 · \+12 −1 · ≡ 1 The API · folded/)
    // Its bar opens one file again.
    fileBar(v, 0, 100, acts()).find(x => x.text === 'src/api/codes.ts')!.action!()
    assert.ok(v.opened.has('src/api/codes.ts'))
    // Off: no headings.
    v.guide = { ...v.guide, on: false }
    v.version++
    assert.ok(!text(layout(v, 100, NOW, acts()).lines).includes('The API · 2 files'))
  })

  test('a file\'s bar says its chapter (a click folds it) when there is room; not when narrow', () => {
    const v = big()
    v.guide = { at: NOW, chapters: CH, on: true }
    const bar = fileBar(v, 2, 100, acts())
    assert.match(plain(bar), /◂ src\/ui\/Total\.tsx · 3 of 10 · \+12 −1 · ≡ 2 Screens/)
    assert.match(plain(fileBar(v, 9, 100, acts())), /10 of 10 · \+12 −1 · ≡ Other/)
    const log: string[] = []
    bar.find(x => x.text === '≡ 2 Screens')!.action!.call(undefined)
    assert.equal(v.folds.get('ch:1'), true)
    assert.ok(!plain(fileBar(v, 2, 44, acts())).includes('≡'))
    assert.equal(chapterLabel({ title: 'A very long chapter title indeed, yes', why: '', paths: [] }, 3, 10), '≡ 3 A very lo…')
    assert.deepEqual(log, [])
  })

  test('chapterRows: numbered title, file count, why wrapped; Other unnumbered; ▸ when folded', () => {
    const rows = chapterRows({ title: 'The API', why: 'where codes are checked and applied, then kept on the cart for the total', paths: ['a', 'b'] }, 1, 40, { shut: false, toggle: () => {} })
    assert.deepEqual(rows.map(plain), ['', '▾ 1 · The API · 2 files', '  where codes are checked and applied,', '  then kept on the cart for the total'])
    assert.equal(plain(chapterRows({ title: 'Other', why: '', paths: ['a'], isOther: true }, 3, 40, { shut: true, toggle: () => {} })[1]!), '▸ Other · 1 file')
  })
})

describe('the overview, the footer, the panel and G', () => {
  test('the overview offers it on a big PR (what goes), says why when it failed, shows the chapters and the way back once sorted', () => {
    const v = big()
    const log: string[] = []
    let s = text(layout(v, 100, NOW, acts(log)).lines)
    assert.match(s, /≡ guide me {3}10 files, 130 lines: Claude sorts them into chapters, sent only the file list, hunk\n {13}headers and description, no code/)
    const o = layout(v, 100, NOW, acts(log)).lines.flat().find(x => x.text === '≡ guide me')!
    o.action!()
    assert.deepEqual(log, ['ask {"kind":"guide"}'])
    assert.ok(!text(layout(small(), 100, NOW, acts()).lines).includes('≡ guide me'))
    v.guide = { at: NOW, failed: 'Claude\'s answer had no chapters to read' }
    v.version++
    assert.match(text(layout(v, 100, NOW, acts()).lines), /≡ guide me {3}Claude's answer had no chapters to read: the files stay in their usual order/)
    v.guide = { at: NOW, chapters: CH, on: true }
    v.version++
    s = text(layout(v, 120, NOW, acts()).lines)
    assert.match(s, /≡ 2 chapters · ⇅ usual order · ↻ guide again {3}the files are in chapter order/)
    assert.equal(plain(guideRow({ w: 120, big: true, files: 10, lines: 130, groups: groupsOf(v)!, on: false, asking: false, ask: () => {}, toggle: () => {} })[0]!), '≡ 2 chapters · ≡ chapter order · ↻ guide again   the files are in their usual order')
    // While it is being asked, only the input says it.
    assert.deepEqual(guideRow({ w: 120, big: true, files: 10, lines: 130, on: false, asking: true, ask: () => {}, toggle: () => {} }), [])
  })

  test('the footer: G guide me on a big PR\'s overview, then G usual order / chapter order; nothing on a small one', () => {
    const v = big()
    assert.match(plain(footerLine(v, 200, false)), /G guide me/)
    assert.ok(!plain(footerLine(v, 200, true)).includes('guide me'))
    v.guide = { at: NOW, chapters: CH, on: true }
    assert.match(plain(footerLine(v, 200, true)), /G usual order/)
    v.guide = { ...v.guide, on: false }
    assert.match(plain(footerLine(v, 200, false)), /G chapter order/)
    assert.ok(!plain(footerLine(small(), 200, false)).includes('G '))
  })

  test('the panel: each chapter\'s title before its first file', () => {
    const v = big()
    v.guide = { at: NOW, chapters: CH, on: true }
    const rows = panelRows(v, 34, 60, acts(), [], NOW).map(plain)
    const at = (x: string) => rows.findIndex(r => r.includes(x))
    assert.ok(at('1 · The API') >= 0 && at('1 · The API') < at('src/api/codes.ts'))
    assert.ok(at('2 · Screens') < at('src/ui/Total.tsx') && at('src/ui/Total.tsx') < at('src/ui/CodeInput.tsx'))
    assert.ok(at('Other') < at('src/db/migrate.ts'))
    v.guide = { ...v.guide, on: false }
    assert.equal(panelRows(v, 34, 60, acts(), [], NOW).map(plain).findIndex(r => r.includes('The API')), -1)
  })

  test('G: asks on a big PR, switches the order once sorted, says why on a small one or while loading', () => {
    const v = big()
    let log: string[] = []
    reviewKey(v, 'G', keyIo(log), W)
    assert.deepEqual(log.filter(x => x !== 'draw'), ['ask {"kind":"guide"}'])
    v.guide = { at: NOW, chapters: CH, on: true }
    log = []
    reviewKey(v, 'G', keyIo(log), W)
    assert.deepEqual(log.filter(x => x !== 'draw'), ['order'])
    log = []
    reviewKey(small(), 'G', keyIo(log), W)
    assert.deepEqual(log.filter(x => x !== 'draw'), ['toast This PR is small (5 files, 78 lines): its files are read in their order. ≡ guide me is for big ones.'])
    log = []
    reviewKey({ ...big(), files: undefined } as View, 'G', keyIo(log), W)
    assert.deepEqual(log.filter(x => x !== 'draw'), ['toast The changes are still loading.'])
  })
})
