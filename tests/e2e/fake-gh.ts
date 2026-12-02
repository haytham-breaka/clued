// A fake `gh` for the /review tests: canned `gh pr view --json`, `gh pr diff`, `gh api graphql` (the
// comments and review threads) and `gh run view --log-failed` answers, read from files in the test's
// dir (pr.json, pr.diff, talk.json and talk-2.json for a second page of threads, run.log), so a test
// can change them (a refresh) or make gh fail (gh-mode: auth, nopr, notgit, noremote, notfound, bad;
// gh-talk-fails, gh-log-fails) or wait (gh-hold, gh-hold-diff, gh-hold-talk: until the file goes).
// For what /review sends to GitHub: `gh api user` (alice; gh-user-fails), a reply posted to a thread
// or the conversation, a new comment on the PR (both `api -X POST …/issues/N/comments`), a thread
// resolved (gh-post-fails makes them fail), and a file at the head
// commit (`gh api -H … contents/<path>`, from files/<path>, else a 404). Every call is logged to gh.log,
// one line each (a newline in it a space), so a test can tell nothing was posted. `gh pr view <url> --json
// state,…` (the Reviews list's status) answers pr.json too. It never reaches GitHub.

import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** The PR the tests review: five files, three checks (one failing, one running), two reviews. */
export function prJson(now = Date.now(), over: Record<string, unknown> = {}) {
  const at = (ago: number) => new Date(now - ago).toISOString()
  return {
    number: 152,
    title: 'Add discount codes',
    url: 'https://github.com/acme/shop/pull/152',
    author: { login: 'alice', is_bot: false },
    headRefName: 'discount-codes',
    baseRefName: 'main',
    state: 'OPEN',
    isDraft: false,
    additions: 75,
    deletions: 3,
    changedFiles: 5,
    body: '## What\nCustomers can type a discount code at checkout.\n\n- `applyCode()` checks the code and keeps it on the cart\n- the total shows a **discount** line before tax\n\n## Not in this PR\n- stacking two codes on one cart',
    createdAt: at(3 * 3600_000),
    headRefOid: 'abc123',
    latestReviews: [
      { author: { login: 'carol' }, state: 'APPROVED' },
      { author: { login: 'bob' }, state: 'CHANGES_REQUESTED' },
    ],
    reviewRequests: [],
    statusCheckRollup: [
      { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: at(600_000), completedAt: at(600_000 - 134_000), workflowName: 'Tests', detailsUrl: 'https://github.com/acme/shop/actions/runs/1/job/1' },
      { __typename: 'CheckRun', name: 'test (macos)', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: at(600_000), completedAt: at(600_000 - 182_000), workflowName: 'Tests', detailsUrl: 'https://github.com/acme/shop/actions/runs/2/job/3' },
      { __typename: 'CheckRun', name: 'lint', status: 'IN_PROGRESS', conclusion: '', startedAt: at(41_000), completedAt: '0001-01-01T00:00:00Z', workflowName: 'Lint' },
    ],
    files: [
      { path: 'src/checkout.ts', additions: 14, deletions: 2 },
      { path: 'src/cart.ts', additions: 6, deletions: 1 },
      { path: 'src/types.ts', additions: 2, deletions: 0 },
      { path: 'src/discounts.ts', additions: 22, deletions: 0 },
      { path: 'test/checkout.test.ts', additions: 31, deletions: 0 },
    ],
    ...over,
  }
}

const who = (login: string, bot = false) => ({ __typename: bot ? 'Bot' : 'User', login })
const note = (login: string, body: string, ago: number, now: number, id: string) => ({ author: who(login), body, createdAt: new Date(now - ago).toISOString(), url: `https://github.com/acme/shop/pull/152#discussion_${id}` })
const page = (nodes: unknown[], next?: string) => ({ pageInfo: { hasNextPage: !!next, endCursor: next ?? null }, nodes })
const thread = (id: string, path: string, line: number | null, notes: unknown[], over: Record<string, unknown> = {}) => ({ id, isResolved: false, isOutdated: false, path, line, originalLine: line, startLine: null, diffSide: 'RIGHT', comments: { totalCount: notes.length, nodes: notes }, ...over })

export const ROUND = 'Rounding tax and total separately can lose a cent on some carts. Round once at the end, like roundMoney does in cart.ts?'

/**
 * The comments and threads, as `gh api graphql` gives them: six in the conversation (three earlier,
 * a bot's, bob's review asking for changes, alice's answer), carol's approval without words, and
 * five threads: a resolved one with a suggestion, an open one, one with replies, one on a removed
 * line (LEFT), and an outdated one. `threadsNext`: a second page of threads follows (talk-2.json).
 */
export function talkJson(now = Date.now(), opts: { threadsNext?: string } = {}) {
  const h = 3600_000
  const m = 60_000
  return {
    data: {
      repository: {
        pullRequest: {
          comments: page([
            note('carol', 'Taking a look this afternoon.', 5 * h, now, 'c1'),
            note('bob', 'Can we get a test for an **empty** code?', 4 * h, now, 'c2'),
            note('alice', 'Added one in `checkout.test.ts`.', 3 * h, now, 'c3'),
            { author: who('codecov', true), body: 'Coverage 91.2% (+0.8%) · 5 files changed · discounts.ts 100% · checkout.ts 88%', createdAt: new Date(now - 2 * h).toISOString(), url: 'https://github.com/acme/shop/pull/152#issuecomment-4' },
            note('alice', 'Fixing the expiry check now. The macOS failure is new to me, it passes on my machine.', 12 * m, now, 'c6'),
          ]),
          reviews: page([
            { author: who('carol'), body: '', state: 'APPROVED', submittedAt: new Date(now - 90 * m).toISOString(), url: 'https://github.com/acme/shop/pull/152#pullrequestreview-1' },
            { author: who('bob'), body: 'Close. Two things before I approve: expired codes still apply (see `checkout.ts:18`), and the macOS job is red.', state: 'CHANGES_REQUESTED', submittedAt: new Date(now - 40 * m).toISOString(), url: 'https://github.com/acme/shop/pull/152#pullrequestreview-2' },
          ]),
          reviewThreads: page([
            thread('T1', 'src/checkout.ts', 12, [note('carol', 'nit: codes from the admin sheet are already upper-case, so this could just trim().\n\n```suggestion\n  const key = input.trim()\n```', 3 * h, now, 't1a'), note('alice', 'Keeping it: the sheet has had lower-case codes before.', 2 * h, now, 't1b')], { isResolved: true }),
            thread('T2', 'src/checkout.ts', 18, [note('bob', 'This breaks when the code is expired; we should check validUntil.', 2 * h, now, 't2a'), note('alice', 'Good catch. Is validUntil inclusive, or does the code end at midnight?', h, now, 't2b')]),
            thread('T3', 'src/checkout.ts', 45, [note('bob', ROUND, 50 * m, now, 't3a'), note('alice', 'roundMoney rounds to cents, so yes.', 30 * m, now, 't3b'), note('bob', 'Then let us use it here too.', 20 * m, now, 't3c')]),
            thread('T4', 'src/cart.ts', 22, [note('carol', 'Was the filter here wrong, or only long?', 2 * h, now, 't4a')], { diffSide: 'LEFT' }),
          ], opts.threadsNext),
        },
      },
    },
  }
}

/** The second page of threads: the outdated one. */
export function talkJson2(now = Date.now()) {
  return { data: { repository: { pullRequest: { reviewThreads: page([thread('T5', 'src/types.ts', null, [note('bob', 'Should codeError live on the cart at all?', 4 * 3600_000, now, 't5a')], { isOutdated: true, originalLine: 5 })]) } } } }
}

/** `gh run view --log-failed` for the failing macOS job: job, step and time before each line. */
export const RUN_LOG = [
  '> shop@1.0.0 test',
  '> node --test',
  'PASS test/cart.test.ts',
  'FAIL test/checkout.test.ts › keeps a code through its last day',
  '  Expected: false   Received: true',
  '',
  '  at test/checkout.test.ts:24:41',
  'Tests: 1 failed, 30 passed',
  '##[error]Process completed with exit code 1.',
].map((l, i) => `test (macos)\tnpm test\t2026-11-30T10:00:0${i}.0000000Z ${l}`).join('\n') + '\n'

const testLines = Array.from({ length: 31 }, (_, i) => (i === 0 ? "+import { applyCode } from '../src/checkout'" : i === 1 ? '+' : `+test('case ${i - 1}', () => expect(applyCode(cart, 'SAVE${i}', codes).code).toBeDefined())`))

export const PR_DIFF = [
  'diff --git a/src/checkout.ts b/src/checkout.ts',
  '--- a/src/checkout.ts',
  '+++ b/src/checkout.ts',
  "@@ -9,3 +9,12 @@ import { cartSubtotal, roundMoney } from './cart'",
  ' const TAX_RATE = 0.08',
  ' ',
  '+export function applyCode(cart: Cart, input: string, codes: CodeBook): Cart {',
  '+  const key = input.trim().toUpperCase()',
  '+  if (!key) return cart',
  '+  const code = codes.get(key)',
  '+  if (!code) {',
  '+    return { ...cart, code: undefined, codeError: `Unknown code ${key}` }',
  '+  }',
  '+  return { ...cart, code, codeError: undefined }',
  '+}',
  ' ',
  '@@ -31,5 +40,8 @@',
  ' export function checkoutTotal(cart: Cart): Total {',
  '   const subtotal = cartSubtotal(cart)',
  '-  const tax = subtotal * TAX_RATE',
  '-  return { subtotal, tax, total: subtotal + tax }',
  '+  const discount = cart.code ? (subtotal * cart.code.percent) / 100 : 0',
  '+  const taxable = subtotal - discount',
  '+  const tax = Math.round(taxable * TAX_RATE * 100) / 100',
  '+  const total = Math.round((taxable + tax) * 100) / 100',
  '+  return { subtotal, discount, tax, total }',
  ' }',
  'diff --git a/src/cart.ts b/src/cart.ts',
  '--- a/src/cart.ts',
  '+++ b/src/cart.ts',
  '@@ -21,3 +21,8 @@ export function addItem(cart: Cart, item: Item, qty = 1): Cart {',
  ' export function removeItem(cart: Cart, sku: string): Cart {',
  '-  return { ...cart, items: cart.items.filter(i => i.sku !== sku) }',
  '+  const items = cart.items.filter(i => i.sku !== sku)',
  '+  return { ...cart, items }',
  ' }',
  '+',
  '+export function clearCode(cart: Cart): Cart {',
  '+  return { ...cart, code: undefined, codeError: undefined }',
  '+}',
  'diff --git a/src/types.ts b/src/types.ts',
  '--- a/src/types.ts',
  '+++ b/src/types.ts',
  '@@ -4,2 +4,4 @@ export type Cart = {',
  '   items: Item[]',
  '+  code?: DiscountCode',
  '+  codeError?: string',
  ' }',
  'diff --git a/src/discounts.ts b/src/discounts.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/discounts.ts',
  '@@ -0,0 +1,22 @@',
  "+import type { Cart } from './types'",
  '+',
  '+export type DiscountCode = {',
  '+  code: string',
  '+  percent: number',
  '+  validUntil?: Date',
  '+}',
  '+',
  '+export type CodeBook = Map<string, DiscountCode>',
  '+',
  '+/** Codes from the admin sheet, keyed by their upper-case name. */',
  '+export function loadCodes(rows: DiscountCode[]): CodeBook {',
  '+  return new Map(rows.map(r => [r.code.toUpperCase(), r]))',
  '+}',
  '+',
  '+export function isExpired(code: DiscountCode, now = new Date()): boolean {',
  '+  return !!code.validUntil && code.validUntil < now',
  '+}',
  '+',
  '+export function hasCode(cart: Cart): boolean {',
  '+  return cart.code != null',
  '+}',
  'diff --git a/test/checkout.test.ts b/test/checkout.test.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/test/checkout.test.ts',
  '@@ -0,0 +1,31 @@',
  ...testLines,
  '',
].join('\n')

/** Writes the fake gh (bin/gh), and its answers, into an app's dir. */
export function fakeGh(dir: string, opts: { json?: object; diff?: string; mode?: string; talk?: object; log?: string } = {}) {
  writeFileSync(join(dir, 'pr.json'), JSON.stringify(opts.json ?? prJson()))
  writeFileSync(join(dir, 'pr.diff'), opts.diff ?? PR_DIFF)
  writeFileSync(join(dir, 'talk.json'), JSON.stringify(opts.talk ?? talkJson(Date.now(), { threadsNext: 'P2' })))
  writeFileSync(join(dir, 'talk-2.json'), JSON.stringify(talkJson2()))
  writeFileSync(join(dir, 'run.log'), opts.log ?? RUN_LOG)
  if (opts.mode) writeFileSync(join(dir, 'gh-mode'), opts.mode)
  const d = q(dir)
  const body = [
    `printf '%s\\n' "$(printf '%s' "$*" | tr '\\n' ' ')" >> ${d}/gh.log`,
    `mode=$(cat ${d}/gh-mode 2>/dev/null)`,
    'case "$mode" in',
    "  auth) echo 'To get started with GitHub CLI, please run:  gh auth login' >&2; exit 4 ;;",
    "  nopr) echo 'no pull requests found for branch \"discount-codes\"' >&2; exit 1 ;;",
    "  notgit) echo 'failed to run git: fatal: not a git repository (or any of the parent directories): .git' >&2; exit 1 ;;",
    "  noremote) echo 'no git remotes found' >&2; exit 1 ;;",
    "  notfound) echo 'GraphQL: Could not resolve to a PullRequest with the number of 999. (repository.pullRequest)' >&2; exit 1 ;;",
    "  odd) echo 'something unexpected happened' >&2; exit 1 ;;",
    "  bad) echo 'not json' ; exit 0 ;;",
    'esac',
    `while [ -f ${d}/gh-hold ]; do sleep 0.05; done`,
    'case "$1 $2" in',
    `  "pr view") cat ${d}/pr.json ;;`,
    `  "pr diff") while [ -f ${d}/gh-hold-diff ]; do sleep 0.05; done; [ -f ${d}/gh-diff-fails ] && { echo 'HTTP 406: Sorry, the diff exceeded the maximum number of files (300).' >&2; exit 1; }; cat ${d}/pr.diff ;;`,
    `  "api user") [ -f ${d}/gh-user-fails ] && { echo 'HTTP 401: Bad credentials (https://api.github.com/user)' >&2; exit 1; }; echo '{"login":"alice","id":7}' ;;`,
    `  "api graphql") case "$*" in`,
    `      *addPullRequestReviewThreadReply*) [ -f ${d}/gh-post-fails ] && { echo 'GraphQL: Resource not accessible by integration (addPullRequestReviewThreadReply)' >&2; exit 1; }; echo '{"data":{"addPullRequestReviewThreadReply":{"comment":{"url":"https://github.com/acme/shop/pull/152#discussion_r9"}}}}'; exit 0 ;;`,
    `      *resolveReviewThread*) [ -f ${d}/gh-post-fails ] && { echo 'GraphQL: Resource not accessible by integration (resolveReviewThread)' >&2; exit 1; }; echo '{"data":{"resolveReviewThread":{"thread":{"isResolved":true}}}}'; exit 0 ;;`,
    '    esac',
    `    while [ -f ${d}/gh-hold-talk ]; do sleep 0.05; done; [ -f ${d}/gh-talk-fails ] && { echo 'gh: API rate limit exceeded' >&2; exit 1; }; case "$*" in *threads=P2*) cat ${d}/talk-2.json ;; *) cat ${d}/talk.json ;; esac ;;`,
    `  "api -X") [ -f ${d}/gh-post-fails ] && { echo 'HTTP 403: Must have admin rights to Repository.' >&2; exit 1; }; echo '{"id":9,"html_url":"https://github.com/acme/shop/pull/152#issuecomment-9"}' ;;`,
    '  "api -H") p="$*"; p="${p#*/contents/}"; p="${p%%\\?*}"; [ -f ' + d + '/files/"$p" ] && cat ' + d + '/files/"$p" || { echo \'HTTP 404: Not Found\' >&2; exit 1; } ;;',
    `  "run view") [ -f ${d}/gh-log-fails ] && { echo 'HTTP 410: logs have expired' >&2; exit 1; }; cat ${d}/run.log ;;`,
    '  *) echo "fake gh: $*" >&2; exit 1 ;;',
    'esac',
  ].join('\n')
  writeFileSync(join(dir, 'bin', 'gh'), `#!/usr/bin/env bash\n${body}\n`)
  chmodSync(join(dir, 'bin', 'gh'), 0o755)
}

/**
 * A big PR (ten files, over GUIDE_FILES) for /review's ≡ guide me: its pr.json fields and its diff, each
 * file one hunk whose header names a function (the code under it says CODE-LINE, so a test can tell no
 * code went).
 */
export const BIG_FILES = ['src/api/codes.ts', 'src/api/cart.ts', 'src/ui/CodeInput.tsx', 'src/ui/Total.tsx', 'src/db/migrate.ts', 'src/db/schema.ts', 'test/api.test.ts', 'test/ui.test.ts', 'docs/discounts.md', 'package.json']
export function bigPr(now = Date.now()) {
  const json = prJson(now, { number: 153, title: 'Discount codes, end to end', url: 'https://github.com/acme/shop/pull/153', additions: 120, deletions: 10, changedFiles: BIG_FILES.length, files: BIG_FILES.map(path => ({ path, additions: 12, deletions: 1 })) })
  const diff = BIG_FILES.map((path, i) => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -${i + 1},3 +${i + 1},14 @@ function part${i}()`, ` keep ${i}`, `-CODE-LINE old ${i}`, ...Array.from({ length: 12 }, (_, k) => `+CODE-LINE ${i}.${k}`), ` keep ${i} end`].join('\n')).join('\n') + '\n'
  return { json, diff }
}
