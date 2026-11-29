import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eachLine, eachLineBack, readText, sizeText, Slim } from '../../app/jsonl.ts'
import { openSync, closeSync } from 'node:fs'

const dir = mkdtempSync(join(tmpdir(), 'clued-jsonl-'))
after(() => rmSync(dir, { recursive: true, force: true }))
let n = 0
const file = (text: string | Buffer) => {
  const p = join(dir, `f${n++}.jsonl`)
  writeFileSync(p, text)
  return p
}
const lines = (path: string, opts = {}) => {
  const out: { line: string; at: number; cut: number }[] = []
  const next = eachLine(path, (line, i) => void out.push({ line, ...i }), opts)
  return { out, next }
}
/** Slim over `text` given `step` bytes at a time. */
const slim = (text: string, maxString: number, step: number, cap = 1 << 20) => {
  const b = Buffer.from(text)
  const s = new Slim(maxString, cap)
  for (let i = 0; i < b.length; i += step) s.push(b, i, Math.min(b.length, i + step))
  return { out: s.end()?.toString('utf8'), cut: s.cut }
}

describe('eachLine: a file a chunk at a time', () => {
  test('lines across chunk edges, empty ones skipped, each with where it starts; a last line with no newline', () => {
    const p = file('{"a":1}\n\n{"b":"two"}\n{"c":3}')
    for (const chunk of [1, 2, 3, 5, 8, 64]) {
      const { out, next } = lines(p, { chunk })
      assert.deepEqual(out, [{ line: '{"a":1}', at: 0, cut: 0 }, { line: '{"b":"two"}', at: 9, cut: 0 }, { line: '{"c":3}', at: 21, cut: 0 }], `chunk ${chunk}`)
      assert.equal(next, 28)
      // Still being written: left for the next read, which starts where it does.
      const whole = lines(p, { chunk, wholeOnly: true })
      assert.deepEqual(whole.out.map(x => x.line), ['{"a":1}', '{"b":"two"}'])
      assert.equal(whole.next, 21)
    }
  })
  test('from and to: only the lines that start in between', () => {
    const p = file('{"a":1}\n{"b":2}\n{"c":3}\n')
    assert.deepEqual(lines(p, { from: 8, chunk: 3 }).out.map(x => x.line), ['{"b":2}', '{"c":3}'])
    assert.deepEqual(lines(p, { from: 8, to: 16, chunk: 3 }).out.map(x => x.line), ['{"b":2}'])
    assert.deepEqual(lines(p, { to: 9 }).out.map(x => x.line), ['{"a":1}', '{"b":2}'])
  })
  test('each can stop early', () => {
    const seen: string[] = []
    const next = eachLine(file('1\n2\n3\n'), l => (seen.push(l), l === '2'))
    assert.deepEqual(seen, ['1', '2'])
    assert.equal(next, 4)
  })
  test('a file bigger than the "too big" limit: a line past maxLine has its long strings cut, the others are whole', () => {
    // 40 small lines and a giant one in the middle, read 7 bytes at a time with a 200-byte line limit.
    const giant = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x'.repeat(5000) + '"end' }] }, toolUseResult: { stdout: 'y'.repeat(3000) } })
    const small = (i: number) => JSON.stringify({ i, text: `line ${i} ü 中` })
    const all = [...Array.from({ length: 20 }, (_, i) => small(i)), giant, ...Array.from({ length: 20 }, (_, i) => small(i + 20))]
    const p = file(all.join('\n') + '\n')
    const { out } = lines(p, { chunk: 7, maxLine: 200, maxString: 50 })
    assert.equal(out.length, 41)
    assert.deepEqual(out.filter((_, i) => i !== 20).map(x => JSON.parse(x.line).i), Array.from({ length: 40 }, (_, i) => i))
    assert.ok(out.filter((_, i) => i !== 20).every(x => x.cut === 0))
    const g = JSON.parse(out[20]!.line)
    assert.equal(g.type, 'user')
    assert.equal(g.message.content[0].content, `${'x'.repeat(50)}… [5 KB not loaded]`)
    assert.equal(g.toolUseResult.stdout, `${'y'.repeat(50)}… [3 KB not loaded]`)
    assert.equal(out[20]!.cut, 5004 + 1 - 50 + 3000 - 50)
    assert.equal(out[21]!.at, Buffer.byteLength(all.slice(0, 21).join('\n')) + 1)
  })
  test('a single line many times the chunk and the limit, with no newline at the end', () => {
    const p = file(JSON.stringify({ a: 'z'.repeat(100_000), b: 1 }))
    const { out } = lines(p, { chunk: 1000, maxLine: 4096, maxString: 10 })
    assert.deepEqual(JSON.parse(out[0]!.line), { a: `${'z'.repeat(10)}… [100 KB not loaded]`, b: 1 })
  })
  test('with `has`, only lines holding it, a long line skipped unread', () => {
    const p = file(['{"type":"user","t":1}', '{"type":"assistant"}', `{"type":"user","big":"${'q'.repeat(500)}"}`, '{"type":"user","t":2}'].join('\n'))
    assert.deepEqual(lines(p, { has: '"type":"user"', maxLine: 100, chunk: 16 }).out.map(x => JSON.parse(x.line).t), [1, 2])
  })
})

describe('Slim: cutting a JSON line\'s long strings', () => {
  test('escapes, quotes and multi-byte characters stay whole at the cut, given in any size of piece', () => {
    const value = { s: 'ab\\"cdé中😀\\\\"\n\t\u0001'.repeat(40), k: ['short', { deep: '\\'.repeat(77) + '"' }], n: 12, e: '' }
    const text = JSON.stringify(value)
    // (Keys are strings too: a limit under their length would cut them; the real one is 128 KB.)
    for (const max of [4, 5, 6, 9, 17, 33]) {
      for (const step of [1, 2, 3, 7, 64, 100_000]) {
        const { out } = slim(text, max, step)
        const got = JSON.parse(out!)
        assert.equal(got.n, 12)
        assert.equal(got.e, '')
        for (const [was, now] of [[value.s, got.s], [(value.k[1] as { deep: string }).deep, got.k[1].deep], ['short', got.k[0]]] as [string, string][]) {
          if (Buffer.byteLength(JSON.stringify(was)) - 2 <= max) assert.equal(now, was)
          else {
            const m = now.match(/^([^]*)… \[\d+ KB not loaded\]$/)
            assert.ok(m, `max ${max} step ${step}: ${now}`)
            assert.ok(was.startsWith(m[1]!), `max ${max} step ${step}`)
          }
        }
      }
    }
  })
  test('a short line comes out as it went in', () => {
    const text = '{"a":"b","c":[1,2,{"d":"\\u00e9"}]}'
    assert.deepEqual(slim(text, 100, 3), { out: text, cut: 0 })
  })
  test('more kept than the cap: the line is dropped', () => {
    const text = JSON.stringify(Array.from({ length: 100 }, () => 'abcdefgh'))
    assert.equal(slim(text, 4, 10, 200).out, undefined)
  })
  test('a line cut off inside a long string still ends its string', () => {
    assert.equal(slim('{"a":"' + 'x'.repeat(30), 5, 4).out, '{"a":"xxxxx… [1 KB not loaded]"')
  })
})

describe('eachLineBack: lines from the end', () => {
  test('their byte ranges, with or without a newline at the end, in chunks of any size', () => {
    for (const text of ['aa\nbbb\n\nc\n', 'aa\nbbb\n\nc']) {
      const p = file(text)
      for (const chunk of [1, 2, 3, 100]) {
        const got: string[] = []
        eachLineBack(p, (s, e, fd) => void got.push(readText(fd, s, e)), chunk)
        assert.deepEqual(got, ['c', 'bbb', 'aa'], `${JSON.stringify(text)} ${chunk}`)
      }
    }
    // From a line's start, backwards.
    const back: string[] = []
    const p = file('aa\nbbb\nc\n')
    eachLineBack(p, (s, e, fd) => void back.push(readText(fd, s, e)), 2, 7)
    assert.deepEqual(back, ['bbb', 'aa'])
    const stop: string[] = []
    eachLineBack(file('1\n2\n3\n'), (s, e, fd) => (stop.push(readText(fd, s, e)), true))
    assert.deepEqual(stop, ['3'])
    let called = false
    eachLineBack(file(''), () => void (called = true))
    assert.equal(called, false)
  })
  test('readText reads at most max bytes', () => {
    const fd = openSync(file('hello world'), 'r')
    assert.equal(readText(fd, 6, 11), 'world')
    assert.equal(readText(fd, 0, 11, 4), 'hell')
    closeSync(fd)
  })
})

test('sizeText', () => {
  assert.deepEqual([12, 1500, 48_200_000, 612_000_000, 2_300_000_000].map(sizeText), ['1 KB', '2 KB', '48.2 MB', '612 MB', '2.3 GB'])
})
