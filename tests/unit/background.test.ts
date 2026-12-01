import { test } from 'node:test'
import assert from 'node:assert/strict'
import { awayFor, byAccount, byId, chooseText, headText, memory, COLOURS, detachText, lsText, PLAIN, plan, shortIds, since, stopQuestion, tilde } from '../../app/background.ts'
import type { Row } from '../../app/background.ts'
import type { Entry } from '../../app/run-dir.ts'

const NOW = 1_800_000_000_000
const e = (hid: string, more: Partial<Row> = {}): Row => ({ hid, pid: 1, cwd: '/tmp/h/code/shop', sock: '', token: 't', v: 1, startedAt: NOW - 3_600_000, attached: false, ...more })

test('plan: clued in a folder takes its one session, asks between several, else starts one', () => {
  const a = e('aaaaaaaa', { sessionId: 's-a' })
  const b = e('bbbbbbbb', { sessionId: 's-b', cwd: '/tmp/h/code/web' })
  const c = e('cccccccc', { sessionId: 's-c' })
  const last = () => 's-b'
  assert.deepEqual(plan([], [], '/tmp/h/code/shop', last), { do: 'new', args: [] })
  assert.deepEqual(plan([], [a, b], '/tmp/h/code/shop', last), { do: 'attach', e: a })
  assert.deepEqual(plan([], [a, b, c], '/tmp/h/code/shop', last), { do: 'choose', list: [a, c], args: [] })
  // -c: the folder's last session, attached if it runs.
  assert.deepEqual(plan(['-c'], [a, b], '/tmp/h/code/web', last), { do: 'attach', e: b })
  assert.deepEqual(plan(['--continue', '--model', 'opus'], [a], '/tmp/h/code/web', last), { do: 'new', args: ['--continue', '--model', 'opus'] })
  // --resume <id>: that one if it runs; --resume alone: the app's picker, in a new one.
  assert.deepEqual(plan(['--resume', 's-c'], [a, c], '/tmp/x', last), { do: 'attach', e: c })
  assert.deepEqual(plan(['-r', 's-z'], [a], '/tmp/x', last), { do: 'new', args: ['-r', 's-z'] })
  assert.deepEqual(plan(['--resume'], [a], '/tmp/h/code/shop', last), { do: 'new', args: ['--resume'] })
  // Any other flag, and `new`: a new session.
  assert.deepEqual(plan(['--model', 'opus'], [a], '/tmp/h/code/shop', last), { do: 'new', args: ['--model', 'opus'] })
  assert.deepEqual(plan(['new', '--model', 'opus'], [a], '/tmp/h/code/shop', last), { do: 'new', args: ['--model', 'opus'] })
  assert.deepEqual(plan(['-n'], [a], '/tmp/h/code/shop', last), { do: 'new', args: [] })
  assert.deepEqual(plan(['ls', '--json'], [], '/', last), { do: 'ls', json: true })
  assert.deepEqual(plan(['ls'], [], '/', last), { do: 'ls', json: false })
  assert.deepEqual(plan(['stop', 'aaaa'], [], '/', last), { do: 'stop', id: 'aaaa' })
  assert.deepEqual(plan(['attach', 'aaaa'], [], '/', last), { do: 'attach-id', id: 'aaaa' })
  assert.equal(plan(['stop'], [], '/', last).do, 'error')
  assert.equal(plan(['attach'], [], '/', last).do, 'error')
})

test('byId: a holder id or its start, or a session id or its start (4 at least); several fitting say so', () => {
  const a = e('abcdefgh', { sessionId: '1234-5678' })
  const b = e('abcdxxxx', { sessionId: '1299-0000' })
  assert.equal(byId([a, b], 'abcdefgh'), a)
  assert.equal(byId([a, b], 'ABCDE'), a)
  assert.equal(byId([a, b], 'abcd'), 'many')
  assert.equal(byId([a, b], '1234-5678'), a)
  assert.equal(byId([a, b], '1299'), b)
  assert.equal(byId([a, b], '12'), undefined)
  assert.equal(byId([a, b], ' '), undefined)
  assert.equal(byId([a, b], 'zzzz'), undefined)
})

test('shortIds, since, tilde', () => {
  assert.deepEqual([...shortIds(['abcdefgh', 'abcdxyzw', 'qrstuvwx']).values()], ['abcde', 'abcdx', 'qrst'])
  assert.deepEqual([40e3, 6 * 60e3, 3 * 3600e3, 2 * 86_400e3, -5].map(since), ['40s', '6m', '3h', '2d', '0s'])
  assert.equal(tilde('/tmp/h/code', '/tmp/h'), '~/code')
  assert.equal(tilde('/tmp/h', '/tmp/h'), '~')
  assert.equal(tilde('/tmp/hx', '/tmp/h'), '/tmp/hx')
})

test('clued ls: counts, a row per session with its state, folder, title, cost and id, the question it waits on, how to come back', () => {
  const rows: Row[] = [
    e('a3f9aaaa', { state: 'waiting', stateSince: NOW - 6 * 60e3, cwd: '/tmp/h/code/website', title: 'Hero image on mobile', costUsd: 0.42, waitText: 'Should the new logo go in the footer too?' }),
    e('7c21bbbb', { state: 'working', stateSince: NOW - 31 * 60e3, title: 'Coupon expiry + tests', costUsd: 1.84, attached: true }),
    e('b8e2cccc', { state: 'done', unread: 3, stateSince: NOW - 22 * 60e3, cwd: '/tmp/h/other/shop', title: 'Fix broken links' }),
    e('44aadddd', { state: 'idle', stateSince: NOW - 2 * 3600e3, cwd: '/tmp/h/code/data' }),
    e('e5b0eeee', { ended: true, lastChangeAt: NOW - 3600e3, cwd: '/tmp/h/code/data', title: 'Backfill', sessionId: 'sid-1' }),
  ]
  const out = lsText(rows, NOW, 120, PLAIN, '/tmp/h')
  const L = out.split('\n')
  assert.equal(L[0], '4 sessions running · 1 waits on you · 1 open in a window')
  assert.match(L[2]!, /STATE\s+SINCE\s+FOLDER\s+TITLE\s+COST\s+MEMORY\s+ID/)
  assert.match(out, /✋ waiting on you\s+6m\s+website\s+Hero image on mobile\s+\$0\.42\s+a3f9\n\s+“Should the new logo go in the footer too\?”/)
  // Two folders named shop: each by its path.
  assert.match(out, /⏳ working\s+31m\s+~\/code\/shop\s+Coupon expiry \+ tests\s+\$1\.84\s+7c21  in a window/)
  assert.match(out, /✓\s+done · 3 unread\s+22m\s+~\/other\/shop\s+Fix broken links\s+b8e2\n/)
  assert.match(out, /○\s+idle\s+2h\s+data\s+\(nothing sent yet\)\s+44aa/)
  assert.match(out, /·\s+ended\s+1h\s+data\s+Backfill\s+e5b0\n\s+stopped without a word \(a restart\?\): clued --resume sid-1/)
  assert.match(out, /clued attach <id> opens one from anywhere\nclued stop <id> stops one\n$/)
  // Colours in a terminal; a long title cut to the width.
  assert.ok(lsText(rows, NOW, 120, COLOURS, '/tmp/h').includes('\x1b[33mwaiting on you'))
  const narrow = lsText([e('a3f9aaaa', { title: 'x'.repeat(200) })], NOW, 80, PLAIN, '/tmp/h')
  assert.ok(narrow.split('\n').every(l => [...l].length <= 80), narrow)
  assert.match(lsText([], NOW, 80, PLAIN), /^No clued sessions running in the background\./)
  assert.match(lsText([e('e5b0eeee', { ended: true })], NOW, 80, PLAIN), /^0 sessions running\n[^]*stopped without a word \(a restart\?\)\n/)
})

test('the shell after a window leaves its session running; clued stop asks only while Claude works or waits', () => {
  assert.equal(
    detachText({ busy: "Claude's turn and 1 running agent", hid: 'abcdefgh', many: false }, PLAIN),
    "clued: Claude keeps working in the background (Claude's turn and 1 running agent).\n       You get a notification when Claude asks you something.\n       Run clued here to come back · clued ls lists sessions · clued stop abcdefgh stops this one\n",
  )
  assert.match(detachText({ busy: '', hid: 'abcdefgh', many: true }, PLAIN), /^clued: This session keeps running in the background\.\n[^]*Run clued attach abcdefgh to come back/)
  const base: Entry = e('abcdefgh', { title: 'Backfill', sessionId: 'sid-1' })
  assert.equal(stopQuestion({ ...base, state: 'idle' }, PLAIN), '')
  assert.equal(stopQuestion({ ...base, state: 'done' }, PLAIN), '')
  assert.equal(stopQuestion({ ...base, state: 'working', busy: "Claude's turn" }, PLAIN), "Stop “Backfill” in shop? Claude is still working (Claude's turn).\nIts chat stays, and clued --resume sid-1 opens it again.  Stop it? [y/N] ")
  assert.match(stopQuestion({ ...base, state: 'waiting', title: undefined }, PLAIN), /^Stop “this session” in shop\? Claude is waiting on you\./)
})

test('awayFor: seconds, minutes, then hours and minutes', () => {
  assert.deepEqual([400, 40_000, 14 * 60_000 + 59_000, 60 * 60_000, 125 * 60_000].map(awayFor), ['1 s', '40 s', '14 min', '1 h', '2 h 5 min'])
})

test('clued ls: memory, an older clued, an ended one that stopped on an error', () => {
  assert.deepEqual([2 ** 19, 310 * 2 ** 20, 1.25 * 2 ** 30].map(memory), ['1 MB', '310 MB', '1.3 GB'])
  const rows: Row[] = [
    e('a3f9aaaa', { state: 'idle', stateSince: NOW - 60e3, title: 'Old one', rss: 412 * 2 ** 20, isOld: true }),
    e('e5b0eeee', { ended: true, lastChangeAt: NOW - 60e3, title: 'Broke', sessionId: 'sid-2', error: 'clued stopped on an error: a test crash', rss: 5 }),
  ]
  const out = lsText(rows, NOW, 120, PLAIN, '/tmp/h')
  assert.match(out, /COST\s+MEMORY\s+ID/)
  assert.match(out, /Old one\s+412 MB\s+a3f9  older clued: updates once idle/)
  assert.match(out, /·\s+ended .*Broke\s+e5b0\n\s+stopped on an error \(a test crash\): clued --resume sid-2\n/)
  const narrow = lsText([e('e5b0eeee', { ended: true, sessionId: 'sid-2', error: 'x'.repeat(300) })], NOW, 80, PLAIN, '/tmp/h')
  assert.ok(narrow.split('\n').every(l => [...l].length <= 80), narrow)
  assert.match(narrow, /stopped on an error: clued --resume sid-2/)
})

test('several accounts: clued ls heads each account\'s sessions (name · email · plan); the picker numbers them in that order', () => {
  const accounts = [{ name: 'personal', email: 'you@example.com', plan: 'Claude Max' }, { name: 'work', email: 'you@work.example', plan: 'Claude Team' }, { name: 'idle-one' }]
  const rows: Row[] = [
    e('7c21bbbb', { state: 'waiting', stateSince: NOW - 3 * 60e3, title: 'Coupon expiry', account: 'work', waitText: 'Before I commit?' }),
    e('a3f9aaaa', { state: 'waiting', stateSince: NOW - 6 * 60e3, title: 'Hero image' }),
    e('b8e2cccc', { state: 'done', unread: 3, stateSince: NOW - 22 * 60e3, title: 'Broken links' }),
    e('99aadddd', { state: 'idle', title: 'Stray', account: 'gone' }),
  ]
  const out = lsText(rows, NOW, 120, PLAIN, '/tmp/h', accounts)
  assert.match(out, /ID\npersonal · you@example\.com · Claude Max\n ✋ waiting on you\s+6m[^\n]*Hero image[^\n]*\n ✓  done · 3 unread[^\n]*\n\nwork · you@work\.example · Claude Team\n ✋ waiting on you\s+3m[^\n]*Coupon expiry[^\n]*\n\s+“Before I commit\?” *\n\ngone\n ○  idle[^\n]*Stray/)
  assert.ok(!out.includes('idle-one'), 'an account with no sessions is not listed')
  assert.match(out, /clued stop <id> stops one · clued --account <name> starts one as an account · clued accounts lists them\n$/)
  // One account: no heads, as before.
  assert.ok(!lsText(rows.slice(1, 3), NOW, 120, PLAIN, '/tmp/h', accounts.slice(0, 1)).includes('personal'))
  assert.deepEqual(byAccount(rows.slice(1, 3), []), [{ rows: rows.slice(1, 3) }])
  assert.equal(headText(accounts[1]!, PLAIN), 'work · you@work.example · Claude Team')

  const { text, order } = chooseText(rows.slice(0, 3) as Entry[], NOW, 120, PLAIN, accounts, '/tmp/h')
  assert.deepEqual(order.map(r => r.hid), ['a3f9aaaa', 'b8e2cccc', '7c21bbbb'])
  assert.match(text, /^3 sessions run in this folder\. Which one\?\n\n personal · you@example\.com · Claude Max\n 1 ✋ waiting on you[^\n]*\n 2 ✓  done[^\n]*\n\n work · you@work\.example · Claude Team\n 3 ✋ waiting on you[^\n]*\n\s+“Before I commit\?” *\n\n n   a new session here \(as personal; clued new --account <name> for another\)\n\n1–3 attaches/)
  // One account: numbered rows, no heads.
  const one = chooseText(rows.slice(1, 3) as Entry[], NOW, 120, PLAIN, [], '/tmp/h')
  assert.match(one.text, /Which one\?\n\n 1 ✋ waiting on you[^\n]*\n 2 ✓  done[^\n]*\n n   a new session here\n\n1–2 attaches/)
})
