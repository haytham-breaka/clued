import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  agentEntry, claudeCodeOwn, DAEMON_LABEL, entryLine, intervalWords, nextRun, parseCrontab, parseLaunchctlList, parsePlist, runFile, SystemJobs,
  touchesScheduler, whenWords, withoutLine,
} from '../../app/system-jobs.ts'
import type { Run, Runner, SysEntry, SysMarks } from '../../app/system-jobs.ts'

const at = (s: string) => new Date(s).getTime()
const CRONTAB = [
  '# DO NOT EDIT: my jobs',
  'MAILTO=""',
  'SHELL=/bin/bash',
  '',
  '0 9 * * 1-5 /tmp/report.sh >> /tmp/report.log 2>&1',
  '@reboot /tmp/start.sh',
  '@daily /tmp/daily.sh',
  '*/15 * * * * /tmp/poll.sh',
  '*/15 * * * * /tmp/poll.sh',
  'not a cron line',
  '',
].join('\n')

describe('crontab lines', () => {
  test('entries are the job lines, each with the settings above it; comments, blanks and settings are not entries', () => {
    const e = parseCrontab(CRONTAB)
    assert.deepEqual(e.map(x => [x.lineNo, x.schedule ?? null, x.command]), [
      [5, '0 9 * * 1-5', '/tmp/report.sh >> /tmp/report.log 2>&1'],
      [6, '@reboot', '/tmp/start.sh'],
      [7, '@daily', '/tmp/daily.sh'],
      [8, '*/15 * * * *', '/tmp/poll.sh'],
      [9, '*/15 * * * *', '/tmp/poll.sh'],
      [10, null, 'not a cron line'],
    ])
    assert.deepEqual(e[0]!.env, ['MAILTO=""', 'SHELL=/bin/bash'])
    // The same line twice: two entries, told apart by which of them each is; keys stay as the text does.
    assert.notEqual(e[3]!.key, e[4]!.key)
    assert.deepEqual([e[3]!.nth, e[4]!.nth], [0, 1])
    assert.deepEqual(parseCrontab(CRONTAB).map(x => x.key), e.map(x => x.key))
    assert.deepEqual(parseCrontab(''), [])
  })

  test('the schedule in words, and the next run worked out here', () => {
    const now = at('2026-11-30T10:00:00')
    const [report, reboot, daily, poll, , bad] = parseCrontab(CRONTAB) as SysEntry[]
    assert.equal(whenWords(report!), 'weekdays 09:00')
    assert.equal(entryLine(report!, now), 'weekdays 09:00 · next Tue 09:00')
    assert.equal(entryLine(reboot!, now), 'at reboot')
    assert.equal(nextRun(reboot!, now), undefined)
    assert.equal(entryLine(daily!, now), 'daily 00:00 · next Tue 00:00')
    assert.equal(nextRun(poll!, now), at('2026-11-30T10:15:00'))
    // Kept until it has gone by, then worked out again.
    assert.equal(nextRun(poll!, at('2026-11-30T10:16:00')), at('2026-11-30T10:30:00'))
    assert.equal(entryLine(bad!, now), "can't read this schedule")
    const [yearly, weekly, hourly] = parseCrontab('@yearly a\n@weekly b\n@hourly c\n')
    assert.equal(whenWords(yearly!), 'yearly, 1 Jan 00:00')
    assert.equal(whenWords(weekly!), 'every Sun 00:00')
    assert.equal(whenWords(hourly!), 'hourly at :00')
  })

  test('a line taken out: only that one (the nth of the same), everything else as it was', () => {
    const lines = parseCrontab(CRONTAB)
    assert.equal(withoutLine(CRONTAB, lines[0]!.line!, 0), CRONTAB.replace('0 9 * * 1-5 /tmp/report.sh >> /tmp/report.log 2>&1\n', ''))
    const second = withoutLine(CRONTAB, '*/15 * * * * /tmp/poll.sh', 1)!
    assert.equal(second.split('\n').filter(l => l === '*/15 * * * * /tmp/poll.sh').length, 1)
    assert.match(second, /^# DO NOT EDIT: my jobs\nMAILTO=""\nSHELL=\/bin\/bash\n/)
    assert.equal(withoutLine(CRONTAB, 'no such line'), undefined)
    assert.equal(withoutLine(CRONTAB, '*/15 * * * * /tmp/poll.sh', 2), undefined)
    // cron wants the last line ended; nothing left is an empty crontab (never crontab -r).
    assert.equal(withoutLine('# a\n0 1 * * * x', '0 1 * * * x'), '# a\n')
    assert.equal(withoutLine('0 1 * * * x\n', '0 1 * * * x'), '')
    assert.equal(withoutLine('0 1 * * * x\r\n# b\r\n', '0 1 * * * x'), '# b\r\n')
  })
})

describe('launch agents', () => {
  const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <!-- made by hand -->
  <key>Label</key><string>com.example.backup</string>
  <key>ProgramArguments</key>
  <array><string>/tmp/backup.sh</string><string>--to</string><string>my disk &amp; more</string></array>
  <key>StartCalendarInterval</key>
  <array><dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>30</integer></dict><dict><key>Weekday</key><integer>0</integer><key>Hour</key><integer>12</integer><key>Minute</key><integer>0</integer></dict></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>Empty</key><string/>
  <key>Ratio</key><real>0.5</real>
</dict>
</plist>`

  test('an XML plist read: dicts, arrays, strings (entities), numbers, booleans; anything else is none', () => {
    const d = parsePlist(PLIST) as Record<string, any>
    assert.equal(d.Label, 'com.example.backup')
    assert.deepEqual(d.ProgramArguments, ['/tmp/backup.sh', '--to', 'my disk & more'])
    assert.deepEqual(d.StartCalendarInterval[1], { Weekday: 0, Hour: 12, Minute: 0 })
    assert.equal(d.RunAtLoad, true)
    assert.deepEqual(d.KeepAlive, { SuccessfulExit: false })
    assert.equal(d.Empty, '')
    assert.equal(d.Ratio, 0.5)
    assert.equal(parsePlist('<plist><dict><key>A</key>'), undefined)
    assert.equal(parsePlist('not xml'), undefined)
    assert.equal(parsePlist('<plist><string>&#65;&#x42;&nope;</string></plist>'), 'AB&nope;')
  })

  test('launchctl list: each loaded label, its pid and last exit status', () => {
    const l = parseLaunchctlList('PID\tStatus\tLabel\n-\t0\tcom.example.backup\n412\t-9\tcom.example.web\nbroken line\n')
    assert.deepEqual(l.get('com.example.backup'), { status: 0 })
    assert.deepEqual(l.get('com.example.web'), { pid: 412, status: -9 })
    assert.equal(l.size, 2)
  })

  test('an agent: its label, program, schedule in words and next run, loaded or not, last exit', () => {
    const now = at('2026-11-30T10:00:00')
    const e = agentEntry('/h/Library/LaunchAgents/backup.plist', PLIST, parsePlist(PLIST), new Map([['com.example.backup', { status: 2 }]]))
    assert.equal(e.name, 'com.example.backup')
    assert.equal(e.command, "/tmp/backup.sh --to 'my disk & more'")
    assert.equal(whenWords(e), 'daily 03:30; every Sun 12:00, kept running, at login')
    assert.equal(entryLine(e, now), 'daily 03:30; every Sun 12:00, kept running, at login · next Tue 03:30 · loaded · last exit 2')
    const off = agentEntry('/h/x.plist', '', { Program: '/tmp/x', StartInterval: 120 }, new Map())
    assert.equal(off.name, 'x')
    assert.equal(entryLine(off, now), 'every 2 min · not loaded')
    assert.equal(entryLine(agentEntry('/h/r.plist', '', { Label: 'r' }, new Map([['r', { pid: 9, status: 0 }]])), now), 'on demand · running')
    assert.equal(agentEntry('/h/b.plist', 'bplist00', undefined, new Map()).bad, 'its plist could not be read')
    assert.deepEqual([intervalWords(30), intervalWords(300), intervalWords(7200)], ['every 30 s', 'every 5 min', 'every 2 h'])
  })
})

describe("what Claude's calls do", () => {
  const bash = (command: string) => ({ id: 't', name: 'Bash', input: { command } })
  test('crontab in any form, launchctl load and the like, a plist written in LaunchAgents: the scheduler is read again', () => {
    for (const c of ['crontab -l', 'crontab -e', '(crontab -l; echo "* * * * * x") | crontab -', 'crontab /tmp/my.cron', 'sudo crontab -u me -l', 'launchctl load ~/Library/LaunchAgents/a.plist', 'launchctl bootstrap gui/501 a.plist', 'launchctl unload -w a.plist', 'launchctl bootout gui/501/a', 'launchctl enable gui/501/a', 'launchctl disable gui/501/a', 'cp a.plist ~/Library/LaunchAgents/'])
      assert.ok(touchesScheduler(bash(c)), c)
    for (const c of ['ls', 'launchctl list', 'echo cron', 'git log'])
      assert.ok(!touchesScheduler(bash(c)), c)
    assert.ok(touchesScheduler({ id: 't', name: 'Write', input: { file_path: '/tmp/h/Library/LaunchAgents/com.x.plist' } }))
    assert.ok(!touchesScheduler({ id: 't', name: 'Write', input: { file_path: '/tmp/com.x.plist' } }))
    assert.ok(!touchesScheduler({ id: 't', name: 'Read', input: { file_path: '/tmp/h/Library/LaunchAgents/com.x.plist' } }))
  })

  test("Claude Code's own: its background service, and an entry that names a Scheduled job by its id (a word of its own)", () => {
    const [named, other, longer] = parseCrontab('*/5 * * * * /tmp/run a1b2c3d4\n0 1 * * * /tmp/x\n0 1 * * * /tmp/x a1b2c3d4ff\n')
    assert.deepEqual(claudeCodeOwn(named!, ['a1b2c3d4']), { job: 'a1b2c3d4' })
    assert.equal(claudeCodeOwn(other!, ['a1b2c3d4']), undefined)
    assert.equal(claudeCodeOwn(longer!, ['a1b2c3d4']), undefined, 'not inside a longer word')
    // A wakeup's or routine's own id (a tool use id, not 8 hex digits) is never matched.
    assert.equal(claudeCodeOwn(named!, ['toolu_1']), undefined)
    assert.deepEqual(claudeCodeOwn(agentEntry('/h/d.plist', '', { Label: DAEMON_LABEL }, new Map()), []), { daemon: true })
    assert.deepEqual(claudeCodeOwn(agentEntry('/h/job-a1b2c3d4.plist', '', { Label: 'com.x' }, new Map()), ['a1b2c3d4']), { job: 'a1b2c3d4' })
  })
})

/** A fake system: a crontab held in memory, launchctl's loaded labels; every command logged. */
function fakeSystem(cron: string | null, opts: { missing?: string[]; agents?: Map<string, number>; failWrite?: boolean; failList?: boolean } = {}) {
  const log: string[] = []
  const sys = { cron, agents: opts.agents ?? new Map<string, number>() }
  const run: Runner = async (cmd, args, input) => {
    log.push([cmd, ...args].join(' ') + (input != null ? ` <<${input}` : ''))
    const ok = (stdout = ''): Run => ({ code: 0, stdout, stderr: '' })
    if (opts.missing?.includes(cmd)) return { code: null, stdout: '', stderr: '', missing: true }
    if (cmd === 'crontab' && args[0] === '-l') return opts.failList ? { code: 1, stdout: '', stderr: 'crontab: permission denied\n' } : sys.cron == null ? { code: 1, stdout: '', stderr: 'no crontab for me\n' } : ok(sys.cron)
    if (cmd === 'crontab' && args[0] === '-') {
      if (opts.failWrite) return { code: 1, stdout: '', stderr: 'errors in crontab file, can\'t install.' }
      sys.cron = input ?? ''
      return ok()
    }
    if (cmd === 'launchctl' && args[0] === 'list') return ok(`PID\tStatus\tLabel\n${[...sys.agents].map(([l, s]) => `-\t${s}\t${l}`).join('\n')}\n`)
    if (cmd === 'launchctl' && args[0] === 'bootout') {
      sys.agents.delete(args[1]!.split('/').pop()!)
      return ok()
    }
    return { code: 1, stdout: '', stderr: 'unknown' }
  }
  return { log, sys, run }
}

const home = () => realHomeless(mkdtempSync(join(tmpdir(), 'clued-sys-')))
/** A temp HOME, never the real one. */
const realHomeless = (d: string) => (assert.ok(!d.startsWith(process.env.HOME + '/.') && d.includes('clued-sys-')), d)
const jobs = (run: Runner, h: string, onChange = () => {}, onMarks?: (m: SysMarks) => void) => new SystemJobs({ crontab: 'crontab', launchctl: 'launchctl', plutil: 'plutil', home: h, uid: 501, run, onChange, ...(onMarks ? { onMarks } : {}) })

describe('reading the scheduler', () => {
  test("what a call of Claude's added or changed is by Claude; what was there, or changed outside, isn't", async () => {
    const f = fakeSystem('0 1 * * * /tmp/old\n0 2 * * * /tmp/keep\n', { missing: ['launchctl'] })
    let changes = 0
    const s = jobs(f.run, home(), () => changes++)
    await s.refresh('look')
    assert.equal(s.cron.state, 'ok')
    assert.equal(s.launchd.state, 'missing')
    assert.equal(s.entries.length, 2)
    assert.equal(s.byClaude.size, 0)
    const v = s.version
    assert.ok(changes > 0)
    // Claude's call: one line changed, one added.
    assert.ok(s.onCall({ id: 'b1', name: 'Bash', input: { command: 'crontab /tmp/new.cron' } }))
    assert.ok(s.isTouched && s.isBusy)
    assert.ok(!s.onCall({ id: 'b2', name: 'Bash', input: { command: 'ls' } }))
    assert.equal(s.onResult('b2'), undefined)
    f.sys.cron = '0 1 * * * /tmp/old --new\n0 2 * * * /tmp/keep\n*/5 * * * * /tmp/added\n'
    await s.onResult('b1')
    assert.ok(!s.isBusy)
    assert.deepEqual(s.entries.filter(e => s.byClaude.has(e.key)).map(e => e.command), ['/tmp/old --new', '/tmp/added'])
    assert.ok(s.version > v)
    // Changed outside, seen by a look: not Claude's. A line of Claude's that goes is no longer marked.
    f.sys.cron = '0 2 * * * /tmp/keep\n0 4 * * * /tmp/mine\n'
    await s.refresh('look')
    assert.deepEqual([...s.byClaude], [])
    // Nothing changed: no new version, nothing to draw.
    const was = s.version
    await s.refresh('look')
    assert.equal(s.version, was)
    // launchctl isn't there: it isn't asked again.
    assert.equal(f.log.filter(l => l.startsWith('launchctl')).length, 1)
  })

  test("reads asked for while one runs come as one more; a call of Claude's is never lost to a look", async () => {
    const f = fakeSystem('0 1 * * * /tmp/a\n', { missing: ['launchctl'] })
    let open: () => void = () => {}
    let gate: Promise<void> | undefined
    const run: Runner = async (cmd, args, input) => {
      if (gate) await gate
      return f.run(cmd, args, input)
    }
    const s = jobs(run, home())
    await s.refresh('look')
    // A look under way (held at crontab -l) while Claude's call ends, and another look: one more read, as Claude's.
    gate = new Promise(r => (open = r))
    const a = s.refresh('look')
    await new Promise(r => setImmediate(r))
    s.onCall({ id: 'c', name: 'Bash', input: { command: 'crontab -' } })
    f.sys.cron = '0 1 * * * /tmp/a\n0 2 * * * /tmp/b\n'
    const c = s.onResult('c')!
    const b = s.refresh('look')
    gate = undefined
    open()
    await Promise.all([a, b, c])
    assert.equal(f.log.filter(l => l === 'crontab -l').length, 3)
    assert.deepEqual(s.entries.filter(e => s.byClaude.has(e.key)).map(e => e.command), ['/tmp/b'])
  })

  test("no crontab, crontab not installed, crontab -l failing: said in one line; Claude's first read isn't taken for its change", async () => {
    const none = jobs(fakeSystem(null, { missing: ['launchctl'] }).run, home())
    await none.refresh('look')
    assert.equal(none.cron.state, 'none')
    assert.equal(none.note, undefined)
    const missing = jobs(fakeSystem(null, { missing: ['crontab', 'launchctl'] }).run, home())
    await missing.refresh('look')
    assert.equal(missing.note, "crontab isn't installed here")
    const failing = jobs(fakeSystem('0 1 * * * /tmp/a\n', { missing: ['launchctl'], failList: true }).run, home())
    failing.onCall({ id: 'c', name: 'Bash', input: { command: 'crontab -l' } })
    await failing.onResult('c')
    assert.equal(failing.note, 'crontab -l: crontab: permission denied')
    assert.equal(failing.byClaude.size, 0)
  })

  test('launch agents from ~/Library/LaunchAgents and launchctl list; a binary plist through plutil', async () => {
    const h = home()
    const dir = join(h, 'Library', 'LaunchAgents')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'com.a.plist'), '<plist><dict><key>Label</key><string>com.a</string><key>Program</key><string>/tmp/a</string><key>StartInterval</key><integer>60</integer></dict></plist>')
    writeFileSync(join(dir, 'com.b.plist'), 'bplist00binary')
    writeFileSync(join(dir, 'notes.txt'), 'not a plist')
    const f = fakeSystem(null, { agents: new Map([['com.a', 0]]) })
    const run: Runner = async (cmd, args, input) => (cmd === 'plutil' ? (f.log.push([cmd, ...args].join(' ')), { code: 0, stdout: '<plist><dict><key>Label</key><string>com.b</string></dict></plist>', stderr: '' }) : f.run(cmd, args, input))
    const s = jobs(run, h)
    await s.refresh('look')
    assert.deepEqual(s.launchd.entries.map(e => [e.label, e.loaded, e.interval ?? null]), [['com.a', true, 60], ['com.b', false, null]])
    assert.ok(f.log.includes(`plutil -convert xml1 -o - ${join(dir, 'com.b.plist')}`))
    // Loaded by a call of Claude's: changed, so by Claude.
    s.onCall({ id: 'l', name: 'Bash', input: { command: 'launchctl load ~/Library/LaunchAgents/com.b.plist' } })
    f.sys.agents.set('com.b', 0)
    await s.onResult('l')
    assert.deepEqual([...s.byClaude], ['launchd:com.b.plist'])
  })
})

describe("a session's marks", () => {
  test("kept with the session: told as they change, taken back by the next clued on it, never another session's", async () => {
    const f = fakeSystem('0 1 * * * /tmp/yours\n', { missing: ['launchctl'] })
    const told: SysMarks[] = []
    const s = jobs(f.run, home(), () => {}, m => told.push(m))
    s.useSession(undefined)
    await s.refresh('look')
    assert.deepEqual(told, [])
    s.onCall({ id: 'c', name: 'Bash', input: { command: 'crontab -' } })
    assert.deepEqual(told, [{ byClaude: [], touched: true }])
    f.sys.cron = '0 1 * * * /tmp/yours\n*/5 * * * * /tmp/claudes\n'
    await s.onResult('c')
    const key = s.entries.find(e => e.command === '/tmp/claudes')!.key
    assert.deepEqual(told.at(-1), { byClaude: [key], touched: true })
    assert.deepEqual(s.marks, { byClaude: [key], touched: true })

    // The next clued on this session: its marks as kept, before and after it reads the crontab.
    const again = jobs(f.run, home())
    again.useSession(s.marks)
    assert.ok(again.isTouched)
    await again.refresh('look')
    assert.deepEqual([...again.byClaude], [key])
    // Another session: none of them is its own, and it hasn't touched the scheduler.
    again.useSession({})
    assert.equal(again.byClaude.size, 0)
    assert.equal(again.isTouched, false)
    // Marks alone (an older file without touched) are enough to show the tab.
    again.useSession({ byClaude: [key] })
    assert.ok(again.isTouched)
  })

  test('a mark goes with its entry, but not on a read that failed', async () => {
    const f = fakeSystem('*/5 * * * * /tmp/claudes\n', { missing: ['launchctl'] })
    const key = parseCrontab(f.sys.cron!)[0]!.key
    const told: SysMarks[] = []
    // crontab -l failing at the start: the mark stays (its line may well be there).
    const failing = jobs(fakeSystem(f.sys.cron, { missing: ['launchctl'], failList: true }).run, home(), () => {}, m => told.push(m))
    failing.useSession({ byClaude: [key, 'launchd:gone.plist'], touched: true })
    await failing.refresh('look')
    assert.equal(failing.cron.state, 'error')
    assert.deepEqual([...failing.byClaude], [key], 'launchctl is missing here: its marks go')
    // Read: still there, still marked; then removed outside: the mark goes, and that is told.
    const s = jobs(f.run, home(), () => {}, m => told.push(m))
    s.useSession({ byClaude: [key], touched: true })
    await s.refresh('look')
    assert.deepEqual([...s.byClaude], [key])
    f.sys.cron = ''
    await s.refresh('look')
    assert.equal(s.byClaude.size, 0)
    assert.deepEqual(told.at(-1), { byClaude: [], touched: true })
  })

  test("a read under way as the session changes marks nothing in the new one; the old session's calls are no longer waited on", async () => {
    const f = fakeSystem('0 1 * * * /tmp/a\n', { missing: ['launchctl'] })
    let open: () => void = () => {}
    let gate: Promise<void> | undefined
    const run: Runner = async (cmd, args, input) => {
      if (gate) await gate
      return f.run(cmd, args, input)
    }
    const s = jobs(run, home())
    s.useSession(undefined)
    await s.refresh('look')
    s.onCall({ id: 'c', name: 'Bash', input: { command: 'crontab -' } })
    f.sys.cron = '0 1 * * * /tmp/a\n0 2 * * * /tmp/b\n'
    gate = new Promise(r => (open = r))
    const read = s.onResult('c')!
    await new Promise(r => setImmediate(r))
    s.onCall({ id: 'd', name: 'Bash', input: { command: 'crontab -' } })
    s.useSession({})
    assert.ok(!s.isBusy)
    assert.equal(s.onResult('d'), undefined)
    gate = undefined
    open()
    await read
    assert.equal(s.entries.length, 2)
    assert.equal(s.byClaude.size, 0)
  })
})

describe('removing one entry', () => {
  test('a crontab line: the crontab written again without it (crontab -, never -r), the old one kept first', async () => {
    const h = home()
    const f = fakeSystem(CRONTAB, { missing: ['launchctl'] })
    const s = jobs(f.run, h)
    await s.refresh('look')
    const poll2 = s.entries.find(e => e.lineNo === 9)!
    const r = await s.remove(poll2.key)
    assert.equal(r.ok, true)
    assert.match(r.message, /^Removed it from your crontab\. The old crontab is in ~\/\.clued\/removed\/crontab-.*\.txt\.$/)
    assert.equal(f.sys.cron, withoutLine(CRONTAB, '*/15 * * * * /tmp/poll.sh', 1))
    const kept = readdirSync(join(h, '.clued', 'removed'))
    assert.equal(readFileSync(join(h, '.clued', 'removed', kept[0]!), 'utf8'), CRONTAB)
    assert.ok(f.log.every(l => l === 'crontab -l' || l.startsWith('crontab - <<') || l.startsWith('launchctl')), f.log.join('\n'))
    assert.ok(!f.log.some(l => /crontab -r/.test(l)))
    assert.equal(s.entries.length, 5)
  })

  test("nothing removed when the line is gone, the crontab can't be read, or crontab refuses the new one", async () => {
    const f = fakeSystem('0 1 * * * /tmp/a\n', { missing: ['launchctl'] })
    const s = jobs(f.run, home())
    await s.refresh('look')
    const key = s.entries[0]!.key
    assert.deepEqual(await s.remove('cron:0:nope'), { ok: false, message: 'That entry is no longer there: nothing removed.' })
    f.sys.cron = '# emptied outside\n'
    assert.deepEqual(await s.remove(key), { ok: false, message: 'That line is no longer in your crontab: nothing removed.' })
    assert.equal(f.sys.cron, '# emptied outside\n')
    const g = fakeSystem('0 1 * * * /tmp/a\n', { missing: ['launchctl'], failWrite: true })
    const t = jobs(g.run, home())
    await t.refresh('look')
    assert.match((await t.remove(t.entries[0]!.key)).message, /^crontab refused the new crontab: errors in crontab file/)
    assert.equal(g.sys.cron, '0 1 * * * /tmp/a\n')
  })

  test('a launch agent: booted out (gui/<uid>/<label>), its plist moved to the Trash, or to ~/.clued/removed; never deleted', async () => {
    const h = home()
    const dir = join(h, 'Library', 'LaunchAgents')
    mkdirSync(dir, { recursive: true })
    const plist = (label: string) => `<plist><dict><key>Label</key><string>${label}</string><key>Program</key><string>/tmp/x</string></dict></plist>`
    writeFileSync(join(dir, 'com.a.plist'), plist('com.a'))
    writeFileSync(join(dir, 'com.b.plist'), plist('com.b'))
    writeFileSync(join(dir, 'com.c.plist'), plist('bad label; rm -rf'))
    const f = fakeSystem(null, { agents: new Map([['com.a', 0]]) })
    const s = jobs(f.run, h)
    await s.refresh('look')
    // No Trash (Linux, a test's HOME): ~/.clued/removed.
    let r = await s.remove('launchd:com.a.plist')
    assert.deepEqual(r, { ok: true, message: 'Stopped com.a and moved its plist to ~/.clued/removed/com.a.plist.' })
    assert.ok(f.log.includes('launchctl bootout gui/501/com.a'))
    assert.ok(existsSync(join(h, '.clued', 'removed', 'com.a.plist')) && !existsSync(join(dir, 'com.a.plist')))
    // With a Trash, there; not loaded, so no bootout.
    mkdirSync(join(h, '.Trash'))
    writeFileSync(join(h, '.Trash', 'com.b.plist'), 'an older one')
    f.log.length = 0
    r = await s.remove('launchd:com.b.plist')
    assert.equal(r.ok, true)
    assert.ok(!f.log.some(l => l.includes('bootout')))
    assert.equal(readFileSync(join(h, '.Trash', 'com.b.plist'), 'utf8'), 'an older one')
    assert.equal(readdirSync(join(h, '.Trash')).length, 2)
    // A label that can't go to launchctl as it is: refused.
    assert.match((await s.remove('launchd:com.c.plist')).message, /^Its label isn't one clued can pass to launchctl safely/)
    assert.ok(existsSync(join(dir, 'com.c.plist')))
  })

  test('a launch agent whose plist changed since it was listed, or whose bootout fails: nothing removed', async () => {
    const h = home()
    const dir = join(h, 'Library', 'LaunchAgents')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'com.a.plist'), '<plist><dict><key>Label</key><string>com.a</string></dict></plist>')
    const f = fakeSystem(null, { agents: new Map([['com.a', 0]]) })
    const stuck: Runner = async (cmd, args, input) => (args[0] === 'bootout' ? { code: 5, stdout: '', stderr: 'Boot-out failed: 5: Input/output error' } : f.run(cmd, args, input))
    const s = jobs(stuck, h)
    await s.refresh('look')
    assert.match((await s.remove('launchd:com.a.plist')).message, /^launchctl bootout failed: Boot-out failed/)
    assert.ok(existsSync(join(dir, 'com.a.plist')))
    writeFileSync(join(dir, 'com.a.plist'), '<plist><dict><key>Label</key><string>com.a</string><key>Program</key><string>/tmp/other</string></dict></plist>')
    assert.match((await s.remove('launchd:com.a.plist')).message, /^Its plist changed since it was listed/)
  })
})

describe('running a command', () => {
  test('fixed argv, no shell; its stdin; a missing command; a failing one', async () => {
    const d = mkdtempSync(join(tmpdir(), 'clued-sys-'))
    const bin = join(d, 'echo-args')
    writeFileSync(bin, '#!/bin/sh\nprintf "%s|" "$@"; cat; [ "$1" = fail ] && { echo bad >&2; exit 3; }; exit 0\n')
    chmodSync(bin, 0o755)
    // An argument with shell syntax in it reaches the command as it is.
    assert.deepEqual(await runFile(bin, ['a b', '$(touch x)', ';ls'], 'in'), { code: 0, stdout: 'a b|$(touch x)|;ls|in', stderr: '' })
    assert.ok(!existsSync(join(process.cwd(), 'x')))
    const r = await runFile(bin, ['fail'])
    assert.equal(r.code, 3)
    assert.equal(r.stderr, 'bad\n')
    assert.deepEqual(await runFile(join(d, 'no-such-command'), ['-l']), { code: null, stdout: '', stderr: '', missing: true })
  })
})
