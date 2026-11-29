// The diagram-design skill in /setup (app/diagram-skill.ts): its status, and its install after a
// yes, against a temp HOME. The download, tar, python, pip and Playwright are fakes; the files are
// real, under the temp folder. Nothing here touches the real ~/.claude, ~/.diagram-design or PyPI.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  BROWSER_ARGS, cluedStyleGuide, DIAGRAM_SKILL, exporter, manifestHash, paths, PIP_ARGS, PLAYWRIGHT_PINS, PROBE, profile, skillPlan, skillStatus, venvMaker,
} from '../../app/diagram-skill.ts'
import type { SkillPin } from '../../app/diagram-skill.ts'
import type { Ran } from '../../app/notify.ts'
import { plan, statuses, systemIo } from '../../app/setup.ts'
import type { Plan, SetupIo } from '../../app/setup.ts'

const ok = (stdout = ''): Ran => ({ ok: true, code: 0, stdout, stderr: '' })
const fail = (stderr: string): Ran => ({ ok: false, code: 1, stdout: '', stderr })

/** The skill's files, as the tarball's skills/diagram-design holds them. */
const SKILL: Record<string, string> = {
  'SKILL.md': '---\nname: diagram-design\n---\n# Diagram Design\n',
  'references/style-guide.md': '# Style Guide\n\n| `paper` | x | `#f5f5f5` | `#2d3142` |\n',
  'scripts/export_png.py': 'print("png")\n',
}

/** The pin of a fixture: its manifest hash, made here the long way. */
function pinOf(files: Record<string, string>): SkillPin {
  const lines = Object.keys(files).sort().map(f => `${createHash('sha256').update(files[f]!).digest('hex')}  ${f}\n`).join('')
  return { ...DIAGRAM_SKILL, url: 'https://example.test/skill.tar.gz', files: Object.keys(files).length, sha256: createHash('sha256').update(lines).digest('hex') }
}

type Py = 'ok' | 'nomod' | 'nobrowser' | 'broken'
type Opts = {
  /** Pythons on PATH and their versions. */
  pythons?: Record<string, string>
  /** What the export probe does in each python (by name, or 'venv'). */
  probe?: Record<string, Py>
  /** What the tarball unpacks to; a symlink when the value starts with '->'. */
  tarball?: Record<string, string>
  fetchFails?: boolean
  tarFails?: boolean
  venvFails?: boolean
  pipFails?: boolean
  browserFails?: boolean
  /** Playwright installed in the venv makes its probe pass. */
  browserFixes?: boolean
}

function fake(o: Opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'clued-skill-'))
  const home = join(dir, 'home')
  const bin = join(dir, 'bin')
  mkdirSync(home)
  mkdirSync(bin)
  const pythons = o.pythons ?? { python3: '3.12.1' }
  for (const name of Object.keys(pythons)) {
    writeFileSync(join(bin, name), '#!/bin/sh\n')
    chmodSync(join(bin, name), 0o755)
  }
  const probe = { ...(o.probe ?? {}) }
  const calls: string[][] = []
  const real = systemIo({ PATH: bin, HOME: home }, false)
  const p = paths(home)
  const nameOf = (cmd: string) => (cmd === p.venvPython ? 'venv' : cmd.split('/').pop()!)
  const io: SetupIo = {
    ...real,
    exec: async (cmd, args) => {
      calls.push([nameOf(cmd), ...args.map(a => (a === PROBE ? '<probe>' : a))])
      if (args[1] === PROBE) {
        const r = probe[nameOf(cmd)] ?? 'nomod'
        if (r === 'ok') return ok('149.0.7827.55\n')
        if (r === 'nomod') return fail('Traceback (most recent call last):\nModuleNotFoundError: No module named \'playwright\'')
        if (r === 'nobrowser') return fail('playwright._impl._errors.Error: BrowserType.launch: Executable doesn\'t exist at /x/chrome-headless-shell\n╚ Please run the following command: playwright install ╝')
        return fail('Error: libnss3.so: cannot open shared object file')
      }
      const v = pythons[nameOf(cmd)]
      return v ? ok(`${v}\n`) : fail(`spawn ${cmd} ENOENT`)
    },
    run: async (cmd, args, line) => {
      calls.push([nameOf(cmd), ...args])
      if (cmd === 'tar') {
        if (o.tarFails) return fail('tar: Error is not recoverable: exiting now')
        const into = join(args[args.indexOf('-C') + 1]!, DIAGRAM_SKILL.folder)
        for (const [f, text] of Object.entries(o.tarball ?? SKILL)) {
          mkdirSync(dirname(join(into, f)), { recursive: true })
          if (text.startsWith('->')) symlinkSync(text.slice(2), join(into, f))
          else writeFileSync(join(into, f), text)
        }
        return ok()
      }
      if (args.includes('venv')) {
        if (o.venvFails) return fail('The virtual environment was not created successfully because ensurepip is not available.')
        mkdirSync(dirname(p.venvPython), { recursive: true })
        writeFileSync(p.venvPython, '')
        return ok()
      }
      if (args.includes('pip')) {
        line('Successfully installed playwright-1.61.0')
        return o.pipFails ? fail('ERROR: Could not find a version that satisfies the requirement playwright==1.61.0') : ok()
      }
      if (args.includes('playwright')) {
        if (o.browserFails) return fail('Error: Download failed: server returned code 403')
        if (o.browserFixes ?? true) probe.venv = 'ok'
        return ok()
      }
      throw new Error(`unexpected ${cmd} ${args.join(' ')}`)
    },
    fetch: async url => {
      calls.push(['fetch', url])
      if (o.fetchFails) throw new Error('getaddrinfo ENOTFOUND example.test')
      return new Uint8Array([31, 139, 8])
    },
    now: () => new Date(2026, 10, 29, 10, 0),
  }
  return { io, home, bin, p, calls, done: () => rmSync(dir, { recursive: true, force: true }) }
}

function runnable(p: Plan): Extract<Plan, { id: string }> {
  if ('error' in p) assert.fail(`no plan: ${p.error}`)
  return p
}

/** The skill there already, as an install leaves it. */
function installed(f: ReturnType<typeof fake>) {
  mkdirSync(join(f.p.dest, 'references'), { recursive: true })
  writeFileSync(join(f.p.dest, 'SKILL.md'), SKILL['SKILL.md']!)
}

describe('diagram skill: clued\'s style guide', () => {
  test('it is a whole style guide with every semantic role, and the profile header is the skill\'s', () => {
    const g = cluedStyleGuide()
    assert.match(g, /^# Style Guide\n/)
    for (const role of ['paper', 'paper-2', 'ink', 'ink-strong', 'muted', 'soft', 'rule', 'rule-solid', 'accent', 'accent-tint', 'link'])
      assert.match(g, new RegExp(`^\\| \`${role}\` \\|`, 'm'), role)
    assert.match(g, /^\| `paper` \| Page background, default node fill \| `#10171d`/m)
    assert.match(g, /^## Typography$/m)
    assert.match(g, /^Font source: `web`$/m)
    assert.match(g, /Keep the full-size paper rect/)
    assert.equal(profile('clued', 'clued', 'n', '# Style Guide\n', new Date(2026, 0, 5)), '<!-- diagram-design-profile\nname: clued\nslug: clued\nsource-url: none\ncreated: 2026-01-05\nupdated: 2026-01-05\nnotes: n\n-->\n# Style Guide\n')
  })

  test('every text token reads at 4.5:1 or better on the paper and the node fill', () => {
    const g = cluedStyleGuide()
    const hex = (role: string) => new RegExp(`^\\| \`${role}\` \\|[^|]*\\| \`(#[0-9a-f]{6})\``, 'm').exec(g)![1]!
    const lum = (h: string) => {
      const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
      return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!
    }
    const ratio = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
      return (x! + 0.05) / (y! + 0.05)
    }
    for (const role of ['ink', 'muted', 'soft', 'accent', 'link']) {
      assert.ok(ratio(hex(role), hex('paper')) >= 4.5, `${role} on paper`)
      assert.ok(ratio(hex(role), hex('paper-2')) >= 4.5, `${role} on the node fill`)
    }
  })
})

describe('diagram skill: status', () => {
  test('not installed; installed without a SKILL.md; no HOME', async () => {
    const f = fake()
    try {
      assert.deepEqual(await skillStatus(f.io), { id: 'skill', name: 'Diagram skill', state: 'missing', text: 'Explanatory and architecture diagrams, drawn by Claude with the diagram-design skill: not installed, so Mermaid only' })
      mkdirSync(f.p.dest, { recursive: true })
      assert.equal((await skillStatus(f.io)).text, '~/.claude/skills/diagram-design is there but has no SKILL.md: move it away, then install')
      assert.equal((await skillStatus({ ...f.io, env: {} })).text, 'HOME is not set')
      assert.deepEqual(await plan({ ...f.io, env: {} }, 'skill'), { error: 'HOME is not set' })
      assert.deepEqual(await skillPlan(f.io), { error: `${f.p.dest} is there but has no SKILL.md: move it away first` })
      // Nothing was asked of python for a skill that isn't there.
      assert.deepEqual(f.calls, [])
    } finally {
      f.done()
    }
  })

  test('installed: its export runs with python3, or why not', async () => {
    for (const [py, text] of [
      ['ok', 'diagram-design is in ~/.claude/skills; its PNG export runs (python3, Chromium 149.0.7827.55)'],
      ['nomod', 'diagram-design is in ~/.claude/skills, but its PNG export can\'t run: python3 has no Playwright'],
      ['nobrowser', 'diagram-design is in ~/.claude/skills, but its PNG export can\'t run: python3 has Playwright but not its Chromium'],
      ['broken', 'diagram-design is in ~/.claude/skills, but its PNG export can\'t run: python3 can\'t start Chromium (Error: libnss3.so: cannot open shared object file)'],
    ] as const) {
      const f = fake({ probe: { python3: py } })
      try {
        installed(f)
        const s = await skillStatus(f.io)
        assert.equal(s.text, text)
        assert.equal(s.state, py === 'ok' ? 'ok' : 'missing')
      } finally {
        f.done()
      }
    }
  })

  test('the venv\'s python comes first; no python at all', async () => {
    const f = fake({ pythons: {}, probe: { venv: 'ok' } })
    try {
      installed(f)
      assert.deepEqual(await exporter(f.io, f.p), { why: 'there is no python3' })
      mkdirSync(dirname(f.p.venvPython), { recursive: true })
      writeFileSync(f.p.venvPython, '')
      assert.equal((await skillStatus(f.io)).text, 'diagram-design is in ~/.claude/skills; its PNG export runs (~/.local/share/diagram-design-venv/bin/python, Chromium 149.0.7827.55)')
    } finally {
      f.done()
    }
  })

  test('statuses lists it after the diagram tool', async () => {
    const f = fake()
    try {
      const s = await statuses(f.io)
      assert.deepEqual(s.slice(0, 2).map(x => x.id), ['diagrams', 'skill'])
    } finally {
      f.done()
    }
  })

  test('the python a venv is made with: the newest 3.10 or later on PATH', async () => {
    let f = fake({ pythons: { python3: '3.9.6', 'python3.11': '3.11.4', 'python3.13': '3.13.0' } })
    try {
      assert.deepEqual(await venvMaker(f.io), { python: join(f.bin, 'python3.13'), version: '3.13.0' })
    } finally {
      f.done()
    }
    f = fake({ pythons: { python3: '3.9.6' } })
    try {
      assert.equal(await venvMaker(f.io), undefined)
    } finally {
      f.done()
    }
  })
})

describe('diagram skill: install', () => {
  test('a fresh install, with the venv: what it says, then the files and profiles it writes', async () => {
    const f = fake()
    const pin = pinOf(SKILL)
    try {
      const p = runnable(await plan(f.io, 'skill', { skill: pin }))
      assert.equal(p.title, 'Install the diagram-design skill for Claude?')
      assert.equal(p.steps.length, 5)
      assert.match(p.steps[0]!, /^Downloads diagram-design \(MIT, by Cathryn Lavery\) at commit 795eec4 \(2\.6\.181\): GitHub's 24 MB tarball of github\.com\/cathrynlavery\/diagram-design at that commit, of which only skills\/diagram-design is kept \(3 files, 5\.7 MB\), checked against its pinned SHA-256 before anything is written\.$/)
      assert.equal(p.steps[1], `Writes it to ${f.p.dest}, where Claude Code finds user skills. No plugin or marketplace; nothing else in ~/.claude changes.`)
      assert.match(p.steps[2]!, /default\.md \(the skill's own style, kept\) and clued\.md \(clued's dark look\)/)
      assert.equal(p.steps[3], `For its PNG export (python3 has no Playwright): makes a Python venv at ${f.p.venv} with ${join(f.bin, 'python3')} (3.12.1), and installs into it from PyPI, as wheels only: ${PLAYWRIGHT_PINS.join(', ')} (about 40 MB).`)
      assert.match(p.steps[4]!, /playwright install --only-shell chromium: downloads Chromium's headless shell and FFmpeg/)
      assert.equal(p.warn, undefined)
      // Only looked: nothing downloaded or written yet.
      assert.ok(!f.calls.some(c => c[0] === 'fetch' || c[0] === 'tar'))
      assert.ok(!existsSync(f.p.dest))

      const said: string[] = []
      const r = await p.run(l => said.push(l))
      assert.deepEqual(r, { ok: true, text: 'diagram-design is installed, in clued\'s look; its PNG export runs (~/.local/share/diagram-design-venv/bin/python). Claude uses it for explanatory diagrams.' })
      assert.equal(said[0], 'Downloading cathrynlavery/diagram-design at 795eec4 (about 24 MB)…')
      assert.ok(said.includes('Checked: 3 files, the pinned SHA-256.'))
      assert.deepEqual(f.calls.filter(c => c[0] !== 'python3' || c[1] !== '-c').map(c => c.slice(0, 2)), [
        ['fetch', pin.url], ['tar', '-xzf'], ['python3', '-m'], ['venv', '-m'], ['venv', '-m'], ['venv', '-c'],
      ])
      const tar = f.calls.find(c => c[0] === 'tar')!
      assert.deepEqual(tar, ['tar', '-xzf', join(tar[4]!, 'skill.tar.gz'), '-C', tar[4]!, '--strip-components=1', `diagram-design-${DIAGRAM_SKILL.commit}/skills/diagram-design`])
      assert.deepEqual(f.calls.filter(c => c[0] === 'venv' && c[1] === '-m').map(c => c.slice(1)), [PIP_ARGS, BROWSER_ARGS])
      // The skill's files, the profiles, and clued's style over the copy's style guide.
      assert.equal(readFileSync(join(f.p.dest, 'SKILL.md'), 'utf8'), SKILL['SKILL.md'])
      assert.equal(readFileSync(join(f.p.dest, 'scripts', 'export_png.py'), 'utf8'), SKILL['scripts/export_png.py'])
      const def = readFileSync(join(f.p.profiles, 'default.md'), 'utf8')
      assert.equal(def, profile('Default', 'default', 'Pristine shipped style guide', SKILL['references/style-guide.md']!, new Date(2026, 10, 29)))
      const clued = readFileSync(join(f.p.profiles, 'clued.md'), 'utf8')
      assert.equal(clued, profile('clued', 'clued', 'clued\'s dark diagram look', cluedStyleGuide(), new Date(2026, 10, 29)))
      assert.equal(readFileSync(join(f.p.dest, 'references', 'style-guide.md'), 'utf8'), clued)
      // The temp folder is gone.
      assert.ok(!existsSync(tar[4]!))
      // Then: there, and nothing more to do.
      assert.equal((await skillStatus(f.io)).state, 'ok')
      assert.deepEqual(await skillPlan(f.io, pin), { error: 'it is installed, and its PNG export runs' })
    } finally {
      f.done()
    }
  })

  test('python3 can export already: no venv; a saved clued profile is the one loaded', async () => {
    const f = fake({ probe: { python3: 'ok' } })
    try {
      mkdirSync(f.p.profiles, { recursive: true })
      writeFileSync(join(f.p.profiles, 'clued.md'), 'mine\n')
      writeFileSync(join(f.p.profiles, 'default.md'), 'kept\n')
      const p = runnable(await skillPlan(f.io, pinOf(SKILL)))
      assert.equal(p.steps.length, 3)
      const r = await p.run(() => {})
      assert.deepEqual(r, { ok: true, text: 'diagram-design is installed, in clued\'s look; its PNG export runs (python3). Claude uses it for explanatory diagrams.' })
      assert.ok(!f.calls.some(c => c[1] === '-m'))
      assert.equal(readFileSync(join(f.p.profiles, 'default.md'), 'utf8'), 'kept\n')
      assert.equal(readFileSync(join(f.p.dest, 'references', 'style-guide.md'), 'utf8'), 'mine\n')
    } finally {
      f.done()
    }
  })

  test('not the pinned copy, links in it, or a failed download or tar: nothing written', async () => {
    const cases: [Opts, RegExp][] = [
      [{ tarball: { ...SKILL, 'SKILL.md': 'changed\n' } }, /^The download isn't the pinned copy \(3 files, SHA-256 [0-9a-f]{64}\): nothing written\.$/],
      [{ tarball: { ...SKILL, 'extra.md': 'x' } }, /^The download isn't the pinned copy \(4 files/],
      [{ tarball: { ...SKILL, 'scripts/link': '->/etc/passwd' } }, /^The download has links or other non-files \(scripts\/link\): nothing written\.$/],
      [{ fetchFails: true }, /^Could not download https:\/\/example\.test\/skill\.tar\.gz: getaddrinfo ENOTFOUND example\.test$/],
      [{ tarFails: true }, /^tar could not unpack it: tar: Error is not recoverable: exiting now$/],
    ]
    for (const [o, want] of cases) {
      const f = fake({ ...o, probe: { python3: 'ok' } })
      try {
        const r = await runnable(await skillPlan(f.io, pinOf(SKILL))).run(() => {})
        assert.equal(r.ok, false)
        assert.match(r.text, want)
        assert.ok(!existsSync(f.p.dest), 'no skill written')
        assert.ok(!existsSync(f.p.profiles), 'no profile written')
      } finally {
        f.done()
      }
    }
  })

  test('the skill there, its export not: only the venv; and its failures', async () => {
    for (const [o, want] of [
      [{}, { ok: true, text: 'diagram-design is installed, in clued\'s look; its PNG export runs (~/.local/share/diagram-design-venv/bin/python). Claude uses it for explanatory diagrams.' }],
      [{ venvFails: true }, { ok: false, text: 'Could not make the venv: The virtual environment was not created successfully because ensurepip is not available.' }],
      [{ pipFails: true }, { ok: false, text: 'pip failed: ERROR: Could not find a version that satisfies the requirement playwright==1.61.0' }],
      [{ browserFails: true }, { ok: false, text: 'Playwright could not install its Chromium: Error: Download failed: server returned code 403' }],
      [{ browserFixes: false }, { ok: false, text: 'diagram-design is installed, but its PNG export can\'t run: ~/.local/share/diagram-design-venv/bin/python has no Playwright.' }],
    ] as [Opts, { ok: boolean; text: string }][]) {
      const f = fake(o)
      try {
        installed(f)
        const p = runnable(await skillPlan(f.io))
        assert.equal(p.title, 'Set up the diagram skill\'s PNG export?')
        assert.equal(p.steps[0], `Leaves the diagram-design skill in ${f.p.dest} as it is.`)
        assert.deepEqual(await p.run(() => {}), want)
        assert.ok(!f.calls.some(c => c[0] === 'fetch'))
      } finally {
        f.done()
      }
    }
    // WSL: what to install for venv.
    const f = fake({ venvFails: true })
    try {
      installed(f)
      const r = await runnable(await skillPlan({ ...f.io, isWsl: true })).run(() => {})
      assert.match(r.text, /\(on Ubuntu: sudo apt install python3-venv\)$/)
    } finally {
      f.done()
    }
  })

  test('no Python 3.10: the skill alone, with a warning; or nothing to do', async () => {
    const f = fake({ pythons: { python3: '3.9.6' } })
    try {
      const p = runnable(await skillPlan(f.io, pinOf(SKILL)))
      assert.equal(p.steps.length, 3)
      assert.equal(p.warn, 'Its PNG export can\'t run (python3 has no Playwright) and needs Python 3.10 or later, which isn\'t on PATH: install one, then /setup again. Until then Claude can still draw with it, as HTML.')
      assert.deepEqual(await p.run(() => {}), { ok: true, text: 'diagram-design is installed, but its PNG export can\'t run: python3 has no Playwright.' })
      assert.match((await skillPlan(f.io) as { error: string }).error, /^its PNG export needs Python 3\.10 or later, and there is none on PATH/)
    } finally {
      f.done()
    }
  })

  test('a write that fails: said, and the temp folder still removed', async () => {
    const f = fake({ probe: { python3: 'ok' } })
    try {
      let tmp = ''
      const io: SetupIo = {
        ...f.io,
        tempDir: () => (tmp = f.io.tempDir()),
        copyDir: () => {
          throw Object.assign(new Error('no'), { code: 'EACCES' })
        },
      }
      assert.deepEqual(await runnable(await skillPlan(io, pinOf(SKILL))).run(() => {}), { ok: false, text: 'Could not install it: EACCES' })
      assert.ok(tmp && !existsSync(tmp))
    } finally {
      f.done()
    }
  })

  test('the pinned manifest hash is made as the pin says', () => {
    const dir = mkdtempSync(join(tmpdir(), 'clued-manifest-'))
    try {
      for (const [f, t] of Object.entries(SKILL)) {
        mkdirSync(dirname(join(dir, f)), { recursive: true })
        writeFileSync(join(dir, f), t)
      }
      const io = systemIo({}, false)
      const list = io.files(dir)
      assert.deepEqual(list, { files: ['SKILL.md', 'references/style-guide.md', 'scripts/export_png.py'], other: [] })
      assert.equal(manifestHash(io, dir, list.files), pinOf(SKILL).sha256)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
