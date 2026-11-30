// writeAtomic: a file the app reads back is replaced whole, through a temp file in its folder, so a
// reader never sees it half-written; and the files clued keeps its state in are written that way.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tempFor, writeAtomic } from '../../app/atomic.ts'
import { checkFile, writeChecked } from '../../app/update.ts'
import { systemIo } from '../../app/setup.ts'

const fresh = () => mkdtempSync(join(tmpdir(), 'clued-atomic-'))

describe('writeAtomic', () => {
  test('writes the text, and leaves only the file', () => {
    const d = fresh()
    const p = join(d, 'state.json')
    writeAtomic(p, '{"a":1}')
    assert.equal(readFileSync(p, 'utf8'), '{"a":1}')
    writeAtomic(p, Buffer.from('{"a":2}'))
    assert.equal(readFileSync(p, 'utf8'), '{"a":2}')
    assert.deepEqual(readdirSync(d), ['state.json'])
  })

  test('replaces the file by a rename, never in place: a reader holding the old one still reads it whole', () => {
    const d = fresh()
    const p = join(d, 'state.json')
    writeFileSync(p, JSON.stringify({ old: 'x'.repeat(100_000) }))
    const before = statSync(p).ino
    writeAtomic(p, JSON.stringify({ now: 'y'.repeat(200_000) }))
    assert.notEqual(statSync(p).ino, before, 'a new file took the name')
    assert.equal(JSON.parse(readFileSync(p, 'utf8')).now.length, 200_000)
  })

  test('the temp file is hidden, in the same folder, and never *.json (the sessions folder is listed by *.json)', () => {
    const t = tempFor('/tmp/x/sessions/abc.json')
    assert.match(t, /^\/tmp\/x\/sessions\/\.abc\.json\.\d+-\d+\.tmp$/)
    assert.notEqual(t, tempFor('/tmp/x/sessions/abc.json'), 'each write its own')
  })

  test('a file keeps its permissions; a given mode wins', { skip: process.platform === 'win32' }, () => {
    const d = fresh()
    const p = join(d, 'settings.json')
    writeFileSync(p, '{}')
    chmodSync(p, 0o600)
    writeAtomic(p, '{"b":1}')
    assert.equal(statSync(p).mode & 0o777, 0o600)
    writeAtomic(p, '{"b":2}', 0o640)
    assert.equal(statSync(p).mode & 0o777, 0o640)
  })

  test('a symlink stays one: the file it points to is replaced', () => {
    const d = fresh()
    mkdirSync(join(d, 'dotfiles'))
    const real = join(d, 'dotfiles', 'settings.json')
    writeFileSync(real, '{}')
    const link = join(d, 'settings.json')
    symlinkSync(real, link)
    writeAtomic(link, '{"c":1}')
    assert.ok(lstatSync(link).isSymbolicLink())
    assert.equal(readFileSync(real, 'utf8'), '{"c":1}')
    assert.deepEqual(readdirSync(join(d, 'dotfiles')), ['settings.json'])
  })

  test('a failed write throws, keeps the old file and leaves no temp file', () => {
    const d = fresh()
    // A folder where the file goes: the rename can't put a file there.
    const p = join(d, 'state.json')
    mkdirSync(p)
    writeFileSync(join(p, 'inside'), 'kept')
    assert.throws(() => writeAtomic(p, '{"d":1}'))
    assert.equal(readFileSync(join(p, 'inside'), 'utf8'), 'kept')
    assert.deepEqual(readdirSync(d), ['state.json'])
  })

  test('a folder it cannot write in: throws, the old file as it was', { skip: process.getuid?.() === 0 && 'root writes anywhere' }, () => {
    const d = fresh()
    const p = join(d, 'state.json')
    writeFileSync(p, 'old')
    chmodSync(d, 0o555)
    try {
      assert.throws(() => writeAtomic(p, 'new'))
    } finally {
      chmodSync(d, 0o755)
    }
    assert.equal(readFileSync(p, 'utf8'), 'old')
    assert.deepEqual(readdirSync(d), ['state.json'])
  })
})

describe('the state files are written whole', () => {
  test('~/.clued/update.json (the daily update check)', () => {
    const home = fresh()
    writeChecked(home, { at: 1, ok: true })
    const before = statSync(checkFile(home)).ino
    writeChecked(home, { at: 2, ok: false })
    assert.notEqual(statSync(checkFile(home)).ino, before)
    assert.equal(JSON.parse(readFileSync(checkFile(home), 'utf8')).at, 2)
    assert.deepEqual(readdirSync(join(home, '.clued')), ['update.json'])
  })

  test('a file /setup writes (a settings file it edits, a download it puts in place)', () => {
    const d = fresh()
    const p = join(d, 'sub', 'settings.json')
    const io = systemIo({})
    io.write(p, '{"e":1}')
    const before = statSync(p).ino
    io.write(p, Buffer.from('{"e":2}'))
    assert.notEqual(statSync(p).ino, before)
    assert.equal(readFileSync(p, 'utf8'), '{"e":2}')
    assert.deepEqual(readdirSync(join(d, 'sub')), ['settings.json'])
  })
})
