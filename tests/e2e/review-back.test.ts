// A message sent from /review leads back to what it asked about: a click on its 📎 line (or its tag)
// opens the review there again, with the same lines picked, the thread or comment selected, the
// failing check on a band. After a restart too (the session's marks keep where), and when the PR
// has changed since and the lines are gone, the file opens and a toast says so.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rowOf, withApp, writeSession } from './harness.ts'
import { fakeGh, prJson } from './fake-gh.ts'
import { keyOf } from '../../hooks/model.ts'

const loaded = (t: string) => /Review threads +5/.test(t) && t.includes('? explain failure') && !t.includes('loading…') && !t.includes('refreshing…') && !t.includes('Loading the changes')
const URL = 'https://github.com/acme/shop/pull/152'

describe('/review: back from a message sent from it', () => {
  test('lines picked: the 📎 line opens the review with them picked again; a comment\'s tag selects it; a failing check on a band', () =>
    withApp({ width: 120, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      await app.waitFor(loaded)
      app.type(']')
      await app.waitFor(t => /◂ src\/checkout\.ts · 1 of 5/.test(t) && t.includes(' 45 +'))
      await app.click(' 42 +', { area: 'chat' })
      await app.waitFor('◂ 1 line picked')
      const to = await app.at(' 45 +', { area: 'chat' })
      app.raw(`\x1b[<4;${to.col};${to.row}M\x1b[<4;${to.col};${to.row}m`)
      await app.waitFor('◂ 4 lines picked')
      app.type('?')
      await app.waitFor('will attach')
      app.keys('Enter')
      await app.waitIdle('Echo: Explain these lines')
      // Back in the review, clear the pick and go elsewhere; then to the chat.
      app.keys('Escape')
      await app.waitFor('◂ 4 lines picked')
      app.keys('Escape')
      await app.waitGone('lines picked')
      app.type('o')
      await app.waitFor('◂ Overview')
      app.keys('Escape')
      await app.waitGone('◂ Overview')
      // The 📎 line of the message sent: the review, on those lines, picked.
      let s = await app.waitFor('📎 src/checkout.ts 41–47')
      await app.click('📎 src/checkout.ts 41–47', { area: 'chat' })
      s = await app.waitFor(t => t.includes('◂ 4 lines picked') && /◂ src\/checkout\.ts · 1 of 5/.test(t))
      for (const n of [42, 43, 44, 45]) assert.match(s, new RegExp(`▌${n} \\+`))
      assert.match(s, /\? ask Claude about these lines/)
      // Esc clears the pick, Esc again to the chat; a comment asked about next.
      app.keys('Escape')
      await app.waitGone('lines picked')
      app.type('o')
      await app.waitFor('◂ Overview')
      await app.click('? explain', { area: 'chat', nth: 1 })
      await app.waitFor('will attach comment by alice')
      app.keys('Enter')
      await app.waitIdle('Echo: Explain this comment')
      // From the chat itself: its tag "? explain · PR #152" opens the review with that comment selected.
      app.keys('Escape')
      await app.waitFor(loaded)
      app.keys('Escape')
      await app.waitGone('◂ Overview')
      await app.click('? explain · PR #152', { area: 'chat' })
      s = await app.waitFor(t => /▾ {2}A {2}alice {2}author {2}· 12m ago +c fold/.test(t) && t.includes('? explain · w reply'))
      // A failing check: its row on a band (the next key takes it off).
      app.type('o')
      await app.waitFor(t => t.includes('◂ Overview') && t.includes('? explain failure'))
      await app.click('? explain failure', { area: 'chat' })
      await app.waitFor('will attach')
      app.keys('Enter')
      await app.waitIdle('Echo: Why does test (macos) fail?')
      app.keys('Escape')
      await app.waitFor(loaded)
      app.keys('Escape')
      await app.waitGone('◂ Overview')
      await app.click('📎 test (macos) log', { area: 'chat' })
      await app.waitFor(t => t.includes('◂ Overview') && t.includes('? explain failure'))
      // The chat's part of the row (the panel's row beside it has its own band).
      const banded = () => {
        const l = app.styled().find(x => x.includes('test (macos)') && x.includes('failed'))!
        return l.slice(l.indexOf('│'))
      }
      await app.waitFor(() => /48;5;237m/.test(banded()))
      app.keys('Down')
      await app.waitFor(() => !/48;5;237m/.test(banded()))
    }))

  test('after a restart: the session\'s mark still leads there; lines no longer in the diff open the file and say why', () => {
    const at = Date.now() - 60_000
    const marks = {
      [keyOf('Explain this thread')]: [{ at, pr: 152, url: URL, title: '? explain', attached: [{ label: 'thread checkout.ts:18', detail: '2 comments' }], where: { kind: 'unit', key: 't:T2' }, sha: 'abc123' }],
      [keyOf('Explain these lines')]: [{ at: at + 1000, pr: 152, url: URL, title: '? ask about lines', attached: [{ label: 'src/checkout.ts 90–94', detail: 'picked 91–92' }], where: { kind: 'lines', path: 'src/checkout.ts', a: { new: 91 }, b: { new: 92 } }, sha: 'old111' }],
    }
    return withApp({
      width: 120,
      height: 50,
      args: ['--resume', 'r1'],
      setup: ({ dir, home, work }) => {
        fakeGh(dir, { json: prJson(Date.now(), { headRefOid: 'def456' }) })
        writeSession(home, work, 'r1', [
          { type: 'user', timestamp: new Date(at).toISOString(), message: { role: 'user', content: 'Explain this thread' } },
          { type: 'assistant', timestamp: new Date(at + 500).toISOString(), message: { content: [{ type: 'text', text: 'It asks for validUntil.' }] } },
          { type: 'user', timestamp: new Date(at + 1000).toISOString(), message: { role: 'user', content: 'Explain these lines' } },
          { type: 'assistant', timestamp: new Date(at + 1500).toISOString(), message: { content: [{ type: 'text', text: 'They round the tax.' }] } },
        ])
        mkdirSync(join(home, '.clued', 'sessions'), { recursive: true })
        writeFileSync(join(home, '.clued', 'sessions', 'r1.json'), JSON.stringify({ reviewAsks: marks }))
      },
    }, async app => {
      let s = await app.waitFor('They round the tax.')
      assert.match(s, /📎 thread checkout\.ts:18, 2 comments/)
      await app.click('📎 thread checkout.ts:18', { area: 'chat' })
      s = await app.waitFor(t => /▾ {2}B {2}bob · 2h ago +c fold/.test(t) && t.includes('? explain · f fix it · d draft a reply · R resolve · w reply'))
      assert.match(s, /◂ src\/checkout\.ts · 1 of 5/)
      app.keys('Escape')
      await app.waitGone('◂ src/checkout.ts')
      await app.click('📎 src/checkout.ts 90–94', { area: 'chat' })
      s = await app.waitFor('Lines 91–92 of checkout.ts aren\'t in the diff now: the PR changed since.')
      assert.match(s, /◂ src\/checkout\.ts · 1 of 5/)
      assert.ok(!s.includes('picked'))
      assert.match(rowOf(s, '◂ src/checkout.ts'), /☐ viewed/)
    })
  })
})
