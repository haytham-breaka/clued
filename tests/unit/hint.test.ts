// Hint lines fitted to a narrow box: whole pieces go, the least needed first, and nothing is cut mid-word.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { cells, clipWords, fitHint, keepWithin } from '../../app/text.ts'
import type { Hint } from '../../app/text.ts'

const working: Hint = { lead: [{ text: 'Claude is working…', keep: 9 }, { text: ' you can still send messages', keep: 2 }], tips: [{ text: 'Esc interrupts', keep: 8 }, { text: 'Ctrl+G to play', keep: 7 }], gap: ' ' }
const idle: Hint = { lead: [{ text: 'Message Claude', keep: 9 }], tips: [{ text: '/ commands', keep: 5 }, { text: 'Alt+Enter new line', keep: 3 }, { text: 'Esc cancels a reply', keep: 4 }] }

describe('fitHint', () => {
  test('room for all of it: as written', () => {
    assert.equal(fitHint(working, 200), 'Claude is working… you can still send messages (Esc interrupts · Ctrl+G to play)')
    assert.equal(fitHint(idle, 200), 'Message Claude   (/ commands · Alt+Enter new line · Esc cancels a reply)')
  })

  test('narrow: the least needed piece goes first, whole; Esc and Ctrl+G stay longest', () => {
    // The 100-column window of the usability eval: 68 cells inside the box.
    assert.equal(fitHint(working, 68), 'Claude is working… (Esc interrupts · Ctrl+G to play)')
    assert.equal(fitHint(working, 40), 'Claude is working… (Esc interrupts)')
    assert.equal(fitHint(working, 20), 'Claude is working…')
    assert.equal(fitHint(idle, 68), 'Message Claude   (/ commands · Esc cancels a reply)')
    assert.equal(fitHint(idle, 50), 'Message Claude   (/ commands)')
    assert.equal(fitHint(idle, 20), 'Message Claude')
  })

  test('never wider than the room, and never a word cut in two', () => {
    for (let w = 1; w <= 90; w++)
      for (const h of [working, idle]) {
        const s = fitHint(h, w)
        assert.ok(cells(s) <= w, `${w}: ${s}`)
        const bare = (t: string) => t.split(/[\s()]+/).map(x => x.replace(/…$/, '')).filter(Boolean)
        const words = bare(fitHint(h, 200))
        for (const word of bare(s)) assert.ok(words.includes(word), `${w}: “${word}” in ${s}`)
      }
  })

  test('no tips: the lead alone; its first piece, cut at a word, when even that is too long', () => {
    assert.equal(fitHint({ lead: [{ text: 'Setup: ↑↓ choose', keep: 9 }, { text: ' · Enter install', keep: 5 }, { text: ' · Esc back to chat', keep: 8 }], tips: [] }, 36), 'Setup: ↑↓ choose · Esc back to chat')
    assert.equal(fitHint({ lead: [{ text: 'Type to search your messages', keep: 9 }], tips: [] }, 16), 'Type to search…')
  })
})

describe('clipWords and keepWithin', () => {
  test('clipWords cuts at a space, without a dangling separator', () => {
    assert.equal(clipWords('short', 10), 'short')
    assert.equal(clipWords('Claude is working · Esc', 19), 'Claude is working…')
    assert.equal(clipWords('Unbreakable', 5), '')
  })

  test('keepWithin drops the least kept (the later of equals) until it fits; Infinity stays', () => {
    const items = [{ width: 10, keep: Infinity }, { width: 25, keep: 1 }, { width: 13, keep: 6 }, { width: 9, keep: 7 }, { width: 11, keep: 8 }]
    assert.deepEqual(keepWithin(items, 100), [true, true, true, true, true])
    assert.deepEqual(keepWithin(items, 45), [true, false, true, true, true])
    assert.deepEqual(keepWithin(items, 31), [true, false, false, true, true])
    assert.deepEqual(keepWithin(items, 3), [true, false, false, false, false])
    assert.deepEqual(keepWithin([{ width: 5, keep: 2 }, { width: 5, keep: 2 }], 6), [true, false])
    assert.deepEqual(keepWithin([{ width: 5, keep: 2 }, { width: 5, keep: 2 }], 11, 1), [true, true])
  })
})
