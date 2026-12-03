// What Claude made in this session, for the panel's Artifacts tab (in its tab row): the images,
// diagrams and charts in its replies, its tools' screenshots, the pages and links it gave as a result,
// and the documents it created, each kind in its own sub-tab. Worked out from the chat itself, so
// nothing is kept but what you removed from the list and the sub-tab you chose (Kept.artifacts): a
// resume lists the same things.
//
// A link counts only when it stands as the result: alone on its line (a list item, a markdown link),
// after a short lead that ends in a colon ("Here's the page:", "Report:"), a claude.ai artifact, or a
// URL a publishing or uploading tool printed in that turn. One inside a sentence is a reference, and a
// GitHub PR, commit or branch link is code (a PR Claude opened is in the panel's PRs: claude-prs.ts).

import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { localPath } from './inline-images.ts'
import type { Part } from './inbox.ts'
import type { Step, Turn } from './session.ts'

export type ArtKind = 'diagram' | 'chart' | 'image' | 'shot' | 'page' | 'link' | 'doc'

export type Artifact = {
  /** The same live and on resume: what a removal is kept by. */
  id: string
  /** Its place in the chat: of two made at the same time, the later in the reply is the newer. */
  seq?: number
  kind: ArtKind
  title: string
  /** When Claude made it: its reply's time, or its step's. */
  at: number
  /** The turn it is in, and the reply part (↩ in chat goes there). */
  turn: string
  part?: string
  /** What opening it opens: a file, a page, a Mermaid block's code (its drawing). */
  path?: string
  url?: string
  code?: string
  /** The line under it once picked: what it is, where it is. */
  detail: string
}

export type Artifacts = { visuals: Artifact[]; links: Artifact[]; docs: Artifact[] }

// ---- Links -----------------------------------------------------------------------------------------

const URL_RE = /https?:\/\/[^\s<>()[\]"'`]+/g
const MD_LINK = /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g

/** A URL as written, without the punctuation that ends its sentence. */
const trimUrl = (u: string) => u.replace(/[.,;:!?*_]+$/, '')

/** claude.ai's published pages: an artifact, always a result. */
export const isClaudePage = (url: string) => /^https?:\/\/(?:www\.)?claude\.ai\/(?:code\/)?(?:artifact|public\/artifacts)s?\//i.test(url)

/** A GitHub PR, commit, branch or compare link: code, not a page (a PR goes to the panel's PRs). */
export const isGithubCode = (url: string) => /^https?:\/\/(?:www\.)?github\.com\/[^/]+\/[^/]+\/(?:pull|pulls|commit|commits|tree|compare|branches)(?:\/|$|#|\?)/i.test(url)

/** A GitHub PR's link, its repository and number. */
export function prOf(url: string): { url: string; repo: string; number: number } | undefined {
  const m = url.match(/^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/i)
  return m ? { url: `https://github.com/${m[1]}/${m[2]}/pull/${m[3]}`, repo: `${m[1]}/${m[2]}`, number: Number(m[3]) } : undefined
}

/** A line's text with markdown's emphasis and a list's or quote's lead taken off. */
const plainLead = (s: string) => s.replace(/^\s*(?:>\s*)*(?:[-*+•]|\d+[.)])?\s*/, '').replace(/[*_`]/g, '').trim()

/** Whether the words before a URL make it a result: none, or a short lead ending in a colon. */
function isResultLead(lead: string): boolean {
  const s = plainLead(lead)
  if (!s) return true
  if (!s.endsWith(':') || /https?:\/\/|[()]/.test(s)) return false
  return s.split(/\s+/).length <= 12
}

/** A reply's lines outside code blocks. */
function proseLines(text: string): string[] {
  const out: string[] = []
  let fence = ''
  for (const line of text.split('\n')) {
    const f = line.match(/^\s*(```|~~~)/)
    if (f) {
      fence = fence ? (line.trim().startsWith(fence) ? '' : fence) : f[1]!
      continue
    }
    if (!fence) out.push(line)
  }
  return out
}

export type ResultLink = { url: string; text?: string; lead?: string }

/** The links in a reply that stand as its result (see the top of this file), each once. */
export function resultLinks(text: string): ResultLink[] {
  const out: ResultLink[] = []
  const seen = new Set<string>()
  const add = (l: ResultLink) => {
    if (seen.has(l.url)) return
    seen.add(l.url)
    out.push(l)
  }
  for (const line of proseLines(text)) {
    // Markdown links first (their text is a title), then bare URLs outside them.
    const taken: [number, number][] = []
    for (const m of line.matchAll(MD_LINK)) {
      taken.push([m.index, m.index + m[0].length])
      const url = trimUrl(m[2]!)
      const lead = line.slice(0, m.index)
      if (isClaudePage(url) || isResultLead(lead)) add({ url, text: m[1]!.trim(), ...(plainLead(lead) ? { lead: plainLead(lead).replace(/:$/, '') } : {}) })
    }
    for (const m of line.matchAll(URL_RE)) {
      if (taken.some(([a, b]) => m.index >= a && m.index < b)) continue
      const url = trimUrl(m[0])
      const lead = line.slice(0, m.index).replace(/<$/, '')
      if (isClaudePage(url) || isResultLead(lead)) add({ url, ...(plainLead(lead) ? { lead: plainLead(lead).replace(/:$/, '') } : {}) })
    }
  }
  return out
}

/** A tool that publishes or uploads: the URLs it prints are what it made. */
export function isPublishStep(s: Step): boolean {
  if (s.isError) return false
  const name = s.tool.name
  if (/^Artifact$|publish|upload|deploy/i.test(name)) return true
  if (name !== 'Bash') return false
  const cmd = String(s.tool.input.command ?? '')
  return /\b(?:publish|upload|deploy|gist\s+create|release\s+create|surge|netlify|vercel|wrangler\s+(?:pages\s+)?deploy)\b/i.test(cmd)
}

/** The URLs in a publishing step's output. */
export const stepUrls = (s: Step): string[] => [...new Set([...(s.result ?? '').matchAll(URL_RE)].map(m => trimUrl(m[0])))]

// ---- Images and diagrams -------------------------------------------------------------------------

const IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
/** The words that make an image a chart rather than a picture or a drawn diagram. */
const CHART = /\b(?:chart|graph|plot|histogram|latency|p\d\d|percentiles?|trend|throughput|over time|before and after|bars?|pie|scatter|sparkline|heatmap|metrics?)\b/i

/** The words just before a Mermaid block: the last sentence of the prose above it, without its colon. */
function captionBefore(lines: string[]): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    const s = plainLead(lines[i]!.replace(/^#+\s*/, '').replace(IMAGE, ''))
    if (!s) continue
    if (/^(```|~~~)/.test(s)) return ''
    const last = s.split(/(?<=[.!?])\s+/).filter(Boolean).at(-1) ?? s
    return last.replace(/[:.]+$/, '').trim()
  }
  return ''
}

/** The images and Mermaid blocks in a reply's text. */
export function visualsIn(text: string): ({ kind: 'image' | 'chart'; alt: string; src: string } | { kind: 'diagram'; title: string; code: string })[] {
  const out: ({ kind: 'image' | 'chart'; alt: string; src: string } | { kind: 'diagram'; title: string; code: string })[] = []
  const lines = text.split('\n')
  let before: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const f = line.match(/^\s*(```|~~~)\s*([\w+-]*)/)
    if (f) {
      const code: string[] = []
      for (i++; i < lines.length && !lines[i]!.trim().startsWith(f[1]!); i++) code.push(lines[i]!)
      if (/^mermaid$/i.test(f[2] ?? '')) out.push({ kind: 'diagram', title: captionBefore(before), code: code.join('\n') })
      before = []
      continue
    }
    before.push(line)
    for (const m of line.matchAll(IMAGE)) {
      const alt = m[1]!.trim()
      const src = m[2]!
      out.push({ kind: CHART.test(`${alt} ${basename(src).replace(/[-_.]/g, ' ')}`) ? 'chart' : 'image', alt, src })
    }
  }
  return out
}

const KIND_WORD: Record<'image' | 'chart', string> = { image: 'image', chart: 'chart' }

// ---- Documents -------------------------------------------------------------------------------------

/** The kinds of file the Files sub-tab lists, and what each is called. */
export const DOC_TYPES: Record<string, string> = { md: 'Markdown', html: 'HTML', pdf: 'PDF', csv: 'CSV', txt: 'Text', docx: 'Word', xlsx: 'Excel', png: 'PNG', svg: 'SVG' }
/** Folders whose files are code, a build's output or a tool's own, never a document Claude made for you. */
const CODE_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'coverage', '__pycache__', 'venv', 'site-packages', 'fixtures', '__snapshots__', 'src', 'lib', 'test', 'tests', 'spec', 'app', 'pkg', 'cmd', 'internal'])

/** Whether a path is a document's (by its type) outside code's folders and hidden ones. */
export function isDocPath(path: string, cwd: string): boolean {
  const ext = extname(path).slice(1).toLowerCase()
  if (!DOC_TYPES[ext]) return false
  const rel = isAbsolute(path) ? (path.startsWith(cwd + sep) ? relative(cwd, path) : path) : path
  const dirs = dirname(rel).split(/[\\/]/).filter(d => d && d !== '.' && d !== '..')
  return !dirs.some(d => d.startsWith('.') || CODE_DIRS.has(d.toLowerCase()))
}

/** The paths a shell command names that could be files it wrote: those of a document's type. */
export function commandPaths(command: string): string[] {
  const out = new Set<string>()
  for (const m of command.matchAll(/(?:^|[\s=>'"(])((?:~\/|\.{0,2}\/)?[\w@%+~.,/-]*[\w-]\.(?:md|html|pdf|csv|txt|docx|xlsx|png|svg))(?=$|[\s'");|&])/gi)) out.add(m[1]!)
  return [...out]
}

export type DocIo = {
  /** A file's size and when it came to be (its birth time; 0 where the system doesn't keep one). */
  stat: (path: string) => { bytes: number; born: number } | undefined
  /** Whether git ignores it. */
  isIgnored: (path: string) => boolean
}

const sizeWord = (n: number) => (n < 1000 ? `${n} B` : n < 1e6 ? `${(n / 1000).toFixed(1)} KB` : `${(n / 1e6).toFixed(1)} MB`)

/** The files a step created: a Write that made a new file, or a command after which a file it names was there and new. */
export function createdBy(s: Step, cwd: string, until: number, io: DocIo): string[] {
  if (s.isError || s.result == null) return []
  const name = s.tool.name
  if (name === 'Write') {
    const p = String(s.tool.input.file_path ?? '')
    const data = s.data as { type?: string } | undefined
    const made = data?.type ? data.type === 'create' : /created successfully/i.test(s.result)
    return p && made ? [resolve(cwd, p)] : []
  }
  if (name !== 'Bash' || !s.at) return []
  const from = s.at - 2000
  const base = s.cwd ?? cwd
  return commandPaths(String(s.tool.input.command ?? '')).map(p => resolve(base, p.startsWith('~/') ? p.replace('~', homedir()) : p)).filter(p => {
    const st = io.stat(p)
    // Born while the command ran (not before: a file it wrote over was there already).
    return !!st && st.born > 0 && st.born >= from && st.born <= until
  })
}

// ---- All of it -------------------------------------------------------------------------------------

export type ArtCtx = {
  cwd: string
  /** The title of the topic a part answers. */
  topicTitle: (id: string) => string | undefined
  io: DocIo
}

/** When a turn's reply came: its end (live), when Claude last wrote in it (from the session file), its last step, or when you sent it. */
const replyAt = (t: Turn) => Math.max(t.at + (t.durationMs ?? 0), t.repliedAt ?? 0, ...t.steps.map(s => s.at ?? 0))
/** A tool as a word: playwright's screenshot is "playwright". */
const toolWord = (name: string) => (name.match(/^mcp__([^_]+(?:_[^_]+)*?)__/)?.[1] ?? name).replace(/[-_]+/g, ' ')
const shortUrl = (url: string) => url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, '')
const shown = (path: string, cwd: string) => (path.startsWith(cwd + sep) ? relative(cwd, path) : path.startsWith(homedir() + sep) ? `~/${relative(homedir(), path)}` : path)
const hashOf = (s: string) => {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

/** A reply's parts, or its whole answer as one when it has none. */
const partsOf = (t: Turn): Part[] => (t.parts?.length ? t.parts : t.answer ? [{ to: [], text: t.answer }] : [])
/**
 * What Claude wrote to you in a turn: what it wrote before its steps (a link it gave there is as much
 * its result as one in a reply), then its replies. Words before a step have no part of their own: ↩
 * goes to the turn.
 */
const wordsOf = (t: Turn): Part[] => [...t.steps.filter(s => s.said?.trim()).map(s => ({ to: [] as string[], text: s.said! })), ...partsOf(t)]

type Group = 'visuals' | 'links' | 'docs'
/** What one turn made, in order: each in its group; `first`: an earlier one of the same id wins (a file created, a page a tool printed). */
type Found = { items: { group: Group; a: Artifact; first?: boolean }[]; shown: string[] }
/** Each turn's finds, by the DocIo they were made with, while the turn stays as it was (see turnSig). */
const finds = new WeakMap<DocIo, WeakMap<Turn, { sig: string; found: Found }>>()

/** What one turn made: its replies' images, diagrams and result links, its steps' screenshots, pages and created files. */
function turnFinds(t: Turn, nextAt: number | undefined, ctx: ArtCtx): Found {
  const items: Found['items'] = []
  const shownPaths: string[] = []
  const at = replyAt(t)
  const parts = partsOf(t)
  const words = wordsOf(t)
  const topicOf = (p: Part) => p.to.map(ctx.topicTitle).find(Boolean) ?? parts.map(x => x.to.map(ctx.topicTitle).find(Boolean)).find(Boolean)
  const add = (group: Group, a: Artifact, first = false) => items.push({ group, a, ...(first ? { first } : {}) })
  // Its replies: images, diagrams, the links given as the result.
  const resultCount = words.reduce((n, p) => n + resultLinks(p.text).filter(l => !isGithubCode(l.url)).length, 0)
  for (const p of words) {
    const part = p.id ? { part: p.id } : {}
    for (const v of visualsIn(p.text)) {
      if (v.kind === 'diagram') {
        add('visuals', { id: `mmd:${hashOf(v.code)}`, kind: 'diagram', title: v.title || 'Mermaid diagram', at, turn: t.key, ...part, code: v.code, detail: 'Mermaid diagram' })
        continue
      }
      const path = localPath(v.src)
      const url = !path && /^https?:\/\//i.test(v.src) ? v.src : undefined
      if (!path && !url) continue
      if (path) shownPaths.push(path)
      add('visuals', { id: `img:${path ?? url}`, kind: v.kind, title: v.alt || basename(path ?? url!), at, turn: t.key, ...part, ...(path ? { path } : { url }), detail: `${KIND_WORD[v.kind]} · ${basename(path ?? url!)}` })
    }
    for (const l of resultLinks(p.text)) {
      if (isGithubCode(l.url)) continue
      const title = l.text || (resultCount === 1 ? topicOf(p) : undefined) || l.lead?.replace(/^(?:here(?:'s| is)(?: the)?|see|the)\s*/i, '').trim() || topicOf(p) || shortUrl(l.url)
      add('links', { id: `url:${l.url}`, kind: isClaudePage(l.url) ? 'page' : 'link', title, at, turn: t.key, ...part, url: l.url, detail: shortUrl(l.url) })
    }
  }
  const firstPart = parts.find(p => p.id)?.id
  const part = firstPart ? { part: firstPart } : {}
  const topic = parts.map(topicOf).find(Boolean)
  // Its steps: screenshots, what a publishing tool printed, the files it created.
  t.steps.forEach((s, si) => {
    const when = s.at ?? at
    ;(s.images ?? []).forEach((img, i) => {
      if (!img.file || s.tool.name === 'Read') return
      const named = [s.tool.input.filename, s.tool.input.path, s.tool.input.file_path, s.tool.input.name].find(x => typeof x === 'string' && x) as string | undefined
      add('visuals', { id: `shot:${s.tool.id}:${i}`, kind: 'shot', title: named ? basename(named) : 'screenshot', at: when, turn: t.key, ...part, path: img.file, detail: `screenshot · ${toolWord(s.tool.name)}` })
    })
    if (isPublishStep(s))
      for (const url of stepUrls(s)) {
        if (isGithubCode(url) || /github\.com\/[^/]+\/[^/]+\/?$/.test(url)) continue
        add('links', { id: `url:${url}`, kind: 'page', title: topic ?? shortUrl(url), at: when, turn: t.key, ...part, url, detail: shortUrl(url) }, true)
      }
    const until = t.steps[si + 1]?.at ?? nextAt ?? Number.MAX_SAFE_INTEGER
    for (const path of createdBy(s, ctx.cwd, until + 2000, ctx.io)) {
      if (!isDocPath(path, ctx.cwd)) continue
      const st = ctx.io.stat(path)
      if (!st || ctx.io.isIgnored(path)) continue
      add('docs', { id: `doc:${path}`, kind: 'doc', title: shown(path, ctx.cwd), at: when, turn: t.key, ...part, path, detail: `created · ${DOC_TYPES[extname(path).slice(1).toLowerCase()]} · ${sizeWord(st.bytes)}` }, true)
    }
  })
  return { items, shown: shownPaths }
}

/** What a turn's finds depend on: its steps and their results, its reply, its time, the next turn's, its topics' titles. */
function turnSig(t: Turn, nextAt: number | undefined, ctx: ArtCtx): string {
  const parts = partsOf(t)
  return [t.steps.length, t.steps.reduce((n, s) => n + (s.said?.length ?? 0), 0), t.steps.filter(s => s.result != null).length, parts.length, parts.reduce((n, p) => n + p.text.length, 0), replyAt(t), nextAt ?? '', parts.map(p => p.to.map(ctx.topicTitle).join(',')).join(';'), ctx.cwd].join('|')
}

/**
 * Everything Claude made in these turns, newest first in each group (of two at the same time, the
 * later in the reply first). An image or a page given in several replies is listed once, at its
 * newest; a created file once, at its first; a created image a reply shows is under Images only. Each
 * turn's finds are kept while it stays as it was, so a long chat is gone through once.
 */
export function artifactsOf(turns: readonly Turn[], ctx: ArtCtx): Artifacts {
  const groups: Record<Group, Map<string, Artifact>> = { visuals: new Map(), links: new Map(), docs: new Map() }
  const shownPaths = new Set<string>()
  let cache = finds.get(ctx.io)
  if (!cache) finds.set(ctx.io, (cache = new WeakMap()))
  let seq = 0
  turns.forEach((t, ti) => {
    if (t.reaction) return
    const nextAt = turns[ti + 1]?.at
    const sig = turnSig(t, nextAt, ctx)
    let hit = cache.get(t)
    if (hit?.sig !== sig) cache.set(t, (hit = { sig, found: turnFinds(t, nextAt, ctx) }))
    for (const p of hit.found.shown) shownPaths.add(p)
    for (const { group, a, first } of hit.found.items) {
      const m = groups[group]
      if (first && m.has(a.id)) continue
      m.delete(a.id)
      m.set(a.id, { ...a, seq: seq++ })
    }
  })
  const { visuals, links, docs } = groups
  // A screenshot a reply shows (by its file's name): as the reply's image.
  const shotNames = new Set([...visuals.values()].filter(v => v.kind !== 'shot' && v.path).map(v => basename(v.path!)))
  for (const [id, v] of visuals) if (v.kind === 'shot' && v.title !== 'screenshot' && shotNames.has(v.title)) visuals.delete(id)
  for (const [id, d] of docs) if (shownPaths.has(d.path!)) docs.delete(id)
  const newest = (m: Map<string, Artifact>) => [...m.values()].sort((a, b) => b.at - a.at || (b.seq ?? 0) - (a.seq ?? 0))
  return { visuals: newest(visuals), links: newest(links), docs: newest(docs) }
}

/** The real file system and git: a stat, and `git check-ignore` (each path asked once). */
export function docIo(): DocIo {
  const ignored = new Map<string, boolean>()
  return {
    stat: p => {
      try {
        const s = statSync(p)
        return s.isFile() ? { bytes: s.size, born: s.birthtimeMs || 0 } : undefined
      } catch {
        return undefined
      }
    },
    isIgnored: p => {
      let v = ignored.get(p)
      if (v == null) {
        const r = spawnSync('git', ['-C', dirname(p), 'check-ignore', '-q', p], { timeout: 5000 })
        v = r.status === 0
        ignored.set(p, v)
      }
      return v
    },
  }
}

// ---- What you removed ------------------------------------------------------------------------------

/**
 * The tab's sub-tabs, in their row's order: Artifacts (claude.ai artifacts and other published pages),
 * Images (images, charts, diagrams, screenshots), Links (the links given as a result), Files (the
 * documents Claude created).
 */
export type ArtSub = 'artifacts' | 'images' | 'links' | 'files'
export const ART_SUBS: readonly ArtSub[] = ['artifacts', 'images', 'links', 'files']
/** Which sub-tab one is in. */
export const subOf = (a: Artifact): ArtSub => (a.kind === 'page' ? 'artifacts' : a.kind === 'link' ? 'links' : a.kind === 'doc' ? 'files' : 'images')
const emptySubs = <T>(f: () => T): Record<ArtSub, T> => ({ artifacts: f(), images: f(), links: f(), files: f() })
/** Everything made, by sub-tab, each newest first. */
export function bySub(all: Artifacts): Record<ArtSub, Artifact[]> {
  const out = emptySubs<Artifact[]>(() => [])
  for (const l of [all.visuals, all.links, all.docs]) for (const a of l) out[subOf(a)].push(a)
  for (const s of ART_SUBS) out[s].sort((a, b) => b.at - a.at || (b.seq ?? 0) - (a.seq ?? 0))
  return out
}

/** What the session keeps of the tab: the items you removed (in order, the last one undone first), the sub-tab you chose, and what each sub-tab had when you last saw it (its •). */
export type ArtKept = { removed?: string[]; sub?: ArtSub; seen?: Partial<Record<ArtSub, string>> }

/** The tab as it shows: each sub-tab's items, without what you removed (but `keep`, shown as just removed), and how many it has removed. */
export type ArtList = { items: Record<ArtSub, Artifact[]>; removed: Record<ArtSub, number> }

/** The list as the tab shows it: without what you removed (but `keep`, shown as just removed). */
export function shownArtifacts(all: Artifacts, kept: ArtKept | undefined, keep?: string): ArtList {
  const gone = new Set((kept?.removed ?? []).filter(id => id !== keep))
  const subs = bySub(all)
  const items = emptySubs<Artifact[]>(() => [])
  const removed = emptySubs(() => 0)
  for (const s of ART_SUBS) {
    items[s] = subs[s].filter(x => !gone.has(x.id))
    removed[s] = subs[s].length - items[s].length
  }
  return { items, removed }
}

/** The sub-tabs the row shows: those with something, shown or removed (for its "N removed · show"). */
export const subsWith = (l: ArtList): ArtSub[] => ART_SUBS.filter(s => l.items[s].length + l.removed[s] > 0)
/** Everything the tab lists, in all its sub-tabs (the tab row's count). */
export const artTotal = (l: ArtList): number => ART_SUBS.reduce((n, s) => n + l.items[s].length, 0)

/**
 * The sub-tab shown: the one you chose while it has something, else the first that has. On opening
 * the tab (`fresh`: the sub-tabs with something new), one with something new: the one you chose if it
 * has, else the first.
 */
export function subNow(l: ArtList, chosen: ArtSub | undefined, fresh?: ReadonlySet<ArtSub>): ArtSub | undefined {
  const subs = subsWith(l)
  const isChosen = !!chosen && subs.includes(chosen)
  return (isChosen && fresh?.has(chosen) ? chosen : subs.find(s => fresh?.has(s))) ?? (isChosen ? chosen : subs[0])
}

/** Each sub-tab's content in a word (its ids), for its •: new since you last had it open. */
export function subSigs(all: Artifacts): Record<ArtSub, string> {
  const subs = bySub(all)
  const out = emptySubs(() => '')
  for (const s of ART_SUBS) out[s] = subs[s].map(a => a.id).sort().join('|')
  return out
}

/** Removes one from the tab (nothing else: the file, the page and the reply stay). */
export const removeArtifact = (kept: ArtKept | undefined, id: string): ArtKept => ({ ...kept, removed: [...(kept?.removed ?? []).filter(x => x !== id), id] })
/** Brings back the one removed last. */
export const undoRemove = (kept: ArtKept | undefined): ArtKept => ({ ...kept, removed: (kept?.removed ?? []).slice(0, -1) })
/** Brings back every one removed, or (`ids`) those of one sub-tab. */
export const restoreAll = (kept: ArtKept | undefined, ids?: ReadonlySet<string>): ArtKept => ({ ...kept, removed: ids ? (kept?.removed ?? []).filter(x => !ids.has(x)) : [] })

/** What stays where it was, said when one is removed: "the page stays online". */
export function staysNote(a: Artifact): string {
  if (a.kind === 'page' || a.kind === 'link') return `the ${a.kind === 'page' ? 'page' : 'link'} stays online`
  if (a.kind === 'diagram') return 'the diagram stays in the chat'
  if (a.kind === 'doc') return 'the file stays on disk'
  return `the ${a.kind === 'shot' ? 'screenshot' : a.kind} stays in the chat`
}
