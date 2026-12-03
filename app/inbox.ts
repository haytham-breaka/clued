// Replies and the inbox: Claude's answer split into parts, each a reply to one or more of your
// messages; which parts you haven't read; which questions wait on you; where each message stands.

import { keyOf, stripTag } from '../hooks/model.ts'
import type { Board } from '../types/index.d.ts'
import type { Link, Turn } from './session.ts'
import { remember } from './text.ts'

/** One reply in Claude's answer: `to` holds the topic ids (your messages) it answers. */
export type Part = { to: string[]; text: string; id?: string; subs?: string[] }

/**
 * The questions in one message of yours, when it asks more than one: each is quoted on its own, and
 * Claude can answer one of them by number (T90.2 is the second question of T90).
 */
export function questionsOf(text: string): string[] {
  // Asked of every message on every frame: worked out once per text.
  const known = questionsCache.get(text)
  if (known) return known
  const all = [...text.matchAll(/[^.?!\n]*[^.?!\n\s][^.?!\n]*\?/g)].map(m => m[0].trim()).filter(q => q.split(/\s+/).length >= 2)
  const qs = all.length > 1 ? all : []
  remember(questionsCache, text, qs)
  return qs
}
const questionsCache = new Map<string, string[]>()


/** A line Claude starts a reply part with: <<reply T43,T44>> */
const MARK = /^[ \t]*<<reply\s+([^>]*)>>[ \t]*$/gim

export const REPLY_GUIDE = [
  'Each of your replies answers some of the user\'s messages, which the [clued] notes name (T43, T44...).',
  'When one reply answers several messages that are about different things, split it into parts: start each part',
  'with a line of its own, <<reply T43>> or <<reply T43,T44>> (several ids only when those messages belong together),',
  'then that part\'s answer. The app shows each part as its own bubble quoting the messages it answers.',
  'Leave the line out when the reply answers only the latest message. Ask anything you need from the user at the end of',
  'the part it belongs to, as a question, so the app can list it under "waiting on you".',
  'When offering the user choices, ask with the AskUserQuestion tool, so the app shows them as options they can click.',
  'When one message asks several things, the note numbers them (T90.1, T90.2): a part answering only some of them names',
  'those (<<reply T90.2>>); a part naming the message (T90) quotes all of them.',
  'When a message refers to an earlier one of theirs without quoting it (a follow-up, a fix, "the second thing I asked",',
  'an answer to your question), add "about":"<that message\'s id>" to its entry in the tag (or "same_as" when it continues',
  'the same subject): the app then links the two, as if the user had replied to it.',
  'Write each answer as soon as it is ready, as its own part, even between tool calls (it reaches the user at once),',
  'ending with a tag line for the messages it settles; your last tag still lists every topic. A message sent while you',
  'work reaches you at your next step: answer it in its own part, then go on. Listing it in a tag is not an answer: a',
  'message with no part of its own shows as unanswered.',
  'The note lists topics still "on Claude": whenever one of them is finished, or now waits on the user, list it in your',
  'tag with its new status, even when this turn is about something else; otherwise the app keeps showing it as waiting for Claude.',
  'A request is "claude" while you still owe work on it (also right after "I will do it"); when you finish it, even later',
  'or in the background, reply to its id ("Done: ..." in a line) and mark it "done". If you can\'t finish it, say so in a reply to its id.',
].join(' ')

/** What the app sends when replies Claude's tag settled never arrived: write them again, one part each. */
export function lostRepliesPrompt(ids: readonly string[]): string {
  const many = ids.length > 1
  return `Your ${many ? 'replies' : 'reply'} to ${ids.join(', ')} never reached the app: it shows no answer to ${many ? 'them' : 'it'}. Write ${many ? 'each of them' : 'it'} again now as reply text, ${many ? 'each in its own part starting with <<reply T…>> for its message' : `in a part starting with <<reply ${ids[0]}>>`}.`
}

/**
 * Tells Claude to ignore a message of yours it hasn't read yet (you deleted it in the app, too late
 * for Claude Code to drop it): sent right behind it, so Claude gets the two together.
 */
export function deletedPrompt(id: string, text: string): string {
  return `The user deleted their message ${id} (“${preview(text, 60)}”) before you read it: ignore it. Don't answer it, act on it or mention it.`
}

/**
 * The line your next message carries for requests you dismissed from Not started: Claude drops them
 * (`id`, the topic; `title`, its name or the message's start).
 */
export function droppedNote(drops: { id: string; title: string }[]): string {
  const many = drops.length > 1
  const list = drops.map(d => `${d.id} (“${preview(d.title, 60)}”)`).join(', ')
  return `The user dismissed their request${many ? 's' : ''} ${list}: don't do that work, and stop reporting ${many ? 'them' : 'it'} as owed (tag ${many ? 'them' : 'it'} "done").`
}

/** The topic id a deletedPrompt() is about (the session file has only its text), or undefined. */
export function deletedAsked(text: string): string | undefined {
  return text.match(/^The user deleted their message (T\d+) \(/)?.[1]
}

/** The ids a lostRepliesPrompt() asks again for (the session file has only its text), or undefined. */
export function lostRepliesAsked(text: string): string[] | undefined {
  const m = text.match(/^Your repl(?:y|ies) to (T\d+(?:, T\d+)*) never reached the app: it shows no answer to (?:it|them)\./)
  return m ? m[1]!.split(', ') : undefined
}

/** Whether text holds reply marks (a reply written mid-turn, not narration). */
export const hasMarks = (text: string) => /^[ \t]*<<reply\s+[^>]*>>[ \t]*$/im.test(text)

/** How a tag opens: the start of one at the end of streamed words may still turn into it. */
const OPENS = ['<clued>', '<threadline>']

/**
 * What of words still streaming can show now. A last line that may yet become a <<reply>> mark (`<`,
 * `<<rep`, `<<reply T4>`) and the start of a tag (`<`, `<clu`) wait for the next words: shown, they
 * would vanish a frame later, once they turn out to be a mark or a tag (a whole one is never shown).
 */
export function shownSoFar(text: string): string {
  let t = text
  const nl = t.lastIndexOf('\n')
  const line = t.slice(nl + 1)
  if (/^[ \t]*<(?:<[^\n]*)?$/.test(line) && !/^[ \t]*<<reply\s+[^>]*>>[ \t]*$/i.test(line)) t = t.slice(0, Math.max(0, nl))
  const lt = t.lastIndexOf('<')
  if (lt >= 0 && OPENS.some(o => t.length - lt < o.length && o.startsWith(t.slice(lt)))) t = t.slice(0, lt)
  return t
}

/**
 * Words still streaming, split at their first <<reply>> mark: before it (`lead`, with no mark of its
 * own: thinking out loud, or words that turn out meant for you once a step or the turn's end comes),
 * and from it (`marked`: reply parts, drawn in their bubbles as they stream).
 */
export function splitAtMark(text: string): { lead: string; marked: string } {
  const at = text.search(/^[ \t]*<<reply\s+[^>]*>>[ \t]*$/im)
  return at < 0 ? { lead: text, marked: '' } : { lead: text.slice(0, at), marked: text.slice(at) }
}

/** A link, or a path to a file of yours (home, absolute, or a drive's). */
const LINK = /https?:\/\/|\bwww\.\w|(?:^|[\s`'"(])(?:~\/|\/(?:home|Users|tmp|mnt|var|opt|srv)\/|[A-Za-z]:\\)\S/i
/** A link or path handed over: after "here", "open", "Report:", "live at"…, or alone on its line ("Preview: <url>"). */
const GIVES = /(?:\b(?:here(?:'s| is| are)?|open(?:ed)?|link|preview|report|page|dashboard|live (?:at|on)|deployed (?:at|to)|published|saved (?:to|at|in)|written to|wrote (?:it )?to|download)\b|رابط|افتح|حفظت)[^\n]{0,40}?(?:https?:\/\/|~\/|\/(?:home|Users|tmp)\/)|^[ \t]*(?:[-*>][ \t]*)?(?:[^\s:][^:\n]{0,30}:[ \t]*)?[<`(]?(?:https?:\/\/|~\/|\/(?:home|Users|tmp)\/)\S+[ \t]*$/im
/** A question asked of you (not one Claude asks itself): you, your, "should I", "want me to"; هل, تريد. */
const ASKS = /^[^\n]*(?:\b(?:you|your|should i|shall i|want me to|would it help|okay|ok)\b|هل|تريد|ترغب|تفضّ?ل)[^\n]*[?؟][ \t*_]*$/im
/** Asking you to do something, or telling you how: "can you", "please", "let me know"; an order starting a sentence ("Open…", "Run…"). */
const ASKS_YOU = /\b(?:you can|you could|you(?:'ll| will)? need to|you should|you may want|you might want|can you|could you|would you|please|let me know|tell me|your call|up to you)\b|(?:^|[.!:،]\s+|\n\s*(?:[-*]|\d+\.)\s*)(?:(?:open|click|try|run|reload|restart|paste|send|use|take a look|have a look)\b|(?:افتح|شغّ?ل|جرّ?ب|تأكّ?د|اضغط|انقر)(?=\s))|هل يمكنك|هل تستطيع|من فضلك|رجاءً|أخبرني|أرسل لي|أعلمني/im
/** A result handed over: "Here's…", "Done:", "Report:", ✅; in Arabic, "إليك", "تم:". */
const HANDS = /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?(?:here(?:'s| is| are)\b|(?:done|report|summary|results?|fixed|merged|shipped|ready|answer)\b[ \t*]*[:—–]|✅|إليك|تمّ?[ \t]*[:—–]|النتيجة)/im
/** How thinking out loud starts: what Claude does next or works out, not what it tells you. */
const NARRATES = /^\s*(?:let me|let's|now\b|next\b|first\b|then\b|i'll|i will|i'm|i am|i need|i want|i see|i think|i should|i can|checking|looking|reading|running|starting|ok(?:ay)?\b|good\b|great\b|alright|right\b|so\b|hmm|both\b|still\b|that\b|this\b|the\b|it\b|its\b|there\b|found\b|interesting|دعني|الآن|سأ|سوف|أولاً|حسناً|جيد|لنرى)/i

/**
 * Whether words Claude wrote outside a reply (before a step, or in an update it sent by itself) are
 * meant for you, and so are never folded or cut: a link or path handed to you, a question asked of
 * you, something it asks you to do, a result it hands over. Thinking out loud ("Let me look at
 * app/chat.ts", "I'll run npm test") may fold, a path or command in passing too. When it can't
 * tell (long, and not starting as thinking out loud does), they are: shown is the safe side.
 */
export function isForYou(text: string): boolean {
  const t = stripMarks(text)
  if (!t) return false
  if (GIVES.test(t) || ASKS.test(t) || ASKS_YOU.test(t) || HANDS.test(t)) return true
  if (NARRATES.test(t)) return false
  return LINK.test(t) || /\bPR #\d+|\/pull\/\d+/i.test(t) || t.length > 300
}

/** Drops the reply marks (for previews and notes). */
export const stripMarks = (text: string) => text.replace(MARK, '').replace(/\n{3,}/g, '\n\n').trim()

/** Splits an answer at its reply marks; text before the first mark (or an answer with none) replies to `fallback`. */
export function splitAnswer(answer: string, fallback: string[]): Part[] {
  const text = stripTag(answer)
  const parts: Part[] = []
  let at = 0
  let to = fallback
  let subs: string[] = []
  const part = (text: string): Part => ({ to, text, ...(subs.length ? { subs } : {}) })
  for (const m of text.matchAll(MARK)) {
    const before = text.slice(at, m.index).trim()
    if (before) parts.push(part(before))
    const ids = m[1]!.split(/[\s,]+/).map(s => s.trim().toUpperCase()).filter(s => /^T\d+(\.\d+)?$/.test(s))
    // T90.2 answers the second question of T90: the part is to T90, and remembers which questions.
    to = [...new Set(ids.map(s => s.split('.')[0]!))]
    subs = ids.filter(s => s.includes('.'))
    if (!to.length) to = fallback
    at = m.index! + m[0].length
  }
  const rest = text.slice(at).trim()
  if (rest) parts.push(part(rest))
  return parts
}

/**
 * Whom a final answer's unmarked text replies to, of the messages since the last answer (`since`, topic ids in
 * order): the ones its tag lists (`tagged`), else only the latest. Never all of them just for being open: an
 * answer about one message of a burst, its tag listing only that one, was once filed under all eight, so no
 * reply was missing and the seven never-written ones were not asked for again (eval/RESULTS.md, 2026-11-30).
 */
export function unmarkedTo(since: readonly string[], tagged: readonly string[] | undefined): string[] {
  const listed = since.filter(id => tagged?.includes(id))
  return [...new Set(listed.length ? listed : since.slice(-1))]
}

export const topicOfKey = (board: Board, key: string) => board.topics.find(t => t.messageKeys.includes(key))?.id

/** A message's topic id: the one it was given, else the topic holding it. */
const topicOfTurn = (board: Board, t: Turn) => t.topicId ?? topicOfKey(board, t.key)

/**
 * Gives every answered turn its parts. An answer's unmarked text replies to the messages since the
 * previous answer (messages sent while Claude worked are answered together) that its tag lists, else to
 * the latest of them (unmarkedTo()).
 */
export function assignParts(turns: Turn[], board: Board) {
  let since: Turn[] = []
  const times = new Map<string, number>()
  for (const t of turns) {
    if (!t.reaction && !t.followUp) since.push(t)
    const early = (t.early ?? []).filter(Boolean).join('\n\n')
    if (!early && !t.answer) continue
    const byKey = (k: string) => turns.findLast(x => x.key === k)
    const follows = (t.followUp ?? []).map(k => { const m = byKey(k); return m ? topicOfTurn(board, m) : undefined }).filter((id): id is string => !!id)
    const fallback = follows.length ? follows : unmarkedTo(since.map(x => topicOfTurn(board, x)).filter((id): id is string => !!id), t.tagged)
    // The same words sent twice ("yes") get different ids: the second is key~1.
    const n = times.get(t.key) ?? 0
    times.set(t.key, n + 1)
    const base = n ? `${t.key}~${n}` : t.key
    // Replies written mid-turn come first, then the final answer: earlier parts keep their ids as more arrive.
    // The final answer is split on its own: its unmarked text is not the last mid-turn part's (a question
    // about T4 after a mid-turn reply to T3 was filed under T3).
    t.parts = [...(early ? splitAnswer(early, fallback) : []), ...(t.answer ? splitAnswer(t.answer, fallback) : [])].map((p, i) => ({ ...p, id: `${base}:${i}` }))
    // Only a final answer closes the group: messages before it are still being answered.
    if (t.answer && !t.followUp) since = []
  }
}

/** Whether a message matches a search: every word of the query is in it, any case. */
export function matches(text: string, query: string): boolean {
  const t = text.toLowerCase()
  return query.toLowerCase().split(/\s+/).filter(Boolean).every(w => t.includes(w))
}

export const partId = (turn: Turn, i: number) => turn.parts?.[i]?.id ?? `${turn.key}:${i}`

const printCache = new Map<string, string>()
/**
 * Each reply part's fingerprint (by part id), kept beside the ids of what you have read, so a part
 * stays read if its id ever changes (as the updates Claude wrote by itself once did on resume, or
 * if its turn is taken for another kind): a hash of its words (spacing aside), their length, and how
 * many parts before it had the same words. So a new "Done." is not taken for the one you read before.
 */
export function partPrints(turns: readonly Turn[]): Map<string, string> {
  const out = new Map<string, string>()
  const times = new Map<string, number>()
  for (const t of turns) {
    for (const p of t.parts ?? []) {
      if (!p.id) continue
      let words = printCache.get(p.text)
      if (words == null) {
        const flat = p.text.replace(/\s+/g, ' ').trim()
        words = `${keyOf(flat)}.${flat.length.toString(36)}`
        remember(printCache, p.text, words)
      }
      const n = times.get(words) ?? 0
      times.set(words, n + 1)
      out.set(p.id, n ? `${words}~${n}` : words)
    }
  }
  return out
}

/**
 * The parts read under the ids the app used to give an update Claude wrote by itself when it didn't
 * know which agent's or command's end started it: follow-<the time it began, in base 36 ms>. From
 * the session file the same update is keyed by that agent or command, so what was read is found
 * again by that time: in the update that began last before it, if that was at most two minutes before.
 */
export function readByTime(turns: readonly Turn[], read: Iterable<string>, now = Date.now()): string[] {
  const follows = turns.filter(t => t.key.startsWith('follow-') && t.parts?.length)
  const out: string[] = []
  for (const id of read) {
    const m = id.match(/^follow-([0-9a-z]{7,9}):(\d+)$/)
    if (!m) continue
    const at = parseInt(m[1]!, 36)
    // Not a time (a command's id, "b6txj58po", reads as one far in the future).
    if (at < 1.5e12 || at > now) continue
    const t = follows.findLast(x => x.at <= at + 5000)
    if (!t || at - t.at > 2 * 60_000) continue
    const p = t.parts![Number(m[2])]
    if (p?.id) out.push(p.id)
  }
  return out
}

/** `also`: other parts drawn in the same bubble (the panel's row for them all: ✓ marks them all read). */
export type PartRef = { id: string; turn: Turn; index: number; part: Part; preview: string; also?: string[] }
/**
 * Where one of your messages stands:
 * claude ⏳ not answered yet (Claude is on this turn); progress ▶ answered, but Claude said it still owes
 * work, or an agent is on it; me ✋ the answer asks you something; done ✓ finished; failed ✕ the turn
 * failed; none ○ never answered; lost ⚠ Claude's tag named it, but no reply to it arrived (it went
 * missing on the way: text written before a tool call can). `active`: Claude's turn or an agent is on it now.
 * `stale`: in progress with nothing working on it (shown as waiting for Claude). `queued`: sent while
 * Claude worked on another message and not answered yet (shown as in queue).
 */
export type MessageState = 'claude' | 'progress' | 'me' | 'done' | 'failed' | 'none' | 'lost'
export type MessageRef = {
  turn: Turn
  topicId?: string
  state: MessageState
  replyId?: string
  /** The text of that reply (the panel shows its gist under the message). */
  replyText?: string
  /**
   * When that reply asked you something and the message is done since: the reply to your later
   * message that answered the question (↩ reply, or Claude's "about"), which the gist shows instead.
   */
  settledBy?: { id: string; text: string }
  active?: boolean
  stale?: boolean
  queued?: boolean
  /** Done because you dismissed it from Not started, not because Claude finished it (shown ⊘). */
  dropped?: boolean
  /** The topic it lives in now (the one it merged into, when it did). */
  homeId?: string
  /** When it last moved, and how: you sent it, Claude replied to it, or its status changed. */
  updatedAt: number
  event: 'sent' | 'replied' | 'status'
}

/** What is busy right now: Claude's turn, and the messages agents are working on (turn keys). */
export type Live = { isWorking: boolean; busy: ReadonlySet<string>; now: number; reacted?: ReadonlySet<string> }

/** In progress this long with nothing working on it: shown as waiting for Claude. */
export const STALE_MS = 60 * 1000

/** A message, or a part, as one plain line. */
function previewOnce(text: string, max: number): string {
  const plain = stripMarks(stripTag(text))
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+[.)]|>)\s+/gm, '')
    // Emphasis marks go; what is inside `code` stays as written (a ~/path, a snake_case name).
    .split(/`+([^`]*)`+/)
    .map((x, i) => (i % 2 ? x : x.replace(/\*+|~~|(^|[^\p{L}\p{N}_])_+|_+(?=[^\p{L}\p{N}_]|$)/gu, '$1')))
    .join('')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, (_, alt: string) => `[image: ${alt.trim() || 'image'}]`)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain
}

/** A message, or a part, as one plain line (the panel asks for each on every frame: kept). */
export function preview(text: string, max = 80): string {
  const key = `${max}\0${text}`
  let p = previews.get(key)
  if (p == null) remember(previews, key, (p = previewOnce(text, max)))
  return p
}
const previews = new Map<string, string>()

/** Words that only link a restated question to its answer ("… is 8137"). */
const LINKS = new Set(['is', 'are', 'was', 'were', 'uses', 'use', 'has', 'have', 'set', 'to', 'at', 'of', 'the', 'a', 'an', 'in', 'on', 'as'])

/**
 * The gist of a reply, in one line of `max` cells: its first sentence, without the words at its start
 * that only restate your message ("The port in server.toml is 8137" to "8137"), cut to fit. For a
 * request, the thing it changed stays as a label: "workers in server.toml is now 6" to "workers: now 6".
 */
export function answerGist(message: string, reply: string, max: number): string {
  // The panel asks for every message's gist on every frame.
  const key = `${max}\0${message}\0${reply}`
  let g = gists.get(key)
  if (g == null) remember(gists, key, (g = gistOnce(message, reply, max)))
  return g
}
const gists = new Map<string, string>()
function gistOnce(message: string, reply: string, max: number): string {
  // "Done:" says nothing the ✓ doesn't.
  const first = (preview(reply, 2000).replace(/^done[:.]\s+/i, '').split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}"“(])/u)[0] ?? '')
  const asked = new Set(preview(message, 2000).toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [])
  const pieces = (t: string) => t.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []
  const restated = (t: string) => pieces(t).length > 0 && pieces(t).every(w => asked.has(w))
  const linking = (t: string) => pieces(t).length === 1 && LINKS.has(pieces(t)[0]!)
  const toks = first.split(' ')
  // Restated words and the linking words between them ("The port in server.toml is"), if any were
  // restated; the first restated words in a row are the thing it is about.
  let i = 0
  let any = false
  const thing: string[] = []
  while (i < toks.length - 1 && (restated(toks[i]!) || linking(toks[i]!))) {
    const tok = toks[i++]!
    any = restated(tok) || any
    if (!linking(tok) && thing.length === i - 1 - leading(toks, linking)) thing.push(tok.replace(/[,:;]+$/, ''))
  }
  if (!any) i = 0
  const rest = toks.slice(i).join(' ')
  const gist = i && thing.length && !/\?\s*$/.test(message) ? `${thing.join(' ')}: ${rest}` : rest
  return gist.length > max ? `${gist.slice(0, max - 1).trimEnd()}…` : gist
}
/** How many linking words a sentence starts with ("The …"). */
const leading = (toks: string[], linking: (t: string) => boolean) => {
  let n = 0
  while (n < toks.length && linking(toks[n]!)) n++
  return n
}

/** The last question in a part, if it ends on one (what "waiting on you" shows). */
export function questionOf(text: string): string | undefined {
  const plain = stripMarks(stripTag(text)).replace(/```[\s\S]*?```/g, '').trim()
  const sentences = plain.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean)
  const last = sentences.at(-1)
  return last && last.endsWith('?') ? last.replace(/^[-*>\s]+/, '').replace(/[*_`]+/g, '') : undefined
}

export type Inbox = { unread: PartRef[]; waiting: (PartRef & { question: string })[]; messages: MessageRef[] }

/** `links`: what each of your messages replied to (Kept.links, by turn key). */
export function inbox(turns: Turn[], board: Board, read: ReadonlySet<string>, live: Live = { isWorking: false, busy: new Set(), now: Date.now() }, links: Readonly<Record<string, Pick<Link, 'key' | 'who' | 'anchor'>>> = {}): Inbox {
  const parts: PartRef[] = []
  for (const turn of turns) (turn.parts ?? []).forEach((part, index) => parts.push({ id: partId(turn, index), turn, index, part, preview: preview(part.text) }))
  const latestFor = new Map<string, PartRef>()
  for (const p of parts) for (const id of p.part.to) latestFor.set(id, p)
  // Looked up for each message: indexed once (a search each time made this quadratic in a long chat).
  // Each holds the first match, as a search would find it.
  const topicById = new Map<string, Board['topics'][number]>()
  const topicByKey = new Map<string, Board['topics'][number]>()
  for (const t of board.topics) {
    if (!topicById.has(t.id)) topicById.set(t.id, t)
    for (const k of t.messageKeys) if (!topicByKey.has(k)) topicByKey.set(k, t)
  }
  const partById = new Map<string, PartRef>()
  for (const p of parts) if (!partById.has(p.id)) partById.set(p.id, p)
  const indexOf = new Map<Turn, number>()
  turns.forEach((t, i) => indexOf.has(t) || indexOf.set(t, i))
  // Whether a turn from here on is still open.
  const openFrom: boolean[] = []
  for (let i = turns.length - 1, open = false; i >= 0; i--) openFrom[i] = open = open || !turns[i]!.isDone
  const topicOf = (t: Turn) => t.topicId ?? topicByKey.get(t.key)?.id
  // The latest reply to a later message of yours that replied to an earlier one (by that one's key):
  // "8." linked to "Add needs_reorder" (whose reply asked for the threshold) and answered "Added it".
  const answeredLater = new Map<string, PartRef>()
  turns.forEach(t => {
    const link = links[t.key]
    const id = link && topicOf(t)
    const reply = id ? latestFor.get(id) : undefined
    if (!link || !reply) return
    // Your message, or the messages a quoted reply of Claude's answered.
    const quoted = link.who === 'claude' && link.anchor?.startsWith('part:') ? partById.get(link.anchor.slice(5)) : undefined
    const keys = quoted ? quoted.part.to.flatMap(to => topicById.get(to)?.messageKeys ?? []) : link.who === 'me' ? [link.key] : []
    for (const k of keys) answeredLater.set(k, reply)
  })

  // Waiting on you: a message whose topic waits on you, through the latest part that answered it,
  // when that part asks something; or any recent part ending on a question you haven't answered since.
  const waiting: Inbox['waiting'] = []
  const seen = new Set<string>()
  for (const topic of board.topics) {
    if (topic.status !== 'me') continue
    const p = latestFor.get(topic.id)
    if (!p || seen.has(p.id)) continue
    seen.add(p.id)
    waiting.push({ ...p, question: questionOf(p.part.text) ?? p.preview })
  }

  // A message is answered by the first answer at or after it: messages sent while Claude worked are
  // answered together. This holds even for messages with no topic (history from before the app).
  const answeredBy: (Turn | undefined)[] = []
  let next: Turn | undefined
  for (let i = turns.length - 1; i >= 0; i--) {
    // Only a final answer answers the messages before it; a reply written mid-turn answers just the ones it names.
    if (turns[i]!.answer && turns[i]!.parts?.length && !turns[i]!.followUp) next = turns[i]
    answeredBy[i] = next
  }
  // The topics agents are on: a message merged into one (written in its view) is worked on with it,
  // so the request it continues isn't "not started" while an agent works for the follow-up.
  const homeOf = (t: Turn) => { const id = topicOf(t); return ((id != null ? topicById.get(id) : undefined) ?? topicByKey.get(t.key))?.id }
  const busyTopics = new Set(turns.filter(t => live.busy.has(t.key)).map(homeOf).filter((id): id is string => !!id))
  const messages: MessageRef[] = []
  turns.forEach((turn, i) => {
    if (turn.reaction || turn.followUp || turn.deleted || turn.text.startsWith('/')) return
    // Its own id (what parts name), and the topic it lives in now (merged ones live in another).
    const topicId = topicOf(turn)
    const topic = (topicId != null ? topicById.get(topicId) : undefined) ?? topicByKey.get(turn.key)
    const by = answeredBy[i]
    const own = by?.parts?.find(p => topicId && p.to.includes(topicId))
    // The latest reply naming this message, or the topic it merged into (a closing report may name either),
    // once it has a part of its own: "same_as" alone is no answer. That topic already had its answer, so
    // "how many of them are from Germany?" merged into "how many customers?" showed its count as the reply,
    // and the reply never written was not asked for again (eval/RESULTS.md, 2026-11-30).
    const ownPart = topicId ? latestFor.get(topicId) : undefined
    const named = [ownPart, ownPart && topic && topic.id !== topicId ? latestFor.get(topic.id) : undefined].filter((x): x is PartRef => !!x)
    const latest = named.sort((a, b) => indexOf.get(a.turn)! - indexOf.get(b.turn)! || a.index - b.index).at(-1)
    // A message with a topic is answered only by a part naming it (unmarked text names everyone it
    // answers). Taking the answer's first part instead linked "answered" to some other message's reply
    // when its own reply never arrived. History from before the app has no topics: there it is the answer.
    const replyId = latest?.id ?? own?.id ?? (topicId || topic ? undefined : by?.parts?.[0]?.id)
    // A question your message was taken to answer (a guess until Claude's tag takes it up): Claude's
    // turn is on that answer now, so it is being worked on, not waiting for someone to start it.
    const guessed = !!topic?.answerGuessed && live.isWorking
    const isBusy = live.busy.has(turn.key) || (!!topic && busyTopics.has(topic.id)) || guessed
    // "claude" after a settled tag means Claude still owes work: an "OK, I'll do it" is not done.
    // One you dismissed from Not started is owed no more, whatever Claude's tags said since.
    const owes = !!topic && !topic.isProvisional && topic.status === 'claude' && !topic.dropped
    const reply = replyId ? partById.get(replyId) : undefined
    // A topic waiting on you shows ✋ on the messages whose reply asked (askedBy). Boards from before
    // that: a follow-up merged in waits only if its own latest reply asks something.
    const merged = !!topicId && !!topic && topic.id !== topicId
    const waitsOnYou = topic?.status === 'me' && (topic.askedBy ? topic.askedBy.includes(turn.key) : !merged || !!(reply && questionOf(reply.part.text)))
    const state: MessageState = replyId
      ? waitsOnYou ? 'me' : owes || isBusy ? 'progress' : 'done'
      // Not answered yet only while no finished answer came after it: an old message Claude answered
      // without naming it (a ✅, a lost reply) is not "in progress" each time Claude works.
      : !by && openFrom[i] ? 'claude' : isBusy ? 'progress' : turn.error ? 'failed'
      // A reaction can be the whole reply (✅ done); a topic Claude's tag settled had a reply that got lost.
      : live.reacted?.has(turn.key) ? 'done' : topic && !topic.isProvisional ? 'lost' : 'none'
    const stale = state === 'progress' && !live.isWorking && !isBusy && live.now - (topic?.updatedAt ?? turn.at) > STALE_MS
    const queued = state === 'claude' && !!turn.queued && live.isWorking && !isBusy
    const active = !queued && ((state === 'claude' && live.isWorking) || (state === 'progress' && isBusy))
    // The reply lands when its turn ends; the status moves when the topic does.
    const replyTurn = reply?.turn
    const repliedAt = replyTurn ? replyTurn.at + (replyTurn.durationMs ?? 0) : 0
    const statusAt = topic?.updatedAt ?? 0
    const updatedAt = Math.max(turn.at, repliedAt, statusAt)
    // The tag that came with a reply stamps its topic a moment later: that is still the reply.
    const event = updatedAt === turn.at ? 'sent' : repliedAt && updatedAt - repliedAt < 10_000 ? 'replied' : 'status'
    // Its reply asked, and it is done since: the question's answer was what settled it.
    const later = state === 'done' && reply && questionOf(reply.part.text) ? answeredLater.get(turn.key) : undefined
    const after = later && reply && (indexOf.get(later.turn)! - indexOf.get(reply.turn)! || later.index - reply.index) > 0
    const settledBy = after ? { id: later!.id, text: later!.part.text } : undefined
    const dropped = state === 'done' && !!topic?.dropped
    messages.push({ turn, topicId, state, replyId, ...(reply ? { replyText: reply.part.text } : {}), ...(settledBy ? { settledBy } : {}), updatedAt, event, ...(active ? { active } : {}), ...(stale ? { stale } : {}), ...(queued ? { queued } : {}), ...(dropped ? { dropped } : {}), ...(topic ? { homeId: topic.id } : {}) })
  })
  // What is being worked on first, then what waits in queue (oldest first: Claude takes them in
  // order), then what Claude still owes with nothing on it ("waiting"), then the rest by newest
  // activity; the same moment keeps the later message on top.
  const order = new Map(messages.map((m, i) => [m, i]))
  const rank = (m: MessageRef) => (m.active ? 0 : m.queued ? 1 : m.stale ? 2 : 3)
  messages.sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? order.get(a)! - order.get(b)! : b.updatedAt - a.updatedAt || order.get(b)! - order.get(a)!))
  return { unread: parts.filter(p => !read.has(p.id)), waiting, messages }
}
