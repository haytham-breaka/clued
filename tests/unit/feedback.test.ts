// /feedback and `clued feedback` (app/feedback.ts, app/feedback-cli.ts): the diagnostics and their redaction, the privacy
// check over what you typed, the issue's body, the new-issue link (encoded, cut to fit), the commands
// that open it and show the images (per platform, never run: fakes), and the view's keys and lines.
// Nothing here opens a browser, a folder or the clipboard, and nothing is ever posted.

import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import {
  APP_DIR, attachable, blocker, BUILT_IN, bugKey, claudeVersion, clipboardCommand, commitOf, CUT_NOTE, diagnostics, DRAG_NOTE, fieldText, findPrivate, fitIssue, flagsSaid, focus,
  gitEmail, IMAGES_WARN, issueBody, issueUrl, loadPatterns, MAX_URL, newView, NEW_ISSUE, oneLine, openIssue, osName, patternSources, placeholder, PUBLIC_NOTE, ran, reportOf, revealCommands,
  runCmd, scrub, SCREENSHOTS, setStep, setupSaid, size, stageImages, stamp, stepField, toggleChat, urlOpener, viewLines,
} from '../../app/feedback.ts'
import type { Box, Cmd, Facts, OpenIo, Row, View } from '../../app/feedback.ts'
import { main } from '../../app/feedback-cli.ts'
import type { CliIo } from '../../app/feedback-cli.ts'
import { cleanBugDirs, DAY_MS } from '../../app/retention.ts'
import type { Ran } from '../../app/notify.ts'
import { fitHint } from '../../app/text.ts'
import type { Line } from '../../app/text.ts'

// Made at run time, so the repo's privacy hook (which reads this file) finds no email or home path in it.
const at = (a: string, b: string) => [a, b].join('@')
const BOB = at('bob', 'corp.io')
const MINE = at('me', 'mine.dev')
const ALICE_MAIL = at('alice', 'corp.io')
const X_MAIL = at('x', 'corp.io')
const SOMEONE = at('someone', 'corp.io')
const HOME_A = ['', 'home', 'alice'].join('/')
const HOME_B = ['', 'home', 'bob'].join('/')
const USERS_C = ['', 'Users', 'carol'].join('/')
const WIN_A = ['C:', 'Users', 'Alice'].join('\\')
const WIN_B = ['C:', 'Users', 'Bob'].join('\\')

const root = mkdtempSync(join(tmpdir(), 'clued-bug-'))
after(() => rmSync(root, { recursive: true, force: true }))
let n = 0
const fresh = () => {
  const d = join(root, String(n++))
  mkdirSync(d, { recursive: true })
  return d
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')
const ok = (stdout = ''): Ran => ({ ok: true, code: 0, stdout, stderr: '' })
const fail = (code: Ran['code'] = 1): Ran => ({ ok: false, code, stdout: '', stderr: 'nope' })
const text = (ls: Line[]) => ls.map(l => l.map(s => s.text).join('')).join('\n')

const P = loadPatterns()
const WHO = { home: `${HOME_A}`, user: 'alice' }
// Made at run time, so this file holds no token-looking string of its own (the commit hook checks it).
const TOKEN = ['sk', 'ant', 'api03', 'Zx9'.repeat(8)].join('-')
const GH = `${'ghp'}_${'a1B2'.repeat(6)}`

describe('the privacy patterns', () => {
  test('are scripts/check-private.sh\'s own, the built-in copy the same', () => {
    const script = readFileSync(join(APP_DIR, 'scripts', 'check-private.sh'), 'utf8')
    assert.deepEqual(patternSources(script), BUILT_IN)
    // A script without them: the built-in ones.
    assert.deepEqual(patternSources(undefined), BUILT_IN)
    assert.deepEqual(patternSources("email='x+'"), { ...BUILT_IN, email: 'x+' })
    const none = loadPatterns(join(root, 'none.sh'))
    assert.equal(none.email.source, new RegExp(BUILT_IN.email).source)
  })

  test('flag emails (not the safe kinds), tokens, home-folder paths and your own git email and home', () => {
    const t = `mail ${BOB} or 1+x@users.noreply.github.com, key ${TOKEN}, at ${HOME_B}/x and ${WIN_B}\\y, ${MINE}, /srv/me`
    const f = findPrivate(t, P, [`${MINE}`, '/srv/me', 'ab'])
    assert.deepEqual(f.map(x => [t.slice(x.at, x.end), x.what]), [
      [`${BOB}`, 'an email address'],
      [TOKEN, 'a token or key'],
      [`${HOME_B}/`, 'a home-folder path'],
      [`${WIN_B}`, 'a home-folder path'],
      [`${MINE}`, 'an email address'],
      ['/srv/me', 'your home folder'],
    ])
    assert.equal(flagsSaid(t, f.slice(0, 1)), `an email address (${BOB})`)
    assert.deepEqual(findPrivate('The panel flickers when I resize the window.', P), [])
    // Overlapping finds are one.
    assert.equal(findPrivate(`x ${MINE}`, P, [`${MINE}`]).length, 1)
  })
})

describe('scrub', () => {
  test('home folder to ~, user names in paths and elsewhere, emails, tokens', () => {
    assert.equal(scrub(`${HOME_A}/.npm/bin/mmdc`, WHO, P), '~/.npm/bin/mmdc')
    assert.equal(scrub(`${HOME_B}/x and ${USERS_C}/y`, WHO, P), '/home/<user>/x and /Users/<user>/y')
    assert.equal(scrub(`${WIN_A}\\AppData\\Local\\clued`, WHO, P), 'C:\\Users\\<user>\\AppData\\Local\\clued')
    assert.equal(scrub('\\\\wsl.localhost\\Ubuntu\\home\\alice\\.clued', WHO, P), '\\\\wsl.localhost\\Ubuntu\\home\\<user>\\.clued')
    assert.equal(scrub(`owner=alice; mail=${ALICE_MAIL}`, WHO, P), 'owner=<user>; mail=<email>')
    assert.equal(scrub(`key ${TOKEN} and ${GH}`, WHO, P), 'key <token> and <token>')
    assert.equal(scrub('id 4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c', WHO, P), 'id <token>')
    // What isn't private stays: versions, kernel names, words.
    assert.equal(scrub('Linux 6.18.58.1-microsoft-standard-WSL2 · v22.20.0', WHO, P), 'Linux 6.18.58.1-microsoft-standard-WSL2 · v22.20.0')
    assert.equal(scrub('averyveryverylongwordwithoutdigits', WHO, P), 'averyveryverylongwordwithoutdigits')
    // A short user name (or none) isn't searched for in words.
    assert.equal(scrub('al is here', { home: '', user: 'al' }, P), 'al is here')
    assert.equal(scrub('/ stays', { home: '/', user: '' }), '/ stays')
  })
})

const FACTS: Facts = {
  version: '0.1.0',
  commit: 'e5b4d3f',
  os: 'Linux 6.18 (Ubuntu 24.04)',
  isWsl: true,
  env: { TERM_PROGRAM: 'vscode', WT_SESSION: 'abc-123', TMUX: '/tmp/tmux-1000/default,1,0', CLUED_BIDI: 'app', CLUED_DIR: `${HOME_A}/.clued`, CLUED_NOTE: `ping ${ALICE_MAIL}`, CLUED_KEY: TOKEN, PATH: `${HOME_A}/bin:/usr/bin`, ANTHROPIC_API_KEY: 'secret', USER: 'alice', HOME: `${HOME_A}` },
  images: 'sixel',
  node: 'v22.20.0',
  claude: '2.1.0 (Claude Code)',
  model: 'claude-opus-4-1',
  cols: 120,
  rows: 34,
  setup: setupSaid([{ name: 'Diagrams', state: 'ok' }, { name: 'Arabic font', state: 'na' }, { name: 'Font face', state: 'missing' }, { name: 'Click', state: 'error' }, { name: 'Inline images', state: 'info' }]),
}

describe('diagnostics', () => {
  test('only the listed facts, every value scrubbed', () => {
    const rows = diagnostics(FACTS, WHO, P)
    assert.deepEqual(rows, [
      ['clued', '0.1.0 (e5b4d3f)'],
      ['OS', 'Linux 6.18 (Ubuntu 24.04) · WSL: yes'],
      ['Terminal', 'TERM_PROGRAM=vscode · WT_SESSION: yes · images: sixel · tmux: yes'],
      ['Node', 'v22.20.0'],
      ['Claude Code', '2.1.0 (Claude Code)'],
      ['Model', 'claude-opus-4-1'],
      ['Settings', 'CLUED_BIDI=app · CLUED_DIR=~/.clued · CLUED_KEY=<token> · CLUED_NOTE=ping <email>'],
      ['Window', '120×34'],
      ['Setup', 'Diagrams: ok, Arabic font: n/a, Font face: missing, Click: unknown'],
    ])
    const all = rows.flat().join('\n')
    for (const leak of ['secret', 'abc-123', '/tmp/tmux', 'alice', '/usr/bin', TOKEN]) assert.ok(!all.includes(leak), leak)
    assert.deepEqual(findPrivate(all, P, [`${HOME_A}`]), [])
  })

  test('with little known', () => {
    const rows = diagnostics({ ...FACTS, version: '', commit: '', isWsl: false, env: {}, claude: '', model: '', cols: 0, setup: [] }, WHO, P)
    assert.deepEqual(rows, [
      ['clued', '?'],
      ['OS', 'Linux 6.18 (Ubuntu 24.04) · WSL: no'],
      ['Terminal', 'TERM_PROGRAM=(none) · WT_SESSION: no · images: sixel · tmux: no'],
      ['Node', 'v22.20.0'],
      ['Claude Code', 'not known'],
      ['Model', 'default'],
      ['Settings', 'none (no CLUED_* set)'],
    ])
  })

  test('what is asked of the system: the OS, the commit, claude --version, the git email', async () => {
    const calls: string[] = []
    const exec = (out: Ran) => async (cmd: string, args: string[]) => (calls.push(`${cmd} ${args.join(' ')}`), out)
    assert.equal(await osName({ platform: 'darwin', release: '24.1', exec: exec(ok('15.1\n')), read: () => undefined }), 'macOS 15.1')
    assert.equal(await osName({ platform: 'darwin', release: '24.1', exec: exec(fail()), read: () => undefined }), 'macOS (Darwin 24.1)')
    assert.equal(await osName({ platform: 'linux', release: '6.8', exec: exec(fail()), read: () => 'NAME=x\nPRETTY_NAME="Ubuntu 24.04 LTS"\n' }), 'Linux 6.8 (Ubuntu 24.04 LTS)')
    assert.equal(await osName({ platform: 'linux', release: '6.8', exec: exec(fail()), read: () => undefined }), 'Linux 6.8')
    assert.equal(await osName({ platform: 'win32', release: '10.0', exec: exec(fail()), read: () => undefined }), 'win32 10.0')
    assert.equal(await commitOf({ exec: exec(ok('abc1234\n')) }, '/tmp/c'), 'abc1234')
    assert.equal(await commitOf({ exec: exec(fail()) }), '')
    assert.equal(await claudeVersion({ exec: exec(ok('2.1.0 (Claude Code)\nmore\n')) }), '2.1.0 (Claude Code)')
    assert.equal(await claudeVersion({ exec: exec(fail()) }), '')
    assert.equal(await gitEmail({ exec: exec(ok(`${MINE}\n`)) }), `${MINE}`)
    assert.equal(await gitEmail({ exec: exec(fail()) }), '')
    assert.ok(calls.includes('sw_vers -productVersion') && calls.includes('git -C /tmp/c rev-parse --short HEAD') && calls.includes('claude --version') && calls.includes('git config --global user.email'))
  })
})

const DIAG: Row[] = [['clued', '0.1.0 (e5b4d3f)'], ['Node', 'v22.20.0']]

describe('the issue', () => {
  test('its body: the description, the screenshots line, the diagnostics, a footer', () => {
    assert.equal(issueBody({ title: 't', description: '  It flickers.\n\nOn resize.  ', diag: DIAG, images: 2 }),
      'It flickers.\n\nOn resize.\n\n**Screenshots:** (drag them here)\n\n### Diagnostics\n\n```text\nclued  0.1.0 (e5b4d3f)\nNode   v22.20.0\n```\n\n<sub>Opened from clued\'s /feedback.</sub>')
    assert.equal(issueBody({ title: 't', description: '', images: 0 }), '_(No description.)_\n\n<sub>Opened from clued\'s /feedback.</sub>')
    assert.equal(issueBody({ title: 't', description: 'x', images: 0 }, true), `x\n\n${CUT_NOTE}\n\n<sub>Opened from clued's /feedback.</sub>`)
    assert.equal(oneLine('  a\n  b  '), 'a b')
    assert.equal([...oneLine('é'.repeat(300))].length, 256)
  })

  test('the link: GitHub\'s new-issue page, every part encoded, the bug label', () => {
    const url = issueUrl('A & B? 100%', 'line 1\n# x & y=z\nعربي')
    assert.equal(url, `${NEW_ISSUE}?title=A%20%26%20B%3F%20100%25&labels=bug&body=line%201%0A%23%20x%20%26%20y%3Dz%0A%D8%B9%D8%B1%D8%A8%D9%8A`)
    const u = new URL(url)
    assert.equal(u.origin + u.pathname, 'https://github.com/haytham-breaka/clued/issues/new')
    assert.equal(u.searchParams.get('title'), 'A & B? 100%')
    assert.equal(u.searchParams.get('body'), 'line 1\n# x & y=z\nعربي')
    assert.equal(u.searchParams.get('labels'), 'bug')
  })

  test('a long description is cut to fit the link, with a note; a short one is not', () => {
    const short = fitIssue({ title: 'T', description: 'short', diag: DIAG, images: 0 })
    assert.equal(short.cut, false)
    assert.equal(short.url, issueUrl('T', short.body))
    const long = 'The panel flickers. ' + 'x'.repeat(9000) + ' THE END'
    const f = fitIssue({ title: 'Flicker\non resize', description: long, diag: DIAG, images: 1 })
    assert.equal(f.cut, true)
    assert.equal(f.title, 'Flicker on resize')
    assert.ok(f.url.length <= MAX_URL, String(f.url.length))
    assert.ok(f.url.length > MAX_URL - 20, 'as much as fits')
    const body = new URL(f.url).searchParams.get('body')!
    assert.equal(body, f.body)
    assert.match(body, /^The panel flickers\. x+ …\n\n_\(The description was cut here/)
    assert.ok(!body.includes('THE END'))
    assert.ok(body.includes(SCREENSHOTS) && body.includes('### Diagnostics'), 'the diagnostics are never cut')
    // Characters that take 9 bytes encoded, and a surrogate pair: never cut in half.
    const g = fitIssue({ title: 'T', description: '😀'.repeat(3000), images: 0 }, 2000)
    assert.ok(g.url.length <= 2000)
    assert.doesNotThrow(() => decodeURIComponent(g.url))
    // Nothing fits: the note alone.
    const h = fitIssue({ title: 'T', description: 'abc', images: 0 }, 10)
    assert.equal(h.cut, true)
    assert.match(h.body, /^…\n\n_\(The description/)
  })
})

describe('opening it', () => {
  test('the browser: explorer.exe on WSL and Windows (no PowerShell), open on macOS, xdg-open elsewhere', () => {
    assert.deepEqual(urlOpener('https://x/y?a=1&b=2', 'linux', true), { cmd: 'explorer.exe', args: ['https://x/y?a=1&b=2'] })
    assert.deepEqual(urlOpener('u', 'win32', false), { cmd: 'explorer.exe', args: ['u'] })
    assert.deepEqual(urlOpener('u', 'darwin', false), { cmd: 'open', args: ['u'] })
    assert.deepEqual(urlOpener('u', 'linux', false), { cmd: 'xdg-open', args: ['u'] })
  })

  test('the images: Explorer with the first selected, Finder revealing them, the folder on Linux', () => {
    const files = ['/tmp/b/1-a.png', '/tmp/b/2-b.jpg']
    assert.deepEqual(revealCommands(files, '/tmp/b', 'linux', true, p => `\\\\wsl.localhost\\U${p.replace(/\//g, '\\')}`), [{ cmd: 'explorer.exe', args: ['/select,\\\\wsl.localhost\\U\\tmp\\b\\1-a.png'] }])
    assert.deepEqual(revealCommands(files, '/tmp/b', 'linux', true, () => undefined), [])
    assert.deepEqual(revealCommands(files, 'C:\\b', 'win32', false), [{ cmd: 'explorer.exe', args: ['/select,/tmp/b/1-a.png'] }])
    assert.deepEqual(revealCommands(files, '/tmp/b', 'darwin', false), [{ cmd: 'open', args: ['-R', ...files] }])
    assert.deepEqual(revealCommands(files, '/tmp/b', 'linux', false), [{ cmd: 'xdg-open', args: ['/tmp/b'] }])
    assert.deepEqual(revealCommands([], '/tmp/b', 'linux', false), [])
  })

  test('the clipboard: osascript on macOS, wl-copy or xclip on Linux when there; nothing on WSL', () => {
    const all = () => true
    assert.deepEqual(clipboardCommand('/tmp/b/1 "a".png', 'darwin', false, {}, all), { cmd: 'osascript', args: ['-e', 'set the clipboard to (read (POSIX file "/tmp/b/1 \\"a\\".png") as «class PNGf»)'] })
    assert.equal(clipboardCommand('/tmp/a.jpg', 'darwin', false, {}, all)!.args[1], 'set the clipboard to (read (POSIX file "/tmp/a.jpg") as «class JPEG»)')
    assert.equal(clipboardCommand('/tmp/a.webp', 'darwin', false, {}, all), undefined)
    assert.deepEqual(clipboardCommand('/tmp/a.png', 'linux', false, { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }, all), { cmd: 'wl-copy', args: ['--type', 'image/png'], stdin: '/tmp/a.png' })
    assert.deepEqual(clipboardCommand('/tmp/a.gif', 'linux', false, { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }, c => c === 'xclip'), { cmd: 'xclip', args: ['-selection', 'clipboard', '-t', 'image/gif', '-i', '/tmp/a.gif'] })
    assert.equal(clipboardCommand('/tmp/a.png', 'linux', false, {}, all), undefined)
    assert.equal(clipboardCommand('/tmp/a.txt', 'linux', false, { DISPLAY: ':0' }, all), undefined)
    assert.equal(clipboardCommand('/tmp/a.png', 'linux', true, { DISPLAY: ':0' }, all), undefined)
    assert.equal(clipboardCommand('/tmp/a.png', 'win32', false, {}, all), undefined)
  })

  test('attaching: images only, files that are there', () => {
    const d = fresh()
    writeFileSync(join(d, 'shot.png'), PNG)
    writeFileSync(join(d, 'notes.txt'), 'x')
    assert.deepEqual(attachable(join(d, 'shot.png'), 'file'), { path: join(d, 'shot.png'), name: 'shot.png', bytes: PNG.length, from: 'file' })
    assert.equal((attachable(join(d, 'shot.png'), 'chat', 'image 1 of “hi”') as any).about, 'image 1 of “hi”')
    assert.match(attachable(join(d, 'notes.txt'), 'file') as string, /Only PNG, JPEG, GIF and WebP/)
    assert.equal(attachable(join(d, 'gone.png'), 'file'), 'There is no file there.')
    mkdirSync(join(d, 'dir.png'))
    assert.equal(attachable(join(d, 'dir.png'), 'file'), 'That isn\'t a file.')
    assert.equal(size(500), '1 KB')
    assert.equal(size(150_000), '146 KB')
    assert.equal(size(3 << 20), '3.0 MB')
  })

  test('copies them to a folder of their own, numbered', () => {
    const d = fresh()
    writeFileSync(join(d, 'a.png'), PNG)
    writeFileSync(join(d, 'b.png'), 'bb')
    const ims = [attachable(join(d, 'a.png'), 'file'), attachable(join(d, 'b.png'), 'pasted')] as any
    const now = new Date(Date.UTC(2026, 10, 29, 10, 20, 30))
    assert.equal(stamp(now), '2026-11-29T10-20-30')
    const s = stageImages(ims, join(d, 'bug'), now)
    assert.equal(s.dir, join(d, 'bug', '2026-11-29T10-20-30'))
    assert.deepEqual(readdirSync(s.dir).sort(), ['1-a.png', '2-b.png'])
    assert.deepEqual(s.files, [join(s.dir, '1-a.png'), join(s.dir, '2-b.png')])
    assert.equal(readFileSync(s.files[1]!, 'utf8'), 'bb')
  })

  const fakeOpen = (over: Partial<OpenIo> & { results?: Record<string, Ran> } = {}) => {
    const calls: Cmd[] = []
    const io: OpenIo = {
      platform: 'linux',
      isWsl: false,
      env: { WAYLAND_DISPLAY: 'w' },
      home: fresh(),
      run: async c => (calls.push(c), over.results?.[c.cmd] ?? ok()),
      has: () => true,
      winPath: p => `W:${p}`,
      now: () => new Date(Date.UTC(2026, 10, 29, 1, 2, 3)),
      ...over,
    }
    return { io, calls }
  }

  test('opens the page, then the images\' folder and the clipboard, per platform', async () => {
    const d = fresh()
    writeFileSync(join(d, 'a.png'), PNG)
    const im = attachable(join(d, 'a.png'), 'pasted') as any
    const r = { title: 'T', description: 'D', images: 1 }
    // Linux: xdg-open the link, then the folder; wl-copy the image.
    const lin = fakeOpen()
    const o = await openIssue(r, [im], lin.io)
    const dir = join(lin.io.home, '.clued', 'bug', '2026-11-29T01-02-03')
    assert.deepEqual(lin.calls, [
      { cmd: 'xdg-open', args: [o.url] },
      { cmd: 'xdg-open', args: [dir] },
      { cmd: 'wl-copy', args: ['--type', 'image/png'], stdin: join(dir, '1-a.png') },
    ])
    assert.deepEqual({ ...o, url: '' }, { url: '', opened: true, opener: 'xdg-open', folder: dir, revealed: true, clipboard: true, cut: false })
    assert.ok(existsSync(join(dir, '1-a.png')))
    assert.equal(new URL(o.url).searchParams.get('body'), issueBody(r))
    // macOS: open, open -R, osascript.
    const mac = fakeOpen({ platform: 'darwin' })
    await openIssue(r, [im], mac.io)
    assert.deepEqual(mac.calls.map(c => [c.cmd, c.args[0]]), [['open', mac.calls[0]!.args[0]], ['open', '-R'], ['osascript', '-e']])
    // WSL: explorer.exe for both (it exits 1 when it worked), no clipboard.
    const wsl = fakeOpen({ isWsl: true, results: { 'explorer.exe': fail(1) } })
    const w = await openIssue(r, [im], wsl.io)
    assert.deepEqual(wsl.calls.map(c => c.args[0]!.slice(0, 20)), [NEW_ISSUE.slice(0, 20), `/select,W:${wsl.io.home}`.slice(0, 20)])
    assert.deepEqual([w.opened, w.revealed, w.clipboard], [true, true, false])
    // No images: only the page. No opener there: said.
    const none = fakeOpen({ results: { 'xdg-open': fail('ENOENT') } })
    const x = await openIssue(r, [], none.io)
    assert.equal(none.calls.length, 1)
    assert.deepEqual([x.opened, x.folder], [false, undefined])
    assert.equal(ran(fail('ENOENT')), false)
    assert.equal(ran(fail(1)), true)
  })

  test('runs a command, a file given on its stdin; a missing one is an answer, not a throw', async () => {
    const d = fresh()
    writeFileSync(join(d, 'in.txt'), 'piped')
    const r = await runCmd({ cmd: 'sh', args: ['-c', `cat > '${d}/out.txt'`], stdin: join(d, 'in.txt') })
    assert.equal(r.ok, true)
    assert.equal(readFileSync(join(d, 'out.txt'), 'utf8'), 'piped')
    assert.equal((await runCmd({ cmd: 'sh', args: ['-c', 'cat >/dev/null; exit 3'], stdin: join(d, 'gone.txt') })).code, 3)
    assert.equal((await runCmd({ cmd: '/nonexistent/x', args: [], stdin: join(d, 'in.txt') })).code, 'ENOENT')
    assert.deepEqual(await runCmd({ cmd: 'sh', args: ['-c', 'echo hi'] }), { ok: true, code: 0, stdout: 'hi\n', stderr: '' })
    assert.equal((await runCmd({ cmd: '/nonexistent/x', args: [] })).code, 'ENOENT')
    assert.equal((await runCmd({ cmd: 'sh', args: ['-c', 'exit 2'] })).ok, false)
  })

  test('old /feedback image folders are cleaned after 7 days; others stay', () => {
    const d = fresh()
    const now = Date.UTC(2026, 10, 29)
    for (const name of ['2026-11-01T00-00-00', '2026-11-28T00-00-00', 'keep-me']) {
      mkdirSync(join(d, name))
      writeFileSync(join(d, name, '1-a.png'), PNG)
    }
    writeFileSync(join(d, '2026-10-01T00-00-00'), 'a file, not a folder')
    const old = new Date(now - 8 * DAY_MS)
    for (const name of ['2026-11-01T00-00-00', 'keep-me', '2026-10-01T00-00-00']) utimesSync(join(d, name), old, old)
    utimesSync(join(d, '2026-11-28T00-00-00'), new Date(now - DAY_MS), new Date(now - DAY_MS))
    assert.deepEqual(cleanBugDirs(d, 7 * DAY_MS, now), ['2026-11-01T00-00-00'])
    assert.deepEqual(readdirSync(d).sort(), ['2026-10-01T00-00-00', '2026-11-28T00-00-00', 'keep-me'])
    assert.deepEqual(cleanBugDirs(join(d, 'none'), 7 * DAY_MS, now), [])
  })
})

describe('the /feedback view', () => {
  const box = (text = ''): Box => ({ text, cursor: text.length })
  const act = (log: string[] = []) => ({
    focus: (f: string) => log.push(`focus ${f}`),
    toggleDiag: () => log.push('diag'),
    toggleChat: (i: number) => log.push(`chat ${i}`),
    drop: (i: number) => log.push(`drop ${i}`),
    preview: () => log.push('preview'),
    open: () => log.push('open'),
    edit: () => log.push('edit'),
  })

  test('the keys: fields, Enter, the preview, and what goes to the input box', () => {
    const v = newView('it flickers')
    const b = box('')
    assert.equal(v.field, 'title')
    assert.equal(bugKey(v, 'a', b), 'pass')
    b.text = 'Flicker'
    assert.equal(bugKey(v, '\x1b\r', b), 'done', 'no new line in a title')
    assert.equal(bugKey(v, '\r', b), 'done')
    assert.equal(v.field, 'description')
    assert.deepEqual([v.text.title, b.text], ['Flicker', 'it flickers'])
    assert.equal(bugKey(v, '\x1b\r', b), 'pass', 'a new line in the description')
    assert.equal(bugKey(v, '\x1a', b), 'done', 'Ctrl+Z takes nothing back here')
    assert.equal(bugKey(v, '\x1b[A', b), 'up')
    assert.equal(bugKey(v, '\x1b[B', b), 'down')
    assert.equal(bugKey(v, '\x03', b), 'pass')
    assert.equal(bugKey(v, '\t', b), 'done')
    assert.equal(v.field, 'images')
    assert.equal(bugKey(v, ' ', b), 'toggle-chat')
    assert.equal(bugKey(v, '\x7f', b), 'drop-last')
    assert.equal(bugKey(v, '\n', b), 'done')
    assert.equal(bugKey(v, '\r', b), 'preview')
    b.text = '/tmp/x.png'
    assert.equal(bugKey(v, ' ', b), 'pass')
    assert.equal(bugKey(v, '\r', b), 'add-path')
    assert.equal(bugKey(v, '\t', b), 'done')
    assert.equal(v.field, 'diagnostics')
    assert.equal(b.text, '')
    assert.equal(bugKey(v, ' ', b), 'toggle-diag')
    assert.equal(bugKey(v, 'x', b), 'done')
    assert.equal(bugKey(v, '\r', b), 'preview')
    assert.equal(bugKey(v, '\x1b[Z', b), 'done')
    assert.equal(v.field, 'images')
    assert.equal(b.text, '/tmp/x.png')
    assert.equal(bugKey(v, '\x1b', b), 'close')
    // The preview: y or Enter opens, n or Esc back; the rest does nothing.
    setStep(v, b, 'preview')
    assert.equal(b.text, '')
    assert.equal(fieldText(v, b, 'images'), '/tmp/x.png')
    for (const k of ['y', 'Y', '\r']) assert.equal(bugKey(v, k, b), 'open')
    for (const k of ['n', 'N', '\x1b']) assert.equal(bugKey(v, k, b), 'edit')
    assert.equal(bugKey(v, 'q', b), 'done')
    assert.equal(bugKey(v, '\x04', b), 'pass')
    assert.match(fitHint(placeholder(v), 200), /^y or Enter opens it on GitHub/)
    setStep(v, b, 'preview')
    setStep(v, b, 'edit')
    assert.equal(b.text, '/tmp/x.png')
    // A field chosen from the preview goes back to editing.
    setStep(v, b, 'preview')
    focus(v, b, 'title')
    assert.deepEqual([v.step, b.text], ['edit', 'Flicker'])
    v.field = 'diagnostics'
    setStep(v, b, 'preview')
    setStep(v, b, 'edit')
    assert.equal(b.text, '')
  })

  test('↑↓ past a field\'s text: the chat\'s images in the images field, else the next field', () => {
    const v = newView('', [{ path: '/a.png', about: 'image 1 of “a”' }, { path: '/b.png', about: 'image 1 of “b”' }])
    const b = box()
    assert.equal(v.chatAt, 1)
    stepField(v, b, -1)
    assert.equal(v.field, 'title', 'nothing above the title')
    stepField(v, b, 1)
    stepField(v, b, 1)
    assert.equal(v.field, 'images')
    stepField(v, b, -1)
    assert.deepEqual([v.field, v.chatAt], ['images', 0])
    stepField(v, b, -1)
    assert.equal(v.field, 'description')
    focus(v, b, 'images')
    stepField(v, b, 1)
    stepField(v, b, 1)
    assert.equal(v.field, 'diagnostics')
    stepField(v, b, 1)
    assert.equal(v.field, 'diagnostics', 'nothing below')
    for (const f of ['title', 'description', 'images'] as const) assert.ok(fitHint(placeholder({ ...v, field: f }), 200).length > 10)
    assert.ok(fitHint(placeholder({ ...v, chat: [], field: 'images' }), 200).includes('Ctrl+V'))
    // Words for a bug or an idea.
    assert.match(fitHint(placeholder({ ...v, field: 'title' }), 200), /^Feedback: its title/)
    assert.match(fitHint(placeholder({ ...v, field: 'description' }), 200), /^What happened, or your idea \(for a bug: what you expected\)/)
  })

  test('picking the chat\'s images', () => {
    const d = fresh()
    writeFileSync(join(d, 'a.png'), PNG)
    const v = newView('', [{ path: join(d, 'a.png'), about: 'image 1 of “a”' }, { path: join(d, 'gone.png'), about: 'image 1 of “b”' }])
    assert.equal(toggleChat(v, 0), 'Attached image 1 of “a”.')
    assert.equal(v.images[0]!.from, 'chat')
    assert.equal(toggleChat(v, 0), 'Left out image 1 of “a”.')
    assert.equal(v.images.length, 0)
    assert.equal(toggleChat(v, 1), 'There is no file there.')
    assert.equal(toggleChat(newView()), 'No images in this chat yet.')
  })

  test('the form shows every field, the images and the diagnostics in full', () => {
    const d = fresh()
    writeFileSync(join(d, 'a.png'), PNG)
    const v = newView('line one\nline two', [{ path: join(d, 'a.png'), about: 'image 1 of “hello”' }])
    const b = box('My title')
    const log: string[] = []
    let s = text(viewLines(v, b, 80, act(log)))
    assert.ok(s.includes('Report a bug or suggest an idea for clued.'))
    assert.match(s, /▸ Title {7}My title/)
    assert.match(s, /Description line one\n {15}line two/)
    assert.match(s, /Images {6}none: Ctrl\+V pastes one/)
    assert.match(s, /From this chat \(Space picks\):\n {17}\[ \] image 1 of “hello”/)
    assert.match(s, /◌ working them out…/)
    assert.match(s, /Preview \(Enter\)/)
    v.diag = DIAG
    v.images.push(attachable(join(d, 'a.png'), 'chat', 'image 1 of “hello”') as any)
    focus(v, b, 'images')
    b.text = '/tmp/typed.png'
    s = text(viewLines(v, b, 80, act(log)))
    assert.match(s, /▸ Images {6}1\. image 1 of “hello” · 1 KB {2}✕ remove/)
    assert.match(s, /\+ \/tmp\/typed\.png/)
    assert.match(s, /▸ \[x\] image 1 of “hello”/)
    assert.ok(s.includes('Images aren\'t checked'))
    assert.match(s, /Diagnostics \[x\] attached/)
    assert.match(s, /clued {2}0\.1\.0 \(e5b4d3f\)/)
    assert.match(s, /Safe for a public page/)
    v.attach = false
    assert.match(text(viewLines(v, b, 80, act())), /\[ \] left out/)
    // Clicks: a field's name, the switch, a chat image, ✕, the button.
    const spans = viewLines(v, b, 80, act(log)).flat().filter(x => x.action)
    for (const sp of spans) sp.action!()
    assert.deepEqual([...new Set(log)].sort(), ['chat 0', 'diag', 'drop 0', 'focus description', 'focus diagnostics', 'focus images', 'focus title', 'preview'])
  })

  test('the preview: the public warning, exactly the title and body, the images, what looks private highlighted', () => {
    const d = fresh()
    writeFileSync(join(d, 'shot.png'), PNG)
    const v: View = { ...newView('It breaks.'), diag: DIAG }
    const b = box('Breaks on resize')
    setStep(v, b, 'preview')
    const log: string[] = []
    let ls = viewLines(v, b, 90, act(log), t => findPrivate(t, P))
    let s = text(ls)
    assert.ok(s.includes(`⚠ ${PUBLIC_NOTE.slice(0, 40)}`))
    assert.match(s, /Title\n {4}Breaks on resize/)
    assert.ok(s.includes('    It breaks.\n'))
    assert.ok(s.includes('### Diagnostics'))
    assert.ok(!s.includes('This looks private'))
    assert.equal(blocker(v, b, t => findPrivate(t, P)), undefined)
    for (const sp of ls.flat().filter(x => x.action)) sp.action!()
    assert.deepEqual(log, ['open', 'edit'])
    // Diagnostics off: none in the body.
    v.attach = false
    assert.ok(!text(viewLines(v, b, 90, act())).includes('### Diagnostics'))
    assert.deepEqual(reportOf(v, b), { title: 'Breaks on resize', description: 'It breaks.', images: 0 })
    // An email and a home path typed: highlighted (red), said, and it can't be opened.
    v.text.description = `Mail ${BOB}, see ${HOME_B}/log`
    ls = viewLines(v, b, 90, act(), t => findPrivate(t, P))
    s = text(ls)
    assert.match(s.replace(/\s+/g, ' '), /⚠ This looks private: an email address \(bob@corp\.io\), a home-folder path \(\/home\/bob\/\)\. Edit it out \(n\)/)
    const red = ls.flat().filter(x => x.style?.bg === 203).map(x => x.text)
    assert.deepEqual(red, [`${BOB}`, `${HOME_B}/`])
    assert.equal(blocker(v, b, t => findPrivate(t, P)), 'Edit out what is highlighted first: it looks private.')
    // In the title too.
    v.text.description = 'fine'
    v.text.title = `from ${BOB}`
    assert.deepEqual(viewLines(v, b, 90, act(), t => findPrivate(t, P)).flat().filter(x => x.style?.bg === 203).map(x => x.text), [`${BOB}`])
    v.text.title = ''
    assert.ok(text(viewLines(v, b, 90, act())).includes('(none yet: a title is needed)'))
    assert.equal(blocker(v, b, () => []), 'A title first: n, then type one.')
    // Images: each by name and size, a thumbnail where drawn, the notes; the screenshots line in the body.
    v.text.title = 'T'
    v.images.push(attachable(join(d, 'shot.png'), 'pasted') as any)
    s = text(viewLines(v, b, 90, { ...act(), thumb: (name, path) => [[{ text: `[thumb ${name} ${path.endsWith('shot.png')}]` }]] }))
    assert.match(s, /1\. shot\.png · 1 KB\n {7}\[thumb shot\.png true\]/)
    assert.ok(s.includes(SCREENSHOTS))
    assert.ok(s.replace(/\s+/g, ' ').includes(DRAG_NOTE))
    assert.ok(s.replace(/\s+/g, ' ').includes(IMAGES_WARN))
    // Too long for a link: said.
    v.text.description = 'y'.repeat(9000)
    assert.ok(text(viewLines(v, b, 90, act())).includes('The description is too long for a link'))
  })
})

describe('clued feedback', () => {
  const answers = (...lines: string[]) => {
    const s = new PassThrough()
    s.end(lines.map(l => `${l}\n`).join(''))
    return s
  }
  const output = () => {
    const s = new PassThrough()
    let t = ''
    s.on('data', c => (t += c))
    return { s, text: () => t }
  }
  const fakeCli = (over: Partial<CliIo> = {}) => {
    const calls: Cmd[] = []
    const home = fresh()
    const io: CliIo = {
      env: { CLUED_BIDI: 'app', SECRET: 'nope' },
      platform: 'linux',
      release: '6.8',
      isWsl: false,
      exec: async (cmd, args) => (cmd === 'claude' ? ok('2.1.0 (Claude Code)\n') : cmd === 'git' && args[0] === 'config' ? ok(`${MINE}\n`) : cmd === 'git' ? ok('abc1234\n') : fail()),
      read: p => (p.endsWith('settings.json') ? '{"model":"opus"}' : undefined),
      home,
      user: 'alice',
      run: async c => (calls.push(c), ok()),
      has: () => false,
      winPath: p => p,
      now: () => new Date(Date.UTC(2026, 10, 29)),
      cols: 100,
      rows: 30,
      ...over,
    }
    return { io, calls }
  }

  test('asks, shows the diagnostics and the preview under the warning, opens the page after a y', async () => {
    const d = fresh()
    writeFileSync(join(d, 'shot.png'), PNG)
    const f = fakeCli()
    const o = output()
    assert.equal(await main([], f.io, answers('', 'Panel flickers', 'It flickers', 'on resize', '', join(d, 'shot.png'), join(d, 'notes.txt'), '', '', 'y'), o.s), 0)
    const s = o.text()
    assert.match(s, /^clued feedback: report a bug or suggest an idea for clued\nIt opens a new issue on GitHub, filled in, for you to check and submit there\. Nothing is sent from here\.\n\nTitle: A title is needed/)
    const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version as string
    assert.ok(s.includes(`\n  clued        ${version} (abc1234)\n`), `clued ${version} row`)
    assert.match(s, /\n {2}Model {8}opus\n/)
    assert.match(s, /\n {2}Settings {5}CLUED_BIDI=app\n/)
    assert.match(s, /\n {2}Window {7}100×30\n/)
    assert.ok(!s.includes('nope'))
    assert.match(s, /notes\.txt: Only PNG, JPEG, GIF and WebP images can be attached\./)
    assert.ok(s.includes(`⚠ ${PUBLIC_NOTE}\n\nTitle: Panel flickers\n\nIt flickers\non resize\n\n${SCREENSHOTS}\n\n### Diagnostics`))
    assert.match(s, /Images \(not in the link: you drag them in on GitHub\):\n {2}1\. shot\.png · 1 KB\n/)
    assert.match(s, /Open it on GitHub, to check and submit there\? \[y\/N\] Opened in your browser/)
    assert.deepEqual(f.calls.map(c => c.cmd), ['xdg-open', 'xdg-open'])
    const url = new URL(f.calls[0]!.args[0]!)
    assert.equal(url.searchParams.get('title'), 'Panel flickers')
    assert.match(url.searchParams.get('body')!, /^It flickers\non resize\n\n\*\*Screenshots/)
    assert.ok(s.includes(f.calls[0]!.args[0]!), 'the link is printed too')
    assert.match(s, /Your images are in ~\/\.clued\/bug\/2026-11-29T00-00-00, opened for you\. Drag the images/)
  })

  test('the text from the command line is the description; diagnostics can be left out; n opens nothing', async () => {
    const f = fakeCli()
    const o = output()
    assert.equal(await main(['it', 'crashes'], f.io, answers('Crash', '', 'n', 'n'), o.s), 1)
    assert.ok(o.text().includes('Title: Crash\n\nit crashes\n\n<sub>'))
    assert.ok(!o.text().includes('### Diagnostics'))
    assert.match(o.text(), /\[y\/N\] Nothing opened\.\n$/)
    assert.equal(f.calls.length, 0)
  })

  test('what looks private is said, and asked again, until it is edited out', async () => {
    const f = fakeCli()
    const o = output()
    assert.equal(await main([], f.io, answers(`Bug from ${MINE}`, `see ${HOME_B}/x`, '', '', 'n', 'Bug', 'see the log', '', 'y'), o.s), 0)
    const s = o.text()
    assert.match(s, /⚠ This looks private: an email address \(me@mine\.dev\), a home-folder path \(\/home\/bob\/\)\. Edit it out/)
    assert.equal(f.calls.length, 1)
    assert.equal(new URL(f.calls[0]!.args[0]!).searchParams.get('title'), 'Bug')
  })

  test('stdin ending opens nothing; no browser is said, with the link', async () => {
    for (const lines of [[], ['T'], ['T', '', '', 'n', `${X_MAIL}`], ['T', '', '', 'n', `${MINE}`, 'x', '', 'T2']]) {
      const f = fakeCli()
      const o = output()
      assert.equal(await main([], f.io, answers(...lines), o.s), 1, lines.join('|'))
      assert.match(o.text(), /Nothing opened\.\n$/)
      assert.equal(f.calls.length, 0)
    }
    const g = fakeCli({ run: async () => fail('ENOENT'), isWsl: true })
    const o = output()
    assert.equal(await main([], g.io, answers('T', 'd', '', '', '', 'y'), o.s), 1)
    assert.match(o.text(), /Couldn't open a browser \(explorer\.exe isn't there\)\. Open this link yourself:\nhttps:\/\/github\.com\/haytham-breaka\/clued\/issues\/new\?title=T&labels=bug&body=d/)
  })

  for (const name of ['feedback', 'bug']) test(`the command itself: bin/clued ${name}, the browser a fake on PATH, HOME a temp folder`, async () => {
    const d = fresh()
    const bin = join(d, 'bin')
    mkdirSync(bin)
    for (const name of ['xdg-open', 'open', 'explorer.exe']) writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${d}/open.log'\n`, { mode: 0o755 })
    writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "9.9.9 (fake)"\n', { mode: 0o755 })
    const { spawnSync } = await import('node:child_process')
    const r = spawnSync(join(APP_DIR, 'bin', 'clued'), [name, 'from', 'the', 'shell'], { input: 'Shell bug\n\nn\ny\n', encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, HOME: d, CLUED_IMAGES: 'off', ...(process.env.NODE_V8_COVERAGE ? { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE } : {}) } })
    assert.equal(r.status, 0, r.stderr + r.stdout)
    assert.match(r.stdout, /Title: Shell bug\n\nfrom the shell\n\n<sub>/)
    const log = readFileSync(join(d, 'open.log'), 'utf8')
    assert.match(log, /^(xdg-open|open|explorer\.exe) https:\/\/github\.com\/haytham-breaka\/clued\/issues\/new\?title=Shell%20bug&labels=bug&body=from%20the%20shell/)
  })
})
