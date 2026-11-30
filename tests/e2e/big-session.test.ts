// A very big session (a long one with huge tool outputs and screenshots, as Claude Code makes them)
// opens on its last part with the earlier part a click away; and leaving the app, even when it
// can't start, gives the terminal back with none of its answers left for the shell.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { withApp, writeSession } from './harness.ts'

const at = (i: number) => new Date(Date.parse('2026-01-01T10:00:00Z') + i * 60_000).toISOString()
/** Claude Code's lines for one turn: your message, a Bash call whose output is `out`, Claude's answer. */
function turn(i: number, out: string) {
  return [
    { type: 'user', timestamp: at(i), message: { role: 'user', content: `question ${i}` } },
    { type: 'assistant', timestamp: at(i), message: { role: 'assistant', content: [{ type: 'tool_use', id: `b${i}`, name: 'Bash', input: { command: `make part${i}` } }] } },
    { type: 'user', timestamp: at(i), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `b${i}`, content: out }] }, toolUseResult: { stdout: out, stderr: '' } },
    { type: 'assistant', timestamp: at(i), message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: `answer ${i}` }], usage: { input_tokens: 3 } } },
  ]
}

describe('a very big session', () => {
  test('opens on its last part, giant outputs cut, with the earlier part a click away', () => {
    // 3 MB outputs (each twice on its line, as Claude Code writes them) and a screenshot: lines past
    // what the app keeps whole. With 0.05 MB to load at first, the chat opens on the last turns.
    const giant = 'build log line\n'.repeat(200_000)
    const png = Buffer.alloc(1_500_000, 7).toString('base64')
    const lines: unknown[] = Array.from({ length: 12 }, (_, i) => turn(i + 1, (i + 1) % 3 === 0 ? giant : `small output ${i + 1}`)).flat()
    lines.splice(4, 0, { type: 'user', timestamp: at(1), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }] }] } })
    return withApp({ args: ['--resume', 'big'], env: { CLUED_HISTORY_MB: '0.05' }, setup: ({ home, work }) => writeSession(home, work, 'big', lines) }, async app => {
      let s = await app.waitFor('answer 12')
      // The last giant output's step shows its start.
      await app.send('/work all')
      s = await app.waitFor('build log line')
      assert.match(s, /… \d+ more lines, show all/)
      s = await app.scrollTo('earlier messages not loaded', 60)
      assert.match(s, /⋯ earlier messages not loaded \(\d+(\.\d)? MB\) · ↑ load earlier/)
      assert.ok(!s.includes('answer 1 '))
      // Each click loads as much again before it (what was on screen stays put); at the file's start the line goes.
      for (let i = 0; i < 12; i++) {
        const top = await app.scrollTo('↑ load earlier', 60).catch(() => '')
        if (!top) break
        // On a slow machine the frame after the last click can come late: a miss is tried again.
        await app.click('↑ load earlier').catch(() => undefined)
        await app.settle()
      }
      s = await app.scrollTo('question 1 ', 60).catch(() => app.screen())
      for (let i = 0; i < 12 && !/│ answer 1 │/.test(app.screen()); i++) app.keys('PageUp'), await app.settle(200)
      s = app.screen()
      assert.match(s, /│ answer 1 │/)
      assert.ok(!s.includes('earlier messages not loaded'))
      assert.ok(app.claudeLog()[0].args.includes('big'))
    })
  })
})

describe('the terminal, as the app leaves it', () => {
  // As outside tmux: the app asks the terminal whether it draws Sixel (device attributes), which tmux answers.
  const ASKS = { TMUX: '', TERM: 'xterm-256color' }
  test('a session the app can\'t open: one clear line, no stack, and no terminal answers left for the shell', () =>
    // A folder where the session file should be: it can't be read.
    withApp({ args: ['--resume', 'bad'], env: ASKS, ready: false, leftover: true, setup: ({ home, work }) => mkdirSync(join(home, '.claude', 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'), 'bad.jsonl'), { recursive: true }) }, async app => {
      assert.equal(await app.waitExit(), 1)
      const out = app.output()
      assert.match(out, /\x1b\[\?1049lclued couldn't open this session: EISDIR[^\n]*\r?\n/)
      assert.ok(!/\n\s+at /.test(out), out)
      assert.equal(app.leftover(), '')
      // It never got as far as asking the terminal about itself; only, as it left, whether it had answered all.
      assert.ok(!out.includes('\x1b[16t'))
      assert.ok(out.includes('\x1b[c'))
    }))

  test('quitting takes in what the terminal still had to answer', () =>
    withApp({ leftover: true, env: ASKS }, async app => {
      await app.send('/exit')
      assert.equal(await app.waitExit(), 0)
      assert.equal(app.leftover(), '')
      assert.match(app.output(), /\x1b\[c[^]*\x1b\[\?1049lResume this conversation with/)
    }))
})
