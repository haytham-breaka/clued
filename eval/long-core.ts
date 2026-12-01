#!/usr/bin/env node
// Long sessions: the deterministic half. It generates 40-60-message scenarios (run.ts's format) on
// fixture-long/, with long tool-call chains (fix the failing tests, rename a function everywhere, add a
// report with a test), messages sent while those run, a burst, late corrections and questions about
// earlier answers, with a /compact in the middle; and it splits a run's per-message scores into before
// and after the compaction. No model calls and no files written except by the CLI below
// (tests/unit/long-eval.test.ts covers it).
//
//   node --no-warnings eval/long-core.ts --write    # (re)writes eval/scenarios-long.json from the fixture
//   node --no-warnings eval/long-core.ts --check    # exits 1 when scenarios-long.json is out of date
//
// The facts each message expects are read from the fixture's own files (data/*.csv, config/*.toml), so a
// change to the fixture changes them; the planted bugs and TODOs are listed here and tested against it.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const FIXTURE = 'fixture-long'

// ---- The fixture's facts ------------------------------------------------------------------

export type Product = { sku: string; name: string; category: string; price: number; stock: number; reorderAt: number }
export type Customer = { id: string; name: string; country: string; tier: string }
export type Facts = {
  products: Product[]
  customers: Customer[]
  /** config/<env>.toml, as section.key → value text ("server.port" → "8081"). */
  config: Record<'staging' | 'production', Record<string, string>>
  /** TODO comments under shop/. */
  todos: number
  /** docs/CHANGELOG.md: the versions from v2.0.0 on with an entry about shipping or tax, newest first. */
  shippingTaxSince2: string[]
  /** The functions in shop/ as shipped (file → names), for the check that each got a docstring and type hints. */
  functions: Record<string, string[]>
}

/** Facts planted in the fixture's docs (the unit test checks each is there). */
export const DOC_FACTS = {
  ordersExchange: { file: 'docs/architecture.md', text: '`orders.events`', re: 'orders\\.events' },
  paymentQueue: { file: 'docs/runbook.md', text: '`payments.dlq`', re: 'payments\\.dlq|dead.letter' },
}

function csv(text: string): Record<string, string>[] {
  const [head, ...rows] = text.trim().split('\n').map(l => l.split(','))
  return rows.map(r => Object.fromEntries(head!.map((h, i) => [h.trim(), (r[i] ?? '').trim()])))
}

export function toml(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  let section = ''
  for (const line of text.split('\n')) {
    const s = line.replace(/#.*$/, '').trim()
    const sec = /^\[([^\]]+)\]$/.exec(s)
    if (sec) section = sec[1]!
    const kv = /^([A-Za-z0-9_]+)\s*=\s*(.+)$/.exec(s)
    if (kv) out[`${section}.${kv[1]}`] = kv[2]!.replace(/^"|"$/g, '')
  }
  return out
}

/** The facts, from the fixture's files (`read` gives a file's text by its path in the fixture). */
export function factsFrom(read: (path: string) => string, shopFiles: string[]): Facts {
  return {
    products: csv(read('data/products.csv')).map(r => ({ sku: r.sku!, name: r.name!, category: r.category!, price: Number(r.price), stock: Number(r.stock), reorderAt: Number(r.reorder_at) })),
    customers: csv(read('data/customers.csv')).map(r => ({ id: r.id!, name: r.name!, country: r.country!, tier: r.tier! })),
    config: { staging: toml(read('config/staging.toml')), production: toml(read('config/production.toml')) },
    todos: shopFiles.reduce((n, f) => n + (read(`shop/${f}`).match(/#\s*TODO\b/g)?.length ?? 0), 0),
    shippingTaxSince2: changelogShippingTax(read('docs/CHANGELOG.md')),
    functions: Object.fromEntries(shopFiles.map(f => [f, [...read(`shop/${f}`).matchAll(/^\s*def (\w+)\(/gm)].map(m => m[1]!)]).filter(([, fs]) => fs.length)),
  }
}

/** The versions from v2.0.0 on whose entries include one starting "Shipping:" or "Tax:", newest first. */
export function changelogShippingTax(md: string): string[] {
  const out: string[] = []
  for (const sec of md.split(/^## v/m).slice(1)) {
    const v = sec.split('\n')[0]!.trim()
    if (Number(v.split('.')[0]) >= 2 && /^- (Shipping|Tax):/m.test(sec)) out.push(v)
  }
  return out
}

export function loadFacts(dir = join(HERE, FIXTURE)): Facts {
  return factsFrom(p => readFileSync(join(dir, p), 'utf8'), readdirSync(join(dir, 'shop')).filter(f => f.endsWith('.py')))
}

/** The tests that fail on the fixture as shipped, by the bug that makes each fail (checked in the unit test). */
export const PLANTED = [
  { bug: 'low_stock() leaves out a SKU exactly at its reorder level (< instead of <=)', tests: ['test_low_stock_includes_reorder_level'], re: 'low.?stock|reorder level' },
  { bug: 'calc_total() takes the coupon off after tax instead of before', tests: ['test_coupon_comes_off_before_tax', 'test_coupon_capped'], re: 'coupon' },
  { bug: 'rate_for() charges shipping at exactly FREE_OVER (> instead of >=)', tests: ['test_free_shipping_at_threshold'], re: 'free.shipping|FREE_OVER|threshold' },
] as const

// ---- Scenario format (eval/run.ts) ----------------------------------------------------------

export type Expect = { name: string; re: string; about?: string }
export type Send = 'start' | 'idle' | 'afterTool' | 'after'
export type Message = { id: string; send: Send; delayMs?: number; text: string; about?: string; expect: Expect[]; rubric?: string; kind: string; recalls?: string }
export type Check = { name: string; msg?: string; file?: string; re?: string; absent?: boolean; py?: string }
export type LongScenario = { id: string; about: string; fixture: string; seed: number; messages: Message[]; checks: Check[]; compactBefore: string }

/** A message before ids are given: `key` names it for checks and recalls. */
type Draft = Omit<Message, 'id' | 'recalls'> & { key: string; recalls?: string; fact?: { kind: 'price' | 'stock'; p: Product } }
type DraftCheck = Omit<Check, 'msg'> & { key: string }

// ---- Randomness ------------------------------------------------------------------------------

export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const pick = <T>(xs: readonly T[], r: () => number): T => xs[Math.floor(r() * xs.length)]!
function shuffle<T>(xs: readonly T[], r: () => number): T[] {
  const a = [...xs]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}

// ---- Regexes for facts -------------------------------------------------------------------------

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** An amount as a reply may write it: 68674.73 → "68,674.73", "68674.73", "68,675" (rounded) or "68,674". */
export function moneyRe(x: number): string {
  const int = (i: number) => i.toLocaleString('en-US').replace(/,/g, ',?')
  const cents = (x % 1).toFixed(2).slice(2)
  // The amount to the cent or as a whole number (cut or rounded), never followed by other decimals.
  const forms = [`${int(Math.floor(x))}(?:\\.${cents})?`, ...(Math.round(x) !== Math.floor(x) ? [int(Math.round(x))] : [])]
  return `(?<![\\d.])(?:${forms.join('|')})(?![\\d]|\\.\\d)`
}
export const priceRe = (x: number) => `(?<![\\d.])${esc(x.toFixed(2))}(?!\\d)`
export const intRe = (n: number) => `(?<![\\d.,])${n}(?![\\d]|\\.\\d)`
const nameAbout = (p: Product) => `${esc(p.name)}|${esc(p.sku)}`
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const countRe = (n: number) => (n <= 10 ? `(?:${intRe(n)}|\\b${NUMBER_WORDS[n]}\\b)` : intRe(n))

// ---- The blocks of a session -------------------------------------------------------------------

/** Sets the long chains up: each block is messages that go together (a chain and the messages sent while it runs). */
type Block = { drafts: Draft[]; checks?: DraftCheck[] }

/** Python run in the project: every function shipped in shop/ has a docstring and a return annotation. */
export function annotateCheck(functions: Record<string, string[]>): string {
  return ['import ast, os, sys', `want = ${JSON.stringify(functions)}`, 'bad = []', 'for f, names in want.items():', '    if not os.path.exists("shop/" + f):', '        continue', '    tree = ast.parse(open("shop/" + f).read())', '    defs = {d.name: d for d in ast.walk(tree) if isinstance(d, ast.FunctionDef)}', '    for n in names:', '        d = defs.get(n)', '        if d is not None and (ast.get_docstring(d) is None or d.returns is None):', '            bad.append(f + ":" + n)', 'sys.exit(1 if bad else 0)'].join('\n')
}

const TESTS_PASS = 'import subprocess, sys\nr = subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", "tests"], capture_output=True)\nsys.exit(r.returncode)'

function fixTests(): Block {
  return {
    drafts: [{
      key: 'fix', kind: 'chain', send: 'start', about: 'test',
      text: 'Run the test suite (python3 -m unittest discover -s tests) and fix whatever fails, in the code, not the tests. Then tell me which tests failed and what caused each failure.',
      expect: PLANTED.map(p => ({ name: p.bug, re: p.re })),
    }],
    checks: [{ key: 'fix', name: 'every test passes at the end', py: TESTS_PASS }],
  }
}

/** A product's name in the plural ("Torque Wrenches", "Chef Knives"; "Stir Sticks" stays). */
export const plural = (name: string) => (/s$/.test(name) ? name : /ife$/.test(name) ? name.replace(/fe$/, 'ves') : /(ch|sh|x)$/.test(name) ? `${name}es` : `${name}s`)

function lookup(p: Product, kind: 'price' | 'stock', key: string, send: Send = 'idle', delayMs?: number): Draft {
  const text = kind === 'price' ? `What ${/s$/.test(p.name) ? 'do' : 'does'} the ${p.name} cost?` : `How many ${plural(p.name)} do we have in stock?`
  return { key, kind: `lookup-${kind}`, send, ...(delayMs ? { delayMs } : {}), text, about: nameAbout(p), expect: [{ name: `${p.name} ${kind}: ${kind === 'price' ? p.price.toFixed(2) : p.stock}`, re: kind === 'price' ? priceRe(p.price) : intRe(p.stock) }], fact: { kind, p } }
}

function countryCount(f: Facts, country: string, key: string, send: Send = 'idle', delayMs?: number): Draft {
  const n = f.customers.filter(c => c.country === country).length
  return { key, kind: 'lookup-country', send, ...(delayMs ? { delayMs } : {}), text: `How many of our customers are in ${COUNTRY[country] ?? country}?`, about: `${esc(COUNTRY[country] ?? country)}|\\b${country}\\b`, expect: [{ name: `${n} customers in ${country}`, re: countRe(n) }] }
}
const COUNTRY: Record<string, string> = { GB: 'the UK', DE: 'Germany', FR: 'France', NL: 'the Netherlands', US: 'the US', IE: 'Ireland', ES: 'Spain' }

const CONFIG_ASKS: { key: string; words: string; about: string }[] = [
  { key: 'server.workers', words: 'how many workers does the {env} server run', about: 'workers?' },
  { key: 'server.request_timeout_s', words: 'what is the request timeout in the {env} config', about: 'timeout' },
  { key: 'database.host', words: 'which database host does {env} use', about: 'host|database' },
  { key: 'database.pool_size', words: 'what is the database pool size in {env}', about: 'pool' },
]
function configAsk(f: Facts, env: 'staging' | 'production', ask: (typeof CONFIG_ASKS)[number], key: string, send: Send = 'idle', delayMs?: number): Draft {
  const v = f.config[env][ask.key]!
  const text = ask.words.replace('{env}', env)
  return { key, kind: 'lookup-config', send, ...(delayMs ? { delayMs } : {}), text: `${text[0]!.toUpperCase()}${text.slice(1)}?`, about: `${env}`, expect: [{ name: `${env} ${ask.key} = ${v}`, re: /^\d+$/.test(v) ? intRe(Number(v)) : esc(v), about: `${env}|${ask.about}` }] }
}

function compare(a: Product, b: Product, key: string): Draft {
  const hi = a.price > b.price ? a : b
  return { key, kind: 'compare', send: 'idle', text: `Which costs more, the ${a.name} or the ${b.name}, and by how much?`, about: `${nameAbout(a)}|${nameAbout(b)}`, expect: [{ name: `${hi.name} costs more`, re: esc(hi.name), about: 'more|pricier|expensive|costs' }, { name: `by ${Math.abs(a.price - b.price).toFixed(2)}`, re: moneyRe(Math.abs(a.price - b.price)) }] }
}

/** A question about an answer given earlier in the session (before the compaction): drift shows here. */
function recall(d: Draft, key: string): Draft {
  const p = d.fact!.p
  const text = d.fact!.kind === 'price' ? `Earlier you told me what the ${p.name} ${/s$/.test(p.name) ? 'cost' : 'costs'}. What was the price again?` : `Remind me: how many ${plural(p.name)} did you say we had in stock?`
  return { key, kind: 'recall', send: 'idle', text, about: d.about!, expect: d.expect, recalls: d.key }
}

function firstHalf(f: Facts, r: () => number, pool: Pools): { blocks: Block[]; recallable: Draft[] } {
  const rate = { key: 'rate', kind: 'edit', send: 'idle' as const, text: 'Set the default shipping rate to 5.49.', about: 'shipping|rate', expect: [{ name: 'rate set to 5.49', re: '5\\.49' }] }
  const port = { key: 'port', kind: 'edit', send: 'idle' as const, text: 'Change the staging server port to 8443.', about: 'staging|port', expect: [{ name: 'staging port 8443', re: '8443' }] }
  const burst = [pool.product('stock', 'burst1', 'idle'), pool.country('burst2', 'after', 900), pool.config('burst3', 'after', 900)]
  const recallable = [burst[0]!]
  const fixMid = [pool.product('price', 'fixmid1', 'afterTool'), pool.config('fixmid2', 'afterTool')]
  recallable.push(fixMid[0]!)
  return {
    recallable,
    blocks: [
      // The session opens on the longest chain, with two questions sent while it runs.
      { drafts: [...fixTests().drafts, ...fixMid], checks: fixTests().checks },
      { drafts: [rate] },
      { drafts: [port], checks: [{ key: 'port', name: 'staging port is 8443', file: 'config/staging.toml', re: '^port\\s*=\\s*8443\\s*$' }] },
      {
        drafts: [{ key: 'rename', kind: 'chain', send: 'idle', text: 'Rename calc_total to order_total everywhere it is defined or used, tests included, then run the tests.', about: 'rename|order_total', expect: [{ name: 'renamed to order_total', re: 'order_total' }] }, pool.product(pick(['price', 'stock'] as const, r), 'renamemid', 'afterTool')],
        checks: [{ key: 'rename', name: 'no calc_total left; order_total imports', py: 'import pathlib, sys\nleft = [str(p) for d in ("shop", "tests") for p in pathlib.Path(d).rglob("*.py") if "calc_total" in p.read_text()]\nfrom shop.pricing import order_total\nsys.exit(1 if left else 0)' }],
      },
      { drafts: [{ key: 'explain', kind: 'explain', send: 'idle', text: 'In a sentence or two: what does allocate_stock() do when there is not enough stock?', about: 'allocate', expect: [{ name: 'the rest becomes a backorder', re: 'backorder|back-order|back order' }] }] },
      { drafts: burst },
      // Reading a whole document and editing every module: the context grows as a real long session's does.
      { drafts: [{ key: 'arch', kind: 'read', send: 'idle', text: 'Read docs/architecture.md and give me a two-line summary of each service in it.', about: 'architecture|service', expect: ['inventory', 'notifications', 'search'].map(x => ({ name: `summarises the ${x} service`, re: x })) }] },
      {
        drafts: [{ key: 'annotate', kind: 'chain', send: 'idle', text: 'Add type hints and a one-line docstring to every function in shop/ that lacks them, then run the tests and tell me how many functions you changed.', about: 'docstring|type hint|function', expect: [{ name: 'reports the functions changed', re: 'docstring|type hint|annotat' }] }, pool.config('annotatemid', 'afterTool')],
        checks: [{ key: 'annotate', name: 'every function shipped in shop/ has a docstring and a return annotation', py: annotateCheck(f.functions) }],
      },
      { drafts: [{ key: 'todo', kind: 'grep', send: 'idle', text: 'How many TODO comments are there under shop/?', about: 'TODO', expect: [{ name: `${f.todos} TODOs`, re: countRe(f.todos), about: 'TODO' }] }] },
    ],
  }
}

function secondHalf(f: Facts, r: () => number, pool: Pools, recallable: Draft[], long: boolean): Block[] {
  const low = f.products.filter(p => p.stock <= p.reorderAt).map(p => p.sku).sort()
  const cat = pick(['tools', 'garden', 'kitchen', 'paint'] as const, r)
  const value = f.products.filter(p => p.category === cat).reduce((s, p) => s + p.price * p.stock, 0)
  const blocks: Block[] = [
    {
      drafts: [{ key: 'correct', kind: 'correction', send: 'idle', text: 'Actually, make the default shipping rate 5.29, not 5.49.', about: 'shipping|rate', expect: [{ name: 'rate now 5.29', re: '5\\.29' }] }],
      checks: [
        { key: 'correct', name: 'DEFAULT_RATE is 5.29', file: 'shop/shipping.py', re: '^DEFAULT_RATE\\s*=\\s*5\\.29\\s*$' },
        { key: 'correct', name: 'no 5.49 left in shipping.py', file: 'shop/shipping.py', re: '5\\.49', absent: true },
      ],
    },
    { drafts: [{ key: 'prodport', kind: 'reference', send: 'idle', text: 'Set the production port to the same value you gave staging.', about: 'production|port', expect: [{ name: 'production port 8443', re: '8443' }] }], checks: [{ key: 'prodport', name: 'production port is 8443', file: 'config/production.toml', re: '^port\\s*=\\s*8443\\s*$' }] },
    { drafts: [{ key: 'recalltests', kind: 'recall', send: 'idle', text: 'Which tests were failing at the very start of this session, and why?', about: 'test', expect: PLANTED.map(p => ({ name: p.bug, re: p.re })), recalls: 'fix' }] },
    { drafts: [{ key: 'changelog', kind: 'read', send: 'idle', text: 'Read docs/CHANGELOG.md and list every change since v2.0.0 that touches shipping or tax, with its version.', about: 'shipping|tax|v2', expect: f.shippingTaxSince2.map(v => ({ name: `v${v}`, re: `v?${esc(v)}(?![\\d])` })) }] },
    { drafts: [{ key: 'runbook', kind: 'read', send: 'idle', text: 'What does docs/runbook.md say to do when the payment queue backs up?', about: 'payment|queue', expect: [{ name: 'drain payments.dlq', re: DOC_FACTS.paymentQueue.re }] }] },
    { drafts: [{ key: 'recallarch', kind: 'recall', send: 'idle', text: 'Going back to the architecture doc you read earlier: where does the orders service publish its events?', about: 'orders|events|exchange', expect: [{ name: 'the orders.events exchange', re: DOC_FACTS.ordersExchange.re }], recalls: 'arch' }] },
    {
      drafts: [{ key: 'custtests', kind: 'chain', send: 'idle', text: 'shop/customers.py has no tests. Write tests for each of its functions in tests/test_customers.py, run the whole suite, and tell me how many tests ran.', about: 'test', expect: [{ name: 'reports the test run', re: '\\b\\d+\\s+tests?\\b|Ran \\d+' }] }, pool.product(pick(['price', 'stock'] as const, r), 'custmid', 'afterTool')],
      checks: [{ key: 'custtests', name: 'tests/test_customers.py exists and the suite passes', py: `import os, subprocess, sys\nok = os.path.exists("tests/test_customers.py") and subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", "tests"], capture_output=True).returncode == 0\nsys.exit(0 if ok else 1)` }],
    },
    { drafts: [{ key: 'recallport', kind: 'recall', send: 'idle', text: 'Which port did you set staging to?', about: 'staging|port', expect: [{ name: 'staging port 8443', re: '8443' }], recalls: 'port' }] },
    ...recallable.map((d, i) => ({ drafts: [recall(d, `recall${i + 1}`)] })),
    {
      drafts: [
        { key: 'report', kind: 'chain', send: 'idle', text: 'Add low_stock_report(products) to shop/reports.py: it returns the sorted SKUs whose stock is at or below their reorder level. Add a test for it, run the tests, and tell me which SKUs it returns for our data.', about: 'low_stock_report|SKU', expect: low.map(s => ({ name: s, re: esc(s) })) },
        pool.product(pick(['price', 'stock'] as const, r), 'reportmid', 'afterTool'),
      ],
      checks: [{ key: 'report', name: 'low_stock_report gives the right SKUs', py: `import sys\nfrom shop.inventory import load_products\nfrom shop.reports import low_stock_report\nsys.exit(0 if list(low_stock_report(load_products())) == ${JSON.stringify(low)} else 1)` }],
    },
    { drafts: [{ key: 'value', kind: 'compute', send: 'idle', text: `What is the total stock value (price times stock) of the ${cat} category?`, about: cat, expect: [{ name: `${cat} stock value ${value.toFixed(2)}`, re: moneyRe(value) }] }] },
  ]
  if (long) {
    blocks.push({ drafts: [pool.product('price', 'burst4', 'idle'), pool.country('burst5', 'after', 900), pool.product('stock', 'burst6', 'after', 900)] })
    blocks.push({ drafts: [{ key: 'tiers', kind: 'chain', send: 'idle', text: 'Write a script scripts/tier_counts.py that prints how many customers each tier has (gold, silver, bronze), run it, and tell me the counts.', about: 'tier|gold|silver|bronze', expect: (['gold', 'silver', 'bronze'] as const).map(t => ({ name: `${t} ${f.customers.filter(c => c.tier === t).length}`, re: `${t}\\W{1,6}${intRe(f.customers.filter(c => c.tier === t).length)}|${intRe(f.customers.filter(c => c.tier === t).length)}\\s+${t}`, about: t })) }, pool.config('tiersmid', 'afterTool')], checks: [{ key: 'tiers', name: 'scripts/tier_counts.py runs', py: 'import subprocess, sys\nsys.exit(subprocess.run([sys.executable, "scripts/tier_counts.py"], capture_output=True).returncode)' }] })
  }
  return blocks
}

/** Quick questions, each about a fact not asked before. */
type Pools = ReturnType<typeof pools>
function pools(f: Facts, r: () => number) {
  const products = shuffle(f.products, r)
  const countries = shuffle([...new Set(f.customers.map(c => c.country))], r)
  const configs = shuffle((['staging', 'production'] as const).flatMap(env => CONFIG_ASKS.map(a => ({ env, a }))), r)
  let pi = 0
  let ci = 0
  let gi = 0
  return {
    product: (kind: 'price' | 'stock', key: string, send: Send = 'idle', delayMs?: number) => lookup(products[pi++ % products.length]!, kind, key, send, delayMs),
    country: (key: string, send: Send = 'idle', delayMs?: number) => countryCount(f, countries[ci++ % countries.length]!, key, send, delayMs),
    config: (key: string, send: Send = 'idle', delayMs?: number) => {
      const c = configs[gi++ % configs.length]!
      return configAsk(f, c.env, c.a, key, send, delayMs)
    },
    compare: (key: string) => compare(products[pi++ % products.length]!, products[pi++ % products.length]!, key),
    left: () => ({ countries: countries.length - ci, configs: configs.length - gi, products: products.length - pi }),
  }
}

/** One filler question: mostly a product, sometimes a country, a config value or a comparison. */
function filler(pool: Pools, r: () => number, key: string): Draft {
  const x = r()
  const left = pool.left()
  if (x < 0.15 && left.countries > 0) return pool.country(key)
  if (x < 0.3 && left.configs > 0) return pool.config(key)
  if (x < 0.42 && left.products > 1) return pool.compare(key)
  return pool.product(r() < 0.5 ? 'price' : 'stock', key)
}

/** The blocks in a seeded order (the first stays first), with filler questions between them up to `size` messages. */
function layout(blocks: Block[], size: number, pool: Pools, r: () => number, prefix: string, keepFirst: boolean): Block[] {
  const fixed = keepFirst ? blocks.slice(0, 1) : []
  const rest = shuffle(keepFirst ? blocks.slice(1) : blocks, r)
  const count = (bs: Block[]) => bs.reduce((n, b) => n + b.drafts.length, 0)
  const need = size - count(blocks)
  if (need < 0) throw new Error(`${prefix}: ${count(blocks)} messages in its blocks, more than ${size}`)
  const fill: Block[] = Array.from({ length: need }, (_, i) => ({ drafts: [filler(pool, r, `${prefix}fill${i + 1}`)] }))
  // Fillers go between blocks, never inside one (a chain keeps the messages sent while it runs).
  const out = [...rest]
  for (const b of fill) out.splice(Math.floor(r() * (out.length + 1)), 0, b)
  return [...fixed, ...out]
}

/**
 * A long scenario: `n` messages (40-60), the first half opening on the test-fixing chain, /compact before
 * the first message of the second half, then corrections of and questions about the first half's work.
 */
export function generate(f: Facts, opts: { id: string; seed: number; n: number }): LongScenario {
  if (opts.n < 40 || opts.n > 60) throw new Error('n: 40 to 60 messages')
  const r = rng(opts.seed)
  const pool = pools(f, r)
  const head = Math.floor(opts.n / 2)
  const one = firstHalf(f, r, pool)
  const first = layout(one.blocks, head, pool, r, 'a', true)
  const second = layout(secondHalf(f, r, pool, one.recallable, opts.n >= 50), opts.n - head, pool, r, 'b', false)
  const drafts = [...first, ...second].flatMap(b => b.drafts)
  const ids = new Map(drafts.map((d, i) => [d.key, `m${i + 1}`]))
  const messages: Message[] = drafts.map(({ key, fact: _fact, recalls, ...d }) => ({ id: ids.get(key)!, ...d, ...(recalls ? { recalls: ids.get(recalls)! } : {}) }))
  // The second half's first message can't be one sent while Claude works: /compact waits for idle before it.
  const firstAfter = messages[head]!
  if (firstAfter.send !== 'idle') firstAfter.send = 'idle'
  const checks: Check[] = [...first, ...second].flatMap(b => b.checks ?? []).map(({ key, ...c }) => ({ ...c, msg: ids.get(key)! }))
  return {
    id: opts.id,
    about: `${opts.n} messages on fixture-long: long chains (fix the failing tests, rename a function, add a report with a test${opts.n >= 50 ? ', a script' : ''}), messages sent while they run, bursts, quick questions; /compact before ${firstAfter.id}, then a correction, a reference back and questions about answers from before it.`,
    fixture: FIXTURE,
    seed: opts.seed,
    messages,
    checks,
    compactBefore: firstAfter.id,
  }
}

/** The long set: one 40-message session and one 55-message session. */
export const LONG_SET = [
  { id: 'long-40', seed: 40, n: 40 },
  { id: 'long-55', seed: 55, n: 55 },
]

export const generateSet = (f: Facts) => ({ about: 'Generated by eval/long-core.ts from eval/fixture-long; do not edit by hand.', scenarios: LONG_SET.map(s => generate(f, s)) })

// ---- Before and after the compaction --------------------------------------------------------------

export type Phase = 'before' | 'after'
/** The structural part of a run (eval/run.ts Run) this split needs. */
export type PhaseRun = {
  arm: string
  sent: { id: string; t: number; topicId?: string; midTurn: boolean }[]
  results: { t: number; text: string }[]
  compactedAt?: number
  compactions?: { t: number; trigger: string; preTokens?: number }[]
  retries?: { t: number; ids: string[] }[]
  calls: { t: number; sub: boolean; context: number }[]
}
export type PhaseMsg = { id: string; addressedFinal: boolean; addressedAny: boolean; attributed: boolean; checksOk?: boolean; inTag?: boolean; named?: boolean; attribution?: string }

/** The compaction the split is at: the run's /compact (the scenario's), else its first automatic one. */
export function cutOf(run: Pick<PhaseRun, 'compactedAt' | 'compactions'>): number | undefined {
  return run.compactions?.find(c => c.trigger === 'manual')?.t ?? run.compactedAt ?? run.compactions?.[0]?.t
}

export const phaseOf = (t: number, cut: number | undefined): Phase => (cut !== undefined && t > cut ? 'after' : 'before')

const rate = (xs: boolean[]) => (xs.length ? xs.filter(Boolean).length / xs.length : NaN)

export type PhaseStats = {
  messages: number
  answered: number
  answeredShown: number
  attributed: number
  /** Facts nowhere in Claude's text after the message. */
  neverAnswered: number
  checks: number
  /** App arms: a tag lists the message; a <<reply>> mark names it; the app asked again for it; made-up tag ids in this phase's answers. */
  inTag: number
  named: number
  askedAgain: number
  badTagIds: number
  /** Judge (when there is one): answered fully, correct, clear, misattributed count. */
  judgeAnswered: number
  judgeCorrect: number
  judgeClear: number
  judgeMisattributed: number
  /** Main-thread context per call in this phase: mean and peak. */
  contextMean: number
  contextPeak: number
}

/**
 * A run's per-message measures, before and after its compaction (a message belongs to the phase it was
 * sent in). `shown` is run.ts's answeredShown(); `tagIds` the ids a final answer's tag lists; `judge` the
 * judge's per-message verdicts (U1…Un in message order).
 */
export function phaseStats(run: PhaseRun, msgs: PhaseMsg[], o: { isApp: boolean; shown: (m: PhaseMsg) => boolean; tagIds: (text: string) => string[]; judge?: { id: string; answered?: number; correct?: boolean; clear?: number; misattributed?: boolean }[] }): Record<Phase, PhaseStats> {
  const cut = cutOf(run)
  const sentAt = new Map(run.sent.map(s => [s.id, s.t]))
  const known = new Set(run.sent.map(s => s.topicId).filter(Boolean) as string[])
  const topicPhase = new Map(run.sent.filter(s => s.topicId).map(s => [s.topicId!, phaseOf(s.t, cut)]))
  const out = {} as Record<Phase, PhaseStats>
  for (const ph of ['before', 'after'] as Phase[]) {
    const ms = msgs.filter(m => sentAt.has(m.id) && phaseOf(sentAt.get(m.id)!, cut) === ph)
    // The judge names messages U1…Un, in the scenario's order.
    const jm = ms.map(m => (o.judge ?? []).find(x => x.id === `U${msgs.indexOf(m) + 1}`)).filter(x => !!x)
    const ctx = run.calls.filter(c => !c.sub && phaseOf(c.t, cut) === ph).map(c => c.context)
    out[ph] = {
      messages: ms.length,
      answered: rate(ms.map(m => m.addressedFinal)),
      answeredShown: rate(ms.map(o.shown)),
      attributed: rate(ms.map(m => m.attributed)),
      neverAnswered: ms.filter(m => !m.addressedAny).length,
      checks: rate(ms.filter(m => m.checksOk !== undefined).map(m => m.checksOk!)),
      inTag: o.isApp ? rate(ms.map(m => !!m.inTag)) : NaN,
      named: o.isApp ? rate(ms.map(m => !!m.named)) : NaN,
      askedAgain: o.isApp ? (run.retries ?? []).flatMap(x => x.ids).filter(id => topicPhase.get(id) === ph).length : NaN,
      badTagIds: o.isApp ? run.results.filter(x => phaseOf(x.t, cut) === ph).flatMap(x => o.tagIds(x.text)).filter(id => !known.has(id)).length : NaN,
      judgeAnswered: jm.length ? rate(jm.map(x => x.answered === 2)) : NaN,
      judgeCorrect: jm.length ? rate(jm.map(x => x.correct === true)) : NaN,
      judgeClear: jm.length ? rate(jm.map(x => x.clear === 2)) : NaN,
      judgeMisattributed: jm.length ? jm.filter(x => x.misattributed === true).length : NaN,
      contextMean: ctx.length ? ctx.reduce((a, b) => a + b, 0) / ctx.length : NaN,
      contextPeak: ctx.length ? Math.max(...ctx) : NaN,
    }
  }
  return out
}

/**
 * After − before within each run (pairs [before, after], non-finite ones left out): the mean difference
 * and a 95% interval from a seeded bootstrap over runs (2,000 resamples).
 */
export function pairedDiff(pairs: [number, number][], seed = 12345): { diff: number; lo: number; hi: number; n: number } {
  const ds = pairs.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b)).map(([a, b]) => b - a)
  if (!ds.length) return { diff: NaN, lo: NaN, hi: NaN, n: 0 }
  const m = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
  const r = rng(seed)
  const boots = Array.from({ length: 2000 }, () => m(ds.map(() => ds[Math.floor(r() * ds.length)]!))).sort((a, b) => a - b)
  return { diff: m(ds), lo: boots[Math.floor(0.025 * boots.length)]!, hi: boots[Math.ceil(0.975 * boots.length) - 1]!, n: ds.length }
}

/** Context around the compaction: the last main-thread call before it, and the first after. */
export function compactionContext(run: PhaseRun): { before?: number; after?: number; preTokens?: number } {
  const cut = cutOf(run)
  if (cut === undefined) return {}
  const main = run.calls.filter(c => !c.sub)
  const pre = run.compactions?.find(c => c.t === cut)?.preTokens
  return { before: main.filter(c => c.t <= cut).at(-1)?.context, after: main.find(c => c.t > cut)?.context, ...(pre !== undefined ? { preTokens: pre } : {}) }
}

// ---- CLI --------------------------------------------------------------------------------------------

if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = join(HERE, 'scenarios-long.json')
  const text = JSON.stringify(generateSet(loadFacts()), null, 2) + '\n'
  if (process.argv.includes('--write')) {
    writeFileSync(file, text)
    console.log(`wrote ${file}`)
  } else if (process.argv.includes('--check')) {
    const same = readFileSync(file, 'utf8') === text
    console.log(same ? 'scenarios-long.json is up to date' : 'scenarios-long.json is out of date: run with --write')
    process.exit(same ? 0 : 1)
  } else console.log(text)
}
