import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { ENTER_CUE, hintFor, hintLine, hintText, prMentions, PrFinder, reviewArg, sameUrl } from '../../app/review-hint.ts'
import { C, lineCells } from '../../app/text.ts'
import type { Gh, GhResult } from '../../app/review.ts'

const numbers = (text: string) => prMentions(text).map(m => m.url ?? m.number)

describe('the /review hint: which messages name a PR', () => {
  test('a PR by name: PR 214, PR #214, PR#214, pull request 214, pull-request #214, in any case', () => {
    for (const text of ['use gh to look at PR #214, what does its change to refund_amount() do?', 'PR 214 broke the build', 'see PR#214', 'the pull request 214 needs a look', 'that pull-request #214', 'can you check pr #214', 'Two PRs #214 and #215 touch it'])
      assert.equal(numbers(text)[0], 214, text)
  })

  test('"#214" counts in a message that speaks of a PR, wherever the words are', () => {
    assert.deepEqual(numbers('What does #214 change in refund_amount()? It is a PR from bob.'), [214])
    assert.deepEqual(numbers('Review the pull requests #12 and #13'), [12, 13])
  })

  test('gh pr <verb> 214 names it too', () => {
    assert.deepEqual(numbers('run gh pr view 214 and tell me what it does'), [214])
    assert.deepEqual(numbers('gh pr diff #9'), [9])
  })

  test('a link to a PR: its repository and number, and the canonical link', () => {
    const [m] = prMentions('what does https://github.com/Acme/Shop/pull/152/files#diff-1 change?')
    assert.deepEqual(m, { number: 152, url: 'https://github.com/Acme/Shop/pull/152', repo: 'acme/shop' })
    assert.deepEqual(prMentions('see www.github.com links: https://www.github.com/a/b/pull/7.'), [{ number: 7, url: 'https://github.com/a/b/pull/7', repo: 'a/b' }])
  })

  test('a link\'s own digits never count again, and each PR is named once, in order', () => {
    assert.deepEqual(numbers('PR https://github.com/a/b/pull/3 and PR #4 and PR 4 again'), ['https://github.com/a/b/pull/3', 4])
    assert.deepEqual(numbers('PR #5, then https://github.com/a/b/pull/5'), [5, 'https://github.com/a/b/pull/5'])
  })

  test('not a PR: a bare "#214", an issue, an issue link, hex, a count, code blocks', () => {
    for (const text of [
      'what does #214 do?',
      'fix issue #214',
      'see https://github.com/a/b/issues/214',
      'the PR template is fine',
      'set the colour to #214abc in the PR',
      'a PR about issue #214',
      'see bug #3 from the PR review',
      'that PR 2 weeks ago',
      'PR 90% done',
      'a PR, &#214; in html, url/#214',
      'PR #0',
      'make a PR for this:\n```\nfix #214\nPR #9\n```\nthanks',
      '',
    ])
      assert.deepEqual(prMentions(text), [], text)
  })

  test('an unclosed code block hides the rest', () => {
    assert.deepEqual(prMentions('PR stuff\n```\nPR #9'), [])
  })
})

describe('the /review hint: what it says and does', () => {
  test('/review is given the number for a PR of this folder\'s repositories, else the link', () => {
    const here = new Set(['acme/shop'])
    assert.equal(reviewArg({ number: 214 }, here), '214')
    assert.equal(reviewArg({ number: 152, url: 'https://github.com/Acme/Shop/pull/152', repo: 'acme/shop' }, here), '152')
    assert.equal(reviewArg({ number: 9, url: 'https://github.com/other/lib/pull/9', repo: 'other/lib' }, here), 'https://github.com/other/lib/pull/9')
    assert.equal(reviewArg({ number: 9, url: 'https://github.com/other/lib/pull/9', repo: 'other/lib' }, new Set()), 'https://github.com/other/lib/pull/9')
  })

  test('its words, and its line: every part opens the review, the command in its colour', () => {
    assert.equal(hintText('214'), 'Tip: /review 214 shows this PR here; Claude sees only the parts you ask about')
    let opened = 0
    const line = hintLine('214', () => opened++)
    assert.equal(line.map(s => s.text).join(''), hintText('214'))
    for (const s of line) s.action!()
    assert.equal(opened, 3)
    assert.ok(line.some(s => s.text === '/review 214'))
    assert.ok(!line.some(s => s.text === ENTER_CUE))
  })

  test('the hint Enter opens ends in a faint "· enter", fainter than its words, and opening the review too', () => {
    let opened = 0
    const line = hintLine('214', () => opened++, { enter: true })
    assert.equal(line.map(s => s.text).join(''), `${hintText('214')} · enter`)
    const cue = line.at(-1)!
    assert.equal(cue.text, ' · enter')
    assert.deepEqual(cue.style, { fg: C.faint })
    assert.equal(line.find(s => s.text.startsWith(' shows'))!.style!.fg, C.gray)
    cue.action!()
    assert.equal(opened, 1)
  })

  test('narrow: one line within the width, the words cut at a word, the cue kept whole', () => {
    const text = (l: ReturnType<typeof hintLine>) => l.map(s => s.text).join('')
    // Room to spare: all of it.
    assert.equal(text(hintLine('214', () => {}, { width: 200, enter: true })), `${hintText('214')} · enter`)
    // Exactly the room it needs: all of it.
    const full = hintText('214').length + ENTER_CUE.length
    assert.equal(text(hintLine('214', () => {}, { width: full, enter: true })), `${hintText('214')} · enter`)
    for (const width of [full - 1, 60, 40, 30, 24, 20, 12, 8]) {
      const l = hintLine('214', () => {}, { width, enter: true })
      assert.ok(lineCells(l) <= width, `${width}: ${text(l)}`)
      assert.ok(text(l).endsWith(' · enter'), `${width}: ${text(l)}`)
    }
    assert.equal(text(hintLine('214', () => {}, { width: 40, enter: true })), 'Tip: /review 214 shows this PR… · enter')
    assert.equal(text(hintLine('214', () => {}, { width: full - 1, enter: true })), 'Tip: /review 214 shows this PR here; Claude sees only the parts you ask… · enter')
    // No room for a word after the command: the command alone, cut if it must be.
    assert.equal(text(hintLine('214', () => {}, { width: 24, enter: true })), 'Tip: /review 214 · enter')
    assert.equal(text(hintLine('https://github.com/other/lib/pull/9', () => {}, { width: 30, enter: true })), 'Tip: /review https://… · enter')
    // Without the cue, the words take its room.
    assert.equal(text(hintLine('214', () => {}, { width: 40 })), 'Tip: /review 214 shows this PR here…')
  })

  test('a message\'s hint by its key and time (another message with the same words is another)', () => {
    const hints = { k: { at: 1_000_000, url: 'u', arg: '1' } }
    assert.equal(hintFor(hints, 'k', 1_000_000 + 60_000)?.arg, '1')
    assert.equal(hintFor(hints, 'k', 1_000_000 + 11 * 60_000), undefined)
    assert.equal(hintFor(hints, 'x', 1_000_000), undefined)
    assert.equal(hintFor(undefined, 'k', 1_000_000), undefined)
  })

  test('links compare without case or a trailing slash', () => {
    assert.ok(sameUrl('https://github.com/Acme/Shop/pull/1/', 'https://github.com/acme/shop/pull/1'))
    assert.ok(!sameUrl('https://github.com/acme/shop/pull/1', 'https://github.com/acme/shop/pull/10'))
  })
})

/** A gh that answers `pr view` from `prs` (number or link → url), logging each call. */
function fakeGh(prs: Record<string, string>, over: Partial<GhResult> = {}) {
  const calls: string[][] = []
  const gh: Gh = async (args, cwd) => {
    calls.push([...args, cwd])
    if (over.missing || over.ok === false) return { ok: false, stdout: '', stderr: over.stderr ?? '', ...(over.missing ? { missing: true } : {}) }
    const url = prs[args[2]!]
    if (!url) return { ok: false, stdout: '', stderr: 'GraphQL: Could not resolve to a PullRequest' }
    return { ok: true, stdout: over.stdout ?? JSON.stringify({ number: Number(url.split('/').at(-1)), url }), stderr: '' }
  }
  return { gh, calls }
}

const SHOP = 'https://github.com/acme/shop/pull/214'
const none = () => false

describe('the /review hint: looking the PR up with gh', () => {
  test('a PR gh finds gets a hint; gh is asked once per PR, found or not', async () => {
    const { gh, calls } = fakeGh({ '214': SHOP })
    const f = new PrFinder(gh)
    assert.deepEqual(await f.hint('look at PR #214', '/w', new Set(), none), { url: SHOP, arg: '214' })
    assert.deepEqual(calls, [['pr', 'view', '214', '--json', 'number,url', '/w']])
    await f.hint('and PR 214 again', '/w', new Set(), none)
    assert.equal(calls.length, 1)
    assert.equal(await f.hint('PR #99', '/w', new Set(), none), undefined)
    assert.equal(await f.hint('PR #99', '/w', new Set(), none), undefined)
    assert.equal(calls.length, 2)
    // Another folder is another repository.
    await f.hint('PR #214', '/other', new Set(), none)
    assert.equal(calls.length, 3)
  })

  test('no PR named: gh isn\'t asked at all', async () => {
    const { gh, calls } = fakeGh({})
    assert.equal(await new PrFinder(gh).hint('what does #214 do?', '/w', new Set(), none), undefined)
    assert.equal(calls.length, 0)
  })

  test('a PR known already (hinted, reviewed) gets none: the next one named does', async () => {
    const { gh, calls } = fakeGh({ '214': SHOP, '215': 'https://github.com/acme/shop/pull/215' })
    const known = (u: string) => u === SHOP
    assert.deepEqual(await new PrFinder(gh).hint('PR #214 and PR #215', '/w', new Set(), known), { url: 'https://github.com/acme/shop/pull/215', arg: '215' })
    assert.equal(calls.length, 2)
    // A link known already isn't looked up.
    const g2 = fakeGh({})
    assert.equal(await new PrFinder(g2.gh).hint(`see ${SHOP}`, '/w', new Set(), known), undefined)
    assert.equal(g2.calls.length, 0)
  })

  test('a link is looked up by its link (from anywhere); another repo\'s gets the link, this one\'s the number', async () => {
    const lib = 'https://github.com/other/lib/pull/9'
    const { gh, calls } = fakeGh({ [lib]: lib, [SHOP]: SHOP })
    const f = new PrFinder(gh)
    assert.deepEqual(await f.hint(`what does ${lib} change?`, '/w', new Set(['acme/shop']), none), { url: lib, arg: lib })
    assert.deepEqual(calls[0]!.slice(0, 3), ['pr', 'view', lib])
    assert.deepEqual(await f.hint(`and ${SHOP}?`, '/w', new Set(['acme/shop']), none), { url: SHOP, arg: '214' })
  })

  test('no gh: no hint, and gh isn\'t tried again', async () => {
    const { gh, calls } = fakeGh({ '214': SHOP }, { missing: true })
    const f = new PrFinder(gh)
    assert.equal(await f.hint('PR #214', '/w', new Set(), none), undefined)
    assert.equal(await f.hint('PR #215', '/w', new Set(), none), undefined)
    assert.equal(calls.length, 1)
  })

  test('gh signed out, odd answers, another PR\'s number: no hint', async () => {
    assert.equal(await new PrFinder(fakeGh({ '214': SHOP }, { ok: false, stderr: 'gh auth login' }).gh).hint('PR #214', '/w', new Set(), none), undefined)
    assert.equal(await new PrFinder(fakeGh({ '214': SHOP }, { stdout: 'not json' }).gh).hint('PR #214', '/w', new Set(), none), undefined)
    assert.equal(await new PrFinder(fakeGh({ '214': SHOP }, { stdout: JSON.stringify({ number: 215, url: SHOP }) }).gh).hint('PR #214', '/w', new Set(), none), undefined)
    assert.equal(await new PrFinder(fakeGh({ '214': SHOP }, { stdout: JSON.stringify({ number: 214, url: 'https://github.com/acme/shop/issues/214' }) }).gh).hint('PR #214', '/w', new Set(), none), undefined)
  })

  test('at most three PRs of one message are looked up', async () => {
    const { gh, calls } = fakeGh({})
    assert.equal(await new PrFinder(gh).hint('PR #1, PR #2, PR #3, PR #4, PR #5', '/w', new Set(), none), undefined)
    assert.equal(calls.length, 3)
  })
})
