// Every session, in one place: the sessions running in the background (their entries in the run
// folder, app/run-dir.ts) and those that stopped lately (run/recent), drawn in the chat's place
// (Ctrl+T or /sessions) and, for the others running, as a section of the panel. Pure: what to show
// and how; app/main.ts reads the run folder, keeps the view's state and does what the keys ask.
//
// With one account the sessions go by state (waiting on you, working, done, idle and recent); with
// several, by account ("name · email · plan"), each with its own counts.

import { homedir } from 'node:os'
import type { AccountHead } from './background.ts'
import { tilde } from './background.ts'
import type { Entry } from './run-dir.ts'
import { C, cells, clip } from './text.ts'
import type { Line, Span, Style } from './text.ts'

/** Where a session shows: this window, another window (a tab), none, or it isn't running. */
export type Where = 'this' | 'window' | 'none' | 'stopped'
export type State = 'waiting' | 'working' | 'done' | 'idle' | 'stopped'

export type Item = {
  /** The holder's id while it runs, else `sid:<session id>`. */
  key: string
  hid?: string
  sessionId?: string
  cwd: string
  account: string
  title: string
  state: State
  /** Since when it is in that state (stopped: when it stopped). */
  at: number
  unread: number
  costUsd?: number
  waitText?: string
  lastReply?: string
  doing?: string
  where: Where
}

export type Filter = 'all' | 'waiting' | 'working' | 'unread' | 'idle'
export const FILTERS: Filter[] = ['all', 'waiting', 'working', 'unread', 'idle']

/**
 * The view's state: the row picked, the filter, the search (typed after /), a stop waiting on a y.
 * `isFresh`: just opened, the first session that isn't this one gets picked.
 */
export type SessionsView = { at: number; filter: Filter; query: string; isSearching: boolean; stopping?: string; isFresh?: boolean }
export const newView = (): SessionsView => ({ at: 0, filter: 'all', query: '', isSearching: false, isFresh: true })

/**
 * The items: each running holder (`self` is this one), then each stopped one not running again,
 * newest first. A holder with no account runs as the first (`first`).
 */
export function itemsOf(live: Entry[], recent: Entry[], self: string, first: string): Item[] {
  const items: Item[] = live.map(e => ({
    key: e.hid,
    hid: e.hid,
    ...(e.sessionId ? { sessionId: e.sessionId } : {}),
    cwd: e.cwd,
    account: e.account ?? first,
    title: e.title ?? '',
    state: e.state === 'waiting' || e.state === 'working' || e.state === 'done' ? e.state : 'idle',
    at: e.stateSince ?? e.startedAt,
    unread: e.unread ?? 0,
    ...(e.costUsd ? { costUsd: e.costUsd } : {}),
    ...(e.waitText ? { waitText: e.waitText } : {}),
    ...(e.lastReply ? { lastReply: e.lastReply } : {}),
    ...(e.doing ? { doing: e.doing } : {}),
    where: e.hid === self ? 'this' : e.attached ? 'window' : 'none',
  }))
  const running = new Set(live.map(e => e.sessionId).filter(Boolean))
  const seen = new Set<string>()
  for (const e of [...recent].sort((a, b) => (b.lastChangeAt ?? b.startedAt) - (a.lastChangeAt ?? a.startedAt))) {
    if (!e.sessionId || running.has(e.sessionId) || seen.has(e.sessionId)) continue
    seen.add(e.sessionId)
    items.push({
      key: `sid:${e.sessionId}`,
      sessionId: e.sessionId,
      cwd: e.cwd,
      account: e.account ?? first,
      title: e.title ?? '',
      state: 'stopped',
      at: e.lastChangeAt ?? e.startedAt,
      unread: 0,
      ...(e.costUsd ? { costUsd: e.costUsd } : {}),
      ...(e.lastReply ? { lastReply: e.lastReply } : {}),
      where: 'stopped',
    })
  }
  return items
}

/** Whether an item shows under a filter and a search (its folder, title or question, any case). */
export function shows(i: Item, filter: Filter, query = ''): boolean {
  const q = query.trim().toLowerCase()
  if (q && ![i.cwd, i.title, i.waitText ?? '', i.account].some(s => s.toLowerCase().includes(q))) return false
  if (filter === 'waiting') return i.state === 'waiting'
  if (filter === 'working') return i.state === 'working'
  if (filter === 'unread') return i.unread > 0
  if (filter === 'idle') return i.state === 'idle' || i.state === 'stopped'
  return true
}

export const counts = (items: Item[]): Record<Filter, number> => Object.fromEntries(FILTERS.map(f => [f, items.filter(i => shows(i, f)).length])) as Record<Filter, number>

const STATE_ORDER: State[] = ['waiting', 'working', 'done', 'idle', 'stopped']
const byState = (a: Item, b: Item) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || (a.state === 'stopped' || a.state === 'idle' ? b.at - a.at : a.at - b.at)

export type Group = { title: string; style: Style; head?: AccountHead; items: Item[] }

/**
 * The groups: by account when there are several (the first first, each by state), else by state.
 * Empty groups aren't shown.
 */
export function groupsOf(items: Item[], accounts: AccountHead[]): Group[] {
  const names = [...new Set([...accounts.map(a => a.name), ...items.map(i => i.account)])]
  if (names.length > 1) {
    return names
      .map(n => ({ title: n, style: { bold: true, fg: C.white }, head: accounts.find(a => a.name === n) ?? { name: n }, items: items.filter(i => i.account === n).sort(byState) }))
      .filter(g => g.items.length)
  }
  const of = (title: string, style: Style, states: State[]) => ({ title, style, items: items.filter(i => states.includes(i.state)).sort(byState) })
  return [
    of('Waiting on you', { bold: true, fg: C.yellow }, ['waiting']),
    of('Working', { bold: true, fg: C.cyan }, ['working']),
    of('Done', { bold: true, fg: C.green }, ['done']),
    of('Idle and recent', { bold: true, fg: C.white }, ['idle', 'stopped']),
  ].filter(g => g.items.length)
}

/** How long ago, short: 40s, 6m, 3h, 2d. */
export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86_400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86_400)}d`
}

export const MARK: Record<State, { ch: string; fg: number }> = {
  waiting: { ch: '✋', fg: C.yellow },
  working: { ch: '⏳', fg: C.cyan },
  done: { ch: '✓', fg: C.green },
  idle: { ch: '○', fg: C.gray },
  stopped: { ch: '·', fg: C.faint },
}
/** A mark two cells wide (✋ and ⏳ are; the others get a space), so the columns line up. */
const mark = (s: State): Span => ({ text: /[✋⏳]/.test(MARK[s].ch) ? MARK[s].ch : `${MARK[s].ch} `, style: { fg: MARK[s].fg } })

/** The folder as a row names it: its last part. */
export const folderName = (cwd: string, home = homedir()) => tilde(cwd, home).split('/').filter(Boolean).pop() || cwd

/** One row: `left` cut to the room `right` leaves, `right` flush with the edge. */
export function fit(width: number, left: Span[], right: Span[] = [], bg?: number): Line {
  const rightW = right.reduce((n, s) => n + cells(s.text), 0)
  let room = Math.max(1, width - rightW - (rightW ? 1 : 0))
  const out: Span[] = []
  for (const sp of left) {
    if (room <= 0) break
    const w = cells(sp.text)
    if (w <= room) {
      out.push(sp)
      room -= w
    } else {
      out.push({ ...sp, text: clip(sp.text, room) })
      room = 0
    }
  }
  if (room > 0) out.push({ text: ' '.repeat(room) })
  if (rightW) out.push({ text: ' ' }, ...right)
  return bg === undefined ? out : out.map(s => ({ ...s, style: { ...s.style, bg } }))
}

export type Acts = {
  /** A row's click: picks it (and a second click on the picked one opens it here). */
  pick: (key: string) => void
  open: (key: string) => void
  filter: (f: Filter) => void
  search: () => void
  back: () => void
}

const sep: Span = { text: ' · ', style: { fg: C.faint } }

/** The time and state at a row's right: "waiting 6m", "working 31m", "3 unread · 22m ago", "2h ago", then the cost. */
function rightOf(i: Item, now: number, byAccount: boolean): Span[] {
  const t = ago(now - i.at)
  const out: Span[] =
    i.state === 'working'
      ? [{ text: `working ${t}`, style: { fg: C.cyan } }]
      : i.state === 'waiting' && byAccount
      ? [{ text: `waiting ${t}`, style: { fg: C.yellow } }]
      : i.unread
      ? [{ text: `${i.unread} unread`, style: { fg: C.magenta } }, sep, { text: `${t} ago`, style: { fg: C.gray } }]
      : [{ text: `${t} ago`, style: { fg: C.gray } }]
  if (i.costUsd) out.push(sep, { text: `$${i.costUsd.toFixed(2)}`, style: { fg: C.gray } })
  return out
}

/** A row's second line: the question it waits on, what it is doing, or the last reply's start. */
function detailOf(i: Item): Span[] {
  if (i.state === 'waiting' && i.waitText) return [{ text: `“${i.waitText}”`, style: { italic: true, fg: C.white } }]
  if (i.state === 'working' && i.doing) {
    const [what, ...rest] = i.doing.split(' · ')
    return [{ text: what!, style: { fg: C.white } }, ...(rest.length ? [{ text: ` · ${rest.join(' · ')}`, style: { fg: C.gray } }] : [])]
  }
  if (i.lastReply) return [{ text: `→ ${i.lastReply}`, style: { fg: C.gray } }]
  return []
}

function whereOf(i: Item, narrow: boolean): Span[] {
  if (i.where === 'this') return [{ text: 'this window', style: { fg: C.cyan } }]
  if (i.where === 'window') return [{ text: narrow ? 'in a tab' : 'open in another tab', style: { fg: C.gray } }]
  if (i.where === 'stopped') return [{ text: 'not running', style: { fg: C.gray } }]
  return []
}

/**
 * The view's rows under its banner: each group's head, then its sessions (two lines each, the picked
 * one marked ▸ on a lighter background). `keys`: each line's item, for clicks and to keep the picked
 * one in sight. Items in the order the keys move through them: `order`.
 */
export function sessionsLines(v: SessionsView, items: Item[], accounts: AccountHead[], width: number, now: number, acts: Acts, home = homedir()): { lines: Line[]; keys: (string | undefined)[]; order: Item[] } {
  const shown = items.filter(i => shows(i, v.filter, v.query))
  const groups = groupsOf(shown, accounts)
  const byAccount = groups.some(g => g.head)
  const order = groups.flatMap(g => g.items)
  if (v.isFresh) {
    v.at = Math.max(0, order.findIndex(i => i.where !== 'this'))
    delete v.isFresh
  }
  v.at = Math.max(0, Math.min(v.at, order.length - 1))
  const picked = order[v.at]?.key
  const narrow = width < 80
  const lines: Line[] = []
  const keys: (string | undefined)[] = []
  const push = (l: Line, key?: string) => {
    lines.push(l)
    keys.push(key)
  }
  if (!shown.length) {
    push([])
    push([{ text: items.length ? (v.query ? `No session has “${v.query}”.` : 'None here: a shows them all.') : 'No other sessions: clued in a folder starts one; they show here.', style: { fg: C.gray, italic: true } }])
    return { lines, keys, order }
  }
  for (const g of groups) {
    push([])
    if (g.head) {
      const w = g.items.filter(i => i.state === 'waiting').length
      const k = g.items.filter(i => i.state === 'working').length
      const n = g.items.length
      push(fit(width, [{ text: g.head.name, style: g.style }, { text: '  ' }, { text: [g.head.email, narrow ? '' : g.head.plan].filter(Boolean).join(' · '), style: { fg: C.gray } }], [
        ...(w ? [{ text: `✋${w} `, style: { fg: C.yellow } }] : []),
        ...(k ? [{ text: `⏳${k} `, style: { fg: C.cyan } }] : []),
        { text: `${n} session${n === 1 ? '' : 's'}`, style: { fg: C.gray } },
      ]))
      push([{ text: '─'.repeat(width), style: { fg: C.faint } }])
    } else push(fit(width, [{ text: g.title, style: g.style }], [{ text: String(g.items.length), style: { fg: C.gray } }]))
    for (const i of g.items) {
      const isPicked = i.key === picked
      const bg = isPicked ? 237 : undefined
      const click = () => (isPicked ? acts.open(i.key) : acts.pick(i.key))
      const one = fit(width, [
        { text: isPicked ? '▸ ' : '  ', style: { fg: C.cyan, bold: true } },
        mark(i.state),
        { text: ' ' },
        { text: folderName(i.cwd, home), style: { bold: true, fg: C.white } },
        sep,
        { text: i.title || '(nothing sent yet)', style: isPicked ? { bold: true, fg: C.cyan } : { fg: i.title ? C.white : C.gray } },
      ], rightOf(i, now, byAccount), bg).map(s => ({ ...s, action: click }))
      push(one, i.key)
      const detail = detailOf(i)
      const where = whereOf(i, narrow)
      if (detail.length || where.length) push(fit(width, [{ text: '     ' }, ...detail], where, bg).map(s => ({ ...s, action: click })), i.key)
    }
  }
  return { lines, keys, order }
}

/** The banner's two rows: ← back, Sessions, how many where; and the filters with their counts. */
export function sessionsBanner(v: SessionsView, items: Item[], accounts: AccountHead[], width: number, acts: Acts): Line[] {
  const n = counts(items)
  const folders = new Set(items.map(i => i.cwd)).size
  const nAccounts = new Set([...items.map(i => i.account)]).size
  const running = items.filter(i => i.state !== 'stopped').length
  const facts = [`${items.length} across ${folders} folder${folders === 1 ? '' : 's'}`, ...(nAccounts > 1 || accounts.length > 1 ? [`${Math.max(nAccounts, accounts.length)} accounts`] : []), `${running} running`]
  const search: Span[] = v.isSearching || v.query ? [{ text: '⌕ ', style: { fg: C.cyan } }, { text: v.query || ' ', style: { fg: C.white, underline: true } }, ...(v.isSearching ? [{ text: '▏', style: { fg: C.cyan } }] : [])] : [{ text: '⌕ search', style: { fg: C.cyan }, action: acts.search }]
  const lead: Span[] = [{ text: '← back', style: { fg: C.cyan, bold: true }, action: acts.back }, { text: ' ' }, { text: ' Sessions ', style: { bg: C.cyan, fg: 16, bold: true } }, { text: '  ' }]
  const room = width - lead.reduce((k, s) => k + cells(s.text), 0) - search.reduce((k, s) => k + cells(s.text), 0) - 1
  // Whole facts only, the last first to go.
  let shown = facts
  while (shown.length > 1 && cells(shown.join(' · ')) > room) shown = shown.slice(0, -1)
  const top = fit(width, [...lead, { text: shown.join(' · '), style: { fg: C.gray } }], search)
  const chips: Span[] = []
  const label: Record<Filter, string> = { all: 'all', waiting: '✋ waiting', working: '⏳ working', unread: '✓ unread', idle: '○ idle' }
  for (const f of FILTERS) {
    const on = v.filter === f
    chips.push({ text: ` ${label[f]} ${n[f]} `, style: on ? { bg: 252, fg: 16, bold: true } : { fg: C.gray }, action: () => acts.filter(f) }, { text: '  ' })
  }
  return [top, fit(width, chips)]
}

/**
 * The keys under the view (in the input box's place), in short words when the long ones don't fit
 * `width`; / searches too, as the banner's ⌕ says.
 */
export function sessionsHint(v: SessionsView, picked: Item | undefined, width = 200): { text: string; bold: boolean }[] {
  if (v.stopping) return [{ text: 'y', bold: true }, { text: ' stops it · ', bold: false }, { text: 'n', bold: true }, { text: ' keeps it', bold: false }]
  if (v.isSearching) return [{ text: 'type', bold: true }, { text: ' to search · ', bold: false }, { text: 'Enter', bold: true }, { text: ' done · ', bold: false }, { text: 'Esc', bold: true }, { text: ' clears', bold: false }]
  const keys = (short: boolean) => [
    { text: '↑↓', bold: true },
    { text: ' move · ', bold: false },
    { text: 'Enter', bold: true },
    { text: picked?.where === 'this' ? ' back to it · ' : short ? ' open · ' : ' open here · ', bold: false },
    { text: 't', bold: true },
    { text: ' new tab · ', bold: false },
    { text: 'w', bold: true },
    { text: v.filter === 'waiting' ? ' all · ' : short ? ' waiting · ' : ' waiting only · ', bold: false },
    ...(picked && picked.state !== 'stopped' && picked.where !== 'this' ? [{ text: 'x', bold: true }, { text: ' stop · ', bold: false }] : []),
    { text: 'Esc', bold: true },
    { text: ' back', bold: false },
  ]
  const long = keys(false)
  return long.reduce((n, k) => n + cells(k.text), 0) <= width ? long : keys(true)
}

/**
 * The panel's "Other sessions": the others running (under their accounts when there are several),
 * those waiting on you first; each a click away, and a way to all of them. Rows `rowWidth` wide (the
 * panel's box), the header and footer `width`. None running: no section.
 */
export function otherRows(items: Item[], accounts: AccountHead[], width: number, rowWidth: number, now: number, open: (key: string) => void, all: () => void, home = homedir()): { header: Line; rows: Line[]; footer: Line; count: number } | undefined {
  const others = items.filter(i => i.where !== 'this' && i.state !== 'stopped')
  if (!others.length) return undefined
  const w = others.filter(i => i.state === 'waiting').length
  const k = others.filter(i => i.state === 'working').length
  const header = fit(width, [{ text: 'Other sessions', style: { bold: true, fg: C.white }, action: all }], [...(w ? [{ text: `✋${w}`, style: { fg: C.yellow } }] : []), ...(w && k ? [{ text: ' ' }] : []), ...(k ? [{ text: `⏳${k}`, style: { fg: C.cyan } }] : [])])
  const rows: Line[] = []
  for (const g of groupsOf(others, accounts)) {
    if (g.head) rows.push(fit(rowWidth, [{ text: ` ${g.head.name}`, style: { fg: C.gray } }]))
    for (const i of g.items) {
      const right: Span[] = i.state === 'done' && i.unread ? [{ text: `${i.unread} new`, style: { fg: C.magenta } }] : i.state === 'idle' ? [] : [{ text: ago(now - i.at), style: { fg: C.gray } }]
      const detail = i.state === 'waiting' && i.waitText ? `“${i.waitText}”` : i.title || '(nothing sent yet)'
      rows.push(fit(rowWidth, [{ text: ' ' }, mark(i.state), { text: ' ' }, { text: folderName(i.cwd, home), style: { fg: C.white } }, sep, { text: detail, style: { fg: C.gray } }], right).map(s => ({ ...s, action: () => open(i.key) })))
    }
  }
  return { header, rows, footer: fit(width, [{ text: '    ' }, { text: 'all sessions', style: { fg: C.cyan }, action: all }, { text: '  Ctrl+T', style: { fg: C.gray }, action: all }]), count: others.length }
}

/**
 * The command that opens a new tab (or window) of the terminal `env` is, running `argv` there: Windows
 * Terminal (from WSL), tmux, WezTerm, kitty, iTerm2 and Terminal on macOS. Undefined: no way known.
 */
export function newTabCommand(env: Record<string, string | undefined>, argv: string[], cwd: string, distro = ''): { cmd: string; args: string[] } | undefined {
  const sh = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)
  const line = argv.map(sh).join(' ')
  if (env.TMUX) return { cmd: 'tmux', args: ['new-window', '-c', cwd, '--', ...argv] }
  if (env.WT_SESSION && distro && /^[\w.-]{1,64}$/.test(distro)) return { cmd: 'wt.exe', args: ['-w', '0', 'nt', 'wsl.exe', '-d', distro, '--cd', cwd, '-e', ...argv] }
  if (env.WEZTERM_PANE || env.TERM_PROGRAM === 'WezTerm') return { cmd: 'wezterm', args: ['cli', 'spawn', '--cwd', cwd, '--', ...argv] }
  if (env.KITTY_WINDOW_ID) return { cmd: 'kitty', args: ['@', 'launch', '--type=tab', '--cwd', cwd, ...argv] }
  const as = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  if (env.TERM_PROGRAM === 'iTerm.app') return { cmd: 'osascript', args: ['-e', `tell application "iTerm2" to tell current window to create tab with default profile command "${as(line)}"`] }
  if (env.TERM_PROGRAM === 'Apple_Terminal') return { cmd: 'osascript', args: ['-e', `tell application "Terminal" to do script "cd ${as(sh(cwd))} && ${as(line)}"`] }
  return undefined
}
