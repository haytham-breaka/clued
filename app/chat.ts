// The conversation: your messages in bubbles on the right; Claude's work folded into one line;
// Claude's answer in a bubble on the left, with reply and reactions under it.

import { firstLine, stripTag } from '../hooks/model.ts'
import { commandEnd, styleHead } from './command.ts'
import { imageSpans } from './images.ts'
import { markdown } from './markdown.ts'
import type { Media } from './markdown.ts'
import { isForYou, preview, questionsOf, shownSoFar, splitAnswer, splitAtMark, stripMarks } from './inbox.ts'
import { block, codeRows, diffHead, diffRows, hunkGap, K, langOf, readRows, shellRows } from './code.ts'
import type { Lang, Row } from './code.ts'
import type { Kept, Step, Turn, Work } from './session.ts'
import { ago, roleOf } from './panel.ts'
import type { Agent } from './panel.ts'
import { canContinue, currentTask, cutLabel, isQuiet, isWaiting, pulseOf, stateWord, todosOf } from './tasks.ts'
import type { AgentTask, Todo } from './tasks.ts'
import { clock, cronWords, jobMark, scheduleLine, stateLabel } from './scheduled.ts'
import type { Job } from './scheduled.ts'
import { calendarCron, entryMark, nextRun, whenWords } from './system-jobs.ts'
import type { SysEntry } from './system-jobs.ts'
import { canRerun, shellName, shellState } from './shells.ts'
import type { Output, Shell } from './shells.ts'
import type { Part } from './inbox.ts'
import { C, cells, clip, keepWithin, lineCells, pad, wrap } from './text.ts'
import { isRtl } from './bidi.ts'
import { msgTime, replyTime, TIMES_MIN_WIDTH } from './times.ts'
import { attachSpans, markFor } from './review-ask.ts'
import type { AskMark } from './review-ask.ts'
import { hintLine } from './review-hint.ts'
import { sizeText } from './jsonl.ts'
import type { Line, Span, Style } from './text.ts'

export type ChatCtx = {
  turns: Turn[]
  /**
   * Back in a session kept running in the background: a divider before the first thing that came
   * while you were away, before its turn (`isNew`: the whole turn came then) or before Claude's side of it.
   */
  away?: { key: string; isNew: boolean; label: string }
  /** A message sent from /review: a click on its 📎 line or its tag opens the review at the part it asked about. */
  openAsk?: (m: AskMark) => void
  /** A message that names a PR: what /review is given for it, opening it, and whether Enter in the empty box opens it (the line under it, review-hint.ts). */
  reviewHint?: (t: Turn) => { arg: string; open: () => void; enter?: boolean } | undefined
  /** The message Alt+↑/↓ is on: its bubble stands out. */
  picked?: string
  kept: Kept
  isResultsOnly: boolean
  /** Whether `name` is a slash command the app knows: a message starting with one shows it in its colour. */
  isCommand?: (name: string) => boolean
  cwd: string
  now: number
  spin: string
  toggle: (t: Turn) => void
  /** `parts`: reply to these parts of Claude's answer (added to a reply already being written). */
  reply: (who: 'me' | 'claude', t: Turn, parts?: number[]) => void
  /** What the reply being written answers (anchors). */
  replying: ReadonlySet<string>
  /** `part`: a reaction on one reply part (when the answer has several), not on the whole answer. */
  react: (t: Turn, emoji: string, part?: number) => void
  jump: (anchor: string) => void
  /** Saves a message to get back to later (`me:<key>` or `part:<id>`), or unsaves it. */
  save?: (anchor: string, who: 'me' | 'claude', text: string) => void
  /** Puts text on the clipboard. */
  copy: (text: string) => void
  /** A click on `[image N]` in your message: opens that image, when the app knows its file. */
  image?: (t: Turn) => (n: number) => (() => void) | undefined
  /** The message under the pointer (`me:<key>` or `claude:<key>`): only it shows its actions. */
  hover: string
  /** Reply parts not read yet, and those that wait on your answer (`<turn key>:<index>`). */
  unread: ReadonlySet<string>
  waiting: ReadonlySet<string>
  /** Your message for a topic id, and the latest reply part to a message of yours. */
  messageOf: (topicId: string, answering: Turn) => Turn | undefined
  replyOf: (t: Turn) => string | undefined
  /** Claude's tag settled this message, but no reply to it arrived; asking for it again. */
  isLost: (t: Turn) => boolean
  /** A message's chain: how many messages and replies it holds besides it, and its view. */
  chainOf: (t: Turn) => number
  openChain: (t: Turn) => void
  askAgain: (t: Turn) => void
  /** How much of Claude's work to show. */
  work: Work
  /** Redraws after a click changed a step. */
  poke: () => void
  /** Whether Claude is working now (work carried on under a later message is still going). */
  isWorking: boolean
  /** An agent's name, and opening its view (for messages sent from inside one). */
  agentName: (id: string) => string | undefined
  openAgent: (id: string) => void
  /** Asks Claude to continue an agent its Claude Code's exit stopped. */
  continueAgent?: (id: string) => void
  /** Goes to one of your messages in the main chat (from an agent's task). */
  openMessage?: (t: Turn) => void
  /** A request's view draws only its chain: your messages in it, and the reply parts about it. */
  showMessage?: (t: Turn) => boolean
  /** Marks reply parts read or unread by hand. */
  setRead: (ids: string[], isRead: boolean) => void
  dismiss: (ids: string[]) => void
  /** ↩ answer on Claude's question: starts a reply to that part, quoting its question. */
  answer?: (t: Turn, part: number) => void
  showPart?: (p: Part) => boolean
  /** A turn a scheduled job started: what to say above it, and opening that job's view. */
  firedBy?: (t: Turn) => { label: string; open?: () => void } | undefined
  /** Deletes a message written to Claude Code that it hasn't taken in yet (✓ sent, not ✓✓). */
  unsend?: (t: Turn) => void
  /** A message the smart queue added to the running work, not taken in yet: out of it, to wait for a turn of its own. */
  ownTurn?: (t: Turn) => void
  /** The added message Tab takes out (its turn key). */
  tabTurn?: string
  /** A message you sent waits in the app for Claude's turn to end (drawn below the chat). */
  heldBelow?: boolean
  /** Images and diagrams in Claude's replies, drawn in them (inline-images.ts). */
  media?: Media
  /** A big session opened on its last part: how many bytes of its file come before, and loading more of them. */
  earlier?: { bytes: number; more: () => void }
  /** Each message's lines from an earlier frame, kept while nothing but the time and the words streaming changed (see TurnCache). */
  cache?: TurnCache
}

/**
 * The lines each message laid out to, for frames where nothing changed but the time, the spinner
 * and the words Claude streams: the app gives a new `epoch` whenever anything else may have changed
 * (any draw but those), and the width. A message whose lines read the time or the spinner, or that
 * isn't done, is laid out again on every frame; the others are copied.
 */
export type TurnCache = { epoch: string; segs: WeakMap<Turn, Seg> }
type Seg = { epoch: string; sig: string; lines: Line[]; anchors: [string, number][]; owners: (string | undefined)[] }

/**
 * The chat's context, noting when the time or the spinner is read (`moves`). Getters on the class,
 * not on each object: an object with getters of its own is slow to read, and the layout reads its
 * context all the time (a stream's frames took a third more CPU).
 */
class Watched {
  moves = false
  #now: number
  #spin: string
  constructor(given: ChatCtx) {
    const { now, spin, ...rest } = given
    Object.assign(this, rest)
    this.#now = now
    this.#spin = spin
  }
  get now() {
    this.moves = true
    return this.#now
  }
  get spin() {
    this.moves = true
    return this.#spin
  }
}
interface Watched extends Omit<ChatCtx, 'now' | 'spin'> {}

/** Elsewhere (a reply still being written, an agent's view) an image is a link that opens it. */
const links = (ctx: ChatCtx): Media | undefined => (ctx.media?.open ? { key: 'links', open: ctx.media.open } : undefined)

export const QUICK = ['👍', '👎', '❓', '👀']

// ---- Steps --------------------------------------------------------------------

const rel = (p: unknown, cwd: string) => {
  const s = String(p ?? '')
  return s.startsWith(cwd + '/') ? s.slice(cwd.length + 1) : s.replace(/^\/home\/[^/]+/, '~')
}

/** One step as an icon and a short line. */
export function stepLabel(s: Step, cwd: string): { icon: string; text: string } {
  const i = s.tool.input
  switch (s.tool.name) {
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return { icon: '✎', text: `${s.tool.name === 'Write' ? 'Wrote' : 'Edited'} ${rel(i.file_path ?? i.notebook_path, cwd)}` }
    case 'Read':
      return { icon: '◔', text: `Read ${rel(i.file_path, cwd)}` }
    case 'Bash':
      return { icon: '$', text: String(i.description || firstLine(String(i.command ?? ''), 200)) }
    case 'Grep':
      return { icon: '⌕', text: `Searched for ${String(i.pattern ?? '')}` }
    case 'Glob':
      return { icon: '⌕', text: `Found files ${String(i.pattern ?? '')}` }
    case 'Agent':
    case 'Task':
      return { icon: '◇', text: `Agent: ${String(i.description ?? '')}` }
    case 'WebFetch':
      return { icon: '⇣', text: `Fetched ${String(i.url ?? '')}` }
    case 'WebSearch':
      return { icon: '⌕', text: `Searched the web for ${String(i.query ?? '')}` }
    case 'TodoWrite':
      return { icon: '☐', text: 'Updated the plan' }
    case 'Demo':
      return { icon: '·', text: String(i.step ?? '') }
    case 'AskUserQuestion': {
      const qs: any[] = Array.isArray(i.questions) ? i.questions : []
      return { icon: '?', text: `Asked you: ${qs.map(q => String(q?.question ?? '')).join(' · ')}` }
    }
    case 'Skill':
      return { icon: '✦', text: `Skill ${String(i.skill ?? '')}` }
    default: {
      const name = s.tool.name.replace(/^mcp__([^_]+)__/, '$1: ')
      return { icon: '·', text: name }
    }
  }
}

/** "8 steps · edited 3 files · ran 4 commands · read 5 files" */
function summary(steps: Step[]): string {
  const edited = new Set<string>()
  const read = new Set<string>()
  let ran = 0
  let searched = 0
  let agents = 0
  let other = 0
  for (const s of steps) {
    const n = s.tool.name
    if (n === 'Edit' || n === 'Write' || n === 'MultiEdit' || n === 'NotebookEdit') edited.add(String(s.tool.input.file_path ?? s.tool.input.notebook_path))
    else if (n === 'Read') read.add(String(s.tool.input.file_path))
    else if (n === 'Bash') ran++
    else if (n === 'Grep' || n === 'Glob' || n === 'WebSearch') searched++
    else if (n === 'Agent' || n === 'Task') agents++
    else other++
  }
  const parts = [`${steps.length} step${steps.length === 1 ? '' : 's'}`]
  if (edited.size) parts.push(`edited ${edited.size} file${edited.size === 1 ? '' : 's'}`)
  if (ran) parts.push(`ran ${ran} command${ran === 1 ? '' : 's'}`)
  if (read.size) parts.push(`read ${read.size} file${read.size === 1 ? '' : 's'}`)
  if (searched) parts.push(`${searched} search${searched === 1 ? '' : 'es'}`)
  if (agents) parts.push(`${agents} agent${agents === 1 ? '' : 's'}`)
  if (other && parts.length === 1) parts.push(`${other} tool${other === 1 ? '' : 's'}`)
  return parts.join(' · ')
}

const EDITS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
export const isEdit = (s: Step) => EDITS.has(s.tool.name)

/** Rows of one step's details before "… N more lines". */
const DETAIL_ROWS = 40

/** A tool's input as `key: value` lines: strings as they are, other values as short JSON. */
export function fieldLines(input: Record<string, unknown>, width: number): Line[] {
  const rows: Line[] = []
  let budget = 2000
  for (const [k, v] of Object.entries(input)) {
    if (v == null || v === '' || budget <= 0) continue
    let text = typeof v === 'string' ? v : JSON.stringify(v)
    if (text.length > budget) text = text.slice(0, budget) + '…'
    budget -= text.length
    const key: Span = { text: `${k}: `, style: { fg: C.gray } }
    const val: Style = { fg: typeof v === 'string' ? C.white : typeof v === 'object' ? C.gray : K.number }
    const lines = text.split('\n')
    if (lines.length === 1) rows.push(...wrap([key, { text: text.replace(/\t/g, '  '), style: val }], width, [pad(2)]))
    else {
      rows.push([key])
      for (const l of lines) rows.push(...wrap([{ text: l.replace(/\t/g, '  ') || ' ', style: val }], width - 2, [pad(2)]).map(r => [pad(2), ...r]))
    }
  }
  return rows
}

/** What a step's image is called: the file a Read read, else a screenshot when the tool says so, else an image. */
function imageAlt(s: Step): string {
  const file = s.tool.input.file_path
  if (s.tool.name === 'Read' && typeof file === 'string' && file) return file.split('/').pop()!
  return /screenshot|screen_shot/i.test(`${s.tool.name} ${JSON.stringify(s.tool.input)}`) ? 'screenshot' : 'image'
}

/**
 * A step's images (a screenshot in its result), as a reply's are: drawn where the terminal can, with
 * their caption (`drawn`), else `[image: …]` and its type and size, which a click opens. One that
 * couldn't be kept says so, and a Read's opens the file it read.
 */
export function stepImages(s: Step, width: number, left: number, ctx: ChatCtx, drawn: boolean): Line[] {
  const out: Line[] = []
  const open = ctx.media?.open
  for (const img of s.images ?? []) {
    const alt = imageAlt(s)
    const what = `${img.type.replace(/^image\//, '').toUpperCase()}, ${sizeText(img.bytes)}`
    const rows = drawn && img.file ? ctx.media?.image?.(alt, img.file, width, false) : undefined
    if (rows) {
      for (const l of rows) out.push([pad(left), ...l])
      continue
    }
    const read = s.tool.name === 'Read' && typeof s.tool.input.file_path === 'string' ? s.tool.input.file_path : undefined
    const file = img.file ?? read
    const label = `${drawn ? '' : '└ '}[image: ${alt}]`
    const link: Span = file ? { text: clip(label, width), style: { fg: C.blue, underline: true }, ...(open ? { action: () => open(file) } : {}) } : { text: clip(label, width), style: { fg: C.faint } }
    const note = img.file ? ` ${what}` : ` ${what}, couldn't be kept${read ? '' : ' (it is in the session file)'}`
    out.push([pad(left), link, { text: clip(note, Math.max(0, width - cells(link.text))), style: { fg: C.gray } }])
  }
  return out
}

/** What a step did, exactly: an edit as a diff, a new file's text, a command and its output. */
export function stepDetail(s: Step, width: number, left: number, ctx: ChatCtx): Line[] {
  const i = s.tool.input
  const rows: Line[] = []
  const path = rel(i.file_path ?? i.notebook_path, ctx.cwd)
  const plain = (text: string, style: Style) => {
    for (const l of wrap([{ text: text.replace(/\t/g, '  ') || ' ', style }], width - 2)) rows.push([pad(2), ...l])
  }
  const edits = (list: { old_string?: unknown; new_string?: unknown }[]) => {
    const all = list.map(e => diffRows(String(e.old_string ?? ''), String(e.new_string ?? '')))
    const body: Row[] = []
    all.forEach((d, n) => body.push(...(n ? [hunkGap()] : []), ...d.rows))
    rows.push(...block(body, width, diffHead(path, all.reduce((n, d) => n + d.added, 0), all.reduce((n, d) => n + d.removed, 0))))
  }
  const written = (text: string, lang: Lang | undefined) => {
    const lines = text.replace(/\n$/, '').split('\n')
    rows.push(...block(codeRows(lines, lang, 1, { fg: K.addSign, bg: K.addBg }, '+'), width, diffHead(path, lines.length, 0)))
  }
  switch (s.tool.name) {
    case 'Edit':
      edits([i as { old_string?: unknown; new_string?: unknown }])
      break
    case 'MultiEdit':
      edits((i.edits ?? []) as { old_string?: unknown; new_string?: unknown }[])
      break
    case 'Write':
      written(String(i.content ?? ''), langOf(String(i.file_path ?? '')))
      break
    case 'NotebookEdit':
      written(String(i.new_source ?? ''), i.cell_type === 'markdown' ? 'md' : 'py')
      break
    case 'Read': {
      const r = s.result != null && !s.isError ? readRows(s.result, langOf(String(i.file_path ?? ''))) : []
      const range = [i.offset != null ? `from line ${i.offset}` : '', i.limit != null ? `${i.limit} lines` : ''].filter(Boolean).join(', ')
      if (range) rows.push([pad(2), { text: range, style: { fg: C.faint } }])
      if (r.length) rows.push(...block(r, width))
      else if (s.result) plain(s.result.replace(/<\/?system-reminder>/g, '').trim(), { fg: s.isError ? C.red : C.faint })
      break
    }
    case 'Bash': {
      const cmd = String(i.command ?? '')
      rows.push(...block(shellRows(cmd, s.result, s.isError), width, { left: [{ text: ' bash', style: { fg: C.gray, italic: true } }], right: [{ text: '⧉ copy ', style: { fg: C.cyan }, action: () => ctx.copy(cmd) }] }))
      break
    }
    case 'TodoWrite':
      rows.push(...todoLines((i.todos ?? []) as Partial<Todo>[], width, 2))
      break
    default: {
      for (const l of fieldLines(i, width - 2)) rows.push([pad(2), ...l])
      // What an agent hands back is markdown, with code in it.
      if (s.result && (s.tool.name === 'Agent' || s.tool.name === 'Task') && !s.isError) for (const l of markdown(s.result, width - 2, ctx.copy)) rows.push([pad(2), ...l])
      else if (s.result) plain(s.result.replace(/\s+$/, ''), { fg: s.isError ? C.red : C.faint })
    }
  }
  // An edit that failed says why (the text to replace was not found, the file changed).
  if (s.isError && s.result && isEdit(s)) plain(s.result.replace(/\s+$/, ''), { fg: C.red })
  const shown = s.isFull ? rows : rows.slice(0, DETAIL_ROWS)
  // A code row's indent is not copied either, as its gutter is not: a copy holds the code alone.
  const out = shown.map(l => [{ ...pad(left), ...(l[0]?.noCopy ? { noCopy: true } : {}) }, ...l])
  if (shown.length < rows.length)
    out.push([pad(left), { text: `… ${rows.length - shown.length} more lines, show all`, style: { fg: C.cyan }, action: () => { s.isFull = true; ctx.poke() } }])
  // Its images after its text, whole: never cut by DETAIL_ROWS.
  out.push(...stepImages(s, width - 2, left + 2, ctx, true))
  return out
}

/** A to-do list: ☑ done, ◐ in progress, ☐ to do, each item wrapped under itself. */
export function todoLines(todos: Partial<Todo>[], width: number, left: number): Line[] {
  const rows: Line[] = []
  for (const t of todos) {
    const mark = t.status === 'completed' ? '☑ ' : t.status === 'in_progress' ? '◐ ' : '☐ '
    const style: Style = t.status === 'completed' ? { fg: C.gray } : t.status === 'in_progress' ? { fg: C.cyan } : {}
    for (const [n, l] of wrap([{ text: String(t.content ?? '') }], width - left - 2).entries()) rows.push([pad(left), { text: n ? '  ' : mark, style: { fg: C.cyan } }, ...l.map(x => ({ ...x, style }))])
  }
  return rows
}

const secs = (ms: number) => (ms < 60000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`)

// ---- Bubbles ------------------------------------------------------------------

/** A rounded box around `body`, `inner` cells wide, placed `left` cells in. */
function bubble(body: Line[], inner: number, left: number, border: Style, header?: Line, headerAction?: () => void, tag?: Span, foot?: Span | Span[], stamp?: Span): Line[] {
  const out: Line[] = []
  const b = (t: string): Span => ({ text: t, style: border })
  // A tag sits in the top border: ╭─ ↩ “your message” ──╮
  const tagW = tag ? cells(tag.text) + 2 : 0
  // And its time on the right of it, when there is room: ╭─ ◇ Maya ──── 14:32 ─╮
  const stampW = stamp && stampFits(inner, tag, stamp) ? cells(stamp.text) + 2 : 0
  const end: Span[] = stampW ? [{ text: ' ', style: border, edge: true }, stamp!, b(' ─╮')] : [b('╮')]
  const fill = inner + 2 - tagW - (stampW ? stampW + 1 : 0)
  out.push(tag ? [pad(left), b('╭─ '), tag, b(' ' + '─'.repeat(Math.max(0, fill - 1))), ...end] : [pad(left), b('╭' + '─'.repeat(Math.max(0, fill))), ...end])
  const rows = header ? [header.map(s => (headerAction ? { ...s, action: headerAction } : s)), ...body] : body
  // A line of a paragraph that reads right to left goes on the right.
  for (const l of rows) out.push([pad(left), b('│ '), ...(isRtl(l) ? [pad(inner - lineCells(l)), ...l] : [...l, pad(inner - lineCells(l))]), b(' │')])
  // An action can sit in the bottom border, so showing it moves nothing: ╰──── ↩ reply ─╯. Several
  // go as room allows, the first ones first (a separator, with no action, never ends the row).
  let feet = foot ? [foot].flat() : []
  while (feet.length && (lineCells(feet) + 5 > inner + 2 || !feet.at(-1)!.action)) feet = feet.slice(0, -1)
  const footW = lineCells(feet) + 2
  out.push(feet.length ? [pad(left), b('╰' + '─'.repeat(inner + 2 - footW - 1) + ' '), ...feet, b(' ─╯')] : [pad(left), b('╰' + '─'.repeat(inner + 2) + '╯')])
  return out
}

/**
 * Whether a time fits in a bubble's top border, `inner` cells wide, beside its tag: `─ tag ─…─ 14:32 ─`,
 * at least one ─ between them.
 */
const stampFits = (inner: number, tag: Span | undefined, stamp: Span) => (tag ? cells(tag.text) + 3 : 1) + 1 + cells(stamp.text) + 3 <= inner + 2

/**
 * A message's time, dim, for the right of its top border. Its own span, left to right (an isolate when
 * its line is laid out; the gap before it a column's edge for a terminal that reorders whole rows), so
 * Arabic beside it never moves it. Undefined when unknown, or when the chat is too narrow for times.
 */
const stampOf = (at: number | undefined, now: number, width: number): Span | undefined => {
  const text = width >= TIMES_MIN_WIDTH ? msgTime(at, now) : ''
  return text ? { text, style: { fg: C.faint }, ltr: true } : undefined
}

/** On the message Alt+↑/↓ picked: the keys to its reply, room allowing (else just Alt+→). */
const PICKED_LONG = '▸ Alt+→ its reply · Alt+R reply to it'

/** `text` padded to the widest of `all`: a label that flips (☆ save, ★ saved) keeps its width, so a click moves nothing after it. */
const fit = (text: string, ...all: string[]) => text + ' '.repeat(Math.max(0, ...all.map(cells)) - cells(text))

/** An action in a row that shows more on hover; `keep`: it shows off hover too (★ saved, your reactions). */
type Slot = Span & { keep?: boolean }

/**
 * A row of actions laid out once, for hover: off hover, what isn't kept is blank space as wide as it,
 * so what stays is in the same column either way and the pointer coming onto the row moves nothing.
 * What is kept goes first, so off hover the blanks are mostly after it, trimmed.
 */
const steady = (row: Slot[], hovered: boolean): Span[] => {
  const out = row.map(({ keep, ...s }) => (hovered || keep ? s : pad(cells(s.text))))
  while (out.length && !out.at(-1)!.action && out.at(-1)!.text.trim() === '') out.pop()
  return out
}

/**
 * Your reactions to Claude's, one slot each in QUICK's order (a click gives or takes one back). The
 * blank after each is its too: a click just off the emoji's edge still lands on it.
 */
const reactSlots = (given: string[], react: (e: string) => void): Slot[] =>
  QUICK.flatMap(e => [{ text: e, style: given.includes(e) ? { bg: C.meBg } : {}, action: () => react(e) }, { text: ' ', action: () => react(e) }])

/** The reactions you gave on a message, by its key (`part:<id>`, `claude:<turn key>`), in QUICK's order first. */
const givenOn = (ctx: ChatCtx, ...keys: string[]) => {
  const all = [...new Set(keys.flatMap(k => (ctx.kept.reactions[k] ?? []).filter(r => r.by === 'me').map(r => r.emoji)))]
  return [...QUICK.filter(e => all.includes(e)), ...all.filter(e => !QUICK.includes(e))]
}

/**
 * Your reactions on a reply, in its bubble's bottom border, so what you gave shows on it at once,
 * whether the pointer is on it or not: ╰──── 👍 ─╯. A click on one takes it back.
 */
const reactionMarks = (given: { emoji: string; take: () => void }[]): Span[] =>
  given.flatMap((g, i) => [...(i ? [pad(1)] : []), { text: g.emoji, action: g.take }])

/** ☆ save on hover, ★ saved once saved (a click unsaves): under every message. Saved, it is kept off hover. */
const saveSpan = (ctx: ChatCtx, anchor: string, who: 'me' | 'claude', text: string): Slot => {
  const on = !!ctx.kept.saved?.some(x => x.anchor === anchor)
  return { text: fit(on ? '★ saved' : '☆ save', '★ saved', '☆ save'), style: { fg: on ? C.yellow : C.gray }, action: () => ctx.save?.(anchor, who, text), keep: on }
}

/** The widest line of `text` wrapped at `max`, so short messages get snug bubbles. */
const snug = (lines: Line[], max: number) => Math.min(max, Math.max(8, ...lines.map(lineCells)))

/** Your message's way to Claude: ◌ sending (the app has it), ✓ sent (written to Claude Code), ✓✓ (Claude Code took it in). */
export function delivered(turn: Turn): Span {
  if (turn.deleting) return { text: '◌ deleting…', style: { fg: C.faint, italic: true } }
  return turn.delivery === 'sending'
    ? { text: '◌ sending', style: { fg: C.faint, italic: true } }
    : turn.delivery === 'sent' ? { text: '✓ sent', style: { fg: C.gray } } : { text: '✓✓', style: { fg: C.cyan } }
}

/** A message you sent that the app still holds back (/hold): `secs` until it goes. */
/** `queued`: its hold is over, but it waits for Claude's turn to end (➤ send now sends it into the turn). */
/** `adds`: it goes into the running work, as an addition to this message of yours (its start), when its hold ends (the smart queue). */
/** `move`: Tab or a click moves it the other way (into the running work, or out of it); `isTabbed`: Tab moves this one. */
export type HeldView = { id: string; text: string; quote?: string; secs: number; queued?: boolean; sendNow?: () => void; adds?: string; move?: { label: string; act: () => void }; isTabbed?: boolean; edit: () => void; drop: () => void; image?: (n: number) => (() => void) | undefined }

/**
 * Messages held back before they go to Claude Code, at the end of the chat: your bubble, dimmed, and
 * under it the time left (or ⏳ in queue, waiting for Claude's turn to end) with ✎ edit (back in the
 * input box) and ✕ delete (gone, nothing sent). Anchored at `me:held-<id>`.
 */
export function heldLines(list: readonly HeldView[], width: number): { lines: Line[]; owners: string[]; anchors: Record<string, number> } {
  const out: Line[] = []
  const owners: string[] = []
  const anchors: Record<string, number> = {}
  const meMax = Math.max(16, Math.floor(width * 0.75) - 4)
  for (const h of list) {
    const from = out.length
    out.push([])
    const body = wrap(imageSpans(h.text, h.image), meMax)
    const head: Line | undefined = h.quote ? [{ text: '↩ ', style: { fg: C.cyan } }, { text: clip(`“${h.quote}”`, meMax - 4), style: { fg: C.gray, italic: true } }] : undefined
    const inner = Math.max(snug(body, meMax), head ? Math.min(meMax, lineCells(head)) : 0)
    const left = Math.max(0, width - inner - 4 - 1)
    anchors[`me:held-${h.id}`] = out.length
    out.push(...bubble(body, inner, left, { fg: C.gray }, head ? clipped(head, inner) : undefined))
    // Narrow: the words about the queue go first, then ➤ send now, then (Tab); ✎ edit and ✕ delete stay longest.
    const items: { spans: Span[]; keep: number }[] = h.adds
      ? [
          { spans: [{ text: `◌ adds to “${h.adds}”`, style: { fg: C.cyan, italic: true } }], keep: Infinity },
          { spans: [{ text: ` in ${h.secs}s`, style: { fg: C.cyan, italic: true } }], keep: 2 },
        ]
      : h.queued
      ? [
          { spans: [{ text: '⏳ in queue', style: { fg: C.cyan, italic: true } }], keep: Infinity },
          { spans: [{ text: ': goes when Claude finishes', style: { fg: C.cyan, italic: true } }], keep: 1 },
          { spans: [{ text: ' · ', style: { fg: C.faint } }, { text: '➤ send now', style: { fg: C.cyan }, ...(h.sendNow ? { action: h.sendNow } : {}) }], keep: 3 },
        ]
      : [{ spans: [{ text: `◌ sending in ${h.secs}s`, style: { fg: C.faint, italic: true } }], keep: Infinity }]
    if (h.move) {
      items.push({ spans: [{ text: ' · ', style: { fg: C.faint } }, { text: h.move.label, style: { fg: C.cyan, bold: true }, action: h.move.act }], keep: 6 })
      if (h.isTabbed) items.push({ spans: [{ text: ' (Tab)', style: { fg: C.gray } }], keep: 4 })
    }
    items.push(
      { spans: [{ text: ' · ', style: { fg: C.faint } }, { text: '✎ edit', style: { fg: C.cyan, bold: true }, action: h.edit }], keep: 7 },
      { spans: [{ text: ' · ', style: { fg: C.faint } }, { text: '✕ delete', style: { fg: C.red, bold: true }, action: h.drop }], keep: 8 },
    )
    const on = keepWithin(items.map(it => ({ width: lineCells(it.spans), keep: it.keep })), width - 1)
    const foot: Span[] = items.flatMap((it, i) => (on[i] ? it.spans : []))
    out.push([pad(Math.max(0, width - lineCells(foot) - 1)), ...foot])
    for (let i = from; i < out.length; i++) owners[i] = `held:${h.id}`
  }
  return { lines: out, owners, anchors }
}

/** A message you deleted after it went to Claude Code: one small line where its bubble was. */
const deletedLine = (turn: Turn, width: number): Line => {
  const why = turn.deleted === 'withdrawn' ? 'taken back before Claude read it' : 'Claude was told to ignore it'
  const t = `✕ deleted “${clip(preview(turn.text, 60), Math.max(10, width - cells(why) - 20))}” · ${why}`
  return [pad(Math.max(0, width - cells(t) - 1)), { text: t, style: { fg: C.gray, italic: true } }]
}

/**
 * Updates Claude sent by itself (an agent reporting in) on the same messages, one after another,
 * fold into the latest: the chain keeps one bubble for them, the earlier ones a click away.
 * `earlier`: the latest of a run → the ones folded under it; `foldedInto`: each of those → the latest.
 */
export function foldedUpdates(turns: Turn[], joins?: (prev: Turn, t: Turn) => boolean): { earlier: Map<Turn, Turn[]>; foldedInto: Map<Turn, Turn> } {
  const earlier = new Map<Turn, Turn[]>()
  const foldedInto = new Map<Turn, Turn>()
  const aboutOf = (t: Turn) => [...new Set((t.parts ?? []).flatMap(p => p.to))].sort().join(',')
  let run: Turn[] = []
  for (const t of turns) {
    if (t.followUp && t.parts?.length) {
      if (run.length && aboutOf(run[0]!) !== aboutOf(t)) run = []
      run.push(t)
      // The one before folds into it with those folded under it, if it may (Turn.folds: you had
      // read it when this came, and it isn't meant for you); else it stays, and so do they. Its last
      // bubble right above this one's first, on the same message: they are one bubble (replyGroups), not a fold.
      const prev = run.at(-2)
      if (prev?.folds && !joins?.(prev, t)) {
        const fold = [...(earlier.get(prev) ?? []), prev]
        earlier.delete(prev)
        for (const x of fold) foldedInto.set(x, t)
        earlier.set(t, fold)
      }
    } else if (!(t.followUp && !t.parts?.length && !t.steps.length)) run = []
  }
  return { earlier, foldedInto }
}

/** What Claude is writing in a turn not done yet: words with no mark (as thinking out loud), and reply parts from the first mark on. */
type Writing = { note: string; parts: Part[] }
const writingCache = new WeakMap<Turn, { src: string; w: Writing }>()
function writingOf(turn: Turn): Writing {
  if (turn.isDone) return { note: '', parts: [] }
  const src = [turn.pending, turn.live].filter(Boolean).join('\n\n')
  const was = writingCache.get(turn)
  if (was && was.src === src) return was.w
  const { lead, marked } = splitAtMark(shownSoFar(src))
  const w = { note: stripMarks(stripTag(lead)).trim(), parts: stripTag(marked).trim() ? splitAnswer(marked, turn.topicId ? [turn.topicId] : []) : [] }
  writingCache.set(turn, { src, w })
  return w
}

/** One of Claude's reply parts as the chat draws it: done (`i`: its index in the turn's parts) or still being written (`live`). */
export type Member = { turn: Turn; i: number; id: string; part: Part; live?: boolean }
/** The settings that decide what the chat draws between two bubbles. */
export type GroupOpts = Partial<Pick<ChatCtx, 'isResultsOnly' | 'work' | 'away' | 'showMessage' | 'showPart'>>
export type Groups = {
  /** Each part's id → the parts drawn in one bubble with it, in order (the first draws them; a part alone: just it). */
  of: Map<string, Member[]>
  earlier: Map<Turn, Turn[]>
  foldedInto: Map<Turn, Turn>
  /** A turn's own runs of parts on the same messages (its parts drawn alone in the view, all counted). */
  runs: Map<Turn, number>
  /** Per turn, what of its parts others draw or it draws of others': its lines kept from a frame stay right only while this is the same. */
  sig: Map<Turn, string>
  /** Turns drawing a part of a turn not done yet: laid out on every frame. */
  moving: Set<Turn>
}

/** The id of a part being written, the `n`th of its turn's. */
const liveId = (turn: Turn, n: number) => `live:${turn.key}:${n}`
/** What a part answers: two parts answering the same may be one bubble. '' (answers nothing named): never. */
const aboutKey = (p: Part) => (p.to.length ? `${[...p.to].sort().join(',')}|${[...(p.subs ?? [])].sort().join(',')}` : '')
const joinable = (a: Member, b: Member) => !!aboutKey(a.part) && aboutKey(a.part) === aboutKey(b.part)

/**
 * Claude's reply parts that answer the same message and sit one right after the other in the chat are
 * drawn as one bubble: in one turn (several <<reply T5>> parts) or across turns (an update Claude sent by
 * itself on the message it had just answered). Nothing may sit between them: no message of yours, no
 * other bubble, no line of its own (a divider, an error, a list of steps opened, words meant for you,
 * thinking out loud shown whole, the row under an answer of several parts). What may: the next turn's
 * ✻ Claude line, its work folded into one line, and its thinking out loud folded to its first row. Those
 * are drawn after the bubble, which stays where its first part is: a part Claude writes now goes into it.
 * A part alone is its own group. Adjacent updates on the same message join instead of folding (foldedUpdates).
 */
export function replyGroups(turns: Turn[], opts: GroupOpts = {}): Groups {
  const work = opts.work ?? 'folded'
  const hidesMessage = (t: Turn) => !!opts.showMessage && !opts.showMessage(t)
  const shows = (t: Turn, p: Part) => !(opts.showPart && t.parts?.length && !opts.showPart(p))
  /** Its parts as the chat draws them: the ones done, then the ones being written. */
  const known = new Map<Turn, Member[]>()
  const membersOf = (t: Turn): Member[] => {
    const was = known.get(t)
    if (was) return was
    const text = t.answer ?? ''
    const done: Member[] = (t.parts?.length ? t.parts : text ? [{ to: [] as string[], text: stripMarks(text) }] : []).map((part, i) => ({ turn: t, i, id: part.id ?? `${t.key}:${i}`, part }))
    const notYet = !!t.queued && !t.isDone && !t.steps.length && !t.live && !t.pending && !t.parts?.length
    const live = notYet ? [] : writingOf(t).parts.map((part, n) => ({ turn: t, i: n, id: liveId(t, n), part, live: true }))
    const all = [...done.filter(m => shows(t, m.part)), ...live]
    known.set(t, all)
    return all
  }
  /** Its runs of parts on the same messages (all of them, shown in this view or not). */
  const runsOf = (t: Turn) => {
    const ps = t.parts?.length ? t.parts : t.answer ? [{ to: [] as string[], text: '' }] : []
    return ps.reduce((n, p, i) => (i && aboutKey(p) && aboutKey(p) === aboutKey(ps[i - 1]!) ? n : n + 1), 0)
  }
  /** Something of its own after its parts: its error, or the row under an answer of several parts. */
  const endsWithLine = (t: Turn) => !!t.error || (!!t.answer && runsOf(t) > 1)
  /** Something drawn before its first part that a bubble can't reach across (see above). `withFold`: its fold line counts. */
  const startsWithLine = (t: Turn, fold?: Map<Turn, Turn[]>) => {
    if (fold?.has(t) || opts.away?.key === t.key) return true
    if (t.followUp || hidesMessage(t)) {
      if (t.fired && !hidesMessage(t)) return true
    } else if (!t.deletes) return true
    const working = !t.isDone
    const showSteps = t.steps.length > 0 && !opts.isResultsOnly
    const isListOpen = work === 'folded' ? t.isOpen : work === 'edits' && !t.steps.some(isEdit) ? t.isOpen : !t.isOpen
    if (showSteps && isListOpen) return true
    const w = writingOf(t)
    if (w.note) return true
    const writesNow = w.parts.length > 0 || !!w.note
    const notes = t.steps.filter(s => noteText(s) && (working || !opts.isResultsOnly || isForYou(noteText(s))))
    return notes.some(s => isForYou(noteText(s)) || s.isSaidOpen || (working && !writesNow && s === notes.at(-1)))
  }
  const lastOf = (t: Turn) => membersOf(t).at(-1)
  // Updates on the same message: ones that join fold no more.
  const { earlier, foldedInto } = foldedUpdates(turns, (prev, t) => {
    const a = lastOf(prev)
    const b = membersOf(t)[0]
    return !!a && !!b && joinable(a, b) && !endsWithLine(prev) && !startsWithLine(t)
  })
  const of = new Map<string, Member[]>()
  const runs = new Map<Turn, number>()
  const sig = new Map<Turn, string>()
  const moving = new Set<Turn>()
  let open: Member[] | undefined
  const drawn: Turn[] = []
  for (const t of turns) {
    const latest = foldedInto.get(t)
    if (latest && !latest.showUpdates) continue
    drawn.push(t)
    runs.set(t, runsOf(t))
    const ms = membersOf(t)
    if (open && (ms.length ? !joinable(open.at(-1)!, ms[0]!) : false)) open = undefined
    if (open && startsWithLine(t, earlier)) open = undefined
    for (const m of ms) {
      if (!open || !joinable(open.at(-1)!, m)) open = []
      open.push(m)
      of.set(m.id, open)
    }
    if (endsWithLine(t)) open = undefined
  }
  for (const t of drawn) {
    const ms = membersOf(t)
    if (!ms.some(m => (of.get(m.id)?.length ?? 1) > 1)) continue
    sig.set(t, ms.map(m => {
      const g = of.get(m.id)!
      return g[0] === m ? g.map(x => x.id).join('+') : `^${g[0]!.id}`
    }).join(','))
    if (ms.some(m => { const g = of.get(m.id)!; return g[0] === m && g.some(x => !x.turn.isDone) })) moving.add(t)
  }
  return { of, earlier, foldedInto, runs, sig, moving }
}

/**
 * The panel's rows for reply parts (Unread, Read): one per bubble. Parts drawn as one bubble (`of`,
 * replyGroups) are one row, the first of them listed (in Unread: where the bubble's new words start);
 * `also` holds the others, so ✓ on the row marks them all.
 */
export function rowsPerBubble<T extends { id: string; also?: string[] }>(list: readonly T[], of: ReadonlyMap<string, readonly Member[]>): T[] {
  const out: T[] = []
  const byHead = new Map<string, T>()
  for (const p of list) {
    const head = of.get(p.id)?.[0]?.id ?? p.id
    const row = byHead.get(head)
    if (row) row.also = [...(row.also ?? []), p.id]
    else {
      const { also: _, ...rest } = p
      const copy = rest as T
      byHead.set(head, copy)
      out.push(copy)
    }
  }
  return out
}

/**
 * Gets a reply part ready to be gone to in the main chat: an update folded under a later one is only
 * drawn once that fold is open, so it opens it. False: no turn holds that part (nothing to go to).
 */
export function revealPart(turns: Turn[], id: string, opts: GroupOpts = {}): boolean {
  const turn = turns.find(t => (t.parts ?? []).some((p, i) => (p.id ?? `${t.key}:${i}`) === id))
  if (!turn) return false
  const latest = replyGroups(turns, opts).foldedInto.get(turn)
  if (latest) latest.showUpdates = true
  return true
}

export function chatLines(given: ChatCtx, width: number): { lines: Line[]; anchors: Record<string, number>; owners: string[] } {
  const cache = given.cache
  // The day, read once and not through the watched context: a message's time ("14:32", "Mon 14:32")
  // changes only at midnight, so kept lines stay kept until then (the day is in the epoch).
  const today = given.now
  const epoch = cache ? `${cache.epoch}|${width}|${new Date(today).toDateString()}` : ''
  // Whether the message being laid out read the time or the spinner: then it can't be kept.
  const watched = cache ? new Watched(given) : undefined
  const ctx: ChatCtx = watched ?? given
  const out: Line[] = []
  const all: Record<string, number> = {}
  /** This message's anchors (where its lines start in the chat), gathered into `all` after it. */
  let anchors: Record<string, number> = {}
  const meMax = Math.max(16, Math.floor(width * 0.75) - 4)
  /** Claude's side sits under its avatar: everything indented this much. */
  const IN = 4
  // A readable measure: lines past about 80 columns are hard to follow.
  const claudeMax = Math.max(20, Math.min(80, width - 6 - IN))
  // A diff side by side can take all the room there is (patch.ts): its bubble widens past the measure.
  const wideMax = Math.max(claudeMax, width - 6 - IN)

  // Which message each line belongs to, for hover.
  const owners: string[] = []
  let owned = 0
  const mark = (id: string) => {
    for (let i = owned; i < out.length; i++) owners[i] = id
    owned = out.length
  }

  // Reply parts on the same message, one right after another, drawn as one bubble (read once, not through the watched context).
  const groups = replyGroups(given.turns, given)
  const { earlier, foldedInto } = groups

  // A big session: only its last part is loaded. A click loads as much again before it.
  if (ctx.earlier) {
    const more = '↑ load earlier'
    const text = clip(`⋯ earlier messages not loaded (${sizeText(ctx.earlier.bytes)}) · `, Math.max(4, width - 2 - cells(more)))
    out.push([pad(2), { text, style: { fg: C.gray, italic: true } }, { text: more, style: { fg: C.cyan, underline: true }, action: ctx.earlier.more }])
  }

  for (const turn of ctx.turns) {
    const from = out.length
    const kept = cache?.segs.get(turn)
    const sig = groups.sig.get(turn) ?? ''
    if (kept && kept.epoch === epoch && kept.sig === sig) {
      out.push(...kept.lines)
      for (const [k, at] of kept.anchors) all[k] = at + from
      kept.owners.forEach((o, i) => o != null && (owners[from + i] = o))
      continue
    }
    if (watched) watched.moves = false
    anchors = {}
    layTurn(turn)
    Object.assign(all, anchors)
    if (cache && turn.isDone && !watched!.moves && !groups.moving.has(turn))
      cache.segs.set(turn, { epoch, sig, lines: out.slice(from), anchors: Object.entries(anchors).map(([k, at]) => [k, at - from]), owners: Array.from({ length: out.length - from }, (_, i) => owners[from + i]) })
    else cache?.segs.delete(turn)
  }
  return { lines: out, anchors: all, owners }

  /** ── while you were away · 14 min ──, across the chat; the chat scrolls to it (anchor `away`). */
  function awayLine() {
    const words = ` ${ctx.away!.label} `
    const side = Math.max(2, Math.floor((width - 2 - cells(words)) / 2))
    out.push([])
    anchors.away = out.length
    out.push([{ text: '─'.repeat(side), style: { fg: C.faint } }, { text: words, style: { fg: C.gray } }, { text: '─'.repeat(Math.max(2, width - 2 - side - cells(words))), style: { fg: C.faint } }])
  }

  /** Your reactions since Claude's previous answer, up to this turn's: what its answer may reply to. */
  function reactedOf(turn: Turn) {
    const at = ctx.turns.indexOf(turn)
    let from = at
    while (from > 0 && !ctx.turns[from - 1]!.answer) from--
    return ctx.turns.slice(from, at + 1).flatMap(t => {
      const link = t.reaction ? ctx.kept.links[t.key] : undefined
      return link ? [{ turn: t, link }] : []
    })
  }

  /**
   * A reply bubble's tag: which of your messages it answers (a click goes to it); ● when unread. Answering
   * several: `heads`, each on its own line at the top (a click goes to it).
   */
  function tagOf(turn: Turn, part: Part, isUnread: boolean): { tag?: Span; heads: Line[] } {
    const reactedHere = reactedOf(turn)
    const replied = part.to.map(t => ctx.messageOf(t, turn)).filter((m): m is Turn => !!m)
    // What it answers, one quote each: a message, or each question of one that asks several
    // (the ones the part names, T90.2, else all of them).
    const quotes = part.to.flatMap(id => {
      const m = ctx.messageOf(id, turn)
      if (!m) return []
      // Notes sent together from /review are numbered as the questions are (T5.2: the second note).
      const qs = markFor(ctx.kept.reviewAsks, m.key, m.at)?.notes ?? questionsOf(m.text)
      const named = (part.subs ?? []).filter(s => s.split('.')[0] === id).map(s => qs[Number(s.split('.')[1]) - 1]).filter((q): q is string => !!q)
      return (qs.length ? (named.length ? named : qs) : [preview(m.text, 200)]).map(text => ({ anchor: `me:${m.key}`, text }))
    })
    // A reaction of yours this answers (a go-ahead): quoted too, as the reply you reacted to.
    for (const r of reactedHere) {
      const target = r.link.anchor?.startsWith('part:') ? ctx.turns.flatMap(x => x.parts ?? []).find(p => p.id === r.link.anchor!.slice(5)) : undefined
      const about = target ? target.to : ctx.turns.findLast(x => x.key === r.link.key)?.parts?.flatMap(p => p.to) ?? []
      if (about.some(id => part.to.includes(id)) || !quotes.length)
        quotes.unshift({ anchor: r.link.anchor ?? `claude:${r.link.key}`, text: `your ${r.turn.reaction} on “${r.link.text}”` })
    }
    const many = quotes.length > 1
    const quote = many ? `↩ ${quotes.length} ${replied.length > 1 || reactedHere.length ? 'messages' : 'questions'}` : quotes.length ? (quotes[0]!.text.startsWith('your ') && reactedHere.length ? `↩ ${clip(quotes[0]!.text, 44)}` : `↩ “${clip(preview(quotes[0]!.text, 40), 40)}”`) : ''
    const tagText = [isUnread ? '● new' : '', quote].filter(Boolean).join('  ')
    const tag: Span | undefined = tagText
      ? { text: clip(tagText, claudeMax - 4), style: { fg: isUnread ? C.magenta : C.cyan, bold: isUnread }, ...(quotes.length === 1 ? { action: () => ctx.jump(quotes[0]!.anchor) } : {}) }
      : undefined
    const heads: Line[] = many
      ? quotes.map(({ anchor, text }) => {
          const go = () => ctx.jump(anchor)
          const shown = anchor.startsWith('me:') ? `“${preview(text, 200)}”` : text
          return [{ text: '↩ ', style: { fg: C.cyan }, action: go }, { text: clip(shown, claudeMax - 2), style: { fg: C.gray, italic: true }, action: go }]
        })
      : []
    return { ...(tag ? { tag } : {}), heads }
  }

  /** Your replies to a reply (any of `keys`, its parts' anchors): first on its row, a click opens the chain. */
  function chainSpans(turn: Turn, part: Part, keys: string[]): Span[] {
    const root = part.to.map(t => ctx.messageOf(t, turn)).find((m): m is Turn => !!m)
    const replies = Object.values(ctx.kept.links).filter(l => (l.all?.map(a => a.anchor) ?? [l.anchor]).some(a => !!a && keys.includes(a))).length
    return replies && root ? [{ text: `⛓ ${replies} repl${replies > 1 ? 'ies' : 'y'} · chain`, style: { fg: C.cyan }, action: () => ctx.openChain(root) }, pad(2)] : []
  }

  /** Under a part that asks you something: ↩ answer starts a reply quoting the question (✓ answering while you write it); ✕ dismiss last. */
  function waitRow(m: Member, isPicked: boolean): Line {
    return [
      pad(IN + 2), { text: '✋ waiting for your answer', style: { fg: C.yellow } },
      ...(ctx.answer ? [pad(3), { text: fit(isPicked ? '✓ answering' : '↩ answer', '✓ answering', '↩ answer'), style: { fg: C.cyan, bold: !isPicked }, action: () => ctx.answer!(m.turn, m.i) }] : []),
      { text: '   ✕ dismiss', style: { fg: C.gray }, action: () => ctx.dismiss([m.id]) },
    ]
  }

  /** A part Claude is writing: a caret at the end of the last one (on the left of a line that reads right to left). */
  function liveBody(m: Member): Line[] {
    const isLast = m.i === writingOf(m.turn).parts.length - 1
    // It changes with each word Claude sends: not kept in the markdown cache.
    const body = markdown(m.part.text, claudeMax, ctx.copy, links(ctx), isLast && !!m.turn.live, wideMax)
    if (isLast) {
      const last = body.at(-1)
      if (last && lineCells(last) < claudeMax) last[isRtl(last) ? 'unshift' : 'push']({ text: '▍', style: { fg: C.cyan } })
      else body.push([{ text: '▍', style: { fg: C.cyan } }])
    }
    return body
  }

  /**
   * Reply parts on the same message, one right after another (replyGroups): one bubble, their words one
   * after another with a blank line between, none cut. Its tag is the first's; it is new while any of
   * them is unread, and ● new marks the line where the unread words start (when that isn't the top). One
   * row under it: ↩ reply and reactions go to the latest part (what Claude said last), ☆ save and ⧉ copy
   * take all of it, ✓ mark read all of them. Each part keeps its anchors (part:, partEnd:) at its own lines,
   * so a jump goes to it and reading it counts as before.
   */
  function layGroup(g: Member[]) {
    const head = g[0]!
    const done = g.filter(m => !m.live)
    const target = done.at(-1)
    const unreadAt = g.findIndex(m => !m.live && ctx.unread.has(m.id))
    const isUnread = unreadAt >= 0
    const keys = done.map(m => `part:${m.id}`)
    const isPicked = keys.some(k => ctx.replying.has(k))
    const body: Line[] = []
    const spans: [number, number][] = []
    g.forEach((m, k) => {
      if (k) body.push(k === unreadAt ? [{ text: '● new', style: { fg: C.magenta } }] : [])
      const from = body.length
      body.push(...(m.live ? liveBody(m) : markdown(m.part.text, claudeMax, ctx.copy, ctx.media, false, wideMax)))
      spans.push([from, body.length])
    })
    const live = head.live ? head.part.to.map(id => ctx.messageOf(id, head.turn)).find((x): x is Turn => !!x) : undefined
    const { tag, heads } = head.live
      ? { tag: live ? { text: clip(`↩ “${preview(live.text, 40)}”`, claudeMax - 4), style: { fg: C.cyan }, action: () => ctx.jump(`me:${live.key}`) } : undefined, heads: [] as Line[] }
      : tagOf(head.turn, head.part, isUnread)
    // Parts from more than one turn: the time of the latest, as the ✻ Claude line above has the first's.
    const last = g.at(-1)!
    const stamp = g.some(m => m.turn !== head.turn) && !last.live ? stampOf(replyTime(last.turn), today, width) : undefined
    let inner = snug(body, wideMax)
    if (tag) inner = Math.max(inner, Math.min(claudeMax, cells(tag.text) + 1))
    if (stamp) inner = Math.max(inner, Math.min(claudeMax, (tag ? cells(tag.text) + 5 : 3) + cells(stamp.text)))
    if (heads.length) inner = Math.max(inner, Math.min(claudeMax, Math.max(0, ...heads.map(lineCells))))
    const top = heads.length ? heads.length + 1 : 0
    const rows = heads.length ? [...heads.map(h => clipped(h, inner)), [{ text: '─'.repeat(inner), style: { fg: C.faint } }] as Line, ...body] : body
    const at = out.length
    g.forEach((m, k) => {
      if (m.live) return
      anchors[`part:${m.id}`] = k ? at + 1 + top + spans[k]![0] : at
      if (k < g.length - 1) anchors[`partEnd:${m.id}`] = at + 1 + top + spans[k]![1]
      if (m.i === 0) anchors[`claude:${m.turn.key}`] = anchors[`part:${m.id}`]!
    })
    // Your reactions on any of them, and on a whole answer it ends: in its border; a click takes one back.
    const holders = (e: string) => [
      ...done.filter(m => givenOn(ctx, `part:${m.id}`).includes(e)).map(m => () => ctx.react(m.turn, e, m.i)),
      ...[...new Set(done.map(m => m.turn))].filter(t => t.answer && done.some(m => m.turn === t && m.i === (t.parts?.length ?? 1) - 1) && givenOn(ctx, `claude:${t.key}`).includes(e)).map(t => () => ctx.react(t, e)),
    ]
    const ends = [...new Set(done.map(m => m.turn))].filter(t => t.answer && done.some(m => m.turn === t && m.i === (t.parts?.length ?? 1) - 1)).map(t => `claude:${t.key}`)
    const given = givenOn(ctx, ...keys, ...ends)
    const react = (e: string) => {
      const take = holders(e)
      if (take.length) for (const f of take) f()
      else if (target) ctx.react(target.turn, e, target.i)
    }
    const marks = reactionMarks(given.map(emoji => ({ emoji, take: () => react(emoji) })))
    const pick: Span | undefined = isPicked && target ? { text: '✓ in your reply', style: { fg: C.cyan, bold: true }, action: () => ctx.reply('claude', target.turn, [target.i]) } : undefined
    const feet: Span[] = [...marks, ...(pick ? [...(marks.length ? [{ text: ' · ', style: { fg: C.faint } }] : []), pick] : [])]
    const asks = done.filter(m => ctx.waiting.has(m.id))
    out.push(...bubble(rows, inner, IN, { fg: isPicked ? C.cyan : isUnread ? C.magenta : asks.length ? C.yellow : C.faint }, undefined, undefined, tag, feet, stamp))
    for (const m of asks) out.push(waitRow(m, isPicked))
    if (!last.live) anchors[`partEnd:${last.id}`] = out.length
    if (!target) return
    const key = `part:${target.id}`
    const hovered = ctx.hover === key
    const all = g.map(m => m.part.text).join('\n\n')
    const savedAt = keys.filter(k => ctx.kept.saved?.some(x => x.anchor === k))
    const ids = done.map(m => m.id)
    out.push([pad(IN + 2), ...chainSpans(head.turn, head.part, keys), ...steady([
      { text: fit(isPicked ? '✓ in your reply' : '↩ reply', '✓ in your reply', '↩ reply'), style: { fg: isPicked ? C.cyan : hovered ? C.gray : C.faint }, action: () => ctx.reply('claude', target.turn, [target.i]), keep: true }, pad(2),
      // Saved once (on any of its parts): ★, and a click unsaves it; else it saves all of it, on the latest part.
      { ...saveSpan(ctx, savedAt[0] ?? key, 'claude', all), action: () => (savedAt.length ? savedAt.forEach(k => ctx.save?.(k, 'claude', all)) : ctx.save?.(key, 'claude', all)) },
      pad(2),
      ...reactSlots(given, react), pad(1),
      { text: '⧉ copy', style: { fg: C.gray }, action: () => ctx.copy(all) }, pad(2),
      { text: fit(isUnread ? '✓ mark read' : '● mark unread', '✓ mark read', '● mark unread'), style: { fg: C.faint }, action: () => ctx.setRead(ids, isUnread) },
    ], hovered)])
    mark(key)
  }

  function layTurn(turn: Turn) {
    owned = out.length
    const latest = foldedInto.get(turn)
    if (latest && !latest.showUpdates) return
    if (ctx.away?.key === turn.key && ctx.away.isNew) awayLine()
    const before = earlier.get(turn)
    if (before) {
      const flip = () => { turn.showUpdates = !turn.showUpdates; ctx.poke() }
      const n = `${before.length} earlier update${before.length > 1 ? 's' : ''}`
      // Folded, the line says what the last of them said: its words went here, they didn't vanish.
      // (Only updates you had read, and none meant for you: those stay shown.)
      const gist = preview(before.at(-1)!.parts?.map(p => p.text).join(' ') ?? '', 200)
      const label = turn.showUpdates ? `▾ hide ${n} (above)` : `▸ ${n}${gist ? `: “${clip(gist, Math.max(10, width - cells(n) - 14))}”` : ''}`
      out.push([], [pad(4), { text: label, style: { fg: C.cyan }, action: flip }])
    }

    // ---- Yours, on the right
    if (turn.followUp || (ctx.showMessage && !ctx.showMessage(turn))) {
      // Claude went on by itself (an agent came back, a scheduled job fired): no message of yours to draw.
      if (turn.fired && !(ctx.showMessage && !ctx.showMessage(turn))) {
        const f = ctx.firedBy?.(turn)
        out.push([])
        anchors[`fired:${turn.key}`] = out.length
        out.push([pad(2), { text: clip(f?.label ?? '⏰ a scheduled job ran', width - 4), style: { fg: C.yellow, ...(f?.open ? { underline: true } : {}) }, ...(f?.open ? { action: f.open } : {}) }])
      }
    } else if (turn.deletes) {
      // The app telling Claude to ignore a message you deleted: that message's own line says so.
    } else if (turn.deleted) {
      out.push([], deletedLine(turn, width))
      anchors[`me:${turn.key}`] = out.length - 1
      mark(`me:${turn.key}`)
    } else if (turn.reaction) {
      // On which reply: a click goes there.
      const on = ctx.kept.links[turn.key]
      const n = turn.retry?.length ?? 0
      const t = n ? `↻ asked Claude again for ${n > 1 ? `${n} replies` : 'a reply'} that never arrived` : on ? `you reacted ${turn.reaction} on “${clip(on.text, Math.max(10, meMax - 24))}”` : `you reacted ${turn.reaction}`
      const go = on?.anchor ? () => ctx.jump(on.anchor!) : undefined
      const way = delivered(turn)
      out.push([pad(width - cells(t) - 2 - cells(way.text)), { text: t, style: { fg: C.gray, italic: true, ...(go ? { underline: true } : {}) }, ...(go ? { action: go } : {}) }, pad(1), way])
    } else {
      out.push([])
      const link = ctx.kept.links[turn.key]
      const body = wrap(styleHead(imageSpans(turn.text, ctx.image?.(turn)), ctx.isCommand ? commandEnd(turn.text, ctx.isCommand) : 0), meMax)
      // What it replies to: one line each (a click goes there), so a reply to several lists them all.
      const quotes = link ? (link.all?.length ? link.all : [{ anchor: link.anchor ?? `${link.who}:${link.key}`, text: link.text }]) : []
      const heads: Line[] = quotes.map(q => {
        const go = () => ctx.jump(q.anchor)
        const lead = link!.added ? '↪ added to your message ' : link!.auto ? '↩ about: ' : `↩ ${link!.who === 'claude' ? 'Claude' : 'you'}: `
        return [{ text: lead, style: { fg: C.cyan }, action: go }, { text: clip(`“${q.text}”`, meMax - cells(lead) - 2), style: { fg: C.gray, italic: true }, action: go }]
      })
      const head: Line | undefined = heads.length === 1 ? heads[0] : undefined
      // Sent from /review: its ask and PR on the bubble, and under its words exactly what it attached.
      const ask = markFor(ctx.kept.reviewAsks, turn.key, turn.at)
      if (ask) {
        // A divider before the first of a run of them (about the same PR).
        const prev = ctx.turns.slice(0, ctx.turns.indexOf(turn)).findLast(t => !t.reaction && !t.deletes && !t.followUp)
        if (markFor(ctx.kept.reviewAsks, prev?.key ?? '', prev?.at ?? 0)?.url !== ask.url) {
          const words = ` asked from the review of PR #${ask.pr} `
          const side = Math.max(2, Math.floor((width - 2 - cells(words)) / 2))
          out.push([{ text: '─'.repeat(side), style: { fg: C.faint } }, { text: words, style: { fg: C.gray } }, { text: '─'.repeat(Math.max(2, width - 2 - side - cells(words))), style: { fg: C.faint } }], [])
        }
        // A click on what it attached opens the review there again: the lines picked, the thread, the check.
        const go = ctx.openAsk ? () => ctx.openAsk!(ask) : undefined
        const clickable = (l: Span[]): Span[] => (go ? l.map(sp => ({ ...sp, action: go })) : l)
        body.push([], ...(ask.attached.length ? [...wrap(clickable([{ text: '📎 ' }, ...attachSpans(ask.attached)]), meMax), [{ text: 'nothing else from the PR', style: { fg: C.gray, italic: true } }]] : [[{ text: 'no part of the PR attached', style: { fg: C.gray, italic: true } }]]))
      }
      // Sent from inside an agent's view: its name on the bubble, a click opens that agent again.
      const agent = turn.aboutAgent ? ctx.agentName(turn.aboutAgent) : undefined
      const isPicked = ctx.picked === turn.key
      const tag: Span | undefined = agent
        ? { text: `◇ ${clip(agent, Math.max(8, meMax - 6))}`, style: { fg: C.magenta, bold: true }, action: () => ctx.openAgent(turn.aboutAgent!) }
        : isPicked ? { text: meMax - 4 >= cells(PICKED_LONG) ? PICKED_LONG : '▸ Alt+→ its reply', style: { fg: C.yellow, bold: true } }
        : ask ? { text: clip(`${ask.title ? `${ask.title} · ` : ''}PR #${ask.pr}`, Math.max(8, meMax - 4)), style: { fg: C.cyan, bold: true }, ...(ctx.openAsk ? { action: () => ctx.openAsk!(ask) } : {}) } : undefined
      // When it went to Claude, on the right of its top border. Room is made for it beside a tag that
      // stays (an agent's name, a PR), not the one picking it shows, so picking it moves nothing.
      const stamp = stampOf(turn.at, today, width)
      const stays: Span | undefined = agent || ask ? tag : undefined
      const room = stamp ? (stays ? cells(stays.text) + 5 : 3) + cells(stamp.text) : 0
      const inner = Math.max(snug(body, meMax), ...heads.map(h => Math.min(meMax, lineCells(h))), tag ? Math.min(meMax, cells(tag.text) + 1) : 0, Math.min(meMax, room))
      const rows = heads.length > 1 ? [...heads.map(h => clipped(h, inner)), [{ text: '─'.repeat(inner), style: { fg: C.faint } }] as Line, ...body] : body
      const left = Math.max(0, width - inner - 4 - 1)
      anchors[`me:${turn.key}`] = out.length
      out.push(...bubble(rows, inner, left, isPicked ? { fg: C.yellow, bold: true } : { fg: C.cyan }, head ? clipped(head, inner) : undefined, undefined, tag, undefined, stamp))
      // Under it, right-aligned: Claude's reaction, replies to it, ↩ reply.
      const foot: Span[] = []
      const mine = ctx.kept.reactions[turn.key]
      if (mine?.length) foot.push({ text: `${mine.map(r => r.emoji).join(' ')} Claude  `, style: { fg: C.gray } })
      const reply = ctx.replyOf(turn)
      if (!reply && ctx.isLost(turn))
        foot.push({ text: '⚠ no reply arrived · ', style: { fg: C.red } }, { text: '↻ ask again  ', style: { fg: C.cyan, bold: true }, action: () => ctx.askAgain(turn) })
      if (reply) foot.push({ text: ctx.unread.has(reply) ? '● answered  ' : '↪ answered  ', style: { fg: ctx.unread.has(reply) ? C.magenta : C.cyan }, action: () => ctx.jump(`part:${reply}`) })
      // Everything that replies to it, down the replies: one click opens the whole chain.
      const chain = ctx.chainOf(turn)
      if (chain > 0) foot.push({ text: `⛓ chain · ${chain}  `, style: { fg: C.cyan }, action: () => ctx.openChain(turn) })
      // Sent while Claude worked, and Claude hasn't got to it yet.
      if (turn.queued && turn.delivery && !turn.isDone && !turn.steps.length && !turn.live && !turn.pending && !turn.early?.length) foot.push({ text: '⏸ queued: Claude reads it at its next step  ', style: { fg: C.faint, italic: true } })
      // Written to Claude Code but not taken in yet: it can still be deleted.
      if (turn.delivery === 'sent' && !turn.deleting && !!turn.topicId && ctx.unsend) foot.push({ text: '✕ delete', style: { fg: C.red }, action: () => ctx.unsend!(turn) }, { text: ' · ', style: { fg: C.faint } })
      // Where it is on its way, last: the app has it, it went to Claude Code, Claude Code took it in.
      if (!turn.text.startsWith('/')) foot.push(delivered(turn))
      while (foot.length && foot.at(-1)!.text.trim() === '') foot.pop()
      // Actions show while the pointer is on this message, on the left of the row: what is on the
      // right (answered, replies) keeps its place, so a click never lands on something that moved.
      // ★ saved shows always, so it is easy to spot, in the place it has on hover.
      const acts: Slot[] = [saveSpan(ctx, `me:${turn.key}`, 'me', turn.text), pad(2), { text: '⧉ copy', style: { fg: C.gray }, action: () => ctx.copy(turn.text) }, pad(2), { text: '↩ reply', style: { fg: C.gray }, action: () => ctx.reply('me', turn) }, ...(ask && ctx.openAsk ? [pad(2), { text: '⇄ show in the review', style: { fg: C.gray }, action: () => ctx.openAsk!(ask) }] : [])]
      const rightAt = width - lineCells(foot) - 1
      const actsAt = Math.max(0, Math.min(left + 1, rightAt - lineCells(acts) - 3))
      const shown = steady(acts, ctx.hover === `me:${turn.key}`)
      out.push(shown.length ? [pad(actsAt), ...shown, pad(Math.max(1, rightAt - actsAt - lineCells(shown))), ...foot] : [pad(rightAt), ...foot])
      // Added to the running work by the smart queue, not taken in yet: it can still go as a turn of its own (a row of its own, under).
      if (link?.added && turn.delivery === 'sent' && !turn.deleting && !!turn.topicId && ctx.ownTurn) {
        const own: Span[] = [{ text: '↪ send as its own turn instead', style: { fg: C.cyan, bold: true }, action: () => ctx.ownTurn!(turn) }, ...(ctx.tabTurn === turn.key ? [{ text: ' (Tab)', style: { fg: C.gray } }] : [])]
        out.push([pad(Math.max(0, width - lineCells(own) - 1)), ...own])
      }
      // It names a PR: a dim line saying /review shows it here, a click opening it.
      const hint = ctx.reviewHint?.(turn)
      if (hint) {
        const row = hintLine(hint.arg, hint.open, { width: Math.max(20, width - 4), enter: hint.enter })
        out.push([pad(Math.max(0, width - 1 - lineCells(row))), ...row])
      }
      mark(`me:${turn.key}`)
    }

    // ---- Claude, like a contact: avatar, name, time or what it is doing
    if (ctx.away?.key === turn.key && !ctx.away.isNew) awayLine()
    const working = !turn.isDone
    // Only the final answer gets a bubble; words written while working stay as a note (below).
    const text = turn.answer ?? ''
    const hasParts = !!turn.parts?.length
    const showSteps = turn.steps.length > 0 && !ctx.isResultsOnly
    // Work that went on under a later message: one piece of work, still going if Claude is.
    const idx = ctx.turns.indexOf(turn)
    const carried = !!turn.continued && !text && !hasParts
    const nextTurn = carried ? ctx.turns.slice(idx + 1).find(t => !t.reaction) : undefined
    // Still going only while the message the work went on with (the end of the chain) is open.
    const end = carried ? ctx.turns.slice(idx + 1).find(t => !t.reaction && !t.continued) : undefined
    const goesOn = carried && ctx.isWorking && !!end && !end.isDone
    const below = nextTurn ? () => ctx.jump(`work:${nextTurn.key}`) : undefined
    // Its step still running: the work is here until Claude gets to the queued message.
    const stillHere = goesOn && !!turn.steps.length && turn.steps.at(-1)!.result == null
    // Queued and not reached yet: nothing of Claude's under it until it is. Words Claude finished
    // writing (a reply part, before its next step) count as reaching it.
    const notYet = !!turn.queued && working && !turn.steps.length && !turn.live && !turn.pending && !hasParts
    // Still the running turn, with a later message sent and not taken in yet.
    const queuedBelow = working && !turn.queued && (ctx.turns.slice(idx + 1).some(t => t.queued && !t.isDone && !t.reaction) || (!!ctx.heldBelow && !ctx.turns.slice(idx + 1).some(t => !t.isDone)))
    const isListOpen = ctx.work === 'folded' ? turn.isOpen : ctx.work === 'edits' && !turn.steps.some(isEdit) ? turn.isOpen : !turn.isOpen
    // Its words since the last step (see below), and what it wrote between its steps.
    const { note: liveNote, parts: liveParts } = notYet ? { note: '', parts: [] } : writingOf(turn)
    const writesNow = liveParts.length > 0 || !!liveNote
    const listsSaid = showSteps && isListOpen && ctx.work !== 'edits'
    const notes = listsSaid || notYet ? [] : turn.steps.filter(s => noteText(s) && (working || !ctx.isResultsOnly || isForYou(noteText(s))))
    // All its reply parts went into the bubble of a turn before (the same message, nothing between):
    // with nothing else of its own to show, no line of its own either (the bubble has its time).
    const mine = (turn.parts?.length ? turn.parts.map((p, i) => p.id ?? `${turn.key}:${i}`) : text ? [`${turn.key}:0`] : []).concat(liveParts.map((_, n) => liveId(turn, n)))
    const isAbsorbed = mine.length > 0 && mine.every(id => { const g = groups.of.get(id); return !g || g[0]!.turn !== turn })
    const quiet = isAbsorbed && !working && !showSteps && !notes.length && !carried && !turn.error
    if (!notYet && !quiet && (showSteps || working || text || hasParts || carried)) {
      owned = out.length
      // When it wrote its reply, as your messages show when they went (nothing when that isn't known).
      const time = stampOf(replyTime(turn), today, width)?.text
      const doing = carried ? (stillHere ? ' is working… your next message is queued ↓' : goesOn ? ' is still on it, with your next message ↓' : ' · went on with your next message ↓') : !working ? `${time ? ` · ${time}` : ''}${turn.followUp ? ' · followed up' : ''}` : turn.followUp ? ' is following up…' : queuedBelow ? ' is working… your next message is queued ↓' : turn.live || turn.pending ? ' is typing…' : turn.steps.length ? ' is working…' : ` is thinking… ${secs(ctx.now - turn.at)}`
      out.push([])
      anchors[`work:${turn.key}`] = out.length
      out.push([
        pad(1),
        { text: ' ✻ ', style: { bg: C.claude, fg: 231, bold: true } },
        { text: ' Claude', style: { fg: C.claudeName, bold: true } },
        { text: doing, style: working || goesOn ? { fg: C.cyan, italic: true } : { fg: C.faint }, ...(below ? { action: below } : {}) },
      ])
    }

    // ---- Claude's work, folded into one line (or listed, as the work setting says; a click flips it)
    if (showSteps) {
      const last = turn.steps.at(-1)!
      const head: Span[] = working || stillHere
        ? [
            { text: `${ctx.spin} `, style: { fg: C.cyan } },
            { text: `Working ${secs(ctx.now - turn.at)} · `, style: { fg: C.cyan } },
            { text: clip(stepLabel(last, ctx.cwd).text, Math.max(10, width - 40)), style: { fg: C.gray } },
            { text: `  ${turn.steps.length} step${turn.steps.length === 1 ? '' : 's'} ${turn.isOpen ? '▾' : '▸'}`, style: { fg: C.faint } },
          ]
        : [
            { text: '⚙ ', style: { fg: C.faint } },
            { text: summary(turn.steps), style: { fg: C.gray } },
            { text: carried ? ' · then went on below' : turn.durationMs ? ` · ${secs(turn.durationMs)}` : '', style: { fg: C.faint } },
            { text: isListOpen ? '  ▾ hide' : '  ▸ show', style: { fg: C.cyan } },
          ]
      anchors[`now:${turn.key}`] = out.length
      out.push([pad(IN), ...head.map(s => ({ ...s, action: () => ctx.toggle(turn) }))])
      if (isListOpen) {
        // "edits" lists only the steps that changed files; "all" and a list you opened list every step.
        const listed = ctx.work === 'edits' && !turn.isOpen ? turn.steps.filter(isEdit) : turn.steps
        for (const s of listed) {
          if (noteText(s) && ctx.work !== 'edits') {
            if (isForYou(noteText(s))) out.push(...noteLines(s, Math.min(claudeMax, width - 6 - IN), IN + 4, ctx))
            else for (const l of wrap([{ text: firstLine(s.said!, 400), style: { fg: C.gray, italic: true } }], width - 6 - IN)) out.push([pad(IN + 4), ...l])
          }
          const { icon, text } = stepLabel(s, ctx.cwd)
          const isShown = s.isOpen ?? (ctx.work === 'all' || (ctx.work === 'edits' && isEdit(s)))
          const flip = () => {
            s.isOpen = !isShown
            ctx.poke()
          }
          if (s === turn.steps.at(-1)) anchors[`now:${turn.key}`] = out.length
          out.push([
            pad(IN + 2),
            { text: `${icon} `, style: { fg: s.isError ? C.red : C.cyan }, action: flip },
            { text: clip(text, width - 10 - IN), action: flip },
            { text: isShown ? ' ▾' : ' ▸', style: { fg: C.faint }, action: flip },
          ])
          if (isShown) out.push(...stepDetail(s, width - 6 - IN, IN + 4, ctx))
          else if (s.result != null) {
            const r = firstLine(s.result.replace(/\s+/g, ' ').trim(), 200)
            if (r) out.push([pad(IN + 4), { text: clip(`└ ${r}`, width - 6 - IN), style: { fg: s.isError ? C.red : C.faint } }])
            out.push(...stepImages(s, width - 6 - IN, IN + 4, ctx, false))
          }
        }
      }
    }

    // ---- What Claude wrote between its steps. Words meant for you (a link to open, a question, a
    // result: isForYou) stay whole where they were, in a bubble of their own: Claude takes it you
    // read them. Thinking out loud stays too, dimmed: whole while it is Claude's latest words, then its
    // first row, which a click shows whole. A list of the steps open shows them with their steps.
    // Its words since the last step: a reply part (from a <<reply>> mark on) streams into its bubble,
    // quoting the message it answers. Words with no mark stream here, as thinking out loud does: they
    // go into a bubble only once they turn out meant for you (isForYou, when a step comes) or the
    // turn's answer (when it ends). Nothing is ever taken out of a bubble.
    for (const s of notes) {
      if (isForYou(noteText(s))) {
        out.push(...noteLines(s, claudeMax, IN, ctx))
        continue
      }
      const whole = s.isSaidOpen || (working && !writesNow && s === notes.at(-1))
      const flip = whole && !s.isSaidOpen ? undefined : () => { s.isSaidOpen = !s.isSaidOpen; ctx.poke() }
      // Dim, as Markdown (as in the bubble they streamed in); folded, their first row and ▸.
      const rows = markdown(noteText(s), claudeMax - 2, ctx.copy).filter((l, i) => i || lineCells(l))
      const more = !whole && rows.length > 1
      ;(whole ? rows : rows.slice(0, 1)).forEach((l, i) => {
        const spans: Span[] = l.map(sp => ({ ...sp, style: { ...sp.style, italic: true, fg: sp.style?.bg != null ? sp.style.fg : C.gray }, ...(flip && !sp.action ? { action: flip } : {}) }))
        out.push([pad(IN), { text: '▎ ', style: { fg: C.faint }, ...(flip ? { action: flip } : {}) }, ...spans, ...(i === 0 && more ? [{ text: ' ▸', style: { fg: C.faint }, action: flip! }] : [])])
      })
    }
    // Words with no mark, as they stream: as thinking out loud is drawn, whole, a caret at their end.
    if (liveNote) {
      const rows = markdown(liveNote, claudeMax - 2, ctx.copy, undefined, !!turn.live).filter((l, i) => i || lineCells(l))
      rows.forEach((l, i) => {
        const spans: Span[] = l.map(sp => ({ ...sp, style: { ...sp.style, italic: true, fg: sp.style?.bg != null ? sp.style.fg : C.gray } }))
        const caret: Span[] = i === rows.length - 1 && !liveParts.length ? [{ text: '▍', style: { fg: C.cyan } }] : []
        out.push([pad(IN), { text: '▎ ', style: { fg: C.faint } }, ...(isRtl(l) ? [...caret, ...spans] : [...spans, ...caret])])
      })
    }

    // ---- Claude's answer: one bubble per reply, each quoting the messages it answers. Parts on the
    // same message one right after another (in this turn, or this one's and the next's) are one bubble (replyGroups).
    if (text || hasParts) {
      const parts = turn.parts?.length ? turn.parts : [{ to: [] as string[], text: stripMarks(text) }]
      // Several bubbles: each is its own message, with its own actions (reply, copy, reactions) on hover.
      const multi = (groups.runs.get(turn) ?? parts.length) > 1
      if (multi) mark(`claude:${turn.key}`)
      // Its parts all in one bubble with others (its own, or one a turn before draws): that bubble has the row.
      const merged = !multi && (groups.of.get(parts[0]!.id ?? `${turn.key}:0`)?.length ?? 1) > 1
      parts.forEach((part, i) => {
        if (ctx.showPart && turn.parts?.length && !ctx.showPart(part)) return
        const id = part.id ?? `${turn.key}:${i}`
        const g = groups.of.get(id)
        if (g && g.length > 1) {
          if (g[0]!.id === id) layGroup(g)
          return
        }
        const isUnread = ctx.unread.has(id)
        const asks = ctx.waiting.has(id)
        const body = markdown(part.text, claudeMax, ctx.copy, ctx.media, false, wideMax)
        let inner = snug(body, wideMax)
        const { tag, heads } = tagOf(turn, part, isUnread)
        if (tag) inner = Math.max(inner, Math.min(claudeMax, cells(tag.text) + 1))
        // Answering several: each of them listed on its own line at the top, a click goes to it.
        let rows = body
        if (heads.length) {
          inner = Math.max(inner, Math.min(claudeMax, Math.max(0, ...heads.map(lineCells))))
          rows = [...heads.map(h => clipped(h, inner)), [{ text: '─'.repeat(inner), style: { fg: C.faint } }], ...body]
        }
        anchors[`part:${id}`] = out.length
        if (i === 0) anchors[`claude:${turn.key}`] = out.length
        // Several parts: each can be replied to on its own (↩ in its bottom border, on hover), and gathered.
        const anchor = `part:${id}`
        const isPicked = ctx.replying.has(anchor)
        const pick: Span | undefined = multi && isPicked ? { text: '✓ in your reply', style: { fg: C.cyan, bold: true }, action: () => ctx.reply('claude', turn, [i]) } : undefined
        // Your reactions on it: its own; a reply in one part also has those on the whole reply, and the
        // last of several those on all of them (their row is under it).
        const onPart = (multi || !turn.answer ? givenOn(ctx, anchor) : []).map(emoji => ({ emoji, take: () => ctx.react(turn, emoji, i) }))
        const onAll = (!multi && turn.answer ? givenOn(ctx, `claude:${turn.key}`, anchor) : multi && i === parts.length - 1 && turn.answer ? givenOn(ctx, `claude:${turn.key}`) : [])
          .filter(emoji => !onPart.some(g => g.emoji === emoji))
          .map(emoji => ({ emoji, take: () => ctx.react(turn, emoji) }))
        const marks = reactionMarks([...onPart, ...onAll])
        const feet: Span[] = [...marks, ...(pick ? [...(marks.length ? [{ text: ' · ', style: { fg: C.faint } }] : []), pick] : [])]
        out.push(...bubble(rows, inner, IN, { fg: isPicked ? C.cyan : isUnread ? C.magenta : asks ? C.yellow : C.faint }, undefined, undefined, tag, feet))
        // ↩ answer starts a reply quoting the question (✓ answering while you write it); ✕ dismiss last.
        if (asks) out.push(waitRow({ turn, i, id, part }, isPicked))
        anchors[`partEnd:${id}`] = out.length
        // Its own row when it is one of several, or a reply with no answer under it to hold the row
        // (written early, while Claude still works): so it can be reacted to as soon as it shows.
        if (multi || !turn.answer) {
          // Its row is always there, so hovering moves nothing; reactions you left show in its border.
          const key = `part:${id}`
          const given = givenOn(ctx, key)
          const row: Span[] = [pad(IN + 2), ...chainSpans(turn, part, [key])]
          // Laid out once: off hover only ↩ reply and ★ saved stay, each in its hover column.
          const hovered = ctx.hover === key
          row.push(...steady([
            // ↩ reply always shows (dim off hover): replying shouldn't need a hover to find.
            { text: fit(isPicked ? '✓ in your reply' : '↩ reply', '✓ in your reply', '↩ reply'), style: { fg: isPicked ? C.cyan : hovered ? C.gray : C.faint }, action: () => ctx.reply('claude', turn, [i]), keep: true }, pad(2),
            saveSpan(ctx, key, 'claude', part.text), pad(2),
            ...reactSlots(given, e => ctx.react(turn, e, i)), pad(1),
            { text: '⧉ copy', style: { fg: C.gray }, action: () => ctx.copy(part.text) }, pad(2),
            { text: fit(isUnread ? '✓ mark read' : '● mark unread', '✓ mark read', '● mark unread'), style: { fg: C.faint }, action: () => ctx.setRead([id], isUnread) },
          ], hovered))
          out.push(row)
          mark(key)
        }
      })
      if (turn.answer && !merged) {
        const foot: Span[] = [pad(IN + 2)]
        // Replies to the answer as a whole; a reply to one of several parts shows on that part's row.
        const answeredBy = Object.entries(ctx.kept.links)
          .filter(([, l]) => l.who === 'claude' && l.key === turn.key && (!multi || !(l.all?.map(x => x.anchor) ?? [l.anchor]).every(x => x?.startsWith('part:'))))
          .map(([k]) => k)
        // Your replies to this answer: the chain of the message it answers holds them all.
        const root = parts.flatMap(pt => pt.to).map(t => ctx.messageOf(t, turn)).find((m): m is Turn => !!m)
        if (answeredBy.length)
          foot.push({ text: `⛓ ${answeredBy.length > 1 ? `${answeredBy.length} replies` : '1 reply'} · chain`, style: { fg: C.cyan }, action: () => (root ? ctx.openChain(root) : ctx.jump(`me:${answeredBy.at(-1)}`)) }, pad(2))
        // A reply in one part: what you gave on that part too (given while Claude was still writing).
        const given = givenOn(ctx, `claude:${turn.key}`, ...(parts.length === 1 ? [`part:${parts[0]!.id ?? `${turn.key}:0`}`] : []))
        // Laid out once, like a part's row: off hover only ↩ reply and ★ saved stay, each in its hover
        // column, so the pointer coming onto them moves nothing. Your reactions show in the border above.
        const hovered = ctx.hover === `claude:${turn.key}`
        const all = parts.map((_, i) => i)
        // Read by hand: the app only counts a reply read once you had it all on screen long enough.
        const ids = parts.map((pt, i) => pt.id ?? `${turn.key}:${i}`)
        const anyUnread = ids.some(id => ctx.unread.has(id))
        foot.push(...steady([
          // A single reply: ↩ reply always shows (dim off hover), first. Several parts: each has its own.
          ...(parts.length === 1 ? [{ text: '↩ reply', style: { fg: hovered ? C.gray : C.faint }, action: () => ctx.reply('claude', turn), keep: true }, pad(2)] : []),
          // A single reply is saved as its one part (several parts: each has its own ☆ save).
          ...(parts.length === 1 ? [saveSpan(ctx, `part:${ids[0]}`, 'claude', parts[0]!.text), pad(2)] : []),
          ...reactSlots(given, e => ctx.react(turn, e)), pad(1),
          ...(parts.length > 1 ? [{ text: `↩ reply to all ${parts.length}`, style: { fg: C.gray }, action: () => ctx.reply('claude', turn, all) }, pad(2)] : []),
          { text: parts.length > 1 ? '⧉ copy all' : '⧉ copy', style: { fg: C.gray }, action: () => ctx.copy(stripMarks(turn.answer ?? '')) }, pad(2),
          { text: fit(anyUnread ? '✓ mark read' : '● mark unread', '✓ mark read', '● mark unread'), style: { fg: anyUnread ? C.gray : C.faint }, action: () => ctx.setRead(ids, anyUnread) },
        ], hovered))
        out.push(foot)
      }
      mark(`claude:${turn.key}`)
    }
    // ---- While working: the reply as Claude writes it (into the bubble above when it goes on with the same message).
    let drewLive = false
    liveParts.forEach((part, i) => {
      const g = groups.of.get(liveId(turn, i))
      if (g && g.length > 1) {
        if (g[0]!.id === liveId(turn, i)) layGroup(g)
        return
      }
      if (drewLive) out.push([])
      drewLive = true
      // The part being written changes with each word Claude sends: not kept in the markdown cache.
      const body = liveBody({ turn, i, id: liveId(turn, i), part, live: true })
      const m = part.to.map(id => ctx.messageOf(id, turn)).find((x): x is Turn => !!x)
      const tag: Span | undefined = m ? { text: clip(`↩ “${preview(m.text, 40)}”`, claudeMax - 4), style: { fg: C.cyan }, action: () => ctx.jump(`me:${m.key}`) } : undefined
      const inner = Math.max(snug(body, wideMax), Math.min(claudeMax, tag ? cells(tag.text) + 1 : 0))
      out.push(...bubble(body, inner, IN, { fg: C.faint }, undefined, undefined, tag))
    })

    // Wrapped, not cut: the end says what to do next ("Send a message to start it again").
    if (turn.error) for (const l of wrap([{ text: `✕ ${turn.error}`, style: { fg: C.red } }], width - IN - 1, [pad(2)])) out.push([pad(IN), ...l])
  }
}

/** What Claude wrote before a step, as the chat shows it: no reply marks, no tag ('' for none). */
const noteText = (s: Step) => (s.said ? stripMarks(stripTag(s.said)).trim() : '')

/**
 * Words before a step meant for you (isForYou): whole, in a bubble of their own as an early reply
 * part is, their links opening as a reply's do. Never folded or cut.
 */
export function noteLines(s: Step, width: number, indent: number, ctx: ChatCtx): Line[] {
  const body = markdown(noteText(s), width, ctx.copy, links(ctx))
  return bubble(body, snug(body, width), indent, { fg: C.faint })
}

function clipped(line: Line, width: number): Line {
  const out: Line = []
  let room = width
  for (const s of line) {
    if (room <= 0) break
    const t = clip(s.text, room)
    out.push({ ...s, text: t })
    room -= cells(t)
  }
  return out
}

// ---- Inside an agent: its own chat ---------------------------------------------------

/**
 * An agent's tasks, when Claude gave it more than one: each with its mark (✓ done, the spinner while
 * it runs, ◌ queued, ✕ failed), its title (a click goes to where it starts in the log), when Claude
 * sent it, and the topic ids of your messages it is for (a click goes to that message).
 */
export function tasksBlock(a: Agent, ctx: ChatCtx, width: number): Line[] {
  const tasks = a.tasks
  if (tasks.length < 2) return []
  const n = currentTask(a)
  const counts = (['running', 'queued', 'done', 'stopped', 'failed'] as const).map(s => [s, tasks.filter(t => t.state === s).length] as const).filter(([, k]) => k)
  const out: Line[] = [[], [
    pad(2),
    { text: 'Tasks', style: { bold: true } },
    { text: `  ${tasks.length} · ${counts.map(([s, k]) => `${k} ${s}`).join(' · ')}`, style: { fg: C.gray } },
  ]]
  const numW = String(tasks.length).length + 2
  tasks.forEach((t, i) => {
    const mark: Span = t.state === 'done' ? { text: '✓ ', style: { fg: C.green } }
      : t.state === 'running' ? { text: `${ctx.spin} `, style: { fg: C.cyan } }
      : t.state === 'failed' ? { text: '✕ ', style: { fg: C.red } }
      : t.state === 'stopped' ? { text: '■ ', style: { fg: C.gray } }
      : { text: '◌ ', style: { fg: C.gray } }
    const go = () => ctx.jump(`task:${i}`)
    // Right of the title: when it was sent, and which of your messages it is for.
    const msgs = t.for.map(k => ctx.turns.findLast(x => x.key === k)).filter((x): x is Turn => !!x)
    const right: Span[] = [{ text: `  ${clock(t.at, ctx.now)}`, style: { fg: C.faint } }]
    msgs.slice(0, 4).forEach((m, k) => {
      right.push({ text: k ? ' ' : ' · ', style: { fg: C.faint } })
      const label = m.topicId ?? `“${preview(m.text, 14)}”`
      right.push({ text: label, style: { fg: C.blue, underline: true }, ...(ctx.openMessage ? { action: () => ctx.openMessage!(m) } : {}) })
    })
    if (msgs.length > 4) right.push({ text: ` +${msgs.length - 4}`, style: { fg: C.faint } })
    const rightW = right.reduce((w, sp) => w + cells(sp.text), 0)
    const room = Math.max(8, width - 4 - 2 - numW - rightW)
    const title = clip(t.title, room)
    const isOn = i === n && t.state === 'running'
    out.push([
      pad(4),
      { ...mark, action: go },
      { text: `${i + 1}.`.padEnd(numW), style: { fg: C.faint }, action: go },
      { text: title, style: { bold: isOn, fg: t.state === 'queued' ? C.gray : undefined, dim: t.state === 'done' }, action: go },
      ...right,
    ])
  })
  return out
}

/**
 * An agent's chat: what Claude asked it (on the right, as the one who wrote to it), then what the
 * agent said and did (on the left, under its avatar), then what it handed back. Below that, your
 * messages about this agent and Claude's replies, drawn as in the main chat.
 */
export function agentLines(a: Agent, about: Turn[], ctx: ChatCtx, width: number): { lines: Line[]; anchors: Record<string, number>; owners: string[] } {
  /** How it is doing now, while it runs (shown again at the foot when your messages follow). */
  const live: Line[] = []
  const out: Line[] = []
  const IN = 4
  const max = Math.max(20, Math.min(110, width - 6 - IN))
  const meMax = Math.max(16, Math.floor(width * 0.75) - 4)
  const taskAnchors: Record<string, number> = {}
  const tasks = a.tasks
  const many = tasks.length > 1

  // What Claude asked it, task by task, and its own to-do list.
  out.push(...tasksBlock(a, ctx, width))
  const todos = todosOf(a.log)
  if (todos.length) {
    const done = todos.filter(t => t.status === 'completed').length
    out.push([], [pad(2), { text: 'To-do', style: { bold: true } }, { text: `  ${done} of ${todos.length} done`, style: { fg: C.gray } }])
    out.push(...todoLines(todos, width, 4))
  }

  // Claude's request.
  out.push([])
  taskAnchors['task:0'] = out.length
  const ask = a.prompt ? markdown(a.prompt, meMax, ctx.copy) : [[{ text: a.name, style: {} }] as Line]
  const askTag: Span = { text: a.asker ?? (many ? '✻ Claude asked · task 1' : '✻ Claude asked'), style: { fg: a.asker ? C.cyan : C.claudeName, bold: true } }
  const askW = Math.max(snug(ask, meMax), many ? Math.min(meMax, cells(askTag.text) + 1) : 0, 16)
  out.push(...bubble(ask, askW, Math.max(0, width - askW - 5), { fg: C.claude }, undefined, undefined, askTag))
  /** A later task where it starts: Claude's message, on the right as the first one is. */
  const sent = (n: number) => {
    const t = tasks[n]!
    out.push([])
    taskAnchors[`task:${n}`] = out.length
    const body = markdown(t.text || t.title, meMax, ctx.copy)
    const tag: Span = t.state === 'queued'
      ? { text: clip(`◌ task ${n + 1} · queued: it gets it after this run`, meMax), style: { fg: C.gray, bold: true } }
      : { text: clip(`✻ Claude sent task ${n + 1} · ${clock(t.at, ctx.now)}`, meMax), style: { fg: C.claudeName, bold: true } }
    const w = Math.max(snug(body, meMax), Math.min(meMax, cells(tag.text) + 1), 16)
    out.push(...bubble(body, w, Math.max(0, width - w - 5), { fg: t.state === 'queued' ? C.faint : C.claude }, undefined, undefined, tag))
  }
  const startsAt = new Map<number, number[]>()
  tasks.forEach((t, n) => {
    if (n && t.logAt != null && t.state !== 'queued') startsAt.set(Math.min(t.logAt, a.log.length), [...(startsAt.get(Math.min(t.logAt, a.log.length)) ?? []), n])
  })

  // The agent, like a contact.
  out.push([])
  const state = isWaiting(a) ? ` is waiting on its background work · ${secs(ctx.now - a.waiting!.since)}` : a.state === 'running' ? ` is working… ${secs(ctx.now - a.startedAt)}` : ` · ${a.state}${a.endedAt ? ` after ${secs(a.endedAt - a.startedAt)}` : ''}`
  out.push([
    pad(1),
    a.asker ? { text: ' ✻ ', style: { bg: C.claude, fg: 231, bold: true } } : { text: ' ◇ ', style: { bg: C.magenta, fg: 16, bold: true } },
    { text: ` ${a.person ? `${a.person} (${roleOf(a.type)})` : a.name}`, style: { fg: a.asker ? C.claudeName : C.magenta, bold: true } },
    { text: a.person ? ` · ${a.name}` : a.type ? ` (${a.type})` : '', style: { fg: C.faint } },
    { text: state, style: a.state === 'running' ? { fg: C.cyan, italic: true } : { fg: C.faint } },
  ])
  if (!a.log.length)
    out.push([pad(IN), { text: a.isBackground ? (a.state === 'running' ? `${ctx.spin} It runs in the background: its steps show here as Claude Code writes them down.` : 'It ran in the background, and no steps of it were found.') : a.state === 'running' ? `${ctx.spin} starting…` : 'No steps were streamed.', style: { fg: C.gray, italic: true } }])
  for (const [k, e] of a.log.entries()) {
    for (const n of startsAt.get(k) ?? []) sent(n)
    if ('text' in e) {
      const body = markdown(e.text, max, ctx.copy, links(ctx))
      out.push(...bubble(body, snug(body, max), IN, { fg: C.faint }))
      continue
    }
    const s = e.step
    const { icon, text } = stepLabel(s, ctx.cwd)
    // You opened the agent to see its work: each step shows in full unless you fold it.
    const isShown = s.isOpen ?? true
    const flip = () => {
      s.isOpen = !isShown
      ctx.poke()
    }
    out.push([
      pad(IN),
      { text: `${icon} `, style: { fg: s.isError ? C.red : C.cyan }, action: flip },
      { text: clip(text, width - 8 - IN), action: flip },
      { text: isShown ? ' ▾' : ' ▸', style: { fg: C.faint }, action: flip },
    ])
    if (isShown) out.push(...stepDetail(s, width - 4 - IN, IN + 2, ctx))
    else if (s.result != null) {
      const r = firstLine(s.result.replace(/\s+/g, ' ').trim(), 200)
      if (r) out.push([pad(IN + 2), { text: clip(`└ ${r}`, width - 4 - IN), style: { fg: s.isError ? C.red : C.faint } }])
      out.push(...stepImages(s, width - 4 - IN, IN + 2, ctx, false))
    }
  }

  for (const n of startsAt.get(a.log.length) ?? []) sent(n)

  // What it handed back to Claude.
  if (a.result) {
    out.push([])
    const body = markdown(a.result, max, ctx.copy, links(ctx))
    const ok = a.state !== 'failed'
    const tag: Span = { text: ok ? (a.resultLabel ?? '✓ handed back to Claude') : '✕ failed', style: { fg: ok ? C.green : C.red, bold: true } }
    out.push(...bubble(body, Math.max(snug(body, max), cells(tag.text) + 1), IN, { fg: ok ? C.green : C.red }, undefined, undefined, tag))
    out.push([pad(IN + 2), { text: '⧉ copy', style: { fg: C.gray }, action: () => ctx.copy(a.result ?? '') }])
  } else if (isWaiting(a)) {
    // Its turn stopped with its own background work running: it resumes when that work reports.
    const w = a.waiting!
    live.push([pad(IN), { text: `◷ waiting on its own background work for ${ago(ctx.now - w.since)}: it goes on when that work reports.`, style: { fg: C.blue } }])
    if (w.note) live.push([pad(IN + 2), { text: clip(`“${w.note}”`, width - 4 - IN), style: { fg: C.gray, italic: true } }])
    out.push(...live)
  } else if (a.state === 'running') {
    // How long it has run, and how it is doing now: the tool it waits on, or its last step.
    const now = ctx.now
    const pulse = pulseOf(a, now)
    const doing = pulse.kind === 'tool' ? `running ${pulse.tool} for ${ago(now - pulse.since)}` : `last step ${ago(now - pulse.since)} ago`
    live.push([pad(IN), { text: `${ctx.spin} working for ${ago(now - a.startedAt)} · ${a.steps} step${a.steps === 1 ? '' : 's'} so far · ${doing}`, style: { fg: C.cyan } }])
    // Nothing new for a while, and nothing running: it may be stuck. Claude can check on it.
    if (pulse.kind === 'quiet')
      live.push([pad(IN), { text: `◌ no new steps for ${ago(now - pulse.since)}: it may be stuck.`, style: { fg: C.yellow, italic: true } },
        ...(isQuiet(a, now) && ctx.continueAgent ? [{ text: '  ▶ continue', style: { fg: C.cyan, bold: true }, action: () => ctx.continueAgent!(a.id) }] : [])])
    out.push(...live)
  }
  // Stopped mid-run by Claude Code's exit: what happened, and going on from here.
  if (a.state === 'stopped' && a.cut) {
    out.push([])
    out.push([pad(IN), { text: `■ ${cutLabel(a)}${canContinue(a) ? ', before it finished.' : '.'}`, style: { fg: C.gray, italic: true } },
      ...(canContinue(a) && ctx.continueAgent ? [{ text: '  ▶ continue', style: { fg: C.cyan, bold: true }, action: () => ctx.continueAgent!(a.id) }] : [])])
  }
  // Tasks it has not started: waiting their turn.
  tasks.forEach((t, n) => n && t.state === 'queued' && sent(n))

  // Your messages about it, with Claude's replies.
  const base = out.length
  const rest = chatLines({ ...ctx, turns: about }, width)
  const anchors: Record<string, number> = {}
  for (const [k, v] of Object.entries(rest.anchors)) anchors[k] = v + base
  const owners: string[] = []
  rest.owners.forEach((o, i) => (owners[i + base] = o))
  if (about.length) out.push([], [pad(2), { text: `── your messages about this agent ${'─'.repeat(Math.max(0, width - 40))}`, style: { fg: C.faint } }])
  else out.push([], [pad(2), { text: a.asker ? 'What you write below goes to Claude as a normal message. Esc goes back to the chat.' : 'Write below to ask Claude about this agent, or to have it continue the agent.', style: { fg: C.faint } }])
  const shift = out.length - base
  for (const k of Object.keys(anchors)) anchors[k]! += shift
  Object.assign(anchors, taskAnchors)
  const ownersShifted: string[] = []
  owners.forEach((o, i) => (ownersShifted[i + shift] = o))
  out.push(...rest.lines)
  // The view opens at its foot: below your messages about it, how it is doing now shows again, so
  // a running agent never looks idle behind them.
  if (about.length && live.length) {
    const last = a.log.findLast(x => 'step' in x)
    out.push([], [pad(2), { text: `── where it is now ${'─'.repeat(Math.max(0, width - 24))}`, style: { fg: C.faint } }])
    if (last && 'step' in last) out.push([pad(IN), { text: clip(`· ${stepLabel(last.step, ctx.cwd).text}`, width - IN - 2), style: { fg: C.gray } }])
    out.push(...live)
  }
  return { lines: out, anchors, owners: ownersShifted }
}

// ---- Inside a request: its whole chain ---------------------------------------------------

/** `dropped`: you dismissed it from Not started (whether Claude was told yet), and bringing it back. */
export type RequestInfo = { state: string; mark: string; isStale: boolean; ids: string[]; agents: Agent[]; turns: Turn[]; keys: ReadonlySet<string>; dropped?: { isTold: boolean; restore: () => void } }

/**
 * One request's story: where it stands (with "ask for status" while it is not done), the agents on it,
 * then your messages in it and Claude's replies about it, in order, drawn as in the main chat.
 */
export function requestLines(req: Turn, info: RequestInfo, ctx: ChatCtx & { askStatus: () => void }, width: number): { lines: Line[]; anchors: Record<string, number>; owners: string[] } {
  const out: Line[] = [[]]
  const head: Span[] = [pad(2), { text: `${info.mark} ${info.state}`, style: { bold: true, fg: info.isStale || info.dropped ? C.gray : info.state === 'done' ? C.green : C.cyan } }]
  const replies = info.turns.reduce((n, t) => n + (t.parts ?? []).filter(p => p.to.some(id => info.ids.includes(id))).length, 0)
  head.push({ text: `  ·  ${replies} repl${replies === 1 ? 'y' : 'ies'}${info.agents.length ? ` · ${info.agents.length} agent${info.agents.length === 1 ? '' : 's'}` : ''}`, style: { fg: C.gray } })
  if (info.dropped) head.push({ text: '   ' }, { text: ' ↺ restore ', style: { inverse: true, fg: C.cyan }, action: info.dropped.restore })
  else if (info.state !== 'done') head.push({ text: '   ' }, { text: ' ask for status ', style: { inverse: true, fg: C.yellow }, action: ctx.askStatus })
  out.push(head)
  if (info.dropped) {
    const why = info.dropped.isTold ? 'Claude was told to drop it. ↺ restore lists it again; ▶ start there asks Claude to do it after all.' : 'Claude is told with your next message. ↺ restore lists it again, and Claude never hears of it.'
    out.push(...wrap([{ text: `You dismissed it from Not started: ${why}`, style: { fg: C.gray } }], Math.max(10, width - 4)).map(l => [pad(2), ...l]))
  }
  if (info.isStale) out.push([pad(2), { text: 'Claude said it still owes work here, but nothing is running on it right now. Ask for its status, or add to it below.', style: { fg: C.gray } }])
  for (const a of info.agents) {
    const icon = isWaiting(a) ? '◷' : a.state === 'running' ? '◐' : a.state === 'done' ? '✓' : a.state === 'failed' ? '✕' : '■'
    out.push([pad(4), { text: `${icon} ◇ ${a.person ? `${a.person} (${roleOf(a.type)}) · ` : ''}${a.name}`, style: { fg: C.magenta }, action: () => ctx.openAgent(a.id) }, { text: `  ${stateWord(a)}`, style: { fg: C.faint } }])
  }
  const rest = chatLines({ ...ctx, turns: info.turns, showMessage: t => info.keys.has(t.key), showPart: p => p.to.some(id => info.ids.includes(id)) }, width)
  const base = out.length
  const anchors: Record<string, number> = {}
  for (const [k, v] of Object.entries(rest.anchors)) anchors[k] = v + base
  const owners: string[] = []
  rest.owners.forEach((o, i) => (owners[i + base] = o))
  out.push(...rest.lines)
  return { lines: out, anchors, owners }
}

// ---- Inside a scheduled job ------------------------------------------------------------

export type JobInfo = {
  /** Who set it up: Claude itself, or the agent whose steps made the call. */
  by: { name: string; agent?: Agent }
  /** Your messages it was made for. */
  for: Turn[]
  /** Each run so far, and the turn it started when that is known. */
  runs: { at: number; open?: () => void }[]
  openMessage: (t: Turn) => void
  openAgent: (id: string) => void
  /** Asks Claude to delete it. */
  cancel: () => void
  copy: (text: string) => void
  now: number
  /** The system's scheduler has an entry that names this job (it shows here, not twice): what it is, and opening it. */
  system?: { text: string; open: () => void }
}

/**
 * A scheduled job: what it is for (its prompt, and the reason a wakeup gave), its schedule in words
 * and as cron, who set it up and who runs it when it fires, the message of yours it was made for, and
 * each run so far. Below that, your messages about it and Claude's replies, as in the main chat.
 */
export function jobLines(j: Job, info: JobInfo, ctx: ChatCtx, width: number): { lines: Line[]; anchors: Record<string, number>; owners: string[] } {
  const out: Line[] = [[]]
  const IN = 4
  const max = Math.max(20, Math.min(100, width - 6 - IN))
  const isLive = j.state === 'scheduled' || j.state === 'setting up' || j.state === 'unknown'
  const kind = j.kind === 'wakeup' ? 'Wakeup (/loop)' : j.kind === 'remote' ? 'Cloud routine' : j.recurring ? 'Recurring job' : 'One-off job'
  const head: Span[] = [pad(2), { text: `${jobMark(j)} ${kind}`, style: { bold: true, fg: C.yellow } }, { text: j.id !== j.toolId ? `  ${j.id}` : '', style: { fg: C.gray } }, { text: `  ·  ${stateLabel(j)}`, style: { bold: true, fg: j.state === 'scheduled' ? C.cyan : j.state === 'failed' ? C.red : C.gray } }]
  if (isLive) head.push({ text: '   ' }, { text: ' ✕ cancel ', style: { inverse: true, fg: C.red, bold: true }, action: info.cancel })
  out.push(head)
  const section = (title: string) => out.push([], [pad(2), { text: title, style: { bold: true } }])
  // A label, and its value wrapped under itself.
  const field = (label: string, value: Span[]) => {
    const rows = wrap(value, Math.max(10, width - IN - 13), [pad(IN + 12)])
    rows.forEach((l, i) => out.push(i ? l : [pad(IN), { text: label.padEnd(12), style: { fg: C.gray } }, ...l]))
  }

  // What it is for: the prompt it sends, and the reason.
  section('What it is for')
  const body = markdown(j.prompt || '(no prompt)', max, ctx.copy)
  const tag: Span = { text: j.kind === 'remote' ? '☁ the routine runs' : '✻ sent to Claude when it fires', style: { fg: C.claudeName, bold: true } }
  out.push(...bubble(body, Math.max(snug(body, max), cells(tag.text) + 2), IN, { fg: C.yellow }, undefined, undefined, tag, { text: '⧉ copy', style: { fg: C.gray }, action: () => info.copy(j.prompt) }))
  if (j.reason) field('reason', [{ text: j.reason }])

  // When: in words, the raw cron, how long it lasts.
  section('Schedule')
  field('when', [{ text: scheduleLine(j, info.now), style: { fg: C.cyan } }])
  if (j.cron) field('cron', [{ text: j.cron, style: { fg: C.white } }, { text: `  (${j.kind === 'wakeup' ? 'one-shot' : cronWords(j.cron, j.recurring)}${j.human ? `; Claude Code says “${j.human}”` : ''})`, style: { fg: C.faint } }])
  else if (j.delaySeconds != null) field('delay', [{ text: `${j.delaySeconds} s asked`, style: { fg: C.white } }])
  if (j.nextAt != null && isLive && !(j.kind === 'cron' && j.recurring)) field('next run', [{ text: `${clock(j.nextAt, info.now)}`, style: { fg: C.white } }, { text: j.state === 'unknown' ? '  (as the session file last showed it)' : '', style: { fg: C.faint } }])
  const lasts = j.kind === 'remote' ? 'in the cloud, apart from this session'
    : j.durable === true ? 'kept on disk: it can outlive this session'
    : j.durable === false ? 'session-only: it ends when this Claude Code session exits'
    : 'while this Claude Code session runs'
  field('lasts', [{ text: lasts }, { text: j.expiresAt ? ` · auto-expires ${clock(j.expiresAt, info.now)}` : '', style: { fg: C.gray } }])
  if (info.system) field('system', [{ text: info.system.text, style: { fg: C.gray, underline: true }, action: info.system.open }])

  // Who: set it up, runs it, for which message of yours.
  section('Who')
  const agent = info.by.agent
  field('set up by', agent
    ? [{ text: `◇ ${info.by.name}`, style: { fg: C.magenta, bold: true, underline: true }, action: () => info.openAgent(agent.id) }, { text: ` · ${agent.name}`, style: { fg: C.gray } }]
    : [{ text: j.isOutside ? 'not in this session: CronList showed it' : '✻ Claude (lead)', style: { fg: j.isOutside ? C.gray : C.claudeName, bold: !j.isOutside } }])
  field('runs it', j.kind === 'remote'
    ? [{ text: 'a cloud routine on claude.ai, not this session' }]
    : [{ text: '✻ Claude (lead)', style: { fg: C.claudeName, bold: true } }, { text: ', the main session: when it fires, its prompt comes to Claude as a turn of its own', style: { fg: C.gray } }])
  if (info.for.length)
    for (const [i, t] of info.for.entries())
      field(i ? '' : 'made for', [{ text: `↳ “${preview(t.text, Math.max(20, width - 24))}”`, style: { fg: C.gray, underline: true }, action: () => info.openMessage(t) }])
  else field('made for', [{ text: 'no message of yours in this chat', style: { fg: C.faint } }])

  // Each run, linked to the turn it started.
  section(`Runs${j.runs.length ? ` (${j.runs.length})` : ''}`)
  if (!j.runs.length) out.push([pad(IN), { text: isLive ? 'Not run yet.' : 'It never ran.', style: { fg: C.faint, italic: true } }])
  for (const r of info.runs.slice(-20).reverse())
    out.push([pad(IN), { text: '· ', style: { fg: C.faint } }, { text: clock(r.at, info.now), style: { fg: C.white, ...(r.open ? { underline: true } : {}) }, ...(r.open ? { action: r.open } : {}) }, { text: r.open ? '  ↗ its turn' : '', style: { fg: C.cyan }, ...(r.open ? { action: r.open } : {}) }])
  if (info.runs.length > 20) out.push([pad(IN), { text: `… and ${info.runs.length - 20} earlier`, style: { fg: C.faint } }])

  // How it ended, or what can't be known.
  const note = j.state === 'unknown' ? 'From the session file: it was still scheduled when the transcript ends. It may still run, or may have been deleted outside it.'
    : j.note ? `${j.state === 'expired' ? 'Expired' : j.state === 'failed' ? 'Failed' : 'Ended'}: ${j.note}.`
    : isLive ? '✕ cancel asks Claude to delete it; the app never stops a job itself.' : ''
  if (note) out.push([])
  if (note) for (const l of wrap([{ text: note, style: { fg: C.gray, italic: true } }], width - 4)) out.push([pad(2), ...l])

  // Your messages about it, with Claude's replies.
  const about = ctx.turns
  const rest = chatLines(ctx, width)
  out.push([])
  if (about.length) out.push([pad(2), { text: `── your messages about this job ${'─'.repeat(Math.max(0, width - 36))}`, style: { fg: C.faint } }])
  else out.push(...wrap([{ text: 'Write below to ask Claude about this job, or to change it. Esc goes back to the chat.', style: { fg: C.faint } }], width - 4).map(l => [pad(2), ...l]))
  const base = out.length
  const anchors: Record<string, number> = {}
  for (const [k, v] of Object.entries(rest.anchors)) anchors[k] = v + base
  const owners: string[] = []
  rest.owners.forEach((o, i) => (owners[i + base] = o))
  out.push(...rest.lines)
  return { lines: out, anchors, owners }
}

// ---- Inside an entry of the system's scheduler ------------------------------------------------

export type SystemInfo = {
  /** A call of Claude's added or changed it, this session. */
  isClaude: boolean
  /** Claude Code's own background service (`claude daemon install`). */
  isDaemon: boolean
  /** The confirm step of ✕ remove is up; a removal is under way. */
  isConfirming: boolean
  isRemoving: boolean
  remove: () => void
  confirm: () => void
  keep: () => void
  copy: (text: string) => void
  now: number
}

/**
 * A crontab line or a launch agent: the whole line (or what its plist says), its schedule in words
 * and when it runs next, who added it, and ✕ remove, which asks first. Below that, your messages
 * about it and Claude's replies, as in the main chat.
 */
export function systemLines(e: SysEntry, info: SystemInfo, ctx: ChatCtx, width: number): { lines: Line[]; anchors: Record<string, number>; owners: string[] } {
  const out: Line[] = [[]]
  const IN = 4
  const isCron = e.kind === 'cron'
  const where = isCron ? 'your crontab' : 'launchd'
  const head: Span[] = [pad(2), { text: `${entryMark(e).trim()} ${isCron ? 'Crontab entry' : 'Launch agent'}`, style: { bold: true, fg: C.yellow } }, { text: isCron ? `  line ${e.lineNo}` : `  ${e.label}`, style: { fg: C.gray } }]
  if (info.isClaude) head.push({ text: '  ·  ' , style: { fg: C.faint } }, { text: '✻ by Claude', style: { bold: true, fg: C.magenta } })
  if (!info.isDaemon && !info.isConfirming) head.push({ text: '   ' }, { text: info.isRemoving ? ' removing… ' : ' ✕ remove ', style: { inverse: true, fg: C.red, bold: true }, ...(info.isRemoving ? {} : { action: info.remove }) })
  out.push(head)
  // ✕ remove asks first: this one entry, nothing else.
  if (info.isConfirming) {
    out.push([])
    out.push([pad(2), { text: `Remove this ${isCron ? 'line from your crontab' : 'agent: stop it and move its plist to the Trash'}?`, style: { bold: true, fg: C.red } }])
    out.push([pad(2), { text: ' yes, remove ', style: { inverse: true, fg: C.red, bold: true }, action: info.confirm }, { text: '   ' }, { text: ' keep it ', style: { inverse: true, fg: C.gray, bold: true }, action: info.keep }])
  }
  const section = (title: string) => out.push([], [pad(2), { text: title, style: { bold: true } }])
  const field = (label: string, value: Span[]) => {
    const rows = wrap(value, Math.max(10, width - IN - 13), [pad(IN + 12)])
    rows.forEach((l, i) => out.push(i ? l : [pad(IN), { text: label.padEnd(12), style: { fg: C.gray } }, ...l]))
  }

  // What it is: the line as cron reads it, or the plist's program.
  section(isCron ? 'The line' : 'What it runs')
  const whole = isCron ? e.line! : e.command || '(no program)'
  for (const l of wrap([{ text: whole, style: { fg: C.white } }], Math.max(10, width - IN - 2))) out.push([pad(IN), ...l])
  out.push([pad(IN), { text: '⧉ copy', style: { fg: C.gray }, action: () => info.copy(whole) }])

  section('Schedule')
  const next = nextRun(e, info.now)
  field('when', [{ text: whenWords(e), style: { fg: C.cyan } }])
  if (next != null) field('next run', [{ text: clock(next, info.now), style: { fg: C.white } }, { text: '  (worked out here, in local time)', style: { fg: C.faint } }])
  if (isCron && e.schedule) field('cron', [{ text: e.schedule, style: { fg: C.white } }])
  if (!isCron) {
    if (e.interval) field('interval', [{ text: `StartInterval ${e.interval} s`, style: { fg: C.white } }])
    for (const [i, c] of (e.calendar ?? []).entries()) field(i ? '' : 'calendar', [{ text: Object.entries(c).map(([k, v]) => `${k} ${v}`).join(', ') || 'every minute', style: { fg: C.white } }, { text: `  (cron ${calendarCron(c)})`, style: { fg: C.faint } }])
    if (e.runAtLoad) field('at load', [{ text: 'RunAtLoad: it runs as it is loaded (at login)' }])
    if (e.keepAlive) field('keep alive', [{ text: 'KeepAlive: launchd starts it again when it stops' }])
  }
  if (isCron && e.env?.length) for (const [i, v] of e.env.entries()) field(i ? '' : 'settings', [{ text: v, style: { fg: C.white } }])
  if (isCron && e.env?.some(v => /^(CRON_TZ|TZ)\s*=/.test(v))) field('', [{ text: 'A time zone is set above it: the next run here is in this machine’s local time.', style: { fg: C.faint } }])

  if (!isCron) {
    section('State')
    field('loaded', [{ text: e.loaded ? (e.pid != null ? `yes, running (pid ${e.pid})` : 'yes') : 'no', style: { fg: e.loaded ? C.cyan : C.gray } }])
    if (e.lastExit != null) field('last exit', [{ text: String(e.lastExit), style: { fg: e.lastExit ? C.red : C.white } }])
    if (e.disabled) field('disabled', [{ text: 'Disabled in its plist' }])
    field('file', [{ text: e.file ?? '', style: { fg: C.white } }])
    if (e.bad) field('', [{ text: `Its plist couldn't be read (${e.bad}).`, style: { fg: C.red } }])
  }

  section('Who')
  field('added by', info.isDaemon
    ? [{ text: 'Claude Code itself: its background service (claude daemon install)', style: { fg: C.gray } }]
    : info.isClaude
    ? [{ text: '✻ Claude', style: { fg: C.claudeName, bold: true } }, { text: ', in this session: a call of its added or changed it', style: { fg: C.gray } }]
    : [{ text: 'not by Claude in this session: it was there already, or was changed outside', style: { fg: C.gray } }])
  field('runs it', [{ text: isCron ? 'cron, on this machine, apart from Claude Code' : 'launchd, on this Mac, apart from Claude Code' }])

  const note = info.isDaemon
    ? 'This is Claude Code’s own service, not a job: `claude daemon uninstall` removes it.'
    : isCron
    ? '✕ remove takes this one line out of your crontab and keeps the rest as it is (comments and settings too); a copy of the old crontab is saved first, in ~/.clued/removed.'
    : '✕ remove stops it (launchctl bootout) and moves its plist to the Trash; nothing is deleted.'
  out.push([])
  for (const l of wrap([{ text: note, style: { fg: C.gray, italic: true } }], width - 4)) out.push([pad(2), ...l])

  const about = ctx.turns
  const rest = chatLines(ctx, width)
  out.push([])
  if (about.length) out.push([pad(2), { text: `── your messages about this entry ${'─'.repeat(Math.max(0, width - 38))}`, style: { fg: C.faint } }])
  else out.push(...wrap([{ text: `Write below to ask Claude about this entry of ${where}, or to change it. Esc goes back to the chat.`, style: { fg: C.faint } }], width - 4).map(l => [pad(2), ...l]))
  const base = out.length
  const anchors: Record<string, number> = {}
  for (const [k, v] of Object.entries(rest.anchors)) anchors[k] = v + base
  const owners: string[] = []
  rest.owners.forEach((o, i) => (owners[i + base] = o))
  out.push(...rest.lines)
  return { lines: out, anchors, owners }
}

// ---- Inside a background command -----------------------------------------------------------

export type ShellInfo = {
  /** Who ran it: Claude itself, or the agent whose step started it. */
  by: { name: string; agent?: Agent }
  /** Your messages it was started for. */
  for: Turn[]
  /** Its output so far (none while its file isn't known yet). */
  output?: Output
  openMessage: (t: Turn) => void
  openAgent: (id: string) => void
  /** Asks Claude to stop it. */
  stop: () => void
  /** Asks Claude to run it again (one that was stopped or failed). */
  rerun?: () => void
  copy: (text: string) => void
  now: number
}

/** The output rows a view shows at most: the newest ones. */
const OUTPUT_ROWS = 400

/**
 * A background shell command: what it is, how it stands (its exit code, Claude Code's summary of its
 * end), who ran it and for which message, then the command and its output so far, read from its
 * file while it runs. Below that, your messages about it and Claude's replies, as in the main chat.
 */
export function shellLines(s: Shell, info: ShellInfo, ctx: ChatCtx, width: number): { lines: Line[]; anchors: Record<string, number>; owners: string[] } {
  const out: Line[] = [[]]
  const IN = 4
  const isRunning = s.state === 'running'
  const stateFg = isRunning ? C.cyan : s.state === 'failed' ? C.red : s.state === 'done' ? C.green : C.gray
  const head: Span[] = [pad(2), { text: '$ Background command', style: { bold: true, fg: C.cyan } }, { text: s.taskId ? `  ${s.taskId}` : '', style: { fg: C.gray } }, { text: `  ·  ${shellState(s)}`, style: { bold: true, fg: stateFg } }]
  if (isRunning) head.push({ text: '   ' }, { text: ' ✕ stop ', style: { inverse: true, fg: C.red, bold: true }, action: info.stop })
  if (canRerun(s) && info.rerun) head.push({ text: '   ' }, { text: ' ↻ run again ', style: { inverse: true, fg: C.cyan, bold: true }, action: info.rerun })
  out.push(head)
  const section = (title: string) => out.push([], [pad(2), { text: title, style: { bold: true } }])
  const field = (label: string, value: Span[]) => {
    const rows = wrap(value, Math.max(10, width - IN - 13), [pad(IN + 12)])
    rows.forEach((l, i) => out.push(i ? l : [pad(IN), { text: label.padEnd(12), style: { fg: C.gray } }, ...l]))
  }

  section('What it is')
  field('what', [{ text: shellName(s, 200) }])
  field('started', [{ text: clock(s.startedAt, info.now), style: { fg: C.white } }])
  field(isRunning ? 'running for' : 'ran for', [{ text: secs((s.endedAt ?? info.now) - s.startedAt), style: { fg: isRunning ? C.cyan : C.white } }])
  if (s.exitCode != null) field('exit code', [{ text: String(s.exitCode), style: { fg: s.exitCode ? C.red : C.green, bold: true } }])
  if (s.note) field(isRunning ? 'note' : 'ended', [{ text: s.note, style: { fg: C.gray } }])
  if (s.outputFile) field('output', [{ text: s.outputFile, style: { fg: C.gray } }, { text: '  ⧉ copy', style: { fg: C.cyan }, action: () => info.copy(s.outputFile!) }])
  const agent = info.by.agent
  field('run by', agent
    ? [{ text: `◇ ${info.by.name}`, style: { fg: C.magenta, bold: true, underline: true }, action: () => info.openAgent(agent.id) }, { text: ` · ${agent.name}`, style: { fg: C.gray } }]
    : [{ text: info.by.name, style: { fg: C.claudeName, bold: true } }])
  for (const [i, t] of info.for.entries())
    field(i ? '' : 'for', [{ text: `↳ “${preview(t.text, Math.max(20, width - 24))}”`, style: { fg: C.gray, underline: true }, action: () => info.openMessage(t) }])

  // The command and its output, as a terminal shows them: the newest rows when there are many.
  section(isRunning ? 'Output so far' : 'Output')
  const o = info.output
  const text = o && !('missing' in o) ? o.text.replace(/\s+$/, '') : ''
  const lines = text ? text.split('\n') : []
  const shown = lines.slice(-OUTPUT_ROWS)
  const cut = lines.length - shown.length
  if (cut > 0 || (o && 'isTail' in o && o.isTail)) out.push([pad(IN), { text: `… earlier output not shown${s.outputFile ? `: the whole of it is in ${s.outputFile}` : ''}`, style: { fg: C.faint, italic: true } }])
  const term = block(shellRows(s.command || shellName(s, 200), shown.join('\n'), s.state === 'failed'), width - IN, { left: [{ text: ' bash', style: { fg: C.gray, italic: true } }], right: [{ text: '⧉ copy ', style: { fg: C.cyan }, action: () => info.copy(s.command) }] })
  for (const l of term) out.push([pad(IN), ...l])
  const empty = !o ? (s.taskId ? 'Claude Code named no output file for it.' : 'Waiting for Claude Code to start it…')
    : 'missing' in o ? 'Its output file is gone: Claude Code keeps it in a temporary folder.'
    : !text ? (isRunning ? 'No output yet.' : 'It printed nothing.') : ''
  if (empty) out.push([pad(IN), { text: empty, style: { fg: C.faint, italic: true } }])
  if (isRunning) out.push([pad(IN), { text: `${ctx.spin} still running: the output follows as it comes`, style: { fg: C.cyan } }])

  // Your messages about it, with Claude's replies.
  const rest = chatLines(ctx, width)
  out.push([])
  if (ctx.turns.length) out.push([pad(2), { text: `── your messages about this command ${'─'.repeat(Math.max(0, width - 40))}`, style: { fg: C.faint } }])
  else out.push(...wrap([{ text: 'Write below to ask Claude about this command. Esc goes back to the chat.', style: { fg: C.faint } }], width - 4).map(l => [pad(2), ...l]))
  const base = out.length
  const anchors: Record<string, number> = {}
  for (const [k, v] of Object.entries(rest.anchors)) anchors[k] = v + base
  const owners: string[] = []
  rest.owners.forEach((o, i) => (owners[i + base] = o))
  out.push(...rest.lines)
  return { lines: out, anchors, owners }
}
