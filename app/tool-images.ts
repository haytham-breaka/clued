// The images in a tool's result: a screenshot, a Read of a PNG. Claude Code gives them as base64 in the
// result; each is written once to ~/.clued/cache/tool-images/ (named by its content, or, when the
// session file's line was too long to keep whole, by where that line is), so the step shows it as a
// reply's image is shown and memory holds only its path. A file not used for 30 days goes (tidy in
// main.ts; CLUED_IMAGE_DAYS changes it); the session file still has the image, so it comes back.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, statSync, utimesSync } from 'node:fs'
import { writeAtomic } from './atomic.ts'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** A tool result's image: its type, its size in bytes, and the file it was kept in (none: it couldn't be). */
export type StepImage = { type: string; bytes: number; file?: string }

export const toolImageDir = (home = homedir()) => join(home, '.clued', 'cache', 'tool-images')

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
/** What jsonl.ts puts at the end of a string it cut: "… [14.9 MB not loaded]". */
const CUT = /… \[([\d.]+) (KB|MB|GB) not loaded\]$/
const UNIT: Record<string, number> = { KB: 1e3, MB: 1e6, GB: 1e9 }

type Block = { type: string; data: string }

/** The base64 images in a tool result's content (the API's `{type: 'image', source: {type: 'base64', …}}`). */
export function imageBlocks(content: unknown): Block[] {
  if (!Array.isArray(content)) return []
  const out: Block[] = []
  for (const b of content) {
    const s = b?.type === 'image' ? b.source : undefined
    if (s?.type === 'base64' && typeof s.data === 'string' && s.data) out.push({ type: String(s.media_type ?? 'image/png'), data: s.data })
  }
  return out
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32)
const extOf = (type: string) => EXT[type.toLowerCase()] ?? 'png'

/** About how big a cut image was: what was kept of its base64 and what was left out, decoded. */
function cutBytes(data: string): number {
  const m = data.match(CUT)!
  return Math.round(((data.length - m[0].length) + Number(m[1]) * UNIT[m[2]!]!) * 0.75)
}

/** Writes the image to `file`, whole (atomic.ts); false when it couldn't. */
function write(file: string, data: string): boolean {
  try {
    const bytes = Buffer.from(data, 'base64')
    if (!bytes.length) return false
    mkdirSync(join(file, '..'), { recursive: true })
    writeAtomic(file, bytes)
    return true
  } catch {
    return false
  }
}

/** A kept file, found again: its size, and its time set to now (it is in use, so not tidied away). */
function found(file: string): number | undefined {
  try {
    const now = new Date()
    utimesSync(file, now, now)
    return statSync(file).size
  } catch {
    return undefined
  }
}

/**
 * A tool result's images, each kept as a file in `dir`. `whole`: when the result came from a session
 * file's line whose long strings were cut (jsonl.ts), where that line is (`key`) and how to read it
 * again in full; its images are named by `key`, so the next load finds them without reading it again.
 * Undefined when the result has no image.
 */
export function toolImages(content: unknown, dir = toolImageDir(), whole?: { key: string; read: () => unknown }): StepImage[] | undefined {
  const list = imageBlocks(content)
  if (!list.length) return undefined
  if (whole && list.some(b => CUT.test(b.data))) {
    const files = list.map((b, i) => join(dir, `${hash(`${whole.key}\0${i}`)}.${extOf(b.type)}`))
    if (!files.every(f => existsSync(f))) {
      const full = imageBlocks(whole.read())
      full.forEach((b, i) => files[i] && !existsSync(files[i]!) && !CUT.test(b.data) && write(files[i]!, b.data))
    }
    return list.map((b, i) => {
      const bytes = found(files[i]!)
      return bytes != null ? { type: b.type, bytes, file: files[i]! } : { type: b.type, bytes: CUT.test(b.data) ? cutBytes(b.data) : Buffer.byteLength(b.data, 'base64') }
    })
  }
  return list.map(b => {
    if (CUT.test(b.data)) return { type: b.type, bytes: cutBytes(b.data) }
    const file = join(dir, `${hash(b.data)}.${extOf(b.type)}`)
    const bytes = found(file) ?? (write(file, b.data) ? statSync(file).size : undefined)
    return bytes != null ? { type: b.type, bytes, file } : { type: b.type, bytes: Buffer.byteLength(b.data, 'base64') }
  })
}
