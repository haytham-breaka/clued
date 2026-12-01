// The kitty keyboard protocol (keys.ts): the app asks the terminal for it, turns it on only when the
// terminal says it has it (tmux, which drives these tests, doesn't: so CLUED_KEYS=kitty turns it on
// without asking), reads the keys it sends as the keys it always read, and turns it off on every way
// out: a quit, /reload, SIGTERM, a suspend (and on again after it).

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { withApp } from './harness.ts'
import type { App } from './harness.ts'

const QUERY = '\x1b[?u\x1b[c'
const PUSH = '\x1b[>1u'
const POP = '\x1b[<u'
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const count = (s: string, part: string) => s.split(part).length - 1

/** The input box's last row of text. */
const boxText = (app: App) => app.lines().filter(l => /│ [^─]/.test(l) && !l.includes('Fake')).map(l => l.split('│')[2]?.trim()).filter(Boolean).at(-1)
const expectBox = (app: App, text: string) => app.waitFor(() => boxText(app) === text)
/** The input box's rows of text. */
const boxRows = (app: App) => app.lines().filter(l => /│ [^─]/.test(l) && !l.includes('Fake')).map(l => l.split('│')[2]?.trim()).filter(Boolean)

describe('the kitty keyboard protocol', () => {
  test('asked as the app starts; no answer (tmux): never turned on, nothing on screen, nothing left for the shell', () =>
    withApp({ leftover: true }, async app => {
      await app.waitFor(() => app.output().includes(QUERY))
      await sleep(300)
      assert.ok(!app.output().includes(PUSH), 'not turned on')
      assert.ok(!/\?u|\[c|62;|1;2c/.test(app.screen()), 'no answer shows')
      // Keys as they always came: Alt+Backspace as ESC DEL, ⌥← in iTerm2 (CSI 1;9D), Alt and an arrow
      // as ESC and the arrow (Terminal.app with Option as Meta) jump words and never read as Esc.
      app.type('one two three')
      await expectBox(app, 'one two three')
      app.raw('\x1b\x7f')
      await expectBox(app, 'one two')
      app.raw('\x1b[1;9D')
      app.type('X')
      await expectBox(app, 'one Xtwo')
      app.raw('\x1b\x1b[D')
      app.raw('\x1b\x1b[D')
      app.type('Y')
      await expectBox(app, 'Yone Xtwo')
      app.raw('\x1b\x1b[C')
      app.raw('\x1b[1;9C')
      app.type('Z')
      await expectBox(app, 'Yone XtwoZ')
      // ⌥Delete in iTerm2 without the protocol (CSI 3;9~), and ESC Delete: the word after the cursor.
      app.keys('C-a')
      app.raw('\x1b[3;9~')
      await expectBox(app, 'XtwoZ')
      app.type('one ')
      app.raw('\x1b\x1b[3~')
      await expectBox(app, 'one')
      app.keys('C-c')
      await app.waitFor('Message Claude')
      app.keys('C-c')
      await app.waitFor('Press Ctrl+C again to quit.')
      app.keys('C-c')
      assert.equal(await app.waitExit(), 0)
      assert.ok(!app.output().includes(POP), 'nothing to turn off')
      await app.waitFor(() => app.leftover() !== undefined)
      assert.equal(app.leftover(), '')
    }))

  test('CLUED_KEYS=legacy: the terminal is never asked', () =>
    withApp({ env: { CLUED_KEYS: 'legacy' } }, async app => {
      await app.waitFor(() => app.output().includes('\x1b[?1049h'))
      await sleep(500)
      assert.ok(!app.output().includes('\x1b[?u'))
      assert.ok(!app.output().includes(PUSH))
    }))

  test('on: ⌥⌫, ⌥←/→, ⌥Delete, Ctrl+Backspace, Alt+Enter, the keypad, Ctrl+C, Esc, Enter and a paste as kitty sends them', () =>
    withApp({ env: { CLUED_KEYS: 'kitty' } }, async app => {
      await app.waitFor(() => app.output().includes(PUSH))
      assert.ok(!app.output().includes('\x1b[?u'), 'not asked: told')
      // Pushed on the alternate screen, after the app went to it.
      assert.ok(app.output().indexOf('\x1b[?1049h') < app.output().indexOf(PUSH))
      app.type('alpha beta gamma')
      await expectBox(app, 'alpha beta gamma')
      // ⌥⌫ (CSI 127;3u): the word before the cursor.
      app.raw('\x1b[127;3u')
      app.type('G')
      await expectBox(app, 'alpha beta G')
      // ⌥← twice, ⌥→ once (CSI 1;3D, CSI 1;3C): a word back, a word on.
      app.raw('\x1b[1;3D')
      app.raw('\x1b[1;3D')
      app.type('_')
      await expectBox(app, 'alpha _beta G')
      app.raw('\x1b[1;3C')
      app.type('!')
      await expectBox(app, 'alpha _beta! G')
      // ⌥Delete (CSI 3;3~): the word after the cursor.
      app.raw('\x1b[3;3~')
      await expectBox(app, 'alpha _beta!')
      // Ctrl+Backspace (CSI 127;5u), then Backspace (DEL, as the protocol keeps it).
      app.raw('\x1b[127;5u')
      await expectBox(app, 'alpha _beta')
      app.raw('\x7f')
      await expectBox(app, 'alpha _bet')
      // Alt+Enter (CSI 13;3u): a new line; then the keypad's 2 (CSI 57401u).
      app.raw('\x1b[13;3u')
      app.type('second')
      app.raw('\x1b[57401u')
      await expectBox(app, 'second2')
      // Ctrl+C (CSI 99;5u): the input cleared.
      app.raw('\x1b[99;5u')
      await app.waitFor('Message Claude')
      // A paste: as it came, keys and all.
      app.raw('\x1b[200~pasted [127;3u words\x1b[201~')
      await expectBox(app, 'pasted [127;3u words')
      app.raw('\x1b[127;3u')
      await expectBox(app, 'pasted [127;3u')
      app.raw('\x1b[99;5u')
      await app.waitFor('Message Claude')
      // Enter (CR, as the protocol keeps it): sent.
      app.type('hello')
      app.raw('\r')
      await app.waitIdle('Echo: hello')
      // Ctrl+F (CSI 102;5u) opens the search, Esc (CSI 27u) ends it at once.
      app.raw('\x1b[102;5u')
      await app.waitFor('⌕ search your messages')
      app.raw('\x1b[27u')
      await app.waitGone('⌕ search your messages')
      // A key released, or with Cmd (Super): nothing.
      app.type('x')
      app.raw('\x1b[97;1:3u\x1b[120;9u')
      await sleep(200)
      await expectBox(app, 'x')
      app.raw('\x1b[99;5u')
      await app.waitFor('Message Claude')
      // Ctrl+C twice: quits, the protocol off before the app leaves the alternate screen.
      app.raw('\x1b[99;5u')
      await app.waitFor('Press Ctrl+C again to quit.')
      app.raw('\x1b[99;5u')
      assert.equal(await app.waitExit(), 0)
      await app.waitFor(() => app.output().includes(`${POP}\x1b[?1049l`))
      assert.equal(count(app.output(), POP), 1)
    }))

  test('on: Shift+Enter (CSI 13;2u) is a new line in the box, nothing sent; Enter sends both lines as one message', () =>
    withApp({ env: { CLUED_KEYS: 'kitty' } }, async app => {
      await app.waitFor(() => app.output().includes(PUSH))
      app.type('first line')
      app.raw('\x1b[13;2u')
      app.type('second line')
      await app.waitFor(() => boxRows(app).slice(-2).join('|') === 'first line|second line')
      await sleep(300)
      assert.deepEqual(app.sent(), [], 'nothing sent to Claude')
      app.raw('\r')
      await app.waitIdle('Echo: first line')
      assert.deepEqual(app.sent().map(m => m.text), ['first line\nsecond line'])
      // xterm's modifyOtherKeys form (tmux with extended-keys): a new line too.
      app.type('one')
      app.raw('\x1b[27;2;13~')
      app.type('two')
      await app.waitFor(() => boxRows(app).slice(-2).join('|') === 'one|two')
      app.raw('\r')
      await app.waitIdle('Echo: one')
      assert.equal(app.sent().at(-1)!.text, 'one\ntwo')
      // Where Enter picks rather than sends (the /model card): Shift+Enter is Enter, as before.
      await app.send('/model')
      await app.waitFor('Select model')
      app.keys('Down', 'Down')
      await app.waitFor('▸ 3. Opal 2.0')
      app.raw('\x1b[13;2u')
      await app.waitFor('Model: Opal 2.0')
      await app.waitGone('Select model')
      assert.equal(app.sent().length, 2)
    }))

  test('on: off for a suspend and on again after it; off for /reload and for SIGTERM', async () => {
    await withApp({ env: { CLUED_KEYS: 'kitty' } }, async app => {
      await app.waitFor(() => app.output().includes(PUSH))
      process.kill(app.pid, 'SIGTSTP')
      await app.waitFor(() => app.output().includes(POP))
      process.kill(app.pid, 'SIGCONT')
      await app.waitFor(() => count(app.output(), PUSH) === 2)
      app.type('still here')
      await expectBox(app, 'still here')
      app.keys('C-u')
      await app.waitFor('Message Claude')
      await app.send('/reload')
      assert.equal(await app.waitExit(), 75)
      await app.waitFor(() => app.output().includes(`${POP}\x1b[?1049l`))
      assert.equal(count(app.output(), POP), 2)
    })
    await withApp({ env: { CLUED_KEYS: 'kitty' } }, async app => {
      await app.waitFor(() => app.output().includes(PUSH))
      process.kill(app.pid, 'SIGTERM')
      assert.equal(await app.waitExit(), 0)
      await app.waitFor(() => app.output().includes(`${POP}\x1b[?1049l`))
    })
  })
})
