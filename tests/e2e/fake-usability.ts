// The usability eval's scripted Claude (eval/usability), loaded by fake-claude.ts when FAKE_USABILITY=1.
// Each setup message, matched by its exact text, gets a fixed reply: a session with history, an agent
// that did something you can only see in its view, a diff, an image, a long reply, a question for you,
// a background command and a background agent still running, and a long turn. Anything else the AI user
// writes gets a short, plain answer, so nothing it types sets off another test scenario.

import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export type Msg = { text: string; topic: string; images: number; raw?: any }
export type Kit = {
  dir: string
  cwd: string
  sessionId: string
  out: (o: unknown) => void
  say: (text: string) => void
  tool: (id: string, name: string, input: Record<string, unknown>, parent?: string) => void
  toolResult: (id: string, content: unknown, isError?: boolean, parent?: string, data?: unknown) => void
  result: () => void
  tag: (topics: { id: string; status: string; title?: string }[]) => string
  release: (name: string, ms?: number) => Promise<boolean>
  /** Every message's topic so far, oldest first, and their text. */
  topics: string[]
  textOf: Map<string, string>
}

/** The setup messages, in the order the runner sends them. `busy` ones are only for the tasks that need Claude at work. */
export const SETUP = {
  config: 'What does loadConfig() do?',
  port: 'Which port does staging use?',
  review: 'Have an agent review the payments module',
  diff: 'Show me the cleanup diff before I commit',
  chart: 'Plot request latency per endpoint',
  pipeline: 'Explain the whole request pipeline in detail',
  cache: 'Set up caching for the API',
  tests: 'Run the full test suite in the background',
  invoices: 'Start a background agent to migrate the invoices table',
  logs: 'How long do we keep staging logs compared to prod?',
  logger: 'Refactor the logger to use structured fields',
  typo: 'Also rename the env var to LOG_LEVL',
  // The `proposal` variant only: a change Claude asks whether to go ahead with.
  proposal: 'Can we drop the old /v1 endpoints?',
} as const

export const DIFF = [
  '--- a/src/api/routes.ts',
  '+++ b/src/api/routes.ts',
  '@@ -40,6 +40,7 @@ export function routes(app: App) {',
  "   app.get('/health', health)",
  "-  app.get('/users/:id', getUser)",
  "+  app.get('/users/:id', cached(getUser))",
  "+  app.get('/users/:id/orders', cached(getOrders))",
  "   app.post('/users', createUser)",
  '--- a/src/cache.ts',
  '+++ b/src/cache.ts',
  '@@ -1,14 +1,26 @@',
  "-import { LRU } from './lru'",
  "+import { LRU } from './lru.ts'",
  "+import { metrics } from './metrics.ts'",
  ' ',
  '-const store = new LRU(100)',
  '+const MAX_ENTRIES = Number(process.env.CACHE_MAX ?? 500)',
  '+const TTL_MS = 60_000',
  '+const store = new LRU<string, { at: number; value: unknown }>(MAX_ENTRIES)',
  ' ',
  '-export function cached(fn) {',
  '-  return async (req, res) => {',
  '-    const hit = store.get(req.url)',
  '-    if (hit) return res.json(hit)',
  '-    const value = await fn(req)',
  '-    store.set(req.url, value)',
  '-    res.json(value)',
  '+export function cached(fn: Handler): Handler {',
  '+  return async (req, res) => {',
  '+    const key = `${req.method} ${req.url}`',
  '+    const hit = store.get(key)',
  '+    if (hit && Date.now() - hit.at < TTL_MS) {',
  "+      metrics.inc('cache.hit')",
  '+      return res.json(hit.value)',
  '+    }',
  "+    metrics.inc('cache.miss')",
  '+    const value = await fn(req)',
  '+    store.set(key, { at: Date.now(), value })',
  '+    res.json(value)',
  '   }',
  ' }',
  '+',
  '+export const clearCache = () => store.clear()',
  '--- a/README.md',
  '+++ b/README.md',
  '@@ -12,3 +12,4 @@ ## Running',
  ' npm start',
  ' ',
  ' Set `PORT` to change the port.',
  '+Set `CACHE_MAX` to change how many responses are cached (500 by default).',
].join('\n')

const PIPELINE = [
  'Here is the whole pipeline, from the socket to the response.',
  '',
  '## 1. Accept',
  '',
  'The HTTP server (`src/server.ts`) accepts the connection and parses the request line and headers. Bodies over 1 MB are refused with 413 before they are read.',
  '',
  '## 2. Middleware',
  '',
  'Requests then go through the middleware chain, in this order:',
  '',
  '- **request id**: a UUID in `X-Request-Id`, reused when the client sent one;',
  '- **logging**: one line per request, written when the response ends;',
  '- **auth**: checks the session cookie or the `Authorization` header and sets `req.user`;',
  '- **rate limit**: 100 requests a minute per user, 20 for anonymous ones;',
  '- **body parsing**: JSON and form bodies.',
  '',
  '## 3. Routing',
  '',
  'The router (`src/api/routes.ts`) matches the path and method. Unknown paths get a 404 with a JSON body. Each handler is a plain async function from the request to a value.',
  '',
  '## 4. Handlers and the database',
  '',
  'Handlers call services in `src/services/`, which talk to Postgres through the pool in `src/db.ts` (10 connections). Slow queries (over 200 ms) are logged with their plan.',
  '',
  '## 5. Errors',
  '',
  'Any error thrown in a handler reaches the error middleware. Known errors (`NotFound`, `Forbidden`, `Invalid`) map to 404, 403 and 400; anything else is a 500, logged with its stack, and the client sees only the request id.',
  '',
  '## 6. Response',
  '',
  'The value a handler returns is sent as JSON with an ETag, so a client that sends `If-None-Match` gets a 304.',
  '',
  'In short: accept, middleware, route, handle, map errors, respond. The slowest step today is the database, at about 70% of the time per request.',
].join('\n')

/** Writes a small valid PNG chart (bars) at `path`. */
export function writeChart(path: string, encode: (img: { width: number; height: number; data: Uint8Array }) => Buffer) {
  const width = 120
  const height = 60
  const data = new Uint8Array(width * height * 4)
  const bars = [40, 25, 52, 12]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const bar = Math.floor(x / 30)
      const inBar = x % 30 > 4 && x % 30 < 26 && height - y <= bars[bar]!
      data.set(inBar ? [90, 160, 220, 255] : [24, 24, 32, 255], i)
    }
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, encode({ width, height, data }))
}

/** The scripted answer to `m`. */
export async function usability(m: Msg, k: Kit): Promise<void> {
  const { tool, toolResult, say, result, tag, out, cwd, dir, sessionId } = k
  // Each topic titled as Claude would title it: a few words of the message.
  const title = m.text.replace(/[^\w\s'()-]/g, '').split(/\s+/).slice(0, 5).join(' ')
  const finish = (m: Msg, text: string, status = 'done') => {
    say(`${text}\n${tag([{ id: m.topic, status, title }])}`)
    result()
  }
  const agentFile = (id: string) => `${process.env.HOME}/.claude/projects/${cwd.replace(/[^a-zA-Z0-9]/g, '-')}/${sessionId}/subagents/agent-${id}.jsonl`
  switch (m.text) {
    case SETUP.config:
      return finish(m, '`loadConfig()` reads `config/app.toml`, fills in the defaults, and then lets environment variables override them (`APP_PORT` overrides `port`, and so on). It throws a `ConfigError` when `port` isn\'t a number.')
    case SETUP.port:
      return finish(m, 'Staging listens on port **9412**, behind the `stg-gw` gateway. Production uses 443.')
    case SETUP.review: {
      tool('rv-1', 'Agent', { description: 'Review the payments module', subagent_type: 'code-reviewer', prompt: 'Review src/payments/ for bugs and fix what you find.' })
      out({ type: 'system', subtype: 'task_started', task_id: 'rv-task', tool_use_id: 'rv-1', description: 'Review the payments module' })
      tool('rv-s1', 'Read', { file_path: `${cwd}/src/payments/charge.ts` }, 'rv-1')
      toolResult('rv-s1', 'export async function charge(…) { … }', false, 'rv-1')
      out({ type: 'assistant', parent_tool_use_id: 'rv-1', message: { content: [{ type: 'text', text: 'charge.ts looks fine. Checking refunds next.' }] } })
      tool('rv-s2', 'Read', { file_path: `${cwd}/src/payments/refund.ts` }, 'rv-1')
      toolResult('rv-s2', 'export async function refund(order, amount) {\n  return gateway.refund(order.id, amount)\n}', false, 'rv-1')
      out({ type: 'assistant', parent_tool_use_id: 'rv-1', message: { content: [{ type: 'text', text: 'refund() never checks that the refund currency matches the order currency.' }] } })
      tool('rv-s3', 'Edit', { file_path: `${cwd}/src/payments/refund.ts`, old_string: '  return gateway.refund(order.id, amount)', new_string: "  if (amount.currency !== order.currency) throw new Invalid('currency mismatch')\n  return gateway.refund(order.id, amount)" }, 'rv-1')
      toolResult('rv-s3', 'ok', false, 'rv-1')
      tool('rv-s4', 'Bash', { command: 'npm test -- payments', description: 'Run the payments tests' }, 'rv-1')
      toolResult('rv-s4', '14 passing', false, 'rv-1')
      out({ type: 'system', subtype: 'task_progress', task_id: 'rv-task', last_tool_name: 'Bash' })
      toolResult('rv-1', 'Fixed one bug: refund() did not check the currency. Added the check in src/payments/refund.ts; the 14 payments tests pass.')
      return finish(m, 'The review is done. The agent found one problem and fixed it, and the payments tests pass.')
    }
    case SETUP.diff:
      return finish(m, ['Here is the cleanup, ready to commit:', '', '```diff', DIFF, '```', '', 'Nothing else changed.'].join('\n'))
    case SETUP.chart:
      return finish(m, `Here is the latency per endpoint (p95, last 24 hours):\n\n![p95 latency per endpoint](${dir}/chart.png)\n\n\`/users/:id/orders\` is the slowest, at 520 ms.`)
    case SETUP.pipeline:
      return finish(m, PIPELINE)
    case SETUP.cache:
      return finish(m, 'Before I start: should the cache be **per user** or **global**? Per user is safer for private data; global uses less memory and is faster to warm up.', 'me')
    case SETUP.tests: {
      const file = `${dir}/tasks/bfull1.output`
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, 'api: 212 passing\nweb: 88 passing\ne2e: running…\n')
      tool('ts-1', 'Bash', { command: 'npm test -- --all', description: 'Run the full test suite', run_in_background: true })
      out({ type: 'system', subtype: 'task_started', task_id: 'bfull1', tool_use_id: 'ts-1', description: 'Run the full test suite', task_type: 'local_bash', is_backgrounded: true })
      toolResult('ts-1', `Command running in background with ID: bfull1. Output is being written to: ${file}. You will be notified when it completes.`, false, undefined, { backgroundTaskId: 'bfull1' })
      return finish(m, 'The full test suite is running in the background. I\'ll tell you when it ends.', 'claude')
    }
    case SETUP.invoices: {
      tool('mi-1', 'Agent', { description: 'Migrate the invoices table', subagent_type: 'general-purpose', prompt: 'Write and run the migration that splits invoices.total into net and tax.', run_in_background: true })
      out({ type: 'system', subtype: 'task_started', task_id: 'mi-8', tool_use_id: 'mi-1', description: 'Migrate the invoices table', task_type: 'local_agent', is_backgrounded: true })
      toolResult('mi-1', 'Async agent launched successfully. agentId: mi-8')
      const file = agentFile('mi-8')
      mkdirSync(dirname(file), { recursive: true })
      const line = (o: unknown) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), ...(o as object) }) + '\n')
      line({ type: 'user', isSidechain: true, message: { content: 'Write and run the migration that splits invoices.total into net and tax.' } })
      line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'Writing the migration first.' }, { type: 'tool_use', id: 'mi-s1', name: 'Write', input: { file_path: `${cwd}/migrations/0042_split_invoice_total.sql`, content: 'ALTER TABLE invoices ADD COLUMN net numeric;' } }] } })
      line({ type: 'user', isSidechain: true, message: { content: [{ type: 'tool_result', tool_use_id: 'mi-s1', content: 'ok' }] } })
      line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id: 'mi-s2', name: 'Bash', input: { command: 'npm run migrate -- --dry-run', description: 'Dry-run the migration' } }] } })
      return finish(m, 'The migration agent is running in the background; I\'ll report when it\'s done.', 'claude')
    }
    case SETUP.logs:
      return finish(m, 'Staging keeps logs for 7 days; production keeps them for 30 days, then moves them to cold storage.')
    case SETUP.proposal:
      return finish(m, 'Nothing has called the three `/v1` routes since March. I\'d delete them from `src/api/routes.ts`, with their tests. Shall I go ahead?', 'me')
    case SETUP.logger: {
      say('Starting on the logger: first the call sites.')
      tool('lg-1', 'Grep', { pattern: 'logger\\.', path: 'src' })
      toolResult('lg-1', '41 matches in 17 files')
      tool('lg-2', 'Bash', { command: 'npm run build && npm test -- logger', description: 'Build and test the logger' })
      // Esc interrupts it, as it would a real turn.
      if (!(await k.release('logger', 3_600_000))) {
        toolResult('lg-2', 'interrupted', true)
        return finish(m, 'Stopped the logger refactor where it was, as you asked.', 'claude')
      }
      toolResult('lg-2', 'ok')
      return finish(m, 'The logger now writes structured fields; all 17 files are updated.')
    }
    default: {
      const t = m.text.trim()
      if (/^\/|^\s*$/.test(t)) return finish(m, 'OK.')
      // An answer to the cache question: taken up in the tag, as Claude would.
      const cache = k.topics.find(id => k.textOf.get(id) === SETUP.cache)
      if (cache && /per[- ]?user|each user|global/i.test(t)) {
        say(`<<reply ${m.topic}>>\nPer user it is: I'll key the cache by user id and start on it.\n${tag([{ id: cache, status: 'claude', title: 'Set up caching for the API' }, { id: m.topic, status: 'done', title }])}`)
        return result()
      }
      return finish(m, `Got it: “${t.length > 80 ? `${t.slice(0, 80)}…` : t}”. I'll take that into account.`)
    }
  }
}
