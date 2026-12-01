// What `clued` does in the shell with sessions kept running in the background, as pure functions:
// which session a command means (plan), and what `clued ls`, `clued stop` and a window left running
// say. The I/O is app/attach.ts's; the holders' entries are app/run-dir.ts's.

import { homedir } from 'node:os'
import { basename } from 'node:path'
import type { Entry } from './run-dir.ts'

export type Plan =
  | { do: 'new'; args: string[] }
  | { do: 'attach'; e: Entry }
  | { do: 'choose'; list: Entry[]; args: string[] }
  | { do: 'ls'; json: boolean }
  | { do: 'stop'; id: string }
  | { do: 'attach-id'; id: string }
  | { do: 'error'; message: string }

/**
 * What `clued <argv>` in folder `cwd` does, given the holders running (`live`) and this folder's last
 * session (for -c). No flags: this folder's session if one runs, a choice if several, else a new one.
 * -c and --resume <id>: the session's holder if it runs, else it opens in a new one. `new` (or -n),
 * and any other flag (--model…): a new session.
 */
export function plan(argv: string[], live: Entry[], cwd: string, lastSession: () => string | undefined): Plan {
  const [first, ...rest] = argv
  if (first === 'ls') return { do: 'ls', json: rest.includes('--json') }
  if (first === 'stop') return rest[0] ? { do: 'stop', id: rest[0] } : { do: 'error', message: 'clued stop takes the id `clued ls` shows.' }
  if (first === 'attach') return rest[0] ? { do: 'attach-id', id: rest[0] } : { do: 'error', message: 'clued attach takes the id `clued ls` shows.' }
  if (first === 'new' || first === '-n') return { do: 'new', args: rest }
  const at = (sid: string | undefined) => (sid ? live.find(e => e.sessionId === sid) : undefined)
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '-c' || a === '--continue') {
      const e = at(lastSession())
      return e ? { do: 'attach', e } : { do: 'new', args: argv }
    }
    if ((a === '-r' || a === '--resume') && argv[i + 1] && !argv[i + 1]!.startsWith('-')) {
      const e = at(argv[i + 1])
      return e ? { do: 'attach', e } : { do: 'new', args: argv }
    }
  }
  if (argv.length) return { do: 'new', args: argv }
  const here = live.filter(e => e.cwd === cwd)
  if (!here.length) return { do: 'new', args: [] }
  if (here.length === 1) return { do: 'attach', e: here[0]! }
  return { do: 'choose', list: here, args: [] }
}

/**
 * The holder an id names: a holder's id (or the start of one, as `clued ls` shows it), or a session
 * id (or its start). 'many' when more than one fits.
 */
export function byId(live: Entry[], id: string): Entry | 'many' | undefined {
  const q = id.trim().toLowerCase()
  if (!q) return undefined
  const exact = live.find(e => e.hid === q || e.sessionId === id)
  if (exact) return exact
  const hits = live.filter(e => e.hid.startsWith(q) || (q.length >= 4 && e.sessionId?.startsWith(id)))
  return hits.length > 1 ? 'many' : hits[0]
}

/** The shortest start of each id (at least 4 characters) that tells it from the others. */
export function shortIds(hids: string[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const h of hids) {
    let n = 4
    while (n < h.length && hids.some(o => o !== h && o.startsWith(h.slice(0, n)))) n++
    out.set(h, h.slice(0, n))
  }
  return out
}

/** How long ago, short: 40s, 6m, 3h, 2d. */
export function since(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86_400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86_400)}d`
}

/** A folder for a person: under the home folder as ~. */
export const tilde = (p: string, home = homedir()) => (p === home ? '~' : p.startsWith(home + '/') ? `~${p.slice(home.length)}` : p)

/** Colours for the shell (none when it isn't a terminal). */
export type Paint = { bold: (s: string) => string; dim: (s: string) => string; cyan: (s: string) => string; yellow: (s: string) => string; green: (s: string) => string; italic: (s: string) => string }
const sgr = (on: string) => (s: string) => `\x1b[${on}m${s}\x1b[0m`
export const COLOURS: Paint = { bold: sgr('1'), dim: sgr('2'), cyan: sgr('36'), yellow: sgr('33'), green: sgr('32'), italic: sgr('3') }
export const PLAIN: Paint = { bold: s => s, dim: s => s, cyan: s => s, yellow: s => s, green: s => s, italic: s => s }

/** A holder kept running, or one that ended without stopping (a restart, a kill): `ended`. */
/** A row of `clued ls`: ended (shown once), isOld (runs an older clued than the clone has now). */
export type Row = Entry & { ended?: boolean; isOld?: boolean }

const width = (s: string) => [...s].length
const fit = (s: string, w: number) => (width(s) <= w ? s + ' '.repeat(w - width(s)) : [...s].slice(0, Math.max(0, w - 1)).join('') + '…')
const right = (s: string, w: number) => ' '.repeat(Math.max(0, w - width(s))) + s

/** A row's state: its mark and its words. */
function stateOf(e: Row, p: Paint): { mark: string; words: string; paint: (s: string) => string } {
  if (e.ended) return { mark: '·', words: 'ended', paint: p.dim }
  if (e.state === 'waiting') return { mark: '✋', words: 'waiting on you', paint: p.yellow }
  if (e.state === 'working') return { mark: '⏳', words: 'working', paint: p.cyan }
  if (e.state === 'done') return { mark: '✓', words: e.unread ? `done · ${e.unread} unread` : 'done', paint: p.green }
  return { mark: '○', words: 'idle', paint: p.dim }
}

/**
 * `clued ls`: a line of counts, then a row per session (its state and since when, its folder, title,
 * cost and id, and whether a window has it), with the question it waits on under it; how to come
 * back last. Sessions that ended without stopping (the machine restarted) show once, with how to
 * open them again.
 */
/** An account as `clued ls` and the picker head its sessions (app/accounts.ts). */
export type AccountHead = { name: string; email?: string; plan?: string }

/**
 * The rows by account, when there are several: each account's head (its name, email and plan) and its
 * rows; one group with no head otherwise. Accounts with no rows aren't listed.
 */
export function byAccount<T extends { account?: string }>(rows: T[], accounts: AccountHead[]): { head?: AccountHead; rows: T[] }[] {
  const nameOf = (r: T) => r.account ?? accounts[0]?.name ?? ''
  const names = [...new Set([...accounts.map(a => a.name), ...rows.map(nameOf)])]
  if (accounts.length < 2 && names.length < 2) return [{ rows }]
  return names.map(n => ({ head: accounts.find(a => a.name === n) ?? { name: n }, rows: rows.filter(r => nameOf(r) === n) })).filter(g => g.rows.length)
}

/** "work · you@work.example · Claude Team" */
export const headText = (a: AccountHead, p: Paint) => `${p.bold(a.name)}${p.dim([a.email, a.plan].filter(Boolean).map(x => ` · ${x}`).join(''))}`

export function lsText(rows: Row[], now: number, cols: number, p: Paint, home = homedir(), accounts: AccountHead[] = []): string {
  const live = rows.filter(r => !r.ended)
  if (!rows.length) return `No clued sessions running in the background.\n${p.dim('clued in a folder starts one; closing its window, or /detach, leaves it running.')}\n`
  const waiting = live.filter(r => r.state === 'waiting').length
  const shown = live.filter(r => r.attached).length
  const head = [p.bold(`${live.length} session${live.length === 1 ? '' : 's'} running`), ...(waiting ? [`${waiting} wait${waiting === 1 ? 's' : ''} on you`] : []), ...(shown ? [`${shown} open in a window`] : [])].join(' · ')
  const ids = shortIds(rows.map(r => r.hid))
  // A folder by its name, unless two running folders share one: then by its path.
  const names = new Map<string, Set<string>>()
  for (const r of rows) names.set(basename(r.cwd), (names.get(basename(r.cwd)) ?? new Set()).add(r.cwd))
  const folderOf = (r: Row) => (names.get(basename(r.cwd))!.size > 1 ? tilde(r.cwd, home) : basename(r.cwd))
  const fw = Math.min(24, Math.max(6, ...rows.map(r => width(folderOf(r)))))
  const idw = Math.max(2, ...[...ids.values()].map(width))
  // State 18, since 6, folder, cost 8, memory 8, id: the title has what is left.
  const tw = Math.max(12, cols - (4 + 18 + 6 + 2 + fw + 2 + 8 + 8 + 2 + idw + 14))
  const L: string[] = [head, '', p.dim(`    ${fit('STATE', 18)}${right('SINCE', 5)}  ${fit('FOLDER', fw)}  ${fit('TITLE', tw)}${right('COST', 8)}${right('MEMORY', 8)}  ID`)]
  const groups = byAccount(rows, accounts)
  for (const g of groups) {
    if (g.head) L.push(`${g === groups[0] ? '' : '\n'}${headText(g.head, p)}`)
    for (const r of g.rows) rowLines(r)
  }
  function rowLines(r: Row) {
    const s = stateOf(r, p)
    const at = r.ended ? r.lastChangeAt ?? r.startedAt : r.stateSince ?? r.startedAt
    const cost = r.costUsd ? `$${r.costUsd.toFixed(2)}` : ''
    const mem = r.rss && !r.ended ? memory(r.rss) : ''
    const notes = [...(r.attached && !r.ended ? ['in a window'] : []), ...(r.isOld && !r.ended ? ['older clued: updates once idle'] : [])]
    // Every mark two columns wide (✋ and ⏳ are; ✓, ○ and · get a space), so the columns line up.
    L.push(` ${/[✋⏳]/.test(s.mark) ? s.mark : `${s.mark} `} ${s.paint(fit(s.words, 18))}${right(since(now - at), 5)}  ${p.bold(fit(folderOf(r), fw))}  ${fit(r.title || '(nothing sent yet)', tw)}${right(cost, 8)}${right(mem, 8)}  ${p.cyan(ids.get(r.hid)!)}${notes.length ? p.dim(p.italic(`  ${notes.join(' · ')}`)) : ''}`)
    const indent = ' '.repeat(4 + 18 + 5 + 2 + fw + 2)
    const resume = r.sessionId ? `: clued --resume ${r.sessionId}` : ''
    // The error as fits (the log has it all).
    const errW = cols - indent.length - 1 - resume.length - 22
    const error = r.error && errW >= 10 ? ` (${fit(r.error.replace(/^clued stopped on an error: /, ''), errW).trimEnd()})` : ''
    if (r.ended) L.push(indent + p.dim(r.error ? `stopped on an error${error}${resume}` : `stopped without a word (a restart?)${resume}`))
    else if (r.state === 'waiting' && r.waitText) L.push(indent + p.italic(fit(`“${r.waitText}”`, Math.max(12, cols - indent.length - 1))))
  }
  L.push('', `${p.cyan('clued')} in a folder opens its session · ${p.cyan('clued attach <id>')} opens one from anywhere`, `${p.cyan('clued stop <id>')} stops one${groups.length > 1 ? ` · ${p.cyan('clued --account <name>')} starts one as an account · ${p.cyan('clued accounts')} lists them` : ''}`)
  // No spaces at the ends of rows: the picker's numbers would push a full-width row onto the next line.
  return L.map(l => l.replace(/ +((?:\x1b\[[0-9;]*m)*)$/, '$1')).join('\n') + '\n'
}

/**
 * What the shell shows as a window leaves its session running: what Claude is doing, that you'll be
 * told, and how to come back or stop it.
 */
export function detachText(o: { busy: string; hid: string; many: boolean }, p: Paint): string {
  const lead = `${p.cyan('clued')}: `
  const pad = ' '.repeat(7)
  const first = o.busy ? `Claude keeps working in the background ${p.dim(`(${o.busy})`)}.` : 'This session keeps running in the background.'
  return `${lead}${first}\n${pad}${p.dim('You get a notification when Claude asks you something.')}\n${pad}${p.dim('Run ')}${p.cyan(o.many ? `clued attach ${o.hid}` : 'clued')}${p.dim(o.many ? ' to come back · ' : ' here to come back · ')}${p.cyan('clued ls')}${p.dim(' lists sessions · ')}${p.cyan(`clued stop ${o.hid}`)}${p.dim(' stops this one')}\n`
}

/** `clued stop`'s question, for a session that is still at work or waits on you ('' for one that doesn't). */
export function stopQuestion(e: Entry, p: Paint): string {
  if (e.state !== 'working' && e.state !== 'waiting') return ''
  const why = e.state === 'working' ? p.yellow(`Claude is still working${e.busy ? ` (${e.busy})` : ''}.`) : p.yellow('Claude is waiting on you.')
  return `Stop “${e.title || 'this session'}” in ${basename(e.cwd)}? ${why}\n${p.dim('Its chat stays, and ')}${p.cyan(`clued --resume ${e.sessionId ?? ''}`.trim())}${p.dim(' opens it again.')}  ${p.bold('Stop it? [y/N]')} `
}

/** Memory in a few characters: 310 MB, 1.2 GB. */
export function memory(bytes: number): string {
  const mb = bytes / 2 ** 20
  return mb < 1024 ? `${Math.max(1, Math.round(mb))} MB` : `${(mb / 1024).toFixed(1)} GB`
}

/** How long you were away, for the divider back in a session: 40 s, 14 min, 2 h 5 min. */
export function awayFor(ms: number): string {
  const m = Math.floor(ms / 60_000)
  return m < 1 ? `${Math.max(1, Math.round(ms / 1000))} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
}

/**
 * The question as several sessions run in a folder: the `clued ls` rows, numbered (under their accounts
 * when there are several), and the sessions in that order (1 is the first).
 */
export function chooseText(list: Entry[], now: number, cols: number, p: Paint, accounts: AccountHead[] = [], home = homedir()): { text: string; order: Entry[] } {
  const order = byAccount(list, accounts).flatMap(g => g.rows)
  const rows = lsText(order, now, cols, p, home, accounts).split('\n')
  // The table's rows, numbered: its count line, header and footer stay out.
  const L = [`${p.bold(`${list.length} sessions run in this folder.`)} Which one?`, '']
  let n = 0
  for (const r of rows.slice(3)) {
    if (/^\S*clued/.test(r.replace(/\x1b\[[0-9;]*m/g, ''))) break
    L.push(/^ \S/.test(r) ? ` ${p.cyan(String(++n))}${r}` : r && !r.startsWith(' ') ? ` ${r}` : r ? `  ${r}` : r)
  }
  while (L.at(-1) === '') L.pop()
  if (accounts.length > 1) L.push('')
  L.push(` ${p.cyan('n')}   a new session here${accounts.length > 1 ? p.dim(` (as ${accounts[0]!.name}; clued new --account <name> for another)`) : ''}`, '', p.dim(`1–${list.length} attaches (one in a window moves here) · n starts a new one · Esc: none`))
  return { text: L.join('\n') + '\n', order }
}
