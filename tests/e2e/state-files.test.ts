// The files clued keeps its state in (~/.clued/panel.json, ~/.clued/sessions/<id>.json) are replaced
// whole, by a rename, never written in place: another clued, or the next start, never reads half of one.
// (A macOS CI run once read a session's file half-written: "Unexpected end of JSON input".)
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { withApp } from './harness.ts'

const ino = (p: string) => {
  try {
    return statSync(p).ino
  } catch {
    return undefined
  }
}
const temps = (dir: string) => readdirSync(dir).filter(f => f.endsWith('.tmp'))

describe('state files are written whole', () => {
  test('panel.json and the session\'s kept state: each save is a new file renamed over the old one; no temp file stays', () =>
    withApp({}, async app => {
      const clued = join(app.dir, 'home', '.clued')
      const prefs = join(clued, 'panel.json')
      await app.send('/notify off')
      await app.waitFor(() => app.read('home/.clued/panel.json').includes('"notify":"off"'))
      const first = ino(prefs)
      await app.send('/notify on')
      await app.waitFor(() => app.read('home/.clued/panel.json').includes('"notify":"on"'))
      assert.notEqual(ino(prefs), first, 'panel.json was replaced, not rewritten in place')

      await app.send('notify-case done First.')
      await app.waitIdle('First.')
      const sessions = join(clued, 'sessions')
      const file = () => {
        try {
          return readdirSync(sessions).find(f => f.endsWith('.json'))
        } catch {
          return undefined
        }
      }
      await app.waitFor(() => !!file())
      const at = join(sessions, file()!)
      const before = ino(at)
      await app.send('notify-case done Second.')
      await app.waitIdle('Second.')
      await app.waitFor(() => ino(at) !== before)
      assert.deepEqual(temps(clued), [])
      assert.deepEqual(temps(sessions), [])
    }))
})
