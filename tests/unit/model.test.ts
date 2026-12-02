import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  tagReactions,
  CHAIN_BUDGET,
  CHAIN_TAIL,
  chainNote,
  ACTIVE_MS,
  activeThreads,
  answerOfBlock,
  briefFor,
  chainOf,
  chains,
  clipName,
  counts,
  describeThread,
  emptyBoard,
  firstLine,
  ASKED_LINE,
  flatBrief,
  QUOTE_MAX,
  QUOTE_MIN,
  QUOTES_BUDGET,
  QUOTES_SHOWN,
  guessStatus,
  isAsking,
  keyOf,
  KEEP_MS,
  lastAnswerIn,
  parseTag,
  prune,
  raiseTopic,
  proposalOf,
  PROPOSAL_MAX,
  reactionPrompt,
  reactionSignal,
  reactionText,
  rootOf,
  settleTurn,
  stripTag,
  threadOfMessage,
  threadsOfAnswer,
  threadTree,
  topicsOf,
} from '../../hooks/model.ts'
import type { Board, Thread } from '../../types/index.d.ts'

const NOW = 1_700_000_000_000
const tag = (o: unknown) => `<clued>${JSON.stringify(o)}</clued>`

/** A board with topics raised from these messages, each unsorted (sent to Main). */
function raised(...texts: string[]): Board {
  let b = emptyBoard()
  for (const text of texts) b = raiseTopic(b, { text, key: keyOf(text), replyTo: null }, NOW).board
  return b
}

describe('keys and lines', () => {
  test('keyOf is stable, ignores surrounding space, differs by text', () => {
    assert.equal(keyOf('hello'), keyOf('  hello \n'))
    assert.notEqual(keyOf('hello'), keyOf('hellO'))
    assert.match(keyOf(''), /^[0-9a-z]+$/)
  })
  test('firstLine cuts to the first line and the length', () => {
    assert.equal(firstLine('one\ntwo'), 'one')
    assert.equal(firstLine('abcdefgh', 5), 'abcd…')
    assert.equal(firstLine('', 5), '')
  })
  test('clipName cuts at a word when it can', () => {
    assert.equal(clipName('short'), 'short')
    assert.equal(clipName('a rather long thread name'), 'a rather long…')
    assert.equal(clipName('abcdefghijklmnopqrstuvwxyz'), 'abcdefghijklmno…')
    assert.equal(clipName('  spaced   out  '), 'spaced out')
  })
})

describe('the tag', () => {
  test('stripTag drops whole and half-streamed tags, old and new names', () => {
    assert.equal(stripTag(`Hi ${tag({ topics: [] })}`), 'Hi')
    assert.equal(stripTag('Hi <threadline>{}</threadline> there'), 'Hi\nthere')
    assert.equal(stripTag('Hi <clued>{"topics":['), 'Hi')
  })
  test('parseTag reads topics, statuses, threads and names', () => {
    const t = parseTag(`x ${tag({ topics: [{ id: 'T1', title: ' A title ', status: 'me', thread: '#2', same_as: 'T0', about: 'T0' }, { id: 'T2', status: 'bogus', thread: 'new' }, { id: 3 }, null, { id: 'T4', title: '  ' }], threads: { '#2': 'Some name', '3': 5 } })}`)
    assert.deepEqual(t, {
      topics: [
        { id: 'T1', title: 'A title', status: 'me', same_as: 'T0', about: 'T0', thread: 2, n: 0 },
        { id: 'T2', title: undefined, status: undefined, same_as: undefined, about: undefined, thread: 'new', n: 0 },
        { id: 'T4', title: undefined, status: undefined, same_as: undefined, about: undefined, thread: undefined, n: 0 },
      ],
      threads: { '2': 'Some name' },
    })
  })
  test('parseTag: no tag, bad JSON, no topics', () => {
    assert.equal(parseTag('no tag'), null)
    assert.equal(parseTag('<clued>{bad</clued>'), null)
    assert.deepEqual(parseTag('<clued>{}</clued>'), { topics: [], threads: {} })
  })
  test('guessStatus: a question waits on the user', () => {
    assert.equal(guessStatus('Shall I?'), 'me')
    assert.equal(guessStatus('Done.'), 'done')
  })
})

describe('raising and settling topics', () => {
  test('raiseTopic files a provisional topic waiting on Claude', () => {
    const { board, topicId, threadId } = raiseTopic(emptyBoard(), { text: 'Fix the bug', key: 'k1', replyTo: null }, NOW)
    assert.equal(topicId, 'T1')
    assert.equal(threadId, 0)
    assert.deepEqual(board.topics[0], { id: 'T1', title: 'Fix the bug', threadId: 0, status: 'claude', messageKeys: ['k1'], isProvisional: true, updatedAt: NOW })
    assert.equal(board.nextTopic, 2)
    assert.deepEqual(board.turnTopics, ['T1'])
  })

  test('flat settling sets titles and statuses, and never makes threads', () => {
    const b = raised('one', 'two')
    const { board, nowWaiting } = settleTurn(b, `Which?\n${tag({ topics: [{ id: 'T1', title: 'First', status: 'me' }] })}`, NOW + 1, { flat: true })
    assert.equal(board.threads.length, 0)
    assert.equal(board.topics[0]!.title, 'First')
    assert.equal(board.topics[0]!.status, 'me')
    // Left out of the tag: the guess from the answer (it asks, so me).
    assert.equal(board.topics[1]!.status, 'me')
    assert.equal(board.topics[1]!.isProvisional, undefined)
    assert.deepEqual(nowWaiting.map(t => t.id), ['T1', 'T2'])
    assert.deepEqual(board.turnTopics, [])
    assert.equal(board.answers.at(-1)!.text, 'Which?')
  })

  test('every tag in a text settles its topics, a later tag\'s status over an earlier one\'s', () => {
    // One text, two reply parts, a tag each: the second tag's topic (not raised this turn) settles too.
    const two = `<<reply T2>>\nOn it.\n${tag({ topics: [{ id: 'T2', status: 'claude' }, { id: 'T3', status: 'done' }] })}\n\n<<reply T1>>\nThat one is done.\n${tag({ topics: [{ id: 'T1', status: 'done' }, { id: 'T2', status: 'done' }] })}`
    const b = { ...raised('one', 'two', 'three'), turnTopics: [] }
    const { board } = settleTurn(b, two, NOW + 1, { flat: true })
    assert.deepEqual(board.topics.map(t => [t.id, t.status]), [['T1', 'done'], ['T2', 'done'], ['T3', 'done']])
    // Within one tag, two entries for a topic: waiting on you still wins.
    const one = settleTurn(raised('x'), `Hm.\n${tag({ topics: [{ id: 'T1', status: 'me' }, { id: 'T1', status: 'done' }] })}`, NOW, { flat: true })
    assert.equal(one.board.topics[0]!.status, 'me')
    // A tag that can't be read doesn't lose the others.
    const bad = settleTurn({ ...raised('y'), turnTopics: [] }, `<clued>{bad</clued>\n<clued>${JSON.stringify({ topics: [{ id: 'T1', status: 'me' }] })}</clued>`, NOW, { flat: true })
    assert.equal(bad.board.topics[0]!.status, 'me')
    assert.deepEqual(parseTag(`${tag({ topics: [{ id: 'T1' }], threads: { '1': 'One' } })} ${tag({ topics: [{ id: 'T2' }], threads: { '2': 'Two' } })}`)?.topics.map(t => [t.id, t.n]), [['T1', 0], ['T2', 1]])
  })

  test('the tag\'s "me" is trusted, with or without a question mark', () => {
    // Claude often says a topic still waits on you in a reply about something else.
    const { board } = settleTurn(raised('x'), `All set.\n${tag({ topics: [{ id: 'T1', status: 'me' }] })}`, NOW, { flat: true })
    assert.equal(board.topics[0]!.status, 'me')
    assert.deepEqual(board.topics[0]!.askedBy, [keyOf('x')])
    // Left out of the tag, the guess still reads the text.
    assert.equal(settleTurn(raised('y'), 'All set.', NOW, { flat: true }).board.topics[0]!.status, 'done')
  })

  test('a follow-up\'s "done" does not settle the question of the topic it continues', () => {
    const asked = settleTurn(raised('Add a discount function'), `Done. Should I fix member_price?\n${tag({ topics: [{ id: 'T1', status: 'me' }] })}`, NOW, { flat: true }).board
    const b = raiseTopic(asked, { text: 'Round it to cents.', key: 'k2', replyTo: null }, NOW + 1).board
    const after = (entries: unknown[]) => settleTurn(b, `Rounded.\n${tag({ topics: entries })}`, NOW + 2, { flat: true }).board.topics
    const merged = after([{ id: 'T2', status: 'done', same_as: 'T1' }])
    assert.deepEqual(merged.map(t => [t.id, t.status]), [['T1', 'me']])
    // Still the first message's question: the follow-up isn't asked anything.
    assert.deepEqual(merged[0]!.askedBy, [keyOf('Add a discount function')])
    // The topic's own entry decides, in either order.
    assert.equal(after([{ id: 'T2', status: 'done', same_as: 'T1' }, { id: 'T1', status: 'done' }])[0]!.status, 'done')
    assert.equal(after([{ id: 'T1', status: 'done' }, { id: 'T2', status: 'done', same_as: 'T1' }])[0]!.status, 'done')
    assert.equal(after([{ id: 'T1', status: 'me' }, { id: 'T2', status: 'done', same_as: 'T1' }])[0]!.status, 'me')
    // The old question settled and the follow-up's reply asks a new one: it is the follow-up's.
    const fresh = after([{ id: 'T1', status: 'done' }, { id: 'T2', status: 'me', same_as: 'T1' }])[0]!
    assert.equal(fresh.status, 'me')
    assert.deepEqual(fresh.askedBy, ['k2'])
    // Once nothing waits on you, askedBy goes.
    assert.equal(after([{ id: 'T2', status: 'done', same_as: 'T1' }, { id: 'T1', status: 'done' }])[0]!.askedBy, undefined)
  })

  test('a question under a made-up id waits on the topic it grew from', () => {
    // "T1-discount": the id's start names the topic.
    const a = settleTurn(raised('Add a fee', 'What port?'), `Added. Should I fix the discount?\n${tag({ topics: [{ id: 'T1', status: 'done' }, { id: 'T2', status: 'done' }, { id: 'T1-discount', status: 'me' }] })}`, NOW, { flat: true }).board
    assert.deepEqual(a.topics.map(t => [t.id, t.status]), [['T1', 'me'], ['T2', 'done']])
    // A new id: the reply mark above the question names it.
    const text = `<<reply T1>>\nOne.\n\n<<reply T2>>\nTwo. Should I fix the test?\n${tag({ topics: [{ id: 'T1', status: 'done' }, { id: 'T2', status: 'done' }, { id: 'T3', status: 'me' }] })}`
    assert.deepEqual(settleTurn(raised('one', 'two'), text, NOW, { flat: true }).board.topics.map(t => t.status), ['done', 'me'])
    // No mark: the turn's only topic; with several and no mark, nobody (it can't tell).
    assert.equal(settleTurn(raised('one'), `Should I?\n${tag({ topics: [{ id: 'T1', status: 'done' }, { id: 'T9', status: 'me' }] })}`, NOW, { flat: true }).board.topics[0]!.status, 'me')
    assert.deepEqual(settleTurn(raised('one', 'two'), `Should I?\n${tag({ topics: [{ id: 'T1', status: 'done' }, { id: 'T2', status: 'done' }, { id: 'T9', status: 'me' }] })}`, NOW, { flat: true }).board.topics.map(t => t.status), ['done', 'done'])
    // No question at all: nothing to attach.
    assert.equal(settleTurn(raised('one', 'two'), `Done.\n${tag({ topics: [{ id: 'T1', status: 'done' }, { id: 'T2', status: 'done' }, { id: 'T9', status: 'me' }] })}`, NOW, { flat: true }).board.topics[0]!.status, 'done')
  })

  test('a plain message guessed to answer a question: the tag confirms it, or the question is open again', () => {
    const asked = settleTurn(raised('Add a reorder check'), `Which threshold?\n${tag({ topics: [{ id: 'T1', status: 'me' }] })}`, NOW, { flat: true }).board
    // As app/main.ts submit() does for a plain message while one question is open.
    const guessed = { ...asked, topics: asked.topics.map(t => ({ ...t, status: 'claude' as const, answerGuessed: true as const })) }
    const b = raiseTopic(guessed, { text: 'What host?', key: 'k2', replyTo: null }, NOW + 1).board
    const settle = (entries: unknown[], opts = {}) => settleTurn(b, `It binds to 127.0.0.1.\n${tag({ topics: entries })}`, NOW + 2, { flat: true, ...opts }).board.topics
    // The tag leaves T1 out: the message was about something else.
    const open = settle([{ id: 'T2', status: 'done' }])
    assert.deepEqual(open.map(t => [t.id, t.status]), [['T1', 'me'], ['T2', 'done']])
    assert.equal(open[0]!.answerGuessed, undefined)
    assert.deepEqual(open[0]!.askedBy, [keyOf('Add a reorder check')])
    // The tag lists it, or links the message to it: the guess stands.
    assert.equal(settle([{ id: 'T1', status: 'done' }, { id: 'T2', status: 'done' }])[0]!.status, 'done')
    assert.equal(settle([{ id: 'T2', status: 'claude', about: 'T1' }])[0]!.status, 'claude')
    // A follow-up folded in with same_as only continues the subject: the question stays open.
    assert.equal(settle([{ id: 'T2', status: 'done', same_as: 'T1' }])[0]!.status, 'me')
    // A reply written mid-turn leaves the guess for the turn's last tag.
    const mid = settle([{ id: 'T2', status: 'done' }], { partial: true })
    assert.equal(mid[0]!.status, 'claude')
    assert.equal(mid[0]!.answerGuessed, true)
  })

  test('same_as folds a provisional topic into the earlier one', () => {
    let b = settleTurn(raised('first'), `ok ${tag({ topics: [{ id: 'T1', status: 'done' }] })}`, NOW, { flat: true }).board
    b = raiseTopic(b, { text: 'more on that', key: 'k2', replyTo: null }, NOW).board
    const { board } = settleTurn(b, `ok ${tag({ topics: [{ id: 'T2', same_as: 'T1', status: 'claude' }] })}`, NOW + 5, { flat: true })
    assert.deepEqual(board.topics.map(t => t.id), ['T1'])
    assert.deepEqual(board.topics[0]!.messageKeys, [keyOf('first'), 'k2'])
    assert.equal(board.topics[0]!.status, 'claude')
  })

  test('threads: unsorted topics go to a new thread, then the recent one, then forks', () => {
    let b = raised('a')
    b = settleTurn(b, `ok ${tag({ topics: [{ id: 'T1', status: 'done', thread: 'new' }], threads: { '1': 'Alpha' } })}`, NOW).board
    assert.equal(b.threads.length, 1)
    assert.equal(b.threads[0]!.name, 'Alpha')
    assert.equal(b.threads[0]!.isUnnamed, undefined)
    // Two more: they join the most recent thread, which is then full.
    for (const text of ['b', 'c']) {
      b = raiseTopic(b, { text, key: keyOf(text), replyTo: null }, NOW).board
      b = settleTurn(b, 'ok', NOW + 1).board
    }
    assert.deepEqual(b.threads[0]!.topicIds, ['T1', 'T2', 'T3'])
    // A reply into the full thread forks a child.
    const r = raiseTopic(b, { text: 'd', key: 'kd', replyTo: 1 }, NOW + 2)
    assert.equal(r.threadId, 2)
    assert.equal(r.board.threads[1]!.parentId, 1)
    assert.equal(r.board.threads[1]!.name, 'Alpha 2')
    assert.equal(r.board.replies.kd, 2)
    // A reply to a thread that is gone stays unsorted.
    assert.equal(raiseTopic(b, { text: 'e', key: 'ke', replyTo: 99 }, NOW).threadId, 0)
    // Claude's pick of an existing thread is honoured.
    const s = settleTurn(raiseTopic(r.board, { text: 'f', key: 'kf', replyTo: null }, NOW + 3).board, `ok ${tag({ topics: [{ id: 'T5', thread: 2 }] })}`, NOW + 3)
    assert.equal(s.board.topics.find(t => t.id === 'T5')!.threadId, 2)
  })

  test('a merge that empties a thread drops it', () => {
    let b = raised('a')
    b = settleTurn(b, `ok ${tag({ topics: [{ id: 'T1', thread: 'new' }] })}`, NOW).board
    b = raiseTopic(b, { text: 'b', key: 'kb', replyTo: null }, NOW).board
    b = settleTurn(b, `ok ${tag({ topics: [{ id: 'T2', thread: 'new' }] })}`, NOW).board
    assert.equal(b.threads.length, 2)
    // T2 provisional again is not possible; make a provisional T3 in thread 2 and merge it into T1.
    b = raiseTopic({ ...b, threads: b.threads.map(t => (t.id === 2 ? { ...t, topicIds: [] } : t)) }, { text: 'c', key: 'kc', replyTo: 2 }, NOW).board
    const { board } = settleTurn(b, `ok ${tag({ topics: [{ id: 'T3', same_as: 'T1' }] })}`, NOW)
    assert.ok(!board.threads.some(t => t.id === 2))
  })
})

describe('reading the board', () => {
  const th = (id: number, extra: Partial<Thread> = {}): Thread => ({ id, name: `t${id}`, topicIds: [], createdAt: NOW + id, updatedAt: NOW + id, ...extra })
  const board: Board = {
    ...emptyBoard(),
    threads: [th(1, { topicIds: ['T1'] }), th(2, { parentId: 1, topicIds: ['T2'] }), th(3, { parentId: 2 }), th(4, { parentId: 99, updatedAt: NOW + 100 })],
    topics: [
      { id: 'T1', title: 'one', threadId: 1, status: 'done', messageKeys: ['k1'], updatedAt: NOW },
      { id: 'T2', title: 'two', threadId: 2, status: 'me', messageKeys: ['k2'], updatedAt: NOW },
    ],
    answers: [{ key: keyOf('Answer one'), text: 'Answer one', topicIds: ['T1'] }, { key: 'x', text: 'Answer two is long', topicIds: ['T2'] }],
  }
  test('roots, chains and the tree', () => {
    assert.equal(rootOf(board, 3)!.id, 1)
    assert.equal(rootOf(board, 4)!.id, 4)
    assert.equal(rootOf(board, 42), undefined)
    assert.deepEqual(chainOf(board, 3).map(t => t.id), [1, 2, 3])
    assert.deepEqual(chainOf(board, 42), [])
    assert.deepEqual(chains(board).map(c => c.root.id), [4, 1])
    assert.deepEqual(threadTree(board).map(x => [x.thread.id, x.depth]), [[4, 0], [1, 0], [2, 1], [3, 2]])
  })
  test('topics, counts, answers and messages', () => {
    assert.equal(topicsOf(board, 0).length, 2)
    assert.deepEqual(topicsOf(board, 2).map(t => t.id), ['T2'])
    assert.deepEqual(counts(board.topics), { claude: 0, me: 1, done: 1 })
    assert.equal(lastAnswerIn(board, 2)!.text, 'Answer two is long')
    assert.equal(threadOfMessage(board, 'k2'), 2)
    assert.equal(answerOfBlock(board, 'Answer one')!.text, 'Answer one')
    assert.equal(answerOfBlock(board, 'Answer two')!.text, 'Answer two is long')
    assert.equal(answerOfBlock(board, '<clued>{}</clued>'), undefined)
    assert.deepEqual(threadsOfAnswer(board, board.answers[1]!).map(t => t.id), [2])
    assert.equal(describeThread(board.threads[0]!), '#1 t1')
    assert.equal(isAsking(board, board.answers[1], 'no question'), true)
    assert.equal(isAsking(board, board.answers[0], 'Go on?'), true)
    assert.equal(isAsking(board, undefined, 'Fine.'), false)
    assert.deepEqual(activeThreads(board, NOW + ACTIVE_MS + 50).map(t => t.id), [4])
  })
  test('prune drops idle threads with their topics, answers and replies', () => {
    const p = prune({ ...board, replies: { k1: 1, k4: 4 }, turnTopics: ['T1', 'T9'] }, NOW + 100 + KEEP_MS - 1)
    assert.deepEqual(p.threads.map(t => t.id), [4])
    assert.equal(p.threads[0]!.parentId, undefined)
    assert.deepEqual(p.topics, [])
    assert.deepEqual(p.answers, [])
    assert.deepEqual(p.replies, { k4: 4 })
    assert.deepEqual(p.turnTopics, [])
  })
})

describe('notes for Claude', () => {
  test('flatBrief names the topic, the quotes and what is still open', () => {
    const b = raised('first thing', 'second')
    assert.equal(flatBrief(b, 'T2'), '[clued] This message is topic T2.\nStill open: T1 "first thing" (on Claude).')
    const one = flatBrief(emptyBoard(), 'T1', [{ who: 'claude', text: 'x'.repeat(700) }])
    assert.match(one, /replying to your message:\n> x+…$/)
    const two = flatBrief(emptyBoard(), 'T1', [{ who: 'me', text: 'a', topics: ['T3'] }, { who: 'claude', text: 'b' }])
    assert.match(two, /answering 2 of these messages at once/)
    assert.match(two, /\(your reply to T3\)\n> a/)
  })
  test('flatBrief: with a question waiting on the user, Claude is told not to ask it again elsewhere', () => {
    // Without that line Claude ended the reply to the next message with the same question, which then
    // read as that message waiting on you (2026-12-01 live eval).
    const b = raised('Add needs_reorder.', 'How many customers?')
    const asked = { ...b, topics: b.topics.map(t => (t.id === 'T1' ? { ...t, status: 'me' as const } : t)) }
    assert.equal(flatBrief(asked, 'T2'), `[clued] This message is topic T2.\nStill open: T1 "Add needs_reorder." (on user).\n${ASKED_LINE}`)
    assert.match(ASKED_LINE, /don't ask it again in a reply about something else/)
    // Only work still on Claude: no such line.
    assert.ok(!flatBrief(b, 'T2').includes(ASKED_LINE))
    // The message's own topic waiting is not "another" question.
    assert.ok(!flatBrief(asked, 'T1').includes(ASKED_LINE))
  })
  test('flatBrief keeps many long quotes short: one shared budget, at most 8 written out', () => {
    const one = flatBrief(emptyBoard(), 'T1', [{ who: 'claude', text: 'x'.repeat(700) }])
    assert.equal(one.match(/x/g)!.length, QUOTE_MAX)
    const many = flatBrief(emptyBoard(), 'T1', Array.from({ length: 20 }, (_, i) => ({ who: 'claude' as const, text: `${i}:` + 'y'.repeat(5000) })))
    assert.match(many, /answering 20 of these messages at once/)
    assert.match(many, /\(and 12 more, not quoted here\)$/)
    assert.equal(many.match(/^> \d+:/gm)!.length, QUOTES_SHOWN)
    assert.ok(many.length < QUOTES_SHOWN * QUOTE_MIN + 1000, `note is ${many.length} characters`)
    const four = flatBrief(emptyBoard(), 'T1', Array.from({ length: 4 }, () => ({ who: 'me' as const, text: 'z'.repeat(5000) })))
    assert.equal(four.match(/z/g)!.length, 4 * Math.min(QUOTE_MAX, QUOTES_BUDGET / 4))
  })
  test('chainNote: the request\'s first message, then its last few, in order, trimmed; why it is there', () => {
    assert.equal(chainNote([], 'far'), '')
    const short = chainNote([{ who: 'me', text: 'deploy the api on port 8137' }, { who: 'claude', text: 'Done: it listens on 8137.' }], 'compacted')
    assert.equal(short, [
      "Earlier in this request (the conversation was compacted since: this is the app's copy, in order):",
      '- You (its first message): deploy the api on port 8137',
      '- Claude: Done: it listens on 8137.',
    ].join('\n'))
    assert.match(chainNote([{ who: 'me', text: 'a' }], 'far'), /^Earlier in this request \(far back in the conversation/)
    // A long chain: the first, a gap, then the last CHAIN_TAIL, each trimmed, about CHAIN_BUDGET in all.
    const long = Array.from({ length: 12 }, (_, i) => ({ who: (i % 2 ? 'claude' : 'me') as 'me' | 'claude', text: `m${i} ${'x'.repeat(900)}` }))
    const note = chainNote(long, 'compacted')
    const lines = note.split('\n')
    assert.match(lines[1]!, /^- You \(its first message\): m0 x+…$/)
    assert.equal(lines[2], `- … ${11 - CHAIN_TAIL} more in between …`)
    assert.deepEqual(lines.slice(3).map(l => l.match(/^- (You|Claude): (m\d+)/)!.slice(1).join(' ')), ['You m6', 'Claude m7', 'You m8', 'Claude m9', 'You m10', 'Claude m11'])
    assert.ok(note.length < CHAIN_BUDGET + 400, `about the budget: ${note.length}`)
    // Line breaks inside a message are folded, so each piece is one line.
    assert.equal(chainNote([{ who: 'me', text: 'one\n\ntwo' }], 'far').split('\n')[1], '- You (its first message): one two')
  })
  test('briefFor: in a thread, quoting, and in Main with active threads', () => {
    let b = raised('a')
    b = settleTurn(b, `Answer A ${tag({ topics: [{ id: 'T1', thread: 'new' }] })}`, NOW).board
    b = raiseTopic(b, { text: 'b', key: 'kb', replyTo: null }, NOW).board
    b = settleTurn(b, `Answer B ${tag({ topics: [{ id: 'T2', thread: 'new' }] })}`, NOW).board
    const r = raiseTopic(b, { text: 'reply', key: 'kr', replyTo: 1 }, NOW)
    const inThread = briefFor(r.board, r.topicId, r.threadId, 1, NOW)
    assert.match(inThread, /a reply in thread #1/)
    assert.match(inThread, /Your last message in that thread:\n> Answer A/)
    assert.match(inThread, /Name these threads in your tag: #1, #2\./)
    assert.match(briefFor(r.board, r.topicId, r.threadId, 1, NOW, { who: 'me', text: 'q' }), /replying to their own message:\n> q/)
    const m = raiseTopic(b, { text: 'short', key: 'ks', replyTo: null }, NOW)
    const main = briefFor(m.board, m.topicId, 0, null, NOW, { who: 'claude', text: 'q' })
    assert.match(main, /sent to Main/)
    assert.match(main, /Likely thread: #2/)
    assert.match(main, /Threads active in the last 3 days:\n {2}#1 "a": T1 "a" \(done\)\n {2}#2 "b"/)
    assert.match(briefFor(raised('x'), 'T1', 0, null, NOW), /No threads are active/)
  })
})

describe('reactions', () => {
  test('signals', () => {
    assert.equal(reactionSignal('👍', true), 'go')
    assert.equal(reactionSignal('👍', false), 'fyi')
    assert.equal(reactionSignal('👎', false), 'stop')
    assert.equal(reactionSignal('❓', false), 'explain')
    assert.equal(reactionSignal('🎉', true), 'fyi')
  })
  test('reactionText reads both prefixes', () => {
    assert.equal(reactionText('[clued reaction] 👍 on x'), ' 👍 on x')
    assert.equal(reactionText('[threadline reaction]👎'), '👎')
    assert.equal(reactionText('plain'), undefined)
  })
  test('reactionPrompt says what the user wants', () => {
    assert.equal(reactionPrompt('go', '👍', 'Shall I?', ['T1', 'T2']), '[clued reaction] 👍 on your message “Shall I?”. The user is saying yes: go ahead as you proposed. Topics: T1, T2.')
    assert.match(reactionPrompt('explain', '❓', 'x', []), /Explain it again/)
    // The quote is the message as prose: no reply mark, tag or markdown.
    assert.equal(reactionPrompt('go', '👍', '<<reply T1>>\n**Shall** I?\n<clued>{}</clued>', []), '[clued reaction] 👍 on your message “Shall I?”. The user is saying yes: go ahead as you proposed.')
  })
  test('👎 on a proposal says no to it, quoting the proposal from the end of a long message', () => {
    const text = [
      '<<reply T4>>',
      `Marco Rossi has the highest balance, 1,240.50. ${'The other customers are well below that, and nothing in the file looks unusual. '.repeat(4)}`,
      '',
      '```py\nLOW_STOCK = 5\n```',
      '',
      'LOW_STOCK is 5 today, and three items sit at or below it. I would raise it to 10, so a reorder starts a week earlier. Want me to change it?',
      '<clued>{"topics":[{"id":"T4","status":"me"}]}</clued>',
    ].join('\n')
    const p = reactionPrompt('stop', '👎', text, ['T4'], { asking: true })
    assert.equal(
      p,
      '[clued reaction] 👎 on your message ending “LOW_STOCK is 5 today, and three items sit at or below it. I would raise it to 10, so a reorder starts a week earlier. Want me to change it?”. ' +
        "The user is saying no to what you proposed or asked there; it is about this message only, not an earlier reaction. Don't do it, and undo nothing unless they ask. " +
        'If that message also reported changes you made, the no may be about them instead: ask briefly which. Else ask briefly what they\'d prefer instead, or offer the alternative you\'d suggest. Leave the topic on them ("me"). Topics: T4.',
    )
    // Not the first line: that answers something else.
    assert.doesNotMatch(p, /Marco/)
    // On the same message as their 👍, it takes that back.
    assert.match(reactionPrompt('stop', '👎', 'Shall I?', [], { asking: true, liked: '👍' }), /no to what you proposed or asked there; it takes back their 👍 on this same message\. Don't do it/)
  })
  test('👎 on finished work: the result is not right; ask what is wrong', () => {
    const p = reactionPrompt('stop', '❌', `Done: added clamp_qty() to inventory.py, with tests. ${'x'.repeat(300)}`, ['T2'])
    assert.match(p, /^\[clued reaction\] ❌ on your message “Done: added clamp_qty\(\) to inventory\.py, with tests\. x+…”\. The user says this result isn't right; it is about this message only, not an earlier reaction\. Ask briefly what is wrong with it, and change or undo nothing until they say\. Topics: T2\.$/)
    assert.ok(p.length < 400)
  })
  test('proposalOf: the last question, with what leads up to it, about 300 characters at most', () => {
    assert.equal(proposalOf(''), '')
    assert.equal(proposalOf('Done.'), 'Done.')
    // No question: the last sentence, with those before it in its paragraph (and, while short, the paragraph above).
    assert.equal(proposalOf('Intro.\n\nI will use B. I start in an hour unless you say otherwise.'), 'Intro. I will use B. I start in an hour unless you say otherwise.')
    // A question followed by its options as a list: the question, then the options.
    assert.equal(proposalOf('Some context.\n\nWhich one do you want?\n\n- A, fast\n- B, safe'), 'Some context. Which one do you want? A, fast B, safe')
    // A question in quotes still ends a sentence that asks.
    assert.equal(proposalOf('First. Should I name it "fast?" Then more.'), 'First. Should I name it "fast?" Then more.')
    // Earlier sentences are dropped once they don't fit; one long question is cut at the end.
    const long = `${'Background sentence here. '.repeat(20)}Shall I go ahead?`
    assert.equal(proposalOf(long, 60), 'Background sentence here. Shall I go ahead?')
    assert.ok(proposalOf(long).length <= PROPOSAL_MAX)
    assert.equal(proposalOf(`Shall I ${'really '.repeat(80)}go?`).length, PROPOSAL_MAX)
    assert.match(proposalOf(`Shall I ${'really '.repeat(80)}go?`), /^Shall I really.*…$/)
    // A short question on its own takes the sentences before it from the paragraph above, for context.
    assert.equal(proposalOf('Intro here.\n\nI would use Decimal. It rounds half up.\n\nShould I make this change?'), 'I would use Decimal. It rounds half up. Should I make this change?')
    assert.equal(proposalOf(`${'Long context sentence number one. '.repeat(4)}\n\nShould I?`), 'Long context sentence number one. Long context sentence number one. Long context sentence number one. Long context sentence number one. Should I?')
    // A question earlier than the last two paragraphs is not the proposal.
    assert.equal(proposalOf('Is it on?\n\nIt is.\n\nAll done now.'), 'It is. All done now.')
  })
})

describe("tagReactions: Claude's own reactions in its tags", () => {
  test('at the top level: for the latest message', () => {
    assert.deepEqual(tagReactions('Done.\n<clued>{"react":"✅","topics":[{"id":"T1","status":"done"}]}</clued>'), [{ emoji: '✅' }])
  })
  test('on a topic (as Claude often writes it): for that topic', () => {
    assert.deepEqual(tagReactions('<clued>{"topics":[{"id":"T4","title":"Wrap-up thanks","status":"done","react":"👍"},{"id":"T2","status":"done"}]}</clued>'), [{ emoji: '👍', topicId: 'T4' }])
  })
  test('both, and in every tag of a text with several parts, in order', () => {
    const text = '<<reply T1>>\nA.\n<clued>{"topics":[{"id":"T1","status":"done","react":"✅"}]}</clued>\n<<reply T2>>\nB.\n<clued>{"react":"👍","topics":[{"id":"T2","status":"done","react":"🎉"}]}</clued>'
    assert.deepEqual(tagReactions(text), [{ emoji: '✅', topicId: 'T1' }, { emoji: '👍' }, { emoji: '🎉', topicId: 'T2' }])
  })
  test('only the reactions the guide lists; a topic with no id is for the latest message; a broken tag is skipped', () => {
    assert.deepEqual(tagReactions('<clued>{"react":"❤️","topics":[{"id":"T1","react":"🔥"}]}</clued>'), [])
    assert.deepEqual(tagReactions('<clued>{"topics":[{"react":"👀"}]}</clued>'), [{ emoji: '👀' }])
    assert.deepEqual(tagReactions('<clued>{"react":"✅",</clued> and <threadline>{"react":"👍"}</threadline>'), [{ emoji: '👍' }])
    assert.deepEqual(tagReactions('<clued>null</clued><clued>{"topics":"T1"}</clued>No tag.'), [])
  })
})
