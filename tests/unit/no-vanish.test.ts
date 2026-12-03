// Words Claude wrote never vanish once shown: what of streaming words may show yet (a mark or a tag
// starting waits), words written before a step (kept where they were: whole while they are Claude's
// latest, then a line a click opens), and a side answer that failed after some words came.

import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptyBoard, keyOf } from '../../hooks/model.ts'
import { chatLines } from '../../app/chat.ts'
import type { ChatCtx } from '../../app/chat.ts'
import { shownSoFar } from '../../app/inbox.ts'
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
