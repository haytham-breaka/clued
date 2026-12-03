// The prepared session every usability task starts from: clued started at a fixed size on the fake
// Claude's usability script (tests/e2e/fake-usability.ts), with the setup messages sent as a user would
// send them, each waited for. `busy` adds a long turn at the end, with a message waiting in queue.

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { encodePng } from '../../app/png.ts'
import { launch, type App } from '../../tests/e2e/harness.ts'
import { DIFF, SETUP, writeChart } from '../../tests/e2e/fake-usability.ts'

export { SETUP, DIFF }

/** idle: the setup played; busy: a long turn too, with a message in queue; proposal: idle, then a change Claude asks whether to make. */
export type Variant = 'idle' | 'busy' | 'proposal'

/** A word of each setup message's reply, to wait for (one word, so no wrapping splits it). */
const DONE: [keyof typeof SETUP, string][] = [
  ['config', 'ConfigError'],
  ['port', 'stg-gw'],
  ['review', 'problem'],
  ['diff', 'Nothing else'],
  ['chart', '520'],
  ['pipeline', '70%'],
  ['cache', 'warm'],
  ['tests', 'ends.'],
  ['invoices', 'report'],
  ['logs', 'storage'],
]

export type Prepared = { app: App; variant: Variant }

/**
 * Starts clued `width` × `height` and plays the setup. The app's own defaults hold (messages wait
 * 3 s to be taken back), as a new user would have them, but for /queue on: the tasks were written for
 * a message that waits in clued while Claude works (by default it goes to Claude Code at once now).
 */
export async function prepare(opts: { width: number; height: number; variant: Variant }): Promise<Prepared> {
  const app = await launch({
    width: opts.width,
    height: opts.height,
    isolatePath: true,
    env: { FAKE_USABILITY: '1', CLUED_HOLD_MS: '', CLUED_QUEUE: '1', CLUED_TOAST_MS: '' },
    setup: ({ dir, work }) => {
      writeChart(join(dir, 'chart.png'), encodePng)
      writeFileSync(join(work, 'README.md'), '# shop-api\n')
    },
  })
  try {
    await app.waitFor('Fake 1.0', 30_000)
    for (const [key, done] of DONE) {
      await app.waitFor(s => s.includes('○ idle'), 30_000)
      await app.send(SETUP[key])
      await app.waitFor(s => s.includes(done) && s.includes('○ idle'), 30_000)
    }
    if (opts.variant === 'proposal') {
      await app.send(SETUP.proposal)
      await app.waitFor(s => s.includes('Shall I go ahead?') && s.includes('○ idle'), 30_000)
    }
    if (opts.variant === 'busy') {
      await app.send(SETUP.logger)
      await app.waitFor('Build and test the logger', 30_000)
      // Past the 3 s it can be taken back by its own ◌ link: now only ↑, Ctrl+Z or its ✕ in the queue.
      await app.send(SETUP.typo)
      await app.waitFor('in queue', 30_000)
    }
    // Every reply read: none of the setup counts as new to the user. The app's own read clock: a reply
    // counts as read after at least 3 s in view, ticked each second. Not a wait for ● new to go: a reply
    // whose top line has scrolled off is unread with no ● new on screen, and would end that wait early.
    await new Promise(r => setTimeout(r, 4_000))
    return { app, variant: opts.variant }
  } catch (e) {
    await app.stop()
    throw e
  }
}
