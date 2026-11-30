#!/usr/bin/env node
// The picture judge: a blind look at the pictures the coverage eval's runs drew (eval/coverage.ts).
//   rate      each picture on its own: readability, layout, contrast, accuracy, overall (1-5)
//   pairs     each picture of an arm against one of a base arm's, same question, sides in a seeded order
//   answers   whole answers side by side (text and pictures as the user sees them): is one better, is each fine
// Mermaid is drawn as the app draws it (app/diagrams.ts: its theme, its background, mmdc); an image is the
// file Claude wrote. The judge (claude -p, no tools) gets PNGs and the question, never the arm or the tool.
//
//   node --no-warnings eval/picture-judge.ts --in DIR[,DIR…] --out DIR --rate [--arms A,As2] [--pairs As2:A[:skill],…] [--answers Ac:A@img-chart,-pic:+pic@img-chart,…] --budget 20
// (in --answers, `+pic` and `-pic` stand for any arm's answers with a picture, or without one)
//
// Every call is logged in <out>/ledger.jsonl, and answers are cached by prompt in <out>/cache/, so a
// second invocation only judges what is new. The method and results: eval/RESULTS.md.

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Renders } from '../app/diagrams.ts'
import { answerTo } from './coverage-core.ts'
import type { CovRun, CovScenario } from './coverage-core.ts'
import { ANSWER_SYSTEM, answerBlocks, askOf, PAIR_SYSTEM, pairsOf, pairTable, parseJson, picturesOf, RATE_SYSTEM, ratingTable, savedName, shuffled } from './picture-judge-core.ts'
import type { AnswerVerdict, Block, Maker, Pair, PairVerdict, Picture, Rating } from './picture-judge-core.ts'

const HERE = resolve(fileURLToPath(import.meta.url), '..')
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')

type Opts = { in: string[]; out: string; rate: boolean; arms?: string[]; pairs: { arm: string; base: string; maker?: Maker }[]; answers: { arm: string; base: string; scenario: string }[]; model: string; budget: number; seed: number; concurrency: number }
function parseArgs(argv: string[]): Opts {
  const o: Opts = { in: [], out: '', rate: false, pairs: [], answers: [], model: 'opus', budget: 10, seed: 7, concurrency: 4 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    const v = () => argv[++i] ?? ''
    if (a === '--in') o.in = v().split(',').filter(Boolean)
    else if (a === '--out') o.out = v()
    else if (a === '--rate') o.rate = true
    else if (a === '--arms') o.arms = v().split(',').filter(Boolean)
    else if (a === '--pairs') o.pairs = v().split(',').filter(Boolean).map(p => { const [arm, base, maker] = p.split(':'); return { arm: arm!, base: base!, ...(maker ? { maker: maker as Maker } : {}) } })
    else if (a === '--answers') o.answers = v().split(',').filter(Boolean).map(p => { const [ab, scenario] = p.split('@'); const [arm, base] = ab!.split(':'); return { arm: arm!, base: base!, scenario: scenario! } })
    else if (a === '--model') o.model = v()
    else if (a === '--budget') o.budget = Number(v())
    else if (a === '--seed') o.seed = Number(v())
    else if (a === '--concurrency') o.concurrency = Number(v())
    else throw new Error(`unknown option ${a}`)
  }
  if (!o.in.length || !o.out) throw new Error('--in and --out')
  return o
}

const scenarios = (): CovScenario[] => JSON.parse(readFileSync(join(HERE, 'scenarios-coverage.json'), 'utf8')).scenarios

/** Mermaid drawn as the app draws it, one at a time, into <out>/mermaid/. */
function mermaidPng(renders: Renders, src: string): Promise<string | undefined> {
  return new Promise(res => {
    const poll = () => {
      const r = renders.diagram(src)
      if (r.state === 'ready') return res(r.png)
      if (r.state === 'failed' || r.state === 'missing') return res(undefined)
      setTimeout(poll, 200)
    }
    poll()
  })
}

const pngBlock = (buf: Buffer): Block => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: buf.toString('base64') } })

/** One judge call with text and images; cached by content; logged. */
async function ask(o: Opts, system: string, content: Block[], spent: { usd: number }): Promise<string | undefined> {
  const key = sha(o.model + '\0' + system + '\0' + JSON.stringify(content)).slice(0, 32)
  const cached = join(o.out, 'cache', `${key}.json`)
  if (existsSync(cached)) return JSON.parse(readFileSync(cached, 'utf8')).text
  if (spent.usd > o.budget) return undefined
  const dir = mkdtempSync(join(tmpdir(), 'tl-eval-pj-'))
  try {
    const env: NodeJS.ProcessEnv = {}
    for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|AI_AGENT)/.test(k)) env[k] = v
    env.CLAUDE_CODE_ENTRYPOINT = 'sdk-ts'
    const out = await new Promise<string>(res => {
      const p = spawn('claude', ['-p', '--model', o.model, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--tools', '', '--system-prompt', system, '--no-session-persistence', '--setting-sources', 'project,local', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--max-turns', '1', '--max-budget-usd', '1.00'], { cwd: dir, env, stdio: ['pipe', 'pipe', 'ignore'] })
      let buf = ''
      p.stdout.setEncoding('utf8')
      p.stdout.on('data', (c: string) => (buf += c))
      const timer = setTimeout(() => p.kill('SIGTERM'), 300_000)
      p.on('exit', () => { clearTimeout(timer); res(buf) })
      p.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' }) + '\n')
    })
    const result = out.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return {} } }).findLast(e => e.type === 'result')
    const usd = Number(result?.total_cost_usd ?? 0)
    spent.usd += usd
    appendFileSync(join(o.out, 'ledger.jsonl'), JSON.stringify({ t: new Date().toISOString(), key, usd, system: system.slice(0, 40) }) + '\n')
    const text = typeof result?.result === 'string' ? result.result : undefined
    if (text && !result?.is_error) writeFileSync(cached, JSON.stringify({ text, usd }))
    return text
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Runs `jobs` `n` at a time. */
async function pool<T>(jobs: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out: T[] = []
  let next = 0
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < jobs.length) {
      const i = next++
      out[i] = await jobs[i]!()
    }
  }))
  return out
}

async function main() {
  const o = parseArgs(process.argv.slice(2))
  mkdirSync(join(o.out, 'cache'), { recursive: true })
  const all = scenarios()
  const renders = new Renders(join(o.out), () => {})
  const spent = { usd: 0 }
  // Every run, with the folder its images are in.
  const runs: { run: CovRun; sc: CovScenario; dir: string }[] = []
  for (const d of o.in) for (const run of JSON.parse(readFileSync(join(d, 'results.json'), 'utf8')).runs as CovRun[]) {
    const sc = all.find(s => s.id === run.scenario)
    if (sc?.set === 'images') runs.push({ run, sc, dir: d })
  }
  const pics: (Picture & { dir: string })[] = runs.flatMap(r => picturesOf(r.sc, r.run).map(p => ({ ...p, dir: r.dir })))
  // Each picture as a PNG: Mermaid drawn now, an image as saved.
  const png = new Map<string, Buffer | undefined>()
  for (const p of pics) {
    const path = p.maker === 'mermaid' ? await mermaidPng(renders, p.src) : join(p.dir, p.file!)
    png.set(p.id, path && existsSync(path) && /\.png$/i.test(path) ? readFileSync(path) : undefined)
  }
  const report: string[] = ['# Picture judge', '', `${pics.length} pictures in ${runs.length} runs; judge ${o.model}.`, '']
  const byMaker = (m: Maker) => pics.filter(p => p.maker === m).length
  report.push(`Made with: Mermaid ${byMaker('mermaid')} (drawn ${pics.filter(p => p.maker === 'mermaid' && png.get(p.id)).length}), the diagram-design skill ${byMaker('skill')}, other images ${byMaker('image')}.`, '')
  const saved: Record<string, unknown> = { pictures: pics.map(({ dir: _d, ...p }) => ({ ...p, png: !!png.get(p.id) })) }

  if (o.rate) {
    const mine = pics.filter(p => png.get(p.id) && (!o.arms || o.arms.includes(p.arm)))
    const rated = await pool(mine.map(p => async () => {
      const sc = all.find(s => s.id === p.scenario)!
      const text = await ask(o, RATE_SYSTEM, [{ type: 'text', text: askOf(sc, p.msg) + '\n\nThe picture:' }, pngBlock(png.get(p.id)!)], spent)
      return { pic: p, rating: text ? parseJson<Rating>(text) : undefined }
    }), o.concurrency)
    report.push('## Each picture on its own (1-5, mean)', '', ratingTable(rated), '')
    saved.ratings = rated.map(r => ({ id: r.pic.id, rating: r.rating }))
  }

  for (const want of o.pairs) {
    const ps = pairsOf(pics.filter(p => png.get(p.id)), want.arm, want.base, o.seed, want.maker)
    const judged = await pool(ps.map(pair => async () => {
      const sc = all.find(s => s.id === pair.scenario)!
      const text = await ask(o, PAIR_SYSTEM, [{ type: 'text', text: askOf(sc, pair.msg) + '\n\nPicture 1:' }, pngBlock(png.get(pair.a.id)!), { type: 'text', text: 'Picture 2:' }, pngBlock(png.get(pair.b.id)!)], spent)
      return { pair, verdict: text ? parseJson<PairVerdict>(text) : undefined }
    }), o.concurrency)
    report.push(`## ${want.arm}${want.maker ? ` (${want.maker} pictures)` : ''} against ${want.base}, side by side`, '', pairTable(judged, want.arm), '')
    saved[`pairs ${want.arm}:${want.base}${want.maker ? `:${want.maker}` : ''}`] = judged.map((j: { pair: Pair; verdict?: PairVerdict }) => ({ a: j.pair.a.id, b: j.pair.b.id, verdict: j.verdict }))
  }

  for (const want of o.answers) {
    const sc = all.find(s => s.id === want.scenario)!
    const msg = sc.messages.find(m => m.image === 'want')!.id
    // An arm's runs; `+pic` and `-pic`: any arm's runs whose answer has a picture, or none.
    const hasPic = (r: (typeof runs)[number]) => pics.some(p => p.arm === r.run.arm && p.rep === r.run.rep && p.scenario === sc.id && p.msg === msg)
    const of = (arm: string) => runs.filter(r => r.sc.id === sc.id && (arm === '+pic' ? hasPic(r) : arm === '-pic' ? !hasPic(r) : r.run.arm === arm)).sort((a, b) => a.run.rep - b.run.rep || a.run.arm.localeCompare(b.run.arm))
    const xs = of(want.arm)
    const ys = of(want.base)
    const blocksOf = (r: (typeof runs)[number]) => answerBlocks(answerTo(r.run, msg), (kind, src): Block => {
      const p = pics.find(q => q.arm === r.run.arm && q.rep === r.run.rep && q.scenario === sc.id && (kind === 'mermaid' ? q.src === src : q.src === src))
      const buf = p && png.get(p.id)
      if (buf) return pngBlock(buf)
      const info = r.run.images[src]
      if (kind === 'image' && info?.exists) {
        const f = join(r.dir, 'images', `${sc.id}-${r.run.arm}-r${r.run.rep}`, savedName(info.path))
        if (existsSync(f) && /\.png$/i.test(f)) return pngBlock(readFileSync(f))
      }
      return { type: 'text', text: kind === 'mermaid' ? '[a diagram that could not be drawn]' : '[a broken image link]' }
    })
    if (!xs.length || !ys.length) continue
    const judged = await pool(xs.map((x, i) => async () => {
      const y = (want.base.endsWith('pic') ? undefined : ys.find(r => r.run.rep === x.run.rep)) ?? ys[i % ys.length]!
      const flip = shuffled([0, 1], o.seed + x.run.rep * 7 + i)[0] === 1
      const [one, two] = flip ? [y, x] : [x, y]
      const text = await ask(o, ANSWER_SYSTEM, [{ type: 'text', text: `${askOf(sc, msg).split('\n')[0]}\n\nAnswer 1:` }, ...blocksOf(one), { type: 'text', text: 'Answer 2:' }, ...blocksOf(two)], spent)
      const v = text ? parseJson<AnswerVerdict>(text) : undefined
      // As seen from `arm`'s side.
      const mineFirst = !flip
      return { side: want.arm, arm: x.run.arm, rep: x.run.rep, base: y.run.arm, baseRep: y.run.rep, verdict: v, armBetter: v ? (v.better === 'same' ? 0 : (v.better === '1') === mineFirst ? 1 : -1) : undefined, armFine: v ? (mineFirst ? v.fine1 : v.fine2) : undefined, baseFine: v ? (mineFirst ? v.fine2 : v.fine1) : undefined }
    }), o.concurrency)
    const ok = judged.filter(j => j.verdict)
    report.push(`## ${want.arm} against ${want.base} on ${want.scenario}: whole answers`, '', `| pairs | ${want.arm} better | same | ${want.base} better | ${want.arm} fine alone | ${want.base} fine alone |`, '|---|---|---|---|---|---|',
      `| ${ok.length} | ${ok.filter(j => j.armBetter === 1).length} | ${ok.filter(j => j.armBetter === 0).length} | ${ok.filter(j => j.armBetter === -1).length} | ${ok.filter(j => j.armFine).length} | ${ok.filter(j => j.baseFine).length} |`, '')
    saved[`answers ${want.arm}:${want.base}@${want.scenario}`] = judged
  }

  report.push(`Judge spend this invocation: $${spent.usd.toFixed(2)} (cached answers cost nothing).`)
  writeFileSync(join(o.out, 'results.json'), JSON.stringify(saved, null, 2))
  writeFileSync(join(o.out, 'summary.md'), report.join('\n') + '\n')
  console.log(report.join('\n'))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
