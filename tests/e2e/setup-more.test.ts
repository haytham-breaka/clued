// /setup's downloads, end to end, against a fake internet (fake-net.ts): the app's own fetch, through
// Node's proxy support to a local proxy that tunnels only the pinned hosts to a local HTTPS server.
// The diagram skill's tarball and the Cascadia zip are fakes, so the pinned SHA-256 refuses them:
// nothing may be written or registered then. Also `clued setup` from the shell, and n / Esc never
// downloading. Python, npm and reg.exe are fakes first on an isolated PATH, temp files go to the
// test's own TMPDIR, HOME is a temp dir: nothing reaches the network or this machine's own setup.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { CASCADIA } from '../../app/setup.ts'
import { DIAGRAM_SKILL } from '../../app/diagram-skill.ts'
import { makeZip } from '../unit/zip-make.ts'
import { fakeNet, hasOpenssl, rangesOnly, zipAtEnd } from './fake-net.ts'
import type { Route } from './fake-net.ts'
import { rowOf, withApp } from './harness.ts'

const REPO = join(import.meta.dirname, '..', '..')
const skip = hasOpenssl ? false : 'needs openssl to make the fake servers\' certificates'
const SKILL_HOST = 'codeload.github.com'
const SKILL_PATH = new URL(DIAGRAM_SKILL.url).pathname
const FONT_HOST = 'github.com'
const FONT_PATH = new URL(CASCADIA.url).pathname

const script = (path: string, body: string) => {
  writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`)
  chmodSync(path, 0o755)
}

/** Pythons with no Playwright (python3 and python3.10 to 3.14, so no real one is asked); each call logged. */
function fakePythons(dir: string) {
  for (const name of ['python3', 'python3.10', 'python3.11', 'python3.12', 'python3.13', 'python3.14'])
    script(join(dir, 'bin', name), [
      `printf '%s\\n' "$(basename "$0") $*" >> '${dir}/python.log'`,
      'case "$*" in',
      "  *sync_playwright*) echo \"ModuleNotFoundError: No module named 'playwright'\" >&2; exit 1 ;;",
      '  *version_info*) echo 3.12.1 ;;',
      '  *) exit 1 ;;',
      'esac',
    ].join('\n'))
}

/** npm that only says where its prefix is; an install is logged and does nothing. */
const fakeNpm = (dir: string) => script(join(dir, 'bin', 'npm'), `echo "npm $*" >> '${dir}/npm.log'\n[ "$1" = prefix ] && { echo '${dir}/npm'; exit 0; }\nexit 0`)

/** GitHub's tarball of the skill, as a fake: the right layout, the wrong files. */
function fakeSkillTarball(dir: string): Buffer {
  const root = join(dir, 'tarball-src', `diagram-design-${DIAGRAM_SKILL.commit}`, 'skills', 'diagram-design')
  mkdirSync(join(root, 'references'), { recursive: true })
  writeFileSync(join(root, 'SKILL.md'), '---\nname: diagram-design\n---\nNot the reviewed copy.\n')
  writeFileSync(join(root, 'references', 'style-guide.md'), 'tampered\n')
  execFileSync('tar', ['-czf', join(dir, 'skill.tgz'), '-C', join(dir, 'tarball-src'), `diagram-design-${DIAGRAM_SKILL.commit}`])
  return execFileSync('cat', [join(dir, 'skill.tgz')])
}

/** The Cascadia release zip, as a fake of its real size: the two fonts at their real sizes, the wrong bytes. */
function fakeCascadia(): Buffer {
  const files = CASCADIA.files.map(f => ({ name: f.entry, data: Buffer.alloc(f.size, 7) }))
  return zipAtEnd(makeZip(files), CASCADIA.zipSize)
}

const serve = (data: Buffer): Route => (_req, res) => void res.writeHead(200, { 'Content-Length': data.length }).end(data)
const down: Route = (_req, res) => void res.writeHead(503).end('down')

/** Every file under `dir`, relative to it. */
const filesUnder = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => !e.isDirectory()).map(e => join(e.parentPath, e.name).slice(dir.length + 1)).sort() : []

/** This machine's own diagram-skill places (if any): their mtimes, to show the tests never touch them. */
const REAL = [join(homedir(), '.claude', 'skills'), join(homedir(), '.diagram-design'), join(homedir(), '.local', 'share', 'diagram-design-venv')]
const realStamp = () => REAL.map(p => (existsSync(p) ? statSync(p).mtimeMs : 0)).join(',')

describe('/setup downloads, against a fake internet', { skip }, () => {
  test('the diagram skill: n and Esc download nothing; y downloads the tarball, which isn\'t the pinned copy, so nothing is written', async () => {
    const before = realStamp()
    const holder = realpathSync(mkdtempSync(join(tmpdir(), 'clued-e2e-net-')))
    const net = await fakeNet(holder, { [`${SKILL_HOST}${SKILL_PATH}`]: serve(fakeSkillTarball(holder)) })
    try {
      const env = net.env()
      await withApp(
        {
          isolatePath: true,
          setup: ({ dir }) => {
            fakePythons(dir)
            // Temp folders (the tarball unpacked) in the app's own dir, to see that they go.
            mkdirSync(join(dir, 'tmp'))
            env.TMPDIR = join(dir, 'tmp')
          },
          env,
        },
        async app => {
          await app.send('/setup')
          let s = await app.waitFor('ℹ Inline images')
          assert.match(rowOf(s, 'Diagram skill'), /— Diagram skill {7}Explanatory and architecture diagrams/)
          app.type('2')
          s = await app.waitFor('Install the diagram-design skill for Claude?')
          const flat = s.split('\n').map(l => l.slice(l.indexOf('│') + 1).trim()).join(' ')
          assert.match(flat, /checked against its pinned SHA-256 before anything is written/)
          assert.match(flat, /makes a Python venv at .*diagram-design-venv with .*python3\.\d+ \(3\.12\.1\)/)
          app.type('n')
          await app.waitFor('Nothing installed.')
          app.type('2')
          await app.waitFor('Install the diagram-design skill for Claude?')
          app.keys('Escape')
          await app.waitGone('Install the diagram-design skill for Claude?')
          assert.deepEqual(net.proxied, [], 'no download before a yes')
          app.type('2')
          await app.waitFor('Install the diagram-design skill for Claude?')
          app.type('y')
          s = await app.waitFor(/✗ Diagram skill/)
          s = await app.waitFor("isn't the pinned copy")
          const said = s.split('\n').map(l => l.slice(l.indexOf('│') + 1).trim()).join(' ')
          assert.match(said, /The download isn't the pinned copy \(2 files, SHA-256 [0-9a-f]{64}\): nothing written\./)
          assert.match(said, /Downloading cathrynlavery\/diagram-design at 795eec4/)
          // Nothing in HOME: no skill, no profiles, no venv; no Python run but the version checks.
          assert.deepEqual(filesUnder(app.home).filter(f => !f.startsWith('.clued/') && !f.startsWith('.claude/projects/')), [])
          assert.ok(!existsSync(join(app.home, '.claude', 'skills')))
          assert.doesNotMatch(app.read('python.log'), /-m venv|pip|playwright install/)
          // Its temp folder went with it.
          assert.deepEqual(filesUnder(join(app.dir, 'tmp')), [])
          // The one host asked for, once.
          assert.deepEqual(net.proxied, [`${SKILL_HOST}:443`])
          assert.deepEqual(net.asked.map(a => `${a.host}${a.path}`), [`${SKILL_HOST}${SKILL_PATH}`])
        },
      )
    } finally {
      await net.close()
      rmSync(holder, { recursive: true, force: true })
    }
    assert.equal(realStamp(), before, "this machine's own skill folders are untouched")
  })

  test('the Arabic font in Windows Terminal: only ranges of the zip; a font that isn\'t the pinned one is refused before anything is written or registered', async () => {
    const holder = realpathSync(mkdtempSync(join(tmpdir(), 'clued-e2e-net-')))
    const zip = fakeCascadia()
    const net = await fakeNet(holder, { [`${FONT_HOST}${FONT_PATH}`]: rangesOnly(zip, CASCADIA.zipSize) })
    try {
      await withApp(
        {
          isolatePath: true,
          env: { WT_SESSION: 'fake-session', WSL_DISTRO_NAME: 'Fake', ...net.env() },
          setup: ({ dir }) => {
            fakePythons(dir)
            // Windows' fonts: Courier New and Simplified Arabic Fixed, none per user; every reg.exe logged.
            script(join(dir, 'bin', 'reg.exe'), [
              `printf '%s\\n' "reg.exe $*" >> '${dir}/reg.log'`,
              'case "$1 $2" in',
              `  'query HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts') printf '\\r\\nHKEY_LOCAL_MACHINE\\\\Fonts\\r\\n    Courier New (TrueType)    REG_SZ    cour.ttf\\r\\n    Simplified Arabic Fixed (TrueType)    REG_SZ    simpfxo.ttf\\r\\n' ;;`,
              "  query*) echo 'ERROR: The system was unable to find the specified registry key or value.' >&2; exit 1 ;;",
              'esac',
              'exit 0',
            ].join('\n'))
          },
        },
        async app => {
          await app.send('/setup')
          let s = await app.waitFor('ℹ Inline images')
          assert.match(rowOf(s, 'Arabic font'), /— Arabic font {9}Arabic in Windows Terminal needs Cascadia Mono NF/)
          app.type('3')
          s = await app.waitFor('Install Cascadia Mono NF, for your Windows user?')
          app.type('n')
          await app.waitFor('Nothing installed.')
          assert.deepEqual(net.proxied, [], 'no download before a yes')
          app.type('3')
          await app.waitFor('Install Cascadia Mono NF, for your Windows user?')
          app.type('y')
          s = await app.waitFor("isn't the pinned one")
          const said = s.split('\n').map(l => l.slice(l.indexOf('│') + 1).trim()).join(' ')
          assert.match(said, /CascadiaMonoNF\.ttf isn't the pinned one \(its SHA-256 is [0-9a-f]{64}\): nothing written\./)
          // Nothing written to the fonts folder, and no font registered (the click handler's own reg.exe adds are apart).
          assert.deepEqual(filesUnder(join(app.dir, 'win', 'Local', 'Microsoft')), [])
          const reg = app.read('reg.log')
          assert.doesNotMatch(reg, /add HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts/)
          assert.match(reg, /query HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts/)
          // Only github.com, and only ranges: the zip's end (its central directory), then the font's header and bytes.
          assert.deepEqual([...new Set(net.proxied)], [`${FONT_HOST}:443`])
          assert.ok(net.asked.length >= 3 && net.asked.every(a => a.host === FONT_HOST && a.path === FONT_PATH && /^bytes=\d+-\d+$/.test(a.range ?? '')), JSON.stringify(net.asked))
          const fetched = net.asked.reduce((n, a) => { const [f, t] = a.range!.slice(6).split('-').map(Number); return n + t! - f! + 1 }, 0)
          assert.ok(fetched < 1_000_000, `${fetched} bytes asked for, of a ${CASCADIA.zipSize}-byte zip`)
        },
      )
    } finally {
      await net.close()
      rmSync(holder, { recursive: true, force: true })
    }
  })

  /** `bin/clued setup …` in a temp HOME on the fakes, `answers` on stdin: its output and exit code. */
  async function cli(dir: string, args: string[], answers: string, env: Record<string, string>) {
    const nodeBin = join(dir, 'node-bin')
    if (!existsSync(nodeBin)) {
      mkdirSync(nodeBin)
      symlinkSync(process.execPath, join(nodeBin, 'node'))
    }
    const child = spawn('bash', [join(REPO, 'bin', 'clued'), 'setup', ...args], {
      cwd: dir,
      env: { PATH: `${join(dir, 'bin')}:${nodeBin}:/usr/bin:/bin`, HOME: join(dir, 'home'), TMPDIR: join(dir, 'tmp'), LANG: 'C.UTF-8', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let out = ''
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (out += d))
    child.stdin.end(answers)
    const code = await new Promise<number | null>(r => child.on('close', r))
    return { out, code }
  }

  test('clued setup from the shell: --check downloads nothing; the walk skips on n, and a download that fails says so and exits 1', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'clued-e2e-cli-')))
    for (const d of ['bin', 'home', 'tmp', 'npm']) mkdirSync(join(dir, d))
    fakePythons(dir)
    fakeNpm(dir)
    const net = await fakeNet(dir, { [`${SKILL_HOST}${SKILL_PATH}`]: down })
    try {
      let r = await cli(dir, ['--check'], '', net.env())
      assert.equal(r.code, 0, r.out)
      assert.match(r.out, /^clued: the optional extras\n\n— Diagrams: Diagrams in replies need mmdc: Mermaid blocks show as code\n— Diagram skill: Explanatory and architecture diagrams/)
      assert.match(r.out, /· Arabic font: Only for Windows Terminal, from WSL/)
      assert.doesNotMatch(r.out, /\[y\/N\]/)
      assert.deepEqual(net.proxied, [])
      // n for the diagram tool, y for the skill: its download fails.
      r = await cli(dir, [], 'n\ny\n', net.env())
      assert.equal(r.code, 1, r.out)
      assert.match(r.out, /Install the diagram tool \(mmdc\)\?\n {2}• Runs: npm i -g @mermaid-js\/mermaid-cli\n[\s\S]*Install\? \[y\/N\] {3}Skipped\./)
      assert.match(r.out, /Install the diagram-design skill for Claude\?[\s\S]*Install\? \[y\/N\] {3}Downloading cathrynlavery\/diagram-design at 795eec4 \(about 24 MB\)…\n✗ Could not download https:\/\/codeload\.github\.com\/cathrynlavery\/diagram-design\/tar\.gz\/795eec47fd376e5dda0b9e056a49520060cd2f13: the server answered 503\n$/)
      assert.doesNotMatch(readIn(dir, 'npm.log'), /npm i /, 'n installed nothing')
      assert.deepEqual(net.proxied, [`${SKILL_HOST}:443`])
      assert.deepEqual(filesUnder(join(dir, 'home')), [])
      assert.deepEqual(filesUnder(join(dir, 'tmp')), [])
      // No answer at all (stdin closed): nothing is installed.
      r = await cli(dir, [], '', net.env())
      assert.equal(r.code, 0, r.out)
      assert.equal((r.out.match(/Skipped\./g) ?? []).length, 2)
      assert.equal(net.proxied.length, 1)
    } finally {
      await net.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

const readIn = (dir: string, rel: string) => (existsSync(join(dir, rel)) ? execFileSync('cat', [join(dir, rel)], { encoding: 'utf8' }) : '')
