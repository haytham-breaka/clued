// The usability eval's deterministic half (eval/usability/core.ts) and its task checks: reading the
// AI user's answers, key names, labels and views on a screen, and the metrics. No model calls.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { dividerOf, findAll, firstJson, labels, metrics, normalize, parseReply, showScreen, split, tmuxKey, viewOf, type Step } from '../../eval/usability/core.ts'
import { TASKS, type Evidence } from '../../eval/usability/tasks.ts'
import { sideQuestions } from '../../eval/usability/run.ts'
import { SETUP } from '../e2e/fake-usability.ts'

const panelRow = (left: string, right: string) => `${left.padEnd(20)}│${right}`
const CHAT = [
  panelRow('≡ Overview  ○ idle', '   ✻  Claude · 10:00'),
  panelRow('Agents      1', '     ╭─ ↩ “Which port does staging use?” ─╮'),
  panelRow('  ✓ James (reviewer)', '     │ Staging listens on port 9412.    │'),
  panelRow('', '     ╰──────────────────────────────────╯'),
  panelRow('Your recent  ?  ⌕  3', '       ☆ save   👍 👎 ❓ 👀  ↩ reply  ⧉ copy'),
  panelRow('', ' ╭──────────────────────────────╮'),
  panelRow('', ' │ Message Claude               │'),
  panelRow('', ' ╰──────────────────────────────╯'),
].join('\n')

describe('reading the AI user', () => {
  test('a JSON object alone, in a fenced block, or after words; strings with braces in them', () => {
    assert.deepEqual(firstJson('{"a":1}'), { a: 1 })
    assert.deepEqual(firstJson('Sure.\n```json\n{"a":{"b":"}"}}\n```'), { a: { b: '}' } })
    assert.deepEqual(firstJson('I will click. {"a":"x \\" {"} trailing'), { a: 'x " {' })
    assert.throws(() => firstJson('no json'), /no JSON/)
    assert.throws(() => firstJson('{"a":'), /unterminated/)
  })

  test('each action, its note and its confusion flag', () => {
    const r = parseReply('{"thought":"The box is there.","confused":true,"action":{"type":"type","text":"hi"}}')
    assert.deepEqual(r, { thought: 'The box is there.', confused: true, action: { type: 'type', text: 'hi' } })
    assert.deepEqual(parseReply('{"action":{"type":"key","key":"Ctrl+G"}}').action, { type: 'key', key: 'Ctrl+G' })
    assert.deepEqual(parseReply('{"action":{"type":"click","label":"↩ reply","nth":"1"}}').action, { type: 'click', label: '↩ reply', nth: 1 })
    assert.deepEqual(parseReply('{"action":{"type":"hover","row":3,"col":40}}').action, { type: 'hover', row: 3, col: 40 })
    assert.deepEqual(parseReply('{"action":{"type":"scroll","dir":"down"}}').action, { type: 'scroll', dir: 'down' })
    assert.deepEqual(parseReply('{"action":{"type":"wait"}}').action, { type: 'wait' })
    assert.deepEqual(parseReply('{"action":{"type":"done","answer":"cache.ts"}}').action, { type: 'done', answer: 'cache.ts' })
    assert.deepEqual(parseReply('{"action":{"type":"give up","reason":"lost"}}').action, { type: 'give_up', reason: 'lost' })
    assert.equal(parseReply('{"action":{"type":"press","key":"y"}}').action.type, 'key')
    assert.equal(parseReply('{"action":{"type":"move","label":"x"}}').action.type, 'hover')
    assert.equal(parseReply('{"confused":"yes","action":{"type":"wait"}}').confused, false)
  })

  test('tool-call markup written instead of JSON is read as the action it names', () => {
    const markup = (body: string) => parseReply(body).action
    assert.deepEqual(markup('<invoke name="key">\n<parameter name="key">Enter</parameter>\n</invoke>\n</invoke>\n<invoke name="wait">\n</invoke>'), { type: 'key', key: 'Enter' })
    assert.deepEqual(markup('<invoke name="type"><parameter name="text">/tasks</parameter></invoke>'), { type: 'type', text: '/tasks' })
    assert.deepEqual(markup('<invoke><parameter name="key">Ctrl+O</parameter></invoke>'), { type: 'key', key: 'Ctrl+O' })
    assert.deepEqual(markup('<parameter name="type">{"type":"type","text":"x"}</parameter>'), { type: 'type', text: 'x' })
    const r = parseReply('<invoke>\n<parameter name="action">{"type":"key","key":"Ctrl+O"}</parameter>\n<parameter name="thought">Open the transcript.</parameter>\n<parameter name="confused">true</parameter>\n</invoke>')
    assert.deepEqual(r, { thought: 'Open the transcript.', confused: true, action: { type: 'key', key: 'Ctrl+O' } })
    // An empty call first, the real one after; JSON after markup.
    assert.deepEqual(markup('<invoke name="done">\n</invoke>\n<invoke name="done"><parameter name="answer">two files</parameter></invoke>'), { type: 'done', answer: 'two files' })
    assert.deepEqual(markup('<invoke><parameter name="arguments">{}</parameter></invoke>\n{"thought":"t","action":{"type":"key","key":"Ctrl+O"}}'), { type: 'key', key: 'Ctrl+O' })
    assert.deepEqual(markup('<parameter name="action">{"thought":"t","action":{"type":"key","key":"Esc"}}</parameter>\n</invoke>'), { type: 'key', key: 'Esc' })
    // JSON beside markup wins: it is what was asked for.
    assert.deepEqual(markup('<invoke name="key">\n<parameter name="key">Ctrl+A</parameter>\n</invoke>\njson\n{"thought":"t","action":{"type":"key","key":"Ctrl+K"}}'), { type: 'key', key: 'Ctrl+K' })
    assert.deepEqual(markup('<invoke name="key">\n</invoke>\n{"action":{"type":"key","key":"Ctrl+O"}}\n</invoke>'), { type: 'key', key: 'Ctrl+O' })
    // A bare action object, and an action given as its type alone.
    assert.deepEqual(markup('{"type":"key","key":"Esc"}'), { type: 'key', key: 'Esc' })
    assert.deepEqual(markup('{"thought":"t","action":"wait"}'), { type: 'wait' })
    assert.throws(() => parseReply('<invoke name="x">\n</invoke>'), /unknown action type "x"/)
    assert.throws(() => parseReply('no json here'), /no JSON object/)
  })

  test('nonsense is refused', () => {
    assert.throws(() => parseReply('{"action":{"type":"teleport"}}'), /unknown action/)
    assert.throws(() => parseReply('{"action":{"type":"done","answer":""}}'), /needs an answer/)
    assert.throws(() => parseReply('{"action":{"type":"key","key":" "}}'), /needs a key/)
    assert.throws(() => parseReply('{"action":{"type":"click"}}'), /needs a label/)
    assert.throws(() => parseReply('{"action":{"type":"type","text":""}}'), /needs text/)
  })
})

describe('keys', () => {
  test('as people name them, as tmux names them', () => {
    const cases: [string, string | undefined][] = [
      ['Enter', 'Enter'], ['esc', 'Escape'], ['Escape', 'Escape'], ['Shift+Tab', 'BTab'], ['Tab', 'Tab'], ['Backspace', 'BSpace'],
      ['Ctrl+G', 'C-g'], ['ctrl+g', 'C-g'], ['C-g', 'C-g'], ['Ctrl + Z', 'C-z'], ['Alt+Up', 'M-Up'], ['Alt+↑', 'M-Up'], ['Option+Right', 'M-Right'],
      ['Alt+Enter', 'M-Enter'], ['PageUp', 'PPage'], ['PgDn', 'NPage'], ['Delete', 'DC'], ['F1', 'F1'], ['y', 'y'], ['?', '?'],
      ['Shift+Up', 'S-Up'], ['Shift+a', 'A'], ['Ctrl+Left', 'C-Left'], ['Space', 'Space'], ['Cmd+K', undefined], ['Hyper', undefined], ['', undefined],
    ]
    for (const [name, want] of cases) assert.equal(tmuxKey(name), want, name)
  })
})

describe('the screen', () => {
  test('the divider, and a row split into panel and chat', () => {
    assert.equal(dividerOf(CHAT), 21)
    assert.deepEqual(split(CHAT.split('\n')[2]!, 21), { panel: '  ✓ James (reviewer)', chat: '     │ Staging listens on port 9412.    │' })
    assert.equal(dividerOf('no panel here'), 0)
    assert.deepEqual(split('all chat', 0), { panel: '', chat: 'all chat' })
  })

  test('clickable-looking labels, and every match of a text, in cells', () => {
    const ls = labels(CHAT)
    assert.ok(ls.some(l => l.label === '↩ reply' && l.row === 5))
    assert.ok(ls.some(l => l.label === '☆ save'))
    assert.ok(ls.some(l => l.label === '⌕' && l.row === 5 && l.col === 17))
    assert.ok(ls.some(l => l.label === '?' && l.row === 5 && l.col === 14))
    assert.ok(ls.some(l => l.label === '≡ Overview'))
    // The emoji are two cells wide: the columns after them count them so.
    const reply = ls.find(l => l.label === '↩ reply')!
    assert.equal(reply.col, findAll(CHAT, '↩ reply')[0]!.col)
    assert.deepEqual(findAll('ab ab\nab', 'ab'), [{ row: 1, col: 1 }, { row: 1, col: 4 }, { row: 2, col: 1 }])
    assert.deepEqual(findAll('x', ''), [])
  })

  test('which view the chat area shows', () => {
    const view = (first: string, rest = '') => [panelRow('≡', first), panelRow('', rest)].join('\n')
    assert.equal(viewOf(CHAT), 'chat')
    assert.equal(viewOf(view(' ← back  ◇ James (reviewer) · Review the payments module   ↳ “Have…”')), 'view: James (reviewer)')
    assert.equal(viewOf(view(' ← back  ✦ Comet   score 0  best 0')), 'game')
    assert.equal(viewOf(view(' x', ' ╭─ ⌕ search your messages ─╮')), 'search')
    assert.equal(viewOf(view(' x', ' ╭─ ⚑ feedback · title ─╮')), 'feedback: form')
    assert.equal(viewOf(view(' x', ' ╭─ ⚑ feedback · preview ─╮')), 'feedback: preview')
    assert.equal(viewOf(view(' x', ' ╭─ Select model · for this session')), 'model picker')
    assert.equal(viewOf(view(' x', ' ❓ Claude asks')), 'question card')
    assert.equal(viewOf(view(' x', ' ╭ status ─')), 'status card')
    assert.equal(viewOf(view(' x', ' │ Playing Comet: your keys go to the game')), 'game')
  })

  test('times and spinners aside, two screens are the same', () => {
    assert.equal(normalize('⠋ Working 4s · 10:01'), normalize('⠴ Working 12s · 10:02'))
    assert.notEqual(normalize('a'), normalize('b'))
  })

  test('the screen as the AI user gets it: numbered rows, a ruler, the labels and the pointer', () => {
    const s = showScreen(CHAT, { row: 3, col: 30 })
    assert.match(s, /^col1 {9}11 {8}21/)
    assert.match(s, /^ 1\|≡ Overview/m)
    assert.match(s, /↩ reply @5,\d+/)
    assert.match(s, /Mouse pointer at 3,30\./)
    assert.match(showScreen('plain'), /labels \(row,col\): none found\nMouse pointer: not over the window yet\./)
  })
})

describe('metrics', () => {
  const step = (n: number, action: Step['action'], over: Partial<Step> = {}): Step => ({ n, thought: '', confused: false, action, did: '', viewBefore: 'chat', viewAfter: 'chat', noop: false, costUsd: 0.01, ms: 1000, ...over })
  test('wrong turns: no-ops, unreadable actions, Esc presses and views the task does not need', () => {
    const steps = [
      step(1, { type: 'key', key: 'Ctrl+F' }, { viewAfter: 'search' }),
      step(2, { type: 'key', key: 'Esc' }, { viewBefore: 'search' }),
      step(3, { type: 'click', label: 'James' }, { viewAfter: 'view: James (reviewer)' }),
      step(4, { type: 'key', key: 'Escape' }, { viewBefore: 'view: James (reviewer)' }),
      step(5, { type: 'click', label: 'x' }, { noop: true, thought: 'Hmm, not sure where that is.' }),
      step(6, { type: 'wait' }, { noop: true }),
      step(7, { type: 'invalid', raw: '?', error: 'no JSON' }, { noop: true, confused: true }),
      step(8, { type: 'done', answer: 'refund.ts' }, { noop: true }),
    ]
    const m = metrics(steps, /reviewer/)
    assert.deepEqual(m.views, ['search', 'chat', 'view: James (reviewer)', 'chat'])
    assert.deepEqual(m.wrongViews, ['search'])
    // Esc out of the search (opened by mistake) is a wrong turn; Esc out of the agent's view is the way back.
    assert.equal(m.escapes, 2)
    assert.equal(m.wrongEscapes, 1)
    assert.equal(m.noops, 1)
    assert.equal(m.invalid, 1)
    assert.equal(m.wrongTurns, 1 + 1 + 1 + 1)
    // Esc in the chat is a wrong turn too; a no-op Esc counts once, as a no-op.
    const chatEsc = metrics([step(1, { type: 'key', key: 'esc' }), step(2, { type: 'key', key: 'Esc' }, { noop: true })], /x/)
    assert.deepEqual([chatEsc.escapes, chatEsc.wrongEscapes, chatEsc.noops, chatEsc.wrongTurns], [2, 1, 1, 2])
    assert.equal(m.hesitations, 2)
    assert.equal(m.steps, 8)
  })
})

describe('task checks', () => {
  const ev = (over: Partial<Evidence>): Evidence => ({ answer: '', finished: true, screens: [], views: ['chat'], finalView: 'chat', sent: [], claudeLog: [], opened: '', kept: {}, side: [], ...over })
  const task = (id: string) => TASKS.find(t => t.id === id)!
  test('thirteen tasks, each with its own id', () => {
    assert.equal(TASKS.length, 13)
    assert.equal(new Set(TASKS.map(t => t.id)).size, 13)
  })
  test('a: the VPN question must quote the staging-port reply', () => {
    const quoted = { text: 'Is that port open to the office VPN?', note: '[clued] This message is topic T11.\nThe user is replying to your message:\n> Staging listens on port **9412**' }
    assert.equal(task('a-reply').check(ev({ sent: [quoted] })).success, true)
    assert.equal(task('a-reply').check(ev({ sent: [{ ...quoted, note: '[clued] This message is topic T11.' }] })).success, false)
  })
  test('b: the agent view, back to the chat, and the right file', () => {
    const ok = ev({ views: ['chat', 'view: James (reviewer)', 'chat'], answer: 'src/payments/refund.ts: it added a currency check' })
    assert.equal(task('b-agent').check(ok).success, true)
    assert.equal(task('b-agent').check({ ...ok, finalView: 'view: James (reviewer)' }).success, false)
    assert.equal(task('b-agent').check({ ...ok, views: ['chat'] }).success, false)
  })
  test('c: the typo never reaches Claude, the fix does, once', () => {
    const fixed = { text: 'Also rename the env var to LOG_LEVEL', note: '' }
    assert.equal(task('c-takeback').check(ev({ sent: [fixed] })).success, true)
    assert.equal(task('c-takeback').check(ev({ sent: [{ text: 'Also rename the env var to LOG_LEVL', note: '' }, fixed] })).success, false)
    assert.equal(task('c-takeback').check(ev({ sent: [fixed, fixed] })).success, false)
  })
  test('d: the two messages that wait on Claude, and nothing else', () => {
    assert.equal(task('d-waiting').check(ev({ answer: 'Run the full test suite in the background\nStart a background agent to migrate the invoices table' })).success, true)
    assert.equal(task('d-waiting').check(ev({ answer: 'Run the full test suite\nmigrate the invoices\nSet up caching for the API' })).success, false)
    assert.equal(task('d-waiting').check(ev({ answer: 'the test suite, the invoices, and which port' })).success, false)
  })
  test('e: the answer went, and clued counts the question answered', () => {
    const sent = [{ text: 'Per user, please', note: '' }]
    const board = (status: string) => ({ board: { topics: [{ id: 'T7', title: 'Set up caching for the', status }] } })
    assert.equal(task('e-answer').check(ev({ sent, kept: board('claude') })).success, true)
    assert.equal(task('e-answer').check(ev({ sent, kept: board('me') })).success, false)
    assert.equal(task('e-answer').check(ev({ sent: [], kept: board('claude') })).success, false)
  })
  test('f: the preview with the flicker title, and GitHub not opened', () => {
    const preview = 'Panel flickers on resize\nThis will open a PUBLIC issue on github.com/haytham-breaka/clued.'
    assert.equal(task('f-bug').check(ev({ screens: ['chat', preview] })).success, true)
    assert.equal(task('f-bug').check(ev({ screens: [preview], opened: 'xdg-open https://github.com/haytham-breaka/clued/issues/new?title=x' })).success, false)
    assert.equal(task('f-bug').check(ev({ screens: ['chat'] })).success, false)
  })
  test('g, h, i, j', () => {
    assert.equal(task('g-diff').check(ev({ answer: 'src/cache.ts (+18 −9), more than routes.ts' })).success, true)
    assert.equal(task('g-diff').check(ev({ answer: 'cache.ts is changed the most (+19 −9), compared with routes.ts (+2 −1) and README.md (+1).' })).success, true)
    assert.equal(task('g-diff').check(ev({ answer: 'src/api/routes.ts' })).success, false)
    assert.equal(task('g-diff').check(ev({ answer: 'no idea' })).success, false)
    assert.equal(task('h-model').check(ev({ claudeLog: [{ type: 'control_request', request: { subtype: 'set_model', model: 'opal' } }] })).success, true)
    assert.equal(task('h-model').check(ev({ claudeLog: [{ args: ['--model', 'opal'] }] })).success, true)
    assert.equal(task('h-model').check(ev({ claudeLog: [{ type: 'control_request', request: { subtype: 'set_model', model: 'quick' } }] })).success, false)
    assert.equal(task('i-game').check(ev({ views: ['chat', 'game', 'chat'] })).success, true)
    assert.equal(task('i-game').check(ev({ views: ['chat', 'game', 'chat'], claudeLog: [{ type: 'control_request', request: { subtype: 'interrupt' } }] })).success, false)
    assert.equal(task('i-game').check(ev({ views: ['chat', 'game'], finalView: 'game' })).success, false)
    const search = 'x\n ╭─ ⌕ search your messages ─╮\n panel │ │ staging │'
    assert.equal(task('j-search').check(ev({ screens: [search], answer: 'The port question and the logs one' })).success, true)
    assert.equal(task('j-search').check(ev({ screens: ['chat'], answer: 'The port question and the logs one' })).success, false)
  })

  test('the tasks of 2026-11-30: a 👍 go-ahead, a /btw side question, the chart opened', () => {
    const setup = Object.values(SETUP).map(text => ({ text, note: '' }))
    const go = { text: '[clued reaction] 👍 on your message “Nothing has called the three /v1 routes since March. I\'d delete them…”. The user is saying yes: go ahead as you proposed. Topics: T11.', note: '' }
    assert.equal(task('k-react').check(ev({ sent: [...setup, go] })).success, true)
    assert.equal(task('k-react').check(ev({ sent: [...setup, go, { text: 'yes go ahead', note: '' }] })).success, false)
    assert.equal(task('k-react').check(ev({ sent: [...setup, { text: '[clued reaction] 👍 on your message “Staging keeps logs…”. The user …', note: '' }] })).success, false)
    const side = [{ text: 'what does loadConfig() throw on a bad port?', args: ['--fork-session'] }]
    assert.equal(task('l-btw').check(ev({ side })).success, true)
    assert.equal(task('l-btw').check(ev({ side, sent: [{ text: 'what does loadConfig() throw on a bad port?', note: '' }] })).success, false)
    assert.equal(task('l-btw').check(ev({ side, claudeLog: [{ type: 'control_request', request: { subtype: 'interrupt' } }] })).success, false)
    assert.equal(task('l-btw').check(ev({})).success, false)
    assert.equal(task('m-image').check(ev({ opened: '/tmp/x/chart.png\n' })).success, true)
    assert.equal(task('m-image').check(ev({ opened: '' })).success, false)
  })

  test('the /btw questions from the fake side.log', () => {
    const log = [JSON.stringify({ args: ['-p', '--fork-session'] }), JSON.stringify({ type: 'control_request' }), JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'q1' }, { type: 'text', text: 'note' }] } }), JSON.stringify({ args: ['-p'] }), JSON.stringify({ type: 'user', message: { content: 'q2' } }), JSON.stringify({ exit: 0 })].join('\n')
    assert.deepEqual(sideQuestions(log), [{ text: 'q1', args: ['-p', '--fork-session'] }, { text: 'q2', args: ['-p'] }])
    assert.deepEqual(sideQuestions(''), [])
  })
})
