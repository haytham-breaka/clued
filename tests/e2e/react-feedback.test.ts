// A click on 👍 (or any reaction) always does something you can see: the reaction shows on the reply
// at once, in its border, and the status line says what comes of it. Each way a click used to look
// like nothing happened: just off the emoji's edge, a hand that shakes a cell, a double-click (on,
// then off), no pointer move reported before the click, the chat moving under the pointer while
// Claude works, a long right-to-left reply, a reply Claude wrote by itself, one written early, and
// a reaction given before a /reload.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { keyOf } from '../../hooks/model.ts'
import { withApp, writeSession } from './harness.ts'
import type { App } from './harness.ts'

const NOTED = '👍 noted: Claude sees it with your next message'
const YES = '👍 sent: Claude takes it as a yes'
/** Your reaction's mark in a reply's bottom border. */
const MARK = /─ 👍 ─╯/
const kept = (app: App) => JSON.parse(readFileSync(join(app.home, '.clued', 'sessions', 's1.json'), 'utf8'))
/** What the app kept for the session, once it says `ok` (it writes a moment after a change). */
const keptWhen = async (app: App, ok: (k: any) => boolean) => {
  await app.waitFor(() => { try { return ok(kept(app)) } catch { return false } })
  return kept(app)
}
/** The count on the chat's ↓ tag: lines below the screen (0 at the bottom). */
const below = (s: string) => Number(/↓ (\d+) more lines/.exec(s)?.[1] ?? 0)
/** Presses and lets go with no pointer move before it, as a terminal that reports none sends a click. */
const press = (app: App, at: { row: number; col: number }, release = at) => app.raw(`\x1b[<0;${at.col};${at.row}M\x1b[<0;${release.col};${release.row}m`)

describe('a reaction gives feedback at once', () => {
  test('just off the 👍\'s edge, a shaky click and a double-click each give one 👍; a second click takes it back', () =>
    withApp({ unfocused: true }, async app => {
      await app.send('tell me')
      await app.waitIdle('Echo: tell me')
      // The blank just after the emoji (it is two cells wide) is the 👍's too.
      await app.hover('Echo: tell me', { area: 'chat' })
      const p = await app.at('👍', { area: 'chat' })
      await app.click({ row: p.row, col: p.col + 2 })
      let s = await app.waitFor(NOTED)
      assert.match(s, MARK)
      await keptWhen(app, k => k.heard?.length === 1 && k.heard[0].emoji === '👍')
      // A click on the mark takes it back: not told yet, so Claude never hears of it.
      await app.click('👍', { area: 'chat' })
      s = await app.waitFor("👍 taken back: Claude won't hear of it")
      assert.doesNotMatch(s, MARK)
      await keptWhen(app, k => k.heard?.length === 0)
      // A hand that shakes a cell between press and release: still a click, not a selection.
      await app.hover('Echo: tell me', { area: 'chat' })
      const q = await app.at('👍', { area: 'chat' })
      app.raw(`\x1b[<0;${q.col};${q.row}M\x1b[<32;${q.col + 1};${q.row}M\x1b[<0;${q.col + 1};${q.row}m`)
      s = await app.waitFor(NOTED)
      assert.match(s, MARK)
      assert.ok(!s.includes('Copied'), s)
      // Back off, then a double-click: one 👍, not on and off again (nor a word copied).
      await app.click('👍', { area: 'chat' })
      await app.waitFor("👍 taken back: Claude won't hear of it")
      await app.hover('Echo: tell me', { area: 'chat' })
      const r = await app.at('👍', { area: 'chat' })
      await new Promise(res => setTimeout(res, 450))
      app.raw(`\x1b[<0;${r.col};${r.row}M\x1b[<0;${r.col};${r.row}m\x1b[<0;${r.col};${r.row}M\x1b[<0;${r.col};${r.row}m`)
      s = await app.waitFor(NOTED)
      await app.settle(600)
      s = app.screen()
      assert.match(s, MARK)
      assert.ok(!s.includes('Copied') && !s.includes('taken back'), s)
      // The 👍 goes with the next message, once.
      await app.send('next one')
      await app.waitIdle('Echo: next one')
      const note = app.sent().at(-1)!.note
      assert.match(note, /Since your last reply the user reacted: 👍 on your message “Echo: tell me”\. Mention it only if it matters\./)
      assert.equal(note.split('👍').length, 2)
    }))

  test('a click with no pointer move before it (the chat scrolled under a still pointer) lands on the 👍 under it', () =>
    withApp({ unfocused: true }, async app => {
      await app.send('first one')
      await app.waitIdle('Echo: first one')
      await app.send('second one')
      await app.waitIdle('Echo: second one')
      await app.hover('Echo: second one', { area: 'chat' })
      const p = await app.at('👍', { area: 'chat' })
      // The pointer is on the first reply as far as the app knows; the click comes at the second's 👍.
      await app.hover('Echo: first one', { area: 'chat' })
      await app.waitFor(t => !t.split('\n')[p.row - 1]!.includes('👍'))
      press(app, p)
      const s = await app.waitFor(NOTED)
      const rows = s.split('\n')
      const at = (await app.at('Echo: second one', { area: 'chat' })).row - 1
      assert.match(rows[at + 1]!, MARK)
      assert.ok(!rows.slice(0, at).some(l => MARK.test(l)), s)
    }))

  test('a long reply in Arabic, wrapped over many rows: the 👍 under it works', () =>
    withApp({ unfocused: true, height: 50 }, async app => {
      await app.send('اكتب ردا طويلا من فضلك')
      // Each of its paragraphs has npm test in it, left to right: the last one is near its end.
      const s0 = await app.waitIdle('npm test')
      await app.hover('npm test', { area: 'chat', nth: s0.split('npm test').length - 2 })
      await app.click('👍', { area: 'chat' })
      const s = await app.waitFor(NOTED)
      assert.match(s, MARK)
    }))

  test('while Claude works: a yes goes at its next step, a plain 👍 is noted, and the chat scrolled up holds still', () =>
    withApp({ unfocused: true, height: 24 }, async app => {
      await app.send('tell me')
      await app.waitIdle('Echo: tell me')
      await app.send('ask me which')
      await app.waitIdle('Which one do you want?')
      await app.send('please stream now')
      await app.waitFor('Streaming the answer slowly')
      await app.hover('Which one do you want?', { area: 'chat' })
      await app.click('👍', { area: 'chat' })
      let s = await app.waitFor(`${YES}, at its next step`)
      assert.match(s, MARK)
      // Scrolled up, the lines on screen stay where they are as Claude's answer comes in.
      const chat = await app.at('Which one do you want?', { area: 'chat' })
      for (let i = 1; i <= 6 && !app.find('Echo: tell me', { area: 'chat' }); i++) {
        app.raw(`\x1b[<64;${chat.col};${chat.row}M`)
        await app.waitFor(t => below(t) === 3 * i)
      }
      const held = await app.at('Echo: tell me', { area: 'chat' })
      const was = below(app.screen())
      writeFileSync(join(app.dir, 'release-stream'), '')
      await app.waitLog(e => e.type === 'user' && JSON.stringify(e).includes('[clued reaction] 👍'))
      s = await app.waitFor(t => below(t) > was)
      const still = await app.at('Echo: tell me', { area: 'chat' })
      assert.equal(still.row, held.row, s)
      // And the 👍 under it, where it was, works: a plain reply's is noted.
      await app.hover(still)
      await app.click('👍', { area: 'chat' })
      s = await app.waitFor(NOTED)
    }))

  test('a proposal in a reply Claude wrote by itself (its build ended): 👍 is a yes', () =>
    withApp({ unfocused: true }, async app => {
      await app.send('propose after a notice')
      await app.waitIdle('I can merge it when you say.')
      await app.hover('I can merge it when you say.', { area: 'chat' })
      await app.click('👍', { area: 'chat' })
      const s = await app.waitFor(YES)
      assert.match(s, MARK)
      const go = await app.waitLog(e => e.type === 'user' && JSON.stringify(e).includes('[clued reaction] 👍'))
      assert.match(JSON.stringify(go), /on your message “The build passed\. I can merge it when you say\.”\. The user is saying yes: go ahead as you proposed\. Topics: T1\./)
    }))

  test('a reply written early, while Claude still works, can be reacted to; the 👍 stays on it once the turn ends', () =>
    withApp({ unfocused: true }, async app => {
      await app.send('part then pause')
      writeFileSync(join(app.dir, 'release-part'), '')
      await app.waitFor('The part written before the pause.')
      await app.hover('The part written before the pause.', { area: 'chat' })
      await app.click('👍', { area: 'chat' })
      let s = await app.waitFor(NOTED)
      assert.match(s, MARK)
      writeFileSync(join(app.dir, 'release-pause'), '')
      s = await app.waitIdle('Finished after the pause.')
      // The answer on the same message, right under it, joins its bubble: the 👍 stays in that bubble's border.
      const rows = s.split('\n')
      const at = rows.findIndex(l => l.includes('The part written before the pause.'))
      assert.match(rows[at + 2]!, /│ Finished after the pause\. +│/)
      assert.match(rows[at + 3]!, MARK)
    }))

  test('a 👍 given before a /reload still goes with the next message; one on a message from before the resume works', async () => {
    await withApp({ unfocused: true }, async app => {
      await app.send('tell me')
      await app.waitIdle('Echo: tell me')
      await app.hover('Echo: tell me', { area: 'chat' })
      await app.click('👍', { area: 'chat' })
      await app.waitFor(NOTED)
      await app.send('/reload')
      assert.equal(await app.waitExit(), 75)
      assert.deepEqual((await keptWhen(app, k => k.heard?.length === 1)).heard.map((h: any) => h.text), ['👍 on your message “Echo: tell me”'])
    })
    const setup = ({ home, work }: { home: string; work: string }) => {
      const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
      writeSession(home, work, 'old-1', [
        { type: 'user', timestamp: at(5), message: { content: [{ type: 'text', text: 'fix the login page' }, { type: 'text', text: '[clued] This message is topic T1.' }] } },
        { type: 'assistant', timestamp: at(4), message: { content: [{ type: 'text', text: 'The login page is fixed.\n<clued>{"topics":[{"id":"T1","status":"done"}]}</clued>' }] } },
      ])
      mkdirSync(join(home, '.clued', 'sessions'), { recursive: true })
      writeFileSync(join(home, '.clued', 'sessions', 'old-1.json'), JSON.stringify({
        board: { topics: [{ id: 'T1', title: 'Login', threadId: 0, status: 'done', messageKeys: [keyOf('fix the login page')], updatedAt: Date.now() - 240_000 }], threads: [], answers: [], nextTopic: 2, turnTopics: [], replies: {} },
        reactions: {},
        links: {},
        heard: [{ id: 'claude:x', emoji: '👍', text: '👍 on your message “Echo: tell me”' }],
      }))
    }
    await withApp({ unfocused: true, setup, args: ['--resume', 'old-1'] }, async app => {
      await app.waitFor('The login page is fixed.')
      await app.hover('The login page is fixed.', { area: 'chat' })
      await app.click('👀', { area: 'chat' })
      const s = await app.waitFor('👀 noted: Claude sees it with your next message')
      assert.match(s, /─ 👀 ─╯/)
      await app.send('hello again')
      await app.waitIdle('Echo: hello again')
      assert.match(app.sent().at(-1)!.note, /Since your last reply the user reacted: 👍 on your message “Echo: tell me”; 👀 on your message “The login page is fixed\.”\./)
    })
  })
})
