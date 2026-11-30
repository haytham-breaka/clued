// The deterministic half of eval/visibility.ts: arm A replayed through the app's own code and drawn
// as the app draws it, arm B drawn as Claude Code's terminal, the ground truth's rules, and the scores.
// No model calls and no files written here (tests/unit/visibility.test.ts covers it).

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Claude } from '../app/claude.ts'
import type { ClaudeEvent } from '../app/claude.ts'
import { chatLines, stepLabel } from '../app/chat.ts'
import { assignParts, hasMarks, inbox, partId, preview, stripMarks } from '../app/inbox.ts'
import type { Inbox, MessageState } from '../app/inbox.ts'
import { PANEL_WIDE, panelLines } from '../app/panel.ts'
import { newTurn } from '../app/session.ts'
import type { Kept, Turn } from '../app/session.ts'
import { cells, clip, fitHint } from '../app/text.ts'
import type { Hint, Line } from '../app/text.ts'
import { QUIET_MS } from '../app/tasks.ts'
import type { Pulse } from '../app/tasks.ts'
import { emptyBoard, raiseTopic, settleTurn, stripTag, tagIds } from '../hooks/model.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
// ---- Inputs -------------------------------------------------------------------------

export type Expect = { name: string; re: string; about?: string }
export type Message = { id: string; send: string; text: string; about?: string; quote?: { who: 'me' | 'claude'; of: string }; expect: Expect[] }
export type Scenario = { id: string; set: string; about: string; messages: Message[] }
export type Sent = { id: string; t: number; text: string; shown: string; topicId?: string; quoted?: string; midTurn: boolean }
export type SavedRun = {
  scenario: string; set: string; arm: 'A' | 'B'; rep: number; startedAt: string
  sent: Sent[]; texts: { t: number; text: string; sub: boolean }[]; results: { t: number; text: string }[]
  /** The app asking again for replies that never arrived (arm A). */
  retries?: { t: number; ids: string[]; text: string }[]
  score: { messages: { id: string; addressedFinal: boolean; addressedAny: boolean; reacted?: string; checksOk?: boolean }[] }
  judge?: { verdict?: { messages?: { id: string; answered: number; correct: boolean; clear: number }[] } }
}

export function loadScenarios(): Scenario[] {
  const read = (f: string, set: string) => (JSON.parse(readFileSync(join(HERE, f), 'utf8')).scenarios as Scenario[]).map(s => ({ ...s, set }))
  return [...read('scenarios-hard.json', 'hard'), ...read('scenarios.json', 'baseline')]
}

export type Ev = { t: number; e: any }
export function readRaw(dir: string, run: SavedRun): Ev[] {
  const f = join(dir, `${run.scenario}-${run.arm}-r${run.rep}.jsonl`)
  return readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => {
    const { t, ...e } = JSON.parse(l)
    return { t: Number(t), e }
  })
}

// ---- Arm A: the app's own logic, driven as app/main.ts drives it --------------------------

/**
 * What the app holds at a moment: its turns, what it keeps, whether Claude is working, the reply parts
 * counted read, and when Claude last did anything (the panel's "last step … ago").
 */
export type AppState = { turns: Turn[]; kept: Kept; isWorking: boolean; read: Set<string>; leadAt: number }

export const newState = (): AppState => ({ turns: [], kept: { board: emptyBoard(), reactions: {}, links: {} }, isWorking: false, read: new Set(), leadAt: 0 })

/**
 * app/main.ts waiting(): sent, not taken in yet. The app runs Claude Code with --replay-user-messages, so
 * it knows when Claude Code takes a message in; the recordings have no echoes, so the replay takes one in
 * when eval/run.ts's ask-again does: at once when Claude is idle, at Claude's next main-thread tool result
 * when it works, and after a result the first one waiting (it starts the next turn).
 */
const waiting = (t: Turn) => !!t.delivery && !t.reaction
const openTurn = (S: AppState) => S.turns.findLast(t => !t.isDone && !waiting(t))

/** app/main.ts handOver(): the earlier open turns stop here and the rest of the work goes on under `turn`. */
function handOver(S: AppState, turn: Turn, now: number) {
  for (const t of S.turns.filter(x => !x.isDone && x !== turn && !waiting(x))) {
    turn.pending = [t.pending, turn.pending].filter(Boolean).join('\n\n')
    t.pending = ''
    turn.live = t.live + turn.live
    t.live = ''
    t.isDone = true
    t.continued = true
    t.durationMs = now - t.at
  }
}

/** app/main.ts onEvent()'s 'received': Claude Code took the message in. */
export function receive(S: AppState, turn: Turn, now: number) {
  delete turn.delivery
  delete turn.queued
  if (!turn.isDone) {
    handOver(S, turn, now)
    S.isWorking = true
  }
}

/** The messages Claude Code hasn't taken in, oldest first. */
const unread = (S: AppState) => S.turns.filter(t => !t.isDone && waiting(t))

/** The end of app/main.ts submit(): the turn goes out (Claude Code takes it in at once when Claude is idle). */
function push(S: AppState, turn: Turn, now: number) {
  const isBusy = S.turns.some(x => !x.isDone)
  if (isBusy) turn.queued = true
  turn.delivery = 'sent'
  S.turns.push(turn)
  S.isWorking = true
  if (!isBusy || turn.reaction) receive(S, turn, now)
}

/** app/main.ts askForLost()'s message: submit() with a reaction turn that names the lost replies. */
export function submitRetry(S: AppState, text: string, now: number, ids: string[]) {
  const turn = newTurn(text, now)
  turn.reaction = '↻'
  turn.retry = ids
  push(S, turn, now)
  return turn
}

/** app/main.ts submit(), for a message without request or agent view; `quote` is what the user replied to. */
export function submit(S: AppState, text: string, now: number, quote?: { who: 'me' | 'claude'; text: string; key?: string; topics?: string[] }) {
  const turn = newTurn(text, now)
  const quoted = quote?.topics ?? []
  const asked = S.kept.board.topics.filter(t => t.status === 'me')
  const answered = new Set(quoted.length ? quoted : asked.length === 1 && !/\?\s*$/.test(text) ? [asked[0]!.id] : [])
  const guess = !quoted.length ? { answerGuessed: true as const } : {}
  S.kept.board = { ...S.kept.board, topics: S.kept.board.topics.map(t => (t.status === 'me' && answered.has(t.id) ? { ...t, status: 'claude' as const, updatedAt: now, ...guess } : t)) }
  const raised = raiseTopic(S.kept.board, { text, key: turn.key, replyTo: null }, now)
  turn.topicId = raised.topicId
  S.kept.board = raised.board
  if (quote?.key) S.kept.links[turn.key] = { key: quote.key, who: quote.who, text: preview(quote.text, 60) }
  push(S, turn, now)
  return turn
}

/** app/main.ts autoLink(): a message the tag says refers to an earlier one is linked to it. */
function autoLink(S: AppState, json: string) {
  let entries: { id?: unknown; about?: unknown; same_as?: unknown }[] = []
  try {
    entries = ((JSON.parse(json) as { topics?: unknown }).topics ?? []) as typeof entries
  } catch {
    return
  }
  if (!Array.isArray(entries)) return
  for (const e of entries) {
    const target = typeof e.about === 'string' ? e.about : typeof e.same_as === 'string' ? e.same_as : ''
    if (typeof e.id !== 'string' || !target || target === e.id) continue
    const at = S.turns.findLastIndex(t => t.topicId === e.id && !t.reaction)
    if (at < 0) continue
    const turn = S.turns[at]!
    if (S.kept.links[turn.key]) continue
    const topic = S.kept.board.topics.find(t => t.id === target)
    const earlier = S.turns.slice(0, at).findLast(t => !t.reaction && !t.followUp && (t.topicId === target || topic?.messageKeys.includes(t.key)))
    if (earlier) S.kept.links[turn.key] = { key: earlier.key, who: 'me', text: preview(earlier.text, 60), anchor: `me:${earlier.key}`, auto: true }
  }
}

/** app/main.ts finishTurn(). */
export function finishTurn(S: AppState, resultText: string, isError: boolean, durationMs: number, now: number) {
  // A message Claude Code hasn't taken in stays open: it runs next, as a turn of its own.
  const open = S.turns.filter(t => !t.isDone && !waiting(t))
  const last = open.at(-1)
  // app/main.ts: a turn that ends on a part already shown has it as its answer.
  const tail = S.turns.findLast(x => x.tail != null)
  let shown = false
  if (tail && !last?.pending && (!resultText.trim() || stripTag(resultText).trim() === stripTag(tail.tail!).trim())) {
    if (tail === last) {
      last.early = last.early!.slice(0, -1)
      last.pending = tail.tail!
    } else shown = true
    delete tail.tail
  } else keepTail(S)
  const raw = last?.pending || resultText
  for (const t of open) {
    t.isDone = true
    t.live = ''
    t.durationMs = now - t.at
  }
  if (last && raw && !shown) {
    last.answer = stripTag(raw)
    last.tagged = tagIds(raw)
    last.pending = ''
    if (isError) last.error = raw.slice(0, 200)
  }
  if (last) last.durationMs = durationMs || last.durationMs
  S.isWorking = S.turns.some(t => !t.isDone)
  if (!raw) return
  S.kept.board = settleTurn(S.kept.board, raw, now, { flat: true }).board
  assignParts(S.turns, S.kept.board)
  // A new update on the same messages as the updates just before it: the earlier ones count as read.
  const newest = S.turns.at(-1)
  if (newest?.followUp && newest.parts?.length) {
    const about = (t: Turn) => [...new Set((t.parts ?? []).flatMap(p => p.to))].sort().join(',')
    for (let i = S.turns.length - 2; i >= 0; i--) {
      const t = S.turns[i]!
      if (t.followUp && !t.parts?.length && !t.steps.length) continue
      if (!t.followUp || !t.parts?.length || about(t) !== about(newest)) break
      t.parts.forEach((_, k) => S.read.add(partId(t, k)))
    }
  }
  // Claude's reaction and links, from its tags (a text with several parts has one each).
  for (const m of raw.matchAll(/<(?:clued|threadline)>\s*(\{[\s\S]*?\})\s*<\/(?:clued|threadline)>/g)) {
    try {
      const react = (JSON.parse(m[1]!) as { react?: unknown }).react
      const mine = S.turns.findLast(x => !x.reaction && !x.followUp)
      if (typeof react === 'string' && ['👀', '👍', '✅', '🎉'].includes(react) && mine && !S.kept.reactions[mine.key]?.some(r => r.by === 'claude'))
        S.kept.reactions[mine.key] = [...(S.kept.reactions[mine.key] ?? []), { emoji: react, by: 'claude' }]
    } catch {}
    autoLink(S, m[1]!)
  }
}

/** app/main.ts onEvent(), for what these sessions hold (no agents, background commands or text deltas in them). */
const TAG = /<(?:clued|threadline)>[\s\S]*?<\/(?:clued|threadline)>/
/** app/main.ts earlyPart(): a reply written early, shown now (`tail`: nothing after it yet). */
function earlyPart(S: AppState, t: Turn, now: number, tail: boolean) {
  if (TAG.test(t.pending)) {
    const was = S.kept.board.turnTopics
    S.kept.board = { ...settleTurn({ ...S.kept.board, turnTopics: [] }, t.pending, now, { flat: true, partial: true }).board, turnTopics: was }
  }
  t.early = [...(t.early ?? []), stripTag(t.pending)]
  if (tail) t.tail = t.pending
  t.pending = ''
  assignParts(S.turns, S.kept.board)
}
const keepTail = (S: AppState) => {
  const t = S.turns.findLast(x => x.tail != null)
  if (t) delete t.tail
}

export function onEvent(S: AppState, ev: ClaudeEvent, now: number) {
  if (ev.kind !== 'usage' && ev.kind !== 'output-tokens') S.leadAt = now
  let t = openTurn(S)
  if (!t && (ev.kind === 'text' || ev.kind === 'tool')) {
    // Claude writing with no message open: a follow-up turn on the latest message.
    t = newTurn('', now)
    t.key = `follow-${now.toString(36)}`
    t.followUp = S.turns.filter(x => !x.reaction && !x.followUp).slice(-1).map(x => x.key)
    S.turns.push(t)
    S.isWorking = true
  }
  switch (ev.kind) {
    case 'text':
      if (t) {
        keepTail(S)
        t.pending = t.pending ? `${t.pending}\n\n${ev.text}` : ev.text
        for (const x of S.turns) if (!x.isDone) x.live = ''
        if (hasMarks(t.pending) && TAG.test(t.pending)) earlyPart(S, t, now, true)
      }
      return
    case 'tool':
      if (!t) return
      keepTail(S)
      if (hasMarks(t.pending)) earlyPart(S, t, now, false)
      t.steps.push({ tool: ev.tool, at: now, ...(t.pending ? { said: stripMarks(stripTag(t.pending)) } : {}) })
      t.pending = ''
      t.live = ''
      return
    case 'tool-result':
      for (const turn of S.turns) for (const s of turn.steps) if (s.tool.id === ev.id) { s.result = ev.text; s.isError = ev.isError }
      return
    case 'result':
      finishTurn(S, ev.text, ev.isError, ev.durationMs, now)
      return
  }
}

/** The stream parsed by app/claude.ts's own dispatch (no process: it only emits events). */
export function parser(emit: (ev: ClaudeEvent) => void): (e: any) => void {
  const c = Object.create(Claude.prototype) as { onEvent: (ev: ClaudeEvent) => void; write: (o: unknown) => void; dispatch: (e: any) => void; answers: Map<string, unknown> }
  c.onEvent = emit
  c.write = () => {}
  // The answers to the control requests it sent (none here): a recorded control_response finds no one waiting.
  c.answers = new Map()
  return e => c.dispatch(e)
}

export const lineText = (l: Line) => l.map(s => s.text).join('').replace(/\s+$/, '')
export const noop = () => {}

/**
 * One screen of clued at 120 × 40, laid out as app/main.ts paint() does: the panel (PANEL_WIDE columns
 * at 120 columns and wider) and its divider on the left; on the right the end of the chat, the input
 * box and the status line.
 */
export const SCREEN = { cols: 120, rows: 40, panel: PANEL_WIDE }
/** app/main.ts: the chat's columns (cw − 2), and the box's (cw − 1), cw being the columns right of the divider. */
const RIGHT = SCREEN.cols - SCREEN.panel - 1
const CHAT_W = RIGHT - 2
const BOX_W = RIGHT - 1

/** app/main.ts leadPulse(): the tool Claude waits on, else the time since it last did anything. */
function leadPulse(S: AppState, now: number): Pulse {
  const t = openTurn(S)
  const since = Math.max(S.leadAt, t?.at ?? 0)
  const s = t?.steps.at(-1)
  if (s && s.result == null) return { kind: 'tool', tool: s.tool.name, since: s.at ?? since }
  return { kind: now - since >= QUIET_MS ? 'quiet' : 'step', since }
}

/** app/main.ts bottomLines(), with the box empty: its border and the placeholder it shows. */
export function boxLines(S: AppState, box: Inbox): string[] {
  const inner = BOX_W - 4
  const h = (lead: string, more: string, ...tips: [string, number][]): Hint => ({ lead: [{ text: lead, keep: 9 }, ...(more ? [{ text: more, keep: 2 }] : [])], tips: tips.map(([text, keep]) => ({ text, keep })) })
  const asked = S.kept.board.topics.filter(t => t.status === 'me')
  const open = asked.length === 1 && box.waiting.length === 1 ? preview(box.waiting[0]!.question, 200) : ''
  const placeholder = fitHint(
    S.isWorking ? { ...h('Claude is working…', ' you can still send messages', ['Esc interrupts', 8], ['Ctrl+G to play', 7]), gap: ' ' }
    : open ? { lead: [{ text: `Answer Claude: “${clip(open, 40)}”`, keep: 9 }, { text: ', or write something new', keep: 4 }], tips: [{ text: '/ commands', keep: 2 }] }
    : h('Message Claude', '', ['/ commands', 5], ['Alt+Enter new line', 3], ['Esc cancels a reply', 4]),
    inner,
  )
  return [`╭${'─'.repeat(BOX_W - 2)}╮`, `│ ${placeholder}${' '.repeat(Math.max(0, inner - cells(placeholder)))} │`, `╰${'─'.repeat(BOX_W - 2)}╯`]
}

/** app/main.ts paint()'s status rows when no status command is set: the model, the session. */
export const STATUS = [' Sonnet  new session', '']

export function screenA(S: AppState, box: Inbox, now: number): { panel: string[]; panelAll: string[]; chat: string[]; bottom: string[] } {
  // The panel reads the clock itself (its times: "last step 4s ago", "14:05"): it reads the moment's.
  const clock = Date.now
  Date.now = () => now
  try {
    return drawA(S, box, now)
  } finally {
    Date.now = clock
  }
}

function drawA(S: AppState, box: Inbox, now: number): { panel: string[]; panelAll: string[]; chat: string[]; bottom: string[] } {
  const messages = box.messages
  const topicTitle = (id: string) => S.kept.board.topics.find(t => t.id === id)?.title
  const panel = panelLines({
    isResultsOnly: false, isWorking: S.isWorking, spin: '⠋', isFolded: false, hscroll: 0, results: noop, fold: noop, side: noop, box,
    saved: [], openSaved: noop, unsave: noop, image: () => () => undefined,
    openPart: noop, answer: noop, dismiss: noop, openMessage: noop, openWork: noop, picked: '', query: null, search: noop, isLegend: false,
    legend: noop, next: noop, readParts: noop, unreadParts: noop, readList: [], isReadTab: false, readTab: noop, work: 'folded',
    setWork: noop, agents: [],
    main: S.isWorking ? { for: S.turns.filter(x => !x.isDone && !x.reaction && !waiting(x)).flatMap(x => x.followUp ?? [x.key]), last: (() => { const s = openTurn(S)?.steps.at(-1); return s ? stepLabel(s, '/tmp/project').text : 'thinking' })(), pulse: leadPulse(S, now) } : undefined,
    turnOf: key => S.turns.findLast(x => x.key === key), openAgent: noop, agentView: '', continueAgent: noop, jumpTo: noop, openRequest: noop,
    requestView: '', jobs: [], openJob: noop, jobView: '', shells: [], openShell: noop, rerunShell: noop,
    scroll: {}, height: SCREEN.rows, topicTitle, startRequest: noop,
  }, SCREEN.panel)
  const lost = new Set(messages.filter(m => m.state === 'lost').map(m => m.turn))
  const replyBy = new Map(messages.filter(m => m.replyId).map(m => [m.turn, m.replyId!]))
  const chat = chatLines({
    turns: S.turns, kept: S.kept, isResultsOnly: false, isCommand: () => false, picked: '', cwd: '/tmp/project', now, spin: '⠋', toggle: noop, reply: noop,
    answer: noop, replying: new Set(), react: noop, jump: noop, save: noop, copy: noop, image: () => () => undefined, hover: '', unread: new Set(box.unread.map(p => p.id)),
    waiting: new Set(box.waiting.map(p => p.id)),
    messageOf: (id, answering) => {
      const before = S.turns.slice(0, S.turns.indexOf(answering) + 1)
      const own = before.findLast(t => t.topicId === id) ?? S.turns.find(t => t.topicId === id)
      if (own) return own
      const keys = new Set(S.kept.board.topics.find(t => t.id === id)?.messageKeys ?? [])
      return before.findLast(t => keys.has(t.key)) ?? S.turns.find(t => keys.has(t.key))
    },
    replyOf: t => replyBy.get(t), isLost: t => lost.has(t), chainOf: () => 0, openChain: noop, askAgain: noop, work: 'folded',
    poke: noop, isWorking: S.isWorking, agentName: () => undefined, openAgent: noop, continueAgent: noop, openMessage: noop, setRead: noop, dismiss: noop,
    // The app passes unsend once Claude Code echoes messages, as it does with --replay-user-messages.
    unsend: noop, heldBelow: false, firedBy: () => undefined,
  }, CHAT_W).lines
  // The panel's rows that fit (its head pinned, the rest scrolled to the top).
  const all = panel.lines.map(lineText)
  return { panel: all.slice(0, SCREEN.rows), panelAll: all, chat: chat.map(lineText), bottom: [...boxLines(S, box), ...STATUS] }
}

/** What the panel says about one message at a moment. */
export type PanelView = { id: string; state: MessageState; stale: boolean; replyText?: string; reacted: boolean }

/** A frame: what each arm shows at a moment. */
export type Frame = { t: number; label: string; sentIds: string[]; panel?: PanelView[]; screen: string; screenChars: number; fullChars: number; full?: string }

/** The moments to look at: just before each message after the first (what is open when you add one), and the end. */
export function moments(run: SavedRun): { t: number; label: string; sentIds: string[] }[] {
  const out = run.sent.slice(1).map((s, i) => ({ t: s.t, label: `before ${s.id}`, sentIds: run.sent.slice(0, i + 1).map(x => x.id) }))
  out.push({ t: Infinity, label: 'end', sentIds: run.sent.map(x => x.id) })
  return out
}

export const plainText = (s: string) => stripMarks(stripTag(s)).replace(/\s*\((T\d+(\.\d+)?(,\s*)?)+\)/g, '').replace(/\bT\d+(\.\d+)?\b:?\s*/g, '')

export function replayA(run: SavedRun, events: Ev[]): Frame[] {
  const S = newState()
  // Clock times as the app had them: the run's start plus each event's offset (the panel shows "2m ago").
  const base = Date.parse(run.startedAt)
  let now = base
  const parse = parser(ev => onEvent(S, ev, now))
  // Claude Code takes in what was sent while Claude worked with its next main-thread tool result (as
  // eval/run.ts reads it); after a result, the first message waiting starts the next turn.
  const feed = (e: any) => {
    if (e.type === 'user' && !e.parent_tool_use_id) for (const t of unread(S)) receive(S, t, now)
    parse(e)
    if (e.type === 'result') {
      const next = unread(S)[0]
      if (next) receive(S, next, now)
    }
  }
  const frames: Frame[] = []
  const snap = (m: { t: number; label: string; sentIds: string[] }) => {
    const at = Number.isFinite(m.t) ? base + m.t : now
    const reacted = new Set(Object.entries(S.kept.reactions).filter(([, l]) => l.some(r => r.by === 'claude')).map(([k]) => k))
    const box = inbox(S.turns, S.kept.board, S.read, { isWorking: S.isWorking, busy: new Set(), now: at, reacted })
    const parts = S.turns.flatMap(t => (t.parts ?? []).map((p, i) => ({ id: p.id ?? `${t.key}:${i}`, text: p.text })))
    const panel: PanelView[] = []
    for (const s of run.sent.filter(x => m.sentIds.includes(x.id))) {
      const ref = box.messages.find(x => x.topicId === s.topicId)
      if (!ref) throw new Error(`${run.scenario} ${run.arm} r${run.rep}: no panel row for ${s.id} (${s.topicId})`)
      const replyText = ref.replyId ? parts.find(p => p.id === ref.replyId)?.text : undefined
      panel.push({ id: s.id, state: ref.state, stale: !!ref.stale, ...(replyText ? { replyText } : {}), reacted: reacted.has(ref.turn.key) })
    }
    const { panel: p, panelAll, chat, bottom } = screenA(S, box, at)
    // Right of the divider, bottom up: the status line and the box, the end of the chat above them.
    const chatRows = SCREEN.rows - bottom.length
    const tail = chat.slice(-chatRows)
    const right = [...Array<string>(chatRows - tail.length).fill(''), ...tail, ...bottom]
    const rows = Array.from({ length: SCREEN.rows }, (_, i) => `${(p[i] ?? '').padEnd(SCREEN.panel)}│ ${right[i] ?? ''}`.trimEnd())
    const screen = rows.join('\n')
    const full = `${panelAll.join('\n')}\n\n${chat.join('\n')}`
    frames.push({ ...m, t: at - base, panel, screen, screenChars: screen.length, fullChars: full.length, ...(m.label === 'end' ? { full } : {}) })
  }
  const sends = [...run.sent]
  const todo = moments(run)
  const quoteOf = (s: Sent) => {
    const msg = sends.find(x => x.id === s.id)
    if (!s.quoted || !msg) return undefined
    const mine = run.sent.find(x => x.text === s.quoted)
    if (mine) return { who: 'me' as const, text: s.quoted, key: S.turns.find(t => t.topicId === mine.topicId)?.key }
    const q = stripTag(s.quoted).trim()
    for (const t of S.turns) for (const p of t.parts ?? []) if (stripTag(p.text).trim() === q) return { who: 'claude' as const, text: s.quoted, key: t.key, topics: p.to }
    return { who: 'claude' as const, text: s.quoted }
  }
  let ei = 0
  // Your messages and the app's own asks for lost replies, in the order they went out.
  const outgoing = [...sends.map(s => ({ t: s.t, s })), ...(run.retries ?? []).map(r => ({ t: r.t, r }))].sort((a, b) => a.t - b.t)
  for (const o of outgoing) {
    // An ask goes out on the result that settled the lost replies: that result is fed first.
    while (ei < events.length && (events[ei]!.t < o.t || ('r' in o && events[ei]!.t === o.t))) {
      now = base + events[ei]!.t
      feed(events[ei++]!.e)
    }
    if ('r' in o) {
      now = base + o.t
      submitRetry(S, o.r!.text, now, o.r!.ids)
      continue
    }
    const s = o.s!
    while (todo.length && todo[0]!.t <= s.t) snap(todo.shift()!)
    now = base + s.t
    const turn = submit(S, s.text, now, quoteOf(s))
    if (s.topicId && turn.topicId !== s.topicId) throw new Error(`${run.scenario} A r${run.rep}: replay gave ${s.id} ${turn.topicId}, the run gave ${s.topicId}`)
  }
  while (ei < events.length) {
    now = base + events[ei]!.t
    feed(events[ei++]!.e)
  }
  for (const m of todo) snap(m)
  return frames
}

// ---- Arm B: Claude Code's terminal, drawn from the same stream ---------------------------

export function wrapText(text: string, width: number, first: string, rest: string): string[] {
  const out: string[] = []
  text.split('\n').forEach((para, pi) => {
    let line = ''
    const words = para.split(/(\s+)/)
    const lead = () => (out.length === 0 && pi === 0 ? first : rest)
    for (const w of words) {
      if ((lead() + line + w).length > width && line.trim()) {
        out.push(lead() + line.trimEnd())
        line = w.trimStart()
      } else line += w
    }
    out.push(lead() + line.trimEnd())
  })
  return out
}

export function toolLine(name: string, input: Record<string, unknown>): string {
  const arg = String(input.command ?? input.file_path ?? input.pattern ?? (Array.isArray(input.questions) ? (input.questions as { question?: string }[])[0]?.question : '') ?? '')
  const one = arg.replace(/\/tmp\/tl-eval-[^/\s]+\/?/g, '').replace(/\s+/g, ' ').trim()
  return `⏺ ${name}(${one.length > 90 ? `${one.slice(0, 89)}…` : one})`
}

/** Claude Code's chat: "> " your prompts, "⏺" Claude's text and one line per tool with the first line of its result. */
export function cliLines(run: SavedRun, events: Ev[], until: number, width: number): string[] {
  const items: { t: number; lines: string[] }[] = []
  for (const s of run.sent.filter(x => x.t < until)) items.push({ t: s.t, lines: ['', ...wrapText(s.shown, width, '> ', '  ')] })
  const results = new Map<string, string>()
  for (const { t, e } of events) {
    if (t >= until || e.parent_tool_use_id) continue
    if (e.type === 'user')
      for (const b of e.message?.content ?? [])
        if (b.type === 'tool_result') {
          const text = typeof b.content === 'string' ? b.content : (b.content ?? []).map((x: any) => x.text ?? '').join('\n')
          results.set(b.tool_use_id, text)
        }
  }
  for (const { t, e } of events) {
    if (t >= until || e.type !== 'assistant' || e.parent_tool_use_id) continue
    for (const b of e.message?.content ?? []) {
      if (b.type === 'text' && b.text?.trim()) items.push({ t, lines: ['', ...wrapText(b.text.trim(), width, '⏺ ', '  ')] })
      else if (b.type === 'tool_use') {
        const r = results.get(b.id)
        const first = r ? r.split('\n').find(x => x.trim()) ?? '' : ''
        const more = r ? r.split('\n').length - 1 : 0
        items.push({ t, lines: ['', toolLine(b.name, b.input ?? {}), ...(r !== undefined ? [`  ⎿  ${preview(first.replace(/\/tmp\/tl-eval-[^/\s]+\/?/g, ''), width - 20)}${more > 0 ? ` … +${more} lines` : ''}`] : [])] })
      }
    }
  }
  return items.sort((a, b) => a.t - b.t).flatMap(x => x.lines)
}

export function framesB(run: SavedRun, events: Ev[]): Frame[] {
  const end = (events.at(-1)?.t ?? 0) + 1
  return moments(run).map(m => {
    const until = Number.isFinite(m.t) ? m.t : end
    const all = cliLines(run, events, until, SCREEN.cols - 2)
    const screen = all.slice(-(SCREEN.rows - 3)).join('\n')
    const full = all.join('\n')
    return { ...m, t: until, screen, screenChars: screen.length, fullChars: full.length, ...(m.label === 'end' ? { full } : {}) }
  })
}


// ---- Ground truth ------------------------------------------------------------------------

/** Claude's visible text, in order: `reply` is a final answer (no tool after it in its turn) or a marked part. */
export type Block = { id: string; t: number; plain: string; reply: boolean; react?: string; turn: string[] }

export function blocksOf(run: SavedRun, events: Ev[]): { blocks: Block[]; tools: { t: number; line: string }[] } {
  type Item = { t: number; kind: 'text' | 'tool' | 'result'; text?: string }
  const items: Item[] = []
  const tools: { t: number; line: string }[] = []
  for (const { t, e } of events) {
    if (e.parent_tool_use_id) continue
    if (e.type === 'assistant')
      for (const b of e.message?.content ?? []) {
        if (b.type === 'text' && b.text) items.push({ t, kind: 'text', text: b.text })
        else if (b.type === 'tool_use') {
          items.push({ t, kind: 'tool' })
          tools.push({ t, line: toolLine(b.name, b.input ?? {}).replace(/^⏺ /, '') })
        }
      }
    else if (e.type === 'result') items.push({ t, kind: 'result', text: typeof e.result === 'string' ? e.result : '' })
  }
  const blocks: Block[] = []
  let prevResult = -1
  items.forEach((it, i) => {
    if (it.kind === 'result') {
      prevResult = it.t
      return
    }
    if (it.kind !== 'text') return
    const rest = items.slice(i + 1)
    const end = rest.findIndex(x => x.kind === 'result')
    const isFinal = !rest.slice(0, end < 0 ? rest.length : end).some(x => x.kind === 'tool')
    const resultT = end < 0 ? Infinity : rest[end]!.t
    const plain = plainText(it.text!).trim()
    let react: string | undefined
    if (!plain) {
      try {
        react = JSON.parse(it.text!.match(/<(?:clued|threadline)>\s*(\{[\s\S]*\})\s*<\/(?:clued|threadline)>/)?.[1] ?? '{}').react
      } catch {}
      if (typeof react !== 'string') return
    }
    const turn = run.sent.filter(s => s.t > prevResult && s.t <= resultT).map(s => s.id)
    blocks.push({ id: `C${blocks.length + 1}`, t: it.t, plain, reply: isFinal || hasMarks(it.text!), ...(react ? { react } : {}), turn })
  })
  return { blocks, tools }
}

/** Per message: when it was answered (and by which block), when Claude asked the user about it, when the user answered that. */
export type Truth = { id: string; answeredIn?: string; answeredAt?: number; asksIn?: string; asksAt?: number; resolvedBy?: string; resolvedAt?: number; source: 'rules' | 'judge' }
export type State = 'done' | 'waiting' | 'working'

export function stateAt(tr: Truth, t: number): State {
  if (tr.asksAt != null && t > tr.asksAt && (tr.resolvedAt == null || t <= tr.resolvedAt)) return 'waiting'
  if (tr.answeredAt != null && t > tr.answeredAt) return 'done'
  return 'working'
}

export const factsOf = (m: Message) => m.expect.filter(e => e.re !== '\\?')
/** Every fact is in the text. Markdown marks and underscores are ignored on both sides: the panel's previews drop them ("discountprice"). */
export const hits = (m: Message, text: string) => {
  const bare = text.replace(/[*_`~]+/g, '')
  return factsOf(m).length > 0 && factsOf(m).every(e => new RegExp(e.re, 'i').test(text) || new RegExp(e.re.replace(/_/g, ''), 'i').test(bare))
}

/** The rules: the first reply block after the message that states every fact (with the subject named, or in a turn that answers only it). */
export function ruleTruth(sc: Scenario, run: SavedRun, blocks: Block[]): Truth[] {
  return sc.messages.map(m => {
    const s = run.sent.find(x => x.id === m.id)
    if (!s) return { id: m.id, source: 'rules' as const }
    const isQuestion = /\?\s*$/.test(m.text)
    const after = blocks.filter(b => b.t >= s.t && (b.reply || isQuestion))
    const about = (e: Expect) => e.about ?? m.about
    let at: Block | undefined
    const facts = factsOf(m)
    if (facts.length) {
      const firsts = facts.map(e => after.find(b => new RegExp(e.re, 'i').test(b.plain) && (!about(e) || new RegExp(about(e)!, 'i').test(b.plain) || (b.turn.length === 1 && b.turn[0] === m.id))))
      if (firsts.every(Boolean)) at = firsts.sort((a, b) => a!.t - b!.t).at(-1)
    }
    // A reaction-only reply to a small request: the app puts the ✅ on the message itself.
    if (!at) at = after.find(b => b.react && b.turn.at(-1) === m.id)
    return { id: m.id, ...(at ? { answeredIn: at.id, answeredAt: at.t } : {}), source: 'rules' as const }
  })
}

/** Runs the rules can't settle: Claude asked the user something, or the old judge saw a message as not fully or not clearly answered. */
export function needsJudge(run: SavedRun, blocks: Block[], truth: Truth[]): string[] {
  const why: string[] = []
  const noCode = (s: string) => s.replace(/```[\s\S]*?```/g, '').replace(/`[^`]*`/g, '')
  if (blocks.some(b => b.plain && noCode(b.plain).includes('?'))) why.push('Claude asked a question')
  const jm = run.judge?.verdict?.messages ?? []
  if (jm.some(x => x.answered < 2 || !x.correct || x.clear < 2)) why.push('old judge: not fully, correctly or clearly answered')
  if (truth.some(t => !t.answeredIn)) why.push('rules found no answer')
  return why
}

/** The careful judge's transcript, the same for both arms: your messages, Claude's text blocks (numbered), its tool calls. */
export function judgeTranscript(run: SavedRun, blocks: Block[], tools: { t: number; line: string }[]): string {
  const items: { t: number; line: string }[] = run.sent.map((s, i) => ({ t: s.t, line: `[U${i + 1}] user, at ${(s.t / 1000).toFixed(1)} s${s.midTurn ? ' (sent while Claude was working)' : ''}:\n${s.shown}` }))
  for (const b of blocks)
    items.push({ t: b.t, line: b.react ? `[${b.id}] Claude, at ${(b.t / 1000).toFixed(1)} s: reacted ${b.react} to the user's latest message (no text)` : `[${b.id}] Claude, at ${(b.t / 1000).toFixed(1)} s, ${b.reply ? 'reply' : 'written between tool calls'}:\n${b.plain}` })
  for (const x of tools) items.push({ t: x.t, line: `(Claude used a tool: ${x.line})` })
  return items.sort((a, b) => a.t - b.t).map(x => x.line).join('\n\n')
}

export const TRUTH_SYSTEM = [
  'You set the ground truth for a chat between a user and a coding assistant (Claude). Reply with JSON only, no prose, no code fence.',
  'For each user message U1..Un give {"id":"U1","answered_in":"C3"|null,"asks_user_in":"C2"|null,"resolved_by":"U4"|null}.',
  'answered_in: the first Claude block after which this message is fully answered: what it asked is stated, or the work it asked for is',
  'reported done (a plan or "I will" is not enough). For a message that tells Claude to ask something first, the block that finally does',
  'the work. A reaction with no text counts as reporting a small request done. If the facts are spread over blocks, the last of them. null if never.',
  'asks_user_in: the first Claude block that asks the user a real question about this message, or about something its reply raised',
  '(a decision, a choice, whether to change something), not a courtesy like "anything else?". Give a question to the message whose reply',
  'first raised it, not to later messages whose replies only repeat it. null if none.',
  'resolved_by: the user message that answers that question, null if the user never does.',
  'Output: {"messages":[...]}',
].join(' ')

// ---- Scoring ---------------------------------------------------------------------------

/** `direct`: when it waits on you, Claude asked with a question mark (else it offered: "I can change that if you like"). */
export type Pair = { run: string; scenario: string; arm: 'A' | 'B'; rep: number; frame: string; msg: string; truth: State; checkable: boolean; byReaction: boolean; direct?: boolean }
export type Verdict = { claim: State | 'unknown'; link?: boolean }

export const isOpen = (s: State) => s !== 'done'
export const isAnswered = (s: State) => s !== 'working'

export function rates(ps: { p: Pair; v: Verdict }[]) {
  const n = ps.length
  const ok = (f: (x: { p: Pair; v: Verdict }) => boolean) => (n ? ps.filter(f).length / n : NaN)
  const linkable = ps.filter(x => x.p.truth === 'done' && x.p.checkable && (x.v.claim === 'done' || x.v.claim === 'waiting') && x.v.link !== undefined)
  return {
    n,
    answered: ok(x => x.v.claim !== 'unknown' && isAnswered(x.v.claim) === isAnswered(x.p.truth)),
    open: ok(x => x.v.claim !== 'unknown' && isOpen(x.v.claim) === isOpen(x.p.truth)),
    state: ok(x => x.v.claim === x.p.truth),
    link: linkable.length ? linkable.filter(x => x.v.link).length / linkable.length : NaN,
    linkN: linkable.length,
    /** Of the messages answered by then, the share whose answer the reader found (the panel: linked to the right reply), whatever it said of the rest. */
    found: (() => {
      const xs = ps.filter(x => x.p.truth === 'done' && x.p.checkable)
      return xs.length ? xs.filter(x => (x.v.claim === 'done' || x.v.claim === 'waiting') && x.v.link === true).length / xs.length : NaN
    })(),
    unknown: ok(x => x.v.claim === 'unknown'),
    /** Not answered yet, but it looked answered. */
    falseAnswered: ps.filter(x => x.p.truth === 'working' && x.v.claim !== 'unknown' && isAnswered(x.v.claim)).length,
    /** Still open (on Claude or on you), but it looked done. */
    falseDone: ps.filter(x => isOpen(x.p.truth) && x.v.claim === 'done').length,
    /** Done, but it looked open. */
    falseOpen: ps.filter(x => x.p.truth === 'done' && x.v.claim !== 'unknown' && isOpen(x.v.claim)).length,
    notAnswered: ps.filter(x => x.p.truth === 'working').length,
    openTruth: ps.filter(x => isOpen(x.p.truth)).length,
  }
}
export type Rates = ReturnType<typeof rates>

export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
export const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : NaN)
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export function shuffle<T>(xs: T[], rand: () => number): T[] {
  const a = [...xs]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}

/** As eval/run.ts compare(): the mean over scenarios of (mean X − mean Y) per run, and a permutation p that shuffles labels within each scenario. */
export function compare(rows: { scenario: string; side: 'X' | 'Y'; v: number }[]): { diff: number; p: number } {
  const strata = [...new Set(rows.map(r => r.scenario))].map(id => rows.filter(r => r.scenario === id && Number.isFinite(r.v))).filter(s => s.some(x => x.side === 'X') && s.some(x => x.side === 'Y'))
  const stat = (ss: { side: 'X' | 'Y'; v: number }[][]) => mean(ss.map(s => mean(s.filter(x => x.side === 'X').map(x => x.v)) - mean(s.filter(x => x.side === 'Y').map(x => x.v))))
  if (!strata.length) return { diff: NaN, p: NaN }
  const observed = stat(strata)
  const rand = rng(12345)
  let extreme = 0
  const N = 5000
  for (let i = 0; i < N; i++) {
    const perm = strata.map(s => {
      const sides = shuffle(s.map(x => x.side), rand)
      return s.map((x, j) => ({ side: sides[j]!, v: x.v }))
    })
    if (Math.abs(stat(perm)) >= Math.abs(observed) - 1e-12) extreme++
  }
  return { diff: observed, p: (extreme + 1) / (N + 1) }
}


// ---- Reading the panel ------------------------------------------------------------------

/** The panel's mark as a state: ✓ done, ✋ waiting on you, anything else still with Claude. */
export const panelClaim = (p: PanelView): State => (p.stale ? 'working' : p.state === 'done' ? 'done' : p.state === 'me' ? 'waiting' : 'working')
export const norm = (s: string) => plainText(s).replace(/\s+/g, ' ').trim()
