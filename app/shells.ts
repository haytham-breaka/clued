// Background shell commands: a Bash call with run_in_background (or one Claude Code moved to the
// background when it ran past its timeout). Claude Code runs it apart from the turn and writes its
// output to a file; the panel lists each in Agents, under whoever ran it, and a click opens its command and output.
//
// What the stream shows (Claude Code 2.1, headless): the Bash tool_use (input: command, description,
// run_in_background), a `task_started` system event (task_type local_bash, is_backgrounded, the call's
// tool_use_id), then the call's result: "Command running in background with ID: b6txj58po. Output is
// being written to: /tmp/…/tasks/b6txj58po.output. …", with tool_use_result.backgroundTaskId. When it
// ends, `task_updated` (patch.status) and `task_notification` (status completed, failed or killed;
// output_file; summary: 'Background command "…" completed (exit code 0)', '… failed with exit code 1',
// '… was stopped'). KillShell (shell_id) and TaskStop (task_id) stop one. In the session file the end
// is a <task-notification> user message with the same fields, which loadHistory keeps as AgentEnds.
// Claude Code also sends `background_tasks_changed`: every live background task, after each change.
//
// An agent's command: its task_started comes (owned_by_subagent, parent_task_id: the agent's id),
// but its end may never reach the stream: its notification goes to the agent, and Claude Code
// writes it in the agent's transcript (an attachment or a hidden message). So the app also reads
// the agent's calls, results and notifications from that transcript (followAgent in main.ts).
//
// A Monitor (Claude's or an agent's) is listed the same way: its call (input: command, description)
// runs in the background at once, its result says "Monitor started (task b71iunkt5, …)" (and
// tool_use_result.taskId), each event is a notification with no status (the watch goes on), and its
// end one with a status ('Monitor "…" stream ended', '… script failed (exit 1)', '… stopped').

import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs'
import type { ToolUse } from './claude.ts'
import type { Turn } from './session.ts'

/** `ended`: it no longer runs, but nothing said how it went. */
export type ShellState = 'running' | 'done' | 'failed' | 'stopped' | 'ended'

export type Shell = {
  /** The Bash call's tool use id (`task:<id>` for one known only from Claude Code's task event). */
  id: string
  /** Claude Code's id for it ("b6txj58po"), which KillShell, TaskStop and its output file go by. */
  taskId?: string
  command: string
  description: string
  outputFile?: string
  state: ShellState
  /** Its exit code, when Claude Code's summary gives one. */
  exitCode?: number
  startedAt: number
  endedAt?: number
  /** Your messages (turn keys) it was started for. */
  for: string[]
  /** The agent (its Agent call's id) whose own step started it; none for Claude itself. */
  by?: string
  /** How it ended, in Claude Code's words, or why the app can't know more. */
  note?: string
  /** Still running when the Claude Code that ran it stopped: it went with it. */
  isCut?: boolean
  /** The folder it ran in, when the app knows it (Claude's own commands; an agent may work elsewhere). */
  cwd?: string
  /** A Monitor's watch, not a Bash command: it is not run again as one. */
  isMonitor?: boolean
}

/** Each background command, and the shell calls still waiting for their results (by tool use id). */
type Call = ToolUse & { by?: string; for: string[]; at: number; cwd?: string }
/** `live`: the task ids Claude Code has listed as live background tasks (background_tasks_changed). */
export type Shells = { list: Shell[]; calls: Map<string, Call>; live: Set<string> }

export const newShells = (): Shells => ({ list: [], calls: new Map(), live: new Set() })

/** Finished commands stay listed this long (as agents do); one an exit cut off, an hour. */
export const SHELL_KEEP_MS = 10 * 60 * 1000
export const SHELL_CUT_KEEP_MS = 60 * 60 * 1000

/** The commands a panel shows: the running ones, and finished ones for a while. */
export const shownShells = (sh: Shells, now: number) =>
  sh.list.filter(s => s.state === 'running' || now - (s.endedAt ?? now) < (s.isCut ? SHELL_CUT_KEEP_MS : SHELL_KEEP_MS))

const SHELL_TOOLS = new Set(['Bash', 'Monitor', 'KillShell', 'TaskStop'])
/** The calls that start a command: Bash, and Monitor (always in the background). */
const RUNS = new Set(['Bash', 'Monitor'])
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))

/** What a row calls it: its description, else its command's first line. */
export function shellName(s: Shell, max = 60): string {
  const name = s.description.trim() || s.command.trim().split('\n')[0]!.trim() || s.taskId || 'background command'
  return name.length > max ? `${name.slice(0, max - 1)}…` : name
}

/** "running", "done", "failed (exit 2)", "stopped". */
export function shellState(s: Shell): string {
  return s.exitCode != null && s.exitCode !== 0 ? `${s.state} (exit ${s.exitCode})` : s.state
}

/** Claude Code's status for a task, as the app's state. */
const stateOf = (status: string | undefined): ShellState | undefined =>
  status === 'completed' ? 'done' : status === 'failed' ? 'failed' : status === 'killed' || status === 'stopped' ? 'stopped' : undefined

const exitOf = (summary: string | undefined) => {
  const m = summary?.match(/exit code (\d+)/i)
  return m ? Number(m[1]) : undefined
}

const end = (s: Shell, state: ShellState, at: number, note?: string) => {
  if (s.state !== 'running') return
  s.state = state
  s.endedAt = at
  if (note) s.note = note
}

const find = (sh: Shells, ref: { taskId?: string; toolUseId?: string }) =>
  sh.list.find(s => (ref.toolUseId && s.id === ref.toolUseId) || (ref.taskId && s.taskId === ref.taskId))

function add(sh: Shells, call: Call): Shell {
  const i = call.input
  const s: Shell = { id: call.id, command: str(i.command), description: str(i.description), state: 'running', startedAt: call.at, for: call.for, ...(call.by ? { by: call.by } : {}), ...(call.cwd ? { cwd: call.cwd } : {}), ...(call.name === 'Monitor' ? { isMonitor: true } : {}) }
  sh.list.push(s)
  return s
}

/** A Bash call (a background one is listed at once), or one that stops a command: remembered until its result. */
export function onShellCall(sh: Shells, tool: ToolUse, at: number, ctx: { by?: string; for: string[]; cwd?: string }) {
  if (!SHELL_TOOLS.has(tool.name)) return
  const call = { ...tool, ...ctx, at }
  sh.calls.set(tool.id, call)
  if (!RUNS.has(tool.name)) return
  // Listed already from Claude Code's task event (an agent's): now its command, and who ran it, are known.
  const known = sh.list.find(s => s.id === tool.id)
  if (known) fill(known, call)
  else if (tool.input.run_in_background === true || tool.name === 'Monitor') add(sh, call)
}

/** What a call tells about a command listed without it. */
function fill(s: Shell, call: Call) {
  s.command ||= str(call.input.command)
  s.description ||= str(call.input.description)
  if (call.by && !s.by) s.by = call.by
  if (call.cwd && !s.cwd) s.cwd = call.cwd
}

/**
 * A shell call's result: a background command's id and output file (or a foreground one moved to the
 * background past its timeout), or a command stopped. A background call that failed never ran.
 */
export function onShellResult(sh: Shells, toolId: string, text: string, isError: boolean, data: unknown, at: number) {
  const call = sh.calls.get(toolId)
  if (!call) return
  sh.calls.delete(toolId)
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  if (call.name === 'Monitor') {
    const s = sh.list.find(x => x.id === toolId)
    if (!s) return
    const id = str(d.taskId) || text.match(/^\s*Monitor started \(task ([\w-]+)/)?.[1]
    if (isError || !id) sh.list = sh.list.filter(x => x !== s)
    else s.taskId = id
    return
  }
  if (call.name === 'Bash') {
    let s = sh.list.find(x => x.id === toolId)
    if (isError) {
      if (s && !s.taskId) sh.list = sh.list.filter(x => x !== s)
      return
    }
    // Claude Code's own line, at the start of one: a command's output that prints such words (a
    // grep of a transcript, a test file) is no command of its own. A background call's result starts
    // with it; a foreground one moved to the background ends with it, after what it printed so far.
    const id = str(d.backgroundTaskId) || (call.input.run_in_background === true ? text.match(/^\s*Command running in background with ID: ([\w-]+)/)?.[1] : undefined) || text.match(/(?:^|\n)Command did not complete within its \S+ timeout and was moved to the background \(ID: ([\w-]+)\)/)?.[1]
    if (!id) return
    if (!s) {
      s = add(sh, call)
      s.note = 'moved to the background when it ran past its timeout'
    }
    // Listed already from its task event alone (no call id): one row for it, with what the call tells.
    const twin = sh.list.find(x => x !== s && x.taskId === id)
    if (twin) {
      sh.list = sh.list.filter(x => x !== s)
      fill(twin, call)
      s = twin
    }
    s.taskId = id
    const file = text.match(/Output is being written to: (\S+?)\.?(?=\s|$)/)?.[1]
    if (file) s.outputFile = file
    return
  }
  // KillShell { shell_id }, TaskStop { task_id } (or the older shell_id).
  if (isError) return
  const id = str(call.input.task_id ?? call.input.shell_id)
  const s = sh.list.find(x => x.taskId === id)
  if (s) end(s, 'stopped', at, `stopped by ${call.by ? 'its agent' : 'Claude'} (${call.name})`)
}

/** Claude Code's task event, as main.ts gets it from claude.ts. */
export type TaskNews = { phase: 'started' | 'progress' | 'updated' | 'done'; taskId: string; toolUseId?: string; status?: string; text?: string; type?: string; isBackgrounded?: boolean; outputFile?: string; parentTaskId?: string }

/**
 * Claude Code's news about a task, when it is a background command (true: it was one): its id from
 * the start, its end (state, exit code, Claude Code's summary). A background command it starts that
 * no call here shows (an agent's, whose steps aren't streamed) is listed from the event alone.
 */
export function onShellTask(sh: Shells, e: TaskNews, at: number, ctx: { for: string[]; by?: string }): boolean {
  let s = find(sh, e)
  if (!s && e.type === 'local_bash' && e.isBackgrounded === true) {
    const call = e.toolUseId ? sh.calls.get(e.toolUseId) : undefined
    s = add(sh, call ?? { id: e.toolUseId || `task:${e.taskId}`, name: 'Bash', input: { description: e.text ?? '' }, for: ctx.for, at, ...(ctx.by ? { by: ctx.by } : {}) })
  }
  // (A foreground command Claude Code moves to the background is listed from its call's result.)
  if (!s) return false
  if (ctx.by && !s.by) s.by = ctx.by
  if (e.taskId) s.taskId = e.taskId
  if (e.outputFile) s.outputFile = e.outputFile
  const state = stateOf(e.status)
  if ((e.phase === 'done' || e.phase === 'updated') && state) {
    const code = exitOf(e.text)
    if (code != null && s.state === 'running') s.exitCode = code
    end(s, state, at, e.phase === 'done' ? e.text : undefined)
  }
  // Its summary comes with the notification, which can follow the update that ended it (a Monitor's
  // event is no end, and says nothing of how it ended).
  if (e.phase === 'done' && e.status !== 'event' && e.text && !s.note) {
    s.note = e.text
    s.exitCode ??= exitOf(e.text)
  }
  return true
}

/**
 * Claude Code's list of its live background tasks (background_tasks_changed: the whole set, each
 * time it changes). A command it listed and lists no more has ended, even when no word of its end
 * came (an agent's, whose notification went to the agent): how it went is read from the end of its
 * output file ("[exited with code N]"), else unknown. One it still lists runs on, whatever its
 * agent does. One it never listed is left alone (an older Claude Code sends no list).
 */
export function onShellLevel(sh: Shells, ids: string[], at: number) {
  const now = new Set(ids)
  for (const s of sh.list) {
    if (s.state !== 'running' || !s.taskId || now.has(s.taskId) || !sh.live.has(s.taskId)) continue
    const code = s.outputFile ? exitInFile(s.outputFile) : undefined
    if (code != null) s.exitCode = code
    end(s, code == null ? 'ended' : code === 0 ? 'done' : 'failed', at, code == null ? 'ended: Claude Code no longer runs it, and said nothing of how it went' : `exited with code ${code}`)
  }
  for (const id of ids) sh.live.add(id)
}

/** The exit code Claude Code writes at the end of a command's output file, if it wrote one. */
export function exitInFile(path: string): number | undefined {
  try {
    const fd = openSync(path, 'r')
    try {
      const size = fstatSync(fd).size
      const len = Math.min(size, 256)
      const buf = Buffer.alloc(len)
      readSync(fd, buf, 0, len, size - len)
      const m = buf.toString('utf8').match(/\[exited with code (\d+)\]\s*$/)
      return m ? Number(m[1]) : undefined
    } finally {
      closeSync(fd)
    }
  } catch {
    return undefined
  }
}

/** Claude Code stopped: the commands it was running went with it. */
export function onShellsExit(sh: Shells, now: number, why = 'stopped when Claude Code exited') {
  // Its list of live tasks went with it: the next Claude Code starts its own.
  sh.live.clear()
  for (const s of sh.list)
    if (s.state === 'running') {
      end(s, 'stopped', now, why)
      s.isCut = true
    }
}

/**
 * The background commands a session file shows, from its turns (loadHistory): the Bash calls with
 * their results, the stops, and the task notifications that ended them (kept as the turn's agentEnds).
 * One still running at the end went with the Claude Code that ran it.
 */
export function shellsFromTurns(turns: Turn[]): Shells {
  const sh = newShells()
  let last = 0
  for (const t of turns) {
    const forKeys = t.followUp ?? [t.key]
    const endsAt = (n: number) => {
      for (const e of t.agentEnds ?? []) if (e.after === n) onShellTask(sh, { phase: 'done', taskId: e.taskId, ...(e.toolUseId ? { toolUseId: e.toolUseId } : {}), status: e.status, ...(e.summary ? { text: e.summary } : {}) }, e.at, { for: forKeys })
    }
    t.steps.forEach((s, n) => {
      endsAt(n)
      const at = s.at ?? t.at
      last = Math.max(last, at)
      onShellCall(sh, s.tool, at, { for: forKeys, ...(s.cwd ? { cwd: s.cwd } : {}) })
      if (s.result != null) onShellResult(sh, s.tool.id, s.result, !!s.isError, s.data, at)
    })
    endsAt(t.steps.length)
    for (const e of t.agentEnds ?? []) last = Math.max(last, e.at)
    last = Math.max(last, t.at + (t.durationMs ?? 0))
  }
  onShellsExit(sh, last)
  return sh
}

/** What the app asks Claude when you stop a command from its view. */
export const stopText = (s: Shell) =>
  `Please stop the background command “${shellName(s, 80)}”${s.taskId ? ` (task ${s.taskId})` : ''} with TaskStop.`

/** A command that ended without finishing its work (stopped, or by Claude Code's exit, or failed): ↻ run again offers it. */
export const canRerun = (s: Shell) => !s.isMonitor && (s.state === 'stopped' || s.state === 'failed')

/** How it ended, for the message: "it failed (exit 2)", "it was stopped when Claude Code exited". */
const endedHow = (s: Shell) => (s.state === 'failed' ? `it ${shellState(s)}` : `it was ${s.note?.startsWith('stopped') ? s.note : 'stopped'}`)

/** The agent that ran a command, as the app names it: whether it still runs, and its id for SendMessage. */
export type RanBy = { name: string; taskId?: string; isRunning: boolean }

/**
 * What the app asks Claude with ↻ run again: the command's name, how it ended, the whole command
 * and its folder (when known), to run in the background again. One an agent ran: that agent runs it
 * again when it still works or can be sent a message (its work may need the result), else Claude.
 */
export function rerunText(s: Shell, by?: RanBy): string {
  const out = [`Please run the background command “${shellName(s, 80)}” again: ${endedHow(s)}.`]
  const cmd = s.command.trim()
  if (cmd) out.push(cmd.includes('\n') ? `Command:\n${cmd}` : `Command: ${cmd}`)
  if (s.cwd) out.push(`Folder: ${s.cwd}`)
  if (by?.isRunning && by.taskId) out.push(`Your agent ${by.name} (agent ${by.taskId}) ran it and is still working: have it run the command again (SendMessage to it), or run it yourself if that fits better.`)
  else if (by?.taskId) out.push(`Your agent ${by.name} (agent ${by.taskId}) ran it: if its work needs the result, have it run the command again (SendMessage to it); otherwise run it again yourself.`)
  else if (by) out.push(`Your agent ${by.name} ran it, and can't be sent a message: run it again yourself.`)
  out.push('Run it in the background (run_in_background), as before.')
  return out.join('\n')
}

// ---- Its output ------------------------------------------------------------------------

/** The output a view shows: the file's last this many bytes. */
const TAIL_BYTES = 64 * 1024

export type Output = { text: string; size: number; isTail: boolean } | { missing: true }

let cache: { path: string; size: number; mtime: number; out: Output } | undefined

/**
 * A command's output so far, from its file: the last TAIL_BYTES of it (isTail when there is more),
 * each line as a terminal last showed it (a progress bar's \r rewrites keep only the last). Read
 * again only when the file changed.
 */
export function readOutput(path: string): Output {
  let st
  try {
    st = statSync(path)
  } catch {
    return { missing: true }
  }
  if (cache && cache.path === path && cache.size === st.size && cache.mtime === st.mtimeMs) return cache.out
  let raw = ''
  let size = st.size
  try {
    const fd = openSync(path, 'r')
    try {
      size = fstatSync(fd).size
      const from = Math.max(0, size - TAIL_BYTES)
      const buf = Buffer.alloc(size - from)
      const n = readSync(fd, buf, 0, buf.length, from)
      raw = buf.subarray(0, n).toString('utf8')
      // Cut mid-line at the start: that line is partial.
      if (from > 0) raw = raw.slice(raw.indexOf('\n') + 1)
    } finally {
      closeSync(fd)
    }
  } catch {
    return { missing: true }
  }
  const text = raw.split('\n').map(l => l.replace(/\r+$/, '').split('\r').at(-1)!).join('\n')
  const out: Output = { text, size, isTail: size > TAIL_BYTES }
  cache = { path, size: st.size, mtime: st.mtimeMs, out }
  return out
}
