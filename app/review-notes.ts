// /review's notes: a short instruction or comment ("rename this", "this check is wrong") put on lines
// picked, a review thread or a comment, kept here, never sent on its own. Notes collect (`a` adds one,
// `e` edits it, `x` removes it), each shown in place under its part with a yellow ◆; the header and the
// footer count them. `S` sends them all to Claude in ONE message: each note with only the part it is on
// (the same parts `?` would attach), and a request to act on them in the checkout (as ✎ fix it: change
// files, no commit, push or post) or answer the ones that are questions. The 📎 line says what goes
// before Enter. Sent, each note becomes a conversation under its part (review-inline.ts), and Claude's
// answer to it (the part marked with the note's id, T5.2) lands there. Nothing is posted to GitHub.
// What the message says to Claude is review-ask.ts's askNote; the notes are kept with the questions,
// per PR, in ~/.clued/review-asks.json (review-inline.ts).

import { attachSpans } from './review-ask.ts'
import type { Part } from './review-ask.ts'
import { inputRows } from './review-inline.ts'
import type { Input, ReviewNote } from './review-inline.ts'
import { C, cells, clip, lineCells, pad, wrap } from './text.ts'
import type { Line, Span, Style } from './text.ts'

/** A note's unit key (n / N go to it; e edits it, x removes it). */
export const noteKey = (n: { id: string }) => `note:${n.id}`
/** The send box's key (it is a unit, at the overview's top, while it is open). */
export const SEND_KEY = 'notes:send'

const t = (text: string, style?: Style, action?: () => void): Span => (action ? { text, ...(style ? { style } : {}), action } : { text, ...(style ? { style } : {}) })
const DIM: Style = { fg: 243 }
const MARK: Style = { fg: C.yellow, bold: true }
const SEL_BG = 237

/** "3 notes". */
export const notesCount = (n: number) => `${n} note${n === 1 ? '' : 's'}`

/**
 * The parts of notes sent together, each once, in the notes' order (two notes on one thread send it
 * once); and, for each note, the labels of the parts it is on.
 */
export function notesParts(each: Part[][]): { parts: Part[]; on: string[][] } {
  const parts: Part[] = []
  const on = each.map(ps =>
    ps.map(p => {
      if (!parts.some(x => x.label === p.label && x.text === p.text)) parts.push(p)
      return p.label
    }),
  )
  return { parts, on }
}

/** The message's words, as the chat shows them: what you wrote in the send box, then each note numbered, on what. */
export function notesMessage(words: string, notes: { label: string; text: string }[]): string {
  return [words.trim() || 'Act on these notes', ...notes.map((n, i) => `${i + 1}. ${n.label}: ${n.text.trim().replace(/\s*\n\s*/g, ' ')}`)].join('\n')
}

/** What a note's rows do: e edit, x remove, a click on its head selects it. */
export type NoteActs = { edit: () => void; remove: () => void; select: () => void }

/**
 * A note not sent yet, `w` wide: `◆ note · checkout.ts 42–45 · not sent` (on a band when selected, with
 * its keys at the right), its words under it on a yellow rule, then `✎ edit · ✕ remove`. `outdated`:
 * why it shows at the file's top, not under its lines. `head`: its head row's index.
 */
export function noteRows(n: ReviewNote, o: { w: number; isSel: boolean; outdated?: string; acts: NoteActs }): { lines: Line[]; head: number } {
  const w = o.w
  const edge = (l: Span[]): Line => [t('│ ', o.isSel ? { fg: C.yellow } : { fg: 136 }), ...l]
  const right: Span[] = o.isSel ? [t('e edit · x remove', { fg: C.gray }), t(' ')] : []
  const lead: Span[] = [t('◆ note', MARK, o.acts.select), t(` · ${n.label}`, { fg: C.gray }, o.acts.select), t(' · not sent', DIM, o.acts.select), ...(o.outdated != null ? [t('  outdated', { fg: 180 }), ...(o.outdated ? [t(` · ${o.outdated}`, DIM)] : [])] : [])]
  const room = w - lineCells(right) - (right.length ? 1 : 0)
  const left = lineCells(lead) <= room ? lead : clipSpans(lead, room)
  let head: Line = right.length ? [...left, pad(Math.max(1, w - lineCells(left) - lineCells(right))), ...right] : left
  if (o.isSel) head = [...head, pad(Math.max(0, w - lineCells(head)))].map(s => ({ ...s, style: { ...s.style, bg: s.style?.bg ?? SEL_BG } }))
  const out: Line[] = [[], head]
  const bw = Math.max(10, w - 6)
  for (const r of wrap([t(n.text.trim(), { fg: C.white })], bw)) out.push(edge([pad(2), ...r]))
  const act = (text: string, fn: () => void) => t(text, { fg: C.cyan }, fn)
  out.push(edge([pad(2), act('✎ edit', o.acts.edit), t(' · ', DIM), act('✕ remove', o.acts.remove), t('   nothing is sent until you send your notes', { ...DIM, italic: true })]))
  return { lines: out, head: 1 }
}

/** The input under a part for a note: yellow, its words kept here (Enter), nothing sent; and what will go once you send. */
export function noteInputRows(input: Input, w: number, label: string, parts: { label: string; detail?: string }[], isEdit: boolean): Line[] {
  const said: Span[] = [t('◆ ', { fg: C.yellow }), t('nothing is sent now', { fg: C.gray, italic: true }), ...(parts.length ? [t(' · sent, it attaches ', { fg: C.gray }), ...attachSpans(parts)] : [])]
  return inputRows(input, w, `◆ ${isEdit ? 'edit note' : 'note'} · ${label}`, undefined, { placeholder: 'A note for Claude: rename this, this check is wrong…', said, enter: 'keep', color: C.yellow })
}

/**
 * The send box, at the overview's top: each note (a click goes to it), what Claude may do (edit files on
 * the PR's branch, or only answer), the input with the message's words ready, and the 📎 line: exactly
 * the parts that go, nothing else from the PR.
 */
export function sendRows(notes: ReviewNote[], input: Input, w: number, o: { parts: Part[]; fix: boolean; number: number; go: (id: string) => void }): Line[] {
  const out: Line[] = [[]]
  const nw = Math.min(28, Math.max(...notes.map(n => cells(n.label))) + 2)
  notes.forEach((n, i) => {
    const label = clip(n.label, nw - 2)
    const words = n.text.trim().replace(/\s*\n\s*/g, ' ')
    const go = () => o.go(n.id)
    out.push([t(` ${i + 1} `, MARK, go), t('◆ ', { fg: C.yellow }, go), t(label, { fg: C.gray }, go), pad(nw - cells(label)), t(clip(words, Math.max(8, w - nw - 6)), { fg: C.white }, go)])
  })
  const fix: Span[] = o.fix
    ? [t('✎ ', { fg: C.cyan }), t('Claude may change files here (the PR\'s branch is checked out); no commit, push or post', { fg: C.gray, italic: true })]
    : [t('✎ ', DIM), t(`not on the PR's branch: Claude answers, edits nothing (gh pr checkout ${o.number} to let it)`, { fg: C.gray, italic: true })]
  out.push(...wrap(fix, Math.max(10, w - 1)).map(l => [t(' '), ...l]))
  out.push(...inputRows(input, w, `◆ send ${notesCount(notes.length)} to Claude`, o.parts))
  return out
}

/** Spans cut to `w` cells. */
function clipSpans(l: Span[], w: number): Span[] {
  const out: Span[] = []
  let used = 0
  for (const s of l) {
    const c = cells(s.text)
    if (used + c <= w) {
      out.push(s)
      used += c
    } else {
      if (w - used > 0) out.push({ ...s, text: clip(s.text, w - used) })
      break
    }
  }
  return out
}
