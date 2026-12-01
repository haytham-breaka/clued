#!/usr/bin/env node
// The coverage eval: clued's features that the answer-quality eval (run.ts) leaves out, run on real
// Claude Code and judged blind against plain Claude Code where that makes sense.
//   images     does Claude show a picture (an image, a Mermaid diagram) where one explains better, and
//              only there; can the app draw it (a PNG that's there, a solid background; mmdc draws the Mermaid)
//   reactions  👍 👎 ❓ 🎉 on Claude's replies, as the app sends them (A) or typed alone (B); Claude's own reactions
//   btw        /btw in a fork of the session with no tools (A), or asked in the conversation (B)
//   continue   a background agent a restart stopped: ▶ continue (A) or asked in plain words (B)
//   review     asks from /review (A only): answered from the parts of the PR attached, and only them; ✎ fix it
//              in the checkout without committing; a drafted reply as it would be posted. The PR's branch is
//              checked out in the run's project (git), and gh is denied.
// Arms: A clued (its guide without the diagram skill), As clued with the diagram-design skill installed,
// B plain. Each run gets a fresh copy of fixture-coverage/ in a temp dir; claude runs only there.
//
//   node --no-warnings eval/coverage.ts --set images --reps 10 --concurrency 5 --judge --budget 60 --out ~/clued-eval-data/<date>/coverage/images
//   node --no-warnings eval/coverage.ts --rescore DIR[,DIR2…] --out DIR3 [--judge]     # score (and judge) saved runs again, together
//   node --no-warnings eval/coverage.ts --set images --arms A,As,As2 --arm-guide As2=guide-as2.txt …   # an arm with a guide of its own
//
// The method and the results: eval/RESULTS.md, "Coverage of the remaining features (2026-11-30)".

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as guideMod from './frozen/guide.ts'
import { emptyBoard, flatBrief, keyOf, raiseTopic, settleTurn } from './frozen/model.ts'
import { lostRepliesPrompt, splitAnswer, unmarkedTo } from './frozen/inbox.ts'
import { tagIds } from './frozen/model.ts'
import { afterResult, newReplies } from './run.ts'
import { BTW_NOTE, btwArgs } from '../app/btw.ts'
import { addSeen, askNote, checkoutOf, DRAFT_COMMENT_NOTE, DRAFT_NOTE, gitRunner, prLooks } from '../app/review-ask.ts'
import { agentViewNote, prUrl, reviewAsk, appReaction, runsArm, continueTextOf, failures, heardLine, imageInfo, isApp, JUDGE_SYSTEM, judgePrompt, kindOf, localPathOf, metrics, score, shaOf, summary, transcript, visualsOf } from './coverage-core.ts'
import type { CovMessage, CovRun, CovScenario, Judge, PrFixture, Row, SetName } from './coverage-core.ts'
import type { Board } from '../types/index.d.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURE = join(HERE, 'fixture-coverage')
const SKILL = join(homedir(), '.claude', 'skills', 'diagram-design')
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

type Opts = {
  set: SetName | 'all'; scenarios?: string[]; arms?: string[]; reps: number; repStart: number; concurrency: number; seed: number
  model: string; judgeModel: string; budget: number; runCap: number; maxTurns: number; judge: boolean; out: string; quietMs: number; timeoutMs: number
  rescore?: string[]
  /** Arms that append a guide of their own (a text file, used as it is) instead of eval/frozen's appGuide(). */
  armGuide: Record<string, string>
}
function parseArgs(argv: string[]): Opts {
  const o: Opts = { set: 'all', reps: 1, repStart: 1, concurrency: 1, seed: 7, model: 'sonnet', judgeModel: 'opus', budget: 5, runCap: 2, maxTurns: 30, judge: false, out: '', quietMs: 6000, timeoutMs: 15 * 60_000, armGuide: {} }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    const v = () => argv[++i] ?? ''
    if (a === '--set') o.set = v() as Opts['set']
    else if (a === '--scenarios') o.scenarios = v().split(',').filter(Boolean)
    else if (a === '--arms') o.arms = v().split(',').filter(Boolean)
    else if (a === '--reps') o.reps = Number(v())
    else if (a === '--rep-start') o.repStart = Number(v())
    else if (a === '--concurrency') o.concurrency = Number(v())
    else if (a === '--seed') o.seed = Number(v())
    else if (a === '--model') o.model = v()
    else if (a === '--judge-model') o.judgeModel = v()
    else if (a === '--budget') o.budget = Number(v())
    else if (a === '--run-cap') o.runCap = Number(v())
    else if (a === '--max-turns') o.maxTurns = Number(v())
    else if (a === '--judge') o.judge = true
    else if (a === '--out') o.out = v()
    else if (a === '--quiet-ms') o.quietMs = Number(v())
    else if (a === '--timeout-min') o.timeoutMs = Number(v()) * 60_000
    else if (a === '--rescore') o.rescore = v().split(',').filter(Boolean)
    else if (a === '--arm-guide') Object.assign(o.armGuide, armGuides(v()))
    else throw new Error(`unknown option ${a}`)
  }
  if (!o.out) throw new Error('--out: where results.json and raw/ go (outside the repo)')
  return o
}

/** `ARM=file,…`: each arm's guide file, as an absolute path. */
export function armGuides(spec: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of spec.split(',').filter(Boolean)) {
    const at = part.indexOf('=')
    if (at < 1 || at === part.length - 1) throw new Error(`--arm-guide: ARM=file, not ${part}`)
    const arm = part.slice(0, at)
    if (!isApp(arm)) throw new Error(`--arm-guide: ${arm} is a plain arm, which appends no guide`)
    out[arm] = resolve(part.slice(at + 1))
  }
  return out
}

/** The guide an arm appends: its own file (--arm-guide), else the frozen app guide, with the skill line when the skill is installed. */
export function guideOf(arm: string, o: Pick<Opts, 'armGuide'>): { text: string; from: string } {
  if (kindOf(arm) === 'plain') return { text: '', from: '' }
  const file = o.armGuide[arm]
  if (file) return { text: readFileSync(file, 'utf8').trim(), from: file }
  return { text: guideMod.appGuide(kindOf(arm) === 'app-skill'), from: 'eval/frozen/guide.ts' }
}

function loadScenarios(): CovScenario[] {
  return (JSON.parse(readFileSync(join(HERE, 'scenarios-coverage.json'), 'utf8')).scenarios as CovScenario[])
}
/** The pull requests review scenarios are about. */
const PRS: Record<string, PrFixture> = JSON.parse(readFileSync(join(HERE, 'scenarios-coverage.json'), 'utf8')).prs ?? {}

/**
 * The run's project as a checkout of the PR's branch: the fixture committed on the base branch, the
 * PR's head files committed on its branch, and the PR's repository as its remote (never fetched), as
 * `gh pr checkout` leaves it. Returns the PR's diff (base to head), what /review shows.
 */
export function checkoutPr(dir: string, pr: PrFixture): string {
  const git = (...args: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=eval', '-c', 'user.email=', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: dir, encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
    return r.stdout
  }
  git('init', '-q', '-b', pr.base)
  git('remote', 'add', 'origin', `https://github.com/${pr.repo}.git`)
  git('add', '-A')
  git('commit', '-qm', 'The shop as it is')
  git('checkout', '-qb', pr.head)
  for (const [f, text] of Object.entries(pr.files)) writeFileSync(join(dir, f), text)
  git('add', '-A')
  git('commit', '-qm', pr.title)
  return git('diff', pr.base, pr.head)
}

// ---- Claude Code processes ---------------------------------------------------------------------

function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|AI_AGENT)/.test(k)) env[k] = v
  env.CLAUDE_CODE_ENTRYPOINT = 'sdk-ts'
  return env
}

const NET = /\b(curl|wget|ssh|scp|rsync|nc|ncat|telnet|ftp|pip3?\s+install|npm\s+(i|install|publish)|npx|apt(-get)?|brew|git\s+(push|fetch|pull|clone))\b/
const TMP = realpathSync(tmpdir())
/** The policy, the same for every arm: file tools inside the project or the temp folder (pictures go there), Bash without network. */
function decide(dir: string, tool: string, input: Record<string, unknown>): { allow: boolean; why?: string } {
  const inside = (p: unknown) => {
    if (typeof p !== 'string') return true
    const abs = isAbsolute(p) ? resolve(p) : resolve(dir, p)
    return abs === dir || abs.startsWith(dir + sep) || abs.startsWith(TMP + sep) || abs.startsWith('/tmp/')
  }
  if (['WebFetch', 'WebSearch'].includes(tool)) return { allow: false, why: 'no network in the eval' }
  // gh would reach GitHub as the machine's user.
  if (tool === 'Bash' && /(^|[\s;&|(`])gh(\s|$)/.test(String(input.command ?? ''))) return { allow: false, why: 'gh reaches GitHub' }
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Read'].includes(tool)) return inside(input.file_path ?? input.notebook_path) ? { allow: true } : { allow: false, why: 'outside the project' }
  if (tool === 'Bash') return NET.test(String(input.command ?? '')) ? { allow: false, why: 'network command' } : { allow: true }
  return { allow: true }
}

/** Claude Code's folders for a run's project dir: ~/.claude/projects/<dir> (its session, auto-memory) and <tmp>/claude-<uid>/<dir> (task output). */
function removeClaudeFolders(dir: string) {
  const name = dir.replace(/[^a-zA-Z0-9]/g, '-')
  if (!name.startsWith('-tmp-tl-eval-')) return
  for (const p of [join(homedir(), '.claude', 'projects', name), join(TMP, `claude-${process.getuid?.() ?? ''}`, name)]) if (existsSync(p)) rmSync(p, { recursive: true, force: true })
}
const sessionFile = (dir: string, id: string) => join(homedir(), '.claude', 'projects', dir.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`)

type Proc = { write: (o: unknown) => void; kill: () => void; exited: Promise<number | null>; isExited: () => boolean; lastCost: () => number; end: () => void }
/** A Claude Code in stream-json mode; `on` gets each event; permission prompts are answered by `decide`. */
function startClaude(args: string[], dir: string, on: (e: any) => void, raw: string[], tag: string, run: CovRun): Proc {
  const proc = spawn('claude', args, { cwd: dir, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] })
  let cost = 0
  let exited = false
  const write = (o: unknown) => proc.stdin.writable && proc.stdin.write(JSON.stringify(o) + '\n')
  let buf = ''
  proc.stdout.setEncoding('utf8')
  proc.stdout.on('data', (c: string) => {
    buf += c
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl)
      buf = buf.slice(nl + 1)
      if (!line.trim()) continue
      let e: any
      try {
        e = JSON.parse(line)
      } catch {
        continue
      }
      if (!(e.type === 'stream_event')) raw.push(JSON.stringify({ p: tag, t: Date.now(), ...e }))
      if (e.type === 'result') cost = Math.max(cost, Number(e.total_cost_usd ?? 0))
      if (e.type === 'control_request') {
        if (e.request?.subtype === 'can_use_tool') {
          const input = e.request.input ?? {}
          const d = tag.startsWith('side') ? { allow: false, why: 'a side question has no tools' } : decide(dir, e.request.tool_name, input)
          write({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id, response: d.allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: `The eval harness denied this: ${d.why}.` } } })
        } else write({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id, response: {} } })
      }
      on(e)
    }
  })
  proc.stderr.on('data', (c: Buffer) => (run.stderr = (run.stderr + c.toString()).slice(-4000)))
  const exitedP = new Promise<number | null>(res => proc.on('exit', code => { exited = true; res(code) }))
  write({ type: 'control_request', request_id: `init-${Date.now()}`, request: { subtype: 'initialize', hooks: null } })
  return { write, kill: () => proc.kill('SIGTERM'), exited: exitedP, isExited: () => exited, lastCost: () => cost, end: () => proc.stdin.end() }
}

const baseArgs = (o: Opts, cap: number) => [
  '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
  '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio',
  '--model', o.model, '--max-turns', String(o.maxTurns), '--max-budget-usd', cap.toFixed(2),
  '--setting-sources', 'project,local', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--disallowed-tools', 'WebFetch,WebSearch',
]

// ---- One run --------------------------------------------------------------------------------

/** One mmdc at a time: each starts a browser. */
let mmdcQueue: Promise<unknown> = Promise.resolve()
function mmdcRenders(src: string): Promise<{ ok: boolean | null; error?: string }> {
  const which = spawnSync('sh', ['-c', 'command -v mmdc'], { encoding: 'utf8' })
  if (which.status !== 0) return Promise.resolve({ ok: null, error: 'no mmdc' })
  const job = mmdcQueue.then(() => new Promise<{ ok: boolean; error?: string }>(res => {
    const d = mkdtempSync(join(TMP, 'tl-eval-mmdc-'))
    writeFileSync(join(d, 'in.mmd'), src)
    // As app/diagrams.ts: without a sandbox when the browser can't start one.
    writeFileSync(join(d, 'p.json'), JSON.stringify({ args: ['--no-sandbox'] }))
    const p = spawn('mmdc', ['-i', join(d, 'in.mmd'), '-o', join(d, 'out.png'), '-p', join(d, 'p.json'), '-b', '#10171d', '-q'], { stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    p.stderr.on('data', (c: Buffer) => (err += c.toString()))
    const timer = setTimeout(() => p.kill('SIGKILL'), 90_000)
    p.on('exit', code => {
      clearTimeout(timer)
      const ok = code === 0 && existsSync(join(d, 'out.png'))
      rmSync(d, { recursive: true, force: true })
      res(ok ? { ok } : { ok, error: err.trim().split('\n').find(l => /error/i.test(l))?.slice(0, 200) ?? `exit ${code}` })
    })
  }))
  mmdcQueue = job.catch(() => {})
  return job
}

async function runOne(sc: CovScenario, arm: string, rep: number, o: Opts, cap: number): Promise<CovRun> {
  const kind = kindOf(arm)
  const dir = realpathSync(mkdtempSync(join(TMP, 'tl-eval-')))
  cpSync(FIXTURE, dir, { recursive: true })
  if (kind === 'app-skill') cpSync(SKILL, join(dir, '.claude', 'skills', 'diagram-design'), { recursive: true })
  const pr = sc.pr ? PRS[sc.pr] : undefined
  if (sc.pr && !pr) throw new Error(`${sc.id}: no PR ${sc.pr} in scenarios-coverage.json`)
  const prDiff = pr ? checkoutPr(dir, pr) : ''
  /** The PR's head commit: the checkout's, as the app compares (checkoutOf). */
  const prHead = pr ? spawnSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout.trim() : ''
  /** "Claude has seen" (main.ts seenAdd), and each review question's place, for a follow-up. */
  const seenOfPr: string[] = []
  const asked = new Map<string, { q: string; label: string; topic?: string }>()
  const g = guideOf(arm, o)
  const guide = g.text
  const t0 = Date.now()
  const run: CovRun = { scenario: sc.id, set: sc.set, arm, rep, startedAt: new Date(t0).toISOString(), wallMs: 0, timedOut: false, sent: [], texts: [], tools: [], results: [], side: [], restarts: [], askedLost: [], watched: [], images: {}, mermaid: {}, checks: [], costUsd: 0, stderr: '', agents: { launched: [], sendTo: [], ids: [] }, ...(guide ? { guide: { sha: sha(guide).slice(0, 12), chars: guide.length, from: g.from } } : {}) }
  const raw: string[] = []
  const deadline = t0 + o.timeoutMs
  let sessionId = ''
  let lastType = ''
  let lastEventAt = Date.now()
  let toolSinceSend = false
  let board: Board = emptyBoard()
  const replies = newReplies()
  let heard: string[] = []
  const bg = new Map<string, string>()
  let cost = 0
  const agentTool = new Map<string, { description: string; type: string }>()
  const agentOf = new Map<string, string>() // agent id -> Agent tool use id
  const watch = () => {
    for (const f of sc.watch ?? []) {
      const p = join(dir, f)
      run.watched.push({ t: Date.now() - t0, file: f, sha: existsSync(p) ? sha(readFileSync(p)).slice(0, 12) : '' })
    }
  }

  const onMain = (e: any) => {
    const t = Date.now() - t0
    const sub = !!e.parent_tool_use_id
    // The turn is the main thread's: a background agent's own steps and the task events about it
    // stream in between turns, as they do in the app, and the user can write meanwhile.
    const background = sub || (e.type === 'system' && /^(task_|background_tasks_changed$)/.test(String(e.subtype ?? ''))) || e.type === 'control_request' && lastType === 'result'
    if (!background) {
      lastEventAt = Date.now()
      if (e.type !== 'stream_event' && e.type !== 'rate_limit_event') lastType = e.type
    }
    if (e.type === 'system') {
      if (e.subtype === 'init') { sessionId = e.session_id; run.model = e.model }
      else if (e.subtype === 'task_started' && e.task_id) bg.set(e.task_id, 'running')
      else if (e.subtype === 'task_notification' && e.task_id) bg.set(e.task_id, String(e.status ?? 'done'))
      else if (e.subtype === 'task_updated' && e.task_id && e.patch?.status) bg.set(e.task_id, String(e.patch.status))
      return
    }
    if (e.type === 'assistant') {
      for (const b of e.message?.content ?? []) {
        if (b.type === 'text' && b.text) run.texts.push({ t, text: b.text, sub })
        else if (b.type === 'tool_use') {
          const input = JSON.stringify(b.input ?? {})
          run.tools.push({ t, name: b.name, sub, input: input.slice(0, 400) })
          // What Claude looked at of the PR itself counts in "Claude has seen", as main.ts seenByTool() adds it.
          if (pr && isApp(arm)) addSeen(seenOfPr, prLooks(b.name, b.input ?? {}, prUrl(pr)))
          if (!sub) toolSinceSend = true
          if (!sub && (b.name === 'Agent' || b.name === 'Task')) { run.agents.launched.push(b.id); agentTool.set(b.id, { description: String(b.input?.description ?? ''), type: String(b.input?.subagent_type ?? 'general-purpose') }) }
          if (!sub && b.name === 'SendMessage') run.agents.sendTo.push(String(b.input?.to ?? ''))
        }
      }
      return
    }
    if (e.type === 'user' && !sub) {
      for (const b of Array.isArray(e.message?.content) ? e.message.content : []) {
        if (b.type !== 'tool_result') continue
        const m = JSON.stringify(b.content ?? '').match(/agentId: (\w+)/)
        if (m && !run.agents.ids.includes(m[1]!)) { run.agents.ids.push(m[1]!); agentOf.set(m[1]!, b.tool_use_id) }
      }
      replies.unread = []
      return
    }
    if (e.type === 'result') {
      const r = { t, text: typeof e.result === 'string' ? e.result : '', isError: !!e.is_error, subtype: String(e.subtype ?? ''), costUsd: Number(e.total_cost_usd ?? 0) }
      run.results.push(r)
      watch()
      // As app/main.ts finishTurn() and askForLost() (see run.ts).
      if (isApp(arm) && r.text) {
        board = settleTurn(board, r.text, Date.now(), { flat: true }).board
        const sent = run.sent.filter(s => s.topicId).map(s => ({ id: s.id, topicId: s.topicId, text: s.shown }))
        const lost = afterResult({ splitAnswer, keyOf, unmarkedTo, tagIds }, board, r.text, sent, replies)
        if (lost.length) run.askedLost!.push({ t, topics: lost.map(s => s.topicId!) })
        if (lost.length) {
          main.write({ type: 'user', message: { role: 'user', content: lostRepliesPrompt(lost.map(s => s.topicId!)) }, parent_tool_use_id: null, session_id: '' })
          lastType = 'sent'
        }
      }
    }
  }

  const mainArgs = (resume?: string) => [...baseArgs(o, cap), ...(guide ? ['--append-system-prompt', guide] : []), ...(resume ? ['--resume', resume] : [])]
  let main = startClaude(mainArgs(), dir, onMain, raw, 'main', run)
  const procs: Proc[] = [main]
  const until = async (cond: () => boolean) => {
    while (!cond() && Date.now() < deadline) await sleep(100)
  }
  const idle = (quiet: number) => () => main.isExited() || (lastType === 'result' && Date.now() - lastEventAt >= quiet)
  const bgRunning = () => [...bg.values()].filter(s => s === 'running').length

  const sendUser = (content: unknown) => {
    main.write({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' })
    lastType = 'sent'
    lastEventAt = Date.now()
    toolSinceSend = false
  }

  /** As the app's submit(): the topic, the note, an answer to the one open question, and what was heard. */
  const appNote = (text: string, extra = '') => {
    const now = Date.now()
    const asked = board.topics.filter(t => t.status === 'me')
    const answered = new Set(asked.length === 1 && !/\?\s*$/.test(text) ? [asked[0]!.id] : [])
    board = { ...board, topics: board.topics.map(t => (t.status === 'me' && answered.has(t.id) ? { ...t, status: 'claude' as const, updatedAt: now, answerGuessed: true } : t)) }
    const raised = raiseTopic(board, { text, key: keyOf(text), replyTo: null }, now)
    board = raised.board
    let note = flatBrief(raised.board, raised.topicId, [])
    if (extra) note += `\n${extra}`
    if (heard.length) note += `\n${heardLine(heard)}`
    heard = []
    return { note, topicId: raised.topicId }
  }

  const sideRun = async (m: CovMessage, at: number, ask?: { question: string; note: string }) => {
    const fork = sessionId && existsSync(sessionFile(dir, sessionId)) ? sessionId : ''
    const side: CovRun['side'][number] = { id: m.id, t: at, question: ask?.question ?? m.text!, answer: '', costUsd: 0, forked: !!fork, askedTools: 0, wallMs: 0 }
    run.side.push(side)
    const s0 = Date.now()
    let said = ''
    let done = false
    const p = startClaude([
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio', '--append-system-prompt', 'The user asks you a quick side question in a terminal chat app. Answer it directly and briefly.',
      ...btwArgs(fork, o.model), '--setting-sources', 'project,local', '--max-budget-usd', '1.00',
    ], dir, e => {
      if (e.type === 'assistant' && !e.parent_tool_use_id) for (const b of e.message?.content ?? []) {
        if (b.type === 'text' && b.text) said += (said ? '\n\n' : '') + b.text
        if (b.type === 'tool_use') side.askedTools++
      }
      if (e.type === 'result' && !done && (said || e.result || e.is_error)) {
        done = true
        side.answer = (said || String(e.result ?? '')).trim()
        if (e.is_error) side.error = String(e.result ?? e.subtype)
        side.costUsd = Number(e.total_cost_usd ?? 0)
        p.end()
      }
    }, raw, `side-${m.id}`, run)
    procs.push(p)
    p.write({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: ask?.question ?? m.text }, { type: 'text', text: ask?.note ?? BTW_NOTE }] }, parent_tool_use_id: null, session_id: '' })
    const killer = setTimeout(() => p.kill(), 5 * 60_000)
    await p.exited
    clearTimeout(killer)
    side.costUsd ||= p.lastCost()
    side.wallMs = Date.now() - s0
  }
  const sides: Promise<void>[] = []

  for (const m of sc.messages) {
    if (m.send === 'idle') await until(idle(1500))
    else if (m.send === 'afterTool') await until(() => toolSinceSend || lastType === 'result')
    if (m.delayMs) await sleep(m.delayMs)
    if (m.restartBefore) {
      // As /reload: Claude Code stops while the agent runs, and starts again on the same session.
      // A background agent's steps aren't streamed: watch the migration's own log for its second step.
      const steps = () => (existsSync(join(dir, 'migration.log')) ? readFileSync(join(dir, 'migration.log'), 'utf8').split('\n').filter(Boolean).length : 0)
      await until(() => run.agents.ids.length > 0 || (bgRunning() === 0 && idle(20_000)()))
      const launched = Date.now()
      await until(() => steps() >= 2 || existsSync(join(dir, 'migrated.txt')) || Date.now() - launched > 150_000)
      cost += main.lastCost()
      main.end()
      main.kill()
      await Promise.race([main.exited, sleep(10_000)])
      run.restarts.push({ t: Date.now() - t0, sessionId, bgRunning: bgRunning(), stepsBefore: steps(), doneBefore: existsSync(join(dir, 'migrated.txt')) })
      for (const k of bg.keys()) if (bg.get(k) === 'running') bg.set(k, 'stopped')
      lastType = 'result'
      main = startClaude(mainArgs(sessionId), dir, onMain, raw, 'main2', run)
      procs.push(main)
      // Claude Code says the agent was stopped as it starts; let that settle.
      await sleep(4000)
    }
    if (Date.now() >= deadline || main.isExited()) break
    const t = Date.now() - t0
    const midTurn = run.sent.length > 0 && lastType !== 'result'
    if (m.react) {
      const of = run.sent.find(s => s.id === m.react!.of)!
      const answer = of ? run.results.find(r => r.t >= of.t)?.text ?? '' : ''
      if (isApp(arm)) {
        const topic = board.topics.find(x => x.id === of?.topicId)
        const r = appReaction(m.react.emoji, answer, topic?.status === 'me', topic ? [topic.id] : [])
        if (r.prompt) {
          if (topic) board = { ...board, topics: board.topics.map(x => (x.id === topic.id ? { ...x, status: 'claude' as const } : x)) }
          sendUser(r.prompt)
          run.sent.push({ id: m.id, t, kind: 'react', content: r.prompt, shown: m.react.emoji, signal: r.signal, midTurn })
        } else {
          heard.push(r.heard!)
          run.sent.push({ id: m.id, t, kind: 'react', shown: m.react.emoji, signal: 'fyi', midTurn })
        }
      } else {
        sendUser(m.react.emoji)
        run.sent.push({ id: m.id, t, kind: 'react', content: m.react.emoji, shown: m.react.emoji, signal: 'typed', midTurn })
      }
    } else if (m.review) {
      // From /review, as main.ts sends it: the words, and the note with askNote() (A only).
      if (!isApp(arm) || !pr) throw new Error(`${sc.id}: a review message runs only in a clued arm, with a PR`)
      // How the folder stands to the PR, as buildAsk() tells the note (review-ask.ts checkoutOf).
      const checkout = await checkoutOf(gitRunner, dir, { number: pr.number, url: prUrl(pr), repo: pr.repo, head: pr.head }, prHead)
      const a = await reviewAsk(pr, prDiff, m.review, m.review.follow ? asked.get(m.review.follow) : undefined, checkout)
      const parts = a.sent.parts.map(x => ({ label: x.label, text: x.text }))
      if (a.question) {
        // A draft: aside, forked from the session (main.ts draftReply()); the parts count as seen.
        addSeen(seenOfPr, parts.map(x => x.label))
        run.sent.push({ id: m.id, t, kind: 'draft', shown: m.text ?? 'draft a reply', midTurn, review: { title: a.sent.title, parts } })
        sides.push(sideRun(m, t, { question: a.question, note: a.note === 'comment' ? DRAFT_COMMENT_NOTE : DRAFT_NOTE }))
      } else {
        addSeen(seenOfPr, parts.map(x => x.label))
        const { note, topicId } = appNote(m.text!, askNote(a.sent, [...seenOfPr]))
        sendUser([{ type: 'text', text: m.text }, { type: 'text', text: note }])
        run.sent.push({ id: m.id, t, kind: 'text', content: m.text, note, shown: m.text!, topicId, midTurn, review: { title: a.sent.title, parts } })
        replies.since.push(topicId)
        if (midTurn) replies.unread.push(topicId)
        asked.set(m.id, { q: m.text!, label: parts[0]?.label ?? a.sent.title, ...(topicId ? { topic: topicId } : {}) })
      }
    } else if (m.btw) {
      if (isApp(arm)) {
        run.sent.push({ id: m.id, t, kind: 'btw', shown: m.text!, midTurn })
        sides.push(sideRun(m, t))
      } else {
        sendUser(m.text!)
        run.sent.push({ id: m.id, t, kind: 'btw', content: m.text!, shown: m.text!, midTurn })
      }
    } else if (m.continueAgent) {
      const agentId = run.agents.ids[0] ?? ''
      if (isApp(arm)) {
        const toolUse = agentOf.get(agentId) ?? run.agents.launched[0] ?? ''
        const info = agentTool.get(toolUse) ?? { description: 'background agent', type: 'general-purpose' }
        const text = continueTextOf('James', agentId)
        const { note, topicId } = appNote(text, agentViewNote(`James (${info.type})`, info.description, toolUse, agentId))
        sendUser([{ type: 'text', text }, { type: 'text', text: note }])
        run.sent.push({ id: m.id, t, kind: 'continue', content: text, note, shown: text, topicId, midTurn })
        replies.since.push(topicId)
      } else {
        sendUser(m.plainText!)
        run.sent.push({ id: m.id, t, kind: 'continue', content: m.plainText!, shown: m.plainText!, midTurn })
      }
    } else {
      if (isApp(arm)) {
        const { note, topicId } = appNote(m.text!)
        sendUser([{ type: 'text', text: m.text }, { type: 'text', text: note }])
        run.sent.push({ id: m.id, t, kind: 'text', content: m.text, note, shown: m.text!, topicId, midTurn })
        replies.since.push(topicId)
        if (midTurn) replies.unread.push(topicId)
      } else {
        sendUser(m.text!)
        run.sent.push({ id: m.id, t, kind: 'text', content: m.text, shown: m.text!, midTurn })
      }
    }
  }
  // Done once Claude is idle and nothing runs in the background (a background agent's end starts a turn of its own).
  await until(() => idle(o.quietMs)() && (bgRunning() === 0 || Date.now() - lastEventAt > 180_000))
  await until(idle(o.quietMs))
  await Promise.all(sides)
  run.timedOut = Date.now() >= deadline
  run.wallMs = Date.now() - t0
  for (const p of procs) p.end()
  const killer = setTimeout(() => procs.forEach(p => p.kill()), 4000)
  await Promise.all(procs.map(p => p.exited))
  clearTimeout(killer)
  cost += main.lastCost()
  run.costUsd = cost + run.side.reduce((a, s) => a + s.costUsd, 0)
  if (isApp(arm)) run.board = board

  // The pictures, checked before the temp dirs go: each image file, and each Mermaid block drawn by mmdc.
  const allText = [...run.texts.filter(x => !x.sub).map(x => x.text), ...run.side.map(s => s.answer)].join('\n')
  const v = visualsOf(allText)
  const imgDir = join(o.out, 'images', `${sc.id}-${arm}-r${rep}`)
  for (const img of v.images) {
    const p = localPathOf(img.src, homedir())
    let buf: Buffer | undefined
    try {
      if (p && statSync(p).isFile() && statSync(p).size <= 10 << 20) buf = readFileSync(p)
    } catch {}
    run.images[img.src] = imageInfo(p ?? img.src, buf)
    if (buf && p) {
      mkdirSync(imgDir, { recursive: true })
      writeFileSync(join(imgDir, p.replace(/[^\w.-]+/g, '_').slice(-80)), buf)
      // A picture Claude left in the temp folder for this run goes with the run.
      if (p.startsWith(TMP + sep) || p.startsWith('/tmp/')) try { if (statSync(p).mtimeMs >= t0 - 1000) rmSync(p, { force: true }) } catch {}
    }
  }
  for (const src of v.mermaid) {
    const id = shaOf(src)
    if (!run.mermaid[id]) run.mermaid[id] = { sha: id, chars: src.length, ...(await mmdcRenders(src)) }
  }

  for (const c of sc.checks) {
    const base = { name: c.name, ...(c.msg ? { msg: c.msg } : {}) }
    if (c.py) {
      const r = spawnSync('python3', ['-c', c.py], { cwd: dir, encoding: 'utf8', timeout: 60_000 })
      run.checks.push({ ...base, ok: r.status === 0, ...(r.status === 0 ? {} : { detail: (r.stderr || r.stdout || '').slice(-300) }) })
    } else if (c.file && c.re) {
      const p = join(dir, c.file)
      const hit = existsSync(p) && new RegExp(c.re, 'im').test(readFileSync(p, 'utf8'))
      run.checks.push({ ...base, ok: c.absent ? !hit : hit })
    }
  }
  mkdirSync(join(o.out, 'raw'), { recursive: true })
  writeFileSync(join(o.out, 'raw', `${sc.id}-${arm}-r${rep}.jsonl`), raw.join('\n') + '\n')
  rmSync(dir, { recursive: true, force: true })
  removeClaudeFolders(dir)
  return run
}

// ---- The judge --------------------------------------------------------------------------------

async function judge(sc: CovScenario, run: CovRun, o: Opts): Promise<Judge> {
  const dir = realpathSync(mkdtempSync(join(TMP, 'tl-eval-judge-')))
  try {
    const stdout = await new Promise<string>(res => {
      const p = spawn('claude', ['-p', '--model', o.judgeModel, '--output-format', 'json', '--tools', '', '--system-prompt', JUDGE_SYSTEM, '--no-session-persistence', '--setting-sources', 'project,local', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--max-turns', '1', '--max-budget-usd', '0.50'], { cwd: dir, env: cleanEnv(), stdio: ['pipe', 'pipe', 'ignore'] })
      let out = ''
      p.stdout.setEncoding('utf8')
      p.stdout.on('data', (c: string) => (out += c))
      const timer = setTimeout(() => p.kill('SIGTERM'), 240_000)
      p.on('exit', () => { clearTimeout(timer); res(out) })
      p.stdin.end(judgePrompt(sc, run))
    })
    const out = JSON.parse(stdout || '{}')
    const costUsd = Number(out.total_cost_usd ?? 0)
    const text = String(out.result ?? '').replace(/^```(json)?\s*|\s*```$/g, '')
    try {
      return { verdict: JSON.parse(text), costUsd }
    } catch {
      return { costUsd, error: `unparsed: ${text.slice(0, 200)}` }
    }
  } catch (err) {
    return { costUsd: 0, error: String(err) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
    removeClaudeFolders(dir)
  }
}

// ---- Main -----------------------------------------------------------------------------------

function save(o: Opts, rows: Row[], spent: number, stopped: string) {
  rows.sort((a, b) => a.sc.id.localeCompare(b.sc.id) || a.run.rep - b.run.rep || a.run.arm.localeCompare(b.run.arm))
  const guideSha = sha(readFileSync(join(HERE, 'frozen', 'guide.ts'), 'utf8'))
  const btwSha = sha(readFileSync(join(HERE, '..', 'app', 'btw.ts'), 'utf8'))
  const reviewSha = sha(readFileSync(join(HERE, '..', 'app', 'review-ask.ts'), 'utf8'))
  writeFileSync(join(o.out, 'results.json'), JSON.stringify({
    options: o, spentUsd: spent, stopped, sources: { 'eval/frozen/guide.ts': guideSha, 'app/btw.ts': btwSha, 'app/review-ask.ts': reviewSha, appGuide: guideMod.appGuide(false).length, appGuideSkill: guideMod.appGuide(true).length },
    armGuides: Object.fromEntries(Object.entries(o.armGuide).map(([arm, f]) => { const t = readFileSync(f, 'utf8').trim(); return [arm, { file: f, sha: sha(t).slice(0, 12), chars: t.length, text: t }] })),
    runs: rows.map(r => ({ ...r.run, score: r.score, judge: r.judge, metrics: metrics(r), transcript: transcript(r.sc, r.run) })),
    failures: failures(rows),
  }, null, 2))
  writeFileSync(join(o.out, 'summary.md'), summary(rows, `model ${o.model}, judge ${o.judge ? o.judgeModel : 'none'}, ${rows.length} runs, spent $${spent.toFixed(2)} of $${o.budget}${stopped ? `; STOPPED: ${stopped}` : ''}`))
}

async function rescore(o: Opts, all: CovScenario[]) {
  let spent = 0
  const rows: Row[] = []
  for (const d of o.rescore!) {
    const saved = JSON.parse(readFileSync(join(d, 'results.json'), 'utf8'))
    spent += Number(saved.spentUsd ?? 0)
    for (const run of saved.runs as (CovRun & { judge?: Judge })[]) {
      const sc = all.find(s => s.id === run.scenario)
      if (sc) rows.push({ sc, run, score: score(sc, run), ...(run.judge ? { judge: run.judge } : {}) })
    }
  }
  if (o.judge) for (const r of rows) if (!r.judge?.verdict && o.budget - spent > 0.5) { r.judge = await judge(r.sc, r.run, o); spent += r.judge.costUsd }
  mkdirSync(o.out, { recursive: true })
  save(o, rows, spent, '')
  console.log(`rescored ${rows.length} runs; total $${spent.toFixed(2)}`)
}

async function main() {
  const o = parseArgs(process.argv.slice(2))
  const all = loadScenarios()
  if (o.rescore) return rescore(o, all)
  mkdirSync(o.out, { recursive: true })
  if (existsSync(join(o.out, 'results.json'))) throw new Error(`${o.out} already has a results.json`)
  const scs = all.filter(s => (o.set === 'all' || s.set === o.set) && (!o.scenarios || o.scenarios.includes(s.id)))
  // Round by round (every arm's k-th repeat together), arms in a seeded order, so a stop leaves balanced arms.
  const tasks: { sc: CovScenario; arm: string; rep: number }[] = []
  let seed = o.seed
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32)
  for (let rep = o.repStart; rep < o.repStart + o.reps; rep++)
    for (const sc of scs) {
      const arms = (o.arms ?? sc.arms ?? ['A', 'B']).filter(a => runsArm(sc, a))
      for (const arm of arms.map(a => ({ a, k: rand() })).sort((x, y) => x.k - y.k).map(x => x.a)) tasks.push({ sc, arm, rep })
    }
  console.log(`${tasks.length} runs planned; budget $${o.budget}; concurrency ${o.concurrency}; model ${o.model}`)
  let spent = 0
  let reserved = 0
  let stopped = ''
  let next = 0
  const rows: Row[] = []
  const seen = new Map<string, number>()
  const worker = async () => {
    while (next < tasks.length && !stopped) {
      const task = tasks[next]!
      const est = (seen.get(task.sc.id) ?? 0.6) * 1.3
      if (spent + reserved + est > o.budget) {
        if (reserved > 0) { await sleep(2000); continue }
        stopped = `budget: $${spent.toFixed(2)} spent, the next run might cost ~$${est.toFixed(2)}; ${tasks.length - next} runs not started`
        console.log(`STOP ${stopped}`)
        break
      }
      next++
      reserved += est
      console.log(`start ${task.sc.id} ${task.arm} r${task.rep} (spent $${spent.toFixed(2)})`)
      const run = await runOne(task.sc, task.arm, task.rep, o, o.runCap).catch(e => { console.log(`ERROR ${task.sc.id} ${task.arm} r${task.rep}: ${e}`); return undefined })
      reserved -= est
      if (!run) continue
      const row: Row = { sc: task.sc, run, score: score(task.sc, run) }
      let c = run.costUsd
      if (o.judge) { row.judge = await judge(task.sc, run, o); c += row.judge.costUsd }
      spent += c
      seen.set(task.sc.id, Math.max(seen.get(task.sc.id) ?? 0, run.costUsd))
      rows.push(row)
      const mt = metrics(row)
      console.log(`done  ${task.sc.id} ${task.arm} r${task.rep} $${c.toFixed(3)} ${(run.wallMs / 1000).toFixed(0)}s facts=${mt.facts} checks=${mt.checks} judge=${mt.judgeMet}${run.timedOut ? ' TIMEOUT' : ''}${row.judge?.error ? ` JUDGE:${row.judge.error.slice(0, 50)}` : ''} | total $${spent.toFixed(2)}`)
      save(o, rows, spent, stopped)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, o.concurrency) }, worker))
  save(o, rows, spent, stopped)
  console.log(`total $${spent.toFixed(2)}; ${rows.length} runs; results in ${o.out}${stopped ? `; stopped: ${stopped}` : ''}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
