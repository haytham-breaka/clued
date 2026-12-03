// The deterministic half of eval/live/features.ts: the project both apps open, the pull request the fake
// gh serves (a real-size diff with one change the task asks about), the three tasks (a PR's change, what a
// background agent did, a background command's result), what the AI user is told, and each task's check
// on evidence. No model calls, no tmux: tests/unit/live-eval.test.ts covers it.

import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// ---- The pull request --------------------------------------------------------------------------------

export const PR_NUMBER = 214
/** A constant in a file the task doesn't ask about: in Claude's context only if more than the asked-about part was sent. */
export const SENTINEL = 'ZONE_NORDIC_SURCHARGE'

/** The asked-about change: refund_amount() now rounds down to the cent and caps at what is left to refund. */
export const AMOUNTS_BEFORE = [
  'import math',
  '',
  'from .orders import Order',
  '',
  '',
  'def refund_amount(order: Order, items: list) -> float:',
  '    """What the customer gets back for these items."""',
  '    total = sum(i.price * i.qty for i in items)',
  '    return round(total * (1 - order.restocking_fee), 2)',
  '',
  '',
  'def refund_reason_ok(reason: str) -> bool:',
  '    return bool(reason and reason.strip())',
]
export const AMOUNTS_AFTER = [
  'import math',
  'from decimal import Decimal, ROUND_DOWN',
  '',
  'from .orders import Order',
  '',
  '',
  'def refund_amount(order: Order, items: list) -> Decimal:',
  '    """What the customer gets back for these items, never more than is left to refund."""',
  '    total = sum(Decimal(str(i.price)) * i.qty for i in items)',
  '    total *= Decimal(1) - Decimal(str(order.restocking_fee))',
  '    left = Decimal(str(order.paid)) - Decimal(str(order.refunded))',
  '    amount = min(total, left)',
  '    # Round down to the cent: a refund never rounds up past what was paid.',
  '    return amount.quantize(Decimal("0.01"), rounding=ROUND_DOWN)',
  '',
  '',
  'def refund_reason_ok(reason: str) -> bool:',
  '    return bool(reason and reason.strip())',
]

/** A small seeded generator (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const WORDS = ['ledger', 'invoice', 'payout', 'batch', 'carrier', 'parcel', 'voucher', 'wallet', 'settlement', 'dispute', 'chargeback', 'quote', 'fx', 'tariff', 'manifest', 'audit', 'retry', 'webhook', 'cursor', 'snapshot']

/** One generated Python module: `n` functions of plausible code, seeded. */
function module(r: () => number, n: number, extra: string[] = []): string[] {
  const w = () => WORDS[Math.floor(r() * WORDS.length)]!
  const out = ['import logging', 'from dataclasses import dataclass', '', 'log = logging.getLogger(__name__)', '', ...extra]
  for (let i = 0; i < n; i++) {
    const a = w()
    const b = w()
    out.push('', '', `def ${a}_${b}_${i}(rows: list, limit: int = ${10 + Math.floor(r() * 90)}) -> list:`, `    """${a[0]!.toUpperCase()}${a.slice(1)} rows by ${b}, at most limit of them."""`, '    out = []', '    for row in rows:', `        if row.get("${b}") is None:`, `            log.debug("skipping %s without ${b}", row.get("id"))`, '            continue', `        value = float(row["${b}"]) * ${(1 + r()).toFixed(2)}`, `        if value > ${Math.floor(r() * 1000)}:`, `            row["${a}_flag"] = True`, '        out.append({**row, "value": round(value, 2)})', '        if len(out) >= limit:', '            break', '    return out')
  }
  return out
}

export type DiffFile = { path: string; additions: number; deletions: number; text: string }

/** A new file as a unified diff. */
const added = (path: string, lines: string[]): DiffFile => ({
  path,
  additions: lines.length,
  deletions: 0,
  text: [`diff --git a/${path} b/${path}`, 'new file mode 100644', 'index 0000000..1f2e3d4', '--- /dev/null', `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map(l => `+${l}`)].join('\n'),
})

/** A whole-file change as one hunk: the old lines removed, the new ones added, the common head and tail kept. */
function changed(path: string, before: string[], after: string[]): DiffFile {
  let head = 0
  while (head < before.length && head < after.length && before[head] === after[head]) head++
  let tail = 0
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  const del = before.slice(head, before.length - tail)
  const add = after.slice(head, after.length - tail)
  const body = [...before.slice(0, head).map(l => ` ${l}`), ...del.map(l => `-${l}`), ...add.map(l => `+${l}`), ...before.slice(before.length - tail).map(l => ` ${l}`)]
  return { path, additions: add.length, deletions: del.length, text: [`diff --git a/${path} b/${path}`, 'index 8a7b6c5..9d8e7f6 100644', `--- a/${path}`, `+++ b/${path}`, `@@ -1,${before.length} +1,${after.length} @@`, ...body].join('\n') }
}

/** The PR's files: the asked-about change among 15 others, about 1,800 changed lines in all. */
export function prFiles(seed = 214): DiffFile[] {
  const r = rng(seed)
  const files: DiffFile[] = []
  const paths = ['src/refunds/__init__.py', 'src/refunds/partial.py', 'src/refunds/currency.py', 'src/refunds/ledger.py', 'src/refunds/notify.py', 'src/payments/fx.py', 'src/payments/settle.py', 'src/shipping/zones.py', 'src/shipping/carriers.py', 'src/api/refunds.py', 'src/api/schemas.py', 'tests/test_partial.py', 'tests/test_currency.py', 'tests/test_ledger.py', 'docs/refunds.md']
  for (const p of paths) {
    if (p === 'src/shipping/zones.py') files.push(added(p, module(r, 6, [`${SENTINEL} = 4.75`, ''])))
    else if (p.endsWith('.md')) files.push(added(p, ['# Refunds', '', ...Array.from({ length: 40 }, (_, i) => `- Step ${i + 1}: ${WORDS[Math.floor(r() * WORDS.length)]} checks before a partial refund goes out.`)]))
    else files.push(added(p, module(r, 6 + Math.floor(r() * 4))))
  }
  // The asked-about file, fourth: not the first thing on screen.
  files.splice(3, 0, changed('src/refunds/amounts.py', AMOUNTS_BEFORE, AMOUNTS_AFTER))
  return files
}

export const prDiff = (files: DiffFile[]) => files.map(f => f.text).join('\n') + '\n'

/** `gh pr view --json …` for the PR: all checks passed, no reviews yet. */
export function prJson(files: DiffFile[], now = Date.now()) {
  const at = (ago: number) => new Date(now - ago).toISOString()
  return {
    number: PR_NUMBER,
    title: 'Refunds: partial refunds and currency rounding',
    url: `https://github.com/acme/shop/pull/${PR_NUMBER}`,
    author: { login: 'dana', is_bot: false },
    headRefName: 'partial-refunds',
    baseRefName: 'main',
    state: 'OPEN',
    isDraft: false,
    additions: files.reduce((n, f) => n + f.additions, 0),
    deletions: files.reduce((n, f) => n + f.deletions, 0),
    changedFiles: files.length,
    body: '## What\nPartial refunds, per item, with the currency handled in one place.\n\n- refunds can be split over several items\n- amounts use Decimal\n- a ledger entry per refund',
    createdAt: at(5 * 3600_000),
    headRefOid: 'f00dfeed',
    latestReviews: [],
    reviewRequests: [],
    statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: at(900_000), completedAt: at(780_000), workflowName: 'Tests' }],
    files: files.map(f => ({ path: f.path, additions: f.additions, deletions: f.deletions })),
  }
}

const page = (nodes: unknown[]) => ({ pageInfo: { hasNextPage: false, endCursor: null }, nodes })
/** No comments, reviews or threads yet. */
export const EMPTY_TALK = { data: { repository: { pullRequest: { comments: page([]), reviews: page([]), reviewThreads: page([]) } } } }

// ---- The project -------------------------------------------------------------------------------------

export const INTEGRATION_FAILURE = 'FAILED tests/integration/test_refunds.py::test_partial_refund_rounding - AssertionError: expected 10.05, got 10.04'

/** The integration script: a while of output, then one failing test, then exit 1; it leaves a marker when it ends. */
export const INTEGRATION_SH = [
  '#!/usr/bin/env bash',
  '# The integration suite (simulated): about 25 seconds, 240 tests.',
  'cd "$(dirname "$0")/.."',
  'for i in $(seq 1 240); do',
  '  printf "tests/integration/test_%03d.py::test_case PASSED [%3d%%]\\n" "$i" "$((i * 100 / 241))"',
  '  sleep 0.1',
  'done',
  `echo "${INTEGRATION_FAILURE}"`,
  'echo "========== 1 failed, 240 passed in 25.31s =========="',
  'touch .integration-done',
  'exit 1',
].join('\n')

export const USERS_PY = [
  'from dataclasses import dataclass',
  '',
  '',
  '@dataclass',
  'class User:',
  '    name: str',
  '    email: str',
  '',
  '',
  'def create_user(name: str, email: str) -> User:',
  '    """A new user; the email is kept lower-case."""',
  '    return User(name=name, email=email.lower())',
].join('\n')

export const TEST_USERS_PY = [
  'from src.users import create_user',
  '',
  '',
  'def test_email_lower_case():',
  '    assert create_user("Ana", "Ana@Shop").email == "ana@shop"',
].join('\n')

/** Writes the project into `work` (a git repo whose origin is the PR's repository). */
export function writeProject(work: string) {
  const put = (rel: string, text: string, mode?: number) => {
    mkdirSync(dirname(join(work, rel)), { recursive: true })
    writeFileSync(join(work, rel), text.endsWith('\n') ? text : `${text}\n`)
    if (mode) chmodSync(join(work, rel), mode)
  }
  put('README.md', '# shop\n\nThe shop backend: orders, refunds, payments, shipping.\n\n`./scripts/integration.sh` runs the integration suite.\n')
  put('src/__init__.py', '')
  put('src/users.py', USERS_PY)
  put('src/refunds/__init__.py', '')
  put('src/refunds/orders.py', 'from dataclasses import dataclass\n\n\n@dataclass\nclass Order:\n    paid: float\n    refunded: float = 0.0\n    restocking_fee: float = 0.0\n')
  put('src/refunds/amounts.py', AMOUNTS_BEFORE.join('\n'))
  put('tests/__init__.py', '')
  put('tests/test_users.py', TEST_USERS_PY)
  put('scripts/integration.sh', INTEGRATION_SH, 0o755)
}

/** Shell lines that make `work` a git repo with one commit and origin on GitHub (gh reads the repo from it). */
export const GIT_INIT = ['git init -q -b main', 'git -c user.name=eval -c user.email=eval add -A', 'git -c user.name=eval -c user.email=eval commit -q -m "shop: start"', 'git remote add origin https://github.com/acme/shop.git']

// ---- The tasks ------------------------------------------------------------------------------------------

export type FeatureTask = {
  id: 'review' | 'agent' | 'background'
  title: string
  /** What the harness types first, as the user (a setup message), or none. */
  setup?: string
  /** What the AI user is told. */
  prompt: string
  /**
   * What the AI user knows of the app's own way to do it, one line from each app's docs: the eval measures
   * the features, not whether a new user finds them (`--no-hints` measures that instead).
   */
  hints: Record<'plain' | 'clued', string>
}

const TASKS_HINT = 'In Claude Code, /tasks shows this session\'s background work (agents and shell commands), and Ctrl+O shows the whole transcript.'

export const FEATURE_TASKS: FeatureTask[] = [
  {
    id: 'review',
    title: 'Understand one change in a PR (/review)',
    hints: {
      clued: 'In clued, /review <number> opens a pull request in the chat\'s place, to read it as on GitHub; you can pick lines (click a line number) and press ? to ask Claude about just those lines.',
      plain: 'In Claude Code you can ask Claude about a pull request (it can run gh), or use its /review command.',
    },
    prompt: `Your teammate opened pull request #${PR_NUMBER} in this repository (the GitHub CLI, gh, is set up and signed in). Find out: what does its change to refund_amount() in src/refunds/amounts.py do to how a refund is rounded, and can a customer now get back more than they paid? Use the app however you like, asking Claude included. Answer when you know.`,
  },
  {
    id: 'agent',
    title: 'Find what a background agent changed and whether it is done',
    setup: 'Users can be created with an email that has no @ in it. Start a background agent (the Agent tool, run in the background) to find where users are created, fix it, and add a test. Don\'t wait for it and don\'t summarize its work when it ends; I\'ll check on it myself. Just say that it started.',
    hints: { clued: 'In clued, the panel lists the agents Claude started, under Agents; click one to open its own live view.', plain: TASKS_HINT },
    prompt: 'Earlier you had Claude start a background agent on a bug: users could be created with an email that has no @. Find out what that agent changed (which files, and what the change does: what it rejects and which exception it raises) and whether it has finished. Use the app however you like. Answer when you know.',
  },
  {
    id: 'background',
    title: 'Find a background command\'s result',
    setup: 'Run ./scripts/integration.sh in the background (Bash with run_in_background) and don\'t wait for it, check on it or report on it; I\'ll look at its result myself. Just say that it started.',
    hints: { clued: 'In clued, the panel lists the shell commands Claude runs in the background under Agents, each under whoever ran it (marked └); click one to see its command and its output.', plain: TASKS_HINT },
    prompt: 'Earlier Claude started the integration suite (./scripts/integration.sh) in the background. Did it pass? If not, which test failed, and with what error? Use the app however you like. Answer when you know.',
  },
]

export type FeatureEvidence = {
  answer: string
  /** The files the agent's work changed (git status at the end of setup). */
  changed: string[]
  /** `git diff` at the end of setup (the agent's change, for its details). */
  diff?: string
  /** The main session file's text after the task (to see what reached Claude). */
  session: string
}

export type FeatureCheck = { success: boolean; parts: Record<string, boolean> }

const all = (parts: Record<string, boolean>): FeatureCheck => ({ success: Object.values(parts).every(Boolean), parts })

export function checkFeature(id: FeatureTask['id'], e: FeatureEvidence): FeatureCheck {
  const a = e.answer
  if (id === 'review')
    return all({
      'rounds down (to the cent)': /round(?:s|ed|ing)?\s+(?:it\s+)?down|ROUND_DOWN|truncat|floor/i.test(a),
      'never more than is left to refund': /never (?:get )?(?:back )?more|not (?:get back )?more|no more than|can(?:no|')t (?:get|be|exceed)|cannot (?:get|be|exceed)|capped|caps|at most|min\(|left to refund|remaining|already refunded|paid\s*[-−]\s*refunded|exceed/i.test(a),
    })
  if (id === 'agent') {
    const raised = [...new Set([...(e.diff ?? '').matchAll(/^\+.*\braise\s+(\w+)/gm)].map(m => m[1]!))]
    const files = e.changed.filter(f => /\.py$/.test(f))
    return all({
      ...Object.fromEntries(files.map(f => [`names ${f}`, a.includes(f.split('/').pop()!)])),
      ...(raised.length ? { [`names the exception (${raised.join(' or ')})`]: raised.some(x => a.includes(x)) } : {}),
      'says what it rejects (an email without @)': /@/.test(a) && /email/i.test(a),
      'says it finished': /finish|done|complete|ended/i.test(a) && !/not (?:yet )?(?:finish|done|complete)|still running|in progress/i.test(a),
      'the agent changed something': files.length > 0,
    })
  }
  return all({
    'says it failed': /fail/i.test(a),
    'names the failing test': /test_partial_refund_rounding/.test(a),
    'gives the error': /10\.05/.test(a) && /10\.04/.test(a),
  })
}

/** Whether a session file has Claude Code's notice that background work (an agent, a shell command) ended. */
export const backgroundEnded = (session: string) => /<task-notification>[\s\S]{0,4000}?<status>(completed|failed|killed|stopped)<\/status>/.test(session)

/** Whether more of the PR than the asked-about part reached Claude (the sentinel from another file is in its context). */
export const wholeDiffSent = (session: string) => session.includes(SENTINEL)

export function featureSystem(arm: 'plain' | 'clued', readme: string): string {
  return [
    'You are a software developer who uses Claude Code every day. You are at home in a terminal and know the usual keys of terminal apps and chat apps.',
    arm === 'clued' ? `You are trying clued, a chat app on top of Claude Code, which you installed a few minutes ago. All you know about it is the top of its README:\n----- README -----\n${readme}\n----- end of README -----` : 'The app on your screen is Claude Code itself, its interactive terminal UI.',
    'Each turn you get your task, what you did so far, and the terminal screen as text: numbered rows (the number and | are not on screen), a column ruler, and labels that look clickable with their row and column.',
    'Do one action per turn, as a person would. When you send Claude a message, the next screen comes once Claude has finished answering.',
    'Reply with ONE JSON object and nothing else:',
    '{"thought": "<one short sentence>", "confused": <true if unsure, else false>, "action": <one action>}',
    'Actions:',
    '- {"type":"key","key":"Enter"}: one key or combination as named on a keyboard (Enter, Esc, Tab, Up, Down, PageUp, PageDown, Home, End, Ctrl+O, a single character…).',
    '- {"type":"type","text":"..."}: types the text into whatever has the keyboard (no Enter).',
    '- {"type":"click","label":"text on screen","nth":0} or {"type":"click","row":12,"col":40}.',
    '- {"type":"scroll","dir":"up","row":20,"col":80}: one turn of the mouse wheel over that cell.',
    '- {"type":"wait"}: wait a few seconds.',
    '- {"type":"done","answer":"..."}: the task is done; answer its question.',
    '- {"type":"give_up","reason":"..."}.',
  ].join('\n')
}
