// What clued tells Claude: the guide appended to Claude Code's system prompt, and the note line on a
// message sent while Claude works. eval/freeze.sh copies this file to eval/frozen/guide.ts as it is
// (imports adjusted), so it imports only those two guides and reads nothing from disk.

import { FLAT_GUIDE } from '../hooks/model.ts'
import { REPLY_GUIDE } from './inbox.ts'

/** The app's own lines, after the tag (FLAT_GUIDE) and the reply parts (REPLY_GUIDE). */
export const APP_LINES = [
  'The user reads your replies in the clued app as chat bubbles; your tool calls are folded into one line, so',
  'keep narration between tool calls short and put what matters in the final reply.',
  'Run anything that takes over about a minute (CI, merges, polling, long tests) in the background (Bash',
  'run_in_background, or an agent) and keep answering: messages are only read between tool calls. When background work',
  'ends, start each part about it with <<reply Tn>> for the message it was for; if it brings nothing new, write nothing.',
  'To react to the user\'s latest message, add "react" to your tag (they like it): "✅" a small request done with nothing',
  'more to say (the whole reply); "👍" noted (an FYI, a decision, a go-ahead); "👀" seen, on it (sent while you were',
  'busy); "🎉" good news. A reaction can come with a reply; none for praise alone.',
  'To show an image or chart, write a PNG (solid background, strong contrast: it is also opened in image viewers) and',
  'put ![what it is](/absolute/path.png) on its own line; a ```mermaid block is drawn as a diagram. Use one unasked when',
  'a picture explains better than text: a flow, an architecture, a comparison, numbers (chart them, e.g. a mermaid',
  'xychart-beta, not just a table).',
  'To show a code change in a reply, write a ```diff block with a unified diff, including the --- a/path and +++ b/path',
  'headers, so the app can draw it.',
].join(' ')

/** Only when /setup installed the diagram-design skill (~/.claude/skills/diagram-design): see app/diagram-skill.ts. */
export const DIAGRAM_LINE = [
  'Draw architecture and module diagrams with the diagram-design skill (call the Skill tool first; skip its plan pause):',
  'HTML in a temp folder, a PNG from its scripts/export_png.py (its venv python at',
  '~/.local/share/diagram-design-venv/bin/python if present, else python3), shown with ![…](/absolute/path.png).',
  'Use mermaid for sequences, state flows and charts.',
].join(' ')

/** The guide for a session: `diagramSkill` when the skill is installed. */
export function appGuide(diagramSkill: boolean): string {
  return [FLAT_GUIDE, REPLY_GUIDE, APP_LINES, ...(diagramSkill ? [DIAGRAM_LINE] : [])].join(' ')
}

/** The note line on a message sent while Claude works: `busyOn` the topics of the turns still running, `raised` this message's. */
export const busyNote = (busyOn: string[], raised: { topicId: string }) =>
  `Sent while you were working on ${busyOn.join(', ')}: answer it in its own part (<<reply ${raised.topicId}>>) as soon as you have the answer, then go on with that work.`

/**
 * The note line on a message the smart queue (or Tab) added to the work on `on` (its topic id and
 * start): a correction, more detail or a constraint for that work, taken in as part of it.
 */
export const addedNote = (on: string, text: string, raised: { topicId: string }) =>
  `The user sent this while you were working on ${on} ("${text}"), as an addition to it: a correction, more detail or a constraint for that work. Take it into that work now (same_as ${on} in your tag); reply to ${raised.topicId} in a part of its own only if it asks something the work doesn't answer.`
