// Writing a file the app reads back (a session's kept state, panel.json, the update check, a settings
// file /setup edits) so that a reader never sees it half-written: the new text goes to a temp file in the
// same folder, is flushed to disk, and then takes the file's name in one rename. A crash, a full disk or
// another clued reading at that moment finds either the old file or the new one, whole.

import { closeSync, fchmodSync, fsyncSync, openSync, realpathSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

let n = 0

/** The temp file `path` is written to first: hidden, in the same folder (a rename never crosses disks), never `*.json`. */
export const tempFor = (path: string) => join(dirname(path), `.${basename(path)}.${process.pid}-${++n}.tmp`)

/**
 * Writes `data` to `path` whole or not at all (see above); a failure leaves the old file and no temp
 * file, and throws. A file that is there keeps its permissions (unless `mode` says otherwise), and a
 * symlink stays one: the file it points to is the one replaced.
 */
export function writeAtomic(path: string, data: string | Uint8Array, mode?: number) {
  let keep: number | undefined
  try {
    path = realpathSync(path)
    keep = statSync(path).mode & 0o7777
  } catch {}
  const tmp = tempFor(path)
  let fd: number | undefined
  try {
    fd = openSync(tmp, 'w', mode ?? keep ?? 0o666)
    if (mode ?? keep) fchmodSync(fd, (mode ?? keep)!)
    const buf = typeof data === 'string' ? Buffer.from(data) : data
    for (let at = 0; at < buf.length; ) at += writeSync(fd, buf, at, buf.length - at)
    fsyncSync(fd)
    closeSync(fd)
    fd = undefined
    renameSync(tmp, path)
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd)
      } catch {}
    }
    try {
      unlinkSync(tmp)
    } catch {}
    throw err
  }
  // The rename itself is on disk once the folder is (best effort: not every system can sync a folder).
  try {
    const dir = openSync(dirname(path), 'r')
    try {
      fsyncSync(dir)
    } finally {
      closeSync(dir)
    }
  } catch {}
}
