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

/** A topic as the busy note names it: its id and the start of its message. */
export const topicRef = (id: string, text: string) => `${id} ("${text}")`

/**
 * The note line on a message sent while Claude works, which goes to Claude Code at once: `busyOn` the
 * topics Claude is working on, `earlier` the user's messages sent meanwhile that have no answer yet
 * (some maybe still unread in Claude Code's queue), each a topicRef() or a bare id; `raised` this
 * message's. Claude answers it in a part of its own, or takes it into the work it continues and names
 * it in that work's part (a message with no part naming it shows as unanswered).
 */
export function busyNote(busyOn: string[], raised: { topicId: string }, earlier: string[] = []): string {
  const id = raised.topicId
  const ex = (busyOn[0] ?? earlier[0] ?? 'T1').split(' ')[0]
  return `Sent while you were working${busyOn.length ? ` on ${busyOn.join(', ')}` : ''}${earlier.length ? `; also sent meanwhile, not answered yet: ${earlier.join(', ')}` : ''}. Answer it in its own part (<<reply ${id}>>) as soon as the answer is ready, then go on. If instead it continues, corrects or adds to one of those, take it into that work: same_as that id in your tag, and name ${id} in that work's part (<<reply ${ex},${id}>>); a part of its own only for what that work doesn't answer.`
}
