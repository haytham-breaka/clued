import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { ALIASES, COMMAND, commandEnd, menuNames, menuRows, styleHead, styleLaidHead } from '../../app/command.ts'
import { ABOUT, LOCAL_COMMANDS } from '../../app/local.ts'
import { PLUGIN_COMMANDS } from '../../app/plugin.ts'
import { readFileSync } from 'node:fs'
import { inputRow, setBidiMode } from '../../app/bidi.ts'
import { C, cells } from '../../app/text.ts'
import type { Line } from '../../app/text.ts'

const known = (name: string) => ['btw', 'model', 'compact', 'review-pr', 'pr-review-toolkit:review-pr'].includes(name)
/** Each span as text, `*text*` when drawn in the command's colour. */
const marked = (l: Line) => l.map(s => (s.style?.fg === C.command ? `*${s.text}*` : s.text)).join('')

describe('commandEnd: the slash command at the start of a message', () => {
  test('a known command by itself, or with its arguments: the token up to the first space', () => {
    assert.equal(commandEnd('/btw', known), 4)
    assert.equal(commandEnd('/btw what is this?', known), 4)
    assert.equal(commandEnd('/model\nopus', known), 6)
    assert.equal(commandEnd('/review-pr 12', known), 10)
  })
  test('skills and plugin commands too', () => {
    assert.equal(commandEnd('/pr-review-toolkit:review-pr 81', known), 28)
  })
  test('an unknown command stays plain: a typo shows', () => {
    assert.equal(commandEnd('/bwt what', known), 0)
    assert.equal(commandEnd('/', known), 0)
    assert.equal(commandEnd('/ btw', known), 0)
  })
  test('only at the very start: a slash further on is just text', () => {
    assert.equal(commandEnd('try /btw later', known), 0)
    assert.equal(commandEnd(' /btw x', known), 0)
  })
  test('a path is not a command, even when it starts like one', () => {
    assert.equal(commandEnd('/tmp/x', known), 0)
    assert.equal(commandEnd('/btw/notes.txt is here', known), 0)
    assert.equal(commandEnd('/model/', known), 0)
  })
})

describe('styleHead', () => {
  test('restyles the first characters, the rest keeps its own style', () => {
    const l = styleHead([{ text: '/btw why', style: { italic: true } }], 4)
    assert.equal(marked(l), '*/btw* why')
    assert.deepEqual(l[0]!.style, { italic: true, ...COMMAND })
    assert.deepEqual(l[1]!.style, { italic: true })
  })
  test('across spans, and nothing when there is no command', () => {
    const spans = [{ text: '/b' }, { text: 'tw x' }, { text: 'y' }]
    assert.equal(marked(styleHead(spans, 4)), '*/b**tw* xy')
    assert.equal(styleHead(spans, 0), spans)
    assert.equal(styleHead(spans, -3), spans)
  })
  test('a row past the command (a wrapped line) is left as it is', () => {
    const spans = [{ text: 'later words' }]
    assert.deepEqual(styleHead(spans, 0), spans)
  })
})

describe('styleLaidHead: a right-to-left input row', () => {
  test('the command keeps its colour in a row the app reorders; the Arabic after it stays plain', () => {
    setBidiMode('app')
    const text = '/btw ما هذا'
    const lay = inputRow(text, 'ltr')
    const l = styleLaidHead(lay, 4)
    assert.match(marked(l), /^\*\/btw\* /)
    assert.equal(l.map(s => s.text).join(''), lay.spans.map(s => s.text).join(''), 'the same cells')
    // What a selection copies is still the text as written.
    assert.equal(l.flatMap(s => s.units ?? []).map(u => u.src).join(''), lay.spans.flatMap(s => s.units ?? []).map(u => u.src).join(''))
    assert.equal(styleLaidHead(lay, 0), lay.spans)
  })
  test('a selection over the command is drawn selected and in its colour', () => {
    setBidiMode('app')
    const l = styleLaidHead(inputRow('/btw ما', 'ltr', [1, 3]), 4)
    const bt = l.find(s => s.text === 'bt')!
    assert.ok(bt.style?.inverse && bt.style.fg === C.command)
  })
  test('spans laid out without units are left alone', () => {
    const sp = { text: 'x' }
    assert.deepEqual(styleLaidHead({ spans: [sp], clusters: [] }, 1), [sp])
  })
})

describe('menuRows: the / menu, a few words on each command', () => {
  const text = (l: Line) => l.map(s => s.text).join('')
  test('each command, then what it does, in one column; the picked one inverse', () => {
    const rows = menuRows([{ name: 'btw', about: 'a quick side question' }, { name: 'compact', about: 'Clear conversation history but keep a summary' }], 80, 1, () => {})
    assert.deepEqual(rows.map(text), [' /btw       a quick side question', ' /compact   Clear conversation history but keep a summary'])
    assert.equal(rows[0]![0]!.style?.inverse, undefined)
    assert.equal(rows[1]![0]!.style?.inverse, true)
    assert.equal(rows[1]![0]!.style?.fg, COMMAND.fg)
    assert.equal(rows[1]!.at(-1)!.style?.fg, C.faint)
  })
  test('a long description is cut at a word to fit; the name never is', () => {
    const about = ABOUT.model!.about
    const [row] = menuRows([{ name: 'model', about }], 40, 0, () => {})
    const t = text(row!)
    assert.ok(cells(t) <= 40, t)
    assert.ok(t.startsWith(' /model   pick a model'), t)
    assert.ok(t.endsWith('…'), t)
    assert.ok(about.startsWith(t.slice(10, -1)), 'cut at a word, nothing changed before it')
    assert.match(about[t.length - 11]!, /[\s·:,(]/, 'the cut falls where a word ends')
    // Too narrow for any words: the name alone, whole.
    const [narrow] = menuRows([{ name: 'pr-review-toolkit:review-pr', about: 'Review a pull request' }], 20, 0, () => {})
    assert.deepEqual(narrow!.map(s => s.text), [' /pr-review-toolkit:review-pr '])
  })
  test('nothing said of a command: its name alone, no made-up words', () => {
    const rows = menuRows([{ name: 'cost' }, { name: 'btw', about: '  ' }], 80, 0, () => {})
    assert.deepEqual(rows.map(r => r.length), [1, 1])
  })
  test('a click anywhere on a row picks that row', () => {
    const picked: number[] = []
    const rows = menuRows([{ name: 'btw', about: 'a quick side question' }, { name: 'cost' }], 80, 0, i => picked.push(i))
    for (const sp of rows[0]!) sp.action!()
    rows[1]![0]!.action!()
    assert.deepEqual(picked, [0, 0, 0, 1])
  })
})

describe('menuNames: the / menu\'s commands for what was typed', () => {
  const names = ['exit', 'feedback', 'btw', 'bug', 'report', 'reload', 'resume', 'review', 'issue', 'cost', 'btw']
  test('those that start with it, shortest first, each once, at most `max`', () => {
    assert.deepEqual(menuNames('re', names), ['reload', 'resume', 'review'])
    assert.deepEqual(menuNames('', names, 3), ['btw', 'exit', 'cost'])
    assert.deepEqual(menuNames('zzz', names), [])
  })
  test('an alias is never listed; typed (3 letters on) it offers the command it runs as, first', () => {
    assert.ok(!menuNames('', names).some(c => c in ALIASES))
    assert.deepEqual(menuNames('b', names), ['btw'])
    assert.deepEqual(menuNames('bu', names), [])
    assert.deepEqual(menuNames('bug', names), ['feedback'])
    assert.deepEqual(menuNames('rep', names), ['feedback'])
    assert.deepEqual(menuNames('report', names), ['feedback'])
    assert.deepEqual(menuNames('iss', names), ['feedback'])
    assert.deepEqual(menuNames('fee', names), ['feedback'])
    assert.deepEqual(menuNames('rev', names), ['review'])
    // Another command that starts the same way comes after it.
    assert.deepEqual(menuNames('bug', [...names, 'bugfix']), ['feedback', 'bugfix'])
  })
  test('/bug, /report and /issue are /feedback', () => {
    assert.deepEqual(ALIASES, { bug: 'feedback', report: 'feedback', issue: 'feedback' })
  })
})

describe('ABOUT: clued\'s own words for its commands', () => {
  test('every command the app runs has some, for /help and the / menu', () => {
    const main = readFileSync(new URL('../../app/main.ts', import.meta.url), 'utf8')
    const ours = JSON.parse(main.match(/const OUR_COMMANDS = (\[[^\]]*\])/)![1]!.replace(/'/g, '"')) as string[]
    for (const c of [...ours, ...LOCAL_COMMANDS, ...PLUGIN_COMMANDS]) assert.ok(ABOUT[c]?.about, `/${c} has no words in ABOUT`)
    // An alias runs a command the app lists, and is neither listed nor described itself.
    for (const [alias, to] of Object.entries(ALIASES)) {
      assert.ok(ours.includes(to), `/${alias} runs /${to}, one of the app's`)
      assert.ok(!ours.includes(alias) && !(alias in ABOUT), `/${alias} is not listed`)
    }
    assert.match(ABOUT.feedback!.about, /^report a bug or suggest an idea: privacy check and preview, nothing is posted for you/)
  })
})
