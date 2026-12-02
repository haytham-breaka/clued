// The usability runner's deterministic half: reading the AI user's answer, turning key names into tmux
// keys, finding clickable labels and the open view on a screen, and the metrics of a run. No model
// calls and no app here, so tests/unit/usability.test.ts covers it in CI.

import { cells } from '../../app/text.ts'

export type Action =
  | { type: 'type'; text: string }
  | { type: 'key'; key: string }
  | { type: 'click'; label?: string; nth?: number; row?: number; col?: number }
  | { type: 'hover'; label?: string; nth?: number; row?: number; col?: number }
  | { type: 'scroll'; dir: 'up' | 'down'; row?: number; col?: number }
  | { type: 'wait' }
  | { type: 'done'; answer: string }
  | { type: 'give_up'; reason: string }

export type Reply = { thought: string; confused: boolean; action: Action }

/** The first JSON object in `text` (a fenced block, or the first `{` to its matching `}`). */
export function firstJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const src = fenced ? fenced[1]! : text
  const start = src.indexOf('{')
  if (start < 0) throw new Error('no JSON object')
  let depth = 0
  let inStr = false
  for (let i = start; i < src.length; i++) {
    const c = src[i]!
    if (inStr) {
      if (c === '\\') i++
      else if (c === '"') inStr = false
    } else if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return JSON.parse(src.slice(start, i + 1))
  }
  throw new Error('unterminated JSON object')
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : undefined)

const asObject = (v: unknown): Record<string, any> | undefined => {
  if (typeof v !== 'string') return undefined
  try {
    const o = JSON.parse(v)
    return o && typeof o === 'object' && !Array.isArray(o) ? o : undefined
  } catch {
    return undefined
  }
}

/** An unnamed call's action, from the one parameter that names it (`key`, `text`, `answer`…). */
const IMPLIED: [string, string][] = [['key', 'key'], ['text', 'type'], ['answer', 'done'], ['reason', 'give_up'], ['dir', 'scroll'], ['label', 'click']]
const implied = (params: Record<string, string>) => {
  const hit = IMPLIED.find(([p]) => params[p] != null)
  return hit ? { ...params, type: hit[1] } : undefined
}

/**
 * The tool-call markup a model sometimes writes instead of the JSON asked for
 * (`<invoke name="key"><parameter name="key">Enter</parameter></invoke>`), as the objects that JSON
 * would have been: one per call, in order. The action may be the call's name, a `type` parameter, or
 * JSON in an `action` (or `type`) parameter.
 */
export function invokeObjects(text: string): Record<string, any>[] {
  const calls = text.split(/<invoke\b/).slice(1)
  const chunks = calls.length ? calls.map(c => `<invoke${c}`) : /<parameter\b/.test(text) ? [text] : []
  const out: Record<string, any>[] = []
  for (const c of chunks) {
    const params: Record<string, string> = {}
    for (const m of c.matchAll(/<parameter\s+name="([^"]+)"\s*>([\s\S]*?)<\/parameter>/g)) params[m[1]!] ??= m[2]!.trim()
    const { thought = '', confused, action: inAction, ...rest } = params
    const named = c.match(/^<invoke\s+name="([^"]*)"/)?.[1]
    // The whole reply as JSON in one parameter.
    const whole = asObject(inAction) ?? asObject(rest.type)
    if (whole?.action) {
      out.push(whole)
      continue
    }
    const action =
      asObject(inAction) ??
      asObject(rest.type) ??
      asObject(c.match(/^<invoke\s+name=(\{[\s\S]*?\})\s*>/)?.[1]) ??
      (rest.type ? rest : named ? { ...rest, type: named } : inAction ? { type: inAction } : implied(rest))
    if (action) out.push({ thought, confused: confused === 'true', action })
  }
  return out
}

/** What a reply may hold, to try in order: its first JSON object, then its tool-call markup's calls. Throws when it holds neither. */
export function replyObjects(text: string): Record<string, any>[] {
  // The JSON outside any markup (JSON inside a call's parameter is that call's), then the markup's calls.
  const calls = invokeObjects(text)
  const out: Record<string, any>[] = []
  let err: unknown
  try {
    const o = firstJson(calls.length || /<parameter\b/.test(text) ? text.replace(/<invoke\b[\s\S]*?<\/invoke>|<parameter\b[\s\S]*?<\/parameter>/g, '') : text)
    if (o && typeof o === 'object' && !Array.isArray(o)) out.push(o as Record<string, any>)
  } catch (e) {
    err = e
  }
  out.push(...calls)
  if (out.length) return out
  throw err
}

/** The action in a reply object: under `action`, or the object itself when it names a type, or a bare type. */
export function actionOf(o: Record<string, any>): Record<string, any> {
  const a = o.action ?? (o.type != null ? o : {})
  return typeof a === 'string' ? { type: a } : (a as Record<string, any>)
}

function replyOf(o: Record<string, any>): Reply {
  const a = actionOf(o)
  const type = String(a.type ?? '').toLowerCase().replace(/[\s-]/g, '_')
  const at = { ...(a.label != null ? { label: String(a.label) } : {}), ...(num(a.nth) != null ? { nth: num(a.nth) } : {}), ...(num(a.row) != null ? { row: num(a.row) } : {}), ...(num(a.col) != null ? { col: num(a.col) } : {}) }
  let action: Action
  if (type === 'type' || type === 'text') action = { type: 'type', text: String(a.text ?? '') }
  else if (type === 'key' || type === 'press') action = { type: 'key', key: String(a.key ?? '') }
  else if (type === 'click') action = { type: 'click', ...at }
  else if (type === 'hover' || type === 'move') action = { type: 'hover', ...at }
  else if (type === 'scroll') action = { type: 'scroll', dir: a.dir === 'down' ? 'down' : 'up', ...(num(a.row) != null ? { row: num(a.row) } : {}), ...(num(a.col) != null ? { col: num(a.col) } : {}) }
  else if (type === 'wait') action = { type: 'wait' }
  else if (type === 'done') action = { type: 'done', answer: String(a.answer ?? '') }
  else if (type === 'give_up' || type === 'giveup') action = { type: 'give_up', reason: String(a.reason ?? '') }
  else throw new Error(`unknown action type ${JSON.stringify(a.type)}`)
  if ((action.type === 'click' || action.type === 'hover') && action.label == null && (action.row == null || action.col == null)) throw new Error(`${action.type} needs a label or a row and col`)
  if (action.type === 'type' && !action.text) throw new Error('type needs text')
  if (action.type === 'key' && !action.key.trim()) throw new Error('key needs a key')
  if (action.type === 'done' && !action.answer) throw new Error('done needs an answer')
  return { thought: String(o.thought ?? ''), confused: o.confused === true || o.confused === 'true', action }
}

/** The first of `objects` that `read` accepts; the first one's error when none is. */
export function firstValid<T>(objects: Record<string, any>[], read: (o: Record<string, any>) => T): T {
  let first: unknown
  for (const o of objects) {
    try {
      return read(o)
    } catch (e) {
      first ??= e
    }
  }
  throw first
}

/**
 * The AI user's answer: its short note, whether it says it is unsure, and one action. Reads the JSON
 * asked for, or tool-call markup when a model writes that instead. Throws on nonsense.
 */
export function parseReply(text: string): Reply {
  return firstValid(replyObjects(text), replyOf)
}

const NAMED: Record<string, string> = {
  enter: 'Enter', return: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab', space: 'Space', backspace: 'BSpace', bspace: 'BSpace',
  delete: 'DC', del: 'DC', up: 'Up', down: 'Down', left: 'Left', right: 'Right', '↑': 'Up', '↓': 'Down', '←': 'Left', '→': 'Right',
  pageup: 'PPage', pgup: 'PPage', pagedown: 'NPage', pgdn: 'NPage', home: 'Home', end: 'End',
}

/**
 * A key as a person names it ("Ctrl+G", "Alt+↑", "Esc", "Shift+Tab", "y") as tmux's send-keys names
 * it ("C-g", "M-Up", "Escape", "BTab", "y"); undefined when it isn't a key.
 */
export function tmuxKey(name: string): string | undefined {
  const parts = name.trim().split(/\s*\+\s*|-(?=.)/).filter(Boolean)
  if (!parts.length) return undefined
  const base = parts.pop()!
  const mods = parts.map(p => p.toLowerCase())
  const key = NAMED[base.toLowerCase()] ?? (/^f([1-9]|1[0-2])$/i.test(base) ? base.toUpperCase() : [...base].length === 1 ? base : undefined)
  if (!key) return undefined
  const ctrl = mods.some(m => m === 'ctrl' || m === 'control' || m === 'c' || m === '^')
  const alt = mods.some(m => m === 'alt' || m === 'option' || m === 'opt' || m === 'meta' || m === 'm' || m === '⌥')
  const shift = mods.some(m => m === 'shift' || m === 's')
  if (mods.some(m => !['ctrl', 'control', 'c', '^', 'alt', 'option', 'opt', 'meta', 'm', '⌥', 'shift', 's'].includes(m))) return undefined
  if (shift && key === 'Tab' && !ctrl && !alt) return 'BTab'
  const one = [...key].length === 1
  let k = one && shift ? key.toUpperCase() : key
  if (!one && shift) k = `S-${k}`
  if (alt) k = `M-${k}`
  if (ctrl) k = `C-${one ? k.toLowerCase() : k}`
  return k
}

/** The column of the panel's divider on the screen's first row (0 when there is no panel). */
export function dividerOf(screen: string): number {
  const first = screen.split('\n')[0] ?? ''
  const i = first.indexOf('│')
  return i < 0 ? 0 : cells(first.slice(0, i)) + 1
}

/** The part of a row right of the divider (the chat), and left of it (the panel). */
export function split(row: string, divider: number): { panel: string; chat: string } {
  if (!divider) return { panel: '', chat: row }
  let w = 0
  let i = 0
  const chars = [...row]
  for (; i < chars.length && w < divider - 1; i++) w += cells(chars[i]!)
  return { panel: chars.slice(0, i).join(''), chat: chars.slice(i + 1).join('') }
}

/**
 * The labels the screen shows that look clickable, by their glyphs and words: links such as `↩ reply`,
 * `⛓ chain`, `← back`, `▸ show`, `✕ dismiss`. A heuristic: the app has no list of its hot spots to
 * give, and plain text (a panel row, a message) is clickable too.
 */
const LABEL = /(← back|↩ reply|⛓ chain(?: · \d+)?|☆ save|★ saved|⧉ copy(?: all)?|▸ show|▸ \d+ more lines|▴ fewer lines|✕ dismiss|✕ delete|✎ edit|➤ send now|● mark unread|mark all read|next ▸|▶ start|▶ continue|\+ queue|↻ [a-z][a-z ]+[a-z]|✕ stop|✕ cancel|↓ update|👍|👎|❓|👀|⇆ (?:unified|split)|\[image[: ][^\]]*\]|Open on GitHub \(y\)|Edit \(n\)|Preview \(Enter\)|≡ Overview|\?(?=  ⌕)|⌕)/g
export function labels(screen: string): { label: string; row: number; col: number }[] {
  const out: { label: string; row: number; col: number }[] = []
  screen.split('\n').forEach((line, r) => {
    for (const m of line.matchAll(LABEL)) out.push({ label: m[0], row: r + 1, col: cells(line.slice(0, m.index)) + 1 })
  })
  return out
}

/** Every place `text` is on the screen, 1-based, in cells, top to bottom. */
export function findAll(screen: string, text: string): { row: number; col: number }[] {
  const out: { row: number; col: number }[] = []
  if (!text) return out
  screen.split('\n').forEach((line, r) => {
    for (let i = line.indexOf(text); i >= 0; i = line.indexOf(text, i + text.length)) out.push({ row: r + 1, col: cells(line.slice(0, i)) + 1 })
  })
  return out
}

/**
 * What the chat area shows: a view (its title after `← back`), the game, a card or form over the input
 * box (search, /feedback's report, the model picker, Claude's question), or the chat.
 */
export function viewOf(screen: string): string {
  const div = dividerOf(screen)
  const rows = screen.split('\n').map(r => split(r, div).chat)
  const first = (rows[0] ?? '').trim()
  if (first.startsWith('← back')) {
    const title = first.slice('← back'.length).trim()
    if (title.startsWith('✦ Comet')) return 'game'
    return `view: ${title.split(/ {2,}| · /)[0]!.replace(/^[^\p{L}\p{N}]+/u, '').trim()}`
  }
  const all = rows.join('\n')
  if (/⚑ feedback · preview/.test(all)) return 'feedback: preview'
  if (/⚑ feedback/.test(all)) return 'feedback: form'
  if (/⌕ search your messages/.test(all)) return 'search'
  if (/Select model ·/.test(all)) return 'model picker'
  if (/❓ Claude asks/.test(all)) return 'question card'
  if (/╭ status/.test(all)) return 'status card'
  if (/Playing Comet/.test(all)) return 'game'
  return 'chat'
}

/** The screen with what changes on its own (times, counts, the spinner) made alike, to tell a no-op. */
export const normalize = (screen: string) => screen.replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏◐◓◑◒]/g, '·').replace(/\d+/g, '0')

export type Step = {
  n: number
  thought: string
  confused: boolean
  action: Action | { type: 'invalid'; raw: string; error: string }
  /** What the harness did: the cell clicked, the tmux key, or why it couldn't. */
  did: string
  viewBefore: string
  viewAfter: string
  /** The screen didn't change (times and spinners aside). */
  noop: boolean
  costUsd: number
  ms: number
}

/** Words in the AI user's note that say it is unsure. */
const UNSURE = /\b(not sure|unsure|unclear|confus|can't (?:find|see|tell)|cannot (?:find|see|tell)|don't see|do not see|no obvious|not obvious|hmm|maybe|perhaps|guess|try(?:ing)? (?:again|another|something)|didn't work|did not work|nothing happened|still (?:no|not)|seems? (?:like )?nothing)\b/i

export type Metrics = {
  steps: number
  /** Actions that didn't move toward the goal: no-ops, invalid ones, Esc presses, wrong views opened. */
  wrongTurns: number
  noops: number
  invalid: number
  /** Every Esc pressed, and those that were wrong turns. */
  escapes: number
  wrongEscapes: number
  /** Views opened that the task doesn't need, by name. */
  wrongViews: string[]
  /** Steps where the AI user said it was unsure (its flag, or its words). */
  hesitations: number
  views: string[]
}

/** A run's metrics from its steps; `needed`: the views the task needs (a regex on viewOf()). */
export function metrics(steps: Step[], needed: RegExp): Metrics {
  const views: string[] = []
  const wrongViews: string[] = []
  for (const s of steps) {
    if (s.viewAfter !== s.viewBefore) {
      views.push(s.viewAfter)
      if (s.viewAfter !== 'chat' && !needed.test(s.viewAfter)) wrongViews.push(s.viewAfter)
    }
  }
  const acting = steps.filter(s => s.action.type !== 'done' && s.action.type !== 'give_up')
  const noops = acting.filter(s => s.noop && s.action.type !== 'wait' && s.action.type !== 'invalid').length
  const invalid = steps.filter(s => s.action.type === 'invalid').length
  const esc = steps.filter(s => s.action.type === 'key' && /^(esc|escape)$/i.test(s.action.key.trim()))
  // Esc out of a view the task needs is the way back; Esc in the chat (it cancels a reply, dismisses a
  // question or interrupts Claude) or out of a view opened by mistake is not progress. A no-op Esc is
  // counted once, as a no-op.
  const wrongEsc = esc.filter(s => !s.noop && (s.viewBefore === 'chat' || !needed.test(s.viewBefore))).length
  return {
    steps: steps.length,
    wrongTurns: noops + invalid + wrongEsc + wrongViews.length,
    noops,
    invalid,
    escapes: esc.length,
    wrongEscapes: wrongEsc,
    wrongViews,
    hesitations: steps.filter(s => s.confused || UNSURE.test(s.thought)).length,
    views,
  }
}

/** The screen as the AI user gets it: numbered rows, a column ruler, and the labels found on it. */
export function showScreen(screen: string, pointer?: { row: number; col: number }): string {
  const rows = screen.split('\n')
  const width = Math.max(...rows.map(r => cells(r)), 10)
  const ruler = Array.from({ length: Math.ceil(width / 10) }, (_, i) => String(i * 10 + 1).padEnd(10)).join('')
  const lines = rows.map((r, i) => `${String(i + 1).padStart(2)}|${r}`)
  const found = labels(screen).map(l => `${l.label} @${l.row},${l.col}`).join('; ')
  return [`col${ruler}`, ...lines, '', `Clickable-looking labels (row,col): ${found || 'none found'}`, pointer ? `Mouse pointer at ${pointer.row},${pointer.col}.` : 'Mouse pointer: not over the window yet.'].join('\n')
}
