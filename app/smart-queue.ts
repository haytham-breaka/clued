// The smart queue: a message sent while Claude works on one of yours waits in clued for Claude's turn
// to end (the queue, main.ts), unless it belongs to the work Claude is on now: a correction, more
// detail, a constraint, "also do X". Those go into the running turn at once. A few obvious ones are
// told by their first words (fastPath); the rest are asked of Haiku, through Claude Code itself (your
// own sign-in: no API key needed), in a Claude Code of its own kept warm for the session: no tools, no
// MCP, no hooks, no plugins or CLAUDE.md (--safe-mode), no session file, a few lines of system prompt,
// and a one-word answer. It is given only the new message and the text of the message(s) Claude is on
// (and what Claude is doing, in a few words): nothing else of the chat. Every answer counts toward
// your Claude usage, so the prompt is kept tiny. Nothing of the text is logged, only counts.

import { spawn as spawnProcess } from 'node:child_process'
import { tmpdir } from 'node:os'

/** Haiku's answer: the new message belongs to the work Claude is on, is a request of its own, or it can't tell. */
export type Verdict = 'related' | 'unrelated' | 'unsure'
/** A classification's end: Haiku's answer, or none (it failed, or took longer than the time given). */
export type Outcome = Verdict | 'error' | 'timeout'

/** How long a classification may take before the message is queued as it would be without one. */
export const SMART_TIMEOUT_MS = 3000
/** The warm Claude Code stops after this long with nothing to classify (it holds ~200 MB). */
export const SMART_IDLE_MS = 5 * 60_000
/** Its conversation starts afresh after this many classifications, so each stays a few hundred tokens. */
export const SMART_MAX_TURNS = 25
/** A short message sent this soon after the one Claude is on is taken as an addition to it. */
export const FAST_WITHIN_MS = 20_000

/** What Haiku is told, once per process (the system prompt in place of Claude Code's own). */
export const SMART_SYSTEM = [
  'You sort chat messages. The user sent message A to an AI assistant, which is working on it now; while it works,',
  'they send message B. Answer RELATED if B is for A: it corrects, adds to, clarifies, narrows or constrains A, or',
  'asks for more of the same work ("also do X", "I meant…", "use Y instead", "and skip Z"). Answer UNRELATED if B',
  'is a new request or question that stands on its own. Answer UNSURE if you cannot tell. The messages may be in',
  'any language, Arabic or mixed included. Each request is on its own: earlier ones do not matter. Reply with',
  'exactly one word: RELATED, UNRELATED or UNSURE.',
].join(' ')

/** At most this much of each message goes to Haiku: the start of a long one says what it is about. */
const MAX_ON = 1200
const MAX_NEW = 800

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)

/**
 * The one message Haiku gets for a classification: the message(s) Claude is on now (A, oldest
 * first), what Claude is doing (if known), and the new message (B). Nothing else.
 */
export function smartPrompt(on: readonly string[], text: string, doing = ''): string {
  const a = on.map(t => cut(t.trim(), MAX_ON)).join('\n---\n')
  return `<A>\n${a}\n</A>\n${doing ? `<doing>${cut(doing, 100)}</doing>\n` : ''}<B>\n${cut(text.trim(), MAX_NEW)}\n</B>`
}

/** Haiku's words as a verdict: anything but a clear RELATED or UNRELATED is unsure. */
export function parseVerdict(words: string): Verdict {
  const w = words.trim().toUpperCase()
  if (/^\W*UNRELATED\b/.test(w)) return 'unrelated'
  if (/^\W*RELATED\b/.test(w)) return 'related'
  return 'unsure'
}

/**
 * First words that say a message goes on from the one before (English and Arabic): "actually…",
 * "also…", "I meant…", "wait", "and…", "plus…", "بس…", "كمان…", "قصدي…". Followed by a space,
 * a comma or the end, so "Andrew" or "plush" don't count.
 */
const STARTERS = [
  'actually', 'also', 'and', 'plus', 'i meant', 'i mean', 'wait', 'oh and', 'oh also', 'sorry', 'correction', 'instead',
  'oops', 'typo', 'rather', 'one more thing', 'p\\.s\\.?', 'btw also', 'make it', 'but',
  'بس', 'كمان', 'وكمان', 'قصدي', 'أقصد', 'اقصد', 'يعني', 'أيضا', 'أيضاً', 'ايضا', 'نسيت', 'تصحيح', 'بدل', 'بدلا', 'بدلاً', 'عفوا', 'عفواً', 'وكذلك',
]
const STARTS = new RegExp(`^\\s*(?:${STARTERS.join('|')})(?=$|[\\s,.:;!،؛-])`, 'iu')

/**
 * The obvious cases, told without Haiku: a message that starts as an addition does ("actually…",
 * "كمان…"), and so does a very short one (a few words, not a question) sent within FAST_WITHIN_MS of
 * the message Claude is on. Undefined: ask Haiku.
 */
export function fastPath(text: string, sinceOn: number): 'related' | undefined {
  const t = text.trim()
  if (!t) return undefined
  if (STARTS.test(t)) return 'related'
  const words = t.split(/\s+/).length
  if (sinceOn >= 0 && sinceOn <= FAST_WITHIN_MS && words <= 4 && t.length <= 32 && !/[?؟]\s*$/.test(t)) return 'related'
  return undefined
}

/** What a held message knows of its classification so far. */
export type Smart = {
  /** When it was asked (Enter). */
  started: number
  /** The message (turn key) it was asked about: the one Claude is on, the newest if several. */
  on: string
  fast?: 'related'
  haiku?: Outcome
}

/**
 * The decision rule, at the end of the hold (and after, while it waits): RELATED from Haiku sends it
 * into the running turn; any other answer of Haiku's queues it. With no answer yet, the fast path's
 * RELATED sends it; otherwise it waits for Haiku until `timeoutMs` after it was asked, then queues.
 */
export function decide(s: Smart | undefined, now: number, timeoutMs = SMART_TIMEOUT_MS): 'related' | 'queue' | 'wait' {
  if (!s) return 'queue'
  if (s.haiku === 'related') return 'related'
  if (s.haiku) return 'queue'
  if (s.fast === 'related') return 'related'
  return now - s.started >= timeoutMs ? 'queue' : 'wait'
}

/** How the classifier did this session: shown by /queue smart and logged (counts only, never text). */
export type SmartCounts = { classified: number; related: number; unrelated: number; unsure: number; timeouts: number; errors: number; fast: number; tab: number }

/** The process a classifier runs: what it needs of a child process (tests give their own). */
export type Proc = {
  pid?: number
  stdin: { write: (s: string) => unknown; end: () => unknown; writable: boolean; on: (ev: 'error', f: () => void) => unknown }
  stdout: { setEncoding: (e: 'utf8') => unknown; on: (ev: 'data', f: (chunk: string) => void) => unknown }
  stderr: { on: (ev: 'data', f: (chunk: Buffer | string) => void) => unknown }
  on: (ev: 'exit' | 'error', f: (code: number | null) => void) => unknown
  kill: (sig?: NodeJS.Signals) => unknown
}
export type SpawnProc = (args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) => Proc

/**
 * The classifier's Claude Code arguments: headless, stream-json both ways (one process answers many),
 * Haiku, no tools, no MCP, no hooks, no session file, no skills or commands, and our own system prompt.
 * `safe`: --safe-mode as well (no CLAUDE.md, plugins, skills or output styles); off for a Claude Code
 * too old to know it.
 */
export function smartArgs(safe = true): string[] {
  return [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--model', 'haiku',
    '--no-session-persistence',
    '--tools', '',
    '--strict-mcp-config',
    '--settings', '{"disableAllHooks":true}',
    '--disable-slash-commands',
    ...(safe ? ['--safe-mode'] : []),
    '--system-prompt', SMART_SYSTEM,
  ]
}

type Ask = { done: (o: Outcome) => void; isOver: boolean }

/**
 * One warm Claude Code on Haiku for a session: started on the first classification (or warm()),
 * stopped after SMART_IDLE_MS with nothing to do, started afresh after SMART_MAX_TURNS, and again when
 * the session's account (CLAUDE_CONFIG_DIR) changes. Answers come in the order asked.
 */
export class Classifier {
  counts: SmartCounts = { classified: 0, related: 0, unrelated: 0, unsure: 0, timeouts: 0, errors: 0, fast: 0, tab: 0 }
  private proc: Proc | undefined
  private buf = ''
  private stderr = ''
  private asks: Ask[] = []
  private turns = 0
  private configDir: string | undefined
  private idle: ReturnType<typeof setTimeout> | undefined
  private safe = true
  /** Spawned, and when: for the stats. */
  startedAt = 0
  /** How long the first answer of this process took from its start (its cold start), once known. */
  coldMs: number | undefined
  private spawnProc: SpawnProc
  private env: () => NodeJS.ProcessEnv
  private idleMs: number
  private maxTurns: number
  constructor(opts: { spawn?: SpawnProc; env?: () => NodeJS.ProcessEnv; idleMs?: number; maxTurns?: number } = {}) {
    this.spawnProc = opts.spawn ?? ((args, o) => spawnProcess('claude', args, { cwd: o.cwd, env: o.env, stdio: ['pipe', 'pipe', 'pipe'] }) as unknown as Proc)
    this.env = opts.env ?? (() => process.env)
    this.idleMs = opts.idleMs ?? SMART_IDLE_MS
    this.maxTurns = opts.maxTurns ?? SMART_MAX_TURNS
  }

  /** Whether its Claude Code is running now. */
  get isRunning(): boolean {
    return !!this.proc
  }

  get pid(): number | undefined {
    return this.proc?.pid
  }

  /** Starts its Claude Code if it isn't running (as you start typing while Claude works: the first answer comes sooner). */
  warm() {
    this.ensure()
    this.touch()
  }

  /**
   * Asks Haiku whether `text` belongs to the work on `on`. Never throws, never waits past `timeoutMs`:
   * 'timeout' then (its answer, if it comes later, is dropped), 'error' if Claude Code failed.
   */
  classify(on: readonly string[], text: string, doing = '', timeoutMs = SMART_TIMEOUT_MS): Promise<Outcome> {
    return new Promise(resolve => {
      const ask: Ask = { isOver: false, done: o => {
        if (ask.isOver) return
        ask.isOver = true
        clearTimeout(timer)
        this.count(o)
        resolve(o)
      } }
      const timer = setTimeout(() => ask.done('timeout'), timeoutMs)
      timer.unref?.()
      const p = this.ensure()
      if (!p || !p.stdin.writable) return ask.done('error')
      this.asks.push(ask)
      this.turns++
      this.touch()
      p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: smartPrompt(on, text, doing) }] }, parent_tool_use_id: null, session_id: '' }) + '\n')
    })
  }

  private count(o: Outcome) {
    const c = this.counts
    if (o === 'timeout') c.timeouts++
    else if (o === 'error') c.errors++
    else {
      c.classified++
      c[o]++
    }
  }

  /** Stops its Claude Code (idle, /queue smart off, the app quitting): what was asked ends as an error. */
  stop() {
    clearTimeout(this.idle)
    this.idle = undefined
    const p = this.proc
    this.proc = undefined
    this.fail()
    if (!p) return
    try {
      p.stdin.end()
    } catch {}
    const kill = setTimeout(() => p.kill('SIGTERM'), 1000)
    kill.unref?.()
  }

  private fail() {
    for (const a of this.asks.splice(0)) a.done('error')
  }

  private touch() {
    clearTimeout(this.idle)
    this.idle = setTimeout(() => this.stop(), this.idleMs)
    this.idle.unref?.()
  }

  /** The running process, started (again) when there is none, its account changed, or it has answered enough. */
  private ensure(): Proc | undefined {
    const env = this.env()
    if (this.proc && (env.CLAUDE_CONFIG_DIR !== this.configDir || (this.turns >= this.maxTurns && !this.asks.length))) this.stop()
    if (this.proc) return this.proc
    this.buf = ''
    this.stderr = ''
    this.turns = 0
    this.coldMs = undefined
    this.configDir = env.CLAUDE_CONFIG_DIR
    this.startedAt = Date.now()
    let p: Proc
    try {
      // In the temp folder: no project's CLAUDE.md or settings come along.
      p = this.spawnProc(smartArgs(this.safe), { cwd: tmpdir(), env: { ...env, CLAUDE_CODE_ENTRYPOINT: env.CLAUDE_CODE_ENTRYPOINT ?? 'sdk-ts' } })
    } catch {
      return undefined
    }
    this.proc = p
    p.stdout.setEncoding('utf8')
    p.stdin.on('error', () => {})
    p.stdout.on('data', chunk => this.read(p, chunk))
    p.stderr.on('data', chunk => {
      this.stderr = (this.stderr + chunk.toString()).slice(-2000)
    })
    const gone = () => {
      if (this.proc !== p) return
      this.proc = undefined
      // A Claude Code too old for --safe-mode: the next one goes without it.
      if (this.safe && /unknown option.*safe-mode/i.test(this.stderr)) this.safe = false
      this.fail()
    }
    p.on('exit', gone)
    // It couldn't start (no claude on PATH): as if it had exited.
    p.on('error', gone)
    return p
  }

  private read(p: Proc, chunk: string) {
    if (this.proc !== p) return
    this.buf += chunk
    let nl: number
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl)
      this.buf = this.buf.slice(nl + 1)
      let e: { type?: string; result?: unknown; is_error?: boolean }
      try {
        e = JSON.parse(line)
      } catch {
        continue
      }
      if (e.type !== 'result') continue
      if (this.coldMs == null) this.coldMs = Date.now() - this.startedAt
      const ask = this.asks.shift()
      ask?.done(e.is_error || typeof e.result !== 'string' ? 'error' : parseVerdict(e.result))
    }
  }
}

/** The counts in words, for /queue smart. */
export function countsLine(c: SmartCounts): string {
  const asked = c.classified + c.timeouts + c.errors
  if (!asked && !c.fast && !c.tab) return 'nothing checked yet this session'
  const parts = [
    ...(asked ? [`${asked} asked of Haiku: ${c.related} related, ${c.unrelated} not${c.unsure ? `, ${c.unsure} unsure` : ''}${c.timeouts ? `, ${c.timeouts} too slow` : ''}${c.errors ? `, ${c.errors} failed` : ''}`] : []),
    ...(c.fast ? [`${c.fast} told by their first words`] : []),
    ...(c.tab ? [`${c.tab} moved by you`] : []),
  ]
  return `${parts.join('; ')} this session`
}
