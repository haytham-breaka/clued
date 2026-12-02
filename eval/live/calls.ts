// Model calls for the live evals, in the pattern of the other evals: `claude -p` with no tools, no
// settings and no session files; every call logged in a ledger with its cost; a call made only if the
// spend so far plus 1.5 × the dearest call of its kind stays under the budget; answers cached by prompt,
// so scoring again costs nothing. Raw data (the ledger, the cache) lives under the run's data folder,
// outside the repo.

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

export const sha = (s: string) => createHash('sha256').update(s).digest('hex')

export type Entry = { at: string; kind: string; key: string; model: string; costUsd: number; [k: string]: unknown }

/** The spend of a data folder: every call and every live session, in ledger.jsonl. */
export class Ledger {
  file: string
  cap: number
  private dearest = new Map<string, number>()
  constructor(file: string, cap: number) {
    this.file = file
    this.cap = cap
    for (const e of this.entries()) this.dearest.set(e.kind, Math.max(this.dearest.get(e.kind) ?? 0, e.costUsd))
  }
  entries(): Entry[] {
    return existsSync(this.file) ? readFileSync(this.file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as Entry) : []
  }
  spent(): number {
    return this.entries().reduce((n, e) => n + (e.costUsd || 0), 0)
  }
  /** Whether one more of `kind` fits: spent + 1.5 × the dearest of its kind so far (at least `floor`). Reserved amounts (in flight) count as spent. */
  allows(kind: string, floor: number, reserved = 0): boolean {
    return this.spent() + reserved + Math.max(floor, 1.5 * (this.dearest.get(kind) ?? 0)) <= this.cap
  }
  estimate(kind: string, floor: number): number {
    return Math.max(floor, 1.5 * (this.dearest.get(kind) ?? 0))
  }
  add(e: { kind: string; key: string; model: string; costUsd: number; [k: string]: unknown }) {
    this.dearest.set(e.kind, Math.max(this.dearest.get(e.kind) ?? 0, e.costUsd))
    appendFileSync(this.file, JSON.stringify({ at: new Date().toISOString(), ...e }) + '\n')
  }
}

function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|AI_AGENT)/.test(k)) env[k] = v
  env.CLAUDE_CODE_ENTRYPOINT = 'sdk-ts'
  return env
}

export type CallResult = { text: string; costUsd: number; ms: number; tokensIn: number; tokensOut: number; error?: string; cached?: boolean; /** Time lost to tries that hung. */ lostMs?: number }

/** One `claude -p` call: no tools, its own system prompt, no settings, MCP servers or session files. */
export async function claudeCall(model: string, system: string, prompt: string, capUsd: number, timeoutMs = 90_000): Promise<CallResult> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'clued-live-call-')))
  const t0 = Date.now()
  try {
    const stdout = await new Promise<string>(res => {
      const p = spawn('claude', ['-p', '--model', model, '--output-format', 'json', '--tools', '', '--system-prompt', system, '--no-session-persistence', '--setting-sources', 'project,local', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--max-turns', '1', '--max-budget-usd', capUsd.toFixed(2)], { cwd: dir, env: cleanEnv(), stdio: ['pipe', 'pipe', 'ignore'] })
      let out = ''
      p.stdout.setEncoding('utf8')
      p.stdout.on('data', (c: string) => (out += c))
      const timer = setTimeout(() => p.kill('SIGTERM'), timeoutMs)
      p.on('exit', () => {
        clearTimeout(timer)
        res(out)
      })
      p.stdin.end(prompt)
    })
    const out = JSON.parse(stdout || '{}')
    const u = out.usage ?? {}
    return {
      text: String(out.result ?? ''),
      costUsd: Number(out.total_cost_usd ?? 0),
      ms: Date.now() - t0,
      tokensIn: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
      tokensOut: u.output_tokens ?? 0,
      ...(out.is_error || !stdout ? { error: String(out.result ?? out.subtype ?? 'no output') } : {}),
    }
  } catch (err) {
    return { text: '', costUsd: 0, ms: Date.now() - t0, tokensIn: 0, tokensOut: 0, error: String(err) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
    const name = dir.replace(/[^a-zA-Z0-9]/g, '-')
    for (const p of [join(homedir(), '.claude', 'projects', name), join(tmpdir(), `claude-${process.getuid?.() ?? ''}`, name)]) if (name.includes('-clued-live-call-') && existsSync(p)) rmSync(p, { recursive: true, force: true })
  }
}

/** A call through the cache and the ledger: undefined when the budget says no. */
export class Caller {
  stopped = ''
  private cacheDir: string
  private ledger: Ledger
  constructor(cacheDir: string, ledger: Ledger) {
    this.cacheDir = cacheDir
    this.ledger = ledger
    mkdirSync(cacheDir, { recursive: true })
  }
  async ask(kind: string, key: string, model: string, system: string, prompt: string, floor: number, opts: { cache?: boolean } = {}): Promise<CallResult | undefined> {
    const file = join(this.cacheDir, `${kind}-${key.replace(/[^\w.-]+/g, '_')}-${sha(model + system + prompt).slice(0, 12)}.json`)
    if (opts.cache !== false && existsSync(file)) return { ...(JSON.parse(readFileSync(file, 'utf8')) as CallResult), cached: true }
    if (this.stopped || !this.ledger.allows(kind, floor)) {
      this.stopped ||= `budget: $${this.ledger.spent().toFixed(4)} spent; the next ${kind} call might pass the $${this.ledger.cap} cap`
      return undefined
    }
    // `claude -p` sometimes hangs with no output: such a call is tried again (up to 3 times), each logged,
    // so a hang doesn't cost the caller a step. The result says how many tries it took and their time.
    let r: CallResult = { text: '', costUsd: 0, ms: 0, tokensIn: 0, tokensOut: 0, error: 'not called' }
    let lost = 0
    for (let attempt = 1; attempt <= 3; attempt++) {
      r = await claudeCall(model, system, prompt, Math.max(0.1, this.ledger.estimate(kind, floor) * 4))
      this.ledger.add({ kind, key, model, costUsd: r.costUsd, ms: r.ms, tokensIn: r.tokensIn, tokensOut: r.tokensOut, attempt, ...(r.error ? { error: r.error.slice(0, 200) } : {}) })
      if (!r.error || r.text) break
      lost += r.ms
    }
    if (lost) r = { ...r, lostMs: lost }
    if (!r.error) writeFileSync(file, JSON.stringify(r))
    return r
  }
}
