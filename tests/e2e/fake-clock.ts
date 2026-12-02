// A frozen clock for the app in an end-to-end test (clock() in harness.ts): loaded first with
// --import, it starts the app's time at FAKE_NOW, from where it runs on as real time does (the app's
// holds and timers need time to pass). A test moves it on by writing a number of milliseconds to
// $FAKE_DIR/clock-ahead, read again every 50 ms. The fake Claude keeps the real clock: its waits
// for a test's release-<name> time out by it.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const start = Number(process.env.FAKE_NOW)
if (start && !process.argv[1]?.endsWith('fake-claude.ts')) {
  const Real = Date
  const shift = start - Real.now()
  let ahead = 0
  const file = join(process.env.FAKE_DIR ?? '.', 'clock-ahead')
  setInterval(() => {
    try {
      ahead = Number(readFileSync(file, 'utf8')) || 0
    } catch {}
  }, 50).unref()
  const now = () => Real.now() + shift + ahead
  class FakeDate extends Real {
    constructor(...args: unknown[]) {
      if (args.length) super(...(args as [string]))
      else super(now())
    }
    static override now() {
      return now()
    }
  }
  globalThis.Date = FakeDate as DateConstructor
}
