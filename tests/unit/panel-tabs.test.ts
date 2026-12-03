// The panel's layout (app/panel.ts): what needs you now always shown (Waiting on you, with what the tabs
// promote into it; Unread; Agents, with each one's background commands under it; Not started; your
// recent messages), and what you look up in one tab row at the foot, a tab opening above it.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { keyOf } from '../../hooks/model.ts'
import type { MessageRef } from '../../app/inbox.ts'
import { freshTabs, panelLines, PANEL_NARROW, PANEL_WIDE, promotions, tabRow } from '../../app/panel.ts'
import type { Agent, PanelCtx, TabId, TabInfo } from '../../app/panel.ts'
import type { Reviewing } from '../../app/reviewing.ts'
import type { Shell } from '../../app/shells.ts'
import type { Turn } from '../../app/session.ts'
import { C, lineCells } from '../../app/text.ts'
import type { Line } from '../../app/text.ts'

const NOW = 1_700_000_000_000
const noop = () => {}
const plain = (l: Line) => l.map(s => s.text).join('')

const turn = (text: string): Turn => ({ key: keyOf(text), text, at: NOW, steps: [], live: '', pending: '', isDone: true, isOpen: false })

function ctx(extra: Partial<PanelCtx> = {}): PanelCtx {
  return {
    isResultsOnly: false, isWorking: false, isFolded: false, hscroll: 0, results: noop, fold: noop, side: noop,
    box: { unread: [], waiting: [], messages: [] }, openPart: noop, dismiss: noop, openMessage: noop, openWork: noop,
    picked: '', query: null, search: noop, isLegend: false, legend: noop, next: noop, readParts: noop, unreadParts: noop,
    readList: [], isReadTab: false, readTab: noop, work: 'folded', setWork: noop, agents: [], turnOf: () => undefined,
    openAgent: noop, agentView: '', jumpTo: noop, openRequest: noop, requestView: '', jobs: [], openJob: noop, jobView: '', scroll: {}, height: 60, ...extra,
  }
}

const pr = (over: Partial<Reviewing> = {}): Reviewing => ({ url: 'https://github.com/acme/shop/pull/193', repo: 'acme/shop', number: 193, title: 'Smart queue', state: 'OPEN', checks: 'pass', comments: 2, seen: 2, openedAt: NOW, checkedAt: NOW, ...over })
const session = (over: Partial<{ key: string; cwd: string; state: string; at: number; waitText: string; where: string }> = {}) => ({ key: 'h1', cwd: '/srv/work', state: 'waiting', at: NOW - 60_000, waitText: 'Which region…', where: 'here', ...over })
const sh = (over: Partial<Shell>): Shell => ({ id: 's', command: 'npm test', description: '', state: 'running', startedAt: Date.now() - 40_000, for: [], ...over })
const agent = (over: Partial<Agent>): Agent => ({ id: 'a1', name: 'Implement it', type: 'general-purpose', isBackground: true, for: [], startedAt: Date.now() - 240_000, state: 'running', steps: 1, last: 'Edit', prompt: '', log: [], tasks: [], person: 'Sami', ...over })

/** Everything at once, as in the mockup: a question, a failing PR and a session waiting, an unread reply, agents with commands, a request not started, messages, and every tab. */
function full(extra: Partial<PanelCtx> = {}): PanelCtx {
  const msg = (text: string, over: Partial<MessageRef> = {}): MessageRef => ({ turn: turn(text), state: 'done', updatedAt: NOW, event: 'sent', ...over })
  const owed = msg('Clickable links in chat', { state: 'progress' })
  return ctx({
    box: {
      unread: [{ id: 'u1', preview: 'Fixed the login redirect', turn: turn('x') } as never],
      waiting: [{ id: 'w1', question: 'Which database for staging?', turn: turn('y') } as never],
      messages: [owed, msg('show me a screenshot')],
    },
    promoted: [{ key: 'fail:pr', mark: '✗', fg: C.red, text: 'PR #193: test (macos) failed', open: noop }, { key: 'session:h1', mark: '✋', fg: C.yellow, text: 'work · “Which region…”', open: noop }],
    agents: [agent({}), agent({ id: 'a2', person: 'Ivy' })],
    main: { for: ['k'], last: 'thinking' },
    shells: [{ shell: sh({ id: 'c1', description: 'Watch CI #193', by: 'a1' }) }, { shell: sh({ id: 'c2', description: 'npm test (shard 2)', by: 'a2' }) }, { shell: sh({ id: 'c3', description: 'dev server' }) }],
    saved: [{ anchor: 'me:x', who: 'me', text: 'the deploy checklist', at: NOW }, { anchor: 'part:y', who: 'claude', text: 'Railway pricing notes', at: NOW }],
    artifacts: { list: { items: { artifacts: [], images: [{ id: 'v', kind: 'chart', title: 'Cost per session chart', at: NOW, turn: 't', detail: 'chart' }], links: [], files: [] }, removed: { artifacts: 0, images: 0, links: 0, files: 0 } }, setSub: noop, isFocused: false, pick: noop, open: noop, inChat: noop, remove: noop, undo: noop, restore: noop },
    reviews: { list: [pr({ checks: 'fail', failed: 'test (macos)' }), pr({ url: 'u192', number: 192, state: 'MERGED' })], here: new Set(['acme/shop']), open: noop, done: noop },
    jobs: [{ job: { id: 'j', toolId: 'j', kind: 'cron', cron: '0 15 * * *', recurring: true, prompt: 'check deploy', createdAt: NOW, for: [], state: 'scheduled', runs: [] } }],
    others: (w, rw) => ({ header: [{ text: 'Other sessions'.padEnd(w) }], rows: [[{ text: ' ✋ work · "Which region…"'.padEnd(rw) }], [{ text: ' ○ site · idle'.padEnd(rw) }]], footer: [{ text: '    all sessions' }], count: 2 }),
    ...extra,
  })
}

describe('always shown, in this order', () => {
  test('Waiting on you, Unread, Agents (commands under their owners), Not started, your recent messages; the tab row last; no Background section', () => {
    const r = panelLines(full(), PANEL_WIDE)
    const t = r.lines.map(plain)
    const heads = ['Waiting on you', 'Unread', 'Agents', 'Not started', 'Your recent messages'].map(h => t.findIndex(l => l.startsWith(h)))
    assert.ok(heads.every(i => i > 0), t.join('\n'))
    assert.deepEqual([...heads].sort((a, b) => a - b), heads)
    assert.ok(!t.some(l => /^(Background|★ Saved|PRs|Scheduled|Other sessions|Artifacts)/.test(l)), t.join('\n'))
    assert.equal(r.foot, 1)
    assert.equal(t.at(-1), '★2 · Art 1 · PRs 2 · ⏰1 · Sess 2'.padEnd(PANEL_WIDE - 1))
    assert.deepEqual(r.tabs, ['saved', 'artifacts', 'prs', 'scheduled', 'sessions'])
    assert.ok(r.lines.every(l => lineCells(l) <= PANEL_WIDE))
  })

  test('Waiting on you: Claude\'s questions, then what the tabs promote, one count; ✕ drops one, dismiss all drops every one, a click goes where its tab would', () => {
    const log: string[] = []
    const p = full({
      dismiss: ids => log.push(`dismiss ${ids}`), drop: keys => log.push(`drop ${keys}`),
      promoted: [{ key: 'fail:pr', mark: '✗', fg: C.red, text: 'PR #193: test (macos) failed', open: () => log.push('open pr') }, { key: 'session:h1', mark: '✋', fg: C.yellow, text: 'work · “Which region…”', open: () => log.push('open session') }],
    })
    const L = panelLines(p, 40).lines
    const t = L.map(plain)
    const h = t.findIndex(l => l.startsWith('Waiting on you'))
    assert.match(t[h]!, /^Waiting on you +3$/)
    assert.match(t[h + 1]!, /^ {2}✕ ✋ Which database for staging\?/)
    assert.match(t[h + 2]!, /^ {2}✕ ✗ PR #193: test \(macos\) failed/)
    assert.match(t[h + 3]!, /^ {2}✕ ✋ work · “Which region…”/)
    L[h + 2]!.find(s => s.text === ' ✕')!.action!()
    L[h + 2]!.find(s => s.text.includes('PR #193'))!.action!()
    L[h + 3]!.find(s => s.text.includes('✋'))!.action!()
    L.find(l => plain(l).includes('dismiss all'))!.find(s => s.action)!.action!()
    assert.deepEqual(log, ['drop fail:pr', 'open pr', 'open session', 'dismiss w1', 'drop fail:pr,session:h1'])
    // Only a promoted one: the section still shows, counted.
    const only = panelLines(ctx({ promoted: [p.promoted![0]!] }), 40).lines.map(plain)
    assert.ok(only.some(l => /^Waiting on you +1$/.test(l)))
    assert.ok(!only.some(l => l.includes('dismiss all')))
    // Folded: ✋ counts both kinds; with no question, a click opens the first promoted one.
    const folded = panelLines(ctx({ isFolded: true, promoted: p.promoted! }), 8).lines
    const row = folded.find(l => l.some(s => s.text === '✋'))!
    assert.match(plain(row), /✋ +2/)
    row[0]!.action!()
    assert.equal(log.at(-1), 'open pr')
  })

  test("Agents: each background command under whoever started it (└), Claude's and those of an agent not listed under Claude; their marks, times and clicks", () => {
    const opened: string[] = []
    const p = full({ openShell: id => opened.push(id), shells: [...full().shells!, { shell: sh({ id: 'c4', description: 'old watch', by: 'gone', state: 'done', endedAt: Date.now() - 5000 }) }] })
    const L = panelLines(p, 50).lines
    const t = L.map(plain)
    const at = (s: string) => t.findIndex(l => l.includes(s))
    assert.ok(at('Claude (lead)') < at('dev server') && at('dev server') < at('old watch') && at('old watch') < at('Sami') && at('Sami') < at('Watch CI #193') && at('Watch CI #193') < at('Ivy') && at('Ivy') < at('npm test (shard 2)'), t.join('\n'))
    assert.match(t[at('Watch CI #193')]!, /^ {3}└ ◐ Watch CI #193 +40s$/)
    assert.match(t[at('old watch')]!, /^ {3}└ ✓ old watch +done 5s ago$/)
    L[at('npm test (shard 2)')]!.find(s => s.text.includes('npm test'))!.action!()
    L[at('npm test (shard 2)')]!.find(s => s.text.includes('└'))!.action!()
    assert.deepEqual(opened, ['c2', 'c2'])
  })
})

describe('the tab row', () => {
  const tabs: TabInfo[] = [{ id: 'saved', count: 2 }, { id: 'artifacts', count: 4, isNew: true }, { id: 'prs', count: 2 }, { id: 'scheduled', count: 1 }, { id: 'sessions', count: 2 }]
  const at = (w: number, open: TabId | '' = '', list = tabs) => plain(tabRow(list, open, w, noop))

  test('one line at every width: the words go short, then the spaces, then only marks; • on a tab with something new', () => {
    assert.equal(at(80).trimEnd(), '★ 2 · Artifacts 4• · PRs 2 · ⏰ 1 · Sessions 2')
    assert.equal(at(44).trimEnd(), '★ 2 · Art 4• · PRs 2 · ⏰ 1 · Sess 2')
    assert.equal(at(PANEL_WIDE).trimEnd(), '★2 · Art 4• · PRs 2 · ⏰1 · Sess 2')
    assert.equal(at(PANEL_NARROW).trimEnd(), '★2 Art 4• PRs 2 ⏰1 Sess 2')
    assert.equal(at(24).trimEnd(), '★2 ◇4• ⇄2 ⏰1 ◎2')
    for (const w of [80, 44, PANEL_WIDE, PANEL_NARROW, 24]) assert.equal(lineCells(tabRow(tabs, 'prs', w, noop)), w)
    // Fewer tabs: the whole words fit.
    assert.equal(at(PANEL_WIDE, '', [tabs[1]!, tabs[3]!]).trimEnd(), 'Artifacts 4• · ⏰ 1')
    // The • is yellow; the open tab is highlighted and has none (it is seen).
    const line = tabRow(tabs, '', 80, noop)
    assert.equal(line.find(s => s.text === '•')!.style?.fg, C.yellow)
    const open = tabRow(tabs, 'artifacts', 80, noop)
    assert.ok(!open.some(s => s.text === '•'))
    assert.deepEqual(open.find(s => s.text === ' Artifacts 4 ')!.style, { bg: C.cyan, fg: 16, bold: true })
  })

  test('too narrow even for marks: the tabs before the open one go first (‹), the open one stays in view', () => {
    const many: TabInfo[] = tabs.map(t => ({ ...t, count: 1234 }))
    const t = at(20, 'sessions', many)
    assert.match(t, /^‹ ⏰1234 {2}◎1234 +$/)
    assert.equal(lineCells(tabRow(many, 'sessions', 20, noop)), 20)
    // Nothing open: cut at the end, one line still.
    assert.equal(lineCells(tabRow(many, '', 20, noop)), 20)
  })

  test('a click on a tab opens it, on the open one folds it; ✕ close folds it; another one switches', () => {
    const log: string[] = []
    const p = (tab: TabId | '') => full({ tab, openTab: id => log.push(id || 'none') })
    const shut = panelLines(p(''), 50).lines
    shut.at(-1)!.find(s => s.text.startsWith('Art'))!.action!()
    const open = panelLines(p('artifacts'), 50).lines
    open.at(-1)!.find(s => s.text.includes('Artifacts'))!.action!()
    open.at(-1)!.find(s => s.text.startsWith('PRs'))!.action!()
    open.find(l => plain(l).startsWith('Artifacts'))!.find(s => s.text === '✕ close')!.action!()
    assert.deepEqual(log, ['artifacts', 'none', 'prs', 'none'])
  })

  test('the open tab sits over the row, its title and ✕ close; at most half the panel, its box scrolls; the sections above give it room', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ anchor: `me:${i}`, who: 'me' as const, text: `saved message ${i}`, at: NOW }))
    for (const height of [40, 60]) {
      const r = panelLines(full({ tab: 'saved', saved: many, height }), PANEL_WIDE)
      const t = r.lines.map(plain)
      const foot = t.slice(-r.foot)
      assert.match(foot[0]!, /^─+$/)
      assert.match(foot[1]!, /^★ Saved +✕ close$/)
      assert.match(foot.at(-1)!, /^ ★30 /)
      // The tab: header, box, rule, row: no more than about half the panel's room.
      assert.ok(r.foot <= Math.floor((height - r.head - 1) / 2) + 1, `${height}: ${r.foot}`)
      assert.equal(r.lists!.saved!.total, 30)
      assert.ok(r.lists!.saved!.max >= 2)
      // The rest fits above it: the panel never needs to scroll.
      assert.ok(r.lines.length <= height, `${height}: ${r.lines.length}`)
    }
    // A tab open with nothing in it any more: folded (the tab isn't in the row either).
    const gone = panelLines(full({ tab: 'saved', saved: [] }), PANEL_WIDE)
    assert.ok(!gone.lines.map(plain).some(l => l.includes('Saved')))
    assert.equal(gone.foot, 1)
    // No tab with anything: no row.
    assert.equal(panelLines(ctx(), PANEL_WIDE).foot, 0)
  })

  test('each tab opens its own content: Saved, Artifacts, PRs, Scheduled, Other sessions', () => {
    const seen: Record<string, RegExp> = { saved: /the deploy checklist/, artifacts: /Cost per session chart/, prs: /#193 Smart queue/, scheduled: /check deploy/, sessions: /site · idle/ }
    for (const [tab, what] of Object.entries(seen)) {
      const t = panelLines(full({ tab: tab as TabId }), 50).lines.map(plain)
      assert.ok(t.some(l => what.test(l)), `${tab}:\n${t.join('\n')}`)
      for (const [other, no] of Object.entries(seen)) if (other !== tab) assert.ok(!t.some(l => no.test(l)), `${tab} shows ${other}`)
    }
    // Other sessions: its title, ✕ close beside it, its footer under it.
    const s = panelLines(full({ tab: 'sessions' }), 50).lines.map(plain)
    assert.ok(s.some(l => /^Other sessions +✕ close$/.test(l)))
    assert.ok(s.some(l => l.includes('all sessions')))
  })
})

describe('what the tabs promote into Waiting on you', () => {
  const folder = (cwd: string) => cwd.split('/').pop()!
  test('a PR whose check fails, one with comments you haven\'t seen, another session waiting on you; not merged ones, not this session, not what you dropped', () => {
    const prs = [
      pr({ checks: 'fail', failed: 'test (macos)' }),
      pr({ url: 'u2', number: 194, comments: 3, seen: 2, lastBy: 'bob' }),
      pr({ url: 'u3', number: 195, comments: 5, seen: 2 }),
      pr({ url: 'u4', number: 196, checks: 'fail', state: 'MERGED', comments: 9, seen: 0 }),
      pr({ url: 'u5', number: 197, checks: 'fail' }),
    ]
    const sessions = [session(), session({ key: 'h2', state: 'working' }), session({ key: 'h3', where: 'this' }), session({ key: 'h4', cwd: '/x/site', waitText: '' })]
    const all = promotions(prs, sessions, new Set(), folder)
    assert.deepEqual(all.map(x => `${x.mark} ${x.text}`), [
      '✗ PR #193: test (macos) failed',
      '💬 PR #194: new comment from bob',
      '💬 PR #195: 3 new comments',
      '✗ PR #197: a check failed',
      '✋ work · “Which region…”',
      '✋ site · waiting on you',
    ])
    assert.deepEqual(all.map(x => x.url ?? x.session), [prs[0]!.url, 'u2', 'u3', 'u5', 'h1', 'h4'])
    // Dropped: gone from here; the next failure, comment or question shows again.
    const dropped = new Set([all[0]!.key, all[1]!.key, all[4]!.key])
    const after = promotions(prs, sessions, dropped, folder)
    assert.deepEqual(after.map(x => x.text), ['PR #195: 3 new comments', 'PR #197: a check failed', 'site · waiting on you'])
    const again = promotions([pr({ checks: 'fail', failed: 'lint' }), pr({ url: 'u2', number: 194, comments: 4, seen: 2, lastBy: 'cat' })], [session({ at: NOW })], dropped, folder)
    assert.deepEqual(again.map(x => x.text), ['PR #193: lint failed', 'PR #194: 2 new comments from cat', 'work · “Which region…”'])
  })
})

describe('the • on a tab: new since you last had it open', () => {
  test('changed since last seen: •; the open tab is seen as it is; never seen: new, unless quiet (seen as it is the first time)', () => {
    let seen: Partial<Record<TabId, string>> = {}
    let r = freshTabs({ artifacts: 'a', prs: 'p1', sessions: 's1', scheduled: '' }, seen, '', ['prs', 'sessions'])
    assert.deepEqual([...r.fresh], ['artifacts'])
    assert.equal(r.changed, true)
    seen = r.seen
    assert.deepEqual(seen, { prs: 'p1', sessions: 's1' })
    // Opened: seen; nothing changes after.
    r = freshTabs({ artifacts: 'a', prs: 'p1', sessions: 's1' }, seen, 'artifacts', ['prs', 'sessions'])
    assert.deepEqual([...r.fresh], [])
    seen = r.seen
    assert.equal(freshTabs({ artifacts: 'a', prs: 'p1', sessions: 's1' }, seen, '', ['prs', 'sessions']).changed, false)
    // A PR changed, a session changed state, a new artifact, a job ran: each its •, till opened.
    r = freshTabs({ artifacts: 'a|b', prs: 'p2', sessions: 's2', scheduled: 'j:1' }, seen, 'prs', ['prs', 'sessions'])
    assert.deepEqual([...r.fresh].sort(), ['artifacts', 'scheduled', 'sessions'])
    assert.equal(r.seen.prs, 'p2')
    // A tab with nothing (no sig) is never fresh.
    assert.deepEqual([...freshTabs({}, {}, '').fresh], [])
  })

  test('the panel puts the • after the tab\'s count', () => {
    const t = panelLines(full({ freshTabs: new Set(['scheduled', 'sessions']) }), 60).lines.map(plain)
    assert.equal(t.at(-1)!.trimEnd(), '★ 2 · Artifacts 1 · PRs 2 · ⏰ 1• · Sessions 2•')
  })
})
