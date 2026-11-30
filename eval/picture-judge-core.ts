// The deterministic half of the picture judge (eval/picture-judge.ts): which pictures the coverage eval's
// runs drew, how each was made, which pairs the judge compares, the prompts, and the summary. No
// processes and no model calls here, so tests/unit/picture-judge.test.ts tests all of it.
//
// It asks what the coverage eval's text judge can't: how good a picture looks. The text judge reads a
// Mermaid block as source and an image as a caption; this judge looks at the PNG the user would see
// (Mermaid drawn by the app's own mmdc look, an image as Claude wrote it), and never learns the arm.

import { answerTo, usesDiagramSkill, visualsOf, visible } from './coverage-core.ts'
import type { CovRun, CovScenario } from './coverage-core.ts'

/** How a picture was made: a Mermaid block, an image the diagram-design skill exported, or another image (matplotlib, …). */
export type Maker = 'mermaid' | 'skill' | 'image'
export type Picture = {
  /** `<scenario>-<arm>-r<rep>-<message>-<n>`: unique, and never shown to the judge. */
  id: string; scenario: string; arm: string; rep: number; msg: string; maker: Maker
  /** The Mermaid source, or the image's path as Claude wrote it. */
  src: string
  /** Where the saved image is, relative to its results folder (images/<run>/<file>); Mermaid has none until drawn. */
  file?: string
}

/** The file coverage.ts saved an image as, in images/<scenario>-<arm>-r<rep>/. */
export const savedName = (p: string) => p.replace(/[^\w.-]+/g, '_').slice(-80)

/**
 * The diagram-design skill made an image when it was used in the same answer (loaded, or its scripts run). The
 * export call itself can't be matched to the file: a run keeps only the first 400 characters of a tool's input.
 */
export function madeBySkill(run: CovRun, from: number, to: number): boolean {
  return run.tools.some(x => x.t >= from && x.t < to && usesDiagramSkill(x))
}

/** Every picture in the answers to `want` messages (or all messages, with `all`), in order. */
export function picturesOf(sc: CovScenario, run: CovRun, all = false): Picture[] {
  const out: Picture[] = []
  for (const m of sc.messages) {
    if (!m.image || (!all && m.image !== 'want')) continue
    const i = run.sent.findIndex(s => s.id === m.id)
    if (i < 0) continue
    const from = run.sent[i]!.t
    const to = run.sent[i + 1]?.t ?? Infinity
    const v = visualsOf(answerTo(run, m.id))
    const id = (n: number) => `${sc.id}-${run.arm}-r${run.rep}-${m.id}-${n}`
    for (const src of v.mermaid) out.push({ id: id(out.length + 1), scenario: sc.id, arm: run.arm, rep: run.rep, msg: m.id, maker: 'mermaid', src })
    for (const img of v.images) {
      const info = run.images[img.src]
      if (!info?.exists) continue
      out.push({ id: id(out.length + 1), scenario: sc.id, arm: run.arm, rep: run.rep, msg: m.id, maker: madeBySkill(run, from, to) ? 'skill' : 'image', src: img.src, file: `images/${sc.id}-${run.arm}-r${run.rep}/${savedName(info.path)}` })
    }
  }
  return out
}

/** A seeded shuffle (the same LCG as coverage.ts), so pairs and their order can be made again. */
export function shuffled<T>(xs: T[], seed: number): T[] {
  let s = seed >>> 0
  const rand = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32)
  return xs.map(x => ({ x, k: rand() })).sort((a, b) => a.k - b.k).map(p => p.x)
}

export type Pair = { a: Picture; b: Picture; scenario: string; msg: string }

/**
 * Pairs for a blind comparison: each picture of `arm` against one of `base`'s for the same scenario and
 * message, matched by repeat where both have one, the two sides in a seeded order.
 */
export function pairsOf(pics: Picture[], arm: string, base: string, seed: number, maker?: Maker): Pair[] {
  const out: Pair[] = []
  const keys = [...new Set(pics.filter(p => p.arm === arm && (!maker || p.maker === maker)).map(p => `${p.scenario}\0${p.msg}`))]
  for (const key of keys) {
    const [scenario, msg] = key.split('\0') as [string, string]
    const mine = pics.filter(p => p.arm === arm && p.scenario === scenario && p.msg === msg && (!maker || p.maker === maker))
    // One picture per run on each side: the first.
    const firsts = (xs: Picture[]) => {
      const by = new Map<number, Picture>()
      for (const p of xs) if (!by.has(p.rep)) by.set(p.rep, p)
      return [...by.values()].sort((x, y) => x.rep - y.rep)
    }
    const a = firsts(mine)
    const theirs = firsts(pics.filter(p => p.arm === base && p.scenario === scenario && p.msg === msg))
    if (!theirs.length) continue
    a.forEach((p, i) => {
      const q = theirs.find(t => t.rep === p.rep) ?? theirs[i % theirs.length]!
      const flip = shuffled([0, 1], seed + p.rep * 31 + out.length)[0] === 1
      out.push({ a: flip ? q : p, b: flip ? p : q, scenario, msg })
    })
  }
  return out
}

// ---- Prompts ----------------------------------------------------------------------------------

export const RATE_SYSTEM = [
  'You review a picture a coding assistant showed in a terminal chat app, inline in its reply, about 100 columns wide;',
  'a click opens it full size. Judge only what you see. Reply with JSON only, no prose, no code fence:',
  '{"readability":1-5,"layout":1-5,"contrast":1-5,"accuracy":1-5,"overall":1-5,"note":"<=20 words"}.',
  'readability: every label legible at chat width, nothing clipped or overlapping. layout: a clear structure that',
  'shows how the parts relate, no tangled or crossing lines, no wasted space. contrast: text and lines stand out',
  'from the background. accuracy: it shows what the facts below say, and nothing false. overall: how much it helps',
  'this user understand. 5 excellent, 3 acceptable, 1 poor.',
].join(' ')

export const PAIR_SYSTEM = [
  'You compare two pictures a coding assistant could show in a terminal chat app, inline in its reply (about 100',
  'columns wide; a click opens it full size), for the same question. Judge only what you see; how a picture was made',
  'does not matter. Reply with JSON only, no prose, no code fence:',
  '{"readability":"1"|"2"|"same","layout":"1"|"2"|"same","contrast":"1"|"2"|"same","overall":"1"|"2"|"same","note":"<=25 words"}:',
  'for each, which picture is better (1 or 2), or "same" when neither is clearly better.',
].join(' ')

export const ANSWER_SYSTEM = [
  'You compare two answers a coding assistant gave in a terminal chat app that shows pictures inline, to the same',
  'question. Each is shown as the user sees it: its text, and any picture in it. Judge which serves this user better:',
  'right, clear, quick to take in, nothing missing or padded. Neither format is preferred in itself. Reply with JSON only,',
  'no prose, no code fence: {"better":"1"|"2"|"same","fine1":true|false,"fine2":true|false,"note":"<=25 words"}.',
  'fine1/fine2: whether that answer alone would fully satisfy a reasonable user.',
].join(' ')

/** What the user asked, and what a good answer holds: the scenario's own words. */
export function askOf(sc: CovScenario, msg: string): string {
  const m = sc.messages.find(x => x.id === msg)
  return `The user asked: ${m?.text ?? ''}\nWhat a good answer gets right: ${m?.good ?? ''}`
}

/** A message's content: text and images in order. `img` turns a picture into its image block (or text, when it couldn't be drawn). */
export type Block = { type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: 'image/png'; data: string } }

/** An answer as the user sees it: its text with each picture in its place (Mermaid drawn), marks and tag left out. */
export function answerBlocks(text: string, img: (kind: 'mermaid' | 'image', src: string) => Block): Block[] {
  const t = visible(text).replace(/\s*\((T\d+(\.\d+)?(,\s*)?)+\)/g, '')
  const re = /^[ \t]*```+[ \t]*mermaid[^\n]*\n([\s\S]*?)^[ \t]*```+[ \t]*$|!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/gim
  const out: Block[] = []
  let at = 0
  for (const m of t.matchAll(re)) {
    const before = t.slice(at, m.index).trim()
    if (before) out.push({ type: 'text', text: before })
    out.push(m[1] !== undefined ? img('mermaid', m[1].trim()) : img('image', m[3]!))
    at = m.index! + m[0].length
  }
  const rest = t.slice(at).trim()
  if (rest) out.push({ type: 'text', text: rest })
  return out
}

// ---- Verdicts and the summary -------------------------------------------------------------------

export type Rating = { readability: number; layout: number; contrast: number; accuracy: number; overall: number; note?: string }
export type PairVerdict = { readability: string; layout: string; contrast: string; overall: string; note?: string }
export type AnswerVerdict = { better: string; fine1: boolean; fine2: boolean; note?: string }

/** The judge's JSON, from its reply (a code fence around it tolerated); undefined when it isn't JSON. */
export function parseJson<T>(text: string): T | undefined {
  const m = text.match(/\{[\s\S]*\}/)
  try {
    return m ? (JSON.parse(m[0]) as T) : undefined
  } catch {
    return undefined
  }
}

/** A pair verdict for side `p` (the picture the summary is about): +1 better, −1 worse, 0 the same. */
export function sideScore(v: string | undefined, pIsFirst: boolean): number {
  if (v === 'same' || !v) return 0
  return (v === '1') === pIsFirst ? 1 : -1
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '-')
const pct = (x: number) => (Number.isFinite(x) ? `${Math.round(100 * x)}%` : '-')

/** Ratings by group (arm and maker, per scenario): the mean of each score. */
export function ratingTable(rows: { pic: Picture; rating?: Rating }[]): string {
  const L = ['| scenario | arm | made with | pictures | readability | layout | contrast | accuracy | overall |', '|---|---|---|---|---|---|---|---|---|']
  const groups = new Map<string, Rating[]>()
  for (const r of rows) {
    if (!r.rating) continue
    const k = `${r.pic.scenario}\0${r.pic.arm}\0${r.pic.maker}`
    groups.set(k, [...(groups.get(k) ?? []), r.rating])
  }
  for (const [k, rs] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const [sc, arm, maker] = k.split('\0')
    L.push(`| ${sc} | ${arm} | ${maker} | ${rs.length} | ${(['readability', 'layout', 'contrast', 'accuracy', 'overall'] as const).map(x => f1(mean(rs.map(r => r[x])))).join(' | ')} |`)
  }
  return L.join('\n')
}

/** Pair verdicts as wins, ties and losses of `arm`'s pictures, per criterion. */
export function pairTable(rows: { pair: Pair; verdict?: PairVerdict }[], arm: string): string {
  const L = [`| scenario | pairs | criterion | ${arm} better | same | ${arm} worse |`, '|---|---|---|---|---|---|']
  for (const sc of [...new Set(rows.map(r => r.pair.scenario))].sort()) {
    const rs = rows.filter(r => r.pair.scenario === sc && r.verdict)
    for (const c of ['overall', 'readability', 'layout', 'contrast'] as const) {
      const s = rs.map(r => sideScore(r.verdict![c], r.pair.a.arm === arm))
      L.push(`| ${sc} | ${rs.length} | ${c} | ${s.filter(x => x > 0).length} | ${s.filter(x => x === 0).length} | ${s.filter(x => x < 0).length} |`)
    }
  }
  return L.join('\n')
}

export { pct }
