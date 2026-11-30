import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { imageBlocks, toolImageDir, toolImages } from '../../app/tool-images.ts'
import { cleanUnused, DAY_MS } from '../../app/retention.ts'
import { stepImages } from '../../app/chat.ts'
import type { ChatCtx } from '../../app/chat.ts'
import type { Step } from '../../app/session.ts'
import type { Line } from '../../app/text.ts'

const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const img = (data: string, media_type = 'image/png') => ({ type: 'image', source: { type: 'base64', media_type, data } })
const temp = () => mkdtempSync(join(tmpdir(), 'clued-tool-images-'))
const plain = (l: Line) => l.map(s => s.text).join('')

describe('toolImages', () => {
  test('its images: none in a string or in text alone; the API\'s base64 blocks, in order', () => {
    assert.deepEqual(imageBlocks('a screenshot'), [])
    assert.deepEqual(imageBlocks([{ type: 'text', text: 'hi' }, { type: 'image', source: { type: 'url', url: 'https://x' } }]), [])
    assert.deepEqual(imageBlocks([img('AAA'), { type: 'text', text: 'x' }, img('BBB', 'image/jpeg')]), [{ type: 'image/png', data: 'AAA' }, { type: 'image/jpeg', data: 'BBB' }])
    assert.equal(toolImages([{ type: 'text', text: 'no image' }], temp()), undefined)
    assert.equal(toolImageDir('/tmp/h'), '/tmp/h/.clued/cache/tool-images')
  })

  test('each kept as a file once, named by its content, with its type\'s extension', () => {
    const dir = temp()
    try {
      const data = png.toString('base64')
      const [a, b] = toolImages([img(data), img(Buffer.from('jpeg bytes').toString('base64'), 'image/jpeg')], dir)!
      assert.match(a!.file!, /\/[0-9a-f]{32}\.png$/)
      assert.match(b!.file!, /\/[0-9a-f]{32}\.jpg$/)
      assert.deepEqual({ ...a, file: undefined }, { type: 'image/png', bytes: png.length, file: undefined })
      assert.ok(readFileSync(a!.file!).equals(png))
      // The same image again: the same file, its time set to now (in use).
      utimesSync(a!.file!, new Date(0), new Date(0))
      assert.deepEqual(toolImages([img(data)], dir), [a])
      assert.ok(Date.now() - statSync(a!.file!).mtimeMs < 60_000)
      assert.equal(readdirSync(dir).length, 2)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('one that can\'t be written: its type and size, no file', () => {
    const dir = temp()
    try {
      const blocked = join(dir, 'file')
      writeFileSync(blocked, 'not a folder')
      assert.deepEqual(toolImages([img(png.toString('base64'))], blocked), [{ type: 'image/png', bytes: png.length }])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('cut by jsonl.ts: read again whole once, kept by where the line is; else its size from the cut', () => {
    const dir = temp()
    try {
      const data = png.toString('base64')
      const cut = [img(`${data.slice(0, 8)}… [1.5 MB not loaded]`)]
      // Nothing to read it again from: how big it was, about, and no file.
      assert.deepEqual(toolImages(cut, dir), [{ type: 'image/png', bytes: Math.round((8 + 1.5e6) * 0.75) }])
      let reads = 0
      const whole = { key: '/tmp/s.jsonl:123:1500000', read: () => (reads++, [img(data)]) }
      const [a] = toolImages(cut, dir, whole)!
      assert.ok(readFileSync(a!.file!).equals(png))
      assert.equal(a!.bytes, png.length)
      // The next load finds it kept: the line isn't read again.
      assert.deepEqual(toolImages(cut, dir, whole), [a])
      assert.equal(reads, 1)
      // The line gone (the session file changed): its size from the cut, no file.
      assert.deepEqual(toolImages(cut, dir, { key: 'other', read: () => undefined }), [{ type: 'image/png', bytes: Math.round((8 + 1.5e6) * 0.75) }])
      // Not cut: the line isn't read again.
      assert.equal(toolImages([img(data)], dir, { key: 'k', read: () => assert.fail('read') })![0]!.bytes, png.length)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('cleanUnused', () => {
  test('deletes the files not used for the time given, folders and recent files spared', () => {
    const dir = temp()
    try {
      const now = Date.now()
      writeFileSync(join(dir, 'old.png'), 'x')
      writeFileSync(join(dir, 'new.png'), 'x')
      utimesSync(join(dir, 'old.png'), new Date(now - 31 * DAY_MS), new Date(now - 31 * DAY_MS))
      assert.deepEqual(cleanUnused(dir, 30 * DAY_MS, now), ['old.png'])
      assert.deepEqual(readdirSync(dir), ['new.png'])
      assert.deepEqual(cleanUnused(join(dir, 'none'), DAY_MS, now), [])
      assert.deepEqual(cleanUnused(dir, Infinity, now + 1e12), [])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('stepImages', () => {
  const opened: string[] = []
  const drawnRows: Line[] = [[{ text: '  ', image: { id: 'i', row: 0 } }], [{ text: '[image: screenshot]' }]]
  const ctx = (canDraw: boolean) => ({ cwd: '/tmp/work', media: { key: 'k', open: (p: string) => opened.push(p), image: (_alt: string, _src: string, _w: number, where?: boolean) => (canDraw && where === false ? drawnRows : undefined) } }) as unknown as ChatCtx
  const step = (name: string, input: Record<string, unknown>, images: Step['images']): Step => ({ tool: { id: 'x', name, input }, result: '', images })

  test('drawn where the terminal can, no path in its caption; else a link with its type and size that opens it', () => {
    const s = step('mcp__browser__take_screenshot', {}, [{ type: 'image/png', bytes: 2048, file: '/tmp/c/a.png' }])
    assert.deepEqual(stepImages(s, 40, 2, ctx(true), true).map(plain), ['    ', '  [image: screenshot]'])
    const link = stepImages(s, 40, 2, ctx(false), true)
    assert.deepEqual(link.map(plain), ['  [image: screenshot] PNG, 2 KB'])
    link[0]![1]!.action!()
    assert.equal(opened.at(-1), '/tmp/c/a.png')
    // Folded: the step's line.
    assert.deepEqual(stepImages(s, 40, 2, ctx(true), false).map(plain), ['  └ [image: screenshot] PNG, 2 KB'])
  })

  test('named for the file a Read read, else an image; one not kept says so, and a Read\'s opens its file', () => {
    const read = step('Read', { file_path: '/tmp/work/shot.jpg' }, [{ type: 'image/jpeg', bytes: 20e6 }])
    const l = stepImages(read, 80, 0, ctx(true), true)
    assert.deepEqual(l.map(plain), ["[image: shot.jpg] JPEG, 20.0 MB, couldn't be kept"])
    l[0]![1]!.action!()
    assert.equal(opened.at(-1), '/tmp/work/shot.jpg')
    const other = stepImages(step('mcp__charts__plot', { kind: 'bar' }, [{ type: 'image/png', bytes: 5e6 }]), 80, 0, ctx(true), true)
    assert.deepEqual(other.map(plain), ["[image: image] PNG, 5.0 MB, couldn't be kept (it is in the session file)"])
    assert.equal(other[0]![1]!.action, undefined)
    assert.deepEqual(stepImages(step('Bash', {}, undefined), 80, 0, ctx(true), true), [])
  })
})
