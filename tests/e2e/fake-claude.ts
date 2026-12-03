// A stand-in for `claude -p --input-format stream-json --output-format stream-json`, for the e2e tests.
// It reads the app's stream-json lines on stdin, logs each one to $FAKE_DIR/claude.log, and answers
// each user message with a scenario chosen by words in it (see `scenario` below). A scenario that has
// to wait (streaming, a slow turn) waits for a file named release-<name> in $FAKE_DIR.

import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline'

const dir = process.env.FAKE_DIR ?? '.'
/**
 * Claude Code's config folder: CLAUDE_CONFIG_DIR (an account clued added, app/accounts.ts), else ~/.claude.
 * Sessions go in its projects/; an account's sign-in is its own (fake-auth.json in it: signed out until
 * `auth login`, then signed in as <its folder's name>@example.com on Claude Team).
 */
const configDir = process.env.CLAUDE_CONFIG_DIR
const claudeHome = configDir || `${process.env.HOME}/.claude`
const authFile = configDir ? `${configDir}/fake-auth.json` : `${dir}/auth.json`
const args = process.argv.slice(2)

/**
 * `claude plugin …` (/plugin runs Claude Code's own CLI): its plugins kept in $FAKE_DIR/plugins.json,
 * never the real ones. Each call is logged to plugin.log. FAKE_PLUGIN_BROKEN=1: list fails; a name
 * with "fail" in it fails to install; "slow" waits for release-plugin.
 */
if (args[0] === 'plugin' || args[0] === 'plugins') {
  appendFileSync(`${dir}/plugin.log`, JSON.stringify({ args: args.slice(1), cwd: process.cwd() }) + '\n')
  const file = `${dir}/plugins.json`
  type P = { id: string; version: string; scope: string; enabled: boolean }
  const all: P[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [{ id: 'figma@fake-market', version: '2.2.0', scope: 'user', enabled: true }, { id: 'old-tool@local', version: '0.1.0', scope: 'project', enabled: false }]
  const save = () => writeFileSync(file, JSON.stringify(all))
  const fail = (text: string) => (process.stderr.write(`✘ ${text}\n`), process.exit(1))
  const [verb, name = ''] = args.slice(1)
  const find = () => all.find(p => p.id === name || p.id.split('@')[0] === name)
  if (verb === 'list') {
    if (process.env.FAKE_PLUGIN_BROKEN) fail('Failed to read the plugin settings: boom')
    process.stdout.write(JSON.stringify(all, null, 2) + '\n')
  } else if (verb === 'marketplace') process.stdout.write(JSON.stringify([{ name: 'fake-market', source: 'github', repo: 'example/fake-market' }]) + '\n')
  else if (verb === 'install') {
    if (name.includes('fail')) fail(`Failed to install plugin "${name}": Plugin "${name}" not found in any marketplace`)
    if (name.includes('slow')) while (!existsSync(`${dir}/release-plugin`)) await new Promise(r => setTimeout(r, 40))
    all.push({ id: name.includes('@') ? name : `${name}@fake-market`, version: '1.0.0', scope: 'user', enabled: true })
    save()
    process.stdout.write(`\x1b[32m✔\x1b[0m Successfully installed plugin: ${name} (scope: user)\n`)
  } else if (verb === 'enable' || verb === 'disable') {
    const p = find()
    if (!p) fail(`Failed to ${verb} plugin "${name}": Plugin "${name}" not found in any editable settings scope. Use plugin@marketplace format.`)
    p!.enabled = verb === 'enable'
    save()
    process.stdout.write(`✔ Successfully ${verb}d plugin: ${p!.id} (scope: ${p!.scope})\n`)
  } else if (verb === 'uninstall') {
    const p = find()
    if (!p) fail(`Failed to uninstall plugin "${name}": Plugin "${name}" is not installed`)
    all.splice(all.indexOf(p!), 1)
    save()
    process.stdout.write(`✔ Successfully uninstalled plugin: ${p!.id} (scope: ${p!.scope})\n`)
  } else fail(`unknown command ${verb}`)
  process.exit(0)
}
/**
 * `claude auth …` (/login, /logout, /status): who is signed in is kept in $FAKE_DIR/auth.json (signed in
 * with a Claude subscription until a test or `auth logout` says otherwise), never the real sign-in. Each
 * call is logged to auth.log, and so is a code pasted to `auth login` (only here, to check it arrived).
 * `auth login` prints what the real one prints with no terminal (a link in an OSC 8 terminal link, the
 * paste prompt with no newline), and opens $BROWSER on its localhost link (FAKE_LOGIN_NO_BROWSER=1: it
 * doesn't, as when settings name another browser). Then: a line with no # is "not the full code" (it
 * waits on); good#… signs in; any other code is refused (exit 1); release-login is the browser coming
 * back (signed in, no code). FAKE_LOGOUT_FAIL=1: logout fails.
 */
if (args[0] === 'auth') {
  const logAuth = (o: unknown) => appendFileSync(`${dir}/auth.log`, JSON.stringify(o) + '\n')
  logAuth({ args: args.slice(1), browser: process.env.BROWSER ? 'set' : 'unset', ...(configDir ? { configDir } : {}) })
  const file = authFile
  type Auth = { loggedIn: boolean; method?: string }
  const state: Auth = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : configDir ? { loggedIn: false } : { loggedIn: true, method: 'claudeai' }
  const who = configDir ? configDir.replace(/\/+$/, '').split('/').pop()! : ''
  const save = (st: Auth) => writeFileSync(file, JSON.stringify(st))
  const verb = args[1]
  if (verb === 'status') {
    const isConsole = state.method === 'console'
    const st = state.loggedIn
      ? { loggedIn: true, authMethod: isConsole ? 'api_key' : 'claude.ai', apiProvider: 'firstParty', ...(isConsole ? { apiKeySource: '/login managed key' } : {}), email: who ? `${who}@example.com` : isConsole ? 'builder@example.com' : 'you@example.com', orgName: 'Example Org', subscriptionType: isConsole ? null : who ? 'team' : 'max' }
      : { loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' }
    process.stdout.write(JSON.stringify(st, null, 2) + '\n')
    process.exit(state.loggedIn ? 0 : 1)
  }
  if (verb === 'logout') {
    if (process.env.FAKE_LOGOUT_FAIL) {
      process.stderr.write("Couldn't log out: the config file couldn't be saved\n")
      process.exit(1)
    }
    save({ loggedIn: false })
    process.stdout.write('Successfully logged out from your Anthropic account.\n')
    process.exit(0)
  }
  if (verb !== 'login') {
    process.stderr.write(`error: unknown command '${verb}'\n`)
    process.exit(1)
  }
  const method = args.includes('--console') ? 'console' : args.includes('--sso') ? 'sso' : 'claudeai'
  const manual = `https://${method === 'console' ? 'platform' : 'claude'}.example.com/oauth/authorize?code=true&mode=${method}&redirect=manual`
  process.on('SIGTERM', () => {
    logAuth({ killed: true })
    process.exit(143)
  })
  process.stdout.write(`Opening browser to sign in…\nIf the browser didn't open, visit:\n\x1b]8;;${manual}\x07${manual}\x1b]8;;\x07\nPaste code here if prompted > `)
  if (process.env.BROWSER && !process.env.FAKE_LOGIN_NO_BROWSER) execFileSync(process.env.BROWSER, [`http://localhost:45454/callback-start?mode=${method}`])
  const signIn = () => {
    save({ loggedIn: true, method })
    process.stdout.write('\nLogin successful.\n')
    process.exit(0)
  }
  setInterval(() => existsSync(`${dir}/release-login`) && signIn(), 40)
  createInterface({ input: process.stdin }).on('line', line => {
    logAuth({ code: line })
    if (!line.includes('#')) process.stderr.write("That doesn't look like the full code. Copy all of it, including the # in the middle.\n")
    else if (line.startsWith('good#')) signIn()
    else {
      process.stderr.write("Couldn't log in: That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt. Sign in again to get a new code.\n")
      process.exit(1)
    }
  })
  await new Promise(() => {})
}
/**
 * The smart queue's classifier (app/smart-queue.ts): `--model haiku` with its own system prompt. Each
 * stream-json message it gets is logged to classify.log (with its args and system prompt, once), and
 * answered by words in the new message (<B>): "zrel" RELATED, "zunsure" a word that isn't an answer,
 * "zslow" never (a timeout), "zcrash" an exit; anything else UNRELATED. FAKE_SMART_SLOW_MS: every
 * answer that much later.
 */
if (args[args.indexOf('--model') + 1] === 'haiku' && args.includes('--system-prompt')) {
  const logC = (o: unknown) => appendFileSync(`${dir}/classify.log`, JSON.stringify(o) + '\n')
  logC({ args, cwd: process.cwd(), ...(configDir ? { configDir } : {}) })
  const outC = (o: unknown) => process.stdout.write(JSON.stringify(o) + '\n')
  createInterface({ input: process.stdin }).on('line', async line => {
    let m: any
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    if (m.type !== 'user') return
    const text: string = m.message.content[0].text
    logC({ input: text })
    const b = /<B>\n([\s\S]*)\n<\/B>/.exec(text)?.[1] ?? ''
    if (b.includes('zslow')) return
    await new Promise(r => setTimeout(r, Number(process.env.FAKE_SMART_SLOW_MS ?? 30)))
    if (b.includes('zcrash')) process.exit(3)
    const word = b.includes('zrel') ? 'RELATED' : b.includes('zunsure') ? 'Hmm, hard to say.' : 'UNRELATED'
    outC({ type: 'system', subtype: 'init', session_id: 'smart', model: 'claude-haiku-fake', tools: [] })
    outC({ type: 'assistant', message: { content: [{ type: 'text', text: word }] } })
    outC({ type: 'result', subtype: 'success', is_error: false, result: word, session_id: 'smart' })
  }).on('close', () => {
    logC({ exit: 0 })
    process.exit(0)
  })
  await new Promise(() => {})
}
/**
 * A /btw side question (app/btw.ts): no tools (`--tools ""`), forked from the session when there is
 * one. It logs to side.log, so claude.log stays the main session's, and answers once (see `sideAnswer`).
 */
const isSide = args[args.indexOf('--tools') + 1] === '' && args.includes('--tools')
const log = (o: unknown) => appendFileSync(`${dir}/${isSide ? 'side' : 'claude'}.log`, JSON.stringify(o) + '\n')
const out = (o: unknown) => process.stdout.write(JSON.stringify(o) + '\n')
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

const resumeAt = args.indexOf('--resume')
const resumed = resumeAt >= 0 ? args[resumeAt + 1]! : ''
// --fork-session: a new id for the copy, as Claude Code gives it (the one --session-id names, when given).
const isFork = !!resumed && args.includes('--fork-session')
const named = args.includes('--session-id') ? args[args.indexOf('--session-id') + 1]! : ''
const sessionId = named || (isFork ? `fork-of-${resumed}` : resumed || 's1')
// A fork's session file starts as a copy of the original's (none with --no-session-persistence, as /btw runs).
const sessionFile = (id: string) => `${claudeHome}/projects/${process.cwd().replace(/[^a-zA-Z0-9]/g, '-')}/${id}.jsonl`
if (isFork && !args.includes('--no-session-persistence') && existsSync(sessionFile(resumed)))
  writeFileSync(sessionFile(sessionId), readFileSync(sessionFile(resumed), 'utf8').replaceAll(`"sessionId":"${resumed}"`, `"sessionId":"${sessionId}"`))
const MODEL = 'claude-fake-1-0'
/**
 * The models it lists (initialize's `models`), as a real Claude Code does: Default runs the same model
 * as Fake; Quick has no effort levels. --model and set_model switch among them (an id works too);
 * FAKE_NO_SET_MODEL=1 plays a Claude Code without set_model or apply_flag_settings.
 */
const MODELS = [
  { value: 'default', resolvedModel: MODEL, displayName: 'Default (recommended)', description: 'Fake 1.0 · for tests', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'max'] },
  { value: 'fake', resolvedModel: MODEL, displayName: 'Fake 1.0', description: 'For everyday tests', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'max'] },
  { value: 'opal', resolvedModel: 'claude-opal-2-0', displayName: 'Opal 2.0', description: 'For the hardest tests', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'max'] },
  { value: 'quick', resolvedModel: 'claude-quick-1-5', displayName: 'Quick 1.5', description: 'Fastest for quick answers' },
]
const modelOf = (name: string) => MODELS.find(m => m.value === name || m.resolvedModel === name)?.resolvedModel
const flag = (name: string) => (args.includes(name) ? args[args.lastIndexOf(name) + 1] : undefined)
let model = modelOf(flag('--model') ?? 'default') ?? flag('--model')!
let effort = flag('--effort') ?? 'high'
log({ args, cwd: process.cwd(), ...(configDir ? { configDir } : {}), ...(process.env.NODE_COMPILE_CACHE ? { compileCache: process.env.NODE_COMPILE_CACHE } : {}) })
// A side question's Claude Code says when it ends (the app closes it once it has answered).
if (isSide) process.on('exit', code => log({ exit: code }))

type Msg = { text: string; topic: string; images: number; raw?: any }
/**
 * With --replay-user-messages, Claude Code echoes each message once it takes it in (as seen with a
 * real one): at once when idle; one sent mid-turn only at Claude's next step, after a tool result.
 * FAKE_NO_ECHO=1 keeps them (a message still "sent").
 */
const replays = args.includes('--replay-user-messages') && !process.env.FAKE_NO_ECHO
let unechoed: Msg[] = []
const echo = (m: Msg) => {
  if (replays && m.raw) out({ type: 'user', message: m.raw.message, session_id: sessionId, parent_tool_use_id: null, ...(m.raw.uuid ? { uuid: m.raw.uuid } : {}), timestamp: new Date().toISOString(), isReplay: true })
}
const echoJoined = () => {
  for (const m of unechoed) echo(m)
  unechoed = []
}
let interrupted = false
const permissions = new Map<string, (allow: boolean) => void>()
/** AskUserQuestion requests waiting for the app's answer: the whole response. */
const asks = new Map<string, (response: any) => void>()

/** Waits for release-<name> (or an interrupt); false on timeout or interrupt. */
async function release(name: string, ms = 30_000): Promise<boolean> {
  const until = Date.now() + ms
  while (!existsSync(`${dir}/release-${name}`)) {
    if (interrupted || Date.now() > until) return false
    await sleep(40)
  }
  return true
}

const usage = { input_tokens: 1200, output_tokens: 40, cache_read_input_tokens: 800, cache_creation_input_tokens: 0 }
const tag = (topics: { id: string; status: string; title?: string; about?: string }[], extra: Record<string, unknown> = {}) =>
  `<clued>${JSON.stringify({ topics: topics.map(t => ({ title: `Topic ${t.id}`, ...t })), ...extra })}</clued>`
const say = (text: string) => out({ type: 'assistant', message: { content: [{ type: 'text', text }], usage } })
const tool = (id: string, name: string, input: Record<string, unknown>, parent?: string) =>
  out({ type: 'assistant', ...(parent ? { parent_tool_use_id: parent } : {}), message: { content: [{ type: 'tool_use', id, name, input }], ...(parent ? {} : { usage }) } })
/**
 * How Claude Code writes an agent's own transcript (subagents/agent-<id>.jsonl), as seen in real ones:
 * a message Claude sends it while it runs (SendMessage), hidden and in Claude Code's words; what a
 * compaction writes (a boundary, a summary shown only in the transcript, a hidden reminder); and the
 * line written when you stop it mid-step.
 */
const agentLines = {
  sent: (message: string) => ({ type: 'user', isSidechain: true, isMeta: true, origin: { kind: 'coordinator' }, message: { role: 'user', content: `The coordinator sent a message while you were working:\n${message}\n\nAddress this before completing your current task.` } }),
  compaction: () => [
    { type: 'system', subtype: 'compact_boundary', isSidechain: true, content: 'Conversation compacted', isMeta: false, compactMetadata: { trigger: 'auto' } },
    { type: 'user', isSidechain: true, isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: 'user', content: 'This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.\n\nSummary:\n1. The task: fix the build.' } },
    { type: 'user', isSidechain: true, isMeta: true, message: { role: 'user', content: '<system-reminder>\n<tools-used-before-summary>\nBash\n</tools-used-before-summary>\n</system-reminder>' } },
  ],
  interrupted: (toolId: string) => [
    { type: 'user', isSidechain: true, message: { content: [{ type: 'tool_result', tool_use_id: toolId, content: "The user doesn't want to proceed with this tool use. The tool use was rejected.", is_error: true }] } },
    { type: 'user', isSidechain: true, rowSource: 'harness', message: { content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } },
  ],
}
/**
 * Claude Code's notice of an agent's stop, as Claude gets it (and the session file keeps it): waiting on
 * its own background work, or finished. Its words are its own; the rest is Claude Code's, as of 2.1.33x.
 */
const agentNotice = (taskId: string, toolUseId: string, name: string, words: string, isWaiting: boolean) =>
  `<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>${toolUseId}</tool-use-id>\n<output-file>${dir}/tasks/${taskId}.output</output-file>\n<status>completed</status>\n` +
  `<summary>Agent "${name}" ${isWaiting ? 'is waiting on its own background work' : 'finished'}</summary>\n` +
  `<note>${isWaiting ? 'This agent stopped with background work of its own still running. It may resume on its own when that work completes or reports, and the same task-id notifies again if it does; the result below may be interim.' : 'A task-notification fires each time this agent stops with no live background children of its own. The user can send it another message and resume it, so the same task-id may notify more than once.'}</note>\n` +
  `<result>${words}</result>\n<usage><subagent_tokens>1200</subagent_tokens><tool_uses>3</tool_uses><duration_ms>9000</duration_ms></usage>\n</task-notification>`
/** `data`: the structured result Claude Code sends beside the text (tool_use_result). */
const toolResult = (id: string, content: unknown, isError = false, parent?: string, data?: unknown) => {
  out({ type: 'user', ...(parent ? { parent_tool_use_id: parent } : {}), message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] }, ...(data ? { tool_use_result: data } : {}) })
  // Claude's next step: the messages that came meanwhile reach it now.
  if (!parent) echoJoined()
}
const VERSION = '9.9.9-fake'
const init = () =>
  out({
    type: 'system', subtype: 'init', session_id: sessionId, model, cwd: process.cwd(), tools: [], slash_commands: ['compact', 'cost'], permissionMode: 'default',
    claude_code_version: VERSION, apiKeySource: 'none', output_style: 'default',
    mcp_servers: [{ name: 'fake-docs', status: 'connected' }, { name: 'fake-mail', status: 'needs-auth' }],
  })
/** The answer to the app's initialize request, as a real Claude Code gives it (the parts the app reads). */
const hello = {
  commands: [
    { name: 'compact', description: 'Clear conversation history but keep a summary in context', argumentHint: '<optional custom summarization instructions>' },
    { name: 'cost', description: 'Show the total cost and duration of the current session', argumentHint: '' },
    { name: 'clear', description: 'Clear conversation history and free up context', argumentHint: '' },
  ],
  account: configDir ? { email: `${configDir.replace(/\/+$/, '').split('/').pop()}@example.com`, subscriptionType: 'Claude Team', organization: 'Example Org', apiProvider: 'firstParty' } : { email: 'you@example.com', subscriptionType: 'Claude Max', apiProvider: 'firstParty' },
  claude_code_version: VERSION,
  output_style: 'default',
  // FAKE_NO_MODELS=1: an older Claude Code, that lists none.
  ...(process.env.FAKE_NO_MODELS ? {} : { models: MODELS }),
}
const hhmm = (at: number) => new Date(at).toTimeString().slice(0, 5)
const result = (extra: Record<string, unknown> = {}) => {
  echoJoined()
  out({ type: 'result', subtype: 'success', is_error: false, result: '', usage, total_cost_usd: 0.0123, duration_ms: 1500, session_id: sessionId, modelUsage: { [model]: { contextWindow: 200_000 } }, ...extra })
}

let previous = ''
/** Every message's topic so far, oldest first. */
const topics: string[] = []
const textOf = new Map<string, string>()
/** Messages that arrived while a turn ran: Claude Code folds them into it, and the answer covers them. */
let joined: Msg[] = []
let busy = false
/** Claude is writing its last words (no more tool rounds): a message now waits for a turn of its own. */
let late = false
const queue: Msg[] = []

/** The answer's end: replies to any message that joined the turn, then the tag. */
function finish(m: Msg, text: string, status = 'done', extra: Record<string, unknown> = {}) {
  const also = joined.map(j => `\n\n<<reply ${j.topic}>>\nAlso got: ${j.text}`).join('')
  const topics = [{ id: m.topic, status }, ...joined.map(j => ({ id: j.topic, status: 'done' }))]
  joined = []
  say(`${text}${also}\n${tag(topics, extra)}`)
  result()
}

/** FAKE_USABILITY=1: the usability eval's scripted session (fake-usability.ts) answers every message. */
const usability = process.env.FAKE_USABILITY ? await import('./fake-usability.ts') : undefined

async function scenario(m: Msg) {
  const t = m.text.toLowerCase()
  const cwd = process.cwd()
  // Signed out (`auth logout`, or a test's auth.json): what a real Claude Code with no sign-in answers.
  if (configDir ? !existsSync(authFile) || JSON.parse(readFileSync(authFile, 'utf8')).loggedIn === false : existsSync(authFile) && JSON.parse(readFileSync(authFile, 'utf8')).loggedIn === false) {
    out({ type: 'assistant', message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: 'Not logged in · Please run /login' }], usage: { input_tokens: 0, output_tokens: 0 } }, session_id: sessionId, parent_tool_use_id: null, error: 'authentication_failed', is_api_error_message: true })
    return result({ is_error: true, result: 'Not logged in · Please run /login', terminal_reason: 'api_error' })
  }
  if (usability)
    return usability.usability(m, { dir, cwd, sessionId, out, say, tool, toolResult, result: () => result(), tag, release, topics, textOf })
  // /review's ≡ guide me (review-guide.test.ts): the chapters in the tag (one file it doesn't have, two
  // left out: "Other"); "badly", none at all.
  if (t.startsWith('sort the files into chapters')) {
    if (t.includes('badly')) return finish(m, 'I would read the API first, then the UI.')
    const chapters = [
      { title: 'The API', why: 'where codes are checked and applied', files: ['src/api/codes.ts', 'src/api/cart.ts', 'src/ghost.ts'] },
      { title: 'The screens', why: 'what the shopper sees', files: ['src/ui/CodeInput.tsx', 'src/ui/Total.tsx'] },
      { title: 'Storage', why: 'the new table', files: ['src/db/schema.ts', 'src/db/migrate.ts'] },
      { title: 'Tests', why: 'cover both sides', files: ['test/api.test.ts', 'test/ui.test.ts'] },
    ]
    return finish(m, 'Four chapters: the API first, then the screens, storage and the tests.', 'done', { chapters })
  }
  // Notes sent together from /review (review-notes.test.ts): a part for each note, marked with its own
  // id (T5.2); asked for "one answer", one part for the whole message instead.
  if (/^(act on th(ese notes|is note)|one answer)/.test(t) && /\n1\. /.test(m.text)) {
    const notes = m.text.split('\n').filter(l => /^\d+\. /.test(l))
    if (t.includes('one answer')) return finish(m, `<<reply ${m.topic}>>\nDone, all ${notes.length} in one go.`)
    return finish(m, notes.map((l, i) => `<<reply ${m.topic}.${i + 1}>>\nNote ${i + 1} done: ${l.slice(l.indexOf(': ') + 2)}`).join('\n\n'))
  }
  // Notifications (notify-terminals.test.ts): "notify-case ask <question>" replies asking it (its topic
  // on you), "notify-case done <text>" a finished reply, "notify-case perm <what>" a permission for a
  // Bash command described so; "notify-case later …" first waits for release-notify. \t and \e in the
  // text become a tab and an ESC.
  if (t.startsWith('notify-case ')) {
    let [, kind = '', ...rest] = m.text.split(' ')
    if (kind === 'later') {
      await release('notify')
      ;[kind = '', ...rest] = rest
    }
    const text = rest.join(' ').replace(/\\t/g, '\t').replace(/\\e/g, '\x1b')
    if (kind === 'perm') {
      const id = `perm-${Date.now()}`
      out({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'make deploy', description: text } } })
      const allow = await new Promise<boolean>(r => permissions.set(id, r))
      return finish(m, allow ? 'Permission was allowed.' : 'Permission was denied.')
    }
    return finish(m, text, kind === 'ask' ? 'me' : 'done')
  }
  // Claude looks at more of a PR itself (review-ask.test.ts): the folder's file (allowed), then the
  // commit with git, which "Claude has seen" counts.
  if (t.includes('look with git')) {
    tool('lg-1', 'Bash', { command: 'cat src/checkout.ts; git show --stat HEAD | head -20', description: 'Read the code and the commit' })
    toolResult('lg-1', 'commit abc123\n src/checkout.ts | 2 +-')
    return finish(m, 'The expiry check is off by a day.')
  }
  // A reply drafted only in thinking: the tag settles the message, but no text for it arrives.
  if (t.includes('think it only')) {
    say(tag([{ id: m.topic, status: 'done' }]))
    return result()
  }
  // The app asking again for replies that never arrived: each written now.
  if (t.includes('never reached the app')) {
    // "lose my reply" stays lost: its reply goes astray again.
    const ids = (m.text.match(/T\d+/g) ?? []).filter(id => !textOf.get(id)?.includes('lose my reply'))
    if (!ids.length) {
      say(`<<reply T999>>\nThis names the wrong message again.\n${tag([])}`)
      return result()
    }
    say(`${ids.map(id => `<<reply ${id}>>\nHere is the reply to ${id} again.`).join('\n\n')}\n${tag(ids.map(id => ({ id, status: 'done' })))}`)
    return result()
  }
  // A burst answered at once: a short part for every message so far, one long, and one that asks.
  if (t.includes('short answers')) {
    const parts = topics.map((id, i) => `<<reply ${id}>>\nShort answer ${i + 1}.`)
    parts.push(`<<reply ${m.topic}>>\n${Array.from({ length: 4 }, (_, i) => `Long line ${i + 1} of the last answer.`).join('\n\n')}`)
    say(`${parts.join('\n\n')}\n${tag([...topics.map(id => ({ id, status: 'done' })), { id: m.topic, status: 'done' }])}`)
    return result()
  }
  if (t.includes('please split')) {
    say(`<<reply ${previous}>>\nMore about your first message: part one.\n\n<<reply ${m.topic}>>\nAnd this part answers the split request.\n${tag([{ id: previous, status: 'done' }, { id: m.topic, status: 'done' }])}`)
    return result()
  }
  // Many small deltas in a row (a fast model): the app paints them at its own pace, not one frame each.
  if (t.includes('flood of words')) {
    for (let i = 0; i < 300; i++) {
      out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: `w${i} ` } } })
      await sleep(2)
    }
    out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'last-word' } } })
    await release('flood')
    return finish(m, 'The flood is over.')
  }
  if (t.includes('stream')) {
    for (const piece of ['Streaming ', 'the answer ', 'slowly']) {
      out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: piece } } })
      await sleep(60)
    }
    out({ type: 'stream_event', parent_tool_use_id: 'x', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'agent words' } } })
    out({ type: 'stream_event', event: { type: 'message_delta', usage: { output_tokens: 77 } } })
    await release('stream')
    return finish(m, 'Streaming the answer slowly, now finished.')
  }
  // The last tool round is over, Claude is writing its answer: a message sent now isn't folded into
  // this turn. Claude Code runs it as a turn of its own after this one (echoed when it starts).
  if (t.includes('wrap up late')) {
    tool('wrap-1', 'Bash', { command: 'make', description: 'Build it' })
    toolResult('wrap-1', 'ok')
    late = true
    await release('wrap')
    late = false
    return finish(m, 'Wrapped up the build.')
  }
  if (t.includes('run a tool')) {
    tool('tool-1', 'Bash', { command: 'echo hi\necho there', description: 'Say hi' })
    toolResult('tool-1', 'hi\nthere')
    say('Now reading the readme.')
    tool('tool-2', 'Read', { file_path: `${cwd}/README.md` })
    toolResult('tool-2', [{ type: 'text', text: '# Readme' }])
    tool('tool-3', 'Grep', { pattern: 'TODO' })
    toolResult('tool-3', 'no matches', true)
    for (const [i, [name, input]] of ([
      ['Glob', { pattern: '**/*.ts' }], ['WebFetch', { url: 'https://example.com' }], ['WebSearch', { query: 'clued' }],
      ['TodoWrite', { todos: [] }], ['Skill', { skill: 'review' }], ['mcp__github__get_issue', { n: 1 }],
    ] as const).entries()) {
      tool(`tool-x${i}`, name, input)
      toolResult(`tool-x${i}`, 'ok')
    }
    return finish(m, 'Ran the tools.')
  }
  if (t.includes('make the artifacts')) {
    // What the Artifacts tab and the PRs section list: a screenshot, a document Write created (and one
    // in code, and one it only edited), a file a command created, a PR gh opened; then a reply with an
    // image, a chart, a Mermaid diagram, a claude.ai page, a result link, a reference link and the PR's link.
    const png = readFileSync(`${dir}/shot.png`)
    writeFileSync(`${cwd}/chart.png`, png)
    writeFileSync(`${cwd}/shot-copy.png`, png)
    tool('art-1', 'mcp__playwright__browser_take_screenshot', { filename: 'home.png' })
    toolResult('art-1', [{ type: 'text', text: 'Took a screenshot' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } }])
    mkdirSync(`${cwd}/docs`, { recursive: true })
    writeFileSync(`${cwd}/docs/report.md`, '# Report\n'.repeat(200))
    tool('art-2', 'Write', { file_path: `${cwd}/docs/report.md`, content: '# Report' })
    toolResult('art-2', `File created successfully at: ${cwd}/docs/report.md`, false, undefined, { type: 'create', filePath: `${cwd}/docs/report.md` })
    mkdirSync(`${cwd}/src`, { recursive: true })
    writeFileSync(`${cwd}/src/gen.md`, 'generated')
    tool('art-3', 'Write', { file_path: `${cwd}/src/gen.md`, content: 'generated' })
    toolResult('art-3', 'File created successfully', false, undefined, { type: 'create' })
    tool('art-4', 'Write', { file_path: `${cwd}/notes.txt`, content: 'edited' })
    toolResult('art-4', 'The file has been updated.', false, undefined, { type: 'update' })
    tool('art-5', 'Bash', { command: 'python3 tally.py > summary.csv', description: 'Tally the runs' })
    writeFileSync(`${cwd}/summary.csv`, 'run,p95\n1,138\n')
    toolResult('art-5', '')
    tool('art-6', 'Bash', { command: 'gh pr create --title "Reject expired coupon codes" --fill', description: 'Open the PR' })
    toolResult('art-6', 'https://github.com/acme/shop/pull/164\n')
    return finish(m, `Checkout talks to the coupon service:\n\n![Checkout and coupons](${cwd}/shot-copy.png)\n\n![Throughput chart](${cwd}/chart.png)\n\nA code moves through these states:\n\n\`\`\`mermaid\nstateDiagram-v2\n  Issued --> Applied\n\`\`\`\n\nHere's the page: [Coupon rules](https://claude.ai/code/artifact/abc123)\n\nLoad test report: https://perf.example.dev/runs/2041\n\nSee https://k6.io/docs for how thresholds work.\n\nOpened PR #164: https://github.com/acme/shop/pull/164`)
  }
  if (t.includes('take a screenshot')) {
    // A browser tool's screenshot, as Claude Code gives it: text and the image, base64, in the result.
    tool('shot-1', 'mcp__browser__take_screenshot', { fullPage: false })
    toolResult('shot-1', [{ type: 'text', text: 'Took a screenshot of the page' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: readFileSync(`${dir}/shot.png`).toString('base64') } }])
    return finish(m, 'The page looks right.')
  }
  if (t.includes('edit a file')) {
    tool('edit-1', 'Edit', { file_path: `${cwd}/notes.txt`, old_string: 'old line\nkeep me', new_string: 'new line\nkeep me' })
    toolResult('edit-1', 'ok')
    tool('edit-2', 'Write', { file_path: `${cwd}/fresh.txt`, content: 'brand new file' })
    toolResult('edit-2', 'ok')
    tool('edit-3', 'MultiEdit', { file_path: `${cwd}/multi.txt`, edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd' }] })
    toolResult('edit-3', 'ok')
    tool('edit-4', 'NotebookEdit', { notebook_path: `${cwd}/nb.ipynb`, new_source: 'print(1)' })
    toolResult('edit-4', 'ok')
    const long = Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n')
    tool('edit-5', 'Bash', { command: 'seq 60', description: 'Count to sixty' })
    toolResult('edit-5', long)
    return finish(m, 'Edited the files.')
  }
  if (/need (long )?permission/.test(t)) {
    const id = `perm-${Date.now()}`
    // "long": a command too long to show whole.
    const command = t.includes('long') ? Array.from({ length: 30 }, (_, i) => `echo line ${i}`).join('\n') : 'rm -rf /tmp/fake-target'
    out({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command, description: 'Remove the fake target' } } })
    const allow = await new Promise<boolean>(r => permissions.set(id, r))
    return finish(m, allow ? 'Permission was allowed.' : 'Permission was denied.')
  }
  if (t.includes('ask me')) return finish(m, 'I can do it two ways. Which one do you want?', 'me')
  // AskUserQuestion: Claude Code asks the app for permission to run it, and the answers come back
  // in the tool's input.
  if (t.includes('offer choices')) {
    // "later": the card comes once the test writes release-ask.
    if (t.includes('later')) while (!existsSync(`${dir}/release-ask`)) await sleep(40)
    const id = `ask-${Date.now()}`
    const questions = [
      { question: 'Which database should we use?', header: 'Database', multiSelect: false, options: [
        { label: 'Postgres', description: 'Relational, the usual pick' }, { label: 'SQLite', description: 'One file, no server' },
      ] },
      { question: 'Which extras do you want?', header: 'Extras', multiSelect: true, options: [
        { label: 'Backups', description: '' }, { label: 'Metrics', description: 'Dashboards' }, { label: 'Logs', description: '' },
      ] },
    ]
    tool('askq-1', 'AskUserQuestion', { questions })
    out({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions } } })
    const r = await new Promise<any>(res => asks.set(id, res))
    if (r?.behavior !== 'allow') {
      toolResult('askq-1', r?.message ?? 'denied', true)
      return finish(m, `No answer: ${r?.message}`)
    }
    const answers: Record<string, string> = r.updatedInput?.answers ?? {}
    toolResult('askq-1', Object.entries(answers).map(([q, a]) => `"${q}"="${a}"`).join(', '))
    return finish(m, `You chose: ${Object.values(answers).join(' / ')}`)
  }
  // Scheduled jobs, in the shapes Claude Code 2.1 streams: a recurring cron, a /loop wakeup, and a
  // one-off reminder an agent sets up. On release-fire the cron fires: a command_lifecycle event,
  // then a turn of Claude's own with no user message.
  // A crontab line, as Claude adds one in its shell: the fake crontab on PATH (the harness's) runs, as
  // the Bash call would run the real one. The turn waits (release-cron) before its answer, so the
  // panel can be looked at while Claude works.
  if (t.includes('add a system cron')) {
    const cmd = "(crontab -l 2>/dev/null; echo '*/10 * * * * /tmp/sync.sh --quiet') | crontab -"
    tool('cron-sh', 'Bash', { command: cmd, description: 'Add a crontab line' })
    let had = ''
    try {
      had = execFileSync('crontab', ['-l'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    } catch {}
    execFileSync('crontab', ['-'], { input: `${had}*/10 * * * * /tmp/sync.sh --quiet\n` })
    toolResult('cron-sh', '')
    await release('cron', 20_000)
    return finish(m, 'Added it to your crontab.')
  }
  if (t.includes('schedule jobs')) {
    const now = Date.now()
    const next = Math.floor(now / 300_000) * 300_000 + 300_000 + 13_000
    tool('cron-1', 'CronCreate', { cron: '*/5 * * * *', recurring: true, prompt: 'Check the deploy and tell me if it is green.' })
    toolResult('cron-1', `Scheduled recurring job a1b2c3d4 (Every 5 minutes). Next run: ${hhmm(next)}. Session-only (not written to disk, dies when Claude exits). Auto-expires after 30 days. Use CronDelete to cancel sooner.`, false, undefined,
      { id: 'a1b2c3d4', humanSchedule: 'Every 5 minutes', recurring: true, durable: false, nextFireAt: next, maxAgeMs: 2_592_000_000 })
    const wake = now + 600_000
    tool('wake-1', 'ScheduleWakeup', { delaySeconds: 600, prompt: 'Look at the build again.', reason: 'waiting for CI to finish', noop: false })
    toolResult('wake-1', `Next wakeup scheduled for ${hhmm(wake)}:00 (in 600s). If you owe the user a status update this tick, write it now as ordinary response text; then end the turn — the harness re-invokes you when the wakeup fires or a task-notification arrives.`, false, undefined,
      { scheduledFor: wake, clampedDelaySeconds: 600, wasClamped: false })
    tool('agent-s', 'Agent', { description: 'Plan the release', subagent_type: 'Plan', prompt: 'Plan the release.' })
    const at = new Date(now + 3 * 3_600_000)
    tool('cron-2', 'CronCreate', { cron: `${at.getMinutes()} ${at.getHours()} ${at.getDate()} ${at.getMonth() + 1} *`, recurring: false, prompt: 'Remind the user to tag the release.' }, 'agent-s')
    toolResult('cron-2', `Scheduled one-shot job e5f6a7b8. Next run: ${hhmm(at.getTime())}. Session-only (not written to disk, dies when Claude exits).`, false, 'agent-s',
      { id: 'e5f6a7b8', humanSchedule: 'Once', recurring: false, durable: false, nextFireAt: at.getTime() })
    toolResult('agent-s', 'Planned the release.')
    finish(m, 'Scheduled them.')
    if (await release('fire', 60_000)) {
      out({ type: 'command_lifecycle', command_uuid: 'cmd-1', state: 'started', wakeup_source: 'schedule_wakeup' })
      init()
      say('The deploy is green.')
      result()
      out({ type: 'command_lifecycle', command_uuid: 'cmd-1', state: 'completed' })
    }
    return
  }
  // Asked to cancel one (the job view's ✕ cancel): CronDelete, as Claude would.
  const cancel = t.match(/cancel the scheduled job ([0-9a-z]+)/)
  if (cancel) {
    tool('del-1', 'CronDelete', { id: cancel[1] })
    toolResult('del-1', `Cancelled job ${cancel[1]}.`, false, undefined, { id: cancel[1] })
    return finish(m, `Deleted job ${cancel[1]}.`)
  }
  if (t.includes('start agents')) {
    tool('agent-1', 'Agent', { description: 'Explore the code', subagent_type: 'Explore', prompt: 'Look around the code.' })
    out({ type: 'system', subtype: 'task_started', task_id: 'task-1', tool_use_id: 'agent-1', description: 'Explore the code' })
    tool('sub-1', 'Grep', { pattern: 'main' }, 'agent-1')
    out({ type: 'assistant', parent_tool_use_id: 'agent-1', message: { content: [{ type: 'text', text: 'Looking for main.' }] } })
    toolResult('sub-1', 'app/main.ts', false, 'agent-1')
    out({ type: 'system', subtype: 'task_progress', task_id: 'task-1', last_tool_name: 'Grep' })
    await release('agents', 20_000)
    toolResult('agent-1', 'Found the main file.')
    return finish(m, 'The agent found the main file.')
  }
  // Claude thinks a while, then starts an agent: a message sent meanwhile isn't Claude's yet (not
  // echoed), so the agent isn't working for it.
  if (t.includes('delegate after a wait')) {
    await release('delegate', 20_000)
    tool('dl-1', 'Agent', { description: 'Delegated job', subagent_type: 'general-purpose', prompt: 'Do it.', run_in_background: true })
    toolResult('dl-1', 'Async agent launched successfully. agentId: dl-9')
    return finish(m, 'Delegated it.', 'claude')
  }
  // A helper agent that runs and finishes in the turn; then another message of yours. On
  // release-nudge Claude, in a turn of its own (no message of yours), sends the helper more to do.
  if (t.startsWith('start helper one')) {
    tool('hp-1', 'Agent', { description: 'Helper one', subagent_type: 'general-purpose', prompt: 'Help.' })
    toolResult('hp-1', 'Helped. agentId: helper-one')
    return finish(m, 'Helper one finished.', 'claude')
  }
  if (t.startsWith('meanwhile, an unrelated note')) {
    finish(m, 'Noted.', 'done')
    if (!(await release('nudge', 20_000))) return
    tool('nudge-1', 'SendMessage', { to: 'helper-one', message: 'One more thing for you.' })
    toolResult('nudge-1', 'Message sent to helper-one.')
    say('Sent helper one more to do.')
    return result()
  }
  // A background agent for this message; the next message runs a quick background command of its own.
  // On release-wj-end the agent ends and Claude, in a turn of its own, writes about it without a
  // <<reply>> line, then a part with one for the quick command's message.
  if (t.startsWith('start a watched job')) {
    tool('wj-1', 'Agent', { description: 'Watched job', subagent_type: 'general-purpose', prompt: 'Watch the job.', run_in_background: true })
    toolResult('wj-1', 'Async agent launched successfully. agentId: wj-7')
    return finish(m, 'Started the watched job.', 'claude')
  }
  if (t.startsWith('meanwhile, a quick command')) {
    const watched = topics.at(-1)!
    tool('qc-1', 'Bash', { command: 'true', description: 'Quick check', run_in_background: true })
    toolResult('qc-1', 'Command running in background with ID: bqc1. Output is being written to: /tmp/bqc1.output.', false, undefined, { backgroundTaskId: 'bqc1' })
    out({ type: 'system', subtype: 'task_notification', task_id: 'bqc1', tool_use_id: 'qc-1', status: 'completed', summary: 'Background command "Quick check" completed (exit code 0)' })
    // Claude is told of its end with its next step's result.
    tool('qc-2', 'Read', { file_path: `${cwd}/README.md` })
    toolResult('qc-2', '# Readme')
    finish(m, 'Ran the quick check.')
    if (!(await release('wj-end', 20_000))) return
    out({ type: 'system', subtype: 'task_notification', task_id: 'wj-7', tool_use_id: 'wj-1', status: 'completed', summary: 'Watched job finished' })
    say(`The watched job is done.\n\n<<reply ${m.topic}>>\nThe quick check passed too.\n${tag([{ id: watched, status: 'done' }])}`)
    return result()
  }
  // A background shell command, as Claude Code runs one: the Bash call, its task_started, the result
  // naming its id and output file; output appended on release-bsh-more; on release-bsh-end its last
  // line, task_updated and task_notification, and Claude's follow-up in a turn of its own.
  // A reply streamed while a message you sent meanwhile is taken in (its echo comes mid-stream), whose
  // whole text block Claude Code then drops before the next tool call: only the deltas carry it.
  if (t.includes('block dropped mid-echo')) {
    tool('ds-1', 'Bash', { command: 'make', description: 'Make it' })
    await release('ds', 20_000)
    // The echo of the message sent meanwhile: held back until the reply has begun streaming.
    const held = unechoed
    unechoed = []
    toolResult('ds-1', 'ok')
    const delta = (text: string) => out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } })
    delta(`<<reply ${previous}>>\nThat earlier one `)
    await sleep(80)
    unechoed = held
    echoJoined()
    await sleep(80)
    delta(`needs your pick: red or blue?\n${tag([{ id: previous, status: 'me' }])}`)
    await sleep(80)
    tool('ds-2', 'Read', { file_path: `${cwd}/README.md` })
    toolResult('ds-2', '# Readme')
    return finish(m, `<<reply ${m.topic}>>\nMade it.`)
  }
  // Every kind of turn Claude starts by itself, streamed and also written to the session file as
  // Claude Code writes it, so a test can resume and compare: an end told mid-turn (with a tool
  // result: no turn of its own), one that came after the last tool result (its own turn once this one
  // ends), an agent's and a command's ends told at once while idle, that agent continued and ending
  // again with nothing new to say (a turn with no text), then again with two parts and their tags,
  // and a scheduled job firing.
  if (t.includes('follow-up kinds')) {
    mkdirSync(dirname(sessionFile(sessionId)), { recursive: true })
    const rec = (o: Record<string, unknown>) => appendFileSync(sessionFile(sessionId), JSON.stringify({ sessionId, isSidechain: false, timestamp: new Date().toISOString(), ...o }) + '\n')
    const recUser = (content: unknown, extra: Record<string, unknown> = {}) => rec({ type: 'user', message: { role: 'user', content }, ...extra })
    const recSaid = (content: unknown[], stop: string) => rec({ type: 'assistant', message: { role: 'assistant', content, stop_reason: stop } })
    const notice = (task: string, toolUse: string, summary: string) => `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${toolUse}</tool-use-id>\n<status>completed</status>\n<summary>${summary}</summary>\n</task-notification>`
    const ended = (task: string, toolUse: string, summary: string) => out({ type: 'system', subtype: 'task_notification', task_id: task, tool_use_id: toolUse, status: 'completed', summary })
    const call = (id: string, name: string, input: Record<string, unknown>, text: string, data?: unknown) => {
      tool(id, name, input)
      recSaid([{ type: 'tool_use', id, name, input }], 'tool_use')
      toolResult(id, text, false, undefined, data)
      recUser([{ type: 'tool_result', tool_use_id: id, content: text }])
    }
    const words = (text: string) => {
      say(text)
      recSaid([{ type: 'text', text }], 'end_turn')
    }
    recUser(m.raw.message.content)
    call('fk-a', 'Agent', { description: 'Helper', subagent_type: 'general-purpose', prompt: 'Help.', run_in_background: true }, 'Async agent launched successfully.\nagentId: afk1')
    out({ type: 'system', subtype: 'task_started', task_id: 'afk1', tool_use_id: 'fk-a', description: 'Helper', task_type: 'local_agent', is_backgrounded: true })
    for (const n of [1, 2, 3]) {
      tool(`fk-s${n}`, 'Bash', { command: `step ${n}`, description: `Step ${n}`, run_in_background: true })
      recSaid([{ type: 'tool_use', id: `fk-s${n}`, name: 'Bash', input: { command: `step ${n}`, description: `Step ${n}`, run_in_background: true } }], 'tool_use')
      out({ type: 'system', subtype: 'task_started', task_id: `bfk${n}`, tool_use_id: `fk-s${n}`, description: `Step ${n}`, task_type: 'local_bash', is_backgrounded: true })
      const started = `Command running in background with ID: bfk${n}. Output is being written to: /tmp/bfk${n}.output.`
      toolResult(`fk-s${n}`, started, false, undefined, { backgroundTaskId: `bfk${n}` })
      recUser([{ type: 'tool_result', tool_use_id: `fk-s${n}`, content: started }])
    }
    // Step 1 ends mid-turn: told with the next tool result.
    ended('bfk1', 'fk-s1', 'Background command "Step 1" completed (exit code 0)')
    call('fk-r', 'Read', { file_path: `${cwd}/README.md` }, '# Readme')
    rec({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: notice('bfk1', 'fk-s1', 'Background command "Step 1" completed (exit code 0)') } })
    // Step 2 ends after the last tool result: told once this turn ends, in a turn of its own.
    ended('bfk2', 'fk-s2', 'Background command "Step 2" completed (exit code 0)')
    words(`<<reply ${m.topic}>>\nStarted the work.\n${tag([{ id: m.topic, status: 'claude' }])}`)
    result()
    await sleep(150)
    recUser(notice('bfk2', 'fk-s2', 'Background command "Step 2" completed (exit code 0)'))
    words(`<<reply ${m.topic}>>\nStep 2 finished.\n${tag([{ id: m.topic, status: 'claude' }])}`)
    result()
    await sleep(150)
    // The agent and step 3 end while Claude is idle: one notification tells both.
    ended('afk1', 'fk-a', 'Helper finished')
    ended('bfk3', 'fk-s3', 'Background command "Step 3" completed (exit code 0)')
    recUser(`${notice('afk1', 'fk-a', 'Helper finished')}\n${notice('bfk3', 'fk-s3', 'Background command "Step 3" completed (exit code 0)')}`)
    words(`<<reply ${m.topic}>>\nThe helper and step 3 are done.\n${tag([{ id: m.topic, status: 'claude' }])}`)
    result()
    await sleep(150)
    // Continued, the agent ends again: nothing new, so no text at all.
    ended('afk1', 'fk-a', 'Helper finished again')
    recUser(notice('afk1', 'fk-a', 'Helper finished again'))
    recSaid([{ type: 'thinking', thinking: '' }], 'end_turn')
    result()
    await sleep(150)
    // And again: two parts, each with its own tag; the second settles the message before this one.
    ended('afk1', 'fk-a', 'Helper finished a third time')
    recUser(notice('afk1', 'fk-a', 'Helper finished a third time'))
    words(`<<reply ${m.topic}>>\nThe helper's third run is in.\n${tag([{ id: m.topic, status: 'claude' }])}\n\n<<reply ${previous}>>\nWhich name do you want?\n${tag([{ id: previous, status: 'me' }])}`)
    result()
    await sleep(150)
    // A job fires, not near a minute's end (its turn is keyed by the minute, live and from the file).
    while (Date.now() % 60_000 > 55_000) await sleep(100)
    recUser('Check the build.', { isMeta: true, turnOrigin: 'scheduled' })
    out({ type: 'command_lifecycle', command_uuid: 'cmd-fk', state: 'started', wakeup_source: 'schedule_wakeup' })
    words(`<<reply ${m.topic}>>\nThe job ran.\n${tag([{ id: m.topic, status: 'done' }])}`)
    result()
    return
  }
  // A proposal in a turn Claude starts by itself (its build ended): no question mark, the topic on the
  // user. A 👍 on it is a yes, as on any proposal.
  if (t.includes('propose after a notice')) {
    tool('pn-1', 'Bash', { command: 'npm run build', description: 'Build it', run_in_background: true })
    out({ type: 'system', subtype: 'task_started', task_id: 'bpn1', tool_use_id: 'pn-1', description: 'Build it', task_type: 'local_bash', is_backgrounded: true })
    toolResult('pn-1', 'Command running in background with ID: bpn1. Output is being written to: /tmp/bpn1.output.', false, undefined, { backgroundTaskId: 'bpn1' })
    out({ type: 'system', subtype: 'task_notification', task_id: 'bpn1', tool_use_id: 'pn-1', status: 'completed', summary: 'Background command "Build it" completed (exit code 0)' })
    say(`<<reply ${m.topic}>>\nThe build is running.\n${tag([{ id: m.topic, status: 'claude' }])}`)
    result()
    await sleep(150)
    say(`<<reply ${m.topic}>>\nThe build passed. I can merge it when you say.\n${tag([{ id: m.topic, status: 'me' }])}`)
    result()
    return
  }
  if (t.includes('start a background command')) {
    const file = `${dir}/tasks/bsh42.output`
    mkdirSync(dirname(file), { recursive: true })
    tool('bc-1', 'Bash', { command: 'npm test -- --slow', description: 'Run the slow tests', run_in_background: true })
    out({ type: 'system', subtype: 'task_started', task_id: 'bsh42', tool_use_id: 'bc-1', description: 'Run the slow tests', task_type: 'local_bash', is_backgrounded: true })
    writeFileSync(file, 'test 1 ok\n')
    toolResult('bc-1', `Command running in background with ID: bsh42. Output is being written to: ${file}. You will be notified when it completes. To check interim output, use Read on that file path.`, false, undefined, { stdout: '', stderr: '', interrupted: false, isImage: false, noOutputExpected: false, backgroundTaskId: 'bsh42' })
    finish(m, 'Started the slow tests in the background.', 'claude')
    if (!(await release('bsh-more', 20_000))) return
    appendFileSync(file, 'test 2 ok\nprogress 10%\rprogress 100%\n')
    if (!(await release('bsh-end', 20_000))) return
    appendFileSync(file, 'all 2 passed\n')
    out({ type: 'system', subtype: 'task_updated', task_id: 'bsh42', patch: { status: 'completed', end_time: Date.now() } })
    out({ type: 'system', subtype: 'task_notification', task_id: 'bsh42', tool_use_id: 'bc-1', description: 'Run the slow tests', status: 'completed', output_file: file, summary: 'Background command "Run the slow tests" completed (exit code 0)' })
    say(`<<reply ${m.topic}>>\nThe slow tests passed.\n${tag([{ id: m.topic, status: 'done' }])}`)
    return result()
  }
  // Background commands that end otherwise: one fails (exit 2), one with no description is stopped
  // (TaskStop), a foreground one runs past its timeout and is moved to the background, and one the
  // user refused never runs.
  if (t.includes('more commands')) {
    const file = (id: string) => `${dir}/tasks/${id}.output`
    mkdirSync(`${dir}/tasks`, { recursive: true })
    const started = (id: string) => `Command running in background with ID: ${id}. Output is being written to: ${file(id)}. You will be notified when it completes.`
    tool('bf-1', 'Bash', { command: 'make lint', description: 'Lint everything', run_in_background: true })
    writeFileSync(file('bfail1'), 'lint: 3 errors\n')
    toolResult('bf-1', started('bfail1'), false, undefined, { backgroundTaskId: 'bfail1' })
    tool('bs-1', 'Bash', { command: 'npm run dev', run_in_background: true })
    writeFileSync(file('bstop2'), 'listening on 3000\n')
    toolResult('bs-1', started('bstop2'))
    tool('bm-1', 'Bash', { command: 'sleep 999', description: 'Wait a long time' })
    toolResult('bm-1', `Command did not complete within its 120s timeout and was moved to the background (ID: bmove3). Output is being written to: ${file('bmove3')}. You will be notified when it completes.`)
    tool('be-1', 'Bash', { command: 'rm -rf build', description: 'Clean the build', run_in_background: true })
    toolResult('be-1', 'The user refused this.', true)
    out({ type: 'system', subtype: 'task_notification', task_id: 'bfail1', tool_use_id: 'bf-1', status: 'failed', output_file: file('bfail1'), summary: 'Background command "Lint everything" failed with exit code 2' })
    tool('ts-1', 'TaskStop', { task_id: 'bstop2' })
    toolResult('ts-1', JSON.stringify({ message: 'Successfully stopped task: bstop2 (npm run dev)', task_id: 'bstop2', task_type: 'local_bash' }))
    return finish(m, 'The lint failed, and I stopped the dev server.')
  }
  // An agent's own background command (its step, streamed with the agent's id) that fails, then the agent ends.
  if (t.includes('agent runs a command')) {
    const file = `${dir}/tasks/bagent9.output`
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, 'build broke\n')
    tool('ar-1', 'Agent', { description: 'Build helper', subagent_type: 'general-purpose', prompt: 'Build the app.' })
    out({ type: 'system', subtype: 'task_started', task_id: 'ar-task', tool_use_id: 'ar-1', description: 'Build helper' })
    tool('ar-b1', 'Bash', { command: 'make build', description: 'Build the app', run_in_background: true }, 'ar-1')
    toolResult('ar-b1', `Command running in background with ID: bagent9. Output is being written to: ${file}. You will be notified when it completes.`, false, 'ar-1', { backgroundTaskId: 'bagent9' })
    out({ type: 'system', subtype: 'task_notification', task_id: 'bagent9', tool_use_id: 'ar-b1', status: 'failed', output_file: file, summary: 'Background command "Build the app" failed with exit code 1' })
    toolResult('ar-1', 'The build failed.')
    return finish(m, 'The build helper says the build failed.')
  }
  // An agent that stops its turn with its own background command still running (Claude Code 2.1.33x):
  // the task_notification of its stop says "completed" with its own words as the summary, while
  // background_tasks_changed still lists its command (its parent: the agent); Claude's turn on it
  // starts with the <task-notification> that says it waits. CI ends (only its transcript says so),
  // Claude Code wakes it (task_started again), it merges, and its next stop is its end.
  if (t.includes('agent waits on its own work')) {
    const file = `${claudeHome}/projects/${process.cwd().replace(/[^a-zA-Z0-9]/g, '-')}/${sessionId}/subagents/agent-wo-7.jsonl`
    mkdirSync(dirname(file), { recursive: true })
    const line = (o: unknown) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), isSidechain: true, ...(o as object) }) + '\n')
    const output = `${dir}/tasks/bwo1.output`
    mkdirSync(`${dir}/tasks`, { recursive: true })
    writeFileSync(output, '')
    tool('wo-1', 'Agent', { description: 'Land the PR', subagent_type: 'general-purpose', prompt: 'Land PR 9 once CI is green.', run_in_background: true })
    out({ type: 'system', subtype: 'task_started', task_id: 'wo-7', tool_use_id: 'wo-1', description: 'Land the PR', task_type: 'local_agent', is_backgrounded: true })
    toolResult('wo-1', 'Async agent launched successfully. agentId: wo-7')
    line({ type: 'user', message: { content: 'Land PR 9 once CI is green.' } })
    line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'wo-b1', name: 'Bash', input: { command: 'gh pr checks 9 --watch', description: 'Watch CI', run_in_background: true } }] } })
    out({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'wo-7', task_type: 'local_agent', description: 'Land the PR' }, { task_id: 'bwo1', task_type: 'local_bash', description: 'Watch CI', parent_task_id: 'wo-7' }] })
    out({ type: 'system', subtype: 'task_started', task_id: 'bwo1', tool_use_id: 'wo-b1', description: 'Watch CI', task_type: 'local_bash', is_backgrounded: true, owned_by_subagent: true, parent_task_id: 'wo-7' })
    line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'wo-b1', content: `Command running in background with ID: bwo1. Output is being written to: ${output}. You will be notified when it completes.` }] } })
    finish(m, 'Started the PR helper.', 'claude')
    await release('wo-stop', 20_000)
    line({ type: 'assistant', message: { content: [{ type: 'text', text: "I'll wait for CI to finish." }] } })
    out({ type: 'system', subtype: 'task_notification', task_id: 'wo-7', tool_use_id: 'wo-1', status: 'completed', output_file: '', summary: "I'll wait for CI to finish." })
    out({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'bwo1', task_type: 'local_bash', description: 'Watch CI', parent_task_id: 'wo-7' }] })
    out({ type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: agentNotice('wo-7', 'wo-1', 'Land the PR', "I'll wait for CI to finish.", true) } })
    say('Noted: the PR helper waits on CI.')
    result()
    await release('wo-ci', 20_000)
    appendFileSync(output, 'All checks were successful\n\n[exited with code 0]\n')
    line({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: `<task-notification>\n<task-id>bwo1</task-id>\n<tool-use-id>wo-b1</tool-use-id>\n<output-file>${output}</output-file>\n<status>completed</status>\n<summary>Background command "Watch CI" completed (exit code 0)</summary>\n</task-notification>` } })
    out({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'wo-7', task_type: 'local_agent', description: 'Land the PR' }] })
    out({ type: 'system', subtype: 'task_started', task_id: 'wo-7', tool_use_id: 'wo-1', description: 'Land the PR', task_type: 'local_agent', is_backgrounded: true })
    line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'wo-s2', name: 'Bash', input: { command: 'gh pr merge 9 --squash', description: 'Merge PR 9' } }] } })
    line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'wo-s2', content: 'Merged.' }] } })
    await release('wo-done', 20_000)
    line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Merged PR 9.' }] } })
    out({ type: 'system', subtype: 'task_notification', task_id: 'wo-7', tool_use_id: 'wo-1', status: 'completed', output_file: '', summary: 'Merged PR 9.' })
    out({ type: 'system', subtype: 'background_tasks_changed', tasks: [] })
    out({ type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: agentNotice('wo-7', 'wo-1', 'Land the PR', 'Merged PR 9.', false) } })
    say(`<<reply ${m.topic}>>\nPR 9 is merged.\n${tag([{ id: m.topic, status: 'done' }])}`)
    return result()
  }
  // An agent whose stop Claude Code marks as a wait only in the notice Claude gets (no command of its
  // own the app knows of): its task_notification alone looks like its end. Claude then sends it a
  // message (SendMessage), which wakes it, and its next stop is its end.
  if (t.includes('agent says it waits')) {
    const file = `${claudeHome}/projects/${process.cwd().replace(/[^a-zA-Z0-9]/g, '-')}/${sessionId}/subagents/agent-wn-4.jsonl`
    mkdirSync(dirname(file), { recursive: true })
    const line = (o: unknown) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), isSidechain: true, ...(o as object) }) + '\n')
    tool('wn-1', 'Agent', { description: 'Run the evals', subagent_type: 'general-purpose', prompt: 'Run the evals and report the pass rate.', run_in_background: true })
    toolResult('wn-1', 'Async agent launched successfully. agentId: wn-4')
    line({ type: 'user', message: { content: 'Run the evals and report the pass rate.' } })
    finish(m, 'Started the eval runner.', 'claude')
    await release('wn-stop', 20_000)
    line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Waiting on the eval run.\nIt takes about ten minutes.' }] } })
    out({ type: 'system', subtype: 'task_notification', task_id: 'wn-4', tool_use_id: 'wn-1', status: 'completed', output_file: '', summary: 'Waiting on the eval run.\nIt takes about ten minutes.' })
    await release('wn-notice', 20_000)
    out({ type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: agentNotice('wn-4', 'wn-1', 'Run the evals', 'Waiting on the eval run.\nIt takes about ten minutes.', true) } })
    say('The eval runner waits on its run.')
    result()
    await release('wn-send', 20_000)
    tool('wn-sm', 'SendMessage', { to: 'wn-4', summary: 'Report the pass rate', message: 'Report the pass rate when the run ends.' })
    toolResult('wn-sm', 'Message sent to wn-4.')
    line(agentLines.sent('Report the pass rate when the run ends.'))
    say('Asked it for the pass rate.')
    result()
    await release('wn-done', 20_000)
    out({ type: 'system', subtype: 'task_notification', task_id: 'wn-4', tool_use_id: 'wn-1', status: 'completed', output_file: '', summary: 'Pass rate 92%.' })
    say(`<<reply ${m.topic}>>\nThe evals pass at 92%.\n${tag([{ id: m.topic, status: 'done' }])}`)
    return result()
  }
  // A background agent's own background commands, as Claude Code 2.1 shows them: each one's
  // task_started (owned by the agent, its parent), but the end of the first reaches only the agent,
  // written in its transcript as a mid-turn attachment. The second it leaves running when it ends:
  // Claude Code still lists it as live.
  if (t.includes('agent waits on ci')) {
    tool('aw-1', 'Agent', { description: 'Merge helper', subagent_type: 'general-purpose', prompt: 'Merge it after CI.', run_in_background: true })
    out({ type: 'system', subtype: 'task_started', task_id: 'aw-3', tool_use_id: 'aw-1', description: 'Merge helper', task_type: 'local_agent', is_backgrounded: true })
    toolResult('aw-1', 'Async agent launched successfully. agentId: aw-3')
    finish(m, 'Started the merge helper.', 'claude')
    const file = `${claudeHome}/projects/${process.cwd().replace(/[^a-zA-Z0-9]/g, '-')}/${sessionId}/subagents/agent-aw-3.jsonl`
    mkdirSync(dirname(file), { recursive: true })
    const line = (o: unknown) => appendFileSync(file, JSON.stringify(o) + '\n')
    const output = (id: string) => `${dir}/tasks/${id}.output`
    mkdirSync(`${dir}/tasks`, { recursive: true })
    line({ type: 'user', isSidechain: true, message: { content: 'Merge it after CI.' } })
    for (const [id, task, command, description] of [['aw-b1', 'bci1', 'gh pr checks 7 --watch', 'Wait for CI'], ['aw-b2', 'bsrv2', 'npm run serve', 'Serve the docs']] as const) {
      writeFileSync(output(task), '')
      line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command, description, run_in_background: true } }] } })
      out({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'aw-3', task_type: 'local_agent', description: 'Merge helper' }, { task_id: 'bci1', task_type: 'local_bash', description: 'Wait for CI', parent_task_id: 'aw-3' }, ...(task === 'bsrv2' ? [{ task_id: 'bsrv2', task_type: 'local_bash', description: 'Serve the docs', parent_task_id: 'aw-3' }] : [])] })
      out({ type: 'system', subtype: 'task_started', task_id: task, tool_use_id: id, description, task_type: 'local_bash', is_backgrounded: true, owned_by_subagent: true, parent_task_id: 'aw-3' })
      line({ type: 'user', isSidechain: true, message: { content: [{ type: 'tool_result', tool_use_id: id, content: `Command running in background with ID: ${task}. Output is being written to: ${output(task)}. You will be notified when it completes.` }] } })
    }
    // The agent ends (its own end is streamed), and leaves both running.
    await release('aw-agent', 20_000)
    line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'Waiting on CI.' }] } })
    out({ type: 'system', subtype: 'task_notification', task_id: 'aw-3', tool_use_id: 'aw-1', status: 'completed', summary: 'Waiting on CI.' })
    out({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'bci1', task_type: 'local_bash', description: 'Wait for CI', parent_task_id: 'aw-3' }, { task_id: 'bsrv2', task_type: 'local_bash', description: 'Serve the docs', parent_task_id: 'aw-3' }] })
    // CI is green: only the agent's transcript says so.
    await release('aw-ci', 20_000)
    appendFileSync(output('bci1'), 'All checks were successful\n\n[exited with code 0]\n')
    line({ type: 'attachment', isSidechain: true, attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: `<task-notification>\n<task-id>bci1</task-id>\n<tool-use-id>aw-b1</tool-use-id>\n<output-file>${output('bci1')}</output-file>\n<status>completed</status>\n<summary>Background command "Wait for CI" completed (exit code 0)</summary>\n</task-notification>` } })
    return
  }
  if (t.includes('background agent')) {
    tool('bg-1', 'Agent', { description: 'Long job', subagent_type: 'general-purpose', prompt: 'Do the long job.', run_in_background: true })
    toolResult('bg-1', 'Started in the background. agentId: bg-42')
    finish(m, 'Started it in the background.', 'claude')
    // Claude Code streams none of its steps: it writes them to the agent's own transcript.
    const file = `${claudeHome}/projects/${process.cwd().replace(/[^a-zA-Z0-9]/g, '-')}/${sessionId}/subagents/agent-bg-42.jsonl`
    mkdirSync(dirname(file), { recursive: true })
    const line = (o: unknown) => appendFileSync(file, JSON.stringify(o) + '\n')
    line({ type: 'user', isSidechain: true, message: { content: 'Do the long job.' } })
    line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'Checking the build first.' }, { type: 'tool_use', id: 'bg-s1', name: 'Bash', input: { command: 'make build', description: 'Build the project' } }] } })
    line({ type: 'user', isSidechain: true, message: { content: [{ type: 'tool_result', tool_use_id: 'bg-s1', content: 'build ok' }] } })
    await release('bg', 20_000)
    out({ type: 'system', subtype: 'task_notification', task_id: 'bg-42', status: 'completed', summary: 'Long job finished' })
    say(`<<reply ${m.topic}>>\nThe background job is done.\n${tag([{ id: m.topic, status: 'done' }])}`)
    return result()
  }
  // A background agent that ends on release-bg-end; Claude follows up on release-gap, a moment later
  // (as Claude Code hands the result to Claude in a turn of its own).
  if (t.includes('hand back')) {
    tool('hb-1', 'Agent', { description: 'Short job', subagent_type: 'general-purpose', prompt: 'Do the short job.', run_in_background: true })
    toolResult('hb-1', 'Async agent launched successfully. agentId: hb-7')
    finish(m, 'Started it in the background.', 'claude')
    const file = `${claudeHome}/projects/${process.cwd().replace(/[^a-zA-Z0-9]/g, '-')}/${sessionId}/subagents/agent-hb-7.jsonl`
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, JSON.stringify({ type: 'user', isSidechain: true, message: { content: 'Do the short job.' } }) + '\n')
    await release('bg-end', 20_000)
    out({ type: 'system', subtype: 'task_notification', task_id: 'hb-7', status: 'completed', summary: 'Short job finished' })
    if (!(await release('gap', 20_000))) return
    say(`<<reply ${m.topic}>>\nThe short job is done.\n${tag([{ id: m.topic, status: 'done' }])}`)
    return result()
  }
  // A background agent that runs a long tool (its result comes on release-tool), then goes quiet;
  // asked to check on it, Claude says so.
  if (t.includes('quiet agent')) {
    const file = `${claudeHome}/projects/${process.cwd().replace(/[^a-zA-Z0-9]/g, '-')}/${sessionId}/subagents/agent-qa-9.jsonl`
    mkdirSync(dirname(file), { recursive: true })
    const line = (o: unknown) => appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), ...(o as object) }) + '\n')
    tool('qa-1', 'Agent', { description: 'Run the evals', subagent_type: 'general-purpose', prompt: 'Run the evals.', run_in_background: true })
    toolResult('qa-1', 'Async agent launched successfully. agentId: qa-9')
    line({ type: 'user', isSidechain: true, message: { content: 'Run the evals.' } })
    line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id: 'qa-s1', name: 'Bash', input: { command: 'npm run eval', description: 'Run the evals' } }] } })
    finish(m, 'Started the evals in the background.', 'claude')
    await release('tool', 20_000)
    line({ type: 'user', isSidechain: true, message: { content: [{ type: 'tool_result', tool_use_id: 'qa-s1', content: 'evals done' }] } })
    return
  }
  if (t.includes('gone quiet')) return finish(m, 'I will check on it.')
  // One background agent, three tasks: the Agent call, a SendMessage while it runs (queued until its
  // transcript shows it arriving), and one after it finished (which continues it). It keeps a to-do list.
  if (t.includes('agent tasks')) {
    const file = `${claudeHome}/projects/${process.cwd().replace(/[^a-zA-Z0-9]/g, '-')}/${sessionId}/subagents/agent-at-77.jsonl`
    mkdirSync(dirname(file), { recursive: true })
    const line = (o: unknown) => appendFileSync(file, JSON.stringify(o) + '\n')
    const step = (id: string, name: string, input: unknown, res: string) => {
      line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id, name, input }] } })
      line({ type: 'user', isSidechain: true, message: { content: [{ type: 'tool_result', tool_use_id: id, content: res }] } })
    }
    const todo = (lint: string) => ({ todos: [
      { content: 'Read the error', status: 'completed', activeForm: 'Reading the error' },
      { content: 'Fix the import', status: lint === 'pending' ? 'in_progress' : 'completed', activeForm: 'Fixing the import' },
      { content: 'Run the linter', status: lint, activeForm: 'Running the linter' },
    ] })
    tool('at-1', 'Agent', { description: 'Fix the build', subagent_type: 'general-purpose', prompt: 'Fix the build.', run_in_background: true })
    toolResult('at-1', 'Async agent launched successfully. agentId: at-77')
    line({ type: 'user', isSidechain: true, message: { content: 'Fix the build.' } })
    // Before its to-do list: stopped mid-step ("interrupted" in your message), else a compaction.
    if (t.includes('interrupted')) {
      line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id: 'at-s0', name: 'Bash', input: { command: 'rm -rf build', description: 'Clean the build' } }] } })
      for (const l of agentLines.interrupted('at-s0')) line(l)
    } else for (const l of agentLines.compaction()) line(l)
    step('at-s1', 'TodoWrite', todo('pending'), 'Todos have been modified successfully.')
    tool('sm-1', 'SendMessage', { to: 'at-77', summary: 'Also run the linter', message: 'Also run the linter and fix what it finds.' })
    toolResult('sm-1', 'Message queued for delivery to at-77 at its next tool round.')
    finish(m, 'Started it and sent it more work.', 'claude')
    await release('task2')
    line(agentLines.sent('Also run the linter and fix what it finds.'))
    step('at-s2', 'Bash', { command: 'npm run lint', description: 'Run the linter' }, 'lint ok')
    step('at-s3', 'TodoWrite', todo('in_progress'), 'Todos have been modified successfully.')
    await release('done1')
    out({ type: 'system', subtype: 'task_notification', task_id: 'at-77', status: 'completed', summary: 'Build fixed, lint clean' })
    tool('sm-2', 'SendMessage', { to: 'at-77', message: 'Now write the release notes for this fix, as a short list.' })
    toolResult('sm-2', 'Agent at-77 was stopped; resumed it in the background with your message.')
    line(agentLines.sent('Now write the release notes for this fix, as a short list.'))
    step('at-s4', 'Write', { file_path: `${cwd}/NOTES.md`, content: '- fixed the build' }, 'ok')
    say('Sent it one more task.')
    result()
    await release('done2')
    out({ type: 'system', subtype: 'task_notification', task_id: 'at-77', status: 'completed', summary: 'Release notes written' })
    say(`<<reply ${m.topic}>>\nAll three tasks are done.\n${tag([{ id: m.topic, status: 'done' }])}`)
    return result()
  }
  // A fork (subagent_type "fork"): its transcript starts as Claude Code writes a fork's, with a
  // reference to Claude's context and Claude's own Agent call (its prompt is in that call's result),
  // not with a first message. Claude sends it more (queued); it arrives on release-fork-msg.
  if (t.includes('fork agent')) {
    const file = `${claudeHome}/projects/${process.cwd().replace(/[^a-zA-Z0-9]/g, '-')}/${sessionId}/subagents/agent-fk-5.jsonl`
    mkdirSync(dirname(file), { recursive: true })
    const line = (o: unknown) => appendFileSync(file, JSON.stringify(o) + '\n')
    const input = { description: 'Check the docs', subagent_type: 'fork', prompt: 'Check the docs for the flag.', run_in_background: true }
    tool('fk-1', 'Agent', input)
    toolResult('fk-1', 'Async agent launched successfully.\nagentId: fk-5 (Use SendMessage with to: \'fk-5\' to continue this agent.)')
    line({ type: 'fork-context-ref', agentId: 'fk-5', parentSessionId: sessionId, contextLength: 12 })
    line({ type: 'assistant', parentUuid: null, isSidechain: true, message: { content: [{ type: 'tool_use', id: 'fk-1', name: 'Agent', input }] } })
    line({ type: 'user', isSidechain: true, message: { content: [
      { type: 'tool_result', tool_use_id: 'fk-1', content: [{ type: 'text', text: 'Fork started — that fork is you.' }] },
      { type: 'text', text: '<fork-boilerplate>\nYou are a worker fork. Execute one directive, then stop.\n</fork-boilerplate>\n\nCheck the docs for the flag.' },
    ] } })
    line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'Reading the docs.' }, { type: 'tool_use', id: 'fk-s1', name: 'Read', input: { file_path: `${cwd}/README.md` } }] } })
    line({ type: 'user', isSidechain: true, message: { content: [{ type: 'tool_result', tool_use_id: 'fk-s1', content: 'the docs' }] } })
    tool('fk-sm', 'SendMessage', { to: 'fk-5', summary: 'Also check the changelog', message: 'Also check the changelog.' })
    toolResult('fk-sm', 'Message queued for delivery to fk-5 at its next tool round.')
    finish(m, 'Started a fork and sent it more.', 'claude')
    await release('fork-msg')
    line(agentLines.sent('Also check the changelog.'))
    line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id: 'fk-s2', name: 'Read', input: { file_path: `${cwd}/CHANGELOG.md` } }] } })
    return
  }
  // Claude says it will do it later (its tag says it still owes work), and nothing works on it; on
  // release-later it goes on by itself with an agent for it.
  // Asked to continue an agent an exit stopped: SendMessage resumes it, as Claude Code does.
  const cont = m.text.match(/^Continue .*? \(agent ([\w-]+)\): it was stopped/)
  if (cont) {
    tool('cont-1', 'SendMessage', { to: cont[1], message: 'Go on from where you stopped.' })
    toolResult('cont-1', `Agent ${cont[1]} was stopped; resumed it in the background with your message.`)
    return finish(m, `Resumed ${cont[1]}.`, 'claude')
  }
  // Asked to start on a request now: Claude works on it until release-started.
  if (/^please start on \S+ now\./.test(t)) {
    await release('started', 20_000)
    return finish(m, 'Started on it.', 'claude')
  }
  if (t.includes('do it later')) {
    finish(m, "OK, I'll get to it after the current work.", 'claude')
    // Idle after that turn: the next message is taken in at once while this one waits to go on.
    void (async () => {
      if (!(await release('later'))) return
      tool('lt-1', 'Agent', { description: 'Do the later work', subagent_type: 'general-purpose', prompt: 'Do the work.' })
      await release('later-agent')
      toolResult('lt-1', 'Did the work.')
      say(`<<reply ${m.topic}>>\nThe later work is done.\n${tag([{ id: m.topic, status: 'done' }])}`)
      result()
    })()
    return
  }
  if (t.includes('rate limit')) {
    out({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.42, resetsAt: 1_900_000_000 } } } })
    out({ type: 'system', subtype: 'status', status: 'compacting' })
    out({ type: 'system', subtype: 'compact_boundary' })
    return finish(m, 'Here is the rate limit.')
  }
  if (m.images) return finish(m, `I got ${m.images} image(s).`)
  if (t.includes('please fail')) return result({ is_error: true, result: 'Something went wrong on purpose' })
  // A sign-in that ran out, from a Claude Code that doesn't mark it (no authentication_failed): its words only.
  if (t.includes('token expired')) {
    say('OAuth token has expired. Please obtain a new token or refresh your existing token.')
    return result({ is_error: true, result: 'OAuth token has expired. Please obtain a new token or refresh your existing token.' })
  }
  if (t.includes('auth crash')) {
    process.stderr.write('Error: Not logged in. Run claude auth login to authenticate.\n')
    process.exit(1)
  }
  if (t.includes('crash now')) {
    process.stderr.write('fatal: fake crash\n')
    process.exit(3)
  }
  if (t.includes('react to this')) return finish(m, 'Done, nothing more to say.', 'done', { react: '✅' })
  // Claude's reaction on a topic, not at the tag's top level (as Claude often writes it): "react on topic"
  // is a reaction-only reply (no words) on this message's topic; "react on T<n> too" answers this message
  // and reacts 👍 on topic T<n> (an earlier message).
  if (t.includes('react on topic')) {
    say(`<clued>${JSON.stringify({ topics: [{ id: m.topic, title: `Topic ${m.topic}`, status: 'done', react: '✅' }] })}</clued>`)
    return result()
  }
  const on = t.match(/react on (t\d+) too/)
  if (on) {
    say(`Noted, and done.\n<clued>${JSON.stringify({ topics: [{ id: on[1]!.toUpperCase(), status: 'done', react: '👍' }, { id: m.topic, title: `Topic ${m.topic}`, status: 'done' }] })}</clued>`)
    return result()
  }
  if (t.includes('early reply')) {
    say(`<<reply ${m.topic}>>\nHere is an early answer.\n${tag([{ id: m.topic, status: 'claude' }])}`)
    tool('early-1', 'Bash', { command: 'sleep 1', description: 'Wait a bit' })
    toolResult('early-1', '')
    return finish(m, 'All finished after the early answer.')
  }
  // A reply written early that only streams: its words come as deltas, but its whole text block never
  // does (Claude Code sometimes drops a text block written just before a tool call).
  if (t.includes('deltas only')) {
    const text = `<<reply ${m.topic}>>\nAn early part that only streamed.\n${tag([{ id: m.topic, status: 'claude' }])}`
    for (let i = 0; i < text.length; i += 12) {
      out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: text.slice(i, i + 12) } } })
      await sleep(10)
    }
    tool('streamed-1', 'Bash', { command: 'sleep 1', description: 'Wait a bit' })
    toolResult('streamed-1', '')
    // The end settles the message but has no reply of its own: the streamed part is the only one.
    say(tag([{ id: m.topic, status: 'done' }]))
    return result()
  }
  // Words that must never vanish once shown (no-vanish.test.ts). Each streams as deltas, a pause after
  // each so the app paints it, as Claude Code streams them.
  const deltas = async (...pieces: string[]) => {
    for (const text of pieces) {
      out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } })
      await sleep(200)
    }
  }
  // Words before a step (narration), then a step, another with no words of its own, then the answer.
  if (t.includes('narrate then work')) {
    const said = 'Checking the build first.\n\nThen the tests, one by one.'
    await deltas('Checking the build ', 'first.\n\nThen the tests, ', 'one by one.')
    say(said)
    tool('nw-1', 'Bash', { command: 'make', description: 'Build it' })
    toolResult('nw-1', 'ok')
    await sleep(300)
    tool('nw-2', 'Read', { file_path: `${cwd}/README.md` })
    toolResult('nw-2', '# Readme')
    await sleep(300)
    await deltas('All green', ' now.\n<clu', `ed>${JSON.stringify({ topics: [{ id: m.topic, title: `Topic ${m.topic}`, status: 'done' }] })}</clued>`)
    return finish(m, 'All green now.')
  }
  // The stream breaks off (overloaded): no whole text block, an error for a result.
  if (t.includes('answer breaks off')) {
    await deltas('Halfway through ', 'the answer')
    return result({ is_error: true, result: 'API Error: Overloaded' })
  }
  // Claude's own turns after the answer, as when a background job reports in: one that writes only
  // its tag, streamed a piece at a time ("<", "clued", the rest), and two updates on this message, the
  // second folding the first under it.
  if (t.includes('updates fold')) {
    finish(m, 'Started the job.', 'claude')
    if (!(await release('fold', 20_000))) return
    const done = (status: string) => `<clued>${JSON.stringify({ topics: [{ id: m.topic, title: `Topic ${m.topic}`, status }] })}</clued>`
    await deltas('<', 'clued', done('claude').slice(6))
    say(done('claude'))
    result()
    await sleep(300)
    await deltas('Waiting for ', 'CI to finish.\n', done('claude'))
    say(`Waiting for CI to finish.\n${done('claude')}`)
    result()
    // Each next update comes on release-fold<n> (the test reads them, or doesn't, between).
    const update = async (n: number, words: string[], status = 'claude') => {
      if (!(await release(`fold${n}`, 20_000))) return false
      await deltas(...words, `\n${done(status)}`)
      say(`${words.join('')}\n${done(status)}`)
      result()
      return true
    }
    if (!(await update(2, ['Still waiting ', 'on CI.']))) return
    if (!(await update(3, ['CI is running: ', 'https://ci.example.dev/runs/7']))) return
    await update(4, ['CI is green, ', 'merged.'], 'done')
    return
  }
  // Two reply parts on the same message, one right after the other (merge-bubbles.test.ts): in one turn
  // (a short part before a step, the longer answer after it), or across turns (a short answer, then an
  // update Claude writes by itself on release-mf, streamed a piece at a time).
  if (t.includes('two parts one message')) {
    say(`<<reply ${m.topic}>>\nGood — glad it's back.\n${tag([{ id: m.topic, status: 'claude' }])}`)
    tool('tp-1', 'Bash', { command: 'make check', description: 'Check it' })
    toolResult('tp-1', 'ok')
    return finish(m, `<<reply ${m.topic}>>\nThe check passed too: the panel draws it again after a reload, and the test for it is in.`)
  }
  if (t.includes('a follow-up on one message')) {
    finish(m, "Good — glad it's back.", 'claude')
    if (!(await release('mf', 20_000))) return
    const words = [`<<reply ${m.topic}>>\n`, 'The check passed too: ', 'the panel draws it again ', 'after a reload.']
    await deltas(...words, `\n${tag([{ id: m.topic, status: 'done' }])}`)
    say(`${words.join('')}\n${tag([{ id: m.topic, status: 'done' }])}`)
    return result()
  }
  // Claude thinks a while, then shares a link before its next step (the link on the second row of its
  // words), works on, and asks whether you opened it.
  if (t.includes('share a link')) {
    out({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'Where is the preview?', signature: 'x' }], usage } })
    await sleep(300)
    // Its link on the 2nd line, as a result is given.
    const said = 'The preview is up:\nhttps://preview.example.dev/run/42\n\nOpen it to check the new page.'
    await deltas('The preview is up:\nhttps://preview.example.dev/', 'run/42\n\nOpen it to check ', 'the new page.')
    say(said)
    tool('sl-1', 'Bash', { command: 'make check', description: 'Run the checks' })
    toolResult('sl-1', 'ok')
    await sleep(300)
    await deltas('Now the ', 'screenshots.')
    say('Now the screenshots.')
    tool('sl-2', 'Read', { file_path: `${cwd}/README.md` })
    toolResult('sl-2', '# Readme')
    await sleep(300)
    return finish(m, 'Did the preview page load for you?', 'me')
  }
  // The last text is a reply part with its tag, and the result repeats it (as Claude Code's does).
  if (t.includes('end on a part')) {
    const text = `<<reply ${m.topic}>>\nThe only part.\n${tag([{ id: m.topic, status: 'done' }])}`
    say(text)
    return result({ result: text })
  }
  // A reply part finished while a message waits in queue, and a while before the next step.
  if (t.includes('part then pause')) {
    tool('pause-1', 'Bash', { command: 'true', description: 'First step' })
    toolResult('pause-1', '')
    await release('part')
    say(`<<reply ${m.topic}>>\nThe part written before the pause.\n${tag([{ id: m.topic, status: 'done' }])}`)
    await release('pause')
    tool('pause-2', 'Bash', { command: 'true', description: 'Next step' })
    toolResult('pause-2', '')
    return finish(m, 'Finished after the pause.')
  }
  // Two held steps: a message sent during the first is taken in (echoed) at its end, while the second runs.
  if (t.includes('two steps')) {
    tool('two-1', 'Bash', { command: 'sleep 1', description: 'First step' })
    await release('step1')
    toolResult('two-1', 'ok')
    tool('two-2', 'Bash', { command: 'sleep 2', description: 'Second step' })
    await release('step2')
    toolResult('two-2', 'ok')
    return finish(m, 'Both steps are done.')
  }
  if (t.includes('hold on')) {
    say('Starting the slow work.')
    tool('slow-1', 'Bash', { command: 'sleep 100', description: 'Slow work' })
    const ok = await release('slow')
    toolResult('slow-1', ok ? 'slept' : 'interrupted', !ok)
    if (interrupted) {
      interrupted = false
      joined = []
      return result({ result: 'Interrupted.' })
    }
    return finish(m, 'The slow work is done.')
  }
  // A question asked in /review's diff (review-inline.test.ts): the answer streams in, Markdown and
  // all, its first words at once, the rest on release-walk.
  if (t.includes('walk me through')) {
    const words = `<<reply ${m.topic}>>\nThese lines work out the **discount** before tax:\n\n- \`discount\` is the code's percent of the subtotal\n- \`taxable\` is what is left after it\n\nTax and total are each rounded to cents, so one cart can be a cent off.`
    const cut = words.indexOf('- `taxable`')
    for (let i = 0; i < cut; i += 16) {
      out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: words.slice(i, Math.min(cut, i + 16)) } } })
      await sleep(20)
    }
    await release('walk')
    out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: words.slice(cut) } } })
    say(`${words}\n${tag([{ id: m.topic, status: 'done' }])}`)
    return result()
  }
  if (t.includes('long answer'))
    return finish(m, [
      '# A heading', '', 'Some **bold**, *italic*, `code` and a [link](https://example.com).', '',
      '- one', '- two', '  - nested', '1. first', '- [x] done item', '', '> a quote', '> more quote', '',
      '```ts', 'const x = 1', '```', '', '| a | b |', '|---|---|', '| 1 | 2 |', '', '---', 'The end.',
    ].join('\n'))
  // Claude Code compacts the conversation (as /compact or an automatic one does), then answers.
  if (t.includes('compact now')) {
    out({ type: 'system', subtype: 'status', status: 'compacting' })
    out({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 100000 } })
    return finish(m, 'Compacted.')
  }
  // The tag settles the message, but the only reply names another id: the app shows it as lost.
  if (t.includes('lose my reply')) {
    say(`<<reply T999>>\nThis names the wrong message.\n${tag([{ id: m.topic, status: 'done' }])}`)
    return result()
  }
  // An image in a reply ($FAKE_DIR/chart.png, a test writes it), a remote one, and a Mermaid diagram.
  if (t.includes('show me a chart'))
    return finish(m, `Here is the chart.\n\n![sales by month](${dir}/chart.png)\n\nA remote one stays a link: ![logo](https://example.com/logo.png)`)
  // A reply the test wrote itself ($FAKE_DIR/reply.md): any Markdown, images and diagrams among it.
  if (t.includes('say the reply file')) return finish(m, readFileSync(`${dir}/reply.md`, 'utf8'))
  if (t.includes('draw a diagram')) return finish(m, ['The flow:', '', '```mermaid', 'graph TD', '  A --> B', '```', '', 'That is it.'].join('\n'))
  // A code change as a unified diff ($FAKE_DIR/reply.diff, a test writes it).
  if (t.includes('show me a diff')) return finish(m, ['Here is the change:', '', '```diff', readFileSync(`${dir}/reply.diff`, 'utf8'), '```', '', 'That is all.'].join('\n'))
  // Arabic in, Arabic out: a reply in Arabic, with English words, inline code and a number in it.
  if (t.includes('بالعربية'))
    return finish(m, ['أهلاً بك! هذا رد بالعربية.', '', 'شغّل `npm test` ثم افتح app/main.ts في 3 دقائق.'].join('\n'))
  // A long Arabic reply (tests/e2e/bidi-rows.test.ts): Arabic chat rows beside every kind of panel row.
  if (t.includes('ردا طويلا'))
    return finish(m, Array.from({ length: 8 }, (_, i) => `السطر ${i + 1}: هذا نص عربي طويل يملأ الفقاعة، مع \`npm test\` و app/main.ts في وسطه.`).join('\n\n'))
  return finish(m, `Echo: ${m.text}`)
}

/**
 * "echo late": its echo, and so its answer, waits until the app has written the next message, which
 * runs as a turn of its own after it: as when the app reads Claude Code's output late, on a busy
 * machine, and sends the next message before it has read the first one's echo.
 */
let lateEcho: (() => void) | undefined

async function run() {
  if (busy) return
  busy = true
  while (queue.length) {
    const m = queue.shift()!
    if (m.text.includes('echo late')) await new Promise<void>(r => (lateEcho = r))
    echo(m)
    await scenario(m)
    if (!m.text.toLowerCase().includes('please split')) previous = m.topic
    topics.push(m.topic)
    textOf.set(m.topic, m.text)
  }
  busy = false
}

/**
 * A side question's answer: what it can see (the resumed session's messages, read from its file as
 * Claude Code would), streamed, then said. "slowly" waits for release-btw; "fail" exits without one.
 */
async function sideAnswer(m: Msg) {
  // A new comment on the PR /review asks Claude to draft (what it is sent can say "fail": it isn't a failure).
  if (m.text.startsWith('Draft a new comment on PR')) {
    const text = m.text.includes('isExpired') && m.text.includes('Fixing the expiry check') ? 'Looks good once the expiry check lands; the macOS job needs a look too.' : 'Looks good to me.'
    say(text)
    return result({ result: text })
  }
  if (m.text.includes('fail')) {
    process.stderr.write('Side question failed on purpose\n')
    process.exit(3)
  }
  if (m.text.includes('slowly')) await release('btw')
  // A reply /review asks Claude to draft: its words, plain, as they would be posted.
  if (m.text.startsWith('Draft a reply to this review thread')) {
    const text = m.text.includes('validUntil') ? 'Good catch: I will check validUntil before applying the code, and add a test for the last day.' : 'Thanks, I will take a look.'
    say(text)
    return result({ result: text })
  }
  const file = `${claudeHome}/projects/${process.cwd().replace(/[^a-zA-Z0-9]/g, '-')}/${resumed}.jsonl`
  const seen = resumed && existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(l => l.includes('"type":"user"')).length : 0
  const text = resumed ? `Side answer to “${m.text}”: I can see ${seen} messages of ${resumed}.` : `Side answer to “${m.text}”: there is no conversation yet.`
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Side answer ' } } })
  await sleep(60)
  // The app's own markup, which a side answer must not show.
  say(`${text}\n<clued>{"topics":[]}</clued>`)
  result({ result: text })
}

// The tag in "about earlier" names the previous topic, so the app links the two.
const aboutTag = (m: Msg) => (m.text.toLowerCase().includes('about earlier') && previous ? previous : undefined)

// A real Claude Code says init with the first message; the fake says it at once, unless FAKE_LATE_INIT=1.
let isInit = !process.env.FAKE_LATE_INIT
if (isInit) init()

createInterface({ input: process.stdin }).on('line', line => {
  let e: any
  try {
    e = JSON.parse(line)
  } catch {
    return
  }
  log(e)
  if (e.type === 'control_response') {
    const id = e.response?.request_id
    permissions.get(id)?.(e.response?.response?.behavior === 'allow')
    permissions.delete(id)
    asks.get(id)?.(e.response?.response)
    asks.delete(id)
    return
  }
  if (e.type === 'control_request') {
    if (e.request?.subtype === 'interrupt') interrupted = true
    // As /reload-plugins does; FAKE_RELOAD_BUSY=1 plays one refused mid-turn. Each enabled plugin brings a command.
    if (e.request?.subtype === 'reload_plugins') {
      const on = (existsSync(`${dir}/plugins.json`) ? JSON.parse(readFileSync(`${dir}/plugins.json`, 'utf8')) : []).filter((p: any) => p.enabled)
      out({ type: 'control_response', response: process.env.FAKE_RELOAD_BUSY || busy ? { subtype: 'error', request_id: e.request_id, error: 'Cannot reload plugins while a turn is running' } : { subtype: 'success', request_id: e.request_id, response: { commands: [...hello.commands, ...on.map((p: any) => ({ name: p.id.split('@')[0], description: `From the ${p.id} plugin` }))], plugins: on, mcpServers: [], error_count: 0 } } })
    }
    if (e.request?.subtype === 'initialize') out({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id, response: hello } })
    // Taking back a message not taken in yet (as a real Claude Code does): it leaves the queue unread.
    // FAKE_NO_CANCEL=1 plays a Claude Code that can't.
    if (e.request?.subtype === 'cancel_async_message') {
      const uuid = e.request.message_uuid
      const isQueued = (m: Msg) => m.raw?.uuid === uuid
      const can = !process.env.FAKE_NO_CANCEL && (unechoed.some(isQueued) || queue.some(isQueued))
      if (can) {
        unechoed = unechoed.filter(m => !isQueued(m))
        joined = joined.filter(m => !isQueued(m))
        queue.splice(0, queue.length, ...queue.filter(m => !isQueued(m)))
      }
      out({ type: 'control_response', response: process.env.FAKE_NO_CANCEL ? { subtype: 'error', request_id: e.request_id, error: 'cancel_async_message is not supported' } : { subtype: 'success', request_id: e.request_id, response: can ? { cancelled: true, message_uuid: uuid } : { cancelled: false } } })
    }
    const answer = (response: Record<string, unknown>) => out({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id, response } })
    const refuse = (error: string, code?: string) => out({ type: 'control_response', response: { subtype: 'error', request_id: e.request_id, error, ...(code ? { error_code: code } : {}) } })
    const isOld = !!process.env.FAKE_NO_SET_MODEL
    if (e.request?.subtype === 'set_model') {
      const to = modelOf(e.request.model ?? 'default')
      if (isOld) refuse('Unsupported control request subtype: set_model')
      else if (!to) refuse(`Model '${e.request.model}' not found`, 'not_found')
      else answer({ model: (model = to) })
    }
    if (e.request?.subtype === 'apply_flag_settings') {
      if (isOld) refuse('Unsupported control request subtype: apply_flag_settings')
      else {
        if (typeof e.request.settings?.effortLevel === 'string') effort = e.request.settings.effortLevel
        answer({})
      }
    }
    if (e.request?.subtype === 'get_settings') answer({ effective: {}, applied: { model, effort } })
    // As a real Claude Code (2.1.334) does: the answer names the mode, then a status event says it,
    // except for bypassPermissions, which gets none. FAKE_NO_AUTO=1: an account without auto mode.
    // FAKE_MODE_SILENT=1: a Claude Code that never answers.
    if (e.request?.subtype === 'set_permission_mode' && !process.env.FAKE_MODE_SILENT) {
      const mode = e.request.mode
      if (mode === 'auto' && process.env.FAKE_NO_AUTO) refuse('Cannot set permission mode to auto', 'auto_mode_unavailable')
      else {
        answer({ mode })
        if (mode !== 'bypassPermissions') out({ type: 'system', subtype: 'status', status: null, permissionMode: mode })
      }
    }
    return
  }
  if (e.type !== 'user') return
  if (!isInit) {
    isInit = true
    init()
  }
  if (isSide) {
    const c = e.message?.content
    const texts = (Array.isArray(c) ? c : [{ type: 'text', text: String(c) }]).filter((b: any) => b.type === 'text').map((b: any) => String(b.text))
    void sideAnswer({ text: texts[0] ?? '', topic: '', images: 0, raw: e })
    return
  }
  const c = e.message?.content
  const blocks: any[] = Array.isArray(c) ? c : [{ type: 'text', text: String(c) }]
  const texts = blocks.filter(b => b.type === 'text').map(b => String(b.text))
  const m: Msg = { text: texts[0] ?? '', topic: (texts.join('\n').match(/This message is topic (T\d+)/) ?? [])[1] ?? 'T0', images: blocks.filter(b => b.type === 'image').length, raw: e }
  const about = aboutTag(m)
  if (about) {
    echo(m)
    // Answered at once, with "about" in its tag.
    say(`Linked to your earlier message.\n${tag([{ id: m.topic, status: 'done', about }])}`)
    result()
    previous = m.topic
    return
  }
  if (lateEcho) {
    queue.push(m)
    const go = lateEcho
    lateEcho = undefined
    return go()
  }
  if (busy && !late) {
    joined.push(m)
    unechoed.push(m)
  } else queue.push(m)
  void run()
})
