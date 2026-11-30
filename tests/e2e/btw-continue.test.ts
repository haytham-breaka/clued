// /btw beyond one question: two asides at once, answered in their own order; one while a permission
// waits; one after resuming a big session (it forks from it); none of it ever on disk; Esc closes only
// the latest, never interrupting Claude. And continuing a background agent that Claude Code's exit
// (not a /reload) stopped: ▶ continue in its view, and on its panel row; one that finished is never
// offered it.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { rowOf, withApp, writeSession } from './harness.ts'
import type { App } from './harness.ts'

const sideLog = (app: App) => app.read('side.log').split('\n').filter(Boolean).map(l => JSON.parse(l))
/** Ends the app's Claude Code (the fake), as when it crashes or is killed: not a /reload. */
function killClaude(app: App) {
  const pid = execFileSync('pgrep', ['-P', String(app.pid), '-f', 'fake-claude'], { encoding: 'utf8' }).trim().split('\n')[0]!
  process.kill(Number(pid), 'SIGKILL')
}
const row = (app: App, text: string) => app.find(text, { area: 'chat' })?.row ?? -1

/**
 * Every file under `dir` whose text holds `needle`, as paths from `dir`, but ~/.clued/sent.log: the
 * app's debug log of every Enter (docs/architecture.md), which never goes back to Claude.
 */
const keptWith = (home: string, needle: string) => filesWith(home, needle).map(f => f.slice(home.length)).filter(f => f !== '/.clued/sent.log')
function filesWith(dir: string, needle: string): string[] {
  const hits: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) hits.push(...filesWith(p, needle))
    else if (e.isFile() && statSync(p).size < 50e6 && readFileSync(p, 'utf8').includes(needle)) hits.push(p)
  }
  return hits
}

/** A session file of `turns` turns, each with a 450 KB output: about 0.9 MB a turn. */
function writeBig(home: string, work: string, id: string, turns: number) {
  const dir = join(home, '.claude', 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const fd = openSync(join(dir, `${id}.jsonl`), 'w')
  const out = 'test output line\n'.repeat(26_500)
  const at = (i: number) => new Date(Date.parse('2026-01-01T10:00:00Z') + i * 1000).toISOString()
  for (let i = 1; i <= turns; i++) {
    const put = (o: unknown) => writeSync(fd, JSON.stringify({ timestamp: at(i), ...(o as object) }) + '\n')
    put({ type: 'user', message: { role: 'user', content: `big question ${i}` } })
    put({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `b${i}`, name: 'Bash', input: { command: 'npm test' } }] } })
    put({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `b${i}`, content: out }] }, toolUseResult: { stdout: out, stderr: '' } })
    put({ type: 'assistant', message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: `big answer ${i}` }] } })
  }
  closeSync(fd)
}

describe('/btw, more of it', () => {
  test('two asides while Claude works, each answered in its own time, in the order asked; Esc closes the latest only and never interrupts Claude; nothing of them on disk', () =>
    withApp({ unfocused: true }, async app => {
      await app.send('stream this')
      await app.waitFor('Streaming the answer')
      await app.send('/btw answer slowly please')
      await app.waitFor('thinking about it aside…')
      await app.send('/btw which file was that?')
      // The second is answered while the first still thinks.
      let s = await app.waitFor('Side answer to “which file was that?”')
      assert.match(s, /thinking about it aside…/)
      app.release('btw')
      s = await app.waitFor('Side answer to “answer slowly please”')
      // Both after the message that was last when asked, in the order asked.
      assert.ok(row(app, 'stream this') < row(app, '╭ /btw answer slowly') && row(app, '╭ /btw answer slowly') < row(app, '╭ /btw which file'), s)
      assert.equal(sideLog(app).filter(e => Array.isArray(e.args)).length, 2)
      // Esc: the latest aside goes, the first stays, and Claude goes on.
      app.keys('Escape')
      s = await app.waitGone('╭ /btw which file')
      assert.match(s, /╭ \/btw answer slowly please/)
      assert.ok(!app.claudeLog().some(e => e.type === 'control_request' && e.request?.subtype === 'interrupt'), 'Esc on an aside did not interrupt Claude')
      app.keys('Escape')
      await app.waitGone('╭ /btw answer slowly')
      assert.ok(!app.claudeLog().some(e => e.type === 'control_request' && e.request?.subtype === 'interrupt'))
      app.release('stream')
      await app.waitFor('Streaming the answer slowly, now finished.')
      // The main session never got either question, and nothing in HOME holds them.
      assert.deepEqual(app.sent().map(m => m.text), ['stream this'])
      for (const q of ['answer slowly please', 'which file was that?', 'Side answer']) assert.deepEqual(keptWith(app.home, q), [], q)
    }))

  test('a /btw while a permission waits: answered aside, and the permission still waits for its y or n', () =>
    withApp({ unfocused: true }, async app => {
      await app.send('need permission')
      await app.waitFor('Allow (y)')
      // (No y or n in it: while a permission waits, a y or n key on its own answers it.)
      await app.send('/btw what is this for?')
      const s = await app.waitFor('Side answer to “what is this for?”')
      assert.match(s, /Allow \(y\)/)
      assert.ok(!s.includes('Permission was'))
      app.type('n')
      await app.waitFor('Permission was denied.')
    }))

  test('after resuming a big session, /btw forks from it; on /reload the asides are gone, and were never kept', () =>
    withApp({ args: ['--resume', 'big'], unfocused: true, ready: false, setup: ({ home, work }) => writeBig(home, work, 'big', 60) }, async app => {
      await app.waitFor('big answer 60')
      const before = readdirSync(join(app.home, '.claude', 'projects', app.work.replace(/[^a-zA-Z0-9]/g, '-')))
      await app.send('/btw what did the tests say?')
      const s = await app.waitFor(/Side answer to “what did the tests say\?”: I can see \d+ messages of big\./)
      assert.match(s, /a side answer: not part of the conversation/)
      const start = sideLog(app).find(e => Array.isArray(e.args))
      assert.equal(start.args[start.args.indexOf('--resume') + 1], 'big')
      for (const f of ['--fork-session', '--no-session-persistence']) assert.ok(start.args.includes(f), f)
      // The fork left no session file of its own.
      assert.deepEqual(readdirSync(join(app.home, '.claude', 'projects', app.work.replace(/[^a-zA-Z0-9]/g, '-'))), before, String(before))
      await app.send('/reload')
      assert.equal(await app.waitExit(), 75)
      assert.equal(app.read('home/.clued/reload'), 'big')
      for (const q of ['what did the tests say?', 'Side answer']) assert.deepEqual(keptWith(app.home, q), [], q)
    }))
})

describe('continuing a stopped agent', () => {
  test('Claude Code exits while a background agent runs: ■ stopped, its view says why with ▶ continue; a click asks Claude to resume it', () =>
    withApp({ unfocused: true, width: 150, height: 44 }, async app => {
      await app.send('background agent')
      await app.waitFor('Started it in the background.')
      await app.waitFor(/Agents +1 working/)
      // Claude Code dies while its agent runs (its turn is over; the agent isn't).
      killClaude(app)
      let s = await app.waitFor('Claude Code stopped')
      s = await app.waitFor(/Agents +1 stopped/)
      assert.match(rowOf(s, 'James'), /■/)
      await app.click('James', { area: 'panel' })
      s = await app.waitFor('■ stopped when Claude Code exited, before it finished.')
      await app.click('▶ continue', { area: 'chat' })
      await app.waitFor('Resumed bg-42.')
      assert.match(app.sent().at(-1)!.text, /^Continue \w+'s work \(agent bg-42\): it was stopped when Claude Code exited\. Use SendMessage to it to resume\.$/)
      // Claude Code started again, on the same session. (What it then knows of the agent comes from the
      // session file, which this fake doesn't write: the next test opens one.)
      assert.ok(app.claudeLog().filter(e => Array.isArray(e.args)).at(-1).args.includes('--resume'))
    }))

  test('a session whose background agent Claude Code\'s exit cut off (no /reload): stopped when Claude Code exited; ▶ continue resumes it with the agent named', () =>
    withApp({
      args: ['--resume', 'cut-2'], ready: 'Started the long job.', width: 150, height: 44,
      setup: ({ home, work }) => {
        const at = (s: number) => new Date(Date.now() - 60_000 + s * 1000).toISOString()
        writeSession(home, work, 'cut-2', [
          { type: 'user', timestamp: at(0), message: { role: 'user', content: 'start the long job' } },
          { type: 'assistant', timestamp: at(1), message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'bg-9', name: 'Agent', input: { description: 'Long job', subagent_type: 'general-purpose', prompt: 'Do the long job.', run_in_background: true } }] } },
          { type: 'user', timestamp: at(2), message: { content: [{ type: 'tool_result', tool_use_id: 'bg-9', content: 'Async agent launched successfully. agentId: lj-9' }] } },
          { type: 'assistant', timestamp: at(3), message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Started the long job.' }] } },
        ])
      },
    }, async app => {
      await app.waitFor(/Agents +1 stopped/)
      await app.click('■', { area: 'panel' })
      await app.waitFor('■ stopped when Claude Code exited, before it finished.')
      await app.click('▶ continue', { area: 'chat' })
      await app.waitFor('Resumed lj-9.')
      const sent = app.sent().at(-1)!
      assert.match(sent.text, /^Continue \w+'s work \(agent lj-9\): it was stopped when Claude Code exited\. Use SendMessage to it to resume\.$/)
      assert.match(sent.note, /inside the view of your agent .*agent id lj-9/)
      const s = await app.waitFor(/Agents +1 working/)
      assert.ok(!s.includes('▶ continue'))
    }))

  test('at the panel\'s default width the stopped row is cut before ▶ continue: pointing at it grows it in place, and its ▶ continue works', () =>
    withApp({ unfocused: true, width: 150, height: 44 }, async app => {
      await app.send('background agent')
      await app.waitFor(/Agents +1 working/)
      killClaude(app)
      let s = await app.waitFor(/Agents +1 stopped/)
      assert.match(s, /stopped when Claude Code exit…│/)
      assert.ok(!app.find('▶ continue'))
      await app.hover('stopped when', { area: 'panel' })
      s = await app.waitFor(/exited +▶ continue/)
      await app.click('▶ continue', { area: 'panel' })
      await app.waitFor('Resumed bg-42.')
      assert.match(app.sent().at(-1)!.text, /^Continue \w+'s work \(agent bg-42\)/)
    }))

  test('an agent that finished is never offered ▶ continue, even after Claude Code exits', () =>
    withApp({ unfocused: true, width: 150, height: 44 }, async app => {
      await app.send('background agent')
      await app.waitFor('Started it in the background.')
      app.release('bg')
      await app.waitFor('The background job is done.')
      await app.waitFor(/Agents +all done/)
      killClaude(app)
      const s = await app.waitFor('Claude Code stopped')
      assert.ok(!s.includes('▶ continue'), s)
      assert.ok(!s.includes('stopped when Claude Code exited'), s)
    }))
})
