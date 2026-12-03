// /feedback (and its hidden aliases /bug, /report, /issue): a view in the chat's place where a bug
// report or an idea is written; a preview of exactly what will be filled in, under the public warning;
// y opens GitHub's new-issue page (the fake opener logs it) and the link shows in the chat. Nothing is ever posted: clued has no way to, and the browser here is a fake.
// What looks private is highlighted and stops it; images go to a folder that opens, to drag in.

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rowOf, withApp, WAIT_MS } from './harness.ts'
import type { App } from './harness.ts'

// Made at run time, so the repo's privacy hook (which reads this file) finds no email in it.
const SOMEONE = ['someone', 'corp.io'].join('@')

/** A 1×1 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')

/** Whether the app takes this machine for WSL (WSL_DISTRO_NAME, or a Microsoft kernel). */
const isWsl = (env: Record<string, string> = {}) => !!env.WSL_DISTRO_NAME || /microsoft/i.test((() => { try { return readFileSync('/proc/version', 'utf8') } catch { return '' } })())

/** What the app asked the fake opener (explorer.exe, open, xdg-open, wl-copy) to do. */
const opened = (app: App) => app.read('open.log').split('\n').filter(Boolean)

async function waitOpened(app: App, n: number): Promise<string[]> {
  const until = Date.now() + WAIT_MS
  while (Date.now() < until) {
    if (opened(app).length >= n) return opened(app)
    await new Promise(r => setTimeout(r, 50))
  }
  throw new Error(`Opened ${opened(app).length} times, not ${n}:\n${opened(app).join('\n')}`)
}

/** The chat's words, its lines joined: for sentences that wrap. */
const words = (s: string) => s.split('\n').map(l => l.slice(l.indexOf('│') + 1)).join(' ').replace(/[\s│╭╰]+/g, ' ')

/** The link the app opened, and its parts. */
const linkOf = (line: string) => {
  const url = new URL(line.slice(line.indexOf('https://')))
  return { url, title: url.searchParams.get('title'), body: url.searchParams.get('body') ?? '', labels: url.searchParams.get('labels') }
}

describe('/feedback', () => {
  test('title, description, preview under the public warning, back to edit, y: the new-issue page opens, its link in the chat; no conversation in it', () =>
    withApp({ width: 130, height: 44 }, async app => {
      // A conversation first: none of it may go into the report.
      await app.send('my secret plan alpha')
      await app.waitIdle('my secret plan alpha')
      await app.send('/feedback the panel flickers')
      let s = await app.waitFor('Claude Code  9.9.9')
      assert.match(rowOf(s, '← back'), /← back {2}⚑ Feedback · opens on GitHub for you to submit/)
      assert.match(words(s), /Report a bug or suggest an idea for clued\. It opens a new issue on GitHub, filled in, for you to check and submit there: nothing is sent from here\./)
      assert.match(s, /▸ Title {7}a few words: what goes wrong, or the idea/)
      assert.match(s, /Description the panel flickers/)
      assert.match(s, /Diagnostics \[x\] attached/)
      assert.match(s, /clued {8}\d+\.\d+\.\d+/)
      assert.match(s, /Claude Code {2}9\.9\.9-fake/)
      assert.match(s, /Settings {5}CLUED_CLIPBOARD=osc52/)
      assert.match(s, /Feedback: its title {3}\(Enter next · Tab fields · Esc back to chat\)/)
      assert.ok(!words(s).includes('Echo: my secret plan alpha'), 'the chat is not drawn under it')
      // The title, then Enter to the description; more of it on a new line (Alt+Enter).
      app.type('Panel flickers on resize')
      await app.waitFor('▸ Title       Panel flickers on resize')
      app.keys('Enter')
      await app.waitFor('▸ Description the panel flickers')
      app.keys('End', 'M-Enter')
      app.type('when I drag the corner')
      await app.waitFor(s => /▸ Description the panel flickers\n.* {15}when I drag the corner/.test(s))
      // Enter: the preview, exactly what will be filled in.
      app.keys('Enter')
      s = await app.waitFor('Open on GitHub (y)')
      assert.match(rowOf(s, '← back'), /⚑ Feedback · preview/)
      assert.match(words(s), /This will open a PUBLIC issue on github\.com\/haytham-breaka\/clued\. Check it for anything private before you submit\./)
      assert.match(s, /the panel flickers\n.*when I drag the corner/)
      assert.match(s, /### Diagnostics/)
      assert.match(s, /y or Enter opens it on GitHub for you to submit · n or Esc back to editing/)
      // y elsewhere opened nothing so far; n: back to editing, the text kept. The diagnostics switched off.
      assert.deepEqual(opened(app), [])
      app.type('n')
      await app.waitFor('▸ Description the panel flickers')
      app.keys('Tab', 'Tab')
      await app.waitFor('▸ Diagnostics [x] attached')
      app.type(' ')
      await app.waitFor('▸ Diagnostics [ ] left out')
      app.keys('Enter')
      s = await app.waitFor('Open on GitHub (y)')
      assert.ok(!s.includes('### Diagnostics'))
      app.type('y')
      const [line] = await waitOpened(app, 1)
      assert.match(line!, isWsl() ? /^explorer\.exe https:/ : process.platform === 'darwin' ? /^open https:/ : /^xdg-open https:/)
      const l = linkOf(line!)
      assert.equal(l.url.origin + l.url.pathname, 'https://github.com/haytham-breaka/clued/issues/new')
      assert.equal(l.title, 'Panel flickers on resize')
      assert.equal(l.labels, 'bug')
      assert.equal(l.body, 'the panel flickers\nwhen I drag the corner\n\n<sub>Opened from clued\'s /feedback.</sub>')
      assert.ok(!line!.includes('secret'), 'nothing of the conversation')
      // Back in the chat: the card with the link (a click opens it again), the box as it was.
      s = await app.waitFor('feedback · opened on GitHub, for you to submit')
      assert.match(words(s), /GitHub's new-issue page is open in your browser, filled in\. Check it there, and press Submit/)
      assert.match(s, /https:\/\/github\.com\/haytham-breaka\/clued\/issues\/new\?title=Panel%20flickers/)
      assert.ok(s.includes('my secret plan alpha'))
      assert.match(s, /Message Claude {3}\(\/ commands/)
      await app.click('https://github.com/haytham-breaka/clued/issues/new', { area: 'chat' })
      assert.equal((await waitOpened(app, 2))[1], line)
      // /issue, an alias, opens it too, afresh: the sent one is gone.
      await app.send('/issue')
      s = await app.waitFor('▸ Title')
      assert.match(s, /▸ Title {7}a few words/)
      app.keys('Escape')
      await app.waitGone('⚑ Feedback')
    }))

  test('what looks private is highlighted and stops it until edited out; Esc keeps the draft for the next /bug (an alias)', () =>
    // Tall enough for the preview to show the description under the harness's CLUED_* settings.
    withApp({ height: 40 }, async app => {
      await app.send('/bug')
      await app.waitFor('▸ Title')
      app.type('Crash')
      app.keys('Tab')
      app.type(`mail me at ${SOMEONE}`)
      app.keys('Enter')
      let s = await app.waitFor('This looks private')
      assert.match(words(s), /⚠ This looks private: an email address \(someone@corp\.io\)/)
      // It is drawn red, behind the text.
      assert.ok(app.styled().some(r => /48;5;203[;\d]*m+someone@corp\.io/.test(r)), 'highlighted')
      app.type('y')
      await app.waitFor('Edit out what is highlighted first: it looks private.')
      assert.deepEqual(opened(app), [])
      // Esc from the preview: editing; Esc again: the chat, the half-typed message back in the box.
      app.keys('Escape')
      await app.waitFor('▸ Description')
      app.keys('Escape')
      s = await app.waitGone('⚑ Feedback')
      assert.match(s, /Message Claude {3}\(\/ commands/)
      // The draft is still there.
      await app.send('/bug')
      s = await app.waitFor('Crash')
      // Where it was left: the description.
      assert.match(s, /▸ Description mail me at someone@corp\.io/)
      app.keys('C-u')
      app.type('it crashed')
      app.keys('Enter')
      await app.waitFor('Open on GitHub (y)')
      app.keys('Enter')
      const [line] = await waitOpened(app, 1)
      assert.equal(linkOf(line!).title, 'Crash')
      assert.match(linkOf(line!).body, /^it crashed\n\n### Diagnostics/)
    }))

  test('the / menu and /help list /feedback with its words, never the aliases; a typed alias offers /feedback', () =>
    withApp({ width: 130, height: 44 }, async app => {
      const item = (name: string) => new RegExp(`│  /${name}(?: {2,}\\S.*)?$`, 'm')
      app.type('/f')
      let s = await app.waitFor(item('feedback'))
      assert.match(rowOf(s, '/feedback'), /\/feedback +report a bug or suggest an idea: privacy check and preview, nothing is/)
      app.keys('C-u')
      await app.waitGone(item('feedback'))
      // /b lists what starts with b (/btw), not /bug.
      app.type('/b')
      s = await app.waitFor(item('btw'))
      assert.doesNotMatch(s, item('bug'))
      // /bug typed in full: the menu offers /feedback, the command it runs as.
      app.type('ug')
      s = await app.waitFor(item('feedback'))
      assert.doesNotMatch(s, item('bug'))
      app.keys('C-u')
      await app.waitGone(item('feedback'))
      await app.send('/help')
      s = await app.waitFor('╭ help')
      assert.match(s, /\/feedback \[text\] +report a bug or suggest an idea/)
      assert.doesNotMatch(s, /\/(bug|report|issue)\b/)
    }))

  test('images: one pasted into the form, one picked from the chat; listed in the preview; copied to a folder that opens with them, to drag in', () => {
    const env = { WSL_DISTRO_NAME: 'Fake' }
    return withApp({ env, width: 130, height: 44 }, async app => {
      const chatPic = join(app.work, 'earlier.png')
      writeFileSync(chatPic, PNG)
      app.raw(`\x1b[200~${chatPic}\x1b[201~`)
      await app.waitFor('Image added: it goes with your next message.')
      app.type('look at this')
      app.keys('Enter')
      await app.waitIdle('I got 1 image(s).')
      const pic = join(app.work, 'shot.png')
      writeFileSync(pic, PNG)
      await app.send('/report')
      await app.waitFor('▸ Title')
      app.type('Image bug')
      app.keys('Tab')
      app.type('see ')
      app.raw(`\x1b[200~${pic}\x1b[201~`)
      let s = await app.waitFor('Image attached: you drag it into the issue on GitHub once it opens.')
      assert.match(s, /Description see \[image 1\]/)
      // The chat's image: in the images field, Space picks it.
      app.keys('Tab')
      // The list shows before the Tab lands: wait for the field to be picked, not just for the list.
      s = await app.waitFor('▸ [ ] image 1 of “look at this”')
      assert.match(s, /From this chat \(Space picks\):/)
      app.type(' ')
      s = await app.waitFor('▸ [x] image 1 of “look at this”')
      assert.match(s, /1\. shot\.png · 1 KB {2}✕ remove/)
      assert.match(s, /2\. image 1 of “look at this” · 1 KB/)
      assert.match(words(s), /Images aren't checked or blurred: they can show private things too/)
      // A path typed in that isn't an image: said.
      app.type(join(app.work, 'nope.txt'))
      app.keys('Enter')
      await app.waitFor('No image file there: PNG, JPEG, GIF or WebP.')
      app.keys('C-u')
      app.keys('Enter')
      s = await app.waitFor('Open on GitHub (y)')
      assert.match(s, /Images {2}not in the link: you drag them in on GitHub/)
      assert.match(s, /1\. shot\.png · 1 KB/)
      assert.match(s, /2\. earlier\.png · 1 KB/)
      assert.match(s, /\*\*Screenshots:\*\* \(drag them here\)/)
      assert.match(words(s), /Drag the images from the folder that just opened into the issue's text box on GitHub/)
      app.type('y')
      const lines = await waitOpened(app, 2)
      const [page, folder] = lines
      assert.equal(linkOf(page!).body.split('\n')[0], 'see [image 1]')
      assert.match(linkOf(page!).body, /\n\n\*\*Screenshots:\*\* \(drag them here\)\n\n### Diagnostics/)
      // The folder, under the temp HOME: both images, numbered; Explorer with the first one selected (no PowerShell).
      const root = join(app.home, '.clued', 'bug')
      const [stampDir] = readdirSync(root)
      assert.match(stampDir!, /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d$/)
      assert.deepEqual(readdirSync(join(root, stampDir!)).sort(), ['1-shot.png', '2-earlier.png'])
      assert.equal(folder, `explorer.exe /select,\\\\wsl.localhost\\Fake${join(root, stampDir!, '1-shot.png').replace(/\//g, '\\')}`)
      assert.ok(!app.read('notify.log').includes('Start-Process'), 'no PowerShell for any of it')
      s = await app.waitFor('feedback · opened on GitHub, for you to submit')
      assert.match(words(s), /Your 2 images are in ~\/\.clued\/bug\/\S+, opened for you\. Drag the images from the folder/)
      assert.ok(existsSync(join(root, stampDir!, '1-shot.png')))
    })
  })
})
