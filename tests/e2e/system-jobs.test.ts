// The system's own scheduler under the Scheduled tab's System tab (⏰ in the panel's tab row): crontab lines (what Claude adds with
// `crontab` in its shell marked "by Claude"), launch agents, a click opens one, ✕ remove asks first
// and takes out that one entry only. The tab is about the session: it shows once this session's Claude
// ran something there, and lists only what it added or changed unless you show all; those marks are
// kept with the session. The crontab and launchctl are the harness's fakes (crontab.txt, launchctl.txt
// in the test's dir): never the real ones.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rowOf, withApp, writeSession } from './harness.ts'

const widePanel = (home: string) => {
  mkdirSync(join(home, '.clued'), { recursive: true })
  writeFileSync(join(home, '.clued', 'panel.json'), JSON.stringify({ width: 56 }))
}
const CRONTAB = '# my jobs\nMAILTO=""\n0 9 * * 1-5 /tmp/report.sh\n@reboot /tmp/start.sh\n'
const keptFile = (home: string, id: string) => join(home, '.clued', 'sessions', `${id}.json`)
const kept = (home: string, id: string) => (existsSync(keptFile(home, id)) ? JSON.parse(readFileSync(keptFile(home, id), 'utf8')) : {})
/** A session to --resume, with what clued keeps of it (`state`, as ~/.clued/sessions/<id>.json has it). */
const session = (a: { home: string; work: string }, id: string, state?: unknown) => {
  writeSession(a.home, a.work, id, [{ type: 'user', timestamp: new Date(Date.now() - 60_000).toISOString(), message: { role: 'user', content: 'hello' } }])
  if (state === undefined) return
  mkdirSync(join(a.home, '.clued', 'sessions'), { recursive: true })
  writeFileSync(keptFile(a.home, id), typeof state === 'string' ? state : JSON.stringify(state))
}

describe('system cron jobs', () => {
  test("Claude's crontab line shows under System, by Claude, while it still works; the rest only with show all; a click opens it; ✕ remove asks, then takes out that line only", () =>
    withApp({ setup: ({ dir, home }) => { widePanel(home); writeFileSync(join(dir, 'crontab.txt'), CRONTAB) }, height: 46, width: 150 }, async app => {
      // What was there already is read as the app starts, but this session hasn't touched the
      // scheduler: no System tab, none of your crontab in the panel.
      await app.waitFor(() => app.read('crontab.log').includes('crontab -l'))
      await app.send('hello')
      let s = await app.waitFor('Echo: hello')
      assert.ok(!/Scheduled  System/.test(s) && !s.includes('⏰'), 'no System tab yet')
      assert.ok(!s.includes('/tmp/report.sh'))

      // Claude adds a line with crontab in its shell: read again once the call ends, while its turn
      // still runs. The tab shows that line only (⏰ in the panel's tab row opens it).
      await app.send('add a system cron job')
      await app.openTab('⏰')
      s = await app.waitFor('/tmp/sync.sh --quiet')
      assert.match(s, /● working/)
      assert.match(rowOf(s, '/tmp/sync.sh'), /⏰ \/tmp\/sync\.sh --quiet +✻ by Claude│/)
      assert.match(s, /Scheduled  System +1 by Claude +✕ close│/)
      assert.match(s, /every 10 min · next (?:\w{3} )?\d\d:\d\d/)
      assert.ok(!s.includes('/tmp/report.sh') && !s.includes('/tmp/start.sh'), 'what was there already is hidden')
      // Kept with the session, by its key.
      await app.waitFor(() => kept(app.home, 's1').system?.byClaude?.length === 1)
      assert.equal(kept(app.home, 's1').system.touched, true)

      // show all: every line, only Claude's marked; and back.
      await app.click('show all 3 jobs', { area: 'panel' })
      s = await app.waitFor('/tmp/report.sh')
      assert.match(s, /weekdays 09:00 · next \w*/)
      assert.match(s, /at reboot/)
      assert.ok(!rowOf(s, '/tmp/report.sh').includes('by Claude'), 'what was there already is not marked')
      assert.match(rowOf(s, '/tmp/sync.sh'), /✻ by Claude/)
      await app.waitFor(() => kept(app.home, 's1').system?.all === true)
      await app.click("only this session's", { area: 'panel' })
      s = await app.waitGone('/tmp/report.sh')
      assert.match(s, /show all 3 jobs/)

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
      // The tab stays (this session touched the scheduler), with nothing of its own, and the rest a click away.
      s = await app.waitFor('nothing added in this session')
      assert.match(s, /show all 2 jobs/)
      await app.waitFor(() => kept(app.home, 's1').system?.byClaude?.length === 0)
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
      setup: ({ dir, home, work }) => {
        widePanel(home)
        mkdirSync(join(home, 'Library', 'LaunchAgents'), { recursive: true })
        mkdirSync(join(home, '.Trash'))
        writeFileSync(join(home, 'Library', 'LaunchAgents', 'com.example.sync.plist'), '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>Label</key><string>com.example.sync</string><key>ProgramArguments</key><array><string>/tmp/sync.sh</string><string>--all</string></array><key>StartInterval</key><integer>300</integer></dict></plist>\n')
        writeFileSync(join(dir, 'launchctl.txt'), 'com.example.sync 1\n')
        // A session that has run launchctl, its tab showing every entry.
        session({ home, work }, 'sys1', { system: { touched: true, all: true } })
      },
      args: ['--resume', 'sys1'],
      height: 44,
      width: 150,
    }, async app => {
      await app.openTab('⏰')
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
    withApp({ setup: ({ dir, home, work }) => { widePanel(home); writeFileSync(join(dir, 'crontab.txt'), '*/5 * * * * /tmp/run-job a1b2c3d4\n0 3 * * * /tmp/backup.sh\n'); session({ home, work }, 'sys1', { system: { touched: true, all: true } }) }, args: ['--resume', 'sys1'], height: 46, width: 150 }, async app => {
      await app.send('please schedule jobs')
      await app.waitFor('Scheduled them.')
      await app.openTab('⏰')
      let s = await app.waitFor(/Scheduled  System +3 active/)
      await app.click('System', { area: 'panel' })
      s = await app.waitFor('/tmp/backup.sh')
      assert.ok(!s.includes('/tmp/run-job'), 'the job is not listed twice')
      await app.click('Scheduled  System', { area: 'panel' })
      await app.click('Check the deploy', { area: 'panel' })
      s = await app.waitFor('What it is for')
      assert.match(s, /system +also in your crontab, line 1: \*\/5 \* \* \* \* \/tmp\/run-job a1b2c3d4/)
    }))

  test("by Claude survives a restart on the same session (show all too); another session doesn't count it as its own", async () => {
    let state = ''
    let crontab = ''
    // clued on a new session (s1): Claude adds a line; show all.
    await withApp({ setup: ({ dir, home }) => { widePanel(home); writeFileSync(join(dir, 'crontab.txt'), CRONTAB) }, height: 46, width: 150 }, async app => {
      await app.send('add a system cron job')
      await app.openTab('⏰')
      await app.waitFor(/⏰ \/tmp\/sync\.sh --quiet +✻ by Claude/)
      app.release('cron')
      await app.waitIdle('Added it to your crontab.')
      await app.click('show all 3 jobs', { area: 'panel' })
      await app.waitFor('/tmp/report.sh')
      await app.waitFor(() => kept(app.home, 's1').system?.all === true && kept(app.home, 's1').system?.byClaude?.length === 1)
      state = readFileSync(keptFile(app.home, 's1'), 'utf8')
      crontab = readFileSync(join(app.dir, 'crontab.txt'), 'utf8')
    })
    assert.match(crontab, /\/tmp\/sync\.sh/)

    // clued again, --resume s1: the tab is there at once, showing all, Claude's line still by Claude.
    await withApp({ setup: ({ dir, home, work }) => { widePanel(home); writeFileSync(join(dir, 'crontab.txt'), crontab); session({ home, work }, 's1', state) }, args: ['--resume', 's1'], height: 46, width: 150 }, async app => {
      let s = await app.waitFor('/tmp/report.sh')
      assert.match(rowOf(s, '/tmp/sync.sh'), /✻ by Claude│/)
      assert.ok(!rowOf(s, '/tmp/report.sh').includes('by Claude'))
      assert.match(s, /Scheduled  System +1 by Claude +✕ close│/)
      await app.click("only this session's", { area: 'panel' })
      s = await app.waitGone('/tmp/report.sh')
      assert.match(rowOf(s, '/tmp/sync.sh'), /✻ by Claude│/)
      assert.match(s, /show all 3 jobs/)
      // clued only read the crontab.
      assert.ok(app.read('crontab.log').trim().split('\n').every(c => c === 'crontab -l'))
    })

    // Another session in the same folder, with s1's state on disk: no System tab, nothing listed as its
    // own. Once its Claude adds a line too, the tab lists that one; show all has s1's, unmarked.
    await withApp({ setup: ({ dir, home, work }) => { widePanel(home); writeFileSync(join(dir, 'crontab.txt'), crontab); session({ home, work }, 's1', state); session({ home, work }, 'other') }, args: ['--resume', 'other'], height: 46, width: 150 }, async app => {
      await app.waitFor(() => app.read('crontab.log').includes('crontab -l'))
      await app.send('hello')
      let s = await app.waitFor('Echo: hello')
      assert.ok(!/Scheduled  System/.test(s) && !s.includes('⏰'), 'no System tab in another session')
      assert.ok(!s.includes('/tmp/sync.sh'))
      await app.send('add a system cron job')
      await app.openTab('⏰')
      s = await app.waitFor(/⏰ \/tmp\/sync\.sh --quiet +✻ by Claude/)
      assert.ok(!s.includes('/tmp/report.sh'))
      assert.equal(s.split('\n').filter(l => l.includes('/tmp/sync.sh')).length, 1)
      app.release('cron')
      await app.waitIdle('Added it to your crontab.')
      await app.click('show all 4 jobs', { area: 'panel' })
      s = await app.waitFor('/tmp/report.sh')
      const rows = s.split('\n').filter(l => l.includes('/tmp/sync.sh --quiet'))
      assert.equal(rows.length, 2)
      assert.equal(rows.filter(l => l.includes('by Claude')).length, 1, "s1's line is not this session's")
      // Its marks are its own; s1's file as it was.
      await app.waitFor(() => kept(app.home, 'other').system?.byClaude?.length === 1)
      assert.notDeepEqual(kept(app.home, 'other').system.byClaude, JSON.parse(state).system.byClaude)
      assert.equal(readFileSync(keptFile(app.home, 's1'), 'utf8'), state)
    })
  })
})
