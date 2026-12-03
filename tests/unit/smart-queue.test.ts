import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import { Classifier, countsLine, decide, fastPath, FAST_WITHIN_MS, parseVerdict, SMART_SYSTEM, SMART_TIMEOUT_MS, smartArgs, smartPrompt } from '../../app/smart-queue.ts'
import type { Proc, Smart } from '../../app/smart-queue.ts'
import { addedNote } from '../../app/guide.ts'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

describe('fastPath: the obvious additions, told by their first words', () => {
  test('English starters, any case, followed by a space, a comma or the end', () => {
    for (const t of ['actually use tabs', 'Also add a test for it', 'and the footer too', 'plus the docs', 'I meant the other file', 'i mean the staging one', 'wait, not that one', 'Wait', 'oh and the README', 'sorry, the second table', 'instead of yup use zod', 'make it blue', 'P.S. keep the old name', 'but keep the header'])
      assert.equal(fastPath(t, 60_000), 'related', t)
  })

  test('Arabic and mixed starters', () => {
    for (const t of ['بس خليه أحمر', 'كمان أضف اختبار', 'قصدي الملف الثاني', 'أقصد staging مش production', 'وكمان الـ footer', 'نسيت: الاسم لازم يبقى نفسه', 'بدل yup استعمل zod', 'كمان، the docs please'])
      assert.equal(fastPath(t, 60_000), 'related', t)
  })

  test('a word that only starts with one does not count', () => {
    for (const t of ['Andrew asked for the report on the quarterly numbers', 'plushie prices in the shop list please', 'Alsoft is a company I want to research today', 'ps aux shows nothing running on the server'])
      assert.equal(fastPath(t, 60_000), undefined, t)
  })

  test('a very short message soon after: related; later, a question or longer: ask Haiku', () => {
    assert.equal(fastPath('in python', 5000), 'related')
    assert.equal(fastPath('بالعربي', 5000), 'related')
    assert.equal(fastPath('in python', FAST_WITHIN_MS + 1), undefined)
    assert.equal(fastPath('what time is it?', 5000), undefined)
    assert.equal(fastPath('كم الساعة؟', 5000), undefined)
    assert.equal(fastPath('write me a poem about the sea', 5000), undefined)
    assert.equal(fastPath('   ', 5000), undefined)
  })
})

describe('parseVerdict', () => {
  test('one word, any case or punctuation; anything else is unsure', () => {
    assert.equal(parseVerdict('RELATED'), 'related')
    assert.equal(parseVerdict(' related.\n'), 'related')
    assert.equal(parseVerdict('UNRELATED'), 'unrelated')
    assert.equal(parseVerdict('**Unrelated**'), 'unrelated')
    assert.equal(parseVerdict('UNSURE'), 'unsure')
    assert.equal(parseVerdict('Hmm, hard to say.'), 'unsure')
    assert.equal(parseVerdict(''), 'unsure')
  })
})

describe('decide: the rule at the end of the hold', () => {
  const s = (o: Partial<Smart> = {}): Smart => ({ started: 1000, on: 'k', ...o })
  test("Haiku's answer wins over the fast path", () => {
    assert.equal(decide(s({ haiku: 'related' }), 1500), 'related')
    assert.equal(decide(s({ haiku: 'unrelated', fast: 'related' }), 1500), 'queue')
    assert.equal(decide(s({ haiku: 'unsure', fast: 'related' }), 1500), 'queue')
  })
  test('error or timeout: queued, unless the first words told it', () => {
    assert.equal(decide(s({ haiku: 'error' }), 1500), 'queue')
    assert.equal(decide(s({ haiku: 'timeout' }), 9000), 'queue')
    assert.equal(decide(s({ haiku: 'timeout', fast: 'related' }), 9000), 'queue')
  })
  test('no answer yet: the fast path decides, else it waits until the time-out, then queues', () => {
    assert.equal(decide(s({ fast: 'related' }), 1100), 'related')
    assert.equal(decide(s(), 1000 + SMART_TIMEOUT_MS - 1), 'wait')
    assert.equal(decide(s(), 1000 + SMART_TIMEOUT_MS), 'queue')
    assert.equal(decide(s(), 1200, 100), 'queue')
    assert.equal(decide(undefined, 0), 'queue')
  })
})

describe('what Haiku is given', () => {
  test('exactly the message(s) Claude is on and the new one, and what Claude is doing', () => {
    assert.equal(smartPrompt(['Refactor the login form'], 'use zod, not yup'), '<A>\nRefactor the login form\n</A>\n<B>\nuse zod, not yup\n</B>')
    assert.equal(smartPrompt(['first', ' second '], ' قصدي الثاني ', 'Bash · npm test'), '<A>\nfirst\n---\nsecond\n</A>\n<doing>Bash · npm test</doing>\n<B>\nقصدي الثاني\n</B>')
  })
  test('long messages are cut, so the prompt stays tiny', () => {
    const p = smartPrompt(['a'.repeat(5000)], 'b'.repeat(5000), 'c'.repeat(500))
    assert.ok(p.length < 2300, `${p.length}`)
    assert.match(p, /a…\n<\/A>/)
    assert.match(p, /b…\n<\/B>/)
  })
  test('its Claude Code: Haiku, no tools, MCP, hooks, session file or commands, its own short system prompt', () => {
    const a = smartArgs()
    const flag = (n: string) => a[a.indexOf(n) + 1]
    assert.equal(flag('--model'), 'haiku')
    assert.equal(flag('--tools'), '')
    assert.equal(flag('--input-format'), 'stream-json')
    assert.equal(flag('--settings'), '{"disableAllHooks":true}')
    assert.equal(flag('--system-prompt'), SMART_SYSTEM)
    for (const f of ['-p', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands', '--safe-mode']) assert.ok(a.includes(f), f)
    assert.ok(!smartArgs(false).includes('--safe-mode'))
    assert.ok(SMART_SYSTEM.length < 800)
    assert.match(SMART_SYSTEM, /Arabic/)
  })
  test('the note Claude gets with an added message', () => {
    assert.equal(addedNote('T1', 'fix the header', { topicId: 'T2' }), 'The user sent this while you were working on T1 ("fix the header"), as an addition to it: a correction, more detail or a constraint for that work. Take it into that work now (same_as T1 in your tag); reply to T2 in a part of its own only if it asks something the work doesn\'t answer.')
  })
})

/** A stand-in Claude Code: what it was started with, what it got, and a way to answer or exit. */
function fakeProc() {
  const procs: { args: string[]; cwd: string; env: NodeJS.ProcessEnv; got: any[]; answer: (r: unknown) => void; exit: (code?: number, stderr?: string) => void; ended: boolean; killed: boolean; raw: (s: string) => void }[] = []
  const spawn = (args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }): Proc => {
    const ev = new EventEmitter()
    const out = new EventEmitter()
    const err = new EventEmitter()
    const rec = {
      args, cwd: opts.cwd, env: opts.env, got: [] as any[], ended: false, killed: false,
      answer: (r: unknown) => out.emit('data', JSON.stringify(typeof r === 'string' ? { type: 'result', result: r, is_error: false } : r) + '\n'),
      raw: (s: string) => out.emit('data', s),
      exit: (code = 0, stderr = '') => {
        if (stderr) err.emit('data', Buffer.from(stderr))
        ev.emit('exit', code)
      },
    }
    procs.push(rec)
    return {
      pid: 4242,
      stdin: { writable: true, write: (s: string) => rec.got.push(JSON.parse(s)), end: () => void (rec.ended = true), on: () => {} },
      stdout: { setEncoding: () => {}, on: (_e: 'data', f: (c: string) => void) => void out.on('data', f) },
      stderr: { on: (_e: 'data', f: (c: Buffer | string) => void) => void err.on('data', f) },
      on: (e: 'exit' | 'error', f: (code: number | null) => void) => void ev.on(e, f),
      kill: () => void (rec.killed = true),
    }
  }
  return { procs, spawn }
}

describe('Classifier: one warm Claude Code on Haiku', () => {
  test('started lazily, in the temp folder, and asked with the prompt only', async () => {
    const f = fakeProc()
    const c = new Classifier({ spawn: f.spawn, env: () => ({ HOME: '/h' }) })
    assert.equal(f.procs.length, 0)
    assert.equal(c.isRunning, false)
    const p = c.classify(['fix the header'], 'and the footer', 'Edit · header.ts')
    assert.equal(f.procs.length, 1)
    assert.equal(f.procs[0]!.cwd, tmpdir())
    assert.equal(f.procs[0]!.env.CLAUDE_CODE_ENTRYPOINT, 'sdk-ts')
    assert.deepEqual(f.procs[0]!.got[0].message.content, [{ type: 'text', text: smartPrompt(['fix the header'], 'and the footer', 'Edit · header.ts') }])
    f.procs[0]!.raw('not json\n')
    f.procs[0]!.answer({ type: 'system', subtype: 'init' })
    f.procs[0]!.answer('RELATED')
    assert.equal(await p, 'related')
    assert.equal(c.pid, 4242)
    assert.ok(c.coldMs != null)
    // Warm: the next one goes to the same process.
    const q = c.classify(['fix the header'], 'what is the weather')
    f.procs[0]!.answer('UNRELATED')
    assert.equal(await q, 'unrelated')
    assert.equal(f.procs.length, 1)
    assert.deepEqual({ ...c.counts }, { classified: 2, related: 1, unrelated: 1, unsure: 0, timeouts: 0, errors: 0, fast: 0, tab: 0 })
    c.stop()
    assert.equal(f.procs[0]!.ended, true)
    assert.equal(c.isRunning, false)
  })

  test('a time-out answers at once; its late answer is dropped, and the next gets its own', async () => {
    const f = fakeProc()
    const c = new Classifier({ spawn: f.spawn, env: () => ({}) })
    const slow = c.classify(['a'], 'b', '', 30)
    assert.equal(await slow, 'timeout')
    const next = c.classify(['a'], 'c', '', 1000)
    f.procs[0]!.answer('RELATED') // the late answer to the first
    f.procs[0]!.answer('UNRELATED')
    assert.equal(await next, 'unrelated')
    assert.equal(c.counts.timeouts, 1)
    c.stop()
  })

  test('an error result, a broken answer, or Claude Code exiting: error', async () => {
    const f = fakeProc()
    const c = new Classifier({ spawn: f.spawn, env: () => ({}) })
    const a = c.classify(['a'], 'b')
    f.procs[0]!.answer({ type: 'result', is_error: true, result: 'Not logged in' })
    assert.equal(await a, 'error')
    const b = c.classify(['a'], 'b')
    f.procs[0]!.answer({ type: 'result', is_error: false })
    assert.equal(await b, 'error')
    const d = c.classify(['a'], 'b')
    f.procs[0]!.exit(1)
    assert.equal(await d, 'error')
    assert.equal(c.isRunning, false)
    // The next one starts it again.
    const e = c.classify(['a'], 'b')
    assert.equal(f.procs.length, 2)
    f.procs[1]!.answer('Hmm')
    assert.equal(await e, 'unsure')
    assert.equal(c.counts.errors, 3)
    c.stop()
  })

  test('a Claude Code that can\'t start, or too old for --safe-mode', async () => {
    const broken = new Classifier({ spawn: () => { throw new Error('ENOENT') }, env: () => ({}) })
    assert.equal(await broken.classify(['a'], 'b'), 'error')
    // No claude on PATH: spawn's error event, after it returned.
    const missing = new Classifier({ env: () => ({ PATH: '/nonexistent' }) })
    assert.equal(await missing.classify(['a'], 'b', '', 5000), 'error')
    assert.equal(missing.isRunning, false)
    const f = fakeProc()
    const c = new Classifier({ spawn: f.spawn, env: () => ({}) })
    const a = c.classify(['a'], 'b')
    f.procs[0]!.exit(1, "error: unknown option '--safe-mode'\n")
    assert.equal(await a, 'error')
    const b = c.classify(['a'], 'b')
    assert.ok(f.procs[0]!.args.includes('--safe-mode'))
    assert.ok(!f.procs[1]!.args.includes('--safe-mode'))
    f.procs[1]!.answer('RELATED')
    assert.equal(await b, 'related')
    c.stop()
  })

  test('another account (CLAUDE_CONFIG_DIR): a Claude Code of that account', async () => {
    const f = fakeProc()
    let dir: string | undefined = '/h/.claude-accounts/work'
    const c = new Classifier({ spawn: f.spawn, env: () => (dir ? { CLAUDE_CONFIG_DIR: dir } : {}) })
    c.warm()
    assert.equal(f.procs[0]!.env.CLAUDE_CONFIG_DIR, '/h/.claude-accounts/work')
    dir = undefined
    const a = c.classify(['a'], 'b')
    assert.equal(f.procs.length, 2)
    assert.equal(f.procs[0]!.ended, true)
    assert.equal(f.procs[1]!.env.CLAUDE_CONFIG_DIR, undefined)
    f.procs[0]!.answer('RELATED') // the old one's words are not this one's
    f.procs[1]!.answer('UNRELATED')
    assert.equal(await a, 'unrelated')
    c.warm()
    assert.equal(f.procs.length, 2)
    c.stop()
  })

  test('afresh after enough classifications; stopped when idle', async () => {
    const f = fakeProc()
    const c = new Classifier({ spawn: f.spawn, env: () => ({}), maxTurns: 2, idleMs: 40 })
    for (let i = 0; i < 2; i++) {
      const p = c.classify(['a'], `b${i}`)
      f.procs[0]!.answer('UNRELATED')
      await p
    }
    const p = c.classify(['a'], 'b2')
    assert.equal(f.procs.length, 2)
    f.procs[1]!.answer('RELATED')
    assert.equal(await p, 'related')
    await sleep(80)
    assert.equal(c.isRunning, false)
    assert.equal(f.procs[1]!.ended, true)
  })

  test('stopped while asked: what was asked ends as an error', async () => {
    const f = fakeProc()
    const c = new Classifier({ spawn: f.spawn, env: () => ({}) })
    const p = c.classify(['a'], 'b')
    c.stop()
    assert.equal(await p, 'error')
    c.stop()
    // An exit after a stop changes nothing.
    f.procs[0]!.exit(0)
    assert.equal(c.isRunning, false)
  })
})

describe('countsLine', () => {
  test('the session\'s counts in words, never any text', () => {
    assert.equal(countsLine({ classified: 0, related: 0, unrelated: 0, unsure: 0, timeouts: 0, errors: 0, fast: 0, tab: 0 }), 'nothing checked yet this session')
    assert.equal(countsLine({ classified: 0, related: 0, unrelated: 0, unsure: 0, timeouts: 0, errors: 0, fast: 2, tab: 0 }), '2 told by their first words this session')
    assert.equal(countsLine({ classified: 4, related: 2, unrelated: 1, unsure: 1, timeouts: 1, errors: 1, fast: 3, tab: 2 }), '6 asked of Haiku: 2 related, 1 not, 1 unsure, 1 too slow, 1 failed; 3 told by their first words; 2 moved by you this session')
    assert.equal(countsLine({ classified: 1, related: 1, unrelated: 0, unsure: 0, timeouts: 0, errors: 0, fast: 0, tab: 0 }), '1 asked of Haiku: 1 related, 0 not this session')
  })
})
