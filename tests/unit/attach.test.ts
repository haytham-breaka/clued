import { test } from 'node:test'
import assert from 'node:assert/strict'
import { holderCommand } from '../../app/attach.ts'

test('holderCommand: in a systemd scope only where logind stops processes at logout (or CLUED_SCOPE=on), never off Linux', () => {
  const argv = ['/usr/bin/node', 'main.ts', '--serve', 'abcd2345']
  const asked: string[][] = []
  const says = (out: string) => (cmd: string, args: string[]) => (asked.push([cmd, ...args]), out)
  const scoped = ['systemd-run', '--user', '--scope', '--quiet', '--collect', ...argv]
  assert.deepEqual(holderCommand(argv, {}, says('yes\n'), 'linux'), scoped)
  assert.deepEqual(asked[0]!.slice(0, 2), ['loginctl', 'show-user'])
  assert.deepEqual(asked[0]!.slice(-3), ['-p', 'KillUserProcesses', '--value'])
  assert.deepEqual(holderCommand(argv, {}, says('no\n'), 'linux'), argv)
  assert.deepEqual(holderCommand(argv, {}, says(''), 'linux'), argv)
  assert.deepEqual(holderCommand(argv, { CLUED_SCOPE: 'on' }, says('no'), 'linux'), scoped)
  assert.deepEqual(holderCommand(argv, { CLUED_SCOPE: 'off' }, says('yes'), 'linux'), argv)
  assert.deepEqual(holderCommand(argv, { CLUED_SCOPE: 'on' }, says('yes'), 'darwin'), argv)
})
