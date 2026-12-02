// /review's conversation (app/review-talk.ts, and where review.ts puts it): the comments, reviews and
// threads as gh's GraphQL gives them, page by page; a failing check's log and the lines that show the
// failure; each comment drawn, folded to a row or open; threads under their lines (LEFT and RIGHT),
// outdated ones at their file's top; the conversation's earlier comments and bots folded; c, C, n, N;
// the panel's threads, the header's count and the footer's keys.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { bannerLine, chatArea, fileBar, foldAll, footerLine, goUnit, layout, load, mergeFiles, newView, panelRows, parsePr, reviewKey, stepUnit, threadsInOrder, toggleViewed } from '../../app/review.ts'
import type { Acts, Gh, KeyIo, View } from '../../app/review.ts'
import { bodyLines, conversation, cut, failureLines, fetchLog, fetchTalk, gist, logLines, noteHead, noteOf, parseTalkPage, repoOf, runOf, shutRow, stateSpans, threadOf } from '../../app/review-talk.ts'
import type { Note } from '../../app/review-talk.ts'
import { parsePatch } from '../../app/patch.ts'
import { lineCells } from '../../app/text.ts'
import type { Line } from '../../app/text.ts'
import { prJson, PR_DIFF, ROUND, RUN_LOG, talkJson, talkJson2 } from '../e2e/fake-gh.ts'

const plain = (l: Line) => l.map(s => s.text).join('')
const NOW = Date.parse('2026-12-01T12:00:00Z')
const JOB = 'https://github.com/acme/shop/actions/runs/2/job/3'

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

/** The test PR, its diff, its comments and threads (both pages) and the failing check's log, loaded. */
function ready(): View {
  const v = newView({ arg: '152', number: 152 }, '/tmp')
  v.pr = parsePr(JSON.stringify(prJson(NOW)))
  v.files = mergeFiles(v.pr.files, parsePatch(PR_DIFF))
  v.isLoading = false
  const a = parseTalkPage(JSON.stringify(talkJson(NOW)))
  const b = parseTalkPage(JSON.stringify(talkJson2(NOW)))
  v.talk = { comments: conversation(a.comments, a.reviews), threads: [...a.threads, ...b.threads] }
  v.logs.set(JOB, failureLines(logLines(RUN_LOG)))
  return v
}
const texts = (v: View, w = 110) => layout(v, w, NOW, acts()).lines.map(plain)
const at = (v: View, key: string) => v.layout!.units.find(u => u.key === key)!
const sec = (ls: string[], from: RegExp, to?: RegExp) => {
  const i = ls.findIndex(l => from.test(l))
  const j = to ? ls.findIndex((l, k) => k > i && to.test(l)) : ls.length
  return ls.slice(i, j)
}

describe('what gh gives', () => {
  test('a page: comments, reviews, threads, and where each goes on', () => {
    const p = parseTalkPage(JSON.stringify(talkJson(NOW, { threadsNext: 'P2' })))
    assert.equal(p.comments.length, 5)
    assert.deepEqual(p.next, { threads: 'P2' })
    const bot = p.comments.find(c => c.login === 'codecov')!
    assert.equal(bot.isBot, true)
    assert.equal(p.reviews[1]!.state, 'CHANGES_REQUESTED')
    assert.deepEqual(p.threads.map(t => [t.id, t.path, t.line, t.side, t.isResolved, t.notes.length]), [
      ['T1', 'src/checkout.ts', 12, 'RIGHT', true, 2],
      ['T2', 'src/checkout.ts', 18, 'RIGHT', false, 2],
      ['T3', 'src/checkout.ts', 45, 'RIGHT', false, 3],
      ['T4', 'src/cart.ts', 22, 'LEFT', false, 1],
    ])
    assert.throws(() => parseTalkPage('{"errors":[{"message":"Could not resolve to a PullRequest"}]}'), /Could not resolve/)
    assert.throws(() => parseTalkPage('{}'), /no pull request/)
  })
  test('bots by their type or [bot]; a thread without comments dropped; ids made up when missing', () => {
    assert.deepEqual(noteOf({ author: { login: 'dependabot[bot]' }, body: 'a\r\nb', createdAt: 'x', url: 'u' }), { login: 'dependabot', isBot: true, body: 'a\nb', at: 'x', url: 'u' })
    assert.equal(noteOf({}).login, 'ghost')
    assert.equal(noteOf({ author: { login: 'renovate', __typename: 'Bot' } }).isBot, true)
    assert.equal(noteOf({ author: { login: 'bob' }, submittedAt: 'y' }, 'APPROVED').at, 'y')
    const th = threadOf({ path: 'a.ts', originalLine: 3, comments: { totalCount: 150, nodes: [{ author: { login: 'bob' }, url: 'u1' }] } })
    assert.equal(th.id, 'a.ts:3:u1')
    assert.equal(th.total, 150)
    assert.equal(th.line, null)
    const p = parseTalkPage(JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes: [{ id: 'x', path: 'a', comments: { nodes: [] } }] } } } } }))
    assert.deepEqual(p.threads, [])
  })
  test('the conversation: reviews with words only, oldest first', () => {
    const n = (at: string, body = 'x', state?: string): Note => ({ login: 'a', isBot: false, body, at, url: at, ...(state ? { state } : {}) })
    const c = conversation([n('3'), n('1')], [n('2', ' ', 'APPROVED'), n('4', 'ok', 'APPROVED'), n('0', 'draft', 'PENDING'), n('1', 'same time', 'COMMENTED')])
    assert.deepEqual(c.map(x => x.at), ['1', '1', '3', '4'])
  })
  test('fetchTalk: every page, only the connections that have more; GitHub Enterprise; its errors', async () => {
    const calls: string[][] = []
    const gh: Gh = async args => {
      calls.push(args)
      return { ok: true, stdout: JSON.stringify(args.includes('threads=P2') ? talkJson2(NOW) : talkJson(NOW, { threadsNext: 'P2' })), stderr: '' }
    }
    const got = await fetchTalk(gh, { url: 'https://github.com/acme/shop/pull/152', number: 152 }, '/tmp')
    assert.ok(!('error' in got))
    assert.equal(got.threads.length, 5)
    assert.equal(got.comments.length, 6)
    assert.equal(calls.length, 2)
    const first = calls[0]!.join(' ')
    assert.match(first, /^api graphql -f query=query\(/)
    assert.match(first, /-f owner=acme -f name=shop -F number=152 -F c=true -F r=true -F t=true$/)
    assert.match(calls[1]!.join(' '), /-F c=false -F r=false -F t=true -f threads=P2$/)
    const ghe: string[][] = []
    await fetchTalk(async a => (ghe.push(a), { ok: true, stdout: JSON.stringify(talkJson2(NOW)), stderr: '' }), { url: 'https://git.example.com/acme/shop/pull/7', number: 7 }, '/tmp')
    assert.deepEqual(ghe[0]!.slice(0, 4), ['api', 'graphql', '--hostname', 'git.example.com'])
    assert.deepEqual(await fetchTalk(gh, { url: '', number: 1 }, '/tmp'), { error: 'The PR has no link to ask GitHub about.' })
    const fail = (r: { ok: boolean; stdout?: string; stderr?: string; missing?: boolean }): Gh => async () => ({ stdout: '', stderr: '', ...r })
    const url = { url: 'https://github.com/acme/shop/pull/152', number: 152 }
    assert.deepEqual(await fetchTalk(fail({ ok: false, stderr: 'gh: API rate limit exceeded\nmore' }), url, '/tmp'), { error: 'API rate limit exceeded' })
    assert.deepEqual(await fetchTalk(fail({ ok: false, missing: true }), url, '/tmp'), { error: 'gh isn\'t there any more.' })
    assert.deepEqual(await fetchTalk(fail({ ok: false }), url, '/tmp'), { error: 'gh api graphql failed' })
    assert.match((await fetchTalk(fail({ ok: true, stdout: 'nope' }), url, '/tmp') as { error: string }).error, /^GitHub's answer had no comments in it/)
    assert.equal(repoOf('https://github.com/a/b/issues/1'), undefined)
  })
})

describe('a failing check\'s log', () => {
  test('runOf: a GitHub Actions run and job from the link', () => {
    assert.deepEqual(runOf(JOB), { run: '2', job: '3' })
    assert.deepEqual(runOf('https://github.com/a/b/actions/runs/9'), { run: '9' })
    assert.equal(runOf('https://ci.example.com/build/1'), undefined)
    assert.equal(runOf(undefined), undefined)
  })
  test('logLines: job, step and time off, colours off; one job\'s lines when named', () => {
    const text = 'build\tsetup\t2026-11-30T10:00:00.1Z \x1b[31mred\x1b[0m\nlint\trun\t2026-11-30T10:00:01Z other\nplain line\n'
    assert.deepEqual(logLines(text, 'build'), [{ step: 'setup', text: 'red' }])
    assert.deepEqual(logLines(text, 'nope').map(l => l.text), ['red', 'other', 'plain line', ''])
  })
  const lines = (...ls: string[]) => ls.map(text => ({ step: 'test', text }))
  test('the failure: FAIL and what was expected and received, where', () => {
    assert.deepEqual(failureLines(logLines(RUN_LOG)), { lines: ['FAIL test/checkout.test.ts › keeps a code through its last day', '  Expected: false   Received: true', '  at test/checkout.test.ts:24:41'], step: 'npm test', at: 3 })
  })
  test('TAP\'s not ok, ✗, an AssertionError, a Python traceback; the common indent off', () => {
    assert.deepEqual(failureLines(lines('ok 1 - adds', 'not ok 2 - removes', '  ---', '  expected: 2', '  actual: 3', '  ...', 'ok 3')).lines, ['not ok 2 - removes', '  expected: 2', '  actual: 3'])
    assert.deepEqual(failureLines(lines('    ✓ one', '    ✗ two', '      AssertionError: 1 == 2', '      at file.js:3:4', '      at more.js:1:1', '      at even.js:1:1')).lines, ['✗ two', '  AssertionError: 1 == 2', '  at file.js:3:4', '  at more.js:1:1'])
    assert.deepEqual(failureLines(lines('Traceback (most recent call last):', '  File "t.py", line 3', 'ValueError: bad')).lines, ['Traceback (most recent call last):', '  File "t.py", line 3', 'ValueError: bad'])
  })
  test('only a weak sign (an error:), then the lines after it to make two', () => {
    assert.deepEqual(failureLines(lines('Compiling', 'error: could not compile `shop`', 'warning: build failed, waiting', '##[error]Process completed with exit code 101.')).lines, ['error: could not compile `shop`', 'warning: build failed, waiting'])
  })
  test('no sign at all: the last three lines before it gave up; nothing: no lines', () => {
    assert.deepEqual(failureLines(lines('##[group]Run make', 'one', 'two', 'three', 'four', '##[error]Process completed with exit code 2.')).lines, ['two', 'three', 'four'])
    assert.deepEqual(failureLines([]), { lines: [], at: 0 })
  })
  test('fetchLog: the job\'s log through gh; gh failing; not an Actions check; a log with nothing in it', async () => {
    const calls: string[][] = []
    const ok: Gh = async a => (calls.push(a), { ok: true, stdout: RUN_LOG, stderr: '' })
    const got = await fetchLog(ok, 'https://github.com/acme/shop/pull/152', { name: 'test (macos)', url: JOB }, '/tmp')
    assert.equal('lines' in got && got.lines.length, 3)
    assert.deepEqual(calls[0], ['run', 'view', '2', '--log-failed', '--job', '3', '-R', 'acme/shop'])
    await fetchLog(ok, 'https://git.example.com/acme/shop/pull/1', { name: 'x', url: 'https://git.example.com/acme/shop/actions/runs/5' }, '/tmp')
    assert.deepEqual(calls[1], ['run', 'view', '5', '--log-failed', '-R', 'git.example.com/acme/shop'])
    assert.deepEqual(await fetchLog(async () => ({ ok: false, stdout: '', stderr: 'HTTP 410: logs have expired' }), 'https://github.com/a/b/pull/1', { name: 'x', url: JOB }, '/tmp'), { error: 'Couldn\'t fetch the log: HTTP 410: logs have expired' })
    assert.deepEqual(await fetchLog(async () => ({ ok: false, stdout: '', stderr: '', missing: true }), 'https://github.com/a/b/pull/1', { name: 'x', url: JOB }, '/tmp'), { error: 'Couldn\'t fetch the log' })
    assert.deepEqual(await fetchLog(ok, 'https://github.com/a/b/pull/1', { name: 'x', url: 'https://ci.example.com/1' }, '/tmp'), { error: 'Not a GitHub Actions check: no log to show.' })
    assert.deepEqual(await fetchLog(async () => ({ ok: true, stdout: '\n', stderr: '' }), 'https://github.com/a/b/pull/1', { name: 'x', url: JOB }, '/tmp'), { error: 'The log has no lines that say what failed.' })
  })
})

describe('a comment drawn', () => {
  const o = { author: 'alice', now: NOW, since: () => '2h ago' }
  const bob: Note = { login: 'bob', isBot: false, body: ROUND, at: 'x', url: 'u' }
  test('gist: the Markdown marks off, a suggestion named; cut at a word with …', () => {
    assert.equal(gist('## Head\n> quoted **bold** `code` [link](http://x) ![img](y)\n- item\n<!-- hidden -->\n```suggestion\nx\n```\n```ts\nconst a = 1\n```'), 'Head quoted bold code link img item (suggested change) const a = 1')
    assert.equal(cut('short', 10), 'short')
    assert.equal(cut('Rounding tax and total separately', 20), 'Rounding tax and…')
    assert.equal(cut('Averyveryverylongword and more', 12), 'Averyveryve…')
    assert.equal(cut('abc', 1), '…')
    assert.equal(cut('abc', 0), '')
  })
  test('a folded one: ▸, the person, ✓ resolved, +n replies, the first words; selected, c unfold at the right', () => {
    assert.equal(plain(shutRow(bob, 2, 80, o)), `▸  B  bob  +2 replies  ${cut(ROUND, 80 - 25)}`)
    assert.equal(plain(shutRow(bob, 1, 60, o, { isResolved: true })), `▸  B  bob  ✓ resolved  +1 reply  ${cut(ROUND, 60 - 34)}`)
    const sel = shutRow(bob, 0, 70, o, { right: [{ text: 'c unfold' }] })
    assert.equal(lineCells(sel), 70)
    assert.match(plain(sel), /…\s+c unfold$/)
    // No room for words: none.
    assert.equal(plain(shutRow(bob, 0, 12, o)), '▸  B  bob  ')
  })
  test('the head: the author tag, a bot\'s, a review\'s state, the time', () => {
    assert.equal(plain(noteHead({ ...bob, login: 'alice' }, o)), ' A  alice  author  · 2h ago')
    assert.equal(plain(noteHead({ ...bob, login: 'codecov', isBot: true, at: '' }, o)), ' C  codecov  bot ')
    assert.equal(plain(noteHead({ ...bob, state: 'CHANGES_REQUESTED' }, o)), ' B  bob  ✎ changes requested · 2h ago')
    assert.deepEqual(stateSpans('APPROVED').map(s => s.text), ['  ✓ approved'])
    assert.deepEqual(stateSpans('DISMISSED').map(s => s.text), ['  dismissed'])
    assert.deepEqual(stateSpans('COMMENTED'), [])
  })
  test('the body as Markdown, plain words white; a suggestion as a small diff of what it replaces', () => {
    const b = bodyLines({ ...bob, body: 'See `x` and **this**:\n\n- one\n- two' }, 40)
    assert.deepEqual(b.map(plain).map(s => s.trimEnd()), ['See x and this:', '', '• one', '• two'])
    assert.equal(b[0]![0]!.style?.fg, 255)
    const s = bodyLines({ ...bob, body: 'trim only:\n```suggestion\n  const key = input.trim()\n```' }, 60, 'src/checkout.ts', { from: 12, lines: ['  const key = input.trim().toUpperCase()'] }).map(plain)
    assert.ok(s.includes('suggested change'))
    assert.ok(s.some(l => /12 - {3}const key = input\.trim\(\)\.toUpperCase\(\)/.test(l)), s.join('\n'))
    assert.ok(s.some(l => /12 \+ {3}const key = input\.trim\(\)/.test(l)))
    // Without the lines it replaces: only what it offers.
    const bare = bodyLines({ ...bob, body: '```suggestion\nx = 1\n' }, 60).map(plain)
    assert.ok(bare.some(l => /1 \+ x = 1/.test(l)), bare.join('\n'))
    assert.ok(!bare.some(l => / - /.test(l)))
    assert.deepEqual(bodyLines({ ...bob, body: '  ' }, 40).map(plain), ['(no words)'])
  })
})

describe('threads in the files', () => {
  test('each under its line, RIGHT by the new number, LEFT by the old; outdated folded at the file\'s top', () => {
    const v = ready()
    const ls = texts(v)
    const co = sec(ls, /◂ src\/checkout\.ts/, /◂ src\/cart\.ts/)
    const after = (re: RegExp) => co[co.findIndex(l => re.test(l)) + 1]!
    assert.match(after(/^ 12 \+ {3}const key/), /^ {6}▸ {2}C {2}carol {2}✓ resolved {2}\+1 reply {2}nit: codes from the admin sheet/)
    // An open one: a blank row, ▾ on its first head, the rule down its left, the replies.
    const i18 = co.findIndex(l => /^ 18 \+/.test(l))
    assert.deepEqual(co.slice(i18 + 1, i18 + 7).map(l => l.trimEnd()), ['', '      ▾  B  bob · 2h ago', '      │     This breaks when the code is expired; we should check validUntil.', '      │', '      │  A  alice  author  · 1h ago', '      │     Good catch. Is validUntil inclusive, or does the code end at midnight?'])
    // Then its actions, under a blank row.
    assert.deepEqual(co.slice(i18 + 7, i18 + 10).map(l => l.trimEnd()), ['      │', '      │     ? explain · ✎ fix it · ↩ draft a reply · ✓ resolve', '      │'])
    assert.match(co[i18 + 10]!, /^ 19 \+ }/)
    assert.match(sec(co, /^ 45 \+/)[2]!, /▾ {2}B {2}bob · 50m ago/)
    const cart = sec(ls, /◂ src\/cart\.ts/, /◂ src\/types\.ts/)
    const left = cart.findIndex(l => /^ 22 - {3}return/.test(l))
    assert.match(cart[left + 2]!, /▾ {2}C {2}carol · 2h ago/)
    assert.match(cart[left + 7]!, /^ 22 \+ {3}const items/)
    const types = sec(ls, /◂ src\/types\.ts/, /◂ src\/discounts\.ts/)
    assert.match(types[1]!, /^ {5}▸ {2}B {2}bob {2}outdated · line 5 {2}Should codeError live on the cart at all\?/)
    assert.match(types[2]!, /⋯ line 4 ⋯/)
    // The bars count them.
    assert.match(co[0]!, /◂ src\/checkout\.ts · 1 of 5 · \+14 −2 · 💬3 +☐ viewed ▸/)
    assert.match(cart[0]!, /· \+6 −1 · 💬1/)
    assert.ok(!ls.find(l => /src\/discounts\.ts · 4 of 5/.test(l))!.includes('💬'))
    // In the order they show, each a unit.
    assert.deepEqual(v.layout!.units.map(u => u.key), ['earlier', 'c:https://github.com/acme/shop/pull/152#issuecomment-4', 'c:https://github.com/acme/shop/pull/152#pullrequestreview-2', 'c:https://github.com/acme/shop/pull/152#discussion_c6', 'new', 't:T1', 't:T2', 't:T3', 't:T4', 't:T5'])
  })
  test('a thread\'s line not in the diff, one on the whole file, one on a file with no diff, one on a file gone', () => {
    const v = ready()
    const base = v.talk!.threads[1]!
    v.talk!.threads = [
      { ...base, id: 'A', line: 99, originalLine: 99 },
      { ...base, id: 'B', line: null, originalLine: null },
      { ...base, id: 'C', path: 'gone.ts' },
      { ...base, id: 'D', path: 'src/types.ts', line: 5, side: 'RIGHT' },
    ]
    v.files = mergeFiles(v.pr!.files, parsePatch(PR_DIFF)!.filter(p => p.path !== 'src/types.ts'))
    const ls = texts(v)
    const co = sec(ls, /◂ src\/checkout\.ts/, /◂ src\/cart\.ts/)
    assert.match(co[1]!, /▸ {2}B {2}bob {2}on the file {2}\+1 reply/)
    assert.match(co[2]!, /▸ {2}B {2}bob {2}outdated · line 99 {2}\+1 reply/)
    const types = sec(ls, /◂ src\/types\.ts/, /◂ src\/discounts\.ts/)
    assert.match(types[1]!, /^ {2}▸ {2}B {2}bob {2}outdated · line 5/)
    assert.match(types[2]!, /No changes to show here/)
    const end = ls.findIndex(l => l.includes('On files no longer in the PR'))
    assert.ok(end > 0)
    assert.match(ls[end + 1]!, /^ {2}▸ {2}B {2}bob {2}gone\.ts:18/)
    assert.equal(threadsInOrder(v).at(-1)!.path, 'gone.ts')
  })
  test('a viewed file folds with its threads; its bar still counts them; going to one opens it', () => {
    const v = ready()
    chatArea(v, 110, 30, NOW, acts(), '⠋')
    toggleViewed(v, 0, '/dev/null/x')
    const ls = texts(v)
    assert.match(ls.find(l => l.includes('src/checkout.ts · 1 of 5'))!, /▸ src\/checkout\.ts · 1 of 5 · \+14 −2 · 💬3 · folded/)
    assert.ok(!ls.some(l => l.includes('This breaks when')))
    goUnit(v, 't:T2')
    chatArea(v, 110, 30, NOW, acts(), '⠋')
    assert.ok(v.opened.has('src/checkout.ts'))
    assert.equal(v.sel, 't:T2')
    assert.equal(at(v, 't:T2').from - v.top, 2)
  })
  test('selected: its head on a band, the rule cyan, c fold or c unfold at the right', () => {
    const v = ready()
    v.sel = 't:T3'
    let l = layout(v, 110, NOW, acts())
    const head = l.lines[at(v, 't:T3').from]!
    assert.ok(head.some(s => s.style?.bg === 237))
    assert.match(plain(head), /▾ {2}B {2}bob · 50m ago +c fold $/)
    assert.equal(l.lines[at(v, 't:T3').from + 1]!.find(s => s.text === '│ ')!.style?.fg, 80)
    v.folds.set('t:T3', true)
    v.version++
    l = layout(v, 110, NOW, acts())
    assert.match(plain(l.lines[at(v, 't:T3').from]!), /^ {6}▸ {2}B {2}bob {2}\+2 replies {2}Rounding tax.*… +c unfold $/)
  })
  test('a click on a thread\'s head folds it, its head staying on its row; a resize keeps it folded', () => {
    const v = ready()
    const log: string[] = []
    chatArea(v, 110, 30, NOW, acts(log), '⠋')
    v.top = at(v, 't:T2').from - 5
    chatArea(v, 110, 30, NOW, acts(log), '⠋')
    const head = v.layout!.lines[at(v, 't:T2').from]!
    head.find(s => s.text.includes('bob'))!.action!()
    assert.ok(log.includes('draw'))
    assert.equal(v.folds.get('t:T2'), true)
    assert.equal(v.sel, 't:T2')
    const rows = chatArea(v, 110, 30, NOW, acts(log), '⠋')
    // The folded row where the head was (the blank row above it gone with it).
    assert.equal(at(v, 't:T2').from - v.top, 5)
    assert.ok(rows.some(r => /▸ {2}B {2}bob {2}\+1 reply {2}This breaks/.test(plain(r))))
    chatArea(v, 90, 30, NOW, acts(log), '⠋')
    assert.equal(at(v, 't:T2').shut, true)
  })
})

describe('the conversation', () => {
  test('the newest people\'s comments open, the earlier ones one row with their names, a bot folded', () => {
    const v = ready()
    const c = sec(texts(v, 100), /^Conversation/, /◂ src\/checkout\.ts/).map(l => l.trimEnd())
    assert.match(c[0]!, /^Conversation {60,}6 comments$/)
    assert.equal(c[0]!.length, 100)
    assert.deepEqual(c.slice(1, 7), [
      '▸ 3 earlier comments  carol, bob, alice',
      `▸  C  codecov  bot   Coverage 91.2% (+0.8%) · 5 files changed · discounts.ts 100% · checkout.ts 88%`,
      '▾  B  bob  ✎ changes requested · 40m ago',
      '│     Close. Two things before I approve: expired codes still apply (see checkout.ts:18), and the',
      '│     macOS job is red.',
      '│',
    ])
    assert.equal(c[7], '│  A  alice  author  · 12m ago')
  })
  test('a click on the earlier row opens them; c and C; none yet; loading; failed', () => {
    const v = ready()
    const log: string[] = []
    layout(v, 100, NOW, acts(log))
    v.layout!.lines[at(v, 'earlier').from]![0]!.action!()
    let c = sec(texts(v, 100), /^Conversation/, /◂ src\/checkout\.ts/)
    assert.match(c[1]!, /▾ 3 earlier comments/)
    assert.match(c[2]!, /▾ {2}C {2}carol · 5h ago/)
    assert.match(c[5]!, /│ {2}B {2}bob · 4h ago/)
    const empty = ready()
    empty.talk = { comments: [], threads: [] }
    c = sec(texts(empty), /^Conversation/)
    assert.match(c[0]!, /none$/)
    assert.match(c[1]!, /No comments yet\./)
    const loading = ready()
    delete loading.talk
    assert.match(sec(texts(loading), /^Conversation/)[0]!, /Conversation +loading…$/)
    loading.talkFailed = 'API rate limit exceeded'
    loading.version++
    assert.match(sec(texts(loading), /^Conversation/)[1]!, /✗ Couldn't load the comments: API rate limit exceeded/)
  })
  test('a failing check: why, from its log, a faint red rule, ↗ full log; loading; couldn\'t fetch', () => {
    const v = ready()
    const log: string[] = []
    const ls = layout(v, 100, NOW, acts(log)).lines
    const i = ls.findIndex(l => plain(l).includes('test (macos)'))
    assert.match(plain(ls[i]!), /✗ test \(macos\) {2}failed at "npm test" +3m 02s/)
    assert.deepEqual(ls.slice(i + 1, i + 5).map(l => plain(l).trimEnd()), ['   │ FAIL test/checkout.test.ts › keeps a code through its last day', '   │   Expected: false   Received: true', '   │   at test/checkout.test.ts:24:41', '   │ ↗ full log'])
    assert.equal(ls[i + 1]![1]!.style?.fg, 88)
    ls[i + 4]!.at(-1)!.action!()
    assert.deepEqual(log, [`open ${JOB}`])
    v.logs.set(JOB, { loading: true })
    v.version++
    assert.ok(texts(v).some(l => l === '   │ loading the log…'))
    v.logs.set(JOB, { error: 'Couldn\'t fetch the log: HTTP 410: logs have expired' })
    v.version++
    const t2 = texts(v)
    assert.ok(t2.some(l => /✗ test \(macos\) {2}failed +3m/.test(l)))
    assert.ok(t2.includes('   │ Couldn\'t fetch the log: HTTP 410: logs have expired'))
  })
})

describe('keys: n N c C', () => {
  function io(v: View, log: string[]): KeyIo {
    return { ...acts(log), toast: t => log.push(`toast ${t}`), refresh: () => log.push('refresh'), viewedPath: '/dev/null/x', saveWriting: () => log.push('save'), cancelWriting: () => log.push('cancel'), answer: y => log.push(`answer ${y}`) }
  }
  const none = { permission: false, ask: false }
  test('n and N go through them in screen order, each in view; the ends say so', () => {
    const v = ready()
    chatArea(v, 110, 20, NOW, acts(), '⠋')
    const log: string[] = []
    const key = (k: string) => (reviewKey(v, k, io(v, log), none), chatArea(v, 110, 20, NOW, acts(), '⠋'))
    key('n')
    assert.equal(v.sel, 'earlier')
    key('n')
    key('n')
    assert.equal(v.sel, 'c:https://github.com/acme/shop/pull/152#pullrequestreview-2')
    key('nnn')
    assert.equal(v.sel, 't:T2')
    const u = at(v, 't:T2')
    assert.ok(u.from >= v.top && u.to <= v.top + v.rows)
    key('N')
    assert.equal(v.sel, 't:T1')
    key('nnnn')
    assert.equal(v.sel, 't:T5')
    key('n')
    assert.ok(log.includes('toast That\'s the last comment.'))
    // None selected: from where you are.
    delete v.sel
    v.top = at(v, 't:T3').from - 1
    key('n')
    assert.equal(v.sel, 't:T3')
    delete v.sel
    v.top = at(v, 't:T1').from - 1
    key('N')
    assert.equal(v.sel, 't:T2')
    delete v.sel
    v.top = 0
    key('N')
    assert.equal(v.sel, 'earlier')
    v.sel = 'earlier'
    key('N')
    assert.ok(log.includes('toast That\'s the first comment.'))
  })
  test('c folds the selected one, or the first on the screen; C folds all, then opens all', () => {
    const v = ready()
    chatArea(v, 110, 20, NOW, acts(), '⠋')
    const log: string[] = []
    const key = (k: string) => (reviewKey(v, k, io(v, log), none), chatArea(v, 110, 20, NOW, acts(), '⠋'))
    v.top = at(v, 't:T2').from - 3
    key('c')
    assert.equal(v.folds.get('t:T2'), true)
    assert.equal(v.sel, 't:T2')
    key('c')
    assert.equal(v.folds.get('t:T2'), false)
    key('C')
    assert.ok(v.layout!.units.every(u => u.shut))
    key('C')
    assert.ok(v.layout!.units.every(u => !u.shut || u.key === 'earlier' || u.key === 'new'))
    assert.equal(v.folds.get('t:T1'), false)
    // The earlier comments opened too.
    assert.ok(v.layout!.lines.some(l => plain(l).includes('Taking a look this afternoon.')))
    // Nothing on the screen.
    delete v.sel
    v.top = v.layout!.lines.length
    chatArea(v, 110, 20, NOW, acts(), '⠋')
    v.top = v.layout!.bars.at(-1)! + 1
    key('c')
    assert.ok(log.includes('toast No comment on the screen: n goes to the next one.'))
  })
  test('before they have loaded, with none, after they failed', () => {
    const v = ready()
    delete v.talk
    chatArea(v, 110, 20, NOW, acts(), '⠋')
    const log: string[] = []
    for (const k of 'ncC') reviewKey(v, k, io(v, log), none)
    assert.deepEqual(log.filter(l => l.startsWith('toast')), ['toast The comments are still loading.', 'toast The comments are still loading.', 'toast The comments are still loading.'])
    v.talkFailed = 'x'
    assert.equal(stepUnit(v, 1), 'The comments couldn\'t load: r tries again.')
    v.talk = { comments: [], threads: [] }
    v.version++
    chatArea(v, 110, 20, NOW, acts(), '⠋')
    log.length = 0
    for (const k of 'ncC') reviewKey(v, k, io(v, log), none)
    assert.deepEqual(log.filter(l => l.startsWith('toast')), ['toast No comments or threads to go to.', 'toast No comments or threads to fold.', 'toast No comments or threads to fold.'])
    assert.equal(foldAll(v), 'No comments or threads to fold.')
  })
})

describe('the panel, the header and the footer', () => {
  test('the threads between the files and the checks: open first, a click goes to one; 💬 by the files', () => {
    const v = ready()
    const log: string[] = []
    v.sel = 't:T2'
    const p = panelRows(v, 34, 45, acts(log), [], NOW)
    const s = p.map(plain)
    const i = s.findIndex(l => l.startsWith('Review threads'))
    assert.ok(i > s.findIndex(l => l.startsWith('Files')) && i < s.findIndex(l => l.startsWith('Checks')))
    assert.deepEqual(s.slice(i, i + 6), ['Review threads                   5', ' ● checkout.ts:18 bob         open', ' ● checkout.ts:45 bob         open', ' ● cart.ts:22 carol           open', ' ● types.ts:5 bob         outdated', ' ✓ checkout.ts:12 carol   resolved'])
    assert.ok(p[i + 1]!.some(sp => sp.style?.bg === 237))
    assert.equal(s.find(l => l.includes('src/checkout.ts')), '  src/checkout.ts       +14 −2 💬3')
    assert.equal(s.find(l => l.includes('src/discounts.ts')), '  src/discounts.ts      +22 −0    ')
    p[i + 2]!.find(sp => sp.text === 'checkout.ts:45')!.action!()
    assert.deepEqual(log, ['thread t:T3'])
    // Narrow: no names, no lining up.
    const n = panelRows(v, 26, 45, acts(), [], NOW).map(plain)
    assert.ok(n.includes(' ● checkout.ts:18     open'), n.join('\n'))
    assert.ok(n.includes(' ✓ checkout.ts:12 resolved'))
    assert.ok(n.includes('  discounts.ts      +22 −0'))
  })
  test('loading, failed, none, many', () => {
    const v = ready()
    delete v.talk
    v.isTalkLoading = true
    assert.ok(panelRows(v, 34, 45, acts(), [], NOW).map(plain).includes('Review threads            loading…'))
    v.isTalkLoading = false
    v.talkFailed = 'x'
    assert.ok(panelRows(v, 34, 45, acts(), [], NOW).map(plain).some(l => /^Review threads +couldn't load$/.test(l)))
    v.talk = { comments: [], threads: [] }
    assert.ok(!panelRows(v, 34, 45, acts(), [], NOW).map(plain).some(l => l.startsWith('Review threads')))
    const base = ready().talk!.threads[1]!
    v.talk.threads = Array.from({ length: 9 }, (_, k) => ({ ...base, id: `M${k}`, line: k + 1 }))
    const s = panelRows(v, 34, 45, acts(), [], NOW).map(plain)
    assert.equal(s.filter(l => / ● checkout\.ts:\d/.test(l)).length, 5)
    assert.ok(s.includes('  ↓ 4 more: n goes through them'))
  })
  test('the header counts the threads when there is room (they go first); a click goes to the first', () => {
    const v = ready()
    const log: string[] = []
    const wide = bannerLine(v, 160, acts(log))
    assert.match(plain(wide), /● lint · 5 review threads$/)
    wide.find(s => s.text === '5 review threads')!.action!()
    assert.deepEqual(log, ['thread t:T1'])
    assert.match(plain(bannerLine(v, 110, acts())), /● lint$/)
    v.talk!.threads = v.talk!.threads.slice(0, 1)
    assert.match(plain(bannerLine(v, 160, acts())), / · 1 review thread$/)
  })
  test('the footer: the comments\' keys once there are some, whole hints dropped when narrow', () => {
    const v = ready()
    assert.match(plain(footerLine(v, 140, true)), /^↑↓ lines · c fold\/unfold thread · C all threads · n next comment · \[ \] prev\/next file · v viewed/)
    // The overview with nothing selected: how to explain a comment, and to write one, first.
    assert.match(plain(footerLine(v, 160, false)), /^n select a comment · \? explain · w comment on the PR · ↑↓ move · c fold\/unfold · C all · \] first file · o overview/)
    assert.match(plain(footerLine(v, 70, false)), /^n select a comment · \? explain · w comment on the PR +Esc back$/)
    assert.match(plain(footerLine(v, 50, false)), /^n select a comment · \? explain +Esc back$/)
    // Something selected: its keys, and n goes on.
    v.sel = 'c:https://github.com/acme/shop/pull/152#discussion_c6'
    assert.match(plain(footerLine(v, 120, false)), /^\? explain · w reply · a note · c fold\/unfold · C all · n next comment/)
    v.sel = 'new'
    assert.match(plain(footerLine(v, 120, false)), /^w write a comment · d Claude drafts one · c fold\/unfold/)
    delete v.sel
    v.talk = { comments: [], threads: [] }
    assert.match(plain(footerLine(v, 140, true)), /^↑↓ lines · \[ \] prev\/next file/)
    // No comments yet: only how to write one.
    assert.match(plain(footerLine(v, 140, false)), /^w comment on the PR · ↑↓ move · \] first file/)
  })
  test('the file bar\'s 💬 on a folded file', () => {
    const v = ready()
    v.viewed.add('src/cart.ts')
    assert.match(plain(fileBar(v, 1, 100, acts())), /▸ src\/cart\.ts · 2 of 5 · \+6 −1 · 💬1 · folded/)
  })
})

describe('load: the comments and logs in the background', () => {
  const PR = JSON.stringify(prJson(NOW))
  const gh = (over: Record<string, { ok: boolean; stdout?: string; stderr?: string }> = {}): Gh => async args => {
    const k = `${args[0]} ${args[1]}`
    const a = over[k] ?? ({ 'pr view': { ok: true, stdout: PR }, 'pr diff': { ok: true, stdout: PR_DIFF }, 'api graphql': { ok: true, stdout: JSON.stringify(args.includes('threads=P2') ? talkJson2(NOW) : talkJson(NOW, { threadsNext: 'P2' })) }, 'run view': { ok: true, stdout: RUN_LOG } } as Record<string, { ok: boolean; stdout?: string; stderr?: string }>)[k]!
    return { ok: a.ok, stdout: a.stdout ?? '', stderr: a.stderr ?? '' }
  }
  test('folds and the selection outlive a refresh; a failed log is fetched again, a good one kept', async () => {
    const v = newView({ arg: '152', number: 152 }, '/tmp')
    await load(v, { gh: gh({ 'run view': { ok: false, stderr: 'HTTP 502' } }), viewedPath: '/dev/null/x', draw: () => {} })
    assert.equal(v.talk!.threads.length, 5)
    assert.deepEqual(v.logs.get(JOB), { error: 'Couldn\'t fetch the log: HTTP 502' })
    chatArea(v, 110, 30, NOW, acts(), '⠋')
    v.folds.set('t:T2', true)
    v.sel = 't:T4'
    let asked = 0
    const counting: Gh = async (args, cwd) => (args[0] === 'run' && asked++, gh()(args, cwd))
    await load(v, { gh: counting, viewedPath: '/dev/null/x', draw: () => {} })
    chatArea(v, 110, 30, NOW, acts(), '⠋')
    assert.equal(at(v, 't:T2').shut, true)
    assert.equal(v.sel, 't:T4')
    assert.equal(asked, 1)
    const got = v.logs.get(JOB)!
    assert.equal('lines' in got && got.step, 'npm test')
    await load(v, { gh: counting, viewedPath: '/dev/null/x', draw: () => {} })
    assert.equal(asked, 1)
  })
  test('the comments failing: why; the rest still shows', async () => {
    const v = newView({ arg: '152', number: 152 }, '/tmp')
    await load(v, { gh: gh({ 'api graphql': { ok: false, stderr: 'gh: API rate limit exceeded' } }), viewedPath: '/dev/null/x', draw: () => {} })
    assert.equal(v.talkFailed, 'API rate limit exceeded')
    assert.equal(v.files!.length, 5)
    // A refresh that works clears it.
    await load(v, { gh: gh(), viewedPath: '/dev/null/x', draw: () => {} })
    assert.equal(v.talkFailed, undefined)
    assert.equal(v.talk!.comments.length, 6)
  })
})
