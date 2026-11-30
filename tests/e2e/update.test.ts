// Updates: the notice on the mode row when clued's clone moves (a pull), the daily check on GitHub,
// and /update. clued's clone here is a temp clone of a bare repo in the temp dir (the remote), with
// another clone (up) to push new commits from: nothing reaches GitHub or this repo's own clone.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { cells } from '../../app/text.ts'
import { rowOf, withApp } from './harness.ts'

const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'init.defaultBranch=main', ...args], { encoding: 'utf8', env }).trim()
const put = (repo: string, file: string, text: string) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true })
  writeFileSync(join(repo, file), text)
}
/** A commit in `repo` (and pushed, from up). */
const commit = (repo: string, file: string, text: string, subject: string, push = false) => {
  put(repo, file, text)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', subject)
  if (push) git(repo, 'push', '-q', 'origin', 'main')
}

/** The remote, clued's clone of it and another clone to push from, in the app's temp dir. */
function clones(dir: string) {
  const remote = join(dir, 'remote.git')
  const clone = join(dir, 'clone')
  const up = join(dir, 'up')
  git(dir, 'init', '-q', '--bare', remote)
  git(dir, 'clone', '-q', remote, up)
  commit(up, 'app/main.ts', 'v1\n', 'The first clued', true)
  git(dir, 'clone', '-q', remote, clone)
  return { remote, clone, up }
}
const at = (dir: string) => ({ clone: join(dir, 'clone'), up: join(dir, 'up') })
/** A release: a tag on up's HEAD, pushed. */
const tag = (up: string, name: string) => (git(up, 'tag', '-a', '-m', name, name), git(up, 'push', '-q', 'origin', name))
/** The /update card's text, its wrapped lines joined. */
const card = (s: string) => s.split('\n').filter(l => l.includes('│   │ ')).map(l => l.slice(l.indexOf('│   │ ') + 6).trimEnd()).join(' ')
/** Where the last ✕ on the row holding `text` is. */
const lastX = (lines: string[], text: string) => {
  const row = lines.findIndex(l => l.includes(text))
  return { row: row + 1, col: cells(lines[row]!.slice(0, lines[row]!.lastIndexOf('✕'))) + 1 }
}

describe('updates', () => {
  test('the clone moves: the mode row says clued was updated; with work running, what /reload stops; a click reloads', () =>
    withApp(
      { setup: ({ dir }) => void clones(dir), env: { CLUED_UPDATE_POLL_MS: '200' } },
      async app => {
        const { clone } = at(app.dir)
        await new Promise(r => setTimeout(r, 600))
        assert.ok(!app.screen().includes('clued was updated'), 'nothing before the clone moves')
        // Docs only: nothing to reload for.
        commit(clone, 'docs/usage.md', 'more docs\n', 'Docs')
        await new Promise(r => setTimeout(r, 800))
        assert.ok(!app.screen().includes('clued was updated'), 'not for docs alone')
        // Code: the line, on the right of the mode row.
        commit(clone, 'app/main.ts', 'v2\n', 'Faster')
        let s = await app.waitFor('↻ clued was updated: /reload to use it')
        // At 120 columns the mode's words make room for it.
        assert.match(rowOf(s, 'clued was updated'), /│ ⏵ default mode: asks [^(]+…  ↻ clued was updated: \/reload to use it$/)
        // A background command running: the line says /reload would stop it.
        await app.send('start a background command')
        s = await app.waitFor('↻ clued was updated: /reload stops 1 background command')
        // A click is the go: clued reloads on this session.
        await app.click('clued was updated')
        assert.equal(await app.waitExit(), 75)
        assert.equal(app.read('home/.clued/reload'), 's1')
      },
    ))

  test('the daily check finds a release; /update lists it, then updates to it and reloads at once when nothing runs', () =>
    withApp(
      {
        setup: ({ dir }) => {
          const { up } = clones(dir)
          commit(up, 'app/main.ts', 'v2\n', 'Faster start', true)
          commit(up, 'app/chat.ts', 'x\n', 'Calmer chat', true)
          tag(up, 'v0.2.0')
          // After the release, on main: not taken in.
          commit(up, 'app/later.ts', 'x\n', 'Not released yet', true)
        },
        env: { CLUED_UPDATE_POLL_MS: '200', CLUED_UPDATE_CHECK: '' },
      },
      async app => {
        const { clone, up } = at(app.dir)
        let s = await app.waitFor('↑ clued v0.2.0 available: /update')
        // The check is remembered: once a day.
        const checked = JSON.parse(app.read('home/.clued/update.json'))
        assert.equal(checked.ok, true)
        assert.ok(Date.now() - checked.at < 60_000)
        await app.click('clued v0.2.0 available')
        s = await app.waitFor('↓ update and reload')
        assert.match(s, /╭ update · a newer clued from GitHub/)
        assert.equal(card(s), 'clued v0.2.0 is out: 2 new commits: • Calmer chat • Faster start Updating fast-forwards the clone to v0.2.0 (no merge, no rebase), then reloads clued on this session.')
        // Seen: the line stops offering it.
        assert.ok(!s.includes('clued v0.2.0 available'))
        await app.click('↓ update and reload')
        assert.equal(await app.waitExit(), 75)
        // On this session (the fake Claude Code names it at once).
        assert.equal(app.read('home/.clued/reload'), 's1')
        // At the release, on main: not main's tip, and not a detached HEAD.
        assert.equal(git(clone, 'rev-parse', 'HEAD'), git(up, 'rev-parse', 'v0.2.0^{commit}'))
        assert.notEqual(git(clone, 'rev-parse', 'HEAD'), git(up, 'rev-parse', 'HEAD'))
        assert.equal(git(clone, 'symbolic-ref', '--short', 'HEAD'), 'main')
        assert.equal(git(clone, 'status', '--porcelain'), '')
      },
    ))

  test('/update while a background command runs: reload when it finishes, cancel, then wait again until it ends', () =>
    withApp(
      {
        setup: ({ dir }) => {
          const { up } = clones(dir)
          commit(up, 'app/main.ts', 'v2\n', 'Faster start', true)
        },
        env: { CLUED_UPDATE_POLL_MS: '200', CLUED_UPDATE_SETTLE_MS: '400' },
      },
      async app => {
        const { clone, up } = at(app.dir)
        await app.send('start a background command')
        await app.waitFor('Started the slow tests in the background.')
        // The daily check is off: no line, but /update asks GitHub itself.
        assert.ok(!app.screen().includes('clued update available'))
        await app.send('/update')
        let s = await app.waitFor('↓ update')
        assert.equal(card(s), 'No clued release yet: following main. On main: 1 new commit: • Faster start Updating fast-forwards the clone (no merge, no rebase), then asks before it reloads: 1 background command would stop.')
        await app.click('↓ update')
        s = await app.waitFor('↻ reload when they finish')
        assert.equal(card(s), `Updated to main (${git(up, 'rev-parse', '--short=7', 'HEAD')}): 1 commit. Still running: 1 background command. Reload when they finish, or now, which stops them.`)
        assert.match(s, /↻ reload now \(stops them\)/)
        assert.equal(git(clone, 'rev-parse', 'HEAD'), git(up, 'rev-parse', 'HEAD'), 'pulled')
        await app.click('↻ reload when they finish')
        // At 120 columns its words make room for its commands.
        s = await app.waitFor(/↻ clued reloads when nothing runs \(1 backgrou… · reload now  ✕$/m)
        assert.ok(!s.includes('╭ update'), 'the card closed')
        // Its ✕ calls it off: the line is back to saying what /reload would stop.
        await app.click(lastX(app.lines(), 'clued reloads when nothing runs'))
        await app.waitFor('Reload cancelled: /reload when you are ready.')
        s = await app.waitFor('↻ clued was updated: /reload stops 1 background command')
        // /update again: up to date, newer on disk, the same two choices; this time it waits.
        await app.send('/update')
        s = await app.waitFor('↻ reload when they finish')
        assert.match(card(s), /^No clued release yet: following main\. clued is up to date with main \([0-9a-f]{7}\)\. The code on disk is newer than this running clued: a reload uses it\. Still running: 1 background command\./)
        await app.click('↻ reload when they finish')
        await app.waitFor('clued reloads when nothing runs')
        // It waits: well past the settling time, still here while the command runs.
        await new Promise(r => setTimeout(r, 1500))
        assert.equal(app.exitStatus(), undefined, 'no reload while the command runs')
        // The command ends, Claude follows up, then nothing runs: the reload goes.
        app.release('bsh-more')
        app.release('bsh-end')
        assert.equal(await app.waitExit(30_000), 75)
        assert.ok(existsSync(join(app.home, '.clued', 'reload')))
      },
    ))

  test('a clone with local changes is never touched: /update says to update by hand', () =>
    withApp(
      {
        setup: ({ dir }) => {
          const { up, clone } = clones(dir)
          commit(up, 'app/main.ts', 'v2\n', 'Faster start', true)
          put(clone, 'app/main.ts', 'my own change\n')
        },
        env: { CLUED_UPDATE_POLL_MS: '200', CLUED_UPDATE_CHECK: '' },
      },
      async app => {
        const { clone } = at(app.dir)
        const head = git(clone, 'rev-parse', 'HEAD')
        await app.send('/update')
        const s = await app.waitFor('Update it by hand')
        assert.match(card(s), /^Not updating: its git clone has local changes, and clued never touches those\. Update it by hand: git -C \.\.\/clone pull --ff-only$/)
        await new Promise(r => setTimeout(r, 600))
        assert.ok(!app.screen().includes('clued update available'), 'no line either')
        assert.equal(git(clone, 'rev-parse', 'HEAD'), head)
        assert.equal(readFileSync(join(clone, 'app', 'main.ts'), 'utf8'), 'my own change\n')
        // Nothing fetched: origin/main is where it was.
        assert.equal(git(clone, 'rev-parse', 'origin/main'), head)
        assert.ok(!existsSync(join(app.home, '.clued', 'update.json')), 'no daily check on a clone with local changes')
      },
    ))
})
