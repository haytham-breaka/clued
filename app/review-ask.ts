// /review's asks, and what goes out from it. Nothing of a pull request goes to Claude until you ask
// about one part of it, and then only that part: each ask is built here as its parts, each a label
// you see (in the 📎 line, and in "Claude has seen") and the text Claude gets in the message's hidden
// note. A thread, a comment, a failing check's log (the test lines it names, and which files the PR
// changes), lines you picked, or, asked for by name, the whole diff and the description. When Claude
// reads more of the PR anyway (gh, git history, the PR's page), "Claude has seen" counts that too
// (prLooks). Here too what goes to GitHub, always after your y: a reply posted (gh api), a thread resolved.

import { execFile } from 'node:child_process'
import { GUIDE_AGAIN, GUIDE_NOTE } from './review-guide.ts'
import { repoOf } from './review-talk.ts'
import type { Note, Thread } from './review-talk.ts'
import type { Hunk, PatchFile, PatchLine } from './patch.ts'
import { C } from './text.ts'
import type { Span } from './text.ts'
import type { Gh, Pr, ReviewFile } from './review.ts'

// ---- An ask: its parts ------------------------------------------------------------------------

/** One part of the PR sent to Claude: what it is called (the 📎 line), a note on its size, its text. */
export type Part = { label: string; detail?: string; text: string }
/** Which PR an ask is about. */
export type PrRef = { number: number; url: string; repo: string; head: string }
/**
 * Where in the review an ask was about, to open it there again from the message sent: the overview
 * (the whole PR), a thread or comment (by its unit's key), a failing check (by its link, and its name
 * for a run again), or lines picked: their first and last, each by its numbers in the old and the new
 * file (a removed line has only the old, an added one only the new), and the PR's head commit then.
 */
export type LineAt = { old?: number; new?: number }
export type AskWhere = { kind: 'review' } | { kind: 'unit'; key: string } | { kind: 'failure'; url: string; name: string } | { kind: 'lines'; path: string; a: LineAt; b: LineAt }
/**
 * An ask from the review: its title (`? explain failure`), the words the box starts with, and the
 * parts that go with it. `fix`: Claude is to make the change in the checkout here. `where`: what it
 * is about, and `sha` the PR's head commit when it was asked.
 */
export type Ask = { title: string; prompt: string; parts: Part[]; pr: PrRef; fix?: boolean; where?: AskWhere; sha?: string; checkout?: Checkout; /** ≡ guide me: Claude sorts the files into chapters (review-guide.ts). */ guide?: boolean }
/**
 * What a message sent from the review (or about it, from the chat) carries: an ask, or none (a
 * follow-up). `inline`: a question asked under a part (review-inline.ts), its PR's key, conversation and
 * place in it, to find its answer; `followUp`: the question it follows up on there. `checkout`: how the
 * folder here stands to the PR when it was asked (checkoutOf).
 */
export type Sent = { pr: PrRef; title: string; parts: Part[]; fix?: boolean; where?: AskWhere; sha?: string; checkout?: Checkout; inline?: { pr: string; id: string; n: number }; followUp?: { q: string; label: string; topic?: string; isNote?: boolean; isGuide?: boolean }; notes?: SentNotes; guide?: boolean }
/**
 * Notes sent together (review-notes.ts): the PR's key, and each note's conversation id, its words and
 * the labels of the parts it is on (each part goes once in `parts`, however many notes are on it).
 * Note k of the message is its topic's sub-id k (T5.2), so each answer can say which note it is for.
 */
export type SentNotes = { pr: string; items: { id: string; text: string; on: string[] }[] }

export const prRef = (pr: Pr): PrRef => ({ number: pr.number, url: pr.url, repo: pr.repo, head: pr.head })

/** A diff line's place, by its numbers (see LineAt). */
export const lineAt = (l: PatchLine): LineAt => (l.kind === '-' ? { old: l.old } : l.kind === '+' ? { new: l.new } : { old: l.old, new: l.new })
/** Where a line (by its numbers) is in a file's diff now (an index into flat()); -1 when it isn't there. */
export function findLine(p: PatchFile, at: LineAt): number {
  return flat(p).findIndex(({ l }) => (l.kind === '-' ? l.old === at.old && at.new == null : l.kind === '+' ? l.new === at.new && at.old == null : l.old === at.old && l.new === at.new))
}

const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const range = (a: number, b: number) => (a === b ? `${a}` : `${a}–${b}`)

/** The lines of a file's diff, in order, each with the hunk it is in. */
export function flat(p: PatchFile): { l: PatchLine; hunk: number }[] {
  return p.hunks.flatMap((h, hunk) => h.lines.map(l => ({ l, hunk })))
}

/** Diff lines as text: the new line's number (or the old's for a removed one), the sign, the code. */
export function diffText(lines: PatchLine[]): string {
  const w = Math.max(1, ...lines.map(l => String(l.new ?? l.old ?? '').length))
  return lines.map(l => `${String((l.kind === '-' ? l.old : l.new) ?? '').padStart(w)} ${l.kind} ${l.text}`).join('\n')
}

/** The numbers lines span: on the new side, or the old when they are all removed ones. */
function span(lines: PatchLine[]): { from: number; to: number; old: boolean } {
  const news = lines.filter(l => l.kind !== '-' && l.new != null).map(l => l.new!)
  const nums = news.length ? news : lines.map(l => l.old ?? 0)
  return { from: Math.min(...nums), to: Math.max(...nums), old: !news.length }
}

/** A part of a file's diff: lines `a` to `b` (indexes into flat()), with `around` more on each side in the same hunks. */
export function diffPart(path: string, p: PatchFile, a: number, b: number, around: number, opts: { label?: string; detail?: string; about?: string } = {}): Part {
  const all = flat(p)
  const lo = Math.max(0, Math.min(a, b))
  const hi = Math.min(all.length - 1, Math.max(a, b))
  let from = lo
  let to = hi
  for (let k = 0; k < around && from > 0 && all[from - 1]!.hunk === all[lo]!.hunk; k++) from--
  for (let k = 0; k < around && to < all.length - 1 && all[to + 1]!.hunk === all[hi]!.hunk; k++) to++
  const shown = all.slice(from, to + 1).map(x => x.l)
  // Named by every line it sends (the ones around them too): what Claude has seen.
  const s = span(shown)
  const label = opts.label ?? `${path} ${s.old ? 'old ' : ''}${range(s.from, s.to)}`
  return { label, ...(opts.detail ? { detail: opts.detail } : {}), text: `The diff of ${path}, ${s.old ? 'old ' : ''}lines ${range(s.from, s.to)}${opts.about ? ` (${opts.about})` : ''}; each line its number, its sign, its code:\n${diffText(shown)}` }
}

/** Where a thread's line is in its file's diff (an index into flat()), when it is there. */
export function threadAt(th: Thread, p: PatchFile): number {
  if (th.line == null) return -1
  return flat(p).findIndex(({ l }) => (th.side === 'LEFT' ? l.kind !== '+' && l.old === th.line : l.kind !== '-' && l.new === th.line))
}

/** A comment as text: who, their state, when, then what they wrote. */
const noteText = (n: Note, author: string) => `${n.login}${n.login === author ? ' (the PR\'s author)' : ''}${n.isBot ? ' (a bot)' : ''}${n.state === 'APPROVED' ? ', approving' : n.state === 'CHANGES_REQUESTED' ? ', requesting changes' : ''}${n.at ? `, ${n.at}` : ''}:\n${n.body.trim() || '(no words)'}`

/** A thread's parts: its comments, then the diff around its line (when the diff has it). */
export function threadParts(th: Thread, p: PatchFile | undefined, author: string): Part[] {
  const where = th.line ?? th.originalLine
  const n = th.notes.length
  const state = [th.isResolved ? 'resolved' : 'open', ...(th.isOutdated ? ['outdated'] : [])].join(', ')
  const more = th.total > n ? `\n\n(${th.total - n} more comments on GitHub, not sent)` : ''
  const parts: Part[] = [{ label: `thread ${basename(th.path)}${where != null ? `:${where}` : ''}`, detail: `${n} comment${n === 1 ? '' : 's'}`, text: `A review thread on ${th.path}${where != null ? `, ${th.side === 'LEFT' ? 'old ' : ''}line ${where}` : ''} (${state}):\n\n${th.notes.map(x => noteText(x, author)).join('\n\n')}${more}` }]
  const at = p ? threadAt(th, p) : -1
  if (p && at >= 0) parts.push(diffPart(th.path, p, at, at, 6, { detail: 'diff', about: `the thread is on line ${th.line}` }))
  return parts
}

/** A comment in the PR's conversation. */
export function commentPart(n: Note, author: string): Part {
  return { label: `comment by ${n.login}`, text: `A comment in the PR's conversation, by ${noteText(n, author)}` }
}

/** The PR's conversation, every comment in it: what Claude reads to draft a comment on the PR. */
export function conversationPart(notes: Note[], author: string): Part {
  const n = notes.length
  return { label: 'conversation', detail: `${n} comment${n === 1 ? '' : 's'}`, text: n ? `The PR's conversation, oldest first:\n\n${notes.map(x => noteText(x, author)).join('\n\n')}` : 'The PR\'s conversation has no comments yet.' }
}

/** The PR's files' diffs as one unified diff. */
function diffOf(files: ReviewFile[]): string {
  return files
    .map(f => {
      const p = f.patch
      if (!p) return `--- ${f.path}\n(no diff from GitHub)`
      if (p.isBinary) return `--- ${f.path}\n(a binary file)`
      const head = p.from && p.to && p.from !== p.to ? `--- a/${p.from}\n+++ b/${p.to}` : `--- ${p.isNew ? '/dev/null' : `a/${f.path}`}\n+++ ${p.isDeleted ? '/dev/null' : `b/${f.path}`}`
      const at = (h: Hunk) => `@@ -${h.old},${h.lines.filter(l => l.kind !== '+').length} +${h.new},${h.lines.filter(l => l.kind !== '-').length} @@${h.section ? ` ${h.section}` : ''}`
      return [head, ...p.hunks.map(h => `${at(h)}\n${h.lines.map(l => `${l.kind}${l.text}`).join('\n')}`)].join('\n')
    })
    .join('\n')
}

/** The whole diff and the description: what `? review this PR` sends. */
export function wholeParts(pr: Pr, files: ReviewFile[]): Part[] {
  const diff = diffOf(files)
  const n = files.length
  return [
    { label: 'whole diff', detail: `${n} file${n === 1 ? '' : 's'}`, text: `The PR's whole diff (${n} file${n === 1 ? '' : 's'}, +${pr.additions} −${pr.deletions}):\n${diff}` },
    { label: 'description', text: `The PR's title and description, by ${pr.author}:\n${pr.title}\n\n${pr.body.trim() || '(no description)'}` },
  ]
}

// ---- A failing check: its log around the failure, and the test lines it names -------------------

/** The lines of a log around its failure (`at`): 10 before, 30 from it (40 in all). */
export function logWindow(all: string[], at: number): string[] {
  const from = Math.max(0, at - 10)
  return all.slice(from, from + 40)
}

/**
 * The first file:line a log names that is one of the PR's files (an absolute path ending in one counts),
 * else the first that looks like a source file. `path:12`, and Python's traceback `File "path", line 12`.
 */
export function fileRef(lines: string[], paths: string[]): { path: string; line: number; inPr: boolean } | undefined {
  const re = /(?:^|[\s(['"`])((?:\.{0,2}\/)?(?:[\w.@+-]+\/)*[\w.@+-]+\.[A-Za-z][\w]{0,5}):(\d+)(?::\d+)?|\bFile "([^"]+)", line (\d+)/g
  let other: { path: string; line: number; inPr: boolean } | undefined
  for (const l of lines)
    for (const m of l.matchAll(re)) {
      const raw = (m[1] ?? m[3]!).replace(/^\.\//, '')
      if (/node_modules\/|site-packages\/|^node:|^internal\/|^</.test(raw)) continue
      const line = Number(m[2] ?? m[4])
      if (!line) continue
      const hit = paths.find(p => raw === p || raw.endsWith(`/${p}`))
      if (hit) return { path: hit, line, inPr: true }
      if (!other && !raw.startsWith('/')) other = { path: raw, line, inPr: false }
    }
  return other
}

/** A file at the PR's head commit, from GitHub (gh api); undefined when it can't be had. */
export async function fileAt(gh: Gh, prUrl: string, sha: string, path: string, cwd: string): Promise<string[] | undefined> {
  const repo = repoOf(prUrl)
  if (!repo || !sha || path.startsWith('/') || path.includes('..')) return undefined
  const r = await gh(['api', ...host(repo.host), '-H', 'Accept: application/vnd.github.raw', `repos/${repo.owner}/${repo.name}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${sha}`], cwd)
  return r.ok ? r.stdout.replace(/\r/g, '').replace(/\n$/, '').split('\n') : undefined
}

/** A file's lines `from` to `to` from its diff, when the diff has every one of them on the new side. */
export function fromDiff(p: PatchFile | undefined, from: number, to: number): string[] | undefined {
  if (!p) return undefined
  const byNo = new Map(flat(p).filter(({ l }) => l.kind !== '-' && l.new != null).map(({ l }) => [l.new!, l.text]))
  const out: string[] = []
  for (let n = from; n <= to; n++) {
    if (!byNo.has(n)) return undefined
    out.push(byNo.get(n)!)
  }
  return out
}

/**
 * Which files the PR changes, each with its lines added and removed, no code: what a failing check is
 * likely about, so Claude needn't look it up (git show --stat). Its diff is a part of its own.
 */
export function filesPart(files: ReviewFile[]): Part {
  const n = files.length
  return { label: 'files changed', detail: `${n} file${n === 1 ? '' : 's'}`, text: `The files the PR changes, each with its lines added and removed (no diff of them was sent):\n${files.map(f => `${f.path} +${f.additions} −${f.deletions}`).join('\n') || '(none)'}` }
}

/**
 * What `? explain failure` sends: the log's lines around the failure; when the log names a file:line
 * that is in the PR (from its diff) or can be had at its head commit (gh api), that file's lines around
 * it: 12 before to 6 after; and which files the PR changes (filesPart).
 */
export async function failureParts(check: { name: string }, log: { all: string[]; at: number }, pr: Pr, files: ReviewFile[], gh: Gh, cwd: string): Promise<Part[]> {
  const parts = await logParts(check, log, pr, files, gh, cwd)
  return files.length ? [...parts, filesPart(files)] : parts
}

/** The log around the failure, and the lines of the file it names. */
async function logParts(check: { name: string }, log: { all: string[]; at: number }, pr: Pr, files: ReviewFile[], gh: Gh, cwd: string): Promise<Part[]> {
  const win = logWindow(log.all, log.at)
  const parts: Part[] = [{ label: `${check.name} log`, detail: `${win.length} line${win.length === 1 ? '' : 's'}`, text: `The log of the failing check "${check.name}", ${win.length} lines around where it failed:\n${win.join('\n')}` }]
  const ref = fileRef(win, files.map(f => f.path))
  if (!ref) return parts
  const from = Math.max(1, ref.line - 12)
  const to = ref.line + 6
  const patch = files.find(f => f.path === ref.path)?.patch
  // A new file is all in the diff: its end is the diff's last line.
  const end = patch?.isNew ? Math.max(0, ...flat(patch).map(x => x.l.new ?? 0)) : to
  let lines = ref.line <= end ? fromDiff(patch, from, Math.min(to, end)) : undefined
  if (!lines) {
    const whole = await fileAt(gh, pr.url, pr.headSha, ref.path, cwd)
    if (!whole || ref.line > whole.length) return parts
    lines = whole.slice(from - 1, Math.min(to, whole.length))
  }
  const first = from
  const last = first + lines.length - 1
  const w = String(last).length
  parts.push({ label: `${ref.path} ${range(first, last)}`, text: `${ref.path}, lines ${range(first, last)} at the PR's head (the log points at line ${ref.line}):\n${lines.map((l, i) => `${String(first + i).padStart(w)}  ${l}`).join('\n')}` })
  return parts
}

// ---- What Claude reads with a message from the review ---------------------------------------------

/**
 * How the folder here stands to the PR: its branch checked out at the PR's head commit with no change to
 * a tracked file (`head`: its files are the PR's), its branch at another commit or changed (`branch`), or
 * not its branch (`other`). From git, in that folder, as ✎ fix it checks the branch (onPrBranch).
 */
export type Checkout = 'head' | 'branch' | 'other'
export async function checkoutOf(git: Git, cwd: string, pr: PrRef, sha: string | undefined): Promise<Checkout> {
  if (!(await onPrBranch(git, cwd, pr))) return 'other'
  const [head, changed] = await Promise.all([git(['rev-parse', 'HEAD'], cwd), git(['status', '--porcelain', '--untracked-files=no'], cwd)])
  return sha && head?.trim() === sha && changed === '' ? 'head' : 'branch'
}

/** What the note says of the folder here (checkoutOf), so Claude needn't check it with git. */
function checkoutNote(s: Sent): string {
  const branch = s.pr.head ? ` ${s.pr.head}` : ''
  if (s.checkout === 'head') return `The folder here has the PR's branch${branch} checked out at the PR's head commit, with no local changes: its files are the PR's at its head, and you may read them.`
  if (s.checkout === 'branch') return `The folder here has the PR's branch${branch} checked out, but not as the PR's head is (another commit, or local changes): its files may differ from the PR's.`
  if (s.checkout === 'other') return 'The folder here is not on the PR\'s branch: its files are not the PR\'s.'
  return ''
}

/**
 * The hidden note of a message sent from the review: the parts it attaches (and that nothing else of
 * the PR goes), or, for a message written after one, what Claude has seen of the PR so far. It says
 * which local looks count as fetching more (git history and commits, not the files in the folder), so
 * Claude asks for a part instead.
 */
export function askNote(s: Sent, seen: string[], topic = 'T0'): string {
  const pr = `PR #${s.pr.number}${s.pr.repo ? ` in ${s.pr.repo}` : ''}`
  const stay = 'Don\'t fetch or look up more of the PR yourself: no gh, no web, and no git that reads commits or history, not even in this folder (git log, git show, git blame, or git diff against another commit or branch). Reading and running the files in this folder is fine. If you need another part (a file\'s diff, the description, a thread), say which, and the user can send it from the review.'
  const hasSeen = `Of the PR you have seen only this: ${seen.length ? seen.join(' · ') : 'nothing yet'}.`
  const here = checkoutNote(s)
  const tail = here ? `${here} ${stay}` : stay
  if (!s.parts.length && s.followUp) {
    const f = s.followUp
    return `The user follows up, from clued's review of ${pr}, on their ${f.isNote ? 'note' : 'question'}${f.topic ? ` ${f.topic}` : ''} "${f.q.replace(/\s+/g, ' ').slice(0, 120)}" about ${f.label}: answer in that context.${f.isGuide ? ` ${GUIDE_AGAIN}` : ''} ${hasSeen} ${tail}`
  }
  if (s.notes) return notesNote(s, s.notes, pr, topic, tail)
  if (!s.parts.length) return `The user writes this from clued's review of ${pr}, as part of it. ${hasSeen} ${tail}`
  const head = `The user asked this from clued's review of ${pr}. The app attached only these parts of the PR; nothing else from it was sent:`
  const body = partBlocks(s.parts)
  const fix = s.fix
    ? `\nMake the change this thread asks for in the working tree here, where the PR's branch ${s.pr.head} is checked out: read and edit the files it needs. Don't commit, push, or post anything on GitHub.`
    : s.guide
    ? `\n${GUIDE_NOTE}`
    : ''
  return `${head}\n${body}${fix}\n${tail}`
}

/** The pr-part blocks of a message's note: each part's name, then its text. */
const partBlocks = (parts: Part[]) => parts.map(p => `<pr-part name="${p.label.replace(/"/g, "'")}">\n${p.text}\n</pr-part>`).join('\n')

/**
 * The note of notes sent together: the parts they are on (each once), then each note numbered with its
 * topic's sub-id and the parts it is on, then what to do: on the PR's branch, act on them in the working
 * tree (as ✎ fix it does: no commit, push or post); off it, edit nothing and answer. Each answer in a part
 * of its own, marked with its note's id, so the app can show it under that note.
 */
function notesNote(s: Sent, notes: SentNotes, pr: string, topic: string, tail: string): string {
  const k = notes.items.length
  const head = `The user sends ${k === 1 ? 'a review note' : `${k} review notes`} together, from clued's review of ${pr}. The app attached only the parts of the PR ${k === 1 ? 'it is' : 'they are'} on; nothing else from it was sent:`
  const list = notes.items.map((x, i) => `${topic}.${i + 1}, on ${x.on.join(' and ') || 'the PR'}: ${x.text.trim().replace(/\n/g, '\n  ')}`).join('\n')
  const act = s.fix
    ? `Act on ${k === 1 ? 'it' : 'them'} in the working tree here, where the PR's branch ${s.pr.head} is checked out: make the changes ${k === 1 ? 'it asks' : 'they ask'} for (read and edit the files needed), and answer ${k === 1 ? 'it if it is a question' : 'the ones that are questions'}. Don't commit, push, or post anything on GitHub.`
    : `Don't edit files here (the PR's branch isn't checked out): answer ${k === 1 ? 'it' : 'each note'}, and for a change ${k === 1 ? 'it asks' : 'one asks'} for, show what to change.`
  const each = `Answer each note in a part of its own, starting with <<reply ${topic}.1>>${k > 1 ? `, <<reply ${topic}.2>> and so on` : ''}.`
  return `${head}\n${partBlocks(s.parts)}\nThe notes, each with the parts it is on:\n${list}\n${act} ${each}\n${tail}`
}

// ---- What Claude looked at itself: counted in "Claude has seen" ----------------------------------

/** gh at all. */
const GH = /(^|[\s;&|(`"'])gh\s/
/** git that reads history, other commits or branches, or a remote. Plain `git diff`/`git status` (the working tree) don't count. */
const GIT_MORE = /\bgit\b(\s+-C\s+\S+)?\s+(log|show|fetch|pull|blame|checkout|switch|remote|reflog|cat-file|ls-remote|rev-list|merge-base|whatchanged|cherry)\b|\bgit\b(\s+-C\s+\S+)?\s+diff\b[^|;&]*(\.\.|\bmain\b|\borigin\b|HEAD[~^]|--cached\s+\w)/
/** Whether a shell command fetches more of a PR than the app sent: gh, or git beyond the working tree. */
export const fetchesPrCommand = (cmd: string): boolean => GH.test(cmd) || GIT_MORE.test(cmd)

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/**
 * What a tool call of Claude's, in answer to a message from the review of the PR at `prUrl`, looked at
 * of it beyond what the app sent: each as a "Claude has seen" entry (`ran git show --stat HEAD`,
 * `fetched <link>`); none for anything else (the folder's files, the tests). The eval's check of the
 * same thing (eval/coverage-core.ts fetchesPr) uses fetchesPrCommand.
 */
export function prLooks(name: string, input: Record<string, unknown>, prUrl: string): string[] {
  if (name === 'Bash') {
    const cmd = String(input.command ?? '')
    if (!fetchesPrCommand(cmd)) return []
    const each = cmd.split(/\s*(?:&&|\|\||;|\||\n)\s*/).map(x => x.trim()).filter(x => fetchesPrCommand(` ${x}`))
    return (each.length ? each : [cmd.trim()]).map(x => `ran ${cut(x.replace(/\s+/g, ' '), 60)}`)
  }
  const repo = repoOf(prUrl)
  const ours = (text: string) => !!repo && text.toLowerCase().includes(`${repo.owner}/${repo.name}`.toLowerCase())
  if (name === 'WebFetch') {
    const url = String(input.url ?? '')
    return ours(url) ? [`fetched ${cut(url, 80)}`] : []
  }
  // A GitHub tool of an MCP server, on the PR's repository.
  if (/^mcp__.*github/i.test(name)) {
    const args = JSON.stringify(input)
    const named = repo && new RegExp(`"${repo.owner}"`, 'i').test(args) && new RegExp(`"${repo.name}"`, 'i').test(args)
    return named || ours(args) ? [`used ${cut(name.replace(/^mcp__/, ''), 60)}`] : []
  }
  return []
}

/** "Claude has seen": the labels, each once, in the order they went. */
export function addSeen(seen: string[], labels: string[]): string[] {
  for (const l of labels) if (!seen.includes(l)) seen.push(l)
  return seen
}

/** What a message attaches, as the 📎 line says it: each part's name, its size dim after it. */
export function attachSpans(parts: { label: string; detail?: string }[]): Span[] {
  return parts.flatMap((p, i) => [...(i ? [{ text: ' · ', style: { fg: C.faint } }] : []), { text: p.label, style: { fg: C.white } }, ...(p.detail ? [{ text: `, ${p.detail}`, style: { fg: C.gray } }] : [])])
}

/** A message sent from the review, kept with the session: its title, the PR, and what it attached. */
export type AskMark = { at: number; pr: number; url: string; title: string; attached: { label: string; detail?: string }[]; /** What it was about, to open the review there again (older marks have none: the overview). */ where?: AskWhere; sha?: string; /** Notes sent together: each one's words, in their order (a reply to T5.2 quotes the second). */ notes?: string[] }

export const markOf = (s: Sent, at: number): AskMark => ({
  at,
  pr: s.pr.number,
  url: s.pr.url,
  title: s.title,
  attached: s.parts.map(p => ({ label: p.label, ...(p.detail ? { detail: p.detail } : {}) })),
  ...(s.where ? { where: s.where } : {}),
  ...(s.sha ? { sha: s.sha } : {}),
  ...(s.notes ? { notes: s.notes.items.map(x => x.text) } : {}),
})

/** The mark of a message (by its key and time: two messages can have the same words), if it was sent from the review. */
export function markFor(marks: Record<string, AskMark[]> | undefined, key: string, at: number): AskMark | undefined {
  const list = marks?.[key]
  if (!list?.length) return undefined
  let best: AskMark | undefined
  for (const m of list) if (Math.abs(m.at - at) < 10 * 60_000 && (!best || Math.abs(m.at - at) < Math.abs(best.at - at))) best = m
  return best
}

// ---- ✎ fix it: only on the PR's own branch --------------------------------------------------------

/** Runs git in `cwd`: its output, or undefined when it fails. Never asks anything (no prompt, no askpass). */
export type Git = (args: string[], cwd: string) => Promise<string | undefined>
export const gitRunner: Git = (args, cwd) =>
  new Promise(done => execFile('git', args, { cwd, timeout: 10_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '' } }, (err, out) => done(err ? undefined : String(out))))

/** Whether `cwd` is the PR's repository with its head branch checked out (by name, and a remote of that repository). */
export async function onPrBranch(git: Git, cwd: string, pr: PrRef): Promise<boolean> {
  const [branch, remotes] = await Promise.all([git(['symbolic-ref', '--short', 'HEAD'], cwd), git(['remote', '-v'], cwd)])
  if (branch?.trim() !== pr.head || !remotes) return false
  const repo = pr.repo.toLowerCase()
  return remotes.toLowerCase().split('\n').some(l => new RegExp(`[/:]${repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.git)?(\\s|$)`).test(l))
}

// ---- To GitHub: after your y only --------------------------------------------------------------------

const host = (h: string) => (h !== 'github.com' ? ['--hostname', h] : [])
const why = (r: { stderr: string; missing?: boolean }, what: string) => (r.missing ? 'gh isn\'t installed.' : r.stderr.trim().split('\n').find(l => l.trim())?.replace(/^gh: /, '').slice(0, 300) || `${what} failed`)

/** Who gh is signed in as on the PR's host. */
export async function whoAmI(gh: Gh, prUrl: string, cwd: string): Promise<{ login: string } | { error: string }> {
  const repo = repoOf(prUrl)
  if (!repo) return { error: 'The PR has no link to ask GitHub about.' }
  const r = await gh(['api', ...host(repo.host), 'user'], cwd)
  if (!r.ok) return { error: why(r, 'gh api user') }
  try {
    const login = JSON.parse(r.stdout)?.login
    if (typeof login === 'string' && login) return { login }
  } catch {}
  return { error: 'gh api user gave no login.' }
}

const REPLY = 'mutation($thread: ID!, $body: String!) { addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $thread, body: $body}) { comment { url } } }'
const RESOLVE = 'mutation($thread: ID!) { resolveReviewThread(input: {threadId: $thread}) { thread { isResolved } } }'

/** A GraphQL answer's own error (gh exits 0 on some). */
function graphqlError(stdout: string): string | undefined {
  try {
    const j = JSON.parse(stdout)
    const e = Array.isArray(j?.errors) ? j.errors[0]?.message : undefined
    return typeof e === 'string' ? e : undefined
  } catch {
    return undefined
  }
}

/** Posts a reply: to a review thread (GraphQL), or as a comment in the PR's conversation (REST). */
export async function postReply(gh: Gh, pr: { url: string; number: number }, to: { thread: string } | { conversation: true }, body: string, cwd: string): Promise<{ ok: true } | { error: string }> {
  const repo = repoOf(pr.url)
  if (!repo) return { error: 'The PR has no link to post to.' }
  const r = 'thread' in to
    ? await gh(['api', 'graphql', ...host(repo.host), '-f', `query=${REPLY}`, '-f', `thread=${to.thread}`, '-f', `body=${body}`], cwd)
    : await gh(['api', ...host(repo.host), '-X', 'POST', `repos/${repo.owner}/${repo.name}/issues/${pr.number}/comments`, '-f', `body=${body}`], cwd)
  if (!r.ok) return { error: why(r, 'gh api') }
  const e = graphqlError(r.stdout)
  return e ? { error: e } : { ok: true }
}

/** Resolves a review thread (GraphQL). */
export async function resolveThread(gh: Gh, prUrl: string, thread: string, cwd: string): Promise<{ ok: true } | { error: string }> {
  const repo = repoOf(prUrl)
  if (!repo) return { error: 'The PR has no link to resolve on.' }
  const r = await gh(['api', 'graphql', ...host(repo.host), '-f', `query=${RESOLVE}`, '-f', `thread=${thread}`], cwd)
  if (!r.ok) return { error: why(r, 'gh api graphql') }
  const e = graphqlError(r.stdout)
  return e ? { error: e } : { ok: true }
}

// ---- Drafting a reply aside -----------------------------------------------------------------------

/** What the side Claude reads with a draft request (it shows nowhere): plain reply text only. */
export const DRAFT_NOTE = [
  '[clued] The user asks you to draft a reply to a pull request review thread, in their voice, to post on GitHub after they read it.',
  'Write only the reply itself, as it would be posted: plain GitHub Markdown, short, no preamble, no sign-off.',
  'No <<reply>> lines and no <clued> tag. You have no tools.',
].join(' ')

/** The same for a new comment on the PR itself (not on a line, not a reply). */
export const DRAFT_COMMENT_NOTE = [
  '[clued] The user asks you to draft a new comment on a pull request (in its conversation, not on a line), in their voice, to post on GitHub after they read it.',
  'Write only the comment itself, as it would be posted: plain GitHub Markdown, short, no preamble, no sign-off.',
  'No <<reply>> lines and no <clued> tag. You have no tools.',
].join(' ')

/** The draft request's words: the thread and the diff around it (the parts), and what to write; or, `comment`, a new comment on the PR. */
export function draftQuestion(pr: PrRef, parts: Part[], login?: string, comment = false): string {
  return `Draft ${comment ? 'a new comment on' : 'a reply to this review thread on'} PR #${pr.number}${pr.repo ? ` in ${pr.repo}` : ''}${login ? `, as ${login}` : ''}. Only these parts of the PR are shared with you:\n${parts.map(p => `<pr-part name="${p.label}">\n${p.text}\n</pr-part>`).join('\n')}`
}
