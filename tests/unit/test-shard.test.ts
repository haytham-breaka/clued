import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseShard, shard, testFiles } from '../../scripts/test-shard.ts'

const REPO = join(import.meta.dirname, '..', '..')

describe('CI shards (scripts/test-shard.ts)', () => {
  test('every test file is in exactly one shard, for any number of shards', () => {
    const files = testFiles()
    assert.ok(files.length > 50 && files.some(f => f.startsWith('tests/unit/')) && files.some(f => f.startsWith('tests/e2e/')))
    const times = JSON.parse(readFileSync(join(REPO, 'tests', 'timings.json'), 'utf8'))
    for (const n of [1, 2, 3, 4, 7]) {
      const all = Array.from({ length: n }, (_, i) => shard(files, times, i + 1, n)).flat()
      assert.deepEqual([...all].sort(), [...files].sort(), `${n} shards`)
    }
  })

  test('the files npm test runs: the same globs', () => {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'))
    assert.match(pkg.scripts.test, /"tests\/unit\/\*\.test\.ts" "tests\/e2e\/\*\.test\.ts"/)
  })

  test('balanced by time: the longest first, each to the shard with the least so far', () => {
    const times = { a: 10, b: 6, c: 5, d: 4, e: 1 }
    const files = Object.keys(times)
    // 10 → 1; 6 → 2; 5 → 2 (11); 4 → 1 (14); 1 → 2 (12).
    assert.deepEqual(shard(files, times, 1, 2), ['a', 'd'])
    assert.deepEqual(shard(files, times, 2, 2), ['b', 'c', 'e'])
  })

  test('a file not timed yet counts as a typical one of its folder', () => {
    const files = ['tests/e2e/new.test.ts', 'tests/unit/x.test.ts', 'tests/unit/y.test.ts']
    // The new end-to-end file (10 s) has a shard to itself; the unit files (1 s each) share the other.
    assert.deepEqual(shard(files, { 'tests/unit/x.test.ts': 2 }, 1, 2), ['tests/e2e/new.test.ts'])
    assert.deepEqual(shard(files, { 'tests/unit/x.test.ts': 2 }, 2, 2), ['tests/unit/x.test.ts', 'tests/unit/y.test.ts'])
  })

  test('the shard is i/n, from 1 to n', () => {
    assert.deepEqual(parseShard('2/4'), [2, 4])
    for (const bad of ['', '2', '2/', 'a/b', '-1/4']) assert.throws(() => parseShard(bad), /Not a shard/)
    assert.throws(() => shard(['a'], {}, 0, 4), /No shard 0\/4/)
    assert.throws(() => shard(['a'], {}, 5, 4), /No shard 5\/4/)
    assert.throws(() => shard(['a'], {}, 1, 0), /No shard 1\/0/)
  })
})
