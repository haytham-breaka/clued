// WSL runs Windows programs (powershell.exe for a toast, clip.exe, reg.exe) through an interop socket
// named by WSL_INTEROP, one per WSL session (/run/WSL/<pid of its init>_interop). A session kept
// running in the background outlives the window it started in: its WSL_INTEROP may name a socket
// that is gone, and every Windows program would then fail. Each call takes a live one instead.

import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pidAlive } from './run-dir.ts'

const isSocket = (p: string) => {
  try {
    return statSync(p).isSocket()
  } catch {
    return false
  }
}

/**
 * A live interop socket: the attached window's (`client`) when it is there, else the newest in `dir`
 * whose session's init still runs; undefined when there is none (not WSL, say).
 */
export function freshInterop(client: string | undefined, dir = '/run/WSL', alive: (pid: number) => boolean = pidAlive): string | undefined {
  if (client && isSocket(client)) return client
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return undefined
  }
  const live = names
    .map(n => ({ n, pid: Number(/^(\d+)_interop$/.exec(n)?.[1] ?? NaN) }))
    .filter(x => x.pid > 0 && alive(x.pid) && isSocket(join(dir, x.n)))
    .map(x => ({ p: join(dir, x.n), at: statSync(join(dir, x.n)).mtimeMs }))
  return live.sort((a, b) => b.at - a.at)[0]?.p
}
