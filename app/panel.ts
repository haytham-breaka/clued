// The panel on the left: replies you haven't read, questions waiting on you, who is working on
// what, where your messages stand. Narrower than MIN_FULL (or folded) it is an icon view.

import { imageSpans } from './images.ts'
import { answerGist, matches, preview } from './inbox.ts'
import type { Inbox, MessageRef, PartRef } from './inbox.ts'
import { jobMark, jobName, scheduleLine, stateLabel } from './scheduled.ts'
import type { Job } from './scheduled.ts'
import { entryLine, entryMark } from './system-jobs.ts'
import type { SysEntry } from './system-jobs.ts'
import { canRerun, shellName } from './shells.ts'
import type { Shell } from './shells.ts'
import type { Saved, Step, Turn, Work } from './session.ts'
import { canContinue, currentTask, cutCause, cutLabel, isWaiting, pulseOf, workingFor } from './tasks.ts'
import { reviewRow, shownReviews } from './reviewing.ts'
import type { Reviewing } from './reviewing.ts'
import type { AgentTask, Pulse } from './tasks.ts'
import { artTotal, subsWith } from './artifacts.ts'
import type { ArtKind, ArtList, ArtSub, Artifact } from './artifacts.ts'
import { C, cells, charCells, clip } from './text.ts'
import type { Line, Span } from './text.ts'

export const MIN_FULL = 24
/** The panel's width until you drag it: PANEL_WIDE, and PANEL_NARROW in a window narrower than NARROW_AT. */
export const PANEL_WIDE = 34
export const PANEL_NARROW = 26
export const NARROW_AT = 120
/** A message row keeps at least this many cells for the message's own words. */
const MIN_TEXT = 12

/** A subagent Claude started: what it is, which of your messages (turn keys) it works for, how it is going. */
export type Agent = {
  id: string
  name: string
  type: string
  isBackground: boolean
  for: string[]
  startedAt: number
  endedAt?: number
  state: 'running' | 'done' | 'failed' | 'stopped'
  steps: number
  last: string
  taskId?: string
  /** What Claude asked it to do, what it did and said, and what it handed back. */
  prompt: string
  log: AgentEntry[]
  result?: string
  /** Claude's own view: who asked (your messages) and what its answer is called. */
  asker?: string
  resultLabel?: string
  /** The name it goes by in the app (James, Jake…), given in the order agents start. */
  person?: string
  /** A background agent's own transcript: how far the app has read it (bytes). */
  fileAt?: number
  /** What Claude asked it, in order: the Agent call's prompt, then each SendMessage to it. */
  tasks: AgentTask[]
  /** The name the Agent call gave it, which SendMessage can use. */
  alias?: string
  /** Rebuilt from the session file: the Claude Code that ran it has stopped. */
  isPast?: boolean
  /** When it last did something (a step, its words, a tool's result): how the app tells it has gone quiet. */
  lastStepAt?: number
  /** Stopped mid-run because the Claude Code it ran in ended: by /reload, or otherwise. */
  cut?: 'reload' | 'exit'
  /**
   * Its turn stopped with background work of its own still running (a CI watch, a merge script, a
   * Monitor): it is still on its work (state 'running') and resumes when that work reports. Since
   * when, and its own words as it stopped.
   */
  waiting?: { since: number; note: string }
}

const NAMES = ['James', 'Jake', 'Maya', 'Leo', 'Nora', 'Omar', 'Zoe', 'Ravi', 'Lina', 'Theo', 'Ivy', 'Sami', 'Ezra', 'Mia', 'Hugo', 'Yara', 'Finn', 'Aria', 'Kai', 'Rosa']
const ROLES: Record<string, string> = { explore: 'explorer', plan: 'planner', 'general-purpose': 'implementer', claude: 'implementer', fork: 'helper', 'web-fetch': 'researcher', 'statusline-setup': 'setup' }

/** What an agent of this type does, in a word: explorer, planner, implementer, reviewer… */
export function roleOf(type: string): string {
  const t = type.toLowerCase()
  if (ROLES[t]) return ROLES[t]!
  if (/review/.test(t)) return 'reviewer'
  if (/test/.test(t)) return 'tester'
  if (/simplif/.test(t)) return 'simplifier'
  if (/plan|architect/.test(t)) return 'planner'
  if (/explor|search/.test(t)) return 'explorer'
  return t ? t.split(':').pop()!.replace(/[-_]+/g, ' ') : 'implementer'
}

/** An agent as the app names it, "James (explorer)". The first time, it gets the next free name. */
export function who(a: Agent, all: Iterable<Agent>): string {
  if (!a.person) {
    const named = [...all].filter(x => x.person)
    const used = new Set(named.map(x => x.person))
    const n = named.length
    let name = NAMES[n % NAMES.length]!
    if (used.has(name)) name = `${name} ${Math.floor(n / NAMES.length) + 1}`
    a.person = name
  }
  return `${a.person} (${roleOf(a.type)})`
}

/**
 * Who is on a message now: Claude (its turn is for it), then each running agent working for it, or for
 * a message of the same request (one merged into it), as "Maya", or "Maya · task 2" when it has several
 * tasks and this message is in that one ("Maya · waiting" while it waits on its own background work); then "bg" for a background command Claude itself runs for it
 * (one an agent runs is that agent's work).
 */
export function workersOf(m: MessageRef, main: { for: string[] } | undefined, agents: Agent[], messages: MessageRef[], shells: readonly Shell[] = []): string[] {
  const home = m.homeId
  const group = new Set(home ? messages.filter(x => x.homeId === home).map(x => x.turn.key) : [])
  group.add(m.turn.key)
  const out: string[] = []
  if (main?.for.some(k => group.has(k))) out.push('Claude')
  for (const a of agents) {
    if (a.state !== 'running' || !workingFor(a).some(k => group.has(k))) continue
    who(a, agents)
    const n = a.tasks.length > 1 ? a.tasks.findIndex(t => t.state === 'running' && t.for.some(k => group.has(k))) : -1
    // One waiting on its own background work is still on it: "Maya · waiting".
    out.push(`${a.person}${n >= 0 ? ` · task ${n + 1}` : ''}${isWaiting(a) ? ' · waiting' : ''}`)
  }
  if (shells.some(s => s.state === 'running' && !s.by && s.for.some(k => group.has(k)))) out.push('bg')
  return out
}

/**
 * The panel's Agents order (Claude's own row stays above them all): working first, then those waiting
 * on their own background work, then those an exit stopped (▶ continue), then the ones that ended
 * (done, failed, or stopped by hand). Working and waiting: the one started latest first (a continued or
 * resumed one counts from then); stopped and ended: the one that ended latest first. A tie keeps the
 * order they first started in, so rows never swap between frames.
 */
export function agentOrder(agents: readonly Agent[]): Agent[] {
  const group = (a: Agent) => (a.state === 'running' ? (a.waiting ? 1 : 0) : a.state === 'stopped' && a.cut ? 2 : 3)
  const when = (a: Agent) => (a.state === 'running' ? a.startedAt : a.endedAt ?? a.startedAt)
  return agents
    .map((a, i) => ({ a, i, g: group(a), t: when(a) }))
    .sort((x, y) => x.g - y.g || y.t - x.t || x.i - y.i)
    .map(x => x.a)
}

/** One thing in an agent's own chat: words it wrote, or a tool it used. */
export type AgentEntry = { text: string } | { step: Step }

/** The Agents header with some waiting on their own background work: "2 running · 1 waiting", shorter where it must be. */
const waitingHead = (running: number, waiting: number, room: number) =>
  [`${running} running · ${waiting} waiting`, `${running} run · ${waiting} waiting`, `${waiting} waiting`].filter((t, i) => running || i === 2).find(t => cells(t) <= room) ?? `${waiting} waiting`

/** Finished agents stay listed this long. */
const AGENT_KEEP_MS = 10 * 60 * 1000

export const ago = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : ms < 3_600_000 ? `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s` : `${Math.floor(ms / 3_600_000)}h`)
/** A tool as people read it: an MCP tool by its server and name ("trino: run_sql"), as the chat shows it. */
const toolName = (tool: string) => tool.replace(/^mcp__([^_]+)__/, '$1: ')
/**
 * `items` mapped by `make`, each made the first time it is read: an array to its readers (length,
 * index, forEach), for lists of which only a few rows show.
 */
export function lazyList<T, U>(items: readonly T[], make: (item: T) => U): U[] {
  const made = new Map<number, U>()
  const at = (i: number) => {
    if (!made.has(i)) made.set(i, make(items[i]!))
    return made.get(i)!
  }
  return new Proxy([] as U[], {
    get(target, k, recv) {
      if (k === 'length') return items.length
      if (typeof k === 'string' && /^\d+$/.test(k)) return Number(k) < items.length ? at(Number(k)) : undefined
      return Reflect.get(target, k, recv)
    },
    has: (target, k) => (typeof k === 'string' && /^\d+$/.test(k) ? Number(k) < items.length : Reflect.has(target, k)),
  })
}

/**
 * A worker's right-hand note: the tool it waits on, quiet, or the time since its last step. `short`
 * when the panel is narrow (the name needs the room): "Bash 6m", "12s ago".
 */
const pulseText = (pulse: Pulse | undefined, now: number, plain?: string, short = false) =>
  !pulse ? plain ?? ''
  // Claude's own quick steps would flicker by: its tool shows once it has run a while.
  : pulse.kind === 'tool' && plain && now - pulse.since < 10_000 ? plain
  : pulse.kind === 'tool' ? `${short ? '' : 'running '}${toolName(pulse.tool)} ${ago(now - pulse.since)}`
  : pulse.kind === 'you' ? 'waiting on you'
  : pulse.kind === 'quiet' ? `quiet ${ago(now - pulse.since)}`
  : plain ?? (short ? ago(now - pulse.since) : `last step ${ago(now - pulse.since)} ago`)

export const FOLDED = 7

/** The tabs of the row at the panel's foot, in its order: what you look up, not what needs you now. */
export type TabId = 'saved' | 'artifacts' | 'prs' | 'scheduled' | 'sessions'
export const TAB_IDS: readonly TabId[] = ['saved', 'artifacts', 'prs', 'scheduled', 'sessions']

/**
 * Something from a tab that needs you now, listed in Waiting on you after Claude's questions: a PR's
 * failed check or new comment, another session waiting on you. `key`: what ✕ drops (it stays in its tab).
 */
export type Promoted = { key: string; mark: string; fg: number; text: string; open: () => void }

/** What a tab has that needs you now, before the app gives it its click (see Promoted). */
export type Promotion = { key: string; kind: 'fail' | 'comment' | 'session'; mark: string; fg: number; text: string; url?: string; session?: string }

/**
 * What the tabs have that needs you now, for Waiting on you, unless you dropped it (`dropped`, by key):
 * each open PR (yours from /review, or Claude's) whose check fails (`✗ PR #193: test (macos) failed`) or
 * whose conversation has comments you haven't seen (`💬 PR #193: new comment from bob`), and each other
 * session waiting on you (`✋ work · “Which region…”`). A key names what it is about (the failing check,
 * the count of comments, since when the session waits), so the next failure, comment or question shows
 * again after you dropped one.
 */
export function promotions(prs: readonly Reviewing[], sessions: readonly { key: string; cwd: string; state: string; at: number; waitText?: string; where?: string }[], dropped: ReadonlySet<string>, folder: (cwd: string) => string): Promotion[] {
  const out: Promotion[] = []
  for (const x of shownReviews([...prs])) {
    if (x.state !== 'OPEN') continue
    if (x.checks === 'fail') out.push({ key: `fail:${x.url}:${x.failed ?? ''}`, kind: 'fail', mark: '✗', fg: C.red, text: `PR #${x.number}: ${x.failed ?? 'a check'} failed`, url: x.url })
    const fresh = x.comments - x.seen
    if (fresh > 0) out.push({ key: `comment:${x.url}:${x.comments}`, kind: 'comment', mark: '💬', fg: C.magenta, text: `PR #${x.number}: ${fresh === 1 ? 'new comment' : `${fresh} new comments`}${x.lastBy ? ` from ${x.lastBy}` : ''}`, url: x.url })
  }
  for (const i of sessions) {
    if (i.state !== 'waiting' || i.where === 'this') continue
    out.push({ key: `session:${i.key}:${i.at}`, kind: 'session', mark: '✋', fg: C.yellow, text: `${folder(i.cwd)} · ${i.waitText ? `“${i.waitText}”` : 'waiting on you'}`, session: i.key })
  }
  return out.filter(x => !dropped.has(x.key))
}

/**
 * The tabs with something new since you last opened them: each tab's `sigs` (what it lists, as a
 * string that changes when something is added or changes) against what it was when you last had it
 * open (`seen`). The open tab is seen as it is now; one never seen counts what it has as new, except
 * `quiet` ones (seen as they are the first time: the PRs and sessions you had before this one began).
 * `seen` comes back updated; `changed` when it did.
 */
export function freshTabs(sigs: Partial<Record<TabId, string>>, seen: Partial<Record<TabId, string>>, open: TabId | '', quiet: readonly TabId[] = []): { fresh: Set<TabId>; seen: Partial<Record<TabId, string>>; changed: boolean } {
  return freshOf(TAB_IDS, sigs, seen, open, quiet)
}

/** freshTabs for any row of tabs (`ids`, in order): the tab row's, the Artifacts tab's sub-tabs. */
export function freshOf<T extends string>(ids: readonly T[], sigs: Partial<Record<T, string>>, seen: Partial<Record<T, string>>, open: T | '', quiet: readonly T[] = []): { fresh: Set<T>; seen: Partial<Record<T, string>>; changed: boolean } {
  const next = { ...seen }
  const fresh = new Set<T>()
  for (const id of ids) {
    const sig = sigs[id]
    if (sig == null) continue
    if (id === open || (next[id] == null && quiet.includes(id))) next[id] = sig
    else if (sig !== (next[id] ?? '')) fresh.add(id)
  }
  return { fresh, seen: next, changed: JSON.stringify(next) !== JSON.stringify(seen) }
}

export type PanelCtx = {
  /** The other sessions running (app/sessions.ts otherRows), for its width and its rows' width. */
  others?: (width: number, rowWidth: number) => { header: Line; rows: Line[]; footer: Line; count: number } | undefined
  /** The tab open above the tab row ('' or none: folded), opening one (the open one again, or '', folds it). */
  tab?: TabId | ''
  openTab?: (id: TabId | '') => void
  /** The tabs with something new since you last opened them (a yellow • after their count). */
  freshTabs?: ReadonlySet<TabId>
  /** What the tabs have that needs you now (Waiting on you lists them), and ✕ on one (or dismiss all). */
  promoted?: Promoted[]
  drop?: (keys: string[]) => void
  /** Messages you saved to get back to later; a click goes to one, ✕ unsaves it. */
  saved?: readonly Saved[]
  openSaved?: (anchor: string) => void
  unsave?: (anchor: string) => void
  /** A click on `[image N]` in one of your messages: opens that image, when the app knows its file. */
  image?: (t: Turn) => (n: number) => (() => void) | undefined
  isResultsOnly: boolean
  isWorking: boolean
  /** The spinner's frame, for messages something is working on now. */
  spin?: string
  isFolded: boolean
  hscroll: number
  results: () => void
  fold: (folded: boolean) => void
  side: (delta: number) => void
  /** Unread replies, questions waiting on you, your latest messages. */
  box: Inbox
  openPart: (id: string) => void
  /** A question waiting on you: goes to it and starts your answer (a reply quoting it). */
  answer?: (id: string) => void
  /** Drops questions from Waiting on you without answering them (by part id). */
  dismiss: (ids: string[]) => void
  openMessage: (turn: Turn) => void
  /** Claude's own steps right now, in the chat. */
  openWork: () => void
  /** The message Alt+↑/↓ is on. */
  picked: string
  /** The picked message's row shows whole (wrapped onto more lines) when cut: while the box is empty or searching. */
  isPickGrown?: boolean
  /**
   * The rows shown whole (see rowKeyOf): the one a click on its mark opened (a ★ Saved message, an
   * agent). Never the pointer's: pointing at a row moves nothing.
   */
  grow?: string[]
  /** A click on a row's mark: shows it whole, with its details, or (open already) closes it. */
  toggleRow?: (key: string) => void
  /** The row under the pointer (see rowKeyOf): a PR's shows `✓ done` in place of its note, on the same line. */
  hover?: string
  /** Searching your messages: the query (null when not searching), and how to start. */
  query: string | null
  search: () => void
  /** The key to the marks, shown under the header of your recent messages. */
  isLegend: boolean
  legend: () => void
  next: () => void
  /** Marks replies read (✓ on an unread row, or all of them), or unread again. */
  readParts: (ids: string[]) => void
  unreadParts: (ids: string[]) => void
  /** The Unread box can show the replies you read last instead (newest read first). */
  readList: PartRef[]
  isReadTab: boolean
  readTab: (on: boolean) => void
  /** How much of Claude's work the chat shows. */
  work: Work
  setWork: (w: Work) => void
  agents: Agent[]
  /** Claude itself, while it works: the messages it is on and its latest step. */
  main?: { for: string[]; last: string; pulse?: Pulse }
  turnOf: (key: string) => Turn | undefined
  /** Opens an agent's own chat; which one is open. */
  openAgent: (id: string) => void
  agentView: string
  /** Asks Claude to continue an agent its Claude Code's exit stopped (see canContinue). */
  continueAgent?: (id: string) => void
  /** A click on one of your messages: the chat jumps to it, and it is the one Alt+→ answers from. */
  jumpTo: (turn: Turn) => void
  /** Opens one of your messages as a request: its whole chain. */
  openRequest: (turn: Turn) => void
  requestView: string
  /** Scheduled jobs to list (with the agent's name when one set it up), opening one, and which one is open. */
  jobs: { job: Job; by?: string }[]
  openJob: (toolId: string) => void
  jobView: string
  /**
   * The system's own scheduler (crontab, launchd agents), an inner tab beside Scheduled: given once this
   * session's Claude ran something there (or while the tab is open). Each entry, whether a call of Claude's added or changed it, and whether it is
   * Claude Code's own background service; a click opens one (its view is jobView's, as `sys:<key>`).
   */
  system?: {
    /** What the tab lists: this session's entries, or every one (isAll). */
    entries: { entry: SysEntry; isClaude?: boolean; isDaemon?: boolean }[]
    /** How many there are in all, and whether the tab lists them all; toggle switches. */
    all: number
    isAll: boolean
    toggle: () => void
    note?: string
    isTab: boolean
    tab: (on: boolean) => void
    open: (key: string) => void
  }
  /** Background shell commands to list (with the agent's name when one ran it), and opening one (its view is jobView's). */
  shells?: { shell: Shell; by?: string }[]
  openShell?: (id: string) => void
  /** Asks Claude to run a stopped or failed command again (see canRerun). */
  rerunShell?: (id: string) => void
  /** A topic's title (Not started shows it), and asking Claude to start on a request now. */
  topicTitle?: (id: string) => string | undefined
  startRequest?: (m: MessageRef) => void
  /**
   * ✕ on a Not started row: you dropped that request (Claude is told with your next message). While
   * `justDropped` is set, the section says so under its rows, with undo.
   */
  dropRequest?: (m: MessageRef) => void
  justDropped?: { undo: () => void }
  /**
   * The PRs you are reviewing (every one opened with /review, till marked done): `here` the
   * repositories this folder is (others are named with theirs); a click opens one, `✓ done` (on the
   * row under the pointer, `hover`, in place of its note) takes it off the list.
   */
  reviews?: { list: Reviewing[]; here: Set<string>; open: (url: string) => void; done: (url: string) => void; byClaude?: Map<string, number> }
  /**
   * What Claude made in this session (artifacts.ts), its own tab in the tab row, in sub-tabs:
   * Artifacts (published pages), Images, Links, Files. `sub`: the one shown (its rows; the first with
   * something when it has none), `fresh`: those with something new (•), `setSub`: a click on one.
   * `picked`: the row the keys are on (its actions show under it while the tab has the keys,
   * `isFocused`: a click on its mark gives them). `justRemoved`: shown in its place as "removed · undo"
   * for a moment. `restore`: "N removed · show", for the sub-tab shown.
   */
  artifacts?: {
    list: ArtList
    sub?: ArtSub
    fresh?: ReadonlySet<ArtSub>
    setSub: (s: ArtSub) => void
    isFocused: boolean
    picked?: string
    justRemoved?: string
    pick: (id: string) => void
    open: (a: Artifact) => void
    inChat: (a: Artifact) => void
    remove: (a: Artifact) => void
    undo: () => void
    restore: (s: ArtSub) => void
  }
  /** Where each section's box is scrolled to (by section id), and the rows the panel has. */
  scroll: Record<string, number>
  height: number
}

/** The button on a stopped or failed background command's row. */
const RERUN = '↻ run again'
/** The button on the row of an agent Claude Code's exit stopped. */
const CONTINUE = '▶ continue'

/** Your recent messages show at most this many rows; each section scrolls inside its own box. */
export const RECENT_ROWS = 20

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "14:05" today, "Mon 14:05" this week, "12 Nov" before. */
function stamp(at: number, now: number): string {
  const d = new Date(at)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (d.toDateString() === new Date(now).toDateString()) return hm
  if (now - at < 6 * 24 * 60 * 60 * 1000) return `${DAYS[d.getDay()]} ${hm}`
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}

const mark = { claude: '⏳', progress: '▶', me: '✋', done: '✓', failed: '✕', none: '○', lost: '⚠' } as const
/** A message whose request you dismissed from Not started: done, but not answered. */
const DROPPED = '⊘'
const markFg = { claude: C.cyan, progress: C.cyan, me: C.yellow, done: C.faint, failed: C.red, none: C.faint, lost: C.red } as const

/** What the marks of your messages mean (the ? in their header). A click anywhere on it closes it. */
function legendLines(width: number, close: () => void): Line[] {
  const item = (m: string, fg: number, what: string): Line => row(width, [{ text: `  ${m} `, style: { fg }, action: close }, { text: what, style: { fg: C.gray }, action: close }])
  return [
    item(mark.claude, markFg.claude, 'Claude is on it, no reply yet'),
    item(mark.progress, markFg.progress, 'replied, still owes work'),
    item('⠋', C.cyan, 'in progress: being worked on'),
    row(width, [{ text: '    Maya · task 2', style: { fg: C.cyan }, action: close }, { text: '  who is on it (Claude, an agent, bg)', style: { fg: C.gray }, action: close }]),
    item(mark.claude, markFg.claude, 'in queue: sent while Claude works, not taken up yet'),
    item(mark.me, markFg.me, 'waiting on you'),
    item(mark.done, C.gray, 'done'),
    item(mark.failed, markFg.failed, 'failed'),
    item(DROPPED, C.faint, 'dismissed: you dropped it'),
    item(mark.none, C.gray, 'not answered'),
    item('⚠', C.red, 'reply lost'),
    row(width, [{ text: '  ↩ ', style: { fg: C.faint }, action: close }, { text: 'replied  ', style: { fg: C.gray }, action: close }, { text: '↻ ', style: { fg: C.faint }, action: close }, { text: 'status', style: { fg: C.gray }, action: close }]),
    row(width, [{ text: '  mark: open chain · text: jump', style: { fg: C.faint }, action: close }]),
    // The panel's layout: what needs you on top, what you look up in the tab row at its foot.
    row(width, [{ text: '  tab row ', style: { fg: C.gray }, action: close }, { text: '(foot): click or Alt+1…5', style: { fg: C.faint }, action: close }]),
    item('•', C.yellow, 'new in a tab since you looked'),
  ]
}

/** What `row` had to cut, to lay it out again whole on more lines (see grownRows). */
type Cut = { width: number; left: Span[]; right: Span[] }
const cuts = new WeakMap<Line, Cut>()
/** The section row a panel line is (or is part of, when grown), as `PanelCtx.grow` names it: "recent:3". */
const rowKeys = new WeakMap<Line, string>()
export const rowKeyOf = (line: Line): string | undefined => rowKeys.get(line)
/** Lines of a grown row (its first and the ones under it), by line. */
const growns = new WeakSet<Line>()
/** Whether this line is part of a row shown grown (see grownRows). */
export const isGrownRow = (line: Line) => growns.has(line)
/** The row of the message Alt+↑/↓ picked. */
const picks = new WeakSet<Line>()
export const isPickedRow = (line: Line) => picks.has(line)

/** At most this many lines for a row shown whole; the rest of its words end in …. */
export const GROW_LINES = 3

/** A span made only of a mark and spaces (✓, ▶, ◐, the picked row's ›): what a grown row's words align after. */
const isLead = (sp: Span) => !/[\p{L}\p{N}]/u.test(sp.text) && cells(sp.text.trim()) <= 2

/**
 * A cut row laid out whole: its words wrapped onto up to GROW_LINES lines of its own width, those under
 * the first aligned under its words (after its marks), the time and ↩ kept on the first line at the right.
 * A row that was not cut is itself. Every line is exactly the row's width.
 */
export function grownRows(line: Line, max = GROW_LINES): Line[] {
  const cut = cuts.get(line)
  if (!cut) return [line]
  const { width, left, right } = cut
  const rightW = right.reduce((n, sp) => n + cells(sp.text), 0)
  let k = 0
  while (k < left.length - 1 && isLead(left[k]!)) k++
  const leadW = left.slice(0, k).reduce((n, sp) => n + cells(sp.text), 0)
  const rooms = [Math.max(1, width - leadW - rightW - (rightW ? 1 : 0)), Math.max(1, width - leadW)]
  // The words, a character at a time with the span (style, click) each came from.
  const chars = left.slice(k).flatMap(sp => [...sp.text.replace(/\s+/g, ' ')].map(ch => ({ ch, sp })))
  const out: Line[] = []
  let i = 0
  while (out.length < max && i < chars.length) {
    const room = rooms[out.length ? 1 : 0]!
    if (out.length) while (i < chars.length && chars[i]!.ch === ' ') i++
    let end = i
    let w = 0
    while (end < chars.length && w + charCells(chars[end]!.ch) <= room) w += charCells(chars[end++]!.ch)
    let piece = chars.slice(i, end)
    if (end < chars.length) {
      if (out.length === max - 1) {
        // The last line and still more: it ends in ….
        while (piece.length && piece.reduce((n, c) => n + charCells(c.ch), 0) + 1 > room) piece.pop()
        while (piece.length && piece.at(-1)!.ch === ' ') piece.pop()
        piece = [...piece, { ch: '…', sp: piece.at(-1)?.sp ?? chars[i]!.sp }]
        end = chars.length
      } else if (chars[end]!.ch !== ' ') {
        // Break at the last space, never inside a word (unless the word alone is longer than the line).
        const sp = piece.map(c => c.ch).lastIndexOf(' ')
        if (sp > 0) {
          piece = piece.slice(0, sp)
          end = i + sp
        }
      }
    }
    i = end
    while (piece.length && piece.at(-1)!.ch === ' ') piece.pop()
    // Back into spans: neighbours from the same span join again.
    const spans: Span[] = []
    let from: Span | undefined
    for (const c of piece) {
      if (from === c.sp) spans.at(-1)!.text += c.ch
      else spans.push({ ...c.sp, text: c.ch })
      from = c.sp
    }
    const used = spans.reduce((n, sp) => n + cells(sp.text), 0)
    const gap = { text: ' '.repeat(Math.max(0, room - used)) }
    out.push(out.length ? [{ text: ' '.repeat(leadW) }, ...spans, gap] : [...left.slice(0, k), ...spans, gap, ...(rightW ? [{ text: ' ', edge: true }, ...right] : [])])
  }
  return out.length ? out : [line]
}

/** One row: `left` fitted to the room `right` leaves, `right` flush with the edge. */
function row(width: number, left: Span[], right: Span[] = []): Line {
  const rightW = right.reduce((n, sp) => n + cells(sp.text), 0)
  let room = Math.max(1, width - rightW - (rightW ? 1 : 0))
  const out: Span[] = []
  let isCut = false
  for (const sp of left) {
    if (room <= 0) {
      isCut ||= !!sp.text.trim()
      break
    }
    const w = cells(sp.text)
    if (w <= room) {
      out.push(sp)
      room -= w
    } else {
      out.push({ ...sp, text: clip(sp.text, room) })
      isCut = true
      room = 0
    }
  }
  if (room > 0) out.push({ text: ' '.repeat(room) })
  // The gap before the time: a column's edge, for a terminal that reorders whole rows (see holdColumns).
  if (rightW) out.push({ text: ' ', edge: true }, ...right)
  if (isCut) cuts.set(out, { width, left, right })
  return out
}

const rule = (width: number): Line => [{ text: '─'.repeat(width), style: { fg: C.faint } }]

/** Drops the first `n` cells of a title when scrolled sideways. */
function slide(text: string, n: number): string {
  if (n <= 0) return text
  let skipped = 0
  const chars = [...text]
  let i = 0
  while (i < chars.length && skipped < n) skipped += cells(chars[i++]!)
  return '‹' + chars.slice(i).join('')
}

/** Under Not started, a few seconds after a dismissal: "dismissed: Claude is told with your next message · undo". */
function dropLine(width: number, undo: () => void): Line {
  const words: Span[] = [{ text: '  dismissed: ', style: { fg: C.gray } }, { text: 'Claude is told with your next message', style: { fg: C.faint } }]
  const end: Span[] = [{ text: ' · ', style: { fg: C.faint } }, { text: 'undo', style: { fg: C.cyan, bold: true }, action: undo }]
  const w = [...words, ...end].reduce((n, sp) => n + cells(sp.text), 0)
  return w <= width ? row(width, [...words, ...end]) : row(width, words, end.map(sp => ({ ...sp, text: sp.text.trimStart() })))
}

/** How long something has waited, in its largest unit: "40s", "12m", "3h", "2d". */
export function waited(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86_400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86_400)}d`
}

/**
 * Your requests Claude still owes work on with nothing on them right now: in progress, not active,
 * and not among the messages `onIt` (running agents', and Claude's turn's). Longest waiting first.
 */
export function notStarted(messages: MessageRef[], onIt: ReadonlySet<string>): MessageRef[] {
  // One row per request: its messages (a follow-up merged into it) are the same task, shown by its newest.
  const byHome = new Map<string, MessageRef>()
  for (const m of messages) {
    if (m.state !== 'progress' || m.active || onIt.has(m.turn.key)) continue
    const home = m.homeId ?? m.topicId ?? m.turn.key
    const was = byHome.get(home)
    if (!was || m.turn.at > was.turn.at) byHome.set(home, m)
  }
  return [...byHome.values()].sort((a, b) => a.updatedAt - b.updatedAt)
}

/**
 * A section of the panel: its header, its rows (in a box that scrolls), a footer under the box, and
 * the most rows it shows. `extra`: a second row for some rows (by index), shown only when the panel
 * has room. `keys`: each row's key (rowKeyOf, `PanelCtx.grow`), where rows aren't known by their index
 * (several lines of one item share its key). `focus`: rows (first, last) kept in the box.
 */
type PanelSection = { id: string; header: Line[]; rows: Line[]; footer?: Line[]; cap: number; extra?: (Line | undefined)[]; keys?: (string | undefined)[]; focus?: [number, number] }

/** Each kind's mark and colour in the Artifacts tab. */
export const ART_ICON: Record<ArtKind, { ch: string; fg: number }> = {
  diagram: { ch: '◇', fg: C.cyan },
  chart: { ch: '▥', fg: C.green },
  image: { ch: '▣', fg: C.blue },
  shot: { ch: '▢', fg: C.gray },
  page: { ch: '◈', fg: C.claude },
  link: { ch: '↗', fg: C.blue },
  doc: { ch: '▤', fg: C.yellow },
}

/** Each sub-tab's name in its row: its word, and its mark alone (for a narrow panel). */
const SUB_WORDS: Record<ArtSub, readonly [string, string]> = {
  artifacts: ['Artifacts', '◈'],
  images: ['Images', '▢'],
  links: ['Links', '↗'],
  files: ['Files', '▤'],
}
/** The sub-tab row's forms, widest first: words (or the open one's word, the others' marks, or marks alone), and the separator. */
const SUB_FORMS: { word: 'all' | 'open' | 'none'; sep: string }[] = [
  { word: 'all', sep: ' · ' },
  { word: 'all', sep: ' ' },
  { word: 'open', sep: ' ' },
  { word: 'none', sep: ' ' },
]

/**
 * The Artifacts tab's sub-tab row, one line `width` wide: each sub-tab with something, its count
 * (`Artifacts 2 · Images 3 · Links 4 · Files 1`), the open one highlighted, a yellow • after one with
 * something new. Narrower, the separators go, then the words but the open one's, then that one too
 * (`◈ 2 ▢ 3 ↗ 4 ▤ 1`).
 */
export function subRow(subs: { id: ArtSub; count: number; isNew?: boolean }[], open: ArtSub, width: number, click: (s: ArtSub) => void): Line {
  const build = (f: (typeof SUB_FORMS)[number]): Span[] => {
    const out: Span[] = [{ text: ' ' }]
    subs.forEach((t, i) => {
      const isOpen = t.id === open
      if (i) out.push({ text: f.sep, style: { fg: C.faint } })
      const w = SUB_WORDS[t.id][f.word === 'all' || (f.word === 'open' && isOpen) ? 0 : 1]
      const label = `${w} ${t.count}`
      out.push({ text: isOpen ? ` ${label} ` : label, style: isOpen ? { bold: true, inverse: true } : { fg: C.gray }, action: () => click(t.id) })
      if (t.isNew && !isOpen) out.push({ text: '•', style: { fg: C.yellow, bold: true }, action: () => click(t.id) })
    })
    return out
  }
  const fits = (l: Span[]) => l.reduce((n, x) => n + cells(x.text), 0) <= width
  for (const f of SUB_FORMS) {
    const l = build(f)
    if (fits(l)) return row(width, l)
  }
  return row(width, build(SUB_FORMS.at(-1)!))
}

/**
 * The Artifacts tab: a row of sub-tabs (Artifacts, Images, Links, Files: those with something, each
 * with its count) under its title, and the open one's rows, newest first, with the time and ↩ (to the
 * reply) at the right; narrow, only ↩. The picked row, while the tab has the keys (a click on its mark
 * gives them), shows whole, with what it is under it and its actions: ↗ open, ↩ in chat, ✕ remove. The
 * pointer on a row changes nothing. One just removed says so in its place, with undo; those removed
 * before from this sub-tab are counted under the list, a click brings them back.
 */
function artifactsSection(a: NonNullable<PanelCtx['artifacts']>, width: number, isNarrow: boolean, header: Line[], hscroll: number, now: number): PanelSection {
  const iw = width - 1
  const subs = subsWith(a.list)
  const sub = a.sub && subs.includes(a.sub) ? a.sub : subs[0]!
  const has = (s: ArtSub) => a.list.items[s].filter(x => x.id !== a.justRemoved).length
  const tabs = subRow(subs.map(s => ({ id: s, count: has(s), isNew: !!a.fresh?.has(s) })), sub, width, a.setSub)
  const sel = a.isFocused ? a.picked : undefined
  const rows: Line[] = []
  const keys: (string | undefined)[] = []
  let focus: [number, number] | undefined
  const push = (l: Line, key?: string) => {
    rows.push(l)
    keys.push(key)
  }
  const item = (x: Artifact) => {
    if (a.justRemoved === x.id) {
      push(row(iw, [{ text: '   ' }, { text: x.title, style: { fg: C.faint, italic: true } }], [{ text: 'removed · ', style: { fg: C.gray } }, { text: 'undo', style: { fg: C.cyan, bold: true }, action: a.undo }]), x.id)
      return
    }
    const isSel = sel === x.id
    const icon = ART_ICON[x.kind]
    const pick = () => a.pick(x.id)
    const open = () => a.open(x)
    const back = () => a.inChat(x)
    const right: Span[] = isNarrow ? [{ text: '↩', style: { fg: C.cyan }, action: back }] : [{ text: stamp(x.at, now), style: { fg: C.faint }, action: pick }, { text: ' ' }, { text: '↩', style: { fg: C.cyan }, action: back }]
    const line = row(iw, [
      { text: isSel ? '▸' : ' ', style: { fg: C.blue, bold: true }, action: pick },
      { text: `${icon.ch} `, style: { fg: icon.fg }, action: pick },
      { text: slide(x.title, isSel ? 0 : hscroll), style: isSel ? { bold: true, fg: C.blue } : {}, action: open },
    ], right)
    if (!isSel) return push(line, x.id)
    const from = rows.length
    for (const l of grownRows(line)) push(l, x.id)
    push(row(iw, [{ text: '   ' }, { text: isNarrow ? x.detail.replace(/^.*· /, '') : x.detail, style: { fg: C.gray }, action: open }]), x.id)
    const sep = isNarrow ? ' ' : '   '
    push(row(iw, [
      { text: '   ' },
      { text: '↗ open', style: { fg: C.cyan, bold: true }, action: open },
      { text: sep },
      { text: isNarrow ? '↩ chat' : '↩ in chat', style: { fg: C.cyan }, action: back },
      { text: sep },
      { text: '✕ remove', style: { fg: C.gray }, action: () => a.remove(x) },
    ]), x.id)
    focus = [from, rows.length - 1]
  }
  const items = a.list.items[sub]
  items.forEach(item)
  if (sub === 'files' && items.length) push(row(iw, [{ text: '   ' }, { text: isNarrow ? 'created · docs only' : 'created by Claude · no code', style: { fg: C.faint, italic: true } }]))
  if (!rows.length) push(row(iw, [{ text: '   nothing left to show', style: { fg: C.faint, italic: true } }]))
  const removed = a.list.removed[sub]
  return {
    id: 'artifacts',
    cap: 16,
    header: [...header, tabs],
    rows,
    keys,
    ...(focus ? { focus } : {}),
    ...(removed ? { footer: [row(width, [{ text: `    ${removed} removed · `, style: { fg: C.faint } }, { text: 'show', style: { fg: C.gray }, action: () => a.restore(sub) }])] } : {}),
  }
}

export type PanelList = { start: number; end: number; total: number; max: number }

/** A tab in the tab row: how many it has, and whether something is new there since you last opened it. */
export type TabInfo = { id: TabId; count: number; isNew?: boolean }
const CLOSE = '✕ close'
/** Each tab's name in the row: its word, a shorter one, and a mark alone (for a narrow panel). */
const TAB_WORDS: Record<TabId, readonly [string, string, string]> = {
  saved: ['★', '★', '★'],
  artifacts: ['Artifacts', 'Art', '◇'],
  prs: ['PRs', 'PRs', '⇄'],
  scheduled: ['⏰', '⏰', '⏰'],
  sessions: ['Sessions', 'Sess', '◎'],
}
/** The row's forms, widest first: which name, whether a mark keeps a space before its count, the separator. */
const TAB_FORMS: { word: 0 | 1 | 2; gap: boolean; sep: string }[] = [
  { word: 0, gap: true, sep: ' · ' },
  { word: 1, gap: true, sep: ' · ' },
  { word: 1, gap: false, sep: ' · ' },
  { word: 1, gap: false, sep: ' ' },
  { word: 2, gap: false, sep: ' ' },
]

/**
 * The tab row, one line `width` wide: each tab's name and count (`★ 2 · Artifacts 4 · PRs 2 · ⏰ 1 ·
 * Sessions 2`), the open one highlighted, a yellow • after one with something new. Narrower, the
 * words go short, then the spaces, then only marks are left; still too wide, the tabs before the open
 * one go first (‹ says some are left out), then the end is cut.
 */
export function tabRow(tabs: TabInfo[], open: TabId | '', width: number, click: (id: TabId) => void): Line {
  const build = (f: (typeof TAB_FORMS)[number], from = 0): Span[] => {
    const out: Span[] = from ? [{ text: '‹ ', style: { fg: C.faint }, action: () => click(tabs[from - 1]!.id) }] : []
    tabs.slice(from).forEach((t, i) => {
      if (i) out.push({ text: f.sep, style: { fg: C.faint } })
      const w = TAB_WORDS[t.id][f.word]
      const label = `${w}${[...w].length > 1 || f.gap ? ' ' : ''}${t.count}`
      const isOpen = t.id === open
      out.push({ text: isOpen ? ` ${label} ` : label, style: isOpen ? { bg: C.cyan, fg: 16, bold: true } : { fg: C.gray }, action: () => click(t.id) })
      if (t.isNew && !isOpen) out.push({ text: '•', style: { fg: C.yellow, bold: true }, action: () => click(t.id) })
    })
    return out
  }
  const fits = (l: Span[]) => l.reduce((n, x) => n + cells(x.text), 0) <= width
  for (const f of TAB_FORMS) {
    const l = build(f)
    if (fits(l)) return row(width, l)
  }
  const last = TAB_FORMS.at(-1)!
  const at = tabs.findIndex(t => t.id === open)
  for (let from = 1; from <= at; from++) {
    const l = build(last, from)
    if (fits(l)) return row(width, l)
  }
  return row(width, build(last, Math.max(0, at)))
}

/**
 * The panel's lines, `head` of them pinned at the top and `foot` at the bottom (the open tab and the
 * tab row), the rest between them; where each section's box is (`lists`), and the tabs the row shows.
 */
export function panelLines(p: PanelCtx, width: number): { lines: Line[]; head: number; foot: number; lists?: Record<string, PanelList>; tabs: TabId[] } {
  /** The clicks on a message's [image N] markers. */
  const imagesOf = (t: Turn | undefined) => (t ? p.image?.(t) : undefined)
  if (p.isFolded || width < MIN_FULL) {
    const open = () => p.fold(false)
    const L: Line[] = [
      row(width, [{ text: '≡', style: { bold: true, fg: C.cyan }, action: open }], [
        p.isWorking ? { text: '●', style: { fg: C.cyan } } : { text: '○', style: { fg: C.faint } },
      ]),
      rule(width),
    ]
    if (p.box.unread.length) L.push(row(width, [{ text: '●', style: { fg: C.magenta }, action: p.next }], [{ text: String(p.box.unread.length), style: { fg: C.magenta, bold: true }, action: p.next }]))
    const asks = p.box.waiting.length + (p.promoted?.length ?? 0)
    if (asks) {
      const first = () => (p.box.waiting.length ? p.openPart(p.box.waiting[0]!.id) : p.promoted![0]!.open())
      L.push(row(width, [{ text: '✋', action: first }], [{ text: String(asks), style: { fg: C.yellow, bold: true }, action: first }]))
    }
    const saved = p.saved ?? []
    if (saved.length) {
      const last = () => p.openSaved?.(saved.at(-1)!.anchor)
      L.push(row(width, [{ text: '★', style: { fg: C.yellow }, action: last }], [{ text: String(saved.length), style: { fg: C.yellow, bold: true }, action: last }]))
    }
    const running = p.agents.filter(a => a.state === 'running').length
    if (running) L.push(row(width, [{ text: '◐', style: { fg: C.cyan } }], [{ text: String(running), style: { fg: C.cyan, bold: true } }]))
    const live = p.jobs.filter(x => x.job.state === 'scheduled').length
    if (live) L.push(row(width, [{ text: '⏰', style: { fg: C.yellow }, action: () => p.openJob(p.jobs.find(x => x.job.state === 'scheduled')!.job.toolId) }], [{ text: String(live), style: { fg: C.yellow, bold: true } }]))
    const bg = (p.shells ?? []).filter(x => x.shell.state === 'running')
    if (bg.length) L.push(row(width, [{ text: '$', style: { fg: C.cyan, bold: true }, action: () => p.openShell?.(bg[0]!.shell.id) }], [{ text: String(bg.length), style: { fg: C.cyan, bold: true } }]))
    // The PRs you are reviewing: how many are open; a click opens the newest.
    const prs = shownReviews(p.reviews?.list ?? [])
    if (prs.length) {
      const first = () => p.reviews!.open(prs[0]!.url)
      L.push(row(width, [{ text: '⇄', style: { fg: C.cyan, bold: true }, action: first }], [{ text: String(prs.filter(x => x.state === 'OPEN').length || prs.length), style: { fg: C.cyan, bold: true }, action: first }]))
    }
    if (p.box.unread.length || asks || saved.length || running || live || bg.length || prs.length) L.push(rule(width))
    return { lines: L, head: 2, foot: 0, tabs: [] }
  }

  const L: Line[] = []
  // A narrow panel (PANEL_NARROW) keeps the words: times beside them go first, whole.
  const isNarrow = width < 30
  L.push(row(width, [{ text: '≡ Overview', style: { bold: true, fg: C.cyan }, action: () => p.fold(true) }], [
    p.isWorking ? { text: '● working', style: { fg: C.cyan } } : { text: '○ idle', style: { fg: C.faint } },
  ]))
  L.push(row(width, [
    { text: 'show ', style: { fg: C.gray } },
    { text: ' all ', style: p.isResultsOnly ? { fg: C.gray } : { bold: true, inverse: true }, action: p.results },
    { text: ' ' },
    { text: ' results ', style: p.isResultsOnly ? { bold: true, inverse: true } : { fg: C.gray }, action: p.results },
  ], [
    { text: '‹', style: { fg: p.hscroll > 0 ? C.cyan : C.faint, bold: true }, action: () => p.side(-6) },
    { text: ' ' },
    { text: '›', style: { fg: C.cyan, bold: true }, action: () => p.side(6) },
  ]))
  // Claude's work: one folded line, file changes as diffs, or every step with its output.
  const choice = (w: Work, label: string): Span => ({ text: ` ${label} `, style: p.work === w ? { bold: true, inverse: true } : { fg: C.gray }, action: () => p.setWork(w) })
  const gap: Span[] = isNarrow ? [] : [{ text: ' ' }]
  L.push(row(width, [{ text: 'work ', style: { fg: C.gray } }, choice('folded', 'folded'), ...gap, choice('edits', 'edits'), ...gap, choice('all', 'all')]))
  L.push(rule(width))
  const head = L.length

  // Every section scrolls on its own, inside a box no taller than it needs; the heights are fitted to
  // the panel so the panel itself never has to scroll. The wheel over a section moves that section.
  const iw = width - 1 // a section row: one column for its scrollbar, then this
  /** `extra`: a second row for some rows (by index), shown only when the panel has room for them. */
  type Section = PanelSection
  const sections: Section[] = []
  const now = Date.now()
  const { unread, waiting, messages } = p.box
  const item = (lead: Span, text: string, action: () => void, dim = false, right: Span[] = []): Line =>
    row(iw, [lead, { text: slide(text, p.hscroll), style: { dim }, action }], right)

  // ---- Waiting on you: Claude's questions, then what the tabs have that needs you now (a PR's failed
  // check or new comment, another session waiting on you).
  const promoted = p.promoted ?? []
  if (waiting.length || promoted.length) {
    const all = waiting.length + promoted.length
    sections.push({
      id: 'waiting',
      cap: 5,
      header: [row(width, [{ text: 'Waiting on you', style: { bold: true, fg: C.yellow } }], [{ text: String(all), style: { fg: C.yellow, bold: true } }])],
      // ✕ on the left dismisses one: you won't answer it, and Claude is told not to wait. A click on the
      // question goes to it and starts your answer, as its ↩ answer does. One from a tab: ✕ drops it
      // from here (it stays in its tab), a click goes where its tab's row would.
      rows: [
        ...waiting.map(w => row(iw, [
          { text: ' ✕', style: { fg: C.gray }, action: () => p.dismiss([w.id]) },
          { text: ' ✋ ', style: { fg: C.yellow }, action: () => (p.answer ?? p.openPart)(w.id) },
          { text: slide(w.question, p.hscroll), action: () => (p.answer ?? p.openPart)(w.id) },
        ])),
        ...promoted.map(x => row(iw, [
          { text: ' ✕', style: { fg: C.gray }, action: () => p.drop?.([x.key]) },
          { text: ` ${x.mark} `, style: { fg: x.fg }, action: x.open },
          { text: slide(x.text, p.hscroll), action: x.open },
        ])),
      ],
      ...(all > 1 ? { footer: [row(width, [{ text: '    dismiss all', style: { fg: C.gray }, action: () => {
        if (waiting.length) p.dismiss(waiting.map(w => w.id))
        if (promoted.length) p.drop?.(promoted.map(x => x.key))
      } }])] } : {}),
    })
  }

  // ---- Replies you haven't read, or (its other tab) the ones you read last.
  const readTabs: Span[] = [
    { text: 'Unread', style: p.isReadTab ? { fg: C.gray } : { bold: true, fg: unread.length ? C.magenta : undefined, underline: true }, action: () => (p.isReadTab ? p.readTab(false) : p.next()) },
    { text: '  ' },
    { text: 'Read', style: p.isReadTab ? { bold: true, underline: true } : { fg: C.gray }, action: () => p.readTab(true) },
  ]
  if (p.isReadTab)
    sections.push({
      id: 'read',
      cap: 6,
      header: [row(width, readTabs, [{ text: p.readList.length ? 'newest first' : 'none yet', style: { fg: C.faint } }])],
      // A click opens it again; ● on the left makes it unread.
      rows: p.readList.map(r => row(iw, [
        { text: ' ●', style: { fg: C.faint }, action: () => p.unreadParts([r.id, ...(r.also ?? [])]) },
        { text: ' ✓ ', style: { fg: C.faint }, action: () => p.openPart(r.id) },
        { text: slide(r.preview, p.hscroll), style: { fg: C.gray }, action: () => p.openPart(r.id) },
      ], [{ text: stamp(r.turn.at + (r.turn.durationMs ?? 0), now), style: { fg: C.faint }, action: () => p.openPart(r.id) }])),
    })
  else sections.push({
    id: 'unread',
    cap: 6,
    header: [row(width, readTabs,
      unread.length ? [{ text: `${unread.length} `, style: { fg: C.magenta, bold: true }, action: p.next }, { text: 'next ▸', style: { fg: C.magenta }, action: p.next }] : [{ text: 'none', style: { fg: C.faint } }])],
    // ✓ on the left marks one read, without opening it.
    rows: unread.map(u => row(iw, [
      { text: ' ✓', style: { fg: C.green }, action: () => p.readParts([u.id, ...(u.also ?? [])]) },
      { text: ' ● ', style: { fg: C.magenta }, action: () => p.openPart(u.id) },
      { text: slide(u.preview, p.hscroll), action: () => p.openPart(u.id) },
    ])),
    ...(unread.length > 1 ? { footer: [row(width, [{ text: '    mark all read', style: { fg: C.gray }, action: () => p.readParts(unread.flatMap(u => [u.id, ...(u.also ?? [])])) }])] } : {}),
  })

  // ---- Who is working on what: Claude itself, then (a section of their own) the agents it started,
  // each with the messages it is on, and under each the background commands and Monitors it started
  // (Bash run_in_background): what each runs, how long, how it ended. A click opens its command and its
  // output so far. One whose owner isn't listed is under Claude.
  // One an exit stopped stays a day: it may be continued.
  // Working ones on top: see agentOrder.
  const shownAgents = agentOrder(p.agents.filter(a => a.state === 'running' || now - (a.endedAt ?? now) < (a.cut && a.state === 'stopped' ? 24 * 3_600_000 : AGENT_KEEP_MS)))
  /** Under each worker: the message it is on (a click goes to that message, for context) and its latest step. */
  const about = (rows: Line[], keys: string[], last: string, dim: boolean, openLast: () => void) => {
    const turns = keys.map(p.turnOf).filter((t): t is Turn => !!t)
    const toMessage = () => turns[0] && p.openMessage(turns[0])
    const msg = turns.length ? `↳ “${preview(turns[0]!.text, 60)}”${turns.length > 1 ? ` +${turns.length - 1}` : ''}` : ''
    if (msg) rows.push(row(iw, [{ text: '   ' }, ...imageSpans(slide(msg, p.hscroll), imagesOf(turns[0]), { fg: C.gray, dim, underline: true }, toMessage)]))
    if (last) rows.push(row(iw, [{ text: '   ' }, { text: slide(`· ${last}`, p.hscroll), style: { fg: C.faint }, action: openLast }]))
  }
  // One section for everyone working: Claude first, then each agent it started (working ones first: agentOrder), by name and role.
  // Each one's lines share its key ('main', else the agent's id): a click on its mark, when any of them
  // is cut, shows them whole (again closes them); else the mark opens it, as the rest of its row does.
  const shells = p.shells ?? []
  const listed = new Set(shownAgents.map(a => a.id))
  const shellsOf = (owner: string | undefined) => shells.filter(x => (owner ? x.shell.by === owner : !x.shell.by || !listed.has(x.shell.by)))
  if (p.main || shownAgents.length || shells.length) {
    const rows: Line[] = []
    const keys: string[] = []
    /**
     * A background command under whoever started it: `└`, its mark, what it runs, how long or how it
     * ended; stopped or failed, ↻ run again under it. `isWaitedOn`: an agent waits on it, so its command
     * line shows under it while it runs (when the row shows its description).
     */
    const shellRows = (list: typeof shells, isWaitedOn = false) => {
      for (const { shell: s } of list) {
        const go = () => p.openShell?.(s.id)
        const isOn = p.jobView === s.id
        const isRunning = s.state === 'running'
        const icon = isRunning ? { t: '◐', fg: C.cyan } : s.state === 'done' ? { t: '✓', fg: C.green } : s.state === 'failed' ? { t: '✕', fg: C.red } : { t: '■', fg: C.gray }
        // Its ◐ says it runs: how long, in its largest unit; ended, how and when (the exit code is in its view).
        // (Its state in words only when its name still fits beside them: its mark says it too.)
        const when = `${waited(now - (s.endedAt ?? now))} ago`
        const right = isRunning ? waited(now - s.startedAt) : !isNarrow && 6 + cells(shellName(s, 80)) + 1 + cells(`${s.state} ${when}`) <= iw ? `${s.state} ${when}` : when
        rows.push(row(iw, [
          { text: isOn ? '  ▸ ' : '  └ ', style: { fg: isOn ? C.cyan : C.faint }, action: go },
          { text: `${icon.t} `, style: { fg: icon.fg }, action: go },
          { text: slide(shellName(s, 80), p.hscroll), style: { bold: isOn, dim: !isRunning && !isOn, fg: isOn ? C.cyan : isRunning ? undefined : C.gray }, action: go },
        ], [{ text: right, style: { fg: isRunning ? C.cyan : s.state === 'failed' ? C.red : C.faint }, action: go }]))
        const cmd = s.command.trim().split('\n')[0]!
        if (isWaitedOn && isRunning && cmd && s.description.trim()) rows.push(row(iw, [{ text: '      ' }, { text: slide(`$ ${cmd}`, p.hscroll), style: { fg: C.faint }, action: go }]))
        // Stopped or failed: ↻ run again under it, beside what it ran and how long, when the row has room.
        if (canRerun(s) && p.rerunShell && iw >= 6 + RERUN.length + 1) {
          const sub = [s.description.trim() && cmd && `$ ${cmd}`, s.endedAt ? `ran ${ago(s.endedAt - s.startedAt)}` : ''].filter(Boolean).join(' · ')
          rows.push(row(iw, [{ text: '      ' }, ...(sub && iw >= 6 + RERUN.length + 2 + 8 ? [{ text: slide(sub, p.hscroll), style: { fg: C.faint }, action: go }] : [])], [{ text: RERUN, style: { fg: C.cyan, bold: true }, action: () => p.rerunShell!(s.id) }]))
        }
      }
    }
    /** Keys the lines pushed since `from` as `key`; its mark (a span of its first line) opens them whole when one is cut. */
    const own = (from: number, key: string, mark: Span) => {
      while (keys.length < rows.length) keys.push(key)
      if (p.toggleRow && rows.slice(from).some(l => cuts.has(l))) mark.action = () => p.toggleRow!(`agents:${key}`)
    }
    // Claude itself opens its own live view.
    const open = p.openWork
    // Its note never pushes "Claude (lead)" out: the long one when it fits, else the short one, else how long.
    const onN = p.main?.for.length ? ` · on ${p.main.for.length} message${p.main.for.length > 1 ? 's' : ''}` : ''
    const leadNotes = !p.main ? ['idle'] : [pulseText(p.main.pulse, now, 'working'), pulseText(p.main.pulse, now, 'working', true), p.main.pulse ? ago(now - p.main.pulse.since) : 'working']
    const leadNote = leadNotes.find(t => 4 + cells('Claude (lead)') + cells(onN) + 1 + cells(t) <= iw) ?? leadNotes.at(-1)!
    const leadMark: Span = { text: '✻ ', style: { fg: C.claude }, action: open }
    rows.push(row(iw, [
      { text: p.agentView === 'main' ? '▸' : ' ', style: { fg: C.claude }, action: open },
      leadMark,
      { text: 'Claude', style: { bold: true }, action: open },
      { text: ' (lead)', style: { fg: C.faint }, action: open },
      // While it works: how many of your messages its turn is on.
      { text: onN, style: { fg: C.magenta }, action: open },
    ], [{ text: leadNote, style: { fg: p.main?.pulse?.kind === 'quiet' || p.main?.pulse?.kind === 'you' ? C.yellow : p.main ? C.cyan : C.faint }, action: open }]))
    if (p.main) about(rows, p.main.for, p.main.last, false, open)
    shellRows(shellsOf(undefined))
    own(0, 'main', leadMark)
    // One waiting on its own background work (its turn stopped, its CI watch or merge script runs on)
    // is still at work: counted apart, and listed with what it waits on.
    const waitingN = shownAgents.filter(isWaiting).length
    const running = shownAgents.filter(a => a.state === 'running' && !a.waiting).length + (p.main ? 1 : 0)
    for (const a of shownAgents) {
      const waits = isWaiting(a)
      const icon = waits ? { t: '◷', fg: C.blue } : a.state === 'running' ? { t: '◐', fg: C.cyan } : a.state === 'done' ? { t: '✓', fg: C.green } : a.state === 'failed' ? { t: '✕', fg: C.red } : { t: '■', fg: C.gray }
      // The agent itself opens its own chat: what it was asked, what it did, what it handed back.
      const open = () => p.openAgent(a.id)
      const isOn = p.agentView === a.id
      // Running: the tool it waits on, else how long since its last step; quiet (yellow) after QUIET_MS.
      const pulse = a.state === 'running' && !waits ? pulseOf(a, now) : undefined
      const tasks = a.tasks.length
      // Several tasks: how many run now (more than one), else how many it was given.
      const runningTasks = a.state === 'running' ? a.tasks.filter(t => t.state === 'running').length : 0
      const taskNote = runningTasks > 1 ? ` · ${runningTasks} tasks running` : tasks > 1 ? ` · ${tasks} tasks` : ''
      // The long note only when the name and what it does still fit whole beside it.
      const named = 4 + cells(who(a, p.agents)) + cells(taskNote) + cells(` · ${a.name}`) + (a.isBackground ? 3 : 0)
      // Else the short one, else (a tool) just how long; quiet always says so.
      const fits = (t: string) => named + 1 + cells(t) <= iw
      const notes = pulse ? [pulseText(pulse, now), pulseText(pulse, now, undefined, true), ago(now - pulse.since)] : []
      // Waiting: says so, and for how long (its name shortens first); narrow, its ◷ says it waits.
      const waited = waits ? ago(now - a.waiting!.since) : ''
      // Narrow: its mark says how it ended, the note only when.
      const right = waits ? (isNarrow ? waited : `waiting ${waited}`) : !pulse ? `${isNarrow ? '' : `${a.state} `}${ago(now - (a.endedAt ?? now))} ago` : pulse.kind === 'quiet' ? notes[0]! : notes.find(fits) ?? notes[2]!
      const from = rows.length
      const agentMark: Span = { text: `${icon.t} `, style: { fg: icon.fg }, action: open }
      rows.push(row(iw, [
        { text: isOn ? '▸' : ' ', style: { fg: C.magenta }, action: open },
        agentMark,
        { text: who(a, p.agents), style: { bold: a.state === 'running' || isOn, dim: a.state !== 'running' && !isOn, fg: isOn ? C.magenta : undefined }, action: open },
        // Several tasks (Claude sent it more work): how many, before the first one's name.
        { text: taskNote, style: { fg: C.magenta, dim: a.state !== 'running' }, action: open },
        { text: slide(` · ${a.name}`, p.hscroll), style: { fg: C.gray, dim: a.state !== 'running' }, action: open },
        { text: a.isBackground ? ' bg' : '', style: { fg: C.faint } },
      ], [{ text: right, style: { fg: pulse?.kind === 'quiet' ? C.yellow : pulse ? C.cyan : waits ? C.blue : C.faint } }]))
      const last = waits ? '' : a.state === 'running' ? (a.last ? `${a.last}${a.steps > 1 ? ` (${a.steps} steps)` : ''}` : 'starting') : ''
      if (tasks > 1) {
        // The task it is on (the newest running one, else the last it had); its messages are in its view.
        const n = currentTask(a)
        rows.push(row(iw, [{ text: '   ' }, { text: slide(`↳ task ${n + 1} of ${tasks}: ${a.tasks[n]!.title}`, p.hscroll), style: { fg: C.gray, dim: a.state !== 'running' }, action: open }]))
        about(rows, [], last, false, open)
      } else about(rows, a.for, last, a.state !== 'running', open)
      // Waiting: its own words as it stopped ("waiting · I'll wait for CI to finish."), in its ◷'s color.
      if (waits) rows.push(row(iw, [{ text: '   ' }, { text: slide(`waiting · ${a.waiting!.note || 'on its own background work'}`, p.hscroll), style: { fg: C.blue }, action: open }]))
      // Stopped by Claude Code's exit (a /reload): say so, and offer to go on. ▶ continue is on the
      // right, so it stays whole when the row is cut; where the words don't fit beside it, only what
      // stopped it (the ■ above says stopped), and a row cut even so shows whole once its mark is clicked.
      if (a.state === 'stopped' && a.cut) {
        const go = canContinue(a) && p.continueAgent ? [{ text: CONTINUE, style: { fg: C.cyan, bold: true }, action: () => p.continueAgent!(a.id) }] : []
        const room = iw - 3 - (go.length ? cells(CONTINUE) + 1 : 0)
        const label = cells(cutLabel(a)) <= room ? cutLabel(a) : cutCause(a)
        rows.push(row(iw, [{ text: '   ' }, { text: label, style: { fg: C.gray }, action: open }], go))
      }
      shellRows(shellsOf(a.id), waits)
      own(from, a.id, agentMark)
    }
    const stopped = shownAgents.filter(a => a.state === 'stopped' && a.cut).length
    const liveShells = shells.filter(x => x.shell.state === 'running').length
    sections.push({
      id: 'agents',
      cap: 12,
      header: [row(width, [{ text: 'Agents', style: { bold: true, fg: C.magenta } }], [{ text: waitingN ? waitingHead(running, waitingN, width - cells('Agents') - 1) : running ? `${running} working` : liveShells ? `${liveShells} in background` : stopped ? `${stopped} stopped` : 'all done', style: { fg: running || waitingN || liveShells ? C.cyan : stopped ? C.gray : C.faint } }])],
      rows,
      keys,
    })
  }

  // ---- Not started: requests Claude still owes work on, with nothing on them now (no running agent
  // or background command is for them, and Claude's turn isn't on them). Oldest wait first.
  const onIt = new Set([
    ...p.agents.filter(a => a.state === 'running').flatMap(a => a.for),
    ...(p.shells ?? []).filter(x => x.shell.state === 'running').flatMap(x => x.shell.for),
    ...(p.main?.for ?? []).flatMap(k => [k, p.turnOf(k)?.aboutRequest ?? '']),
  ])
  const idle = notStarted(messages, onIt)
  if (idle.length || p.justDropped)
    sections.push({
      id: 'notstarted',
      cap: 5,
      header: [row(width, [{ text: 'Not started', style: { bold: true, fg: C.yellow } }], idle.length ? [{ text: String(idle.length), style: { fg: C.yellow, bold: true } }] : [])],
      rows: idle.map(m => {
        const open = () => p.openRequest(m.turn)
        const drop = p.dropRequest ? () => p.dropRequest!(m) : undefined
        const title = (m.homeId && p.topicTitle?.(m.homeId)) || (m.topicId && p.topicTitle?.(m.topicId)) || preview(m.turn.text, 200)
        return row(iw, [
          // ✕ on the left drops it, as on a question waiting on you.
          ...(drop ? [{ text: ' ✕', style: { fg: C.gray }, action: drop }] : []),
          { text: ' ▷ ', style: { fg: C.yellow }, action: open },
          ...imageSpans(slide(title, p.hscroll), imagesOf(m.turn), undefined, open),
        ], [
          // Claude idle: ▶ start begins it now. Claude busy: + queue sends it to wait its turn (Claude reads
          // it at its next step). ✕ dismiss beside it (narrow, the ✕ on the left alone), then how long.
          ...(p.startRequest ? [p.isWorking ? { text: '+ queue', style: { fg: C.gray }, action: () => p.startRequest!(m) } : { text: '▶ start', style: { fg: C.cyan }, action: () => p.startRequest!(m) }] : []),
          ...(drop && !isNarrow ? [{ text: '✕ dismiss', style: { fg: C.gray }, action: drop }] : []),
          ...(isNarrow ? [] : [{ text: waited(now - m.updatedAt), style: { fg: C.faint }, action: open }]),
        ].flatMap((sp: Span, i) => (i ? [{ text: ' ' }, sp] : [sp])))
      }),
      // Just dropped: it left the list; for a few seconds, what happens next and undo (kept whole at the
      // right when the words don't fit).
      ...(p.justDropped ? { footer: [dropLine(width, p.justDropped.undo)] } : {}),
    })

  // ---- Your recent messages: in progress, then in queue, then the rest newest first.
  const found = p.query ? messages.filter(m => matches(m.turn.text, p.query!)) : messages
  if (messages.length)
    sections.push({
      id: 'recent',
      cap: RECENT_ROWS,
      header: [p.query != null
        ? row(width, [{ text: '⌕ ', style: { fg: C.yellow, bold: true } }, { text: p.query ? `“${p.query}”` : 'type to search', style: { fg: C.yellow } }], [{ text: `${found.length} of ${messages.length}`, style: { fg: C.yellow } }])
        : row(width, [{ text: isNarrow ? 'Your messages' : 'Your recent messages', style: { bold: true } }], [
            { text: '?', style: p.isLegend ? { fg: C.cyan, bold: true, inverse: true } : { fg: C.cyan, bold: true }, action: p.legend },
            { text: '  ⌕', style: { fg: C.cyan, bold: true }, action: p.search },
            { text: `  ${messages.length}`, style: { fg: C.faint } },
          ]),
        ...(p.isLegend && p.query == null ? legendLines(width, p.legend) : [])],
      // A click jumps to the message in the chat. Its status mark opens it as a request: its chain,
      // where it stands, the agents on it.
      // Built only for the rows that show: a long chat has hundreds of messages, the box shows a few.
      rows: !found.length ? [row(iw, [{ text: '   no message matches', style: { fg: C.faint, italic: true } }])] : lazyList(found, m => {
        const open = () => p.jumpTo(m.turn)
        const chain = () => p.openRequest(m.turn)
        const isOn = p.requestView === m.turn.key
        const isPicked = p.picked === m.turn.key
        // In progress: who is on it ("Maya · task 2", "Claude +1"), shortened (or left out) before the
        // message's own words get too narrow to read.
        let busyNote = 'in progress'
        if (m.active) {
          const on = workersOf(m, p.main, p.agents, messages, (p.shells ?? []).map(x => x.shell))
          const more = on.length > 1 ? ` +${on.length - 1}` : ''
          const fits = (t: string) => 3 + MIN_TEXT + 1 + cells(t) <= iw
          busyNote = on.length ? [`${on[0]}${more}`, `${on[0]!.split(' · ')[0]}${more}`, on[0]!.split(' · ')[0]!].find(fits) ?? '' : fits(busyNote) ? busyNote : ''
        }
        const line = row(iw, [
          { text: isOn ? '▸' : isPicked ? '›' : ' ', style: { fg: isPicked ? C.yellow : C.blue, bold: true }, action: open },
          { text: m.active ? (p.spin ?? mark[m.state]) : m.dropped ? DROPPED : mark[m.state], style: { fg: m.dropped ? C.faint : markFg[m.state] }, action: chain },
          { text: ' ', action: open },
          ...imageSpans(slide(preview(m.turn.text, 200), p.hscroll), imagesOf(m.turn), { dim: m.state === 'done' && !isOn && !isPicked, bold: isOn || isPicked, fg: isOn ? C.blue : isPicked ? C.yellow : undefined }, open),
        ], [{ text: m.state === 'lost' ? 'reply lost' : m.active ? busyNote : m.queued ? 'in queue' : m.stale ? 'waiting' : isNarrow ? (m.event === 'replied' ? '↩' : m.event === 'status' ? '↻' : '') : `${m.event === 'replied' ? '↩ ' : m.event === 'status' ? '↻ ' : ''}${stamp(m.updatedAt, now)}`, style: { fg: m.state === 'lost' ? C.red : m.active || m.queued ? C.cyan : C.faint }, action: open }])
        if (isPicked) picks.add(line)
        return line
      }),
      // Under the newest answered messages, the answer's gist (→ 8137); a click opens the reply. A reply
      // that asked you something, answered since, gives way to the reply that finished it: under a ✓,
      // "→ I haven't written needs_reorder yet…" read as still waiting.
      extra: lazyList(found, m => {
        if (!m.replyId || !m.replyText || m.state === 'lost') return undefined
        const shown = m.settledBy ?? { id: m.replyId, text: m.replyText }
        const go = () => p.openPart(shown.id)
        return row(iw, [{ text: '   → ', style: { fg: C.faint }, action: go }, { text: answerGist(m.turn.text, shown.text, iw - 6), style: { fg: C.gray }, action: go }])
      }),
    })

  // ---- The tab row at the foot: what you look up (★ Saved, Artifacts, PRs, Scheduled, Other sessions),
  // each with its count, shown once it has something. A click opens one above the row, with its title
  // and ✕ close; the sections above give it room. Only one is open at a time.
  const saved = [...(p.saved ?? [])].reverse()
  const art = p.artifacts
  // Artifacts counts what it lists, in all its sub-tabs.
  const artN = art ? artTotal(art.list) - (art.justRemoved ? 1 : 0) : 0
  const prs = p.reviews ? shownReviews(p.reviews.list) : []
  const sys = p.system
  const closeW = cells(CLOSE) + 1
  const others = p.others?.(width - closeW, iw)
  const tabs: TabInfo[] = [
    ...(saved.length ? [{ id: 'saved' as const, count: saved.length }] : []),
    ...(art && subsWith(art.list).length ? [{ id: 'artifacts' as const, count: artN }] : []),
    ...(prs.length ? [{ id: 'prs' as const, count: prs.length }] : []),
    ...(p.jobs.length || sys ? [{ id: 'scheduled' as const, count: p.jobs.length || (sys?.entries.length ?? 0) }] : []),
    ...(others ? [{ id: 'sessions' as const, count: others.count }] : []),
  ].map(t => ({ ...t, isNew: !!p.freshTabs?.has(t.id) }))
  const open: TabId | '' = p.tab && tabs.some(t => t.id === p.tab) ? p.tab : ''
  let tabSec: Section | undefined
  const close: Span = { text: CLOSE, style: { fg: C.gray }, action: () => p.openTab?.('') }
  /** An open tab's title line: its name, the first of `notes` that fits, and ✕ close at the right. */
  const tabHead = (left: Span[], notes: Span[][] = []): Line[] => {
    const lw = left.reduce((n, x) => n + cells(x.text), 0)
    const note = notes.find(n => lw + 1 + n.reduce((w, x) => w + cells(x.text), 0) + 2 + cells(CLOSE) <= width)
    // Too narrow for its words beside the name: ✕ alone.
    const x = lw + 1 + cells(CLOSE) <= width ? close : { ...close, text: '✕' }
    return [row(width, left, [...(note ? [...note, { text: '  ' }] : []), x])]
  }

  if (open === 'artifacts') tabSec = artifactsSection(art!, width, isNarrow, tabHead([{ text: 'Artifacts', style: { bold: true, fg: C.blue } }]), p.hscroll, now)
  else if (open === 'saved') {
    // A click on its mark (you, ✻) opens one: its whole text, and under it ↗ go to · ✕ unsave; again closes it.
    const opened = new Set(p.grow ?? [])
    const rows: Line[] = []
    const keys: string[] = []
    for (const x of saved) {
      const open = () => p.openSaved?.(x.anchor)
      const unsave = () => p.unsave?.(x.anchor)
      const isOpen = opened.has(`saved:${x.anchor}`)
      const toggle = p.toggleRow ? () => p.toggleRow!(`saved:${x.anchor}`) : open
      rows.push(row(iw, [
        { text: ' ✕', style: { fg: C.gray }, action: unsave },
        { text: x.who === 'me' ? ' you ' : ' ✻ ', style: { fg: x.who === 'me' ? C.cyan : C.gray, bold: isOpen }, action: toggle },
        ...imageSpans(slide(preview(x.text, 200), isOpen ? 0 : p.hscroll), imagesOf(x.who === 'me' ? p.turnOf(x.anchor.slice(3)) : undefined), undefined, open),
      ], [{ text: stamp(x.at, now), style: { fg: C.faint }, action: open }]))
      keys.push(x.anchor)
      if (!isOpen) continue
      rows.push(row(iw, [
        { text: '   ' },
        { text: '↗ go to', style: { fg: C.cyan, bold: true }, action: open },
        { text: isNarrow ? ' ' : '   ' },
        { text: '✕ unsave', style: { fg: C.gray }, action: unsave },
      ]))
      keys.push(x.anchor)
    }
    tabSec = {
      id: 'saved',
      cap: 5,
      header: tabHead([{ text: '★ Saved', style: { bold: true, fg: C.yellow } }]),
      rows,
      keys,
    }
  }

  // ---- PRs: the ones you are reviewing (/review) and the ones Claude opened in this session (✻ under
  // theirs), open ones first, the one opened last on top. The row under the pointer has ✓ done at its
  // right, in place of its note (the same line: nothing moves); merged and closed ones stay, dimmed, till then.
  if (open === 'prs') {
    const r = p.reviews!
    const openN = prs.filter(x => x.state === 'OPEN').length
    const fresh = prs.reduce((n, x) => n + Math.max(0, x.comments - x.seen), 0)
    const rows: Line[] = []
    const keys: string[] = []
    prs.forEach((x, i) => {
      const go = () => r.open(x.url)
      const { left, right } = reviewRow(x, iw, { here: r.here, isHover: p.hover === `reviews:${i}`, open: go, done: () => r.done(x.url) })
      rows.push(row(iw, left, right))
      keys.push(String(i))
      const by = r.byClaude?.get(x.url)
      if (by == null) return
      const dim = x.state !== 'OPEN'
      rows.push(row(iw, [
        { text: '   ' },
        { text: '✻ ', style: { fg: dim ? C.faint : C.magenta, bold: !dim }, action: go },
        { text: isNarrow ? 'by Claude' : 'opened by Claude', style: { fg: dim ? C.faint : C.magenta }, action: go },
        ...(isNarrow ? [] : [{ text: ` · ${stamp(by, now)}`, style: { fg: C.gray }, action: go }]),
      ]))
      keys.push(String(i))
    })
    tabSec = {
      id: 'reviews',
      cap: 6,
      header: tabHead([{ text: 'PRs', style: { bold: true, fg: C.cyan } }], [
        ...(fresh ? [[{ text: `💬${fresh} new`, style: { fg: C.magenta } }, { text: ` · ${openN === prs.length ? openN : `${openN} open`}`, style: { fg: C.faint } }], [{ text: `💬${fresh}`, style: { fg: C.magenta } }]] : []),
        [{ text: openN === prs.length ? String(openN) : `${openN} open`, style: { fg: C.faint } }],
      ]),
      rows,
      keys,
    }
  }

  // ---- Scheduled jobs (crons, /loop wakeups): what each is, when it runs next, how it stands. Its
  // other tab, System, is the system's own scheduler (crontab, launchd), once this session's Claude has
  // run something there: what this session added or changed, or (show all) every entry.
  const isSys = !!sys && (sys.isTab || !p.jobs.length)
  /** Its header: Scheduled, and System beside it once that is given (the one shown bold and underlined). */
  const tabsOf = (notes: Span[][]): Line[] => {
    if (!sys) return tabHead([{ text: 'Scheduled', style: { bold: true, fg: C.yellow } }], notes)
    const left: Span[] = [
      { text: 'Scheduled', style: isSys ? { fg: C.gray } : { bold: true, fg: C.yellow, underline: true }, action: () => sys.tab(false) },
      { text: '  ' },
      { text: 'System', style: isSys ? { bold: true, fg: C.yellow, underline: true } : { fg: C.gray }, action: () => sys.tab(true) },
    ]
    return tabHead(left, notes)
  }
  if (open === 'scheduled' && isSys) {
    const rows: Line[] = []
    for (const { entry: e, isClaude, isDaemon } of sys.entries) {
      const key = `sys:${e.key}`
      const open = () => sys.open(e.key)
      const isOn = p.jobView === key
      // Who added it: a call of Claude's this session (✻ by Claude; narrow, just ✻), or Claude Code's own service.
      const by: Span[] = isClaude ? [{ text: isNarrow ? '✻' : '✻ by Claude', style: { fg: C.magenta, bold: true }, action: open }] : isDaemon ? [{ text: isNarrow ? '✻' : 'Claude Code', style: { fg: C.faint }, action: open }] : []
      rows.push(row(iw, [
        { text: isOn ? '▸' : ' ', style: { fg: C.yellow }, action: open },
        { text: entryMark(e), style: { fg: e.kind === 'launchd' && !e.loaded ? C.faint : C.yellow }, action: open },
        { text: slide(isDaemon ? 'Claude Code background service' : e.name, p.hscroll), style: { bold: isOn || isClaude, fg: isOn ? C.yellow : undefined }, action: open },
      ], by))
      rows.push(row(iw, [{ text: '   ' }, { text: slide(entryLine(e, now), p.hscroll), style: { fg: e.lastExit ? C.red : C.gray }, action: open }]))
    }
    if (!rows.length) rows.push(row(iw, [{ text: `   ${sys.note ?? (sys.isAll ? 'no crontab entries' : 'nothing added in this session')}`, style: { fg: C.faint, italic: true } }]))
    else if (sys.note) rows.push(row(iw, [{ text: `   ${sys.note}`, style: { fg: C.faint, italic: true } }]))
    // Only this session's, or every entry: kept with the session. Below the list, where it always shows.
    const more = sys.all - sys.entries.length
    const toggle = sys.isAll ? "only this session's" : more > 0 ? `show all ${sys.all} job${sys.all === 1 ? '' : 's'}` : ''
    const mine = sys.entries.filter(x => x.isClaude).length
    const total = sys.entries.length
    tabSec = {
      id: 'system',
      cap: 8,
      header: tabsOf(mine
        ? [[{ text: `${mine} by Claude`, style: { fg: C.magenta } }], [{ text: `✻ ${mine}`, style: { fg: C.magenta } }]]
        : [[{ text: total ? String(total) : 'none', style: { fg: C.faint } }]]),
      rows,
      ...(toggle ? { footer: [row(width, [{ text: `    ${toggle}`, style: { fg: C.gray }, action: sys.toggle }])] } : {}),
    }
  } else if (open === 'scheduled') {
    const rows: Line[] = []
    let live = 0
    for (const { job: j, by } of p.jobs) {
      const isLive = j.state === 'scheduled' || j.state === 'setting up' || j.state === 'unknown'
      if (isLive) live++
      const open = () => p.openJob(j.toolId)
      const isOn = p.jobView === j.toolId
      rows.push(row(iw, [
        { text: isOn ? '▸' : ' ', style: { fg: C.yellow }, action: open },
        { text: `${jobMark(j)} `, style: { fg: isLive ? C.yellow : C.faint }, action: open },
        { text: slide(jobName(j, 80), p.hscroll), style: { bold: isOn, dim: !isLive && !isOn, fg: isOn ? C.yellow : undefined }, action: open },
      ], [{ text: stateLabel(j), style: { fg: j.state === 'scheduled' ? C.cyan : j.state === 'failed' ? C.red : C.faint }, action: open }]))
      rows.push(row(iw, [{ text: '   ' }, { text: slide(`${scheduleLine(j, now)}${by ? ` · by ${by}` : ''}`, p.hscroll), style: { fg: C.gray, dim: !isLive }, action: open }]))
    }
    tabSec = {
      id: 'scheduled',
      cap: 8,
      header: tabsOf([[{ text: live ? `${live} active` : 'none active', style: { fg: live ? C.cyan : C.faint } }], ...(live ? [[{ text: String(live), style: { fg: C.cyan } }]] : [])]),
      rows,
    }
  }

  // ---- The other sessions running (in the background, or in other windows): a click opens one here.
  if (open === 'sessions' && others) tabSec = { id: 'others', cap: 8, header: [[...others.header, { text: ' ' }, close]], rows: others.rows, footer: [others.footer] }

  // Fit: each section gets the rows it has, up to its cap; while that is more than the panel holds,
  // the tallest gives one up (none goes below 2 while it has 2).
  // The open tab first: over the tab row, at most about half the panel (its box scrolls inside); the
  // sections above get the rest.
  const tabLine = tabs.length ? tabRow(tabs, open, width, id => p.openTab?.(id === open ? '' : id)) : undefined
  const avail = Math.max(0, p.height - head - (tabLine ? 1 : 0))
  const tabFixed = tabSec ? tabSec.header.length + (tabSec.footer?.length ?? 0) + (sections.length ? 1 : 0) : 0
  const tabSize = tabSec ? Math.min(tabSec.rows.length, Math.max(2, Math.floor(avail / 2) - tabFixed)) : 0
  const fixed = sections.reduce((n, sec, i) => n + sec.header.length + (sec.footer?.length ?? 0) + (i ? 1 : 0), 0)
  const room = Math.max(0, avail - fixed - tabFixed - tabSize)
  const size = sections.map(sec => Math.min(sec.rows.length, sec.cap))
  for (let total = size.reduce((a, b) => a + b, 0); total > room; total--) {
    let k = -1
    size.forEach((n, i) => {
      if (n > Math.min(2, sections[i]!.rows.length) && (k < 0 || n > size[k]!)) k = i
    })
    if (k < 0) break
    size[k]!--
  }
  // The open tab is the last section, its size already set.
  const tabAt = tabSec ? sections.push(tabSec) - 1 : -1
  if (tabSec) size.push(tabSize)

  /** Each section's lines as shown: the row each is of (`o`, -1 for an answer under a message) and the line. */
  type Entry = { o: number; line: Line }
  // Built only for the lines that show, as the rows themselves are (see lazyList).
  const entries: Entry[][] = sections.map(sec => lazyList(Array.from({ length: sec.rows.length }, (_, j) => j), j => ({ o: j, line: sec.rows[j]! })))

  // Room left over: the answers under your messages, newest first, while the whole list still shows.
  let spare = room - size.reduce((a, b) => a + b, 0)
  sections.forEach((sec, si) => {
    if (!sec.extra || spare <= 0 || size[si]! < sec.rows.length) return
    // Never so many that the box would have to scroll your oldest messages away.
    let fits = Math.min(spare, sec.cap - sec.rows.length)
    const out: Entry[] = []
    entries[si]!.forEach(e => {
      out.push(e)
      const x = sec.extra![e.o]
      if (x && fits > 0) {
        out.push({ o: -1, line: x })
        fits--
        spare--
      }
    })
    entries[si] = out
    size[si] = Math.min(out.length, sec.cap)
  })

  // A cut row opened by a click on its mark (`grow`), and the message Alt+↑/↓ picked, show whole: their
  // words wrap onto up to GROW_LINES lines inside the panel, in place of the row, and the lines under
  // them move down. Laid out last, so nothing above them moves: the box takes room left over, else it
  // scrolls. The pointer alone never grows a row.
  const pickedAt = p.isPickGrown && p.picked ? found.findIndex(m => m.turn.key === p.picked) : -1
  const grow = new Set(p.grow ?? [])
  if (pickedAt >= 0) grow.add(`recent:${pickedAt}`)
  /** Where each section's grown rows are among its lines: row → first and last line. */
  const grownAt = sections.map(() => new Map<number, { first: number; last: number }>())
  sections.forEach((sec, si) => {
    const blocks = new Map<number, Line[]>()
    for (const k of grow) {
      const name = k.startsWith(`${sec.id}:`) ? k.slice(sec.id.length + 1) : undefined
      if (name == null) continue
      // A section with its own keys: every line of that key (an agent's, under its row too).
      const os = sec.keys ? sec.keys.flatMap((x, o) => (x === name ? [o] : [])) : [Number(name)]
      for (const o of os) {
        if (!(o >= 0) || o >= sec.rows.length || !cuts.has(sec.rows[o]!)) continue
        const b = grownRows(sec.rows[o]!)
        for (const l of b) growns.add(l)
        blocks.set(o, b)
      }
    }
    if (!blocks.size) return
    const all = entries[si]!
    const isPlain = all.length === sec.rows.length
    // Where each grown row is among the lines (a row's own index, unless answers sit between them).
    const at = [...blocks.keys()].map(o => ({ o, i: isPlain ? o : all.findIndex(e => e.o === o) })).sort((a, b) => a.i - b.i)
    let added = 0
    for (const g of at) {
      const n = blocks.get(g.o)!.length
      grownAt[si]!.set(g.o, { first: g.i + added, last: g.i + added + n - 1 })
      added += n - 1
    }
    entries[si] = lazyList(Array.from({ length: all.length + added }, (_, j) => j), j => {
      let off = 0
      for (const g of at) {
        const b = blocks.get(g.o)!
        if (j < g.i + off) break
        if (j < g.i + off + b.length) return { o: g.o, line: b[j - g.i - off]! }
        off += b.length - 1
      }
      return all[j - off]!
    })
    const more = Math.max(0, Math.min(added, spare, sec.cap - size[si]!))
    size[si]! += more
    spare -= more
  })

  const lists: Record<string, { start: number; end: number; total: number; max: number }> = {}
  let footFrom = -1
  sections.forEach((sec, si) => {
    if (si === tabAt) footFrom = L.length
    if (si) L.push(rule(width))
    L.push(...sec.header)
    const n = size[si]!
    const all = entries[si]!
    const total = all.length
    let at = Math.max(0, Math.min(p.scroll[sec.id] ?? 0, total - n))
    // A grown row stays in the box whole: the box scrolls to it (to the picked one last, so it wins).
    const picked = sec.id === 'recent' ? pickedAt : -1
    const spans = grownAt[si]!
    for (const o of [...[...spans.keys()].filter(o => o !== picked), picked]) {
      const { first, last } = spans.get(o) ?? { first: -1, last: -1 }
      if (first < 0) continue
      if (last >= at + n) at = Math.max(0, last - n + 1)
      if (first < at) at = first
    }
    // The row the keys are on (its lines): in the box too.
    if (sec.focus) {
      const first = all.findIndex(e => e.o === sec.focus![0])
      let last = first
      while (last + 1 < total && all[last + 1]!.o >= 0 && all[last + 1]!.o <= sec.focus[1]) last++
      if (first >= 0) {
        if (last >= at + n) at = Math.max(0, last - n + 1)
        if (first < at) at = first
      }
    }
    lists[sec.id] = { start: L.length, end: L.length + n, total, max: n }
    for (let i = 0; i < n; i++) {
      // A thin bar on the left edge says where the box is in the whole list.
      const isBar = total > n && i >= Math.floor((at / total) * n) && i <= Math.floor(((at + n - 1) / total) * n)
      const bar: Span = { text: total > n ? (isBar ? '▐' : '│') : ' ', style: { fg: isBar ? C.gray : C.faint } }
      const { o, line: r } = all[at + i]!
      const line = [bar, ...r]
      const key = o >= 0 && sec.keys ? sec.keys[o] : undefined
      if (key != null) rowKeys.set(line, `${sec.id}:${key}`)
      else if (o >= 0 && !sec.keys && (cuts.has(r) || growns.has(r))) rowKeys.set(line, `${sec.id}:${o}`)
      if (growns.has(r)) growns.add(line)
      if (picks.has(r) || (growns.has(r) && o === picked)) picks.add(line)
      L.push(line)
    }
    L.push(...(sec.footer ?? []))
  })
  if (tabLine) {
    if (footFrom < 0) footFrom = L.length
    L.push(tabLine)
  }
  return { lines: L, head, lists, foot: footFrom < 0 ? 0 : L.length - footFrom, tabs: tabs.map(t => t.id) }
}
