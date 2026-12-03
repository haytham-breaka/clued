import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { FLAT_GUIDE } from '../../hooks/model.ts'
import { REPLY_GUIDE } from '../../app/inbox.ts'
import { APP_LINES, appGuide, busyNote, DIAGRAM_LINE, topicRef } from '../../app/guide.ts'
import { skillInstalled } from '../../app/diagram-skill.ts'

describe('the guide clued appends to the system prompt', () => {
  test('the tag, the reply parts and the app lines, in that order; the diagram line only with the skill', () => {
    assert.equal(appGuide(false), `${FLAT_GUIDE} ${REPLY_GUIDE} ${APP_LINES}`)
    assert.equal(appGuide(true), `${FLAT_GUIDE} ${REPLY_GUIDE} ${APP_LINES} ${DIAGRAM_LINE}`)
    assert.doesNotMatch(appGuide(false), /diagram-design/)
    assert.match(appGuide(true), /Draw architecture and module diagrams with the diagram-design skill \(call the Skill tool first; skip its plan pause\).*scripts\/export_png\.py.*diagram-design-venv\/bin\/python if present, else python3/)
    // Mermaid stays for the rest: with the skill for every diagram, Claude drew no picture at all for a step-by-step flow (eval/RESULTS.md, 2026-11-30).
    assert.match(appGuide(true), /Use mermaid for sequences, state flows and charts\.$/)
  })

  test('it stays short: under 4,600 characters with the skill line, under 4,250 without', () => {
    assert.ok(appGuide(true).length <= 4600, `${appGuide(true).length} chars`)
    assert.ok(appGuide(false).length <= 4250, `${appGuide(false).length} chars`)
  })

  // Every rule the eval measures, so a later trim can't drop one unnoticed.
  const rules: [string, RegExp][] = [
    ['the tag line, last', /End every reply with exactly one line, last/],
    ['statuses', /"claude" when you still owe work on it, "me" when it waits on the user/],
    ['a 👍 as a go-ahead', /answer with a 👍 reaction/],
    ['reply parts', /<<reply T43>> or <<reply T43,T44>>/],
    ['ask at the end of the part, as a question', /at the end of\s+the part it belongs to, as a question/],
    ['AskUserQuestion', /AskUserQuestion tool/],
    ['numbered questions', /T90\.1, T90\.2/],
    // Kept word for word: a shorter wording (#107) made Claude pick "same_as" over "about" for "the third thing I sent
    // you", and the message then went unanswered (eval/RESULTS.md, 2026-11-30).
    ['"about" links, "same_as" only when it continues the subject', /add "about":"<that message's id>" to its entry in the tag \(or "same_as" when it continues\s+the same subject\): the app then links the two, as if the user had replied to it\./],
    ['write an answer when it is ready, mid-turn', /Write each answer as soon as it is ready, as its own part, even between tool calls/],
    ['the last tag lists every topic', /your last tag still lists every topic/],
    ['a message sent mid-turn gets its own part', /A message sent while you\s+work reaches you at your next step: answer it in its own part/],
    // Kept word for word too: #107 cut the clause after the colon, and Claude then tagged "the third thing I sent you"
    // same_as the earlier question with no part of its own more often (eval/RESULTS.md, 2026-11-30).
    ['a tag is not an answer: a message with no part of its own shows as unanswered', /Listing it in a tag is not an answer: a\s+message with no part of its own shows as unanswered\./],
    ['topics still on Claude', /The note lists topics still "on Claude"/],
    ['done only when finished, with a closing reply', /A request is "claude" while you still owe work on it.*reply to its id \("Done: \.\.\." in a line\) and mark it "done"/],
    ['long waits in the background', /Run anything that takes over about a minute .* in the background \(Bash\s+run_in_background, or an agent\)/],
    ['a background turn names its message', /When background work\s+ends, start each part about it with <<reply Tn>>.*if it brings nothing new, write nothing/],
    ['reactions', /"✅" a small request done.*"👍" noted.*"👀" seen, on it.*"🎉" good news.*none for praise alone/],
    ['images', /write a PNG \(solid background, strong contrast.*!\[what it is\]\(\/absolute\/path\.png\) on its own line/],
    ['mermaid', /```mermaid block is drawn as a diagram/],
    ['pictures unasked', /Use one unasked when\s+a picture explains better than text/],
    // Without it Opus answered "how did revenue go?" with a table in 6 to 9 runs of 10 (eval/RESULTS.md, 2026-11-30).
    ['numbers as a chart', /numbers \(chart them, e\.g\. a mermaid\s+xychart-beta, not just a table\)/],
    ['diffs', /```diff block with a unified diff/],
  ]
  for (const [name, re] of rules) test(`keeps: ${name}`, () => assert.match(appGuide(false), re))

  test('the note line on a message sent while Claude works: answered on its own, or taken into the work it continues', () => {
    const note = busyNote([topicRef('T1', 'fix the header')], { topicId: 'T4' }, [topicRef('T3', 'also the footer')])
    assert.equal(note, 'Sent while you were working on T1 ("fix the header"); also sent meanwhile, not answered yet: T3 ("also the footer"). Answer it in its own part (<<reply T4>>) as soon as the answer is ready, then go on. If instead it continues, corrects or adds to one of those, take it into that work: same_as that id in your tag, and name T4 in that work\'s part (<<reply T1,T4>>); a part of its own only for what that work doesn\'t answer.')
    // Bare ids, as the eval passes them; nothing sent meanwhile: no such clause.
    assert.match(busyNote(['T1', 'T3'], { topicId: 'T4' }), /^Sent while you were working on T1, T3\. Answer it in its own part \(<<reply T4>>\).*\(<<reply T1,T4>>\)/)
    // Claude on work of its own (a follow-up), with an earlier message open: that one is the example.
    assert.match(busyNote([], { topicId: 'T5' }, [topicRef('T3', 'x')]), /^Sent while you were working; also sent meanwhile, not answered yet: T3 \("x"\)\..*\(<<reply T3,T5>>\)/)
    // Short: it goes with every message sent while Claude works.
    assert.ok(note.length < 480, `${note.length} chars`)
  })

  test('the skill counts as installed when /setup\'s copy is in ~/.claude/skills', () => {
    const seen: string[] = []
    assert.equal(skillInstalled(p => (seen.push(p), true), '/tmp/h'), true)
    assert.deepEqual(seen, ['/tmp/h/.claude/skills/diagram-design'])
    assert.equal(skillInstalled(() => false, '/tmp/h'), false)
  })
})
