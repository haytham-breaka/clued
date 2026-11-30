// Updates (update.ts): the rules, pure, then the git side against temp repos: a bare repo standing in
// for GitHub, clued's clone of it, and another clone to push new commits from. Nothing reaches the
// network or this repo's own clone; git reads no global or system config.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  blockerOf, checkDue, checkFile, checkOff, cliUpdate, cloneDir, DAY_MS, fitNotice, gitIn, isBusy, isRuntime, MAX_SUBJECTS, nextPending, noticeOf, noticeSpans,
  placesOf, pollMs, POLL_MS, readChecked, readRepo, refStamp, RETRY_MS, runningWords, settleMs, SETTLE_MS, subjectLines, Updater, viewLines, viewText, writeChecked,
} from '../../app/update.ts'
import type { Git, Repo, Running, View } from '../../app/update.ts'
import { cells, wrap } from '../../app/text.ts'

const NONE: Running = { working: false, agents: 0, shells: 0 }
const repo = (over: Partial<Repo> = {}): Repo => ({ head: 'a'.repeat(40), branch: 'main', main: 'main', dirty: false, incoming: 0, outgoing: 0, target: '', subjects: [], ...over })
const textOf = (l: { text: string }[]) => l.map(s => s.text).join('')

describe('update rules', () => {
  test('the daily check: due when never done, a day after one that worked, an hour after one that failed, or with the clock set back', () => {
    const now = 10 * DAY_MS
    assert.equal(checkDue(null, now), true)
    assert.equal(checkDue({ at: now - DAY_MS + 1, ok: true }, now), false)
    assert.equal(checkDue({ at: now - DAY_MS, ok: true }, now), true)
    assert.equal(checkDue({ at: now - RETRY_MS + 1, ok: false }, now), false)
    assert.equal(checkDue({ at: now - RETRY_MS, ok: false }, now), true)
    assert.equal(checkDue({ at: now + 1000, ok: true }, now), true)
  })

  test('CLUED_UPDATE_CHECK=off turns the check off; the test knobs, with their defaults', () => {
    for (const v of ['off', 'OFF', '0', 'no', 'false']) assert.equal(checkOff({ CLUED_UPDATE_CHECK: v }), true)
    for (const v of [undefined, '', 'on', '1']) assert.equal(checkOff({ CLUED_UPDATE_CHECK: v }), false)
    assert.equal(pollMs({}), POLL_MS)
    assert.equal(pollMs({ CLUED_UPDATE_POLL_MS: '200' }), 200)
    assert.equal(pollMs({ CLUED_UPDATE_POLL_MS: '0' }), POLL_MS, 'never a busy loop')
    assert.equal(pollMs({ CLUED_UPDATE_POLL_MS: 'soon' }), POLL_MS)
    assert.equal(settleMs({}), SETTLE_MS)
    assert.equal(settleMs({ CLUED_UPDATE_SETTLE_MS: '0' }), 0)
    assert.equal(cloneDir({ CLUED_UPDATE_REPO: '/tmp/c' }), '/tmp/c')
    // Else the folder app/ is in: this repo, here.
    assert.ok(existsSync(join(cloneDir({}), 'app', 'update.ts')))
  })

  test('what runs, in words', () => {
    assert.equal(runningWords(NONE), '')
    assert.equal(runningWords({ working: true, agents: 0, shells: 0 }), "Claude's turn")
    assert.equal(runningWords({ working: false, agents: 2, shells: 0 }), '2 running agents')
    assert.equal(runningWords({ working: false, agents: 1, shells: 1 }), '1 running agent and 1 background command')
    assert.equal(runningWords({ working: true, agents: 2, shells: 3 }), "Claude's turn, 2 running agents and 3 background commands")
    assert.equal(isBusy(NONE), false)
    assert.equal(isBusy({ working: false, agents: 0, shells: 1 }), true)
  })

  test('reload when idle: only once nothing has run, and the box is empty, for the settling time', () => {
    let p = nextPending({}, true, false, 1000, 500)
    assert.deepEqual(p, { pending: {}, go: false })
    p = nextPending(p.pending, false, false, 2000, 500)
    assert.deepEqual(p, { pending: { since: 2000 }, go: false })
    p = nextPending(p.pending, false, false, 2499, 500)
    assert.equal(p.go, false)
    // Something starts again (Claude follows up on an agent's result): the wait starts over.
    p = nextPending(p.pending, true, false, 2400, 500)
    assert.deepEqual(p.pending, {})
    p = nextPending(p.pending, false, false, 3000, 500)
    p = nextPending(p.pending, false, true, 3600, 500)
    assert.deepEqual(p, { pending: {}, go: false }, 'not while you write in the box')
    p = nextPending(p.pending, false, false, 4000, 500)
    p = nextPending(p.pending, false, false, 4500, 500)
    assert.deepEqual(p, { pending: { since: 4000 }, go: true })
    assert.equal(nextPending({}, false, false, 1, 0).go, true)
  })

  test('the clone is never touched when it has local changes or commits, or is on another branch', () => {
    assert.equal(blockerOf(repo()), '')
    assert.equal(blockerOf(repo({ dirty: true })), 'its git clone has local changes')
    assert.equal(blockerOf(repo({ branch: 'feat/x' })), 'its git clone is on the branch feat/x, not main')
    assert.equal(blockerOf(repo({ branch: '' })), "its git clone isn't on a branch (it should be on main)")
    assert.equal(blockerOf(repo({ outgoing: 1 })), "its git clone has 1 local commit that origin doesn't")
    assert.equal(blockerOf(repo({ outgoing: 2 })), "its git clone has 2 local commits that origin doesn't")
    assert.equal(blockerOf(repo({ main: '' })), 'its git clone has no origin/main to update from')
  })

  test('only code clued runs is worth a reload', () => {
    for (const f of ['app/main.ts', 'app/vendor/bidi-js.mjs', 'bin/clued', 'hooks/model.ts', 'panel/main.ts', 'package.json']) assert.equal(isRuntime(f), true, f)
    for (const f of ['docs/usage.md', 'README.md', 'tests/unit/x.test.ts', 'eval/a.ts', 'scripts/check-private.sh', '.github/workflows/test.yml', '.githooks/pre-commit', 'LICENSE', '.gitignore']) assert.equal(isRuntime(f), false, f)
  })

  test('the notice: a pending reload first, then new code on disk, then an update on GitHub', () => {
    const base = { pending: null, changed: false, repo: repo({ incoming: 3, subjects: ['Newest', 'Older'], target: 'b' }), offerUpdate: true }
    assert.deepEqual(noticeOf(base, NONE, false), { kind: 'available', count: 3, subject: 'Newest' })
    assert.equal(noticeOf({ ...base, offerUpdate: false }, NONE, false), null)
    assert.equal(noticeOf({ ...base, repo: repo({ incoming: 3, dirty: true }) }, NONE, false), null, 'not for a clone never to touch')
    assert.equal(noticeOf({ ...base, repo: null }, NONE, false), null)
    assert.deepEqual(noticeOf({ ...base, changed: true }, { working: false, agents: 2, shells: 0 }, false), { kind: 'changed', running: '2 running agents' })
    assert.deepEqual(noticeOf({ ...base, changed: true, pending: {} }, NONE, true), { kind: 'pending', running: '', typing: true })
  })

  test("the notice's words, and what a click on them runs", () => {
    const ran: string[] = []
    const act = { reload: () => ran.push('reload'), update: () => ran.push('update'), cancel: () => ran.push('cancel') }
    let l = noticeSpans({ kind: 'changed', running: '' }, act)
    assert.equal(textOf(l), '↻ clued was updated: /reload to use it')
    assert.ok(l.every(s => s.action))
    l[2]!.action!()
    assert.equal(textOf(noticeSpans({ kind: 'changed', running: '2 running agents' }, act)), '↻ clued was updated: /reload stops 2 running agents')
    l = noticeSpans({ kind: 'available', count: 2, subject: 'Faster start' }, act)
    assert.equal(textOf(l), '↑ clued update available (2 new): /update · Faster start')
    l.at(-1)!.action!()
    assert.equal(textOf(noticeSpans({ kind: 'available', count: 1, subject: '' }, act)), '↑ clued update available (1 new): /update')
    l = noticeSpans({ kind: 'pending', running: '1 background command', typing: false }, act)
    assert.equal(textOf(l), '↻ clued reloads when nothing runs (1 background command) · reload now  ✕')
    l.find(s => s.text === 'reload now')!.action!()
    l.find(s => s.text === '✕')!.action!()
    assert.equal(textOf(noticeSpans({ kind: 'pending', running: '', typing: true }, act)), '↻ clued reloads once the box is empty · reload now  ✕')
    assert.equal(textOf(noticeSpans({ kind: 'pending', running: '', typing: false }, act)), '↻ clued reloads in a moment · reload now  ✕')
    assert.deepEqual(ran, ['reload', 'update', 'reload', 'cancel'])
  })

  test('a notice too long for its room loses its longest words first, never its commands', () => {
    const l = noticeSpans({ kind: 'pending', running: '1 background command', typing: false }, { reload() {}, update() {}, cancel() {} })
    assert.equal(fitNotice(l, 200), l)
    const fit = fitNotice(l, 50)
    assert.equal(cells(textOf(fit)), 50)
    assert.equal(textOf(fit), '↻ clued reloads when nothing runs… · reload now  ✕')
    // No room even then: as it was (the row clips it).
    assert.equal(fitNotice(l, 10), l)
  })

  test('the commits that come in: at most 10, then how many more', () => {
    const subjects = Array.from({ length: 12 }, (_, i) => `Commit ${i + 1}`)
    assert.deepEqual(subjectLines(subjects.slice(0, 2), 2), ['• Commit 1', '• Commit 2'])
    const l = subjectLines(subjects, 25)
    assert.equal(l.length, MAX_SUBJECTS + 1)
    assert.equal(l.at(-1), 'and 15 more')
  })

  test("the /update card's words and actions, in each phase", () => {
    const say = (v: View) => viewText(v).lines.map(l => l.text).join(' | ')
    const acts = (v: View) => viewText(v).actions.map(a => a.id)
    assert.equal(say({ phase: 'checking' }), 'Checking GitHub for a newer clued…')
    assert.match(say({ phase: 'none' }), /doesn't run from a git clone/)
    assert.equal(say({ phase: 'blocked', reason: 'its git clone has local changes', dir: '/tmp/c' }), 'Not updating: its git clone has local changes, and clued never touches those. | Update it by hand: git -C /tmp/c pull --ff-only')
    assert.equal(say({ phase: 'failed', error: 'Could not resolve host', dir: '/tmp/c' }), "Couldn't check GitHub: Could not resolve host | Try /update again later. Update it by hand: git -C /tmp/c pull --ff-only")
    assert.equal(say({ phase: 'current', head: 'abcdef123', changed: false, running: '', pending: false }), 'clued is up to date (abcdef1).')
    assert.deepEqual(acts({ phase: 'current', head: 'abcdef123', changed: false, running: '', pending: false }), [])
    assert.deepEqual(acts({ phase: 'current', head: 'abcdef123', changed: true, running: '', pending: false }), ['now'])
    assert.deepEqual(acts({ phase: 'current', head: 'abcdef123', changed: true, running: "Claude's turn", pending: false }), ['wait', 'now'])
    assert.deepEqual(acts({ phase: 'current', head: 'abcdef123', changed: true, running: "Claude's turn", pending: true }), ['now', 'cancel'])
    const ready: View = { phase: 'ready', count: 12, subjects: Array.from({ length: 10 }, (_, i) => `S${i}`), target: 'b', running: '' }
    assert.match(say(ready), /^12 new commits on GitHub: \| • S0 \| .* \| • S9 \| and 2 more \| Updating fast-forwards the clone \(no merge, no rebase\), then reloads clued on this session\.$/)
    assert.deepEqual(viewText(ready).actions, [{ id: 'update', label: '↓ update and reload' }])
    assert.deepEqual(viewText({ ...ready, running: '1 running agent' }).actions, [{ id: 'update', label: '↓ update' }])
    // A new bin/clued: no reload by itself, a quit and a start.
    assert.match(say({ ...ready, launcher: true }), /then asks you to quit and start clued again: bin\/clued changes\.$/)
    assert.deepEqual(viewText({ ...ready, launcher: true }).actions, [{ id: 'update', label: '↓ update' }])
    assert.match(say({ ...ready, stale: 'timed out' }), /^Couldn't reach GitHub just now \(timed out\): these came with the last check\./)
    assert.equal(say({ phase: 'pulling' }), 'Updating…')
    assert.equal(say({ phase: 'pullFailed', error: 'Not possible to fast-forward, aborting.', dir: '/tmp/c' }), "Couldn't fast-forward, so nothing was changed: Not possible to fast-forward, aborting. | Update it by hand: git -C /tmp/c pull --ff-only")
    const pulled: View = { phase: 'pulled', count: 2, runtime: true, launcher: false, running: '2 running agents', pending: false }
    assert.equal(say(pulled), 'Updated: 2 commits. | Still running: 2 running agents. Reload when they finish, or now, which stops them.')
    assert.deepEqual(viewText(pulled).actions.map(a => a.label), ['↻ reload when they finish', '↻ reload now (stops them)'])
    assert.equal(say({ ...pulled, pending: true }), 'Updated: 2 commits. | clued reloads once nothing runs (now: 2 running agents).')
    assert.match(say({ ...pulled, launcher: true, running: '' }), /bin\/clued changed too: quit and start clued again/)
    assert.equal(say({ ...pulled, runtime: false }), 'Updated: 2 commits, only docs and tests: nothing to reload.')
    // Laid out: wrapped to the width, warnings in yellow.
    const lines = viewLines({ phase: 'blocked', reason: 'its git clone has local changes', dir: '/tmp/c' }, 30, wrap)
    assert.ok(lines.length > 2 && lines.every(l => cells(textOf(l)) <= 30))
    for (const v of [ready, { phase: 'checking' } as View, { ...ready, stale: 'x' }]) assert.ok(viewLines(v, 60, wrap).length)
  })

  test('the time of the last check, kept in ~/.clued/update.json', () => {
    const home = mkdtempSync(join(tmpdir(), 'clued-update-home-'))
    try {
      assert.equal(readChecked(home), null)
      writeChecked(home, { at: 123, ok: false })
      assert.deepEqual(readChecked(home), { at: 123, ok: false })
      writeFileSync(checkFile(home), '{"at":"soon"}')
      assert.equal(readChecked(home), null)
      // A home it can't write to: no error.
      writeChecked(join(home, '.clued', 'update.json', 'x'), { at: 1, ok: true })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

// ---- Against real git -------------------------------------------------------------------------------

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'init.defaultBranch=main', ...args], { encoding: 'utf8', env: ENV }).trim()

/** A remote (bare), clued's clone of it, and up: another clone to push from. */
function world() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'clued-update-')))
  const remote = join(dir, 'remote.git')
  const clone = join(dir, 'clone')
  const up = join(dir, 'up')
  const home = join(dir, 'home')
  mkdirSync(home)
  git(dir, 'init', '-q', '--bare', remote)
  git(dir, 'clone', '-q', remote, up)
  const commit = (repo: string, file: string, text: string, subject: string, push = repo === up) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true })
    writeFileSync(join(repo, file), text)
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', subject)
    if (push) git(repo, 'push', '-q', 'origin', 'HEAD')
    return git(repo, 'rev-parse', 'HEAD')
  }
  commit(up, 'app/main.ts', 'v1\n', 'The first clued')
  git(dir, 'clone', '-q', remote, clone)
  const g = gitIn(clone, ENV)
  /** Counts the fetches it runs. */
  const fetches: string[][] = []
  const counted: Git = (args, t) => (args[0] === 'fetch' && fetches.push(args), g(args, t))
  const updater = (env: Record<string, string> = {}, now?: () => number) => new Updater({ dir: clone, home, env: { ...ENV, ...env }, git: counted, ...(now ? { now } : {}), changed: () => changes.push(1) })
  const changes: number[] = []
  return { dir, remote, clone, up, home, commit, g, fetches, changes, updater, done: () => rmSync(dir, { recursive: true, force: true }) }
}

describe('update against git', () => {
  test('reading the clone: up to date, then commits on origin counted once fetched, newest first', async () => {
    const w = world()
    try {
      let r = (await readRepo(w.g))!
      assert.equal(r.branch, 'main')
      assert.equal(r.main, 'main')
      assert.equal(r.dirty, false)
      assert.equal(r.incoming, 0)
      for (let i = 1; i <= 12; i++) w.commit(w.up, 'app/main.ts', `v${i + 1}\n`, `Change ${i}`)
      r = (await readRepo(w.g))!
      assert.equal(r.incoming, 0, 'not fetched yet')
      await w.g(['fetch', '-q', 'origin'])
      r = (await readRepo(w.g))!
      assert.equal(r.incoming, 12)
      assert.equal(r.outgoing, 0)
      assert.equal(r.target, git(w.up, 'rev-parse', 'HEAD'))
      assert.equal(r.subjects.length, MAX_SUBJECTS)
      assert.equal(r.subjects[0], 'Change 12')
      // No origin/HEAD: origin's main is found all the same.
      git(w.clone, 'remote', 'set-head', 'origin', '-d')
      assert.equal((await readRepo(w.g))!.main, 'main')
      // Not a git clone at all.
      assert.equal(await readRepo(gitIn(w.home, ENV)), null)
      assert.equal(await placesOf(gitIn(join(w.dir, 'nowhere'), ENV)), null)
    } finally {
      w.done()
    }
  })

  test('local changes, another branch, a detached HEAD and local commits are seen', async () => {
    const w = world()
    try {
      writeFileSync(join(w.clone, 'app', 'main.ts'), 'mine\n')
      assert.equal(blockerOf((await readRepo(w.g))!), 'its git clone has local changes')
      git(w.clone, 'checkout', '-q', '--', 'app/main.ts')
      // An untracked file isn't a local change.
      writeFileSync(join(w.clone, 'notes.txt'), 'x')
      assert.equal(blockerOf((await readRepo(w.g))!), '')
      git(w.clone, 'checkout', '-q', '-b', 'feat/x')
      assert.equal(blockerOf((await readRepo(w.g))!), 'its git clone is on the branch feat/x, not main')
      git(w.clone, 'checkout', '-q', '--detach')
      assert.match(blockerOf((await readRepo(w.g))!), /isn't on a branch/)
      git(w.clone, 'checkout', '-q', 'main')
      w.commit(w.clone, 'app/mine.ts', 'x\n', 'Mine')
      assert.equal(blockerOf((await readRepo(w.g))!), "its git clone has 1 local commit that origin doesn't")
      // origin has no main (nor master): nothing to update from.
      git(w.clone, 'remote', 'remove', 'origin')
      assert.equal(blockerOf((await readRepo(w.g))!), 'its git clone has no origin/main to update from')
    } finally {
      w.done()
    }
  })

  test("HEAD moves: noticed from the refs' stamp, only when code clued runs changed", async () => {
    const w = world()
    try {
      // Its first look waits for the app's start.
      const t0 = Date.now()
      await new Updater({ dir: w.clone, home: w.home, env: ENV, changed: () => {}, delayMs: 150 }).started()
      assert.ok(Date.now() - t0 >= 140)
      const u = w.updater({ CLUED_UPDATE_CHECK: 'off' })
      await u.started()
      const head = git(w.clone, 'rev-parse', 'HEAD')
      assert.equal(u.startHead, head)
      const stamp = refStamp(u.places!)
      await u.poll()
      assert.equal(u.changed, false)
      assert.equal(refStamp(u.places!), stamp, 'nothing moved')
      w.commit(w.clone, 'docs/usage.md', 'more\n', 'Docs', false)
      assert.notEqual(refStamp(u.places!), stamp)
      await u.poll()
      assert.equal(u.changed, false, 'docs alone')
      assert.deepEqual(u.files, ['docs/usage.md'])
      w.commit(w.clone, 'app/main.ts', 'v2\n', 'Code', false)
      await u.poll()
      assert.equal(u.changed, true)
      assert.ok(w.changes.length > 0, 'the app is told')
      // Back where it started (a reset): no notice.
      git(w.clone, 'reset', '-q', '--hard', head)
      await u.poll()
      assert.equal(u.changed, false)
      assert.equal(w.fetches.length, 0, 'the check is off')
    } finally {
      w.done()
    }
  })

  test('origin ahead already at the start (another clued fetched): the app is told once it has looked, not at its next redraw', async () => {
    const w = world()
    try {
      w.commit(w.up, 'app/main.ts', 'v2\n', 'Faster start')
      git(w.clone, 'fetch', '-q')
      const u = w.updater({ CLUED_UPDATE_CHECK: 'off' })
      await u.started()
      assert.equal(u.repo!.incoming, 1)
      assert.equal(w.changes.length, 1, 'the line changed: the app draws it')
      assert.equal(u.offerUpdate, false, 'off: no line, though the app was told')
      const on = w.updater()
      await on.started()
      assert.equal(on.offerUpdate, true)
      assert.equal(w.changes.length, 2)
    } finally {
      w.done()
    }
  })

  test('the daily check: one quiet fetch a day, remembered; an update found is offered once, until /update shows it', async () => {
    const w = world()
    try {
      let now = 50 * DAY_MS
      w.commit(w.up, 'app/main.ts', 'v2\n', 'Faster start')
      const u = w.updater({}, () => now)
      await u.poll()
      assert.equal(w.fetches.length, 1)
      assert.deepEqual(w.fetches[0], ['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', 'origin', 'main'])
      assert.deepEqual(readChecked(w.home), { at: now, ok: true })
      assert.equal(u.repo!.incoming, 1)
      assert.equal(u.offerUpdate, true)
      // An hour later, and another clued started then: no second fetch.
      now += RETRY_MS
      await u.poll()
      await w.updater({}, () => now).poll()
      assert.equal(w.fetches.length, 1)
      // /update shows it: the line stops offering it.
      const v = await u.prepare(NONE)
      assert.equal(v.phase, 'ready')
      assert.equal(u.offerUpdate, false)
      // A newer one comes: offered again, a day later.
      w.commit(w.up, 'app/chat.ts', 'x\n', 'Calmer chat')
      now += DAY_MS
      const fetched = w.fetches.length
      await u.poll()
      assert.equal(w.fetches.length, fetched + 1)
      assert.equal(u.offerUpdate, true)
      assert.equal(u.repo!.subjects[0], 'Calmer chat')
      // CLUED_UPDATE_CHECK=off: never, and never offered.
      now += 2 * DAY_MS
      const off = w.updater({ CLUED_UPDATE_CHECK: 'off' }, () => now)
      await off.poll()
      assert.equal(w.fetches.length, fetched + 1)
      assert.equal(off.offerUpdate, false)
    } finally {
      w.done()
    }
  })

  test('polls that overlap (the first one and the first interval, with a short poll) check once', async () => {
    const w = world()
    try {
      // Failing, so a second check would fetch again rather than see the refs move.
      git(w.clone, 'remote', 'set-url', 'origin', join(w.dir, 'gone.git'))
      const u = w.updater({}, () => 7 * DAY_MS)
      await Promise.all([u.poll(), u.poll(), u.poll()])
      assert.equal(w.fetches.length, 1)
      assert.deepEqual(readChecked(w.home), { at: 7 * DAY_MS, ok: false })
    } finally {
      w.done()
    }
  })

  test('the daily check skips a clone with local changes or on another branch, and survives no network', async () => {
    const w = world()
    try {
      writeFileSync(join(w.clone, 'app', 'main.ts'), 'mine\n')
      await w.updater().poll()
      assert.equal(w.fetches.length, 0)
      assert.equal(readChecked(w.home), null)
      git(w.clone, 'checkout', '-q', '--', 'app/main.ts')
      git(w.clone, 'checkout', '-q', '-b', 'feat/x')
      await w.updater().poll()
      assert.equal(w.fetches.length, 0)
      git(w.clone, 'checkout', '-q', 'main')
      // The remote is gone (as with no network): the check fails quietly, and is tried again in an hour.
      git(w.clone, 'remote', 'set-url', 'origin', join(w.dir, 'gone.git'))
      const u = w.updater({}, () => 7 * DAY_MS)
      await u.poll()
      assert.equal(w.fetches.length, 1)
      assert.deepEqual(readChecked(w.home), { at: 7 * DAY_MS, ok: false })
      assert.equal(u.offerUpdate, false)
      // /update says so.
      const v = await u.prepare(NONE)
      assert.equal(v.phase, 'failed')
      assert.match((v as { error: string }).error, /gone\.git|does not appear|not found|No such/i)
    } finally {
      w.done()
    }
  })

  test('/update: what comes in, a fast-forward to exactly that, and what it changed', async () => {
    const w = world()
    try {
      const u = w.updater({ CLUED_UPDATE_CHECK: 'off' })
      assert.deepEqual(await u.prepare(NONE), { phase: 'current', head: git(w.clone, 'rev-parse', 'HEAD'), changed: false, running: '', pending: false })
      w.commit(w.up, 'app/main.ts', 'v2\n', 'Faster start')
      const target = w.commit(w.up, 'bin/clued', '#!/bin/sh\n', 'Launcher')
      let v = await u.prepare({ working: true, agents: 0, shells: 0 })
      // bin/clued comes too: said before the update.
      assert.deepEqual(v, { phase: 'ready', count: 2, subjects: ['Launcher', 'Faster start'], target, running: "Claude's turn", launcher: true })
      // Pushed after it was shown: not taken in.
      w.commit(w.up, 'README.md', 'later\n', 'Later')
      const r = await u.pull(target)
      assert.deepEqual(r, { ok: true, count: 2, runtime: true, launcher: true })
      assert.equal(git(w.clone, 'rev-parse', 'HEAD'), target)
      assert.equal(u.changed, true)
      // Up to date with what it fetched: newer on disk than the clued running.
      v = await u.prepare(NONE)
      assert.equal(v.phase, 'ready', 'the later commit')
      // Docs alone, but the code pulled before isn't reloaded yet: still worth a reload.
      const docs = await u.pull((v as { target: string }).target)
      assert.deepEqual(docs, { ok: true, count: 1, runtime: true, launcher: true })
      assert.equal((await w.updater({ CLUED_UPDATE_CHECK: 'off' }).pull(target)).ok, true, 'already there: nothing to do')
      w.commit(w.up, 'docs/more.md', 'x\n', 'More docs')
      const fresh = w.updater({ CLUED_UPDATE_CHECK: 'off' })
      const t3 = ((await fresh.prepare(NONE)) as { target: string }).target
      assert.deepEqual(await fresh.pull(t3), { ok: true, count: 1, runtime: false, launcher: false })
      u.pending = {}
      v = await u.prepare(NONE)
      assert.deepEqual(v, { phase: 'current', head: git(w.up, 'rev-parse', 'HEAD'), changed: true, running: '', pending: true })
      assert.ok(t3)
    } finally {
      w.done()
    }
  })

  test('/update never merges: local changes or commits made after it showed the commits stop it, and so does a file in the way', async () => {
    const w = world()
    try {
      const u = w.updater({ CLUED_UPDATE_CHECK: 'off' })
      const target = w.commit(w.up, 'app/new.ts', 'theirs\n', 'New file')
      assert.equal((await u.prepare(NONE)).phase, 'ready')
      // An untracked file where the new one goes: git won't overwrite it.
      writeFileSync(join(w.clone, 'app', 'new.ts'), 'mine\n')
      let r = await u.pull(target)
      assert.equal(r.ok, false)
      assert.match((r as { error: string }).error, /untracked working tree files would be overwritten/)
      assert.equal(readFileSync(join(w.clone, 'app', 'new.ts'), 'utf8'), 'mine\n')
      rmSync(join(w.clone, 'app', 'new.ts'))
      // A local commit: diverged, so no fast-forward; nothing changed.
      const mine = w.commit(w.clone, 'app/mine.ts', 'x\n', 'Mine', false)
      r = await u.pull(target)
      assert.deepEqual(r, { ok: false, error: "its git clone has 1 local commit that origin doesn't", blocked: true })
      assert.equal(git(w.clone, 'rev-parse', 'HEAD'), mine)
      const v = await u.prepare(NONE)
      assert.equal(v.phase, 'blocked')
      // Not a clone: nothing to do.
      const none = new Updater({ dir: join(w.dir, 'nowhere'), home: w.home, env: ENV, changed: () => {} })
      assert.deepEqual(await none.prepare(NONE), { phase: 'none' })
      await none.poll()
      assert.equal((await none.pull('x')).ok, false)
    } finally {
      w.done()
    }
  })

  test('clued update from the shell: pulls and prints what came in; up to date or not to touch, says so', async () => {
    const w = world()
    try {
      const out: string[] = []
      const say = (l: string) => out.push(l)
      assert.equal(await cliUpdate(w.clone, say, { git: w.g, home: w.home }), 0)
      assert.deepEqual(out.splice(0), ['Checking GitHub for a newer clued…', `clued is up to date (${git(w.clone, 'rev-parse', '--short=7', 'HEAD')}).`])
      w.commit(w.up, 'app/main.ts', 'v2\n', 'Faster start')
      const target = w.commit(w.up, 'docs/usage.md', 'x\n', 'Docs')
      assert.equal(await cliUpdate(w.clone, say, { git: w.g, home: w.home }), 0)
      assert.deepEqual(out.splice(0, 4), ['Checking GitHub for a newer clued…', '2 new commits:', '  • Docs', '  • Faster start'])
      assert.match(out.splice(0)[0]!, new RegExp(`^Updated \\S+clone to ${target.slice(0, 7)}\\. A clued already running says "↻ clued was updated": /reload in it`))
      assert.equal(git(w.clone, 'rev-parse', 'HEAD'), target)
      w.commit(w.up, 'docs/more.md', 'x\n', 'More docs')
      assert.equal(await cliUpdate(w.clone, say, { git: w.g, home: w.home }), 0)
      assert.match(out.splice(0).at(-1)!, /Only docs and tests changed\./)
      // Local changes: left as they are.
      w.commit(w.up, 'app/main.ts', 'v3\n', 'Again')
      writeFileSync(join(w.clone, 'app', 'main.ts'), 'mine\n')
      assert.equal(await cliUpdate(w.clone, say, { git: w.g, home: w.home }), 1)
      assert.match(out.splice(0).join('\n'), /Not updating: its git clone has local changes[^]*Update it by hand: git -C \S+clone pull --ff-only/)
      // No network, with commits fetched before: it says so and pulls nothing.
      git(w.clone, 'checkout', '-q', '--', 'app/main.ts')
      git(w.clone, 'fetch', '-q', 'origin')
      git(w.clone, 'remote', 'set-url', 'origin', join(w.dir, 'gone.git'))
      const head = git(w.clone, 'rev-parse', 'HEAD')
      assert.equal(await cliUpdate(w.clone, say, { git: w.g, home: w.home }), 1)
      assert.match(out.splice(0).at(-1)!, /^Couldn't reach GitHub: /)
      assert.equal(git(w.clone, 'rev-parse', 'HEAD'), head)
      // A file in the way of the fast-forward.
      git(w.clone, 'remote', 'set-url', 'origin', w.remote)
      const t2 = w.commit(w.up, 'app/other.ts', 'theirs\n', 'Other')
      writeFileSync(join(w.clone, 'app', 'other.ts'), 'mine\n')
      assert.equal(await cliUpdate(w.clone, say, { git: w.g, home: w.home }), 1)
      assert.match(out.join('\n'), /Couldn't fast-forward, so nothing was changed/)
      assert.notEqual(git(w.clone, 'rev-parse', 'HEAD'), t2)
    } finally {
      w.done()
    }
  })

  test('git never waits forever: past its timeout it is stopped; a git that is missing is a failure', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'clued-update-git-'))
    try {
      const slow = join(dir, 'slow-git')
      // It checks it got no terminal prompt and no askpass, then hangs.
      writeFileSync(slow, `#!/bin/sh\necho "$GIT_TERMINAL_PROMPT|$GIT_ASKPASS|$SSH_ASKPASS|$GCM_INTERACTIVE|$*" > '${dir}/got'\nexec sleep 30\n`)
      chmodSync(slow, 0o755)
      const t0 = Date.now()
      const r = await gitIn(dir, ENV, slow)(['fetch', 'origin'], 300)
      assert.ok(Date.now() - t0 < 5000)
      assert.equal(r.ok, false)
      assert.equal(r.timedOut, true)
      assert.equal(r.err, 'git fetch took longer than 0 s')
      assert.equal(readFileSync(join(dir, 'got'), 'utf8').trim(), `0|||never|-c credential.interactive=false -C ${dir} fetch origin`)
      const missing = await gitIn(dir, ENV, join(dir, 'no-git'))(['status'])
      assert.equal(missing.ok, false)
      assert.match(missing.err, /ENOENT/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
