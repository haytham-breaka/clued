// The PRs you are reviewing (app/reviewing.ts): the list kept in ~/.clued/reviewing.json (here a temp
// file), a PR added when its review opens and brought up to date, done taking it off, its status from
// a light `gh pr view`, which repositories are this folder's, and the panel's Reviews section.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checksOf, loadReviewing, markDone, noteReview, parseStatus, refreshStatus, reposOf, reviewRow, saveReviewing, shownReviews, STALE_MS, STATUS_FIELDS } from '../../app/reviewing.ts'
import type { Reviewing } from '../../app/reviewing.ts'
import { panelLines, rowKeyOf } from '../../app/panel.ts'
import type { PanelCtx } from '../../app/panel.ts'
import { parseChecks, parsePr } from '../../app/review.ts'
import type { Gh } from '../../app/review.ts'
import { C } from '../../app/text.ts'
import type { Line } from '../../app/text.ts'
import { prJson } from '../e2e/fake-gh.ts'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const noop = () => {}
const plain = (l: Line) => l.map(s => s.text).join('')
const file = () => join(mkdtempSync(join(tmpdir(), 'clued-reviewing-')), 'reviewing.json')
const pr = (over: Record<string, unknown> = {}) => parsePr(JSON.stringify(prJson(NOW, over)))
const entry = (over: Partial<Reviewing> = {}): Reviewing => ({ url: 'https://github.com/acme/shop/pull/152', repo: 'acme/shop', number: 152, title: 'Add discount codes', state: 'OPEN', checks: 'fail', failed: 'test (macos)', comments: 6, seen: 6, openedAt: NOW, checkedAt: NOW, ...over })

describe('the list on disk', () => {
  test('a review opened: added on top, its comments seen; again: brought up to date, nothing written when nothing changed', () => {
    const f = file()
    assert.deepEqual(loadReviewing(f), [])
    let list = noteReview(f, pr(), 6, NOW, { opened: true, folder: '/tmp/shop' })!
    assert.deepEqual(list, [entry({ folder: '/tmp/shop' })])
    assert.deepEqual(loadReviewing(f), list)
    // The same again: nothing to write.
    assert.equal(noteReview(f, pr(), 6, NOW + 1000), undefined)
    // Two more comments, seen while it is open; merged; another PR opened later, on top.
    list = noteReview(f, pr({ state: 'MERGED' }), 8, NOW + 2000)!
    assert.deepEqual([list[0]!.state, list[0]!.comments, list[0]!.seen, list[0]!.openedAt, list[0]!.folder], ['MERGED', 8, 8, NOW, '/tmp/shop'])
    list = noteReview(f, pr({ number: 153, url: 'https://github.com/acme/shop/pull/153', title: 'Ask Claude', isDraft: true, statusCheckRollup: [] }), undefined, NOW + 3000, { opened: true })!
    assert.deepEqual(list.map(x => [x.number, x.checks, x.comments, !!x.isDraft]), [[153, 'none', 0, true], [152, 'fail', 8, false]])
    // Done: off the list, the rest kept.
    assert.deepEqual(markDone(f, 'https://github.com/acme/shop/pull/153').map(x => x.number), [152])
    assert.deepEqual(loadReviewing(f).map(x => x.number), [152])
  })
  test('a broken or odd file reads as what it can; a write that can\'t says so', () => {
    const f = file()
    writeFileSync(f, 'not json')
    assert.deepEqual(loadReviewing(f), [])
    writeFileSync(f, JSON.stringify({ reviewing: [{ url: 'u', number: 1, state: 'weird', checks: 'odd', comments: 'x', isDraft: true, folder: '/w' }, { nope: 1 }, null] }))
    assert.deepEqual(loadReviewing(f), [{ url: 'u', repo: '', number: 1, title: '', state: 'OPEN', isDraft: true, checks: 'none', comments: 0, seen: 0, openedAt: 0, checkedAt: 0, folder: '/w' }])
    // Its folder can't be made (a file is in the way).
    assert.equal(saveReviewing(join(f, 'x', 'reviewing.json'), []), false)
    // Kept newest first, at most 100.
    saveReviewing(f, Array.from({ length: 105 }, (_, i) => entry({ url: `u${i}`, number: i, openedAt: i })))
    const kept = JSON.parse(readFileSync(f, 'utf8')).reviewing
    assert.equal(kept.length, 100)
    assert.equal(kept[0].number, 104)
  })
  test('the checks in a word: failing, else running, else passed, else none', () => {
    assert.equal(checksOf(pr().checks), 'fail')
    assert.equal(checksOf(parseChecks([{ name: 'a', status: 'IN_PROGRESS' }, { name: 'b', status: 'COMPLETED', conclusion: 'SUCCESS' }])), 'running')
    assert.equal(checksOf(parseChecks([{ name: 'b', status: 'COMPLETED', conclusion: 'SUCCESS' }])), 'pass')
    assert.equal(checksOf([]), 'none')
  })
})

describe('the status, looked up again', () => {
  test('gh pr view: state, draft, title, checks, the conversation counted as the review counts it', () => {
    const json = { ...prJson(NOW, { state: 'CLOSED', isDraft: false, title: '  Add   codes ' }), comments: [{ body: 'a' }, { body: 'b' }], reviews: [{ body: 'ok', state: 'APPROVED' }, { body: '', state: 'APPROVED' }, { body: 'wip', state: 'PENDING' }] }
    assert.deepEqual(parseStatus(JSON.stringify(json)), { state: 'CLOSED', isDraft: false, title: 'Add codes', checks: 'fail', failed: 'test (macos)', comments: 3 })
    // Who wrote the newest comment or review (a review with no words doesn't count); passing checks: no failed one.
    const said = { statusCheckRollup: [{ name: 't', status: 'COMPLETED', conclusion: 'SUCCESS' }], comments: [{ body: 'a', author: { login: 'ann' }, createdAt: '2026-12-01T10:00:00Z' }, { body: 'b', author: { login: 'bob' }, createdAt: '2026-12-01T12:00:00Z' }], reviews: [{ body: 'ok', state: 'COMMENTED', author: { login: 'cat' }, submittedAt: '2026-12-01T11:00:00Z' }, { body: '', state: 'APPROVED', author: { login: 'dan' }, submittedAt: '2026-12-01T13:00:00Z' }] }
    assert.deepEqual(parseStatus(JSON.stringify(said)), { checks: 'pass', failed: undefined, comments: 3, lastBy: 'bob' })
    // What gh left out stays as it was.
    assert.deepEqual(parseStatus('{"state":"OPEN"}'), { state: 'OPEN' })
    assert.equal(parseStatus('nope'), undefined)
    assert.equal(parseStatus('null'), undefined)
  })
  test('only open PRs whose status is old, one at a time, not the one open in the review; a failure tried again only once it is old again', async () => {
    const f = file()
    const old = NOW - STALE_MS
    saveReviewing(f, [
      entry({ checkedAt: old, seen: 2, comments: 2 }),
      entry({ url: 'https://github.com/acme/shop/pull/150', number: 150, checkedAt: old }),
      entry({ url: 'https://github.com/acme/shop/pull/149', number: 149, state: 'MERGED', checkedAt: 0 }),
      entry({ url: 'https://github.com/acme/shop/pull/148', number: 148, checkedAt: NOW }),
      entry({ url: 'https://github.com/acme/shop/pull/147', number: 147, checkedAt: old, isDraft: true }),
    ])
    const calls: string[] = []
    const gh: Gh = async (args, cwd) => {
      calls.push(`${args.join(' ')} @${cwd}`)
      if (args[2]!.endsWith('/147')) return { ok: false, stdout: '', stderr: 'HTTP 502' }
      return { ok: true, stdout: JSON.stringify({ state: 'OPEN', isDraft: false, statusCheckRollup: [{ name: 't', status: 'COMPLETED', conclusion: 'SUCCESS' }], comments: [{ body: 'a' }, { body: 'b' }, { body: 'c' }, { body: 'd' }], reviews: [] }), stderr: '' }
    }
    let changed = 0
    const n = await refreshStatus(gh, f, '/tmp/w', NOW, { skip: 'https://github.com/acme/shop/pull/150', changed: () => changed++ })
    assert.equal(n, 1)
    assert.deepEqual(calls, [`pr view https://github.com/acme/shop/pull/152 --json ${STATUS_FIELDS} @/tmp/w`, `pr view https://github.com/acme/shop/pull/147 --json ${STATUS_FIELDS} @/tmp/w`])
    assert.equal(changed, 2)
    const list = loadReviewing(f)
    const of = (k: number) => list.find(x => x.number === k)!
    assert.deepEqual([of(152).checks, of(152).failed, of(152).comments, of(152).seen], ['pass', undefined, 4, 2])
    assert.ok(of(152).checkedAt > old)
    // The failed one: as it was, but not asked again till it is old again.
    assert.deepEqual([of(147).checks, of(147).isDraft], ['fail', true])
    assert.ok(of(147).checkedAt > old)
    calls.length = 0
    await refreshStatus(gh, f, '/tmp/w', NOW)
    assert.deepEqual(calls.map(c => c.split(' ')[2]), ['https://github.com/acme/shop/pull/150'])
  })
  test('one marked done meanwhile stays off the list', async () => {
    const f = file()
    saveReviewing(f, [entry({ checkedAt: 0 })])
    const gh: Gh = async () => {
      markDone(f, 'https://github.com/acme/shop/pull/152')
      return { ok: true, stdout: '{"state":"MERGED"}', stderr: '' }
    }
    assert.equal(await refreshStatus(gh, f, '/tmp', NOW), 0)
    assert.deepEqual(loadReviewing(f), [])
  })
})

describe('in the panel', () => {
  test('this folder\'s repositories: its GitHub remotes, and PRs opened here by number', () => {
    // An ssh remote (user and host apart here, so it doesn't read as an address).
    const ssh = ['git', 'github.com:acme/shop.git'].join('@')
    const remotes = `origin\t${ssh} (fetch)\norigin\t${ssh} (push)\nup\thttps://github.com/Bob/Tools (fetch)\nother\thttps://gitlab.com/x/y.git (fetch)\n`
    assert.deepEqual([...reposOf(remotes, [], '/w')], ['acme/shop', 'bob/tools'])
    assert.deepEqual([...reposOf(undefined, [entry({ folder: '/w', repo: 'Carol/Site' }), entry({ folder: '/x', repo: 'x/y' })], '/w')], ['carol/site'])
  })
  test('open first, the last opened on top; a row: checks, number (its repository when not here), title, new comments; under the pointer ✓ done', () => {
    const list = [entry({ openedAt: 1, state: 'MERGED' }), entry({ url: 'b', number: 153, title: 'Ask Claude', checks: 'running', openedAt: 2, comments: 9, seen: 6 }), entry({ url: 'c', number: 12, repo: 'bob/tools', title: 'Fix the build', checks: 'pass', openedAt: 3 }), entry({ url: 'd', number: 13, title: 'Draft one', checks: 'none', isDraft: true, openedAt: 0 })]
    const shown = shownReviews(list)
    assert.deepEqual(shown.map(x => x.number), [12, 153, 13, 152])
    const here = new Set(['acme/shop'])
    const r = (x: Reviewing, w = 33, isHover = false) => {
      const { left, right } = reviewRow(x, w, { here, isHover, open: noop, done: noop })
      return [plain(left), plain(right), left, right] as const
    }
    assert.deepEqual(r(shown[0]!).slice(0, 2), [' ✓ bob/tools#12 Fix the build', ''])
    assert.deepEqual(r(shown[0]!, 25).slice(0, 2), [' ✓ #12 Fix the build', ''])
    assert.deepEqual(r(shown[1]!).slice(0, 2), [' ● #153 Ask Claude', '💬3 new'])
    assert.deepEqual(r(shown[1]!, 25).slice(0, 2), [' ● #153 Ask Claude', '💬3'])
    assert.deepEqual(r(shown[2]!).slice(0, 2), [' ○ #13 Draft one', 'draft'])
    const merged = r(shown[3]!)
    assert.deepEqual(merged.slice(0, 2), [' ● #152 Add discount codes', 'merged'])
    assert.ok(merged[2].every(s => s.style?.fg === C.faint))
    assert.deepEqual(r(entry({ checks: 'fail' })).slice(0, 2), [' ✗ #152 Add discount codes', ''])
    assert.deepEqual(r(entry({ state: 'CLOSED' })).slice(0, 2), [' ● #152 Add discount codes', 'closed'])
    // Under the pointer: ✓ done, which takes it off; a click elsewhere opens it.
    const log: string[] = []
    const { left, right } = reviewRow(shown[1]!, 33, { here, isHover: true, open: () => log.push('open'), done: () => log.push('done') })
    assert.equal(plain(right), '✓ done')
    right[0]!.action!()
    left[2]!.action!()
    assert.deepEqual(log, ['done', 'open'])
  })
  const ctx = (extra: Partial<PanelCtx> = {}): PanelCtx => ({
    isResultsOnly: false, isWorking: false, isFolded: false, hscroll: 0, results: noop, fold: noop, side: noop,
    box: { unread: [], waiting: [], messages: [] }, openPart: noop, dismiss: noop, openMessage: noop, openWork: noop,
    picked: '', query: null, search: noop, isLegend: false, legend: noop, next: noop, readParts: noop, unreadParts: noop,
    readList: [], isReadTab: false, readTab: noop, work: 'folded', setWork: noop, agents: [], turnOf: () => undefined,
    openAgent: noop, agentView: '', jumpTo: noop, openRequest: noop, requestView: '', jobs: [], openJob: noop, jobView: '', scroll: {}, height: 40, ...extra,
  })
  test('the PRs section: its head counts the open ones and the new comments; none listed, no section; folded, one icon', () => {
    const log: string[] = []
    const reviews = { list: [entry({ comments: 8, seen: 6 }), entry({ url: 'm', number: 140, title: 'Old one', state: 'MERGED' as const, openedAt: 5 })], here: new Set(['acme/shop']), open: (u: string) => log.push(`open ${u}`), done: (u: string) => log.push(`done ${u}`) }
    let out = panelLines(ctx({ reviews, tab: 'prs' }), 34)
    let t = out.lines.map(plain)
    const head = t.findIndex(l => l.startsWith('PRs'))
    assert.match(t[head]!, /^PRs +💬2 new · 1 open  ✕ close$/)
    assert.match(t[head + 1]!, /^ {2}✗ #152 Add discount cod… 💬2 new$/)
    assert.match(t[head + 2]!, /^ {2}● #140 Old one +merged$/)
    // Each row is known by its key (the pointer on it shows ✓ done there).
    assert.equal(rowKeyOf(out.lines[head + 2]!), 'reviews:1')
    out = panelLines(ctx({ reviews, tab: 'prs', hover: 'reviews:1' }), 34)
    // On the same line, in place of its note: the section has as many lines as without the pointer.
    assert.equal(out.lines.length, panelLines(ctx({ reviews, tab: 'prs' }), 34).lines.length)
    t = out.lines.map(plain)
    assert.match(t[head + 2]!, /● #140 Old one +✓ done$/)
    out.lines[head + 2]!.find(s => s.text === '✓ done')!.action!()
    out.lines[head + 1]!.find(s => s.text.includes('#152'))!.action!()
    assert.deepEqual(log, ['done m', 'open https://github.com/acme/shop/pull/152'])
    // Narrow: the counts short.
    t = panelLines(ctx({ reviews, tab: 'prs' }), 26).lines.map(plain)
    assert.ok(t.some(l => /^PRs +💬2  ✕ close$/.test(l)), t.join('\n'))
    assert.ok(t.some(l => /#152 Add discount… +💬2$/.test(l) || /#152 Add discount +💬2$/.test(l)), t.join('\n'))
    // In the tab row as "PRs 2"; nothing listed: no tab, and no section even when it was open.
    assert.equal(plain(panelLines(ctx({ reviews }), 34).lines.at(-1)!).trim(), 'PRs 2')
    assert.ok(!panelLines(ctx({ reviews: { ...reviews, list: [] }, tab: 'prs' }), 34).lines.map(plain).some(l => l.includes('PRs')))
    assert.ok(!panelLines(ctx({ tab: 'prs' }), 34).lines.map(plain).some(l => l.includes('PRs')))
    // Folded: ⇄ and how many are open; a click opens the newest.
    out = panelLines(ctx({ reviews, isFolded: true }), 6)
    const row = out.lines.find(l => plain(l).startsWith('⇄'))!
    assert.match(plain(row), /^⇄ +1$/)
    row[0]!.action!()
    assert.equal(log.at(-1), 'open https://github.com/acme/shop/pull/152')
  })
})
