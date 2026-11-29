import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { GAME_HINT_MS, HINT_PLAYS, HINT_TEXT, hintAllowed, hintDelay, hintLines, IDLE_MS, isTyping, nextHint } from '../../app/game-hint.ts'
import type { HintNow, HintWait } from '../../app/game-hint.ts'

const T0 = 1_000_000
/** Claude working since T0, you idle with an empty box, nothing open, hints on. */
const at = (now: number, over: Partial<HintNow> = {}): HintNow => ({ now, working: true, asking: false, viewOpen: false, hasText: false, lastKeyAt: T0, plays: 0, off: false, delayMs: GAME_HINT_MS, ...over })
/** Steps the wait through these moments, as the app does as it draws. */
const run = (moments: HintNow[], w: HintWait = null) => moments.reduce<HintWait>((acc, n) => nextHint(acc, n), w)
const shown = (w: HintWait) => w?.phase === 'shown'

describe('the game hint: timing', () => {
  test('a wait starts when Claude starts working; the hint shows only once the delay is over', () => {
    let w = nextHint(null, at(T0))
    assert.deepEqual(w, { since: T0, phase: 'waiting' })
    w = nextHint(w, at(T0 + GAME_HINT_MS - 1))
    assert.equal(w?.phase, 'waiting')
    w = nextHint(w, at(T0 + GAME_HINT_MS))
    assert.ok(shown(w))
    assert.equal(w?.since, T0)
  })

  test('no wait while Claude is not working, and the turn ending ends it (the hint goes)', () => {
    assert.equal(nextHint(null, at(T0, { working: false })), null)
    const w = run([at(T0), at(T0 + GAME_HINT_MS)])
    assert.ok(shown(w))
    assert.equal(nextHint(w, at(T0 + GAME_HINT_MS + 10, { working: false })), null)
  })

  test('at most once per wait: once gone it stays gone until the next wait', () => {
    let w = run([at(T0), at(T0 + GAME_HINT_MS)])
    // Claude asks something: gone.
    w = nextHint(w, at(T0 + GAME_HINT_MS + 100, { asking: true }))
    assert.equal(w?.phase, 'spent')
    // The question answered, Claude still working: not again.
    w = nextHint(w, at(T0 + 10 * GAME_HINT_MS))
    assert.equal(w?.phase, 'spent')
    // The next wait shows it again.
    w = nextHint(w, at(T0 + 11 * GAME_HINT_MS, { working: false }))
    w = run([at(T0 + 12 * GAME_HINT_MS), at(T0 + 13 * GAME_HINT_MS)], w)
    assert.ok(shown(w))
  })

  test('the delay from CLUED_GAME_HINT_MS, else 15 s', () => {
    assert.equal(GAME_HINT_MS, 15_000)
    assert.equal(hintDelay({}), GAME_HINT_MS)
    assert.equal(hintDelay({ CLUED_GAME_HINT_MS: '500' }), 500)
    assert.equal(hintDelay({ CLUED_GAME_HINT_MS: '0' }), 0)
    assert.equal(hintDelay({ CLUED_GAME_HINT_MS: '' }), GAME_HINT_MS)
    assert.equal(hintDelay({ CLUED_GAME_HINT_MS: 'soon' }), GAME_HINT_MS)
    assert.equal(hintDelay({ CLUED_GAME_HINT_MS: '-5' }), GAME_HINT_MS)
  })
})

describe('the game hint: typing', () => {
  const due = T0 + GAME_HINT_MS
  test('typing: text in the box and a key within IDLE_MS', () => {
    assert.ok(isTyping(at(due, { hasText: true, lastKeyAt: due - 100 })))
    assert.ok(!isTyping(at(due, { hasText: true, lastKeyAt: due - IDLE_MS })))
    assert.ok(!isTyping(at(due, { hasText: false, lastKeyAt: due })), 'an empty box is not typing')
  })

  test('not while you type; text left in the box for a while does not hold it back', () => {
    let w = run([at(T0), at(due, { hasText: true, lastKeyAt: due - 1000 })])
    assert.equal(w?.phase, 'waiting')
    w = nextHint(w, at(due - 1000 + IDLE_MS, { hasText: true, lastKeyAt: due - 1000 }))
    assert.ok(shown(w))
  })

  test('starting to type takes it away for this wait', () => {
    let w = run([at(T0), at(due)])
    w = nextHint(w, at(due + 2000, { hasText: true, lastKeyAt: due + 2000 }))
    assert.equal(w?.phase, 'spent')
    // The message sent, the box empty again: still gone.
    w = nextHint(w, at(due + 60_000, { lastKeyAt: due + 3000 }))
    assert.equal(w?.phase, 'spent')
  })

  test('an empty box with keys pressed (scrolling, clicks) is not typing: it stays', () => {
    const w = run([at(T0), at(due), at(due + 500, { lastKeyAt: due + 400 })])
    assert.ok(shown(w))
  })
})

describe('the game hint: views, plays, off', () => {
  const due = T0 + GAME_HINT_MS
  test('not while a view is open; the game opening takes it away', () => {
    assert.ok(!hintAllowed(at(due, { viewOpen: true })))
    let w = run([at(T0), at(due, { viewOpen: true })])
    assert.equal(w?.phase, 'waiting')
    w = nextHint(w, at(due + 100))
    assert.ok(shown(w))
    w = nextHint(w, at(due + 200, { viewOpen: true }))
    assert.equal(w?.phase, 'spent')
  })

  test('not while Claude asks', () => {
    assert.equal(run([at(T0), at(due, { asking: true })])?.phase, 'waiting')
  })

  test(`after ${HINT_PLAYS} runs played, never`, () => {
    assert.equal(HINT_PLAYS, 3)
    assert.ok(shown(run([at(T0), at(due, { plays: HINT_PLAYS - 1 })])))
    assert.equal(run([at(T0), at(due, { plays: HINT_PLAYS })])?.phase, 'waiting')
    assert.equal(run([at(T0), at(due, { plays: 10 })])?.phase, 'waiting')
  })

  test('turned off: never, and turning it off while shown takes it away', () => {
    assert.equal(run([at(T0), at(due, { off: true })])?.phase, 'waiting')
    const w = run([at(T0), at(due), at(due + 10, { off: true })])
    assert.equal(w?.phase, 'spent')
  })
})

describe('the game hint: its line', () => {
  test('a gap, then ✦ and the words opening the game, and a ✕ turning hints off', () => {
    let opened = 0
    let off = 0
    const lines = hintLines(() => opened++, () => off++)
    assert.equal(lines.length, 2)
    assert.deepEqual(lines[0], [])
    const line = lines[1]!
    assert.equal(line.map(s => s.text).join(''), `    ✦ ${HINT_TEXT}   ✕`)
    assert.equal(HINT_TEXT, 'Waiting? Ctrl+G to play Comet while Claude works')
    line.find(s => s.text === HINT_TEXT)!.action!()
    line.find(s => s.text === '✦ ')!.action!()
    assert.equal(opened, 2)
    line.find(s => s.text === '✕')!.action!()
    assert.equal(off, 1)
    assert.equal(hintLines(() => {}, () => {}, 2)[1]![0]!.text, '  ')
  })
})
