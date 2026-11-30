// Updates, the rest of what docs/usage.md says (update.test.ts has the main paths): a clone with a
// commit of its own or on another branch is never touched; an origin that's gone says the check
// failed; more than 10 commits; docs alone need no reload; bin/clued changing; the daily check, due or
// not, shared by two clueds, and off; a reload that waits for an agent; and `clued update` from the
// shell. Every remote is a bare repo in the test's temp dir, and a git wrapper first on the app's PATH
// logs each git it runs (so a fetch is seen): nothing reaches GitHub or this repo's own clone.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { launch, rowOf, withApp } from './harness.ts'
import type { App } from './harness.ts'

const REPO = join(import.meta.dirname, '..', '..')
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'init.defaultBranch=main', ...args], { encoding: 'utf8', env: gitEnv }).trim()
const REAL_GIT = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()

const put = (repo: string, file: string, text: string) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true })
  writeFileSync(join(repo, file), text)
}
const commit = (repo: string, file: string, text: string, subject: string, push = false) => {
  put(repo, file, text)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', subject)
  if (push) git(repo, 'push', '-q', 'origin', 'main')
}

/** The remote, clued's clone of it, another clone to push from; and a git that logs each call to git.log. */
function clones(dir: string) {
  const remote = join(dir, 'remote.git')
  const clone = join(dir, 'clone')
  const up = join(dir, 'up')
  git(dir, 'init', '-q', '--bare', remote)
  git(dir, 'clone', '-q', remote, up)
  commit(up, 'app/main.ts', 'v1\n', 'The first clued', true)
  git(dir, 'clone', '-q', remote, clone)
  const wrapper = join(dir, 'bin', 'git')
  if (existsSync(join(dir, 'bin'))) {
    writeFileSync(wrapper, `#!/bin/sh\necho "$*" >> '${dir}/git.log'\nexec '${REAL_GIT}' "$@"\n`)
    chmodSync(wrapper, 0o755)
  }
  return { remote, clone, up }
}
const at = (dir: string) => ({ remote: join(dir, 'remote.git'), clone: join(dir, 'clone'), up: join(dir, 'up') })
/** A release: a tag on up's HEAD (or `on`), pushed. */
const tag = (up: string, name: string, on = 'HEAD') => (git(up, 'tag', '-a', '-m', name, name, on), git(up, 'push', '-q', 'origin', name))
/** The fetches the app's git ran (the wrapper's log). */
const fetches = (app: Pick<App, 'read'>) => app.read('git.log').split('\n').filter(l => / fetch /.test(` ${l} `))
/** The /update card's text, its wrapped lines joined. */
const card = (s: string) => s.split('\n').filter(l => l.includes('│   │ ')).map(l => l.slice(l.indexOf('│   │ ') + 6).trimEnd()).join(' ')
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const POLL = { CLUED_UPDATE_POLL_MS: '200' }

describe('updates: what is never touched, and what fails', () => {
  test('a clone with a commit of its own, then on another branch: never fetched or touched; /update says how by hand', () =>
    withApp(
      {
        setup: ({ dir }) => {
          const { up, clone } = clones(dir)
          commit(up, 'app/main.ts', 'v2\n', 'Faster start', true)
          commit(clone, 'app/chat.ts', 'mine\n', 'My own tweak')
        },
        env: { ...POLL, CLUED_UPDATE_CHECK: '' },
      },
      async app => {
        const { clone } = at(app.dir)
        const head = git(clone, 'rev-parse', 'HEAD')
        await app.send('/update')
        let s = await app.waitFor('Update it by hand')
        assert.equal(card(s), "Not updating: its git clone has 1 local commit that origin doesn't, and clued never touches those. Update it by hand: git -C ../clone pull --ff-only")
        // On another branch now (the local commit stays on main).
        git(clone, 'checkout', '-q', '-b', 'topic')
        app.keys('Escape')
        await app.waitGone('Update it by hand')
        await app.send('/update')
        s = await app.waitFor('Update it by hand')
        assert.equal(card(s), 'Not updating: its git clone is on the branch topic, not main, and clued never touches those. Update it by hand: git -C ../clone pull --ff-only')
        await sleep(600)
        assert.ok(!app.screen().includes('clued update available'), 'no line for a clone it would not update')
        assert.equal(git(clone, 'rev-parse', 'HEAD'), head)
        assert.deepEqual(fetches(app), [], 'never fetched: not by /update, not by the daily check')
        assert.ok(!/ merge --ff-only /.test(app.read('git.log')), 'never merged')
        assert.ok(!existsSync(join(app.home, '.clued', 'update.json')))
      },
    ))

  test('origin gone: the daily check notes it failed and shows no line; /update says it couldn\'t check, and nothing changes', () =>
    withApp(
      {
        setup: ({ dir }) => {
          const { remote } = clones(dir)
          renameSync(remote, join(dir, 'remote-moved.git'))
        },
        env: { ...POLL, CLUED_UPDATE_CHECK: '' },
      },
      async app => {
        const { clone } = at(app.dir)
        const head = git(clone, 'rev-parse', 'HEAD')
        // The daily check ran, and failed: taken as tried (an hour until the next), not as done.
        await app.waitFor(() => /"ok":false/.test(app.read('home/.clued/update.json')) && fetches(app).length > 0)
        // Once, though the app's first poll and its first interval fire together with a poll this short;
        // and not again on the next polls: an hour until the next try.
        await sleep(800)
        assert.equal(fetches(app).length, 1, 'one fetch, and not again on the next polls: an hour until the next try')
        assert.ok(!app.screen().includes('clued update available'))
        await app.send('/update')
        const s = await app.waitFor('Try /update again later')
        assert.match(card(s), /^Couldn't check GitHub: \S.+ Try/)
        assert.match(card(s), /Try \/update again later\. Update it by hand: git -C \.\.\/clone pull --ff-only$/)
        assert.ok(!s.includes('↓ update'), 'nothing to update to')
        assert.equal(git(clone, 'rev-parse', 'HEAD'), head)
        assert.equal(git(clone, 'status', '--porcelain'), '')
      },
    ))
})

describe('updates: what comes in', () => {
  test('12 new commits: the line says 12 new; /update lists the newest 10, then "and 2 more"', () =>
    withApp(
      {
        setup: ({ dir }) => {
          const { up } = clones(dir)
          for (let i = 1; i <= 12; i++) commit(up, 'app/main.ts', `v${i + 1}\n`, `Change ${i}`)
          git(up, 'push', '-q', 'origin', 'main')
        },
        env: { ...POLL, CLUED_UPDATE_CHECK: '' },
      },
      async app => {
        await app.waitFor('↑ clued update available (12 new): /update · Change 12')
        await app.send('/update')
        const s = await app.waitFor('↓ update and reload')
        const list = Array.from({ length: 10 }, (_, i) => `• Change ${12 - i}`).join(' ')
        assert.equal(card(s), `No clued release yet: following main. On main: 12 new commits: ${list} and 2 more Updating fast-forwards the clone (no merge, no rebase), then reloads clued on this session.`)
        assert.ok(!card(s).includes('Change 2 '), 'the oldest two are only counted')
      },
    ))

  test('only docs and tests come in: updated, nothing to reload; clued keeps running and shows no notice', () =>
    withApp(
      {
        setup: ({ dir }) => {
          const { up } = clones(dir)
          commit(up, 'docs/usage.md', 'more\n', 'Better docs')
          commit(up, 'tests/unit/x.test.ts', 'more\n', 'One more test', true)
        },
        env: POLL,
      },
      async app => {
        const { clone, up } = at(app.dir)
        await app.send('/update')
        let s = await app.waitFor('↓ update and reload')
        await app.click('↓ update and reload')
        s = await app.waitFor('only docs and tests: nothing to reload')
        assert.equal(card(s), `Updated to main (${git(up, 'rev-parse', '--short=7', 'HEAD')}): 2 commits, only docs and tests: nothing to reload.`)
        assert.equal(git(clone, 'rev-parse', 'HEAD'), git(up, 'rev-parse', 'HEAD'))
        // A fast-forward: no merge commit, the clone clean.
        assert.equal(git(clone, 'rev-list', '--merges', '--count', 'HEAD'), '0')
        await sleep(800)
        assert.equal(app.exitStatus(), undefined, 'no reload')
        assert.ok(!app.screen().includes('clued was updated'))
      },
    ))

  test('bin/clued changed, while a command runs: the card says to quit and start clued again', () =>
    withApp(
      {
        setup: ({ dir }) => {
          const { up } = clones(dir)
          commit(up, 'bin/clued', '#!/usr/bin/env bash\necho v2\n', 'A new launcher', true)
        },
        env: POLL,
      },
      async app => {
        await app.send('start a background command')
        await app.waitFor('Started the slow tests in the background.')
        await app.send('/update')
        await app.waitFor('↓ update')
        await app.click('↓ update')
        const s = await app.waitFor('↻ reload when they finish')
        assert.match(card(s), /^Updated to main \([0-9a-f]{7}\): 1 commit\. bin\/clued changed too: quit and start clued again to use all of it\. Still running: 1 background command\. Reload when they finish, or now, which stops them\.$/)
      },
    ))

  test('bin/clued changed, with nothing running: no reload at once; the card says to quit and start clued again, ↻ reload now takes the rest', () =>
    withApp(
      {
        setup: ({ dir }) => {
          const { up } = clones(dir)
          commit(up, 'bin/clued', '#!/usr/bin/env bash\necho v2\n', 'A new launcher', true)
        },
        env: POLL,
      },
      async app => {
        await app.send('/update')
        let s = await app.waitFor('↓ update')
        // Said before you update: this one doesn't reload by itself.
        assert.match(card(s), /then asks you to quit and start clued again: bin\/clued changes\.$/)
        assert.ok(!s.includes('↓ update and reload'))
        await app.click('↓ update')
        s = await app.waitFor('↻ reload now')
        assert.match(card(s), /^Updated to main \([0-9a-f]{7}\): 1 commit\. bin\/clued changed too: quit and start clued again to use all of it\.$/)
        await sleep(800)
        assert.equal(app.exitStatus(), undefined, 'no reload before you have read it')
        await app.click('↻ reload now')
        assert.equal(await app.waitExit(10_000), 75)
      },
    ))

  test('with an agent running: ↻ reload when they finish waits for the agent, and for Claude\'s follow-up on it', () =>
    withApp(
      {
        setup: ({ dir }) => {
          const { up } = clones(dir)
          commit(up, 'app/main.ts', 'v2\n', 'Faster start', true)
        },
        env: { ...POLL, CLUED_UPDATE_SETTLE_MS: '300' },
      },
      async app => {
        await app.send('hand back')
        await app.waitFor('Started it in the background.')
        await app.send('/update')
        let s = await app.waitFor('↓ update')
        assert.match(card(s), /then asks before it reloads: 1 running agent would stop\.$/)
        await app.click('↓ update')
        s = await app.waitFor('↻ reload when they finish')
        assert.match(card(s), /^Updated to main \([0-9a-f]{7}\): 1 commit\. Still running: 1 running agent\./)
        await app.click('↻ reload when they finish')
        await app.waitFor(/clued reloads when nothing runs \(1 running/)
        await sleep(1200)
        assert.equal(app.exitStatus(), undefined, 'not while the agent runs')
        // The agent ends; Claude hasn't followed up on it yet: still no reload.
        app.release('bg-end')
        await sleep(1200)
        assert.equal(app.exitStatus(), undefined, 'not before Claude follows up on the agent')
        app.release('gap')
        assert.equal(await app.waitExit(30_000), 75)
        assert.equal(app.read('home/.clued/reload'), 's1')
      },
    ))
})

describe('updates: releases, or main on request', () => {
  test('/update main follows main from then on, kept; /update release goes back and keeps a clone ahead of the release; the menu completes both', () =>
    withApp(
      {
        setup: ({ dir }) => {
          const { up } = clones(dir)
          // The clone is at v0.2.0 already; main has a docs commit more.
          tag(up, 'v0.2.0')
          commit(up, 'docs/usage.md', 'more\n', 'Docs after the release', true)
        },
        env: { ...POLL, CLUED_UPDATE_CHECK: '' },
      },
      async app => {
        const { clone, up } = at(app.dir)
        const head = git(clone, 'rev-parse', 'HEAD')
        // The daily check ran: on the newest release, nothing to offer.
        await app.waitFor(() => /"ok":true/.test(app.read('home/.clued/update.json')))
        await sleep(600)
        assert.ok(!app.screen().includes('clued update available') && !app.screen().includes(' available: /update'))
        // The menu completes what to follow, as /effort does its levels.
        app.type('/update m')
        let s = await app.waitFor('/update main')
        assert.match(rowOf(s, '/update main'), /follow every change on main$/)
        app.keys('Enter')
        s = await app.waitFor('↓ update and reload')
        assert.equal(card(s), 'Following main from now on: every change as it merges. /update release goes back to releases. On main: 1 new commit: • Docs after the release Updating fast-forwards the clone (no merge, no rebase), then reloads clued on this session.')
        assert.equal(JSON.parse(app.read('home/.clued/update.json')).follow, 'main')
        await app.click('↓ update and reload')
        s = await app.waitFor('nothing to reload')
        assert.equal(card(s), `Updated to main (${git(up, 'rev-parse', '--short=7', 'HEAD')}): 1 commit, only docs and tests: nothing to reload.`)
        assert.equal(git(clone, 'rev-parse', 'HEAD'), git(up, 'rev-parse', 'HEAD'))
        app.keys('Escape')
        await app.waitGone('nothing to reload')
        // The menu ticks what it follows.
        app.type('/update r')
        s = await app.waitFor('/update release')
        assert.match(rowOf(s, '/update release'), /follow releases \(the default\)$/)
        app.keys('Escape')
        app.type('/update m')
        s = await app.waitFor('/update main')
        assert.match(rowOf(s, '/update main'), /follow every change on main ✔$/)
        app.keys('Escape')
        // Back to releases: a commit past v0.2.0, so it stays, and says when it moves.
        await app.send('/update release')
        s = await app.waitFor('newer than this code')
        assert.equal(card(s), 'Following releases from now on. /update main follows every change on main. This clued is 1 commit ahead of v0.2.0, the newest release, so it stays as it is: it moves at the next release newer than this code.')
        assert.equal(JSON.parse(app.read('home/.clued/update.json')).follow, 'release')
        assert.equal(git(clone, 'rev-parse', 'HEAD'), git(up, 'rev-parse', 'HEAD'), 'never moved back')
        assert.notEqual(git(clone, 'rev-parse', 'HEAD'), head)
        // Anything else: how to use it.
        await app.send('/update nightly')
        await app.waitFor('Usage: /update (the newest release), /update main')
      },
    ))

  test('following main (kept from before), the daily check offers main\'s new commits, though there is no new release', () =>
    withApp(
      {
        setup: ({ dir, home }) => {
          const { up } = clones(dir)
          tag(up, 'v0.2.0')
          commit(up, 'app/main.ts', 'v2\n', 'Faster start', true)
          mkdirSync(join(home, '.clued'), { recursive: true })
          writeFileSync(join(home, '.clued', 'update.json'), JSON.stringify({ follow: 'main' }))
        },
        env: { ...POLL, CLUED_UPDATE_CHECK: '' },
      },
      async app => {
        await app.waitFor('↑ clued update available (1 new): /update · Faster start')
        await app.send('/update')
        const s = await app.waitFor('↓ update and reload')
        assert.match(card(s), /^On main: 1 new commit: • Faster start Updating fast-forwards the clone \(no merge/)
      },
    ))
})

describe('updates: the daily check', () => {
  test('not due: no fetch; due: one fetch, remembered; a second clued on the same HOME and clone shows the line without fetching', async () => {
    const hourAgo = Date.now() - 3_600_000
    const first = await launch({
      setup: ({ dir, home }) => {
        const { up } = clones(dir)
        commit(up, 'app/main.ts', 'v2\n', 'Faster start', true)
        mkdirSync(join(home, '.clued'), { recursive: true })
        writeFileSync(join(home, '.clued', 'update.json'), JSON.stringify({ at: hourAgo, ok: true }))
      },
      env: { ...POLL, CLUED_UPDATE_CHECK: '' },
    })
    let second: App | undefined
    try {
      await first.waitFor('Fake 1.0')
      await first.waitFor(() => / rev-parse /.test(` ${first.read('git.log')} `))
      await sleep(1500)
      assert.deepEqual(fetches(first), [], 'checked an hour ago: not due')
      assert.ok(!first.screen().includes('clued update available'))
      // A day and more since: due.
      writeFileSync(join(first.home, '.clued', 'update.json'), JSON.stringify({ at: Date.now() - 25 * 3_600_000, ok: true }))
      await first.waitFor('↑ clued update available (1 new): /update · Faster start').catch(e => { throw new Error(`${e.message}\ngit.log:\n${first.read('git.log')}\nupdate.json: ${first.read('home/.clued/update.json')}`) })
      assert.equal(fetches(first).length, 1)
      const checked = JSON.parse(first.read('home/.clued/update.json'))
      assert.equal(checked.ok, true)
      assert.ok(Date.now() - checked.at < 60_000)
      // Another clued, same HOME and clone: the check was just done, but the refs it fetched are there.
      second = await launch({ env: { ...POLL, CLUED_UPDATE_CHECK: '', HOME: first.home, CLUED_UPDATE_REPO: join(first.dir, 'clone') }, setup: ({ dir }) => {
        writeFileSync(join(dir, 'bin', 'git'), `#!/bin/sh\necho "$*" >> '${dir}/git.log'\nexec '${REAL_GIT}' "$@"\n`)
        chmodSync(join(dir, 'bin', 'git'), 0o755)
      } })
      await second.waitFor('Fake 1.0')
      await sleep(1500)
      // Its updater read the clone at its start: the line shows by itself.
      await second.waitFor('↑ clued update available (1 new): /update · Faster start')
      await sleep(800)
      assert.deepEqual(fetches(second), [], 'the second clued did not fetch')
      assert.equal(fetches(first).length, 1, 'nor the first again')
    } finally {
      await second?.stop()
      await first.stop()
    }
  })

  test('CLUED_UPDATE_CHECK=off: no fetch and no line even when due; /update still asks GitHub', () =>
    withApp(
      {
        setup: ({ dir }) => {
          const { up } = clones(dir)
          commit(up, 'app/main.ts', 'v2\n', 'Faster start', true)
        },
        env: { ...POLL, CLUED_UPDATE_CHECK: 'off' },
      },
      async app => {
        await app.waitFor(() => / rev-parse /.test(` ${app.read('git.log')} `))
        await sleep(1500)
        assert.deepEqual(fetches(app), [])
        assert.ok(!existsSync(join(app.home, '.clued', 'update.json')), 'never due, never written')
        assert.ok(!app.screen().includes('clued update available'))
        await app.send('/update')
        const s = await app.waitFor('↓ update and reload')
        assert.match(card(s), /^No clued release yet: following main\. On main: 1 new commit: • Faster start/)
        assert.equal(fetches(app).length, 1)
        await sleep(400)
        assert.ok(!app.screen().includes('clued update available'), 'shown on the card: the line stays off')
      },
    ))

  test('a clued started after another one fetched shows the update line by itself', async () => {
    const first = await launch({
      setup: ({ dir }) => {
        const { up, clone } = clones(dir)
        commit(up, 'app/main.ts', 'v2\n', 'Faster start', true)
        // Fetched before this clued starts (by another clued, or by hand): origin is ahead already.
        git(clone, 'fetch', '-q')
      },
      env: { ...POLL, CLUED_UPDATE_CHECK: '' },
    })
    try {
      await first.waitFor('Fake 1.0')
      await first.waitFor('↑ clued update available (1 new)', 5000).catch(() => {
        throw new Error(`no line 5 s after the start, with origin 1 commit ahead and nothing pressed; the screen's last row:\n${first.lines().at(-1)}`)
      })
    } finally {
      await first.stop()
    }
  })
})


describe('clued update, from the shell', () => {
  /** bin/clued update in a temp HOME on a temp clone: its output and exit code. */
  const run = (dir: string, ...args: string[]) => {
    const r = spawnSync('bash', [join(REPO, 'bin', 'clued'), 'update', ...args], {
      encoding: 'utf8',
      cwd: dir,
      env: { PATH: process.env.PATH, HOME: join(dir, 'home'), CLUED_UPDATE_REPO: join(dir, 'clone'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LANG: 'C.UTF-8' },
      timeout: 60_000,
    })
    return { out: r.stdout + r.stderr, code: r.status }
  }
  const temp = () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'clued-e2e-cli-')))
    mkdirSync(join(dir, 'home'))
    return dir
  }

  test('up to date, then code and docs coming in, then only docs: what it prints, and exit 0', () => {
    const dir = temp()
    try {
      const { up, clone } = clones(dir)
      let r = run(dir)
      assert.equal(r.code, 0, r.out)
      assert.match(r.out, /^Checking GitHub for a newer clued…\nNo clued release yet: following main\.\nclued is up to date with main \([0-9a-f]{7}\)\.\n$/)
      commit(up, 'app/main.ts', 'v2\n', 'Faster start')
      commit(up, 'docs/usage.md', 'more\n', 'Docs too', true)
      r = run(dir)
      assert.equal(r.code, 0, r.out)
      const sha = git(up, 'rev-parse', '--short=7', 'HEAD')
      assert.equal(r.out, `Checking GitHub for a newer clued…\nNo clued release yet: following main.\nOn main: 2 new commits:\n  • Docs too\n  • Faster start\nUpdated to main (${sha}). A clued already running says "↻ clued was updated": /reload in it to use the new code.\n`)
      assert.equal(git(clone, 'rev-parse', 'HEAD'), git(up, 'rev-parse', 'HEAD'))
      commit(up, 'docs/keys.md', 'keys\n', 'Keys doc', true)
      r = run(dir)
      assert.equal(r.code, 0, r.out)
      assert.match(r.out, /On main: 1 new commit:\n {2}• Keys doc\nUpdated to main \([0-9a-f]{7}\)\. Only docs and tests changed\.\n$/)
      // It writes when it last checked (the daily check then waits a day), and nothing else in HOME.
      assert.equal(JSON.parse(readFileSync(join(dir, 'home', '.clued', 'update.json'), 'utf8')).ok, true)
      assert.deepEqual(execFileSync('find', [join(dir, 'home'), '-type', 'f'], { encoding: 'utf8' }).trim().split('\n'), [join(dir, 'home', '.clued', 'update.json')])
      assert.match(run(dir, '--help').out, /^clued update: update clued to its newest release from GitHub \(fast-forward only\)/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('the newest release by default; clued update main, then clued update release (ahead: kept); anything else is a usage error', () => {
    const dir = temp()
    try {
      const { up, clone } = clones(dir)
      commit(up, 'app/main.ts', 'v2\n', 'Two', true)
      tag(up, 'v0.2.0')
      commit(up, 'app/chat.ts', 'x\n', 'After the release', true)
      let r = run(dir)
      assert.equal(r.code, 0, r.out)
      assert.equal(r.out, 'Checking GitHub for a newer clued…\nclued v0.2.0 is out: 1 new commit:\n  • Two\nUpdated to clued v0.2.0. A clued already running says "↻ clued was updated": /reload in it to use the new code.\n')
      assert.equal(git(clone, 'rev-parse', 'HEAD'), git(up, 'rev-parse', 'v0.2.0^{commit}'))
      r = run(dir)
      assert.equal(r.out, 'Checking GitHub for a newer clued…\nclued is up to date: v0.2.0 is the newest release.\n')
      r = run(dir, 'main')
      assert.equal(r.code, 0, r.out)
      assert.equal(r.out, `Checking GitHub for a newer clued…\nFollowing main from now on: every change as it merges. /update release goes back to releases.\nOn main: 1 new commit:\n  • After the release\nUpdated to main (${git(up, 'rev-parse', '--short=7', 'HEAD')}). A clued already running says "↻ clued was updated": /reload in it to use the new code.\n`)
      assert.equal(JSON.parse(readFileSync(join(dir, 'home', '.clued', 'update.json'), 'utf8')).follow, 'main')
      r = run(dir, 'release')
      assert.equal(r.code, 0, r.out)
      assert.match(r.out, /\nThis clued is 1 commit ahead of v0\.2\.0, the newest release, so it stays as it is: it moves at the next release newer than this code\.\n$/)
      assert.equal(git(clone, 'rev-parse', 'HEAD'), git(up, 'rev-parse', 'HEAD'))
      r = run(dir, 'nightly')
      assert.equal(r.code, 2)
      assert.match(r.out, /^clued update: update clued to its newest release/)
      assert.equal(JSON.parse(readFileSync(join(dir, 'home', '.clued', 'update.json'), 'utf8')).follow, 'release')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('on another branch, with local changes, or with origin gone: exit 1, says why and how by hand, and leaves the clone', () => {
    const dir = temp()
    try {
      const { up, clone, remote } = clones(dir)
      commit(up, 'app/main.ts', 'v2\n', 'Faster start', true)
      const head = git(clone, 'rev-parse', 'HEAD')
      git(clone, 'checkout', '-q', '-b', 'topic')
      let r = run(dir)
      assert.equal(r.code, 1, r.out)
      assert.equal(r.out, `Checking GitHub for a newer clued…\nNot updating: its git clone is on the branch topic, not main, and clued never touches those.\nUpdate it by hand: git -C ${clone} pull --ff-only\n`)
      git(clone, 'checkout', '-q', 'main')
      put(clone, 'app/main.ts', 'my edit\n')
      r = run(dir)
      assert.equal(r.code, 1, r.out)
      assert.match(r.out, /Not updating: its git clone has local changes, and clued never touches those\./)
      assert.equal(readFileSync(join(clone, 'app', 'main.ts'), 'utf8'), 'my edit\n')
      git(clone, 'checkout', '-q', '--', 'app/main.ts')
      renameSync(remote, join(dir, 'gone.git'))
      r = run(dir)
      assert.equal(r.code, 1, r.out)
      assert.match(r.out, /^Checking GitHub for a newer clued…\nCouldn't check GitHub: .+\nTry \/update again later\. Update it by hand: git -C .* pull --ff-only\n$/)
      assert.equal(git(clone, 'rev-parse', 'HEAD'), head)
      assert.equal(git(clone, 'status', '--porcelain'), '')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
