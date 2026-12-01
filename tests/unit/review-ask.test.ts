// /review's asks (app/review-ask.ts, and where review.ts uses them): each ask's parts and their names,
// the hidden note, "Claude has seen", a failing check's log and the test lines it names (from the
// diff or from GitHub), ✎ fix it only on the PR's branch, what goes to GitHub (after y only), picked
// lines, the keys, and the draft and question rows.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { addSeen, askNote, attachSpans, checkoutOf, commentPart, conversationPart, diffPart, diffText, DRAFT_COMMENT_NOTE, draftQuestion, failureParts, fetchesPrCommand, fileAt, fileRef, filesPart, findLine, flat, fromDiff, lineAt, logWindow, markFor, markOf, onPrBranch, postReply, prLooks, prRef, resolveThread, threadAt, threadParts, whoAmI, wholeParts } from '../../app/review-ask.ts'
import type { Git, Sent } from '../../app/review-ask.ts'
import { answerConfirm, buildAsk, chatArea, confirmSpans, discardDraft, draftText, footerLine, layout, mergeFiles, NEW, newView, openConfirm, parsePr, personSpans, pickAt, reachGoal, reviewKey, seenSpans } from '../../app/review.ts'
import type { Acts, Gh, GhResult, KeyIo, PostIo, View } from '../../app/review.ts'
import { conversation, failureLines, logLines, parseTalkPage } from '../../app/review-talk.ts'
import { parsePatch } from '../../app/patch.ts'
import type { Line } from '../../app/text.ts'
import { prJson, PR_DIFF, RUN_LOG, talkJson, talkJson2 } from '../e2e/fake-gh.ts'

const plain = (l: Line) => l.map(s => s.text).join('')
const NOW = Date.parse('2026-12-01T12:00:00Z')
const JOB = 'https://github.com/acme/shop/actions/runs/2/job/3'
const URL = 'https://github.com/acme/shop/pull/152'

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
function keyIo(log: string[] = []): KeyIo {
  return { ...acts(log), toast: s => log.push(`toast ${s}`), refresh: () => log.push('refresh'), viewedPath: '/nonexistent/viewed.json', saveWriting: () => log.push('save'), cancelWriting: () => log.push('cancel'), answer: y => log.push(`answer ${y}`) }
}
const W = { permission: false, ask: false }

function ready(): View {
  const v = newView({ arg: '152', number: 152 }, '/tmp')
  v.pr = parsePr(JSON.stringify(prJson(NOW)))
  v.files = mergeFiles(v.pr.files, parsePatch(PR_DIFF))
  v.isLoading = false
  const a = parseTalkPage(JSON.stringify(talkJson(NOW)))
  const b = parseTalkPage(JSON.stringify(talkJson2(NOW)))
  v.talk = { comments: conversation(a.comments, a.reviews), threads: [...a.threads, ...b.threads] }
  const rows = logLines(RUN_LOG)
  v.logs.set(JOB, { ...failureLines(rows), all: rows.map(l => l.text) })
  return v
}
const patch = (v: View, path: string) => v.files!.find(f => f.path === path)!.patch!
const thread = (v: View, id: string) => v.talk!.threads.find(t => t.id === id)!
/** A gh that answers from a table (first match of the args' text), logging every call. */
function fakeGh(answers: [RegExp, Partial<GhResult>][], calls: string[] = []): Gh {
  return async args => {
    const s = args.join(' ')
    calls.push(s)
    const a = answers.find(([re]) => re.test(s))?.[1]
    return { ok: true, stdout: '', stderr: '', ...a }
  }
}
const noGh: Gh = async args => assert.fail(`gh called: ${args.join(' ')}`)

describe('the parts of an ask', () => {
  test('diff lines as text; a part of the diff with lines around it, named by what it sends, in one hunk', () => {
    const v = ready()
    const p = patch(v, 'src/checkout.ts')
    assert.equal(diffText(flat(p).slice(0, 3).map(x => x.l)), ' 9   const TAX_RATE = 0.08\n10   \n11 + export function applyCode(cart: Cart, input: string, codes: CodeBook): Cart {')
    // Line 18 is index 9; 6 around it stop at the hunk's ends.
    const at = threadAt(thread(v, 'T2'), p)
    assert.equal(at, 9)
    const d = diffPart('src/checkout.ts', p, at, at, 6, { detail: 'diff', about: 'the thread is on line 18' })
    assert.equal(d.label, 'src/checkout.ts 12–20')
    assert.equal(d.detail, 'diff')
    assert.match(d.text, /^The diff of src\/checkout\.ts, lines 12–20 \(the thread is on line 18\); each line its number, its sign, its code:\n12 \+ {3}const key/)
    assert.ok(!d.text.includes('TAX_RATE'))
    assert.ok(!d.text.includes('checkoutTotal'))
    // Only removed lines: named by the old side.
    const old = flat(p).findIndex(x => x.l.kind === '-')
    assert.equal(diffPart('src/checkout.ts', p, old, old + 1, 0).label, 'src/checkout.ts old 33–34')
    // A label given wins; an index past the end is cut.
    assert.equal(diffPart('x', p, 0, 999, 0, { label: 'mine' }).label, 'mine')
  })
  test('a thread: its comments, then the diff around its line; LEFT, outdated and more on GitHub', () => {
    const v = ready()
    const [th, d] = threadParts(thread(v, 'T2'), patch(v, 'src/checkout.ts'), 'alice')
    assert.equal(th!.label, 'thread checkout.ts:18')
    assert.equal(th!.detail, '2 comments')
    assert.match(th!.text, /^A review thread on src\/checkout\.ts, line 18 \(open\):\n\nbob, .*:\nThis breaks when the code is expired/)
    assert.match(th!.text, /alice \(the PR's author\), .*:\nGood catch\./)
    assert.equal(d!.label, 'src/checkout.ts 12–20')
    // The outdated thread has no line in the diff: its comments only.
    const t5 = thread(v, 'T5')
    const ps = threadParts(t5, patch(v, 'src/types.ts'), 'alice')
    assert.equal(ps.length, 1)
    assert.match(ps[0]!.text, /\(open, outdated\)/)
    // A LEFT thread (on a removed line), and more comments than were fetched.
    const left = { ...thread(v, 'T4'), total: 5 }
    const lp = threadParts(left, patch(v, 'src/cart.ts'), 'alice')
    assert.match(lp[0]!.text, /src\/cart\.ts, old line 22/)
    assert.match(lp[0]!.text, /\(4 more comments on GitHub, not sent\)$/)
    assert.equal(lp[1]!.label, 'src/cart.ts 21–27')
    assert.equal(threadParts({ ...left, notes: left.notes.slice(0, 1), line: null, originalLine: null }, undefined, 'x')[0]!.label, 'thread cart.ts')
    assert.equal(threadAt({ ...left, line: null }, patch(v, 'src/cart.ts')), -1)
  })
  test('a comment; the whole diff and the description', () => {
    const v = ready()
    const c = commentPart(v.talk!.comments.at(-1)!, 'alice')
    assert.equal(c.label, 'comment by alice')
    assert.match(c.text, /^A comment in the PR's conversation, by alice \(the PR's author\), .*:\nFixing the expiry check now/)
    assert.match(commentPart({ login: 'bob', isBot: true, body: ' ', at: '', url: '', state: 'CHANGES_REQUESTED' }, 'x').text, /bob \(a bot\), requesting changes:\n\(no words\)/)
    assert.match(commentPart({ login: 'carol', isBot: false, body: 'ok', at: '', url: '', state: 'APPROVED' }, 'x').text, /carol, approving:/)
    const [diff, desc] = wholeParts(v.pr!, v.files!)
    assert.equal(diff!.label, 'whole diff')
    assert.equal(diff!.detail, '5 files')
    assert.match(diff!.text, /^The PR's whole diff \(5 files, \+75 −3\):\n--- a\/src\/checkout\.ts\n\+\+\+ b\/src\/checkout\.ts\n@@ -9,3 \+9,12 @@ import/)
    assert.match(diff!.text, /\n@@ -31,5 \+40,8 @@\n/)
    assert.match(diff!.text, /--- \/dev\/null\n\+\+\+ b\/src\/discounts\.ts\n@@ -0,0 \+1,22 @@/)
    assert.equal(desc!.label, 'description')
    assert.match(desc!.text, /^The PR's title and description, by alice:\nAdd discount codes\n\n/)
    // No diff, a binary file, a rename, a deleted file, one file, no description.
    const one = wholeParts({ ...v.pr!, body: '' }, [{ path: 'a.png', additions: 0, deletions: 0, patch: { path: 'a.png', isBinary: true, isNew: false, isDeleted: false, hunks: [] } as never }])
    assert.equal(one[0]!.detail, '1 file')
    assert.match(one[0]!.text, /a binary file/)
    assert.match(one[1]!.text, /\(no description\)$/)
    assert.match(wholeParts(v.pr!, [{ path: 'b', additions: 0, deletions: 0 }])[0]!.text, /--- b\n\(no diff from GitHub\)/)
    const moved = parsePatch('diff --git a/x.ts b/y.ts\nsimilarity index 90%\nrename from x.ts\nrename to y.ts\n--- a/x.ts\n+++ b/y.ts\n@@ -1 +1 @@\n-a\n+b\n')
    assert.match(wholeParts(v.pr!, mergeFiles([{ path: 'y.ts', additions: 1, deletions: 1 }], moved))[0]!.text, /--- a\/x\.ts\n\+\+\+ b\/y\.ts/)
  })
})

describe('a failing check', () => {
  test('the log around the failure: 10 before, 40 in all', () => {
    const all = Array.from({ length: 100 }, (_, i) => `l${i}`)
    assert.deepEqual(logWindow(all, 50).slice(0, 1), ['l40'])
    assert.equal(logWindow(all, 50).length, 40)
    assert.deepEqual(logWindow(all, 3)[0], 'l0')
    assert.equal(logWindow(all, 95).length, 15)
  })
  test('the file:line a log names: one of the PR\'s first (an absolute path too), else a source file; never node\'s own', () => {
    const paths = ['test/checkout.test.ts', 'src/cart.ts']
    assert.deepEqual(fileRef(['  at test/checkout.test.ts:24:41'], paths), { path: 'test/checkout.test.ts', line: 24, inPr: true })
    assert.deepEqual(fileRef(['at /srv/ci/work/shop/src/cart.ts:9'], paths), { path: 'src/cart.ts', line: 9, inPr: true })
    assert.deepEqual(fileRef(['at node:internal/x.js:3', 'at node_modules/a/b.js:4', 'see lib/util.ts:7 and src/cart.ts:2'], paths), { path: 'src/cart.ts', line: 2, inPr: true })
    assert.deepEqual(fileRef(['(./lib/util.ts:7)'], paths), { path: 'lib/util.ts', line: 7, inPr: false })
    assert.equal(fileRef(['at /abs/only.ts:3', 'x.ts:0', 'no file here'], paths), undefined)
    // Python's traceback: File "path", line N; a frame of the PR's own before Python's, its library's or a <string>.
    const py = ['tests/test_pricing.py', 'shop/pricing.py']
    assert.deepEqual(fileRef(['Traceback (most recent call last):', '  File "/__w/shop/shop/tests/test_pricing.py", line 22, in test_odd', 'AssertionError: 1080 != 1081'], py), { path: 'tests/test_pricing.py', line: 22, inPr: true })
    assert.deepEqual(fileRef(['  File "/usr/lib/python3.12/unittest/case.py", line 58, in x', '  File "/venv/lib/site-packages/a/b.py", line 3', '  File "<string>", line 1', '  File "shop/pricing.py", line 17, in total'], py), { path: 'shop/pricing.py', line: 17, inPr: true })
    assert.deepEqual(fileRef(['  File "lib/other.py", line 4, in f'], py), { path: 'lib/other.py', line: 4, inPr: false })
  })
  test('a file\'s lines from the diff, only when it has them all', () => {
    const v = ready()
    const p = patch(v, 'src/checkout.ts')
    assert.deepEqual(fromDiff(p, 11, 12), ['export function applyCode(cart: Cart, input: string, codes: CodeBook): Cart {', '  const key = input.trim().toUpperCase()'])
    assert.equal(fromDiff(p, 19, 25), undefined)
    assert.equal(fromDiff(undefined, 1, 2), undefined)
  })
  test('a file from GitHub at the head commit: gh api, raw; GitHub Enterprise; not a path that climbs out', async () => {
    const calls: string[] = []
    const gh = fakeGh([[/contents\/a%20b\/c\.ts/, { stdout: 'one\r\ntwo\n' }], [/./, { ok: false, stderr: 'HTTP 404' }]], calls)
    assert.deepEqual(await fileAt(gh, URL, 'abc', 'a b/c.ts', '/w'), ['one', 'two'])
    assert.equal(calls[0], 'api -H Accept: application/vnd.github.raw repos/acme/shop/contents/a%20b/c.ts?ref=abc')
    assert.equal(await fileAt(gh, URL, 'abc', 'nope.ts', '/w'), undefined)
    await fileAt(gh, 'https://git.example.com/o/n/pull/1', 'abc', 'x.ts', '/w')
    assert.match(calls.at(-1)!, /^api --hostname git\.example\.com -H/)
    const n = calls.length
    assert.equal(await fileAt(gh, URL, 'abc', '../etc/passwd', '/w'), undefined)
    assert.equal(await fileAt(gh, URL, 'abc', '/etc/passwd', '/w'), undefined)
    assert.equal(await fileAt(gh, URL, '', 'x.ts', '/w'), undefined)
    assert.equal(await fileAt(gh, 'not a url', 'abc', 'x.ts', '/w'), undefined)
    assert.equal(calls.length, n)
  })
  test('explain failure: the log, and the test lines from the diff (a new file); from GitHub when the diff hasn\'t them; neither when GitHub can\'t', async () => {
    const v = ready()
    const log = v.logs.get(JOB)! as { all: string[]; at: number }
    const parts = await failureParts({ name: 'test (macos)' }, log, v.pr!, v.files!, noGh, '/w')
    assert.deepEqual(parts.map(p => [p.label, p.detail]), [['test (macos) log', `${log.all.length} lines`], ['test/checkout.test.ts 12–30', undefined], ['files changed', '5 files']])
    // Which files the PR changes, no code of them: what Claude would otherwise look up (git show --stat).
    assert.match(parts[2]!.text, /^The files the PR changes, each with its lines added and removed \(no diff of them was sent\):\nsrc\/checkout\.ts \+\d+ −\d+\n/)
    assert.ok(!parts[2]!.text.includes('@@'))
    assert.match(parts[1]!.text, /^test\/checkout\.test\.ts, lines 12–30 at the PR's head \(the log points at line 24\):\n12 {2}test\('case 10'/)
    // A file not in the diff: from GitHub, cut at its end.
    const other = { all: ['FAIL', '  at lib/util.ts:5:1'], at: 0 }
    const calls: string[] = []
    const gh = fakeGh([[/lib\/util\.ts/, { stdout: 'a\nb\nc\nd\ne\nf\ng\n' }]], calls)
    const got = await failureParts({ name: 'lint' }, other, v.pr!, v.files!, gh, '/w')
    assert.equal(got[0]!.detail, '2 lines')
    assert.equal(got[1]!.label, 'lib/util.ts 1–7')
    assert.equal(got[2]!.label, 'files changed')
    assert.match(calls[0]!, new RegExp(`contents/lib/util\\.ts\\?ref=${v.pr!.headSha}$`))
    // GitHub hasn't it, or the line is past its end: the log only.
    assert.deepEqual((await failureParts({ name: 'lint' }, other, v.pr!, v.files!, fakeGh([[/./, { ok: false }]]), '/w')).map(p => p.label), ['lint log', 'files changed'])
    assert.deepEqual((await failureParts({ name: 'lint' }, other, v.pr!, v.files!, fakeGh([[/./, { stdout: 'a\nb' }]]), '/w')).map(p => p.label), ['lint log', 'files changed'])
    // A log that names no file, and a one-line log; a PR with no files: no list.
    const bare = await failureParts({ name: 'x' }, { all: ['boom'], at: 0 }, v.pr!, v.files!, noGh, '/w')
    assert.deepEqual(bare.map(p => p.detail), ['1 line', '5 files'])
    assert.deepEqual((await failureParts({ name: 'x' }, { all: ['boom'], at: 0 }, v.pr!, [], noGh, '/w')).map(p => p.label), ['x log'])
    assert.deepEqual(filesPart([{ path: 'a.ts', additions: 2, deletions: 0 }]), { label: 'files changed', detail: '1 file', text: 'The files the PR changes, each with its lines added and removed (no diff of them was sent):\na.ts +2 −0' })
  })
})

describe('what Claude reads, and what the user sees of it', () => {
  const pr = { number: 152, url: URL, repo: 'acme/shop', head: 'discount-codes' }
  test('the note: the parts, that nothing else went, and not to fetch more; fix it; a follow-up', () => {
    const s: Sent = { pr, title: '? explain', parts: [{ label: 'a "b"', text: 'TEXT A' }, { label: 'c', detail: 'd', text: 'TEXT C' }] }
    const n = askNote(s, [])
    assert.match(n, /^The user asked this from clued's review of PR #152 in acme\/shop\. The app attached only these parts of the PR; nothing else from it was sent:\n<pr-part name="a 'b'">\nTEXT A\n<\/pr-part>\n<pr-part name="c">\nTEXT C\n<\/pr-part>\nDon't fetch or look up more of the PR yourself/)
    // Local git counts as looking more; the folder's files don't; and how to ask for a part.
    assert.match(n, /no gh, no web, and no git that reads commits or history, not even in this folder \(git log, git show, git blame, or git diff against another commit or branch\)\. Reading and running the files in this folder is fine\. If you need another part \(a file's diff, the description, a thread\), say which/)
    assert.ok(!n.includes('The folder here'))
    assert.ok(!n.includes('Make the change'))
    assert.match(askNote({ ...s, fix: true }, []), /Make the change this thread asks for in the working tree here, where the PR's branch discount-codes is checked out.*Don't commit, push, or post anything on GitHub\./)
    assert.match(askNote({ pr: { ...pr, repo: '' }, title: '', parts: [] }, []), /^The user writes this from clued's review of PR #152, as part of it\. Of the PR you have seen only this: nothing yet\./)
    assert.match(askNote({ pr, title: '', parts: [] }, ['x', 'y']), /seen only this: x · y\./)
  })
  test('the note says how the folder stands to the PR, so Claude needn\'t check with git', () => {
    const s: Sent = { pr, title: '? explain failure', parts: [{ label: 'a', text: 'A' }] }
    assert.match(askNote({ ...s, checkout: 'head' }, []), /<\/pr-part>\nThe folder here has the PR's branch discount-codes checked out at the PR's head commit, with no local changes: its files are the PR's at its head, and you may read them\. Don't fetch/)
    assert.match(askNote({ ...s, checkout: 'branch' }, []), /The folder here has the PR's branch discount-codes checked out, but not as the PR's head is \(another commit, or local changes\): its files may differ from the PR's\./)
    assert.match(askNote({ ...s, checkout: 'other' }, []), /The folder here is not on the PR's branch: its files are not the PR's\./)
    assert.match(askNote({ pr: { ...pr, head: '' }, title: '', parts: [], checkout: 'head' }, ['a']), /seen only this: a\. The folder here has the PR's branch checked out at/)
  })
  test('what Claude looked at of the PR itself: gh, git history, the PR\'s page; not the folder\'s files, the tests, another site', () => {
    const yes = ['gh pr view 42', 'git log --oneline -1', 'git -C . show HEAD', 'git diff main...HEAD', 'git blame x', 'git fetch origin']
    const no = ['git diff', 'git status', 'cat shop/pricing.py', 'python3 -m unittest', 'echo gh-pages']
    assert.deepEqual(yes.map(fetchesPrCommand), yes.map(() => true))
    assert.deepEqual(no.map(fetchesPrCommand), no.map(() => false))
    // Each command that looks, out of a chain; the rest of it not.
    assert.deepEqual(prLooks('Bash', { command: 'ls -R | head -30 && cat shop/*.py; git show --stat HEAD | head -20' }, URL), ['ran git show --stat HEAD'])
    assert.deepEqual(prLooks('Bash', { command: 'git log --oneline -3 && git show 37bba6b --stat' }, URL), ['ran git log --oneline -3', 'ran git show 37bba6b --stat'])
    assert.deepEqual(prLooks('Bash', { command: 'cat $(git log -1 --format=%H)' }, URL), ['ran cat $(git log -1 --format=%H)'])
    assert.deepEqual(prLooks('Bash', { command: `gh pr diff 152 ${'x'.repeat(80)}` }, URL), [`ran gh pr diff 152 ${'x'.repeat(44)}…`])
    assert.deepEqual(prLooks('Bash', { command: 'python3 -m unittest' }, URL), [])
    assert.deepEqual(prLooks('Bash', {}, URL), [])
    // The web: the PR's repository only.
    assert.deepEqual(prLooks('WebFetch', { url: 'https://github.com/Acme/Shop/pull/152/files' }, URL), ['fetched https://github.com/Acme/Shop/pull/152/files'])
    assert.deepEqual(prLooks('WebFetch', { url: 'https://docs.python.org/3/' }, URL), [])
    assert.deepEqual(prLooks('WebFetch', { url: 'https://github.com/acme/shop' }, 'not a url'), [])
    // A GitHub MCP tool on the PR's repository.
    assert.deepEqual(prLooks('mcp__github__pull_request_read', { owner: 'acme', repo: 'shop', pullNumber: 152 }, URL), ['used github__pull_request_read'])
    assert.deepEqual(prLooks('mcp__github__get_file_contents', { owner: 'other', repo: 'thing' }, URL), [])
    assert.deepEqual(prLooks('mcp__github__search_code', { q: 'repo:acme/shop isExpired' }, URL), ['used github__search_code'])
    assert.deepEqual(prLooks('Read', { file_path: 'src/checkout.ts' }, URL), [])
  })
  test('Claude has seen: each once, in order; the status line cuts it, the panel lists it', () => {
    const seen: string[] = []
    addSeen(seen, ['a', 'b'])
    addSeen(seen, ['b', 'c'])
    assert.deepEqual(seen, ['a', 'b', 'c'])
    assert.equal(seenSpans([]).map(s => s.text).join(''), '◌ Claude hasn’t seen this PR')
    assert.equal(seenSpans(['test (macos) log', 'thread checkout.ts:18']).map(s => s.text).join(''), '◉ Claude has seen: test (macos) log · thread checkout.ts:18')
    assert.equal(seenSpans(['a'.repeat(30), 'b'.repeat(30), 'c'.repeat(30)], 100).map(s => s.text).join(''), `◉ Claude has seen: ${'a'.repeat(30)} · ${'b'.repeat(30)} +1 more`)
    assert.equal(seenSpans(['a'.repeat(30), 'b'.repeat(30), 'c'.repeat(30)], 80).map(s => s.text).join(''), `◉ Claude has seen: ${'a'.repeat(30)} +2 more`)
    assert.equal(seenSpans(['a'.repeat(90)], 40).map(s => s.text).join(''), '◉ Claude has seen: 1 parts')
  })
  test('the 📎 line: names white, sizes gray after them', () => {
    const s = attachSpans([{ label: 'test (macos) log', detail: '8 lines' }, { label: 'description' }])
    assert.equal(s.map(x => x.text).join(''), 'test (macos) log, 8 lines · description')
    assert.equal(s[1]!.style?.fg, attachSpans([{ label: 'x', detail: 'y' }])[1]!.style?.fg)
    assert.notEqual(s[0]!.style?.fg, s[1]!.style?.fg)
  })
  test('marks: kept by the message\'s key, the nearest in time (within 10 minutes) for messages with the same words', () => {
    const s: Sent = { pr, title: '? explain', parts: [{ label: 'a', detail: 'd', text: 'secret' }, { label: 'b', text: 'x' }] }
    const m = markOf(s, 1000)
    assert.deepEqual(m, { at: 1000, pr: 152, url: URL, title: '? explain', attached: [{ label: 'a', detail: 'd' }, { label: 'b' }] })
    assert.ok(!JSON.stringify(m).includes('secret'))
    const marks = { k: [m, { ...m, at: 500_000 }] }
    assert.equal(markFor(marks, 'k', 2000)!.at, 1000)
    assert.equal(markFor(marks, 'k', 499_000)!.at, 500_000)
    assert.equal(markFor(marks, 'k', 10_000_000), undefined)
    assert.equal(markFor(marks, 'other', 1000), undefined)
    assert.equal(markFor(undefined, 'k', 1000), undefined)
  })
  test('the draft question: the thread\'s parts only, and who it is for', () => {
    const q = draftQuestion(pr, [{ label: 'thread x:1', text: 'T' }], 'alice')
    assert.match(q, /^Draft a reply to this review thread on PR #152 in acme\/shop, as alice\. Only these parts of the PR are shared with you:\n<pr-part name="thread x:1">\nT\n<\/pr-part>$/)
    assert.match(draftQuestion({ ...pr, repo: '' }, []), /^Draft a reply to this review thread on PR #152\. Only/)
  })
})

describe('✎ fix it: only on the PR\'s branch', () => {
  const pr = { number: 152, url: URL, repo: 'acme/shop', head: 'discount-codes' }
  const git = (branch: string | undefined, remotes: string | undefined): Git => async args => (args[0] === 'symbolic-ref' ? branch : remotes)
  test('the branch by name, and a remote of that repository (https or ssh, .git or not)', async () => {
    assert.equal(await onPrBranch(git('discount-codes\n', 'origin\thttps://github.com/acme/shop.git (fetch)\n'), '/w', pr), true)
    assert.equal(await onPrBranch(git('discount-codes', 'origin\tssh://github.com:22/Acme/Shop (push)'), '/w', pr), true)
    assert.equal(await onPrBranch(git('main', 'origin\thttps://github.com/acme/shop.git (fetch)'), '/w', pr), false)
    assert.equal(await onPrBranch(git('discount-codes', 'origin\thttps://github.com/acme/shop-fork.git (fetch)'), '/w', pr), false)
    assert.equal(await onPrBranch(git('discount-codes', 'origin\thttps://github.com/notacme/shop.git (fetch)'), '/w', pr), false)
    assert.equal(await onPrBranch(git(undefined, undefined), '/w', pr), false)
    assert.equal(await onPrBranch(git('discount-codes', undefined), '/w', pr), false)
  })
  test('how the folder stands to the PR: its head (clean), its branch otherwise, or not its branch', async () => {
    const remote = 'origin\thttps://github.com/acme/shop.git (fetch)\n'
    const at = (branch: string, head: string | undefined, status: string | undefined): Git => async args => (args[0] === 'symbolic-ref' ? branch : args[0] === 'remote' ? remote : args[0] === 'rev-parse' ? head : status)
    assert.equal(await checkoutOf(at('discount-codes', 'abc\n', ''), '/w', pr, 'abc'), 'head')
    assert.equal(await checkoutOf(at('discount-codes', 'abc\n', ' M src/x.ts\n'), '/w', pr, 'abc'), 'branch')
    assert.equal(await checkoutOf(at('discount-codes', 'def\n', ''), '/w', pr, 'abc'), 'branch')
    assert.equal(await checkoutOf(at('discount-codes', 'abc', undefined), '/w', pr, 'abc'), 'branch')
    assert.equal(await checkoutOf(at('discount-codes', 'abc', ''), '/w', pr, undefined), 'branch')
    assert.equal(await checkoutOf(at('main', 'abc', ''), '/w', pr, 'abc'), 'other')
    // buildAsk with git: the ask says it, for the note.
    const v = ready()
    const f = await buildAsk(v, { kind: 'failure', url: JOB }, noGh, at('discount-codes', `${v.pr!.headSha}\n`, ''))
    assert.ok(!('error' in f))
    assert.equal(f.checkout, 'head')
    assert.deepEqual(await buildAsk(v, { kind: 'failure', url: 'nope' }, noGh, at('main', '', '')), { error: 'The check\'s log isn\'t here: r loads it again.' })
  })
  test('buildAsk: refused off the branch (gh pr checkout, never done for you), waits while it is checked, asks on it', async () => {
    const v = ready()
    v.onBranch = false
    const off = await buildAsk(v, { kind: 'fix', key: 't:T2' }, noGh)
    assert.deepEqual(off, { error: 'To have Claude fix it here, check out the PR\'s branch first: gh pr checkout 152. clued never checks it out for you.' })
    delete v.onBranch
    assert.match((await buildAsk(v, { kind: 'fix', key: 't:T2' }, noGh) as { error: string }).error, /Still checking/)
    v.onBranch = true
    const on = await buildAsk(v, { kind: 'fix', key: 't:T2' }, noGh)
    assert.ok(!('error' in on))
    assert.equal(on.title, '✎ fix it')
    assert.equal(on.fix, true)
    assert.deepEqual(on.parts.map(p => p.label), ['thread checkout.ts:18', 'src/checkout.ts 12–20'])
  })
})

describe('buildAsk: each ask, and when it can\'t', () => {
  test('explain a thread, a comment; review the PR; explain a failure; lines picked', async () => {
    const v = ready()
    const th = await buildAsk(v, { kind: 'explain', key: 't:T2' }, noGh)
    assert.ok(!('error' in th))
    assert.deepEqual([th.title, th.prompt, th.pr], ['? explain', 'Explain this thread', prRef(v.pr!)])
    const ck = `c:${v.talk!.comments.at(-1)!.url}`
    const c = await buildAsk(v, { kind: 'explain', key: ck }, noGh)
    assert.ok(!('error' in c))
    assert.deepEqual([c.prompt, c.parts.map(p => p.label)], ['Explain this comment', ['comment by alice']])
    assert.deepEqual(await buildAsk(v, { kind: 'fix', key: ck }, noGh), { error: 'Fix it is for a review thread.' })
    const r = await buildAsk(v, { kind: 'review' }, noGh)
    assert.ok(!('error' in r))
    assert.deepEqual([r.title, r.prompt, r.parts.map(p => [p.label, p.detail])], ['? review this PR', 'Review this PR', [['whole diff', '5 files'], ['description', undefined]]])
    const f = await buildAsk(v, { kind: 'failure', url: JOB }, noGh)
    assert.ok(!('error' in f))
    assert.deepEqual([f.title, f.prompt, f.parts.map(p => p.label)], ['? explain failure', 'Why does test (macos) fail?', ['test (macos) log', 'test/checkout.test.ts 12–30', 'files changed']])
    assert.equal(f.checkout, undefined)
    // Lines: 42 to 45 picked (indexes 16 to 19 of checkout.ts's diff), 3 around them in the hunk.
    v.pick = { path: 'src/checkout.ts', a: 19, b: 16 }
    const l = await buildAsk(v, { kind: 'lines' }, noGh)
    assert.ok(!('error' in l))
    assert.deepEqual([l.title, l.prompt, l.parts[0]!.label, l.parts[0]!.detail], ['? ask about lines', 'Explain these lines', 'src/checkout.ts 41–47', 'picked 42–45'])
    assert.match(l.parts[0]!.text, /\(the user picked lines 42–45; the rest are around them\)/)
    v.pick = { path: 'src/checkout.ts', a: 2, b: 2 }
    const one = await buildAsk(v, { kind: 'lines' }, noGh)
    assert.ok(!('error' in one))
    assert.deepEqual([one.prompt, one.parts[0]!.detail], ['Explain this line', 'picked 11'])
  })
  test('the errors: loading, gone, no log, nothing picked', async () => {
    const v = ready()
    assert.match((await buildAsk(v, { kind: 'explain', key: 't:NOPE' }, noGh) as { error: string }).error, /That thread is gone/)
    assert.match((await buildAsk(v, { kind: 'explain', key: 'c:NOPE' }, noGh) as { error: string }).error, /That comment is gone/)
    assert.match((await buildAsk(v, { kind: 'failure', url: 'nope' }, noGh) as { error: string }).error, /log isn't here/)
    assert.match((await buildAsk(v, { kind: 'lines' }, noGh) as { error: string }).error, /^Pick lines first/)
    delete v.files
    assert.match((await buildAsk(v, { kind: 'review' }, noGh) as { error: string }).error, /changes are still loading/)
    delete v.pr
    assert.match((await buildAsk(v, { kind: 'review' }, noGh) as { error: string }).error, /PR is still loading/)
  })
})

describe('picking lines with the mouse', () => {
  test('a press on a line number picks; Shift+click and a drag take it on, in the same file; elsewhere it isn\'t a pick', () => {
    const v = ready()
    v.sel = undefined
    const ls = layout(v, 100, NOW, acts())
    // The checkout file's diff rows, as the chat area shows them (row 0 is the pinned bar, v.from the first body row).
    v.from = 0
    const rows = [...ls.code.entries()].filter(([, c]) => c.path === 'src/checkout.ts')
    const r42 = rows.find(([, c]) => c.idx === 13)![0] + 1
    const r45 = rows.find(([, c]) => c.idx === 16)![0] + 1
    const gw = rows[0]![1].gw
    assert.equal(pickAt(v, r42, gw + 5, 'start'), false)
    assert.equal(v.pick, undefined)
    assert.equal(pickAt(v, r42, 2, 'start'), true)
    assert.deepEqual(v.pick, { path: 'src/checkout.ts', a: 13, b: 13 })
    assert.equal(pickAt(v, r45, 40, 'extend'), true)
    assert.deepEqual(v.pick, { path: 'src/checkout.ts', a: 13, b: 16 })
    assert.equal(pickAt(v, r42 + 1, 40, 'drag'), true)
    assert.equal((v as View).pick!.b, 14)
    assert.equal(pickAt(v, 0, 2, 'start'), false)
    // Extending into another file starts a new pick there.
    const other = [...ls.code.entries()].find(([, c]) => c.path === 'src/cart.ts')!
    pickAt(v, other[0] + 1, 2, 'extend')
    assert.equal((v as View).pick!.path, 'src/cart.ts')
    // The rows show it: the bar in the gutter, the count on the last.
    const t = layout(v, 100, NOW, acts()).lines.map(plain)
    assert.ok(t.some(l => l.includes('◂ 1 line picked')))
  })
})

describe('the keys', () => {
  test('? asks about what is picked, else the thread or comment, else (overview) the PR; f d R w p e x', () => {
    const v = ready()
    let log: string[] = []
    reviewKey(v, '?', keyIo(log), W)
    assert.deepEqual(log.filter(l => !l.startsWith('draw')), ['ask {"kind":"review"}'])
    v.sel = 't:T2'
    log = []
    for (const k of ['?', 'f', 'd', 'R', 'w']) reviewKey(v, k, keyIo(log), W)
    assert.deepEqual(log.filter(l => l !== 'draw'), ['ask {"kind":"explain","key":"t:T2"}', 'ask {"kind":"fix","key":"t:T2"}', 'draft t:T2', 'resolve t:T2', 'write t:T2'])
    log = []
    for (const k of ['p', 'e', 'x']) reviewKey(v, k, keyIo(log), W)
    assert.deepEqual(log.filter(l => l !== 'draw'), ['toast No draft here: d drafts a reply, w writes one.', 'toast No draft here: d drafts a reply, w writes one.', 'toast No draft here: d drafts a reply, w writes one.'])
    v.drafts.set('t:T2', { by: 'you', text: 'hi', state: 'ready' })
    log = []
    for (const k of ['p', 'e', 'x']) reviewKey(v, k, keyIo(log), W)
    assert.deepEqual(log.filter(l => l !== 'draw'), ['post t:T2', 'write t:T2', 'discard t:T2'])
    v.drafts.set('t:T2', { by: 'claude', text: '', state: 'drafting' })
    log = []
    reviewKey(v, 'p', keyIo(log), W)
    assert.deepEqual(log.filter(l => l !== 'draw'), ['toast Claude is still drafting it.'])
    v.pick = { path: 'src/checkout.ts', a: 1, b: 2 }
    log = []
    reviewKey(v, '?', keyIo(log), W)
    assert.deepEqual(log.filter(l => l !== 'draw'), ['ask {"kind":"lines"}'])
    // Esc clears the pick first, then closes.
    log = []
    reviewKey(v, '\x1b', keyIo(log), W)
    reviewKey(v, '\x1b', keyIo(log), W)
    assert.equal(v.pick, undefined)
    assert.deepEqual(log.filter(l => l !== 'draw'), ['close'])
  })
  test('on a comment: ? and w; f, d, R say what they are for; nothing selected; a resolved thread', () => {
    const v = ready()
    v.sel = `c:${v.talk!.comments.at(-1)!.url}`
    const log: string[] = []
    for (const k of ['?', 'w', 'f', 'd', 'R']) reviewKey(v, k, keyIo(log), W)
    assert.deepEqual(log.filter(l => l !== 'draw').map(l => l.replace(v.sel!, 'c:X')), ['ask {"kind":"explain","key":"c:X"}', 'write c:X', 'toast Fix it is for a review thread; ? explains a comment.', 'toast Drafting is for a review thread: w writes a reply here.', 'toast Only a review thread can be resolved.'])
    v.sel = 't:T1'
    const l2: string[] = []
    reviewKey(v, 'R', keyIo(l2), W)
    assert.deepEqual(l2.filter(l => l !== 'draw'), ['toast This thread is resolved already.'])
    v.sel = undefined
    v.files = [{ path: 'a', additions: 0, deletions: 0 }]
    v.top = 0
    const l3: string[] = []
    reviewKey(v, ']', keyIo(l3), W)
    reviewKey(v, 'f', keyIo(l3), W)
    assert.ok(l3.includes('toast Select a thread or comment first: n goes to the next one.'))
  })
  test('writing a reply: the box has the keys but Enter and Esc; the question: only y goes ahead', () => {
    const v = ready()
    v.writing = { key: 't:T2' }
    const log: string[] = []
    assert.equal(reviewKey(v, 'a', keyIo(log), W), false)
    assert.equal(reviewKey(v, '?', keyIo(log), W), false)
    assert.equal(reviewKey(v, '\r', keyIo(log), W), true)
    assert.equal(reviewKey(v, '\x1b', keyIo(log), W), true)
    assert.deepEqual(log.filter(l => l !== 'draw'), ['save', 'cancel'])
    delete v.writing
    v.confirm = { kind: 'post', key: 't:T2', login: 'alice' }
    const l2: string[] = []
    for (const k of ['q', 'p', 'y', 'n', 'Y', 'N', '\x1b']) reviewKey(v, k, keyIo(l2), W)
    assert.deepEqual(l2.filter(l => l !== 'draw'), ['toast y goes ahead, n or Esc doesn\'t.', 'toast y goes ahead, n or Esc doesn\'t.', 'answer true', 'answer false', 'answer true', 'answer false', 'answer false'])
    // Claude's own permission question has y and n first.
    assert.equal(reviewKey(v, 'y', keyIo(), { permission: true, ask: false }), false)
    v.confirm.error = 'x'
    const l3: string[] = []
    reviewKey(v, 'z', keyIo(l3), W)
    assert.deepEqual(l3.filter(l => l !== 'draw'), ['toast Esc closes it.'])
  })
  test('the footer: what is picked, the draft\'s keys, the thread\'s, the comment\'s; only the question while it is open', () => {
    const v = ready()
    layout(v, 100, NOW, acts())
    const f = () => plain(footerLine(v, 100, true))
    v.sel = 't:T2'
    assert.match(f(), /^\? explain · f fix it · d draft a reply · R resolve · w reply/)
    v.drafts.set('t:T2', { by: 'claude', text: 'x', state: 'ready' })
    assert.match(f(), /^p post · e edit · x discard/)
    v.sel = `c:${v.talk!.comments.at(-1)!.url}`
    assert.match(f(), /^\? explain · w reply/)
    v.pick = { path: 'src/checkout.ts', a: 1, b: 1 }
    assert.match(f(), /^\? ask Claude about these lines .*Esc clear$/)
    v.confirm = { kind: 'resolve', key: 't:T2', login: 'alice' }
    assert.equal(f().trim(), 'Resolve this thread on GitHub as @alice? y / n')
  })
})

describe('drafts and the question before GitHub', () => {
  test('a draft\'s text: what you wrote, or Claude\'s answer once it comes (or why it didn\'t)', () => {
    assert.equal(draftText({ by: 'you', text: 'mine', state: 'ready' }), 'mine')
    const d = { by: 'claude' as const, text: '', state: 'drafting' as const, aside: { answer: 'Good catch.', state: 'answered' } }
    assert.equal(draftText(d), 'Good catch.')
    assert.equal(d.state, 'ready')
    const bad: Parameters<typeof draftText>[0] = { by: 'claude', text: '', state: 'drafting', aside: { answer: '', state: 'failed', error: 'no' } }
    draftText(bad)
    assert.equal(bad.state, 'failed')
    assert.match(bad.error!, /no/)
  })
  test('the question: who you are, from gh once; its words; the rows under the thread', async () => {
    assert.equal(confirmSpans({ kind: 'post', key: 'k', login: 'alice' }).map(s => s.text).join(''), 'Post this reply to GitHub as @alice? y / n')
    assert.match(confirmSpans({ kind: 'resolve', key: 'k' }).map(s => s.text).join(''), /^Asking gh who you are…/)
    assert.match(confirmSpans({ kind: 'resolve', key: 'k', login: 'alice' }).map(s => s.text).join(''), /^Resolve this thread on GitHub as @alice\? y \/ n/)
    assert.match(confirmSpans({ kind: 'post', key: 'k', error: 'gh broke' }).map(s => s.text).join(''), /gh broke/)
    const v = ready()
    v.drafts.set('t:T2', { by: 'claude', text: 'Good catch: I will check validUntil.', state: 'ready' })
    const calls: string[] = []
    const toasts: string[] = []
    const io: PostIo = { gh: fakeGh([[/^api user$/, { stdout: '{"login":"alice"}' }]], calls), draw: () => {}, toast: s => toasts.push(s) }
    await openConfirm(v, 'post', 't:T2', io)
    assert.deepEqual(v.confirm, { kind: 'post', key: 't:T2', login: 'alice' })
    assert.equal(v.login, 'alice')
    v.sel = 't:T2'
    const t = layout(v, 100, NOW, acts()).lines.map(plain)
    assert.ok(t.some(l => /✻ {2}Claude · draft reply · not posted/.test(l)))
    assert.ok(t.some(l => l.includes('Post this reply to GitHub as @alice? y / n')))
    // n: nothing goes, the draft stays.
    await answerConfirm(v, false, io)
    assert.equal(v.confirm, undefined)
    assert.deepEqual(calls, ['api user'])
    assert.ok(v.drafts.has('t:T2'))
    assert.deepEqual(toasts, ['Not posted: the draft stays here.'])
    // Again: gh isn't asked who you are twice.
    await openConfirm(v, 'post', 't:T2', io)
    assert.deepEqual(calls, ['api user'])
    const t2 = layout(v, 100, NOW, acts()).lines.map(plain)
    assert.ok(t2.some(l => /↑ post · ✎ edit · ✕ discard/.test(l)) === false)
  })
  test('y posts (a thread\'s reply by GraphQL), drops the draft and loads the comments again; a failure keeps it with gh\'s words', async () => {
    const v = ready()
    v.drafts.set('t:T2', { by: 'claude', text: ' Good catch. ', state: 'ready' })
    v.login = 'alice'
    const calls: string[] = []
    const toasts: string[] = []
    let fail = true
    const gh: Gh = async args => {
      const s = args.join(' ')
      calls.push(s)
      if (s.includes('addPullRequestReviewThreadReply')) return fail ? { ok: false, stdout: '', stderr: 'gh: GraphQL: Resource not accessible by integration\n' } : { ok: true, stdout: '{"data":{}}', stderr: '' }
      return { ok: true, stdout: JSON.stringify(talkJson(NOW)), stderr: '' }
    }
    const io: PostIo = { gh, draw: () => {}, toast: s => toasts.push(s) }
    await openConfirm(v, 'post', 't:T2', io)
    assert.equal(calls.length, 0)
    await answerConfirm(v, true, io)
    assert.equal(v.drafts.get('t:T2')!.state, 'failed')
    assert.equal(v.drafts.get('t:T2')!.error, 'Couldn\'t post it: GraphQL: Resource not accessible by integration')
    assert.deepEqual(toasts, ['Not posted: gh said why, under the draft.'])
    fail = false
    await openConfirm(v, 'post', 't:T2', io)
    await answerConfirm(v, true, io)
    assert.equal(v.drafts.has('t:T2'), false)
    assert.match(calls[1]!, /addPullRequestReviewThreadReply.* -f thread=T2 -f body=Good catch\.$/)
    assert.match(calls[2]!, /^api graphql -f query=query/)
    assert.equal(toasts.at(-1), 'Posted to GitHub as @alice.')
  })
  test('resolve: asks first; y resolves; a failure says why under the thread; nothing to post, still drafting, resolved, gone', async () => {
    const v = ready()
    v.login = 'alice'
    const calls: string[] = []
    const toasts: string[] = []
    let ok = false
    const io: PostIo = { gh: async args => (calls.push(args.join(' ')), args.join(' ').includes('resolveReviewThread') ? (ok ? { ok: true, stdout: '{}', stderr: '' } : { ok: true, stdout: '{"errors":[{"message":"Not allowed"}]}', stderr: '' }) : { ok: true, stdout: JSON.stringify(talkJson(NOW)), stderr: '' }), draw: () => {}, toast: s => toasts.push(s) }
    await openConfirm(v, 'resolve', 't:T2', io)
    assert.equal(v.confirm!.kind, 'resolve')
    await answerConfirm(v, true, io)
    assert.deepEqual(v.notice, { key: 't:T2', text: 'Couldn\'t resolve it: Not allowed' })
    ok = true
    await openConfirm(v, 'resolve', 't:T2', io)
    await answerConfirm(v, true, io)
    assert.equal(toasts.at(-1), 'Resolved on GitHub as @alice.')
    assert.match(calls.filter(c => c.includes('resolveReviewThread'))[1]!, /-f thread=T2$/)
    // Not offered.
    const t: string[] = []
    const io2: PostIo = { ...io, toast: s => t.push(s) }
    await openConfirm(v, 'post', 't:T3', io2)
    v.drafts.set('t:T3', { by: 'claude', text: '', state: 'drafting' })
    await openConfirm(v, 'post', 't:T3', io2)
    await openConfirm(v, 'resolve', 't:T1', io2)
    await openConfirm(v, 'resolve', 't:NOPE', io2)
    assert.deepEqual(t, ['No draft to post here.', 'Claude is still drafting it.', 'This thread is resolved already.', 'That thread is gone: r loads the PR again.'])
    assert.equal(v.confirm, undefined)
    // gh can't say who you are: the question says why, and y does nothing.
    delete v.login
    const v2 = ready()
    v2.drafts.set('t:T2', { by: 'you', text: 'x', state: 'ready' })
    const c2: string[] = []
    const io3: PostIo = { gh: fakeGh([[/^api user$/, { ok: false, stderr: 'HTTP 401: Bad credentials' }]], c2), draw: () => {}, toast: () => {} }
    await openConfirm(v2, 'post', 't:T2', io3)
    assert.match(v2.confirm!.error!, /^Couldn't ask gh who you are: HTTP 401: Bad credentials/)
    await answerConfirm(v2, true, io3)
    assert.deepEqual(c2, ['api user'])
    assert.equal(v2.confirm, undefined)
    // Discard: the draft and its question go.
    v2.drafts.set('t:T2', { by: 'you', text: 'x', state: 'ready' })
    v2.confirm = { kind: 'post', key: 't:T2' }
    discardDraft(v2, 't:T2')
    assert.equal(v2.drafts.size, 0)
    assert.equal(v2.confirm, undefined)
    discardDraft(v2, 't:T2')
  })
})

describe('to GitHub (gh api)', () => {
  test('who you are; its failures', async () => {
    assert.deepEqual(await whoAmI(fakeGh([[/./, { stdout: '{"login":"alice","id":7}' }]]), URL, '/w'), { login: 'alice' })
    const calls: string[] = []
    await whoAmI(fakeGh([[/./, { stdout: '{"login":"alice"}' }]], calls), 'https://git.example.com/o/n/pull/1', '/w')
    assert.deepEqual(calls, ['api --hostname git.example.com user'])
    assert.deepEqual(await whoAmI(fakeGh([[/./, { stdout: 'not json' }]]), URL, '/w'), { error: 'gh api user gave no login.' })
    assert.deepEqual(await whoAmI(fakeGh([[/./, { ok: false, missing: true }]]), URL, '/w'), { error: 'gh isn\'t installed.' })
    assert.deepEqual(await whoAmI(fakeGh([[/./, { ok: false, stderr: '' }]]), URL, '/w'), { error: 'gh api user failed' })
    assert.deepEqual(await whoAmI(noGh, 'nope', '/w'), { error: 'The PR has no link to ask GitHub about.' })
  })
  test('a reply: to a thread by GraphQL, to the conversation by REST; GraphQL\'s own errors', async () => {
    const calls: string[] = []
    const gh = fakeGh([[/./, { stdout: '{"data":{}}' }]], calls)
    assert.deepEqual(await postReply(gh, { url: URL, number: 152 }, { thread: 'T2' }, 'hi', '/w'), { ok: true })
    assert.deepEqual(await postReply(gh, { url: URL, number: 152 }, { conversation: true }, '@alice hi', '/w'), { ok: true })
    assert.match(calls[0]!, /^api graphql -f query=mutation\(\$thread: ID!, \$body: String!\) \{ addPullRequestReviewThreadReply.* -f thread=T2 -f body=hi$/)
    assert.equal(calls[1], 'api -X POST repos/acme/shop/issues/152/comments -f body=@alice hi')
    assert.deepEqual(await postReply(fakeGh([[/./, { stdout: '{"errors":[{"message":"Thread is locked"}]}' }]]), { url: URL, number: 1 }, { thread: 'T' }, 'x', '/w'), { error: 'Thread is locked' })
    assert.deepEqual(await postReply(fakeGh([[/./, { ok: false, stderr: 'HTTP 403\n' }]]), { url: URL, number: 1 }, { conversation: true }, 'x', '/w'), { error: 'HTTP 403' })
    assert.deepEqual(await postReply(noGh, { url: 'x', number: 1 }, { conversation: true }, 'x', '/w'), { error: 'The PR has no link to post to.' })
  })
  test('resolve', async () => {
    const calls: string[] = []
    assert.deepEqual(await resolveThread(fakeGh([[/./, { stdout: '{}' }]], calls), URL, 'T2', '/w'), { ok: true })
    assert.match(calls[0]!, /^api graphql -f query=mutation\(\$thread: ID!\) \{ resolveReviewThread.* -f thread=T2$/)
    assert.deepEqual(await resolveThread(fakeGh([[/./, { ok: false, stderr: 'boom' }]]), URL, 'T2', '/w'), { error: 'boom' })
    assert.deepEqual(await resolveThread(noGh, 'x', 'T2', '/w'), { error: 'The PR has no link to resolve on.' })
  })
})

describe('back from a message: the part it asked about', () => {
  /** The review as a message's click opens it: loaded, gone to `where` (before the frame, as the app does), laid out at 120 × 30. */
  const go = (v: View, where: NonNullable<View['goal']>['where'], sha?: string) => {
    const said: string[] = []
    v.goal = { where, ...(sha ? { sha } : {}) }
    reachGoal(v, s => said.push(s))
    const shown = chatArea(v, 120, 30, NOW, acts(), '⠋').map(plain)
    return { said, shown }
  }
  test('each ask says where it is about, and the head commit; the mark keeps them (an old one has none)', async () => {
    const v = ready()
    const th = await buildAsk(v, { kind: 'explain', key: 't:T2' }, noGh)
    assert.ok(!('error' in th))
    assert.deepEqual([th.where, th.sha], [{ kind: 'unit', key: 't:T2' }, 'abc123'])
    const r = await buildAsk(v, { kind: 'review' }, noGh)
    assert.ok(!('error' in r))
    assert.deepEqual(r.where, { kind: 'review' })
    const f = await buildAsk(v, { kind: 'failure', url: JOB }, noGh)
    assert.ok(!('error' in f))
    assert.deepEqual(f.where, { kind: 'failure', url: JOB, name: 'test (macos)' })
    // Lines 42 to 45 of checkout.ts: by their numbers (a removed line by its old one, a line both have by both).
    v.pick = { path: 'src/checkout.ts', a: 19, b: 16 }
    const l = await buildAsk(v, { kind: 'lines' }, noGh)
    assert.ok(!('error' in l))
    assert.deepEqual(l.where, { kind: 'lines', path: 'src/checkout.ts', a: { new: 42 }, b: { new: 45 } })
    const p = patch(v, 'src/checkout.ts')
    assert.deepEqual([findLine(p, { old: 33 }), findLine(p, { new: 43 }), findLine(p, { old: 31, new: 40 }), findLine(p, { new: 999 }), findLine(p, { new: 40 })], [14, 17, 12, -1, -1])
    assert.deepEqual([lineAt(flat(p)[13]!.l), lineAt(flat(p)[14]!.l)], [{ old: 32, new: 41 }, { old: 33 }])
    const sent: Sent = { pr: l.pr, title: l.title, parts: l.parts, where: l.where!, sha: 'abc123' }
    const m = markOf(sent, NOW)
    assert.deepEqual([m.where, m.sha], [l.where, 'abc123'])
    const old = markOf({ pr: l.pr, title: '', parts: [] }, NOW)
    assert.ok(!('where' in old) && !('sha' in old))
  })
  test('it waits for the PR, its diff, comments and logs (a refresh too); a PR that failed to load drops it', () => {
    const v = ready()
    v.isTalkLoading = true
    v.goal = { where: { kind: 'review' } }
    reachGoal(v, () => assert.fail('said'))
    assert.ok(v.goal)
    v.isTalkLoading = false
    v.isRefreshing = true
    reachGoal(v, () => {})
    assert.ok(v.goal)
    v.isRefreshing = false
    v.logs.set(JOB, { loading: true })
    reachGoal(v, () => {})
    assert.ok(v.goal)
    const w = newView({ arg: '152', number: 152 }, '/tmp')
    w.goal = { where: { kind: 'review' } }
    reachGoal(w, () => {})
    assert.ok(w.goal)
    w.failed = { title: 'no', hint: '' }
    reachGoal(w, () => {})
    assert.equal(w.goal, undefined)
  })
  test('lines: picked again and in view; the head moved: said; the lines gone: the file, and why', () => {
    const v = ready()
    v.top = 0
    v.sel = 't:T2'
    let r = go(v, { kind: 'lines', path: 'src/checkout.ts', a: { old: 33 }, b: { new: 43 } }, 'abc123')
    assert.deepEqual(v.pick, { path: 'src/checkout.ts', a: 14, b: 17 })
    assert.equal(v.sel, undefined)
    assert.deepEqual(r.said, [])
    assert.ok(r.shown.some(l => /◂ 4 lines picked/.test(l)), r.shown.join('\n'))
    assert.ok(r.shown.some(l => /^▌/.test(l)))
    // A viewed (folded) file opens.
    v.viewed.add('src/checkout.ts')
    v.version++
    r = go(v, { kind: 'lines', path: 'src/checkout.ts', a: { new: 11 }, b: { new: 11 } }, 'old999')
    assert.ok(v.opened.has('src/checkout.ts'))
    assert.deepEqual(v.pick, { path: 'src/checkout.ts', a: 2, b: 2 })
    assert.deepEqual(r.said, ['The PR has new commits since: line 11 may read differently now.'])
    // Not in the diff any more: the file, at its top, and why.
    r = go(v, { kind: 'lines', path: 'src/checkout.ts', a: { new: 80 }, b: { new: 84 } }, 'old999')
    assert.equal(v.pick, undefined)
    assert.match(r.shown[0]!, /◂ src\/checkout\.ts · 1 of 5/)
    assert.deepEqual(r.said, ['Lines 80–84 of checkout.ts aren\'t in the diff now: the PR changed since.'])
    r = go(v, { kind: 'lines', path: 'src/gone.ts', a: { new: 1 }, b: { new: 1 } })
    assert.deepEqual(r.said, ['src/gone.ts isn\'t in the PR now.'])
    assert.match(r.shown[0]!, /◂ Overview/)
  })
  test('a comment among the earlier ones, a bot\'s, a resolved thread: opened and selected; one gone said', () => {
    const v = ready()
    const first = `c:${v.talk!.comments[0]!.url}`
    let r = go(v, { kind: 'unit', key: first })
    assert.equal(v.sel, first)
    assert.equal(v.folds.get('earlier'), false)
    assert.ok(r.shown.some(l => l.includes('Taking a look this afternoon.')), r.shown.join('\n'))
    const bot = `c:${v.talk!.comments.find(n => n.isBot)!.url}`
    r = go(v, { kind: 'unit', key: bot })
    assert.equal(v.sel, bot)
    assert.ok(r.shown.some(l => l.includes('Coverage 91.2%') && l.includes('▾')) || r.shown.some(l => /▾ .*codecov/.test(l)), r.shown.join('\n'))
    r = go(v, { kind: 'unit', key: 't:T1' })
    assert.equal(v.sel, 't:T1')
    assert.equal(v.folds.get('t:T1'), false)
    assert.ok(r.shown.some(l => /▾ {2}C {2}carol {2}✓ resolved/.test(l)), r.shown.join('\n'))
    r = go(v, { kind: 'unit', key: 't:T99' })
    assert.deepEqual(r.said, ['That thread isn\'t on the PR any more.'])
    r = go(v, { kind: 'unit', key: 'c:https://example.com/gone' })
    assert.deepEqual(r.said, ['That comment isn\'t on the PR any more.'])
  })
  test('a failing check: its row on a band till the next key; a run again found by its name; passing now said; the overview', () => {
    const v = ready()
    let r = go(v, { kind: 'failure', url: JOB, name: 'test (macos)' })
    assert.equal(v.mark, `check:${JOB}`)
    assert.deepEqual(r.said, [])
    const row = layout(v, 120, NOW, acts()).lines.find(l => plain(l).includes('test (macos)') && plain(l).includes('failed'))!
    assert.ok(row.every(s => s.style?.bg === 237))
    reviewKey(v, '\x1b[B', keyIo(), W)
    assert.equal(v.mark, undefined)
    // Run again: a new link, passing now.
    const again = 'https://github.com/acme/shop/actions/runs/9/job/9'
    v.pr = { ...v.pr!, checks: v.pr!.checks.map(c => (c.name === 'test (macos)' ? { ...c, url: again, state: 'pass' as const } : c)) }
    r = go(v, { kind: 'failure', url: JOB, name: 'test (macos)' })
    assert.equal(v.mark, `check:${again}`)
    assert.deepEqual(r.said, ['test (macos) passes now.'])
    r = go(v, { kind: 'failure', url: JOB, name: 'gone' })
    assert.deepEqual(r.said, ['gone isn\'t among the PR\'s checks any more.'])
    v.top = 40
    r = go(v, { kind: 'review' })
    assert.equal(v.top, 0)
    assert.match(r.shown[0]!, /◂ Overview/)
  })
})

describe('a new comment on the PR itself', () => {
  test('＋ comment on the PR ends the conversation; w with nothing selected on the overview writes one; n never stops on it', () => {
    const v = ready()
    const t = layout(v, 120, NOW, acts()).lines.map(plain)
    const at = t.findIndex(l => l.includes('＋ comment on the PR'))
    assert.ok(at > t.findIndex(l => l.includes('Fixing the expiry check now')))
    assert.match(t[at]!, /＋ comment on the PR {3}✻ draft it with Claude {2}sends it the whole diff, the description and the comments/)
    // Narrow: Claude's note goes first, then its button.
    assert.ok(!layout(v, 60, NOW, acts()).lines.map(plain).find(l => l.includes('＋ comment'))!.includes('sends it'))
    const log: string[] = []
    reviewKey(v, 'w', keyIo(log), W)
    assert.deepEqual(log.filter(l => l !== 'draw'), ['write new'])
    // On a file, w with nothing selected doesn't.
    chatArea(v, 120, 30, NOW, acts(), '⠋')
    v.top = v.layout!.bars[0]! + 1
    log.length = 0
    reviewKey(v, 'w', keyIo(log), W)
    assert.match(log[0]!, /^toast Select a thread or comment first/)
    // Selected: w writes, d drafts with Claude; ? f R say what they are for.
    v.sel = NEW
    log.length = 0
    for (const k of ['w', 'd', '?', 'f', 'R']) reviewKey(v, k, keyIo(log), W)
    assert.deepEqual(log.filter(l => !l.startsWith('draw')), ['write new', 'draft new', 'toast ? explains a comment or thread: n selects one. Here, w writes a comment and d has Claude draft one.', 'toast Fix it is for a review thread.', 'toast Only a review thread can be resolved.'])
    // n and N go through the comments and threads, not to it.
    v.sel = 'c:https://github.com/acme/shop/pull/152#discussion_c6'
    reviewKey(v, 'n', keyIo(), W)
    assert.equal(v.sel, 't:T1')
  })
  test('? on the earlier comments\' row never asks about the whole PR', () => {
    const v = ready()
    v.sel = 'earlier'
    const log: string[] = []
    reviewKey(v, '?', keyIo(log), W)
    reviewKey(v, 'w', keyIo(log), W)
    assert.deepEqual(log.filter(l => !l.startsWith('draw')), ['toast c unfolds the earlier comments; then n selects one, and ? explains it.', 'toast c unfolds the earlier comments; then n selects one.'])
  })
  test('its draft: you · draft · not posted with ↑ post · ✎ edit · ✕ discard; the question names a comment; y posts it to the conversation, n nothing', async () => {
    const v = ready()
    v.drafts.set(NEW, { by: 'you', text: 'Looks good once the expiry check lands.', state: 'ready' })
    v.sel = NEW
    let t = layout(v, 120, NOW, acts()).lines.map(plain)
    assert.ok(!t.some(l => l.includes('＋ comment on the PR')))
    const head = t.findIndex(l => /Y {2}you · draft · not posted/.test(l))
    assert.ok(head > 0)
    assert.match(t[head + 1]!, /^│ {5}Looks good once the expiry check lands\./)
    assert.ok(t.slice(head).some(l => /↑ post · ✎ edit · ✕ discard/.test(l)))
    assert.match(plain(footerLine(v, 120, false)), /^p post · e edit · x discard/)
    const log: string[] = []
    for (const k of ['p', 'e', 'x']) reviewKey(v, k, keyIo(log), W)
    assert.deepEqual(log.filter(l => !l.startsWith('draw')), ['post new', 'write new', 'discard new'])
    const calls: string[] = []
    const toasts: string[] = []
    const io: PostIo = { gh: fakeGh([[/^api user$/, { stdout: '{"login":"alice"}' }], [/^api graphql/, { stdout: JSON.stringify(talkJson(NOW)) }]], calls), draw: () => {}, toast: s => toasts.push(s) }
    await openConfirm(v, 'post', NEW, io)
    assert.equal(confirmSpans(v.confirm!).map(s => s.text).join(''), 'Post this comment to GitHub as @alice? y / n')
    t = layout(v, 120, NOW, acts()).lines.map(plain)
    assert.ok(t.some(l => l.includes('Post this comment to GitHub as @alice? y / n')))
    await answerConfirm(v, false, io)
    assert.deepEqual(calls, ['api user'])
    assert.ok(v.drafts.has(NEW))
    await openConfirm(v, 'post', NEW, io)
    await answerConfirm(v, true, io)
    assert.equal(calls[1], 'api -X POST repos/acme/shop/issues/152/comments -f body=Looks good once the expiry check lands.')
    assert.equal(v.drafts.has(NEW), false)
    assert.equal(toasts.at(-1), 'Posted to GitHub as @alice.')
  })
  test('writing it, Claude drafting it: what Claude was sent shows under the draft', () => {
    const v = ready()
    v.writing = { key: NEW }
    let t = layout(v, 120, NOW, acts()).lines.map(plain)
    assert.ok(t.some(l => /Y {2}you · writing a comment in the box below/.test(l)))
    delete v.writing
    v.drafts.set(NEW, { by: 'claude', text: '', state: 'drafting', aside: { answer: 'Nice', state: 'asking' }, sent: [{ label: 'whole diff', detail: '5 files' }, { label: 'description' }, { label: 'conversation', detail: '6 comments' }] })
    t = layout(v, 120, NOW, acts(), '⠙').lines.map(plain)
    assert.ok(t.some(l => /✻ {2}Claude · ⠙ drafting a comment aside…/.test(l)), t.join('\n'))
    assert.ok(t.some(l => /📎 sent to Claude: whole diff, 5 files · description · conversation, 6 comments/.test(l)))
    v.drafts.get(NEW)!.aside!.state = 'answered'
    t = layout(v, 120, NOW, acts()).lines.map(plain)
    assert.ok(t.some(l => /Claude · draft comment · not posted/.test(l)))
    // What Claude reads: the whole diff, the description, the conversation; the note says it is a new comment.
    const parts = [...wholeParts(v.pr!, v.files!), conversationPart(v.talk!.comments, 'alice')]
    const q = draftQuestion(prRef(v.pr!), parts, 'alice', true)
    assert.match(q, /^Draft a new comment on PR #152 in acme\/shop, as alice\. Only these parts of the PR are shared with you:/)
    assert.match(q, /<pr-part name="conversation">\nThe PR's conversation, oldest first:\n\ncarol, [^\n]*:\nTaking a look/)
    assert.match(DRAFT_COMMENT_NOTE, /new comment on a pull request/)
    assert.deepEqual(conversationPart([], 'alice'), { label: 'conversation', detail: '0 comments', text: 'The PR\'s conversation has no comments yet.' })
  })
})

describe('authors in colour', () => {
  test('a bot\'s badge and name are a palette colour, never grey; its tag says bot', () => {
    const s = personSpans('codecov', { bot: true })
    assert.notEqual(s[0]!.style!.bg, 246)
    assert.notEqual(s[1]!.style!.fg, 250)
    assert.equal(s[0]!.style!.bg, s[1]!.style!.fg)
    // Its bot tag too: in its colour, not a grey block.
    assert.equal(s.at(-1)!.style!.bg, s[1]!.style!.fg)
    assert.equal(s.map(x => x.text).join(''), ' C  codecov  bot ')
  })
  test('the description\'s author, those asked to review, the panel\'s thread starters: in their colour', () => {
    const v = ready()
    v.pr = { ...v.pr!, requested: ['dave'] }
    const t = layout(v, 120, NOW, acts()).lines
    const grey = new Set([243, 244, 245, 246, 250, 252])
    for (const name of ['alice', 'dave']) {
      const spans = t.flatMap(l => l.filter(s => s.text === name))
      assert.ok(spans.length, name)
      for (const sp of spans) assert.ok(!grey.has(sp.style?.fg ?? 243), `${name} is grey`)
    }
  })
})
