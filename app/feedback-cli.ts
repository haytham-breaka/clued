// `clued feedback [what happened]` (or `clued bug`): /feedback from the shell. It asks for a title, a
// description and any images, shows the diagnostics and asks whether they go, then prints exactly what
// will be filled in under the public warning, and after a y opens GitHub's new-issue page for you to
// check and submit (feedback.ts). Nothing is posted from here.

import { realpathSync } from 'node:fs'
import { homedir, release, userInfo } from 'node:os'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { attachable, claudeVersion, commitOf, diagnostics, DRAG_NOTE, findPrivate, fitIssue, flagsSaid, gitEmail, IMAGES_WARN, loadPatterns, openIssue, osName, PUBLIC_NOTE, runCmd, setupSaid } from './feedback.ts'
import type { Attached, DiagIo, OpenIo, Report, Row } from './feedback.ts'
import { onPath } from './diagrams.ts'
import { detectProtocol } from './inline-images.ts'
import { cluedVersion } from './local.ts'
import { exec, statuses, systemIo } from './setup.ts'
import type { SetupIo } from './setup.ts'

export type CliIo = DiagIo & OpenIo & { user: string; cols?: number; rows?: number; setup?: SetupIo }

/** Reads stdin a line at a time: undefined once it ends. */
function reader(input: NodeJS.ReadableStream) {
  const rl = createInterface({ input, terminal: false })
  const queue: string[] = []
  const waiting: ((s: string | undefined) => void)[] = []
  let closed = false
  rl.on('line', l => (waiting.length ? waiting.shift()!(l) : queue.push(l)))
  rl.on('close', () => {
    closed = true
    for (const w of waiting.splice(0)) w(undefined)
  })
  return {
    line: (): Promise<string | undefined> => new Promise(done => (queue.length ? done(queue.shift()) : closed ? done(undefined) : waiting.push(done))),
    close: () => rl.close(),
  }
}

/** The system's own. */
export function systemCliIo(env: NodeJS.ProcessEnv = process.env): CliIo {
  const setup = systemIo(env)
  return {
    env,
    platform: process.platform,
    release: release(),
    isWsl: setup.isWsl,
    exec,
    read: p => setup.read(p),
    home: homedir(),
    user: userInfo().username,
    run: runCmd,
    has: c => !!onPath([c], env.PATH ?? ''),
    winPath: p => spawnSync('wslpath', ['-w', p], { encoding: 'utf8', timeout: 5000 }).stdout?.trim() || undefined,
    now: () => new Date(),
    ...(process.stdout.columns ? { cols: process.stdout.columns, rows: process.stdout.rows } : {}),
    setup,
  }
}

/** The model Claude Code starts with: settings.json's, else its default. */
function settingsModel(io: Pick<CliIo, 'read' | 'home'>): string {
  try {
    return String(JSON.parse(io.read(`${io.home}/.claude/settings.json`) ?? '{}').model ?? '')
  } catch {
    return ''
  }
}

async function gather(io: CliIo): Promise<Row[]> {
  const [commit, os, claude, setup] = await Promise.all([commitOf(io), osName(io), claudeVersion(io), io.setup ? statuses(io.setup).catch(() => undefined) : undefined])
  const p = detectProtocol(io.env)
  return diagnostics({ version: cluedVersion(), commit, os, isWsl: io.isWsl, env: io.env, images: p === 'query' ? 'asked of the terminal as clued starts' : p, node: process.version, claude, model: settingsModel(io), ...(io.cols && io.rows ? { cols: io.cols, rows: io.rows } : {}), ...(setup ? { setup: setupSaid(setup) } : {}) }, { home: io.home, user: io.user })
}

export async function main(args: string[], io: CliIo = systemCliIo(), input: NodeJS.ReadableStream = process.stdin, out: NodeJS.WritableStream = process.stdout): Promise<number> {
  const say = (s = '') => void out.write(`${s}\n`)
  const ask = (q: string) => (out.write(q), r.line())
  const r = reader(input)
  try {
    say('clued feedback: report a bug or suggest an idea for clued')
    say('It opens a new issue on GitHub, filled in, for you to check and submit there. Nothing is sent from here.\n')
    const pats = loadPatterns()
    const literal = [io.home, await gitEmail(io)].filter(Boolean)
    let title = ''
    let description = args.join(' ').trim()
    const lines = async (q: string): Promise<string[] | undefined> => {
      say(q)
      const got: string[] = []
      for (;;) {
        const l = await r.line()
        if (l === undefined) return got.length ? got : undefined
        if (!l.trim()) return got
        got.push(l)
      }
    }
    const askTitle = async () => {
      for (;;) {
        const t = await ask('Title: ')
        if (t === undefined) return false
        if (t.trim()) return ((title = t.trim()), true)
        say('A title is needed: a few words on what goes wrong, or the idea.')
      }
    }
    if (!(await askTitle())) return (say(), say('Nothing opened.'), 1)
    if (!description) {
      const d = await lines('Description: what you did, what you expected, what you saw; or your idea (an empty line ends it):')
      if (d === undefined) return (say('Nothing opened.'), 1)
      description = d.join('\n')
    }
    const images: Attached[] = []
    const paths = await lines('Images to attach: a file\'s path a line (an empty line ends it, or none):')
    for (const p of paths ?? []) {
      const a = attachable(p.trim().replace(/^['"]|['"]$/g, '').replace(/^~\//, `${io.home}/`), 'file')
      if (typeof a === 'string') say(`  ${p.trim()}: ${a}`)
      else images.push(a)
    }
    say('\nDiagnostics, safe for a public page (versions and settings, ~ for your home folder, no names, emails or tokens):')
    const diag = await gather(io)
    const w = Math.max(...diag.map(([l]) => l.length)) + 2
    for (const [l, v] of diag) say(`  ${l.padEnd(w)}${v}`)
    const keep = await ask('Attach them? [Y/n] ')
    const report: Report = { title, description, ...(/^\s*n(o)?\s*$/i.test(keep ?? '') ? {} : { diag }), images: images.length }
    // The preview, again after each edit while the privacy check flags something.
    for (;;) {
      const f = fitIssue(report)
      say(`\n⚠ ${PUBLIC_NOTE}\n`)
      say(`Title: ${f.title}\n`)
      say(f.body)
      if (f.cut) say('\n(The description is too long for a link: it is cut where the note says, so paste the rest in on GitHub.)')
      if (images.length) {
        say('\nImages (not in the link: you drag them in on GitHub):')
        images.forEach((im, i) => say(`  ${i + 1}. ${im.name} · ${Math.max(1, Math.round(im.bytes / 1024))} KB`))
        say(IMAGES_WARN)
      }
      const flagged = [...findPrivate(f.title, pats, literal).map(x => flagsSaid(f.title, [x])), ...findPrivate(f.body, pats, literal).map(x => flagsSaid(f.body, [x]))]
      if (!flagged.length) break
      say(`\n⚠ This looks private: ${[...new Set(flagged)].join(', ')}. Edit it out: clued doesn't change your text for you.\n`)
      if (!(await askTitle())) return (say(), say('Nothing opened.'), 1)
      report.title = title
      const d = await lines('Description (an empty line ends it):')
      if (d === undefined) return (say('Nothing opened.'), 1)
      report.description = d.join('\n')
    }
    const yes = await ask('\nOpen it on GitHub, to check and submit there? [y/N] ')
    if (!/^\s*y(es)?\s*$/i.test(yes ?? '')) return (say(yes === undefined ? '\nNothing opened.' : 'Nothing opened.'), 1)
    const o = await openIssue(report, images, io)
    say(o.opened ? 'Opened in your browser: check it, then press Submit there. The issue will be public.' : `Couldn't open a browser (${o.opener} isn't there). Open this link yourself:`)
    say(o.url)
    if (o.folder) say(`\nYour images are in ${o.folder.replace(io.home, '~')}${o.revealed ? ', opened for you' : ''}. ${DRAG_NOTE}${o.clipboard ? ' The first one is on your clipboard too.' : ''}`)
    return o.opened ? 0 : 1
  } finally {
    r.close()
  }
}

// Run as a program (bin/clued feedback), not when the tests import it.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2))
