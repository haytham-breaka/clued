// A small terminal of its own, for checks that must not trust tmux or clued: it takes the app's raw
// output (what pipe-pane saw) and keeps a grid of cells, as a terminal would. Only what clued writes
// is understood: cursor moves (CUP, CHA, VPA, CUU/CUD/CUF/CUB, CR, LF, BS, TAB, ESC 7/8), erasing (EL,
// ED, ECH) and text. Colours, modes, titles, notifications and images (SGR, DEC modes, OSC, DCS, APC)
// are read past. A zero-width character (a combining mark, a bidi control such as LRM or LRI, a ZWJ)
// stays with the cell before it, so a fix that writes them is seen.
//
// reorder() then draws a row as a terminal with its own bidi does (iTerm2, macOS Terminal, Konsole,
// mlterm): the whole screen row as one paragraph through the Unicode Bidirectional Algorithm. It uses
// the vendored bidi-js (the reference UBA), never clued's own layout code (app/bidi.ts).
// It reads the row as iTerm2 keeps it: iTerm2 drops the default-ignorable characters as they come
// (ZWNJ to RLM U+200C–200F, the embeddings U+202A–202E, U+2060–206F with the isolates), so they never
// reach its bidi; `keep` reads them as a terminal that stores them would.

import bidiFactory from '../../app/vendor/bidi-js.mjs'
import { cells } from '../../app/text.ts'

const bidi = bidiFactory()

/** A cell: its text (a base character and the zero-width ones after it), its width; '' for the right half of a wide one. */
export type Cell = { text: string; w: number }

const ZERO = /^[\p{Mn}\p{Me}\p{Cf}]$/u
const width = (ch: string) => (ZERO.test(ch) ? 0 : cells(ch))
const blank = (): Cell => ({ text: ' ', w: 1 })

export class Vt {
  rows: Cell[][]
  row = 0
  col = 0
  /** At the right edge after a write: the next character goes to the next row (xterm's pending wrap). */
  private wrap = false
  private saved = { row: 0, col: 0 }
  /** An escape sequence cut by the end of a chunk, kept for the next one. */
  private rest = ''

  readonly width: number
  readonly height: number

  constructor(width: number, height: number) {
    this.width = width
    this.height = height
    this.rows = Array.from({ length: height }, () => Array.from({ length: width }, blank))
  }

  /** Takes in more output. */
  feed(s: string): this {
    s = this.rest + s
    this.rest = ''
    let i = 0
    while (i < s.length) {
      const c = s[i]!
      if (c === '\x1b') {
        const n = this.escape(s, i)
        if (n < 0) {
          this.rest = s.slice(i)
          break
        }
        i = n
        continue
      }
      const cp = s.codePointAt(i)!
      const ch = String.fromCodePoint(cp)
      i += ch.length
      if (c === '\r') this.col = 0, this.wrap = false
      else if (c === '\n' || c === '\x0b' || c === '\x0c') this.down()
      else if (c === '\b') this.col = Math.max(0, this.col - 1), this.wrap = false
      else if (c === '\t') this.col = Math.min(this.width - 1, (Math.floor(this.col / 8) + 1) * 8), this.wrap = false
      else if (cp < 0x20 || cp === 0x7f) continue
      else this.put(ch)
    }
    return this
  }

  private down() {
    this.wrap = false
    if (this.row < this.height - 1) this.row++
    else {
      this.rows.shift()
      this.rows.push(Array.from({ length: this.width }, blank))
    }
  }

  private put(ch: string) {
    const w = width(ch)
    if (w === 0) {
      // With the cell before it (the one just written, or the cell under a pending wrap).
      const at = this.wrap ? this.col : Math.max(0, this.col - 1)
      let k = at
      while (k > 0 && this.rows[this.row]![k]!.w === 0 && this.rows[this.row]![k]!.text === '') k--
      this.rows[this.row]![k]!.text += ch
      return
    }
    if (this.wrap || this.col + w > this.width) {
      this.col = 0
      this.down()
    }
    const r = this.rows[this.row]!
    // Writing over half of a wide cell blanks its other half.
    const clear = (k: number) => {
      if (k < 0 || k >= this.width) return
      if (r[k]!.w === 2 && k + 1 < this.width) r[k + 1] = blank()
      if (r[k]!.w === 0 && r[k]!.text === '' && k > 0) r[k - 1] = blank()
    }
    clear(this.col)
    if (w === 2) clear(this.col + 1)
    r[this.col] = { text: ch, w }
    if (w === 2) r[this.col + 1] = { text: '', w: 0 }
    if (this.col + w >= this.width) {
      this.col = this.width - 1
      this.wrap = true
    } else this.col += w
  }

  /** Reads the escape sequence at `i`; returns where the text goes on, or −1 when the sequence isn't whole yet. */
  private escape(s: string, i: number): number {
    const next = s[i + 1]
    if (next === undefined) return -1
    if (next === '[') {
      const m = /^\x1b\[([0-?]*)([ -/]*)([@-~])/.exec(s.slice(i, i + 64))
      if (!m) return s.length - i < 64 ? -1 : i + 2
      this.csi(m[1]!, m[2]!, m[3]!)
      return i + m[0].length
    }
    if (next === ']' || next === 'P' || next === '_' || next === '^' || next === 'X') {
      // OSC ends with BEL or ST; DCS, APC, PM and SOS with ST.
      for (let k = i + 2; k < s.length; k++) {
        if (next === ']' && s[k] === '\x07') return k + 1
        if (s[k] === '\x1b') {
          if (k + 1 >= s.length) return -1
          if (s[k + 1] === '\\') return k + 2
        }
      }
      return -1
    }
    if (next === '(' || next === ')' || next === '*' || next === '+' || next === '#' || next === '%') return i + 2 < s.length ? i + 3 : -1
    if (next === '7') this.saved = { row: this.row, col: this.col }
    else if (next === '8') ({ row: this.row, col: this.col } = this.saved), (this.wrap = false)
    else if (next === 'c') {
      this.rows = Array.from({ length: this.height }, () => Array.from({ length: this.width }, blank))
      this.row = this.col = 0
    }
    return i + 2
  }

  private csi(params: string, inter: string, final: string) {
    // Private modes (?1049h…), DA answers, keyboard modes: none of them move or change cells here.
    if (/^[?<>=]/.test(params) || inter) return
    const p = params.split(';').map(x => (x === '' ? NaN : Number(x)))
    const n = (k: number, d = 1) => (Number.isFinite(p[k]) && p[k]! > 0 ? p[k]! : d)
    const r = this.rows[this.row]!
    const clamp = () => {
      this.row = Math.min(Math.max(0, this.row), this.height - 1)
      this.col = Math.min(Math.max(0, this.col), this.width - 1)
      this.wrap = false
    }
    switch (final) {
      case 'H':
      case 'f':
        this.row = n(0) - 1
        this.col = n(1) - 1
        return clamp()
      case 'G':
      case '`':
        this.col = n(0) - 1
        return clamp()
      case 'd':
        this.row = n(0) - 1
        return clamp()
      case 'A':
        this.row -= n(0)
        return clamp()
      case 'B':
        this.row += n(0)
        return clamp()
      case 'C':
        this.col += n(0)
        return clamp()
      case 'D':
        this.col -= n(0)
        return clamp()
      case 'K': {
        const how = Number.isFinite(p[0]) ? p[0] : 0
        // Under a pending wrap the cursor is past the last cell, as tmux has it: EL keeps that cell.
        const from = this.wrap ? this.width : this.col
        const [a, b] = how === 1 ? [0, this.col + 1] : how === 2 ? [0, this.width] : [from, this.width]
        for (let k = a; k < b; k++) r[k] = blank()
        // Erasing half of a wide cell erases all of it.
        if (a > 0 && r[a - 1]!.w === 2) r[a - 1] = blank()
        if (b < this.width && r[b]!.w === 0 && r[b]!.text === '') r[b] = blank()
        this.wrap = false
        return
      }
      case 'J': {
        const how = Number.isFinite(p[0]) ? p[0] : 0
        const rows = how === 1 ? [...Array(this.row).keys()] : how === 2 || how === 3 ? [...Array(this.height).keys()] : [...Array(this.height - this.row - 1).keys()].map(k => k + this.row + 1)
        for (const k of rows) this.rows[k] = Array.from({ length: this.width }, blank)
        if (how === 0) for (let k = this.col; k < this.width; k++) r[k] = blank()
        if (how === 1) for (let k = 0; k <= this.col; k++) r[k] = blank()
        return
      }
      case 'X':
        for (let k = this.col; k < Math.min(this.width, this.col + n(0)); k++) r[k] = blank()
        return
    }
  }

  /** Row `r` (0-based) as text: each cell's characters, wide ones once, trailing spaces dropped. */
  text(r: number, keepZero = true): string {
    const s = this.rows[r]!.map(c => c.text).join('')
    return (keepZero ? s : s.replace(/[\p{Cf}]/gu, '')).replace(/\s+$/, '')
  }

  /** The screen as text, as `tmux capture-pane -p` gives it (format characters left out, as tmux does). */
  screen(): string {
    return this.rows.map((_, r) => this.text(r, false)).join('\n')
  }
}

/** Where each cell of a row lands when a terminal reorders the row: `at[k]` is the visual column of logical cell k. */
export type Reordered = { at: number[]; visual: string }

/**
 * A row as a terminal with per-row bidi draws it: the row's text as one paragraph (base `auto`: the
 * first strong letter decides, as iTerm2 and VTE do; or `ltr`), its levels and reversals from bidi-js
 * (UAX #9, L1 and L2 included), applied to whole cells, so a mark stays on its letter and a wide
 * character keeps its two columns.
 */
/** What iTerm2 drops as it reads (iTermIsIgnorableCharacter, iTermCharacterSets.m): never stored, never reordered. */
export const IGNORED = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufff8]/gu

export function reorder(row: Cell[], base: 'auto' | 'ltr' = 'auto', keep = false): Reordered {
  // The row's string, and the cell each code unit comes from (the right halves of wide cells carry none).
  let str = ''
  const owner: number[] = []
  row.forEach((c, k) => {
    if (c.w === 0 && c.text === '') return
    // A cell is never empty here: a control rides on the character before it.
    const t = keep ? c.text : c.text.replace(IGNORED, '') || ' '
    for (let u = 0; u < t.length; u++) owner.push(k)
    str += t
  })
  const levels = bidi.getEmbeddingLevels(str, base)
  const order = [...str].length ? Array.from({ length: str.length }, (_, u) => u) : []
  for (const [a, b] of bidi.getReorderSegments(str, levels)) {
    const part = order.slice(a, b + 1).reverse()
    order.splice(a, part.length, ...part)
  }
  // Visual order of cells: the code units' owners, each cell once.
  const cellsInOrder: number[] = []
  for (const u of order) if (cellsInOrder.at(-1) !== owner[u]) cellsInOrder.push(owner[u]!)
  const seen = new Set<number>()
  const visualCells = cellsInOrder.filter(k => (seen.has(k) ? false : (seen.add(k), true)))
  const at: number[] = Array(row.length).fill(-1)
  let col = 0
  let visual = ''
  for (const k of visualCells) {
    at[k] = col
    if (row[k]!.w === 2) at[k + 1] = col + 1
    col += row[k]!.w
    // What the reader sees: a right-to-left cell's characters are in reading order already (a mark after its letter).
    visual += row[k]!.text
  }
  return { at, visual }
}

/**
 * The cells of a row that a reordering terminal moves to the other side of column `div` (0-based, the
 * panel's divider): none may cross it, and the divider stays put. Spaces don't count.
 */
export function crossings(row: Cell[], div: number, base: 'auto' | 'ltr' = 'auto', keep = false): { col: number; to: number; text: string }[] {
  const { at } = reorder(row, base, keep)
  const side = (c: number) => (c < div ? -1 : c > div ? 1 : 0)
  const out: { col: number; to: number; text: string }[] = []
  row.forEach((c, k) => {
    if (!c.text.trim() || at[k]! < 0) return
    if (side(k) !== side(at[k]!)) out.push({ col: k, to: at[k]!, text: c.text })
  })
  return out
}
