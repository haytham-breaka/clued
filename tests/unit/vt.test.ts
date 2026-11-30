// The e2e tests' own terminal (tests/e2e/vt.ts): its grid, and its rows as a terminal with per-row
// bidi draws them.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { crossings, reorder, Vt } from '../e2e/vt.ts'

const AR = 'مرحبا'

describe('Vt: the grid', () => {
  test('text, CUP, EL, CR/LF, and what it reads past (SGR, modes, OSC, DCS, APC)', () => {
    const vt = new Vt(10, 3).feed('\x1b[?1049h\x1b[2J\x1b]2;title\x07\x1b[1;31mab\x1b[0mc\x1b[2;3Hxy\x1b[K\r\nz\x1bPq#0;2;0;0;0~\x1b\\\x1b_Ga=T;AAAA\x1b\\\x1b]9;note\x1b\\!')
    assert.equal(vt.screen(), 'abc\n  xy\nz!')
    vt.feed('\x1b[1;2H\x1b[K')
    assert.equal(vt.text(0), 'a')
    vt.feed('\x1b[2;1H\x1b[1K')
    assert.equal(vt.text(1), '  xy')
  })

  test('cursor moves, ECH, ED, save and restore', () => {
    const vt = new Vt(8, 3).feed('abcdefgh\x1b[2;1Hzzzz\x1b[1;3H\x1b[2X\x1b[3G!\x1b[B\x1b[C?\x1b7\x1b[3;1Hq\x1b8+')
    assert.equal(vt.screen(), 'ab! efgh\nzzzz?+\nq')
    vt.feed('\x1b[2;2H\x1b[J')
    assert.equal(vt.screen(), 'ab! efgh\nz\n')
    vt.feed('\x1b[2J')
    assert.equal(vt.screen(), '\n\n')
  })

  test('wide characters take two cells; zero-width ones (marks, bidi controls) stay with the cell before', () => {
    const vt = new Vt(10, 1).feed('a🎉bّ⁦c⁩')
    assert.deepEqual(vt.rows[0]!.slice(0, 5).map(c => [c.text, c.w]), [['a', 1], ['🎉', 2], ['', 0], ['bّ⁦', 1], ['c⁩', 1]])
    assert.equal(vt.screen(), 'a🎉bّc')
    // Writing over half of a wide cell blanks the other half.
    vt.feed('\x1b[1;3Hx')
    assert.equal(vt.text(0), 'a xb\u0651\u2066c\u2069')
  })

  test('a write at the right edge waits to wrap; a sequence cut between chunks is taken whole', () => {
    const vt = new Vt(4, 2).feed('abcd')
    assert.equal(vt.col, 3)
    vt.feed('e\x1b[')
    vt.feed('1;1HZ')
    assert.equal(vt.screen(), 'Zbcd\ne')
    // EL right after a write to the last cell keeps that cell (the cursor is past it), as tmux does.
    assert.equal(new Vt(4, 1).feed('abcd\x1b[K').screen(), 'abcd')
  })

  test('a full screen scrolls on LF at the bottom', () => {
    assert.equal(new Vt(3, 2).feed('a\r\nb\r\nc').screen(), 'b\nc')
  })
})

describe('reorder: a row as a terminal with its own bidi draws it', () => {
  const row = (s: string, w: number) => new Vt(w, 1).feed(s).rows[0]!

  test('left-to-right text stays; an Arabic word is reversed in place, its marks with their letters', () => {
    assert.equal(reorder(row('abc', 5)).visual, 'abc  ')
    const r = reorder(row(`x ${AR} y`, 9), 'ltr')
    assert.equal(r.visual, `x ${[...AR].reverse().join('')} y`)
    assert.deepEqual(r.at.slice(0, 3), [0, 1, 6])
    const marked = reorder(row('شغّل', 3), 'auto')
    assert.equal(marked.visual, 'لغّش')
  })

  test('base auto: a row whose first strong letter is Arabic reads right to left, the whole row mirrored', () => {
    const r = row(`${AR} │ hello`, 13)
    assert.deepEqual(reorder(r, 'ltr').at.slice(5, 8), [5, 6, 7])
    assert.equal(reorder(r, 'auto').at[0], 12)
  })

  test('the mixing case: Arabic on both sides of a divider runs as one, across it', () => {
    // Columns 0-5 the panel, 6 the divider, 7-12 the chat.
    const r = row(`${AR} │ ${AR}`, 13)
    const across = crossings(r, 6, 'ltr')
    assert.ok(across.length > 0)
    assert.ok(across.every(c => (c.col < 6) !== (c.to < 6)))
    // English on one side keeps the two apart, with an LTR base.
    assert.deepEqual(crossings(row(`${AR} │ hello`, 13), 6, 'ltr'), [])
    assert.ok(crossings(row(`${AR} │ hello`, 13), 6, 'auto').length > 0)
  })

  test('bidi controls a terminal keeps are taken into account (isolates keep each side to itself); iTerm2 drops them', () => {
    const r = row(`⁨${AR}⁩ │ ⁨${AR}⁩`, 13)
    assert.deepEqual(crossings(r, 6, 'ltr', true), [])
    // iTerm2 drops them as they come (IGNORED), so they never reach its bidi: the row mixes as without them.
    assert.ok(crossings(r, 6, 'ltr').length > 0)
    // A blank it reads as left to right (U+2800) does the job there.
    assert.deepEqual(crossings(row(`${AR}\u2800│\u2800${AR}`, 13), 6, 'ltr'), [])
  })

  test('a wide character keeps both its columns', () => {
    const r = reorder(row(`🎉${AR}`, 7), 'ltr')
    assert.deepEqual(r.at.slice(0, 2), [0, 1])
  })
})
