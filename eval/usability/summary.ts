// Tables from the usability runs' results.jsonl (run.ts writes it under --data): per configuration
// (AI user model, persona, window size) and task, the successes, steps, wrong turns, Esc presses, wrong
// views, hesitations, time and cost. Prints Markdown; it makes no model calls.
//
//   node --no-warnings eval/usability/summary.ts [--data ~/clued-eval-data/usability-2026-11-29] [--labels a,b]

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { TASKS } from './tasks.ts'
import type { RunResult } from './run.ts'

const argv = process.argv.slice(2)
const flag = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
const data = flag('--data') ?? join(homedir(), 'clued-eval-data', 'usability-2026-11-29')
const only = flag('--labels')?.split(',')

const results: RunResult[] = readFileSync(join(data, 'results.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
const runs = results.filter(r => (only ? only.includes(r.label) : r.label !== 'pilot'))
// Wider windows first, then the developer persona, then Sonnet before Opus: like compares with like.
const first = (l: string) => runs.find(r => r.label === l)!
const labels = [...new Set(runs.map(r => r.label))].sort((a, b) => first(b).width - first(a).width || first(a).persona.localeCompare(first(b).persona) || first(b).model.localeCompare(first(a).model))

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : NaN
}
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '–')
const count = (xs: string[]) => Object.entries(xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {})).map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)).join(', ')

const out: string[] = []
out.push('| task | ' + labels.join(' | ') + ' |', '|---|' + labels.map(() => '---').join('|') + '|')
for (const t of TASKS) {
  const cells = labels.map(l => {
    const rs = runs.filter(r => r.label === l && r.task === t.id)
    return rs.length ? `${rs.filter(r => r.success).length}/${rs.length}` : '–'
  })
  out.push(`| ${t.id}: ${t.title} | ${cells.join(' | ')} |`)
}
const tot = labels.map(l => {
  const rs = runs.filter(r => r.label === l)
  return `${rs.filter(r => r.success).length}/${rs.length}`
})
out.push(`| **all** | ${tot.join(' | ')} |`)
out.push('')

for (const t of TASKS) {
  out.push(`#### ${t.id}: ${t.title}`, '')
  out.push('| AI user, window | success | steps, median (range) | wrong turns, mean | no-ops | Esc (wrong) | wrong views | hesitant steps, mean | AI-user time, mean s | cost |')
  out.push('|---|---|---|---|---|---|---|---|---|---|')
  for (const l of labels) {
    const rs = runs.filter(r => r.label === l && r.task === t.id)
    if (!rs.length) continue
    const st = rs.map(r => r.metrics.steps)
    out.push(`| ${l} | ${rs.filter(r => r.success).length}/${rs.length} | ${median(st)} (${Math.min(...st)}–${Math.max(...st)}) | ${f1(mean(rs.map(r => r.metrics.wrongTurns)))} | ${rs.reduce((a, r) => a + r.metrics.noops, 0)} | ${rs.reduce((a, r) => a + r.metrics.escapes, 0)} (${rs.reduce((a, r) => a + (r.metrics.wrongEscapes ?? 0), 0)}) | ${count(rs.flatMap(r => r.metrics.wrongViews)) || '–'} | ${f1(mean(rs.map(r => r.metrics.hesitations)))} | ${f1(mean(rs.map(r => r.aiMs / 1000)))} | $${rs.reduce((a, r) => a + r.costUsd, 0).toFixed(2)} |`)
  }
  const failed = runs.filter(r => r.task === t.id && !r.success)
  if (failed.length) {
    out.push('', 'Failures:')
    for (const r of failed) out.push(`- ${r.label} r${r.rep}: ${r.outcome}; ${r.detail}${r.answer ? `; answer: “${r.answer.replace(/\s+/g, ' ').slice(0, 160)}”` : ''}`)
  }
  out.push('')
}

const spent = readFileSync(join(data, 'ledger.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
const byLabel = (l: string) => spent.filter(e => e.label === l).reduce((a, e) => a + e.costUsd, 0)
out.push('| spend | calls | USD |', '|---|---|---|')
for (const l of [...new Set(spent.map(e => e.label as string))]) out.push(`| ${l} | ${spent.filter(e => e.label === l).length} | $${byLabel(l).toFixed(2)} |`)
out.push(`| **all** | ${spent.length} | $${spent.reduce((a, e) => a + e.costUsd, 0).toFixed(2)} |`)
console.log(out.join('\n'))
