// /review's ≡ guide me: a big PR offers it in the overview (never asked on its own); G asks Claude to sort
// the files into chapters, sending only the file list, each file's hunk headers and the description, no
// code. The chapters come back in Claude's <clued> tag; the files are then grouped by chapter (a file it
// left out, or one it named that the PR doesn't have: "Other"), G going back to the usual order. An
// answer with no chapters leaves the order as it was, and says so. Kept per PR in ~/.clued/review-asks.json.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withApp } from './harness.ts'
import type { App } from './harness.ts'
import { BIG_FILES, bigPr, fakeGh } from './fake-gh.ts'

const ready = (t: string) => t.includes('Discount codes, end to end') && !t.includes('loading…') && !t.includes('Loading the changes')
const told = (app: App) => app.claudeLog().filter(e => e.type === 'user').map(e => ({ text: String(e.message.content[0]?.text ?? ''), note: String(e.message.content[1]?.text ?? '') }))
const rowAt = (s: string, text: string) => s.split('\n').findIndex(l => l.includes(text))
/** The panel's side of the screen (left of its edge). */
const side = (s: string) => s.split('\n').map(l => l.split('│')[0]!).join('\n')
const asks = (app: App) => JSON.parse(app.read('home/.clued/review-asks.json') || '{"prs":{}}')
const posted = (app: App) => app.read('gh.log').split('\n').filter(l => /^api (-X|graphql .*mutation)/.test(l))
const CHAPTERS = [
  { title: 'The API', why: 'where codes are checked and applied', files: ['src/api/codes.ts', 'src/api/cart.ts'] },
  { title: 'The screens', why: 'what the shopper sees', files: ['src/ui/CodeInput.tsx', 'src/ui/Total.tsx'] },
]

describe('/review: ≡ guide me, the files in chapters', () => {
  test('a big PR offers it; G shows what goes (no code); Enter sends one message; the files come back by chapter, Other last; G toggles the order', () =>
    withApp({ width: 140, height: 60, setup: ({ dir }) => fakeGh(dir, bigPr()) }, async app => {
      await app.send('/review 153')
      let s = await app.waitFor(t => ready(t) && t.includes('≡ guide me'))
      assert.match(s, /≡ guide me {3}10 files, 130 lines: Claude sorts them into chapters, sent only the file list, hunk\n/)
      assert.match(s, /│ {14}headers and description, no code\n/)
      assert.match(s, /G guide me/)
      assert.deepEqual(told(app), [])
      app.type('G')
      s = await app.waitFor('≡ guide me · the file list')
      assert.match(s, /│ Sort the files into chapters/)
      assert.match(s, /📎 will attach file list, 10 files · hunk headers, 10 hunks · PR description\n.* {7}no code, nothing else from the PR/)
      assert.deepEqual(told(app), [])
      app.keys('Enter')
      await app.waitFor(() => told(app).length === 1)
      const m = told(app)[0]!
      assert.equal(m.text, 'Sort the files into chapters')
      assert.match(m.note, /src\/api\/codes\.ts \+12 −1\n/)
      assert.match(m.note, /src\/ui\/Total\.tsx:\n {2}@@ -4,3 \+4,14 @@ function part3\(\)/)
      assert.match(m.note, /Discount codes, end to end/)
      assert.match(m.note, /most important first/)
      assert.match(m.note, /"chapters":\[\{"title"/)
      assert.match(m.note, /Don't fetch or look up more of the PR yourself/)
      assert.ok(!m.note.includes('CODE-LINE'), 'a line of code went to Claude')
      // The answer: the overview says the chapters; the files are by chapter, the panel too.
      s = await app.waitIdle('≡ 4 chapters')
      assert.match(s, /≡ 4 chapters · ⇅ usual order · ↻ guide again/)
      assert.match(s, /Four chapters: the API first/)
      assert.ok(!s.includes('"chapters"'), 'the tag shows')
      assert.match(s, /Sorted into 4 chapters/)
      const panel = ['1 · The API', 'src/api/codes.ts', 'src/api/cart.ts', '2 · The screens', '3 · Storage', 'src/db/schema.ts', 'src/db/migrate.ts', '4 · Tests', 'Other', 'docs/discounts.md', 'package.json']
      const at = panel.map(p => rowAt(side(s), p))
      assert.ok(at.every((r, i) => r >= 0 && (i === 0 || r > at[i - 1]!)), `panel order: ${JSON.stringify(at)}`)
      // Each file's bar says its chapter; the files left out are in Other, last.
      app.type(']')
      s = await app.waitFor('◂ src/api/codes.ts · 1 of 10')
      assert.match(s, /1 of 10 · \+12 −1 · ≡ 1 The API/)
      app.type(']]]]]]]]')
      s = await app.waitFor('◂ docs/discounts.md · 9 of 10')
      assert.match(s, /9 of 10 · \+12 −1 · ≡ Other/)
      // Kept.
      const kept = asks(app).prs['acme/shop#153']
      assert.equal(kept.guide.on, true)
      assert.deepEqual(kept.guide.chapters.map((c: any) => c.title), ['The API', 'The screens', 'Storage', 'Tests'])
      // G: the usual order, the chapters gone from the list; G again: back.
      app.type('G')
      s = await app.waitFor('≡ chapter order')
      assert.ok(rowAt(s, '1 · The API') < 0)
      assert.ok(rowAt(side(s), 'src/ui/CodeInput.tsx') > rowAt(side(s), 'src/api/cart.ts') && rowAt(side(s), 'src/db/migrate.ts') < rowAt(side(s), 'src/db/schema.ts'))
      await app.waitFor(() => asks(app).prs['acme/shop#153'].guide.on === false)
      app.type('G')
      s = await app.waitFor('⇅ usual order')
      assert.ok(rowAt(s, '1 · The API') >= 0)
      assert.equal(told(app).length, 1)
      assert.deepEqual(posted(app), [])
    }))

  test('an answer with no chapters: Claude\'s text shows, the files stay in their usual order, and it says so', () =>
    withApp({ width: 140, height: 60, setup: ({ dir }) => fakeGh(dir, bigPr()) }, async app => {
      await app.send('/review 153')
      await app.waitFor(t => ready(t) && t.includes('≡ guide me'))
      app.type('G')
      await app.waitFor('≡ guide me · the file list')
      app.type('Sort the files into chapters, badly')
      app.keys('Enter')
      let s = await app.waitIdle('I would read the API first, then the UI.')
      s = await app.waitFor('Claude\'s answer had no chapters to read: the files stay in their usual order')
      assert.match(s, /No chapters came back/)
      assert.ok(rowAt(s, '1 · The API') < 0)
      const order = BIG_FILES.map(p => rowAt(side(s), p))
      assert.ok(order.every((r, i) => r >= 0 && (i === 0 || r > order[i - 1]!)), `usual order: ${JSON.stringify(order)}`)
      assert.equal(asks(app).prs['acme/shop#153'].guide.failed, 'Claude\'s answer had no chapters to read')
      // ≡ guide me is still offered, to ask again.
      assert.match(s, /≡ guide me {3}Claude's answer had no chapters to read/)
    }))

  test('kept per PR: the chapters are there after a restart; a heading folds its chapter', () =>
    withApp({
      width: 140,
      height: 60,
      setup: ({ dir, home }) => {
        fakeGh(dir, bigPr())
        mkdirSync(join(home, '.clued'), { recursive: true })
        writeFileSync(join(home, '.clued', 'review-asks.json'), JSON.stringify({ prs: { 'acme/shop#153': { at: Date.now() - 3600_000, convs: [], guide: { at: Date.now() - 3600_000, chapters: CHAPTERS, on: true } } } }))
      },
    }, async app => {
      await app.send('/review 153')
      let s = await app.waitFor(t => ready(t) && t.includes('≡ 2 chapters'))
      const p = side(s)
      assert.ok(rowAt(p, '1 · The API') < rowAt(p, '2 · The screens') && rowAt(p, '2 · The screens') < rowAt(p, 'Other'))
      assert.ok(rowAt(p, 'src/ui/Total.tsx') < rowAt(p, 'src/db/migrate.ts'))
      assert.deepEqual(told(app), [])
      // A chapter's heading, with its why; a click folds its files to their bars.
      assert.match(s, /▾ 1 · The API · 2 files\n.*│ +where codes are checked and applied/)
      assert.ok(s.includes('CODE-LINE 0.0'))
      await app.click('The API · 2 files', { area: 'chat' })
      s = await app.waitFor('▸ 1 · The API')
      assert.ok(!s.includes('CODE-LINE 0.0'))
      assert.match(s, /▸ src\/api\/codes\.ts · 1 of 10 · \+12 −1 · ≡ 1 The API · folded/)
      await app.click('The API · 2 files', { area: 'chat' })
      await app.waitFor('▾ 1 · The API')
      assert.deepEqual(told(app), [])
    }))

  test('a small PR: no ≡ guide me, and G says why', () =>
    withApp({ width: 130, height: 50, setup: ({ dir }) => fakeGh(dir) }, async app => {
      await app.send('/review 152')
      let s = await app.waitFor(t => t.includes('Add discount codes') && t.includes('? review this PR') && !t.includes('loading…') && !t.includes('Loading the changes'))
      assert.ok(!s.includes('≡ guide me'))
      assert.ok(!s.includes('G guide me'))
      app.type('G')
      s = await app.waitFor('This PR is small (5 files, 78 lines)')
      assert.deepEqual(told(app), [])
    }))
})
