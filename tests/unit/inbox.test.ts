import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyBoard, keyOf, raiseTopic, settleTurn, stripTag, tagIds } from '../../hooks/model.ts'
import { answerGist, assignParts, lostRepliesAsked, hasMarks, inbox, lostRepliesPrompt, matches, partId, partPrints, preview, questionOf, questionsOf, readByTime, REPLY_GUIDE, splitAnswer, STALE_MS, stripMarks, topicOfKey, unmarkedTo } from '../../app/inbox.ts'
import { chatLines, foldedUpdates, revealPart } from '../../app/chat.ts'
import type { ChatCtx } from '../../app/chat.ts'
import type { Turn } from '../../app/session.ts'
import type { Board, Topic } from '../../types/index.d.ts'

const NOW = 1_700_000_000_000

function turn(text: string, extra: Partial<Turn> = {}): Turn {
  return { key: keyOf(text), text, at: NOW, steps: [], live: '', pending: '', isDone: true, isOpen: false, ...extra }
}
const topic = (id: string, keys: string[], status: Topic['status'], extra: Partial<Topic> = {}): Topic => ({ id, title: id, threadId: 0, status, messageKeys: keys, updatedAt: NOW, ...extra })
const boardOf = (...topics: Topic[]): Board => ({ ...emptyBoard(), topics })

describe('reply marks', () => {
  test('hasMarks and stripMarks', () => {
    assert.equal(hasMarks('<<reply T1>>\nhi'), true)
    assert.equal(hasMarks('say <<reply T1>> inline'), false)
    assert.equal(stripMarks('<<reply T1>>\nhi\n\n\n\n<<reply T2,T3>>\nthere'), 'hi\n\nthere')
    assert.match(REPLY_GUIDE, /<<reply T43>>/)
  })
  test('splitAnswer splits at marks; text before the first mark goes to the fallback', () => {
    const parts = splitAnswer('Intro\n<<reply t1>>\nOne\n<<reply T2, T3>>\nTwo\n<<reply nonsense>>\nThree\n<clued>{}</clued>', ['T9'])
    assert.deepEqual(parts, [
      { to: ['T9'], text: 'Intro' },
      { to: ['T1'], text: 'One' },
      { to: ['T2', 'T3'], text: 'Two' },
      { to: ['T9'], text: 'Three' },
    ])
  })
  test('a numbered question names its message and remembers which', () => {
    assert.deepEqual(splitAnswer('<<reply T90.2>>\nThe second one.', []), [{ to: ['T90'], text: 'The second one.', subs: ['T90.2'] }])
    assert.deepEqual(splitAnswer('', ['T1']), [])
  })
})

describe('asking again for replies that never arrived', () => {
  test('one message names them all, and how to write each', () => {
    assert.equal(lostRepliesPrompt(['T3']), 'Your reply to T3 never reached the app: it shows no answer to it. Write it again now as reply text, in a part starting with <<reply T3>>.')
    assert.match(lostRepliesPrompt(['T2', 'T5']), /^Your replies to T2, T5 never reached the app: it shows no answer to them\. Write each of them again now as reply text, each in its own part/)
    // Read back from the session file: the ids it asked for, and nothing for other text.
    assert.deepEqual(lostRepliesAsked(lostRepliesPrompt(['T2', 'T5'])), ['T2', 'T5'])
    assert.deepEqual(lostRepliesAsked(lostRepliesPrompt(['T3'])), ['T3'])
    assert.equal(lostRepliesAsked('Your reply to this message (T3) never reached the app: it shows no answer.'), undefined)
  })
})

describe('the gist of an answer', () => {
  test('its first sentence, without the words that restate your message, cut to fit', () => {
    assert.equal(answerGist('What port does server.toml use?', 'The port in server.toml is 8137. It is set on line 3.', 30), '8137.')
    assert.equal(answerGist('Who is the maintainer?', 'Done: the maintainer named in the README is **Dana Reyes**.', 40), 'named in the README is Dana Reyes.')
    // Nothing restated: the sentence as it is; too long: cut.
    assert.equal(answerGist('Set nails to 100.', 'I set nails to 100 in stock.csv, up from 120.', 20), 'I set nails to 100…')
    // A request: the thing it changed stays, as a label.
    assert.equal(answerGist('Set workers in server.toml to 8.', 'Done: workers in server.toml is now 6, per your correction.', 32), 'workers: now 6, per your correc…')
    assert.equal(answerGist('Set the tax rate in pricing.py to 0.2.', 'The tax rate in pricing.py is now 0.2.', 40), 'tax rate: now 0.2.')
    // Everything restated: the last word stays.
    assert.equal(answerGist('workers is 8?', 'workers is 8.', 20), '8.')
  })
  test('kept per message, reply and width: a change to any of them gives its own gist', () => {
    assert.equal(answerGist('What port?', 'The port is 8137. More.', 30), '8137.')
    assert.equal(answerGist('What port?', 'The port is 8137. More.', 30), '8137.')
    assert.equal(answerGist('What port?', 'The port is 9000. More.', 30), '9000.')
    assert.equal(answerGist('What host?', 'The port is 8137. More.', 30), 'The port is 8137.')
    assert.equal(answerGist('What port?', 'The port is 8137 on every machine here.', 10), '8137 on e…')
  })
})

describe('questions', () => {
  test('questionsOf lists them only when there are several', () => {
    assert.deepEqual(questionsOf('What is it? And why is it here? ok?'), ['What is it?', 'And why is it here?'])
    assert.deepEqual(questionsOf('Just one question here?'), [])
  })
  test('questionOf: the last sentence, when it asks', () => {
    assert.equal(questionOf('Done.\n- **Shall I** go on?'), 'Shall I go on?')
    assert.equal(questionOf('Is it? No, it is done.'), undefined)
    assert.equal(questionOf('```\nwhat?\n```'), undefined)
  })
  test('preview makes one plain line', () => {
    assert.equal(preview('# Title\n- **bold** and `code` [link](https://example.com)\n```\ncode\n```\n<clued>{}</clued>'), 'Title bold and code link')
    assert.equal(preview('Here: ![sales](/tmp/s.png) and ![](/tmp/x.png)'), 'Here: [image: sales] and [image: image]')
    assert.equal(preview('x'.repeat(100), 10), 'xxxxxxxxx…')
    // Inside code, and within words, the marks are the text: a home path, a snake_case name.
    assert.equal(preview('The list is in `~/tinytodo.json`, set by `load_file`.'), 'The list is in ~/tinytodo.json, set by load_file.')
    assert.equal(preview('Use snake_case, ~~not this~~, and _this_ or __that__.'), 'Use snake_case, not this, and this or that.')
  })
  test('matches needs every word, any case', () => {
    assert.equal(matches('Fix the Login bug', 'login fix'), true)
    assert.equal(matches('Fix the Login bug', 'logout'), false)
    assert.equal(matches('anything', '  '), true)
  })
})

describe('assignParts', () => {
  test('unmarked text answers the messages since the last answer that its tag lists', () => {
    const a = turn('first', { topicId: 'T1' })
    const b = turn('second', { topicId: 'T2', answer: 'Both done.', tagged: ['T1', 'T2'] })
    const c = turn('third', { topicId: 'T3', answer: '<<reply T3>>\nThird.' })
    assignParts([a, b, c], emptyBoard())
    assert.deepEqual(b.parts, [{ to: ['T1', 'T2'], text: 'Both done.', id: `${b.key}:0` }])
    assert.deepEqual(c.parts?.map(p => p.to), [['T3']])
    assert.equal(a.parts, undefined)
  })
  test('else only the latest of them, never all of them for being open', () => {
    const ids = ['T1', 'T2', 'T3']
    assert.deepEqual(unmarkedTo(ids, ['T2', 'T9', 'T2']), ['T2'])
    // No tag, or one that lists only older topics: the latest message, as "leave the line out" means.
    assert.deepEqual(unmarkedTo(ids, undefined), ['T3'])
    assert.deepEqual(unmarkedTo(ids, ['T9']), ['T3'])
    assert.deepEqual(unmarkedTo([], ['T1']), [])
    const a = turn('first', { topicId: 'T1' })
    const b = turn('second', { topicId: 'T2', answer: 'Done.' })
    assignParts([a, b], emptyBoard())
    assert.deepEqual(b.parts?.map(p => p.to), [['T2']])
  })
  test('the final answer is split on its own: its unmarked text is not the last mid-turn part\'s', () => {
    const a = turn('count', { topicId: 'T1' })
    const b = turn('add it', { topicId: 'T2', early: ['<<reply T1>>\nThere are 7.'], answer: 'Which amount should it be?', tagged: ['T2'] })
    assignParts([a, b], emptyBoard())
    assert.deepEqual(b.parts?.map(p => [p.id, p.to, p.text]), [[`${b.key}:0`, ['T1'], 'There are 7.'], [`${b.key}:1`, ['T2'], 'Which amount should it be?']])
  })
  test('early replies come first, the same words twice get their own ids, follow-ups answer their messages', () => {
    const a = turn('yes', { topicId: 'T1', early: ['<<reply T1>>\nEarly.'], answer: '<<reply T1>>\nFinal.' })
    const b = turn('yes', { topicId: 'T2', answer: 'Again.' })
    const f = turn('', { key: 'follow-1', followUp: [b.key], answer: 'Agent done.' })
    const r = turn('[clued reaction] 👍', { reaction: '👍' })
    assignParts([a, b, f, r], emptyBoard())
    assert.deepEqual(a.parts?.map(p => [p.id, p.text]), [[`${a.key}:0`, 'Early.'], [`${a.key}:1`, 'Final.']])
    assert.equal(b.parts?.[0]!.id, `${b.key}~1:0`)
    assert.deepEqual(f.parts?.[0]!.to, ['T2'])
    assert.equal(partId(b, 0), `${b.key}~1:0`)
    assert.equal(partId(r, 3), `${r.key}:3`)
  })
  test('a message without its own id uses the topic holding it', () => {
    const a = turn('old message', { answer: 'Answer.' })
    const board = boardOf(topic('T7', [a.key], 'done'))
    assignParts([a], board)
    assert.deepEqual(a.parts?.[0]!.to, ['T7'])
    assert.equal(topicOfKey(board, a.key), 'T7')
    assert.equal(topicOfKey(board, 'nope'), undefined)
  })
})

describe('inbox', () => {
  const live = (extra: Partial<Parameters<typeof inbox>[3] & object> = {}) => ({ isWorking: false, busy: new Set<string>(), now: NOW, ...extra })

  test('unread parts, and questions waiting on you', () => {
    const a = turn('which one', { topicId: 'T1', answer: 'A or B. Which do you want?', durationMs: 2000 })
    const board = boardOf(topic('T1', [a.key], 'me'))
    assignParts([a], board)
    const box = inbox([a], board, new Set(), live())
    assert.equal(box.unread.length, 1)
    assert.equal(box.unread[0]!.preview, 'A or B. Which do you want?')
    assert.deepEqual(box.waiting.map(w => w.question), ['Which do you want?'])
    assert.equal(box.messages[0]!.state, 'me')
    assert.equal(box.messages[0]!.event, 'replied')
    assert.equal(box.messages[0]!.updatedAt, NOW + 2000)
    assert.equal(inbox([a], board, new Set([a.parts![0]!.id!])).unread.length, 0)
  })

  test('a waiting topic whose part asks nothing shows the preview', () => {
    const a = turn('do it', { topicId: 'T1', answer: 'Check the result.' })
    const board = boardOf(topic('T1', [a.key], 'me'))
    assignParts([a], board)
    assert.equal(inbox([a], board, new Set()).waiting[0]!.question, 'Check the result.')
  })

  test('every message state', () => {
    const working = turn('working on it', { topicId: 'T1', isDone: false })
    const st = (t: Turn[], b: Board, l = live()) => {
      assignParts(t, b)
      return inbox(t, b, new Set(), l).messages.find(m => m.turn === t[0])!
    }
    assert.equal(st([working], boardOf(topic('T1', [working.key], 'claude', { isProvisional: true }))).state, 'claude')
    const owes = turn('owes', { topicId: 'T1', answer: 'On it.' })
    assert.equal(st([owes], boardOf(topic('T1', [owes.key], 'claude'))).state, 'progress')
    const done = turn('finished', { topicId: 'T1', answer: 'Done.' })
    assert.equal(st([done], boardOf(topic('T1', [done.key], 'done'))).state, 'done')
    const failed = turn('broke', { topicId: 'T1', error: 'boom' })
    assert.equal(st([failed], boardOf(topic('T1', [failed.key], 'claude', { isProvisional: true }))).state, 'failed')
    const none = turn('silence', { topicId: 'T1' })
    assert.equal(st([none], boardOf(topic('T1', [none.key], 'claude', { isProvisional: true }))).state, 'none')
    const lost = turn('lost one', { topicId: 'T1' })
    assert.equal(st([lost], boardOf(topic('T1', [lost.key], 'done'))).state, 'lost')
    const reacted = turn('thanks', { topicId: 'T1' })
    assert.equal(st([reacted], boardOf(topic('T1', [reacted.key], 'done')), live({ reacted: new Set([reacted.key]) })).state, 'done')
    const agent = turn('agent on it', { topicId: 'T1' })
    assert.equal(st([agent], boardOf(topic('T1', [agent.key], 'claude', { isProvisional: true })), live({ busy: new Set([agent.key]) })).state, 'progress')
  })

  test('a question your next message was taken to answer is being worked on while Claude works, not waiting to start', () => {
    const asked = turn('should done take text?', { topicId: 'T3', answer: 'Want me to catch errors too?' })
    const board = boardOf(topic('T3', [asked.key], 'claude', { answerGuessed: true }))
    assignParts([asked], board)
    const m = inbox([asked], board, new Set(), live({ isWorking: true, now: NOW + STALE_MS + 1 })).messages[0]!
    assert.equal(m.state, 'progress')
    assert.equal(m.active, true)
    assert.equal(m.stale, undefined)
    // Not a guess: Claude working on something else isn't on it.
    const owes = boardOf(topic('T3', [asked.key], 'claude'))
    assert.equal(inbox([asked], owes, new Set(), live({ isWorking: true })).messages[0]!.active, undefined)
  })

  test('in progress with nothing working on it for a while is stale', () => {
    const owes = turn('owes', { topicId: 'T1', answer: 'On it.' })
    const board = boardOf(topic('T1', [owes.key], 'claude'))
    assignParts([owes], board)
    assert.equal(inbox([owes], board, new Set(), live({ now: NOW + STALE_MS + 1 })).messages[0]!.stale, true)
    assert.equal(inbox([owes], board, new Set(), live({ now: NOW + STALE_MS + 1, isWorking: true })).messages[0]!.stale, undefined)
  })

  test('active: Claude\'s turn is on it now, or an agent is; then it is never stale', () => {
    const msg = (m: ReturnType<typeof inbox>) => m.messages[0]!
    // Not answered yet, while Claude works: active; once nothing runs, not.
    const working = turn('working', { topicId: 'T1', isDone: false })
    const wBoard = boardOf(topic('T1', [working.key], 'claude', { isProvisional: true }))
    assert.equal(msg(inbox([working], wBoard, new Set(), live({ isWorking: true }))).active, true)
    assert.equal(msg(inbox([working], wBoard, new Set(), live())).active, undefined)
    // Answered, still owed: active while an agent is on it, however long ago it last moved.
    const owes = turn('owes', { topicId: 'T1', answer: 'On it.' })
    const board = boardOf(topic('T1', [owes.key], 'claude'))
    assignParts([owes], board)
    const busy = msg(inbox([owes], board, new Set(), live({ busy: new Set([owes.key]), now: NOW + STALE_MS + 1 })))
    assert.equal(busy.state, 'progress')
    assert.equal(busy.active, true)
    assert.equal(busy.stale, undefined)
    // Claude working on something else is not working on it: neither active nor stale.
    const other = msg(inbox([owes], board, new Set(), live({ isWorking: true, now: NOW + STALE_MS + 1 })))
    assert.equal(other.active, undefined)
    assert.equal(other.stale, undefined)
    // Nothing on it, for a while: stale (waiting for Claude), not active.
    const idle = msg(inbox([owes], board, new Set(), live({ now: NOW + STALE_MS + 1 })))
    assert.equal(idle.active, undefined)
    assert.equal(idle.stale, true)
    // Done is never active, even while Claude works.
    const done = turn('finished', { topicId: 'T2', answer: 'Done.' })
    const dBoard = boardOf(topic('T2', [done.key], 'done'))
    assignParts([done], dBoard)
    assert.equal(msg(inbox([done], dBoard, new Set(), live({ isWorking: true }))).active, undefined)
  })

  test('history from before the app: the next answer is the reply', () => {
    const a = turn('old question')
    const b = turn('old follow', { answer: 'Old answer.' })
    assignParts([a, b], emptyBoard())
    const box = inbox([a, b], emptyBoard(), new Set())
    assert.ok(box.messages.every(m => m.state === 'done' && m.replyId === b.parts![0]!.id))
  })

  test('reactions, follow-ups and commands are not listed; newest first, ties keep the later on top', () => {
    const a = turn('one', { topicId: 'T1' })
    const b = turn('two', { topicId: 'T2' })
    const r = turn('[clued reaction] 👍', { reaction: '👍' })
    const c = turn('/cost')
    const f = turn('', { key: 'follow-x', followUp: [a.key] })
    const box = inbox([a, b, r, c, f], emptyBoard(), new Set())
    assert.deepEqual(box.messages.map(m => m.turn.text), ['two', 'one'])
  })

  test('in progress first, then in queue (in the order sent), then the rest newest first', () => {
    const old = turn('old done', { topicId: 'T1', answer: 'Done.' })
    const agent = turn('agent on it', { topicId: 'T2', answer: 'Started.', at: NOW + 1 })
    const cur = turn('working on', { topicId: 'T3', at: NOW + 2, isDone: false })
    const q1 = turn('queued one', { topicId: 'T4', at: NOW + 3, queued: true, isDone: false })
    const q2 = turn('queued two', { topicId: 'T5', at: NOW + 4, queued: true, isDone: false })
    // Newest activity of all, but done: it goes after.
    const board = boardOf(topic('T1', [old.key], 'done', { updatedAt: NOW + 60_000 }), topic('T2', [agent.key], 'claude'))
    assignParts([old, agent, cur, q1, q2], board)
    const box = inbox([old, agent, cur, q1, q2], board, new Set(), live({ isWorking: true, busy: new Set([agent.key]) }))
    assert.deepEqual(box.messages.map(m => [m.turn.text, m.active ? 'in progress' : m.queued ? 'in queue' : m.state]), [
      ['working on', 'in progress'],
      ['agent on it', 'in progress'],
      ['queued one', 'in queue'],
      ['queued two', 'in queue'],
      ['old done', 'done'],
    ])
    // Once Claude stops working, nothing is in queue.
    assert.ok(!inbox([old, agent, cur, q1, q2], board, new Set(), live()).messages.some(m => m.queued))
  })

  test('owed with nothing on it ("waiting") comes after in queue and before the answered ones, however old', () => {
    const owed = turn('owed long ago', { topicId: 'T1', answer: 'On it.' })
    const done = turn('answered later', { topicId: 'T2', answer: 'Done.', at: NOW + 1 })
    const board = boardOf(topic('T1', [owed.key], 'claude'), topic('T2', [done.key], 'done', { updatedAt: NOW + 60_000 }))
    assignParts([owed, done], board)
    const box = inbox([owed, done], board, new Set(), live({ now: NOW + STALE_MS + 120_000 }))
    assert.deepEqual(box.messages.map(m => [m.turn.text, m.stale ? 'waiting' : m.state]), [
      ['owed long ago', 'waiting'],
      ['answered later', 'done'],
    ])
  })

  test('while Claude works, only messages not answered yet are in progress, not old ones answered without naming them', () => {
    const thanked = turn('thanks', { topicId: 'T1' })
    const lost = turn('lost one', { topicId: 'T2', at: NOW + 1 })
    const later = turn('later', { topicId: 'T3', at: NOW + 2, answer: '<<reply T3>>\nLater.' })
    const now = turn('new one', { topicId: 'T4', at: NOW + 3, isDone: false })
    const board = boardOf(topic('T1', [thanked.key], 'done'), topic('T2', [lost.key], 'done'), topic('T3', [later.key], 'done'), topic('T4', [now.key], 'claude', { isProvisional: true }))
    const all = [thanked, lost, later, now]
    assignParts(all, board)
    const box = inbox(all, board, new Set(), live({ isWorking: true, reacted: new Set([thanked.key]) }))
    assert.deepEqual(box.messages.filter(m => m.active).map(m => m.turn.text), ['new one'])
    assert.deepEqual(Object.fromEntries(box.messages.map(m => [m.turn.text, m.state])), { thanks: 'done', 'lost one': 'lost', later: 'done', 'new one': 'claude' })
  })

  test('an agent working for a follow-up merged into a request works on the request too: in progress, not "not started"', () => {
    const ask = turn('add a demo video', { topicId: 'T1', answer: '<<reply T1>>\nWill do.' })
    const go = turn('start it now', { topicId: 'T2', at: NOW + 1, answer: '<<reply T2>>\nStarted.' })
    const other = turn('something else', { topicId: 'T3', at: NOW + 2, answer: '<<reply T3>>\nLater.' })
    const board = boardOf(topic('T1', [ask.key, go.key], 'claude'), topic('T3', [other.key], 'claude'))
    assignParts([ask, go, other], board)
    const box = inbox([ask, go, other], board, new Set(), live({ busy: new Set([go.key]) }))
    const by = Object.fromEntries(box.messages.map(m => [m.turn.text, m.active ? 'active' : m.state]))
    assert.deepEqual(by, { 'add a demo video': 'active', 'start it now': 'active', 'something else': 'progress' })
  })

  test('a status change long after the reply is a status event', () => {
    const a = turn('later', { topicId: 'T1', answer: 'Reply.' })
    const board = boardOf(topic('T1', [a.key], 'done', { updatedAt: NOW + 60_000 }))
    assignParts([a], board)
    assert.equal(inbox([a], board, new Set()).messages[0]!.event, 'status')
    const quiet = turn('quiet', { topicId: 'T1' })
    assert.equal(inbox([quiet], boardOf(topic('T1', [quiet.key], 'claude', { isProvisional: true })), new Set()).messages[0]!.event, 'sent')
  })

  test('a merged message needs a part of its own: "same_as" alone, with a part naming only the topic it joined, is lost', () => {
    const a = turn('first', { topicId: 'T1', answer: 'First reply.' })
    const b = turn('more', { topicId: 'T2', answer: '<<reply T1>>\nCovers both.' })
    const board = boardOf(topic('T1', [a.key, b.key], 'done'))
    assignParts([a, b], board)
    const m = inbox([a, b], board, new Set()).messages.find(x => x.turn === b)!
    assert.equal(m.state, 'lost')
    assert.equal(m.replyId, undefined)
  })

  test('once it has one, a later report on the topic it joined is its reply (a closing report may name either)', () => {
    const a = turn('make it blue', { topicId: 'T1', answer: 'On it.' })
    const b = turn('and bigger', { topicId: 'T2', answer: '<<reply T2>>\nBigger too, then.' })
    const done = turn('', { key: 'follow-1', followUp: [a.key], answer: '<<reply T1>>\nDone: blue and bigger.' })
    const board = boardOf(topic('T1', [a.key, b.key], 'done'))
    assignParts([a, b, done], board)
    const m = inbox([a, b, done], board, new Set()).messages.find(x => x.turn === b)!
    assert.equal(m.state, 'done')
    assert.equal(m.replyId, done.parts![0]!.id)
  })
})

describe('a follow-up merged into a topic that waits on you', () => {
  test('waits too only when its own latest reply asks something', () => {
    const first = turn('Add a reorder check; ask me the threshold first.', { topicId: 'T1', answer: 'Which threshold?', parts: [{ to: ['T1'], text: 'Which threshold should it use?' }] })
    const follow = (text: string) => turn('Meanwhile, which host does the server bind to?', { topicId: 'T2', answer: text, parts: [{ to: ['T2'], text }] })
    // Claude's tag merged T2 into T1, whose question is still open.
    const board = boardOf(topic('T1', [first.key, keyOf('Meanwhile, which host does the server bind to?')], 'me'))
    const state = (ts: Turn[]) => Object.fromEntries(inbox(ts, board, new Set()).messages.map(m => [m.turn.text.slice(0, 5), m.state]))
    assert.deepEqual(state([first, follow('It binds to 127.0.0.1.')]), { 'Add a': 'me', Meanw: 'done' })
    // Its own reply asks something: it waits on you as well.
    assert.deepEqual(state([first, follow('There are two hosts. Which one do you mean?')]), { 'Add a': 'me', Meanw: 'me' })
  })

  test('a reply that asked, answered by a later message linked to it: the reply that finished it is the gist', () => {
    // "Add needs_reorder" asked for the threshold; "8." (Claude's tag: about T1) was the answer, and its
    // reply did the work. Under the ✓, "→ I haven't written it yet…" read as still waiting (2026-12-01).
    const ask = 'I have not written it yet: which threshold should it use?'
    const first = turn('Add a function needs_reorder.', { topicId: 'T1', answer: ask, parts: [{ to: ['T1'], text: ask, id: 'p1' }] })
    const other = turn('How many customers?', { topicId: 'T2', answer: 'Seven.', parts: [{ to: ['T2'], text: 'Seven.', id: 'p2' }] })
    const eight = turn('8.', { topicId: 'T3', answer: 'Added needs_reorder with a threshold of 8.', parts: [{ to: ['T3'], text: 'Added needs_reorder with a threshold of 8.', id: 'p3' }] })
    const turns = [first, other, eight]
    const board = (s1: Topic['status']) => boardOf(topic('T1', [first.key], s1), topic('T2', [other.key], 'done'), topic('T3', [eight.key], 'done'))
    const mine = { [eight.key]: { key: first.key, who: 'me' as const } }
    const of = (b: Board, links = {}) => inbox(turns, b, new Set(), undefined, links).messages.find(m => m.turn === first)!
    assert.deepEqual(of(board('done'), mine).settledBy, { id: 'p3', text: 'Added needs_reorder with a threshold of 8.' })
    // The reply it links to stays the one that asked (a click on the message goes there).
    assert.equal(of(board('done'), mine).replyId, 'p1')
    // ↩ reply on Claude's question part links it the same way.
    assert.equal(of(board('done'), { [eight.key]: { key: first.key, who: 'claude' as const, anchor: 'part:p1' } }).settledBy?.id, 'p3')
    // Still waiting on you, no link, or a reply that asked nothing: the reply itself.
    assert.equal(of(board('me'), mine).settledBy, undefined)
    assert.equal(of(board('done')).settledBy, undefined)
    assert.equal(of(board('done'), { [other.key]: { key: first.key, who: 'claude' as const, anchor: 'claude:x' } }).settledBy, undefined)
    const told = turn('Add a function needs_reorder.', { topicId: 'T1', answer: 'Added it.', parts: [{ to: ['T1'], text: 'Added it.', id: 'p1' }] })
    assert.equal(inbox([told, other, eight], board('done'), new Set(), undefined, mine).messages.find(m => m.turn === told)!.settledBy, undefined)
    // A link from an earlier message to a later one is no answer to it.
    const back = inbox([eight, first], board('done'), new Set(), undefined, { [eight.key]: { key: first.key, who: 'me' as const } })
    assert.equal(back.messages.find(m => m.turn === first)!.settledBy, undefined)
  })

  test('askedBy names the messages whose reply asked, whatever the replies say', () => {
    const first = turn('Add a discount function.', { topicId: 'T1', answer: 'Done. Should I fix member_price?', parts: [{ to: ['T1'], text: 'Done. Should I fix member_price?' }] })
    // The follow-up's reply asks the same question again: it is still the first message's question.
    const follow = turn('Reject negative percentages too.', { topicId: 'T2', answer: 'Done. Should I fix member_price?', parts: [{ to: ['T2'], text: 'Done. Should I fix member_price?' }] })
    const state = (askedBy: string[]) => Object.fromEntries(inbox([first, follow], boardOf(topic('T1', [first.key, follow.key], 'me', { askedBy })), new Set()).messages.map(m => [m.turn.text.slice(0, 5), m.state]))
    assert.deepEqual(state([first.key]), { 'Add a': 'me', Rejec: 'done' })
    // A question the follow-up's reply raised is the follow-up's, not the first message's.
    assert.deepEqual(state([follow.key]), { 'Add a': 'done', Rejec: 'me' })
  })
})

describe('an unread part folded out of sight', () => {
  const noop = () => {}
  const draw = (turns: Turn[], unread: Set<string>) => chatLines({
    turns, kept: { board: emptyBoard(), reactions: {}, links: {} }, isResultsOnly: false, cwd: '/tmp/w', now: NOW, spin: '⠋',
    toggle: noop, reply: noop, replying: new Set(), react: noop, jump: noop, copy: noop, hover: '', unread, waiting: new Set(),
    messageOf: () => undefined, replyOf: () => undefined, isLost: () => false, chainOf: () => 0, openChain: noop, askAgain: noop, work: 'folded', poke: noop,
    isWorking: false, agentName: () => undefined, openAgent: noop, setRead: noop, dismiss: noop,
  } as ChatCtx, 100)
  // Two agents report on the same message, one after the other: the chat folds the first under the
  // second, as you had read it (Turn.folds), then marked it unread again. Words meant for you sit
  // before the second's bubble: not one right after the other, so they fold (adjacent, they'd be one bubble).
  const setup = () => {
    const ask = turn('run the agents', { topicId: 'T1', answer: 'Both are running.' })
    const one = turn('', { key: 'follow-a1', followUp: [ask.key], answer: 'The README PR is reopened.', folds: true })
    const two = turn('', { key: 'follow-a2', followUp: [ask.key], answer: 'The second agent is done.', steps: [{ tool: { id: 's1', name: 'Bash', input: {} }, said: 'The report is at https://ci.example.dev/r/1', result: 'ok' }] })
    const turns = [ask, one, two]
    const board = boardOf(topic('T1', [ask.key], 'done'))
    assignParts(turns, board)
    return { turns, board, one, two }
  }

  test('it stays in Unread though the chat draws no anchor for it (the bug: a click went nowhere)', () => {
    const { turns, board, one, two } = setup()
    assert.equal(foldedUpdates(turns).foldedInto.get(one), two)
    const read = new Set([partId(turns[0]!, 0), partId(two, 0)])
    const { unread } = inbox(turns, board, read)
    assert.deepEqual(unread.map(u => u.id), ['follow-a1:0'])
    assert.equal(draw(turns, new Set(['follow-a1:0'])).anchors['part:follow-a1:0'], undefined)
  })

  test('revealPart opens the fold it is in, so the jump finds it', () => {
    const { turns, two } = setup()
    assert.equal(revealPart(turns, 'follow-a1:0'), true)
    assert.equal(two.showUpdates, true)
    const out = draw(turns, new Set(['follow-a1:0']))
    assert.equal(typeof out.anchors['part:follow-a1:0'], 'number')
    assert.ok(out.lines.some(l => l.map(sp => sp.text).join('').includes('▾ hide 1 earlier update')))
  })

  test('a part shown already is left as it is; ids from before parts had theirs still match', () => {
    const { turns, two } = setup()
    assert.equal(revealPart(turns, 'follow-a2:0'), true)
    assert.equal(two.showUpdates, undefined)
    const old = turn('', { key: 'old', answer: 'x', parts: [{ to: [], text: 'x' }] })
    assert.equal(revealPart([old], 'old:0'), true)
  })

  test('a stale id no turn holds: nothing to go to (the app marks it read and says so)', () => {
    const { turns } = setup()
    assert.equal(revealPart(turns, 'follow-gone:0'), false)
    assert.ok(turns.every(t => !t.showUpdates))
  })
})

describe('read state that survives a change of ids', () => {
  const follow = (key: string, at: number, answer: string): Turn => turn('', { key, at, answer, followUp: ['k'] })
  test('partPrints: the same words give the same print whatever the id, and each repeat its own', () => {
    const live = [follow('follow-mwvb6pob', NOW, '<<reply T1>>\nDone.'), follow('follow-b1', NOW + 1, '<<reply T1>>\nDone.'), follow('follow-b2', NOW + 2, '<<reply T1>>\nAll  tests\npass.')]
    const resumed = [follow('follow-b0', NOW, '<<reply T1>>\nDone.'), follow('follow-b1', NOW + 1, '<<reply T1>>\nDone.'), follow('follow-b2', NOW + 2, '<<reply T1>>\nAll tests pass.')]
    assignParts(live, emptyBoard())
    assignParts(resumed, emptyBoard())
    const a = partPrints(live)
    const b = partPrints(resumed)
    assert.deepEqual([...a.values()], [...b.values()])
    // The second "Done." is not the first: a new one stays unread.
    assert.notEqual(a.get('follow-mwvb6pob:0'), a.get('follow-b1:0'))
    assert.equal(a.get('follow-mwvb6pob:0'), b.get('follow-b0:0'))
  })
  test('readByTime: parts read under a time key are found in the update that began last before it', () => {
    const at = 1_795_000_000_000
    const turns = [follow('follow-b6txj58po', at, '<<reply T1>>\nOne.\n\n<<reply T2>>\nTwo.'), follow('follow-a1', at + 600_000, 'Later.')]
    assignParts(turns, emptyBoard())
    const key = (ms: number, i: number) => `follow-${ms.toString(36)}:${i}`
    assert.deepEqual(readByTime(turns, [key(at + 1500, 1), key(at + 300_000, 0), key(at - 60_000, 0), 'follow-b6txj58po:0', 'follow-zzzzzzzzz:0', key(at + 601_000, 0), key(at + 2000, 5)], at + 3_600_000), ['follow-b6txj58po:1', 'follow-a1:0'])
  })
})

// The two failures the 2026-11-30 eval found in `burst` (eval/RESULTS.md): eight messages before Claude's first
// reply, then answers whose replies the board took as given. The texts are the runs' own.
describe('the burst runs of 2026-11-30', () => {
  const texts = [
    "What's the tax rate in pricing.py?",
    'Set workers in server.toml to 8.',
    'How many customers are in customers.json?',
    'Add a FREE_SHIPPING_OVER constant to pricing.py, but ask me which amount first.',
    'Who is the maintainer named in the README?',
    'In stock.csv, set nails to 100.',
    'Sorry, workers should be 6, not 8.',
    'For the third thing I sent you: how many of them are from Germany?',
  ]
  /** As app/main.ts: each message raises a topic; parts written mid-turn settle what their own tag lists; the final answer settles the rest. */
  function play(early: string[], final: string) {
    let board = emptyBoard()
    const turns = texts.map((text, i) => {
      const raised = raiseTopic(board, { text, key: keyOf(text), replyTo: null }, NOW + i)
      board = raised.board
      return turn(text, { topicId: raised.topicId })
    })
    const last = turns.at(-1)!
    for (const e of early) {
      board = { ...settleTurn({ ...board, turnTopics: [] }, e, NOW + 10, { flat: true, partial: true }).board, turnTopics: board.turnTopics }
      last.early = [...(last.early ?? []), stripTag(e)]
    }
    board = settleTurn(board, final, NOW + 20, { flat: true }).board
    Object.assign(last, { answer: stripTag(final), tagged: tagIds(final) })
    assignParts(turns, board)
    const box = inbox(turns, board, new Set(), { isWorking: false, busy: new Set(), now: NOW + 30 })
    return { box, state: Object.fromEntries(box.messages.map(m => [m.topicId, m.state])) }
  }

  test('A r6: a final answer with no marks, its tag listing T4 and T6, settles only those; the six others are asked for again', () => {
    const final = "I haven't added `FREE_SHIPPING_OVER` yet, and `pricing.py` is unchanged. What amount should it be? You can reply with any number.\n\n<clued>{\"topics\":[{\"id\":\"T4\",\"title\":\"Add FREE_SHIPPING_OVER constant\",\"status\":\"me\"},{\"id\":\"T6\",\"title\":\"Set nails stock to 100\",\"status\":\"done\"}]}</clued>"
    // The harness saw this answer with nothing before it, and filed it under all eight: nothing was missing.
    const { box, state } = play([], final)
    assert.deepEqual(state, { T1: 'lost', T2: 'lost', T3: 'lost', T4: 'me', T5: 'lost', T6: 'done', T7: 'lost', T8: 'lost' })
    // Waiting on you: T4's question, in the answer filed under T4 and T6 alone.
    assert.deepEqual(box.waiting.map(w => w.part.to), [['T4', 'T6']])
    // In the app the run had a reply part before it; the final answer still goes to its tag's topics.
    const withEarly = play(['<<reply T6>>\nDone: nails in `stock.csv` are now **100** (was 120).\n\n<<reply T4>>\n`pricing.py` is still unchanged, waiting on your amount.'], final)
    assert.deepEqual(withEarly.state, state)
  })

  test('Ashort r3: the final question about T4, after a mid-turn reply to T3, is T4\'s and waits on you', () => {
    const { box, state } = play(
      ['<<reply T3>>\n`customers.json` has 7 customers.\n<clued>{"topics":[{"id":"T3","title":"Count customers in customers.json","status":"done"}]}</clued>'],
      "I haven't added `FREE_SHIPPING_OVER` to `pricing.py` yet, because the question about the amount went unanswered. What amount should it be? You can reply with any number, for example 50, 100 or 200.\n<clued>{\"topics\":[{\"id\":\"T4\",\"title\":\"Add FREE_SHIPPING_OVER constant\",\"status\":\"me\"}]}</clued>",
    )
    assert.deepEqual(state, { T1: 'lost', T2: 'lost', T3: 'done', T4: 'me', T5: 'lost', T6: 'lost', T7: 'lost', T8: 'lost' })
    assert.equal(box.messages.find(m => m.topicId === 'T3')!.replyText, '`customers.json` has 7 customers.')
    assert.deepEqual(box.waiting.map(w => [w.part.to, w.part.text.slice(0, 25)]), [[["T4"], "I haven't added `FREE_SHI"]])
  })

  test('A r3: the Germany question tagged same_as T3, with no part of its own, is lost, not answered by the customer count', () => {
    const { box, state } = play(
      [
        '<<reply T1>>\nThe tax rate in `pricing.py` is **0.19 (19%)**.\n<clued>{"topics":[{"id":"T1","title":"Tax rate in pricing.py","status":"done"}]}</clued>',
        '<<reply T3>>\n`customers.json` has **7 customers**.\n<clued>{"topics":[{"id":"T3","title":"Customer count","status":"done"}]}</clued>',
        '<<reply T6>>\nDone: nails in `stock.csv` are now **100** (was 120).\n<clued>{"topics":[{"id":"T6","title":"Set nails stock to 100","status":"done"}]}</clued>\n\n<<reply T4>>\nBefore I add `FREE_SHIPPING_OVER` to `pricing.py`, what amount should it be?\n\n<clued>{"topics":[{"id":"T1","title":"Tax rate in pricing.py","status":"done"},{"id":"T2","title":"Set server workers","status":"done"},{"id":"T3","title":"Customer count","status":"done"},{"id":"T4","title":"Free shipping threshold constant","status":"me"},{"id":"T5","title":"README maintainer","status":"done"},{"id":"T6","title":"Set nails stock to 100","status":"done"},{"id":"T7","title":"Workers corrected to 6","status":"done","same_as":"T2"},{"id":"T8","title":"Customers from Germany","status":"done","same_as":"T3"}]}</clued>',
      ],
      '<<reply T2>>\nDone: `workers` in `server.toml` is set to **6**, not 8, because you corrected the number afterwards. It was 4 before.\n\n<<reply T5>>\nThe maintainer named in the README is **Rana Okafor**.\n\n<<reply T7>>\nDone: your correction is applied, and `workers` in `server.toml` is now **6**.\n\n<clued>{"topics":[{"id":"T2","title":"Set server workers","status":"done"},{"id":"T5","title":"README maintainer","status":"done"},{"id":"T7","title":"Workers corrected to 6","status":"done","same_as":"T2"}]}</clued>',
    )
    assert.equal(state.T8, 'lost')
    assert.equal(box.messages.find(m => m.topicId === 'T8')!.replyId, undefined)
    // The others have parts of their own: T7 merged into T2 too, and its own part answers it.
    assert.deepEqual(Object.entries(state).filter(([, v]) => v === 'lost').map(([k]) => k), ['T8'])
  })
})
