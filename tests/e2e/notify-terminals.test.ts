// Notifications, end to end, per terminal and per kind of wait: the exact bytes the app writes for a
// terminal that posts them itself (OSC 9 for iTerm2, WezTerm and Ghostty, OSC 99 for kitty, each then a
// bell), the notifier programs it runs elsewhere (a Windows toast with the tab's progress mark,
// notify-send and a sound on Linux, osascript on macOS), and that one fires exactly when Claude starts
// waiting on you: once per wait, never for a finished reply, never for what a resumed session already
// had, and as /notify says. Every notifier is the harness's fake: nothing real is shown.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { keyOf } from '../../hooks/model.ts'
import { withApp, writeSession } from './harness.ts'
import type { App } from './harness.ts'

const IS_WSL = !!process.env.WSL_DISTRO_NAME || (process.platform === 'linux' && /microsoft/i.test(readFileSync('/proc/version', 'utf8')))
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** The terminal's own notifications in what the app wrote: OSC 9 (then a bell) and OSC 99 (then a bell). */
const osc9 = (app: App) => [...app.output().matchAll(/\x1b\]9;(?!4;)([^\x07]*)\x07\x07/g)].map(m => m[1]!)
const osc99 = (app: App) => [...app.output().matchAll(/\x1b\]99;;([^\x1b]*)\x1b\\\x07/g)].map(m => m[1]!)
/** The notifier programs the app ran (the harness logs each fake). */
const programs = (app: App) => app.read('notify.log').split('\n').filter(l => /\/(notify-send|osascript|powershell\.exe|canberra-gtk-play|paplay) /.test(l))
/** The toasts (their XML) the fake powershell.exe was given. */
const toasts = (app: App) => app.read('notify.log').split('\n').flatMap(l => [...l.matchAll(/FromBase64String\('([^']*)'\)/g)].map(m => Buffer.from(m[1]!, 'base64').toString('utf8')).filter(x => x.startsWith('<toast')))

async function waitCount(what: string, count: () => number, n: number, app: App, ms = 15_000) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (count() >= n) return
    await sleep(50)
  }
  throw new Error(`${what}: ${count()} of ${n}.\nOutput's notifications: ${JSON.stringify(osc9(app))} ${JSON.stringify(osc99(app))}\nnotify.log:\n${app.read('notify.log')}`)
}
/** Nothing more comes for a moment (the app draws many frames meanwhile). */
const stays = async (what: string, count: () => number, n: number) => {
  await sleep(700)
  assert.equal(count(), n, what)
}

describe('notifications, per terminal', () => {
  for (const [name, env] of [
    ['iTerm2', { TERM_PROGRAM: 'iTerm.app' }],
    ['WezTerm', { TERM_PROGRAM: 'WezTerm' }],
    ['Ghostty', { TERM_PROGRAM: 'ghostty' }],
  ] as const)
    test(`${name}: OSC 9 with the title and the question, then a bell; no notifier program is run`, () =>
      withApp({ unfocused: true, env }, async app => {
        await app.send('notify-case perm Deploy\\tto\\estaging')
        await app.waitFor('Allow (y)')
        // The question's control characters (a tab, an ESC) are flattened, so they can't end the sequence early.
        await waitCount('OSC 9', () => osc9(app).length, 1, app)
        assert.ok(app.output().includes('\x1b]9;Claude wants to use Bash · work: Deploy to staging\x07\x07'), JSON.stringify(osc9(app)))
        app.type('y')
        await app.waitFor('Permission was allowed.')
        await app.send('/notify test')
        await waitCount('OSC 9', () => osc9(app).length, 2, app)
        assert.equal(osc9(app)[1], 'Claude asks you · test: This is how a question from Claude will look.')
        assert.deepEqual(programs(app), [])
        assert.equal(osc99(app).length, 0)
      }))

  test('kitty: OSC 99 with the text, then a bell; no notifier program is run', () =>
    withApp({ unfocused: true, env: { KITTY_WINDOW_ID: '1' } }, async app => {
      await app.send('notify-case perm Deploy\\tto staging')
      await waitCount('OSC 99', () => osc99(app).length, 1, app)
      assert.ok(app.output().includes('\x1b]99;;Claude wants to use Bash · work: Deploy to staging\x1b\\\x07'), JSON.stringify(osc99(app)))
      assert.deepEqual(programs(app), [])
      assert.equal(osc9(app).length, 0)
    }))

  test('Windows Terminal from WSL: a toast with sound and the click link; the tab turns yellow while Claude waits, and back once answered', () =>
    withApp({ unfocused: true, env: { WSL_DISTRO_NAME: 'Fake', WT_SESSION: '0b7c0b6e-0000-4000-8000-0000000000a1' } }, async app => {
      await app.send('notify-case perm Deploy to staging')
      await app.waitFor('Allow (y)')
      await waitCount('toast', () => toasts(app).length, 1, app)
      const [t] = toasts(app)
      assert.match(t!, /<text>Claude wants to use Bash · work<\/text><text>Deploy to staging<\/text>/)
      assert.match(t!, /<audio src="ms-winsoundevent:Notification.Default"\/>/)
      // (Kept running in the background, E2E_SERVED=1: the link names the session too, for a new tab.)
      assert.match(t!, process.env.E2E_SERVED ? /launch="clued-focus:\?id=[0-9a-f]{4}&amp;where=work&amp;attach=[a-z2-7]{8}&amp;distro=Fake"/ : /launch="clued-focus:\?id=[0-9a-f]{4}&amp;where=work"/)
      // The tab's progress mark: paused (yellow) while Claude waits on you, cleared once you answered.
      await app.waitFor(() => app.output().includes('\x1b]9;4;4;100\x07'))
      assert.ok(!app.output().includes('\x1b]9;4;0;0\x07'))
      app.type('y')
      await app.waitFor('Permission was allowed.')
      await app.waitFor(() => app.output().indexOf('\x1b]9;4;0;0\x07') > app.output().indexOf('\x1b]9;4;4;100\x07'))
      // No terminal sequence is posted for it besides the mark.
      assert.equal(osc9(app).length, 0)
    }))

  test('Linux: notify-send with the app name, then the freedesktop sound (paplay when canberra-gtk-play fails)', { skip: process.platform !== 'linux' || IS_WSL ? 'Linux, not WSL' : false }, () =>
    withApp({
      unfocused: true,
      setup: ({ dir }) => {
        // canberra-gtk-play is there but fails, as with no sound theme: paplay is tried next, when the sound file is there.
        const p = join(dir, 'bin', 'canberra-gtk-play')
        writeFileSync(p, `#!/usr/bin/env bash\nprintf '%s\\n' "$0 $*" >> '${join(dir, 'notify.log')}'\nexit 1\n`)
        chmodSync(p, 0o755)
      },
    }, async app => {
      await app.send('notify-case perm Deploy to staging')
      await app.waitFor(() => programs(app).some(l => l.includes('canberra-gtk-play')))
      const log = programs(app)
      assert.ok(log.some(l => l.endsWith('notify-send -a clued Claude wants to use Bash · work Deploy to staging')), log.join('\n'))
      assert.ok(log.some(l => l.endsWith('canberra-gtk-play -i message-new-instant -d clued')))
      const sound = '/usr/share/sounds/freedesktop/stereo/message-new-instant.oga'
      if (existsSync(sound)) await app.waitFor(() => programs(app).some(l => l.endsWith(`paplay ${sound}`)))
      else await stays('no paplay without the sound file', () => programs(app).filter(l => l.includes('paplay')).length, 0)
      assert.equal(osc9(app).length, 0)
    }))

  test('macOS: Notification Center through osascript, with the Glass sound, the text as arguments', { skip: process.platform !== 'darwin' ? 'macOS only' : false }, () =>
    withApp({ unfocused: true }, async app => {
      await app.send('notify-case perm Deploy to staging')
      await app.waitFor(() => programs(app).some(l => l.includes('osascript')))
      const line = programs(app).find(l => l.includes('osascript'))!
      assert.ok(line.endsWith('-e on run argv -e display notification (item 2 of argv) with title (item 1 of argv) sound name "Glass" -e end run Claude wants to use Bash · work Deploy to staging'), line)
      assert.ok(!programs(app).some(l => /notify-send|powershell/.test(l)))
      assert.equal(osc9(app).length, 0)
    }))
})

/** A session in this folder whose last reply asks you something: its topic waits on you. */
function waitingSession({ home, work }: { home: string; work: string }) {
  const at = (m: number) => new Date(Date.now() - m * 60_000).toISOString()
  writeSession(home, work, 'asked-1', [
    { type: 'user', timestamp: at(3), message: { content: [{ type: 'text', text: 'set up the cache' }, { type: 'text', text: '[clued] This message is topic T1.' }] } },
    { type: 'assistant', timestamp: at(2), message: { content: [{ type: 'text', text: 'Should the cache be per user or global?\n<clued>{"topics":[{"id":"T1","status":"me"}]}</clued>' }] } },
  ])
  mkdirSync(join(home, '.clued', 'sessions'), { recursive: true })
  writeFileSync(join(home, '.clued', 'sessions', 'asked-1.json'), JSON.stringify({
    board: { topics: [{ id: 'T1', title: 'Cache', threadId: 0, status: 'me', messageKeys: [keyOf('set up the cache')], updatedAt: Date.now() - 120_000 }], threads: [], answers: [], nextTopic: 2, turnTopics: [], replies: {} },
    reactions: {}, links: {}, readInit: true, readIds: 2,
  }))
}

describe('notifications fire exactly when Claude starts waiting on you', () => {
  // WezTerm, so each notification is one OSC 9 in the output, counted exactly, on every platform.
  const env = { TERM_PROGRAM: 'WezTerm', CLUED_ACTIVE_MS: '1500' }
  const count = (app: App) => osc9(app).length

  test('once per wait: a question, a permission, a question card; never a finished reply; not what a resumed session already had', () =>
    withApp({ unfocused: true, env, setup: waitingSession, args: ['--resume', 'asked-1'], ready: 'per user or global?' }, async app => {
      const started = Date.now()
      // The resumed question waits on you (the title says so) but was there at start: only noted.
      await app.waitFor(() => app.title() === '✋ 1 · clued · work')
      // A finished reply waits on nobody.
      await app.send('notify-case done All set.')
      await app.waitIdle('All set.')
      // Past the app's first 5 seconds (it once noted only what came in them): the old question still
      // never notifies, since it came from the session file.
      await sleep(Math.max(0, 5300 - (Date.now() - started)))
      await stays('nothing for the resumed question or the finished reply', () => count(app), 0)
      // Dismiss the old question: it no longer waits.
      await app.click('✕ dismiss', { area: 'chat' })
      await app.waitFor(() => app.title() === 'clued · work')
      assert.equal(count(app), 0)

      // A reply that asks: one notification, with the question and the folder.
      await app.send('notify-case ask Which port, 8080 or 9090?')
      await waitCount('the question', () => count(app), 1, app)
      assert.equal(osc9(app)[0], 'Claude asks you · work: Which port, 8080 or 9090?')
      assert.equal(app.title(), '✋ 1 · clued · work')
      // Redrawn many times (a resize, the panel): still once.
      app.resize(110, 34)
      await app.waitFor('Which port')
      app.resize(120, 34)
      await stays('the same wait, redrawn', () => count(app), 1)
      // A second, new question while the first still waits: one more, and the title counts both.
      await app.send('notify-case ask And which region?')
      await waitCount('a second question', () => count(app), 2, app)
      assert.equal(osc9(app)[1], 'Claude asks you · work: And which region?')
      await app.waitFor(() => app.title() === '✋ 2 · clued · work')
      // A permission: once, while it waits; the title counts it too.
      await app.send('notify-case perm Deploy to staging')
      await app.waitFor('Allow (y)')
      await waitCount('the permission', () => count(app), 3, app)
      assert.equal(osc9(app)[2], 'Claude wants to use Bash · work: Deploy to staging')
      await app.waitFor(() => app.title() === '✋ 3 · clued · work')
      app.type('y')
      await app.waitFor('Permission was allowed.')
      // An AskUserQuestion card: once, with its questions.
      await app.send('offer choices now')
      await app.waitFor('❓ Claude asks')
      await waitCount('the card', () => count(app), 4, app)
      assert.equal(osc9(app)[3], 'Claude asks you · work: Which database should we use? · Which extras do you want?')
      app.type('1')
      app.keys('Enter')
      app.type('1')
      app.keys('Enter')
      await app.waitFor('You chose:')
      await stays('answering notifies nothing', () => count(app), 4)
    }))

  test('/notify off: none; on: none right after you typed in the focused tab, but focus alone never silences; always: even while you type', () =>
    withApp({ unfocused: true, env }, async app => {
      const started = Date.now()
      await app.send('/notify off')
      await app.waitFor('Notifications off.')
      await sleep(Math.max(0, 5300 - (Date.now() - started)))
      await app.send('notify-case ask Off: which port?')
      await app.waitIdle('Off: which port?')
      await app.send('notify-case perm Deploy while off')
      await app.waitFor('Allow (y)')
      app.type('y')
      await app.waitFor('Permission was allowed.')
      await stays('off', () => count(app), 0)

      // On, in the focused tab: the reply to what you just typed comes while you are looking.
      await app.send('/notify on')
      await app.waitFor("Notifications on: each time Claude waits on you, unless you're typing here.")
      app.raw('\x1b[I')
      await app.send('notify-case ask Focused: which port?')
      await app.waitIdle('Focused: which port?')
      await stays('on, typed just now in the focused tab', () => count(app), 0)
      // Still focused, but nothing typed for longer than CLUED_ACTIVE_MS when Claude asks: it notifies.
      await app.send('notify-case later ask Later: which port?')
      await sleep(1800)
      app.release('notify')
      await waitCount('on, focused but idle', () => count(app), 1, app)
      assert.equal(osc9(app)[0], 'Claude asks you · work: Later: which port?')

      // Always: even right after typing in the focused tab.
      await app.send('/notify always')
      await app.waitFor('Notifications always: each time Claude waits on you, even while you type.')
      await app.send('notify-case ask Always: which port?')
      await waitCount('always', () => count(app), 2, app)
      assert.equal(osc9(app)[1], 'Claude asks you · work: Always: which port?')
    }))
})

describe('notifications in the app\'s first seconds', () => {
  // docs/usage.md: "Each time Claude starts waiting on you ... you get a notification". Only what came
  // from the session file is only noted (see the test above); a question that comes live is new, however
  // soon after the start. The app once skipped every question in its first 5 s, for good.
  test('a new question in the first 5 seconds notifies, once', () =>
    withApp({ unfocused: true, env: { TERM_PROGRAM: 'WezTerm' } }, async app => {
      await app.send('notify-case ask Quick: which port?')
      await app.waitIdle('Quick: which port?')
      await waitCount('a new question in the first seconds', () => osc9(app).length, 1, app, 7000)
      assert.equal(osc9(app)[0], 'Claude asks you · work: Quick: which port?')
      await stays('still once', () => osc9(app).length, 1)
    }))

  // A big session opens on its last part; "↑ load earlier" brings in older replies. A question in
  // them was there before: it is only noted, even long after the start.
  test('a question that ↑ load earlier brings in is only noted', () =>
    withApp({
      unfocused: true,
      env: { TERM_PROGRAM: 'WezTerm', CLUED_HISTORY_MB: '0.002' },
      setup: ({ home, work }) => {
        const at = (m: number) => new Date(Date.now() - m * 60_000).toISOString()
        const filler = 'x'.repeat(400)
        writeSession(home, work, 'old-ask', [
          { type: 'user', timestamp: at(30), message: { content: [{ type: 'text', text: 'set up the cache' }, { type: 'text', text: '[clued] This message is topic T1.' }] } },
          { type: 'assistant', timestamp: at(29), message: { content: [{ type: 'text', text: 'Should the cache be per user or global?\n<clued>{"topics":[{"id":"T1","status":"me"}]}</clued>' }] } },
          ...Array.from({ length: 8 }, (_, i) => [
            { type: 'user', timestamp: at(20 - i), message: { content: [{ type: 'text', text: `note ${i} ${filler}` }] } },
            { type: 'assistant', timestamp: at(20 - i), message: { content: [{ type: 'text', text: `Noted ${i}. ${filler}` }] } },
          ]).flat(),
        ])
        mkdirSync(join(home, '.clued', 'sessions'), { recursive: true })
        writeFileSync(join(home, '.clued', 'sessions', 'old-ask.json'), JSON.stringify({
          board: { topics: [{ id: 'T1', title: 'Cache', threadId: 0, status: 'me', messageKeys: [keyOf('set up the cache')], updatedAt: Date.now() - 1_800_000 }], threads: [], answers: [], nextTopic: 2, turnTopics: [], replies: {} },
          reactions: {}, links: {}, readInit: true, readIds: 2,
        }))
      },
      args: ['--resume', 'old-ask'],
      ready: 'Noted 7.',
    }, async app => {
      const started = Date.now()
      await app.waitFor(() => app.title() === 'clued · work')
      // Past the first 5 seconds, when the app once took every question as new.
      await sleep(Math.max(0, 5300 - (Date.now() - started)))
      for (let i = 0; i < 10 && !app.screen().includes('per user or global?'); i++) {
        await app.scrollTo('↑ load earlier', 40)
        await app.click('↑ load earlier')
        await app.settle(150)
      }
      await app.waitFor(() => app.title() === '✋ 1 · clued · work')
      await stays('nothing for a question loaded from the session file', () => osc9(app).length, 0)
    }))
})
