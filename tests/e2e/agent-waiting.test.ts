// An agent that stops its turn with background work of its own still running (a CI watch, a merge
// script, an eval run) shows as waiting, not done: ◷ under Agents with its own words and how long it
// has waited, the command it waits on under it, "· waiting" on your message, and Claude is told so.
// When that work reports (Claude Code wakes it) or Claude sends it a message, it runs again; its
// last stop is its end. The fake Claude Code sends the notices as Claude Code 2.1.33x does.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withApp } from './harness.ts'

/** A saved panel width (prefs), wide enough for agent rows in full. */
const widePanel = ({ home }: { home: string }) => {
  mkdirSync(join(home, '.clued'), { recursive: true })
  writeFileSync(join(home, '.clued', 'panel.json'), JSON.stringify({ width: 56 }))
}

/** The screen's line with `text`, and the ones under it. */
const linesFrom = (screen: string, text: string, n: number) => {
  const ls = screen.split('\n')
  const i = ls.findIndex(l => l.includes(text))
  return i < 0 ? [] : ls.slice(i, i + n)
}

describe('an agent waiting on its own background work', () => {
  test('its command still runs when it stops: waiting, with that command under it; awake when CI reports; done at its last stop', () =>
    withApp({ setup: widePanel, width: 160, height: 50 }, async app => {
      await app.send('the agent waits on its own work')
      await app.waitFor('Started the PR helper.')
      await app.waitFor(/◐ James \(implementer\) · Land the PR bg/)
      app.release('wo-stop')
      let s = await app.waitFor(/◷ James \(implementer\) · Land the PR bg +waiting \d+s/)
      await app.waitFor('Noted: the PR helper waits on CI.')
      s = await app.waitFor(/Agents +1 waiting/)
      assert.doesNotMatch(s, /✓ James/)
      // Under it: the message it is on, its words as it stopped, then the command it waits on, with its command line.
      const [, on, words, cmd, line] = linesFrom(s, '◷ James', 5)
      assert.match(on!, /↳ “the agent waits on its own work”/)
      assert.match(words!, /^ +waiting · I'll wait for CI to finish\./)
      assert.match(cmd!, /◐ Watch CI +running \d+s/)
      assert.match(line!, /\$ gh pr checks 9 --watch(?! ·)/)
      // Your message is still being worked on, by it.
      assert.match(s, /the agent waits on its own work +James · waiting/)
      // Claude is told it waits, not that it is done.
      await app.send('how is James doing')
      await app.waitLog(e => e.type === 'user' && JSON.stringify(e).includes('how is James doing'))
      assert.match(app.sent().at(-1)!.note, /James \(implementer\) = "Land the PR" \(waiting on its background work; Agent tool use wo-1, agent id wo-7\)/)
      // Its view says so too.
      await app.click('Land the PR', { area: 'panel' })
      s = await app.waitFor(/◷ waiting on its own background work for \d+s: it goes on when that work reports\./)
      assert.match(s, /James \(implementer\) · Land the PR is waiting on its background work/)
      assert.doesNotMatch(s, /handed back to Claude/)
      app.keys('Escape')
      // CI reports (only its transcript says so): Claude Code wakes it, and it merges.
      app.release('wo-ci')
      s = await app.waitFor(/◐ James \(implementer\) · Land the PR bg/)
      s = await app.waitFor(/✓ Watch CI +done/)
      assert.doesNotMatch(s, /◷ James/)
      // Its next stop leaves nothing of its own running: its end.
      app.release('wo-done')
      s = await app.waitFor(/✓ James \(implementer\) · Land the PR/)
      await app.waitFor('PR 9 is merged.')
      s = await app.waitFor(/Agents +all done/)
      assert.doesNotMatch(s, / waiting · /)
    }))

  test("a stop only Claude Code's notice calls a wait: waiting again; Claude's message wakes it; its next stop ends it", () =>
    withApp({ setup: widePanel, width: 160, height: 50 }, async app => {
      await app.send('the agent says it waits')
      await app.waitFor('Started the eval runner.')
      app.release('wn-stop')
      // The task event alone: it looks done.
      await app.waitFor(/✓ James \(implementer\) · Run the evals/)
      // The notice Claude gets says it waits on its own background work: it does.
      app.release('wn-notice')
      let s = await app.waitFor(/◷ James \(implementer\) · Run the evals bg +waiting \d+s/)
      assert.match(s, / waiting · Waiting on the eval run\./)
      assert.match(s, /the agent says it waits +James · waiting/)
      // Claude sends it a message: it runs the new task at once, beside the one it was on.
      app.release('wn-send')
      s = await app.waitFor(/◐ James \(implementer\) · 2 tasks running · Run the/)
      assert.match(s, /↳ task 2 of 2: Report the pass rate/)
      app.release('wn-done')
      s = await app.waitFor(/✓ James \(implementer\) · 2 tasks · Run the/)
      await app.waitFor('The evals pass at 92%.')
    }))
})
