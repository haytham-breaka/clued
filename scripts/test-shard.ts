// Runs one shard of the tests, for CI to run the suite as several jobs at once:
//
//   node scripts/test-shard.ts 2/4            the 2nd of 4 shards, as `npm test` runs them (4 files at a time)
//   node scripts/test-shard.ts 2/4 --list     only says which files it would run
//   node scripts/test-shard.ts --time         times each file alone (4 at a time) into tests/timings.json
//
// Every test file `npm test` runs is in exactly one shard. The shards are balanced by the time each file
// took (tests/timings.json, in seconds): the longest file first, each to the shard with the least time so
// far. A file not timed yet counts as a typical one of its folder; `--time` again brings the times up to
// date (balance is all they change: a stale time never leaves a file out).

import { spawn, spawnSync } from 'node:child_process'
import { globSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
/** What `npm test` runs (package.json), in the same order. */
const GLOBS = ['tests/unit/*.test.ts', 'tests/e2e/*.test.ts']
const TIMINGS = join(REPO, 'tests', 'timings.json')
/** Seconds for a file with no time yet: an end-to-end file drives the app, a unit file doesn't. */
const GUESS = { e2e: 10, unit: 1 }

export const testFiles = (cwd = REPO) => GLOBS.flatMap(g => globSync(g, { cwd }).sort())

/**
 * The files of shard `i` of `n` (from 1), sorted: each file, the longest first, goes to the shard with
 * the least time so far (the first of those on a tie), so every file is in exactly one shard.
 */
export function shard(files: readonly string[], times: Record<string, number>, i: number, n: number): string[] {
  if (!(Number.isInteger(n) && n >= 1 && Number.isInteger(i) && i >= 1 && i <= n)) throw new Error(`No shard ${i}/${n}`)
  const time = (f: string) => times[f] ?? (f.includes('/e2e/') ? GUESS.e2e : GUESS.unit)
  const order = [...new Set(files)].sort((a, b) => time(b) - time(a) || (a < b ? -1 : 1))
  const load = Array<number>(n).fill(0)
  const mine: string[] = []
  for (const f of order) {
    const k = load.indexOf(Math.min(...load))
    load[k]! += time(f)
    if (k === i - 1) mine.push(f)
  }
  return mine.sort()
}

/** "2/4" as [2, 4]. */
export function parseShard(s: string): [number, number] {
  const m = /^(\d+)\/(\d+)$/.exec(s)
  if (!m) throw new Error(`Not a shard: ${JSON.stringify(s)} (as 2/4)`)
  return [Number(m[1]), Number(m[2])]
}

function readTimes(): Record<string, number> {
  try {
    return JSON.parse(readFileSync(TIMINGS, 'utf8'))
  } catch {
    return {}
  }
}

/** Times each test file run alone, `jobs` at a time, and writes them to tests/timings.json. */
async function time(jobs = 4) {
  const files = testFiles()
  const times: Record<string, number> = {}
  let next = 0
  let failed = 0
  const worker = async () => {
    while (next < files.length) {
      const f = files[next++]!
      const t0 = performance.now()
      const code = await new Promise<number | null>(done => spawn(process.execPath, ['--test', f], { cwd: REPO, stdio: 'ignore' }).on('close', done))
      times[f] = Math.round((performance.now() - t0) / 100) / 10
      if (code !== 0) failed++
      console.log(`${code === 0 ? '✔' : '✖'} ${times[f]!.toFixed(1).padStart(6)} s  ${f}`)
    }
  }
  await Promise.all(Array.from({ length: jobs }, worker))
  writeFileSync(TIMINGS, JSON.stringify(Object.fromEntries(files.map(f => [f, times[f]])), null, 2) + '\n')
  console.log(`Wrote ${TIMINGS}${failed ? ` (${failed} file${failed > 1 ? 's' : ''} failed: their times may be off)` : ''}.`)
}

async function main(argv: string[]): Promise<number> {
  if (argv[0] === '--time') {
    await time()
    return 0
  }
  const [i, n] = parseShard(argv[0] ?? '')
  const files = shard(testFiles(), readTimes(), i, n)
  if (argv.includes('--list')) {
    console.log(files.join('\n'))
    return 0
  }
  // The rest goes to node --test: another --test-concurrency, say.
  const rest = argv.slice(1)
  const args = ['--test', ...(rest.some(a => a.startsWith('--test-concurrency')) ? [] : ['--test-concurrency=4']), ...rest, ...files]
  return spawnSync(process.execPath, args, { cwd: REPO, stdio: 'inherit' }).status ?? 1
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2))
