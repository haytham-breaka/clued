// Images and diagrams in Claude's replies, end to end, beyond inline-images.test.ts: a Mermaid block
// through mmdc (its look, the note while it draws, the cache, a failure, the sandbox retry), a real
// mmdc's PNG on its solid background (when mmdc is installed), every limit that keeps an image a link,
// an image's shape in the bubble, and (macOS) a JPEG turned into a PNG by the system's own sips.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { DIAGRAM_BG, MERMAID_CONFIG, MERMAID_CSS, onPath } from '../../app/diagrams.ts'
import { decodePng, encodePng } from '../../app/png.ts'
import { cells } from '../../app/text.ts'
import { unsixel } from '../unit/sixel-decode.ts'
import { withApp, WAIT_MS, writeSession } from './harness.ts'
import type { App } from './harness.ts'

/** A PNG of one colour, `w` × `h`. */
const solid = (w: number, h: number, rgb: [number, number, number]) => {
  const data = new Uint8Array(w * h * 4)
  for (let i = 0; i < w * h; i++) data.set([...rgb, 255], i * 4)
  return encodePng({ width: w, height: h, data })
}
/** Just enough of a JPEG for its size to be read: SOI, a baseline start of frame (`w` × `h`), EOI. */
const jpeg = (w: number, h: number) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9])

const env = (protocol: string) => ({ CLUED_IMAGES: protocol, CLUED_IMAGE_CELL: '10x20' })
const cache = (app: App) => join(app.home, '.clued', 'cache', 'mermaid')
const mmdcRuns = (app: App) => app.read('mmdc.log').split('\n').filter(Boolean)

/** Waits until the app's output holds `re` `n` times; returns the matches. */
async function waitOutput(app: App, re: RegExp, n = 1) {
  const until = Date.now() + WAIT_MS
  let all: RegExpMatchArray[] = []
  while (Date.now() < until) {
    all = [...app.output().matchAll(re)]
    if (all.length >= n) return all
    await new Promise(r => setTimeout(r, 50))
  }
  throw new Error(`The output holds ${all.length} of ${re}, not ${n}`)
}
/** Waits until the stubbed viewer (open.log, or Windows' through notify.log on WSL) was asked to open `name`. */
async function waitOpened(app: App, name: string) {
  const opened = () => app.read('open.log') + app.read('notify.log')
  const until = Date.now() + WAIT_MS
  while (!opened().includes(name) && Date.now() < until) await new Promise(r => setTimeout(r, 50))
  assert.ok(opened().includes(name), `${name} not opened:\n${opened()}`)
}

/**
 * A fake mmdc: logs its arguments and "draws" by copying diagram.png to its -o. The source decides the
 * rest: "slow" waits for release-mmdc, "bad" fails as a parse error, and "sandbox" fails as Chrome's
 * sandbox does unless a puppeteer config (-p) is given.
 */
function fakeMmdc(dir: string) {
  writeFileSync(join(dir, 'diagram.png'), solid(300, 150, [16, 23, 29]))
  const path = join(dir, 'bin', 'mmdc')
  writeFileSync(path, [
    '#!/usr/bin/env bash',
    `echo "$*" >> '${dir}/mmdc.log'`,
    'in=; out=; p=',
    'while [ $# -gt 0 ]; do case "$1" in -i) in="$2";; -o) out="$2";; -p) p="$2";; esac; shift; done',
    'src=$(cat "$in")',
    `case "$src" in *slow*) while [ ! -f '${dir}/release-mmdc' ]; do sleep 0.05; done;; esac`,
    'case "$src" in *bad*) echo "Error: Parse error on line 2:" >&2; exit 1;; esac',
    'case "$src" in *sandbox*) [ -z "$p" ] && { echo "Error: Failed to launch the browser process! No usable sandbox!" >&2; exit 1; };; esac',
    `cp '${dir}/diagram.png' "$out"`,
  ].join('\n') + '\n')
  chmodSync(path, 0o755)
}
const reply = (dir: string, md: string) => writeFileSync(join(dir, 'reply.md'), md)
const block = (src: string) => ['```mermaid', src, '```'].join('\n')

describe('diagrams in replies', () => {
  test('a Mermaid block: a note while mmdc draws, in clued\'s look on its solid background, then the diagram in place of the code; drawn once per source', () =>
    withApp({ env: env('sixel'), setup: ({ dir }) => { fakeMmdc(dir); reply(dir, `The flow:\n\n${block('graph TD\n  slow --> done')}\n\nThat is it.`) } }, async app => {
      await app.send('say the reply file')
      let s = await app.waitIdle('◌ drawing the diagram…')
      assert.match(s, /graph TD/)
      assert.match(s, /slow --> done/)
      // Its look, written before mmdc runs: the config with the solid background, the CSS, and the arguments.
      // The note shows as mmdc is started, which can be before the fake has logged its arguments.
      await app.waitFor(() => mmdcRuns(app).length > 0)
      const [args] = mmdcRuns(app)
      const mm = cache(app)
      assert.match(args!, new RegExp(`^-i ${mm}/[0-9a-f]{32}\\.mmd -o ${mm}/[0-9a-f]{32}\\.tmp\\.png -c ${mm}/theme\\.json -C ${mm}/theme\\.css -b ${DIAGRAM_BG} -s 2 -q$`))
      const theme = JSON.parse(readFileSync(join(mm, 'theme.json'), 'utf8'))
      assert.deepEqual(theme, MERMAID_CONFIG)
      assert.equal(theme.themeVariables.background, DIAGRAM_BG)
      assert.equal(readFileSync(join(mm, 'theme.css'), 'utf8'), MERMAID_CSS)
      // Drawn: the diagram in the code's place, ⧉ copy beside its caption, the Sixel written once.
      app.release('mmdc')
      s = await app.waitFor(s => s.includes('[image: diagram]  ⧉ copy') && !s.includes('slow --> done'))
      assert.ok(!s.includes('◌ drawing the diagram…'))
      assert.match(s, /The flow:/)
      assert.match(s, /That is it\./)
      const [m] = await waitOutput(app, /\x1bP0;1;0q"1;1;(\d+);(\d+)[^\x1b]*\x1b\\/g)
      const img = unsixel(m![0].slice(m![0].indexOf('\x1bP')))
      // Sixel has at most 256 colours: near enough.
      assert.ok([...img.data.slice(0, 3)].every((v, i) => Math.abs(v - [16, 23, 29][i]!) <= 10), `the Sixel starts with ${[...img.data.slice(0, 3)]}`)
      // Kept by its source: the PNG in the cache, nothing left over.
      const files = readdirSync(mm).sort()
      assert.equal(files.filter(f => /^[0-9a-f]{32}\.png$/.test(f)).length, 1, files.join(' '))
      assert.ok(!files.some(f => f.endsWith('.mmd') || f.endsWith('.tmp.png')), files.join(' '))
      // The same diagram again: from the cache, mmdc not run.
      await app.send('say the reply file')
      await app.waitFor(s => s.split('[image: diagram]  ⧉ copy').length === 3)
      assert.equal(mmdcRuns(app).length, 1)
    }))

  test('a drawn diagram is kept: a resumed session draws it from ~/.clued/cache, without running mmdc', async () => {
    const keep = mkdtempSync(join(tmpdir(), 'clued-mermaid-'))
    const text = `The flow:\n\n${block('graph LR\n  kept --> again')}\n\nThat is it.`
    try {
      await withApp({ env: env('sixel'), setup: ({ dir }) => { fakeMmdc(dir); reply(dir, text) } }, async app => {
        await app.send('say the reply file')
        await app.waitIdle('[image: diagram]  ⧉ copy')
        cpSync(cache(app), keep, { recursive: true })
      })
      const at = new Date(Date.now() - 60_000).toISOString()
      await withApp({
        env: env('sixel'),
        args: ['--resume', 'dia-1'],
        setup: ({ dir, home, work }) => {
          fakeMmdc(dir)
          cpSync(keep, join(home, '.clued', 'cache', 'mermaid'), { recursive: true })
          writeSession(home, work, 'dia-1', [
            { type: 'user', timestamp: at, message: { role: 'user', content: 'draw it' } },
            { type: 'assistant', timestamp: at, message: { content: [{ type: 'text', text }] } },
          ])
        },
      }, async app => {
        const s = await app.waitFor('[image: diagram]  ⧉ copy')
        assert.ok(!s.includes('kept --> again'), 'drawn, not shown as code')
        await waitOutput(app, /\x1bP0;1;0q"1;1;\d+;\d+/g)
        assert.deepEqual(mmdcRuns(app), [])
      })
    } finally {
      rmSync(keep, { recursive: true, force: true })
    }
  })

  test('mmdc fails: the line says why and the code stays; Chrome\'s sandbox failing is tried once more without it', () =>
    withApp({ env: env('sixel'), height: 44, setup: ({ dir }) => { fakeMmdc(dir); reply(dir, `First:\n\n${block('graph TD\n  bad --> worse')}\n\nSecond:\n\n${block('graph TD\n  sandbox --> fine')}\n\nEnd.`) } }, async app => {
      await app.send('say the reply file')
      const s = await app.waitFor(s => s.includes("⚠ couldn't draw the diagram: Error: Parse error on line 2:") && s.includes('[image: diagram]  ⧉ copy'))
      assert.match(s, /bad --> worse/)
      assert.ok(!s.includes('sandbox --> fine'), 'the second one is drawn')
      // The sandbox: refused, then again with a puppeteer config that turns it off.
      const runs = mmdcRuns(app)
      assert.equal(runs.length, 3, runs.join('\n'))
      assert.ok(!runs[1]!.includes(' -p '))
      assert.match(runs[2]!, / -p \S+\/no-sandbox\.json /)
      assert.deepEqual(JSON.parse(readFileSync(join(cache(app), 'no-sandbox.json'), 'utf8')), { args: ['--no-sandbox'] })
    }))

  test('with no images (CLUED_IMAGES=off, as inside tmux): a drawn diagram is a link under its code that opens it', () =>
    withApp({ env: env('off'), setup: ({ dir }) => { fakeMmdc(dir); reply(dir, `The flow:\n\n${block('graph TD\n  off --> link')}\n\nThat is it.`) } }, async app => {
      await app.send('say the reply file')
      const s = await app.waitFor('[image: diagram]')
      assert.match(s, /off --> link/)
      assert.doesNotMatch(app.output(), /\x1bP0;1;0q|\x1b\]1337;File|\x1b_G/)
      await app.click('[image: diagram]', { area: 'chat' })
      const png = readdirSync(cache(app)).find(f => /^[0-9a-f]{32}\.png$/.test(f))!
      await waitOpened(app, png)
    }))

  test('with no images, a failing mmdc says why too (docs: "if mmdc fails, the line says why")', () =>
    withApp({ env: env('off'), setup: ({ dir }) => { fakeMmdc(dir); reply(dir, `The flow:\n\n${block('graph TD\n  bad --> silent')}\n\nThat is it.`) } }, async app => {
      await app.send('say the reply file')
      await app.waitFor(() => mmdcRuns(app).length === 1)
      await app.waitIdle('That is it.')
      await app.settle(1000)
      const s = app.screen()
      assert.match(s, /Parse error on line 2/, `mmdc failed (${mmdcRuns(app)[0]}), and the screen says nothing of it:\n${s}`)
    }))

  // On this machine when mmdc is installed (npm i -g @mermaid-js/mermaid-cli); CI has none.
  const realMmdc = onPath(['mmdc'])
  test('a real mmdc: the PNG is on an opaque, solid DIAGRAM_BG background, edge to edge, with the diagram on it', { skip: realMmdc ? false : 'mmdc is not installed', timeout: 180_000 }, () =>
    // Its headless Chrome is where puppeteer put it, under your own home (the app's HOME is a temp one).
    withApp({ env: { ...env('sixel'), PUPPETEER_CACHE_DIR: process.env.PUPPETEER_CACHE_DIR ?? join(homedir(), '.cache', 'puppeteer') }, setup: ({ dir }) => reply(dir, `The flow:\n\n${block('graph LR\n  Checkout --> Paid --> Shipped')}\n\nThat is it.`) }, async app => {
      await app.send('say the reply file')
      await app.waitFor(s => s.includes('[image: diagram]  ⧉ copy') || s.includes("couldn't draw"), 150_000)
      assert.ok(!app.screen().includes("couldn't draw"), app.screen())
      const file = readdirSync(cache(app)).find(f => /^[0-9a-f]{32}\.png$/.test(f))!
      const img = decodePng(readFileSync(join(cache(app), file)))
      const bg = [16, 23, 29]
      const px = (x: number, y: number) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)]
      const isBg = (p: number[]) => p[3] === 255 && p.slice(0, 3).every((v, i) => Math.abs(v - bg[i]!) <= 2)
      // Every pixel of its border: opaque, and the diagram's own dark background.
      const edge: number[][] = []
      for (let x = 0; x < img.width; x++) edge.push(px(x, 0), px(x, img.height - 1))
      for (let y = 0; y < img.height; y++) edge.push(px(0, y), px(img.width - 1, y))
      const off = edge.filter(p => !isBg(p))
      assert.equal(off.length, 0, `${off.length} of ${edge.length} border pixels are not ${DIAGRAM_BG}, e.g. ${JSON.stringify(off.slice(0, 3))}`)
      // Not transparent anywhere, and the diagram is on it: a fair share of pixels that aren't background.
      let clear = 0
      let ink = 0
      for (let i = 0; i < img.width * img.height; i++) {
        if (img.data[i * 4 + 3]! < 255) clear++
        else if (!isBg([...img.data.slice(i * 4, i * 4 + 4)])) ink++
      }
      assert.equal(clear, 0, `${clear} pixels not opaque`)
      assert.ok(ink / (img.width * img.height) > 0.01, `only ${ink} pixels of ${img.width * img.height} drawn`)
      // The image the terminal gets starts with the same background.
      const [m] = await waitOutput(app, /\x1bP0;1;0q[^\x1b]*\x1b\\/g)
      const sx = unsixel(m![0])
      // (Sixel has at most 256 colours: near enough.)
      assert.ok([...sx.data.slice(0, 3)].every((v, i) => Math.abs(v - bg[i]!) <= 10), `the Sixel starts with ${[...sx.data.slice(0, 3)]}`)
    }))
})

/**
 * A PATH with only the app's fakes, node and a shell's basic tools: no sips, ImageMagick, ffmpeg or
 * rsvg-convert, whatever this machine has (a GitHub runner has ImageMagick in /usr/bin).
 */
function bareTools(dir: string) {
  const sys = join(dir, 'sys')
  mkdirSync(sys)
  for (const name of ['bash', 'sh', 'cat', 'cp', 'basename', 'sleep', 'chmod', 'tr', 'dirname', 'mkdir'])
    try {
      symlinkSync(execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim(), join(sys, name))
    } catch {}
}

describe('images that stay links', () => {
  test('a missing file, a URL, a file over 10 MB, a JPEG and an SVG with no tool to convert them: links, nothing drawn; a click opens one', () => {
    let d = ''
    return withApp({
      isolatePath: true,
      env: { ...env('sixel'), get PATH() { return `${d}/bin:${d}/node-bin:${d}/sys` } },
      setup: ({ dir }) => {
        d = dir
        bareTools(dir)
        const big = Buffer.alloc((10 << 20) + 1)
        solid(20, 20, [200, 0, 0]).copy(big)
        writeFileSync(join(dir, 'big.png'), big)
        writeFileSync(join(dir, 'photo.jpg'), jpeg(200, 100))
        writeFileSync(join(dir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#123"/></svg>')
        reply(dir, [
          `Gone: ![gone](${dir}/nope.png)`, '',
          'Remote: ![remote](https://example.com/logo.png)', '',
          `Big: ![big](${dir}/big.png)`, '',
          `Photo: ![photo](${dir}/photo.jpg)`, '',
          `Logo: ![logo](${dir}/logo.svg)`, '',
          'End.',
        ].join('\n'))
      },
    }, async app => {
      await app.send('say the reply file')
      const s = await app.waitIdle('End.')
      for (const line of ['Gone: [image: gone]', 'Remote: remote (https://example.com/logo.png)', 'Big: [image: big]', 'Photo: [image: photo]', 'Logo: [image: logo]'])
        assert.ok(s.includes(line), `${line}\n${s}`)
      await app.settle()
      assert.doesNotMatch(app.output(), /\x1bP0;1;0q|\x1b\]1337;File|\x1b_G/)
      // Nothing was converted: no tool for it.
      assert.ok(!existsSync(join(app.home, '.clued', 'cache', 'images')))
      await app.click('[image: big]', { area: 'chat' })
      await waitOpened(app, 'big.png')
    })
  })

  test('iTerm2 takes a JPEG as it is: OSC 1337 with the file\'s own bytes', () =>
    withApp({ env: env('iterm'), setup: ({ dir }) => { writeFileSync(join(dir, 'photo.jpg'), jpeg(200, 100)); reply(dir, `Photo:\n\n![photo](${dir}/photo.jpg)\n\nEnd.`) } }, async app => {
      await app.send('say the reply file')
      await app.waitIdle('[image: photo]')
      const [m] = await waitOutput(app, /\x1b\]1337;File=inline=1;size=(\d+);width=20;height=5;preserveAspectRatio=1;doNotMoveCursor=1:([A-Za-z0-9+/=]+)\x07/g)
      assert.deepEqual(Buffer.from(m![2]!, 'base64'), jpeg(200, 100))
    }))

  test('macOS: a JPEG for kitty is turned into a PNG by the system\'s sips, kept in ~/.clued/cache/images, and drawn', { skip: process.platform === 'darwin' ? false : 'macOS only (sips)' }, () =>
    withApp({
      env: env('kitty'),
      setup: ({ dir }) => {
        writeFileSync(join(dir, 'chart.png'), solid(200, 100, [0, 0, 255]))
        execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', join(dir, 'chart.png'), '--out', join(dir, 'photo.jpg')], { stdio: 'ignore' })
        reply(dir, `Photo:\n\n![photo](${dir}/photo.jpg)\n\nEnd.`)
      },
    }, async app => {
      await app.send('say the reply file')
      await app.waitIdle('[image: photo]')
      const [m] = await waitOutput(app, /\x1b_Ga=t,f=100,t=d,i=\d+,q=2,m=\d;([A-Za-z0-9+/=]+)\x1b\\/g)
      assert.equal(Buffer.from(m![1]!, 'base64').subarray(1, 4).toString(), 'PNG')
      await waitOutput(app, /\x1b_Ga=p,i=\d+,p=1,c=20,r=5,C=1,q=2\x1b\\/g)
      const conv = readdirSync(join(app.home, '.clued', 'cache', 'images'))
      assert.ok(conv.some(f => /^[0-9a-f]{32}\.png$/.test(f)), conv.join(' '))
    }))
})

describe('images in tool results (a screenshot)', () => {
  const shots = (app: App) => join(app.home, '.clued', 'cache', 'tool-images')
  const shot = solid(240, 120, [30, 140, 90])

  test('drawn in the step where the terminal can: a screenshot\'s PNG, kept once in ~/.clued/cache/tool-images', () =>
    withApp({ env: env('sixel'), setup: ({ dir }) => writeFileSync(join(dir, 'shot.png'), shot) }, async app => {
      await app.send('/work all')
      await app.send('take a screenshot')
      const s = await app.waitIdle('The page looks right.')
      assert.match(s, /Took a screenshot of the page/)
      assert.match(s, /\[image: screenshot\]/)
      await waitOutput(app, /\x1bP0;1;0q"1;1;\d+;\d+/g)
      const kept = readdirSync(shots(app))
      assert.equal(kept.length, 1, kept.join(', '))
      assert.ok(readFileSync(join(shots(app), kept[0]!)).equals(shot))
    }))

  test('with no images: [image: screenshot], its type and size, a click opens it; folded, the step\'s line links it too', () =>
    withApp({ env: env('off'), setup: ({ dir }) => writeFileSync(join(dir, 'shot.png'), shot) }, async app => {
      await app.send('/work all')
      await app.send('take a screenshot')
      let s = await app.waitIdle('The page looks right.')
      assert.match(s, new RegExp(`\\[image: screenshot\\] PNG, ${Math.max(1, Math.round(shot.length / 1e3))} KB`))
      assert.doesNotMatch(app.output(), /\x1bP0;1;0q|\x1b\]1337;File|\x1b_G/)
      await app.click('[image: screenshot]', { area: 'chat' })
      const file = readdirSync(shots(app))[0]!
      await waitOpened(app, file)
      // The step folded: its result's line, and the image's under it.
      await app.click('take_screenshot', { area: 'chat' })
      s = await app.waitFor('└ [image: screenshot]')
      assert.match(s, /└ Took a screenshot of the page/)
    }))

  test('a resumed session shows its screenshots too, from the session file', () => {
    const at = new Date(Date.now() - 60_000).toISOString()
    return withApp({
      env: env('off'),
      args: ['--resume', 'shot-1'],
      setup: ({ home, work }) => writeSession(home, work, 'shot-1', [
        { type: 'user', timestamp: at, message: { role: 'user', content: 'check the page' } },
        { type: 'assistant', timestamp: at, message: { content: [{ type: 'tool_use', id: 's1', name: 'mcp__browser__take_screenshot', input: {} }] } },
        { type: 'user', timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 's1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: shot.toString('base64') } }] }] } },
        { type: 'assistant', timestamp: at, message: { content: [{ type: 'text', text: 'It looks right.' }] } },
      ]),
    }, async app => {
      await app.waitFor('It looks right.')
      await app.send('/work all')
      await app.waitFor('[image: screenshot] PNG')
      assert.ok(readFileSync(join(shots(app), readdirSync(shots(app))[0]!)).equals(shot))
    })
  })
})

describe('an image\'s shape', () => {
  /** Where a Sixel was drawn (its cell) and its size in pixels, the last time. */
  const lastSixel = async (app: App, n: number) => {
    const all = await waitOutput(app, /\x1b\[(\d+);(\d+)H\x1bP0;1;0q"1;1;(\d+);(\d+)/g, n)
    const m = all.at(-1)!
    return { row: Number(m[1]), col: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }
  }
  /** The column of the bubble's right edge on a screen row: its last │. */
  const rightEdge = (app: App, row: number) => {
    const line = app.lines()[row - 1]!
    return cells(line.slice(0, line.lastIndexOf('│'))) + 1
  }

  test('a tall and a wide image keep their shape: at most 20 rows, no wider than the bubble', () =>
    withApp({ env: env('sixel'), height: 44, setup: ({ dir }) => {
      writeFileSync(join(dir, 'tall.png'), solid(100, 1000, [0, 160, 0]))
      writeFileSync(join(dir, 'wide.png'), solid(2000, 100, [160, 0, 0]))
      reply(dir, `Tall:\n\n![tall](${dir}/tall.png)\n\nEnd tall.`)
    } }, async app => {
      await app.send('say the reply file')
      await app.waitIdle('[image: tall]')
      // 100 × 1000 at 10 × 20 a cell: 50 rows at its own width, so 20 rows, and 4 columns to keep its shape.
      let p = await lastSixel(app, 1)
      assert.deepEqual([p.w, p.h], [40, 400])
      assert.equal(app.find('[image: tall]', { area: 'chat' })!.row - app.find('Tall:', { area: 'chat' })!.row, 22)
      reply(app.dir, `Wide:\n\n![wide](${app.dir}/wide.png)\n\nEnd wide.`)
      await app.send('say the reply file')
      await app.waitIdle('[image: wide]')
      await app.settle()
      p = await lastSixel(app, 2)
      const cols = p.w / 10
      const rows = p.h / 20
      // As wide as the bubble lets it be (it is 200 cells wide itself), its shape kept to a row's rounding.
      assert.ok(rows >= 1 && rows <= 20, `${rows} rows`)
      assert.equal(rows, Math.max(1, Math.round(cols / 40)), `${cols} × ${rows} cells for a 20:1 image`)
      assert.ok(p.col + cols - 1 < rightEdge(app, p.row), `the image's cells ${p.col}–${p.col + cols - 1} pass the bubble's edge at ${rightEdge(app, p.row)}`)
      assert.ok(cols >= 40, `only ${cols} columns`)
    }))
})
