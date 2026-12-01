// A fake `gh` for the /review tests: canned `gh pr view --json` and `gh pr diff` answers, read from
// files in the test's dir (pr.json, pr.diff), so a test can change them (a refresh) or make gh fail
// (gh-mode: auth, nopr, notgit, noremote, notfound, bad) or wait (gh-hold, gh-hold-diff: until the file
// goes). Every call is logged to gh.log. It never reaches GitHub.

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
      { __typename: 'CheckRun', name: 'test (macos)', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: at(600_000), completedAt: at(600_000 - 182_000), workflowName: 'Tests' },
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
export function fakeGh(dir: string, opts: { json?: object; diff?: string; mode?: string } = {}) {
  writeFileSync(join(dir, 'pr.json'), JSON.stringify(opts.json ?? prJson()))
  writeFileSync(join(dir, 'pr.diff'), opts.diff ?? PR_DIFF)
  if (opts.mode) writeFileSync(join(dir, 'gh-mode'), opts.mode)
  const d = q(dir)
  const body = [
    `printf '%s\\n' "$*" >> ${d}/gh.log`,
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
    '  *) echo "fake gh: $*" >&2; exit 1 ;;',
    'esac',
  ].join('\n')
  writeFileSync(join(dir, 'bin', 'gh'), `#!/usr/bin/env bash\n${body}\n`)
  chmodSync(join(dir, 'bin', 'gh'), 0o755)
}
