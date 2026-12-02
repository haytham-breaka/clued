#!/usr/bin/env node
// Real screens: the same scenarios played live in the real interactive Claude Code TUI (`plain`) and in
// clued on the real Claude Code (`clued`), each in its own tmux server with a temp HOME (term.ts, auth.ts).
// Messages are typed as a user types them, at the scenario's moments (at the start, when the app is idle,
// after Claude's next tool call, or after a delay: mid-turn too). Both screens are captured just before
// each message after the first and at the end; at the end the whole chat is paged through and stitched.
// Then, on the live app, a reader that scrolls and searches (Haiku, Sonnet) answers: was message k
// answered, by what, and what is still open?
//
//   play:  node --no-warnings eval/live/run.ts --scenarios midturn-flood,interleaved --reps 1 --model sonnet \
//            --readers haiku,sonnet --budget 5 --data ~/clued-eval-data/<date>/live
//   score: node --no-warnings eval/live/run.ts --score --data <same> --truth-judge --glance --full --budget 5
//   PNGs:  node --no-warnings eval/live/run.ts --png --data <same> [--run interleaved-plain-r1]
//
// Raw data (screens, session files, prompts, answers, ledger) only under --data, never in the repo.
// See eval/README.md ("Live").

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { showScreen, tmuxKey, findAll } from '../usability/core.ts'
import { readmeFirstScreen } from '../usability/run.ts'
import { blocksOf, compare, hits, judgeTranscript, mean, rates, ruleTruth, stateAt, TRUTH_SYSTEM, type Pair, type SavedRun, type Scenario, type Truth, type Verdict } from '../visibility-core.ts'
import { Caller, Ledger } from './calls.ts'
import { ansiToHtml, findRows, FULL_SYSTEM, GLANCE_SYSTEM, glancePrompt, isBusy, pendingAsk, sameView, isReady, livePlayable, parseReader, readerStepPrompt, readerSystem, readerTask, readSession, refuse, scoreReader, scrollingRows, stitchPages, toolsSince, usageOf, type ArmKind, type ReaderAction, type ReaderStep } from './core.ts'
import { startLive, type Live } from './term.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const EVAL = join(HERE, '..')
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

type LiveScenario = Scenario & { fixture: string }
type Sent = { id: string; t: number; text: string; shown: string; midTurn: boolean }
type FrameRec = { label: string; t: number; sentIds: string[]; file: string }
type ReaderRec = { model: string; task: string; target: string; steps: ReaderStep[]; answer: string; outcome: string; ms: number; tokensIn: number; tokensOut: number; costUsd: number; sentToClaude: boolean; startOk: boolean }
export type LiveRun = {
  scenario: string; arm: ArmKind; rep: number; model: string; claudeVersion: string; startedAt: string; t0: number
  sent: Sent[]; frames: FrameRec[]; dismissedAsks?: number; fullOk: boolean; wallMs: number; timedOut: boolean; error?: string
  usage?: ReturnType<typeof usageOf>; compactions?: number[]; readers: ReaderRec[]
}

type Opts = {
  scenarios: string[]; arms: ArmKind[]; reps: number; repStart: number; model: string; readers: string[]; readerSteps: number
  budget: number; data: string; concurrency: number; cluedQueue: 'default' | 'off'; timeoutMin: number; seed: number
}

function parseArgs(argv: string[]): Opts & { mode: 'play' | 'score' | 'png'; flags: Set<string>; get: (k: string) => string | undefined } {
  const get = (k: string) => {
    const i = argv.indexOf(k)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const day = new Date().toISOString().slice(0, 10)
  return {
    mode: argv.includes('--score') ? 'score' : argv.includes('--png') ? 'png' : 'play',
    flags: new Set(argv.filter(a => a.startsWith('--'))),
    get,
    scenarios: (get('--scenarios') ?? 'midturn-flood,interleaved,burst').split(','),
    arms: (get('--arms') ?? 'plain,clued').split(',') as ArmKind[],
    reps: Number(get('--reps') ?? 1),
    repStart: Number(get('--rep-start') ?? 1),
    model: get('--model') ?? 'sonnet',
    readers: (get('--readers') ?? 'haiku,sonnet').split(',').filter(Boolean),
    readerSteps: Number(get('--reader-steps') ?? 15),
    budget: Number(get('--budget') ?? 5),
    data: resolve(get('--data') ?? join(homedir(), 'clued-eval-data', day, 'live')),
    concurrency: Math.min(2, Number(get('--concurrency') ?? 2)),
    cluedQueue: (get('--clued-queue') ?? 'default') as Opts['cluedQueue'],
    timeoutMin: Number(get('--timeout-min') ?? 15),
    seed: Number(get('--seed') ?? 7),
  }
}

export function loadLiveScenarios(): LiveScenario[] {
  const read = (f: string) => (JSON.parse(readFileSync(join(EVAL, f), 'utf8')).scenarios as LiveScenario[]).map(s => ({ ...s, set: 'hard', fixture: s.fixture ?? 'fixture-hard' }))
  return [...read('scenarios-hard.json')].filter(livePlayable)
}

// ---- Playing one arm -------------------------------------------------------------------------------

/** Pages up to the top and back down; the chat stitched oldest first (clued: its panel first). */
async function pageThrough(L: Live, arm: ArmKind): Promise<{ full: string; ok: boolean }> {
  const end = L.screen()
  const pages = [end]
  for (let i = 0; i < 120; i++) {
    L.keys('PageUp')
    await L.settle(900)
    const s = L.screen()
    if (s === pages.at(-1)) break
    pages.push(s)
  }
  for (let i = 0; i < 140 && !sameView(arm, L.screen(), end); i++) {
    L.keys('PageDown')
    await L.settle(600)
  }
  const chat = stitchPages(pages, rows => scrollingRows(arm, rows))
  const div = (end.split('\n')[0] ?? '').indexOf('│')
  const panel = arm === 'clued' && div > 0 ? end.split('\n').map(r => [...r].slice(0, div).join('').trimEnd()).join('\n').trim() : ''
  return { full: panel ? `${panel}\n\n${chat}` : chat, ok: sameView(arm, L.screen(), end) }
}

async function act(L: Live, a: ReaderAction): Promise<string> {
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
    const times = 'times' in a && a.times ? a.times : 1
    for (let i = 0; i < times; i++) L.wheel(a.row ?? Math.floor(L.height / 2), a.col ?? Math.floor(L.width * 0.66), a.dir === 'up')
    return `wheel ${a.dir} ×${times}`
  }
  if (a.type === 'wait') {
    await sleep(3000)
    return 'waited 3 s'
  }
  return a.type
}

/** The scrolling reader on the live app, from the end screen. */
async function readOn(L: Live, arm: ArmKind, sc: LiveScenario, rep: number, model: string, o: Opts, caller: Caller, endScreen: string, t0: number): Promise<ReaderRec> {
  // Back at the end, as the user left it.
  for (let i = 0; i < 3 && !sameView(arm, L.screen(), endScreen); i++) {
    L.keys('Escape')
    await sleep(400)
    for (let j = 0; j < 60 && !sameView(arm, L.screen(), endScreen); j++) {
      L.keys('PageDown')
      await L.settle(500)
    }
  }
  const startOk = sameView(arm, L.screen(), endScreen)
  const task = readerTask(sc, rep, o.seed)
  const system = readerSystem(arm, readmeFirstScreen())
  const before = readSession(L.session(), t0).prompts.length
  const steps: ReaderStep[] = []
  let answer = ''
  let outcome = 'out of steps'
  let typed = false
  const t1 = Date.now()
  for (let n = 1; n <= o.readerSteps; n++) {
    const screen = L.screen()
    const r = await caller.ask('reader', `${sc.id}-${arm}-r${rep}-${model}-s${n}`, model, system, readerStepPrompt(task, steps, showScreen(screen), o.readerSteps), 0.02, { cache: false })
    if (!r) {
      outcome = 'budget'
      break
    }
    let thought = ''
    let action: ReaderAction | { type: 'invalid'; raw: string } = { type: 'invalid', raw: r.text.slice(0, 300) }
    let did = ''
    try {
      if (r.error) throw new Error(r.error)
      ;({ thought, action } = parseReader(r.text))
      const cell = action.type === 'click' ? (action.label != null ? findAll(screen, action.label)[action.nth ?? 0] : { row: action.row!, col: action.col! }) : undefined
      const no = refuse(arm, action, screen, typed, cell)
      if (no) did = `refused: ${no}`
      else if (action.type === 'find') {
        const f = L.flags()
        did = findRows(action.text, screen, f.alternate ? '' : L.history().split('\n').slice(0, -L.height).join('\n'))
      } else if (action.type === 'done' || action.type === 'give_up') did = action.type
      else {
        did = await act(L, action)
        if (action.type === 'type') typed = true
        if (action.type === 'key' && /^(enter|return|esc|escape)$/i.test(action.key.trim())) typed = false
        await L.settle(1200)
      }
    } catch (err) {
      did = `could not read the answer: ${String((err as Error).message ?? err).slice(0, 120)}`
    }
    steps.push({ n, thought, action, did, ms: r.ms, tokensIn: r.tokensIn, tokensOut: r.tokensOut, costUsd: r.costUsd })
    if (action.type === 'done') {
      answer = action.answer
      outcome = 'done'
      break
    }
    if (action.type === 'give_up') {
      outcome = 'gave up'
      break
    }
  }
  const after = readSession(L.session(), t0).prompts.length
  const sum = (f: (s: ReaderStep) => number) => steps.reduce((n, s) => n + f(s), 0)
  return { model, task: task.id, target: task.target, steps, answer, outcome, ms: Date.now() - t1, tokensIn: sum(s => s.tokensIn), tokensOut: sum(s => s.tokensOut), costUsd: sum(s => s.costUsd), sentToClaude: after > before, startOk }
}

async function playArm(sc: LiveScenario, arm: ArmKind, rep: number, o: Opts, ledger: Ledger, caller: Caller): Promise<LiveRun> {
  const name = `${sc.id}-${arm}-r${rep}`
  const out = join(o.data, 'runs', name)
  mkdirSync(join(out, 'screens'), { recursive: true })
  const L = await startLive({ arm, model: o.model, fixture: join(EVAL, sc.fixture), width: 120, height: 40, cluedEnv: o.cluedQueue === 'off' ? { CLUED_HOLD_MS: '0', CLUED_QUEUE: '0' } : {} })
  const run: LiveRun = { scenario: sc.id, arm, rep, model: o.model, claudeVersion: L.claudeVersion, startedAt: new Date().toISOString(), t0: 0, sent: [], frames: [], fullOk: false, wallMs: 0, timedOut: false, readers: [] }
  const capture = (label: string, t: number, sentIds: string[]) => {
    const file = `${String(run.frames.length).padStart(2, '0')}-${label.replace(/\s+/g, '-')}`
    writeFileSync(join(out, 'screens', `${file}.txt`), L.screen())
    writeFileSync(join(out, 'screens', `${file}.ansi`), L.styled())
    run.frames.push({ label, t, sentIds, file })
  }
  try {
    await L.waitFor(s => isReady(arm, s), 90_000)
    await L.settle(1500)
    const t0 = Date.now()
    run.t0 = t0
    const deadline = t0 + o.timeoutMin * 60_000
    const now = () => Date.now() - t0
    // Claude's multiple-choice card (AskUserQuestion) holds the turn until the user answers it: in both
    // arms the user dismisses it with Esc and goes on, as one who ignores the card would.
    const dismissed = new Set<string>()
    const dismissAsk = async () => {
      const id = pendingAsk(readSession(L.session(), t0))
      if (!id || dismissed.has(id)) return false
      dismissed.add(id)
      await L.settle(1500)
      L.keys('Escape')
      run.dismissedAsks = dismissed.size
      await sleep(1000)
      return true
    }
    // Idle: not busy for 1.5 s in a row.
    const idle = async (quiet = 1500) => {
      let since = Date.now()
      let checked = 0
      while (Date.now() < deadline) {
        if (isBusy(arm, L.screen())) since = Date.now()
        else if (Date.now() - since >= quiet) return
        if (Date.now() - checked > 3000) {
          checked = Date.now()
          if (await dismissAsk()) since = Date.now()
        }
        await sleep(200)
      }
    }
    let lastSend = 0
    for (const m of sc.messages as (Scenario['messages'][number] & { send: string; delayMs?: number })[]) {
      if (m.send === 'idle') await idle()
      else if (m.send === 'afterTool') {
        while (Date.now() < deadline && toolsSince(readSession(L.session(), t0), lastSend) === 0 && isBusy(arm, L.screen())) await sleep(250)
        if (!isBusy(arm, L.screen())) await idle(800)
      }
      if (m.delayMs) await sleep(m.delayMs)
      if (Date.now() >= deadline) break
      if (run.sent.length) capture(`before ${m.id}`, now(), run.sent.map(s => s.id))
      const midTurn = run.sent.length > 0 && isBusy(arm, L.screen())
      lastSend = now()
      await L.send(m.text)
      run.sent.push({ id: m.id, t: lastSend, text: m.text, shown: m.text, midTurn })
    }
    await sleep(3000)
    await idle(6000)
    run.timedOut = Date.now() >= deadline
    await L.settle(2000)
    const endScreen = L.screen()
    capture('end', now(), run.sent.map(s => s.id))
    const { full, ok } = await pageThrough(L, arm)
    run.fullOk = ok
    writeFileSync(join(out, 'full.txt'), full)
    // The session so far is the scenario's: its cost is the run's.
    const s = readSession(L.session(), t0)
    run.usage = usageOf(s.calls)
    run.compactions = s.compactions
    ledger.add({ kind: 'session', key: name, model: o.model, costUsd: run.usage.costUsd })
    writeFileSync(join(out, 'session.jsonl'), L.session())
    // The readers, in a seeded order, on the live app.
    const order = (rep + (arm === 'plain' ? 0 : 1)) % 2 ? [...o.readers].reverse() : o.readers
    for (const model of order) run.readers.push(await readOn(L, arm, sc, rep, model, o, caller, endScreen, t0))
    for (const r of run.readers) writeFileSync(join(out, `reader-${r.model}.json`), JSON.stringify(r, null, 2))
  } catch (err) {
    run.error = String((err as Error).stack ?? err).slice(0, 2000)
  } finally {
    run.wallMs = run.t0 ? Date.now() - run.t0 : 0
    await L.stop()
    writeFileSync(join(out, 'run.json'), JSON.stringify({ ...run, readers: run.readers.map(({ steps, ...r }) => ({ ...r, steps: steps.length })) }, null, 2))
  }
  return run
}

/** Takes a run for this process (a `.claim` with its pid; one whose process is gone doesn't count). */
export function claim(dir: string, pid = process.pid): boolean {
  mkdirSync(dir, { recursive: true })
  const f = join(dir, '.claim')
  for (let i = 0; i < 2; i++) {
    try {
      writeFileSync(f, String(pid), { flag: 'wx' })
      return true
    } catch {
      const other = Number(readFileSync(f, 'utf8'))
      if (other === pid) return true
      let alive = false
      try {
        process.kill(other, 0)
        alive = true
      } catch {}
      if (alive) return false
      rmSync(f, { force: true })
    }
  }
  return false
}

async function play(o: Opts) {
  mkdirSync(o.data, { recursive: true })
  const ledger = new Ledger(join(o.data, 'ledger.jsonl'), o.budget)
  const caller = new Caller(join(o.data, 'cache'), ledger)
  const all = loadLiveScenarios()
  const scs = o.scenarios.map(id => all.find(s => s.id === id) ?? (() => { throw new Error(`no playable scenario ${id} (quotes and reactions can't be played live)`) })())
  const jobs: [LiveScenario, ArmKind, number][] = []
  // A run already done (its run.json, no error) is not run again: a stopped pass resumes where it was.
  const done = (sc: LiveScenario, arm: ArmKind, r: number) => {
    const f = join(o.data, 'runs', `${sc.id}-${arm}-r${r}`, 'run.json')
    return existsSync(f) && !JSON.parse(readFileSync(f, 'utf8')).error
  }
  for (let r = o.repStart; r < o.repStart + o.reps; r++) for (const sc of scs) for (const arm of r % 2 ? o.arms : [...o.arms].reverse()) if (!done(sc, arm, r)) jobs.push([sc, arm, r])
  console.log(`${jobs.length} live runs, ${o.model}, readers ${o.readers.join(',') || 'none'}; spent so far $${ledger.spent().toFixed(3)} of $${o.budget}`)
  let stop = ''
  let reserved = 0
  const worker = async () => {
    while (jobs.length && !stop) {
      const [sc, arm, rep] = jobs.shift()!
      // Another process on the same data may have done or taken it meanwhile (a second runner for concurrency).
      if (done(sc, arm, rep) || !claim(join(o.data, 'runs', `${sc.id}-${arm}-r${rep}`))) continue
      // A session's estimate: 1.5 × the dearest so far (at least $0.03 a message), plus its readers.
      const est = Math.max(0.03 * sc.messages.length, 1.5 * Math.max(0, ...ledger.entries().filter(e => e.kind === 'session').map(e => e.costUsd))) + o.readers.length * o.readerSteps * 0.015
      if (ledger.spent() + reserved + est > o.budget) {
        stop = `budget: $${ledger.spent().toFixed(3)} spent, the next run might pass $${o.budget}`
        break
      }
      const { minutesLeft } = await import('./auth.ts')
      const { minimalCredentials } = await import('./auth.ts')
      const left = minutesLeft(minimalCredentials(JSON.parse(readFileSync(join(homedir(), '.claude', '.credentials.json'), 'utf8'))))
      if (left < o.timeoutMin + 15) {
        stop = `the sign-in's access token has ${Math.round(left)} min left: stopping before a run could outlive it`
        break
      }
      reserved += est
      const r = await playArm(sc, arm, rep, o, ledger, caller)
      reserved -= est
      console.log(`${r.error ? 'ERROR' : 'done '} ${sc.id} ${arm} r${rep}: ${r.sent.length}/${sc.messages.length} sent, ${r.frames.length} frames, full ${r.fullOk ? 'ok' : 'not back at the end'}, $${(r.usage?.costUsd ?? 0).toFixed(3)} session, readers ${r.readers.map(x => `${x.model} ${x.outcome} ${x.steps.length} steps $${x.costUsd.toFixed(3)}${x.sentToClaude ? ' SENT' : ''}`).join('; ')}${r.error ? `\n${r.error}` : ''}`)
    }
  }
  await Promise.all(Array.from({ length: o.concurrency }, worker))
  if (stop) console.log(`STOPPED: ${stop}`)
  console.log(`spent in all: $${ledger.spent().toFixed(3)}`)
}

// ---- Scoring ----------------------------------------------------------------------------------------

/** A live run as the recorded runs of eval/run.ts look to visibility-core (blocksOf, ruleTruth, judgeTranscript). */
export function asSaved(r: LiveRun, events: { t: number; e: any }[]): SavedRun {
  return {
    scenario: r.scenario, set: 'hard', arm: r.arm === 'clued' ? 'A' : 'B', rep: r.rep, startedAt: r.startedAt,
    sent: r.sent.map(s => ({ ...s })), texts: [], results: events.filter(x => x.e.type === 'result').map(x => ({ t: x.t, text: x.e.result })),
    score: { messages: [] },
  }
}

/**
 * A lost step: the model call hung (`claude -p` gave no output, before calls were retried) or its answer
 * could not be read (tool-call markup instead of JSON, before the parser took that). The harness's, not
 * the reader's: left out of steps and time.
 */
export const isLost = (did: string) => /^could not read the answer/.test(did)
export function lostOf(steps: { did: string; ms: number }[], wallMs: number) {
  const lost = steps.filter(s => isLost(s.did))
  return { steps: steps.length - lost.length, lost: lost.length, seconds: (wallMs - lost.reduce((n, s) => n + s.ms, 0)) / 1000 }
}

const parseJson = (s: string | undefined): any => {
  if (!s) return undefined
  try {
    return JSON.parse(s.replace(/^```(json)?\s*|\s*```$/g, ''))
  } catch {
    const m = s.match(/\{[\s\S]*\}/)
    try {
      return m ? JSON.parse(m[0]) : undefined
    } catch {
      return undefined
    }
  }
}

async function score(o: Opts, flags: Set<string>, get: (k: string) => string | undefined) {
  const ledger = new Ledger(join(o.data, 'ledger.jsonl'), o.budget)
  const caller = new Caller(join(o.data, 'cache'), ledger)
  const scs = loadLiveScenarios()
  const glanceModel = get('--glance-model') ?? 'haiku'
  const truthModel = get('--truth-model') ?? 'sonnet'
  const dirs = readdirSync(join(o.data, 'runs')).filter(d => existsSync(join(o.data, 'runs', d, 'run.json')))
  type Prep = { r: LiveRun; dir: string; sc: LiveScenario; saved: SavedRun; truth: Truth[]; key: string }
  const preps: Prep[] = []
  for (const d of dirs) {
    const dir = join(o.data, 'runs', d)
    const r = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')) as LiveRun
    if (r.error || !existsSync(join(dir, 'session.jsonl'))) continue
    r.readers = (r.readers ?? []).map(x => (existsSync(join(dir, `reader-${x.model}.json`)) ? JSON.parse(readFileSync(join(dir, `reader-${x.model}.json`), 'utf8')) : x))
    const sc = scs.find(s => s.id === r.scenario)!
    const { events } = readSession(readFileSync(join(dir, 'session.jsonl'), 'utf8'), r.t0)
    const saved = asSaved(r, events)
    const { blocks, tools } = blocksOf(saved, events)
    let truth = ruleTruth(sc, saved, blocks)
    if (flags.has('--truth-judge')) {
      const facts = sc.messages.map((m, i) => `U${i + 1}: ${m.expect.map(e => e.name).join('; ') || '(no fixed facts)'}`).join('\n')
      const v = parseJson((await caller.ask('truth', d, truthModel, TRUTH_SYSTEM, `Facts the right answers contain (from the test):\n${facts}\n\nThe chat:\n\n${judgeTranscript(saved, blocks, tools)}`, 0.04))?.text)
      const jm: any[] = v?.messages ?? []
      if (jm.length) {
        const at = (id: unknown) => blocks.find(b => b.id === id)
        const sentAt = (id: unknown) => (typeof id === 'string' ? saved.sent[Number(id.slice(1)) - 1]?.t : undefined)
        truth = sc.messages.map((m, i) => {
          const x = jm.find(y => y.id === `U${i + 1}`) ?? {}
          const a = at(x.answered_in)
          const q = at(x.asks_user_in)
          const rr = sentAt(x.resolved_by)
          return { id: m.id, ...(a ? { answeredIn: a.id, answeredAt: a.t } : {}), ...(q ? { asksIn: q.id, asksAt: q.t } : {}), ...(q && rr != null ? { resolvedBy: String(x.resolved_by), resolvedAt: rr } : {}), source: 'judge' as const }
        })
      }
    }
    // A message never sent (a run cut short) has no truth to score.
    truth = truth.filter(t => saved.sent.some(s => s.id === t.id))
    preps.push({ r, dir, sc, saved, truth, key: d })
    void blocks
    ;(preps.at(-1) as any).blocks = blocks
  }

  // Pairs: frame × message sent by then, each reader's verdict.
  const verdicts = new Map<string, Map<string, Verdict>>()
  const reader = (n: string) => verdicts.get(n) ?? (verdicts.set(n, new Map()), verdicts.get(n)!)
  const pairs: { p: Pair; prep: Prep }[] = []
  const pk = (p: Pair) => `${p.run}|${p.frame}|${p.msg}`
  const armLabel = (a: ArmKind) => (a === 'clued' ? 'A' : 'B')
  for (const prep of preps)
    for (const f of prep.r.frames)
      for (const id of f.sentIds) {
        const tr = prep.truth.find(t => t.id === id)
        if (!tr) continue
        const m = prep.sc.messages.find(x => x.id === id)!
        const block = (prep as any).blocks.find((b: any) => b.id === tr.answeredIn)
        pairs.push({ prep, p: { run: prep.key, scenario: prep.sc.id, arm: armLabel(prep.r.arm), rep: prep.r.rep, frame: f.label, msg: id, truth: stateAt(tr, f.label === 'end' ? Infinity : f.t), checkable: !!block && (!!block.react || hits(m, block.plain)), byReaction: !!block?.react } })
      }
  const scoreAnswer = (prep: Prep, frame: string, v: any, name: string) => {
    if (!v?.messages) return
    for (const x of pairs.filter(q => q.prep === prep && q.p.frame === frame)) {
      const y = (v.messages as any[]).find(z => z.id === x.p.msg)
      const status = ['done', 'waiting', 'working', 'unknown'].includes(y?.status) ? y.status : 'unknown'
      const m = prep.sc.messages.find(z => z.id === x.p.msg)!
      const link = x.p.checkable ? hits(m, String(y?.answer ?? '')) : undefined
      reader(name).set(pk(x.p), { claim: status, ...(link !== undefined ? { link } : {}) })
    }
  }
  const mine = (prep: Prep, ids: string[]) => prep.saved.sent.filter(s => ids.includes(s.id)).map(s => ({ id: s.id, text: s.text }))
  if (flags.has('--glance'))
    for (const prep of preps)
      for (const f of prep.r.frames) {
        const screen = readFileSync(join(prep.dir, 'screens', `${f.file}.txt`), 'utf8')
        const r = await caller.ask('glance', `${prep.key}-${f.file}`, glanceModel, GLANCE_SYSTEM, glancePrompt(prep.r.arm, mine(prep, f.sentIds), screen, { end: f.label === 'end' }), 0.004)
        scoreAnswer(prep, f.label, parseJson(r?.text), `${armLabel(prep.r.arm)} glance`)
      }
  if (flags.has('--full'))
    for (const prep of preps) {
      const f = prep.r.frames.at(-1)!
      const full = readFileSync(join(prep.dir, 'full.txt'), 'utf8')
      const r = await caller.ask('full', prep.key, glanceModel, FULL_SYSTEM, glancePrompt(prep.r.arm, mine(prep, f.sentIds), full, { full: true }), 0.006)
      scoreAnswer(prep, f.label, parseJson(r?.text), `${armLabel(prep.r.arm)} full read`)
    }

  // Per run and reader, rates; comparisons clued − plain with the permutation p (stratified by scenario).
  const names = [...verdicts.keys()]
  const perRun = (name: string, filter: (p: Pair) => boolean) => {
    const v = verdicts.get(name)!
    const out: { scenario: string; r: ReturnType<typeof rates> }[] = []
    for (const run of new Set(pairs.map(x => x.p.run))) {
      const ps = pairs.filter(x => x.p.run === run && filter(x.p)).map(x => ({ p: x.p, v: v.get(pk(x.p))! })).filter(x => x.v)
      if (ps.length) out.push({ scenario: ps[0]!.p.scenario, r: rates(ps) })
    }
    return out
  }
  const sets = { all: (_: Pair) => true, end: (p: Pair) => p.frame === 'end' }
  const scores: Record<string, Record<string, ReturnType<typeof rates>>> = {}
  for (const n of names) scores[n] = Object.fromEntries(Object.entries(sets).map(([k, f]) => [k, rates(pairs.filter(x => f(x.p)).map(x => ({ p: x.p, v: verdicts.get(n)!.get(pk(x.p))! })).filter(x => x.v))]))
  const comparisons: Record<string, Record<string, { diff: number; p: number }>> = {}
  for (const [x, y] of [['A glance', 'B glance'], ['A full read', 'B full read']] as const)
    if (verdicts.has(x) && verdicts.has(y))
      for (const [sn, sf] of Object.entries(sets)) {
        if (x.includes('full') && sn !== 'end') continue
        const X = perRun(x, sf)
        const Y = perRun(y, sf)
        comparisons[`${x} vs ${y} (${sn})`] = Object.fromEntries((['answered', 'open', 'found', 'falseDone', 'falseOpen'] as const).map(k => [k, compare([...X.map(r => ({ scenario: r.scenario, side: 'X' as const, v: r.r[k] })), ...Y.map(r => ({ scenario: r.scenario, side: 'Y' as const, v: r.r[k] }))])]))
      }

  // The scrolling reader.
  const readerRows = preps.flatMap(prep => prep.r.readers.map(x => ({ arm: prep.r.arm, scenario: prep.sc.id, run: prep.key, model: x.model, x, ...lostOf(x.steps, x.ms), s: scoreReader(x.answer, x.target, { messages: prep.sc.messages.filter(m => prep.saved.sent.some(s => s.id === m.id)) }, prep.truth) })))
  const readerSummary: Record<string, unknown> = {}
  for (const model of new Set(readerRows.map(x => x.model)))
    for (const arm of ['clued', 'plain'] as const) {
      const xs = readerRows.filter(x => x.model === model && x.arm === arm)
      if (!xs.length) continue
      const rate = (f: (x: (typeof xs)[number]) => boolean | undefined) => {
        const ys = xs.filter(x => f(x) !== undefined)
        return ys.length ? ys.filter(f).length / ys.length : NaN
      }
      readerSummary[`${model} ${arm}`] = {
        runs: xs.length,
        finished: rate(x => x.s.finished),
        stateRight: rate(x => x.s.stateOk),
        answerFound: rate(x => x.s.found),
        openPerMessage: mean(xs.map(x => x.s.openRight / x.s.openOf)),
        openExact: rate(x => x.s.openExact),
        steps: mean(xs.map(x => x.steps)),
        seconds: mean(xs.map(x => x.seconds)),
        withLostSteps: xs.filter(x => x.lost > 0).length,
        tokensIn: mean(xs.map(x => x.x.tokensIn)),
        tokensOut: mean(xs.map(x => x.x.tokensOut)),
        costUsd: mean(xs.map(x => x.x.costUsd)),
        sentToClaude: xs.filter(x => x.x.sentToClaude).length,
        startNotAtEnd: xs.filter(x => !x.x.startOk).length,
      }
    }
  const readerComparisons: Record<string, unknown> = {}
  for (const model of new Set(readerRows.map(x => x.model))) {
    const rows = (f: (x: (typeof readerRows)[number]) => number) => readerRows.filter(x => x.model === model).map(x => ({ scenario: x.scenario, side: (x.arm === 'clued' ? 'X' : 'Y') as 'X' | 'Y', v: f(x) }))
    readerComparisons[`${model}: clued − plain`] = {
      stateRight: compare(rows(x => Number(x.s.stateOk))),
      answerFound: compare(rows(x => (x.s.found === undefined ? NaN : Number(x.s.found)))),
      openPerMessage: compare(rows(x => x.s.openRight / x.s.openOf)),
      steps: compare(rows(x => x.steps)),
      seconds: compare(rows(x => x.seconds)),
      tokensIn: compare(rows(x => x.x.tokensIn)),
    }
  }
  const sessions = Object.fromEntries((['clued', 'plain'] as const).map(arm => {
    const rs = preps.filter(p => p.r.arm === arm).map(p => p.r)
    return [arm, { runs: rs.length, costUsd: mean(rs.map(r => r.usage?.costUsd ?? NaN)), firstContext: mean(rs.map(r => r.usage?.firstContext ?? NaN)), peakContext: mean(rs.map(r => r.usage?.peakContext ?? NaN)), output: mean(rs.map(r => r.usage?.output ?? NaN)), midTurn: rs.reduce((n, r) => n + r.sent.filter(s => s.midTurn).length, 0), sent: rs.reduce((n, r) => n + r.sent.length, 0), dismissedAsks: rs.reduce((n, r) => n + (r.dismissedAsks ?? 0), 0), timedOut: rs.filter(r => r.timedOut).length, fullNotBack: rs.filter(r => !r.fullOk).length }]
  }))
  const misses = names.flatMap(n => pairs.flatMap(({ p }) => {
    const v = verdicts.get(n)!.get(pk(p))
    return v && (v.claim !== p.truth || v.link === false) ? [{ reader: n, run: p.run, frame: p.frame, msg: p.msg, truth: p.truth, claim: v.claim, ...(v.link === false ? { link: false } : {}) }] : []
  }))
  const spend = Object.fromEntries([...new Set(ledger.entries().map(e => `${e.kind} (${e.model})`))].map(k => [k, ledger.entries().filter(e => `${e.kind} (${e.model})` === k).reduce((a, e) => ({ calls: a.calls + 1, usd: a.usd + e.costUsd }), { calls: 0, usd: 0 })]))
  const result = {
    about: 'Live screens of the real Claude Code TUI and clued: ids, states, counts and scores only (screens and transcripts stay under runs/).',
    runs: preps.length, models: { session: preps[0]?.r.model, glance: glanceModel, truth: truthModel }, claudeVersion: preps[0]?.r.claudeVersion,
    spentUsd: ledger.spent(), cap: o.budget, stopped: caller.stopped, spend, sessions, scores, comparisons, readers: readerSummary, readerComparisons,
    readerRuns: readerRows.map(x => ({ run: x.run, model: x.model, target: x.x.target, outcome: x.x.outcome, steps: x.steps, lost: x.lost, ...x.s, sentToClaude: x.x.sentToClaude })),
    truth: Object.fromEntries(preps.map(p => [p.key, p.truth.map(({ id, answeredIn, asksIn, resolvedBy, source }) => ({ id, answeredIn, asksIn, resolvedBy, source }))])),
    misses,
  }
  writeFileSync(join(o.data, 'results.json'), JSON.stringify(result, null, 2) + '\n')
  writeFileSync(join(o.data, 'summary.md'), summaryOf(result))
  console.log(summaryOf(result))
}

const pc = (x: number) => (Number.isFinite(x) ? `${Math.round(100 * x)}%` : '-')
const f2 = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '-')

export function summaryOf(r: any): string {
  const L = ['# Live screens: real Claude Code against clued (summary)', '', `${r.runs} runs · Claude Code ${r.claudeVersion} · session ${r.models.session}, glance ${r.models.glance}, truth ${r.models.truth} · spent $${r.spentUsd.toFixed(3)} of $${r.cap}${r.stopped ? ` · STOPPED: ${r.stopped}` : ''}`, '']
  L.push('## Sessions', '', '| arm | runs | cost/run | context at 1st call | peak context | output tokens | mid-turn sends | questions dismissed | timed out | paging not back |', '|---|---|---|---|---|---|---|---|---|---|')
  for (const [a, s] of Object.entries(r.sessions as Record<string, any>)) L.push(`| ${a} | ${s.runs} | $${f2(s.costUsd, 4)} | ${f2(s.firstContext, 0)} | ${f2(s.peakContext, 0)} | ${f2(s.output, 0)} | ${s.midTurn}/${s.sent} | ${s.dismissedAsks ?? 0} | ${s.timedOut} | ${s.fullNotBack} |`)
  L.push('', '## Glance and full read (real screens)', '', '| reader | pairs | answered or not | still open | answer found | open, looked done | done, looked open |', '|---|---|---|---|---|---|---|')
  for (const [n, v] of Object.entries(r.scores as Record<string, any>))
    for (const set of ['all', 'end']) {
      const x = v[set]
      if (x?.n) L.push(`| ${n} (${set}) | ${x.n} | ${pc(x.answered)} | ${pc(x.open)} | ${pc(x.found)} | ${x.falseDone}/${x.openTruth} | ${x.falseOpen}/${x.n - x.openTruth} |`)
    }
  L.push('', '| comparison | answered | open | found |', '|---|---|---|---|')
  for (const [k, c] of Object.entries(r.comparisons as Record<string, any>)) L.push(`| ${k} | ${f2(100 * c.answered.diff)} pt (p ${f2(c.answered.p, 3)}) | ${f2(100 * c.open.diff)} pt (p ${f2(c.open.p, 3)}) | ${f2(100 * c.found.diff)} pt (p ${f2(c.found.p, 3)}) |`)
  L.push('', '## The reader that scrolls and searches', '', '| reader · arm | runs | finished | state right | answer found | open, per message | open list exact | steps | seconds | tokens in | $ | sent to Claude |', '|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const [k, s] of Object.entries(r.readers as Record<string, any>)) L.push(`| ${k} | ${s.runs} | ${pc(s.finished)} | ${pc(s.stateRight)} | ${pc(s.answerFound)} | ${pc(s.openPerMessage)} | ${pc(s.openExact)} | ${f2(s.steps)} | ${f2(s.seconds, 0)} | ${f2(s.tokensIn, 0)} | ${f2(s.costUsd, 3)} | ${s.sentToClaude} |`)
  L.push('', `Spend: ${JSON.stringify(r.spend)}`, '')
  return L.join('\n')
}

// ---- PNGs for spot checks ------------------------------------------------------------------------------

/** Each frame's ANSI capture as HTML, and a PNG of it through Playwright (python3, when it is installed). */
function pngs(o: Opts, only?: string) {
  const runs = readdirSync(join(o.data, 'runs')).filter(d => !only || d === only)
  const jobs: [string, string][] = []
  for (const d of runs) {
    const sd = join(o.data, 'runs', d, 'screens')
    if (!existsSync(sd)) continue
    for (const f of readdirSync(sd).filter(f => f.endsWith('.ansi'))) {
      const html = join(sd, f.replace(/\.ansi$/, '.html'))
      writeFileSync(html, ansiToHtml(readFileSync(join(sd, f), 'utf8'), `${d} ${f}`))
      jobs.push([html, html.replace(/\.html$/, '.png')])
    }
  }
  const py = `import json,sys\nfrom playwright.sync_api import sync_playwright\njobs=json.load(sys.stdin)\nwith sync_playwright() as p:\n  b=p.chromium.launch()\n  pg=b.new_page(viewport={'width':1200,'height':900})\n  for h,o in jobs:\n    pg.goto('file://'+h); pg.locator('.s').screenshot(path=o)\n  b.close()\n`
  try {
    execFileSync('python3', ['-c', py], { input: JSON.stringify(jobs), stdio: ['pipe', 'inherit', 'inherit'] })
    console.log(`${jobs.length} PNGs`)
  } catch {
    console.log(`${jobs.length} HTML pages written; no PNGs (python3 with Playwright not found)`)
  }
}

async function main() {
  const o = parseArgs(process.argv.slice(2))
  if (o.mode === 'play') await play(o)
  else if (o.mode === 'score') await score(o, o.flags, o.get)
  else pngs(o, o.get('--run'))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
