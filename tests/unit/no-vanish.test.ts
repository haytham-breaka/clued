// Words Claude wrote never vanish once shown: what of streaming words may show yet (a mark or a tag
// starting waits; words with no mark stream as thinking out loud, never in a bubble), which words are
// meant for you (isForYou: never folded, in a bubble), words written before a step (kept where they
// were: whole while they are Claude's latest, then a line a click opens), updates folded only once
// read, a tag's mention left in prose, and a side answer that failed after some words came.

import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptyBoard, keyOf, stripTag } from '../../hooks/model.ts'
import { chatLines } from '../../app/chat.ts'
import type { ChatCtx } from '../../app/chat.ts'
import { isForYou, shownSoFar, splitAtMark } from '../../app/inbox.ts'
import { foldedUpdates } from '../../app/chat.ts'
import type { Step, Turn } from '../../app/session.ts'
import type { ClaudeEvent } from '../../app/claude.ts'
import type { Line } from '../../app/text.ts'

// btw.ts asks session.ts where sessions live, which reads HOME when it loads: a temp one first.
const home = mkdtempSync(join(tmpdir(), 'clued-vanish-'))
process.env.HOME = home
after(() => rmSync(home, { recursive: true, force: true }))
const { Btw } = await import('../../app/btw.ts')

const NOW = 1_700_000_000_000
const noop = () => {}
const turn = (text: string, extra: Partial<Turn> = {}): Turn => ({ key: keyOf(text), text, at: NOW, steps: [], live: '', pending: '', isDone: true, isOpen: false, ...extra })
const step = (id: string, said?: string): Step => ({ tool: { id, name: 'Bash', input: { command: 'make', description: `Step ${id}` } }, result: 'ok', ...(said ? { said } : {}) })
let pokes = 0
const ctxOf = (turns: Turn[], extra: Partial<ChatCtx> = {}): ChatCtx => ({
  turns, kept: { board: emptyBoard(), reactions: {}, links: {} }, isResultsOnly: false, cwd: '/tmp/w', now: NOW, spin: '⠋',
  toggle: noop, reply: noop, replying: new Set(), react: noop, jump: noop, copy: noop, hover: '', unread: new Set(), waiting: new Set(),
  messageOf: () => undefined, replyOf: () => undefined, isLost: () => false, chainOf: () => 0, openChain: noop, askAgain: noop, work: 'folded', poke: () => pokes++,
  isWorking: true, agentName: () => undefined, openAgent: noop, setRead: noop, dismiss: noop,
  ...extra,
})
const plain = (l: Line) => l.map(s => s.text).join('').trimEnd()
const lines = (turns: Turn[], extra: Partial<ChatCtx> = {}) => chatLines(ctxOf(turns, extra), 100).lines
const shown = (turns: Turn[], extra: Partial<ChatCtx> = {}) => lines(turns, extra).map(plain).join('\n')

const SAID = 'Checking the **build** first.\n\nThen the tests, one by one.'

describe('what of streaming words shows yet', () => {
  test('a reply mark or a tag still being written waits; anything else shows', () => {
    for (const [given, want] of [
      ['Done.\n<', 'Done.'],
      ['Done.\n<<rep', 'Done.'],
      ['Done.\n<<reply T4>', 'Done.'],
      ['<', ''],
      ['<cl', ''],
      ['<clued', ''],
      ['Done. <thread', 'Done. '],
      // A whole mark, or a whole tag's start, is the app's to read: it isn't held.
      ['Done.\n<<reply T4>>', 'Done.\n<<reply T4>>'],
      ['Done.\n<clued>{"to', 'Done.\n<clued>{"to'],
      // Words that only look like one go on showing.
      ['if a < b', 'if a < b'],
      ['see <div>', 'see <div>'],
      ['a <<b>> c', 'a <<b>> c'],
      ['plain words', 'plain words'],
    ]) assert.equal(shownSoFar(given), want, JSON.stringify(given))
  })

  test('a reply streaming its tag a piece at a time shows no bubble for it', () => {
    const t = turn('go', { isDone: false, live: '<' })
    assert.ok(!shown([t]).includes('<'))
    t.live = '<clued'
    assert.ok(!shown([t]).includes('<clued'))
    t.live = 'All done.\n<cl'
    const s = shown([t])
    assert.match(s, /All done\.▍/)
    assert.ok(!s.includes('<cl'))
  })
})

describe('words written before a step', () => {
  test('whole while they are the latest, through later steps; a line once Claude writes again or is done', () => {
    const s1 = step('1', SAID)
    const t = turn('build it', { isDone: false, steps: [s1] })
    let s = shown([t])
    // As Markdown, as in the bubble they streamed in.
    assert.match(s, /▎ Checking the build first\.\n.*▎\n.*▎ Then the tests, one by one\./)
    // A step with no words of its own: still whole.
    t.steps.push(step('2'))
    assert.match(shown([t]), /Then the tests, one by one\./)
    // Claude writes again: the reply streams, and they stay as their first line.
    t.live = 'All green now.'
    s = shown([t])
    assert.match(s, /▎ Checking the build first\. ▸/)
    assert.ok(!s.includes('Then the tests'))
    assert.match(s, /All green now\.▍/)
    // Done: still there, above the answer.
    t.live = ''
    t.isDone = true
    t.answer = 'All green now.'
    t.parts = [{ to: [], text: 'All green now.', id: `${t.key}:0` }]
    const rows = lines([t]).map(plain)
    const note = rows.findIndex(r => r.includes('▎ Checking the build first. ▸'))
    assert.ok(note > 0 && note < rows.findIndex(r => r.includes('All green now.')))
  })

  test('a click on the line shows them whole, another folds them again', () => {
    const s1 = step('1', SAID)
    const t = turn('build it', { steps: [s1], answer: 'Done.', parts: [{ to: [], text: 'Done.' }] })
    const row = lines([t]).find(l => plain(l).includes('Checking the'))!
    const was = pokes
    row.find(sp => sp.action)!.action!()
    assert.equal(s1.isSaidOpen, true)
    assert.equal(pokes, was + 1)
    const whole = lines([t])
    assert.ok(whole.map(plain).some(l => l.includes('Then the tests, one by one.')))
    whole.find(l => plain(l).includes('Then the tests'))!.find(sp => sp.action)!.action!()
    assert.equal(s1.isSaidOpen, false)
  })

  test('longer than a row: its first row, with ▸; words of one row have no ▸', () => {
    const long = step('1', 'word '.repeat(60).trim())
    const short = step('2', 'Now the readme.')
    const t = turn('go', { steps: [long, short], answer: 'Done.', parts: [{ to: [], text: 'Done.' }] })
    const s = shown([t])
    assert.match(s, /▎ word word[ a-z]* ▸$/m)
    assert.match(s, /▎ Now the readme\.$/m)
  })

  test('with the steps listed they show there, once; results only hides them once the turn is done', () => {
    const t = turn('go', { steps: [step('1', 'Now the readme.')], answer: 'Done.', parts: [{ to: [], text: 'Done.' }] })
    const count = (s: string) => s.split('Now the readme.').length - 1
    assert.equal(count(shown([t], { work: 'all' })), 1)
    // Listing only the edits, the list shows no words: they stay as their line.
    assert.equal(count(shown([t], { work: 'edits' })), 1)
    assert.equal(count(shown([t], { isResultsOnly: true })), 0)
    t.isDone = false
    assert.equal(count(shown([t], { isResultsOnly: true })), 1)
  })

  test('marks and a tag in them are not shown', () => {
    const t = turn('go', { isDone: false, steps: [step('1', 'Looking now.\n<clued>{"topics":[]}</clued>')] })
    const s = shown([t])
    assert.match(s, /▎ Looking now\./)
    assert.ok(!s.includes('clued'))
  })
})

describe('words meant for you, and thinking out loud', () => {
  // Meant for you: a link or a path given to you, a question to you, something to do, a result.
  const forYou = [
    'The preview is up:\nhttps://preview.example.dev/run/42',
    "Here's the report: https://example.com/r/1",
    'Saved to ~/reports/summary.pdf',
    'Open http://localhost:5173/settings to see the new toggle.',
    'Should I merge it now, or wait for the review?',
    'Do you want me to keep the old flag?',
    'Can you check whether the login page loads on your phone?',
    'Please reload the extension, then try again.',
    'Done: PR #212 is merged and the release is out.',
    '**Summary:** three fixes, all tested.',
    'PR: https://github.com/o/r/pull/9',
    'هل تريد أن أدمج التغيير الآن؟',
    'افتح الرابط https://preview.example.dev/run/42 وجرّب الصفحة',
    'شغّل npm test عندك وأخبرني بالنتيجة.',
    'إليك التقرير: ~/reports/summary.pdf',
    'حفظت التقرير في ~/reports/summary.pdf',
    'تمّ: دُمج الطلب ونُشر الإصدار.',
  ]
  // Thinking out loud, a path, a command or a link named in passing: Claude's own work.
  const narration = [
    'Let me look at app/chat.ts first.',
    'The error in tests/unit/x.test.ts suggests the fixture is stale.',
    "I'll run npm test to see what breaks.",
    'Now let me check https://docs.example.com/api for the limits.',
    'Checking /home/u/project/package.json for the version.',
    'Hmm, why does it fail? Maybe the cache.',
    'Good, the build passes.',
    'Interesting: the server returns 404 for /api/v2.',
    'Found it. The bug is in the parser.',
    'دعني أقرأ الملف app/chat.ts أولاً.',
    'الآن سأشغّل الاختبارات.',
    'سأفتح الملف وأجرّب الإصلاح.',
    'حسناً، البناء ناجح.',
  ]
  test('isForYou: a link, path or command given to you, a question to you, a request, a result', () => {
    for (const t of forYou) assert.equal(isForYou(t), true, t)
  })
  test('isForYou: thinking out loud is not, even naming a path, a command or a link in passing', () => {
    for (const t of narration) assert.equal(isForYou(t), false, t)
    assert.equal(isForYou(''), false)
    assert.equal(isForYou('<clued>{"topics":[]}</clued>'), false)
  })

  test('meant for you before a step: in a bubble, whole, while working and after; never a ▸', () => {
    const t = turn('go', { isDone: false, steps: [step('1', 'The preview is up:\nhttps://preview.example.dev/run/42\n\nOpen it to check.')], live: 'Now the screenshots.' })
    for (const done of [false, true]) {
      Object.assign(t, done ? { isDone: true, live: '', answer: 'All set.', parts: [{ to: [], text: 'All set.' }] } : {})
      const s = shown([t])
      assert.match(s, /│ The preview is up: https:\/\/preview\.example\.dev\/run\/42 +│/)
      assert.match(s, /│ Open it to check\. +│/)
      assert.ok(!/preview\.example[^\n]*▸/.test(s))
    }
    // Results only, done: still there.
    assert.match(shown([t], { isResultsOnly: true }), /preview\.example\.dev\/run\/42/)
    // The steps listed: there, in its bubble, once.
    assert.equal(shown([t], { work: 'all' }).split('preview.example.dev/run/42').length - 1, 1)
  })
})

describe('words with no mark, as they stream', () => {
  test('split at the first <<reply>> mark: before it, no bubble; from it, the parts', () => {
    assert.deepEqual(splitAtMark('Let me look.'), { lead: 'Let me look.', marked: '' })
    assert.deepEqual(splitAtMark('Let me look.\n<<reply T2>>\nIt works.'), { lead: 'Let me look.\n', marked: '<<reply T2>>\nIt works.' })
    assert.deepEqual(splitAtMark('<<reply T2>>\nIt works.'), { lead: '', marked: '<<reply T2>>\nIt works.' })
  })

  test('stream as thinking out loud is drawn, never in a bubble; a reply part streams into its bubble', () => {
    const t = turn('go', { isDone: false, steps: [step('1')], live: 'Let me check the logs' })
    const claude = () => shown([t]).split('Claude')[1]!
    let s = claude()
    assert.match(s, /▎ Let me check the logs▍/)
    assert.ok(!s.includes('╭'), 'no bubble')
    t.live = 'Let me check the logs.\n<<reply T1>>\nThe build is green'
    s = claude()
    assert.match(s, /▎ Let me check the logs\.\n/)
    assert.match(s, /│ The build is green▍ *│/)
    // Done with no mark: the answer, in its bubble.
    Object.assign(t, { isDone: true, live: '', answer: 'It works.', parts: [{ to: [], text: 'It works.' }] })
    assert.match(shown([t]), /│ It works\. *│/)
  })
})

describe('updates folded under a later one', () => {
  const upd = (key: string, text: string, extra: Partial<Turn> = {}) => turn('', { key, followUp: ['ask'], answer: text, parts: [{ to: [], text }], ...extra })
  test('only one that may fold (you had read it, not meant for you) folds; the rest stay', () => {
    const ask = turn('go', { key: 'ask', answer: 'Started.' })
    const a = upd('u1', 'Waiting for CI.', { folds: true })
    const b = upd('u2', 'CI is running: https://ci.example.dev/runs/7')
    const c = upd('u3', 'Merged.')
    let f = foldedUpdates([ask, a, b, c])
    // a folds under b; b, with its link, stays, above c.
    assert.equal(f.foldedInto.get(a), b)
    assert.equal(f.foldedInto.get(b), undefined)
    // Now b may: a folds with it, under c.
    b.folds = true
    f = foldedUpdates([ask, a, b, c])
    assert.equal(f.foldedInto.get(a), c)
    assert.equal(f.foldedInto.get(b), c)
  })
})

describe('the tag in what Claude writes', () => {
  test('a mention of it in prose or code stays; a tag itself goes', () => {
    assert.equal(stripTag('The app reads the <clued> tag at the end.'), 'The app reads the <clued> tag at the end.')
    assert.equal(stripTag('Write `<clued>{"topics":[]}</clued>` last.'), 'Write `<clued>{"topics":[]}</clued>` last.')
    assert.equal(stripTag('Like this:\n```\n<clued>{"topics":[]}</clued>\n```'), 'Like this:\n```\n<clued>{"topics":[]}</clued>\n```')
    assert.equal(stripTag('Done.\n<clued>{"topics":[]}</clued>'), 'Done.')
    assert.equal(stripTag('Done.\n<clued>{"topics":['), 'Done.')
  })
})

describe('a side answer that fails', () => {
  test('keeps the words that came before, the error under them', () => {
    let emit: (e: ClaudeEvent) => void = noop
    const btw = new Btw(noop, (_o, e) => {
      emit = e
      return { send: noop, close: noop, answerPermission: noop, answerAsk: noop }
    })
    const a = btw.ask('why?', { sessionId: '', model: '', cwd: '/tmp', after: '' })
    emit({ kind: 'text-delta', text: 'Because the cache ' })
    emit({ kind: 'text-delta', text: 'was cold.\n<clu' })
    assert.equal(a.answer, 'Because the cache was cold.')
    emit({ kind: 'exit', code: 1, stderr: 'boom' })
    const s = btw.lines(a, 80, { copy: noop, spin: '⠋' }).map(plain).join('\n')
    assert.match(s, /Because the cache was cold\./)
    assert.match(s, /✕ The side question stopped before answering: boom\./)
  })
})
