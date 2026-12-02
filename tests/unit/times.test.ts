// Message times (app/times.ts) and where the chat puts them: on the right of your bubble's top border
// (when it went to Claude) and after Claude's name (when it wrote its reply). The clock is frozen:
// every time here is built in local time, so the tests read the same in any time zone.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyBoard, keyOf } from '../../hooks/model.ts'
import { localeOf, msgTime, replyTime, TIMES_MIN_WIDTH } from '../../app/times.ts'
import { chatLines, heldLines } from '../../app/chat.ts'
import type { ChatCtx, TurnCache } from '../../app/chat.ts'
import type { Turn } from '../../app/session.ts'
import { isRtl } from '../../app/bidi.ts'
import type { Line } from '../../app/text.ts'

/** Thursday 3 Dec 2026, 14:32 local time. */
const NOW = new Date(2026, 11, 3, 14, 32).getTime()
const at = (month: number, day: number, h: number, m: number, year = 2026) => new Date(year, month, day, h, m).getTime()

describe('msgTime', () => {
  test('today: the time alone, in a 24-hour locale', () => {
    assert.equal(msgTime(NOW, NOW, 'en-GB'), '14:32')
    assert.equal(msgTime(at(11, 3, 9, 5), NOW, 'en-GB'), '09:05')
    assert.equal(msgTime(at(11, 3, 0, 1), NOW, 'de-DE'), '00:01')
  })

  test('today, in a 12-hour locale: its own clock, with a plain space before AM/PM', () => {
    assert.equal(msgTime(NOW, NOW, 'en-US'), '2:32 PM')
    assert.equal(msgTime(at(11, 3, 9, 5), NOW, 'en-US'), '9:05 AM')
  })

  test('an earlier day of the last six: its weekday first', () => {
    assert.equal(msgTime(at(11, 2, 23, 59), NOW, 'en-GB'), 'Wed 23:59')
    assert.equal(msgTime(at(10, 30, 8, 0), NOW, 'en-GB'), 'Mon 08:00')
    assert.equal(msgTime(at(10, 27, 14, 32), NOW, 'en-GB'), 'Fri 14:32')
    assert.equal(msgTime(at(11, 1, 21, 15), NOW, 'en-US'), 'Tue 9:15 PM')
  })

  test('a week or more ago: the date, in the locale\'s order; another year has its year', () => {
    // Seven days back is the same weekday as today: a date, never "Thu".
    assert.equal(msgTime(at(10, 26, 14, 32), NOW, 'en-GB'), '26 Nov 14:32')
    assert.equal(msgTime(at(11, 2, 14, 32) - 9 * 86_400_000, NOW, 'en-GB'), '23 Nov 14:32')
    assert.equal(msgTime(at(10, 2, 7, 4), NOW, 'en-US'), 'Nov 2 7:04 AM')
    assert.equal(msgTime(at(11, 24, 18, 0, 2025), NOW, 'en-GB'), '24 Dec 2025 18:00')
  })

  test('a time later than now (another machine\'s clock): today\'s time, else its date', () => {
    assert.equal(msgTime(NOW + 60_000, NOW, 'en-GB'), '14:33')
    assert.equal(msgTime(at(11, 5, 10, 0), NOW, 'en-GB'), '5 Dec 10:00')
  })

  test('an unknown time shows nothing, never a wrong one', () => {
    assert.equal(msgTime(0, NOW, 'en-GB'), '')
    assert.equal(msgTime(undefined, NOW, 'en-GB'), '')
    assert.equal(msgTime(Number.NaN, NOW, 'en-GB'), '')
    assert.equal(msgTime(-5, NOW, 'en-GB'), '')
  })
})

describe('localeOf', () => {
  test('LC_ALL, then LC_TIME, then LANG; C, POSIX and unknown ones read as en-GB', () => {
    assert.equal(localeOf({ LANG: 'en_US.UTF-8' }), 'en-US')
    assert.equal(localeOf({ LC_TIME: 'de_DE.UTF-8', LANG: 'en_US.UTF-8' }), 'de-DE')
    assert.equal(localeOf({ LC_ALL: 'fr_FR@euro', LC_TIME: 'de_DE.UTF-8' }), 'fr-FR')
    assert.equal(localeOf({ LC_ALL: 'C.UTF-8' }), 'en-GB')
    assert.equal(localeOf({ LANG: 'POSIX' }), 'en-GB')
    assert.equal(localeOf({}), 'en-GB')
    assert.equal(localeOf({ LANG: '!!' }), 'en-GB')
    assert.equal(localeOf({ LANG: 'qq_QQ.UTF-8' }), 'en-GB')
  })
})

describe('replyTime', () => {
  test('the session file\'s last words, else when the turn ended, else unknown', () => {
    assert.equal(replyTime({ at: NOW, repliedAt: NOW + 5000, durationMs: 1000 }), NOW + 5000)
    assert.equal(replyTime({ at: NOW, durationMs: 4000 }), NOW + 4000)
    assert.equal(replyTime({ at: NOW }), undefined)
    assert.equal(replyTime({ at: 0, durationMs: 4000 }), undefined)
  })
})

// ---- In the chat ----------------------------------------------------------------

const noop = () => {}
const turn = (text: string, extra: Partial<Turn> = {}): Turn => ({ key: keyOf(text), text, at: NOW, steps: [], live: '', pending: '', isDone: true, isOpen: false, ...extra })
const ctxOf = (turns: Turn[], extra: Partial<ChatCtx> = {}): ChatCtx => ({
  turns, kept: { board: emptyBoard(), reactions: {}, links: {} }, isResultsOnly: false, cwd: '/tmp/w', now: NOW, spin: '⠋',
  toggle: noop, reply: noop, replying: new Set(), react: noop, jump: noop, copy: noop, hover: '', unread: new Set(), waiting: new Set(),
  messageOf: () => undefined, replyOf: () => undefined, isLost: () => false, chainOf: () => 0, openChain: noop, askAgain: noop, work: 'folded', poke: noop,
  isWorking: false, agentName: id => (id === 'a1' ? 'Maya (implementer)' : id === 'a2' ? 'مراجع' : undefined), openAgent: noop, setRead: noop, dismiss: noop,
  ...extra,
})
const text = (l: Line) => l.map(s => s.text).join('')
/** The chat's lines as text, and the top border of the bubble whose first row has `words`. */
const lay = (turns: Turn[], width = 100, extra: Partial<ChatCtx> = {}) => {
  const out = chatLines(ctxOf(turns, extra), width)
  const rows = out.lines.map(text)
  const border = (words: string) => {
    const i = rows.findIndex(r => r.includes(`│ ${words}`))
    assert.ok(i > 0, `no bubble with “${words}”`)
    return out.lines[i - 1]!
  }
  return { ...out, rows, border }
}

// The app's own locale for these: C.UTF-8 in the tests (24 hours).
const T = (ms: number) => msgTime(ms, NOW)

describe('times in the chat', () => {
  test('your message: its time on the right of its top border; Claude\'s after its name', () => {
    const c = lay([turn('hello there', { answer: 'Hi!', durationMs: 65_000 })])
    assert.match(text(c.border('hello there')), new RegExp(`╭─+ ${T(NOW)} ─╮$`))
    assert.ok(c.rows.some(r => r.endsWith(`Claude · ${T(NOW + 65_000)}`)))
  })

  test('the time is its own dim span, left to right, with a column edge before it', () => {
    const line = lay([turn('hello there')]).border('hello there')
    const i = line.findIndex(s => s.text === T(NOW))
    assert.ok(i > 0)
    assert.equal(line[i]!.ltr, true)
    assert.equal(line[i - 1]!.text, ' ')
    assert.equal(line[i - 1]!.edge, true)
    assert.equal(line[i + 1]!.text, ' ─╮')
  })

  test('an Arabic message: its words go on the right of the bubble, the time stays at the border\'s end, untouched', () => {
    const c = lay([turn('مرحبا، كيف حالك اليوم؟', { answer: 'Fine.' })])
    const i = c.lines.findIndex(l => isRtl(l))
    assert.ok(i > 0, 'the message reads right to left')
    const border = c.lines[i - 1]!
    assert.match(text(border), new RegExp(`─ ${T(NOW)} ─╮$`))
    assert.equal(border.at(-2)!.text, T(NOW))
    assert.equal(border.at(-2)!.ltr, true)
  })

  test('beside a tag that stays (an agent\'s name, Arabic too): room is made for both', () => {
    const c = lay([turn('from the agent view', { aboutAgent: 'a1' }), turn('ok', { aboutAgent: 'a2' })])
    assert.match(text(c.border('from the agent view')), new RegExp(`╭─ ◇ Maya \\(implementer\\) ─+ ${T(NOW)} ─╮$`))
    const ar = c.border('ok')
    assert.match(text(ar), new RegExp(`╭─ ◇ مراجع ─+ ${T(NOW)} ─╮$`))
    assert.equal(ar.at(-2)!.ltr, true)
  })

  test('picked, the keys in its border come first: no room is made for the time beside them, it goes', () => {
    const m = turn('short')
    const picked = lay([m], 100, { picked: m.key }).border('short')
    const timeless = lay([{ ...m, at: 0 }], 100, { picked: m.key }).border('short')
    assert.equal(text(picked), text(timeless))
    assert.match(text(picked), /▸ Alt\+→/)
  })

  test('an older message widens a short bubble just enough for its date', () => {
    const old = at(10, 2, 7, 4)
    const c = lay([turn('hi', { at: old })])
    assert.match(text(c.border('hi')), new RegExp(`╭─+ ${T(old)} ─╮$`))
  })

  test('an unknown time shows nothing: no time on the border, Claude\'s name alone', () => {
    const c = lay([turn('no time known', { at: 0, answer: 'Answer.' })])
    assert.match(text(c.border('no time known')), /^ *╭─+╮$/)
    assert.ok(c.rows.some(r => /✻ {2}Claude$/.test(r)))
  })

  test('a narrow chat drops the times first; the words are all there', () => {
    const words = 'a message long enough to wrap in a narrow chat'
    const narrow = lay([turn(words, { answer: 'Short answer.', durationMs: 1000 })], TIMES_MIN_WIDTH - 1)
    assert.ok(!narrow.rows.some(r => r.includes(T(NOW))), 'no time anywhere')
    assert.ok(narrow.rows.some(r => /✻ {2}Claude$/.test(r)))
    assert.equal(narrow.rows.filter(r => r.includes('│')).join(' ').replace(/[│\s]+/g, ' ').trim(), `${words} Short answer.`)
    const wide = lay([turn(words, { answer: 'Short answer.', durationMs: 1000 })], TIMES_MIN_WIDTH)
    assert.ok(wide.rows.some(r => r.includes(`─ ${T(NOW)} ─╮`)))
  })

  test('a message still held, or in queue, has no time: it hasn\'t gone yet', () => {
    const held = heldLines([{ id: 'h1', text: 'wait for it', secs: 2, edit: noop, drop: noop }, { id: 'h2', text: 'in line', secs: 0, queued: true, edit: noop, drop: noop }], 100)
    const rows = held.lines.map(text)
    assert.ok(rows.some(r => r.includes('◌ sending in 2s')))
    assert.ok(rows.some(r => r.includes('⏳ in queue')))
    assert.ok(!rows.some(r => /\d:\d\d/.test(r)))
  })

  test('times don\'t keep a message from being kept between frames; a new day lays it out again', () => {
    const m = turn('kept one', { at: at(11, 2, 10, 0), answer: 'Yes.', durationMs: 1000 })
    const cache: TurnCache = { epoch: '1', segs: new WeakMap() }
    chatLines(ctxOf([m], { cache }), 100)
    const seg = cache.segs.get(m)
    assert.ok(seg, 'kept')
    chatLines(ctxOf([m], { cache, now: NOW + 60_000 }), 100)
    assert.equal(cache.segs.get(m), seg, 'a minute on: the same lines')
    // After midnight, yesterday's "10:00"-style label would be stale: laid out again.
    const tomorrow = chatLines(ctxOf([m], { cache, now: at(11, 4, 0, 1) }), 100)
    assert.notEqual(cache.segs.get(m), seg)
    assert.ok(tomorrow.lines.map(text).some(r => r.includes(`─ ${msgTime(m.at, at(11, 4, 0, 1))} ─╮`)))
  })
})
