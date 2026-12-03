import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { keyOf } from '../../hooks/model.ts'
import type { MessageRef } from '../../app/inbox.ts'
import { agentOrder, grownRows, GROW_LINES, isGrownRow, isPickedRow, lazyList, panelLines, PANEL_NARROW, PANEL_WIDE, rowKeyOf, workersOf } from '../../app/panel.ts'
import type { Agent, PanelCtx } from '../../app/panel.ts'
import type { Turn } from '../../app/session.ts'
import { C, lineCells } from '../../app/text.ts'
import type { Job } from '../../app/scheduled.ts'
import { agentEntry, parseCrontab } from '../../app/system-jobs.ts'

const NOW = 1_700_000_000_000
const noop = () => {}

function turn(text: string): Turn {
  return { key: keyOf(text), text, at: NOW, steps: [], live: '', pending: '', isDone: true, isOpen: false }
}

function ctx(messages: MessageRef[], extra: Partial<PanelCtx> = {}): PanelCtx {
  return {
    isResultsOnly: false, isWorking: false, isFolded: false, hscroll: 0, results: noop, fold: noop, side: noop,
    box: { unread: [], waiting: [], messages }, openPart: noop, dismiss: noop, openMessage: noop, openWork: noop,
    picked: '', query: null, search: noop, isLegend: false, legend: noop, next: noop, readParts: noop, unreadParts: noop,
    readList: [], isReadTab: false, readTab: noop, work: 'folded', setWork: noop, agents: [], turnOf: () => undefined,
    openAgent: noop, agentView: '', jumpTo: noop, openRequest: noop, requestView: '', jobs: [], openJob: noop, jobView: '', scroll: {}, height: 60, ...extra,
  }
}

const text = (p: PanelCtx, width = 40) => panelLines(p, width).lines.map(l => l.map(s => s.text).join(''))
const rowWith = (p: PanelCtx, what: string) => panelLines(p, 40).lines.find(l => l.map(s => s.text).join('').includes(what))!

describe('your recent messages', () => {
  const ref = (text: string, extra: Partial<MessageRef>): MessageRef => ({ turn: turn(text), state: 'progress', updatedAt: NOW, event: 'sent', ...extra })

  test('a message something works on now: the spinner and "in progress"', () => {
    const p = ctx([ref('on it now', { active: true })], { spin: '⠙' })
    assert.match(text(p).find(l => l.includes('on it now'))!, /⠙ on it now +in progress/)
    assert.equal(rowWith(p, 'in progress').find(s => s.text === 'in progress')!.style?.fg, C.cyan)
    // With no spinner frame given, its usual mark.
    assert.match(text(ctx([ref('on it now', { active: true })])).find(l => l.includes('on it now'))!, /▶ on it now +in progress/)
  })

  test('who is on a message in progress: Claude, an agent (its task when it has several), "+1" for more; short when narrow', () => {
    const mine = ref('fix the build', { active: true, homeId: 'T1' })
    const follow = ref('also the tests', { active: true, homeId: 'T1' })
    const other = ref('write docs', { active: true, homeId: 'T2' })
    const task = (n: number, state: 'running' | 'done', keys: string[]) => ({ toolId: `t${n}`, title: `task ${n}`, text: '', at: NOW, for: keys, state })
    const maya: Agent = {
      id: 'a1', name: 'Fix it', type: 'fork', isBackground: true, for: [mine.turn.key], startedAt: NOW, state: 'running', steps: 1, last: '', prompt: '', log: [], person: 'Maya',
      // Its second task is for a follow-up merged into T1: it is on T1's messages.
      tasks: [task(1, 'done', [other.turn.key]), task(2, 'running', [follow.turn.key])] as Agent['tasks'],
    }
    const all = [mine, follow, other]
    assert.deepEqual(workersOf(mine, undefined, [maya], all), ['Maya · task 2'])
    assert.deepEqual(workersOf(other, { for: [other.turn.key] }, [maya], all), ['Claude'])
    assert.deepEqual(workersOf(mine, { for: [follow.turn.key] }, [maya], all), ['Claude', 'Maya · task 2'])
    const p = ctx(all, { spin: '⠙', agents: [maya], main: { for: [follow.turn.key], last: '' } })
    assert.match(text(p, 50).find(l => l.includes('fix the build'))!, /⠙ fix the build +Claude \+1$/)
    assert.match(text({ ...p, main: undefined }, 50).find(l => l.includes('fix the build'))!, /⠙ fix the build +Maya · task 2$/)
    // Narrow: just the name, then nothing, before the message gets too short to read.
    assert.match(text({ ...p, main: undefined }, 26).find(l => l.includes('fix the'))!, /⠙ fix the bu.* Maya$/)
    assert.ok(!text({ ...p, main: undefined }, 18).some(l => l.includes('Maya') && l.includes('fix')))
    // Nobody known (from history): "in progress".
    assert.match(text(ctx([ref('on it', { active: true })]), 40).find(l => l.includes('on it'))!, /on it +in progress$/)
  })

  test('the legend says the name on a row in progress is who is on it', () => {
    assert.ok(text(ctx([ref('a', {})], { isLegend: true }), 60).some(l => /Maya · task 2 +who is on it \(Claude, an agent, bg\)/.test(l)))
  })

  test('a long tool note never pushes "Claude (lead)" out of a narrow panel, and an MCP tool reads as server: name', () => {
    const pulse = { kind: 'tool' as const, tool: 'mcp__trino__run_sql', since: Date.now() - 44_000 }
    const wide = text(ctx([], { main: { for: ['k1'], last: '', pulse } }), 80)
    assert.ok(wide.some(l => /✻ Claude \(lead\) · on 1 message +running trino: run_sql 4\ds$/.test(l)), wide.join('\n'))
    const narrow = text(ctx([], { main: { for: ['k1'], last: '', pulse } }), 56)
    assert.ok(narrow.some(l => /✻ Claude \(lead\) · on 1 message +trino: run_sql 4\ds$/.test(l)), narrow.join('\n'))
    const tiny = text(ctx([], { main: { for: ['k1'], last: '', pulse } }), 42)
    assert.ok(tiny.some(l => /✻ Claude \(lead\) · on 1 message +4\ds$/.test(l)), tiny.join('\n'))
  })

  test('Claude (lead) says how many of your messages its turn is on', () => {
    const lines = text(ctx([], { main: { for: ['k1', 'k2'], last: 'thinking' } }), 60)
    assert.ok(lines.some(l => /✻ Claude \(lead\) · on 2 messages +working/.test(l)))
    assert.ok(text(ctx([], { main: { for: ['k1'], last: '' } }), 60).some(l => l.includes('· on 1 message ')))
  })

  test('a message Claude still owes with nothing running on it: "waiting", not ⚠ no update', () => {
    const lines = text(ctx([ref('owed', { stale: true })]))
    const row = lines.find(l => l.includes('▶ owed'))!
    // Nothing is on it: it is under Not started too.
    assert.ok(lines.some(l => l.includes('▷ owed')))
    assert.match(row, /▶ owed +waiting/)
    assert.ok(!lines.some(l => l.includes('no update') || l.includes('⚠')))
  })

  test('under the newest answered messages, the gist of the answer, room allowing', () => {
    let opened = ''
    const ms = Array.from({ length: 10 }, (_, i) => ref(`What is value ${i}?`, { state: 'done', replyId: `r${i}`, replyText: `Value ${i} is ${100 + i}. More words follow here.` }))
    const p = ctx(ms, { openPart: id => (opened = id) })
    const lines = text(p)
    // The restated question goes: just the answer, under its message.
    const at = lines.findIndex(l => l.includes('What is value 0?'))
    assert.match(lines[at + 1]!, /→ 100\.\s*$/)
    // One under each of them; a click opens the reply.
    assert.equal(lines.filter(l => l.includes('→ ')).length, 10)
    panelLines(p, 40).lines.find(l => l.map(s => s.text).join('').includes('→ 100.'))!.find(s => s.action)!.action!()
    assert.equal(opened, 'r0')
    // A reply that asked, answered since: the reply that finished it, and a click opens that one.
    const settled = ctx([ref('Add needs_reorder.', { state: 'done', replyId: 'ask', replyText: 'Which threshold should it use?', settledBy: { id: 'did', text: 'Added it with a threshold of 8.' } })], { openPart: id => (opened = id) })
    assert.ok(text(settled).some(l => /→ Added it with a threshold of 8\./.test(l)))
    assert.ok(!text(settled).some(l => l.includes('Which threshold')))
    panelLines(settled, 40).lines.find(l => l.map(s => s.text).join('').includes('→ Added it'))!.find(s => s.action)!.action!()
    assert.equal(opened, 'did')
    // A lost reply, or no reply, has none.
    assert.ok(!text(ctx([ref('gone', { state: 'lost', replyId: 'x', replyText: 'Lost words.' }), ref('fresh', { state: 'claude' })])).some(l => l.includes('→')))
    // A short panel: your messages first, the answers only in the rows left over (none here).
    const short = text(ctx(ms, { height: 16 }))
    assert.ok(!short.some(l => l.includes('→')))
    // More messages than the box has rows for the answers too: the newest get theirs.
    const many = text(ctx(Array.from({ length: 15 }, (_, i) => ref(`What is value ${i}?`, { state: 'done', replyId: `r${i}`, replyText: `Value ${i} is ${100 + i}.` })), { height: 60 }))
    assert.equal(many.filter(l => l.includes('→ ')).length, 5)
    assert.match(many[many.findIndex(l => l.includes('What is value 0?')) + 1]!, /→ 100\./)
    // Some room left: some answers, and never so many that a message scrolls out of its box.
    const mid = text(ctx(ms.slice(0, 4), { height: 12 }))
    assert.ok(mid.some(l => l.includes('→')) && ['0', '1', '2', '3'].every(i => mid.some(l => l.includes(`What is value ${i}?`))))
  })

  test('a lost reply still says so', () => {
    assert.match(text(ctx([ref('gone', { state: 'lost' })])).find(l => l.includes('gone'))!, /⚠ gone +reply lost/)
  })

  test('the legend has the spinner for in progress, and ⚠ for a lost reply only', () => {
    const lines = text(ctx([ref('x', {})], { isLegend: true }), 60)
    assert.ok(lines.some(l => l.includes('in progress: being worked on')))
    assert.ok(lines.some(l => /⚠ reply lost\s*$/.test(l)))
    assert.ok(!lines.some(l => l.includes('no update')))
  })
})

describe('scheduled jobs', () => {
  const job = (over: Partial<Job>): Job => ({ id: 'a1b2c3d4', toolId: 'tu-1', kind: 'cron', cron: '*/5 * * * *', recurring: true, prompt: 'Check the deploy', createdAt: NOW, nextAt: Date.now() + 3 * 60_000 + 5_000, for: [], state: 'scheduled', runs: [], ...over })

  test('no tab until there is a job', () => {
    assert.ok(!text(ctx([], { tab: 'scheduled' })).some(l => l.startsWith('Scheduled') || l.includes('⏰')))
    // A job: "⏰ 1" in the tab row; the section only once the tab is open.
    const shut = text(ctx([], { jobs: [{ job: job({}) }] }))
    assert.equal(shut.at(-1)!.trim(), '⏰ 1')
    assert.ok(!shut.some(l => l.startsWith('Scheduled')))
  })

  // The panel words times against the clock.
  test('each job: its mark, name, state, and when it runs; a click opens it', () => {
    const opened: string[] = []
    const p = ctx([], {
      tab: 'scheduled',
      openJob: id => opened.push(id),
      jobView: 'tu-2',
      jobs: [
        { job: job({ runs: [{ at: NOW }] }) },
        { job: job({ toolId: 'tu-2', kind: 'wakeup', recurring: false, cron: undefined, reason: 'waiting for CI' }), by: 'James (planner)' },
        { job: job({ toolId: 'tu-3', state: 'deleted', endedAt: NOW }) },
      ],
    })
    const lines = text(p, 56)
    assert.match(lines.find(l => l.startsWith('Scheduled'))!, /Scheduled +2 active  ✕ close$/)
    assert.match(lines.find(l => l.includes('⏰ Check the deploy') && l.includes('ran once'))!, /│? ⏰ Check the deploy +ran once/)
    assert.ok(lines.some(l => /every 5 min · next (?:\w{3} )?\d\d:\d\d/.test(l)))
    assert.match(lines.find(l => l.includes('waiting for CI'))!, /▸⏲ waiting for CI +scheduled/)
    assert.ok(lines.some(l => /in 3 min · by James \(planner\)/.test(l)))
    assert.ok(lines.some(l => /⏰ Check the deploy +deleted/.test(l)))
    panelLines(p, 56).lines.find(l => l.some(s => s.text.includes('waiting for CI')))!.find(s => s.action)!.action!()
    assert.deepEqual(opened, ['tu-2'])
    // All finished: none active.
    assert.match(text(ctx([], { tab: 'scheduled', jobs: [{ job: job({ state: 'expired', endedAt: NOW }) }] })).find(l => l.startsWith('Scheduled'))!, /none active/)
  })

  test('folded, the panel counts the live jobs; a click opens the first', () => {
    const opened: string[] = []
    const p = ctx([], { isFolded: true, openJob: id => opened.push(id), jobs: [{ job: job({ state: 'deleted' }) }, { job: job({ toolId: 'tu-2' }) }] })
    const row = panelLines(p, 7).lines.find(l => l.some(s => s.text === '⏰'))!
    assert.equal(row.map(s => s.text).join('').trim().replace(/\s+/, ' '), '⏰ 1')
    row.find(s => s.text === '⏰')!.action!()
    assert.deepEqual(opened, ['tu-2'])
  })
})

describe("the system's scheduler (Scheduled's System tab)", () => {
  const job = (over: Partial<Job> = {}): Job => ({ id: 'a1b2c3d4', toolId: 'tu-1', kind: 'cron', cron: '*/5 * * * *', recurring: true, prompt: 'Check the deploy', createdAt: NOW, nextAt: Date.now() + 60_000, for: [], state: 'scheduled', runs: [], ...over })
  const [mine, old] = parseCrontab('*/10 * * * * /tmp/sync.sh --quiet\n@reboot /tmp/start.sh\n')
  const agent = agentEntry('/h/a.plist', '', { Label: 'com.example.sync', StartInterval: 300 }, new Map([['com.example.sync', { status: 1 }]]))
  const sys = (over: Partial<NonNullable<PanelCtx['system']>> = {}): NonNullable<PanelCtx['system']> => ({ entries: [{ entry: mine!, isClaude: true }, { entry: old! }, { entry: agent }], all: 3, isAll: true, toggle: noop, isTab: true, tab: noop, open: noop, ...over })

  test('its tab beside Scheduled: each entry, two rows, "✻ by Claude" on what Claude added; a click opens one', () => {
    const opened: string[] = []
    const p = ctx([], { tab: 'scheduled', jobs: [{ job: job() }], system: sys({ open: k => opened.push(k) }), jobView: `sys:${old!.key}` })
    const lines = text(p, 56)
    assert.match(lines.find(l => l.startsWith('Scheduled'))!, /^Scheduled  System +1 by Claude  ✕ close$/)
    assert.match(lines.find(l => l.includes('/tmp/sync.sh'))!, /^ +⏰ \/tmp\/sync\.sh --quiet +✻ by Claude$/)
    assert.ok(lines.some(l => /^ +every 10 min · next (?:\w{3} )?\d\d:\d\d *$/.test(l)))
    assert.match(lines.find(l => l.includes('/tmp/start.sh'))!, /▸⏰ \/tmp\/start\.sh *$/)
    assert.ok(lines.some(l => /^ +at reboot *$/.test(l)))
    assert.match(lines.find(l => l.includes('com.example.sync'))!, /⌘  com\.example\.sync *$/)
    assert.ok(lines.some(l => /every 5 min · loaded · last exit 1/.test(l)))
    assert.ok(!lines.some(l => l.includes('Check the deploy')), 'one tab at a time')
    panelLines(p, 56).lines.find(l => l.some(s => s.text.includes('/tmp/sync.sh')))!.find(s => s.action)!.action!()
    assert.deepEqual(opened, [mine!.key])
    // The tab marked is the one shown; a click on the other switches.
    const head = panelLines(p, 56).lines.find(l => l[0]?.text === 'Scheduled')!
    assert.equal(head.find(s => s.text === 'System')!.style?.underline, true)
    const tabs: boolean[] = []
    const q = ctx([], { tab: 'scheduled', jobs: [{ job: job() }], system: sys({ isTab: false, tab: on => tabs.push(on) }) })
    const qHead = panelLines(q, 56).lines.find(l => l[0]?.text === 'Scheduled')!
    assert.match(qHead.map(s => s.text).join(''), /^Scheduled  System +1 active  ✕ close$/)
    assert.ok(text(q, 56).some(l => l.includes('Check the deploy')))
    qHead.find(s => s.text === 'System')!.action!()
    qHead.find(s => s.text === 'Scheduled')!.action!()
    assert.deepEqual(tabs, [true, false])
  })

  test('no job of Claude Code\'s: the System tab; nothing listed: its one line ("crontab isn\'t installed here"); without it, Scheduled as it was', () => {
    const tab = 'scheduled' as const
    assert.match(text(ctx([], { tab, system: sys({ isTab: false }) }), 56).find(l => l.startsWith('Scheduled'))!, /^Scheduled  System/)
    const empty = text(ctx([], { tab, system: sys({ entries: [], note: "crontab isn't installed here" }) }), 56)
    assert.match(empty.find(l => l.startsWith('Scheduled'))!, /^Scheduled  System +none  ✕ close$/)
    assert.ok(empty.some(l => /^ +crontab isn't installed here *$/.test(l)))
    // The tab row's ⏰ tab is there for System alone too, counting its entries.
    assert.equal(empty.at(-1)!.trim(), '⏰ 0')
    assert.ok(text(ctx([], { tab, system: sys({ entries: [] }) }), 56).some(l => /^ +no crontab entries *$/.test(l)))
    // Not given (nothing to show): no tabs, the header as it was.
    assert.match(text(ctx([], { tab, jobs: [{ job: job() }] }), 56).find(l => l.startsWith('Scheduled'))!, /^Scheduled +1 active  ✕ close$/)
    // Claude Code's own background service: named so, never "by Claude".
    const d = text(ctx([], { tab, system: sys({ entries: [{ entry: agent, isDaemon: true }] }) }), 56)
    assert.match(d.find(l => l.includes('background service'))!, /⌘  Claude Code background service +Claude Code$/)
  })

  test("only this session's by default: \"show all N jobs\" below the list, \"only this session's\" back; nothing of this session's says so", () => {
    let toggled = 0
    const toggle = () => toggled++
    const only = sys({ entries: [{ entry: mine!, isClaude: true }], isAll: false, toggle })
    const tab = 'scheduled' as const
    const lines = text(ctx([], { tab, system: only }), 56)
    assert.ok(lines.some(l => l.includes('/tmp/sync.sh')))
    assert.ok(!lines.some(l => l.includes('/tmp/start.sh') || l.includes('com.example.sync')), "others' entries hidden")
    assert.match(lines.find(l => l.startsWith('Scheduled'))!, /^Scheduled  System +1 by Claude  ✕ close$/)
    const foot = panelLines(ctx([], { tab, system: only }), 56).lines.find(l => l.some(s => s.text.includes('show all')))!
    assert.equal(foot.map(s => s.text).join('').trim(), 'show all 3 jobs')
    foot.find(s => s.action)!.action!()
    assert.equal(toggled, 1)
    // Shown all: every entry, and the way back.
    const all = panelLines(ctx([], { tab, system: sys({ toggle }) }), 56).lines
    assert.ok(all.some(l => l.some(s => s.text.includes('/tmp/start.sh'))))
    const back = all.find(l => l.some(s => s.text.includes("only this session's")))!
    back.find(s => s.action)!.action!()
    assert.equal(toggled, 2)
    // Nothing of this session's: said, with the way to the rest (one: "job").
    const none = text(ctx([], { tab, system: sys({ entries: [], all: 1, isAll: false }) }), 56)
    assert.ok(none.some(l => /^ +nothing added in this session *$/.test(l)))
    assert.ok(none.some(l => /^ +show all 1 job *$/.test(l)))
    // Every entry is this session's: nothing more to show, no toggle.
    const mineOnly = text(ctx([], { tab, system: sys({ entries: [{ entry: mine!, isClaude: true }], all: 1, isAll: false }) }), 56)
    assert.ok(!mineOnly.some(l => /show all|only this session/.test(l)))
  })

  test('narrow: the header keeps its tabs whole (its count goes, then ✕ close shortens); a cut row can show whole', () => {
    const tab = 'scheduled' as const
    const wider = panelLines(ctx([], { tab, jobs: [{ job: job() }], system: sys() }), 34).lines.find(l => l[0]?.text === 'Scheduled')!
    assert.match(wider.map(s => s.text).join(''), /^Scheduled  System +✻ 1  ✕ close$/)
    const lines = panelLines(ctx([], { tab, jobs: [{ job: job() }], system: sys() }), PANEL_NARROW).lines
    const head = lines.find(l => l[0]?.text === 'Scheduled')!
    assert.match(head.map(s => s.text).join(''), /^Scheduled  System +✕ close$/)
    const cut = panelLines(ctx([], { tab, system: sys() }), 22 + 4).lines.find(l => l.some(s => s.text.includes('/tmp/sync')))!
    assert.match(cut.map(s => s.text).join(''), /✻$/)
    // Shown whole, it grows in place: its words wrapped inside the panel.
    const key = rowKeyOf(cut)!
    assert.ok(key)
    const grown = panelLines(ctx([], { tab, system: sys(), grow: [key] }), 22 + 4).lines.filter(isGrownRow)
    assert.ok(grown.length > 1)
    assert.ok(grown.every(l => lineCells(l) <= 22 + 4))
    assert.ok(grown.map(l => l.map(s => s.text).join('')).join(' ').replace(/✻/g, '').replace(/\s+/g, ' ').includes('/tmp/sync.sh --quiet'))
    const tiny = panelLines(ctx([], { tab, jobs: [{ job: job() }], system: sys({ isTab: false }) }), 24).lines.find(l => l[0]?.text === 'Scheduled')!
    assert.match(tiny.map(s => s.text).join(''), /^Scheduled  System +✕$/)
  })
})

describe('saved messages', () => {
  const saved = [
    { anchor: 'me:k1', who: 'me' as const, text: 'remember the staging port', at: NOW - 3_600_000 },
    { anchor: 'part:k2:0', who: 'claude' as const, text: '<<reply T3>>\nUse port 8137 for staging.', at: NOW - 60_000 },
  ]

  test('★ Saved lists them newest first: who, the first words, when; a click goes to one, ✕ unsaves it', () => {
    const opened: string[] = []
    const gone: string[] = []
    const p = ctx([], { saved, openSaved: a => opened.push(a), unsave: a => gone.push(a), tab: 'saved' })
    const lines = text(p, 60)
    const head = lines.findIndex(l => l.startsWith('★ Saved'))
    assert.ok(head > 0, 'the section is there')
    assert.match(lines[head]!, /^★ Saved +✕ close$/)
    assert.match(lines[head + 1]!, /✕ ✻ Use port 8137 for staging\./)
    assert.match(lines[head + 2]!, /✕ you remember the staging port/)
    const first = panelLines(p, 60).lines[head + 1]!
    first.find(s => s.text.includes('Use port'))!.action!()
    first.find(s => s.text === ' ✕')!.action!()
    assert.deepEqual([opened, gone], [['part:k2:0'], ['part:k2:0']])
    // Opened from the tab row, over it at the foot: after the sections; the row says "★ 2", highlighted.
    assert.ok(lines.findIndex(l => l.startsWith('Unread')) < head)
    assert.equal(lines.at(-1)!.trim(), '★ 2')
  })

  test('nothing saved: no section; folded: a ★ count that opens the newest', () => {
    assert.ok(!text(ctx([])).some(l => l.includes('★ Saved')))
    const opened: string[] = []
    const folded = panelLines(ctx([], { saved, isFolded: true, openSaved: a => opened.push(a) }), 12).lines
    const star = folded.find(l => l.some(s => s.text === '★'))!
    assert.ok(star.map(s => s.text).join('').includes('2'))
    star.find(s => s.text === '★')!.action!()
    assert.deepEqual(opened, ['part:k2:0'])
  })
})

describe('rows built only where they show', () => {
  test('lazyList: an array to its readers, each item made once, the first time it is read', () => {
    const made: number[] = []
    const l = lazyList([1, 2, 3], n => (made.push(n), n * 10))
    assert.equal(l.length, 3)
    assert.deepEqual(made, [])
    assert.equal(l[1], 20)
    assert.equal(l[1], 20)
    assert.equal(l[5], undefined)
    assert.deepEqual(made, [2])
    const seen: number[] = []
    l.forEach((x, i) => seen.push(x + i))
    assert.deepEqual(seen, [10, 21, 32])
    assert.deepEqual(made, [2, 1, 3])
  })

  test('a long list of your messages: the rows that show, the same as when all were built, and the scroll bar', () => {
    const refs = Array.from({ length: 300 }, (_, i): MessageRef => ({ turn: turn(`message number ${i}`), state: 'done', updatedAt: NOW - i * 60_000, event: 'replied', replyId: `r${i}`, replyText: `The answer to ${i} is ${i * 2}.` }))
    const p = ctx(refs, { height: 30, scroll: { recent: 40 } })
    const shown = text(p)
    assert.ok(shown.some(l => l.includes('message number 40')), shown.join('\n'))
    assert.ok(!shown.some(l => l.includes('message number 39 ')))
    assert.ok(shown.some(l => l.startsWith('▐')), 'the bar shows where the box is')
    // Few enough to all show: each with its answer's gist under it, as before.
    const few = text(ctx(refs.slice(0, 3), { height: 60 }))
    assert.deepEqual(few.filter(l => l.includes('message number') || l.includes('→')).map(l => l.trim().replace(/ +/g, ' ').replace(/ ↩ .*/, '')),
      ['✓ message number 0', '→ The answer to 0 is 0.', '✓ message number 1', '→ The answer to 1 is 2.', '✓ message number 2', '→ The answer to 2 is 4.'])
  })
})

describe('a narrow panel', () => {
  const ref = (text: string, extra: Partial<MessageRef> = {}): MessageRef => ({ turn: turn(text), state: 'done', updatedAt: NOW, event: 'replied', ...extra })
  const flat = (l: { text: string }[]) => l.map(s => s.text).join('')

  test('a row cut to fit is known, and keeps its clicks when shown whole; one that fits is not', () => {
    const long = ref('Start a background agent to migrate the invoices table', { state: 'progress', active: true })
    const short = ref('hi')
    const { lines } = panelLines(ctx([long, short], { spin: '⠙' }), PANEL_NARROW)
    const cut = lines.find(l => flat(l).includes('Start a back'))!
    assert.match(flat(cut), /…/)
    assert.equal(rowKeyOf(cut), 'recent:0')
    assert.equal(rowKeyOf(lines.find(l => flat(l).includes(' hi '))!), undefined)
    // Shown whole: every line keeps the row's clicks.
    const grown = panelLines(ctx([long, short], { spin: '⠙', grow: ['recent:0'] }), PANEL_NARROW).lines.filter(isGrownRow)
    assert.ok(grown.length > 1)
    assert.ok(grown.every(l => l.some(s => s.text.trim() && s.action)))
    assert.match(grown.map(flat).join(' ').replace(/\s+/g, ' '), /⠙ Start a background agent to migrate the invoices table/)
    // Wide enough, nothing is cut.
    assert.equal(panelLines(ctx([long]), 90).lines.some(l => rowKeyOf(l)), false)
  })

  test('the times beside a row go before its words: no clock, no "ago", no "done"', () => {
    const p = ctx([ref('How long do we keep staging logs?')], {
      agents: [{ id: 'a', name: 'Review the payments module', type: 'reviewer', isBackground: false, for: [], startedAt: NOW - 60_000, endedAt: Date.now() - 20_000, state: 'done', steps: 3, last: '', prompt: '', log: [], tasks: [], person: 'James' }],
    })
    const wide = text(p, 40).join('\n')
    const narrow = text(p, PANEL_NARROW).join('\n')
    assert.match(wide, /Your recent messages/)
    assert.match(wide, /How long do we keep.* ↩ 1\d Nov/)
    assert.match(wide, /done 2\ds ago/)
    assert.match(narrow, /Your messages/)
    assert.match(narrow, /How long do we keep… ↩$/m)
    assert.doesNotMatch(narrow, /done \d|Nov/)
    // The work row's choices all show.
    assert.match(narrow, /work  folded  edits  all/)
    for (const l of text(p, PANEL_NARROW)) assert.ok(l.length <= PANEL_NARROW, l)
  })

  test('the picked message\'s row is known, with its scrollbar column', () => {
    const a = ref('first message, long enough to be cut in a narrow panel')
    const b = ref('second')
    const { lines } = panelLines(ctx([a, b], { picked: a.turn.key }), PANEL_NARROW)
    const picked = lines.filter(isPickedRow)
    assert.equal(picked.length, 1)
    assert.match(flat(picked[0]!), /›✓ first message/)
    assert.match(flat(picked[0]!), /…/)
  })
})

describe('a cut row shown whole grows in place', () => {
  const ref = (text: string, extra: Partial<MessageRef> = {}): MessageRef => ({ turn: turn(text), state: 'done', updatedAt: NOW, event: 'replied', ...extra })
  const flat = (l: { text: string }[]) => l.map(s => s.text).join('')
  const cellsOf = lineCells
  const LONG = 'search instinct ai app online and tell me what it costs per month for a small team of five people'
  const msgs = () => [ref(LONG), ref('hi'), ref('one more short one')]

  for (const width of [PANEL_WIDE, PANEL_NARROW]) {
    test(`at ${width} columns: its words wrap onto up to ${GROW_LINES} lines inside the panel, the time on the first, the rows under it moved down`, () => {
      const p = ctx(msgs(), { picked: msgs()[0]!.turn.key, isPickGrown: true })
      const { lines } = panelLines(p, width)
      for (const l of lines) assert.ok(cellsOf(l) <= width, `${cellsOf(l)} > ${width}: ${flat(l)}`)
      const grown = lines.filter(isGrownRow)
      assert.equal(grown.length, GROW_LINES)
      // The first line: the picked mark, the start of the words, and the time at the right edge.
      assert.match(flat(grown[0]!), /^ ›✓ search instinct ai .*↩/)
      assert.ok(grown.every(isPickedRow))
      // Under it: aligned under the words (after the scrollbar, the pick and the mark), no time again.
      for (const l of grown.slice(1)) {
        assert.match(flat(l), /^ {4}\S/)
        assert.doesNotMatch(flat(l), /↩/)
      }
      // Too long for three lines: it ends in …, at a word.
      assert.match(flat(grown.at(-1)!).trimEnd(), /…$/)
      assert.match(grown.slice(1).map(flat).join(' ').replace(/\s+/g, ' '), /^ (instinct ai )?(app )?online and tell me/)
      // The rows under it come after its lines, whole as before.
      const at = lines.indexOf(grown.at(-1)!)
      assert.match(flat(lines[at + 1]!), /✓ hi/)
      assert.equal(lines.filter(l => flat(l).includes('search instinct')).length, 1)
    })
  }

  test('a row that needs only two lines takes two; one that fits takes one', () => {
    const r = ref('Migrate the invoices table today')
    const { lines } = panelLines(ctx([r, ref('hi')], { grow: ['recent:0', 'recent:1'] }), PANEL_NARROW)
    assert.deepEqual(lines.filter(isGrownRow).map(l => flat(l).trimEnd()), ['  ✓ Migrate the invoices ↩', '    table today'])
    assert.equal(lines.filter(l => flat(l).includes(' hi ')).length, 1)
  })

  test('grownRows: a row not cut is itself; a word longer than a line is broken', () => {
    const fits: { text: string }[] = [{ text: 'x' }]
    assert.deepEqual(grownRows(fits), [fits])
    const { lines } = panelLines(ctx([ref('a'.repeat(70))], { grow: ['recent:0'] }), PANEL_NARROW)
    const grown = lines.filter(isGrownRow)
    assert.equal(grown.length, 3)
    for (const l of grown) assert.ok(cellsOf(l) <= PANEL_NARROW)
    assert.match(flat(grown[2]!).trimEnd(), /a…$/)
  })

  test('every section with cut rows: each grows in place, no line wider than the panel, at both widths', () => {
    const task = 'Review the payments module for every place that rounds money before tax and report back'
    const agent: Agent = {
      id: 'a1', name: task, type: 'reviewer', isBackground: true, for: [], startedAt: Date.now() - 5_000, state: 'running', steps: 2,
      last: 'Read app/payments/rounding_and_taxes_for_everything.ts', prompt: '', log: [], tasks: [], person: 'Maya',
    }
    const job = { toolId: 'j1', kind: 'cron', cron: '*/5 * * * *', recurring: true, prompt: `Check the deploy of the staging server and post what changed since the last run`, state: 'scheduled', createdAt: NOW, runs: [], for: [] } as unknown as Job
    const shell = { id: 's1', toolId: 't1', command: 'npm test -- --reporter spec --grep "every payment rounds to cents"', description: 'Run the whole payments test suite with the spec reporter', state: 'running', startedAt: Date.now() - 3_000, for: [] }
    const msg = ref(LONG, { state: 'progress', updatedAt: NOW - 60_000 })
    const p = ctx([msg, ref('hi')], {
      agents: [agent], jobs: [{ job }], shells: [{ shell } as never],
      box: {
        unread: [{ id: 'u1', preview: `Unread: ${task}`, turn: msg.turn } as never],
        waiting: [{ id: 'w1', question: `Should I also ${task.toLowerCase()}?`, turn: msg.turn } as never],
        messages: [msg, ref('hi')],
      },
      saved: [{ anchor: 'me:x', who: 'me', text: `Saved: ${task}`, at: NOW } as never],
      openShell: noop,
    })
    // The sections always shown, and each tab opened from the tab row (the background command is under Agents).
    for (const tab of ['saved', 'scheduled'] as const)
    for (const width of [PANEL_WIDE, PANEL_NARROW]) {
      // The rows cut (ending in …): in sections with their own keys (agents, saved) every row has one.
      const keys = [...new Set(panelLines({ ...p, tab }, width).lines.filter(l => flat(l).includes('…')).map(rowKeyOf).filter((k): k is string => !!k))]
      const sections = new Set(keys.map(k => k.split(':')[0]))
      for (const id of ['unread', 'waiting', 'agents', 'notstarted', 'recent', tab]) assert.ok(sections.has(id), `${width}: no cut row in ${id}`)
      for (const key of keys) {
        const { lines } = panelLines({ ...p, tab, grow: [key] }, width)
        for (const l of lines) assert.ok(cellsOf(l) <= width, `${key} at ${width}: ${cellsOf(l)} > ${width}: ${flat(l)}`)
        const grown = lines.filter(isGrownRow)
        // An agent opens whole: each of its cut lines (its row, its message, its last step) up to GROW_LINES.
        const most = key.startsWith('agents:') ? 3 * GROW_LINES : GROW_LINES
        assert.ok(grown.length >= 2 && grown.length <= most, `${key} at ${width}: ${grown.length} lines`)
        assert.ok(grown.every(l => rowKeyOf(l) === key))
      }
    }
  })

  test('the box scrolls to keep the picked row whole; the wheel\'s place is kept for the others', () => {
    const many = Array.from({ length: 12 }, (_, i) => ref(i === 9 ? LONG : `short message ${i}`))
    // A small panel: the box shows 6 of the 12.
    const p = ctx(many, { height: 14, picked: many[9]!.turn.key, isPickGrown: true, scroll: { recent: 4 } })
    const { lines, lists } = panelLines(p, PANEL_NARROW)
    const box = lines.slice(lists!.recent!.start, lists!.recent!.end)
    const grown = box.filter(isGrownRow)
    assert.equal(grown.length, GROW_LINES)
    // Its last line is the box's last.
    assert.equal(box.at(-1), grown.at(-1))
    assert.equal(lists!.recent!.total, 12 + GROW_LINES - 1)
    // Not picked: the box where the wheel left it.
    const plain = panelLines({ ...p, isPickGrown: false }, PANEL_NARROW)
    assert.match(flat(plain.lines[plain.lists!.recent!.start]!), /short message 4/)
  })

  test('answers under your messages go under a grown row\'s last line', () => {
    const r = ref(LONG, { replyId: 'p1', replyText: 'It costs 12 dollars a seat.' })
    const { lines } = panelLines(ctx([r, ref('hi')], { grow: ['recent:0'] }), PANEL_WIDE)
    const t = lines.map(flat)
    const last = t.findIndex(l => l.includes('→'))
    assert.ok(last > 0)
    assert.ok(isGrownRow(lines[last - 1]!))
    assert.ok(!isGrownRow(lines[last]!))
  })

})

describe("an agent Claude Code's exit stopped", () => {
  const stopped = (cut: 'exit' | 'reload'): Agent => ({
    id: 'a', taskId: 'lj-9', name: 'Long job', type: 'general-purpose', isBackground: true, for: [], startedAt: Date.now() - 60_000, endedAt: Date.now() - 20_000,
    state: 'stopped', cut, steps: 3, last: '', prompt: '', log: [], tasks: [], person: 'Maya',
  })

  test('▶ continue stays whole at the default widths: the words before it shorten first (#108), and it works', () => {
    for (const width of [PANEL_WIDE, PANEL_NARROW, 60])
      for (const cut of ['exit', 'reload'] as const) {
        const asked: string[] = []
        const p = ctx([], { agents: [stopped(cut)], continueAgent: id => asked.push(id) })
        const line = panelLines(p, width).lines.find(l => l.some(s => s.text === '▶ continue'))
        assert.ok(line, `${cut} at ${width}: ${text(p, width).join('\n')}`)
        const t = line.map(s => s.text).join('')
        assert.ok(t.trimEnd().endsWith('▶ continue'), t)
        // Wide enough: the whole of it; else only what stopped it, with no … left.
        const cause = cut === 'exit' ? 'Claude Code exited' : 'the app reloaded'
        if (width >= 60) assert.match(t, new RegExp(`stopped when ${cause} +▶ continue`))
        else if (width === PANEL_WIDE) assert.match(t, new RegExp(`^ +${cause} +▶ continue`))
        line.find(s => s.text === '▶ continue')!.action!()
        assert.deepEqual(asked, ['a'])
      }
  })

  test('one that cannot be continued (no id) says what stopped it, whole, with no button', () => {
    const p = ctx([], { agents: [{ ...stopped('exit'), taskId: undefined }], continueAgent: noop })
    assert.ok(text(p, PANEL_WIDE).some(l => /^ +Claude Code exited +$/.test(l)), text(p, PANEL_WIDE).join('\n'))
    assert.ok(text(p, 60).some(l => /stopped when Claude Code exited +$/.test(l)))
    assert.ok(!text(p, PANEL_WIDE).some(l => l.includes('▶ continue')))
  })
})

describe('the pointer on a panel row grows nothing; a click on a mark opens one', () => {
  const task = 'Review the payments module for every place that rounds money before tax and report back'
  const agent = (over: Partial<Agent> = {}): Agent => ({
    id: 'a1', name: task, type: 'reviewer', isBackground: true, for: [], startedAt: Date.now() - 5_000, state: 'running', steps: 2,
    last: 'Read app/payments/rounding_and_taxes_for_everything.ts', prompt: '', log: [], tasks: [], person: 'Maya', ...over,
  })
  const flat = (l: { text: string }[]) => l.map(s => s.text).join('')

  test('any row under the pointer (hover): the same lines, the same text, in every section but a PR\'s note', () => {
    const msg: MessageRef = { turn: turn(`A long message: ${task}`), state: 'progress', updatedAt: NOW, event: 'sent' }
    const p = ctx([msg], {
      agents: [agent()], main: { for: [msg.turn.key], last: `Bash: npm test -- --grep ${task}` },
      box: {
        unread: [{ id: 'u1', preview: `Unread: ${task}`, turn: msg.turn } as never],
        waiting: [{ id: 'w1', question: `Should I also ${task.toLowerCase()}?`, turn: msg.turn } as never],
        messages: [msg],
      },
      saved: [{ anchor: 'me:x', who: 'me', text: `Saved: ${task}`, at: NOW } as never],
    })
    for (const width of [PANEL_WIDE, PANEL_NARROW]) {
      const base = panelLines(p, width).lines
      const keys = [...new Set(base.map(rowKeyOf).filter((k): k is string => !!k))]
      assert.ok(keys.length > 4, keys.join(' '))
      for (const key of keys) assert.deepEqual(panelLines({ ...p, hover: key }, width).lines.map(flat), base.map(flat), `${key} at ${width}`)
    }
  })

  test('a saved row: its mark opens it (whole, ↗ go to · ✕ unsave), its words still go to it', () => {
    const log: string[] = []
    const saved = [{ anchor: 'me:x', who: 'me' as const, text: `Saved: ${task}`, at: NOW }]
    const p = ctx([], { saved, openSaved: a => log.push(`open ${a}`), unsave: a => log.push(`unsave ${a}`), toggleRow: k => log.push(`toggle ${k}`), tab: 'saved' })
    const shut = panelLines(p, PANEL_WIDE).lines
    const row = shut.find(l => flat(l).includes(' you Saved:'))!
    assert.match(flat(row), /…/)
    row.find(s => s.text === ' you ')!.action!()
    row.find(s => s.text.startsWith('Saved:'))!.action!()
    assert.deepEqual(log, ['toggle saved:me:x', 'open me:x'])
    const open = panelLines({ ...p, grow: ['saved:me:x'] }, PANEL_WIDE).lines
    assert.ok(open.filter(isGrownRow).length >= 2)
    const acts = open.find(l => flat(l).includes('↗ go to'))!
    assert.match(flat(acts), /↗ go to {3}✕ unsave/)
    acts.find(s => s.text === '↗ go to')!.action!()
    acts.find(s => s.text === '✕ unsave')!.action!()
    assert.deepEqual(log.slice(2), ['open me:x', 'unsave me:x'])
    assert.ok(open.every(l => lineCells(l) <= PANEL_WIDE))
    // Narrow, its actions closer.
    assert.ok(panelLines({ ...p, grow: ['saved:me:x'] }, PANEL_NARROW).lines.some(l => / ↗ go to ✕ unsave/.test(flat(l))))
  })

  test('an agent: its mark opens its cut lines whole (again closes them); nothing cut, the mark opens its chat', () => {
    const log: string[] = []
    const p = ctx([], { agents: [agent()], openAgent: id => log.push(`agent ${id}`), toggleRow: k => log.push(`toggle ${k}`) })
    const shut = panelLines(p, PANEL_WIDE).lines
    const head = shut.find(l => l.some(s => s.text === '◐ '))!
    assert.equal(rowKeyOf(head), 'agents:a1')
    head.find(s => s.text === '◐ ')!.action!()
    head.find(s => s.text.startsWith(' · Rev'))!.action!()
    assert.deepEqual(log, ['toggle agents:a1', 'agent a1'])
    const open = panelLines({ ...p, grow: ['agents:a1'] }, PANEL_WIDE).lines
    const grown = open.filter(isGrownRow)
    // Its row and its last step, each whole.
    assert.ok(grown.length > 3, grown.map(flat).join('\n'))
    assert.ok(grown.every(l => rowKeyOf(l) === 'agents:a1'))
    assert.match(grown.map(flat).join(' ').replace(/\s+/g, ' '), /app\/payments\/rounding_and_taxe/)
    assert.ok(open.every(l => lineCells(l) <= PANEL_WIDE))
    // Claude's own lines have their key too; one that fits whole: its mark opens it, as before.
    const short = panelLines(ctx([], { agents: [agent({ name: 'Short', last: 'Read a.ts' })], openAgent: id => log.push(`agent ${id}`), toggleRow: k => log.push(`toggle ${k}`) }), 60).lines
    short.find(l => l.some(s => s.text === '◐ '))!.find(s => s.text === '◐ ')!.action!()
    assert.equal(log.at(-1), 'agent a1')
  })
})

describe('the Agents order: working ones on top', () => {
  const T = Date.now()
  const agent = (id: string, over: Partial<Agent> = {}): Agent => ({
    id, name: `Task ${id}`, type: 'general-purpose', isBackground: true, for: [], startedAt: T - 60_000, state: 'running', steps: 1,
    last: 'Read a.ts', prompt: '', log: [], tasks: [], person: id, ...over,
  })
  const ids = (list: Agent[]) => agentOrder(list).map(a => a.id)
  const ended = (id: string, state: Agent['state'], endedAt: number, over: Partial<Agent> = {}) => agent(id, { state, startedAt: endedAt - 30_000, endedAt, ...over })

  test('working, then waiting, then stopped by an exit, then ended; latest first in each', () => {
    const list = [
      ended('done-old', 'done', T - 9_000),
      agent('wait-old', { startedAt: T - 50_000, waiting: { since: T - 1_000, note: '' } }),
      agent('run-old', { startedAt: T - 40_000 }),
      ended('cut-old', 'stopped', T - 8_000, { cut: 'exit' }),
      ended('failed-new', 'failed', T - 2_000),
      agent('run-new', { startedAt: T - 10_000 }),
      ended('cut-new', 'stopped', T - 3_000, { cut: 'reload' }),
      agent('wait-new', { startedAt: T - 20_000, waiting: { since: T - 5_000, note: '' } }),
      // Stopped by hand (no exit): it ended, like a done one.
      ended('killed', 'stopped', T - 5_000),
    ]
    assert.deepEqual(ids(list), ['run-new', 'run-old', 'wait-new', 'wait-old', 'cut-new', 'cut-old', 'failed-new', 'killed', 'done-old'])
    // It sorts a copy: the list it was given keeps its start order.
    assert.equal(list[0]!.id, 'done-old')
  })

  test('a tie keeps the start order, the same every frame', () => {
    const list = [agent('a', { startedAt: T - 1_000 }), agent('b', { startedAt: T - 1_000 }), ended('c', 'done', T - 500), ended('d', 'done', T - 500)]
    assert.deepEqual(ids(list), ['a', 'b', 'c', 'd'])
    assert.deepEqual(ids(list), ids([...list]))
  })

  test('a done agent goes below one started after it; one that resumes from waiting moves up', () => {
    const first = agent('first', { startedAt: T - 30_000 })
    const second = agent('second', { startedAt: T - 20_000 })
    assert.deepEqual(ids([first, second]), ['second', 'first'])
    // first ends: below second, still running.
    Object.assign(first, { state: 'done', endedAt: T - 1_000 })
    const third = agent('third', { startedAt: T - 500 })
    assert.deepEqual(ids([first, second, third]), ['third', 'second', 'first'])
    // second waits on its CI: below third (working), above first (done).
    second.waiting = { since: T - 400, note: 'CI' }
    assert.deepEqual(ids([first, second, third]), ['third', 'second', 'first'])
    third.waiting = { since: T - 300, note: 'merge' }
    assert.deepEqual(ids([first, second, third]), ['third', 'second', 'first'])
    // second's CI reports and it works again: above third, still waiting.
    delete second.waiting
    assert.deepEqual(ids([first, second, third]), ['second', 'third', 'first'])
  })

  test('in the panel: Claude first, then working agents, each with its own background commands under it', () => {
    const done = ended('d1', 'done', T - 60_000, { person: 'James', name: 'Old review' })
    const run = agent('r1', { person: 'Jake', name: 'New build', startedAt: T - 5_000 })
    const shell = (id: string, by: string, description: string) => ({ shell: { id, command: 'npm test', description, state: 'running' as const, startedAt: T - 1_000, for: [], by } })
    const p = ctx([], { agents: [done, run], main: { for: [], last: 'thinking' }, shells: [shell('s1', 'd1', 'Old watch'), shell('s2', 'r1', 'New watch')] as never })
    const lines = text(p, 60)
    const at = (what: string) => lines.findIndex(l => l.includes(what))
    assert.ok(at('Claude (lead)') < at('Jake'), lines.join('\n'))
    assert.ok(at('Jake') < at('New watch') && at('New watch') < at('James') && at('James') < at('Old watch'), lines.join('\n'))
  })
})
