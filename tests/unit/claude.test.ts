import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Claude } from '../../app/claude.ts'
import type { ClaudeEvent } from '../../app/claude.ts'

// A `claude` on PATH that prints these events (with junk between), logs what it reads, and exits 2.
// Resolved (macOS's temp dir is under a symlink), as the cwd claude reports is.
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'clued-claude-')))
after(() => rmSync(dir, { recursive: true, force: true }))
const events = [
  { type: 'system', subtype: 'init', session_id: 's9', model: 'm', cwd: '/tmp/w', slash_commands: ['compact', 7], permissionMode: 'plan' },
  { type: 'system', subtype: 'init', session_id: 's9', model: 'm', cwd: '/tmp/w' },
  { type: 'system', subtype: 'status', status: 'compacting' },
  { type: 'system', subtype: 'status', status: null },
  { type: 'system', subtype: 'compact_boundary' },
  { type: 'system', subtype: 'task_started', task_id: 't1', tool_use_id: 'a1', description: 'Look' },
  { type: 'system', subtype: 'task_progress', task_id: 't1', last_tool_name: 'Grep' },
  { type: 'system', subtype: 'task_notification', task_id: 't1', status: 'completed', summary: 'Found' },
  { type: 'system', subtype: 'task_notification' },
  // A background shell command, as Claude Code 2.1 sends it: started, its status changing, its end.
  { type: 'system', subtype: 'task_started', task_id: 'b1', tool_use_id: 'u9', description: 'Run tests', task_type: 'local_bash', is_backgrounded: true },
  { type: 'system', subtype: 'task_updated', task_id: 'b1', patch: { status: 'completed', end_time: 5 } },
  { type: 'system', subtype: 'task_updated', task_id: 'b1', patch: { is_backgrounded: true } },
  { type: 'system', subtype: 'task_updated', task_id: 'b1' },
  { type: 'system', subtype: 'task_notification', task_id: 'b1', tool_use_id: 'u9', status: 'completed', output_file: '/tmp/b1.output', summary: 'Background command "Run tests" completed (exit code 0)' },
  // An agent's: its parent is the agent's task. And the set of live background tasks, after a change.
  { type: 'system', subtype: 'task_started', task_id: 'b2', tool_use_id: 'u8', description: 'Wait for CI', task_type: 'local_bash', is_backgrounded: true, owned_by_subagent: true, parent_task_id: 't1' },
  // An agent that stopped its turn but has not ended: Claude Code's note ends its summary, or it waits on agents it started.
  { type: 'system', subtype: 'task_notification', task_id: 't1', tool_use_id: 'a1', status: 'completed', summary: "I'll wait for CI.\nThis agent has not reported yet: it is waiting on its own background work.\n", summary_ends_in_waiting_note: true },
  { type: 'system', subtype: 'task_notification', task_id: 't3', status: 'completed', summary: 'Started two helpers.', waiting_on_agents: true },
  { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 't1', task_type: 'local_agent' }, { task_id: 'b2', task_type: 'local_bash', parent_task_id: 't1', description: 'Wait for CI' }, {}, null] },
  { type: 'system', subtype: 'background_tasks_changed' },
  { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } } },
  { type: 'stream_event', parent_tool_use_id: 'a1', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'sub' } } },
  { type: 'stream_event', event: { type: 'message_delta', usage: { output_tokens: 12 } } },
  { type: 'stream_event', event: { type: 'message_start' } },
  { type: 'assistant', message: { usage: { input_tokens: 3 }, content: [{ type: 'text', text: 'Hello' }, { type: 'text', text: '' }, { type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'ls' } }, { type: 'tool_use', id: 'u2', name: 'Read' }] } },
  { type: 'assistant', message: {} },
  // Not signed in: Claude Code's own reply, marked (its words aren't Claude's).
  { type: 'assistant', error: 'authentication_failed', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }, { type: 'tool_use', id: 'x' }] } },
  { type: 'assistant', parent_tool_use_id: 'a1', message: { content: [{ type: 'tool_use', id: 's1', name: 'Grep' }, { type: 'text', text: 'agent says' }, { type: 'text', text: '' }] } },
  { type: 'assistant', parent_tool_use_id: 'a1', message: {} },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'out' }, { type: 'tool_result', tool_use_id: 'u2', content: [{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }], is_error: true }, { type: 'tool_result', tool_use_id: 'u3' }, { type: 'text', text: 'not a result' }] } },
  { type: 'user', parent_tool_use_id: 'a1', message: { content: [{ type: 'tool_result', tool_use_id: 's1', content: 'hit' }] } },
  { type: 'user', message: { content: 'plain' } },
  // Claude Code's echo of a message it took in (--replay-user-messages); one without an id says nothing.
  { type: 'user', isReplay: true, uuid: 'u-1', message: { content: 'hi' } },
  { type: 'user', isReplay: true, message: { content: [{ type: 'text', text: 'hi' }] } },
  // A turn Claude Code starts on a task notification: its text; one of yours that quotes one is only an echo.
  { type: 'user', origin: { kind: 'task-notification' }, isReplay: true, uuid: 'u-n', message: { content: [{ type: 'text', text: '<task-notification>\n<task-id>t1</task-id>\n</task-notification>' }] } },
  { type: 'user', isReplay: true, uuid: 'u-q', message: { content: 'what does <task-notification> mean?' } },
  // A scheduling call's result, with its structured form; a job firing (only "started" with a source counts).
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'Scheduled recurring job 72deb24a (Every minute).' }] }, tool_use_result: { id: '72deb24a', nextFireAt: 5 } },
  { type: 'user', parent_tool_use_id: 'a1', message: { content: [{ type: 'tool_result', tool_use_id: 'c2', content: 'Cancelled job 72deb24a.' }] }, tool_use_result: { id: '72deb24a' } },
  { type: 'command_lifecycle', command_uuid: 'k1', state: 'started', wakeup_source: 'schedule_wakeup' },
  { type: 'command_lifecycle', command_uuid: 'k1', state: 'completed' },
  { type: 'command_lifecycle', command_uuid: 'k2', state: 'started' },
  { type: 'rate_limit_event', rate_limit_info: { unifiedWindows: {} } },
  { type: 'rate_limit_event' },
  { type: 'control_request', request_id: 'p1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'rm x' } } },
  { type: 'control_request', request_id: 'p2', request: { subtype: 'can_use_tool', tool_name: 'Read' } },
  { type: 'control_request', request_id: 'h1', request: { subtype: 'hook_callback' } },
  { type: 'result', result: 'done', is_error: false, usage: { input_tokens: 1 }, total_cost_usd: 0.5, duration_ms: 9, session_id: 's9', modelUsage: { a: { contextWindow: 200000 }, b: { contextWindow: 1000000 }, c: {} } },
  { type: 'result', result: 7, is_error: true },
  { type: 'something_new' },
]
const replay = join(dir, 'events.jsonl')
writeFileSync(replay, events.map(e => JSON.stringify(e)).join('\nnot json\n\n') + '\n')
const fake = join(dir, 'fake.mjs')
writeFileSync(fake, `
import { appendFileSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const dir = ${JSON.stringify(dir)}
appendFileSync(dir + '/args.json', JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), entry: process.env.CLAUDE_CODE_ENTRYPOINT }))
const text = readFileSync(dir + '/events.jsonl', 'utf8')
// Split mid-line, so the app has to join chunks.
const cut = Math.floor(text.length / 2)
process.stdout.write(text.slice(0, cut))
setTimeout(() => process.stdout.write(text.slice(cut)), 50)
createInterface({ input: process.stdin }).on('line', l => appendFileSync(dir + '/stdin.jsonl', l + '\\n')).on('close', () => {
  process.stderr.write('x'.repeat(5000) + 'last words\\n')
  setTimeout(() => process.exit(2), 50)
})
`)
writeFileSync(join(dir, 'claude'), `#!/bin/sh\nexec node ${JSON.stringify(fake)} "$@"\n`)
chmodSync(join(dir, 'claude'), 0o755)

test('Claude: spawns claude headless, reads every kind of event, writes messages and answers', async () => {
  process.env.PATH = `${dir}:${process.env.PATH}`
  // Run from inside Claude Code (as an agent runs the tests), CLAUDE_CODE_ENTRYPOINT is already set,
  // and the app passes it on as it is: this test is about the default, so it starts with none.
  delete process.env.CLAUDE_CODE_ENTRYPOINT
  const got: ClaudeEvent[] = []
  let claude!: Claude
  const exited = new Promise<void>(resolve => {
    claude = new Claude({ args: ['--model', 'x'], cwd: dir, appendSystemPrompt: 'GUIDE' }, e => {
      got.push(e)
      if (e.kind === 'exit') resolve()
    })
  })
  // Wait for the last event, then talk back.
  while (!got.some(e => e.kind === 'result' && e.isError)) await new Promise(r => setTimeout(r, 20))
  let written = 0
  claude.send('plain', undefined, [], 'u-1', () => written++)
  claude.send('with note', 'hidden note', [{ media: 'image/png', data: 'AAAA' }])
  claude.interrupt()
  claude.answerPermission('p1', true, { command: 'rm x' })
  claude.answerPermission('p2', false, {})
  claude.close()
  await exited
  // Writing after the end is a no-op, not an error.
  claude.send('too late')

  const kinds = got.map(e => e.kind)
  assert.deepEqual(kinds, [
    'init', 'init', 'status', 'status', 'task', 'task', 'task', 'task', 'task', 'task', 'task', 'task', 'task', 'task', 'task', 'live-tasks', 'text-delta', 'output-tokens',
    'usage', 'text', 'tool', 'tool', 'auth-failed', 'agent-step', 'agent-text', 'tool-result', 'tool-result', 'tool-result',
    'agent-tool-result', 'received', 'notice', 'received', 'received', 'tool-result', 'agent-tool-result', 'fired', 'rate', 'rate', 'permission', 'permission', 'result', 'result', 'exit',
  ])
  const by = <K extends ClaudeEvent['kind']>(k: K, n = 0) => got.filter(e => e.kind === k)[n] as Extract<ClaudeEvent, { kind: K }>
  assert.deepEqual(by('init'), { kind: 'init', sessionId: 's9', model: 'm', cwd: '/tmp/w', commands: ['compact', '7'], permissionMode: 'plan' })
  assert.deepEqual(by('init', 1).commands, [])
  assert.deepEqual(by('status', 1), { kind: 'status', text: 'compacted' })
  assert.deepEqual(by('task'), { kind: 'task', phase: 'started', taskId: 't1', toolUseId: 'a1', text: 'Look' })
  assert.deepEqual(by('task', 1), { kind: 'task', phase: 'progress', taskId: 't1', lastTool: 'Grep' })
  assert.deepEqual(by('task', 2), { kind: 'task', phase: 'done', taskId: 't1', status: 'completed', text: 'Found' })
  assert.deepEqual(by('task', 3), { kind: 'task', phase: 'done', taskId: '' })
  assert.deepEqual(by('task', 4), { kind: 'task', phase: 'started', taskId: 'b1', toolUseId: 'u9', text: 'Run tests', type: 'local_bash', isBackgrounded: true })
  assert.deepEqual(by('task', 5), { kind: 'task', phase: 'updated', taskId: 'b1', status: 'completed' })
  assert.deepEqual(by('task', 6), { kind: 'task', phase: 'updated', taskId: 'b1', isBackgrounded: true })
  assert.deepEqual(by('task', 7), { kind: 'task', phase: 'done', taskId: 'b1', toolUseId: 'u9', status: 'completed', text: 'Background command "Run tests" completed (exit code 0)', outputFile: '/tmp/b1.output' })
  assert.deepEqual(by('task', 8), { kind: 'task', phase: 'started', taskId: 'b2', toolUseId: 'u8', text: 'Wait for CI', type: 'local_bash', isBackgrounded: true, parentTaskId: 't1' })
  assert.deepEqual(by('task', 9), { kind: 'task', phase: 'done', taskId: 't1', toolUseId: 'a1', status: 'completed', text: "I'll wait for CI.", isWaiting: true })
  assert.deepEqual(by('task', 10), { kind: 'task', phase: 'done', taskId: 't3', status: 'completed', text: 'Started two helpers.', isWaiting: true })
  assert.deepEqual(by('live-tasks'), { kind: 'live-tasks', ids: ['t1', 'b2'], tasks: [{ id: 't1', type: 'local_agent' }, { id: 'b2', type: 'local_bash', parentTaskId: 't1', description: 'Wait for CI' }] })
  assert.deepEqual(by('notice'), { kind: 'notice', text: '<task-notification>\n<task-id>t1</task-id>\n</task-notification>' })
  assert.equal(got.filter(e => e.kind === 'notice').length, 1)
  assert.deepEqual(by('text-delta'), { kind: 'text-delta', text: 'Hel' })
  assert.deepEqual(by('output-tokens'), { kind: 'output-tokens', tokens: 12 })
  assert.deepEqual(by('tool', 1), { kind: 'tool', tool: { id: 'u2', name: 'Read', input: {} } })
  assert.deepEqual(by('agent-step'), { kind: 'agent-step', parent: 'a1', tool: { id: 's1', name: 'Grep', input: {} } })
  // Its images go with it as Claude Code gave them (the app keeps each as a file).
  assert.deepEqual(by('tool-result', 1), { kind: 'tool-result', id: 'u2', text: 'a\nb', isError: true, images: [{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }] })
  assert.deepEqual(by('tool-result', 2), { kind: 'tool-result', id: 'u3', text: '', isError: false })
  assert.deepEqual(by('agent-tool-result'), { kind: 'agent-tool-result', parent: 'a1', id: 's1', text: 'hit', isError: false })
  assert.deepEqual(by('tool-result', 3), { kind: 'tool-result', id: 'c1', text: 'Scheduled recurring job 72deb24a (Every minute).', isError: false, data: { id: '72deb24a', nextFireAt: 5 } })
  assert.deepEqual(by('agent-tool-result', 1), { kind: 'agent-tool-result', parent: 'a1', id: 'c2', text: 'Cancelled job 72deb24a.', isError: false, data: { id: '72deb24a' } })
  assert.deepEqual(by('received'), { kind: 'received', uuid: 'u-1' })
  assert.deepEqual(by('auth-failed'), { kind: 'auth-failed', text: 'Not logged in · Please run /login' })
  assert.equal(written, 1, 'told once it was written')
  assert.deepEqual(by('fired'), { kind: 'fired', source: 'schedule_wakeup' })
  assert.deepEqual(by('rate', 1), { kind: 'rate', info: {} })
  assert.deepEqual(by('permission', 1), { kind: 'permission', requestId: 'p2', tool: 'Read', input: {} })
  assert.deepEqual(by('result'), { kind: 'result', text: 'done', isError: false, usage: { input_tokens: 1 }, costUsd: 0.5, durationMs: 9, sessionId: 's9', contextWindow: 1000000 })
  assert.deepEqual(by('result', 1), { kind: 'result', text: '', isError: true, usage: {}, costUsd: 0, durationMs: 0, sessionId: undefined })
  const exit = by('exit')
  assert.equal(exit.code, 2)
  assert.equal(exit.stderr.length, 4000)
  assert.ok(exit.stderr.endsWith('last words\n'))

  const { args, cwd, entry } = JSON.parse(readFileSync(join(dir, 'args.json'), 'utf8'))
  assert.deepEqual(args.slice(0, 5), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json'])
  assert.deepEqual(args.slice(-4), ['--append-system-prompt', 'GUIDE', '--model', 'x'])
  assert.ok(args.includes('--permission-prompt-tool'))
  assert.equal(cwd, dir)
  assert.equal(entry, 'sdk-ts')

  assert.ok(existsSync(join(dir, 'stdin.jsonl')))
  const sent = readFileSync(join(dir, 'stdin.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
  assert.equal(sent[0].request.subtype, 'initialize')
  // The hook callback it doesn't handle gets an empty success.
  assert.deepEqual(sent[1], { type: 'control_response', response: { subtype: 'success', request_id: 'h1', response: {} } })
  assert.equal(sent[2].message.content, 'plain')
  assert.equal(sent[2].uuid, 'u-1')
  assert.equal(sent[3].uuid, undefined)
  assert.ok(args.includes('--replay-user-messages'))
  assert.deepEqual(sent[3].message.content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
    { type: 'text', text: 'with note' },
    { type: 'text', text: 'hidden note' },
  ])
  assert.equal(sent[4].request.subtype, 'interrupt')
  assert.deepEqual(sent[5].response.response, { behavior: 'allow', updatedInput: { command: 'rm x' } })
  assert.deepEqual(sent[6].response.response, { behavior: 'deny', message: 'The user denied this.' })
  assert.equal(sent.length, 7)
})
