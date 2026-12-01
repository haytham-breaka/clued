import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { ASK_MS, KeyProtocol, POP, PUSH, QUERY, keysMode, normalizeKey } from '../../app/keys.ts'
import type { Proc } from '../../app/keys.ts'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

describe('normalizeKey: kitty keys back to the bytes the app reads', () => {
  // [what it is, what the terminal sends, what the app reads]
  const TABLE: [string, string, string][] = [
    // The keys the app reads apart.
    ['Alt+Backspace (⌥⌫)', '\x1b[127;3u', '\x1b[127;3u'],
    ['Ctrl+Backspace', '\x1b[127;5u', '\x1b[127;5u'],
    ['Ctrl+Alt+Backspace', '\x1b[127;7u', '\x1b[127;5u'],
    ['Alt+Shift+Backspace', '\x1b[127;4u', '\x1b[127;3u'],
    ['Shift+Backspace', '\x1b[127;2u', '\x7f'],
    ['Backspace with Caps Lock', '\x1b[127;65u', '\x7f'],
    ['Alt+Backspace with Caps Lock', '\x1b[127;67u', '\x1b[127;3u'],
    // Esc, Enter, Tab.
    ['Esc', '\x1b[27u', '\x1b'],
    ['Shift+Esc', '\x1b[27;2u', '\x1b'],
    ['Alt+Esc', '\x1b[27;3u', '\x1b\x1b'],
    ['Enter (keypad-free)', '\x1b[13u', '\r'],
    ['Alt+Enter', '\x1b[13;3u', '\x1b\r'],
    ['Shift+Enter (kept apart: a new line)', '\x1b[13;2u', '\x1b[13;2u'],
    ['Shift+Enter with Caps Lock', '\x1b[13;66u', '\x1b[13;2u'],
    ['Shift+Enter, its release', '\x1b[13;2:3u', ''],
    ['Shift+Keypad Enter', '\x1b[57414;2u', '\x1b[13;2u'],
    ['Alt+Shift+Enter (as Alt+Enter)', '\x1b[13;4u', '\x1b\r'],
    ['Ctrl+Shift+Enter (as Enter)', '\x1b[13;6u', '\r'],
    ['Ctrl+Enter', '\x1b[13;5u', '\r'],
    // xterm's modifyOtherKeys (tmux with extended-keys): as the same key's CSI u.
    ['Shift+Enter (modifyOtherKeys)', '\x1b[27;2;13~', '\x1b[13;2u'],
    ['Alt+Enter (modifyOtherKeys)', '\x1b[27;3;13~', '\x1b\r'],
    ['Ctrl+Enter (modifyOtherKeys)', '\x1b[27;5;13~', '\r'],
    ['Ctrl+C (modifyOtherKeys)', '\x1b[27;5;99~', '\x03'],
    ['Shift+Enter with Caps Lock (modifyOtherKeys)', '\x1b[27;66;13~', '\x1b[13;2u'],
    ['Super+Enter (modifyOtherKeys)', '\x1b[27;9;13~', ''],
    ['Shift+Tab', '\x1b[9;2u', '\x1b[Z'],
    ['Alt+Tab', '\x1b[9;3u', '\x1b\t'],
    ['Ctrl+Tab', '\x1b[9;5u', '\t'],
    // Ctrl and a key.
    ['Ctrl+C', '\x1b[99;5u', '\x03'],
    ['Ctrl+C with Caps Lock', '\x1b[99;69u', '\x03'],
    ['Ctrl+C with Num Lock', '\x1b[99;133u', '\x03'],
    ['Ctrl+Shift+C', '\x1b[99;6u', '\x03'],
    ['Ctrl+W', '\x1b[119;5u', '\x17'],
    ['Ctrl+Z', '\x1b[122;5u', '\x1a'],
    ['Ctrl+G', '\x1b[103;5u', '\x07'],
    ['Ctrl+Space', '\x1b[32;5u', '\x00'],
    ['Ctrl+[', '\x1b[91;5u', '\x1b'],
    ['Ctrl+\\', '\x1b[92;5u', '\x1c'],
    ['Ctrl+]', '\x1b[93;5u', '\x1d'],
    ['Ctrl+/', '\x1b[47;5u', '\x1f'],
    ['Ctrl+8', '\x1b[56;5u', '\x7f'],
    ['Ctrl+1 (no control byte)', '\x1b[49;5u', '1'],
    ['Ctrl+é (no control byte)', '\x1b[233;5u', 'é'],
    // Alt and a key (Option as Esc+ or Meta).
    ['Alt+V', '\x1b[118;3u', '\x1bv'],
    ['Alt+B', '\x1b[98;3u', '\x1bb'],
    ['Alt+Shift+R', '\x1b[114;4u', '\x1bR'],
    ['Alt+Shift+1', '\x1b[49;4u', '\x1b!'],
    ['Alt+Shift+/', '\x1b[47;4u', '\x1b?'],
    ['Ctrl+Alt+C', '\x1b[99;7u', '\x1b\x03'],
    ['Shift+A', '\x1b[97;2u', 'A'],
    ['a with no modifiers', '\x1b[97u', 'a'],
    ['a, its modifier field empty', '\x1b[97;u', 'a'],
    // The keypad.
    ['Keypad 5', '\x1b[57404u', '5'],
    ['Keypad 0 with Num Lock', '\x1b[57399;129u', '0'],
    ['Keypad .', '\x1b[57409u', '.'],
    ['Keypad Enter', '\x1b[57414u', '\r'],
    ['Alt+Keypad Enter', '\x1b[57414;3u', '\x1b\r'],
    ['Keypad ←', '\x1b[57417u', '\x1b[D'],
    ['Alt+Keypad ←', '\x1b[57417;3u', '\x1b[1;3D'],
    ['Keypad Page Up', '\x1b[57421u', '\x1b[5~'],
    ['Ctrl+Keypad Delete', '\x1b[57426;5u', '\x1b[3;5~'],
    ['Keypad Home', '\x1b[57423u', '\x1b[H'],
    // Keys the app doesn't read.
    ['F13', '\x1b[57376u', ''],
    ['Left Shift alone', '\x1b[57441;2u', ''],
    ['Super+X (Cmd)', '\x1b[120;9u', ''],
    ['Hyper+X', '\x1b[120;17u', ''],
    ['a key released', '\x1b[97;1:3u', ''],
    ['a key repeated', '\x1b[97;1:2u', 'a'],
    ['with alternate keys', '\x1b[97:65;2u', 'A'],
    ['with text', '\x1b[97;1;97u', 'a'],
    // CSI keys (arrows, Delete, Home): as they come, only the locks taken off.
    ['Alt+←', '\x1b[1;3D', '\x1b[1;3D'],
    ['Alt+→', '\x1b[1;3C', '\x1b[1;3C'],
    ['Alt+← in iTerm2 without the protocol', '\x1b[1;9D', '\x1b[1;9D'],
    ['Ctrl+←', '\x1b[1;5D', '\x1b[1;5D'],
    ['← with Caps Lock', '\x1b[1;65D', '\x1b[D'],
    ['Alt+↑ with Caps Lock', '\x1b[1;67A', '\x1b[1;3A'],
    ['Delete with Num Lock', '\x1b[3;129~', '\x1b[3~'],
    ['Alt+Delete (⌥⌦)', '\x1b[3;3~', '\x1b[3;3~'],
    ['an arrow released', '\x1b[1;1:3A', ''],
    // Esc and a CSI key: Alt and it.
    ['ESC ← (Option as Meta)', '\x1b\x1b[D', '\x1b[1;3D'],
    ['ESC →', '\x1b\x1b[C', '\x1b[1;3C'],
    ['ESC ↑', '\x1b\x1b[A', '\x1b[1;3A'],
    ['ESC Delete', '\x1b\x1b[3~', '\x1b[3;3~'],
    // Anything else, as it is.
    ['←', '\x1b[D', '\x1b[D'],
    ['Delete', '\x1b[3~', '\x1b[3~'],
    ['Page Up', '\x1b[5~', '\x1b[5~'],
    ['Shift+Tab (legacy)', '\x1b[Z', '\x1b[Z'],
    ['focus in', '\x1b[I', '\x1b[I'],
    ['ESC DEL (Alt+Backspace, legacy)', '\x1b\x7f', '\x1b\x7f'],
    ['ESC b', '\x1bb', '\x1bb'],
    ['Esc', '\x1b', '\x1b'],
    ['text', 'hello', 'hello'],
    ['the paste start', '\x1b[200~', '\x1b[200~'],
  ]
  for (const [name, sent, read] of TABLE) {
    test(`${name}: ${JSON.stringify(sent)} → ${JSON.stringify(read)}`, () => {
      assert.equal(normalizeKey(sent), read)
    })
  }
})

describe('keysMode: CLUED_KEYS', () => {
  test('unset, auto or anything else asks; legacy or off never; kitty or on without asking', () => {
    assert.equal(keysMode({}), 'auto')
    assert.equal(keysMode({ CLUED_KEYS: 'auto' }), 'auto')
    assert.equal(keysMode({ CLUED_KEYS: 'what' }), 'auto')
    assert.equal(keysMode({ CLUED_KEYS: 'legacy' }), 'legacy')
    assert.equal(keysMode({ CLUED_KEYS: ' Off ' }), 'legacy')
    assert.equal(keysMode({ CLUED_KEYS: 'kitty' }), 'kitty')
    assert.equal(keysMode({ CLUED_KEYS: 'ON' }), 'kitty')
  })
})

/** A process to hand the protocol: its listeners, and what it was told to do. */
function fakeProc() {
  const listeners = new Map<string, Set<() => void>>()
  const killed: string[] = []
  const proc: Proc = {
    pid: 4242,
    on(event, f) {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event)!.add(f)
    },
    off(event, f) {
      listeners.get(event)?.delete(f)
    },
    kill(pid, signal) {
      killed.push(`${pid} ${signal}`)
    },
  }
  const emit = (event: string) => [...(listeners.get(event) ?? [])].forEach(f => f())
  const count = () => [...listeners.values()].reduce((n, s) => n + s.size, 0)
  return { proc, emit, killed, count }
}

function make(opts: { mode?: 'auto' | 'legacy' | 'kitty'; askMs?: number } = {}) {
  const written: string[] = []
  const p = fakeProc()
  const keys = new KeyProtocol({ write: s => written.push(s), proc: p.proc, ...opts })
  return { keys, written, ...p }
}

describe('KeyProtocol: asking the terminal', () => {
  test('it answers CSI ? u: the answer is skipped and the protocol goes on; its device attributes then go to the images', () => {
    const { keys, written } = make()
    keys.start()
    assert.deepEqual(written, [QUERY])
    assert.equal(keys.isAsking, true)
    assert.equal(keys.reply('\x1b[?0u\x1b[?62;4c'), 5)
    assert.deepEqual(written, [QUERY, PUSH])
    assert.equal(keys.isOn, true)
    assert.equal(keys.isAsking, false)
    // The device attributes after it: not taken (the images read them), nothing changes.
    assert.equal(keys.reply('\x1b[?62;4c'), 0)
    assert.equal(keys.isOn, true)
  })

  test('a terminal already in the protocol (flags 1) answers the same way', () => {
    const { keys, written } = make()
    keys.start()
    assert.equal(keys.reply('\x1b[?1u'), 5)
    assert.deepEqual(written, [QUERY, PUSH])
  })

  test('no answer, only device attributes: it stays off, and a late answer is skipped but changes nothing', () => {
    const { keys, written, count } = make()
    keys.start()
    assert.equal(keys.reply('\x1b[?1;2c'), 0)
    assert.equal(keys.isAsking, false)
    assert.equal(keys.state, 'off')
    assert.equal(keys.reply('\x1b[?0u'), 5)
    assert.deepEqual(written, [QUERY])
    assert.equal(count(), 0)
    assert.equal(keys.leave(), '')
  })

  test('no answer at all: off once the wait is over', async () => {
    const { keys, written } = make({ askMs: 20 })
    keys.start()
    assert.equal(keys.isAsking, true)
    await sleep(60)
    assert.equal(keys.state, 'off')
    assert.equal(keys.reply('\x1b[?0u'), 5)
    assert.deepEqual(written, [QUERY])
  })

  test('the default wait is short', () => {
    assert.ok(ASK_MS <= 2000)
  })

  test('not an answer: nothing taken', () => {
    const { keys } = make()
    keys.start()
    assert.equal(keys.reply('a'), 0)
    assert.equal(keys.reply('\x1b[A'), 0)
    assert.equal(keys.reply('\x1b[?2004h'), 0)
    assert.equal(keys.isAsking, true)
  })

  test('asked once: a second start does nothing', () => {
    const { keys, written } = make()
    keys.start()
    keys.start()
    assert.deepEqual(written, [QUERY])
  })

  test('CLUED_KEYS=legacy: never asks, never on', () => {
    const { keys, written } = make({ mode: 'legacy' })
    keys.start()
    assert.deepEqual(written, [])
    assert.equal(keys.state, 'off')
    assert.equal(keys.reply('\x1b[?1u'), 5)
    assert.deepEqual(written, [])
  })

  test('CLUED_KEYS=kitty: on without asking', () => {
    const { keys, written } = make({ mode: 'kitty' })
    keys.start()
    assert.deepEqual(written, [PUSH])
    assert.equal(keys.isOn, true)
  })
})

describe('KeyProtocol: off on every way out', () => {
  test('leave: off (once), its listeners gone', () => {
    const { keys, count } = make()
    keys.start()
    keys.reply('\x1b[?0u')
    assert.equal(count(), 3)
    assert.equal(keys.leave(), POP)
    assert.equal(keys.leave(), '')
    assert.equal(count(), 0)
    assert.equal(keys.state, 'off')
  })

  test('leave while still asking: nothing to turn off, and an answer after it is ignored', () => {
    const { keys, written } = make()
    keys.start()
    assert.equal(keys.leave(), '')
    keys.reply('\x1b[?0u')
    assert.deepEqual(written, [QUERY])
  })

  test('an exit that skipped leave: off as the process exits', () => {
    const { keys, written, emit } = make()
    keys.start()
    keys.reply('\x1b[?0u')
    emit('exit')
    assert.deepEqual(written, [QUERY, PUSH, POP])
    emit('exit')
    assert.deepEqual(written, [QUERY, PUSH, POP])
  })

  test('suspended (SIGTSTP): off, then the app stops; resumed (SIGCONT): on again', () => {
    const { keys, written, emit, killed } = make()
    keys.start()
    keys.reply('\x1b[?0u')
    emit('SIGTSTP')
    assert.deepEqual(written, [QUERY, PUSH, POP])
    assert.deepEqual(killed, ['4242 SIGSTOP'])
    assert.equal(keys.state, 'stopped')
    // While stopped, nothing more to turn off.
    emit('SIGCONT')
    assert.deepEqual(written, [QUERY, PUSH, POP, PUSH])
    assert.equal(keys.isOn, true)
    // A SIGCONT with no suspend before it: nothing.
    emit('SIGCONT')
    assert.deepEqual(written, [QUERY, PUSH, POP, PUSH])
    assert.equal(keys.leave(), POP)
  })

  test('a quit after a resume turns it off once', () => {
    const { keys, written, emit } = make()
    keys.start()
    keys.reply('\x1b[?0u')
    emit('SIGTSTP')
    emit('SIGCONT')
    assert.equal(keys.leave(), POP)
    emit('exit')
    assert.deepEqual(written, [QUERY, PUSH, POP, PUSH])
  })

  test('without a process to listen to, it still turns on and off', () => {
    const written: string[] = []
    const keys = new KeyProtocol({ write: s => written.push(s) })
    keys.start()
    keys.reply('\x1b[?0u')
    assert.equal(keys.leave(), POP)
    assert.deepEqual(written, [QUERY, PUSH])
  })
})
