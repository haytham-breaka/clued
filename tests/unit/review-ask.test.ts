// /review's asks (app/review-ask.ts, and where review.ts uses them): each ask's parts and their names,
// the hidden note, "Claude has seen", a failing check's log and the test lines it names (from the
// diff or from GitHub), ✎ fix it only on the PR's branch, what goes to GitHub (after y only), picked
// lines, the keys, and the draft and question rows.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { addSeen, askNote, attachSpans, commentPart, diffPart, diffText, draftQuestion, failureParts, fileAt, fileRef, flat, fromDiff, logWindow, markFor, markOf, onPrBranch, postReply, prRef, resolveThread, threadAt, threadParts, whoAmI, wholeParts } from '../../app/review-ask.ts'
import type { Git, Sent } from '../../app/review-ask.ts'
import { answerConfirm, buildAsk, confirmSpans, discardDraft, draftText, footerLine, layout, mergeFiles, newView, openConfirm, parsePr, pickAt, reviewKey, seenSpans } from '../../app/review.ts'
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
    assert.deepEqual(parts.map(p => [p.label, p.detail]), [['test (macos) log', `${log.all.length} lines`], ['test/checkout.test.ts 12–30', undefined]])
    assert.match(parts[1]!.text, /^test\/checkout\.test\.ts, lines 12–30 at the PR's head \(the log points at line 24\):\n12 {2}test\('case 10'/)
    // A file not in the diff: from GitHub, cut at its end.
    const other = { all: ['FAIL', '  at lib/util.ts:5:1'], at: 0 }
    const calls: string[] = []
    const gh = fakeGh([[/lib\/util\.ts/, { stdout: 'a\nb\nc\nd\ne\nf\ng\n' }]], calls)
    const got = await failureParts({ name: 'lint' }, other, v.pr!, v.files!, gh, '/w')
    assert.equal(got[0]!.detail, '2 lines')
    assert.equal(got[1]!.label, 'lib/util.ts 1–7')
    assert.match(calls[0]!, new RegExp(`contents/lib/util\\.ts\\?ref=${v.pr!.headSha}$`))
    // GitHub hasn't it, or the line is past its end: the log only.
    assert.equal((await failureParts({ name: 'lint' }, other, v.pr!, v.files!, fakeGh([[/./, { ok: false }]]), '/w')).length, 1)
    assert.equal((await failureParts({ name: 'lint' }, other, v.pr!, v.files!, fakeGh([[/./, { stdout: 'a\nb' }]]), '/w')).length, 1)
    // A log that names no file, and a one-line log.
    const bare = await failureParts({ name: 'x' }, { all: ['boom'], at: 0 }, v.pr!, v.files!, noGh, '/w')
    assert.deepEqual(bare.map(p => p.detail), ['1 line'])
  })
})

describe('what Claude reads, and what the user sees of it', () => {
  const pr = { number: 152, url: URL, repo: 'acme/shop', head: 'discount-codes' }
  test('the note: the parts, that nothing else went, and not to fetch more; fix it; a follow-up', () => {
    const s: Sent = { pr, title: '? explain', parts: [{ label: 'a "b"', text: 'TEXT A' }, { label: 'c', detail: 'd', text: 'TEXT C' }] }
    const n = askNote(s, [])
    assert.match(n, /^The user asked this from clued's review of PR #152 in acme\/shop\. The app attached only these parts of the PR; nothing else from it was sent:\n<pr-part name="a 'b'">\nTEXT A\n<\/pr-part>\n<pr-part name="c">\nTEXT C\n<\/pr-part>\nDon't fetch more of the PR yourself/)
    assert.ok(!n.includes('Make the change'))
    assert.match(askNote({ ...s, fix: true }, []), /Make the change this thread asks for in the working tree here, where the PR's branch discount-codes is checked out.*Don't commit, push, or post anything on GitHub\./)
    assert.match(askNote({ pr: { ...pr, repo: '' }, title: '', parts: [] }, []), /^The user writes this from clued's review of PR #152, as part of it\. Of the PR you have seen only what the app sent: nothing yet\./)
    assert.match(askNote({ pr, title: '', parts: [] }, ['x', 'y']), /seen only what the app sent: x · y\./)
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
    assert.deepEqual([f.title, f.prompt, f.parts.map(p => p.label)], ['? explain failure', 'Why does test (macos) fail?', ['test (macos) log', 'test/checkout.test.ts 12–30']])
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
