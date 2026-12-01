import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { canConnect, claimSession, ended, ensureDir, entries, HID, isLive, logPath, MAX_SOCK, newHid, newToken, pidAlive, readEntry, releaseSession, removeEntry, runDir, sockPath, sweep, writeEntry } from '../../app/run-dir.ts'
import type { Entry } from '../../app/run-dir.ts'

const temp = () => realpathSync(mkdtempSync(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'clued-run-')))
const entry = (dir: string, hid: string, more: Partial<Entry> = {}): Entry => ({ hid, pid: process.pid, cwd: '/tmp/work', sock: join(dir, `${hid}.sock`), token: newToken(), v: 1, startedAt: Date.now(), attached: false, ...more })

test('ids are 8 base32 characters, tokens 32 random bytes', () => {
  const ids = new Set(Array.from({ length: 200 }, newHid))
  assert.equal(ids.size, 200)
  for (const id of ids) assert.match(id, HID)
  assert.match(newToken(), /^[0-9a-f]{64}$/)
  assert.equal(runDir('/tmp/h'), '/tmp/h/.clued/run')
})

test('the run folder: made 0700, tightened if looser, refused when it is a symlink or not a folder', () => {
  const t = temp()
  try {
    const dir = join(t, 'run')
    ensureDir(dir)
    assert.equal(statSync(dir).mode & 0o777, 0o700)
    chmodSync(dir, 0o755)
    ensureDir(dir)
    assert.equal(statSync(dir).mode & 0o777, 0o700)
    mkdirSync(join(t, 'elsewhere'))
    symlinkSync(join(t, 'elsewhere'), join(t, 'link'))
    assert.throws(() => ensureDir(join(t, 'link')), /not a folder/)
    writeFileSync(join(t, 'file'), '')
    assert.throws(() => ensureDir(join(t, 'file')))
  } finally {
    rmSync(t, { recursive: true, force: true })
  }
})

test('a socket path too long for a Unix socket goes to a short folder of its own', () => {
  const t = temp()
  try {
    assert.equal(sockPath(join(t, 'run'), 'abcdefgh'), join(t, 'run', 'abcdefgh.sock'))
    const deep = join(t, 'x'.repeat(MAX_SOCK))
    const p = sockPath(deep, 'abcdefgh', { XDG_RUNTIME_DIR: join(t, 'xdg') })
    assert.equal(p, join(t, 'xdg', 'clued', 'abcdefgh.sock'))
    assert.equal(statSync(join(t, 'xdg', 'clued')).mode & 0o777, 0o700)
  } finally {
    rmSync(t, { recursive: true, force: true })
  }
})

test('entries: written 0600 and whole, read back, listed oldest first, removed with or without the log', () => {
  const t = temp()
  try {
    const a = entry(t, 'aaaaaaaa', { startedAt: 2 })
    const b = entry(t, 'bbbbbbbb', { startedAt: 1, sessionId: 's1' })
    writeEntry(t, a)
    writeEntry(t, b)
    assert.equal(statSync(join(t, 'aaaaaaaa.json')).mode & 0o777, 0o600)
    assert.deepEqual(readEntry(t, 'bbbbbbbb'), b)
    assert.deepEqual(entries(t).map(e => e.hid), ['bbbbbbbb', 'aaaaaaaa'])
    // Not an entry: a bad id, a file that isn't one, one whose id doesn't match its name.
    assert.equal(readEntry(t, '../x'), undefined)
    writeFileSync(join(t, 'cccccccc.json'), '{nope')
    writeFileSync(join(t, 'dddddddd.json'), JSON.stringify({ ...a, hid: 'eeeeeeee' }))
    assert.equal(readEntry(t, 'cccccccc'), undefined)
    assert.equal(entries(t).length, 2)
    writeFileSync(logPath(t, 'aaaaaaaa'), 'an error\n')
    removeEntry(t, a, true)
    assert.ok(!existsSync(join(t, 'aaaaaaaa.json')))
    assert.ok(existsSync(logPath(t, 'aaaaaaaa')))
    removeEntry(t, a)
    assert.ok(!existsSync(logPath(t, 'aaaaaaaa')))
    assert.deepEqual(entries(join(t, 'none')), [])
  } finally {
    rmSync(t, { recursive: true, force: true })
  }
})

test('a holder is live when its pid is and its socket answers; sweep removes the others', async () => {
  const t = temp()
  const server = createServer(c => c.end())
  try {
    const live = entry(t, 'aaaaaaaa')
    await new Promise<void>(r => server.listen(live.sock, r))
    // Its pid gone (a pid no process has), or its socket not answering (a reused pid).
    const dead = entry(t, 'bbbbbbbb', { pid: 2 ** 22 + 12345 })
    const deaf = entry(t, 'cccccccc')
    for (const e of [live, dead, deaf]) writeEntry(t, e)
    assert.ok(pidAlive(process.pid))
    assert.ok(!pidAlive(dead.pid))
    assert.ok(await canConnect(live.sock))
    assert.ok(!(await canConnect(deaf.sock)))
    assert.ok(await isLive(live))
    assert.ok(!(await isLive(dead)))
    assert.deepEqual((await sweep(t)).map(e => e.hid), ['aaaaaaaa'])
    assert.deepEqual(entries(t).map(e => e.hid), ['aaaaaaaa'])
  } finally {
    server.close()
    rmSync(t, { recursive: true, force: true })
  }
})

test('sweep: a holder gone with a session leaves an ended record, shown once, and frees its session', async () => {
  const t = temp()
  try {
    const gone = entry(t, 'dddddddd', { pid: 2 ** 22 + 12346, sessionId: 'sid-1', title: 'Backfill' })
    const quiet = entry(t, 'eeeeeeee', { pid: 2 ** 22 + 12347 })
    for (const e of [gone, quiet]) writeEntry(t, e)
    assert.ok(claimSession(t, 'sid-1', gone.hid))
    assert.deepEqual(await sweep(t), [])
    // Only the one with a session to open again: its token not kept.
    const [e, ...more] = ended(t)
    assert.equal(more.length, 0)
    assert.equal(e!.hid, gone.hid)
    assert.equal(e!.title, 'Backfill')
    assert.equal(e!.token, '')
    assert.deepEqual(ended(t), [])
    assert.ok(!existsSync(join(t, 'by-session', 'sid-1')))
  } finally {
    rmSync(t, { recursive: true, force: true })
  }
})

test('one holder per session: claimed by the first, refused to a second while it runs, taken over once it has gone', () => {
  const t = temp()
  try {
    const a = entry(t, 'aaaaaaaa')
    writeEntry(t, a)
    assert.ok(claimSession(t, 'sid-1', a.hid))
    assert.ok(claimSession(t, 'sid-1', a.hid), 'again: still its own')
    assert.equal(statSync(join(t, 'by-session', 'sid-1')).mode & 0o777, 0o600)
    assert.ok(!claimSession(t, 'sid-1', 'bbbbbbbb'))
    // A second holder's release doesn't free the first's.
    releaseSession(t, 'sid-1', 'bbbbbbbb')
    assert.ok(!claimSession(t, 'sid-1', 'bbbbbbbb'))
    releaseSession(t, 'sid-1', a.hid)
    assert.ok(claimSession(t, 'sid-1', 'bbbbbbbb'))
    // Its holder gone (no entry, or a pid that is no more): taken over.
    writeEntry(t, entry(t, 'bbbbbbbb', { pid: 2 ** 22 + 12348 }))
    assert.ok(claimSession(t, 'sid-1', 'cccccccc'))
    writeFileSync(join(t, 'by-session', 'sid-2'), 'nobody00')
    assert.ok(claimSession(t, 'sid-2', 'cccccccc'))
    // Not a session id: never a path.
    assert.ok(!claimSession(t, '../x', 'cccccccc'))
    assert.ok(!claimSession(t, '', 'cccccccc'))
    releaseSession(t, 'no-such', 'cccccccc')
    assert.deepEqual(ended(join(t, 'none')), [])
  } finally {
    rmSync(t, { recursive: true, force: true })
  }
})
