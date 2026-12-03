// Links in Claude's words: a click on a URL (or a markdown link's title) opens it in the browser
// through the system's opener (a fake here: explorer.exe on WSL, open on macOS, xdg-open elsewhere,
// each logging to open.log), on any row of a URL that wraps; a failure says why and copies the link.
// With OSC 8 on, the link's cells carry a hyperlink, and the layout is the same.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withApp, WAIT_MS } from './harness.ts'
import type { App } from './harness.ts'

/** Whether the app takes this machine for WSL (as it does: WSL_DISTRO_NAME, or a Microsoft kernel). */
const isWsl = !!process.env.WSL_DISTRO_NAME || /microsoft/i.test((() => { try { return readFileSync('/proc/version', 'utf8') } catch { return '' } })())
/** The opener the app runs for a link on this machine. */
const OPENER = isWsl ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'

const reply = (dir: string, md: string) => writeFileSync(join(dir, 'reply.md'), md)
const opened = (app: App) => app.read('open.log').split('\n').filter(Boolean)

/** Waits until the fake opener was run `n` times; returns its runs. */
async function waitOpened(app: App, n: number): Promise<string[]> {
  const until = Date.now() + WAIT_MS
  while (Date.now() < until) {
    if (opened(app).length >= n) return opened(app)
    await new Promise(r => setTimeout(r, 50))
  }
  throw new Error(`Opened ${opened(app).length} times, not ${n}:\n${opened(app).join('\n')}`)
}

/** A URL long enough to wrap over three rows or more, its last piece marked. */
const LONG = `https://example.com/docs/${Array.from({ length: 14 }, (_, i) => `part${i}`).join('/')}/LASTPIECE`
const SHORT = 'https://example.com/start'

describe('links in replies', () => {
  test('a click on a URL opens it, on one row or on any row of a wrapped one, in Arabic words too; a markdown link\'s title opens its URL', () =>
    withApp({ width: 110, setup: ({ dir }) => reply(dir, `Start at ${SHORT}. Then the long one:\n\n${LONG}\n\nOr [the guide](https://example.org/guide).\n\nانظر https://example.net/ar/page، ثم ارجع.`) }, async app => {
      await app.send('say the reply file')
      const s = await app.waitIdle('LASTPIECE')
      // Blue (75) and underlined, as the app's links are.
      assert.match(app.output(), /;4;38;5;75[;\d]*mhttps:\/\/example\.com\/start/)
      // The long URL takes more than one row.
      const rows = s.split('\n').filter(l => /part\d/.test(l) || l.includes('LASTPIECE'))
      assert.ok(rows.length >= 2, s)
      // Not the punctuation after it: the full stop isn't the URL's.
      await app.click('example.com/start', { area: 'chat' })
      assert.deepEqual(await waitOpened(app, 1), [`${OPENER} ${SHORT}`])
      await app.waitFor('↗ opened example.com')
      // The last row of the wrapped URL: the whole URL opens.
      await app.click('LASTPIECE', { area: 'chat' })
      assert.equal((await waitOpened(app, 2))[1], `${OPENER} ${LONG}`)
      // And its first row.
      await app.click('https://example.com/docs', { area: 'chat' })
      assert.equal((await waitOpened(app, 3))[2], `${OPENER} ${LONG}`)
      await app.click('the guide', { area: 'chat' })
      assert.equal((await waitOpened(app, 4))[3], `${OPENER} https://example.org/guide`)
      await app.waitFor('↗ opened example.org')
      // In Arabic: the URL left to right, whole, and a link.
      await app.click('example.net/ar/page', { area: 'chat' })
      assert.equal((await waitOpened(app, 5))[4], `${OPENER} https://example.net/ar/page`)
    }))

  test('when the link can\'t be opened, the status line says why and the link goes on the clipboard', () =>
    withApp({
      // On WSL explorer.exe exits 1 even when it opens a link: only one that isn't there fails. Elsewhere the opener fails as xdg-open does with no browser.
      isolatePath: isWsl,
      setup: ({ dir }) => {
        reply(dir, `Here: ${SHORT}`)
        if (isWsl) rmSync(join(dir, 'bin', 'explorer.exe'))
        else for (const name of ['open', 'xdg-open']) writeFileSync(join(dir, 'bin', name), '#!/usr/bin/env bash\necho "no method available for opening it" >&2\nexit 3\n')
      },
    }, async app => {
      await app.send('say the reply file')
      await app.waitIdle('example.com/start')
      await app.click('example.com/start', { area: 'chat' })
      await app.waitFor(isWsl ? "Couldn't open example.com: explorer.exe isn't installed." : "Couldn't open example.com: no method available for opening it.")
      await app.waitClipboard(SHORT)
    }))

  test('with OSC 8 on, a link\'s cells carry a hyperlink to the whole URL, one id across its rows, and the layout stays the same', async () => {
    const md = `See ${LONG} now.`
    let plain = ''
    await withApp({ width: 110, setup: ({ dir }) => reply(dir, md) }, async app => {
      await app.send('say the reply file')
      plain = await app.waitIdle('LASTPIECE')
      assert.doesNotMatch(app.output(), /\x1b\]8;/)
    })
    await withApp({ width: 110, env: { CLUED_HYPERLINKS: 'on' }, setup: ({ dir }) => reply(dir, md) }, async app => {
      await app.send('say the reply file')
      const s = await app.waitIdle('LASTPIECE')
      const links = [...app.output().matchAll(/\x1b\]8;id=([^;]*);([^\x07]*)\x07/g)]
      assert.ok(links.length >= 2)
      assert.ok(links.every(m => m[2] === LONG))
      assert.equal(new Set(links.map(m => m[1])).size, 1)
      // Each one closed.
      assert.ok(app.output().includes('\x1b]8;;\x07'))
      // The same screen as without: the sequences take no cells. (Rows with the time on them may differ.)
      const rowsOf = (t: string) => t.split('\n').filter(l => /part\d|LASTPIECE/.test(l))
      assert.deepEqual(rowsOf(s), rowsOf(plain))
      await app.click('LASTPIECE', { area: 'chat' })
      assert.deepEqual(await waitOpened(app, 1), [`${OPENER} ${LONG}`])
    })
  })
})
