// The usability eval: an AI user (headless `claude -p`) is given a task and clued's screen as text, and
// answers each time with one action (keys, text, a click or hover at a label or cell, a scroll, or done
// / give up). clued runs on the scripted fake Claude (tests/e2e/fake-usability.ts) in its own tmux
// server, with HOME in a temp dir: the AI user's calls are the only real API spend.
//
//   node --no-warnings eval/usability/run.ts --tasks all --reps 5 --size 160x45 --model sonnet --persona developer \
//     --concurrency 3 --budget 60 --data ~/clued-eval-data/usability-2026-11-29 --label sonnet-dev-160
//
// Raw data (every screen, each step's note and action, what reached Claude, the app's kept state) goes
// under --data, outside the repo: it is never committed. summary.ts turns results.jsonl into tables.

import { spawn } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findAll, metrics, normalize, parseReply, showScreen, tmuxKey, viewOf, type Action, type Step } from './core.ts'
import { prepare } from './scenario.ts'
import { TASKS, type Evidence, type Task } from './tasks.ts'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** The /btw side Claudes' questions, from the fake's side.log: each one's start line (its args), then the message it got. */
export function sideQuestions(log: string): Evidence['side'] {
  const out: Evidence['side'] = []
  let args: string[] = []
  for (const l of log.split('\n').filter(Boolean)) {
    const e = JSON.parse(l)
    if (Array.isArray(e.args)) args = e.args
    else if (e.type === 'user') {
      const c = e.message?.content
      out.push({ text: Array.isArray(c) ? String(c[0]?.text ?? '') : String(c ?? ''), args })
    }
  }
  return out
}

type Opts = {
  tasks: Task[]
  reps: number
  width: number
  height: number
  model: string
  persona: 'developer' | 'nontech'
  concurrency: number
  budget: number
  maxSteps: number
  data: string
  label: string
  firstRep: number
}

function parseArgs(argv: string[]): Opts {
  const o: Opts = { tasks: TASKS, reps: 1, width: 160, height: 45, model: 'sonnet', persona: 'developer', concurrency: 1, budget: 60, maxSteps: 20, data: join(homedir(), 'clued-eval-data', 'usability-2026-11-29'), label: '', firstRep: 1 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    const v = () => argv[++i]!
    if (a === '--tasks') {
      const ids = v()
      o.tasks = ids === 'all' ? TASKS : ids.split(',').map(id => TASKS.find(t => t.id === id || t.id.startsWith(`${id}-`)) ?? (() => { throw new Error(`no task ${id}`) })())
    } else if (a === '--reps') o.reps = Number(v())
    else if (a === '--first-rep') o.firstRep = Number(v())
    else if (a === '--size') [o.width, o.height] = v().split('x').map(Number) as [number, number]
    else if (a === '--model') o.model = v()
    else if (a === '--persona') o.persona = v() as Opts['persona']
    else if (a === '--concurrency') o.concurrency = Number(v())
    else if (a === '--budget') o.budget = Number(v())
    else if (a === '--max-steps') o.maxSteps = Number(v())
    else if (a === '--data') o.data = v()
    else if (a === '--label') o.label = v()
    else throw new Error(`unknown flag ${a}`)
  }
  if (!o.label) o.label = `${o.model}-${o.persona}-${o.width}x${o.height}`
  return o
}

// ---- What the AI user knows -----------------------------------------------------------------------

/**
 * The README's first screen, as a visitor to the GitHub page sees it: the tagline, the two paragraphs
 * under it and the demo animation (its alt text says what it shows). Nothing below "Why clued".
 */
export function readmeFirstScreen(): string {
  const md = readFileSync(join(REPO, 'README.md'), 'utf8')
  const top = md.slice(0, md.indexOf('## Why clued'))
  const alt = top.match(/<img src="docs\/demo\.gif"[^>]*alt="([^"]+)"/)?.[1]
  const text = top
    .replace(/<h1[\s\S]*?<\/h1>/, '# clued')
    .replace(/^\[!\[.*$/gm, '')
    .replace(/<p align="center"><img src="docs\/demo\.gif"[^\n]*<\/p>/, alt ? `[The page's demo animation shows: ${alt}.]` : '')
    .replace(/<p align="center"><b><a href="docs\/demo\.mp4">([^<]+)<\/a><\/b><\/p>/, '')
    .replace(/\*\*/g, '')
    .replace(/\n{3,}/g, '\n\n')
  return text.trim()
}

const PERSONAS: Record<Opts['persona'], string> = {
  developer: 'You are a software developer who uses Claude Code every day and has just installed clued. You are at home in a terminal and know the usual keys of terminal apps and chat apps.',
  nontech: 'You are a product manager, not a developer. You use Claude through this app because a colleague set it up for you. You are comfortable with chat apps like Slack and WhatsApp, but terminals are new to you: you prefer clicking what you can see over keyboard shortcuts, and you don\'t know vim or emacs keys.',
}

function systemPrompt(persona: Opts['persona']): string {
  return [
    `You are trying out a terminal chat app called clued, as a first-time user. ${PERSONAS[persona]}`,
    'All you know about clued is the top of its README, below. You have not read its docs or its code. You have used it for a few minutes: the conversation on screen is yours.',
    '',
    '----- README (top of the page) -----',
    readmeFirstScreen(),
    '----- end of README -----',
    '',
    'Each turn you get your task, what you did so far, and the terminal screen as text: numbered rows (the row number and | are not on screen), a column ruler, and labels that look clickable with their row and column. The panel is on the left of the first │ column; the chat is on the right.',
    'Do one action per turn, as a person would: press a key, type text, click or hover with the mouse, or scroll. Then you see the new screen.',
    'Reply with ONE JSON object and nothing else:',
    '{"thought": "<one or two short sentences: what you notice and why this action>", "confused": <true if you are unsure where to go or what something means, else false>, "action": <one action>}',
    'Actions:',
    '- {"type":"key","key":"Enter"}: one key or combination, named as on a keyboard: Enter, Esc, Tab, Shift+Tab, Backspace, Space, Up, Down, Left, Right, PageUp, PageDown, Home, End, Ctrl+G, Alt+Up, Alt+Enter, F1, or a single character such as y.',
    '- {"type":"type","text":"..."}: types the text into whatever has the keyboard (it does not press Enter).',
    '- {"type":"click","label":"text on screen","nth":0}: a left click on the first cell of that text (nth picks a later match, 0 = first). Or {"type":"click","row":12,"col":40}.',
    '- {"type":"hover","label":"..."} or {"type":"hover","row":12,"col":40}: moves the mouse pointer there without clicking.',
    '- {"type":"scroll","dir":"up","row":20,"col":80}: one turn of the mouse wheel over that cell.',
    '- {"type":"wait"}: wait a few seconds.',
    '- {"type":"done","answer":"..."}: the task is done; answer its question, if it asked one.',
    '- {"type":"give_up","reason":"..."}: you would stop trying here.',
    'Work it out from the screen, as a new user would. Keep thoughts short.',
  ].join('\n')
}

function stepPrompt(task: Task, steps: Step[], screen: string, pointer: { row: number; col: number } | undefined, max: number): string {
  const done = steps.map(s => `${s.n}. ${s.thought ? `(${s.thought}) ` : ''}${describe(s.action)} → ${s.did}${s.noop ? '; the screen did not change' : ''}`)
  return [
    `Your task: ${task.prompt}`,
    '',
    done.length ? `What you did so far:\n${done.join('\n')}` : 'You have not done anything yet.',
    '',
    `Step ${steps.length + 1} of at most ${max}. The screen now:`,
    showScreen(screen, pointer),
  ].join('\n')
}

const describe = (a: Step['action']): string => {
  if (a.type === 'invalid') return `(an action that couldn't be read: ${a.error})`
  if (a.type === 'type') return `typed ${JSON.stringify(a.text)}`
  if (a.type === 'key') return `pressed ${a.key}`
  if (a.type === 'click' || a.type === 'hover') return `${a.type === 'click' ? 'clicked' : 'hovered over'} ${a.label != null ? JSON.stringify(a.label) + (a.nth ? ` (match ${a.nth})` : '') : `row ${a.row}, col ${a.col}`}`
  if (a.type === 'scroll') return `scrolled ${a.dir}`
  if (a.type === 'wait') return 'waited'
  if (a.type === 'done') return `done: ${a.answer}`
  return `gave up: ${a.reason}`
}

// ---- The AI user's calls, and the budget ------------------------------------------------------------

function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|AI_AGENT)/.test(k)) env[k] = v
  env.CLAUDE_CODE_ENTRYPOINT = 'sdk-ts'
  return env
}

/** Claude Code makes these for a cwd even with --no-session-persistence; only ours, by their prefix. */
function removeClaudeFolders(dir: string) {
  const name = dir.replace(/[^a-zA-Z0-9]/g, '-')
  if (!/-clued-ux-/.test(name)) return
  for (const p of [join(homedir(), '.claude', 'projects', name), join(tmpdir(), `claude-${process.getuid?.() ?? ''}`, name)])
    if (existsSync(p)) rmSync(p, { recursive: true, force: true })
}

class Budget {
  dearest = 0
  ledger: string
  cap: number
  constructor(ledger: string, cap: number) {
    this.ledger = ledger
    this.cap = cap
  }
  spent(): number {
    if (!existsSync(this.ledger)) return 0
    return readFileSync(this.ledger, 'utf8').split('\n').filter(Boolean).reduce((s, l) => s + (JSON.parse(l).costUsd ?? 0), 0)
  }
  /** Whether one more call fits: spent so far plus 1.5 × the dearest call yet (at least $0.10). */
  allows(): boolean {
    return this.spent() + Math.max(0.1, 1.5 * this.dearest) <= this.cap
  }
  log(entry: Record<string, unknown> & { costUsd: number }) {
    this.dearest = Math.max(this.dearest, entry.costUsd)
    appendFileSync(this.ledger, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n')
  }
}

async function askUser(o: Opts, system: string, prompt: string): Promise<{ text: string; costUsd: number; ms: number; error?: string }> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'clued-ux-')))
  const t0 = Date.now()
  try {
    const stdout = await new Promise<string>(res => {
      const p = spawn('claude', ['-p', '--model', o.model, '--output-format', 'json', '--tools', '', '--system-prompt', system, '--no-session-persistence', '--setting-sources', 'project,local', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--max-turns', '1', '--max-budget-usd', '0.50'], { cwd: dir, env: cleanEnv(), stdio: ['pipe', 'pipe', 'ignore'] })
      let out = ''
      p.stdout.setEncoding('utf8')
      p.stdout.on('data', (c: string) => (out += c))
      const timer = setTimeout(() => p.kill('SIGTERM'), 240_000)
      p.on('exit', () => {
        clearTimeout(timer)
        res(out)
      })
      p.stdin.end(prompt)
    })
    const out = JSON.parse(stdout || '{}')
    return { text: String(out.result ?? ''), costUsd: Number(out.total_cost_usd ?? 0), ms: Date.now() - t0, ...(out.is_error ? { error: String(out.result ?? out.subtype) } : {}) }
  } catch (err) {
    return { text: '', costUsd: 0, ms: Date.now() - t0, error: String(err) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
    removeClaudeFolders(dir)
  }
}

// ---- One run --------------------------------------------------------------------------------------

type App = Awaited<ReturnType<typeof prepare>>['app']

/** Does `a` on the app; what it did, in words, and where the pointer is now. */
async function act(app: App, a: Action, pointer: { row: number; col: number } | undefined): Promise<{ did: string; pointer?: { row: number; col: number }; invalid?: string }> {
  if (a.type === 'type') {
    app.type(a.text)
    return { did: 'typed', pointer }
  }
  if (a.type === 'key') {
    const k = tmuxKey(a.key)
    if (!k) return { did: `no such key: ${a.key}`, pointer, invalid: `unknown key ${a.key}` }
    app.keys(k)
    return { did: `pressed (${k})`, pointer }
  }
  if (a.type === 'click' || a.type === 'hover') {
    let at: { row: number; col: number } | undefined
    if (a.label != null) {
      const hits = findAll(app.screen(), a.label)
      at = hits[a.nth ?? 0]
      if (!at) return { did: `"${a.label}" is not on the screen${hits.length ? ` (only ${hits.length} match${hits.length > 1 ? 'es' : ''})` : ''}`, pointer, invalid: 'label not on screen' }
    } else at = { row: a.row!, col: a.col! }
    if (a.type === 'click') await app.click(at)
    else await app.hover(at)
    return { did: `${a.type === 'click' ? 'clicked' : 'pointer moved'} at ${at.row},${at.col}`, pointer: at }
  }
  if (a.type === 'scroll') {
    const at = { row: a.row ?? 20, col: a.col ?? 100 }
    app.wheel(at.row, at.col, a.dir === 'up')
    return { did: `wheel ${a.dir} at ${at.row},${at.col}`, pointer: at }
  }
  if (a.type === 'wait') {
    await sleep(3000)
    return { did: 'waited 3 s', pointer }
  }
  return { did: a.type, pointer }
}

export type RunResult = {
  label: string
  task: string
  rep: number
  width: number
  height: number
  model: string
  persona: string
  success: boolean
  detail: string
  parts?: Record<string, boolean>
  outcome: 'done' | 'gave up' | 'out of steps' | 'budget' | 'error'
  answer: string
  metrics: ReturnType<typeof metrics>
  costUsd: number
  aiMs: number
  wallMs: number
  error?: string
}

async function runOne(o: Opts, task: Task, rep: number, budget: Budget): Promise<RunResult> {
  const name = `${task.id}-r${rep}`
  const dir = join(o.data, o.label, name)
  mkdirSync(join(dir, 'screens'), { recursive: true })
  const t0 = Date.now()
  const base = { label: o.label, task: task.id, rep, width: o.width, height: o.height, model: o.model, persona: o.persona }
  let app: App | undefined
  const steps: Step[] = []
  let outcome: RunResult['outcome'] = 'out of steps'
  let answer = ''
  let cost = 0
  let aiMs = 0
  const screens: string[] = []
  try {
    app = (await prepare({ width: o.width, height: o.height, variant: task.variant })).app
    const system = systemPrompt(o.persona)
    let pointer: { row: number; col: number } | undefined
    await app.settle(1000)
    let screen = app.screen()
    screens.push(screen)
    writeFileSync(join(dir, 'screens', '000.txt'), screen)
    for (let n = 1; n <= o.maxSteps; n++) {
      if (!budget.allows()) {
        outcome = 'budget'
        break
      }
      const prompt = stepPrompt(task, steps, screen, pointer, o.maxSteps)
      const r = await askUser(o, system, prompt)
      cost += r.costUsd
      aiMs += r.ms
      budget.log({ label: o.label, run: name, step: n, costUsd: r.costUsd, ms: r.ms, ...(r.error ? { error: r.error } : {}) })
      const viewBefore = viewOf(screen)
      let step: Step
      try {
        if (r.error) throw new Error(`call failed: ${r.error}`)
        const reply = parseReply(r.text)
        const res = await act(app, reply.action, pointer)
        pointer = res.pointer
        await app.settle(1200)
        const after = app.screen()
        step = { n, thought: reply.thought, confused: reply.confused, action: res.invalid ? { type: 'invalid', raw: JSON.stringify(reply.action), error: res.invalid } : reply.action, did: res.did, viewBefore, viewAfter: viewOf(after), noop: normalize(after) === normalize(screen), costUsd: r.costUsd, ms: r.ms }
        screen = after
      } catch (err) {
        step = { n, thought: '', confused: false, action: { type: 'invalid', raw: r.text.slice(0, 500), error: String((err as Error).message ?? err) }, did: 'nothing (the answer could not be read)', viewBefore, viewAfter: viewBefore, noop: true, costUsd: r.costUsd, ms: r.ms }
      }
      steps.push(step)
      screens.push(screen)
      writeFileSync(join(dir, 'screens', `${String(n).padStart(3, '0')}.txt`), screen)
      appendFileSync(join(dir, 'steps.jsonl'), JSON.stringify(step) + '\n')
      if (step.action.type === 'done') {
        outcome = 'done'
        answer = step.action.answer
        break
      }
      if (step.action.type === 'give_up') {
        outcome = 'gave up'
        break
      }
    }
    const finalView = viewOf(screen)
    // What the app still holds goes now: the long turn ends, held and queued messages are sent.
    app.release('logger')
    await sleep(4500)
    await app.waitFor(s => s.includes('○ idle') && !/in queue|◌ sending/.test(s), 20_000).catch(() => {})
    await sleep(1500)
    const keptFile = join(app.home, '.clued', 'sessions', 's1.json')
    const ev: Evidence = {
      answer,
      finished: outcome === 'done',
      screens,
      views: [viewOf(screens[0]!), ...steps.map(s => s.viewAfter)],
      finalView,
      sent: app.sent(),
      claudeLog: app.claudeLog(),
      // On WSL a file opens through powershell.exe Start-Process, which the harness logs in notify.log.
      opened: app.read('open.log') + app.read('notify.log'),
      kept: existsSync(keptFile) ? JSON.parse(readFileSync(keptFile, 'utf8')) : {},
      side: sideQuestions(app.read('side.log')),
    }
    for (const f of ['claude.log', 'side.log', 'open.log', 'notify.log']) if (existsSync(join(app.dir, f))) copyFileSync(join(app.dir, f), join(dir, f))
    if (existsSync(keptFile)) copyFileSync(keptFile, join(dir, 'kept.json'))
    writeFileSync(join(dir, 'after-drain.txt'), app.screen())
    const check = task.check(ev)
    const m = metrics(steps, task.needed)
    return { ...base, success: check.success && outcome === 'done', detail: check.detail + (outcome === 'done' ? '' : `; ${outcome}`), parts: check.parts, outcome, answer, metrics: m, costUsd: cost, aiMs, wallMs: Date.now() - t0 }
  } catch (err) {
    return { ...base, success: false, detail: 'error', outcome: 'error', answer, metrics: metrics(steps, task.needed), costUsd: cost, aiMs, wallMs: Date.now() - t0, error: String((err as Error).stack ?? err) }
  } finally {
    await app?.stop().catch(() => {})
  }
}

async function main() {
  const o = parseArgs(process.argv.slice(2))
  mkdirSync(join(o.data, o.label), { recursive: true })
  const budget = new Budget(join(o.data, 'ledger.jsonl'), o.budget)
  const jobs: [Task, number][] = []
  // Rep by rep, so a run stopped early still has every task at least once.
  for (let r = o.firstRep; r < o.firstRep + o.reps; r++) for (const t of o.tasks) jobs.push([t, r])
  console.log(`${o.label}: ${jobs.length} runs, ${o.width}×${o.height}, ${o.model}, ${o.persona}; spent so far $${budget.spent().toFixed(3)} of $${o.budget}`)
  let stopped = false
  const worker = async () => {
    while (jobs.length && !stopped) {
      const [t, r] = jobs.shift()!
      if (!budget.allows()) {
        stopped = true
        console.log('budget reached: stopping')
        break
      }
      const res = await runOne(o, t, r, budget)
      appendFileSync(join(o.data, 'results.jsonl'), JSON.stringify(res) + '\n')
      console.log(`${res.success ? 'PASS' : 'FAIL'} ${o.label} ${t.id} r${r}: ${res.outcome}, ${res.metrics.steps} steps, ${res.metrics.wrongTurns} wrong turns, $${res.costUsd.toFixed(3)}, ${(res.wallMs / 1000).toFixed(0)} s · ${res.detail}${res.error ? `\n${res.error}` : ''}`)
      if (res.outcome === 'budget') stopped = true
    }
  }
  await Promise.all(Array.from({ length: o.concurrency }, worker))
  console.log(`spent in all: $${budget.spent().toFixed(3)}`)
}

if (import.meta.url === `file://${process.argv[1]}`) await main()
