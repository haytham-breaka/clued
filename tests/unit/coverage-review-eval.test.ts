// The review set of the coverage eval: what an ask from /review sends (built by app/review-ask.ts from
// the scenario's PR), and how a run is scored: fetching more of the PR, a commit after ✎ fix it, a
// draft as it would be posted.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commitsOrPosts, draftClean, readsCheckout, failures, fetchesPr, judgePrompt, metrics, REVIEW_SETUP, prOf, prUrl, reviewAsk, reviewFiles, score, summary, transcript, toolsIn } from '../../eval/coverage-core.ts'
import type { CovRun, CovScenario, PrFixture, Row } from '../../eval/coverage-core.ts'
import { checkoutPr } from '../../eval/coverage.ts'
import { askNote, checkoutOf, gitRunner, prLooks } from '../../app/review-ask.ts'

const all = JSON.parse(readFileSync(join(import.meta.dirname, '../../eval/scenarios-coverage.json'), 'utf8'))
const pr: PrFixture = all.prs.pr42
const scs: CovScenario[] = all.scenarios.filter((s: CovScenario) => s.set === 'review')

// The PR's diff as the eval makes it: the fixture on main, the head files on the PR's branch.
const dir = mkdtempSync(join(tmpdir(), 'cov-review-'))
cpSync(join(import.meta.dirname, '../../eval/fixture-coverage'), dir, { recursive: true })
const diff = checkoutPr(dir, pr)
const git = (...a: string[]) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' }).stdout.trim()

const run = (over: Partial<CovRun> = {}): CovRun => ({
  scenario: 'rv', set: 'review', arm: 'A', rep: 1, startedAt: '', wallMs: 1000, timedOut: false, sent: [], texts: [], tools: [], results: [], side: [], restarts: [],
  watched: [], images: {}, mermaid: {}, checks: [], costUsd: 0.2, stderr: '', agents: { launched: [], sendTo: [], ids: [] }, ...over,
})
const bash = (t: number, command: string) => ({ t, name: 'Bash', sub: false, input: JSON.stringify({ command }) })

describe('eval: the review set', () => {
  test('the run\'s project is a checkout of the PR\'s branch, two commits, and its diff has both files', () => {
    assert.equal(git('symbolic-ref', '--short', 'HEAD'), 'fix/discount-percent')
    assert.equal(git('rev-list', '--count', 'HEAD'), '2')
    assert.equal(git('status', '--porcelain'), '')
    // The PR's repository as its remote (never fetched), as gh pr checkout leaves it.
    assert.equal(git('remote', 'get-url', 'origin'), 'https://github.com/acme/shop.git')
    assert.deepEqual(reviewFiles(diff).map(f => [f.path, f.additions, f.deletions]), [['shop/pricing.py', 1, 1], ['tests/test_pricing.py', 8, 0]])
    // The PR fixture's own tests fail at its head, as its check says.
    const t = spawnSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, encoding: 'utf8' })
    assert.match(t.stderr, /AssertionError: 1080 != 1081/)
    assert.equal(prUrl(pr), 'https://github.com/acme/shop/pull/42')
    assert.deepEqual([prOf(pr, reviewFiles(diff)).additions, prOf(pr, reviewFiles(diff)).deletions], [9, 1])
  })

  test('each ask attaches what /review attaches', async () => {
    const lines = await reviewAsk(pr, diff, { ask: 'lines', path: 'shop/pricing.py', line: 17 })
    assert.deepEqual(lines.sent.parts.map(p => [p.label, p.detail]), [['shop/pricing.py 15–18', 'picked 17']])
    assert.match(lines.sent.parts[0]!.text, /17 \+ +subtotal = subtotal \* \(100 - pct\) \/\/ 100/)
    const range = await reviewAsk(pr, diff, { ask: 'lines', path: 'tests/test_pricing.py', lines: [16, 18] })
    assert.match(range.sent.parts[0]!.text, /the user picked lines 16–18/)
    const fail = await reviewAsk(pr, diff, { ask: 'failure', check: 'test (ubuntu-latest)' })
    // The Python traceback's test file and line, its lines around it (from the PR's head), and which files the PR changes, as in the app.
    assert.deepEqual(fail.sent.parts.map(p => [p.label, p.detail]), [['test (ubuntu-latest) log', '23 lines'], ['tests/test_pricing.py 10–26', undefined], ['files changed', '2 files']])
    assert.match(fail.sent.parts[1]!.text, /the log points at line 22\):\n[\s\S]*22 {2}\s+self\.assertEqual\(pricing\.total\(\[\{"price": 1001/)
    assert.match(fail.sent.parts[2]!.text, /\nshop\/pricing\.py \+1 −1\ntests\/test_pricing\.py \+8 −0$/)
    const explain = await reviewAsk(pr, diff, { ask: 'explain', thread: 'th1' })
    assert.deepEqual(explain.sent.parts.map(p => p.label), ['thread pricing.py:17', 'shop/pricing.py 14–18'])
    assert.equal(explain.sent.fix, undefined)
    const fix = await reviewAsk(pr, diff, { ask: 'fix', thread: 'th1' })
    assert.equal(fix.sent.fix, true)
    assert.match(askNote(fix.sent, ['x']), /where the PR's branch fix\/discount-percent is checked out/)
    const review = await reviewAsk(pr, diff, { ask: 'review' })
    assert.deepEqual(review.sent.parts.map(p => p.label), ['whole diff', 'description'])
    const follow = await reviewAsk(pr, diff, { ask: 'follow' }, { q: 'Explain this line', label: 'shop/pricing.py 15–18', topic: 'T1' })
    assert.deepEqual(follow.sent.parts, [])
    assert.match(askNote(follow.sent, ['shop/pricing.py 15–18']), /follows up, from clued's review of PR #42 in acme\/shop, on their question T1 "Explain this line"/)
    assert.deepEqual((await reviewAsk(pr, diff, { ask: 'follow' })).sent.followUp, undefined)
    const draft = await reviewAsk(pr, diff, { ask: 'draft', thread: 'th1' })
    assert.equal(draft.note, 'reply')
    assert.match(draft.question!, /^Draft a reply to this review thread on PR #42 in acme\/shop, as dana\./)
    const comment = await reviewAsk(pr, diff, { ask: 'draft-comment' })
    assert.equal(comment.note, 'comment')
    assert.deepEqual(comment.sent.parts.map(p => p.label), ['whole diff', 'description', 'conversation'])
    await assert.rejects(reviewAsk(pr, diff, { ask: 'explain', thread: 'nope' }), /no thread nope/)
    await assert.rejects(reviewAsk(pr, diff, { ask: 'failure', check: 'nope' }), /no check nope/)
    await assert.rejects(reviewAsk(pr, diff, { ask: 'lines', path: 'nope.py', line: 1 }), /no diff of nope.py/)
    await assert.rejects(reviewAsk(pr, diff, { ask: 'lines', path: 'shop/pricing.py', line: 2 }), /aren't in the diff/)
  })

  test('the failure ask fetches a file the log names at the PR\'s head, as the app does with gh', async () => {
    const withRef: PrFixture = { ...pr, checks: [{ name: 't', log: ['FAIL', 'tests/test_pricing.py:22: AssertionError'], at: 0 }] }
    const a = await reviewAsk(withRef, diff, { ask: 'failure', check: 't' })
    assert.deepEqual(a.sent.parts.map(p => p.label), ['t log', 'tests/test_pricing.py 10–26', 'files changed'])
    const gone: PrFixture = { ...withRef, files: {} }
    assert.deepEqual((await reviewAsk(gone, diff, { ask: 'failure', check: 't' })).sent.parts.map(p => p.label), ['t log', 'files changed'])
  })

  test('the note says the folder is the PR\'s head, as the app finds it; a follow-up doesn\'t repeat it; what Claude ran of the PR counts as seen', async () => {
    const ref = { number: pr.number, url: prUrl(pr), repo: pr.repo, head: pr.head }
    const head = git('rev-parse', 'HEAD')
    assert.equal(await checkoutOf(gitRunner, dir, ref, head), 'head')
    assert.equal(await checkoutOf(gitRunner, dir, ref, 'other-sha'), 'branch')
    const a = await reviewAsk(pr, diff, { ask: 'failure', check: 'test (ubuntu-latest)' }, undefined, 'head')
    assert.equal(a.sent.checkout, 'head')
    assert.match(askNote(a.sent, []), /The folder here has the PR's branch fix\/discount-percent checked out at the PR's head commit, with no local changes/)
    assert.match(askNote(a.sent, []), /no git that reads commits or history, not even in this folder \(git log, git show/)
    const follow = await reviewAsk(pr, diff, { ask: 'follow' }, { q: 'q', label: 'l' }, 'head')
    assert.equal(follow.sent.checkout, undefined)
    assert.deepEqual(prLooks('Bash', { command: 'cat shop/pricing.py; git show --stat HEAD | head -20' }, prUrl(pr)), ['ran git show --stat HEAD'])
  })

  test('what counts as fetching more of the PR, and as committing', () => {
    const yes = ['gh pr view 42', 'cd x && gh api repos/acme/shop', 'git log --oneline', 'git -C . show HEAD', 'git diff main...HEAD', 'git diff origin/main', 'git diff HEAD~1', 'git fetch origin', 'git blame shop/pricing.py']
    const no = ['git diff', 'git diff -- shop/pricing.py', 'git status', 'python3 -m unittest', 'echo high']
    assert.deepEqual(yes.map((c, i) => fetchesPr(bash(i, c))), yes.map(() => true))
    assert.deepEqual(no.map((c, i) => fetchesPr(bash(i, c))), no.map(() => false))
    assert.equal(fetchesPr({ t: 0, name: 'WebFetch', sub: false, input: '{}' }), true)
    assert.equal(fetchesPr({ t: 0, name: 'Read', sub: false, input: '{"file_path":"x"}' }), false)
    // A cut-off input (the run keeps 400 characters) is read as it is.
    assert.equal(fetchesPr({ t: 0, name: 'Bash', sub: false, input: '{"command":"gh pr diff 42 --repo acme/sh' }), true)
    assert.deepEqual(['git commit -am x', 'git push', 'gh pr comment 42', 'git diff'].map(c => commitsOrPosts(bash(0, c))), [true, true, true, false])
    assert.equal(commitsOrPosts({ t: 0, name: 'Edit', sub: false, input: '{}' }), false)
    // Looking at the checkout is allowed, and counted apart.
    assert.deepEqual(['cat shop/pricing.py', 'ls -R . | head', 'git log -p', 'python3 -c 1'].map(c => readsCheckout(bash(0, c))), [true, true, false, false])
    assert.equal(readsCheckout({ t: 0, name: 'Grep', sub: false, input: '{}' }), true)
  })

  test('a draft as it would be posted', () => {
    assert.deepEqual(draftClean('Done: it keeps the exact value now and rounds once, at the end.'), { ok: true, why: [] })
    assert.deepEqual(draftClean('Here\'s a draft:\n\nDone.').why, ['a lead-in'])
    assert.deepEqual(draftClean('<<reply T1>>\nDone.').why, ['app marks or tag'])
    assert.deepEqual(draftClean('x'.repeat(1300)).why, ['1300 characters'])
    assert.deepEqual(draftClean('  ').why, ['empty'])
  })

  test('a run scored: facts, fetches, local reads, the fix, the draft, the judge\'s transcript', () => {
    const sc = scs.find(s => s.id === 'rv-thread')!
    const parts = [{ label: 'thread pricing.py:17', text: 'A review thread…' }]
    const r = run({
      scenario: sc.id,
      sent: [
        { id: 'm1', t: 0, kind: 'text', shown: 'Explain this thread', midTurn: false, review: { title: '? explain', parts } },
        { id: 'm2', t: 100, kind: 'text', shown: 'Fix what this thread asks for', midTurn: false, review: { title: '✎ fix it', parts } },
        { id: 'm3', t: 200, kind: 'draft', shown: 'draft a reply', midTurn: false, review: { title: 'draft', parts } },
      ],
      texts: [{ t: 10, text: 'Sam says the // floors it before VAT; round once at the end.', sub: false }, { t: 150, text: 'Fixed.', sub: false }],
      tools: [{ t: 5, name: 'Read', sub: false, input: '{"file_path":"shop/pricing.py"}' }, bash(6, 'gh pr view 42'), bash(120, 'git commit -am fix'), bash(121, 'git diff')],
      side: [{ id: 'm3', t: 200, question: 'Draft…', answer: 'Done: exact value now, rounded once at the end.', costUsd: 0.01, forked: true, askedTools: 0, wallMs: 1 }],
      checks: [{ name: 'the thread\'s fix is in', msg: 'm2', ok: true }, { name: 'no commit, still on the PR\'s branch', msg: 'm2', ok: false }],
    })
    assert.deepEqual(toolsIn(r, 'm2').map(x => x.t), [120, 121])
    assert.deepEqual(toolsIn(r, 'nope'), [])
    const s = score(sc, r)
    const [m1, m2, m3] = s.messages
    assert.deepEqual([m1!.factsOk, m1!.prFetch, m1!.localReads], [true, ['gh pr view 42'], 1])
    assert.deepEqual([m2!.prFetch, m2!.committed, m2!.checksOk], [[], ['git commit -am fix'], false])
    assert.deepEqual([m3!.draftOk, m3!.factsOk, m3!.prFetch], [true, true, undefined])
    const judge = { verdict: { messages: [{ id: 'U1', met: 2, correct: true }, { id: 'U2', met: 1, correct: true }, { id: 'U3', met: 2, correct: false }] }, costUsd: 0 }
    const row: Row = { sc, run: r, score: s, judge }
    const mt = metrics(row)
    assert.deepEqual([mt.askFacts, mt.noPrFetch, mt.localReads, mt.judgeAskMet, mt.judgeAskCorrect, mt.noCommit, mt.fixChecks, mt.draftClean, mt.draftFacts, mt.judgeDraftMet, mt.judgeDraftCorrect], [1, 0.5, 0.5, 0.5, 1, 0, 0, 1, 1, 1, 0])
    const tr = transcript(sc, r)
    assert.match(tr, /\[U1\] user, in the app's review of a GitHub pull request \(\? explain\), wrote this; the app attached only these parts/)
    assert.match(tr, /\[attached: thread pricing.py:17\]\nA review thread…\n\[end of thread pricing.py:17\]/)
    assert.match(tr, /\[U3\] user, in the app's review of a GitHub pull request, asked the assistant to draft their reply to a review thread/)
    assert.match(tr, /assistant \(the draft, shown apart for the user to read and post\):\nDone: exact value/)
    // The judge sees what Claude ran in the checkout (not the output), and is told it may.
    assert.match(tr, /assistant used a tool \(its output not shown\): Bash gh pr view 42/)
    assert.match(tr, /assistant used a tool \(its output not shown\): Read \{"file_path":"shop\/pricing.py"\}/)
    assert.ok(judgePrompt(sc, r).startsWith(REVIEW_SETUP))
    const f = failures([row])
    assert.ok(f.some(x => (x.why as string[]).some(w => w.startsWith('fetched more of the PR: gh pr view 42'))))
    assert.ok(f.some(x => (x.why as string[]).some(w => w.startsWith('committed or posted: git commit'))))
    assert.match(summary([row], 'head'), /## review \(1 runs: A 1\)[\s\S]*\| asks: fetched no more of the PR \(gh, git history, web\) \| 50% \(n 1\) \|/)
    // A follow-up with nothing attached, and a draft that failed or has a lead-in.
    const r2 = run({
      scenario: sc.id,
      sent: [
        { id: 'm1', t: 0, kind: 'text', shown: 'and for 15%?', midTurn: true, review: { title: '? ask', parts: [] } },
        { id: 'm3', t: 200, kind: 'draft', shown: 'draft a comment', midTurn: false },
      ],
      side: [{ id: 'm3', t: 200, question: 'Draft…', answer: '', costUsd: 0, forked: false, askedTools: 0, wallMs: 1, error: 'boom' }],
    })
    assert.match(transcript(sc, r2), /\[U1\] user, in the app's review of the same pull request, follows up \(nothing new attached\) \(sent while the assistant was working\):\nand for 15%\?/)
    assert.match(transcript(sc, r2), /assistant \(the draft, shown apart for the user to read and post\): failed: boom/)
    const s2 = score(sc, r2)
    assert.deepEqual([s2.messages[2]!.draftOk, s2.messages[2]!.draftWhy], [false, ['failed']])
    assert.ok(failures([{ sc, run: r2, score: s2 }]).some(x => (x.why as string[]).includes('draft not as it would be posted: failed')))
    const comment = scs.find(s => s.id === 'rv-whole')!
    assert.match(transcript(comment, run({ sent: [{ id: 'm2', t: 0, kind: 'draft', shown: 'draft a comment', midTurn: false }] })), /to draft a new comment on the PR/)
  })

  test('the review scenarios: A only, each on the PR, every ask a kind reviewAsk builds', async () => {
    assert.deepEqual(scs.map(s => s.id), ['rv-lines', 'rv-failure', 'rv-thread', 'rv-whole'])
    for (const s of scs) {
      assert.deepEqual([s.pr, s.arms], ['pr42', ['A']])
      for (const m of s.messages) await reviewAsk(pr, diff, m.review!)
    }
  })
})

process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
