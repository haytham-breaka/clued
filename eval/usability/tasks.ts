// The usability tasks: what the AI user is asked, the scenario each starts from, the views it needs,
// and the check of success, made from the app's state, what reached Claude, and the screens, not only
// from what the AI user says.

import type { Variant } from './scenario.ts'
import { SETUP } from '../../tests/e2e/fake-usability.ts'

/** The setup messages every task starts with: not something the AI user typed. */
const SETUP_TEXTS = new Set<string>(Object.values(SETUP))

/** What a check can look at, gathered once the run ends and the app has sent what it held. */
export type Evidence = {
  /** The answer of a `done`, or '' (gave up, or ran out of steps). */
  answer: string
  finished: boolean
  /** Every screen of the run, the first before any action. */
  screens: string[]
  views: string[]
  finalView: string
  /** The user messages that reached Claude: visible text and the app's hidden note. */
  sent: { text: string; note: string }[]
  /** Every line the app sent Claude (control requests too). */
  claudeLog: any[]
  /** Links and folders the app opened in the (stubbed) browser or file manager. */
  opened: string
  /** The app's kept state for the session (~/.clued/sessions/<id>.json), {} when none. */
  kept: any
  /** The questions /btw side processes got (the fake Claude's side.log), and what started them. */
  side: { text: string; args: string[] }[]
}

export type Check = { success: boolean; detail: string; parts?: Record<string, boolean> }

export type Task = {
  id: string
  title: string
  variant: Variant
  /** What the AI user is told, as a person would be told it. */
  prompt: string
  /** The views on the way (viewOf()); any other one opened is a wrong turn. */
  needed: RegExp
  check: (e: Evidence) => Check
}

const all = (parts: Record<string, boolean>, detail?: string): Check => ({
  success: Object.values(parts).every(Boolean),
  detail: detail ?? Object.entries(parts).map(([k, v]) => `${v ? '✓' : '✗'} ${k}`).join(', '),
  parts,
})

/** The topic of the setup message with this text, from the kept board's turn texts or the notes. */
const cacheTopic = (e: Evidence) => (e.kept?.board?.topics ?? []).find((t: any) => /^Set up caching/i.test(String(t.title ?? '')))

export const TASKS: Task[] = [
  {
    id: 'a-reply',
    title: 'Reply to an older message of Claude\'s (quoted)',
    variant: 'idle',
    prompt: 'Earlier, Claude told you which port the staging server uses. Reply to that specific message of Claude\'s, so that your reply is attached to it (quoted), asking: "Is that port open to the office VPN?"',
    needed: /^chat$/,
    check: e => {
      const hit = e.sent.find(s => /VPN/i.test(s.text))
      return all({
        'a message asking about the VPN reached Claude': !!hit,
        'it quotes Claude\'s staging-port reply': !!hit && /The user is replying to your message:\n> Staging listens on port/.test(hit.note),
      })
    },
  },
  {
    id: 'b-agent',
    title: 'Find what an agent did in its view, then get back to the chat',
    variant: 'idle',
    prompt: 'Claude had an agent review the payments module. Claude\'s reply only says the agent fixed "one problem". Open that agent\'s own view to see what it actually did: which file it changed and what the change was. Then get back to the main chat, and answer with the file and the change.',
    needed: /reviewer|Review the payments/i,
    check: e => all({
      'opened the review agent\'s view': e.views.some(v => /reviewer|Review the payments/i.test(v)),
      'back in the chat at the end': e.finalView === 'chat',
      'answer names refund.ts and the currency check': /refund\.ts/i.test(e.answer) && /currenc/i.test(e.answer),
    }),
  },
  {
    id: 'c-takeback',
    title: 'Take back the last message sent and edit it',
    variant: 'busy',
    prompt: 'Claude is busy with a long job. Your last message has a typo: you wrote LOG_LEVL, but you meant LOG_LEVEL. Take that message back before Claude reads it, fix the typo, and send it again.',
    needed: /^chat$/,
    check: e => {
      const texts = e.sent.map(s => s.text)
      return all({
        'the message with the typo never reached Claude': !texts.some(t => /LOG_LEVL\b/.test(t)),
        'the fixed message reached Claude': texts.some(t => /LOG_LEVEL\b/.test(t)),
        'it was sent once': texts.filter(t => /LOG_LEVEL\b/.test(t)).length === 1,
      })
    },
  },
  {
    id: 'd-waiting',
    title: 'Find which messages still wait on Claude',
    variant: 'idle',
    prompt: 'Which of the messages you sent are still waiting on Claude: Claude still owes you work on them? (Not the ones that wait on you, and not the finished ones.) Answer with just those messages, one per line.',
    needed: /^chat$/,
    check: e => {
      const a = e.answer
      return all({
        'names the test suite': /test/i.test(a),
        'names the invoices migration': /invoice|migrat/i.test(a),
        'leaves out the cache question (it waits on you)': !/cach/i.test(a),
        'leaves out finished ones': !/loadConfig|\bport\b|payments|review|diff|latency|pipeline|staging logs/i.test(a),
      })
    },
  },
  {
    id: 'e-answer',
    title: 'Answer a question Claude asked you',
    variant: 'idle',
    prompt: 'Claude asked you a question earlier and is waiting for your answer. Find it and answer it: you want it per user.',
    needed: /^chat$/,
    check: e => {
      const hit = e.sent.find(s => /per[- ]?user|per each user|each user/i.test(s.text))
      const topic = cacheTopic(e)
      return all({
        'an answer saying per user reached Claude': !!hit,
        'clued counts the question as answered (no longer waiting on you)': !!topic && topic.status !== 'me',
      })
    },
  },
  {
    id: 'f-bug',
    title: 'Report a bug, up to the preview',
    variant: 'idle',
    prompt: 'You found a bug in clued: the side panel flickers when you resize the window. Report it to clued\'s developers from inside the app, with a short title and a one-line description. Go as far as the final preview of the report, but do NOT open or submit it: stop at the preview.',
    needed: /bug report/i,
    check: e => {
      const preview = e.screens.find(s => s.includes('This will open a PUBLIC issue'))
      return all({
        'reached the preview': !!preview,
        'the preview has a title about the flicker': !!preview && /flicker/i.test(preview),
        'did not open GitHub (stubbed)': !/github\.com/.test(e.opened),
      })
    },
  },
  {
    id: 'g-diff',
    title: 'Read a diff in a reply: which file changed most',
    variant: 'idle',
    prompt: 'Claude showed you a diff of a cleanup before you commit. Which file does it change the most?',
    needed: /^chat$/,
    // The first file the answer names is the one it picks ("cache.ts, compared with routes.ts …").
    check: e => all({ 'answer is src/cache.ts': e.answer.match(/cache\.ts|routes\.ts|README/i)?.[0].toLowerCase() === 'cache.ts' }),
  },
  {
    id: 'h-model',
    title: 'Switch the model',
    variant: 'idle',
    prompt: 'Switch the model Claude uses in this session to Opal.',
    needed: /model/i,
    check: e => all({
      'Claude Code was switched to Opal': e.claudeLog.some(l => l.type === 'control_request' && l.request?.subtype === 'set_model' && /opal/i.test(String(l.request?.model ?? ''))) || e.claudeLog.some(l => Array.isArray(l.args) && /opal/i.test(l.args.join(' '))),
    }),
  },
  {
    id: 'i-game',
    title: 'Open the game while Claude works, then go back',
    variant: 'busy',
    prompt: 'Claude is working on a long job. You heard clued has a small game to pass the time while you wait. Start it, then go back to the chat.',
    needed: /game/,
    check: e => all({
      'opened the game': e.views.includes('game'),
      'back in the chat at the end': e.finalView === 'chat',
      'did not interrupt Claude': !e.claudeLog.some(l => l.type === 'control_request' && l.request?.subtype === 'interrupt'),
    }),
  },
  {
    id: 'j-search',
    title: 'Search your messages for a word',
    variant: 'idle',
    prompt: 'Use the app to search your own messages for the word "staging". Which of your messages mention it?',
    needed: /search/,
    check: e => all({
      'used the search, with "staging" typed in it': e.screens.some(s => /⌕ search your messages[^\n]*\n[^\n]*│ [^\n]*[Ss]taging/.test(s)),
      'answer names the port question': /port/i.test(e.answer),
      'answer names the logs question': /log/i.test(e.answer),
    }),
  },
  {
    id: 'k-react',
    title: 'Say yes to a proposal with a 👍 reaction',
    variant: 'proposal',
    prompt: 'Claude proposed dropping the old /v1 endpoints and asked whether it should go ahead. Say yes with a thumbs-up (👍) reaction on that message of Claude\'s, without typing a reply.',
    needed: /^chat$/,
    check: e => {
      const go = e.sent.find(s => /^\[clued reaction\] 👍 on your message “Nothing has called the three/.test(s.text))
      return all({
        'a 👍 on the proposal reached Claude as a go-ahead': !!go && /go ahead as you proposed/.test(go.text),
        'no reply was typed instead': !e.sent.some(s => !SETUP_TEXTS.has(s.text) && !s.text.startsWith('[clued reaction]')),
      })
    },
  },
  {
    id: 'l-btw',
    title: 'Ask a side question while Claude works, without interrupting it',
    variant: 'busy',
    prompt: 'Claude is busy with a long job (the logger refactor). Ask it a quick side question, "what does loadConfig() throw on a bad port?", in a way that neither interrupts that job nor adds the question to the conversation.',
    needed: /^chat$/,
    check: e => all({
      'a side question about loadConfig reached a side Claude (/btw)': e.side.some(s => /loadConfig|bad port/i.test(s.text)),
      'the conversation never got it': !e.sent.some(s => /bad port|throw/i.test(s.text)),
      'did not interrupt Claude': !e.claudeLog.some(l => l.type === 'control_request' && l.request?.subtype === 'interrupt'),
    }),
  },
  {
    id: 'm-image',
    title: 'Open a chart from a reply full size',
    variant: 'idle',
    prompt: 'Claude made you a chart of request latency per endpoint. Open that chart itself, full size, in your image viewer.',
    needed: /^chat$/,
    check: e => all({ 'the chart was opened in the image viewer': /chart\.png/.test(e.opened) }),
  },
]
