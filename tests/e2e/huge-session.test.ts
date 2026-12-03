// A huge session, a few hundred megabytes of it, written at test time in the temp HOME: opening it
// with --resume or -c takes bounded time and memory, the top line says how much came before, and
// "↑ load earlier" brings in the rest, a part at a time, up to the very first message. What the app
// kept for a message in a part not loaded yet (a reaction, a saved message) attaches once it loads.
// The giant outputs and images in it show their start and how much was left out.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { keyOf } from '../../hooks/model.ts'
import { withApp, WAIT_MS } from './harness.ts'
import type { App } from './harness.ts'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const at = (i: number) => new Date(Date.parse('2026-01-01T10:00:00Z') + i * 1000).toISOString()
const projectDir = (home: string, work: string) => join(home, '.claude', 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))

/** The first message of every huge session here: the one "↑ load earlier" has to get back to. */
const FIRST = 'the very first question'

/**
 * Writes a session file of `turns` turns, streamed, each with a Bash output of `outBytes` (kept twice
 * on its line, in the tool result and in toolUseResult, as Claude Code writes it). Turn 1's message is
 * FIRST; `giant` puts, in the last turn, a 30 MB output and a 20 MB screenshot: lines far past
 * what the app keeps whole. Returns the file's size, and how many bytes the giant lines take.
 */
function writeHuge(home: string, work: string, id: string, turns: number, outBytes: number, giant = false): { size: number; giantBytes: number } {
  const dir = projectDir(home, work)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${id}.jsonl`)
  const fd = openSync(file, 'w')
  const unit = 'compiling module and linking objects\n'
  const out = unit.repeat(Math.ceil(outBytes / unit.length)).slice(0, outBytes)
  let giantBytes = 0
  const put = (o: unknown, isGiant = false) => {
    const n = writeSync(fd, JSON.stringify(o) + '\n')
    if (isGiant) giantBytes += n
  }
  for (let i = 1; i <= turns; i++) {
    const t = at(i)
    put({ type: 'user', timestamp: t, message: { role: 'user', content: i === 1 ? FIRST : `question ${i}` } })
    put({ type: 'assistant', timestamp: t, message: { role: 'assistant', content: [{ type: 'tool_use', id: `b${i}`, name: 'Bash', input: { command: `make part${i}`, description: `Build part ${i}` } }] } })
    const big = giant && i === turns
    const body = big ? 'giant build log line\n'.repeat(1_500_000) : out
    put({ type: 'user', timestamp: t, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `b${i}`, content: body }] }, toolUseResult: { stdout: body, stderr: '' } }, big)
    if (big) {
      put({ type: 'assistant', timestamp: t, message: { role: 'assistant', content: [{ type: 'tool_use', id: `s${i}`, name: 'Read', input: { file_path: '/tmp/shot.png' } }] } })
      put({ type: 'user', timestamp: t, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `s${i}`, content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: Buffer.alloc(15_000_000, 7).toString('base64') } }] }] } }, true)
    }
    put({ type: 'assistant', timestamp: t, message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: i === 1 ? 'answer to the very first' : `answer ${i}` }], usage: { input_tokens: 3 } } })
  }
  closeSync(fd)
  return { size: statSync(file).size, giantBytes }
}

/**
 * The app's peak memory (resident set, MB): VmHWM where there is /proc; else (macOS) the largest RSS
 * `ps` saw while `watch` sampled it.
 */
function peakMb(app: App, seen: number[]): number {
  if (existsSync(`/proc/${app.pid}/status`)) {
    const kb = Number(/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${app.pid}/status`, 'utf8'))?.[1] ?? 0)
    return kb / 1024
  }
  return Math.max(0, ...seen)
}
/** Samples the app's RSS every 100 ms (for macOS, which has no VmHWM); stop() ends it. */
function watch(app: App) {
  const seen: number[] = []
  const timer = setInterval(() => {
    try {
      seen.push(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(app.pid)], { encoding: 'utf8' }).trim()) / 1024)
    } catch {}
  }, 100)
  return { seen, stop: () => clearInterval(timer) }
}

/** "⋯ earlier messages not loaded (196 MB)": the size it says, in MB; undefined when the line isn't there. */
const earlierMb = (s: string) => {
  const m = /earlier messages not loaded \((\d+(?:\.\d)?) (MB|KB|GB)\)/.exec(s)
  return m ? Number(m[1]) * (m[2] === 'GB' ? 1000 : m[2] === 'KB' ? 0.001 : 1) : undefined
}

/** Pages the chat up to its top (the earlier line, or the first message), at most `pages` pages. */
async function toTop(app: App, want: (s: string) => boolean, pages = 400) {
  for (let i = 0; i < pages; i++) {
    const s = app.screen()
    if (want(s)) return s
    app.keys('PageUp')
    if (i % 4 === 3) await app.settle(150)
  }
  return app.waitFor(want, 2000)
}

/**
 * Bounds. The file is ~350 MB (290 turns of 0.9 MB, and ~80 MB of giant lines); the app loads the
 * last 64 MB of it at first. Measured on a laptop: opening takes ~2.6 s with a peak RSS of ~185 MB;
 * with every part loaded (four clicks) the peak is ~515 MB. So 400 MB is about twice what opening
 * takes, and below what reading the whole file at once would: that is what it catches. The time
 * bound is twice the e2e wait (30 s here, 60 s on CI), for a slow shared machine.
 */
const OPEN_MS = Number(process.env.E2E_WAIT_MS ?? 15_000) * 2
const OPEN_PEAK_MB = 400

describe('a huge session', () => {
  test('--resume: opens on its last part in bounded time and memory; ↑ load earlier, part by part, up to the first message; what the app kept for an early message attaches', () => {
    let size = 0
    let giant = 0
    const t0 = Date.now()
    return withApp({
      args: ['--resume', 'huge'], height: 60, ready: false,
      setup: ({ home, work }) => {
        ;({ size, giantBytes: giant } = writeHuge(home, work, 'huge', 290, 450_000, true))
        // What the app kept for the session: your 👍 on the reply to message 2, in the part not loaded at first.
        mkdirSync(join(home, '.clued', 'sessions'), { recursive: true })
        const key = keyOf('question 2')
        writeFileSync(join(home, '.clued', 'sessions', 'huge.json'), JSON.stringify({
          board: { topics: [], threads: [], answers: [], nextTopic: 1, turnTopics: [], replies: {} },
          reactions: { [`claude:${key}`]: [{ emoji: '👍', by: 'me' }] },
          links: {},
        }))
      },
    }, async app => {
      const mem = watch(app)
      try {
        let s = await app.waitFor('answer 290', OPEN_MS)
        const openMs = Date.now() - t0
        const openPeak = peakMb(app, mem.seen)
        const before = earlierMb(await toTop(app, x => earlierMb(x) != null))
        console.log(`# huge session: ${(size / 1e6).toFixed(0)} MB; opened in ${openMs} ms, peak RSS ${openPeak.toFixed(0)} MB; ${before} MB said to come before`)
        assert.ok(size > 250e6, `the session is ${size} bytes`)
        assert.ok(openMs < OPEN_MS, `opening took ${openMs} ms`)
        assert.ok(openPeak < OPEN_PEAK_MB, `peak RSS on opening: ${openPeak.toFixed(0)} MB`)
        // The file less its last 64 MB, where the giant lines count only as what is kept of them.
        const expected = (size - 64e6 - giant) / 1e6
        assert.ok(Math.abs(before! - expected) < 5, `${before} MB said to come before; expected about ${expected.toFixed(0)} (${(size / 1e6).toFixed(0)} MB, ${(giant / 1e6).toFixed(0)} MB of it giant lines)`)
        // Each ↑ load earlier loads about as much again before it, less each time, until the line goes.
        const said = [before!]
        for (let i = 0; i < 10; i++) {
          await app.click('↑ load earlier')
          s = await toTop(app, x => (earlierMb(x) != null && earlierMb(x)! < said.at(-1)!) || x.includes(FIRST))
          const now = earlierMb(s)
          if (now == null) break
          said.push(now)
        }
        console.log(`# huge session: earlier part said ${said.join(' → ')} MB; ${said.length} loads to the start; peak RSS ${peakMb(app, mem.seen).toFixed(0)} MB`)
        assert.ok(said.length >= 3 && said.length <= 5, `loads: ${said.join(' → ')}`)
        for (let i = 1; i < said.length; i++) assert.ok(said[i - 1]! - said[i]! > 40 && said[i - 1]! - said[i]! < 90, `each load is about 64 MB: ${said.join(' → ')}`)
        s = await toTop(app, x => x.includes(FIRST) && x.includes('answer to the very first'))
        assert.ok(!s.includes('earlier messages not loaded'), s)
        // Your 👍 on the reply to message 2, kept before it was loaded, is on it.
        s = await toTop(app, x => x.includes('answer 2 '))
        await app.waitFor(/─ 👍 ─╯/)
        // All of it loaded, the app still answers: a new message, and its reply at the bottom.
        app.keys('End')
        await app.send('one more after the huge session')
        await app.waitFor('Echo: one more after the huge session')
        assert.ok((await app.waitLog(e => Array.isArray(e.args))).args.includes('huge'))
      } finally {
        mem.stop()
      }
    })
  })

  test('-c opens it as the latest session; CLUED_HISTORY_MB sets how much loads at first', async () => {
    let size = 0
    // 8 MB at first: the earlier line says the rest.
    await withApp({ args: ['-c'], env: { CLUED_HISTORY_MB: '8' }, height: 60, ready: false, setup: ({ home, work }) => ({ size } = writeHuge(home, work, 'mid', 66, 450_000)) }, async app => {
      await app.waitFor('answer 66')
      const before = earlierMb(await toTop(app, x => earlierMb(x) != null))!
      assert.ok(Math.abs(before - (size - 8e6) / 1e6) < 2, `${before} MB before, of ${(size / 1e6).toFixed(1)}`)
      const start = await app.waitLog(e => Array.isArray(e.args))
      assert.ok(start.args.includes('mid'), JSON.stringify(start.args))
    })
    // More than the file: all of it at once, no earlier line, the first message there.
    await withApp({ args: ['-c'], env: { CLUED_HISTORY_MB: '100' }, height: 60, ready: false, setup: ({ home, work }) => void writeHuge(home, work, 'mid', 66, 450_000) }, async app => {
      await app.waitFor('answer 66')
      const s = await toTop(app, x => x.includes(FIRST) || earlierMb(x) != null)
      assert.ok(s.includes(FIRST) && earlierMb(s) == null, s)
    })
  })

  test('a 33 MB output shows its start, and at its end how much was left out; a 20 MB screenshot is shown as a link and leaves the session usable', () =>
    withApp({ args: ['--resume', 'giant'], height: 50, ready: false, setup: ({ home, work }) => void writeHuge(home, work, 'giant', 3, 1000, true) }, async app => {
      await app.waitFor('answer 3')
      await app.send('/work all')
      // The giant output is the last turn's: its start, and the link to the rest, are on screen.
      let s = await app.waitFor(/… \d+ more lines, show all/)
      assert.match(s, /giant build log line/)
      assert.match(s, /◔ Read \/tmp\/shot\.png/)
      // The screenshot's line was too long to keep: read again whole, the image is kept as a file, and
      // its step says what it is and opens it.
      s = await app.waitFor(/\[image: shot\.png\] PNG, 15\.0 MB/)
      const kept = join(app.home, '.clued', 'cache', 'tool-images')
      assert.deepEqual(readdirSync(kept).map(f => statSync(join(kept, f)).size), [15_000_000])
      await app.click('show all')
      // The chat stays at its bottom: the output's end, right above the screenshot's step.
      s = await app.waitFor('MB not loaded]')
      assert.match(s, /giant build log li… \[3\d\.\d MB not loaded\]/)
      await app.send('and now?')
      await app.waitFor('Echo: and now?')
    }))
})

