// What the Artifacts tab lists (artifacts.ts) and the PRs Claude opened (claude-prs.ts): which links
// count as Claude's result, images and diagrams with their titles, screenshots, the documents it
// created (and the ones that aren't), removing and bringing back, and the PRs section's list.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { artifactsOf, commandPaths, createdBy, docIo, isClaudePage, isDocPath, isGithubCode, isPublishStep, prOf, removeArtifact, restoreAll, resultLinks, shownArtifacts, staysNote, undoRemove, visualsIn } from '../../app/artifacts.ts'
import type { Artifact, DocIo } from '../../app/artifacts.ts'
import { panelLines, rowKeyOf } from '../../app/panel.ts'
import type { PanelCtx } from '../../app/panel.ts'
import type { Line } from '../../app/text.ts'
import { claudePrs, prList, titleArg } from '../../app/claude-prs.ts'
import type { Step, Turn } from '../../app/session.ts'
import type { Reviewing } from '../../app/reviewing.ts'

const turn = (key: string, at: number, answer: string, steps: Step[] = [], over: Partial<Turn> = {}): Turn => ({
  key, text: `message ${key}`, at, steps, live: '', pending: '', isDone: true, isOpen: false, answer,
  parts: [{ to: [key.toUpperCase()], text: answer, id: `${key}:0` }], ...over,
})
const step = (name: string, input: Record<string, unknown>, result: string, at: number, over: Partial<Step> = {}): Step => ({ tool: { id: `id-${name}-${at}`, name, input }, result, at, ...over })
const noIo: DocIo = { stat: () => undefined, isIgnored: () => false }
const ctx = (cwd = '/tmp/work', io = noIo, titles: Record<string, string> = {}) => ({ cwd, io, topicTitle: (id: string) => titles[id] })

describe('result links', () => {
  test('a link alone on its line, after a short lead with a colon, or a claude.ai page counts', () => {
    const urls = (t: string) => resultLinks(t).map(l => l.url)
    assert.deepEqual(urls('Done.\n\nhttps://example.com/report\n'), ['https://example.com/report'])
    assert.deepEqual(urls("Here's the page: https://claude.ai/code/artifact/7c1e5a2b"), ['https://claude.ai/code/artifact/7c1e5a2b'])
    assert.deepEqual(urls('**Report:** https://perf.example.dev/runs/2041.'), ['https://perf.example.dev/runs/2041'])
    assert.deepEqual(urls('- [Load test run 2041](https://perf.example.dev/runs/2041)'), ['https://perf.example.dev/runs/2041'])
    assert.equal(resultLinks('- [Load test run 2041](https://perf.example.dev/runs/2041)')[0]!.text, 'Load test run 2041')
    // A claude.ai page counts even inside a sentence.
    assert.deepEqual(urls('I updated https://claude.ai/artifact/abc with the new rules.'), ['https://claude.ai/artifact/abc'])
  })

  test('a reference inside a sentence, in parentheses or in a code block does not count', () => {
    const urls = (t: string) => resultLinks(t).map(l => l.url)
    assert.deepEqual(urls('See https://k6.io/docs for how thresholds work.'), [])
    assert.deepEqual(urls('The whole run: https://perf.example.dev/runs/2041 (k6 docs on thresholds: https://k6.io/docs/thresholds/).'), ['https://perf.example.dev/runs/2041'])
    assert.deepEqual(urls('It reads from https://api.example.com/v1 when the cache is cold, as before.'), [])
    assert.deepEqual(urls('```\nhttps://example.com/in-code\n```'), [])
    assert.deepEqual(urls('After a long lead of many many words that goes on and on and on and on: https://example.com/x'), [])
  })

  test('GitHub PR, commit and branch links are code; a PR link gives its repository and number', () => {
    assert.ok(isGithubCode('https://github.com/acme/shop/pull/164'))
    assert.ok(isGithubCode('https://github.com/acme/shop/commit/abc123'))
    assert.ok(isGithubCode('https://github.com/acme/shop/tree/fix-expiry'))
    assert.ok(!isGithubCode('https://github.com/acme/shop/issues/3'))
    assert.deepEqual(prOf('https://github.com/acme/shop/pull/164/files'), { url: 'https://github.com/acme/shop/pull/164', repo: 'acme/shop', number: 164 })
    assert.equal(prOf('https://example.com/pull/1'), undefined)
    assert.ok(isClaudePage('https://claude.ai/code/artifact/x'))
    assert.ok(!isClaudePage('https://claude.ai/chat/x'))
  })

  test('a publishing step: the Artifact tool, an upload or deploy command; not a failed one', () => {
    assert.ok(isPublishStep(step('Artifact', {}, 'https://claude.ai/code/artifact/1', 1)))
    assert.ok(isPublishStep(step('Bash', { command: 'npx wrangler pages deploy dist' }, 'https://x.pages.dev', 1)))
    assert.ok(isPublishStep(step('Bash', { command: 'gh gist create notes.md' }, 'https://gist.github.com/1', 1)))
    assert.ok(!isPublishStep(step('Bash', { command: 'curl https://x' }, 'https://x', 1)))
    assert.ok(!isPublishStep(step('Bash', { command: 'scripts/upload.sh' }, 'failed', 1, { isError: true })))
  })
})

describe('images and diagrams', () => {
  test('images in a reply, charts by their words, a Mermaid block titled by the words before it', () => {
    const v = visualsIn('Checkout asks the coupon service:\n\n![Checkout and the coupon service](/tmp/w/checkout.png)\n\n![p95 latency, before and after](/tmp/w/p95.png)\n\nA code moves through these states:\n\n```mermaid\nstateDiagram-v2\n  A --> B\n```\n\n```js\nconst x = 1\n```')
    assert.deepEqual(v.map(x => x.kind), ['image', 'chart', 'diagram'])
    assert.equal((v[2] as { title: string }).title, 'A code moves through these states')
    assert.equal((v[2] as { code: string }).code, 'stateDiagram-v2\n  A --> B')
    // Uncaptioned, with nothing before it: no title (the tab says "Mermaid diagram").
    assert.equal((visualsIn('```mermaid\ngraph TD\n```')[0] as { title: string }).title, '')
  })

  test('the tab groups them newest first, with screenshots by file name; a Read of an image is not one', () => {
    const shot = step('mcp__playwright__browser_take_screenshot', { filename: 'coupon-mobile.png' }, '', 3000, { images: [{ type: 'image/png', bytes: 10, file: '/tmp/cache/a.png' }] })
    const read = step('Read', { file_path: '/tmp/w/in.png' }, '', 3100, { images: [{ type: 'image/png', bytes: 10, file: '/tmp/cache/b.png' }] })
    const turns = [
      turn('t1', 1000, 'Here:\n\n![Checkout flow](/tmp/w/flow.png)\n\nStates:\n\n```mermaid\ngraph TD\n```'),
      turn('t2', 2000, 'Done.', [shot, read]),
    ]
    const a = artifactsOf(turns, ctx())
    assert.deepEqual(a.visuals.map(x => [x.kind, x.title]), [['shot', 'coupon-mobile.png'], ['diagram', 'States'], ['image', 'Checkout flow']])
    assert.equal(a.visuals[0]!.detail, 'screenshot · playwright')
    assert.equal(a.visuals[0]!.part, 't2:0')
    assert.equal(a.visuals[2]!.path, '/tmp/w/flow.png')
    // Shown again later: listed once, at its newest.
    const again = artifactsOf([...turns, turn('t3', 5000, '![Checkout flow](/tmp/w/flow.png)')], ctx())
    assert.equal(again.visuals.filter(x => x.kind === 'image').length, 1)
    assert.equal(again.visuals[0]!.turn, 't3')
  })

  test('links: titled by their text, the topic, or the lead; a GitHub PR is not one; a published URL is a page', () => {
    const turns = [
      turn('t4', 1000, "Here's the page: https://claude.ai/code/artifact/7c1e5a2b\n\nThe same text is in docs/rules.md."),
      turn('t5', 2000, 'Opened PR #164, "Reject expired codes": https://github.com/acme/shop/pull/164'),
      turn('t6', 3000, 'Two runs:\n\nFirst run: https://perf.example.dev/runs/1\nSecond run: https://perf.example.dev/runs/2'),
      turn('t7', 4000, 'Published.', [step('Bash', { command: 'npm run deploy' }, 'Live at https://shop-preview.example.app\n', 3900)]),
    ]
    const a = artifactsOf(turns, ctx('/tmp/work', noIo, { T4: 'Coupon rules page', T7: 'Preview deploy' }))
    assert.deepEqual(a.links.map(x => [x.kind, x.title, x.detail]), [
      ['page', 'Preview deploy', 'shop-preview.example.app'],
      ['link', 'Second run', 'perf.example.dev/runs/2'],
      ['link', 'First run', 'perf.example.dev/runs/1'],
      ['page', 'Coupon rules page', 'claude.ai/code/artifact/7c1e5a2b'],
    ])
  })
})

describe('new documents', () => {
  test('only documents outside code and hidden folders', () => {
    assert.ok(isDocPath('/tmp/work/docs/rules.md', '/tmp/work'))
    assert.ok(isDocPath('/tmp/work/report.pdf', '/tmp/work'))
    assert.ok(!isDocPath('/tmp/work/src/index.ts', '/tmp/work'))
    assert.ok(!isDocPath('/tmp/work/src/notes.md', '/tmp/work'))
    assert.ok(!isDocPath('/tmp/work/node_modules/x/README.md', '/tmp/work'))
    assert.ok(!isDocPath('/tmp/work/.github/notes.md', '/tmp/work'))
    assert.ok(!isDocPath('/tmp/work/data.json', '/tmp/work'))
  })

  test('the paths a command names that could be documents', () => {
    assert.deepEqual(commandPaths('pandoc notes.md -o out/notes.pdf && echo done > log.txt'), ['notes.md', 'out/notes.pdf', 'log.txt'])
    assert.deepEqual(commandPaths("k6 run x.js --out csv=reports/run.csv"), ['reports/run.csv'])
    assert.deepEqual(commandPaths('ls -la'), [])
  })

  test('created: a Write of a new file, or a file a command names born while it ran; not an edit, not an older file', () => {
    const io = (born: number): DocIo => ({ stat: () => ({ bytes: 2100, born }), isIgnored: () => false })
    const w = step('Write', { file_path: 'docs/rules.md' }, 'File created successfully at: docs/rules.md', 1000)
    assert.deepEqual(createdBy(w, '/tmp/work', 9e15, io(1000)), ['/tmp/work/docs/rules.md'])
    assert.deepEqual(createdBy({ ...w, data: { type: 'update' } }, '/tmp/work', 9e15, io(1000)), [])
    assert.deepEqual(createdBy({ ...w, result: 'The file docs/rules.md has been updated.' }, '/tmp/work', 9e15, io(1000)), [])
    const b = step('Bash', { command: 'pandoc a.md -o out.pdf' }, '', 5000)
    assert.deepEqual(createdBy(b, '/tmp/work', 9000, io(5500)), ['/tmp/work/a.md', '/tmp/work/out.pdf'])
    assert.deepEqual(createdBy(b, '/tmp/work', 9000, io(1000)), [])
    assert.deepEqual(createdBy(b, '/tmp/work', 9000, io(0)), [])
    assert.deepEqual(createdBy({ ...b, isError: true }, '/tmp/work', 9000, io(5500)), [])
  })

  test('the tab: created docs with type and size; ignored, code and shown images left out', () => {
    const files: Record<string, number> = { '/tmp/work/docs/rules.md': 2100, '/tmp/work/charts/chart.png': 900, '/tmp/work/tmp/scratch.txt': 10, '/tmp/work/src/gen.md': 5 }
    const io: DocIo = { stat: p => (files[p] ? { bytes: files[p]!, born: 1500 } : undefined), isIgnored: p => p.includes('/tmp/work/tmp/') }
    const turns = [turn('t1', 1000, 'Here is the chart:\n\n![Throughput chart](/tmp/work/charts/chart.png)', [
      step('Write', { file_path: '/tmp/work/docs/rules.md' }, 'File created successfully', 1200),
      step('Write', { file_path: '/tmp/work/charts/chart.png' }, 'File created successfully', 1300),
      step('Write', { file_path: '/tmp/work/tmp/scratch.txt' }, 'File created successfully', 1400),
      step('Write', { file_path: '/tmp/work/src/gen.md' }, 'File created successfully', 1450),
    ])]
    const a = artifactsOf(turns, ctx('/tmp/work', io))
    assert.deepEqual(a.docs.map(d => [d.title, d.detail]), [['docs/rules.md', 'created · Markdown · 2.1 KB']])
    assert.deepEqual(a.visuals.map(v => v.kind), ['chart'])
  })

  test('the real file system: birth time and git check-ignore', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'clued-art-')))
    execFileSync('git', ['init', '-q', dir])
    writeFileSync(join(dir, '.gitignore'), 'skip/\n')
    mkdirSync(join(dir, 'skip'))
    writeFileSync(join(dir, 'skip', 'a.md'), 'x')
    writeFileSync(join(dir, 'b.md'), 'hello')
    const io = docIo()
    assert.equal(io.stat(join(dir, 'b.md'))!.bytes, 5)
    assert.equal(io.stat(join(dir, 'none.md')), undefined)
    assert.equal(io.stat(dir), undefined)
    assert.ok(io.isIgnored(join(dir, 'skip', 'a.md')))
    assert.ok(!io.isIgnored(join(dir, 'b.md')))
  })
})

describe('a long chat', () => {
  test('each turn is gone through once while it stays as it was; a turn that changes is again', () => {
    const io: DocIo = { stat: () => ({ bytes: 10, born: 1500 }), isIgnored: () => false }
    let calls = 0
    const counting: DocIo = { ...io, stat: p => (calls++, io.stat(p)) }
    const t = turn('t1', 1000, 'Report: https://a.example/r', [step('Write', { file_path: '/tmp/work/a.md' }, 'File created successfully', 1200)], { isDone: false })
    const c = ctx('/tmp/work', counting)
    assert.equal(artifactsOf([t], c).docs.length, 1)
    const once = calls
    artifactsOf([t], c)
    assert.equal(calls, once)
    // A new step, and a new reply part: found.
    t.steps.push(step('Write', { file_path: '/tmp/work/b.md' }, 'File created successfully', 1300))
    t.parts = [...t.parts!, { to: ['T1'], text: 'And: https://b.example/s', id: 't1:1' }]
    const a = artifactsOf([t], c)
    assert.deepEqual(a.docs.map(d => d.title), ['b.md', 'a.md'])
    assert.deepEqual(a.links.map(l => l.url), ['https://b.example/s', 'https://a.example/r'])
    assert.ok(calls > once)
    // The PRs too.
    const pr = turn('t2', 2000, 'Done')
    assert.equal(claudePrs([pr]).length, 0)
    pr.steps.push(step('Bash', { command: 'gh pr create --fill' }, 'https://github.com/acme/shop/pull/9', 2100))
    assert.equal(claudePrs([pr]).length, 1)
  })
})

describe('removing', () => {
  test('removed ones leave the tab, the last comes back with undo, all with restore; just removed stays in place', () => {
    const a = artifactsOf([turn('t1', 1000, 'One: https://a.example/1\n\n![x](/tmp/x.png)')], ctx())
    let kept = removeArtifact(undefined, 'url:https://a.example/1')
    kept = removeArtifact(kept, 'img:/tmp/x.png')
    let s = shownArtifacts(a, kept)
    assert.equal(s.links.length + s.visuals.length, 0)
    assert.equal(s.removed, 2)
    s = shownArtifacts(a, kept, 'img:/tmp/x.png')
    assert.equal(s.visuals.length, 1)
    assert.equal(s.removed, 1)
    kept = undoRemove(kept)
    assert.deepEqual(kept.removed, ['url:https://a.example/1'])
    assert.equal(restoreAll(kept).removed!.length, 0)
    // A removed id no longer in the chat isn't counted.
    assert.equal(shownArtifacts(a, { removed: ['url:gone'] }).removed, 0)
  })

  test('what stays where it was', () => {
    const base = { id: 'x', title: 't', at: 0, turn: 'k', detail: '' }
    assert.equal(staysNote({ ...base, kind: 'page' }), 'the page stays online')
    assert.equal(staysNote({ ...base, kind: 'link' }), 'the link stays online')
    assert.equal(staysNote({ ...base, kind: 'doc' }), 'the file stays on disk')
    assert.equal(staysNote({ ...base, kind: 'diagram' }), 'the diagram stays in the chat')
    assert.equal(staysNote({ ...base, kind: 'shot' }), 'the screenshot stays in the chat')
  })
})

describe('PRs Claude opened', () => {
  test('from gh pr create output and a PR link given as the result, with titles; a failed create is not one', () => {
    const turns = [
      turn('t1', 1000, 'Opened PR #164, "Reject expired coupon codes": https://github.com/acme/shop/pull/164', [step('Bash', { command: 'gh pr create --fill --base main' }, 'https://github.com/acme/shop/pull/164\n', 1500)]),
      turn('t2', 2000, 'Done', [step('Bash', { command: 'gh pr create --title "Fix the build" --body x' }, 'https://github.com/bob/tools/pull/12', 2500)]),
      turn('t3', 3000, 'Here it is:\n\n[Add tests](https://github.com/acme/shop/pull/170)'),
      turn('t4', 4000, 'It failed.', [step('Bash', { command: 'gh pr create' }, 'https://github.com/acme/shop/pull/171', 4100, { isError: true })]),
      turn('t5', 5000, 'Compare with https://github.com/acme/shop/pull/99 which did the same.'),
    ]
    assert.deepEqual(claudePrs(turns).map(p => [p.number, p.title]), [[170, 'Add tests'], [12, 'Fix the build'], [164, 'Reject expired coupon codes']])
    assert.equal(titleArg("gh pr create -t 'One thing'"), 'One thing')
    assert.equal(titleArg('gh pr create --title="Two \\"quoted\\""'), 'Two "quoted"')
    assert.equal(titleArg('gh pr create --fill'), '')
  })

  test('the PRs list: yours and Claude\'s, once each, without the ones marked done, with what was kept', () => {
    const r: Reviewing = { url: 'https://github.com/acme/shop/pull/152', repo: 'acme/shop', number: 152, title: 'Add discount codes', state: 'OPEN', checks: 'fail', comments: 0, seen: 0, openedAt: 1, checkedAt: 1 }
    const mine = [
      { url: 'https://github.com/acme/shop/pull/164', repo: 'acme/shop', number: 164, title: 'Reject expired', at: 10 },
      { url: r.url, repo: 'acme/shop', number: 152, title: '', at: 5 },
      { url: 'https://github.com/acme/shop/pull/170', repo: 'acme/shop', number: 170, title: '', at: 3 },
    ]
    const { list, byClaude } = prList([r], mine, { 'https://github.com/acme/shop/pull/164': { state: 'MERGED', checks: 'pass', title: 'Reject expired coupon codes', checkedAt: 9 }, 'https://github.com/acme/shop/pull/170': { done: true } })
    assert.deepEqual(list.map(x => [x.number, x.state, x.title]), [[152, 'OPEN', 'Add discount codes'], [164, 'MERGED', 'Reject expired coupon codes']])
    assert.deepEqual([...byClaude.keys()], ['https://github.com/acme/shop/pull/164', r.url])
    assert.equal(prList([], [{ ...mine[2]!, title: '' }], undefined).list[0]!.title, 'pull request')
  })
})

describe('the panel', () => {
  const noop = () => {}
  const plain = (l: Line) => l.map(s => s.text).join('').replace(/\s+$/, '')
  const ctx = (extra: Partial<PanelCtx> = {}): PanelCtx => ({
    isResultsOnly: false, isWorking: false, isFolded: false, hscroll: 0, results: noop, fold: noop, side: noop,
    box: { unread: [], waiting: [], messages: [] }, openPart: noop, dismiss: noop, openMessage: noop, openWork: noop,
    picked: '', query: null, search: noop, isLegend: false, legend: noop, next: noop, readParts: noop, unreadParts: noop,
    readList: [], isReadTab: false, readTab: noop, work: 'folded', setWork: noop, agents: [], turnOf: () => undefined,
    openAgent: noop, agentView: '', jumpTo: noop, openRequest: noop, requestView: '', jobs: [], openJob: noop, jobView: '', scroll: {}, height: 40, ...extra,
  })
  // Today at 15:24, so the panel shows the time alone (another day shows the weekday too).
  const at = new Date(new Date().setHours(15, 24, 0, 0)).getTime()
  const art = (id: string, kind: Artifact['kind'], title: string, detail = 'what it is'): Artifact => ({ id, kind, title, at, turn: 'k', part: 'k:0', detail })
  const list = {
    visuals: [art('a', 'shot', 'coupon-mobile.png'), art('b', 'chart', 'p95 latency, before and after the cache'), art('c', 'diagram', 'A code moves')],
    links: [art('d', 'page', 'Coupon rules page', 'claude.ai/code/artifact/7c1e5a2b')],
    docs: [art('e', 'doc', 'docs/coupon-rules.md', 'created · Markdown · 2.1 KB')],
    removed: 0,
  }
  const arts = (log: string[], over: Partial<NonNullable<PanelCtx['artifacts']>> = {}): NonNullable<PanelCtx['artifacts']> => ({
    list, isFocused: false, isDocs: false,
    docs: on => log.push(`docs ${on}`), pick: id => log.push(`pick ${id}`),
    open: a => log.push(`open ${a.id}`), inChat: a => log.push(`chat ${a.id}`), remove: a => log.push(`remove ${a.id}`),
    undo: () => log.push('undo'), restore: () => log.push('restore'), ...over,
  })
  const saved = [{ anchor: 'me:k', who: 'me' as const, text: 'Load-test the cart', at }]

  test('its own tab in the tab row: groups with counts, times and ↩, New documents folded; ★ Saved is the tab beside it', () => {
    const log: string[] = []
    let out = panelLines(ctx({ saved, artifacts: arts(log), tab: 'artifacts', openTab: id => log.push(`tab ${id}`) }), 34)
    let t = out.lines.map(plain)
    const head = t.findIndex(l => l.startsWith('Artifacts'))
    assert.match(t[head]!, /^Artifacts +✕ close$/)
    assert.match(t[head + 1]!, /^ {2}Images & diagrams +3$/)
    assert.match(t[head + 2]!, /^ {2}▢ coupon-mobile\.png +15:24 ↩$/)
    assert.match(t[head + 3]!, /^ {2}▥ p95 latency, before a… 15:24 ↩$/)
    assert.match(t[head + 5]!, /^ {2}Pages & links +1$/)
    assert.match(t[head + 7]!, /^ {2}┄ New documents +1 show ▸$/)
    // The tab row under it: "★ 1 · Artifacts 5", the open one highlighted.
    assert.equal(t.at(-1), '★ 1 ·  Artifacts 4')
    // Clicks: ✕ close, a title opens, ↩ goes to the chat, the mark picks, show ▸ unfolds; in the row, ★ opens Saved and the open tab folds.
    out.lines[head]!.find(s => s.text === '✕ close')!.action!()
    out.lines[head + 2]!.find(s => s.text === 'coupon-mobile.png')!.action!()
    out.lines[head + 2]!.find(s => s.text === '↩')!.action!()
    out.lines[head + 2]!.find(s => s.text === '▢ ')!.action!()
    out.lines[head + 7]!.find(s => s.text === 'show ▸')!.action!()
    out.lines.at(-1)!.find(s => s.text === '★ 1')!.action!()
    out.lines.at(-1)!.find(s => s.text.includes('Artifacts'))!.action!()
    assert.deepEqual(log, ['tab ', 'open a', 'chat a', 'pick a', 'docs true', 'tab saved', 'tab '])
    // ★ Saved open: its messages; Artifacts a click away in the row.
    t = panelLines(ctx({ saved, artifacts: arts(log), tab: 'saved' }), 34).lines.map(plain)
    assert.ok(t.some(l => /^★ Saved +✕ close$/.test(l)), t.join('\n'))
    assert.ok(t.some(l => l.includes('you Load-test the cart')))
    assert.ok(!t.some(l => l.includes('coupon-mobile')))
    // Folded: only the row; nothing made: no Artifacts tab.
    t = panelLines(ctx({ artifacts: arts(log) }), 34).lines.map(plain)
    assert.equal(t.at(-1), 'Artifacts 4')
    assert.ok(!t.some(l => l.includes('coupon-mobile')))
    t = panelLines(ctx({ artifacts: arts(log, { list: { visuals: [], links: [], docs: [], removed: 0 } }), tab: 'artifacts' }), 34).lines.map(plain)
    assert.ok(!t.some(l => l.includes('Artifacts')))
    // All removed: the tab stays (0), for "N removed · show".
    t = panelLines(ctx({ artifacts: arts(log, { list: { visuals: [], links: [], docs: [], removed: 2 } }), tab: 'artifacts' }), 34).lines.map(plain)
    assert.equal(t.at(-1), ' Artifacts 0')
    assert.ok(t.some(l => l.includes('2 removed · show')))
  })

  test('picked (a click on its mark gives the keys): whole, what it is, its actions; just removed: undo in its place; removed ones counted under it', () => {
    const log: string[] = []
    let out = panelLines(ctx({ tab: 'artifacts', artifacts: arts(log, { isFocused: true, picked: 'd', isDocs: true, list: { ...list, removed: 2 } }) }), 34)
    let t = out.lines.map(plain)
    const i = t.findIndex(l => l.includes('Coupon rules page'))
    assert.match(t[i]!, /^ ▸◈ Coupon rules page +15:24 ↩$/)
    assert.match(t[i + 1]!, /^ {4}claude\.ai\/code\/artifact\/7c1e5…$/)
    assert.match(t[i + 2]!, /^ {4}↗ open {3}↩ in chat {3}✕ remove$/)
    // Its lines share its key.
    assert.deepEqual([i, i + 1, i + 2].map(n => rowKeyOf(out.lines[n]!)), ['artifacts:d', 'artifacts:d', 'artifacts:d'])
    out.lines[i + 2]!.find(s => s.text === '↗ open')!.action!()
    out.lines[i + 2]!.find(s => s.text === '✕ remove')!.action!()
    assert.deepEqual(log, ['open d', 'remove d'])
    assert.ok(t.some(l => /┄ New documents +1 hide ▴/.test(l)))
    assert.ok(t.some(l => /created by Claude · no code/.test(l)))
    const foot = out.lines.findIndex(l => plain(l).includes('2 removed · show'))
    out.lines[foot]!.find(s => s.text === 'show')!.action!()
    assert.equal(log.at(-1), 'restore')
    // The pointer on another row changes nothing (no grow, no pick): only a click does; one just removed says so.
    t = panelLines(ctx({ tab: 'artifacts', hover: 'artifacts:a', artifacts: arts(log, { isFocused: true, picked: 'd', justRemoved: 'b' }) }), 34).lines.map(plain)
    assert.ok(t.some(l => /^ {2}▢ coupon-mobile\.png/.test(l)))
    assert.ok(t.some(l => /^ ▸◈ Coupon rules page/.test(l)))
    assert.ok(t.some(l => /^ {4}p95 latency, before… removed · undo$/.test(l) || /p95 latency.* removed · undo$/.test(l)), t.join('\n'))
    assert.ok(t.some(l => /^Artifacts +✕ close$/.test(l)))
  })

  test('narrow: short group names, ↩ only, the picked row whole with short actions; the PRs section marks Claude\'s', () => {
    const log: string[] = []
    const t = panelLines(ctx({ tab: 'artifacts', artifacts: arts(log, { isFocused: true, picked: 'b' }) }), 26).lines.map(plain)
    assert.ok(t.some(l => /^ {2}Images, diagrams +3$/.test(l)))
    assert.ok(t.some(l => /^ {2}▢ coupon-mobile\.png +↩$/.test(l)))
    const i = t.findIndex(l => l.includes('▸▥'))
    assert.match(t[i]!, /^ ▸▥ p95 latency, before +↩$/)
    assert.match(t[i + 1]!, /^ {4}and after the cache$/)
    assert.match(t[i + 3]!, /^ {4}↗ open ↩ chat ✕ remove$/)
    // PRs: Claude's with ✻ under it.
    const r: Reviewing = { url: 'u164', repo: 'acme/shop', number: 164, title: 'Reject expired coupon codes', state: 'OPEN', checks: 'running', comments: 0, seen: 0, openedAt: at, checkedAt: at }
    const reviews = { list: [r], here: new Set(['acme/shop']), open: (u: string) => log.push(`pr ${u}`), done: noop, byClaude: new Map([['u164', at]]) }
    let p = panelLines(ctx({ reviews, tab: 'prs' }), 34)
    let lines = p.lines.map(plain)
    const h = lines.findIndex(l => l.startsWith('PRs'))
    assert.match(lines[h + 1]!, /#164 Reject expired coupon/)
    assert.match(lines[h + 2]!, /^ {4}✻ opened by Claude · 15:24$/)
    assert.equal(rowKeyOf(p.lines[h + 2]!), 'reviews:0')
    p.lines[h + 2]!.find(s => s.text.includes('opened by Claude'))!.action!()
    assert.equal(log.at(-1), 'pr u164')
    lines = panelLines(ctx({ reviews, tab: 'prs' }), 26).lines.map(plain)
    assert.ok(lines.some(l => /^ {4}✻ by Claude$/.test(l)), lines.join('\n'))
  })
})
