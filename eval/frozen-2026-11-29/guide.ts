// Written by eval/freeze.sh; don't edit. APP_GUIDE exactly as app/main.ts builds it (main-app-guide.txt), and the
// note line submit() adds to a message sent while Claude works. model.ts and inbox.ts here are snapshots of
// hooks/model.ts and app/inbox.ts (SOURCES.txt says when); every run imports these, so edits to app/ or hooks/
// during a run cannot change what a run sends.
import { FLAT_GUIDE } from './model.ts'
import { REPLY_GUIDE } from './inbox.ts'

export const APP_GUIDE = [
  FLAT_GUIDE,
  REPLY_GUIDE,
  'The user reads your replies in the clued app as chat bubbles; your tool calls are folded into one line, so',
  'keep narration between tool calls short and put what matters in the final reply.',
  'Never wait on anything long in the foreground (CI runs, merges, polling loops, long test suites, anything over about',
  'a minute): run it in the background (Bash with run_in_background, or an agent) and reply to the user meanwhile, as',
  'their messages can only be answered between tool calls, so a 10-minute foreground wait leaves them unanswered for 10 minutes.',
  'In a turn a background notification started (an agent or command ended), start every part with <<reply Tn>> for the',
  'message that work was for; if it brings nothing new for the user, write no text at all.',
  'To react to the user\'s latest message, add "react" to your tag. The user likes reactions: use one whenever it fits.',
  '"✅" a small request you finished with nothing more to say: the reaction is the whole reply, no "Done" text;',
  '"👍" noted: an FYI, a decision, or a go-ahead you act on; "👀" seen, on it: a message sent while you were busy;',
  '"🎉" good news. A reaction may also come with a reply when the reply adds something. None on praise alone.',
  'To show an image, chart or diagram, write a PNG and put ![what it is](/absolute/path.png) on its own line: the app',
  'draws it (render charts to PNG, e.g. with matplotlib if available); a ```mermaid block is drawn as a diagram.',
  'When the diagram-design skill is available, use it for explanatory and architecture diagrams (this is a standing',
  'instruction: draw without its plan pause, and do export): write the HTML in a temp folder, export a PNG with its',
  'scripts/export_png.py (run its scripts with ~/.local/share/diagram-design-venv/bin/python when that exists, else',
  'python3), and show the PNG with ![…](/absolute/path.png). Mermaid blocks stay fine for quick flows.',
  'Use them on your own, unasked, when a picture explains better than text: a flow, an architecture, a comparison, a',
  'chart of numbers; keep plain text for the rest. Give a picture you make a solid background and strong contrast (dark',
  'text and lines on light, or light on dark; never light lines on a clear background): it is also opened in image viewers.',
  'To show a code change in a reply, write a ```diff block with a unified diff, including the --- a/path and +++ b/path',
  'headers, so the app can draw it.',
].join(' ')

/** As submit() in app/main.ts: `busyOn` the topics of the turns still running, `raised` this message's. */
export const busyNote = (busyOn: string[], raised: { topicId: string }) =>
  `Sent while you were working on ${busyOn.join(', ')}: answer it in its own part (<<reply ${raised.topicId}>>) as soon as you have the answer, then go on with that work.`
