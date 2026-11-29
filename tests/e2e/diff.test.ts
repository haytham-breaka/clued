// A unified diff in a reply: each file's header with its counts, numbered lines on red and green,
// the fold of a long diff, ⧉ copy of the diff as written, and old and new side by side when wide.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rowOf, withApp } from './harness.ts'

const DIFF = [
  'diff --git a/app/greet.ts b/app/greet.ts',
  '--- a/app/greet.ts',
  '+++ b/app/greet.ts',
  '@@ -10,4 +10,5 @@ export function greet(name: string) {',
  "   const hello = 'Hello'",
  "-  const msg = hello + ', ' + name",
  '+  const msg = `${hello}, ${name}!`',
  '+  log(msg)',
  '   return msg',
  ' }',
  '--- a/tools/data.py',
  '+++ b/tools/data.py',
  '@@ -1,30 +1,30 @@',
  ...Array.from({ length: 30 }, (_, i) => `-value_${i} = ${i}`),
  ...Array.from({ length: 30 }, (_, i) => `+value_${i} = ${i * 2}`),
].join('\n')

describe('diffs in replies', () => {
  test('two files: headers, numbers, coloured rows; the fold opens; ⧉ copy; side by side when wide', () =>
    withApp({ width: 120, height: 72, setup: ({ dir }) => writeFileSync(join(dir, 'reply.diff'), DIFF) }, async app => {
      await app.send('show me a diff')
      let s = await app.waitIdle('That is all.')
      assert.match(rowOf(s, 'app/greet.ts'), /app\/greet\.ts +\+2 −1 {2}⧉ copy/)
      assert.match(rowOf(s, 'tools/data.py'), /tools\/data\.py +\+30 −30/)
      assert.ok(rowOf(s, '⋯ line 10 ⋯').includes('export function greet'))
      assert.match(s, / 11 - +const msg = hello/)
      assert.match(s, / 11 \+ +const msg = `/)
      assert.match(s, / 13 {3} +return msg/)
      // Removed on dark red, added on dark green, the changed words brighter.
      const styled = app.styled()
      const row = (text: string) => styled.find(l => l.replace(/\x1b\[[0-9;]*m/g, '').includes(text)) ?? ''
      assert.match(row(' 11 -'), /48;5;52/)
      assert.match(row(' 11 -'), /48;5;88/)
      assert.match(row(' 11 +'), /48;5;22/)
      assert.match(row(' 11 +'), /48;5;28/)
      // Long: folded after its first 40 changed lines.
      assert.ok(s.includes('value_6 = 12') && !s.includes('value_7 = 14'), 'the rest is folded')
      assert.ok(s.includes('▸ 23 more lines'))
      // ⧉ copy: the diff as written.
      await app.click('⧉ copy', { area: 'chat' })
      await app.waitClipboard(DIFF)
      await app.click('▸ 23 more lines', { area: 'chat' })
      s = await app.waitFor('▴ fewer lines')
      assert.ok(s.includes('value_29 = 58'))
      // Wide: old on the left, new on the right, the header saying a click goes back to unified.
      app.resize(240, 72)
      s = await app.waitFor(s => /value_29 = 29 .* value_29 = 58/.test(s))
      assert.match(rowOf(s, 'app/greet.ts'), /⇆ unified {2}⧉ copy/)
      assert.match(rowOf(s, 'const msg = hello'), / 11 - +const msg = hello.* 11 \+ +const msg = `/)
      await app.click('app/greet.ts', { area: 'chat' })
      // Unified again: taller, so the end of the diff is what shows.
      s = await app.waitFor(s => s.includes('value_29 = 58') && !/value_29 = 29 .* value_29 = 58/.test(s))
      assert.match(rowOf(s, 'value_29 = 58'), / 30 \+ value_29 = 58 +│/)
    }))
})
