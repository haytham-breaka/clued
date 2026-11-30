// Right-to-left text and the screen's columns, in every CLUED_BIDI × CLUED_ARABIC mode. The app's raw
// output goes through a terminal of the tests' own (vt.ts), never tmux's grid or clued's layout code:
//   1. clued's own grid: the panel's divider in one column on every row, nothing of the panel past it;
//   2. the terminal the mode is for: `app` and `off` a terminal that draws cells as they come; `terminal`
//      one that puts each whole screen row in order itself (the UBA per row, as iTerm2, macOS Terminal,
//      Konsole and mlterm do). Either way, what is written left of the divider must show left of it, and
//      what is right of it, right of it;
//   3. the Arabic reads in the order the mode promises, joined by clued only under CLUED_ARABIC=app.

import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { launch } from './harness.ts'
import type { App } from './harness.ts'
import { crossings, IGNORED, reorder, Vt } from './vt.ts'
import { LTR_BLANK } from '../../app/bidi.ts'
import type { Cell } from './vt.ts'

const W = 120
const H = 40
const MESSAGE = 'مرحبا، أريد رداً بالعربية'
const MIXED = 'شغّل `npm test` ثم افتح app/main.ts في 3 دقائق'
const LONG = 'أريد ردا طويلا من فضلك'
const ENGLISH = ['first english message about the build', 'second english note on the deploy', 'third one, short']

const RTL = /[֐-ࣿיִ-﷿ﹰ-﻾]/
/** Arabic Presentation Forms: letters clued joined itself. */
const FORMS = /[ﭐ-﷿ﹰ-﻾]/
/** Right-to-left text as a terminal that draws cells as they come must get it: letters (with their marks, a lam with its alef) reversed. */
const vis = (s: string) => (s.match(/ل[اأإآ]\p{M}*|\P{M}\p{M}*/gu) ?? []).reverse().join('')
const text = (cs: Cell[]) => cs.map(c => c.text).join('')

type Shot = { vt: Vt; div: number; out: string; rows: string[] }
/** The screen after the Arabic reply, after the mixed message's, and at the end (the long Arabic reply). */
type Shots = { arabic: Shot; mixed: Shot; final: Shot }

/** The screen as the test terminal has it from the app's output so far, once it agrees with tmux on every cell. */
async function snap(app: App): Promise<Shot> {
  await app.settle(600)
  let vt = new Vt(W, H)
  for (let i = 0; i < 40; i++) {
    vt = new Vt(W, H).feed(app.output())
    // tmux leaves format characters out of its capture too.
    if (vt.screen().replace(/\s+$/gm, '') === app.screen()) break
    await new Promise(r => setTimeout(r, 50))
  }
  assert.equal(vt.screen().replace(/\s+$/gm, ''), app.screen(), 'the test terminal and tmux disagree')
  return { vt, div: app.divider() - 1, out: app.output(), rows: vt.rows.map((_, r) => vt.text(r)) }
}

/** Plays the conversation in one mode, keeping the screen at three points. */
async function play(env: Record<string, string>): Promise<Shots> {
  const app: App = await launch({ width: W, height: H, env })
  try {
    await app.waitFor('Fake 1.0')
    app.raw('\x1b[O')
    await app.send(MESSAGE)
    await app.waitIdle('npm test')
    const arabic = await snap(app)
    for (const e of ENGLISH) {
      await app.send(e)
      await app.waitIdle(`Echo: ${e}`)
    }
    await app.send(MIXED)
    await app.waitFor(s => s.includes('○ idle') && (s.match(/app\/main\.ts/g) ?? []).length >= 3)
    const mixed = await snap(app)
    await app.send(LONG)
    await app.waitFor(s => s.includes('○ idle') && (s.match(/npm test/g) ?? []).length >= 4)
    return { arabic, mixed, final: await snap(app) }
  } finally {
    await app.stop()
  }
}

const side = (row: Cell[], div: number) => ({ panel: text(row.slice(0, div)), chat: text(row.slice(div + 1)) })

/** Shows rows as written and as the reordering terminal draws them: the evidence when check 2 fails. */
const evidence = (shot: Shot, bad: number[], base: 'auto' | 'ltr') =>
  bad.slice(0, 4).map(r => `row ${r + 1}, written:\n  ${shot.rows[r]}\nas a per-row-bidi terminal (base ${base}) draws it:\n  ${reorder(shot.vt.rows[r]!, base).visual.replace(/\s+$/, '')}\ncells across the divider: ${crossings(shot.vt.rows[r]!, shot.div, base).map(c => `${c.text}@${c.col + 1}→${c.to + 1}`).join(' ')}`).join('\n\n')

const MODES = [
  { bidi: 'app', arabic: 'app' },
  { bidi: 'app', arabic: 'terminal' },
  { bidi: 'terminal', arabic: 'app' },
  { bidi: 'terminal', arabic: 'terminal' },
  { bidi: 'off', arabic: 'app' },
  { bidi: 'off', arabic: 'terminal' },
] as const

/**
 * The bug of 2026-11-30 (found in iTerm2): with CLUED_BIDI=terminal the panel and the chat share each
 * screen row, and a terminal that reorders whole rows took an Arabic panel row and the chat beside it
 * as one paragraph, so their cells changed sides. clued now writes a blank the terminal reads as left
 * to right (U+2800) at the row's start and beside each │ on such rows (holdColumns in app/bidi.ts).
 */
/** A panel row's time (↩ 11:39), and where it is written. */
const times = (row: Cell[]) => [...text(row).matchAll(/\d{1,2}:\d{2}/g)].map(m => m.index!)
/** The row as written, without the blanks clued wrote for the reordering terminal. */
const plain = (row: Cell[]) => row.map(c => ({ ...c, text: c.text.replaceAll(LTR_BLANK, ' ') }))

describe('right-to-left text keeps to its column, in every mode', { concurrency: 3 }, () => {
  for (const mode of MODES) {
    describe(`CLUED_BIDI=${mode.bidi} CLUED_ARABIC=${mode.arabic}`, () => {
      let shots: Shots
      let shot: Shot
      before(async () => {
        shots = await play({ CLUED_BIDI: mode.bidi, CLUED_ARABIC: mode.arabic })
        shot = shots.final
      })

      test('the screen holds each kind of shared row: Arabic panel beside English chat, English panel beside Arabic chat, Arabic on both sides', () => {
        const kinds = Object.values(shots).flatMap(sh => sh.vt.rows.map(r => side(r, sh.div)))
        assert.ok(kinds.some(k => RTL.test(k.panel) && /[a-z]{3}/i.test(k.chat)), shot.rows.join('\n'))
        assert.ok(kinds.some(k => /[a-z]{3}/i.test(k.panel) && !RTL.test(k.panel) && RTL.test(k.chat)), shot.rows.join('\n'))
        assert.ok(kinds.some(k => RTL.test(k.panel) && RTL.test(k.chat)), shot.rows.join('\n'))
      })

      test('1. clued\'s grid, on every screen: the divider in one column on every row, nothing of the panel past it', () => {
        for (const [name, sh] of Object.entries(shots)) {
          assert.ok(sh.div > 10, `${name}: divider at ${sh.div}`)
          const off = sh.vt.rows.map((r, i) => [i + 1, r[sh.div]!.text] as const).filter(([, t]) => !t.startsWith('│'))
          assert.deepEqual(off, [], `${name}:\n${sh.rows.join('\n')}`)
          // No wide or joined text from the panel spills into the divider's cell.
          for (const r of sh.vt.rows) assert.equal(r[sh.div]!.w, 1, name)
        }
      })

      if (mode.bidi === 'terminal') {
        for (const base of ['auto', 'ltr'] as const) {
          // A terminal that reorders whole rows, taking each row's direction from its first strong letter (auto) or always LTR.
          test(`2. a terminal that reorders each screen row (base ${base}): every cell stays on its side of the divider`, () => {
            const report: string[] = []
            for (const [name, sh] of Object.entries(shots)) {
              const bad = sh.vt.rows.map((r, i) => (crossings(r, sh.div, base).length ? i : -1)).filter(i => i >= 0)
              if (bad.length) report.push(`${name} screen: ${bad.length} of ${H} rows mix the panel and the chat (rows ${bad.map(i => i + 1).join(', ')}):\n\n${evidence(sh, bad, base)}`)
            }
            assert.deepEqual(report, [], report.join('\n\n'))
          })

          test(`2b. the same terminal (base ${base}): a panel row's time stays in its column, after Arabic words`, () => {
            let seen = 0
            for (const sh of Object.values(shots))
              for (const r of sh.vt.rows) {
                const panel = r.slice(0, sh.div)
                if (!RTL.test(text(panel))) continue
                for (const k of times(panel)) {
                  seen++
                  const { at } = reorder(r, base)
                  // Each digit of the time where it was written, so it reads at the row's right as before.
                  for (let d = 0; d < 5; d++) assert.equal(at[k + d], k + d, `${text(r)}\n${reorder(r, base).visual}`)
                }
              }
            assert.ok(seen > 0, 'an Arabic panel row with a time')
          })

          test(`2c. the blanks do it, not marks (base ${base}): without them the rows mix again, and an LRM or isolates in their place would do nothing in iTerm2`, () => {
            const all = Object.values(shots).flatMap(sh => sh.vt.rows.map(r => ({ r, div: sh.div })))
            const mixed = (f: (r: Cell[]) => Cell[], keep = false) => all.filter(({ r, div }) => crossings(f(r), div, base, keep).length).length
            const timeMoved = (f: (r: Cell[]) => Cell[]) =>
              all.filter(({ r, div }) => RTL.test(text(r.slice(0, div))) && times(r.slice(0, div)).some(k => reorder(f(r), base).at[k] !== k)).length
            assert.equal(mixed(r => r), 0)
            assert.ok(mixed(plain) > 0, 'the bug comes back without the blanks')
            assert.equal(timeMoved(r => r), 0)
            assert.ok(timeMoved(plain) > 0, 'without them a time after Arabic words moves')
            // iTerm2 drops LRM, RLM and the isolates as it reads them (IGNORED): in the blanks' place the rows mix as before.
            assert.equal('\u200e\u200f\u2066\u2067\u2068\u2069'.match(IGNORED)?.length, 6)
            const lrm = (r: Cell[]) => plain(r).map((c, k) => (r[k]!.text === LTR_BLANK ? { ...c, text: ' \u200e' } : c))
            assert.equal(mixed(lrm), mixed(plain))
            // A terminal that kept them would be helped: the model of iTerm2, not the UBA, makes the difference.
            assert.ok(mixed(lrm, true) < mixed(plain, true))
          })
        }
      } else {
        test('2. a terminal that draws cells as they come: nothing moves, so the grid is what shows; VTE is told not to reorder', () => {
          // Such a terminal moves no cell: clued's column is the screen's, and check 1 is the whole of it.
          if (mode.bidi === 'app') assert.ok(shot.out.includes('\x1b[8l'))
          else assert.ok(!shot.out.includes('\x1b[8l'))
          // The blanks for a reordering terminal are written in terminal mode only: this mode's output is as before.
          for (const sh of Object.values(shots)) assert.ok(!sh.out.includes(LTR_BLANK))
        })
      }

      test('3. the Arabic reads in the order the mode promises, joined by clued only under CLUED_ARABIC=app', () => {
        // The blanks clued writes for a reordering terminal (terminal mode) read as spaces here.
        const chatOf = (sh: Shot) => sh.vt.rows.map(r => side(plain(r), sh.div).chat.replace(/\s+$/, ''))
        const has = (sh: Shot, want: string, how: 'end' | 'in') => {
          const rows = chatOf(sh).map(c => (mode.bidi === 'app' ? c.normalize('NFKC') : c))
          assert.ok(rows.some(c => (how === 'end' ? c.endsWith(want) : c.includes(want))), `${JSON.stringify(want)} not on screen:\n${chatOf(sh).join('\n')}`)
        }
        // Presentation forms (a lam-alef ligature aside, which Windows Terminal's mode sends too).
        const joined = FORMS.test(shot.out.replace(/[\ufef5-\ufefc]/g, ''))
        if (mode.bidi === 'app') {
          // In display order, for a terminal that draws cells as they come: the bubble's text on its right.
          has(shots.arabic, `│ ${vis(MESSAGE)} │`, 'end')
          // Claude's echo starts in English, so it reads left to right; the Arabic clause in it reads right to left as one,
          // its inline code and path kept left to right in their places (usage.md), the number with its words.
          has(shots.mixed, `Echo: ${vis('في 3 دقائق')} app/main.ts ${vis('ثم افتح')} npm test ${vis('شغّل')}`, 'in')
          has(shots.final, `│ ${vis(LONG)} │`, 'end')
          has(shots.final, `${vis('في')} app/main.ts ${vis('و')} npm test ${vis('مع')}`, 'in')
          assert.equal(joined, mode.arabic === 'app', 'presentation forms only when clued joins the letters')
        } else {
          // As written: the terminal puts it in order (terminal), or nobody does (off); CLUED_ARABIC does nothing.
          has(shots.arabic, `│ ${MESSAGE} │`, 'end')
          has(shots.mixed, `│ ${MIXED} │`, 'end')
          has(shots.mixed, 'Echo: شغّل npm test ثم افتح app/main.ts في 3 دقائق', 'in')
          has(shots.final, `│ ${LONG} │`, 'end')
          has(shots.final, 'مع npm test و app/main.ts في', 'in')
          assert.equal(joined, false, 'no presentation forms')
          if (mode.bidi === 'terminal') {
            // The reordering terminal, given the chat's cells alone, shows the message the right way round.
            const bubble = shots.arabic.vt.rows.find(r => text(plain(r).slice(shots.arabic.div + 1)).trimEnd().endsWith(`│ ${MESSAGE} │`))!
            assert.ok(reorder(bubble.slice(shots.arabic.div + 1), 'auto').visual.includes(vis(MESSAGE)))
          }
        }
      })
    })
  }
})
