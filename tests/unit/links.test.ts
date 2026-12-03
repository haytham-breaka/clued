import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { hostOf, hrefOf, hyperlinks, isWebUrl, linkSpan, onLinkClick, openUrl, osc8, trimUrl } from '../../app/links.ts'
import { inline, markdown } from '../../app/markdown.ts'
import { arabicMode, bidiMode, setArabicMode, setBidiMode } from '../../app/bidi.ts'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cells, lineCells, wrap } from '../../app/text.ts'
import type { Line } from '../../app/text.ts'

/** Each link in spans, as (text, url). */
const links = (spans: Line) => spans.filter(s => s.link).map(s => [s.text, s.link])
const plain = (l: Line) => l.map(s => s.text).join('')

describe('URLs in text', () => {
  test('a sentence\'s punctuation after a URL is not part of it', () => {
    assert.deepEqual(links(inline('See https://example.com/a.')), [['https://example.com/a', 'https://example.com/a']])
    assert.deepEqual(links(inline('one https://a.io/x, two https://b.io/y; three https://c.io!')).map(l => l[1]), ['https://a.io/x', 'https://b.io/y', 'https://c.io'])
    assert.deepEqual(links(inline('“https://q.io/x”')).map(l => l[1]), ['https://q.io/x'])
    assert.deepEqual(links(inline('Is it https://q.io/x?')).map(l => l[1]), ['https://q.io/x'])
    // Every character is still drawn: the punctuation after the link, as it was.
    assert.equal(plain(inline('See https://example.com/a.')), 'See https://example.com/a.')
  })
  test('a closing bracket is the URL\'s only when it opened one', () => {
    assert.deepEqual(links(inline('(see https://x.io/y)')).map(l => l[1]), ['https://x.io/y'])
    assert.deepEqual(links(inline('https://en.wikipedia.org/wiki/Foo_(bar)')).map(l => l[1]), ['https://en.wikipedia.org/wiki/Foo_(bar)'])
    assert.deepEqual(links(inline('(https://en.wikipedia.org/wiki/Foo_(bar)).')).map(l => l[1]), ['https://en.wikipedia.org/wiki/Foo_(bar)'])
    assert.equal(trimUrl('https://x.io/a]'), 'https://x.io/a')
    assert.equal(trimUrl('https://x.io/a[1]'), 'https://x.io/a[1]')
  })
  test('markdown inside a URL stays the URL\'s: underscores, asterisks', () => {
    const url = 'https://github.com/a/b/blob/main/__init__.py'
    assert.deepEqual(links(inline(`open ${url} now`)), [[url, url]])
    assert.deepEqual(links(inline('**https://bold.io/x**')), [['https://bold.io/x', 'https://bold.io/x']])
    assert.equal(inline('**https://bold.io/x**')[0]!.style?.bold, true)
  })
  test('markdown links: the title and the URL beside it open it; other targets don\'t', () => {
    const spans = inline('[the PR](https://github.com/o/r/pull/1) and [here](#top) and [file](./a.md)')
    assert.deepEqual(links(spans), [['the PR', 'https://github.com/o/r/pull/1'], ['https://github.com/o/r/pull/1', 'https://github.com/o/r/pull/1']])
    const title = spans.find(s => s.text === 'the PR')!
    assert.equal(title.style?.fg, 75)
    assert.equal(title.style?.underline, true)
    assert.ok(!spans.find(s => s.text === 'here')?.action)
    assert.ok(spans.some(s => s.text === ' (./a.md)'))
    // A link whose title is its URL: shown once.
    assert.deepEqual(links(inline('[https://a.io](https://a.io)')), [['https://a.io', 'https://a.io']])
  })
  test('<https://…> autolinks lose their brackets; text that only looks like one stays as written', () => {
    assert.deepEqual(inline('at <https://a.io/b>.').map(s => s.text), ['at ', 'https://a.io/b', '.'])
    assert.equal(plain(inline('https:// alone')), 'https:// alone')
    assert.deepEqual(links(inline('https:// alone')), [])
    assert.deepEqual(links(inline('ftp://a.io and mailto:me')), [])
    assert.deepEqual(links(inline('xhttps://a.io')), [])
    // In inline code it stays code (a click copies it).
    assert.deepEqual(links(inline('`https://a.io`')), [])
  })
  test('a link is blue, underlined, left to right; a click calls the app\'s opener with the whole URL', () => {
    const [sp] = inline('https://a.io/x').filter(s => s.link)
    assert.equal(sp!.style?.fg, 75)
    assert.equal(sp!.style?.underline, true)
    assert.equal(sp!.ltr, true)
    const got: string[] = []
    onLinkClick(u => got.push(u))
    sp!.action!()
    linkSpan('t', 'https://b.io').action!()
    onLinkClick(undefined)
    sp!.action!()
    assert.deepEqual(got, ['https://a.io/x', 'https://b.io'])
  })
  test('a URL wrapped over rows: every row of it is a link to the whole URL', () => {
    const url = 'https://github.com/haytham-breaka/clued/pull/123/files#diff-abcdef0123456789abcdef0123456789'
    const rows = markdown(`Read ${url} now.`, 30)
    const pieces = rows.flatMap(r => r.filter(s => s.link))
    assert.ok(pieces.length >= 3)
    assert.ok(pieces.every(s => s.link === url && s.action))
    assert.equal(pieces.map(s => s.text).join(''), url)
    assert.ok(rows.every(r => lineCells(r) <= 30))
  })
  test('in Arabic, a URL stays left to right and whole, and a link', () => {
    const was = [bidiMode(), arabicMode()] as const
    setBidiMode('app')
    setArabicMode('app')
    try {
      const url = 'https://example.com/path/to'
      const rows = wrap(inline(`انظر ${url}، ثم ارجع`), 60)
      assert.equal(rows.length, 1)
      const sp = rows[0]!.filter(s => s.link)
      assert.equal(sp.length, 1)
      assert.equal(sp[0]!.text, url)
      assert.equal(sp[0]!.link, url)
      assert.ok(sp[0]!.action)
      // The line reads right to left, and the URL isn't mirrored inside it.
      assert.ok(rows[0]!.some(s => s.rtl))
      assert.ok(plain(rows[0]!).includes(url))
    } finally {
      setBidiMode(was[0])
      setArabicMode(was[1])
    }
  })
  test('isWebUrl and hostOf', () => {
    assert.equal(isWebUrl('https://a.io'), true)
    assert.equal(isWebUrl('http://localhost:3000/x'), true)
    assert.equal(isWebUrl('https://'), false)
    assert.equal(isWebUrl('https://[bad'), false)
    assert.equal(isWebUrl('file:///etc'), false)
    assert.equal(hostOf('https://github.com/a'), 'github.com')
    assert.equal(hostOf('http://localhost:3000/x'), 'localhost:3000')
    assert.equal(hostOf('not a url'), 'not a url')
  })
})

describe('OSC 8', () => {
  test('which terminals get hyperlinks: never in tmux or screen unless set', () => {
    assert.equal(hyperlinks({}), false)
    assert.equal(hyperlinks({ TERM_PROGRAM: 'iTerm.app' }), true)
    assert.equal(hyperlinks({ TERM_PROGRAM: 'WezTerm' }), true)
    assert.equal(hyperlinks({ TERM_PROGRAM: 'ghostty' }), true)
    assert.equal(hyperlinks({ KITTY_WINDOW_ID: '1' }), true)
    assert.equal(hyperlinks({ TERM: 'xterm-kitty' }), true)
    assert.equal(hyperlinks({ WT_SESSION: 'x' }), true)
    assert.equal(hyperlinks({ VTE_VERSION: '7600' }), true)
    assert.equal(hyperlinks({ VTE_VERSION: '4205' }), false)
    assert.equal(hyperlinks({ TERM_PROGRAM: 'Apple_Terminal' }), false)
    assert.equal(hyperlinks({ WT_SESSION: 'x', TMUX: '/tmp/t' }), false)
    assert.equal(hyperlinks({ KITTY_WINDOW_ID: '1', STY: '1.pts' }), false)
    assert.equal(hyperlinks({ TERM_PROGRAM: 'iTerm.app', TERM: 'screen-256color' }), false)
    assert.equal(hyperlinks({ TMUX: '/tmp/t', CLUED_HYPERLINKS: 'on' }), true)
    assert.equal(hyperlinks({ WT_SESSION: 'x', CLUED_HYPERLINKS: 'off' }), false)
  })
  test('the sequence takes no cells, and pieces of one URL share an id', () => {
    const url = 'https://a.io/x'
    const s = osc8(url, 'a.io/x')
    assert.match(s, /^\x1b\]8;id=[0-9a-z]+;https:\/\/a\.io\/x\x07a\.io\/x\x1b\]8;;\x07$/)
    // Without its escapes, the text's width is the text's.
    assert.equal(cells(s.replace(/\x1b\][^\x07]*\x07/g, '')), cells('a.io/x'))
    const id = (t: string) => t.match(/id=([^;]+);/)![1]
    assert.equal(id(osc8(url, 'a.io')), id(osc8(url, '/x')))
    assert.notEqual(id(osc8(url, 'x')), id(osc8('https://b.io', 'x')))
  })
  test('only printable ASCII goes in it; a URL it can\'t carry is left plain', () => {
    assert.equal(hrefOf('https://ar.wikipedia.org/wiki/مصر'), 'https://ar.wikipedia.org/wiki/%D9%85%D8%B5%D8%B1')
    assert.equal(hrefOf('https://a.io/a b'), 'https://a.io/a%20b')
    assert.equal(hrefOf(`https://a.io/${'x'.repeat(2100)}`), '')
    assert.equal(hrefOf('nope'), '')
    assert.equal(osc8('nope', 'text'), 'text')
  })
})

describe('openUrl', () => {
  const node = process.execPath
  test('opened: the opener exits 0, or is still running after a moment', async () => {
    assert.deepEqual(await openUrl({ cmd: node, args: ['-e', ''] }), { ok: true })
    assert.deepEqual(await openUrl({ cmd: node, args: ['-e', 'setTimeout(() => {}, 3000)'] }, 100), { ok: true })
  })
  test('failed: not installed, or an error exit with its first line of stderr', async () => {
    assert.deepEqual(await openUrl({ cmd: 'clued-no-such-opener', args: [] }), { ok: false, error: "clued-no-such-opener isn't installed" })
    assert.deepEqual(await openUrl({ cmd: node, args: ['-e', 'console.error("no browser\\nmore"); process.exit(3)'] }), { ok: false, error: 'no browser' })
    assert.deepEqual(await openUrl({ cmd: node, args: ['-e', 'process.exit(4)'] }), { ok: false, error: `${node} exited with 4` })
  })
  test('explorer.exe exits 1 even when it opened the link: that is opened', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'clued-links-'))
    try {
      const exe = join(dir, 'explorer.exe')
      writeFileSync(exe, '#!/bin/sh\nexit 1\n')
      chmodSync(exe, 0o755)
      assert.deepEqual(await openUrl({ cmd: exe, args: ['https://a.io'] }), { ok: true })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
