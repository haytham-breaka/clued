// Kept running in the background (app/attach.ts, main.ts --serve): the window is a client of a holder
// that runs on with no terminal. Closing the window leaves it running, mid-turn too; another window
// attaches to it, as another terminal; a second window takes it from the first; quitting stops it.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, statSync, symlinkSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { launch, withApp } from './harness.ts'
import { runDir } from '../../app/run-dir.ts'
import { frame, T } from '../../app/wire.ts'

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

test('a closed window leaves the session running, mid-turn; another window attaches to it as its own terminal', async () => {
  await withApp({ served: true }, async app => {
    const [h] = await app.waitHolders(1)
    assert.notEqual(h!.pid, app.pid, 'the app runs in a process of its own')
    assert.equal(h!.cwd, app.work)
    // The run folder and its files are yours alone.
    const dir = runDir(app.home)
    assert.equal(statSync(dir).mode & 0o777, 0o700)
    assert.equal(statSync(join(dir, `${h!.hid}.json`)).mode & 0o777, 0o600)

    await app.send('hold on, this takes a while')
    await app.waitFor('Starting the slow work.')
    app.hangup()
    // The window's client exits quietly: nothing to give back, it has no terminal left.
    assert.equal(await app.waitExit(), 0)
    // The holder runs on, Claude still at work, no window attached.
    await sleep(300)
    assert.ok(alive(h!.pid))
    assert.equal(app.holders()[0]!.attached, false)
    app.release('slow')
    await sleep(500)

    // Another window, another terminal (WezTerm, which draws images the iTerm2 way and has the kitty keys).
    app.reattach({ args: ['attach', h!.hid], env: { TERM_PROGRAM: 'WezTerm', CLUED_KEYS: 'kitty' } })
    await app.waitIdle('The slow work is done.')
    assert.equal(app.holders()[0]!.attached, true)
    // It was set up as its own terminal: its modes on, the keyboard protocol pushed, the title written.
    const out = app.read('output-1.log')
    assert.match(out, /\x1b\[\?1049h/)
    assert.match(out, /\x1b\[>1u/)
    assert.match(app.title(), /clued · work/)
    // Its size is the window's: narrower than the panel needs, no panel.
    assert.ok(app.divider() > 0)
    app.resize(50, 30)
    await app.waitFor(() => app.divider() === 0)
    app.resize(120, 34)
    await app.waitFor(() => app.divider() > 0)
    // And it works as one: a message, its reply.
    await app.send('after the window came back')
    await app.waitIdle('Echo: after the window came back')
    assert.equal(app.sent().length, 2)
  })
})

test('a second window takes the session from the first, which is given back with a word; quitting stops it', async () => {
  await withApp({ served: true }, async app => {
    const [h] = await app.waitHolders(1)
    await app.send('first window')
    await app.waitIdle('Echo: first window')
    app.reattach({ args: ['attach', h!.hid] })
    await app.waitIdle('Echo: first window')
    // The first window: its terminal given back, and where clued went.
    app.look(0)
    await app.waitOutput(/\x1b\[\?1049l[^]*clued moved to another window: \S*clued\S* here takes it back/)
    assert.equal(await app.waitExit(), 0)
    // Quitting in the second one stops the session: its files go, the window says how to resume it.
    app.look(1)
    app.type('/exit')
    app.keys('Enter')
    assert.equal(await app.waitExit(), 0)
    await app.waitOutput(/Resume this conversation with: clued --resume \S+/)
    const until = Date.now() + 10_000
    while (alive(h!.pid) && Date.now() < until) await sleep(50)
    assert.ok(!alive(h!.pid))
    assert.deepEqual(readdirSync(runDir(app.home)).filter(f => !f.startsWith('.')), ['by-session', 'recent'])
    // Kept as stopped lately, for the all-sessions screen (Ctrl+T).
    assert.equal(readdirSync(join(runDir(app.home), 'recent')).length, 1)
    // Its session is free again for another holder.
    assert.deepEqual(readdirSync(join(runDir(app.home), 'by-session')), [])
  })
})

test('kill on the window leaves the session running and the terminal as it was', async () => {
  await withApp({ served: true }, async app => {
    const [h] = await app.waitHolders(1)
    process.kill(app.pid, 'SIGTERM')
    await app.waitOutput(new RegExp(`\\x1b\\[\\?1049l[^]*This session keeps running in the background[^]*clued stop ${h!.hid}`))
    assert.equal(await app.waitExit(), 0)
    assert.ok(alive(h!.pid))
  })
})

test('a holder gone without a word: the window gets its terminal back and says where its log is', async () => {
  await withApp({ served: true }, async app => {
    const [h] = await app.waitHolders(1)
    process.kill(h!.pid, 'SIGKILL')
    await app.waitOutput(/\x1b\[\?1049l[^]*went without a word/)
    assert.equal(await app.waitExit(), 1)
  })
})

test('a session that can\'t open says why in the window that started it', async () => {
  // A folder where the session file should be: it can't be read (as in big-session.test.ts).
  const app = await launch({ served: true, args: ['--resume', 'bad'], setup: ({ home, work }) => mkdirSync(join(home, '.claude', 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'), 'bad.jsonl'), { recursive: true }) })
  try {
    await app.waitOutput(/clued couldn't open this session: EISDIR/)
    assert.equal(await app.waitExit(), 1)
    // The holder is gone, its files with it.
    await app.waitHolders(0)
  } finally {
    await app.stop()
  }
})

test('attach: an id that isn\'t running says so; a connection without the token gets nothing', async () => {
  await withApp({ served: true }, async app => {
    const [h] = await app.waitHolders(1)
    // Someone else's connection, without the token: closed, nothing written to it.
    const got = await new Promise<string>(resolve => {
      const c = connect(h!.sock)
      let data = ''
      c.on('connect', () => c.write(frame(T.hello, { v: 1, token: 'wrong', env: {}, cols: 80, rows: 24 })))
      c.on('data', d => (data += d.toString('latin1')))
      c.on('close', () => resolve(data))
    })
    assert.equal(got, '')
    // The session is untouched: still answering in its window.
    await app.send('still here')
    await app.waitIdle('Echo: still here')
    app.reattach({ args: ['attach', 'zzzzzzzz'] })
    await app.waitOutput(/No clued session zzzzzzzz is running \(clued ls lists them\)\./)
    assert.equal(await app.waitExit(), 1)
    assert.ok(existsSync(join(runDir(app.home), `${h!.hid}.sock`)))
  })
})

test('a run folder that isn\'t safe (a symlink): nothing runs in the background, the app runs in the window (exit 76)', async () => {
  const app = await launch({
    served: true,
    setup: ({ dir, home }) => {
      mkdirSync(join(dir, 'elsewhere'))
      mkdirSync(join(home, '.clued'), { recursive: true })
      symlinkSync(join(dir, 'elsewhere'), runDir(home))
    },
  })
  try {
    await app.waitOutput(/clued couldn't keep running in the background \(\S+ is not a folder\): it runs in this window instead\./)
    assert.equal(await app.waitExit(), 76)
    assert.deepEqual(readdirSync(join(app.dir, 'elsewhere')), [])
  } finally {
    await app.stop()
  }
})
