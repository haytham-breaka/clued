// /review's notes (app/review-notes.ts, and where review.ts and review-ask.ts take them): a note on the
// lines picked, a thread or a comment, and the parts it sends (the same as `?` there); notes sent together
// as one message, each part once, each note numbered with its own id; kept per PR with the questions;
// drawn in place, counted in the header, the footer and the panel; the send box and its 📎 line; the keys.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bannerLine, buildSend, footerLine, layout, mergeFiles, newNote, newView, noteParts, panelRows, parsePr, pendingNotes, reviewKey } from '../../app/review.ts'
import type { Acts, KeyIo, View } from '../../app/review.ts'
import { convRows, loadConvs, loadNotes, NOTE_TITLE, saveConvs } from '../../app/review-inline.ts'
import type { Conv, ReviewNote } from '../../app/review-inline.ts'
import { askNote, markOf, prRef } from '../../app/review-ask.ts'
import type { Part, Sent } from '../../app/review-ask.ts'
import { noteInputRows, noteRows, notesMessage, notesParts, sendRows } from '../../app/review-notes.ts'
import { conversation, parseTalkPage } from '../../app/review-talk.ts'
import { parsePatch } from '../../app/patch.ts'
import type { Line } from '../../app/text.ts'
import { prJson, PR_DIFF, talkJson, talkJson2 } from '../e2e/fake-gh.ts'

const plain = (l: Line) => l.map(s => s.text).join('')
const NOW = Date.parse('2026-12-01T12:00:00Z')
const tmp = () => mkdtempSync(join(tmpdir(), 'clued-notes-'))

function acts(log: string[] = [], input?: { text: string; cursor: number }): Acts {
  return {
    open: url => log.push(`open ${url}`),
    draw: () => log.push('draw'),
    goFile: i => log.push(`file ${i}`),
    goOverview: () => log.push('overview'),
    goThread: k => log.push(`thread ${k}`),
    toggleViewed: i => log.push(`viewed ${i}`),
    close: () => log.push('close'),
    ask: w => log.push(`ask ${JSON.stringify(w)}`),
    draft: k => log.push(`draft ${k}`),
    write: k => log.push(`write ${k}`),
    post: k => log.push(`post ${k}`),
    resolve: k => log.push(`resolve ${k}`),
    discard: k => log.push(`discard ${k}`),
    ...(input ? { input: () => input } : {}),
    note: on => log.push(`note ${JSON.stringify(on)}`),
    editNote: id => log.push(`edit ${id}`),
    removeNote: id => log.push(`remove ${id}`),
    sendNotes: () => log.push('send notes'),
  }
}
const keyIo = (log: string[]): KeyIo => ({ ...acts(log), toast: t => log.push(`toast ${t}`), refresh: () => log.push('refresh'), viewedPath: '/dev/null', saveWriting: () => {}, cancelWriting: () => {}, answer: () => {}, sendTyping: () => log.push('enter'), cancelTyping: () => log.push('esc') })

function ready(): View {
  const v = newView({ arg: '152', number: 152 }, '/tmp')
  v.pr = parsePr(JSON.stringify(prJson(NOW)))
  v.files = mergeFiles(v.pr.files, parsePatch(PR_DIFF))
  v.isLoading = false
  const a = parseTalkPage(JSON.stringify(talkJson(NOW)))
  const b = parseTalkPage(JSON.stringify(talkJson2(NOW)))
  v.talk = { comments: conversation(a.comments, a.reviews), threads: [...a.threads, ...b.threads] }
  return v
}

/** src/checkout.ts lines 42 to 45 picked (indexes into its diff's lines). */
function pick4(v: View) {
  v.pick = { path: 'src/checkout.ts', a: 16, b: 19 }
}
const C6 = 'c:https://github.com/acme/shop/pull/152#discussion_c6'
const ok = <T,>(x: T | { error: string }): T => {
  if (x && typeof x === 'object' && 'error' in x) throw new Error(x.error)
  return x as T
}
const note = (v: View, on: Parameters<typeof newNote>[1], id: string, text: string): ReviewNote => {
  const n = ok(newNote(v, on, id, NOW))
  n.text = text
  v.notes.push(n)
  return n
}

describe('a note: what it is on, and what it sends', () => {
  test('on lines picked: named by its file and numbers, their text kept; it sends them with 3 around, as ? does', () => {
    const v = ready()
    pick4(v)
    const n = note(v, { kind: 'lines' }, 'n1', 'rename taxable')
    assert.deepEqual(n.where, { kind: 'lines', path: 'src/checkout.ts', a: { new: 42 }, b: { new: 45 } })
    assert.equal(n.label, 'checkout.ts 42–45')
    assert.equal(n.sha, 'abc123')
    assert.equal(n.lines?.length, 4)
    const parts = ok(noteParts(v, n))
    assert.deepEqual(parts.map(p => [p.label, p.detail]), [['src/checkout.ts 41–47', 'picked 42–45']])
    assert.match(parts[0]!.text, /the note is on lines 42–45; the rest are around them/)
    assert.match(parts[0]!.text, /43 \+ {3}const taxable = subtotal - discount/)
    assert.ok(!parts[0]!.text.includes('applyCode'))
  })

  test('on a thread: its comments and the diff around it; on a comment: that comment; why not, when not', () => {
    const v = ready()
    const th = note(v, { kind: 'unit', key: 't:T2' }, 'n2', 'is it inclusive?')
    assert.equal(th.label, 'thread checkout.ts:18')
    assert.deepEqual(ok(noteParts(v, th)).map(p => p.label), ['thread checkout.ts:18', 'src/checkout.ts 12–20'])
    const c = note(v, { kind: 'unit', key: C6 }, 'n3', 'ask about macOS')
    assert.equal(c.label, 'comment by alice')
    assert.deepEqual(ok(noteParts(v, c)).map(p => p.label), ['comment by alice'])
    assert.deepEqual(newNote(v, { kind: 'lines' }, 'x', NOW), { error: 'Pick lines first: click a line number (Shift+click or drag for more).' })
    assert.deepEqual(newNote(v, { kind: 'unit', key: 't:nope' }, 'x', NOW), { error: 'That thread is gone: r loads the PR again.' })
    assert.deepEqual(newNote(v, { kind: 'unit', key: 'c:nope' }, 'x', NOW), { error: 'That comment is gone: r loads the PR again.' })
    assert.deepEqual(newNote(newView({ arg: '1' }, '/tmp'), { kind: 'lines' }, 'x', NOW), { error: 'The PR is still loading.' })
    // Gone since: lines no longer in the diff, a thread no longer on the PR.
    const old: ReviewNote = { id: 'o', where: { kind: 'lines', path: 'src/checkout.ts', a: { new: 91 }, b: { new: 92 } }, label: 'checkout.ts 91–92', text: 'x', at: NOW }
    assert.deepEqual(noteParts(v, old), { error: 'Your note on checkout.ts 91–92: lines 91–92 changed. e edits it, x removes it.' })
    v.talk!.threads = v.talk!.threads.filter(x => x.id !== 'T2')
    assert.match(ok(noteParts(v, c))[0]!.label, /comment by alice/)
    assert.deepEqual(noteParts(v, th), { error: 'Your note on thread checkout.ts:18: the thread isn\'t on the PR any more. e edits it, x removes it.' })
  })

  test('sending: every note\'s parts, each once; Claude edits files only on the PR\'s branch; the folder\'s state with git', async () => {
    const v = ready()
    assert.deepEqual(await buildSend(v), { error: 'No notes yet: pick lines or select a thread or comment, then a adds one.' })
    note(v, { kind: 'unit', key: 't:T2' }, 'n1', 'first')
    note(v, { kind: 'unit', key: 't:T2' }, 'n2', 'second, on the same thread')
    // One being written (no words yet) doesn't go.
    v.notes.push({ ...ok(newNote(v, { kind: 'unit', key: C6 }, 'n3', NOW)) })
    let s = ok(await buildSend(v))
    assert.deepEqual(s.parts.map(p => p.label), ['thread checkout.ts:18', 'src/checkout.ts 12–20'])
    assert.deepEqual(s.on, [['thread checkout.ts:18', 'src/checkout.ts 12–20'], ['thread checkout.ts:18', 'src/checkout.ts 12–20']])
    assert.equal(s.fix, false)
    v.onBranch = true
    const git = async (args: string[]) => (args[0] === 'symbolic-ref' ? 'discount-codes\n' : args[0] === 'remote' ? 'origin\thttps://github.com/acme/shop.git (fetch)\n' : args[0] === 'rev-parse' ? 'abc123\n' : '')
    s = ok(await buildSend(v, git))
    assert.equal(s.fix, true)
    assert.equal(s.checkout, 'head')
    assert.equal(pendingNotes(v).length, 2)
  })
})

describe('the message: exactly what goes', () => {
  const pr = () => prRef(ready().pr!)
  const parts: Part[] = [{ label: 'src/checkout.ts 41–47', detail: 'picked 42–45', text: 'THE LINES' }, { label: 'thread checkout.ts:18', detail: '2 comments', text: 'THE THREAD' }]
  const sent = (over: Partial<Sent> = {}): Sent => ({ pr: pr(), title: '◆ 2 notes', parts, notes: { pr: 'acme/shop#152', items: [{ id: 'a', text: 'rename this', on: ['src/checkout.ts 41–47'] }, { id: 'b', text: 'is this check\nwrong?', on: ['thread checkout.ts:18'] }] }, ...over })

  test('each part once, each note numbered with its sub-id and what it is on; off the branch: edit nothing; the stay rule', () => {
    const n = askNote(sent(), ['src/checkout.ts 41–47', 'thread checkout.ts:18'], 'T7')
    assert.equal(n.split('\n')[0], 'The user sends 2 review notes together, from clued\'s review of PR #152 in acme/shop. The app attached only the parts of the PR they are on; nothing else from it was sent:')
    assert.equal(n.match(/<pr-part /g)?.length, 2)
    assert.match(n, /<pr-part name="src\/checkout\.ts 41–47">\nTHE LINES\n<\/pr-part>\n<pr-part name="thread checkout\.ts:18">\nTHE THREAD\n<\/pr-part>/)
    assert.match(n, /The notes, each with the parts it is on:\nT7\.1, on src\/checkout\.ts 41–47: rename this\nT7\.2, on thread checkout\.ts:18: is this check\n {2}wrong\?\n/)
    assert.match(n, /Don't edit files here \(the PR's branch isn't checked out\): answer each note, and for a change one asks for, show what to change\./)
    assert.match(n, /Answer each note in a part of its own, starting with <<reply T7\.1>>, <<reply T7\.2>> and so on\./)
    assert.match(n, /Don't fetch or look up more of the PR yourself: no gh, no web/)
    assert.ok(!n.includes('Make the change this thread asks for'))
  })

  test('on the branch: act on them in the working tree, no commit, push or post; one note says so in the singular', () => {
    const n = askNote(sent({ fix: true, checkout: 'head' }), [], 'T7')
    assert.match(n, /Act on them in the working tree here, where the PR's branch discount-codes is checked out: make the changes they ask for \(read and edit the files needed\), and answer the ones that are questions\. Don't commit, push, or post anything on GitHub\./)
    assert.match(n, /The folder here has the PR's branch discount-codes checked out at the PR's head commit/)
    const one = askNote(sent({ fix: true, parts: [parts[0]!], notes: { pr: 'k', items: [{ id: 'a', text: 'rename this', on: [] }] } }), [], 'T3')
    assert.match(one, /^The user sends a review note together, .* only the parts of the PR it is on/)
    assert.match(one, /T3\.1, on the PR: rename this/)
    assert.match(one, /Act on it in the working tree .* make the changes it asks for .* and answer it if it is a question\./)
    assert.match(one, /starting with <<reply T3\.1>>\./)
  })

  test('a follow-up on a note names the note by its id; the message mark keeps the notes\' words, in order', () => {
    const f = askNote({ pr: pr(), title: NOTE_TITLE, parts: [], followUp: { q: 'rename this', label: 'checkout.ts 42–45', topic: 'T7.1', isNote: true } }, ['src/checkout.ts 41–47'])
    assert.match(f, /follows up, from clued's review of PR #152 in acme\/shop, on their note T7\.1 "rename this" about checkout\.ts 42–45/)
    const m = markOf(sent(), NOW)
    assert.deepEqual(m.notes, ['rename this', 'is this check\nwrong?'])
    assert.deepEqual(m.attached, [{ label: 'src/checkout.ts 41–47', detail: 'picked 42–45' }, { label: 'thread checkout.ts:18', detail: '2 comments' }])
    assert.equal(markOf({ pr: pr(), title: 't', parts: [] }, NOW).notes, undefined)
  })

  test('the parts of several notes, each once; the chat\'s words: what you wrote, then each note numbered', () => {
    const a: Part = { label: 'A', text: 'a' }
    const b: Part = { label: 'B', text: 'b' }
    assert.deepEqual(notesParts([[a, b], [b], [a]]), { parts: [a, b], on: [['A', 'B'], ['B'], ['A']] })
    assert.equal(notesMessage('Act on these notes', [{ label: 'checkout.ts 42–45', text: 'rename\n  this' }, { label: 'thread checkout.ts:18', text: 'wrong?' }]), 'Act on these notes\n1. checkout.ts 42–45: rename this\n2. thread checkout.ts:18: wrong?')
    assert.equal(notesMessage('  ', [{ label: 'x', text: 'y' }]), 'Act on these notes\n1. x: y')
  })
})

describe('kept per PR, with the questions', () => {
  test('written with the conversations, read back; one with no words, or junk, isn\'t kept; a PR with only notes is kept', () => {
    const d = tmp()
    const path = join(d, 'review-asks.json')
    const n: ReviewNote = { id: 'n1', where: { kind: 'lines', path: 'src/a.ts', a: { new: 1 }, b: { new: 2 } }, sha: 's', label: 'a.ts 1–2', lines: ['x', 'y'], text: 'rename', at: NOW }
    const empty: ReviewNote = { ...n, id: 'n2', text: '  ' }
    assert.ok(saveConvs(path, 'acme/shop#152', [], NOW, [n, empty]))
    assert.deepEqual(loadNotes(path, 'acme/shop#152'), [n])
    assert.deepEqual(loadConvs(path, 'acme/shop#152'), [])
    // A sent note's question keeps its number in the message.
    const c: Conv = { id: 'n1', where: n.where, title: NOTE_TITLE, label: n.label, at: NOW, msgs: [{ q: 'rename', at: NOW, sub: 2, topic: 'T4', a: '' }] }
    assert.ok(saveConvs(path, 'acme/shop#152', [c], NOW))
    assert.deepEqual(loadConvs(path, 'acme/shop#152')[0]!.msgs, [{ q: 'rename', at: NOW, sub: 2, topic: 'T4', a: '' }])
    assert.deepEqual(loadNotes(path, 'acme/shop#152'), [])
    assert.ok(!('notes' in JSON.parse(readFileSync(path, 'utf8')).prs['acme/shop#152']))
    // Junk: no place, a check or the whole PR, no words.
    const raw = { prs: { k: { at: NOW, convs: [], notes: [n, { ...n, id: 'w', where: { kind: 'review' } }, { ...n, id: 'f', where: { kind: 'failure', url: 'u', name: 'x' } }, { id: 'nowhere', text: 'x' }, { ...n, id: 'b', text: 5 }, { id: 'u', where: { kind: 'unit', key: 't:1' }, text: 'on a thread' }] } } }
    writeFileSync(path, JSON.stringify(raw))
    assert.deepEqual(loadNotes(path, 'k').map(x => [x.id, x.label, x.at]), [['u', '', 0], ['n1', 'a.ts 1–2', NOW]])
    assert.deepEqual(loadNotes(path, 'other'), [])
  })
})

describe('drawn in place, counted, sent from one box', () => {
  test('under the lines and the thread they are on, a ◆ and "not sent"; selected, on a band with its keys; the header, the footer and the panel count them', () => {
    const v = ready()
    pick4(v)
    note(v, { kind: 'lines' }, 'n1', 'rename taxable to afterDiscount')
    delete v.pick
    note(v, { kind: 'unit', key: 't:T2' }, 'n2', 'is validUntil inclusive?')
    const log: string[] = []
    const ls = layout(v, 120, NOW, acts(log)).lines.map(plain)
    const at = (re: RegExp) => ls.findIndex(l => re.test(l))
    assert.ok(at(/◆ note · checkout\.ts 42–45 · not sent/) > at(/45 \+ {3}const total/))
    assert.ok(at(/◆ note · checkout\.ts 42–45/) < at(/46 \+ {3}return \{ subtotal, discount/))
    assert.ok(at(/◆ note · thread checkout\.ts:18 · not sent/) > at(/Good catch\. Is validUntil inclusive/))
    assert.match(ls[at(/◆ note · thread checkout\.ts:18/) + 1]!, /│ {3}is validUntil inclusive\?/)
    assert.match(ls[at(/◆ note · thread checkout\.ts:18/) + 2]!, /✎ edit · ✕ remove {3}nothing is sent until you send your notes/)
    // The thread's actions have ◆ note.
    assert.ok(ls.some(l => /\? explain · ✎ fix it · ◆ note · ↩ draft a reply · ✓ resolve/.test(l)))
    assert.ok(ls.some(l => /↩ reply · \? explain · ◆ note/.test(l)))
    // Selected: on a band, its keys.
    v.sel = 'note:n2'
    v.version++
    const sel = layout(v, 120, NOW, acts(log))
    const row = sel.lines.find(l => plain(l).includes('◆ note · thread checkout.ts:18'))!
    assert.match(plain(row), /e edit · x remove $/)
    assert.equal(row.find(x => x.text === '◆ note')?.style?.bg, 237)
    assert.ok(sel.units.some(u => u.key === 'note:n2'))
    // Header, footer, panel.
    assert.match(plain(bannerLine(v, 140, acts(log))), /PR #152 · Add discount codes {3}◆ 2 notes · send ▸ {2}discount-codes → main/)
    assert.match(plain(bannerLine(v, 50, acts(log))), /◆ 2 notes · send ▸$/)
    assert.match(plain(footerLine(v, 140, true)), /^e edit note · x remove · S send 2 notes/)
    delete v.sel
    assert.match(plain(footerLine(v, 140, true)), /^S send 2 notes · ↑↓ lines/)
    assert.match(plain(footerLine(v, 160, false)), /^n select a comment · \? explain · w comment on the PR · S send 2 notes/)
    pick4(v)
    assert.match(plain(footerLine(v, 140, true)), /^\? ask Claude about these lines · a add a note · S send 2 notes/)
    const panel = panelRows(v, 34, 60, acts(log), [], NOW).map(plain)
    assert.ok(panel.some(l => /^Notes 2 +send ▸$/.test(l)))
    assert.ok(panel.some(l => l.startsWith(' ◆ checkout.ts 42–45')))
    // Clicks: the banner's count sends, the panel's row goes to the note.
    bannerLine(v, 140, acts(log)).find(s => s.text === 'send ▸')!.action!()
    panelRows(v, 34, 60, acts(log), [], NOW).find(l => plain(l).includes('◆ thread checkout.ts:18'))!.find(s => s.action)!.action!()
    assert.deepEqual(log.filter(x => x !== 'draw'), ['send notes', 'thread note:n2'])
    // Many: the panel lists a few, then how many more.
    for (let i = 3; i <= 6; i++) note(v, { kind: 'unit', key: C6 }, `n${i}`, `more ${i}`)
    assert.ok(panelRows(v, 34, 60, acts(log), [], NOW).map(plain).some(l => /↓ 3 more: n goes through them/.test(l)))
    // None: nothing of them shows.
    v.notes = []
    assert.ok(!plain(bannerLine(v, 140, acts(log))).includes('note'))
    assert.ok(!panelRows(v, 34, 60, acts(log), [], NOW).map(plain).some(l => l.startsWith('Notes')))
  })

  test('the note\'s input: yellow, nothing sent, what it attaches once sent; the send box: each note, what Claude may do, the 📎 line', () => {
    const v = ready()
    pick4(v)
    const n = ok(newNote(v, { kind: 'lines' }, 'n1', NOW))
    v.notes.push(n)
    const parts = ok(noteParts(v, n))
    v.typing = { id: 'n1', note: { label: n.label, parts, isEdit: false } }
    let ls = layout(v, 120, NOW, acts([], { text: '', cursor: 0 })).lines.map(plain)
    assert.ok(ls.some(l => /╭─ ◆ note · checkout\.ts 42–45 ─/.test(l)))
    assert.ok(ls.some(l => /A note for Claude: rename this, this check is wrong…/.test(l)))
    assert.ok(ls.some(l => /◆ nothing is sent now · sent, it attaches src\/checkout\.ts 41–47, picked 42–45/.test(l)))
    assert.match(plain(footerLine(v, 120, true)), /^Enter keep the note \(nothing is sent\) · Alt\+Enter new line · Esc cancel/)
    const edit = noteInputRows({ text: 'x', cursor: 1 }, 80, 'a.ts 1', [], true).map(plain)
    assert.match(edit[0]!, /╭─ ◆ edit note · a\.ts 1 ─/)
    assert.match(edit.slice(3).join('\n'), /◆ nothing is sent now\s+Enter keep · Esc cancel/)
    // The send box at the overview's top.
    n.text = 'rename this'
    v.typing = { id: 'notes:send', send: { parts, on: [parts.map(p => p.label)], fix: false } }
    ls = layout(v, 120, NOW, acts([], { text: 'Act on these notes', cursor: 18 })).lines.map(plain)
    const top = ls.findIndex(l => /1 ◆ checkout\.ts 42–45 +rename this/.test(l))
    assert.ok(top > 0 && top < ls.findIndex(l => /Description/.test(l)))
    assert.match(ls[top + 1]!, /✎ not on the PR's branch: Claude answers, edits nothing \(gh pr checkout 152 to let it\)/)
    assert.ok(ls.some(l => /╭─ ◆ send 1 note to Claude ─/.test(l)))
    assert.ok(ls.some(l => /📎 will attach src\/checkout\.ts 41–47, picked 42–45 · nothing else from the PR +Enter send · Esc cancel/.test(l)))
    assert.match(plain(footerLine(v, 120, false)), /^Enter send to Claude/)
    const fix = sendRows([n], { text: '', cursor: 0 }, 100, { parts, fix: true, number: 152, go: () => {} }).map(plain)
    assert.ok(fix.some(l => /✎ Claude may change files here \(the PR's branch is checked out\); no commit, push or post/.test(l)))
  })

  test('a sent note\'s conversation: its ◆ mark; answered together, said under it; folded, "answered"', () => {
    const c: Conv = { id: 'n1', where: { kind: 'unit', key: 't:T2' }, title: NOTE_TITLE, label: 'thread checkout.ts:18', at: NOW, msgs: [{ q: 'is it inclusive?', at: NOW, sub: 1, a: '', aAt: NOW }] }
    const o = { w: 100, now: NOW, spin: '⠋', isSel: false, shut: false, acts: { toggle: () => {}, reply: () => {}, inChat: () => {}, again: () => {} } }
    let ls = convRows(c, { ...o, state: () => ({ kind: 'answered', text: '' }) }).lines.map(plain)
    assert.match(ls[1]!, /Y {2}you · just now · thread checkout\.ts:18 {2}◆ note/)
    assert.ok(ls.some(l => /Claude answered the notes together, not one by one: ↗ in chat has it/.test(l)))
    ls = convRows(c, { ...o, shut: true, state: () => ({ kind: 'answered', text: 'Yes, inclusive.' }) }).lines.map(plain)
    assert.match(ls[1]!, /✻ {2}Claude answered · just now · Yes, inclusive\./)
    // Rows of a note not sent, outdated.
    const r = noteRows({ id: 'x', where: { kind: 'unit', key: 't:1' }, label: 'thread a.ts:1', text: 'hello', at: NOW }, { w: 100, isSel: false, outdated: 'the thread isn\'t on the PR any more', acts: { edit: () => {}, remove: () => {}, select: () => {} } })
    assert.match(plain(r.lines[1]!), /◆ note · thread a\.ts:1 · not sent {2}outdated · the thread isn't on/)
  })

  test('keys: a on lines picked or a thread or comment, else how; S sends; e, x on a note; ? on a note says what it is', () => {
    const v = ready()
    const log: string[] = []
    const io = keyIo(log)
    const w = { permission: false, ask: false }
    reviewKey(v, 'a', io, w)
    pick4(v)
    reviewKey(v, 'a', io, w)
    delete v.pick
    v.sel = 't:T2'
    reviewKey(v, 'a', io, w)
    v.sel = C6
    reviewKey(v, 'a', io, w)
    reviewKey(v, 'S', io, w)
    v.sel = 'note:n9'
    reviewKey(v, 'e', io, w)
    reviewKey(v, 'x', io, w)
    reviewKey(v, '?', io, w)
    reviewKey(v, 'a', io, w)
    assert.deepEqual(log.filter(x => x !== 'draw'), [
      'toast Pick lines (click a line number; Shift+click or drag for more) or select a thread or comment (n), then a adds a note.',
      'note {"kind":"lines"}',
      'note {"kind":"unit","key":"t:T2"}',
      `note {"kind":"unit","key":"${C6}"}`,
      'send notes',
      'edit n9',
      'remove n9',
      'toast This is a note: S sends your notes together; e edits it.',
      'toast This is a note: e edits it, x removes it.',
    ])
    // Typing a note: Enter and Esc are the input's; the rest go to the box.
    log.length = 0
    v.typing = { id: 'n9', note: { label: 'x', parts: [], isEdit: false } }
    assert.equal(reviewKey(v, 'q', io, w), false)
    reviewKey(v, '\r', io, w)
    reviewKey(v, '\x1b', io, w)
    assert.deepEqual(log.filter(x => x !== 'draw'), ['enter', 'esc'])
  })
})
