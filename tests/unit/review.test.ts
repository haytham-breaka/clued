// /review (app/review.ts): what /review is asked for, gh's errors in words, the PR and its checks as
// gh gives them, the viewed files kept on disk, the layout (overview, files, bars), the header and
// footer at any width, the panel, the file picker, and the keys.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  bannerLine,
  chatArea,
  colourOf,
  currentFile,
  duration,
  files,
  fileBar,
  footerLine,
  fuzzy,
  ghError,
  ghRunner,
  goFile,
  layout,
  load,
  loadViewed,
  maxTop,
  mergeFiles,
  newView,
  overlay,
  overviewBar,
  panelRows,
  parseChecks,
  parsePr,
  parseRef,
  personSpans,
  pickerBox,
  pickerMatches,
  reviewKey,
  row,
  saveViewed,
  sectionAt,
  since,
  tally,
  toggleViewed,
  seenSpans,
  viewedKey,
} from '../../app/review.ts'
import type { Acts, Gh, KeyIo, Ref, View } from '../../app/review.ts'
import { parsePatch } from '../../app/patch.ts'
import { cells, lineCells } from '../../app/text.ts'
import type { Line } from '../../app/text.ts'
import { prJson, PR_DIFF, RUN_LOG, talkJson } from '../e2e/fake-gh.ts'

const plain = (l: Line) => l.map(s => s.text).join('')
const NOW = Date.parse('2026-12-01T12:00:00Z')
const tmp = () => mkdtempSync(join(tmpdir(), 'clued-review-'))

function acts(log: string[] = []): Acts {
  return {
    open: url => log.push(`open ${url}`),
    draw: () => log.push('draw'),
    goFile: i => log.push(`file ${i}`),
    goOverview: () => log.push('overview'),
    goThread: k => log.push(`thread ${k}`),
    toggleViewed: i => log.push(`viewed ${i}`),
    close: () => log.push('close'),
    ask: w => log.push(`ask ${JSON.stringify(w)}`),
    draft: k => log.push(`draft ${k}`),
    write: k => log.push(`write ${k}`),
    post: k => log.push(`post ${k}`),
    resolve: k => log.push(`resolve ${k}`),
    discard: k => log.push(`discard ${k}`),
  }
}

/** A view with the test PR and its diff loaded, as load() leaves it. */
function ready(over: Record<string, unknown> = {}, diff = PR_DIFF): View {
  const v = newView({ arg: '152', number: 152 }, '/tmp')
  v.pr = parsePr(JSON.stringify(prJson(NOW, over)))
  v.files = mergeFiles(v.pr.files, parsePatch(diff))
  v.isLoading = false
  return v
}

describe('parseRef: what /review is asked for', () => {
  test('alone, a number, #number, a link (with /files after it)', () => {
    assert.deepEqual(parseRef(''), { arg: '' })
    assert.deepEqual(parseRef(' 152 '), { arg: '152', number: 152 })
    assert.deepEqual(parseRef('#7'), { arg: '7', number: 7 })
    assert.deepEqual(parseRef('https://github.com/acme/shop/pull/152/files'), { arg: 'https://github.com/acme/shop/pull/152', number: 152, url: 'https://github.com/acme/shop/pull/152' })
  })
  test('anything else: how to use it', () => {
    const r = parseRef('the big one')
    assert.ok('error' in r && /Usage: \/review/.test(r.error))
    assert.ok('error' in parseRef('https://github.com/acme/shop/issues/3'))
  })
})

describe('ghError: what went wrong, and what to do', () => {
  const ref: Ref = { arg: '' }
  const say = (stderr: string, r: Ref = ref) => ghError({ ok: false, stdout: '', stderr }, r)
  test('gh missing, not signed in, not a repository, no remote, no PR for the branch, detached, not found', () => {
    assert.match(ghError({ ok: false, stdout: '', stderr: '', missing: true }, ref).title, /GitHub CLI \(gh\) isn't installed/)
    assert.match(say('To get started with GitHub CLI, please run:  gh auth login').title, /isn't signed in/)
    assert.match(say('failed to run git: fatal: not a git repository (or any of the parent directories): .git').title, /isn't a git repository/)
    assert.match(say('fatal: not a git repository', { arg: 'https://x/a/b/pull/1', number: 1, url: 'https://x/a/b/pull/1' }).hint, /r tries again/)
    assert.match(say('no git remotes found').title, /no GitHub remote/)
    assert.match(say('none of the git remotes configured for this repository point to a known GitHub host').title, /no GitHub remote/)
    const b = say('no pull requests found for branch "discount-codes"')
    assert.equal(b.title, 'No pull request for the branch discount-codes.')
    assert.match(b.hint, /gh pr create/)
    assert.match(say('could not determine current branch: detached HEAD').title, /isn't on a branch/)
    assert.equal(say('GraphQL: Could not resolve to a PullRequest with the number of 999.', { arg: '999', number: 999 }).title, 'No pull request #999 here.')
    assert.equal(say('HTTP 404: Not Found').title, 'No such pull request.')
  })
  test('anything else: gh\'s own first line', () => {
    assert.equal(say('\n  error connecting to api.github.com\nmore').title, 'gh couldn\'t load the PR: error connecting to api.github.com')
    assert.match(say('').title, /it gave no reason/)
  })
})

describe('parsePr and parseChecks', () => {
  test('the PR\'s fields, its repo from the link, reviews without the pending ones', () => {
    const pr = parsePr(JSON.stringify(prJson(NOW, { latestReviews: [{ author: { login: 'carol' }, state: 'APPROVED' }, { author: { login: 'dave' }, state: 'PENDING' }], reviewRequests: [{ login: 'erin' }, { slug: 'core' }], body: 'a\r\nb' })))
    assert.equal(pr.repo, 'acme/shop')
    assert.equal(pr.author, 'alice')
    assert.equal(pr.head, 'discount-codes')
    assert.deepEqual(pr.reviews, [{ login: 'carol', state: 'APPROVED' }])
    assert.deepEqual(pr.requested, ['erin', 'core'])
    assert.equal(pr.body, 'a\nb')
    assert.equal(pr.files.length, 5)
    assert.equal(viewedKey(pr), 'acme/shop#152@abc123')
  })
  test('states, bots, and text that isn\'t a PR', () => {
    assert.equal(parsePr(JSON.stringify({ number: 1, state: 'MERGED', author: { login: 'dependabot[bot]' } })).isBot, true)
    assert.equal(parsePr(JSON.stringify({ number: 1, state: 'CLOSED' })).state, 'CLOSED')
    assert.equal(parsePr(JSON.stringify({ number: 1, state: 'weird' })).state, 'OPEN')
    assert.equal(parsePr(JSON.stringify({ number: 1 })).author, 'ghost')
    assert.throws(() => parsePr('{}'))
    assert.throws(() => parsePr('nope'))
  })
  test('check runs and statuses; a re-run comes once, its latest', () => {
    const cs = parseChecks([
      { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: '2026-12-01T10:00:00Z', workflowName: 'T' },
      { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: '2026-12-01T11:00:00Z', completedAt: '2026-12-01T11:00:48Z', workflowName: 'T' },
      { __typename: 'CheckRun', name: 'q', status: 'QUEUED', conclusion: '' },
      { __typename: 'CheckRun', name: 'skip', status: 'COMPLETED', conclusion: 'SKIPPED' },
      { __typename: 'CheckRun', name: 'n', status: 'COMPLETED', conclusion: 'NEUTRAL' },
      { __typename: 'CheckRun', name: 'c', status: 'COMPLETED', conclusion: 'CANCELLED' },
      { __typename: 'CheckRun', name: 'old', status: 'COMPLETED', conclusion: 'STALE' },
      { __typename: 'CheckRun', name: 'to', status: 'COMPLETED', conclusion: 'TIMED_OUT' },
      { __typename: 'CheckRun', name: 'none', status: 'COMPLETED', conclusion: '' },
      { __typename: 'StatusContext', context: 'ci/ok', state: 'SUCCESS', targetUrl: 'https://ci/1' },
      { __typename: 'StatusContext', context: 'ci/bad', state: 'ERROR' },
      { __typename: 'StatusContext', context: 'ci/wait', state: 'PENDING' },
      { context: 'ci/odd', state: 'WHATEVER' },
      null,
    ])
    assert.deepEqual(cs.map(c => `${c.name}:${c.state}`), ['test:pass', 'q:queued', 'skip:skipped', 'n:neutral', 'c:cancelled', 'old:neutral', 'to:fail', 'none:queued', 'ci/ok:pass', 'ci/bad:fail', 'ci/wait:running', 'ci/odd:neutral'])
    assert.equal(cs.find(c => c.name === 'ci/ok')!.url, 'https://ci/1')
    assert.deepEqual(tally(cs), { fail: 2, running: 3, pass: 2, other: 5 })
  })
  test('durations and times ago', () => {
    const c = (s: number, state = 'pass' as const) => ({ name: 'x', state, startedAt: new Date(NOW - s * 1000).toISOString(), completedAt: new Date(NOW).toISOString() })
    assert.equal(duration(c(48), NOW), '48s')
    assert.equal(duration(c(182), NOW), '3m 02s')
    assert.equal(duration(c(3900), NOW), '1h 05m')
    assert.equal(duration({ name: 'x', state: 'running', startedAt: new Date(NOW - 41_000).toISOString() }, NOW), '41s')
    assert.equal(duration({ name: 'x', state: 'pass' }, NOW), '')
    assert.equal(since(new Date(NOW - 10_000).toISOString(), NOW), 'just now')
    assert.equal(since(new Date(NOW - 5 * 60_000).toISOString(), NOW), '5m ago')
    assert.equal(since(new Date(NOW - 3 * 3600_000).toISOString(), NOW), '3h ago')
    assert.equal(since(new Date(NOW - 2 * 86400_000).toISOString(), NOW), '2d ago')
    assert.equal(since('2020-01-02T00:00:00Z', NOW), '2020-01-02')
    assert.equal(since('nope', NOW), '')
  })
})

describe('files and the viewed store', () => {
  test('GitHub\'s order with each file\'s diff; one only in the diff comes last; no diff keeps gh\'s counts', () => {
    const fs = mergeFiles([{ path: 'b', additions: 9, deletions: 9 }, { path: 'gone', additions: 1, deletions: 0 }], parsePatch('--- a/a\n+++ b/a\n@@ -1 +1 @@\n-x\n+y\n--- a/b\n+++ b/b\n@@ -1 +1,2 @@\n x\n+z\n'))
    assert.deepEqual(fs.map(f => `${f.path} +${f.additions} -${f.deletions} ${f.patch ? 'diff' : '-'}`), ['b +1 -0 diff', 'gone +1 -0 -', 'a +1 -1 diff'])
  })
  test('kept per PR and head commit, written whole; the oldest go past 200', () => {
    const dir = tmp()
    const path = join(dir, 'sub', 'reviews.json')
    assert.equal(loadViewed(path, 'k').size, 0)
    assert.ok(saveViewed(path, 'acme/shop#1@a', new Set(['b.ts', 'a.ts'])))
    assert.deepEqual([...loadViewed(path, 'acme/shop#1@a')], ['a.ts', 'b.ts'])
    assert.equal(loadViewed(path, 'acme/shop#1@b').size, 0)
    for (let i = 0; i < 205; i++) saveViewed(path, `r#${i}@x`, new Set(['f']))
    const kept = JSON.parse(readFileSync(path, 'utf8')).viewed
    assert.equal(Object.keys(kept).length, 200)
    assert.ok(!('acme/shop#1@a' in kept))
    // Nothing viewed: the PR leaves the store. No temp file stays behind.
    saveViewed(path, 'r#204@x', new Set())
    assert.ok(!('r#204@x' in JSON.parse(readFileSync(path, 'utf8')).viewed))
    assert.deepEqual(readdirSync(join(dir, 'sub')), ['reviews.json'])
    writeFileSync(path, 'not json')
    assert.equal(loadViewed(path, 'r#1@x').size, 0)
    assert.equal(saveViewed(join(path, 'under-a-file.json'), 'k', new Set(['x'])), false)
  })
})

describe('the layout', () => {
  test('the overview, then each file under its bar; the bars\' lines', () => {
    const v = ready()
    const { lines, bars } = layout(v, 100, NOW, acts())
    const text = lines.map(plain)
    assert.equal(bars.length, 5)
    assert.match(text[1]!, /^Add discount codes {2}#152$/)
    assert.match(text[2]!, / A {2}alice {2}author {3}discount-codes → main · ● open · \+75 −3 in 5 files/)
    assert.match(text[3]!, /^Reviews {2}carol ✓ approved · bob ✎ changes requested +\? review this PR$/)
    assert.ok(text.some(l => /^▾ Description +alice · 3h ago$/.test(l)))
    assert.ok(text.some(l => l.startsWith('│  • stacking two codes on one cart')))
    assert.ok(text.some(l => /^Checks +1 failing · 1 running · 1 passed$/.test(l)))
    assert.ok(text.some(l => /^ ✗ test \(macos\) {2}failed +3m 02s$/.test(l)))
    assert.ok(text.some(l => /^ ● lint +running… +41s$/.test(l)))
    assert.match(text[bars[0]!]!, /^ ◂ src\/checkout\.ts · 1 of 5 · \+14 −2 +☐ viewed ▸ $/)
    assert.match(text[bars[0]! + 1]!, /⋯ line 9 ⋯/)
    assert.ok(text.at(-1)!.includes('End of the changes · 5 files, 0 viewed'))
    // Every diff row as wide as the body.
    for (let i = bars[0]!; i < lines.length - 2; i++) if (lines[i]!.length) assert.equal(lineCells(lines[i]!), 100, text[i])
    // Laid out once for the same width and version.
    assert.equal(layout(v, 100, NOW, acts()).lines, lines)
  })
  test('the whole diff, never folded, and unified even when wide', () => {
    const many = Array.from({ length: 80 }, (_, i) => `+line ${i}`).join('\n')
    const v = ready({ files: [{ path: 'big.txt', additions: 80, deletions: 0 }] }, `--- /dev/null\n+++ b/big.txt\n@@ -0,0 +1,80 @@\n${many}\n`)
    const text = layout(v, 160, NOW, acts()).lines.map(plain)
    assert.ok(text.some(l => l.includes('line 79')))
    assert.ok(!text.some(l => l.includes('more lines')))
    assert.ok(!text.some(l => l.includes('⇆')))
  })
  test('a viewed file folds to its bar; a click on its name opens it again', () => {
    const v = ready()
    v.viewed.add('src/cart.ts')
    v.version++
    const log: string[] = []
    let { lines, bars } = layout(v, 100, NOW, acts(log))
    assert.match(plain(lines[bars[1]!]!), /^ ▸ src\/cart\.ts · 2 of 5 · \+6 −1 · folded +✓ viewed ▸ $/)
    assert.equal(bars[2], bars[1]! + 2)
    lines[bars[1]!]!.find(s => s.text === 'src/cart.ts')!.action!()
    assert.ok(v.opened.has('src/cart.ts'))
    assert.deepEqual(log, ['file 1'])
    ;({ lines, bars } = layout(v, 100, NOW, acts(log)))
    assert.ok(bars[2]! > bars[1]! + 2)
  })
  test('binary, renamed and unchanged files, a diff gh couldn\'t give, a long path', () => {
    const diff = 'diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ\ndiff --git a/old.ts b/new.ts\nsimilarity index 100%\nrename from old.ts\nrename to new.ts\ndiff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b\n'
    const long = `deep/${'very-long-folder/'.repeat(8)}name.ts`
    const v = ready({ files: [{ path: 'logo.png', additions: 0, deletions: 0 }, { path: 'new.ts', additions: 0, deletions: 0 }, { path: 'x.ts', additions: 1, deletions: 1 }, { path: long, additions: 1, deletions: 0 }] }, diff)
    const text = layout(v, 80, NOW, acts()).lines.map(plain)
    assert.ok(text.some(l => l.includes('A binary file: not shown')))
    assert.ok(text.some(l => l.includes('Renamed from old.ts, no changes inside')))
    assert.ok(text.some(l => l.includes('No changes to show here (GitHub doesn\'t give a diff for it)')))
    const bar = text.find(l => l.includes('4 of 4'))!
    assert.match(bar, /…[^ ]*\/name\.ts · 4 of 4/)
    assert.equal(cells(bar), 80)
  })
  test('loading, a failure, the diff still coming or failed, no checks, no description', () => {
    const v = newView({ arg: '' }, '/tmp')
    assert.match(layout(v, 80, NOW, acts(), '⠙').lines.map(plain).join('\n'), /⠙ Loading the pull request of this branch with gh…/)
    v.isLoading = false
    v.failed = { title: 'gh isn\'t signed in to GitHub.', hint: 'Run gh auth login' }
    v.version++
    assert.match(layout(v, 80, NOW, acts()).lines.map(plain).join('\n'), /✗ gh isn't signed in to GitHub\.\n {2}Run gh auth login/)
    const w = ready({ statusCheckRollup: [], body: '' })
    w.files = undefined
    const text = layout(w, 80, NOW, acts()).lines.map(plain).join('\n')
    assert.match(text, /Loading the changes \(gh pr diff\)…/)
    assert.match(text, /No description\./)
    assert.match(text, /Checks +none\n No checks ran on this PR\./)
    w.files = mergeFiles(w.pr!.files, undefined)
    w.diffFailed = 'HTTP 406: too big'
    w.version++
    const t2 = layout(w, 80, NOW, acts()).lines.map(plain).join('\n')
    assert.match(t2, /✗ HTTP 406: too big/)
    assert.match(t2, /No changes to show here\n/)
  })
  test('a folded description; a long title wraps; the meta splits when narrow; states', () => {
    const v = ready({ title: 'A rather long title that goes on and on about discount codes', state: 'MERGED' })
    v.isDescOpen = false
    const text = layout(v, 50, NOW, acts()).lines.map(plain)
    assert.ok(text.some(l => /^▸ Description/.test(l)))
    assert.ok(!text.some(l => l.includes('Customers can type')))
    assert.ok(text.slice(1, 4).some(l => l.endsWith('#152')))
    assert.ok(text.some(l => l.startsWith('● merged · +75 −3')))
    const d = ready({ isDraft: true, latestReviews: [{ author: { login: 'dan' }, state: 'COMMENTED' }, { author: { login: 'eve' }, state: 'DISMISSED' }], reviewRequests: [{ login: 'fay' }] })
    const t2 = layout(d, 120, NOW, acts()).lines.map(plain)
    assert.ok(t2.some(l => l.includes('◌ draft')))
    assert.ok(t2.some(l => /^Reviews {2}dan commented · eve dismissed · waiting on fay +\? review this PR$/.test(l)))
    const c = ready({ state: 'CLOSED', latestReviews: [] })
    const t3 = layout(c, 120, NOW, acts()).lines.map(plain)
    assert.ok(t3.some(l => l.includes('● closed')))
    assert.ok(t3.some(l => /^Reviews {2}none yet +\? review this PR$/.test(l)))
  })
  test('the description folds with a click on its head; a check opens its page', () => {
    const log: string[] = []
    const v = ready()
    const { lines } = layout(v, 100, NOW, acts(log))
    lines.find(l => plain(l).startsWith('▾ Description'))!.find(s => s.action)!.action!()
    assert.equal(v.isDescOpen, false)
    lines.find(l => plain(l).startsWith(' ✓ test'))!.find(s => s.text.startsWith('test'))!.action!()
    assert.deepEqual(log, ['draw', 'open https://github.com/acme/shop/actions/runs/1/job/1'])
  })
  test('people: a coloured initial, the author and bot tags', () => {
    assert.equal(colourOf('alice'), colourOf('alice'))
    assert.equal(plain(personSpans('alice', { author: true })), ' A  alice  author ')
    assert.equal(plain(personSpans('app/codecov', { bot: true })), ' C  app/codecov  bot ')
  })
})

describe('where you are', () => {
  test('sections by the top line; the furthest down puts the last bar at the top', () => {
    assert.equal(sectionAt([10, 20], 0), -1)
    assert.equal(sectionAt([10, 20], 10), 0)
    assert.equal(sectionAt([10, 20], 25), 1)
    assert.equal(maxTop(100, [10, 90], 30), 91)
    assert.equal(maxTop(100, [10, 20], 30), 70)
    assert.equal(maxTop(5, [], 30), 0)
  })
  test('the chat area: the pinned bar, then the body; on a bar, the body starts under it', () => {
    const v = ready()
    let out = chatArea(v, 100, 20, NOW, acts(), '⠋')
    assert.equal(out.length, 20)
    assert.match(plain(out[0]!), /^ ◂ Overview +next src\/checkout\.ts ▸ $/)
    goFile(v, 1)
    out = chatArea(v, 100, 20, NOW, acts(), '⠋')
    assert.match(plain(out[0]!), /^ ◂ src\/cart\.ts · 2 of 5/)
    assert.match(plain(out[1]!), /⋯ line 21 ⋯/)
    assert.equal(currentFile(v), 1)
    v.top = v.layout!.bars[1]!
    out = chatArea(v, 100, 20, NOW, acts(), '⠋')
    assert.match(plain(out[1]!), /⋯ line 21 ⋯/)
  })
  test('a resize keeps the file you are in, as far down it', () => {
    const v = ready()
    chatArea(v, 100, 20, NOW, acts(), '⠋')
    goFile(v, 3)
    v.top += 2
    chatArea(v, 100, 20, NOW, acts(), '⠋')
    const at = v.top - v.layout!.bars[3]!
    chatArea(v, 60, 20, NOW, acts(), '⠋')
    assert.equal(currentFile(v), 3)
    assert.equal(v.top - v.layout!.bars[3]!, at)
  })
  test('the overview bar, narrow, and with no files', () => {
    const v = ready()
    assert.match(plain(overviewBar(v, 70, acts())), /^ ◂ Overview +▸ $/)
    v.files = []
    v.pr!.files = []
    assert.doesNotMatch(plain(overviewBar(v, 100, acts())), /next/)
    v.isRefreshing = true
    assert.match(plain(overviewBar(v, 100, acts())), /Overview · refreshing…/)
    const r = ready()
    r.isRefreshing = true
    assert.match(plain(fileBar(r, 0, 100, acts(), { pinned: true })), /\+14 −2 · refreshing…/)
  })
  test('a file bar\'s arrows and viewed box', () => {
    const log: string[] = []
    const v = ready()
    const first = fileBar(v, 0, 100, acts(log))
    first.find(s => s.text === ' ◂ ')!.action!()
    first.find(s => s.text === '☐ viewed')!.action!()
    first.find(s => s.text === ' ▸ ')!.action!()
    fileBar(v, 2, 100, acts(log)).find(s => s.text === ' ◂ ')!.action!()
    fileBar(v, 4, 100, acts(log)).find(s => s.text === ' ▸ ')!.action!()
    assert.deepEqual(log, ['overview', 'viewed 0', 'file 1', 'file 1'])
  })
})

describe('the header and the footer', () => {
  test('whole pieces drop as it narrows; a title too long is cut at a word', () => {
    const v = ready()
    const at = (w: number) => plain(bannerLine(v, w, acts()))
    assert.equal(at(160), '← back  PR #152 · Add discount codes   discount-codes → main · ✓ test  ✗ test (macos)  ● lint')
    assert.equal(at(90), '← back  PR #152 · Add discount codes   ✓ test  ✗ test (macos)  ● lint')
    assert.equal(at(65), '← back  PR #152 · Add discount codes   discount-codes → main')
    assert.equal(at(40), '← back  PR #152 · Add discount codes ')
    assert.equal(at(32), '← back  PR #152 · Add discount… ')
    assert.equal(at(30), '← back  PR #152 · Add… ')
    for (const w of [160, 90, 65, 40, 32, 30, 20]) assert.ok(cells(at(w)) <= w)
  })
  test('many checks are counted; loading and failed chips; a click on the chip opens the PR', () => {
    const log: string[] = []
    const v = ready({ statusCheckRollup: ['a', 'b', 'c', 'd'].map((name, i) => ({ __typename: 'CheckRun', name, status: i ? 'COMPLETED' : 'IN_PROGRESS', conclusion: i === 1 ? 'FAILURE' : i === 3 ? 'SKIPPED' : 'SUCCESS' })) })
    const b = bannerLine(v, 160, acts(log))
    assert.match(plain(b), /✓ 1 {2}✗ 1 {2}● 1 {2}○ 1$/)
    b.find(s => s.text.includes('PR #152'))!.action!()
    b[0]!.action!()
    assert.deepEqual(log, ['open https://github.com/acme/shop/pull/152', 'close'])
    const w = newView({ arg: '9', number: 9 }, '/tmp')
    assert.equal(plain(bannerLine(w, 80, acts())), '← back  PR #9 · loading… ')
    w.failed = { title: 'x', hint: 'y' }
    assert.equal(plain(bannerLine(w, 80, acts())), '← back  PR #9 · couldn\'t load ')
    assert.equal(plain(bannerLine(newView({ arg: '' }, '/tmp'), 80, acts())), '← back  PR of this branch · loading… ')
  })
  test('the footer drops whole hints from the end; Esc back stays', () => {
    const v = ready()
    assert.match(plain(footerLine(v, 120, false)), /^↑↓ move · \] first file · o overview · Ctrl\+P go to · g GitHub · r refresh +Esc back$/)
    assert.match(plain(footerLine(v, 50, false)), /^↑↓ move · \] files · o overview +Esc back$/)
    assert.match(plain(footerLine(v, 120, true)), /^↑↓ lines · \[ \] prev\/next file · v viewed · Ctrl\+P go to file · o overview · g GitHub/)
    assert.match(plain(footerLine(v, 10, true)), /^ +Esc back$/)
    v.picker = { q: '', at: 0 }
    assert.match(plain(footerLine(v, 120, true)), /^↑↓ choose · Enter go to it · Esc close/)
    assert.match(plain(footerLine(newView({ arg: '' }, '/tmp'), 80, false)), /^r try again +Esc back$/)
    assert.equal(plain(seenSpans([])), '◌ Claude hasn’t seen this PR')
    assert.equal(plain(row(10, [{ text: 'a' }], [{ text: 'b' }])), 'a        b')
  })
})

describe('the panel', () => {
  test('the PR, the overview, the files (where you are, viewed), the checks', () => {
    const v = ready()
    v.viewed.add('src/types.ts')
    chatArea(v, 100, 30, NOW, acts(), '⠋')
    const rows = panelRows(v, 34, 40, acts(), [{ text: '○ idle' }], NOW).map(plain)
    assert.match(rows[0]!, /^≡ PR #152 +○ idle$/)
    assert.equal(rows[1]!.trim(), 'Add discount codes')
    assert.match(rows[3]!, /^▸ Overview +o$/)
    assert.match(rows[4]!, /^Files +1 of 5 viewed$/)
    assert.match(rows[7]!, /^✓ src\/types\.ts +\+2 −0$/)
    assert.ok(rows.some(r => /^Checks +1 failed$/.test(r)))
    assert.ok(rows.some(r => /^ ● lint +running…$/.test(r)))
    goFile(v, 1)
    const r2 = panelRows(v, 26, 40, acts(), [{ text: '○ idle' }], NOW).map(plain)
    assert.match(r2.find(r => r.includes('cart.ts'))!, /^▸ cart\.ts +\+6 −1$/)
    assert.ok(r2.some(r => r.includes('checkout.test.ts')))
  })
  test('many files: a window around the one you are in; clicks go to it', () => {
    const files = Array.from({ length: 40 }, (_, i) => ({ path: `f${i}.ts`, additions: 1, deletions: 0 }))
    const diff = files.map(f => `--- a/${f.path}\n+++ b/${f.path}\n@@ -1 +1,2 @@\n x\n+y\n`).join('')
    const v = ready({ files, statusCheckRollup: [] }, diff)
    chatArea(v, 100, 30, NOW, acts(), '⠋')
    goFile(v, 20)
    const log: string[] = []
    const rows = panelRows(v, 34, 30, acts(log), [], NOW)
    const text = rows.map(plain)
    assert.ok(text.length <= 30, `${text.length} rows`)
    assert.ok(text.some(r => /↑ \d+ more/.test(r)))
    assert.ok(text.some(r => /↓ \d+ more/.test(r)))
    assert.ok(text.some(r => r.startsWith('▸ f20.ts')))
    assert.ok(text.some(r => /^Checks +none$/.test(r)))
    rows.find(r => plain(r).startsWith('▸ f20.ts'))!.find(s => s.action)!.action!()
    rows[3]!.find(s => s.action)!.action!()
    assert.deepEqual(log, ['file 20', 'overview'])
  })
  test('while loading, and with no PR', () => {
    const v = newView({ arg: '5', number: 5 }, '/tmp')
    assert.deepEqual(panelRows(v, 30, 20, acts(), [], NOW).map(plain).map(s => s.trim()).slice(0, 2), ['≡ PR #5', 'loading…'])
    const r = ready()
    r.files = undefined
    assert.ok(panelRows(r, 30, 20, acts(), [], NOW).map(plain).some(s => s.trim() === 'loading…'))
  })
})

describe('Ctrl+P: the file picker', () => {
  test('fuzzy: a run in the name first, then anywhere, then the letters in order', () => {
    assert.deepEqual(fuzzy('src/checkout.ts', 'che')!.at, [4, 5, 6])
    assert.ok(fuzzy('src/checkout.ts', 'che')!.score > fuzzy('check/a.ts', 'che')!.score)
    assert.ok(fuzzy('check/a.ts', 'che')!.score > fuzzy('src/c_h_e.ts', 'che')!.score)
    assert.deepEqual(fuzzy('src/cart.ts', 'sct')!.at, [0, 2, 7])
    assert.equal(fuzzy('src/cart.ts', 'zz'), undefined)
    assert.deepEqual(fuzzy('x', ''), { score: 0, at: [] })
  })
  test('the box: the query, the matches marked, those that don\'t match named', () => {
    const v = ready()
    v.picker = { q: 'che', at: 0 }
    assert.deepEqual(pickerMatches(v).map(m => m.i), [0, 4])
    const box = pickerBox(v, 70, 20, acts()).map(plain)
    assert.match(box[0]!, /^╭─ Go to file ─+ Ctrl\+P ─╮$/)
    assert.match(box[1]!, /│ ⌕ che▍ +2 of 5 files │/)
    assert.match(box[4]!, /│ ▸ src\/checkout\.ts +\+14 −2 {2}☐ +│/)
    assert.match(box[6]!, /3 more don’t match: cart\.ts, types\.ts, discounts\.ts/)
    assert.ok(box.every(l => cells(l) === 74))
    const marked = pickerBox(v, 70, 20, acts())[4]!.filter(s => s.style?.underline).map(s => s.text)
    assert.deepEqual(marked, ['che'])
    v.picker = { q: 'zzz', at: 3 }
    assert.ok(pickerBox(v, 70, 20, acts()).map(plain).some(l => l.includes('No file matches.')))
  })
  test('drawn over the chat area, dimmed under it; a wide character its edge cuts becomes a space', () => {
    const v = ready()
    v.picker = { q: '', at: 0 }
    const out = chatArea(v, 100, 24, NOW, acts(), '⠋')
    assert.ok(out.some(l => plain(l).includes('╭─ Go to file')))
    assert.ok(out[0]!.every(s => s.style?.fg === 240 && !s.action))
    const o = overlay([[{ text: 'ab好cd' }]], [[{ text: 'X' }]], 0, 3, 6)
    assert.equal(plain(o[0]!), 'ab Xcd')
  })
})

describe('keys', () => {
  function io(v: View, log: string[]): KeyIo {
    return {
      ...acts(log),
      goFile: i => (goFile(v, i), log.push(`file ${i}`)),
      goOverview: () => ((v.top = 0), log.push('overview')),
      toast: t => log.push(`toast ${t}`),
      refresh: () => log.push('refresh'),
      saveWriting: () => log.push('save'),
      cancelWriting: () => log.push('cancel'),
      answer: y => log.push(`answer ${y}`),
      viewedPath: '/dev/null/x',
    }
  }
  const none = { permission: false, ask: false }
  test('[ ] o, scrolling, Home and End; the app keeps Ctrl+C and Shift+Tab', () => {
    const v = ready()
    chatArea(v, 100, 20, NOW, acts(), '⠋')
    const log: string[] = []
    const key = (k: string) => reviewKey(v, k, io(v, log), none)
    key(']')
    assert.equal(currentFile(v), 0)
    key(']]')
    assert.equal(currentFile(v), 2)
    key('[')
    assert.equal(currentFile(v), 1)
    key('[')
    key('[')
    assert.equal(currentFile(v), -1)
    key('[')
    assert.ok(log.includes('toast This is the overview: ] goes to the first file.'))
    key('\x1b[B')
    assert.equal(v.top, 1)
    key('\x1b[6~')
    assert.equal(v.top, 1 + v.rows - 2)
    key('\x1b[5~')
    key('\x1b[A')
    assert.equal(v.top, 0)
    key('\x1b[F')
    assert.equal(currentFile(v), 4)
    key(']')
    assert.ok(log.includes('toast That\'s the last file.'))
    key('o')
    assert.equal(v.top, 0)
    key('\x1b[F')
    key('\x1b[H')
    assert.equal(v.top, 0)
    assert.equal(reviewKey(v, '\x03', io(v, log), none), false)
    assert.equal(reviewKey(v, '\x1b[Z', io(v, log), none), false)
    assert.equal(reviewKey(v, 'y', io(v, log), { permission: true, ask: false }), false)
    assert.equal(reviewKey(v, '2', io(v, log), { permission: false, ask: true }), false)
    assert.equal(reviewKey(v, 'x', io(v, log), none), true)
    key('\x1b')
    assert.ok(log.includes('close'))
  })
  test('v, g, r; and before the PR has loaded', () => {
    const v = ready()
    chatArea(v, 100, 20, NOW, acts(), '⠋')
    const log: string[] = []
    const key = (k: string) => reviewKey(v, k, io(v, log), none)
    key('v')
    assert.ok(log.some(l => l.startsWith('toast v marks the file you are in')))
    key(']v')
    assert.ok(log.includes('viewed 0'))
    key('g')
    assert.ok(log.includes('open https://github.com/acme/shop/pull/152'))
    key('r')
    assert.ok(log.includes('refresh'))
    v.isRefreshing = true
    key('r')
    assert.ok(log.includes('toast Already loading.'))
    const w = newView({ arg: '' }, '/tmp')
    const wlog: string[] = []
    for (const k of [']', 'g', 'v', '\x10']) reviewKey(w, k, io(w, wlog), none)
    assert.deepEqual(wlog.filter(l => l.startsWith('toast')), ['toast The PR is still loading.', 'toast The PR is still loading.', 'toast No files yet.', 'toast The PR is still loading.'])
  })
  test('the picker: type, Backspace, ↑↓, Enter goes; Esc and Ctrl+P close it', () => {
    const v = ready()
    chatArea(v, 100, 24, NOW, acts(), '⠋')
    const log: string[] = []
    const key = (k: string) => reviewKey(v, k, io(v, log), none)
    key('\x10')
    assert.deepEqual(v.picker, { q: '', at: 0 })
    key('d')
    key('i')
    key('x')
    key('\x7f')
    assert.equal(v.picker!.q, 'di')
    key('\x1b[B')
    key('\x1b[A')
    key('\r')
    assert.equal(v.picker, undefined)
    assert.equal(currentFile(v), 3)
    key('\x10')
    key('\x1b')
    assert.equal(v.picker, undefined)
    assert.ok(!log.includes('close'))
    key('\x10')
    key('\x10')
    assert.equal(v.picker, undefined)
  })
  test('toggleViewed: kept on disk, the file folds, the place stays on it', () => {
    const dir = tmp()
    const path = join(dir, 'reviews.json')
    const v = ready()
    chatArea(v, 100, 20, NOW, acts(), '⠋')
    goFile(v, 1)
    assert.equal(toggleViewed(v, 1, path), '')
    assert.deepEqual([...loadViewed(path, 'acme/shop#152@abc123')], ['src/cart.ts'])
    chatArea(v, 100, 20, NOW, acts(), '⠋')
    assert.equal(currentFile(v), 1)
    assert.match(plain(chatArea(v, 100, 20, NOW, acts(), '⠋')[0]!), /folded/)
    toggleViewed(v, 1, path)
    assert.equal(loadViewed(path, 'acme/shop#152@abc123').size, 0)
    assert.equal(toggleViewed(v, 9, path), '')
    assert.match(toggleViewed(v, 0, join(path, 'x', 'y.json')), /Couldn't save/)
  })
})

describe('load: the PR through gh, in the background', () => {
  const fake = (answers: Record<string, { ok: boolean; stdout?: string; stderr?: string; missing?: boolean }>, calls: string[][] = []): Gh => async args => {
    calls.push(args)
    const a = answers[`${args[0]} ${args[1]}`] ?? { ok: false, stderr: 'not asked for in this test' }
    return { ok: a.ok, stdout: a.stdout ?? '', stderr: a.stderr ?? '', ...(a.missing ? { missing: true } : {}) }
  }
  test('the overview, then the diff; viewed files of this head commit; a refresh keeps your place', async () => {
    const dir = tmp()
    const path = join(dir, 'reviews.json')
    saveViewed(path, 'acme/shop#152@abc123', new Set(['src/types.ts']))
    const v = newView({ arg: '152', number: 152 }, dir)
    const calls: string[][] = []
    let draws = 0
    const gh = fake({ 'pr view': { ok: true, stdout: JSON.stringify(prJson(NOW)) }, 'pr diff': { ok: true, stdout: PR_DIFF }, 'api graphql': { ok: true, stdout: JSON.stringify(talkJson(NOW)) }, 'run view': { ok: true, stdout: RUN_LOG } }, calls)
    await load(v, { gh, viewedPath: path, draw: () => draws++ })
    assert.deepEqual(calls[0]!.slice(0, 4), ['pr', 'view', '152', '--json'])
    // The comments, the failing check's log and the diff, at once.
    assert.deepEqual(calls.slice(1).map(c => c.slice(0, 2).join(' ')).sort(), ['api graphql', 'pr diff', 'run view'])
    assert.ok(calls.some(c => c.join(' ') === 'pr diff https://github.com/acme/shop/pull/152 --color=never'))
    assert.ok(calls.some(c => c.join(' ') === 'run view 2 --log-failed --job 3 -R acme/shop'))
    // Drawn: loading, the overview, the comments, the log, the diff.
    assert.equal(draws, 5)
    assert.equal(v.talk!.threads.length, 4)
    const got = v.logs.get('https://github.com/acme/shop/actions/runs/2/job/3') as { lines: string[]; step: string; all: string[]; at: number }
    assert.deepEqual(got.lines, ['FAIL test/checkout.test.ts › keeps a code through its last day', '  Expected: false   Received: true', '  at test/checkout.test.ts:24:41'])
    assert.equal(got.step, 'npm test')
    // The whole log too (blank lines off), and where its failure starts: for ? explain failure.
    assert.equal(got.all.length, 8)
    assert.equal(got.all[got.at], 'FAIL test/checkout.test.ts › keeps a code through its last day')
    assert.deepEqual([...v.viewed], ['src/types.ts'])
    assert.equal(v.files!.length, 5)
    chatArea(v, 100, 20, NOW, acts(), '⠋')
    goFile(v, 3)
    v.top += 2
    chatArea(v, 100, 20, NOW, acts(), '⠋')
    // Refreshed with a new file before it: still in src/discounts.ts, as far down.
    const more = prJson(NOW, { files: [{ path: 'a.ts', additions: 1, deletions: 0 }, ...prJson(NOW).files] })
    const gh2 = fake({ 'pr view': { ok: true, stdout: JSON.stringify(more) }, 'pr diff': { ok: true, stdout: `--- /dev/null\n+++ b/a.ts\n@@ -0,0 +1 @@\n+x\n${PR_DIFF}` } })
    const loading = load(v, { gh: gh2, viewedPath: path, draw: () => {} })
    assert.equal(v.isRefreshing, true)
    await loading
    chatArea(v, 100, 20, NOW, acts(), '⠋')
    assert.equal(files(v)[currentFile(v)]!.path, 'src/discounts.ts')
    assert.equal(v.top - v.layout!.bars[currentFile(v)]!, 3)
  })
  test('gh failing: the reason; a refresh that fails keeps what it had; a diff that fails', async () => {
    const v = newView({ arg: '' }, '/tmp')
    await load(v, { gh: fake({ 'pr view': { ok: false, missing: true } }), viewedPath: '/dev/null/x', draw: () => {} })
    assert.match(v.failed!.title, /isn't installed/)
    assert.equal(v.isLoading, false)
    const b = newView({ arg: '' }, '/tmp')
    await load(b, { gh: fake({ 'pr view': { ok: true, stdout: 'nope' } }), viewedPath: '/dev/null/x', draw: () => {} })
    assert.match(b.failed!.title, /isn't a pull request/)
    const r = newView({ arg: '152', number: 152 }, '/tmp')
    await load(r, { gh: fake({ 'pr view': { ok: true, stdout: JSON.stringify(prJson(NOW)) }, 'pr diff': { ok: false, stderr: 'HTTP 406: too big\nmore' } }), viewedPath: '/dev/null/x', draw: () => {} })
    assert.equal(r.diffFailed, 'HTTP 406: too big')
    assert.equal(r.files!.length, 5)
    await load(r, { gh: fake({ 'pr view': { ok: false, stderr: 'error connecting to api.github.com' } }), viewedPath: '/dev/null/x', draw: () => {} })
    assert.ok(r.pr)
    assert.match(r.diffFailed!, /error connecting/)
    assert.equal(r.failed, undefined)
    const g = newView({ arg: '152', number: 152 }, '/tmp')
    await load(g, { gh: fake({ 'pr view': { ok: true, stdout: JSON.stringify(prJson(NOW)) }, 'pr diff': { ok: true, stdout: 'not a diff at all' } }), viewedPath: '/dev/null/x', draw: () => {} })
    assert.match(g.diffFailed!, /isn't a diff/)
    const m = newView({ arg: '152', number: 152 }, '/tmp')
    await load(m, { gh: fake({ 'pr view': { ok: true, stdout: JSON.stringify(prJson(NOW)) }, 'pr diff': { ok: false, missing: true } }), viewedPath: '/dev/null/x', draw: () => {} })
    assert.match(m.diffFailed!, /isn't there any more/)
    const e = newView({ arg: '152', number: 152 }, '/tmp')
    await load(e, { gh: fake({ 'pr view': { ok: true, stdout: JSON.stringify(prJson(NOW, { files: [] })) }, 'pr diff': { ok: true, stdout: '' } }), viewedPath: '/dev/null/x', draw: () => {} })
    assert.deepEqual(e.files, [])
    assert.equal(e.diffFailed, undefined)
  })
  test('ghRunner: gh missing, gh failing, gh answering', async () => {
    const dir = tmp()
    assert.equal((await ghRunner(join(dir, 'no-gh'))([], dir)).missing, true)
    writeFileSync(join(dir, 'gh'), '#!/bin/sh\n[ "$1" = ok ] && { echo "out $GH_PROMPT_DISABLED"; exit 0; }\necho bad >&2; exit 1\n', { mode: 0o755 })
    assert.deepEqual(await ghRunner(join(dir, 'gh'))(['ok'], dir), { ok: true, stdout: 'out 1\n', stderr: '' })
    assert.deepEqual(await ghRunner(join(dir, 'gh'))(['no'], dir), { ok: false, stdout: '', stderr: 'bad\n' })
  })
})

