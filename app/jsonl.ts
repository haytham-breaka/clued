// Claude Code's session files, read a piece at a time. A long session with big tool outputs or
// screenshots grows past what one string can hold (about 512 MB), and a single line can be tens of
// megabytes (a build log, a base64 image). So a file is read in chunks of bytes and split on
// newlines, each line decoded on its own; a line too long to keep has its long strings cut.

import { closeSync, fstatSync, openSync, readSync } from 'node:fs'

/** Bytes read at a time. */
export const CHUNK = 4 << 20
/** A longer line has its long strings cut (Claude Code's own lines are far shorter, but for images and huge outputs). */
export const MAX_LINE = 1 << 20
/** How much of each string a cut line keeps. */
export const MAX_STRING = 128 << 10

export type LineOpts = {
  /** The byte to start at (a line's first). */
  from?: number
  /** The byte to stop at: lines that start at or after it are not read. */
  to?: number
  chunk?: number
  maxLine?: number
  maxString?: number
  /** Only lines with this text in them (looked for in their bytes, before decoding); a long line is then skipped. */
  has?: string
  /** A last line with no newline after it is still being written: left for the next read. */
  wholeOnly?: boolean
}

/** Where a line starts, and how many of its bytes were left out (0: it is whole). */
export type LineInfo = { at: number; cut: number }

/** "48.2 MB", "730 KB": a size for people. */
export const sizeText = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(bytes >= 1e8 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`)

/** The line that starts at byte `at`, read whole however long it is (for the rare one that must be). */
export function wholeLine(path: string, at: number): string | undefined {
  let got: string | undefined
  try {
    eachLine(path, l => {
      got = l
      return true
    }, { from: at, maxLine: Infinity })
  } catch {}
  return got
}

/**
 * Calls `each` with every line of the file in turn (empty ones skipped); `each` returns true to stop.
 * Returns where the next read starts: after the last line read whole.
 */
export function eachLine(path: string, each: (line: string, info: LineInfo) => boolean | void, opts: LineOpts = {}): number {
  const chunk = opts.chunk ?? CHUNK
  const maxLine = opts.maxLine ?? MAX_LINE
  const has = opts.has ? Buffer.from(opts.has) : undefined
  const fd = openSync(path, 'r')
  try {
    const to = Math.min(opts.to ?? Infinity, fstatSync(fd).size)
    const buf = Buffer.allocUnsafe(chunk)
    let pos = opts.from ?? 0
    // The line so far, when it began in an earlier chunk; or its cut form, once it is too long.
    let parts: Buffer[] = []
    let partLen = 0
    let slim: Slim | undefined
    let skip = false
    let lineAt = pos
    /** The line ending here is done: decoded and given to `each`. */
    const line = (bytes: Buffer | undefined, cut: number) => {
      if (!bytes || !bytes.length) return false
      if (has && bytes.indexOf(has) < 0) return false
      return each(bytes.toString('utf8'), { at: lineAt, cut }) === true
    }
    while (lineAt < to) {
      const n = readSync(fd, buf, 0, chunk, pos)
      if (n <= 0) break
      const view = buf.subarray(0, n)
      let i = 0
      while (i < n) {
        const nl = view.indexOf(0x0a, i)
        const end = nl < 0 ? n : nl
        if (slim) slim.push(view, i, end)
        else if (!skip) {
          if (partLen + end - i > maxLine) {
            if (has) skip = true
            else {
              slim = new Slim(opts.maxString ?? MAX_STRING, maxLine * 4)
              for (const p of parts) slim.push(p, 0, p.length)
              slim.push(view, i, end)
            }
            parts = []
            partLen = 0
          } else if (nl < 0) {
            // buf is read into again: what goes on in the next chunk is copied.
            parts.push(Buffer.from(view.subarray(i, end)))
            partLen += end - i
          }
        }
        if (nl < 0) break
        let stop = false
        if (slim) {
          const s = slim
          slim = undefined
          stop = line(s.end(), s.cut)
        } else if (skip) skip = false
        else if (parts.length) {
          parts.push(view.subarray(i, end))
          stop = line(Buffer.concat(parts), 0)
          parts = []
          partLen = 0
        } else stop = line(view.subarray(i, end), 0)
        lineAt = pos + nl + 1
        i = nl + 1
        if (stop || lineAt >= to) return lineAt
      }
      pos += n
    }
    // The last line, with no newline after it.
    if (!opts.wholeOnly && lineAt < to) {
      if (slim) line(slim.end(), slim.cut)
      else if (!skip && parts.length) line(Buffer.concat(parts), 0)
      return to
    }
    return lineAt
  } finally {
    closeSync(fd)
  }
}

/**
 * The lines of a file from its end (or byte `before`, a line's start) backwards, as byte ranges
 * [start, end) (the newline not in them): `each` returns true to stop. Only the newlines are looked
 * for, so a huge line costs a scan, not memory.
 */
export function eachLineBack(path: string, each: (start: number, end: number, fd: number) => boolean | void, chunk = CHUNK, before?: number): void {
  const fd = openSync(path, 'r')
  try {
    const size = Math.min(before ?? Infinity, fstatSync(fd).size)
    const buf = Buffer.allocUnsafe(Math.min(chunk, Math.max(size, 1)))
    let end = size
    let pos = size
    while (pos > 0) {
      const len = Math.min(buf.length, pos)
      pos -= len
      readSync(fd, buf, 0, len, pos)
      let j = len
      while (j > 0) {
        const nl = buf.lastIndexOf(0x0a, j - 1)
        if (nl < 0) break
        const start = pos + nl + 1
        if (start < end && each(start, end, fd)) return
        end = pos + nl
        j = nl
      }
    }
    if (end > 0) each(0, end, fd)
  } finally {
    closeSync(fd)
  }
}

/** Bytes [start, end) of an open file, as text: at most `max` of them. */
export function readText(fd: number, start: number, end: number, max = MAX_LINE): string {
  const len = Math.min(end - start, max)
  const b = Buffer.allocUnsafe(len)
  const n = readSync(fd, b, 0, len, start)
  return b.toString('utf8', 0, n)
}

const QUOTE = 0x22
const BACKSLASH = 0x5c

/**
 * A JSON line, taken in piece by piece, with each string longer than `maxString` bytes cut: its
 * first bytes kept (cut between characters, never inside an escape), then "… [N MB not loaded]".
 * The rest of a cut string is only scanned for its closing quote. More than `cap` bytes kept: the
 * line is dropped (end() gives undefined).
 */
export class Slim {
  /** Bytes left out of this line. */
  cut = 0
  private out: Buffer[] = []
  private size = 0
  private inString = false
  /** In a string: -1 just after a backslash, else how many hex digits of a \u escape are still to come. */
  private esc = 0
  /** Bytes of the current string kept so far. */
  private kept = 0
  /** Cutting the current string: bytes of it left out so far, and the backslashes just before here. */
  private cutting = false
  private strCut = 0
  private run = 0
  private dropped = false
  private maxString: number
  private cap: number

  constructor(maxString: number, cap: number) {
    this.maxString = maxString
    this.cap = cap
  }

  private keep(b: Buffer, from: number, to: number) {
    if (to <= from || this.dropped) return
    this.out.push(Buffer.from(b.subarray(from, to)))
    this.size += to - from
    if (this.size > this.cap) {
      this.dropped = true
      this.out = []
    }
  }

  private closeCut() {
    const note = Buffer.from(`… [${sizeText(this.strCut)} not loaded]"`)
    this.cut += this.strCut
    this.out.push(note)
    this.size += note.length
    this.cutting = false
    this.inString = false
    this.strCut = 0
    this.run = 0
  }

  push(b: Buffer, from: number, to: number) {
    let i = from
    let start = from
    while (i < to) {
      if (this.cutting) {
        // Only its closing quote is looked for: a quote after an even run of backslashes.
        const q = b.indexOf(QUOTE, i)
        if (q < 0 || q >= to) {
          let k = to
          while (k > i && b[k - 1] === BACKSLASH) k--
          this.run = k === i ? this.run + (to - i) : to - k
          this.strCut += to - i
          return
        }
        let k = q
        while (k > i && b[k - 1] === BACKSLASH) k--
        const slashes = q - k + (k === i ? this.run : 0)
        this.strCut += q - i
        this.run = 0
        i = q + 1
        if (slashes % 2) {
          this.strCut += 1
          continue
        }
        this.closeCut()
        start = i
        continue
      }
      const c = b[i]!
      if (!this.inString) {
        if (c === QUOTE) {
          this.inString = true
          this.kept = 0
          this.esc = 0
        }
        i++
        continue
      }
      if (this.esc === -1) this.esc = c === 0x75 ? 4 : 0
      else if (this.esc > 0) this.esc--
      else if (c === QUOTE) this.inString = false
      // A character starts here (not inside an escape or a UTF-8 sequence): the string may be cut before it.
      else if (this.kept >= this.maxString && (c & 0xc0) !== 0x80) {
        this.keep(b, start, i)
        this.cutting = true
        this.strCut = 0
        this.run = 0
        continue
      } else if (c === BACKSLASH) this.esc = -1
      this.kept++
      i++
    }
    if (!this.cutting) this.keep(b, start, to)
  }

  /** The line as kept; undefined when it was too much to keep. */
  end(): Buffer | undefined {
    if (this.cutting) this.closeCut()
    return this.dropped ? undefined : Buffer.concat(this.out)
  }
}
