import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { freshInterop } from '../../app/wsl-interop.ts'

const listen = (p: string) => new Promise<Server>(r => { const s = createServer(); s.listen(p, () => r(s)) })

test("freshInterop: the window's socket while it is there, else the newest whose session still runs", async () => {
  const d = realpathSync(mkdtempSync(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'clued-wsl-')))
  const servers: Server[] = []
  try {
    for (const pid of [11, 22, 33]) servers.push(await listen(join(d, `${pid}_interop`)))
    writeFileSync(join(d, '44_interop'), '') // not a socket
    writeFileSync(join(d, 'notes'), '')
    const t = Date.now() / 1000
    utimesSync(join(d, '11_interop'), t - 30, t - 30)
    utimesSync(join(d, '22_interop'), t - 10, t - 10)
    utimesSync(join(d, '33_interop'), t - 1, t - 1)
    const alive = (pid: number) => pid !== 33
    assert.equal(freshInterop(join(d, '11_interop'), d, alive), join(d, '11_interop'))
    // The window's is gone (or none attached): the newest live one, never a dead session's.
    assert.equal(freshInterop(join(d, '99_interop'), d, alive), join(d, '22_interop'))
    assert.equal(freshInterop(undefined, d, alive), join(d, '22_interop'))
    assert.equal(freshInterop(undefined, d, () => false), undefined)
    assert.equal(freshInterop(undefined, join(d, 'none'), alive), undefined)
  } finally {
    for (const s of servers) s.close()
    rmSync(d, { recursive: true, force: true })
  }
})
