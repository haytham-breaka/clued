import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Decoder, frame, json, MAX_FRAME, sizeOf, T, TERM_KEYS, termKeys, withTerm } from '../../app/wire.ts'

test('a frame is its type, its length and its payload: bytes, text or JSON', () => {
  assert.deepEqual([...frame(T.input, new Uint8Array([1, 2, 3]))], [T.input, 0, 0, 0, 3, 1, 2, 3])
  assert.deepEqual([...frame(T.output, 'é')], [T.output, 0, 0, 0, 2, 0xc3, 0xa9])
  const f = frame(T.resize, { cols: 80, rows: 24 })
  assert.equal(f[0], T.resize)
  assert.equal(f.readUInt32BE(1), f.length - 5)
  assert.deepEqual(json(f.subarray(5)), { cols: 80, rows: 24 })
  assert.deepEqual([...frame(T.detach)], [T.detach, 0, 0, 0, 0])
  // A Buffer that is a view of a bigger one: only its own bytes.
  const big = Buffer.from('xxhixx')
  assert.equal(frame(T.output, big.subarray(2, 4)).subarray(5).toString(), 'hi')
})

test('the decoder reads frames however the stream cuts them, and refuses one too big', () => {
  const all = Buffer.concat([frame(T.output, 'one'), frame(T.welcome, { v: 1, panic: '' }), frame(T.detach), frame(T.output, 'x'.repeat(1000))])
  for (const cut of [1, 2, 3, 5, 7, 64, all.length]) {
    const dec = new Decoder()
    const got = []
    for (let i = 0; i < all.length; i += cut) got.push(...dec.push(all.subarray(i, i + cut)))
    assert.deepEqual(got.map(f => f.type), [T.output, T.welcome, T.detach, T.output], `cut ${cut}`)
    assert.equal(got[0]!.payload.toString(), 'one')
    assert.equal(got[2]!.payload.length, 0)
    assert.equal(got[3]!.payload.length, 1000)
  }
  const head = Buffer.alloc(5)
  head[0] = T.output
  head.writeUInt32BE(MAX_FRAME + 1, 1)
  assert.throws(() => new Decoder().push(head), /frame of/)
})

test('json and sizeOf: objects only, sizes in bounds', () => {
  assert.equal(json(Buffer.from('[1]')), undefined)
  assert.equal(json(Buffer.from('nope')), undefined)
  assert.equal(json(Buffer.from('null')), undefined)
  assert.deepEqual(sizeOf({ cols: 120, rows: 40 }), { cols: 120, rows: 40 })
  for (const bad of [undefined, {}, { cols: 0, rows: 10 }, { cols: 10, rows: 1.5 }, { cols: '80', rows: 24 }, { cols: 80, rows: 100_000 }]) assert.equal(sizeOf(bad as never), undefined)
})

test('a hello carries only the terminal keys; the holder takes them over its own environment', () => {
  const client = { TERM: 'xterm-kitty', KITTY_WINDOW_ID: '3', HOME: '/tmp/other', SECRET: 'x', WT_SESSION: undefined }
  assert.deepEqual(termKeys(client), { TERM: 'xterm-kitty', KITTY_WINDOW_ID: '3' })
  const own = { TERM: 'xterm-256color', WT_SESSION: 'abc', PATH: '/bin', HOME: '/tmp/me' }
  const env = withTerm(own, { TERM: 'xterm-kitty', KITTY_WINDOW_ID: '3', HOME: '/tmp/other', PATH: 3 })
  // The client's terminal: its keys in, the holder's terminal keys it doesn't have gone; nothing else changes.
  assert.equal(env.TERM, 'xterm-kitty')
  assert.equal(env.KITTY_WINDOW_ID, '3')
  assert.ok(!('WT_SESSION' in env))
  assert.equal(env.HOME, '/tmp/me')
  assert.equal(env.PATH, '/bin')
  assert.ok(TERM_KEYS.includes('CLUED_CLIPBOARD'))
})
