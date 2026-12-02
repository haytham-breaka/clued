// /review's guide for a big PR: `≡ guide me` (G) asks Claude to sort the changed files into a few
// chapters, most important first, each with a one-line why, so the PR can be read in that order. Only
// the file list (each file's lines added and removed), each file's hunk headers (the `@@ … @@` lines with
// their function context) and the PR's title and description go: no code. Opt-in only, never asked on
// its own. The chapters come back in Claude's <clued> tag ("chapters": [...]), the same tag its replies
// already end with, so the shown answer never has them; they are checked against the PR's files (each
// file once; files it left out, or named twice, in an "Other" chapter), and the review's files are then
// grouped by chapter (a heading with its why, folding), G going back to the usual order. Kept per PR in
// ~/.clued/review-asks.json with the questions (review-inline.ts). An answer with no chapters to read
// leaves the files in their order, and says so.

import type { Part } from './review-ask.ts'
import type { Pr, ReviewFile } from './review.ts'
import { C, clip, lineCells, pad, wrap } from './text.ts'
import type { Line, Span, Style } from './text.ts'

/** A chapter as Claude gave it: its title, why it comes there, its files by path, in its order. */
export type Chapter = { title: string; why: string; files: string[] }
/**
 * The guide of a PR: the chapters of the last answer that had some (and when), whether the files are in
 * their order now (`on`), and, when the last answer had none to read, why.
 */
export type Guide = { at: number; chapters?: Chapter[]; on?: boolean; failed?: string }
/** A chapter as shown: its files (those the PR has, each once), the "Other" one last. */
export type Group = { title: string; why: string; paths: string[]; isOther?: boolean }

/** The conversation title of a guide ask. */
export const GUIDE_TITLE = '≡ guide me'
/** A PR this big offers the guide: more files than this, or more lines changed. */
export const GUIDE_FILES = 8
export const GUIDE_LINES = 400

/** Whether a PR is big enough to offer `≡ guide me`. */
export const isBig = (pr: Pick<Pr, 'changedFiles' | 'additions' | 'deletions'>, files: { length: number }) => Math.max(pr.changedFiles, files.length) > GUIDE_FILES || pr.additions + pr.deletions > GUIDE_LINES

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * What `≡ guide me` sends: the file list, each with its lines added and removed; each file's hunk
 * headers (`@@ -9,3 +9,12 @@ function context`), no line of code; and the PR's title and description.
 */
export function guideParts(pr: Pr, files: ReviewFile[]): Part[] {
  const n = files.length
  const heads = files.flatMap(f => {
    const p = f.patch
    if (!p || p.isBinary || !p.hunks.length) return [`${f.path}: ${p?.isBinary ? '(a binary file)' : '(no hunks)'}`]
    return [`${f.path}:`, ...p.hunks.map(h => `  @@ -${h.old},${h.lines.filter(l => l.kind !== '+').length} +${h.new},${h.lines.filter(l => l.kind !== '-').length} @@${h.section ? ` ${h.section}` : ''}`)]
  })
  const hunks = files.reduce((k, f) => k + (f.patch && !f.patch.isBinary ? f.patch.hunks.length : 0), 0)
  return [
    { label: 'file list', detail: plural(n, 'file'), text: `The files the PR changes (${plural(n, 'file')}, +${pr.additions} −${pr.deletions}), each with its lines added and removed:\n${files.map(f => `${f.path} +${f.additions} −${f.deletions}`).join('\n') || '(none)'}` },
    { label: 'hunk headers', detail: plural(hunks, 'hunk'), text: `Each file's hunk headers, the @@ lines of its diff with the function or section each hunk is in (no line of the code itself):\n${heads.join('\n')}` },
    { label: 'PR description', text: `The PR's title and description, by ${pr.author}:\n${pr.title}\n\n${pr.body.trim() || '(no description)'}` },
  ]
}

/** What the guide ask tells Claude to do, and how to give the chapters back. */
export const GUIDE_NOTE = [
  'Sort the PR\'s changed files into a few chapters (2 to 6), most important first, so the user can read the PR in that order: each with a short title and a one-line why.',
  'Every file in the list goes in exactly one chapter, named by its path as listed.',
  'Say the chapters in a few short lines, and add them to your <clued> tag as "chapters":[{"title":"…","why":"…","files":["path",…]}] (the app reads them there and groups the files).',
  'Work from these parts alone: don\'t read the files or the diff.',
].join(' ')

/** What a follow-up on the guide adds: changed chapters go in the tag again, whole. */
export const GUIDE_AGAIN = 'If the chapters change, put all of them in your <clued> tag again as "chapters".'

const TAGS = /<(?:clued|threadline)>([\s\S]*?)<\/(?:clued|threadline)>/g
const isStr = (x: unknown): x is string => typeof x === 'string'

/** Chapters as read back (from a tag, or the store): what doesn't look like one is left out. */
export function chaptersOf(list: unknown): Chapter[] | undefined {
  if (!Array.isArray(list)) return undefined
  const out = list.flatMap((c: any): Chapter[] => {
    if (!c || typeof c !== 'object' || !Array.isArray(c.files)) return []
    const files = c.files.filter(isStr).map((p: string) => p.trim()).filter(Boolean)
    const title = isStr(c.title) && c.title.trim() ? c.title.trim().replace(/\s+/g, ' ').slice(0, 60) : 'Chapter'
    return files.length ? [{ title, why: isStr(c.why) ? c.why.trim().replace(/\s+/g, ' ').slice(0, 200) : '', files }] : []
  })
  return out.length ? out : undefined
}

/** The chapters in Claude's text, from its <clued> tags (the last that has some); undefined when none can be read. */
export function chaptersIn(raw: string): Chapter[] | undefined {
  let found: Chapter[] | undefined
  for (const m of raw.matchAll(TAGS)) {
    try {
      found = chaptersOf(JSON.parse(m[1]!)?.chapters) ?? found
    } catch {}
  }
  return found
}

/** A path as Claude may write it: `./src/a.ts`, `a/src/a.ts`, `` `src/a.ts` ``. */
const norm = (p: string) => p.replace(/^`|`$/g, '').replace(/^\.\//, '').replace(/^[ab]\//, '')

/**
 * The chapters checked against the PR's files: each file once, in the first chapter that names it, in
 * the order Claude gave; paths the PR doesn't have left out (said in "Other"'s why); files no chapter
 * names in "Other", last, in their usual order. Undefined when no chapter has a file of the PR.
 */
export function groupFiles(chapters: Chapter[], paths: string[]): Group[] | undefined {
  const known = new Map<string, string>()
  for (const p of paths) {
    known.set(p, p)
    if (!known.has(norm(p))) known.set(norm(p), p)
  }
  const used = new Set<string>()
  const unknown: string[] = []
  const out: Group[] = []
  for (const c of chapters) {
    const mine: string[] = []
    for (const raw of c.files) {
      const p = known.get(raw) ?? known.get(norm(raw))
      if (!p) unknown.push(raw)
      else if (!used.has(p)) {
        used.add(p)
        mine.push(p)
      }
    }
    if (mine.length) out.push({ title: c.title, why: c.why, paths: mine })
  }
  if (!out.length) return undefined
  const rest = paths.filter(p => !used.has(p))
  const named = unknown.length ? `; it also named ${plural(unknown.length, 'file')} the PR doesn't have (${clip(unknown.join(', '), 60)})` : ''
  if (rest.length) out.push({ title: 'Other', why: `the files no chapter took${named}`, paths: rest, isOther: true })
  return out
}

const t = (text: string, style?: Style, action?: () => void): Span => (action ? { text, ...(style ? { style } : {}), action } : { text, ...(style ? { style } : {}) })
const DIM: Style = { fg: 243 }

/** A chapter's heading in the review: `▾ 1 · Discount codes · 3 files`, its why under it, a click folds it. */
export function chapterRows(g: Group, n: number, w: number, o: { shut: boolean; toggle: () => void }): Line[] {
  const lead: Span[] = [t(o.shut ? '▸ ' : '▾ ', DIM, o.toggle), t(g.isOther ? '' : `${n} · `, { fg: C.magenta, bold: true }, o.toggle), t(clip(g.title, Math.max(8, w - 24)), { fg: C.magenta, bold: true }, o.toggle), t(` · ${plural(g.paths.length, 'file')}`, DIM, o.toggle)]
  const out: Line[] = [[], lead]
  if (g.why) for (const l of wrap([t(g.why, { fg: C.gray, italic: true })], Math.max(10, w - 4))) out.push([pad(2), ...l])
  return out
}

/** The overview's guide row: what `≡ guide me` does and sends, or the chapters and how to go back. */
export function guideRow(o: { w: number; big: boolean; files: number; lines: number; groups?: Group[]; on: boolean; failed?: string; asking: boolean; ask: () => void; toggle: () => void }): Line[] {
  const act = (text: string, fn: () => void) => t(text, { fg: C.cyan, bold: true }, fn)
  const fit = (l: Span[]): Line => (lineCells(l) <= o.w ? l : wrap(l, o.w)[0] ?? l)
  if (o.groups) {
    const n = o.groups.filter(g => !g.isOther).length
    const l: Span[] = [t('≡ ', { fg: C.magenta, bold: true }), t(`${plural(n, 'chapter')}`, { fg: C.magenta, bold: true }), t(' · ', DIM), act(o.on ? '⇅ usual order' : '≡ chapter order', o.toggle), t(' · ', DIM), act('↻ guide again', o.ask), t(o.on ? '   the files are in chapter order' : '   the files are in their usual order', { ...DIM, italic: true })]
    return [fit(l)]
  }
  if (!o.big || o.asking) return []
  const why: Span[] = o.failed
    ? [t(`${o.failed}: the files stay in their usual order`, { fg: 180, italic: true })]
    : [t(`${o.files} files, ${o.lines} lines: Claude sorts them into chapters, sent only the file list, hunk headers and description, no code`, { ...DIM, italic: true })]
  // What it does, wrapped under itself.
  const head: Span[] = [act('≡ guide me', o.ask), t('   ')]
  const hw = lineCells(head)
  return wrap(why, Math.max(10, o.w - hw)).map((l, i) => (i ? [pad(hw), ...l] : [...head, ...l]))
}

/** A file's chapter, for its bar: `≡ 1 The API` (or `≡ Other`), its title cut to `max` cells. */
export const chapterLabel = (g: Group, n: number, max = 24) => `≡ ${g.isOther ? 'Other' : `${n} ${clip(g.title, max)}`}`
