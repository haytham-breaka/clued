// Unified diffs in replies (app/patch.ts): parsing, numbering, the changed words, syntax colours,
// side by side at a width, the fold, the copy button, and how markdown and the chat show them.

import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { diffBlock, FOLD_AT, overlay, parsePatch, patchLines, resetViews, SPLIT_AT, viewOf, viewsKey } from '../../app/patch.ts'
import { K } from '../../app/code.ts'
import { markdown } from '../../app/markdown.ts'
import { chatLines } from '../../app/chat.ts'
import type { ChatCtx, TurnCache } from '../../app/chat.ts'
import { emptyBoard, keyOf } from '../../hooks/model.ts'
import type { Turn } from '../../app/session.ts'
import { lineCells } from '../../app/text.ts'
import type { Line } from '../../app/text.ts'

const plain = (l: Line) => l.map(s => s.text).join('')
const TWO = [
  'diff --git a/app/greet.ts b/app/greet.ts',
  'index 1111111..2222222 100644',
  '--- a/app/greet.ts',
  '+++ b/app/greet.ts',
  '@@ -10,4 +10,5 @@ export function greet(name: string) {',
  "   const hello = 'Hello'",
  "-  const msg = hello + ', ' + name",
  '+  const msg = `${hello}, ${name}!`',
  '+  log(msg)',
  '   return msg',
  ' }',
  '@@ -40,2 +41,2 @@',
  '-  return 1',
  '+  return 2',
  ' }',
  '--- a/README.md',
  '+++ b/README.md',
  '@@ -1,2 +1,2 @@',
  '-# Old title',
  '+# New title',
  ' Some text',
  '\\ No newline at end of file',
].join('\n')

/** A diff of `n` changed lines (n/2 removed, n/2 added) in one file. */
const long = (n: number) => ['--- a/x.py', '+++ b/x.py', `@@ -1,${n / 2} +1,${n / 2} @@`, ...Array.from({ length: n / 2 }, (_, i) => `-v${i} = ${i}`), ...Array.from({ length: n / 2 }, (_, i) => `+v${i} = ${i + 1}`)].join('\n')

beforeEach(() => resetViews())

describe('parsePatch', () => {
  test('files, hunks, paths, counts and line numbers', () => {
    const files = parsePatch(TWO)!
    assert.equal(files.length, 2)
    const [a, b] = files
    assert.equal(a!.path, 'app/greet.ts')
    assert.deepEqual([a!.added, a!.removed, a!.hunks.length], [3, 2, 2])
    assert.equal(a!.hunks[0]!.section, 'export function greet(name: string) {')
    const lines = a!.hunks[0]!.lines
    assert.deepEqual(lines.map(l => [l.kind, l.old, l.new]), [[' ', 10, 10], ['-', 11, undefined], ['+', undefined, 11], ['+', undefined, 12], [' ', 12, 13], [' ', 13, 14]])
    assert.deepEqual(a!.hunks[1]!.lines.map(l => [l.old, l.new]), [[40, undefined], [undefined, 41], [41, 42]])
    assert.equal(b!.path, 'README.md')
    assert.equal(b!.hunks[0]!.lines.at(-1)!.noEol, true)
  })

  test('a new file, a deleted one, a rename, a binary file, and timestamps after the paths', () => {
    const files = parsePatch([
      '--- /dev/null', '+++ b/new.go', '@@ -0,0 +1,2 @@', '+package main', '+',
      '--- a/gone.txt\t2024-01-01 00:00:00', '+++ /dev/null', '@@ -1 +0,0 @@', '-bye',
      'diff --git a/old.ts b/new.ts', 'similarity index 90%', 'rename from old.ts', 'rename to new.ts',
      'diff --git a/logo.png b/logo.png', 'Binary files a/logo.png and b/logo.png differ',
    ].join('\n'))!
    assert.deepEqual(files.map(f => [f.path, !!f.isNew, !!f.isDeleted, !!f.isBinary]), [['new.go', true, false, false], ['gone.txt', false, true, false], ['new.ts', false, false, false], ['logo.png', false, false, true]])
    assert.equal(files[2]!.from, 'old.ts')
    // A hunk header without counts has one line.
    assert.deepEqual(files[1]!.hunks[0]!.lines.map(l => l.old), [1])
  })

  test('hunks without file headers, and hunk counts that are wrong', () => {
    const [f] = parsePatch('@@ -1,1 +1,1 @@\n-a\n+b\n+c\n d')!
    assert.equal(f!.path, '')
    assert.deepEqual(f!.hunks[0]!.lines.map(l => l.kind + l.text), ['-a', '+b', '+c', ' d'])
    // An empty line inside a hunk is an empty context line.
    const [g] = parsePatch('@@ -1,3 +1,3 @@\n a\n\n-b\n+c')!
    assert.deepEqual(g!.hunks[0]!.lines.map(l => l.kind + l.text), [' a', ' ', '-b', '+c'])
  })

  test('not a unified diff: undefined', () => {
    assert.equal(parsePatch('- old\n+ new'), undefined)
    assert.equal(parsePatch('just some words'), undefined)
    assert.equal(parsePatch('--- a/x\n+++ b/x\n'), undefined)
    assert.equal(parsePatch('@@ -1 +1 @@\n-a\n+b\nthen prose after it'), undefined)
    assert.equal(parsePatch(''), undefined)
  })
})

describe('drawing a diff', () => {
  test('a header per file with its counts, hunk separators, numbers in the gutter, every row as wide as the block', () => {
    const rows = diffBlock(TWO, 70, 70, () => {})!
    const text = rows.map(plain)
    assert.match(text[0]!, /^ app\/greet\.ts +\+3 −2 {2}⧉ copy $/)
    assert.match(text[1]!, /^ ⋯ line 10 ⋯ export function greet/)
    assert.ok(text.some(t => /^ 11 - +const msg = hello/.test(t)))
    assert.ok(text.some(t => /^ 11 \+ +const msg = `/.test(t)))
    assert.ok(text.some(t => /^ 13 {3} +return msg/.test(t)), 'a context line has its new number')
    assert.ok(text.some(t => t.startsWith(' ⋯ line 41 ⋯')))
    assert.ok(text.some(t => /^ README\.md +\+1 −1 $/.test(t)), 'the second file has no copy button')
    assert.ok(text.some(t => t.includes('Some text  ⊘ no newline at end')))
    const w = lineCells(rows[0]!)
    assert.ok(w <= 70)
    for (const r of rows) assert.equal(lineCells(r), w)
    // Backgrounds: removed on red, added on green, the gutter not copied.
    const del = rows.find(r => plain(r).startsWith(' 11 -'))!
    assert.equal(del[0]!.noCopy, true)
    assert.ok(del.every(s => s.style?.bg === K.delBg || s.style?.bg === K.delWordBg))
    const add = rows.find(r => plain(r).startsWith(' 11 +'))!
    assert.ok(add.every(s => s.style?.bg === K.addBg || s.style?.bg === K.addWordBg))
  })

  test('the words that changed in a pair are marked, under the syntax colours of the file\'s language', () => {
    const rows = diffBlock(TWO, 70)!
    const add = rows.find(r => plain(r).startsWith(' 11 +'))!
    // `const` is a keyword in a .ts file, on the added line's green.
    assert.deepEqual(add.find(s => s.text === 'const')?.style, { fg: K.keyword, bg: K.addBg })
    assert.ok(add.some(s => s.style?.bg === K.addWordBg && s.text.includes('${')), 'the template string is marked as changed')
    const del = rows.find(r => plain(r).startsWith(' 11 -'))!
    assert.ok(del.some(s => s.style?.bg === K.delWordBg && s.text.includes('+')))
    // An unknown extension: red and green text, the changed words white.
    const plainRows = diffBlock('--- a/notes\n+++ b/notes\n@@ -1 +1 @@\n-the old word\n+the new word', 60)!
    const p = plainRows.find(r => plain(r).startsWith(' 1 +'))!
    assert.deepEqual(p.find(s => s.text === 'new')?.style, { fg: K.wordFg, bg: K.addWordBg })
    assert.equal(p.find(s => s.text.startsWith('the'))?.style?.fg, K.addFg)
  })

  test('overlay cuts spans where the marks start and end', () => {
    const out = overlay([{ text: 'abc', style: { fg: 1 } }, { text: 'def', style: { fg: 2 } }], [{ text: 'ab', isChanged: false }, { text: 'cd', isChanged: true }, { text: 'ef', isChanged: false }], 9)
    assert.deepEqual(out.map(s => [s.text, s.style?.fg, s.style?.bg]), [['ab', 1, undefined], ['c', 1, 9], ['d', 2, 9], ['ef', 2, undefined]])
    const same = [{ text: 'x' }]
    assert.equal(overlay(same, undefined, 9), same)
  })

  test('side by side when there is room: old on the left, new on the right; a click on the header flips it', () => {
    const wide = SPLIT_AT + 20
    const rows = diffBlock(TWO, 70, wide, () => {})!
    const text = rows.map(plain)
    assert.match(text[0]!, /⇆ unified {2}⧉ copy $/)
    const pair = text.find(t => t.startsWith(' 11 -'))!
    assert.match(pair, /^ 11 - +const msg = hello.* 11 \+ +const msg = `/)
    // The added line with no pair has its left side blank.
    assert.match(text.find(t => t.includes('log(msg)'))!, /^ +12 \+ +log\(msg\)/)
    // Context on both sides, each with its own number.
    assert.match(text.find(t => t.includes('return msg'))!, /^ 12 +return msg +13 +return msg/)
    for (const r of rows) assert.ok(lineCells(r) <= wide)
    // Each half is the same width: the right side starts in the same column on every row.
    const col = (t: string) => t.indexOf(' 11 +')
    assert.equal(col(pair), text.find(t => t.includes(' 12 +'))!.indexOf(' 12 +'))
    // The header's click flips it to unified, remembered for the block.
    rows[0]!.find(s => s.text.includes('app/greet.ts'))!.action!()
    assert.equal(viewOf(TWO).split, false)
    const flat = diffBlock(TWO, 70, wide, () => {})!.map(plain)
    assert.match(flat[0]!, /⇆ split {2}⧉ copy $/)
    assert.ok(flat.some(t => /^ 11 \+/.test(t)))
    // Too narrow: always unified, and the header flips nothing.
    resetViews()
    const narrow = diffBlock(TWO, 70, SPLIT_AT - 1)!
    assert.ok(!plain(narrow[0]!).includes('⇆'))
    assert.equal(narrow[0]!.find(s => s.text.includes('app/greet.ts'))!.action, undefined)
  })

  test('⧉ copy copies the diff as written', () => {
    let copied = ''
    const rows = diffBlock(TWO, 70, 70, t => (copied = t))!
    rows[0]!.find(s => s.text.includes('⧉ copy'))!.action!()
    assert.equal(copied, TWO)
  })

  test('a long diff folds after its first changed lines; a click opens it, another folds it again', () => {
    const raw = long(80)
    const rows = diffBlock(raw, 60)!
    const text = rows.map(plain)
    const changed = text.filter(t => /^ +\d+ [-+]/.test(t))
    assert.equal(changed.length, FOLD_AT)
    assert.match(text.at(-1)!, /^ ▸ 40 more lines +$/)
    rows.at(-1)![0]!.action!()
    const open = diffBlock(raw, 60)!.map(plain)
    assert.equal(open.filter(t => /^ +\d+ [-+]/.test(t)).length, 80)
    assert.match(open.at(-1)!, /▴ fewer lines/)
    diffBlock(raw, 60)!.at(-1)![1]!.action!()
    assert.match(diffBlock(raw, 60)!.map(plain).at(-1)!, /▸ 40 more lines/)
    // A few lines past the limit: shown whole.
    assert.ok(!diffBlock(long(46), 60)!.map(plain).some(t => t.includes('more line')))
    // The files the fold hides are counted.
    const two = `${long(60)}\n--- a/y.py\n+++ b/y.py\n@@ -1 +1 @@\n-a\n+b`
    assert.match(diffBlock(two, 60)!.map(plain).at(-1)!, /▸ 22 more lines \(1 more file\)/)
  })

  test('Arabic in a diff: code stays left to right, every row the block\'s width', () => {
    const raw = '--- a/ar.ts\n+++ b/ar.ts\n@@ -1 +1 @@\n-const s = "مرحبا"\n+const s = "مرحبا بالعالم"'
    for (const wide of [60, SPLIT_AT + 10]) {
      const rows = diffBlock(raw, 60, wide)!
      const w = lineCells(rows[0]!)
      for (const r of rows) {
        assert.equal(lineCells(r), w)
        assert.ok(!r.some(s => s.rtl), 'no row goes on the right of the bubble')
      }
    }
  })

  test('patchLines numbers to the widest number', () => {
    const rows = patchLines('x', parsePatch('@@ -998,3 +998,3 @@\n a\n-b\n+c\n d')!, 60).map(plain)
    assert.ok(rows.some(t => t.startsWith('  998   ')))
    assert.ok(rows.some(t => t.startsWith(' 1000   ')))
  })
})

describe('diffs in markdown', () => {
  const src = 'The change:\n\n```diff\n' + TWO + '\n```\n\nDone.'
  test('a ```diff block draws as a diff; one that isn\'t a unified diff stays code', () => {
    const lines = markdown(src, 70, () => {}).map(plain)
    assert.ok(lines.some(t => /^ app\/greet\.ts +\+3 −2/.test(t)))
    assert.ok(lines.some(t => t.startsWith(' ⋯ line 10 ⋯')))
    const fallback = markdown('```diff\n- old\n+ new\n```', 40, () => {})
    assert.match(plain(fallback[0]!), /^ diff +⧉ copy $/)
    assert.equal(plain(fallback[1]!).trim(), '- old')
    assert.equal(fallback[1]!.find(s => s.text === '- old')?.style?.fg, K.delSign)
    // ```patch too.
    assert.ok(markdown('```patch\n' + TWO + '\n```', 70).map(plain).some(t => t.startsWith(' README.md')))
  })

  test('the markdown cache follows a block\'s view', () => {
    const wide = SPLIT_AT + 10
    const before = markdown(src, 70, () => {}, undefined, false, wide).map(plain)
    assert.ok(before.some(t => t.includes('⇆ unified')))
    assert.equal(viewsKey(src), '')
    const head = markdown(src, 70, () => {}, undefined, false, wide).find(l => plain(l).includes('app/greet.ts'))!
    head[0]!.action!()
    assert.notEqual(viewsKey(src), '')
    assert.equal(viewsKey('no fences here'), '')
    const after = markdown(src, 70, () => {}, undefined, false, wide).map(plain)
    assert.ok(after.some(t => t.includes('⇆ split')))
  })
})

describe('diffs in the chat', () => {
  const NOW = 1_700_000_000_000
  const noop = () => {}
  const ctxOf = (turns: Turn[], extra: Partial<ChatCtx> = {}): ChatCtx => ({
    turns, kept: { board: emptyBoard(), reactions: {}, links: {} }, isResultsOnly: false, cwd: '/tmp/w', now: NOW, spin: '⠋',
    toggle: noop, reply: noop, replying: new Set(), react: noop, jump: noop, copy: noop, hover: '', unread: new Set(), waiting: new Set(),
    messageOf: () => undefined, replyOf: () => undefined, isLost: () => false, chainOf: () => 0, openChain: noop, askAgain: noop, work: 'folded', poke: noop,
    isWorking: false, agentName: () => undefined, openAgent: noop, setRead: noop, dismiss: noop,
    ...extra,
  })
  const answer = 'Here:\n\n```diff\n' + TWO + '\n```'
  const t: Turn = { key: keyOf('show a diff'), text: 'show a diff', at: NOW, steps: [], live: '', pending: '', isDone: true, isOpen: false, answer }

  test('a wide chat widens the bubble for the diff side by side; a narrow one keeps it unified in the measure', () => {
    const wide = chatLines(ctxOf([t]), 170).lines.map(plain)
    const row = wide.find(l => l.includes(' 11 -'))!
    assert.match(row, / 11 - .* 11 \+ /)
    assert.ok(Math.max(...wide.map(l => l.length)) > 90, 'past the 80-column measure')
    const narrow = chatLines(ctxOf([t]), 100).lines.map(plain)
    assert.ok(!narrow.find(l => l.includes(' 11 -'))!.includes(' 11 +'))
  })

  test('kept frames show a flipped view once the app draws again (TurnCache)', () => {
    const cache: TurnCache = { epoch: '1', segs: new WeakMap() }
    const first = chatLines(ctxOf([t], { cache }), 170)
    assert.ok(cache.segs.has(t))
    const head = first.lines.find(l => plain(l).includes('app/greet.ts'))!
    head.find(s => s.action && s.text.includes('greet'))!.action!()
    // A click draws: a new epoch, and the message is laid out again with the block unified.
    cache.epoch = '2'
    const next = chatLines(ctxOf([t], { cache }), 170).lines.map(plain)
    assert.ok(!next.find(l => l.includes(' 11 -'))!.includes(' 11 +'))
    assert.ok(next.some(l => l.includes('⇆ split')))
  })
})
