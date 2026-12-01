// The all-sessions screen (app/sessions.ts) and the run folder's stopped sessions (run-dir.ts recent).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ago, counts, fit, folderName, groupsOf, itemsOf, newTabCommand, newView, otherRows, sessionsBanner, sessionsHint, sessionsLines, shows } from '../../app/sessions.ts'
import type { Acts, Item } from '../../app/sessions.ts'
import { forgetRecent, noteRecent, recentEntries } from '../../app/run-dir.ts'
import type { Entry } from '../../app/run-dir.ts'

const NOW = 1_800_000_000_000
const H = '/tmp/h'
const e = (hid: string, more: Partial<Entry> = {}): Entry => ({ hid, pid: 1, cwd: `${H}/code/shop`, sock: '', token: 't', v: 1, startedAt: NOW - 3_600_000, attached: false, ...more })
const text = (l: { text: string }[]) => l.map(s => s.text).join('').trimEnd()
const acts = (): Acts & { log: string[] } => {
  const log: string[] = []
  return { log, pick: k => log.push(`pick ${k}`), open: k => log.push(`open ${k}`), filter: f => log.push(`filter ${f}`), search: () => log.push('search'), back: () => log.push('back') }
}

const live = [
  e('aaaaaaaa', { sessionId: 's-a', title: 'Coupon expiry + tests', state: 'waiting', stateSince: NOW - 180_000, waitText: 'Error or drop the code?', costUsd: 1.84 }),
  e('bbbbbbbb', { sessionId: 's-b', cwd: `${H}/code/data-pipeline`, title: 'Backfill March events', state: 'working', stateSince: NOW - 31 * 60_000, doing: 'Bash · python backfill.py · 2 agents', account: 'work', attached: true }),
  e('cccccccc', { sessionId: 's-c', cwd: `${H}/code/website`, title: 'Fix broken links', state: 'done', stateSince: NOW - 22 * 60_000, unread: 3, lastReply: 'All 14 links are fixed.' }),
  e('dddddddd', { title: '', state: 'idle', stateSince: NOW - 2 * 3_600_000 }),
]
const recent = [
  e('eeeeeeee', { sessionId: 's-e', cwd: `${H}/code/mobile-app`, title: 'Release notes 3.2', lastChangeAt: NOW - 2 * 86_400_000, lastReply: 'In CHANGELOG.md.' }),
  e('ffffffff', { sessionId: 's-a', title: 'running again: not listed as stopped', lastChangeAt: NOW }),
  e('gggggggg', { sessionId: 's-e', title: 'an older copy', lastChangeAt: NOW - 3 * 86_400_000 }),
  e('hhhhhhhh', { title: 'no session' }),
]

test('itemsOf: the holders running (this one marked), then each stopped one not running again', () => {
  const items = itemsOf(live, recent, 'aaaaaaaa', 'personal')
  assert.deepEqual(items.map(i => [i.key, i.state, i.where, i.account]), [
    ['aaaaaaaa', 'waiting', 'this', 'personal'],
    ['bbbbbbbb', 'working', 'window', 'work'],
    ['cccccccc', 'done', 'none', 'personal'],
    ['dddddddd', 'idle', 'none', 'personal'],
    ['sid:s-e', 'stopped', 'stopped', 'personal'],
  ])
  assert.equal(items[4]!.title, 'Release notes 3.2')
  assert.equal(items[1]!.doing, 'Bash · python backfill.py · 2 agents')
})

test('shows and counts: the filters and the search', () => {
  const items = itemsOf(live, recent, 'x', 'personal')
  assert.deepEqual(counts(items), { all: 5, waiting: 1, working: 1, unread: 1, idle: 2 })
  assert.ok(shows(items[0]!, 'all', 'COUPON'))
  assert.ok(shows(items[0]!, 'all', 'drop the code'))
  assert.ok(shows(items[1]!, 'all', 'work'))
  assert.ok(!shows(items[2]!, 'all', 'coupon'))
  assert.ok(!shows(items[2]!, 'waiting'))
})

test('groupsOf: by state with one account, by account (each by state) with several', () => {
  const one = itemsOf(live.map(x => ({ ...x, account: undefined })) as Entry[], recent, 'x', 'personal')
  assert.deepEqual(groupsOf(one, [{ name: 'personal' }]).map(g => [g.title, g.items.length]), [['Waiting on you', 1], ['Working', 1], ['Done', 1], ['Idle and recent', 2]])
  const two = itemsOf(live, recent, 'x', 'personal')
  const g = groupsOf(two, [{ name: 'personal', email: 'you@example.com' }, { name: 'work' }, { name: 'empty' }])
  assert.deepEqual(g.map(x => [x.title, x.items.map(i => i.state)]), [['personal', ['waiting', 'done', 'idle', 'stopped']], ['work', ['working']]])
  assert.equal(g[0]!.head!.email, 'you@example.com')
})

test('ago and fit', () => {
  assert.deepEqual([ago(40_000), ago(6 * 60_000), ago(3 * 3_600_000), ago(2 * 86_400_000), ago(-5)], ['40s', '6m', '3h', '2d', '0s'])
  assert.equal(text(fit(20, [{ text: 'left' }], [{ text: 'right' }])), 'left           right')
  assert.equal(fit(8, [{ text: 'left' }]).map(s => s.text).join(''), 'left    ')
  assert.equal(text(fit(12, [{ text: 'a long left side' }], [{ text: 'r' }])), 'a long le… r')
  assert.ok(fit(10, [{ text: 'x' }], [], 237).every(s => s.style?.bg === 237))
  assert.equal(folderName(`${H}/code/shop/`, H), 'shop')
  assert.equal(folderName(H, H), '~')
})

test('sessionsLines: by state, the first that isn\'t this one picked; two lines each; a click picks, a second opens', () => {
  const items = itemsOf(live.map(x => ({ ...x, account: undefined })) as Entry[], recent, 'aaaaaaaa', 'personal')
  const v = newView()
  const a = acts()
  const { lines, keys, order } = sessionsLines(v, items, [{ name: 'personal' }], 100, NOW, a, H)
  const t = lines.map(text)
  assert.equal(v.at, 1, 'this window is skipped at first')
  assert.equal(order[v.at]!.key, 'bbbbbbbb')
  assert.match(t[1]!, /^Waiting on you +1$/)
  assert.match(t[2]!, /^ {2}✋ shop · Coupon expiry \+ tests +3m ago · \$1\.84$/)
  assert.match(t[3]!, /“Error or drop the code\?” +this window$/)
  assert.match(t.find(x => x.includes('Backfill'))!, /^▸ ⏳ data-pipeline · Backfill March events +working 31m$/)
  assert.match(t.find(x => x.includes('python'))!, /Bash · python backfill\.py · 2 agents +open in another tab$/)
  assert.match(t.find(x => x.includes('Fix broken'))!, /3 unread · 22m ago$/)
  assert.ok(t.some(x => /^ +→ All 14 links are fixed\.$/.test(x)))
  assert.match(t.find(x => x.includes('(nothing sent yet)'))!, /○  shop · \(nothing sent yet\) +2h ago$/)
  assert.match(t.find(x => x.includes('In CHANGELOG'))!, /not running$/)
  assert.ok(t.every(x => [...x].length <= 100))
  // Clicks: on a row not picked, it picks; on the picked one, it opens.
  const row = (k: string) => lines[keys.indexOf(k)]!
  row('cccccccc')[0]!.action!()
  row('bbbbbbbb')[0]!.action!()
  assert.deepEqual(a.log, ['pick cccccccc', 'open bbbbbbbb'])
  // Narrow: "in a tab".
  assert.ok(sessionsLines(newView(), items, [], 60, NOW, a, H).lines.map(text).some(x => x.endsWith('in a tab')))
})

test('sessionsLines: by account, with each one\'s head and counts', () => {
  const items = itemsOf(live, recent, 'aaaaaaaa', 'personal')
  const t = sessionsLines(newView(), items, [{ name: 'personal', email: 'you@example.com', plan: 'Claude Max' }, { name: 'work', email: 'w@work.example', plan: 'Claude Team' }], 100, NOW, acts(), H).lines.map(text)
  assert.match(t[1]!, /^personal {2}you@example\.com · Claude Max +✋1 4 sessions$/)
  assert.match(t[2]!, /^─+$/)
  assert.match(t[3]!, /✋ shop · Coupon expiry \+ tests +waiting 3m · \$1\.84$/)
  assert.match(t.find(x => x.startsWith('work'))!, /^work {2}w@work\.example · Claude Team +⏳1 1 session$/)
  // Narrow: the plan goes.
  assert.ok(!sessionsLines(newView(), items, [{ name: 'personal', email: 'you@example.com', plan: 'Claude Max' }, { name: 'work' }], 60, NOW, acts(), H).lines.map(text).join('\n').includes('Claude Max'))
})

test('sessionsLines: none, none for a filter, none for a search', () => {
  const one = (items: Item[], v = newView()) => sessionsLines(v, items, [], 80, NOW, acts(), H).lines.map(text).join('\n')
  assert.match(one([]), /No other sessions: clued in a folder starts one/)
  const items = itemsOf([live[3]!], [], 'x', 'personal')
  assert.match(one(items, { ...newView(), filter: 'waiting' }), /None here: a shows them all\./)
  assert.match(one(items, { ...newView(), query: 'zebra' }), /No session has “zebra”\./)
})

test('sessionsBanner: back, the facts (the last to go when narrow), search, the filters; clicks', () => {
  const items = itemsOf(live, recent, 'aaaaaaaa', 'personal')
  const a = acts()
  const v = newView()
  let [top, chips] = sessionsBanner(v, items, [{ name: 'personal' }, { name: 'work' }], 110, a)
  assert.match(text(top!), /^← back  Sessions   5 across 4 folders · 2 accounts · 4 running +⌕ search$/)
  assert.match(text(chips!), /^ all 5 {4}✋ waiting 1 {4}⏳ working 1 {4}✓ unread 1 {4}○ idle 2/)
  top!.find(s => s.text === '← back')!.action!()
  top!.find(s => s.text === '⌕ search')!.action!()
  chips!.find(s => s.text.includes('waiting'))!.action!()
  assert.deepEqual(a.log, ['back', 'search', 'filter waiting'])
  ;[top] = sessionsBanner(v, items, [{ name: 'personal' }], 50, a)
  assert.match(text(top!), /^← back  Sessions   5 across 4 folders +⌕ search$/)
  // Searching: what's typed, a cursor.
  ;[top] = sessionsBanner({ ...v, isSearching: true, query: 'shop' }, items, [], 80, a)
  assert.match(text(top!), /⌕ shop▏$/)
})

test('sessionsHint: the keys for the one picked; a stop asked; a search', () => {
  const items = itemsOf(live, recent, 'aaaaaaaa', 'personal')
  const t = (h: { text: string }[]) => h.map(x => x.text).join('')
  assert.equal(t(sessionsHint(newView(), items[1])), '↑↓ move · Enter open here · t new tab · w waiting only · x stop · Esc back')
  assert.equal(t(sessionsHint({ ...newView(), filter: 'waiting' }, items[0])), '↑↓ move · Enter back to it · t new tab · w all · Esc back')
  assert.ok(!t(sessionsHint(newView(), items[4])).includes('x stop'))
  assert.equal(t(sessionsHint(newView(), items[1], 70)), '↑↓ move · Enter open · t new tab · w waiting · x stop · Esc back')
  assert.equal(t(sessionsHint({ ...newView(), stopping: 'b' }, items[1])), 'y stops it · n keeps it')
  assert.equal(t(sessionsHint({ ...newView(), isSearching: true }, undefined)), 'type to search · Enter done · Esc clears')
})

test('otherRows: the others running for the panel, by account when several; none: no section', () => {
  const items = itemsOf(live, recent, 'aaaaaaaa', 'personal')
  const log: string[] = []
  const r = otherRows(items, [{ name: 'personal' }, { name: 'work' }], 34, 32, NOW, k => log.push(k), () => log.push('all'), H)!
  assert.match(text(r.header), /^Other sessions +⏳1$/)
  assert.deepEqual(r.rows.map(text).map(x => x.trimEnd()), [' personal', ' ✓  website · Fix broken … 3 new', ' ○  shop · (nothing sent yet)', ' work', ' ⏳ data-pipeline · Backfil… 31m'])
  r.rows[1]![0]!.action!()
  r.footer.find(s => s.text === 'all sessions')!.action!()
  assert.deepEqual(log, ['cccccccc', 'all'])
  const w = otherRows(itemsOf(live, [], 'x', 'personal'), [], 40, 38, NOW, () => {}, () => {}, H)!
  assert.match(text(w.header), /✋1 ⏳1$/)
  assert.ok(w.rows.map(text).some(x => x.includes('“Error or')))
  assert.equal(otherRows(itemsOf([live[0]!], recent, 'aaaaaaaa', 'p'), [], 30, 28, NOW, () => {}, () => {}, H), undefined)
})

test('newTabCommand: tmux, Windows Terminal from WSL, WezTerm, kitty, iTerm2, Terminal; else none', () => {
  const argv = ['/usr/bin/node', '/a b/attach.ts', 'attach', 'abcdefgh']
  assert.deepEqual(newTabCommand({ TMUX: '/tmp/t' }, argv, '/w'), { cmd: 'tmux', args: ['new-window', '-c', '/w', '--', ...argv] })
  assert.deepEqual(newTabCommand({ WT_SESSION: '1' }, argv, '/w', 'Ubuntu'), { cmd: 'wt.exe', args: ['-w', '0', 'nt', 'wsl.exe', '-d', 'Ubuntu', '--cd', '/w', '-e', ...argv] })
  assert.equal(newTabCommand({ WT_SESSION: '1' }, argv, '/w', 'bad name;'), undefined)
  assert.equal(newTabCommand({ TERM_PROGRAM: 'WezTerm' }, argv, '/w')!.cmd, 'wezterm')
  assert.deepEqual(newTabCommand({ KITTY_WINDOW_ID: '1' }, argv, '/w')!.args.slice(0, 4), ['@', 'launch', '--type=tab', '--cwd'])
  assert.match(newTabCommand({ TERM_PROGRAM: 'iTerm.app' }, argv, '/w')!.args[1]!, /iTerm2.*command "\/usr\/bin\/node '\/a b\/attach\.ts' attach abcdefgh"/)
  assert.match(newTabCommand({ TERM_PROGRAM: 'Apple_Terminal' }, argv, "/it's")!.args[1]!, /do script "cd '\/it'\\\\''s' && \/usr\/bin\/node/)
  assert.equal(newTabCommand({}, argv, '/w'), undefined)
})

test('run/recent: a stopped session kept by its id, newest first, 30 at most, two weeks; forgotten when it runs again', () => {
  const dir = mkdtempSync(join(tmpdir(), 'recent-'))
  assert.deepEqual(recentEntries(dir), [])
  noteRecent(dir, e('aaaaaaaa', { sessionId: 's1', token: 'secret', attached: true }), NOW - 1000)
  noteRecent(dir, e('bbbbbbbb', { sessionId: 's2' }), NOW)
  noteRecent(dir, e('cccccccc'), NOW)
  const got = recentEntries(dir, NOW)
  assert.deepEqual(got.map(x => x.sessionId), ['s2', 's1'])
  assert.equal(got[1]!.token, '')
  assert.equal(got[1]!.attached, false)
  writeFileSync(join(dir, 'recent', 'junk.json'), '{')
  writeFileSync(join(dir, 'recent', 'note.txt'), '')
  assert.equal(recentEntries(dir, NOW).length, 2)
  // Two weeks on: gone.
  assert.deepEqual(recentEntries(dir, NOW + 15 * 86_400_000), [])
  for (let i = 0; i < 35; i++) noteRecent(dir, e('dddddddd', { sessionId: `m${i}` }), NOW + i)
  assert.equal(recentEntries(dir, NOW + 40).length, 30)
  assert.equal(recentEntries(dir, NOW + 40)[0]!.sessionId, 'm34')
  forgetRecent(dir, 'm34')
  forgetRecent(dir, '../evil')
  assert.equal(recentEntries(dir, NOW + 40)[0]!.sessionId, 'm33')
  assert.ok(readdirSync(join(dir, 'recent')).length <= 33)
})
