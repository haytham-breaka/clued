// The system's own scheduler under Scheduled's System tab: crontab lines (what Claude adds with
// `crontab` in its shell marked "by Claude"), launch agents, a click opens one, ✕ remove asks first
// and takes out that one entry only. The crontab and launchctl are the harness's fakes (crontab.txt,
// launchctl.txt in the test's dir): never the real ones.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rowOf, withApp } from './harness.ts'

const widePanel = (home: string) => {
  mkdirSync(join(home, '.clued'), { recursive: true })
  writeFileSync(join(home, '.clued', 'panel.json'), JSON.stringify({ width: 56 }))
}
const CRONTAB = '# my jobs\nMAILTO=""\n0 9 * * 1-5 /tmp/report.sh\n@reboot /tmp/start.sh\n'

describe('system cron jobs', () => {
  test("Claude's crontab line shows under System, by Claude, while it still works; a click opens it; ✕ remove asks, then takes out that line only", () =>
    withApp({ setup: ({ dir, home }) => { widePanel(home); writeFileSync(join(dir, 'crontab.txt'), CRONTAB) }, height: 46, width: 150 }, async app => {
      // What was there already, read as the app starts: no job of Claude Code's, so the System tab shows.
      let s = await app.waitFor('/tmp/report.sh')
      assert.match(s, /Scheduled  System +2│/)
      assert.match(s, /weekdays 09:00 · next \w*/)
      assert.match(s, /at reboot/)
      assert.ok(!rowOf(s, '/tmp/report.sh').includes('by Claude'))

      // Claude adds a line with crontab in its shell: read again once the call ends, while its turn still runs.
      await app.send('add a system cron job')
      s = await app.waitFor('/tmp/sync.sh --quiet')
      assert.match(s, /● working/)
      assert.match(rowOf(s, '/tmp/sync.sh'), /⏰ \/tmp\/sync\.sh --quiet +✻ by Claude│/)
      assert.match(s, /Scheduled  System +1 by Claude│/)
      assert.match(s, /every 10 min · next (?:\w{3} )?\d\d:\d\d/)
      assert.ok(!rowOf(s, '/tmp/report.sh').includes('by Claude'), 'what was there already is not marked')

      // Its view, while Claude still works (spinner frames): the line, its schedule, who added it.
      await app.click('/tmp/sync.sh --quiet', { area: 'panel' })
      s = await app.waitFor('The line')
      assert.match(s, /⏰ System · crontab entry +✻ by Claude/)
      assert.match(s, /⏰ Crontab entry +line 5 +· +✻ by Claude +✕ remove/)
      assert.match(s, /\*\/10 \* \* \* \* \/tmp\/sync\.sh --quiet/)
      assert.match(s, /when +every 10 min/)
      assert.match(s, /settings +MAILTO=""/)
      assert.match(s, /added by +✻ Claude, in this session/)
      // ✕ remove asks first; "keep it" leaves it.
      await app.click('✕ remove', { area: 'chat' })
      s = await app.waitFor('Remove this line from your crontab?')
      assert.match(s, /● working/)
      await app.click('keep it', { area: 'chat' })
      s = await app.waitGone('Remove this line from your crontab?')
      app.release('cron')
      await app.waitIdle('Added it to your crontab.')
      await app.click('/tmp/sync.sh --quiet', { area: 'panel' })
      await app.waitFor('The line')
      await app.click('✕ remove', { area: 'chat' })
      await app.click('yes, remove', { area: 'chat' })
      s = await app.waitFor('Removed it from your crontab.')
      assert.ok(!s.includes('/tmp/sync.sh'), 'gone from the panel, and its view closed')
      // That line only: the comment, the setting and the other lines as they were.
      assert.equal(readFileSync(join(app.dir, 'crontab.txt'), 'utf8'), CRONTAB)
      const removed = readFileSync(join(app.home, '.clued', 'removed', readdirSync(join(app.home, '.clued', 'removed'))[0]!), 'utf8')
      assert.equal(removed, `${CRONTAB}*/10 * * * * /tmp/sync.sh --quiet\n`)
      // clued itself only ever ran crontab -l, and crontab - once, for the removal (the rest are Claude's).
      const calls = readFileSync(join(app.dir, 'crontab.log'), 'utf8').trim().split('\n')
      assert.ok(!calls.some(c => c.includes('-r')), 'never crontab -r')
      assert.ok(calls.every(c => c === 'crontab -l' || c === 'crontab -'))
    }))

  test('a launch agent: its label, schedule, loaded or not; ✕ remove boots it out and moves its plist to the Trash', () =>
    withApp({
      setup: ({ dir, home }) => {
        widePanel(home)
        mkdirSync(join(home, 'Library', 'LaunchAgents'), { recursive: true })
        mkdirSync(join(home, '.Trash'))
        writeFileSync(join(home, 'Library', 'LaunchAgents', 'com.example.sync.plist'), '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>Label</key><string>com.example.sync</string><key>ProgramArguments</key><array><string>/tmp/sync.sh</string><string>--all</string></array><key>StartInterval</key><integer>300</integer></dict></plist>\n')
        writeFileSync(join(dir, 'launchctl.txt'), 'com.example.sync 1\n')
      },
      height: 44,
      width: 150,
    }, async app => {
      let s = await app.waitFor('com.example.sync')
      assert.match(s, /⌘  com\.example\.sync/)
      assert.match(s, /every 5 min · loaded · last exit 1/)
      await app.click('com.example.sync', { area: 'panel' })
      s = await app.waitFor('What it runs')
      assert.match(s, /⌘ Launch agent +com\.example\.sync/)
      assert.match(s, /\/tmp\/sync\.sh --all/)
      assert.match(s, /interval +StartInterval 300 s/)
      assert.match(s, /last exit +1/)
      await app.click('✕ remove', { area: 'chat' })
      await app.waitFor('Remove this agent: stop it and move its plist to the Trash?')
      await app.click('yes, remove', { area: 'chat' })
      await app.waitFor('Stopped com.example.sync and moved its plist to ~/.Trash/com.example.sync.plist.')
      assert.ok(existsSync(join(app.home, '.Trash', 'com.example.sync.plist')))
      assert.ok(!existsSync(join(app.home, 'Library', 'LaunchAgents', 'com.example.sync.plist')))
      assert.match(readFileSync(join(app.dir, 'launchctl.log'), 'utf8'), /^launchctl bootout gui\/\d+\/com\.example\.sync$/m)
    }))

  test("a crontab line that names a job of the Scheduled section shows once: under Scheduled, linked from the job's view", () =>
    withApp({ setup: ({ dir, home }) => { widePanel(home); writeFileSync(join(dir, 'crontab.txt'), '*/5 * * * * /tmp/run-job a1b2c3d4\n0 3 * * * /tmp/backup.sh\n') }, height: 46, width: 150 }, async app => {
      await app.send('please schedule jobs')
      let s = await app.waitFor(/Scheduled  System +3 active/)
      await app.click('System', { area: 'panel' })
      s = await app.waitFor('/tmp/backup.sh')
      assert.ok(!s.includes('/tmp/run-job'), 'the job is not listed twice')
      await app.click('Scheduled  System', { area: 'panel' })
      await app.click('Check the deploy', { area: 'panel' })
      s = await app.waitFor('What it is for')
      assert.match(s, /system +also in your crontab, line 1: \*\/5 \* \* \* \* \/tmp\/run-job a1b2c3d4/)
    }))
})
