// A unified diff in a reply (a ```diff or ```patch block), drawn as clued draws Claude's edits: each
// file under a header with its path and +added −removed, its hunks numbered from their @@ headers,
// removed lines on red and added on green with the words that changed brighter, the code coloured
// by the file's extension. Long diffs fold after their first changed lines; when the bubble is wide
// enough the old and new sides sit side by side. A block that isn't a unified diff stays plain code.

import { clean, gutterOf, hardWrap, highlightLine, K, langOf, pairLines } from './code.ts'
import type { State } from './code.ts'
import type { Piece } from './diff.ts'
import { bidiLine } from './bidi.ts'
import { C, cells, clipLine, lineCells, pad } from './text.ts'
import type { Line, Span, Style } from './text.ts'

export type PatchLine = { kind: ' ' | '-' | '+'; text: string; old?: number; new?: number; noEol?: boolean }
export type Hunk = { old: number; new: number; section: string; lines: PatchLine[] }
export type PatchFile = { from?: string; to?: string; path: string; hunks: Hunk[]; added: number; removed: number; isNew?: boolean; isDeleted?: boolean; isBinary?: boolean }

/** A bubble at least this wide shows a diff's old and new sides side by side. */
export const SPLIT_AT = 120
/** Changed lines shown before a long diff folds ("▸ N more lines")… */
export const FOLD_AT = 40
/** …when it has more than this many past them. */
const FOLD_SLACK = 10

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/
const GIT_META = /^(index |new file mode |deleted file mode |old mode |new mode |similarity index |dissimilarity index |rename from |rename to |copy from |copy to )/

/** A ---/+++ path: without a timestamp after a tab, the a/ or b/ git puts first; undefined for /dev/null. */
function pathOf(s: string, prefix: string): string | undefined {
  const p = s.replace(/\t.*$/, '').trim().replace(/^"(.*)"$/, '$1')
  if (p === '/dev/null') return undefined
  return p.startsWith(prefix) ? p.slice(prefix.length) : p
}

/**
 * The files of a unified diff (git's or diff -u's), or undefined when `text` isn't one: a line outside
 * a hunk that no diff has there, or no hunk at all. Lenient about hunk counts, which hand-written diffs
 * often get wrong: a hunk goes on while its lines look like a hunk's.
 */
export function parsePatch(text: string): PatchFile[] | undefined {
  const lines = text.replace(/\r/g, '').split('\n')
  while (lines.length && !lines.at(-1)!.trim()) lines.pop()
  const files: PatchFile[] = []
  let file: PatchFile | undefined
  let hunk: Hunk | undefined
  let o = 0
  let n = 0
  /** Lines the hunk's header says are still to come, on each side. */
  let oldLeft = 0
  let newLeft = 0
  /** Whether the file being read had its ---/+++ header yet. */
  let headed = false
  const start = (): PatchFile => {
    file = { path: '', hunks: [], added: 0, removed: 0 }
    files.push(file)
    hunk = undefined
    headed = false
    return file
  }
  const isFileHead = (i: number) => {
    const l = lines[i]!
    const next = lines[i + 1] ?? ''
    if (!l.startsWith('--- ') || !next.startsWith('+++ ')) return false
    // Inside a hunk whose count isn't used up, only a header that looks like one (a/…, b/…, /dev/null).
    return (oldLeft <= 0 && newLeft <= 0) || (/^--- (a\/|\/dev\/null)/.test(l) && /^\+\+\+ (b\/|\/dev\/null)/.test(next))
  }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    if (hunk && file && !l.startsWith('@@ ') && !l.startsWith('diff --git ') && !isFileHead(i)) {
      const ch = l[0]
      if (ch === '\\') {
        const last = hunk.lines.at(-1)
        if (last) last.noEol = true
        continue
      }
      // An empty line is an empty context line (its leading space trimmed) while the hunk has lines to come.
      if (ch === ' ' || (l === '' && (oldLeft > 0 || newLeft > 0))) {
        hunk.lines.push({ kind: ' ', text: l.slice(1), old: o++, new: n++ })
        oldLeft--
        newLeft--
        continue
      }
      if (ch === '-') {
        hunk.lines.push({ kind: '-', text: l.slice(1), old: o++ })
        file.removed++
        oldLeft--
        continue
      }
      if (ch === '+') {
        hunk.lines.push({ kind: '+', text: l.slice(1), new: n++ })
        file.added++
        newLeft--
        continue
      }
      hunk = undefined
    }
    if (l.startsWith('diff --git ')) {
      const f = start()
      const m = l.match(/^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/)
      if (m) {
        f.from = m[1]
        f.to = m[2]
      }
      continue
    }
    if (isFileHead(i)) {
      const f = !file || headed || file.hunks.length ? start() : file
      f.from = pathOf(l.slice(4), 'a/')
      f.to = pathOf(lines[i + 1]!.slice(4), 'b/')
      f.isNew = !f.from
      f.isDeleted = !f.to
      headed = true
      hunk = undefined
      i++
      continue
    }
    const h = l.match(HUNK)
    if (h) {
      const f = file ?? start()
      o = Number(h[1])
      n = Number(h[3])
      oldLeft = h[2] != null ? Number(h[2]) : 1
      newLeft = h[4] != null ? Number(h[4]) : 1
      hunk = { old: o, new: n, section: h[5]!.trim(), lines: [] }
      f.hunks.push(hunk)
      continue
    }
    if (file && GIT_META.test(l)) {
      if (l.startsWith('new file mode')) file.isNew = true
      if (l.startsWith('deleted file mode')) file.isDeleted = true
      if (l.startsWith('rename from ')) file.from = l.slice(12)
      if (l.startsWith('rename to ')) file.to = l.slice(10)
      continue
    }
    if (file && /^Binary files .* differ$/.test(l)) {
      file.isBinary = true
      continue
    }
    if (!l.trim()) continue
    return undefined
  }
  if (!files.some(f => f.hunks.some(h => h.lines.length))) return undefined
  for (const f of files) f.path = f.to ?? f.from ?? ''
  return files
}

// ---- How each block is shown ------------------------------------------------------------

export type DiffView = { split?: boolean; isOpen?: boolean }
/** Each diff block's view (split or unified, folded or open) for the session, by its text. */
const views = new Map<string, DiffView>()

export const viewOf = (raw: string): DiffView => views.get(raw) ?? {}
function setView(raw: string, v: DiffView) {
  views.set(raw, { ...viewOf(raw), ...v })
}
/** Forgets every block's view (tests). */
export const resetViews = () => views.clear()

/**
 * What a markdown text's rendering depends on beyond its words and width: the views of the diff
 * blocks in it. For the markdown cache's key, so a click that flips one lays it out again.
 */
export function viewsKey(src: string): string {
  if (!views.size || !src.includes('```')) return ''
  // Matched as markdown() reads it, without carriage returns.
  if (src.includes('\r')) src = src.replace(/\r/g, '')
  let key = ''
  for (const [raw, v] of views) if (src.includes(raw)) key += `${raw.length}${v.split == null ? '' : v.split ? 's' : 'u'}${v.isOpen ? 'o' : ''},`
  return key
}

// ---- Drawing -------------------------------------------------------------------------------

/** One side of a diff line, ready to draw: its number, kind and coloured spans. */
type Side = { no: number; kind: ' ' | '-' | '+'; spans: Span[]; src: PatchLine }
type Item =
  | { t: 'file'; f: PatchFile; index: number }
  | { t: 'hunk'; h: Hunk }
  | { t: 'one'; s: Side }
  | { t: 'two'; a?: Side; b?: Side }

/** Spans with the changed pieces' cells on `wordBg` (and in `wordFg`, when given). */
export function overlay(spans: Span[], pieces: Piece[] | undefined, wordBg: number, wordFg?: number): Span[] {
  if (!pieces?.some(p => p.isChanged)) return spans
  const marks: [number, number][] = []
  let at = 0
  for (const p of pieces) {
    if (p.isChanged) marks.push([at, at + p.text.length])
    at += p.text.length
  }
  const out: Span[] = []
  let pos = 0
  for (const sp of spans) {
    const end = pos + sp.text.length
    // The span cut where a mark starts or ends.
    const cuts = new Set([pos, end])
    for (const [a, b] of marks) for (const c of [a, b]) if (c > pos && c < end) cuts.add(c)
    const edges = [...cuts].sort((x, y) => x - y)
    for (let k = 0; k + 1 < edges.length; k++) {
      const [a, b] = [edges[k]!, edges[k + 1]!]
      const text = sp.text.slice(a - pos, b - pos)
      const isMarked = marks.some(([x, y]) => a >= x && b <= y)
      out.push(isMarked ? { ...sp, text, style: { ...sp.style, bg: wordBg, ...(wordFg != null ? { fg: wordFg } : {}) } } : { ...sp, text })
    }
    pos = end
  }
  return out
}

/**
 * Each file's hunks as items to draw, coloured as they are taken (a folded diff colours only what
 * shows): `split` pairs old and new lines side by side.
 */
function* items(files: PatchFile[], split: boolean): Generator<Item> {
  for (const [index, f] of files.entries()) {
    yield { t: 'file', f, index }
    const lang = langOf(f.path)
    for (const h of f.hunks) {
      yield { t: 'hunk', h }
      let before: State
      let after: State
      const paint = (l: PatchLine, pieces?: Piece[]): Side => {
        const text = clean(l.text)
        let spans: Span[]
        if (lang) {
          const r = highlightLine(text, lang, l.kind === '-' ? before : after)
          spans = r.spans
          if (l.kind !== '+') before = l.kind === '-' ? r.state : highlightLine(text, lang, before).state
          if (l.kind !== '-') after = r.state
        } else spans = text ? [{ text, style: { fg: l.kind === '-' ? K.delFg : l.kind === '+' ? K.addFg : K.context } }] : []
        if (l.kind === '-') spans = overlay(spans, pieces, K.delWordBg, lang ? undefined : K.wordFg)
        if (l.kind === '+') spans = overlay(spans, pieces, K.addWordBg, lang ? undefined : K.wordFg)
        if (l.noEol) spans = [...spans, { text: '  ⊘ no newline at end', style: { fg: K.comment, italic: true }, noCopy: true }]
        return { no: (l.kind === '-' ? l.old : l.new) ?? 0, kind: l.kind, spans, src: l }
      }
      for (let i = 0; i < h.lines.length; ) {
        const l = h.lines[i]!
        if (l.kind === ' ') {
          const s = paint(l)
          yield split ? { t: 'two', a: { ...s, no: l.old ?? 0 }, b: s } : { t: 'one', s }
          i++
          continue
        }
        // A change: its lines up to the next context line; the removed and added ones paired for their words.
        const run: PatchLine[] = []
        while (i < h.lines.length && h.lines[i]!.kind !== ' ') run.push(h.lines[i++]!)
        const gone = run.filter(x => x.kind === '-')
        const came = run.filter(x => x.kind === '+')
        const pairs = pairLines(gone.map(x => clean(x.text)), came.map(x => clean(x.text)))
        const pieceOf = new Map<PatchLine, Piece[]>()
        for (const p of pairs) {
          pieceOf.set(gone[p.g]!, p.w.before)
          pieceOf.set(came[p.c]!, p.w.after)
        }
        if (!split) {
          // As written: a hand-made diff may put its lines in any order.
          for (const x of run) yield { t: 'one', s: paint(x, pieceOf.get(x)) }
          continue
        }
        // Side by side: each pair on one row, the lines between them by place.
        let g = 0
        let c = 0
        const row = (a?: PatchLine, b?: PatchLine): Item => ({ t: 'two', ...(a ? { a: paint(a, pieceOf.get(a)) } : {}), ...(b ? { b: paint(b, pieceOf.get(b)) } : {}) })
        for (const p of [...pairs, { g: gone.length, c: came.length }]) {
          while (g < p.g || c < p.c) yield row(g < p.g ? gone[g++] : undefined, c < p.c ? came[c++] : undefined)
          if (g < gone.length && c < came.length) yield row(gone[g++], came[c++])
        }
      }
    }
  }
}

const sideCount = (it: Item) => (it.t === 'one' ? 1 : it.t === 'two' ? (it.a?.kind === ' ' ? 1 : (it.a ? 1 : 0) + (it.b ? 1 : 0)) : 0)
const changedIn = (it: Item) => (it.t === 'one' ? (it.s.kind !== ' ' ? 1 : 0) : it.t === 'two' ? [it.a, it.b].filter(s => s && s.kind !== ' ').length : 0)

/**
 * A parsed diff block's lines: `width` cells at most unified, `wide` side by side (when it is at
 * least SPLIT_AT and the block wasn't flipped to unified). `raw`: the block as written, which ⧉ copy
 * copies and which keys its view. `foldable` false: never folded, every line shown (a /review's files).
 * `onLine`: told of each diff line drawn unified, with the count of rows drawn so far (its last row's
 * index + 1), for what goes under it (a /review's comment threads).
 */
export function patchLines(raw: string, files: PatchFile[], width: number, wide = width, copy?: (text: string) => void, foldable = true, onLine?: (l: PatchLine, end: number) => void): Line[] {
  const view = viewOf(raw)
  const canSplit = wide >= SPLIT_AT
  const isSplit = canSplit && view.split !== false
  // Folded: the first FOLD_AT changed lines, when there are many more.
  const total = files.reduce((n, f) => n + f.added + f.removed, 0)
  const canFold = foldable && total > FOLD_AT + FOLD_SLACK
  const isFolded = canFold && !view.isOpen
  const shown: Item[] = []
  let changed = 0
  for (const it of items(files, isSplit)) {
    if (isFolded && changed >= FOLD_AT) break
    shown.push(it)
    changed += changedIn(it)
  }
  const maxNo = Math.max(1, ...files.flatMap(f => f.hunks.flatMap(h => h.lines.map(l => Math.max(l.old ?? 0, l.new ?? 0)))))
  const nw = String(maxNo).length
  // ` 12 + `: the number, then the sign.
  const gw = nw + 3
  const sides = shown.flatMap(it => (it.t === 'one' ? [it.s] : it.t === 'two' ? [it.a, it.b].filter((s): s is Side => !!s) : []))
  const longest = Math.max(0, ...sides.map(s => lineCells(s.spans)))
  const headOf = (f: PatchFile) => (f.from && f.to && f.from !== f.to ? `${f.from} → ${f.to}` : f.path)
  const headW = Math.max(0, ...files.map(f => cells(headOf(f)) + 30))
  const w = isSplit ? Math.min(wide, Math.max(width, 2 * (gw + 2 + longest) + 1)) : Math.min(width, Math.max(40, gw + 2 + longest, headW))
  const flip = canSplit ? () => setView(raw, { split: !isSplit }) : undefined


  const out: Line[] = []
  const fill = (n: number, bg: number): Span => ({ ...pad(n, { bg }), noCopy: true })
  const gutterStyle = (kind: Side['kind']): Style =>
    kind === '-' ? { fg: K.delSign, bg: K.delBg, bold: true } : kind === '+' ? { fg: K.addSign, bg: K.addBg, bold: true } : gutterOf
  const bgOf = (kind: Side['kind']) => (kind === '-' ? K.delBg : kind === '+' ? K.addBg : K.bg)
  /** A side's rows in `cw` cells: its number and sign in the gutter, its code wrapped under a blank one. */
  const sideRows = (s: Side | undefined, cw: number): Line[] => {
    if (!s) return [[fill(cw, K.gutterBg)]]
    const bg = bgOf(s.kind)
    const sign = s.kind === ' ' ? ' ' : s.kind === '-' ? '-' : '+'
    const room = Math.max(1, cw - gw - 1)
    return hardWrap(s.spans, room).map((piece, k) => {
      // Code reads left to right; a string in Arabic in it reads right to left inside that.
      const shownPiece = bidiLine(piece, 'ltr')
      return [
        { text: k === 0 ? ` ${String(s.no).padStart(nw)} ${sign}` : ' '.repeat(gw), style: gutterStyle(s.kind), noCopy: true },
        fill(1, bg),
        ...shownPiece.map(sp => ({ ...sp, style: { fg: K.text, ...sp.style, bg: sp.style?.bg ?? bg } })),
        fill(room - lineCells(shownPiece), bg),
      ]
    })
  }
  const hw = Math.floor((w - 1) / 2)
  for (const it of shown) {
    if (it.t === 'file') {
      const f = it.f
      const head: Style = { bg: K.headBg }
      const counts: Span[] = [
        ...(f.added || !f.removed ? [{ text: `+${f.added}`, style: { ...head, fg: K.addSign, bold: true } }] : []),
        ...(f.added && f.removed ? [{ text: ' ', style: head }] : []),
        ...(f.removed ? [{ text: `−${f.removed}`, style: { ...head, fg: K.delSign, bold: true } }] : []),
      ]
      const toggle: Span[] = flip ? [{ text: isSplit ? '  ⇆ unified' : '  ⇆ split', style: { ...head, fg: C.gray } }] : []
      const btn: Span[] = it.index === 0 && copy ? [{ text: '  ⧉ copy', style: { ...head, fg: C.cyan }, action: () => copy(raw) }] : []
      const right: Span[] = [...counts, ...toggle, ...btn, { text: ' ', style: head }]
      const note = f.isBinary ? ' (binary)' : f.isNew ? ' (new)' : f.isDeleted ? ' (deleted)' : ''
      const left = clipLine(bidiLine([{ text: ` ${headOf(f) || 'diff'}`, style: { ...head, fg: K.text, bold: true } }, ...(note ? [{ text: note, style: { ...head, fg: C.gray } }] : [])], 'ltr'), Math.max(1, w - lineCells(right) - 1))
      const line: Line = [...left, pad(w - lineCells(left) - lineCells(right), head), ...right]
      // A click on the header (but its ⧉ copy) flips unified and side by side.
      out.push(flip ? line.map(sp => (sp.action ? sp : { ...sp, action: flip })) : line)
      continue
    }
    if (it.t === 'hunk') {
      const at = it.h.new || it.h.old
      const sep: Span = { text: ` ⋯ line ${at} ⋯`, style: { fg: K.lineNo, bg: K.gutterBg }, noCopy: true }
      const section = it.h.section ? clipLine(bidiLine([{ text: ` ${clean(it.h.section)}`, style: { fg: K.comment, bg: K.gutterBg, italic: true }, noCopy: true }], 'ltr'), Math.max(0, w - cells(sep.text))) : []
      out.push([sep, ...section, fill(w - cells(sep.text) - lineCells(section), K.gutterBg)])
      continue
    }
    if (it.t === 'one') {
      out.push(...sideRows(it.s, w))
      onLine?.(it.s.src, out.length)
      continue
    }
    const a = sideRows(it.a, hw)
    const b = sideRows(it.b, w - 1 - hw)
    // The shorter side filled to the other's height, on its own background.
    for (let k = 0; k < Math.max(a.length, b.length); k++)
      out.push([...(a[k] ?? [fill(hw, it.a ? bgOf(it.a.kind) : K.gutterBg)]), fill(1, K.gutterBg), ...(b[k] ?? [fill(w - 1 - hw, it.b ? bgOf(it.b.kind) : K.gutterBg)])])
  }
  if (canFold) {
    const more = files.reduce((n, f) => n + f.hunks.reduce((m, h) => m + h.lines.length, 0), 0) - shown.reduce((n, it) => n + sideCount(it), 0)
    const left = files.length - shown.filter(it => it.t === 'file').length
    const text = view.isOpen ? ' ▴ fewer lines' : ` ▸ ${more} more line${more === 1 ? '' : 's'}${left ? ` (${left} more file${left === 1 ? '' : 's'})` : ''}`
    const act = () => setView(raw, { isOpen: !view.isOpen })
    out.push([{ text, style: { fg: C.cyan, bg: K.gutterBg }, action: act, noCopy: true }, { ...fill(w - cells(text), K.gutterBg), action: act }])
  }
  return out
}

/** A ```diff or ```patch block's lines when its text is a unified diff, else undefined (it shows as code). */
export function diffBlock(raw: string, width: number, wide = width, copy?: (text: string) => void): Line[] | undefined {
  const files = parsePatch(raw)
  return files ? patchLines(raw, files, width, wide, copy) : undefined
}

