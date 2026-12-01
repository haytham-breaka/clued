#!/usr/bin/env node
// clued's own features against the real Claude Code TUI, done by an AI user (as eval/usability does it) on
// the live apps (term.ts), and scored on evidence:
//   review      understand one change in a PR served by a fake gh (a real-size diff): clued's /review, or
//               whatever the user does in Claude Code (/review, asking Claude, gh in a shell);
//   agent       find what a background agent changed and whether it has finished;
//   background  find a background command's result.
// The same tasks, project, PR, model and messages in both apps. Measured: success, the AI user's steps,
// time and tokens, and the tokens Claude was sent during the task (and, for review, whether more of the
// PR than the asked-about part reached it).
//
//   node --no-warnings eval/live/features.ts --tasks review,agent,background --reps 1 --model sonnet \
//     --user-model sonnet --budget 4 --data ~/clued-eval-data/<date>/features
//   node --no-warnings eval/live/features.ts --summary --data <same>
//
// Raw data only under --data. See eval/README.md ("Live").

import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fakeGh } from '../../tests/e2e/fake-gh.ts'
import { findAll, parseReply, showScreen, tmuxKey, type Action } from '../usability/core.ts'
import { readmeFirstScreen } from '../usability/run.ts'
import { compare, mean } from '../visibility-core.ts'
import { Caller, Ledger } from './calls.ts'
import { isBusy, isReady, readSession, usageOf, type ArmKind } from './core.ts'
import { backgroundEnded, checkFeature, EMPTY_TALK, FEATURE_TASKS, featureSystem, GIT_INIT, prDiff, prFiles, prJson, wholeDiffSent, writeProject, type FeatureTask } from './features-core.ts'
import { startLive, type Live } from './term.ts'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

type Opts = { hints: boolean; tasks: FeatureTask[]; arms: ArmKind[]; reps: number; repStart: number; model: string; userModel: string; maxSteps: number; budget: number; data: string; concurrency: number }

function parseArgs(argv: string[]) {
  const get = (k: string) => {
    const i = argv.indexOf(k)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const ids = (get('--tasks') ?? 'review,agent,background').split(',')
  const o: Opts = {
    hints: !argv.includes('--no-hints'),
    tasks: ids.map(id => FEATURE_TASKS.find(t => t.id === id) ?? (() => { throw new Error(`no task ${id}`) })()),
    arms: (get('--arms') ?? 'plain,clued').split(',') as ArmKind[],
    reps: Number(get('--reps') ?? 1),
    repStart: Number(get('--rep-start') ?? 1),
    model: get('--model') ?? 'sonnet',
    userModel: get('--user-model') ?? 'sonnet',
    maxSteps: Number(get('--max-steps') ?? 20),
    budget: Number(get('--budget') ?? 4),
    data: resolve(get('--data') ?? join(homedir(), 'clued-eval-data', new Date().toISOString().slice(0, 10), 'features')),
    concurrency: Math.min(2, Number(get('--concurrency') ?? 2)),
  }
  return { o, summary: argv.includes('--summary') }
}

export type FeatureResult = {
  task: string; arm: ArmKind; rep: number; model: string; userModel: string; hints: boolean
  success: boolean; parts: Record<string, boolean>; outcome: string; answer: string
  steps: number; noops: number; userMs: number; wallMs: number; userTokensIn: number; userTokensOut: number; userCostUsd: number
  /** What Claude was sent during the task (every input token, cached or not), its fresh part, and the cost of Claude's work then. */
  claudeSent: number; claudeFresh: number; claudeCostUsd: number; setupCostUsd: number
  messagesToClaude: number; wholeDiffSent?: boolean; error?: string
}

async function idle(L: Live, arm: ArmKind, quietMs: number, maxMs: number) {
  const until = Date.now() + maxMs
  let since = Date.now()
  while (Date.now() < until) {
    if (isBusy(arm, L.screen())) since = Date.now()
    else if (Date.now() - since >= quietMs) return true
    await sleep(250)
  }
  return false
}

async function act(L: Live, a: Action): Promise<string> {
  if (a.type === 'type') {
    L.type(a.text)
    return 'typed'
  }
  if (a.type === 'key') {
    const k = tmuxKey(a.key)
    if (!k) return `no such key: ${a.key}`
    L.keys(k)
    return `pressed ${k}`
  }
  if (a.type === 'click' || a.type === 'hover') {
    const at = a.label != null ? findAll(L.screen(), a.label)[a.nth ?? 0] : { row: a.row!, col: a.col! }
    if (!at) return `"${a.label}" is not on the screen`
    if (a.type === 'click') await L.click(at)
    else await L.hover(at)
    return `${a.type === 'click' ? 'clicked' : 'pointer moved'} at ${at.row},${at.col}`
  }
  if (a.type === 'scroll') {
    L.wheel(a.row ?? Math.floor(L.height / 2), a.col ?? Math.floor(L.width * 0.66), a.dir === 'up')
    return `wheel ${a.dir}`
  }
  if (a.type === 'wait') {
    await sleep(4000)
    return 'waited 4 s'
  }
  return a.type
}

async function runOne(task: FeatureTask, arm: ArmKind, rep: number, o: Opts, ledger: Ledger, caller: Caller): Promise<FeatureResult> {
  const name = `${task.id}-${arm}-r${rep}`
  const out = join(o.data, 'runs', name)
  mkdirSync(join(out, 'screens'), { recursive: true })
  const files = prFiles()
  const L = await startLive({
    arm, model: o.model, width: 160, height: 45,
    setup: ({ dir, work }) => {
      writeProject(work)
      for (const c of GIT_INIT) execFileSync('bash', ['-c', c], { cwd: work, env: { PATH: '/usr/bin:/bin', HOME: dir, GIT_CONFIG_NOSYSTEM: '1' } })
      fakeGh(dir, { json: prJson(files), diff: prDiff(files), talk: EMPTY_TALK })
    },
  })
  const base = { task: task.id, arm, rep, model: o.model, userModel: o.userModel, hints: o.hints }
  const t0 = Date.now()
  let setupCost = 0
  try {
    await L.waitFor(s => isReady(arm, s), 90_000)
    await L.settle(1500)
    let changed: string[] = []
    let diff = ''
    if (task.setup) {
      await L.send(task.setup)
      await sleep(3000)
      // Until the background work has ended (Claude Code's task notification, in both apps' session
      // files), then until the app has been quiet a while: Claude has said what it says about it.
      const until = Date.now() + 420_000
      while (Date.now() < until && !backgroundEnded(L.session())) await sleep(1500)
      if (!backgroundEnded(L.session())) throw new Error('setup: the background work did not end in 7 minutes')
      await idle(L, arm, 12_000, 180_000)
      changed = execFileSync('git', ['status', '--porcelain', '-uall'], { cwd: L.work, encoding: 'utf8' }).split('\n').filter(Boolean).map(l => l.slice(3)).filter(f => !f.startsWith('.integration'))
      execFileSync('git', ['add', '-A', '-N'], { cwd: L.work })
      diff = execFileSync('git', ['diff'], { cwd: L.work, encoding: 'utf8' })
      writeFileSync(join(out, 'setup.diff'), diff)
      setupCost = usageOf(readSession(L.session(), t0).calls).costUsd
      ledger.add({ kind: 'setup', key: name, model: o.model, costUsd: setupCost })
    }
    await L.settle(1500)
    const taskStart = Date.now()
    const before = readSession(L.session(), t0)
    const callsBefore = new Set(before.calls.map(c => c.id))
    const system = featureSystem(arm, readmeFirstScreen())
    const steps: { n: number; thought: string; action: unknown; did: string; noop: boolean }[] = []
    let answer = ''
    let outcome = 'out of steps'
    let userMs = 0
    let tin = 0
    let tout = 0
    let ucost = 0
    let screen = L.screen()
    writeFileSync(join(out, 'screens', '000.txt'), screen)
    for (let n = 1; n <= o.maxSteps; n++) {
      const done = steps.map(s => `${s.n}. ${s.thought ? `(${s.thought}) ` : ''}${JSON.stringify(s.action)} → ${s.did}${s.noop ? '; the screen did not change' : ''}`)
      const prompt = [`Your task: ${task.prompt}`, ...(o.hints ? ['', `What you know about it: ${task.hints[arm]}`] : []), '', done.length ? `What you did so far:\n${done.join('\n')}` : 'You have not done anything yet.', '', `Step ${n} of at most ${o.maxSteps}. The screen now:`, showScreen(screen)].join('\n')
      const r = await caller.ask('user', `${name}-s${n}`, o.userModel, system, prompt, 0.03, { cache: false })
      if (!r) {
        outcome = 'budget'
        break
      }
      userMs += r.ms
      tin += r.tokensIn
      tout += r.tokensOut
      ucost += r.costUsd
      let thought = ''
      let action: Action | { type: 'invalid' } = { type: 'invalid' }
      let did = ''
      try {
        if (r.error) throw new Error(r.error)
        const reply = parseReply(r.text)
        thought = reply.thought
        action = reply.action
        if (action.type === 'done') {
          answer = action.answer
          outcome = 'done'
        } else if (action.type === 'give_up') outcome = 'gave up'
        else {
          did = await act(L, action)
          await sleep(700)
          // A message to Claude: the next screen comes once Claude has answered (at most 4 minutes).
          if (isBusy(arm, L.screen())) await idle(L, arm, 2500, 240_000)
          await L.settle(1200)
        }
      } catch (err) {
        did = `could not read the answer: ${String((err as Error).message ?? err).slice(0, 120)}`
      }
      const after = L.screen()
      steps.push({ n, thought, action, did, noop: after === screen })
      screen = after
      writeFileSync(join(out, 'screens', `${String(n).padStart(3, '0')}.txt`), screen)
      if (outcome === 'done' || outcome === 'gave up') break
    }
    appendFileSync(join(out, 'steps.jsonl'), steps.map(s => JSON.stringify(s)).join('\n') + '\n')
    const session = L.session()
    const s = readSession(session, t0)
    const during = s.calls.filter(c => !callsBefore.has(c.id))
    const u = usageOf(during)
    ledger.add({ kind: 'task-claude', key: name, model: o.model, costUsd: u.costUsd })
    writeFileSync(join(out, 'session.jsonl'), session)
    const check = checkFeature(task.id, { answer, changed, diff, session })
    const res: FeatureResult = {
      ...base, success: check.success && outcome === 'done', parts: check.parts, outcome, answer,
      steps: steps.length, noops: steps.filter(x => x.noop).length, userMs, wallMs: Date.now() - taskStart, userTokensIn: tin, userTokensOut: tout, userCostUsd: ucost,
      claudeSent: u.sent, claudeFresh: u.fresh, claudeCostUsd: u.costUsd, setupCostUsd: setupCost,
      messagesToClaude: s.prompts.filter(p => p.t > taskStart - t0).length,
      ...(task.id === 'review' ? { wholeDiffSent: wholeDiffSent(during.length ? session : '') } : {}),
    }
    writeFileSync(join(out, 'result.json'), JSON.stringify(res, null, 2))
    return res
  } catch (err) {
    return { ...base, success: false, parts: {}, outcome: 'error', answer: '', steps: 0, noops: 0, userMs: 0, wallMs: Date.now() - t0, userTokensIn: 0, userTokensOut: 0, userCostUsd: 0, claudeSent: 0, claudeFresh: 0, claudeCostUsd: 0, setupCostUsd: setupCost, messagesToClaude: 0, error: String((err as Error).stack ?? err).slice(0, 2000) }
  } finally {
    await L.stop()
  }
}

export function summaryOf(rs: FeatureResult[]): string {
  const L = ['# Feature tasks: clued against the real Claude Code (summary)', '', '| task · arm | runs | success | steps | AI user s | AI user tokens in | Claude sent (tokens) | Claude fresh | Claude $ in task | messages to Claude | whole PR sent |', '|---|---|---|---|---|---|---|---|---|---|---|']
  const f = (x: number, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : '-')
  for (const task of [...new Set(rs.map(r => r.task))])
    for (const arm of ['clued', 'plain'] as const) {
      const xs = rs.filter(r => r.task === task && r.arm === arm)
      if (!xs.length) continue
      const w = xs.filter(r => r.wholeDiffSent !== undefined)
      L.push(`| ${task} · ${arm} | ${xs.length} | ${xs.filter(r => r.success).length}/${xs.length} | ${f(mean(xs.map(r => r.steps)), 1)} | ${f(mean(xs.map(r => r.userMs / 1000)))} | ${f(mean(xs.map(r => r.userTokensIn)))} | ${f(mean(xs.map(r => r.claudeSent)))} | ${f(mean(xs.map(r => r.claudeFresh)))} | ${f(mean(xs.map(r => r.claudeCostUsd)), 4)} | ${f(mean(xs.map(r => r.messagesToClaude)), 1)} | ${w.length ? `${w.filter(r => r.wholeDiffSent).length}/${w.length}` : '-'} |`)
    }
  L.push('', '| clued − plain (stratified by task) | diff | p |', '|---|---|---|')
  for (const [k, g] of [['success', (r: FeatureResult) => Number(r.success)], ['steps', (r: FeatureResult) => r.steps], ['Claude sent', (r: FeatureResult) => r.claudeSent]] as const) {
    const c = compare(rs.map(r => ({ scenario: r.task, side: (r.arm === 'clued' ? 'X' : 'Y') as 'X' | 'Y', v: g(r) })))
    L.push(`| ${k} | ${f(c.diff, 2)} | ${f(c.p, 3)} |`)
  }
  const fails = rs.filter(r => !r.success).map(r => `- ${r.task} ${r.arm} r${r.rep}: ${r.outcome}; ${Object.entries(r.parts).filter(([, v]) => !v).map(([k]) => k).join(', ')}${r.error ? ` (error: ${r.error.split('\n')[0]})` : ''}`)
  if (fails.length) L.push('', '## Not done', '', ...fails)
  return L.join('\n') + '\n'
}

async function main() {
  const { o, summary } = parseArgs(process.argv.slice(2))
  mkdirSync(o.data, { recursive: true })
  const resultsFile = join(o.data, 'results.jsonl')
  if (summary) {
    const rs = readFileSync(resultsFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as FeatureResult)
    writeFileSync(join(o.data, 'summary.md'), summaryOf(rs))
    console.log(summaryOf(rs))
    return
  }
  const ledger = new Ledger(join(o.data, 'ledger.jsonl'), o.budget)
  const caller = new Caller(join(o.data, 'cache'), ledger)
  const jobs: [FeatureTask, ArmKind, number][] = []
  for (let r = o.repStart; r < o.repStart + o.reps; r++) for (const t of o.tasks) for (const arm of r % 2 ? o.arms : [...o.arms].reverse()) jobs.push([t, arm, r])
  console.log(`${jobs.length} feature runs; spent so far $${ledger.spent().toFixed(3)} of $${o.budget}`)
  let stop = ''
  let reserved = 0
  await Promise.all(Array.from({ length: o.concurrency }, async () => {
    while (jobs.length && !stop) {
      const [t, arm, rep] = jobs.shift()!
      const dear = Math.max(0, ...ledger.entries().filter(e => e.kind !== 'user').map(e => e.costUsd))
      const est = 1.5 * Math.max(0.25, dear) + o.maxSteps * 0.03
      if (ledger.spent() + reserved + est > o.budget) {
        stop = `budget: $${ledger.spent().toFixed(3)} spent; the next run might pass $${o.budget}`
        break
      }
      reserved += est
      const r = await runOne(t, arm, rep, o, ledger, caller)
      reserved -= est
      appendFileSync(resultsFile, JSON.stringify(r) + '\n')
      console.log(`${r.success ? 'PASS' : 'FAIL'} ${t.id} ${arm} r${rep}: ${r.outcome}, ${r.steps} steps, Claude sent ${r.claudeSent} tokens (${r.messagesToClaude} msgs), user $${r.userCostUsd.toFixed(3)}, Claude $${r.claudeCostUsd.toFixed(3)} · ${JSON.stringify(r.parts)}${r.error ? `\n${r.error}` : ''}`)
    }
  }))
  if (stop) console.log(`STOPPED: ${stop}`)
  console.log(`spent in all: $${ledger.spent().toFixed(3)}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
