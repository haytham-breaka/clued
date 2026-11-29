// The diagram-design skill (github.com/cathrynlavery/diagram-design, MIT): Claude draws explanatory
// and architecture diagrams as HTML+SVG with it and exports them to PNG, which the chat shows.
// /setup installs it after a yes, as a plain user skill (not the plugin):
//
//   skill     the repo's skills/diagram-design at one pinned commit, from GitHub's tarball of that
//             commit, checked file by file against a pinned SHA-256 before it is copied to
//             ~/.claude/skills/diagram-design
//   profile   the skill's own profile library: default.md (its shipped style guide, kept) and clued.md
//             (clued's dark look, diagram-design/clued-style-guide.md), loaded over the copy's style
//             guide so it is the default
//   export    its exporter is Python Playwright: a python3 that has it is used as it is; else a venv at
//             ~/.local/share/diagram-design-venv with pinned wheels, and Playwright's headless Chromium

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { onPath } from './diagrams.ts'
import { lastLine } from './notify.ts'
import type { Plan, SetupIo, Status } from './setup.ts'

export const SKILL_NAME = 'Diagram skill'

/** The pinned copy: reviewed at this commit (plugin manifests 2.6.181, 2026-11-26). */
export const DIAGRAM_SKILL = {
  repo: 'cathrynlavery/diagram-design',
  commit: '795eec47fd376e5dda0b9e056a49520060cd2f13',
  version: '2.6.181',
  url: 'https://codeload.github.com/cathrynlavery/diagram-design/tar.gz/795eec47fd376e5dda0b9e056a49520060cd2f13',
  tarballMb: 24,
  folder: 'skills/diagram-design',
  files: 326,
  bytes: 5_943_539,
  /** SHA-256 of the folder's manifest: a line "<sha256 of the file>  <path>\n" per file, sorted by path. */
  sha256: 'ded1c5f8f405145c9846ddbbf8bdf546de8578465fa051163de1cf78c7202e42',
}

/** The Python packages of the venv, each pinned, as wheels only and without resolving others. */
export const PLAYWRIGHT_PINS = ['playwright==1.61.0', 'greenlet==3.5.3', 'pyee==13.0.1', 'typing-extensions==4.12.2']
export const PIP_ARGS = ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--progress-bar', 'off', '--only-binary=:all:', '--no-deps', ...PLAYWRIGHT_PINS]
export const BROWSER_ARGS = ['-m', 'playwright', 'install', '--no-progress', '--only-shell', 'chromium']

/** Launches Playwright's Chromium and closes it: what export_png.py needs. */
export const PROBE = 'from playwright.sync_api import sync_playwright\nwith sync_playwright() as p:\n    b = p.chromium.launch()\n    print(b.version)\n    b.close()\n'

/** Pythons a venv can be made with, newest first: Playwright needs 3.10 or later. */
export const PYTHONS = ['python3.14', 'python3.13', 'python3.12', 'python3.11', 'python3.10', 'python3']

export type SkillPaths = { home: string; dest: string; profiles: string; venv: string; venvPython: string }

export function paths(home: string): SkillPaths {
  const venv = join(home, '.local', 'share', 'diagram-design-venv')
  return { home, dest: join(home, '.claude', 'skills', 'diagram-design'), profiles: join(home, '.diagram-design', 'profiles'), venv, venvPython: join(venv, 'bin', 'python') }
}

/** Whether /setup's copy of the skill is there: the guide then tells Claude to use it (app/guide.ts). */
export const skillInstalled = (exists: (p: string) => boolean, home: string) => exists(paths(home).dest)

/** A path with the home folder as ~, for the short status lines. */
const tilde = (p: string, home: string) => (p === home || p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p)

/** clued's style guide for the skill: its shipped one, in clued's palette. */
export function cluedStyleGuide(): string {
  return readFileSync(new URL('./diagram-design/clued-style-guide.md', import.meta.url), 'utf8')
}

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** A profile file as the skill's references/profiles.md writes one: its metadata header, then the body. */
export function profile(name: string, slug: string, notes: string, body: string, now: Date): string {
  return `<!-- diagram-design-profile\nname: ${name}\nslug: ${slug}\nsource-url: none\ncreated: ${day(now)}\nupdated: ${day(now)}\nnotes: ${notes}\n-->\n${body}`
}

const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex')

/** The manifest hash of a folder's files (sorted paths, relative to it), as DIAGRAM_SKILL.sha256 is made. */
export function manifestHash(io: Pick<SetupIo, 'bytes'>, dir: string, files: string[]): string {
  const lines = [...files].sort().map(f => `${sha256(io.bytes(join(dir, f)) ?? new Uint8Array())}  ${f}\n`)
  return sha256(lines.join(''))
}

export type SkillPin = typeof DIAGRAM_SKILL

export type Exporter = { python: string; chromium: string } | { why: string }

/** The python that can run the skill's export_png.py: the venv's first, then python3. */
export async function exporter(io: SetupIo, p: SkillPaths): Promise<Exporter> {
  const candidates = [...(io.exists(p.venvPython) ? [p.venvPython] : []), ...(onPath(['python3'], io.env.PATH ?? '') ? ['python3'] : [])]
  if (!candidates.length) return { why: 'there is no python3' }
  let why = ''
  for (const py of candidates) {
    const r = await io.exec(py, ['-c', PROBE])
    if (r.ok) return { python: py, chromium: r.stdout.trim().split('\n').pop() ?? '' }
    const err = `${r.stderr}\n${r.stdout}`
    const said = /No module named '?playwright/.test(err) ? 'has no Playwright' : /Executable doesn't exist|playwright install/i.test(err) ? 'has Playwright but not its Chromium' : `can't start Chromium (${lastLine(r)})`
    why ||= `${tilde(py, p.home)} ${said}`
  }
  return { why }
}

/** The first Python 3.10+ on PATH, to make the venv with. */
export async function venvMaker(io: SetupIo): Promise<{ python: string; version: string } | undefined> {
  for (const name of PYTHONS) {
    const at = onPath([name], io.env.PATH ?? '')
    if (!at) continue
    const r = await io.exec(at, ['-c', 'import sys; print("%d.%d.%d" % sys.version_info[:3])'])
    const v = r.ok ? r.stdout.trim() : ''
    const [maj, min] = v.split('.').map(Number)
    if (maj === 3 && (min ?? 0) >= 10) return { python: at, version: v }
  }
  return undefined
}

export async function skillStatus(io: SetupIo): Promise<Status> {
  const base = { id: 'skill' as const, name: SKILL_NAME }
  const home = io.env.HOME
  if (!home) return { ...base, state: 'error', text: 'HOME is not set' }
  const p = paths(home)
  if (!skillInstalled(f => io.exists(f), home)) return { ...base, state: 'missing', text: 'Explanatory and architecture diagrams, drawn by Claude with the diagram-design skill: not installed, so Mermaid only' }
  if (!io.exists(join(p.dest, 'SKILL.md'))) return { ...base, state: 'error', text: `${tilde(p.dest, home)} is there but has no SKILL.md: move it away, then install` }
  const ex = await exporter(io, p)
  if ('why' in ex) return { ...base, state: 'missing', text: `diagram-design is in ~/.claude/skills, but its PNG export can't run: ${ex.why}` }
  return { ...base, state: 'ok', text: `diagram-design is in ~/.claude/skills; its PNG export runs (${tilde(ex.python, home)}, Chromium ${ex.chromium})` }
}

type Done = { ok: boolean; text: string }

/** Downloads the pinned commit, checks the skill's files, copies them, and writes the profiles. */
async function installSkill(io: SetupIo, p: SkillPaths, s: SkillPin, say: (line: string) => void): Promise<Done | undefined> {
  let tmp: string | undefined
  try {
    say(`Downloading ${s.repo} at ${s.commit.slice(0, 7)} (about ${s.tarballMb} MB)…`)
    let tgz: Uint8Array
    try {
      tgz = await io.fetch(s.url)
    } catch (e) {
      return { ok: false, text: `Could not download ${s.url}: ${(e as Error).message}` }
    }
    tmp = io.tempDir()
    io.write(join(tmp, 'skill.tar.gz'), tgz)
    const r = await io.run('tar', ['-xzf', join(tmp, 'skill.tar.gz'), '-C', tmp, '--strip-components=1', `diagram-design-${s.commit}/${s.folder}`], say)
    if (!r.ok) return { ok: false, text: `tar could not unpack it: ${lastLine(r)}` }
    const src = join(tmp, s.folder)
    const list = io.files(src)
    if (list.other.length) return { ok: false, text: `The download has links or other non-files (${list.other.slice(0, 3).join(', ')}): nothing written.` }
    const got = manifestHash(io, src, list.files)
    if (list.files.length !== s.files || got !== s.sha256) return { ok: false, text: `The download isn't the pinned copy (${list.files.length} files, SHA-256 ${got}): nothing written.` }
    say(`Checked: ${list.files.length} files, the pinned SHA-256.`)
    const pristine = io.read(join(src, 'references', 'style-guide.md'))
    io.copyDir(src, p.dest)
    say(`Wrote ${p.dest}`)
    const now = io.now()
    const def = join(p.profiles, 'default.md')
    if (!io.exists(def) && pristine !== undefined) {
      io.write(def, profile('Default', 'default', 'Pristine shipped style guide', pristine, now))
      say(`Wrote ${def}`)
    }
    const clued = join(p.profiles, 'clued.md')
    if (!io.exists(clued)) {
      io.write(clued, profile('clued', 'clued', 'clued\'s dark diagram look', cluedStyleGuide(), now))
      say(`Wrote ${clued}`)
    }
    // The skill's own "load clued": the profile, header and all, over the copy's working style guide.
    io.write(join(p.dest, 'references', 'style-guide.md'), io.read(clued) ?? '')
    say('Made clued the skill\'s style (references/style-guide.md)')
    return undefined
  } catch (e: any) {
    return { ok: false, text: `Could not install it: ${e?.code ?? e?.message ?? e}` }
  } finally {
    if (tmp) io.removeDir(tmp)
  }
}

/** The venv with Playwright, and its headless Chromium. */
async function installExport(io: SetupIo, p: SkillPaths, python: string, say: (line: string) => void): Promise<Done | undefined> {
  say(`${python} -m venv ${p.venv}`)
  let r = await io.run(python, ['-m', 'venv', p.venv], say)
  if (!r.ok) return { ok: false, text: `Could not make the venv: ${lastLine(r)}${io.isWsl || io.env.WSL_DISTRO_NAME ? ' (on Ubuntu: sudo apt install python3-venv)' : ''}` }
  say(`pip install ${PLAYWRIGHT_PINS.join(' ')}`)
  r = await io.run(p.venvPython, PIP_ARGS, say)
  if (!r.ok) return { ok: false, text: `pip failed: ${lastLine(r)}` }
  say('playwright install --only-shell chromium')
  r = await io.run(p.venvPython, BROWSER_ARGS, say)
  if (!r.ok) return { ok: false, text: `Playwright could not install its Chromium: ${lastLine(r)}` }
  return undefined
}

export async function skillPlan(io: SetupIo, s: SkillPin = DIAGRAM_SKILL): Promise<Plan> {
  const home = io.env.HOME
  if (!home) return { error: 'HOME is not set' }
  const p = paths(home)
  const needSkill = !io.exists(p.dest)
  if (!needSkill && !io.exists(join(p.dest, 'SKILL.md'))) return { error: `${p.dest} is there but has no SKILL.md: move it away first` }
  const ex = await exporter(io, p)
  const needExport = 'why' in ex
  if (!needSkill && !needExport) return { error: 'it is installed, and its PNG export runs' }
  const maker = needExport ? await venvMaker(io) : undefined
  const mac = process.platform === 'darwin'
  if (!needSkill && !maker) return { error: `its PNG export needs Python 3.10 or later, and there is none on PATH${mac ? ' (brew install python)' : ''}` }
  const steps: string[] = []
  if (needSkill)
    steps.push(
      `Downloads diagram-design (MIT, by Cathryn Lavery) at commit ${s.commit.slice(0, 7)} (${s.version}): GitHub's ${s.tarballMb} MB tarball of github.com/${s.repo} at that commit, of which only ${s.folder} is kept (${s.files} files, ${(s.bytes / 2 ** 20).toFixed(1)} MB), checked against its pinned SHA-256 before anything is written.`,
      `Writes it to ${p.dest}, where Claude Code finds user skills. No plugin or marketplace; nothing else in ~/.claude changes.`,
      `Writes ${join(p.profiles, 'default.md')} (the skill's own style, kept) and clued.md (clued's dark look), and makes clued the skill's style by writing it over the copy's references/style-guide.md.`,
    )
  else steps.push(`Leaves the diagram-design skill in ${p.dest} as it is.`)
  if (needExport && maker)
    steps.push(
      `For its PNG export (${ex.why}): makes a Python venv at ${p.venv} with ${maker.python} (${maker.version}), and installs into it from PyPI, as wheels only: ${PLAYWRIGHT_PINS.join(', ')} (about 40 MB).`,
      `Runs the venv's playwright install --only-shell chromium: downloads Chromium's headless shell and FFmpeg (about 100 MB, 270 MB unpacked) to ${mac ? '~/Library/Caches/ms-playwright' : '~/.cache/ms-playwright'}, unless it is there already.`,
    )
  const warn = needExport && !maker ? `Its PNG export can't run (${ex.why}) and needs Python 3.10 or later, which isn't on PATH: install one, then /setup again. Until then Claude can still draw with it, as HTML.` : undefined
  return {
    id: 'skill',
    title: needSkill ? 'Install the diagram-design skill for Claude?' : 'Set up the diagram skill\'s PNG export?',
    steps,
    ...(warn ? { warn } : {}),
    run: async say => {
      if (needSkill) {
        const r = await installSkill(io, p, s, say)
        if (r) return r
      }
      if (needExport && maker) {
        const r = await installExport(io, p, maker.python, say)
        if (r) return r
      }
      const now = await exporter(io, p)
      // Not set up (no Python for it, said in the plan's warning): the skill alone is still a success.
      if ('why' in now) return { ok: !(needExport && maker), text: `diagram-design is installed, but its PNG export can't run: ${now.why}.` }
      return { ok: true, text: `diagram-design is installed, in clued's look; its PNG export runs (${tilde(now.python, home)}). Claude uses it for explanatory diagrams.` }
    },
  }
}
