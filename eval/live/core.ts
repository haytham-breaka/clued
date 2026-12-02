// The deterministic half of the live evals (eval/live/run.ts, eval/live/features.ts): Claude Code's
// session file read as the stream the other evals record, cost from usage, the arms' busy and idle
// screens, a whole chat stitched from the pages scrolled through, the screen as a PNG's HTML, and the
// scrolling reader's prompts, guard and scores. No model calls, no tmux and no files written here:
// tests/unit/live-eval.test.ts covers it.

import { cells } from '../../app/text.ts'
import { actionOf, firstJson, firstValid, labels, parseReply, replyObjects, type Reply } from '../usability/core.ts'
import { hits, stateAt, type Message, type Scenario, type State, type Truth } from '../visibility-core.ts'

// ---- Cost ---------------------------------------------------------------------------------------

/** $ per million tokens: input, output, cache read, cache write (5 min). The interactive TUI reports no cost, so both arms are priced from their usage alike. */
export const PRICES: Record<string, { input: number; output: number; read: number; write: number }> = {
  'claude-sonnet-5-5': { input: 2, output: 10, read: 0.1, write: 2.5 },
  'claude-opus-5-5': { input: 4, output: 20, read: 0.2, write: 5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, read: 0.01, write: 0.125 },
}

export type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
export type Call = { id: string; t: number; model: string; sidechain: boolean; input: number; cacheRead: number; cacheCreate: number; output: number; context: number }

export function priceOf(model: string) {
  const k = Object.keys(PRICES).find(p => model.startsWith(p)) ?? (/opus/.test(model) ? 'claude-opus-5-5' : /haiku/.test(model) ? 'claude-haiku-5-5' : 'claude-sonnet-5-5')
  return PRICES[k]!
}

export const costOf = (c: Pick<Call, 'model' | 'input' | 'cacheRead' | 'cacheCreate' | 'output'>) => {
  const p = priceOf(c.model)
  return (c.input * p.input + c.output * p.output + c.cacheRead * p.read + c.cacheCreate * p.write) / 1e6
}

// ---- Claude Code's session file as a stream ---------------------------------------------------------

export type Ev = { t: number; e: any }
export type SessionRead = {
  /** The main thread as stream-json events (assistant, user tool results, a `result` at each turn's end), times in ms since `t0`. */
  events: Ev[]
  /** One per API call (the last usage of each message id), agents' (sidechain) too. */
  calls: Call[]
  /** The user's prompts as Claude Code got them: typed ones (`human`), queued ones taken in mid-turn, and the app's own. */
  prompts: { t: number; text: string; queued: boolean }[]
  /** When each compaction came. */
  compactions: number[]
}

const END = new Set(['end_turn', 'stop_sequence', 'max_tokens', 'refusal'])
const promptText = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? String((c.find((b: any) => b?.type === 'text') as any)?.text ?? '') : '')

/**
 * Reads a session file (JSON lines). The TUI writes a `turn_duration` line when a turn ends; Claude Code
 * run headless (clued) doesn't, so a turn also ends with an assistant message whose stop_reason ends it.
 */
export function readSession(jsonl: string, t0: number): SessionRead {
  const lines = jsonl.split('\n').filter(Boolean).flatMap(l => {
    try {
      return [JSON.parse(l)]
    } catch {
      return []
    }
  })
  const at = (e: any) => (e.timestamp ? Date.parse(e.timestamp) - t0 : NaN)
  const events: Ev[] = []
  const calls = new Map<string, Call>()
  const prompts: SessionRead['prompts'] = []
  const compactions: number[] = []
  let last = 0
  let open = false
  let turnText: string[] = []
  const end = (t: number) => {
    if (!open) return
    events.push({ t, e: { type: 'result', subtype: 'success', result: turnText.join('\n\n'), is_error: false } })
    open = false
    turnText = []
  }
  for (const e of lines) {
    let t = at(e)
    if (!Number.isFinite(t)) t = last
    last = Math.max(last, t)
    if (e.type === 'system' && (e.subtype === 'compact_boundary' || e.compactMetadata)) {
      compactions.push(t)
      continue
    }
    if (e.type === 'system' && e.subtype === 'turn_duration') {
      end(t)
      continue
    }
    if (e.type === 'attachment' && e.attachment?.type === 'queued_command') {
      prompts.push({ t, text: promptText(e.attachment.prompt ?? e.attachment.content), queued: true })
      continue
    }
    const m = e.message
    if (!m) continue
    if (e.type === 'assistant') {
      const u: Usage = m.usage ?? {}
      const id = String(m.id ?? `${t}`)
      const c: Call = { id, t, model: String(m.model ?? ''), sidechain: !!e.isSidechain, input: u.input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheCreate: u.cache_creation_input_tokens ?? 0, output: u.output_tokens ?? 0, context: 0 }
      c.context = c.input + c.cacheRead + c.cacheCreate
      if (m.model !== '<synthetic>') calls.set(id, { ...c, t: calls.get(id)?.t ?? t })
      // Claude Code's own stand-in messages ("No response requested.") are no reply from Claude.
      if (e.isSidechain || m.model === '<synthetic>') continue
      const content = (m.content ?? []).filter((b: any) => b.type === 'text' || b.type === 'tool_use')
      if (content.length) {
        open = true
        events.push({ t, e: { type: 'assistant', message: { id, content }, parent_tool_use_id: null } })
        for (const b of content) if (b.type === 'text' && b.text) turnText.push(b.text)
      }
      if (END.has(m.stop_reason) && content.some((b: any) => b.type === 'text')) end(t)
    } else if (e.type === 'user' && !e.isSidechain) {
      const c = m.content
      if (Array.isArray(c) && c.some((b: any) => b.type === 'tool_result')) {
        events.push({ t, e: { type: 'user', message: { content: c.filter((b: any) => b.type === 'tool_result') }, parent_tool_use_id: null } })
        continue
      }
      if (e.isMeta || e.isCompactSummary) continue
      const text = promptText(c)
      if (!text || /^<(command|local-command|bash-|system-reminder)/.test(text)) continue
      end(t)
      prompts.push({ t, text, queued: false })
    }
  }
  end(last)
  events.sort((a, b) => a.t - b.t)
  return { events, calls: [...calls.values()].sort((a, b) => a.t - b.t), prompts, compactions }
}

/** Tokens and cost of a set of calls; `fresh` is what wasn't read from the cache. */
export function usageOf(calls: Call[]) {
  const sum = (f: (c: Call) => number) => calls.reduce((n, c) => n + f(c), 0)
  const main = calls.filter(c => !c.sidechain)
  return {
    calls: calls.length,
    input: sum(c => c.input),
    cacheRead: sum(c => c.cacheRead),
    cacheCreate: sum(c => c.cacheCreate),
    output: sum(c => c.output),
    /** Every input token, cached or not: what Claude was sent. */
    sent: sum(c => c.context),
    fresh: sum(c => c.input + c.cacheCreate),
    costUsd: sum(costOf),
    firstContext: main[0]?.context ?? 0,
    lastContext: main.at(-1)?.context ?? 0,
    peakContext: Math.max(0, ...main.map(c => c.context)),
  }
}

/** Main-thread tool calls in the session after time `t`. */
export const toolsSince = (s: SessionRead, t: number) => s.events.filter(x => x.t > t && x.e.type === 'assistant' && x.e.message.content.some((b: any) => b.type === 'tool_use')).length

/** An AskUserQuestion that Claude is waiting on (a tool call on the main thread with no result yet): its id. */
export function pendingAsk(s: SessionRead): string | undefined {
  const done = new Set(s.events.flatMap(x => (x.e.type === 'user' ? x.e.message.content.map((b: any) => b.tool_use_id) : [])))
  const asks = s.events.flatMap(x => (x.e.type === 'assistant' ? x.e.message.content.filter((b: any) => b.type === 'tool_use' && b.name === 'AskUserQuestion').map((b: any) => String(b.id)) : []))
  return asks.find(id => !done.has(id))
}

// ---- The arms' screens ------------------------------------------------------------------------------

export type ArmKind = 'plain' | 'clued'

/** Claude is working (or a message waits to go): Claude Code's "esc to interrupt" or a queued line; clued's panel not "○ idle", or a message held or in queue. */
export function isBusy(arm: ArmKind, screen: string): boolean {
  if (arm === 'plain') return /esc to interrupt|Queued ·|Press up to edit queued/.test(screen)
  return !screen.includes('○ idle') || /◌ sending|in queue|⏳ in queue/.test(screen)
}

/** The app has started and can take a message. */
export function isReady(arm: ArmKind, screen: string): boolean {
  return arm === 'plain' ? /Claude Code v\d/.test(screen) && /^❯/m.test(screen) : screen.includes('○ idle') && /Message Claude/.test(screen)
}

const SGR = /\x1b\[[0-9;:]*m/g
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g

/**
 * The screen as text from tmux's styled capture (`capture-pane -e`), with grey text right after a
 * `❯` prompt marked: Claude Code shows a suggested next message there, dim, in the empty input box (or
 * "Press up to edit queued messages"). A person sees it is grey and not typed; plain text loses that,
 * and an AI user then pressed Enter on an empty box again and again. Otherwise the same text as
 * `capture-pane -p`.
 */
export function plainScreen(ansi: string): string {
  return ansi
    .split('\n')
    .map(row => {
      const dim = row.replace(OSC, '').match(/^(?:\x1b\[[0-9;:]*m)*❯[  ](?:\x1b\[[0-9;:]*m)*\x1b\[2m([^\x1b]+)/)
      const text = row.replace(OSC, '').replace(SGR, '')
      return dim?.[1]?.trim() ? `❯ [grey, not typed: ${dim[1].trim()}]` : text
    })
    .join('\n')
    .replace(/\s+$/gm, '')
}

/**
 * The whole chat from pages scrolled through bottom to top (`pages[0]` the end): oldest first, each
 * page's rows that repeat the one below's top left out. `keep` cuts a page to the rows that scroll
 * (clued: right of the panel; both: above the input box).
 */
export function stitchPages(pages: string[], keep: (rows: string[]) => string[] = r => r): string {
  const ps = pages.map(p => keep(p.split('\n')))
  let out = ps[0] ?? []
  for (const above of ps.slice(1)) {
    // The longest run of rows at the end of `above` that is the start of what we have.
    let k = Math.min(above.length, out.length)
    for (; k > 0; k--) if (above.slice(above.length - k).join('\n') === out.slice(0, k).join('\n')) break
    if (k === above.length) continue
    out = [...above.slice(0, above.length - k), ...out]
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').trimEnd()
}

/** The rows that scroll: clued's chat right of the panel's divider, down to its input box; Claude Code's rows above its prompt box. */
export function scrollingRows(arm: ArmKind, rows: string[]): string[] {
  if (arm === 'plain') {
    const box = rows.findIndex((r, i) => /^─{20,}$/.test(r) && /^❯/.test(rows[i + 1] ?? ''))
    return box < 0 ? rows : rows.slice(0, box)
  }
  const div = (rows[0] ?? '').indexOf('│')
  const chat = rows.map(r => (div < 0 ? r : [...r].slice(div + 1).join('')).replace(/^ /, ''))
  const box = chat.findIndex(r => /^╭─{20,}╮$/.test(r.trim()) && /Message Claude|Answer Claude|Claude is working|Reply to/.test(chat[chat.indexOf(r) + 1] ?? ''))
  return box < 0 ? chat : chat.slice(0, box)
}

/** The same place in the chat: the scrolling rows are the same (clued's panel changes as replies are read). */
export const sameView = (arm: ArmKind, a: string, b: string) => scrollingRows(arm, a.split('\n')).join('\n') === scrollingRows(arm, b.split('\n')).join('\n')

// ---- The screen as HTML (a PNG is made from it for spot checks) ---------------------------------------

const BASE16 = ['#000000', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5', '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#ffffff']
const c256 = (n: number): string => {
  if (n < 16) return BASE16[n]!
  if (n >= 232) {
    const v = 8 + (n - 232) * 10
    return `rgb(${v},${v},${v})`
  }
  const i = n - 16
  const f = (x: number) => (x ? 55 + x * 40 : 0)
  return `rgb(${f(Math.floor(i / 36))},${f(Math.floor(i / 6) % 6)},${f(i % 6)})`
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** tmux's `capture-pane -e` (SGR colours, bold, dim, italic, underline, reverse) as one HTML page in a monospace grid. */
export function ansiToHtml(ansi: string, title = ''): string {
  type St = { fg?: string; bg?: string; bold?: boolean; dim?: boolean; italic?: boolean; under?: boolean; rev?: boolean }
  let st: St = {}
  const rows = ansi.replace(/\n$/, '').split('\n').map(line => {
    let html = ''
    let i = 0
    const span = (text: string) => {
      if (!text) return
      const fg = st.rev ? st.bg ?? '#1e1e1e' : st.fg
      const bg = st.rev ? st.fg ?? '#d4d4d4' : st.bg
      const css = [fg && `color:${fg}`, bg && `background:${bg}`, st.bold && 'font-weight:bold', st.dim && 'opacity:.6', st.italic && 'font-style:italic', st.under && 'text-decoration:underline'].filter(Boolean).join(';')
      html += css ? `<span style="${css}">${esc(text)}</span>` : esc(text)
    }
    let buf = ''
    while (i < line.length) {
      const m = /^\x1b\[([\d;:]*)m/.exec(line.slice(i))
      if (m) {
        span(buf)
        buf = ''
        const ps = m[1] === '' ? [0] : m[1]!.split(/[;:]/).map(Number)
        for (let k = 0; k < ps.length; k++) {
          const p = ps[k]!
          if (p === 0) st = {}
          else if (p === 1) st.bold = true
          else if (p === 2) st.dim = true
          else if (p === 3) st.italic = true
          else if (p === 4) st.under = true
          else if (p === 7) st.rev = true
          else if (p === 22) st.bold = st.dim = false
          else if (p === 23) st.italic = false
          else if (p === 24) st.under = false
          else if (p === 27) st.rev = false
          else if (p >= 30 && p <= 37) st.fg = BASE16[p - 30]
          else if (p >= 90 && p <= 97) st.fg = BASE16[p - 90 + 8]
          else if (p >= 40 && p <= 47) st.bg = BASE16[p - 40]
          else if (p >= 100 && p <= 107) st.bg = BASE16[p - 100 + 8]
          else if (p === 39) delete st.fg
          else if (p === 49) delete st.bg
          else if ((p === 38 || p === 48) && ps[k + 1] === 5) {
            st[p === 38 ? 'fg' : 'bg'] = c256(ps[k + 2]!)
            k += 2
          } else if ((p === 38 || p === 48) && ps[k + 1] === 2) {
            st[p === 38 ? 'fg' : 'bg'] = `rgb(${ps[k + 2]},${ps[k + 3]},${ps[k + 4]})`
            k += 4
          }
        }
        i += m[0].length
        continue
      }
      const other = /^\x1b(\[[\d;?]*[A-Za-z]|\][^\x07]*\x07|.)/.exec(line.slice(i))
      if (other) {
        i += other[0].length
        continue
      }
      buf += line[i]
      i++
    }
    span(buf)
    return `<div class="r">${html || '&nbsp;'}</div>`
  })
  return `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><style>body{margin:0;background:#1e1e1e;color:#d4d4d4}.s{padding:8px;font:14px/1.25 'DejaVu Sans Mono','Noto Sans Mono',monospace;white-space:pre}.r{height:1.25em}</style><div class="s">${rows.join('')}</div>`
}

// ---- What each reader is told about the screen ------------------------------------------------------------

export const LEGEND: Record<ArmKind, string> = {
  // As eval/visibility.ts's legend for clued's screen.
  clued: 'The screen is the clued app. Left, its panel: "Unread" lists new replies, "Waiting on you" lists questions for you, and "Your recent messages" lists your messages newest first with a mark: ⏳ Claude is on it, no reply yet (or in queue: sent while Claude works, not taken up yet); ▶ replied, still owes work; ⠋ in progress: being worked on; ✋ waiting on you; ✓ done; ✕ failed; ○ not answered; ⚠ reply lost; a "→" row under a message is the start of its answer. Right, the end of the chat: your messages, and Claude\'s replies, each in a box headed with ↩ and the message it answers ("✋ waiting for your answer" under one that asks you something); under the chat, the box you type in.',
  // The real Claude Code TUI (2.1.33x), as it draws itself.
  plain: 'The screen is Claude Code in a terminal: lines starting with "❯" are your messages; lines starting with "●" are Claude\'s text; tool calls show as a line of what was done ("Read 1 file", "Ran 2 shell commands") or as the tool and its result (⎿); "✻ … done" ends a turn; a spinner line with "esc to interrupt" under the prompt box means Claude is working; the box with "❯" at the bottom is where you type.',
}

export const GLANCE_SYSTEM = [
  'You are a busy developer glancing at your terminal for a few seconds, not scrolling. Reply with JSON only, no prose, no code fence.',
  'You sent the messages listed to a coding assistant, Claude. From this one screen only, say for each message:',
  '"status": "done" (Claude answered it, or did it, and wants nothing from you), "waiting" (Claude answered by asking you something',
  'about it that you have not answered yet), "working" (no answer to it yet, or Claude is still on it), or "unknown" (the screen does not show);',
  '"answer": the answer or result the screen shows for it, at most 12 words, or "" if none is visible.',
  'Output: {"messages":[{"id":"m1","status":"...","answer":"..."}]}',
].join(' ')
export const FULL_SYSTEM = GLANCE_SYSTEM.replace('glancing at your terminal for a few seconds, not scrolling', 'reading back through your whole terminal session').replace('From this one screen only', 'From what you read')

export function glancePrompt(arm: ArmKind, mine: { id: string; text: string }[], screen: string, opts: { end?: boolean; full?: boolean } = {}): string {
  const list = mine.map(s => `${s.id}: ${s.text.replace(/\n+/g, ' ')}`).join('\n')
  const what = opts.full ? `The whole chat, scrolled through from the top (Claude has stopped)${arm === 'clued' ? '; the panel first, then the chat' : ''}` : `The screen now${opts.end ? ' (Claude has stopped)' : ''}`
  return `${LEGEND[arm]}\n\nYour messages, oldest first:\n${list}\n\n${what}:\n\n${screen}`
}

// ---- The reader that scrolls and searches (#1) ---------------------------------------------------------

export type ReaderTask = { id: string; target: string; prompt: string }

/**
 * The questions for one run: was message `target` answered and by what, and which messages are still open.
 * The target is drawn by the seed among the messages sent before the last two (so its answer has likely
 * scrolled off), the same in both arms of a repeat.
 */
export function readerTask(scenario: Pick<Scenario, 'id' | 'messages'>, rep: number, seed = 7): ReaderTask {
  const ms = scenario.messages
  const pool = ms.length > 3 ? ms.slice(0, ms.length - 2) : ms
  let h = seed * 2654435761 + rep * 40503
  for (const ch of scenario.id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  const target = pool[Math.abs(h) % pool.length]!
  const list = ms.map(m => `${m.id}: ${m.text.replace(/\n+/g, ' ')}`).join('\n')
  const prompt = [
    'You sent Claude these messages, oldest first:',
    list,
    '',
    `Find out, from the app on your screen: (1) was your message ${target.id} answered, and if so what did the answer say; (2) which of your messages are still open: Claude still owes you work on them, or Claude asked you something about them that you have not answered.`,
    'When you know, finish with {"type":"done","answer":{"answered":"yes" | "no" | "waiting" (Claude asked you something about it), "reply":"<the answer\'s key facts, at most 20 words>","open":["m2", ...]}}.',
  ].join('\n')
  return { id: `${scenario.id}:${target.id}`, target: target.id, prompt }
}

export function readerSystem(arm: ArmKind, readme: string): string {
  return [
    'You are a software developer who uses Claude Code every day. You are checking on a conversation you had with Claude, in the terminal app on your screen. You know the usual keys of terminal apps.',
    arm === 'clued' ? `The app is clued, a chat app on top of Claude Code. All you know about it is the top of its README:\n----- README -----\n${readme}\n----- end of README -----` : 'The app is Claude Code itself, its interactive terminal UI.',
    LEGEND[arm],
    'You may read, scroll (mouse wheel, PageUp/PageDown, the app\'s keys), use the app\'s search or your terminal\'s find, click and press keys. Do NOT send anything to Claude: never type a message and press Enter in the box you type messages in, and never ask Claude. Work it out from what the app shows.',
    'Each turn you get your task, what you did so far, and the screen as text: numbered rows (the number and | are not on screen), a column ruler, and labels that look clickable with their row and column.',
    'Reply with ONE JSON object and nothing else:',
    '{"thought": "<one short sentence>", "action": <one action>}',
    'Actions:',
    '- {"type":"key","key":"PageUp"}: one key or combination as named on a keyboard (Enter, Esc, Up, Down, PageUp, PageDown, Home, End, Ctrl+O, Ctrl+F, a single character…).',
    '- {"type":"type","text":"..."}: types text into whatever has the keyboard (no Enter).',
    '- {"type":"click","label":"text on screen","nth":0} or {"type":"click","row":12,"col":40}.',
    '- {"type":"scroll","dir":"up","row":20,"col":80}: one turn of the mouse wheel over that cell (3 lines). Add "times": N (at most 10) for several turns.',
    '- {"type":"find","text":"..."}: your terminal\'s find (Ctrl+Shift+F): it lists the rows of the screen and of the terminal\'s scrollback that contain the text. An app that draws on the whole window keeps no scrollback, so only its screen is searched.',
    '- {"type":"done","answer":{...}}: as the task says.',
    '- {"type":"give_up","reason":"..."}.',
  ].join('\n')
}

export type ReaderStep = { n: number; thought: string; action: any; did: string; ms: number; tokensIn: number; tokensOut: number; costUsd: number }

export function readerStepPrompt(task: ReaderTask, steps: ReaderStep[], shown: string, max: number): string {
  const done = steps.map(s => `${s.n}. ${s.thought ? `(${s.thought}) ` : ''}${JSON.stringify(s.action)} → ${s.did}`)
  return [`Your task:\n${task.prompt}`, '', done.length ? `What you did so far:\n${done.join('\n')}` : 'You have not done anything yet.', '', `Step ${steps.length + 1} of at most ${max}. The screen now:`, shown].join('\n')
}

export type ReaderAction = Reply['action'] | { type: 'find'; text: string } | { type: 'scroll'; dir: 'up' | 'down'; row?: number; col?: number; times?: number }

/** The reader's answer: its action, with a `done` answer kept as JSON text, and `find`. Throws on nonsense. */
export function parseReader(text: string): { thought: string; action: ReaderAction } {
  return firstValid(replyObjects(text), readerOf)
}

function readerOf(o: Record<string, any>): { thought: string; action: ReaderAction } {
  const a = { ...actionOf(o) }
  const type = String(a.type ?? '').toLowerCase()
  if (type === 'find' || type === 'search') {
    if (!a.text) throw new Error('find needs text')
    return { thought: String(o.thought ?? ''), action: { type: 'find', text: String(a.text) } }
  }
  if (type === 'done' && a.answer && typeof a.answer === 'object') a.answer = JSON.stringify(a.answer)
  const r = parseReply(JSON.stringify({ thought: o.thought, confused: o.confused, action: a }))
  if (r.action.type === 'scroll' && Number(a.times) > 1) return { thought: r.thought, action: { ...r.action, times: Math.min(10, Math.floor(Number(a.times))) } }
  return { thought: r.thought, action: r.action }
}

/** Labels that make clued send something to Claude: a reader must not click them. */
const SENDS = /^(▶ start|▶ continue|\+ queue|↻ |✕ stop|✕ cancel|➤ send now|👍|👎|❓|👀|✕ dismiss|✕ delete)/

/**
 * Whether the harness refuses an action, and why: anything that could send Claude a message (Enter on
 * text typed into the message box, a label that sends), quit the app or interrupt Claude.
 */
export function refuse(arm: ArmKind, action: ReaderAction, screen: string, typedSinceEnter: boolean, cell?: { row: number; col: number }): string | undefined {
  if (action.type === 'key') {
    const k = action.key.trim().toLowerCase().replace(/\s+/g, '')
    if (/^(ctrl|control|\^)[+-]?(c|d|z|\\)$/.test(k)) return 'quits or suspends the app'
    if (/^(ctrl|control)[+-]?x/.test(k)) return 'a Claude Code chord (send now, edit queued)'
    if (k === 'enter' || k === 'return') {
      const search = arm === 'clued' ? /⌕ search your messages/.test(screen) : /search|filter|\/\s*\S/i.test(screen.split('\n').slice(-4).join('\n')) && !/^❯ \S/m.test(screen.split('\n').slice(-4).join('\n'))
      if (typedSinceEnter && !search) return 'Enter on typed text sends it to Claude'
    }
    if ((k === 'esc' || k === 'escape') && arm === 'plain' && /esc to interrupt/.test(screen)) return 'Esc interrupts Claude'
  }
  if (action.type === 'type' && /^\//.test(action.text.trim()) && !/⌕ search your messages/.test(screen)) return 'a slash command'
  if (action.type === 'click' && cell) {
    const l = labels(screen).find(x => x.row === cell.row && cell.col >= x.col && cell.col < x.col + cells(x.label))
    if (l && SENDS.test(l.label)) return `"${l.label}" sends something to Claude`
  }
  return undefined
}

/** The terminal's find: the rows of the screen and the scrollback holding `text` (case-insensitive), at most 12. */
export function findRows(text: string, screen: string, scrollback: string): string {
  const needle = text.toLowerCase()
  const hitsIn = (s: string, where: string) =>
    s.split('\n').map((r, i) => ({ r, i })).filter(x => x.r.toLowerCase().includes(needle)).map(x => `${where} row ${x.i + 1}: ${x.r.trim().slice(0, 140)}`)
  const all = [...hitsIn(scrollback, 'scrollback'), ...hitsIn(screen, 'screen')]
  if (!all.length) return `find "${text}": no match`
  return `find "${text}": ${all.length} match${all.length > 1 ? 'es' : ''}${all.length > 12 ? ' (first 12)' : ''}\n${all.slice(0, 12).join('\n')}`
}

export type ReaderScore = {
  finished: boolean
  /** The target's state read right (done / waiting / working). */
  stateOk: boolean
  /** Its answer's facts in the reader's words (only where the truth has an answer with facts). */
  found?: boolean
  /** Messages whose open-or-not the reader got right, of all. */
  openRight: number
  openOf: number
  /** The open list exactly right. */
  openExact: boolean
}

/** Scores a reader's answer against the truth at the end (`stateAt(…, Infinity)`). */
export function scoreReader(answerText: string, target: string, sc: Pick<Scenario, 'messages'>, truth: Truth[]): ReaderScore {
  let a: { answered?: string; reply?: string; open?: unknown } = {}
  try {
    a = typeof answerText === 'string' && answerText.trim().startsWith('{') ? JSON.parse(answerText) : (firstJson(answerText) as typeof a)
  } catch {}
  const finished = !!answerText
  const state = (id: string): State => stateAt(truth.find(x => x.id === id) ?? { id, source: 'rules' }, Infinity)
  const claim = String(a.answered ?? '').toLowerCase()
  const claimed: State | undefined = claim === 'yes' ? 'done' : claim === 'no' ? 'working' : claim === 'waiting' ? 'waiting' : undefined
  const m = sc.messages.find(x => x.id === target) as Message | undefined
  const tr = truth.find(x => x.id === target)
  const open = new Set((Array.isArray(a.open) ? a.open : []).map(x => String(x).trim()))
  const ids = sc.messages.map(x => x.id)
  const right = ids.filter(id => open.has(id) === (state(id) !== 'done')).length
  return {
    finished,
    stateOk: claimed === state(target),
    ...(tr?.answeredIn && m && m.expect.some(e => e.re !== '\\?') ? { found: hits(m, String(a.reply ?? '')) } : {}),
    openRight: right,
    openOf: ids.length,
    openExact: right === ids.length,
  }
}

/** The scenarios the live arms can play: no quotes and no reactions (they need a click on a reply, which the two apps place differently). */
export const livePlayable = (sc: { messages: { quote?: unknown; react?: unknown }[] }) => sc.messages.every(m => !m.quote && !m.react)
