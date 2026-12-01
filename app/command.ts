// Slash commands in what you write: the command in its own colour, as Claude Code draws it, and
// the rest as plain text. Only a command the app knows (its own, or one Claude Code listed: skills
// and plugin commands too), so a typo or a path (/tmp/x) stays plain.

import { C, cells, clip, clipWords, pad } from './text.ts'
import type { Line, Span, Style } from './text.ts'
import type { Cluster } from './bidi.ts'

export const COMMAND: Style = { fg: C.command }

/**
 * Where the slash command at the very start of `text` ends: `/name` up to the first space, when
 * `known(name)`; 0 when it has none. A name with a slash in it is a path, not a command.
 */
export function commandEnd(text: string, known: (name: string) => boolean): number {
  const m = /^\/([^\s/]+)(?=\s|$)/.exec(text)
  return m && known(m[1]!) ? m[0].length : 0
}

/** Spans with their first `n` characters (of their text) drawn `style` too, over their own. */
export function styleHead(spans: Span[], n: number, style: Style = COMMAND): Span[] {
  if (n <= 0) return spans
  const out: Span[] = []
  let at = 0
  for (const sp of spans) {
    const k = Math.max(0, Math.min(sp.text.length, n - at))
    at += sp.text.length
    if (k) out.push({ ...sp, text: sp.text.slice(0, k), style: { ...sp.style, ...style } })
    if (k < sp.text.length) out.push(k ? { ...sp, text: sp.text.slice(k) } : sp)
  }
  return out
}

/**
 * A row laid out in display order (bidi.ts inputRow) with the characters before `n` in its text
 * drawn `style` too: each cell's place in the text is its cluster's, in the same order as the units.
 */
export function styleLaidHead(lay: { spans: Span[]; clusters: Cluster[] }, n: number, style: Style = COMMAND): Span[] {
  if (n <= 0) return lay.spans
  const out: Span[] = []
  let g = 0
  for (const sp of lay.spans) {
    if (!sp.units) {
      out.push(sp)
      continue
    }
    let run: { on: boolean; units: NonNullable<Span['units']> } | undefined
    const flush = () => {
      if (run) out.push({ ...sp, text: run.units.map(u => u.text).join(''), units: run.units, ...(run.on ? { style: { ...sp.style, ...style } } : {}) })
    }
    for (const u of sp.units) {
      const on = (lay.clusters[g++]?.from ?? n) < n
      if (run?.on !== on) {
        flush()
        run = { on, units: [] }
      }
      run!.units.push(u)
    }
    flush()
  }
  return out
}

/** A row of the / menu: the command as it goes in the box, and a few words on what it does (none when nothing says). */
export type MenuItem = { name: string; about?: string }

/**
 * The / menu: one row per command, its name whole in a column of its own, and what it does after it,
 * cut at a word to fit `width` (left out when there is too little room for a word). `at` is the one
 * Enter runs, drawn inverse; a click anywhere on a row runs that one (`pick`).
 */
export function menuRows(items: MenuItem[], width: number, at: number, pick: (i: number) => void): Line[] {
  const heads = items.map(c => ` /${c.name} `)
  const col = Math.max(0, ...heads.map(cells)) + 2
  return items.map((c, i) => {
    const action = () => pick(i)
    const head: Span = { text: heads[i]!, style: i === at ? { inverse: true, ...COMMAND } : { fg: C.gray }, action }
    const room = width - col
    const about = (c.about ?? '').replace(/\s+/g, ' ').trim()
    const words = about && room >= 6 ? clipWords(about, room) || clip(about, room) : ''
    return words ? [head, { ...pad(col - cells(heads[i]!)), action }, { text: words, style: { fg: C.faint }, action }] : [head]
  })
}

/**
 * Old or other names that still run a command, kept out of the / menu and /help: the name each runs
 * as. /bug, /report and /issue are /feedback.
 */
export const ALIASES: Record<string, string> = { bug: 'feedback', report: 'feedback', issue: 'feedback' }

/**
 * The / menu's names for `typed` (what follows the slash): the `names` that start with it, shortest
 * first, at most `max`, never an alias. An alias typed (its first 3 letters on) offers the command it
 * runs as, first, so Enter runs that.
 */
export function menuNames(typed: string, names: string[], max = 8, aliases: Record<string, string> = ALIASES): string[] {
  const listed = [...new Set(names)].filter(c => !Object.hasOwn(aliases, c) && c.startsWith(typed)).sort((a, b) => a.length - b.length)
  const via = typed.length >= 3 ? [...new Set(Object.keys(aliases).filter(a => a.startsWith(typed)).map(a => aliases[a]!))] : []
  return [...via, ...listed.filter(c => !via.includes(c))].slice(0, max)
}
