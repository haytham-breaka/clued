#!/usr/bin/env node
// clued: a chat app on top of a real Claude Code session.
//
//   clued                    new session
//   clued -c                 continue this folder's last session
//   clued --resume [id]      pick a session, or open one
//   clued --model opus ...   any other flag goes to Claude Code
//
// Claude Code runs headless underneath (claude -p, stream-json): the harness, tools, permissions,
// plugins, MCP and the session file are all Claude Code's. This file only draws and takes input.

import './migrate.ts'
import { randomUUID } from 'node:crypto'
import { execFile, spawn, spawnSync } from 'node:child_process'
import { appendFileSync, closeSync, copyFileSync, openSync, existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { homedir, release, userInfo } from 'node:os'
import { basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Server } from 'node:net'
import {
  CHAIN_FAR,
  chainNote,
  emptyBoard,
  flatBrief,
  firstLine,
  keyOf,
  parseTag,
  prune,
  raiseTopic,
  reactionPrompt,
  reactionSignal,
  reactionStatus,
  takenBackStatus,
  REACTION_PREFIX,
  settleTurn,
  stripTag,
  tagIds,
  tagReactions,
  YES,
} from '../hooks/model.ts'
import { writeAtomic } from './atomic.ts'
import { agentLines, chatLines, heldLines, jobLines, replyGroups, requestLines, revealPart, rowsPerBubble, shellLines, stepLabel, systemLines } from './chat.ts'
import type { ChatCtx, GroupOpts, TurnCache } from './chat.ts'
import { answer, answeredInput, askLines, current as askNow, DISMISSED, newAsk, otherHint, pick, takesTyped, typedOther } from './ask.ts'
import type { Ask } from './ask.ts'
import type { RequestInfo } from './chat.ts'
import { cancelText, jobMark, jobName, jobsFromTurns, newJobs, onCall, onExit, onFire, onResult, shownJobs, stateLabel, tick } from './scheduled.ts'
import { canRerun, newShells, onShellCall, onShellLevel, onShellResult, onShellsExit, onShellTask, readOutput, rerunText, shellName, shellsFromTurns, shellState, shownShells, stopText } from './shells.ts'
import type { Job } from './scheduled.ts'
import { claudeCodeOwn, entryMark, SYSTEM_LOOK_MS, SystemJobs } from './system-jobs.ts'
import type { SysEntry } from './system-jobs.ts'
import { assignParts, deletedPrompt, droppedNote, hasMarks, inbox, isForYou, lostRepliesPrompt, matches, partId, partPrints, questionOf, questionsOf, readByTime, shownSoFar, splitAnswer, stripMarks } from './inbox.ts'
import type { Inbox, MessageRef, PartRef } from './inbox.ts'
import { Claude, NO_ANSWER, NOT_RUNNING } from './claude.ts'
import { choice, currentAt, effortLabel, move, newPicker, parseModels, pickerLines, shiftEffort } from './models.ts'
import type { Model, Picker } from './models.ts'
import { imageSpans, openerFor } from './images.ts'
import { InlineImages } from './inline-images.ts'
import { cleanBugDirs, cleanImages, cleanUnused, limits, trimLogFile } from './retention.ts'
import { toolImageDir, toolImages } from './tool-images.ts'
import { attachable, blocker, BUG_DIR, bugKey, claudeVersion, commitOf, diagnostics, DRAG_NOTE, findPrivate, focus as bugFocus, gitEmail, IMAGES_WARN, loadPatterns, newView as newBugView, openIssue, osName, placeholder as bugPlaceholder, reportOf, runCmd, setStep as setBugStep, setupSaid, stepField, toggleChat, urlOpener, viewLines as bugLines } from './feedback.ts'
import { answerConfirm, bannerLine as reviewBanner, buildAsk, buildSend, newNote, noteParts, pendingNotes, NEW as NEW_COMMENT, chatArea as reviewChat, currentFile as reviewFile, dimLines, discardDraft, draftText, files as reviewFiles, footerLine as reviewFooter, ghRunner, goFile as reviewGoFile, goOverview as reviewGoOverview, goUnit as reviewGoUnit, load as loadReview, newConv, newView as newReview, openConfirm, panelRows as reviewPanel, parseRef, pickAt, placeOf, reachGoal, reviewKey as reviewKeyOf, seenSpans, showEnd, toggleViewed as reviewToggle } from './review.ts'
import type { Acts as ReviewActs, AskWhat, NoteOn, Pr as ReviewPr, View as ReviewView } from './review.ts'
import { addSeen, askNote, checkoutOf, conversationPart, DRAFT_COMMENT_NOTE, DRAFT_NOTE, draftQuestion, findLine, gitRunner, markFor, markOf, onPrBranch, prLooks, prRef, threadParts, wholeParts } from './review-ask.ts'
import type { Ask as ReviewAsk, AskMark, PrRef, Sent } from './review-ask.ts'
import { hintFor, PrFinder, sameUrl } from './review-hint.ts'
import type { ReviewHint } from './review-hint.ts'
import { convKey, loadConvs, loadGuide, loadNotes, NOTE_TITLE, prKey, saveConvs, sameWhere } from './review-inline.ts'
import { chaptersIn, GUIDE_TITLE, groupFiles } from './review-guide.ts'
import type { Guide } from './review-guide.ts'
import type { Conv, Qa, QaState, ReviewNote } from './review-inline.ts'
import { noteKey, notesCount, notesMessage, SEND_KEY } from './review-notes.ts'
import { checksOf, loadReviewing, markDone, noteReview, parseStatus, refreshStatus as refreshPrStatus, reposOf, rowName, STALE_MS, STATUS_FIELDS } from './reviewing.ts'
import { ART_SUBS, artifactsOf, bySub, docIo, removeArtifact, restoreAll, shownArtifacts, staysNote, subNow, subOf, subSigs, subsWith, undoRemove } from './artifacts.ts'
import type { ArtSub, Artifact, Artifacts } from './artifacts.ts'
import { claudePrs, prList } from './claude-prs.ts'
import type { ClaudePr } from './claude-prs.ts'
import type { Reviewing } from './reviewing.ts'
import type { Patterns, View as BugView } from './feedback.ts'
import { onPath } from './diagrams.ts'
import { skillInstalled } from './diagram-skill.ts'
import { addedNote, appGuide, busyNote } from './guide.ts'
import { Classifier, countsLine, decide, fastPath, SMART_TIMEOUT_MS } from './smart-queue.ts'
import type { Smart } from './smart-queue.ts'
import { Btw } from './btw.ts'
import { bestOf, boardSize, GAME_NAME, gameBanner, gameLines, keyDir, newGame, pauseFor, resize, steer, step, TICK_MS, togglePause } from './game.ts'
import type { Game } from './game.ts'
import { hintDelay, hintLines, nextHint } from './game-hint.ts'
import type { HintWait } from './game-hint.ts'
import { ACTIVE_MS, failureNote, focusUri, linuxCommands, macCommand, NOTIFY_MODES, oscNotification, removeClickHandler, setupClickHandler, shouldNotify, tabId, tabTag, targetOf, toastFailure, toastScript, Waits } from './notify.ts'
import type { HandlerIo, Notify, Ran, Setup, Target } from './notify.ts'
import { exec as execRan, faceHasCascadia, inWt, moveAt, NAMES as EXTRA_NAMES, plan as setupPlan, statuses as setupStatuses, systemIo, viewLines, wtFace } from './setup.ts'
import type { NotifyHooks, SetupIo, View as SetupView } from './setup.ts'
import { ABOUT, cluedVersion, Local, LOCAL_COMMANDS } from './local.ts'
import type { Card, Ctx as LocalCtx } from './local.ts'
import { PLUGIN_COMMANDS, Plugins } from './plugin.ts'
import { Auth, isAuthError, LOGIN_ARGS, METHODS, NOT_SIGNED_IN } from './login.ts'
import { cloneDir, fitNotice, isBusy, nextPending, noticeOf, noticeSpans, pollMs, runningWords, settleMs, Updater, viewLines as updateLines, viewText as updateText } from './update.ts'
import type { ActionId, Follow, Running, View as UpdateView } from './update.ts'
import type { ClaudeEvent, LiveTask, Usage } from './claude.ts'
import { FOLDED, MIN_FULL, NARROW_AT, PANEL_NARROW, PANEL_WIDE, RECENT_ROWS, TAB_IDS, ago, freshOf, freshTabs, panelLines, promotions, rowKeyOf, who } from './panel.ts'
import type { PanelList, Promoted, TabId } from './panel.ts'
import type { Pulse } from './tasks.ts'
import { agentFor, agentIdOf, agentsFromTurns, busyFor, canContinue, continueText, endRun, firstTask, handingBack, isQuiet, notifiedFor, nudgeText, pulseOf, QUIET_MS, resume as resumeRun, sendFailed, sendTask, stateWords, taskArrived, touch, wait as waitAgent, workingFor } from './tasks.ts'
import { agentEndsIn, firedKey, followKey, lastCwd, lastUsage, readAgentFile, listSessions, loadKept, newTurn, readHistory, saveKept, toggleSaved } from './session.ts'
import type { Work } from './session.ts'
import type { Agent, AgentEntry } from './panel.ts'
import type { Kept, SessionInfo, Turn } from './session.ts'
import { C, cellText, cells, charCells, clip, clipLine, fitHint, lineCells, markCells, pad, sgr, wrap } from './text.ts'
import { hostOf, hyperlinks, onLinkClick, openUrl, osc8 } from './links.ts'
import { ALIASES, commandEnd, menuNames, menuRows, styleHead, styleLaidHead } from './command.ts'
import { bidiMode, bidiSpan, cursorCell, detectArabic, detectMode, hasRtl, holdColumns, indexAt, inputRow, LTR_BLANK, modeSequences, paragraphDir, setArabicMode, setBidiMode } from './bidi.ts'
import type { Hint, Line, Span } from './text.ts'
import { KeyProtocol, SHIFT_ENTER, keysMode, normalizeKey } from './keys.ts'
import { serve, TtyTerm } from './term.ts'
import type { SocketTerm, Term } from './term.ts'
import { claimSession, ensureDir, entries, forgetRecent, HID, isLive, logPath, markEnded, newHid, newToken, noteRecent, pidAlive, readEntry, recentEntries, releaseSession, removeEntry, runDir, sockPath, writeEntry } from './run-dir.ts'
import { awayFor, COLOURS, detachText } from './background.ts'
import type { Entry } from './run-dir.ts'
import { freshInterop } from './wsl-interop.ts'
import { counts as sessCounts, FILTERS as SESS_FILTERS, folderName, itemsOf, newTabCommand, newView as newSessionsView, otherRows, sessionsBanner, sessionsHint, sessionsLines } from './sessions.ts'
import type { Acts as SessActs, Item as SessItem, SessionsView } from './sessions.ts'
import type { AccountHead } from './background.ts'
import { holderCommand } from './attach.ts'
import { addAccount, claudeHome, currentAccount, deleteAccount, findAccount, lastSessionAnywhere, linkStates, listAccounts, noteDetails, overrideVar, sessionAccount, useAccount } from './accounts.ts'
import { planOf } from './login.ts'
import { VERSION as WIRE_VERSION } from './wire.ts'
import type { Bye } from './wire.ts'

// ---- Options ---------------------------------------------------------------------

// bin/clued's compile cache is the app's alone: not Claude Code's, nor that of anything it runs.
if (process.env.CLUED_COMPILE_CACHE) {
  delete process.env.NODE_COMPILE_CACHE
  delete process.env.CLUED_COMPILE_CACHE
}
const cwd = process.cwd()
const argv = process.argv.slice(2)
/**
 * Kept running in the background (app/attach.ts started it as `main.ts --serve <hid> …`): this is a
 * holder, whose terminal is whichever window is attached (app/term.ts), if any.
 */
const SERVE = argv[0] === '--serve' ? argv.splice(0, 2)[1] : undefined
/** The fd app/attach.ts reads "ready" from (none: started some other way); not passed on to Claude Code. */
const READY_FD = Number(process.env.CLUED_READY_FD) || 0
delete process.env.CLUED_READY_FD
/** The flags it started with (--serve aside): a /reload starts it again with them, on the same session. */
const startArgs = [...argv]
/** This holder's entry in the run folder (run-dir.ts); written as it changes (saveEntry). */
let entry: Entry | undefined
let entryTimer: ReturnType<typeof setTimeout> | undefined
/** The session this holder has claimed (run/by-session), so that no other holder opens it too. */
let claimed = ''
if (SERVE !== undefined && !HID.test(SERVE)) {
  console.error(`clued: --serve takes a holder id, not ${JSON.stringify(SERVE)}`)
  process.exit(2)
}
let resumeId: string | undefined
let wantPicker = false
const passArgs: string[] = []
// --account <name>: the Claude account the session runs as (app/accounts.ts); without it, a session to
// go on with runs as the account it was started with.
const accountAt = argv.indexOf('--account')
const named = accountAt >= 0 ? argv.splice(accountAt, 2)[1] ?? '' : undefined
if (named !== undefined) {
  const a = findAccount(named)
  if (!a) {
    console.error(`clued: no account “${named}”: ${listAccounts().map(x => x.name).join(', ')} (/login add adds one)`)
    process.exit(2)
  }
  useAccount(a)
}
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]!
  if (a === '-c' || a === '--continue') {
    const last = named === undefined ? lastSessionAnywhere(cwd) : undefined
    if (last) useAccount(last.account)
    resumeId = last?.id ?? listSessions(cwd)[0]?.id
  }
  else if (a === '-r' || a === '--resume') {
    const next = argv[i + 1]
    if (next && !next.startsWith('-')) {
      resumeId = next
      i++
    } else wantPicker = true
  } else passArgs.push(a)
}
// A session goes on as the account it was started with, whatever --account says.
if (resumeId) {
  const a = sessionAccount(resumeId, cwd)
  if (a) useAccount(a)
}
/** The account this session runs as, and whether there are others (then it is named on the mode row). */
let account = currentAccount()
let manyAccounts = listAccounts().length > 1
const refreshAccounts = () => {
  account = currentAccount()
  manyAccounts = listAccounts().length > 1
}

// ---- State -----------------------------------------------------------------------

type Quote = { who: 'me' | 'claude'; text: string; key: string; anchor?: string; topics?: string[] }
/** What your next message replies to: one message, or several of Claude's reply parts at once. */
type ReplyTo = { quotes: Quote[] }
type Permission = { requestId: string; tool: string; input: Record<string, unknown> }
type Image = { path: string; media: string }
/**
 * Where a message was written, as submit() reads it: what it replies to, the view it was written in,
 * and the images attached. A held message keeps these from when you pressed Enter.
 */
type From = { replyTo: ReplyTo | null; about: string; job: string; agent: string; images: Image[]; /** Sent from /review: the ask and the parts of the PR it attaches (none: written after one, about the PR). */ review?: Sent; /** Sent into the running turn as an addition to this message of yours (its turn key): the smart queue. */ addTo?: string }
/** A message held back before it goes (/hold): it is no turn yet, so deleting it leaves nothing behind. */
type Held = {
  id: string; text: string; from: From; at: number; until: number; timer?: ReturnType<typeof setTimeout>
  /** Sent while Claude works on a message of yours: whether it belongs to that work (smart-queue.ts). */
  smart?: Smart
  /** What you chose with Tab or a click: add it to the work Claude is on, or keep it for a turn of its own. */
  choice?: 'add' | 'own'
}

const PREFS = `${homedir()}/.clued/panel.json`
/** Every Enter you press and every message the app sends, one line each: to tell later whether two
 * messages were sent as one, and by whom. Only for debugging: the app never reads it back, and keeps
 * its last 7 days, at most 5 MB (tidy, retention.ts). */
const SEND_LOG = `${homedir()}/.clued/sent.log`
function logSend(what: string, fields: Record<string, unknown>) {
  try {
    mkdirSync(`${homedir()}/.clued`, { recursive: true })
    appendFileSync(SEND_LOG, `${new Date().toISOString()} ${what} ${JSON.stringify({ session: S.sessionId.slice(0, 8), ...fields })}\n`)
  } catch {}
}
/**
 * Words the chat had shown that it took away or put elsewhere: why, and how many characters (never
 * the words), so a report of words that vanished can be checked against sent.log later.
 */
function logUnshown(why: string, fields: Record<string, number | string>) {
  logSend('unshown', { why, ...fields })
}
/** Words with their spacing made one space: to tell whether some words are still among others. */
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
const prefs = (() => {
  try {
    return JSON.parse(readFileSync(PREFS, 'utf8')) as { width?: number; folded?: boolean; windows?: Record<string, number>; notify?: Notify; holdMs?: number; queue?: boolean; smartQueue?: boolean; gameBest?: number; gamePlays?: number; gameHints?: boolean; hints?: string[] }
  } catch {
    return {}
  }
})()

const S = {
  claude: undefined as Claude | undefined,
  sessionId: resumeId ?? '',
  model: '',
  commands: [] as string[],
  permissionMode: '',
  turns: [] as Turn[],
  /** Bytes of the session file before the turns loaded: a big session opens on its last part (0: all of it is loaded). */
  historyFrom: 0,
  kept: { board: emptyBoard(), reactions: {}, links: {} } as Kept,
  isResultsOnly: false,
  replyTo: null as ReplyTo | null,
  isWorking: false,
  permissions: [] as Permission[],
  /** Claude's multiple-choice questions (AskUserQuestion) waiting for an answer, first one on the card. */
  asks: [] as Ask[],
  picker: null as { sessions: SessionInfo[]; at: number } | null,
  /** Claude Code's models (its answer to initialize), and the /model card while it is open. */
  models: [] as Model[],
  modelPicker: null as Picker | null,
  menuAt: 0,
  toast: '' as string,
  toastTimer: undefined as ReturnType<typeof setTimeout> | undefined,
  // input
  text: '',
  cursor: 0,
  history: [] as string[],
  historyAt: -1,
  // layout
  panelWidth: Math.max(MIN_FULL, Math.min(80, prefs.width ?? PANEL_WIDE)),
  /** You dragged the panel to its width (kept in the prefs): else it follows the window (panelW). 34 was the
   * width every save once wrote, so it isn't taken as chosen. */
  isWidthSet: prefs.width != null && prefs.width !== PANEL_WIDE,
  isFolded: prefs.folded === true,
  panelScroll: 0,
  /** Each panel section's own scroll (by id), and which panel lines each box filled in the last frame. */
  listAt: {} as Record<string, number>,
  panelHead: 0,
  panelLists: {} as Record<string, PanelList>,
  hscroll: 0,
  chatScroll: 0, // lines up from the bottom
  dragging: false,
  // status line
  usage: {} as Usage,
  /** The context size Claude Code reports (0 until the first reply). */
  contextWindow: 0,
  costUsd: 0,
  rate: {} as Record<string, { used_percentage: number; resets_at?: number }>,
  statusRows: [] as string[],
  quitArmed: false,
  /** Quitting while Claude still works, kept running in the background: the card asking whether to keep it running. */
  isQuitCard: false,
  /** Back in a session kept running in the background: where the divider goes (chat.ts ChatCtx.away). */
  awayMark: undefined as ChatCtx['away'],
  spinAt: 0,
  // last frame
  anchors: {} as Record<string, number>,
  chatTotal: 0,
  /** A message to scroll to once the next frame has laid it out (after switching threads). */
  pendingJump: '' as string,
  /** Hover: the message under the pointer, which chat line sits on screen row 1, and who owns each line. */
  hover: '' as string,
  /** The pointer is over the panel: its list keeps its order until it leaves. */
  isOnPanel: false,
  /** The screen row of the panel the pointer is on (0: not on the panel). */
  panelRow: 0,
  /** The panel row a click on its mark opened (see rowKeyOf): it shows whole, with its details. Esc closes it. */
  panelGrow: '',
  /** The PR row the pointer is on (see rowKeyOf): its ✓ done shows, in place of its note. Nothing else follows the pointer. */
  panelHover: '',
  /** Your messages' order as last shown (turn keys). */
  recentOrder: [] as string[],
  chatOrigin: 0,
  owners: [] as string[],
  chatLeft: 0,
  chatTop: 0,
  chatRows: 0,
  /** The chat's lines as last drawn, and where the input box's text rows sit on screen: for selecting text. */
  chatLines: [] as Line[],
  inputGeo: null as { row: number; col: number; first: number; count: number; inner: number } | null,
  /** Text selected with the mouse (copied when you let go), and the press that may start one. */
  sel: null as Sel | null,
  /** `hit`: what the press was on, as the screen showed it then (see hitAt). */
  press: null as { x: number; y: number; area: 'chat' | 'input'; isMoved: boolean; hit?: Region } | null,
  lastClick: { x: 0, y: 0, at: 0 },
  /** Reply parts read, when each unread part on screen came into view, and whether the window has focus. */
  read: new Set<string>(),
  /** The fingerprints of the parts read (partPrints): what was read stays read if its id changes. */
  readPrints: new Set<string>(),
  /**
   * Reading: for each unread reply, which of its lines have been on screen and for how long it has been
   * in view with the window focused. It counts as read once every line was seen, long enough to read.
   */
  seen: new Map<string, { lines: Set<number>; ms: number; total: number; words: number }>(),
  /** Unread replies on screen in the last frame. */
  inView: new Set<string>(),
  /** The last reply Ctrl+N went to, so the next press goes on from it. */
  lastJump: '',
  /** The reply part Alt+R replies to: the one last gone to (Alt+→, Ctrl+N, a click), or the reply to the message Alt+↑/↓ picked. */
  replyPick: '',
  /** When a view, the game, /setup, /feedback or the search last closed, and whether the last Esc closed something. */
  closedAt: 0,
  isEscClosed: false,
  /** The message of yours Alt+↑/↓ is on ('' for none). */
  picked: '',
  /** The panel's Unread box shows the replies you read last. */
  isReadTab: false,
  /** The key to the marks under "Your recent messages". */
  isLegend: false,
  /** The input box's inner width, as last drawn (for moving the cursor up and down its rows). */
  inputInner: 40,
  /** Images for the next message: `[image N]` in the text stands for images[N-1]. */
  images: [] as Image[],
  /** Messages you sent that wait out the hold (/hold) before they go to Claude Code, oldest first. */
  held: [] as Held[],
  /** Searching your messages (Ctrl+F): what was in the box before, put back when you are done. */
  search: null as { text: string; cursor: number } | null,
  // Kept running in the background, no window is attached yet: nobody is looking.
  isFocused: !SERVE,
  box: { unread: [], waiting: [], messages: [] } as Inbox,
  /** Subagents Claude started, by the id of their Agent call. */
  agents: new Map<string, Agent>(),
  /** /demo: fake agents start on each message you send (drawn only; nothing runs, no tokens). */
  isDemo: false,
  /** The agent whose own chat is open ('' = the main chat), and where the main chat was scrolled. */
  agentView: '',
  /** In Claude's own view: the message its work ends at. */
  mainKey: '',
  /** The request whose chain is open (its turn key; '' = none). */
  requestView: '',
  /** Scheduled jobs Claude set up (CronCreate, ScheduleWakeup…), and the one whose view is open ('' = none). */
  jobs: newJobs(),
  /** Background shell commands (Bash run_in_background): their view opens in jobView's place, by the call's id. */
  shells: newShells(),
  jobView: '',
  /** The Scheduled section's System tab (the system's own scheduler) is chosen; with no job of Claude Code's it shows anyway. */
  isSysTab: undefined as boolean | undefined,
  /** The Artifacts tab has the keys (↑↓ Enter j x u Esc), on this row; the one just removed (undo). */
  artFocus: false,
  /** A tab of the tab row was just opened by a click or Alt+N: Esc folds it (any other key goes on to the box). */
  tabFocus: false,
  /** The tabs the row showed last, in its order (Alt+1…5), and how many lines are pinned at the panel's foot. */
  panelTabs: [] as TabId[],
  panelFoot: 0,
  panelLen: 0,
  artPick: '',
  artRemoved: null as { id: string; at: number; note: string } | null,
  /** The system entry whose ✕ remove waits for your yes (its key), and the one being removed. */
  sysConfirm: '',
  sysRemoving: '',
  mainScroll: 0,
  /** The game (Ctrl+G) is open in the chat's place. */
  isGameOpen: false,
  /** /setup's view, open in the chat's place. */
  setupView: null as SetupView | null,
  /** Every session (Ctrl+T, /sessions), in the chat's place: app/sessions.ts. */
  sessionsView: null as SessionsView | null,
  /** /feedback's view, open in the chat's place. */
  bugView: null as BugView | null,
  /** /review's view of a pull request, open in the chat's place. */
  review: null as ReviewView | null,
  /** Gone to the chat from the review (↗ in chat): ← back to the review (or Esc with the box empty) opens it again where it was. */
  reviewBack: null as { arg: string; pr: PrRef; title: string } | null,
  /** Lines being picked in the review with a drag. */
  reviewPicking: false,
  /** What the box had before you started writing a reply, or a question, in the review. */
  reviewSaved: null as { text: string; cursor: number } | null,
}

const SPIN = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'
const OUR_COMMANDS = ['sessions', 'clear', 'resume', 'model', 'effort', 'reload', 'update', 'detach', 'exit', 'results', 'panel', 'work', 'notify', 'setup', 'feedback', 'review', 'hold', 'queue', 'demo', 'btw', 'game', 'login', 'logout', 'account']
/** /btw side questions: their own Claude Code each, their answers asides in the chat. */
const btw = new Btw(() => draw())
/** clued's own /help, /status, /plan, /diff, /copy and /export (headless Claude Code refuses them): cards in the chat. */
const local = new Local(() => draw())
/** /plugin: Claude Code's plugin CLI, then the session reloads its plugins. */
const plugins = new Plugins(local.cards)
/**
 * /login and /logout: Claude Code's `claude auth login` driven from here (its code pasted in the box,
 * never sent or logged), and `claude auth logout`; Claude Code restarts on this session after either.
 */
const auth = new Auth(local.cards, {
  after: () => S.turns.at(-1)?.key ?? '',
  toast: text => toast(text),
  shown: card => localCtx().shown(card),
  open: url => void runCmd(urlOpener(url, process.platform, IS_WSL)),
  copy: (text, note) => copyText(text, note),
  draw: () => draw(),
  isBusy: () => reloadBusy(),
  isRunning: () => !!S.claude,
  restart: () => restartHere(),
  accounts: () => ({ current: account.name, isDefault: !account.dir, many: manyAccounts }),
  addAccount: name => {
    const a = addAccount(name)
    refreshAccounts()
    return a
  },
  dropAccount: a => {
    try {
      deleteAccount(a)
    } catch {}
    refreshAccounts()
  },
  noted: (a, st) => {
    try {
      noteDetails(a ?? account, { email: st.email ?? null, plan: planOf(st), org: st.orgName ?? null })
    } catch {}
  },
  useAccount: name => switchAccount(name),
  override: () => overrideVar(),
})

/**
 * /account <name>: a new session here, signed in as that account (its Claude Code folder): this one
 * stays as it was, /resume goes back to it while on its account.
 */
function switchAccount(name: string) {
  const a = findAccount(name)
  if (!a) return toast(`No account “${name}”: ${listAccounts().map(x => x.name).join(', ')}. /login add adds one.`)
  if (a.name === account.name) return toast(`This session is ${a.name}'s already (/clear starts a new one).`)
  if (S.sessionId) saveKept(S.sessionId, S.kept, true)
  useAccount(a)
  refreshAccounts()
  start()
  saveEntry(true)
  toast(`New session as ${a.name}.`)
}

/**
 * The account as /status says it: with several, its name first; a shared file it has a copy of its own
 * of (Claude Code wrote over the link) is said too.
 */
function accountLine(line: string): string {
  const own = linkStates(account).filter(l => l.state === 'own').map(l => l.item)
  return `${manyAccounts ? `${account.name} · ` : ''}${line}${own.length ? ` · its own ${own.join(', ')}, not ~/.claude's (clued accounts)` : ''}`
}

/** /account alone: the accounts, which one this session is, and how to switch. */
function showAccounts() {
  const all = listAccounts()
  const card = local.cards.add({ title: 'account', about: `${all.length} account${all.length === 1 ? '' : 's'}: this session is ${account.name}'s`, after: S.turns.at(-1)?.key ?? '', body: (w: number) => {
    const L: Line[] = []
    for (const a of all) {
      const isThis = a.name === account.name
      const go = () => switchAccount(a.name)
      const tail = isThis ? '  this session' : `  /account ${a.name}`
      L.push([
        { text: isThis ? '● ' : '○ ', style: { fg: isThis ? C.green : C.faint } },
        { text: a.name, style: { bold: true, fg: isThis ? C.green : C.white }, ...(isThis ? {} : { action: go }) },
        { text: clip([a.email, a.plan, a.org].filter(Boolean).map(x => ` · ${x}`).join(''), Math.max(0, w - 2 - cells(a.name) - cells(tail))), style: { fg: C.gray } },
        isThis ? { text: tail, style: { fg: C.faint, italic: true } } : { text: tail, style: { fg: C.cyan }, action: go },
      ])
    }
    L.push(...wrap([{ text: all.length > 1 ? '/account <name> starts a new session here as that account; clued --account <name> in a shell. ' : '', style: { fg: C.gray } }, { text: '/login add', style: { fg: C.cyan }, action: () => auth.command('login', 'add') }, { text: ' adds another, with a sign-in of its own.', style: { fg: C.gray } }], w))
    return L
  } })
  localCtx().shown(card)
}

// ---- Notifications: a system notification, with a sound, each time Claude waits on you -----------

let notifyMode: Notify = prefs.notify ?? 'on'
const appStart = Date.now()
/** Each wait notifies once: a question in a reply, a permission, an AskUserQuestion card. */
const waits = new Waits()
/** Your last key press or click in the app (focus reports, pointer moves and the wheel don't count). */
let lastInputAt = 0
/** How recent that must be for /notify on to count you as looking at this tab (CLUED_ACTIVE_MS in the tests). */
const activeMs = Number(process.env.CLUED_ACTIVE_MS) || ACTIVE_MS

/**
 * The environment the terminal is read from: the process's own, or, kept running in the background,
 * that of the window attached (or last attached) to it (wire.ts withTerm).
 */
let termEnv: Record<string, string | undefined> = process.env
let IS_WT = !!process.env.WT_SESSION
/** The terminal takes OSC 8 hyperlinks: a link's cells carry one too (links.ts). */
let HYPERLINKS = hyperlinks(process.env)
/** Windows Terminal: this tab's id, ending its title as an invisible tag, so a click on a toast finds the tab. */
let TAB_ID = IS_WT ? tabId(process.env.WT_SESSION!) : ''
const folder = () => cwd.split('/').pop() || cwd

/**
 * The tab says when Claude waits on you, so with several tabs you can see which one: its title starts
 * with ✋ and the count, and in Windows Terminal the tab (and taskbar button) shows a paused, yellow mark.
 */
let tabMark = ''
function markTab() {
  saveEntry()
  const n = S.box.waiting.length + S.permissions.length + S.asks.length
  const title = `${n ? `✋ ${n} · ` : ''}clued · ${folder()}${TAB_ID ? tabTag(TAB_ID) : ''}`
  if (title === tabMark) return
  const had = tabMark.startsWith('✋')
  tabMark = title
  out.write(`\x1b]2;${title}\x07`)
  if (IS_WT && (n > 0) !== had) out.write(n ? '\x1b]9;4;4;100\x07' : '\x1b]9;4;0;0\x07')
}

/** A new wait: notifies once for `key`, unless /notify says not now (see shouldNotify). */
function notifyWait(key: string, title: string, body: string) {
  if (waits.isNew(key) && shouldNotify(notifyMode, S.isFocused, lastInputAt, Date.now(), activeMs)) notify(title, body)
}

/**
 * Replies read from the session file (a resume, a /reload, ↑ load earlier) were there before: a question
 * in them is only noted, never notified. Only what comes live is new, however soon after the start.
 */
function noteOld(turns: Turn[]) {
  for (const t of turns) (t.parts ?? []).forEach((_, i) => waits.isNew(`reply:${partId(t, i)}`))
}

/**
 * Questions that just joined Waiting on you notify (the ones a session already had are only noted:
 * noteOld). Then a turn that ended with no window attached: `Claude finished`, unless it asked.
 */
function notifyNewQuestions() {
  const done = finished
  finished = undefined
  const fresh = S.box.waiting.filter(w => waits.isNew(`reply:${w.id}`))
  const ok = shouldNotify(notifyMode, S.isFocused, lastInputAt, Date.now(), activeMs)
  if (fresh.length) {
    if (ok) notify(fresh.length > 1 ? `Claude asks you ${fresh.length} things · ${folder()}` : `Claude asks you · ${folder()}`, preview(fresh.at(-1)!.question, 200))
  } else if (done && !term && ok && waits.isNew(`done:${done.key}`)) notify(`Claude finished · ${folder()}`, preview(done.text, 200) || 'Its turn ended.')
}
/** A turn that ended while no window was attached, for notifyNewQuestions. */
let finished: { key: string; text: string } | undefined

/**
 * WSL: a live interop socket for the Windows programs run next (wsl-interop.ts): the attached window's,
 * else the newest one, as the one clued started with goes when its window does.
 */
function interop() {
  if (!IS_WSL) return
  const v = freshInterop(term ? termEnv.WSL_INTEROP : undefined)
  if (!v) return
  process.env.WSL_INTEROP = v
  if (termEnv !== process.env) termEnv.WSL_INTEROP = v
}

/** A program run for a notification: its failure (not there, say) runs `orElse`, if any. */
function run(c: { cmd: string; args: string[] }, orElse?: () => void) {
  interop()
  try {
    execFile(c.cmd, c.args, err => err && orElse?.())
  } catch {
    orElse?.()
  }
}

/** A program, run to its end: what it gave back, never a throw. */
function exec(cmd: string, args: string[]): Promise<Ran> {
  interop()
  return new Promise(done => {
    try {
      execFile(cmd, args, { timeout: 20_000 }, (err: any, stdout, stderr) =>
        done({ ok: !err, code: err ? (err.code ?? err.signal ?? null) : 0, stdout: String(stdout), stderr: String(stderr || (err && !Number.isInteger(err.code) ? err.message : '')) }),
      )
    } catch (err: any) {
      done({ ok: false, code: err?.code ?? null, stdout: '', stderr: String(err?.message ?? err) })
    }
  })
}

/** What setting up the Windows click handler needs: reg.exe and cmd.exe through exec, focus.ps1 written from here. */
const handlerIo = (): HandlerIo => ({
  exec,
  read: p => {
    try {
      return readFileSync(p, 'utf8')
    } catch {
      return undefined
    }
  },
  write: (p, text) => {
    mkdirSync(dirname(p), { recursive: true })
    writeAtomic(p, text)
  },
  remove: p => {
    rmSync(p, { force: true })
    try {
      rmdirSync(dirname(p))
    } catch {}
  },
  isWsl: IS_WSL,
  env: process.env,
  // A click on a toast from a session in the background, its tab gone, runs these in a new tab.
  ...(IS_WSL ? { back: { node: process.execPath, app: fileURLToPath(new URL('./attach.ts', import.meta.url)) } } : {}),
})

/** The click handler (Windows Terminal only): set up once as the app starts, apart from any toast. */
let handler: Promise<Setup> | undefined
let handlerDone: Setup | undefined
function clickHandler(): Promise<Setup> | undefined {
  if (!TAB_ID || notifyTarget() !== 'windows') return undefined
  return (handler ??= setupClickHandler(handlerIo()).then(r => {
    handlerDone = r
    if (!r.ok) logSend('notify-handler-failed', { error: r.error })
    else if (r.wrote) logSend('notify-handler', { at: r.place.win })
    return r
  }))
}

/** The last Windows toast: when, and how it went. The first one to fail says so in the app, once. */
let lastToast: { at: number; ok: true } | { at: number; ok: false; blocked: boolean; detail: string } | undefined
let toastWarned = false
function sendToast(title: string, body: string, launch?: string) {
  void exec(IS_WSL ? 'powershell.exe' : 'powershell', ['-NoProfile', '-Command', toastScript(title, body, launch)]).then(r => {
    if (r.ok) return void (lastToast = { at: Date.now(), ok: true })
    const f = toastFailure(r)
    lastToast = { at: Date.now(), ok: false, ...f }
    logSend('notify-failed', { blocked: f.blocked, code: r.code, error: f.detail, click: !!launch })
    if (!toastWarned) {
      toastWarned = true
      toast(failureNote(f.blocked))
    }
  })
}

/**
 * A system notification with a sound: from the terminal itself when it can (kitty, iTerm2, WezTerm,
 * Ghostty: a click opens this tab), else a Windows toast (from WSL too; in Windows Terminal a click
 * opens this tab, once the click handler is set up), macOS Notification Center, or notify-send and a
 * sound on Linux.
 */
function notify(title: string, body: string, isGone = false) {
  const target = notifyTarget()
  // No window to click back to: the notification says how to come back (unless there's nothing to come back to: isGone).
  const back = SERVE && !term && !isGone && !(target === 'windows' && TAB_ID && IS_WSL && process.env.WSL_DISTRO_NAME) ? `\nclued in ${tildeCwd()} to return` : ''
  if (target === 'kitty' || target === 'osc9') out.write(oscNotification(target, title, body))
  else if (target === 'windows') {
    const h = clickHandler()
    if (!h) return sendToast(title, body + back)
    // In the background, a click with the tab gone opens a new one, attached to this session.
    const again = SERVE && !isGone && IS_WSL && process.env.WSL_DISTRO_NAME ? { hid: SERVE, distro: process.env.WSL_DISTRO_NAME } : undefined
    // A toast sent while the handler is still being set up waits for it a moment, no more.
    void Promise.race([h, new Promise<undefined>(r => setTimeout(r, 2000))]).then(r => sendToast(title, body + (r?.ok ? '' : back), r?.ok ? focusUri(TAB_ID, folder(), again) : undefined))
  } else if (target === 'mac') run(macCommand(title, body + back))
  else {
    const { show, sounds } = linuxCommands(title, body + back)
    run(show)
    const next = (i: number): void => void (sounds[i] && run(sounds[i]!, () => next(i + 1)))
    next(0)
  }
}

const clock = (t: number) => new Date(t).toTimeString().slice(0, 5)

/**
 * Where notifications go: targetOf for the terminal the app has. With no window attached (kept running
 * in the background), the terminal's own (kitty, OSC 9) can't post one: the system's notifier instead.
 */
function notifyTarget(): Target {
  const t = targetOf(termEnv, process.platform, IS_WSL)
  return !term && (t === 'kitty' || t === 'osc9') ? targetOf({}, process.platform, IS_WSL) : t
}

/** This folder, as the shell would show it (~ for home). */
const tildeCwd = () => (cwd === homedir() ? '~' : cwd.startsWith(homedir() + '/') ? '~' + cwd.slice(homedir().length) : cwd)

/** /notify status: where notifications go, and, on Windows, whether the last toast and the click handler worked. */
function notifyStatus(): string[] {
  const target = notifyTarget()
  const where = { kitty: "kitty's own notifications", osc9: "the terminal's own notifications (OSC 9)", windows: `Windows toasts, through ${IS_WSL ? 'powershell.exe from WSL' : 'powershell'}`, mac: 'macOS Notification Center', linux: 'notify-send, with a sound' }[target]
  const rows = [`Mode: ${notifyMode}. Notifications go to ${where}.`]
  if (target !== 'windows') return rows
  rows.push(
    !lastToast ? 'Last toast: none yet since clued started (/notify test sends one).'
    : lastToast.ok ? `Last toast: shown at ${clock(lastToast.at)}.`
    : `Last toast: ${lastToast.blocked ? 'blocked' : 'failed'} at ${clock(lastToast.at)}: ${lastToast.detail}`,
  )
  if (!TAB_ID) rows.push('Click to the tab: only in Windows Terminal.')
  else if (!handlerDone) rows.push('Click to the tab: being set up.')
  else if (handlerDone.ok) rows.push(`Click to the tab: set up (${handlerDone.place.win}).`)
  else rows.push(`Click to the tab: not set up, so toasts go without it: ${handlerDone.error}.`)
  if (lastToast && !lastToast.ok && lastToast.blocked)
    rows.push(
      'powershell.exe was stopped before it ran. Antivirus does that (Bitdefender, say, which scans command lines): clued sends each toast as a small, plain PowerShell command, so allow powershell.exe or clued in the antivirus, then /notify test.',
    )
  rows.push('Each failure is in ~/.clued/sent.log (notify-failed). /notify uninstall removes the click handler.')
  return rows
}

/** Each model's context size as Claude Code last reported it, for the status line before the first reply. */
const knownWindows: Record<string, number> = { ...(prefs.windows ?? {}) }

/**
 * How long a message waits after Enter before it goes to Claude Code, so you can still edit or delete
 * it: set with /hold (kept in panel.json as holdMs), 0 sends at once. Until you set it, 3 s, or
 * CLUED_HOLD_MS (the tests send at once).
 */
let holdSet = typeof prefs.holdMs === 'number' && prefs.holdMs >= 0 ? prefs.holdMs : undefined
const holdMs = () => holdSet ?? (process.env.CLUED_HOLD_MS ? Number(process.env.CLUED_HOLD_MS) || 0 : 3000)

/**
 * Whether a message sent while Claude works waits in the app until Claude's turn ends (/queue on, the
 * default), or goes at once for Claude Code to fold into the running turn (/queue off). Kept in
 * panel.json as queue; until you set it, CLUED_QUEUE=0 turns it off (the tests send at once).
 */
let queueSet = typeof prefs.queue === 'boolean' ? prefs.queue : undefined
const queueOn = () => queueSet ?? process.env.CLUED_QUEUE !== '0'

/**
 * The smart queue (/queue smart on|off, kept in panel.json as smartQueue): a message sent while Claude
 * works that belongs to that work goes into the running turn at once, the rest wait (smart-queue.ts).
 * Until you set it, on; CLUED_SMART=0 turns it off (the tests, but those about it).
 */
let smartSet = typeof prefs.smartQueue === 'boolean' ? prefs.smartQueue : undefined
const smartOn = () => smartSet ?? process.env.CLUED_SMART !== '0'
/** Haiku, kept warm for this session while messages are sent during Claude's work. */
const smart = new Classifier()

/** The game's best score (Ctrl+G), kept in panel.json as gameBest. */
let gameBest = typeof prefs.gameBest === 'number' && prefs.gameBest > 0 ? prefs.gameBest : 0
/** Runs of the game played (gamePlays), and whether its hint was turned off (gameHints: false): see game-hint.ts. */
let gamePlays = typeof prefs.gamePlays === 'number' && prefs.gamePlays > 0 ? prefs.gamePlays : 0
let gameHintsOff = prefs.gameHints === false

function savePrefs() {
  mkdirSync(`${homedir()}/.clued`, { recursive: true })
  writeAtomic(PREFS, JSON.stringify({ ...(S.isWidthSet ? { width: S.panelWidth } : {}), folded: S.isFolded, windows: knownWindows, notify: notifyMode, ...(holdSet != null ? { holdMs: holdSet } : {}), ...(queueSet != null ? { queue: queueSet } : {}), ...(smartSet != null ? { smartQueue: smartSet } : {}), ...(gameBest ? { gameBest } : {}), ...(gamePlays ? { gamePlays } : {}), ...(gameHintsOff ? { gameHints: false } : {}), ...(hintsBefore.size + hintsNow.size ? { hints: [...new Set([...hintsBefore, ...hintsNow])] } : {}) }))
}

/**
 * One-time hints (a mermaid block with no mmdc, Arabic in Windows Terminal with no font for it): each
 * shows the first time it would have helped, in this run only, and panel.json remembers it.
 */
const hintsBefore = new Set(Array.isArray(prefs.hints) ? prefs.hints : [])
const hintsNow = new Set<string>()
function hintOnce(name: string): boolean {
  if (hintsBefore.has(name)) return false
  if (!hintsNow.has(name)) {
    hintsNow.add(name)
    savePrefs()
  }
  return true
}

/** Questions you dismissed since your last message: the next one tells Claude not to wait for them. */
let dismissed: string[] = []

/** Drops questions from Waiting on you without an answer: their messages count as done. */
function dismiss(partIds: string[]) {
  const ids = new Set(S.box.waiting.filter(w => partIds.includes(w.id)).flatMap(w => w.part.to))
  const now = Date.now()
  const hit = S.kept.board.topics.filter(t => ids.has(t.id) && t.status === 'me')
  if (!hit.length) return
  S.kept.board = { ...S.kept.board, topics: S.kept.board.topics.map(t => (hit.includes(t) ? { ...t, status: 'done' as const, updatedAt: now } : t)) }
  dismissed.push(...hit.map(t => t.id).filter(id => !dismissed.includes(id)))
  keep()
  toast(hit.length > 1 ? `Dismissed ${hit.length} questions. Claude won't wait for them.` : 'Dismissed. Claude won\'t wait for an answer.')
  draw()
}

/**
 * The request you dismissed from Not started last, while "dismissed … · undo" shows under it: the row
 * it was, and whether a ▶ start of it was taken out of the queue (undo queues it again).
 */
let dropJust: { id: string; at: number; m: MessageRef; unqueued: boolean } | null = null
const dropShown = () => (dropJust && Date.now() - dropJust.at < UNDO_MS ? dropJust : null)

/** A ▶ start the panel sent (startRequest): the words it sends for a request. */
const startText = (m: MessageRef) => `Please start on ${m.topicId ?? `“${preview(m.turn.text, 60)}”`} now.`

/**
 * ✕ on a Not started row: you drop the request. It counts as done (⊘), whatever Claude's tags say,
 * until you write about it again; your next message tells Claude (S.kept.drops). A ▶ start of it still
 * in queue is taken out (or, too late for that, Claude is told to ignore it).
 */
function dropRequest(m: MessageRef) {
  const id = m.homeId ?? m.topicId
  const topic = id ? S.kept.board.topics.find(t => t.id === id) : undefined
  if (!topic || topic.dropped) return
  const now = Date.now()
  S.kept.board = { ...S.kept.board, topics: S.kept.board.topics.map(t => (t === topic ? { ...t, dropped: true as const, updatedAt: now } : t)) }
  S.kept.drops = [...(S.kept.drops ?? []).filter(x => x !== topic.id), topic.id]
  const starts = S.turns.filter(t => t.queued && !t.isDone && t.delivery === 'sent' && !t.deleted && !!t.aboutRequest && topic.messageKeys.includes(t.aboutRequest) && /^Please start on .+ now\.$/.test(t.text))
  for (const t of starts) unsend(t, true)
  dropJust = { id: topic.id, at: now, m, unqueued: starts.length > 0 }
  logSend('drop', { topic: topic.id, ...(starts.length ? { unqueued: starts.length } : {}) })
  keep()
  setTimeout(() => draw(), UNDO_MS + 50)
  draw()
}

/**
 * A dismissed request back under Not started: undo (while it shows), or ↺ restore in its view. Not
 * told yet, Claude never hears of it; told already, ▶ start asks Claude to do it after all.
 */
function restoreRequest(id: string, owed = true) {
  const topic = S.kept.board.topics.find(t => t.id === id)
  if (!topic?.dropped) return
  const { dropped: _, ...back } = topic
  // Claude may have settled it as done since it was told: it is owed again (`owed`; a message about it
  // leaves that to Claude's reply).
  S.kept.board = { ...S.kept.board, topics: S.kept.board.topics.map(t => (t === topic ? { ...back, status: owed && back.status === 'done' ? ('claude' as const) : back.status, updatedAt: Date.now() } : t)) }
  if (S.kept.drops?.includes(id)) S.kept.drops = S.kept.drops.filter(x => x !== id)
  if (dropJust?.id === id) dropJust = null
  logSend('undrop', { topic: id })
  keep()
  draw()
}

/** undo under Not started: the request you just dismissed is back, its ▶ start in queue again too. */
function undoDrop() {
  const d = dropShown()
  if (!d) return
  dropJust = null
  restoreRequest(d.id)
  if (d.unqueued && S.isWorking) submit(startText(d.m), { about: d.m.turn.key })
}

function keep() {
  if (S.sessionId) saveKept(S.sessionId, S.kept)
}

// ---- Read and unread ------------------------------------------------------------------

/** Loads what you have read; the first time the app opens a session, everything already there counts as read. */
function initRead() {
  S.read = new Set(S.kept.read ?? [])
  S.readPrints = new Set(S.kept.readPrints ?? [])
  S.seen.clear()
  const prints = partPrints(S.turns)
  let changed = false
  if (!S.kept.readInit) {
    for (const t of S.turns) (t.parts ?? []).forEach((_, i) => S.read.add(partId(t, i)))
    S.kept.readInit = true
    S.kept.readIds = 3
    changed = true
  }
  if ((S.kept.readIds ?? 0) < 3) {
    // Before, those replies had other ids after a reload, so they came back unread: what you read
    // then can't be told apart now. They count as read once, rather than all coming back.
    if (S.kept.readIds !== 2) {
      for (const t of S.turns) if (/^(?:follow|fired)-/.test(t.key)) (t.parts ?? []).forEach((_, i) => S.read.add(partId(t, i)))
    } else {
      // Until 3, an update after a command's end was keyed by its time live: found again by that time.
      for (const id of readByTime(S.turns, S.read)) S.read.add(id)
    }
    S.kept.readIds = 3
    changed = true
  }
  // A part whose id changed since you read it is found by its fingerprint; and every part read has
  // its fingerprint kept (those read before fingerprints were kept, too).
  for (const [id, p] of prints) {
    if (S.readPrints.has(p) && !S.read.has(id)) {
      S.read.add(id)
      changed = true
    } else if (S.read.has(id) && !S.readPrints.has(p)) {
      S.readPrints.add(p)
      changed = true
    }
  }
  keepRead()
  if (changed) keep()
  foldRead(S.turns)
}

/**
 * From the session file: the updates you had read may fold under a later one on the same messages
 * (Turn.folds); live, an update folds only if you had read it when the later one came (finishTurn).
 */
function foldRead(turns: readonly Turn[]) {
  for (const t of turns) if (mayFold(t)) t.folds = true
}

/** An update that may fold under a later one: you have read it all, and none of it is meant for you (isForYou). */
const mayFold = (t: Turn) => !!t.followUp && !!t.parts?.length && t.parts.every((p, k) => S.read.has(partId(t, k)) && !isForYou(p.text))

/** What you have read, as kept: the newest 3000 ids, and as many fingerprints. */
function keepRead() {
  S.kept.read = [...S.read].slice(-3000)
  S.kept.readPrints = [...S.readPrints].slice(-3000)
}

function markRead(ids: string[]) {
  const fresh = ids.filter(id => !S.read.has(id))
  if (!fresh.length) return
  const prints = partPrints(S.turns)
  for (const id of fresh) {
    S.read.add(id)
    const p = prints.get(id)
    if (p) S.readPrints.add(p)
  }
  keepRead()
  keep()
}

// ---- Inside an agent ------------------------------------------------------------------

/**
 * Asks Claude to continue an agent that Claude Code's exit (a /reload) stopped, or to check on one
 * that has gone quiet: Claude sends it a message.
 */
function continueAgent(id: string) {
  const a = S.agents.get(id)
  if (!a) return
  const name = a.person ?? a.name
  const now = Date.now()
  const isCut = canContinue(a)
  const text = isCut ? continueText(a, name) : isQuiet(a, now) ? nudgeText(a, name, ago(now - pulseOf(a, now).since)) : ''
  if (!text) return
  // Asked already, and Claude hasn't taken that one in yet (or it was just now): not twice.
  const prev = continued.get(id)
  const sent = prev ? S.turns.findLast(t => t.key === prev.key) : undefined
  if (prev && (now - prev.at < CONTINUE_MS || (sent && sent.delivery && !sent.isDone && !sent.deleted))) return toast(`Already asked Claude to continue ${name}.`)
  submit(text, { agent: a.id })
  continued.set(id, { key: S.turns.at(-1)!.key, at: now })
  toast(isCut ? `Asked Claude to continue ${name}.` : `Asked Claude to check on ${name}.`)
}

/** The last continue or check-on asked for each agent: its turn key, and when. */
const continued = new Map<string, { key: string; at: number }>()
const CONTINUE_MS = 15_000

function openAgent(id: string) {
  if (!S.agents.has(id)) return toast('That agent is no longer here.')
  leaveGame()
  if (!S.agentView && !S.requestView && !S.jobView) S.mainScroll = S.chatScroll
  S.requestView = ''
  S.jobView = ''
  S.agentView = id
  S.chatScroll = 0
  S.replyTo = null
  draw()
}

/**
 * Background agents: Claude Code streams none of their steps, but writes them to the agent's own
 * transcript. Read each second while one runs (and once more after it ends), so its view and its
 * row under Agents show what it is doing. So are agents Claude continued (SendMessage), and those
 * rebuilt from the session file. A later message to it there is a task arriving.
 */
function followBackgroundAgents() {
  let moved = false
  for (const a of S.agents.values()) {
    // One that ended is read on while a command it started runs: that command's end is given to it.
    if (a.state !== 'running' && a.fileAt != null && (a.endedAt ?? 0) < Date.now() - 5000 && !runsShells(a)) continue
    if (followAgent(a)) moved = true
  }
  // Their "last step … ago" moves even when nothing else does.
  if (moved || [...S.agents.values()].some(a => a.state === 'running')) draw()
}
setInterval(followBackgroundAgents, 1000).unref()

/** A background command this agent started still runs, as far as the app knows. */
const runsShells = (a: Agent) => S.shells.list.some(x => x.by === a.id && x.state === 'running')

/** The background tasks Claude Code lists as live now (background_tasks_changed). */
let liveTasks: LiveTask[] = []

/**
 * Background work of the agent's own still runs: a task Claude Code lists as live names it as its
 * parent (a command, a Monitor, an agent it started), or a command of its own the app knows runs.
 * An agent that stops its turn so is waiting on that work, not done: Claude Code wakes it when the work reports.
 */
const hasOwnWork = (a: Agent) => (!!a.taskId && liveTasks.some(x => x.parentTaskId === a.taskId)) || runsShells(a)

/** When the Claude Code running now started: an agent's commands from before went with the one before. */
let claudeAt = 0

/**
 * Reads what is new in one agent's transcript, if it is one the app follows; true when there was
 * some. Its background commands too: Claude Code streams their start, but the end of one often
 * reaches only the agent, and so its transcript.
 */
function followAgent(a: Agent): boolean {
  if (!S.sessionId || !a.taskId || !(a.isBackground || a.isPast || a.tasks.length > 1 || runsShells(a))) return false
  // Steps the stream already gave (a foreground agent's first run) are not added twice.
  const isStreamed = !a.isBackground && a.fileAt == null && a.log.length > 0
  const { entries, next } = readAgentFile(cwd, S.sessionId, a.taskId, a.fileAt ?? 0)
  a.fileAt = next
  for (const e of entries) {
    if (e.kind === 'task-end') {
      // One of its background commands ended: Claude Code told the agent, not always the stream.
      const { end } = e
      onShellTask(S.shells, { phase: 'done', taskId: end.taskId, ...(end.toolUseId ? { toolUseId: end.toolUseId } : {}), status: end.status, ...(end.summary ? { text: end.summary } : {}) }, e.at, { for: a.for })
      continue
    }
    if (e.kind !== 'prompt') touch(a, e.at)
    // Its shell calls and their results (a call from before this Claude Code started ran under the one before).
    if (e.kind === 'step' && e.at >= claudeAt) onShellCall(S.shells, e.tool, e.at, { by: a.id, for: a.for })
    if (e.kind === 'result') onShellResult(S.shells, e.id, e.text, e.isError, undefined, e.at)
    if (e.kind === 'step') {
      if (a.log.some(x => 'step' in x && x.step.tool.id === e.tool.id)) continue
      // Waiting on its own background work, it takes a step: that work reported, and it runs again.
      if (a.waiting && e.at > a.waiting.since) resumeAgent(a)
      a.steps++
      a.last = stepLabel({ tool: e.tool }, cwd).text
      a.log.push({ step: { tool: e.tool, at: e.at } })
    } else if (e.kind === 'text') {
      if (isStreamed && a.log.some(x => 'text' in x && x.text === e.text)) continue
      a.log.push({ text: e.text })
    } else if (e.kind === 'prompt') taskArrived(a, e.text)
    else {
      const hit = a.log.find(x => 'step' in x && x.step.tool.id === e.id)
      if (hit && 'step' in hit) {
        hit.step.result = e.text
        hit.step.isError = e.isError
        if (e.images) hit.step.images = e.images
      }
    }
  }
  return entries.length > 0
}

/** An agent that finished and was continued: running again, from now. */
const resumeAgent = (a: Agent) => resumeRun(a, Date.now())

/**
 * The messages of yours a call Claude makes now is for: those open (a turn Claude started by itself
 * stands for the messages it follows up on), else your latest.
 */
function openFor(): string[] {
  // Only messages Claude has taken in: one still on its way (sent mid-turn, not echoed yet) isn't
  // what a tool call now works for.
  const open = S.turns.filter(x => !x.isDone && !x.reaction && !waiting(x))
  return [...new Set((open.length ? open : S.turns.filter(x => !x.reaction).slice(-1)).flatMap(x => x.followUp ?? [x.key]))]
}

/** The agent an event of an agent's own belongs to: by its Agent call, or the SendMessage that continued it. */
const agentOf = (parent: string) => S.agents.get(parent) ?? [...S.agents.values()].find(a => a.tasks.some(t => t.toolId === parent))

/** Back to the main chat from an agent's, a request's, the game's, /setup's, /feedback's or /review's view. */
function closeAgent() {
  if (!S.agentView && !S.requestView && !S.jobView && !S.isGameOpen && !S.setupView && !S.sessionsView && !S.bugView && !S.review) return
  S.closedAt = Date.now()
  leaveGame()
  S.agentView = ''
  S.requestView = ''
  S.jobView = ''
  S.sysConfirm = ''
  S.chatScroll = S.mainScroll
  draw()
}

// ---- The game: Comet, to play while Claude works (Ctrl+G) ----------------------------------

/** The game, made at its first frame (its sky fits the chat), kept while its view is closed. */
let game: Game | null = null

/** Opens the game in the chat's place, as a view: ← back or Esc closes it. */
function openGame() {
  if (!S.agentView && !S.requestView && !S.jobView && !S.setupView && !S.sessionsView && !S.bugView && !S.review) S.mainScroll = S.chatScroll
  S.setupView = null
  S.sessionsView = null
  closeBug()
  closeReview()
  S.agentView = ''
  S.requestView = ''
  S.jobView = ''
  S.isGameOpen = true
  draw()
}

/** The game's view closes (and /setup's and /feedback's, which no other view stays open with): a run being played pauses, to play on when it opens again. */
function leaveGame() {
  if (S.setupView || S.sessionsView || S.bugView || S.review) S.chatScroll = S.mainScroll
  S.setupView = null
  S.sessionsView = null
  closeBug()
  closeReview()
  if (!S.isGameOpen) return
  S.isGameOpen = false
  if (game) pauseFor(game, '')
  keepBest()
}

/** A new best score goes to panel.json. */
function keepBest() {
  if (!game || bestOf(game) <= gameBest) return
  gameBest = bestOf(game)
  savePrefs()
}

/**
 * Claude answered, or waits on you: the game pauses and says so. Its view stays open: closing it
 * would send your next arrow to the box, where ↑ takes back your last message.
 */
function gameHeadsUp(note: string) {
  if (S.isGameOpen && game) pauseFor(game, `${note}: Esc back to the chat`)
}

// ---- Updates (update.ts): a line when clued's code changed on disk or GitHub has a newer one; /update ----

// Its git runs a second after the start, out of the start's way.
const updater = new Updater({ dir: cloneDir(process.env), home: homedir(), env: process.env, changed: () => draw(), delayMs: 1000 })
const UPDATE_POLL_MS = pollMs(process.env)
const UPDATE_SETTLE_MS = settleMs(process.env)
/** What a /reload now would stop: Claude's turn, running agents, background commands. */
const runningNow = (): Running => ({ working: S.isWorking, agents: [...S.agents.values()].filter(a => a.state === 'running').length, shells: S.shells.list.filter(x => x.state === 'running').length })
/** A pending reload waits for that, and for messages held back and agents Claude is about to follow up on. */
const reloadBusy = () => isBusy(runningNow()) || S.held.length > 0 || [...S.agents.values()].some(a => handingBack(a, Date.now(), settledFrom))

/** The update notice, for the right of the mode row (undefined: none). */
function updateNotice(): Line | undefined {
  const n = noticeOf(updater, runningNow(), S.text !== '')
  return n ? noticeSpans(n, { reload: () => quit(75), update: () => openUpdate(''), cancel: cancelReload }) : undefined
}

function cancelReload() {
  updater.pending = null
  toast('Reload cancelled: /reload when you are ready.')
}

/**
 * /update: a card says what would come in from GitHub; ↓ update fast-forwards the clone, then clued
 * reloads at once if nothing runs, else asks: when it all finishes (the mode row says it waits, ✕
 * cancels), or now. A new bin/clued never reloads at once: the card says to quit and start clued
 * again, and offers the reload for the rest. /update cancel: the waiting reload is called off.
 * It follows the newest release; /update main follows every change on main from then on (kept),
 * /update release goes back.
 */
function openUpdate(arg: string) {
  if (arg === 'cancel') return updater.pending ? cancelReload() : toast('No reload is waiting.')
  if (arg && arg !== 'main' && arg !== 'release') return toast('Usage: /update (the newest release), /update main (every change on main, from now on), /update release (back to releases), or /update cancel (calls off a reload waiting for the work to finish)')
  const follow = arg ? (arg as Follow) : undefined
  let view: UpdateView = { phase: 'checking' }
  const card = local.cards.add({ title: 'update', about: 'a newer clued from GitHub', after: S.turns.at(-1)?.key ?? '', body: w => updateLines(view, w, wrap) })
  const set = (v: UpdateView) => {
    view = v
    card.actions = updateText(v).actions.map(a => ({ label: a.label, run: () => void act(a.id) }))
    local.cards.redo(card.id)
  }
  const act = async (id: ActionId) => {
    if (id === 'now') return quit(75)
    if (id === 'cancel') return local.cards.dismiss(card.id), cancelReload()
    if (id === 'wait') {
      updater.pending = {}
      local.cards.dismiss(card.id)
      return toast('clued reloads once nothing runs: the line at the bottom says so, its ✕ cancels.')
    }
    if (view.phase !== 'ready') return
    const { target, track } = view
    set({ phase: 'pulling' })
    const r = await updater.pull(target)
    if (!r.ok) return set(r.blocked ? { phase: 'blocked', reason: r.error, dir: updater.dir } : { phase: 'pullFailed', error: r.error, dir: updater.dir })
    // A new bin/clued takes a quit and a start: a reload at once would go before the card could say so.
    if (r.runtime && !r.launcher && !reloadBusy()) return quit(75)
    set({ phase: 'pulled', count: r.count, runtime: r.runtime, launcher: r.launcher, running: runningWords(runningNow()), pending: false, track: { ...track, switched: false }, target })
  }
  set(view)
  localCtx().shown(card)
  void updater.prepare(runningNow(), follow).then(set, err => set({ phase: 'failed', error: String(err?.message ?? err), dir: updater.dir }))
}

// ---- The game's hint (game-hint.ts): a line at the bottom of the chat while you wait on Claude ----

const HINT_MS = hintDelay(process.env)
/** This wait on Claude (null while it isn't working), and whether the hint is on screen. */
let hintWait: HintWait = null

/** The hint stepped to how things are now: true when it came or went. */
function stepHint(): boolean {
  const was = hintWait?.phase === 'shown'
  hintWait = nextHint(hintWait, {
    now: Date.now(),
    working: S.isWorking,
    asking: S.asks.length > 0 || S.permissions.length > 0,
    viewOpen: !!(S.agentView || S.requestView || S.jobView || S.isGameOpen || S.setupView || S.sessionsView || S.bugView || S.review || S.picker),
    hasText: S.text !== '',
    lastKeyAt: lastInputAt,
    plays: gamePlays,
    off: gameHintsOff,
    delayMs: HINT_MS,
  })
  return was !== (hintWait?.phase === 'shown')
}

/** The hint's ✕ and /game hints off|on. On again counts the runs afresh, so it shows for the next few waits. */
function setGameHints(on: boolean) {
  gameHintsOff = !on
  if (on) gamePlays = 0
  savePrefs()
  draw()
}

/**
 * A key while the game is open goes to the game, never to the box. Esc and Ctrl+G close it; Ctrl+C
 * and Ctrl+D do what they always do (false: the app handles them). The game's own keys don't count
 * as you being at this tab (lastInputAt): playing isn't reading, so notifications still come.
 */
function gameKey(k: string): boolean {
  if (k === '\x03' || k === '\x04') return false
  S.quitArmed = false
  if (k === '\x1b' || k === '\x07') {
    lastInputAt = Date.now()
    closeAgent()
    return true
  }
  // Plain text comes as one string when typed fast: each of its keys.
  for (const one of k.startsWith('\x1b') ? [k] : [...k]) {
    if (!game) break
    // A run starting counts as one played (the hint stops after a few).
    const was = game.state
    if (one === ' ' || (one === '\r' && (game.state === 'over' || game.state === 'ready'))) game = togglePause(game)
    else {
      const d = keyDir(one)
      if (d) steer(game, d)
    }
    if ((was === 'ready' || was === 'over') && game.state === 'playing') {
      gamePlays++
      savePrefs()
    }
  }
  draw()
  return true
}

// ---- /setup: the optional extras, each installed only after a yes ---------------------------

/** What /setup needs of the system (setup.ts), its own each time the view opens. */
let setupIo!: SetupIo

/** The click handler as the app knows it: it set it up as it started (notify.ts); unknown yet, setup.ts asks the registry. */
const notifyHooks: NotifyHooks = {
  status: () => {
    if (!handlerDone) return undefined
    return handlerDone.ok
      ? { id: 'notify', name: EXTRA_NAMES.notify, state: 'ok', text: `A click on a notification opens its tab (${handlerDone.place.win})` }
      : { id: 'notify', name: EXTRA_NAMES.notify, state: 'error', text: `Not set up: ${handlerDone.error}` }
  },
  install: async () => {
    handler = handlerDone = undefined
    const r = await clickHandler()
    if (!r) return { ok: false, text: 'Only in Windows Terminal, with notifications going to Windows.' }
    return r.ok ? { ok: true, text: `The click handler is set up (${r.place.win})${notifyMode === 'off' ? '; notifications are off: /notify on turns them on' : ''}.` } : { ok: false, text: `Could not set up the click handler: ${r.error}` }
  },
}

const setupOpts = () => ({ protocol: inlineImages.protocol, notify: notifyHooks })

/** Opens /setup in the chat's place, as a view: ← back or Esc closes it. */
function openSetup() {
  leaveGame()
  if (!S.agentView && !S.requestView && !S.jobView) S.mainScroll = S.chatScroll
  S.agentView = ''
  S.requestView = ''
  S.jobView = ''
  S.chatScroll = 0
  const v: SetupView = { at: 0, rows: undefined }
  S.setupView = v
  setupIo = systemIo(process.env, IS_WSL)
  void refreshSetup(v)
  draw()
}

/** Each extra's status, again (after an install). */
async function refreshSetup(v: SetupView) {
  const rows = await setupStatuses(setupIo, setupOpts())
  v.rows = rows
  // The first one that can be installed is picked, as you'd want it.
  if (!v.busy && !v.confirm) v.at = Math.max(0, rows.findIndex(r => r.state === 'missing'))
  draw()
}

/** Enter (or a click) on a row: what installing it does, to say yes or no to. */
async function pickExtra(v: SetupView, i: number) {
  v.at = i
  const row = v.rows?.[i]
  if (!row || v.planning || v.confirm) return draw()
  if (v.busy && !v.busy.done) return toast(`${EXTRA_NAMES[v.busy.id]} is still being installed.`)
  if (row.state === 'ok') return toast(`${row.name}: there already.`)
  if (row.state === 'na' || row.state === 'info') return toast(`${row.name}: ${row.text}.`)
  v.planning = row.id
  delete v.busy
  draw()
  const p = await setupPlan(setupIo, row.id, setupOpts())
  delete v.planning
  if ('error' in p) toast(`${row.name}: ${p.error}.`)
  else v.confirm = p
  draw()
}

/** Yes on the confirmation: it installs, its progress in the view, its result in the chat. */
function installExtra(v: SetupView) {
  const p = v.confirm
  if (!p) return
  delete v.confirm
  const busy: NonNullable<SetupView['busy']> = { id: p.id, lines: [] }
  v.busy = busy
  draw()
  logSend('setup', { extra: p.id })
  void p.run(line => {
    busy.lines.push(line)
    draw()
  }).catch((e: Error) => ({ ok: false, text: `Failed: ${e.message}` })).then(r => {
    busy.done = r
    logSend('setup-done', { extra: p.id, ok: r.ok })
    if (p.id === 'diagrams') inlineImages.renders.rescan()
    const lines = [...busy.lines.slice(-6), r.text]
    local.cards.add({ title: 'setup', about: `${EXTRA_NAMES[p.id]}: ${r.ok ? 'installed' : 'failed'}`, after: S.turns.at(-1)?.key ?? '', body: w => lines.flatMap((t, k) => wrap([{ text: t, style: k === lines.length - 1 ? { fg: r.ok ? C.green : C.red } : { fg: C.gray } }], w)) })
    toast(r.ok ? `✓ ${r.text}` : `✗ ${r.text}`)
    if (S.setupView === v) void refreshSetup(v)
  })
}

/** Keys while /setup is open: it takes them all but Ctrl+C and Ctrl+D (false: the app handles those). */
function setupKey(k: string): boolean {
  const v = S.setupView!
  if (k === '' || k === '') return false
  lastInputAt = Date.now()
  S.quitArmed = false
  if (v.confirm) {
    if (k === 'y' || k === 'Y' || k === '\r') installExtra(v)
    else if (k === 'n' || k === 'N' || k === '\x1b') {
      delete v.confirm
      toast('Nothing installed.')
    }
    return draw(), true
  }
  if (k === '\x1b' || k === 'q') return closeAgent(), true
  if (k === '\x1b[A') moveAt(v, -1)
  else if (k === '\x1b[B') moveAt(v, 1)
  else if (/^[1-9]$/.test(k)) void pickExtra(v, Math.min(Number(k), v.rows?.length ?? 1) - 1)
  else if (k === '\r') void pickExtra(v, v.at)
  draw()
  return true
}

// ---- Every session (Ctrl+T, /sessions): this one, the others running, those stopped lately ----

/** The sessions as the run folder says now (refreshSessions), and in the order the view's keys go. */
let sessionItems: SessItem[] = []
let sessionsOrder: SessItem[] = []
/** Each running one's entry, by holder id (its pid, to stop it). */
let sessionEntries = new Map<string, Entry>()
/** The accounts, as the view and the panel head their sessions. */
let sessionHeads: AccountHead[] = []

/** Reads the run folder again: true when what it shows changed. */
function refreshSessions(): boolean {
  const dir = runDir()
  const live = entries(dir).filter(e => pidAlive(e.pid))
  const accounts = listAccounts()
  const items = itemsOf(live, recentEntries(dir), SERVE ?? '', accounts[0]!.name)
  const was = JSON.stringify([sessionItems, sessionHeads])
  sessionItems = items
  sessionEntries = new Map(live.map(e => [e.hid, e]))
  sessionHeads = accounts.map(a => ({ name: a.name, ...(a.email ? { email: a.email } : {}), ...(a.plan ? { plan: a.plan } : {}) }))
  return JSON.stringify([sessionItems, sessionHeads]) !== was
}

/** Opens every session in the chat's place: ← back, Esc or Ctrl+T closes it. */
function openSessions() {
  leaveGame()
  if (!S.agentView && !S.requestView && !S.jobView) S.mainScroll = S.chatScroll
  S.agentView = ''
  S.requestView = ''
  S.jobView = ''
  S.chatScroll = 0
  refreshSessions()
  S.sessionsView = newSessionsView()
  // The order the keys go, and the one picked, before the first frame (its footer names its keys).
  sessionsOrder = sessionsLines(S.sessionsView, sessionItems, sessionHeads, 80, Date.now(), sessionActs).order
  draw()
}

const sessionActs: SessActs = {
  pick: key => {
    const v = S.sessionsView
    if (!v) return
    v.at = Math.max(0, sessionsOrder.findIndex(i => i.key === key))
    draw()
  },
  open: key => openSession(sessionItems.find(i => i.key === key)),
  filter: f => {
    const v = S.sessionsView
    if (!v) return
    v.filter = f
    v.at = 0
    draw()
  },
  search: () => {
    if (!S.sessionsView) return
    S.sessionsView.isSearching = true
    draw()
  },
  back: () => closeAgent(),
}

/** The node and attach.ts a new tab runs `attach <id>` with. */
const attachArgv = (hid: string) => [process.execPath, '--no-warnings', fileURLToPath(new URL('./attach.ts', import.meta.url)), 'attach', hid]

/**
 * A stopped session running again, in the background: a holder of its own in its folder, as its
 * account (main.ts --serve <new id> --resume). Its id, once it listens; undefined if it doesn't in 20 s.
 */
async function startStopped(i: SessItem): Promise<string | undefined> {
  const dir = runDir()
  const hid = newHid()
  try {
    ensureDir(dir)
    const log = openSync(logPath(dir, hid), 'w', 0o600)
    const argv = [process.execPath, '--no-warnings', fileURLToPath(import.meta.url), '--serve', hid, '--resume', i.sessionId!, ...(findAccount(i.account) ? ['--account', i.account] : [])]
    const [cmd, ...args] = holderCommand(argv)
    const child = spawn(cmd!, args, { cwd: i.cwd, env: process.env, detached: true, stdio: ['ignore', log, log] })
    child.on('error', () => {})
    child.unref()
    closeSync(log)
  } catch {
    return undefined
  }
  const until = Date.now() + 20_000
  while (Date.now() < until) {
    const e = readEntry(dir, hid)
    if (e && (await isLive(e))) return hid
    await new Promise(r => setTimeout(r, 100))
  }
  return undefined
}

/**
 * Enter on a session: this window goes to it (this session keeps running in the background). One
 * stopped starts again first. This one: back to the chat.
 */
async function openSession(i: SessItem | undefined) {
  if (!i) return
  if (i.where === 'this') return closeAgent()
  const t = term
  if (!SERVE || !t || t.isLocal) return toast(`This window runs clued itself, not a background session: t opens ${folderName(i.cwd)} in a new tab${i.hid ? `, or clued attach ${i.hid.slice(0, 4)} in a shell` : ''}.`)
  let hid = i.hid
  if (!hid) {
    toast(`Opening “${clip(i.title || folderName(i.cwd), 40)}” again…`)
    hid = await startStopped(i)
    if (!hid) return toast('It didn\'t start: clued --resume in its folder opens it.')
  }
  switchWindow(hid)
}

/** This window to holder `to`: it leaves this session running, and the window attaches there (app/attach.ts). */
function switchWindow(to: string) {
  const t = term
  if (!t || t.isLocal || quitting) return
  S.sessionsView = null
  lookedAway()
  leave(() => {
    t.end({ reason: 'switch', to })
    if (term === t) term = null
    saveEntry(true)
  })
}

/** t on a session: it opens in a new tab of this terminal (one stopped starts again first). */
async function sessionTab(i: SessItem | undefined) {
  if (!i) return
  if (i.where === 'this') return toast('This is the session in this window.')
  let hid = i.hid
  if (!hid) {
    toast(`Opening “${clip(i.title || folderName(i.cwd), 40)}” again…`)
    hid = await startStopped(i)
    if (!hid) return toast('It didn\'t start: clued --resume in its folder opens it.')
  }
  const env = term?.env ?? process.env
  const c = newTabCommand(env, attachArgv(hid), i.cwd, process.env.WSL_DISTRO_NAME ?? '')
  const manual = `clued attach ${hid}`
  if (!c) return copyText(manual, `No new tab here: ${manual} (copied) in a new tab opens it.`)
  const child = spawn(c.cmd, c.args, { cwd: i.cwd, env: { ...process.env, ...(env.TMUX ? { TMUX: env.TMUX } : {}), ...(c.cmd === 'wt.exe' ? { WSL_INTEROP: freshInterop(env.WSL_INTEROP) ?? process.env.WSL_INTEROP ?? '' } : {}) }, stdio: 'ignore', detached: true })
  child.on('error', () => copyText(manual, `The new tab didn't open: ${manual} (copied) in one opens it.`))
  child.on('exit', code => code && copyText(manual, `The new tab didn't open: ${manual} (copied) in one opens it.`))
  child.unref()
  toast(`Opening ${folderName(i.cwd)} in a new tab…`)
}

/** x on a session: it stops (asked first while Claude works or waits on you). */
function sessionStop(i: SessItem | undefined, sure = false) {
  const v = S.sessionsView
  if (!i || !v) return
  if (i.state === 'stopped') return toast('It isn\'t running.')
  if (i.where === 'this') return toast('This is the session in this window: /exit stops it.')
  if (!sure && (i.state === 'working' || i.state === 'waiting')) {
    v.stopping = i.key
    return draw()
  }
  delete v.stopping
  const e = sessionEntries.get(i.key)
  if (e) {
    try {
      process.kill(e.pid, 'SIGTERM')
    } catch {}
  }
  toast(`Stopped “${clip(i.title || folderName(i.cwd), 40)}”.${i.sessionId ? ' Enter on it opens it again.' : ''}`)
  setTimeout(() => refreshSessions() && draw(), 1500).unref()
}

// The other sessions, read again every 2 s: the panel and this view follow them.
refreshSessions()
setInterval(() => {
  if (refreshSessions()) draw()
}, 2000).unref()

/** Where the list starts in its view (its first line shown), kept as the keys move. */
let sessionsTop = 0

/**
 * Every session's lines, top down (blank lines under them to fill the view), scrolled so the picked
 * one shows whole.
 */
function sessionsBody(v: SessionsView, width: number, rows: number): Line[] {
  const { lines, keys, order } = sessionsLines(v, sessionItems, sessionHeads, width, Date.now(), sessionActs)
  sessionsOrder = order
  const picked = order[v.at]?.key
  const first = keys.indexOf(picked)
  const last = keys.lastIndexOf(picked)
  if (first >= 0) {
    if (last >= sessionsTop + rows) sessionsTop = last - rows + 1
    // The group's head with the first of its sessions.
    if (first < sessionsTop) sessionsTop = Math.max(0, first - (v.at === 0 ? first : 2))
  }
  sessionsTop = Math.max(0, Math.min(sessionsTop, lines.length - rows))
  const out = lines.slice(sessionsTop, sessionsTop + rows)
  while (out.length < rows) out.push([])
  S.chatScroll = 0
  return out
}

/** Keys while every session shows: it takes them all but Ctrl+C and Ctrl+D (false: the app handles those). */
function sessionsKey(k: string): boolean {
  const v = S.sessionsView!
  if (k === '\x03' || k === '\x04') return false
  lastInputAt = Date.now()
  S.quitArmed = false
  const picked = sessionsOrder[v.at]
  if (v.stopping) {
    const i = sessionItems.find(x => x.key === v.stopping)
    if (k === 'y' || k === 'Y') sessionStop(i, true)
    else delete v.stopping
    return draw(), true
  }
  if (v.isSearching) {
    if (k === '\r' || k === '\x1b[B' || k === '\x1b[A') v.isSearching = false
    else if (k === '\x1b') {
      v.isSearching = false
      v.query = ''
    } else if (k === '\x7f' || k === '\b') v.query = v.query.slice(0, -1)
    else if (k === '\x15') v.query = ''
    else if (!/[\x00-\x1f\x7f]/.test(k)) v.query = (v.query + k).slice(0, 60)
    v.at = 0
    return draw(), true
  }
  if (k === '\x1b' || k === 'q' || k === '\x14') return closeAgent(), true
  if (k === '\x1b[A' || k === 'k') v.at = Math.max(0, v.at - 1)
  else if (k === '\x1b[B' || k === 'j') v.at = Math.min(Math.max(0, sessionsOrder.length - 1), v.at + 1)
  else if (k === '\r') void openSession(picked)
  else if (k === 't') void sessionTab(picked)
  else if (k === 'w') sessionActs.filter(v.filter === 'waiting' ? 'all' : 'waiting')
  else if (k === 'a') sessionActs.filter('all')
  else if (k === '\t') sessionActs.filter(SESS_FILTERS[(SESS_FILTERS.indexOf(v.filter) + 1) % SESS_FILTERS.length]!)
  else if (k === 'x') sessionStop(picked)
  else if (k === '/') v.isSearching = true
  draw()
  return true
}

// ---- /review: a GitHub pull request, reviewed in the chat's place (review.ts) ----------------

/** The files marked viewed, per PR and head commit. */
const REVIEWS = `${homedir()}/.clued/reviews.json`
const gh = ghRunner()
/** The review last closed: /review of the same PR opens it again where you were, and refreshes it. */
let reviewKept: ReviewView | null = null
const reviewIo = { gh, viewedPath: REVIEWS, draw: () => draw(), onBranch: (pr: ReviewPr, at: string) => onPrBranch(gitRunner, at, prRef(pr)) }
const postIo = { gh, draw: () => draw(), toast: (text: string) => toast(text) }
const reviewActs: ReviewActs = {
  open: url => void runCmd(urlOpener(url, process.platform, IS_WSL)),
  draw: () => draw(),
  goFile: i => {
    if (S.review) {
      reviewGoFile(S.review, i)
      delete S.review.picker
    }
    draw()
  },
  goOverview: () => {
    if (S.review) reviewGoOverview(S.review)
    draw()
  },
  goThread: key => {
    if (S.review) reviewGoUnit(S.review, key)
    draw()
  },
  toggleViewed: i => {
    const err = S.review ? reviewToggle(S.review, i, REVIEWS) : ''
    if (err) toast(err)
    draw()
  },
  close: () => closeAgent(),
  ask: what => void askInline(what),
  note: on => addNote(on),
  editNote: id => editNote(id),
  removeNote: id => removeNote(id),
  sendNotes: () => void openSend(),
  guideOrder: () => guideOrder(),
  qa: m => qaState(m),
  input: () => ({ text: S.text, cursor: S.cursor, ...(S.sel?.area === 'input' ? { sel: [Math.min(S.sel.a, S.sel.b), Math.max(S.sel.a, S.sel.b)] as [number, number] } : {}) }),
  reply: id => replyInline(id),
  inChat: (id, n) => inlineToChat(id, n),
  again: (id, n) => void askInlineAgain(id, n),
  draft: key => draftReply(key),
  write: key => writeReply(key),
  post: key => {
    if (S.review) void openConfirm(S.review, 'post', key, postIo)
  },
  resolve: key => {
    if (S.review) void openConfirm(S.review, 'resolve', key, postIo)
  },
  discard: key => {
    if (!S.review) return
    discardDraft(S.review, key)
    toast('Draft discarded: nothing was posted.')
    draw()
  },
  toast: text => toast(text),
}

// ---- The PRs you are reviewing: the chat panel's Reviews (reviewing.ts) ------------------------

const REVIEWING = `${homedir()}/.clued/reviewing.json`
let reviewing: Reviewing[] = loadReviewing(REVIEWING)
/** This folder's git remotes (`git remote -v`), once known: which repositories are "here". */
let remotes: string | undefined
void gitRunner(['remote', '-v'], cwd).then(r => {
  remotes = r ?? ''
  if (reviewing.length) draw()
})
/** The review last noted in the list, as it was then (see noteShown), and the views just opened. */
let reviewNoted = ''
const justOpened = new WeakSet<ReviewView>()
/** Where the review was opened by number or as the branch's PR: that folder is the PR's repository. */
const openedFrom = new WeakMap<ReviewView, string>()

/** The review open now, in the list: added when it opens, brought up to date as what it shows changes (its comments all seen). */
function noteShown(v: ReviewView) {
  const pr = v.pr
  if (!pr?.url) return
  const sig = `${pr.url}|${pr.title}|${pr.state}|${pr.isDraft}|${checksOf(pr.checks)}|${v.talk?.comments.length ?? '-'}`
  const opened = justOpened.has(v)
  if (!opened && sig === reviewNoted) return
  justOpened.delete(v)
  reviewNoted = sig
  const folder = openedFrom.get(v)
  const list = noteReview(REVIEWING, pr, v.talk?.comments.length, Date.now(), { opened, ...(folder ? { folder } : {}) })
  if (list) reviewing = list
}

/** ✓ done on a PR in the panel: off the list, here only (nothing goes to GitHub). One Claude opened stays off it in this session. */
function reviewDone(url: string) {
  const x = prsNow().list.find(y => y.url === url)
  reviewing = markDone(REVIEWING, url)
  if (claudePrsNow().some(c => c.url === url)) {
    S.kept.prs = { ...S.kept.prs, [url]: { ...S.kept.prs?.[url], done: true } }
    keep()
  }
  S.panelGrow = ''
  if (x) toast(`Done with ${rowName(x)}: off your list (nothing changed on GitHub).`)
  draw()
}

let isRefreshing = false
let refreshTried = 0
/** While the chat's panel lists them: the open PRs' status looked up again when it is old, a minute apart at most; the list read again (another window may have changed it). */
function refreshReviewing() {
  const now = Date.now()
  if (isRefreshing || now - refreshTried < 60_000) return
  refreshTried = now
  reviewing = loadReviewing(REVIEWING)
  if (!reviewing.some(x => x.state === 'OPEN' && now - x.checkedAt >= STALE_MS)) return
  isRefreshing = true
  const here = (S.sessionId && lastCwd(cwd, S.sessionId)) || cwd
  void refreshPrStatus(gh, REVIEWING, here, now, { ...(reviewKept?.pr ? { skip: reviewKept.pr.url } : {}), changed: () => ((reviewing = loadReviewing(REVIEWING)), draw()) }).finally(() => (isRefreshing = false))
}

// ---- What Claude made in this session: the panel's Artifacts tab (artifacts.ts), and its PRs ----

const artIo = docIo()
let artMemo: { sig: string; all: Artifacts; prs: ClaudePr[] } | undefined
/** Everything Claude made in this session, and the PRs it opened: worked out again only when the chat changed. */
function madeNow() {
  const last = S.turns.at(-1)
  const sig = `${S.sessionId}|${S.turns.length}|${last?.key}|${last?.steps.length}|${last?.steps.at(-1)?.result != null}|${last?.parts?.length}|${last?.answer?.length}|${last?.isDone}|${S.kept.board.topics.map(t => t.title).join('\0')}`
  if (artMemo?.sig !== sig) artMemo = { sig, all: artifactsOf(S.turns, { cwd, topicTitle: id => S.kept.board.topics.find(t => t.id === id)?.title, io: artIo }), prs: claudePrs(S.turns) }
  return artMemo
}
const claudePrsNow = () => madeNow().prs
/** The panel's PRs: yours from /review and Claude's (claude-prs.ts). */
const prsNow = () => prList(reviewing, claudePrsNow(), S.kept.prs)

/** How long "removed · undo" stays in a removed row's place. */
const UNDO_MS = 6000
const artJust = () => (S.artRemoved && Date.now() - S.artRemoved.at < UNDO_MS ? S.artRemoved.id : undefined)
/** The sub-tab shown (Artifacts, Images, Links, Files): the one chosen while it has something, else the first that has. */
const artSub = (): ArtSub | undefined => subNow(shownArtifacts(madeNow().all, S.kept.artifacts), S.kept.artifacts?.sub)
/** The open sub-tab's rows in order: what ↑↓ move through. */
function artRows(): Artifact[] {
  const sub = artSub()
  return sub ? shownArtifacts(madeNow().all, S.kept.artifacts).items[sub] : []
}

/** The sub-tabs with something new since you last had them open (their •); the one open now is seen. */
function subsFresh(): Set<ArtSub> {
  const open = panelTab() === 'artifacts' ? (artSub() ?? '') : ''
  const r = freshOf(ART_SUBS, subSigs(madeNow().all), S.kept.artifacts?.seen ?? {}, open)
  if (r.changed) {
    S.kept.artifacts = { ...S.kept.artifacts, seen: r.seen }
    keep()
  }
  return r.fresh
}

/**
 * The Artifacts tab opened (it takes the keys, on its first row; on the first sub-tab with something
 * new, else the one you chose), or its keys given back.
 */
function artTab(on: boolean) {
  S.artFocus = on
  S.listAt.artifacts = 0
  if (on) {
    const fresh = freshOf(ART_SUBS, subSigs(madeNow().all), S.kept.artifacts?.seen ?? {}, '').fresh
    const sub = subNow(shownArtifacts(madeNow().all, S.kept.artifacts), S.kept.artifacts?.sub, fresh)
    if (sub && sub !== S.kept.artifacts?.sub) {
      S.kept.artifacts = { ...S.kept.artifacts, sub }
      keep()
    }
    if (!artRows().some(a => a.id === S.artPick)) S.artPick = artRows()[0]?.id ?? ''
  }
  draw()
}

/** A sub-tab chosen (a click, or ←/→): its rows, from the top, with the keys on its first; kept with the session. */
function setArtSub(sub: ArtSub) {
  S.kept.artifacts = { ...S.kept.artifacts, sub }
  keep()
  S.listAt.artifacts = 0
  S.panelGrow = ''
  S.artPick = artRows()[0]?.id ?? ''
  S.artFocus = true
  draw()
}

/** The row that had the keys when this click's press took them back (see mouse): a click on its mark closes it. */
let artHadKeys = ''

/** A click on a row's mark or time: that row, with the keys (shown whole, with its actions); on the row open already, closes it. */
function artPick(id: string) {
  S.panelGrow = ''
  // A row of the tab clicked: Esc closes that row now, not the tab.
  S.tabFocus = false
  if ((S.artFocus || artHadKeys === id) && S.artPick === id) S.artFocus = false
  else {
    S.artPick = id
    S.artFocus = true
  }
  draw()
}

/** The tab open above the tab row ('' for none): kept with the session. */
const panelTab = (): TabId | '' => {
  const t = S.kept.panel?.tab
  return t && (TAB_IDS as readonly string[]).includes(t) ? (t as TabId) : ''
}

/** Opens a tab of the tab row above it (another one closes), or folds it (''); Artifacts gets the keys, as a click on it always gave them. */
function openTab(id: TabId | '') {
  const { tab: _, ...rest } = S.kept.panel ?? {}
  S.kept.panel = { ...rest, ...(id ? { tab: id } : {}) }
  keep()
  S.tabFocus = !!id
  S.panelGrow = ''
  if (id === 'artifacts') return artTab(true)
  S.artFocus = false
  if (!id) S.closedAt = Date.now()
  draw()
}

/** Alt+1…5: the tab at that place in the row, open; again, folded. */
function tabKey(n: number) {
  const id = S.panelTabs[n - 1]
  if (!id) return toast(S.panelTabs.length ? `The tab row has ${S.panelTabs.length} tab${S.panelTabs.length > 1 ? 's' : ''}: Alt+1${S.panelTabs.length > 1 ? `…${S.panelTabs.length}` : ''}.` : 'Nothing in the tab row yet.')
  openTab(panelTab() === id ? '' : id)
}

/** ✕ on something a tab put in Waiting on you: off that list in this session (it stays in its tab). */
function dropPromoted(keys: string[]) {
  const dropped = [...(S.kept.panel?.dropped ?? []), ...keys].slice(-300)
  S.kept.panel = { ...S.kept.panel, dropped }
  keep()
  draw()
}

/** What the tabs have that needs you now (panel.ts promotions): a click goes where the tab's row would. */
function promotedNow(prs: Reviewing[]): Promoted[] {
  return promotions(prs, sessionItems, new Set(S.kept.panel?.dropped ?? []), c => folderName(c)).map(x => ({
    key: x.key,
    mark: x.mark,
    fg: x.fg,
    text: x.text,
    open: x.url ? () => openReview(x.url!) : () => void openSession(sessionItems.find(i => i.key === x.session)),
  }))
}

/** Each tab's content in a word (a new artifact, a job that ran, a PR or session that changed changes it), for its •. */
function tabSigs(prs: Reviewing[]): Partial<Record<TabId, string>> {
  const made = madeNow().all
  return {
    artifacts: [...made.visuals, ...made.links, ...made.docs].map(a => a.id).sort().join('|'),
    prs: prs.map(x => `${x.url}:${x.state}:${x.checks}:${x.comments}`).sort().join('|'),
    scheduled: S.jobs.list.map(j => `${j.toolId}:${j.state}:${j.runs.length}`).join('|'),
    sessions: sessionItems.filter(i => i.where !== 'this' && i.state !== 'stopped').map(i => `${i.key}:${i.state}`).sort().join('|'),
  }
}

/** The tabs whose • shows: new since you last had them open (that is kept with the session). */
function tabsFresh(prs: Reviewing[]): Set<TabId> {
  const r = freshTabs(tabSigs(prs), (S.kept.panel?.seen ?? {}) as Partial<Record<TabId, string>>, panelTab(), ['prs', 'sessions'])
  if (r.changed) {
    S.kept.panel = { ...S.kept.panel, seen: r.seen as Record<string, string> }
    keep()
  }
  return r.fresh
}

/** A click on a panel row's mark (a ★ Saved message, an agent): shows it whole, with its details; again, or Esc, closes it. */
function togglePanelRow(key: string) {
  S.panelGrow = S.panelGrow === key ? '' : key
  S.artFocus = false
  S.tabFocus = false
  draw()
}

/** Opens what Claude made: an image or a document in the system's app for it, a page in the browser, a diagram's drawing. */
function openArtifact(a: Artifact) {
  if (a.code != null) {
    const r = inlineImages.renders.diagram(a.code)
    if (r.state === 'ready') return openImage(r.png, 'the diagram')
    toast(r.state === 'drawing' ? 'The diagram is still being drawn: here it is in the chat.' : r.state === 'missing' ? "The diagram isn't drawn here (/setup installs the diagram tool): here it is in the chat." : `Couldn't draw the diagram: ${r.error}`)
    return artInChat(a)
  }
  if (a.path) return openImage(a.path, a.kind === 'doc' ? basename(a.path) : a.kind === 'shot' ? 'the screenshot' : `the ${a.kind}`)
  if (a.url) {
    void runCmd(urlOpener(a.url, process.platform, IS_WSL))
    toast(`Opening ${a.kind === 'page' ? 'the page' : 'the link'}…`)
  }
}

/** ↩: the chat at the reply it is in. */
function artInChat(a: Artifact) {
  if (a.part) return openPart(a.part)
  const t = S.turns.findLast(x => x.key === a.turn)
  if (t) openMessage(t)
}

/** ✕ remove: off the tab only, kept with the session; the file, the page and the reply stay. */
function removeArt(a: Artifact) {
  const rows = artRows()
  const i = rows.findIndex(x => x.id === a.id)
  S.kept.artifacts = removeArtifact(S.kept.artifacts, a.id)
  keep()
  S.artRemoved = { id: a.id, at: Date.now(), note: staysNote(a) }
  if (S.artPick === a.id) S.artPick = (rows[i + 1] ?? rows[i - 1])?.id ?? ''
  S.panelGrow = ''
  setTimeout(() => draw(), UNDO_MS + 50)
  if (!S.artFocus) toast(`Removed from this list only: ${staysNote(a)}.`)
  draw()
}

/** u (or undo in its row): the one removed last comes back. */
function undoArt() {
  const id = S.kept.artifacts?.removed?.at(-1)
  if (!id) return toast('Nothing removed to bring back.')
  S.kept.artifacts = undoRemove(S.kept.artifacts)
  // Back in its own sub-tab, shown.
  const a = Object.values(bySub(madeNow().all)).flat().find(x => x.id === id)
  if (a) S.kept.artifacts = { ...S.kept.artifacts, sub: subOf(a) }
  keep()
  S.artRemoved = null
  S.artPick = id
  draw()
}

/** "N removed · show": every one removed from this sub-tab comes back. */
function restoreArts(sub: ArtSub) {
  S.kept.artifacts = restoreAll(S.kept.artifacts, new Set(bySub(madeNow().all)[sub].map(a => a.id)))
  keep()
  S.artRemoved = null
  draw()
}

/** Keys while the Artifacts tab has them: ↑↓ move, ←→ switch sub-tabs, Enter opens, j goes to it in the chat, x or Delete removes, u undoes, Esc (or any other key, which then types) goes back to typing. */
function artifactKey(k: string): boolean {
  const rows = artRows()
  const at = rows.findIndex(a => a.id === S.artPick)
  const cur = rows[at]
  switch (k) {
    case '\x1b[A':
    case '\x1b[B':
      if (rows.length) S.artPick = rows[Math.max(0, Math.min(rows.length - 1, at < 0 ? 0 : at + (k === '\x1b[A' ? -1 : 1)))]!.id
      S.panelGrow = ''
      break
    case '\x1b[D':
    case '\x1b[C': {
      // The sub-tab beside the open one (none past the ends).
      const subs = subsWith(shownArtifacts(madeNow().all, S.kept.artifacts))
      const next = subs[subs.indexOf(artSub()!) + (k === '\x1b[D' ? -1 : 1)]
      if (next) setArtSub(next)
      break
    }
    case '\r':
      if (cur) openArtifact(cur)
      break
    case 'j':
      if (cur) artInChat(cur)
      break
    case 'x':
    case '\x1b[3~':
      if (cur) removeArt(cur)
      break
    case 'u':
      undoArt()
      break
    case '\x1b':
      S.artFocus = false
      // Opened from the tab row: Esc folds the tab too.
      if (S.tabFocus && panelTab() === 'artifacts') openTab('')
      break
    default:
      S.artFocus = false
      S.tabFocus = false
      draw()
      return false
  }
  draw()
  return true
}

/** The box's hint while the tab has the keys: them, or (just after a removal) that it was only from the list. */
function artHint(width: number): Hint {
  if (artJust() && S.artRemoved) return { lead: [{ text: 'Removed from this list only', keep: 9 }, { text: `: ${S.artRemoved.note}`, keep: 3 }, { text: ' · u undo', keep: 8 }], tips: [] }
  // ←→ only with more than one sub-tab to switch to; it goes first when the line is short.
  const isSubs = subsWith(shownArtifacts(madeNow().all, S.kept.artifacts)).length > 1
  const keys: [string, number][] = [['  ↑↓ move', 6], ...(isSubs ? [[' · ←→ tabs', 3] as [string, number]] : []), [' · Enter open', 7], [' · j in chat', 5], [' · x remove', 4]]
  // Narrow, Esc's words go short before any key goes.
  const esc = cells(`Artifacts${keys.map(k => k[0]).join('')} · Esc back to typing`) <= width ? ' · Esc back to typing' : ' · Esc back'
  return { lead: [{ text: 'Artifacts', keep: 9 }, ...keys.map(([text, keep]) => ({ text, keep })), { text: esc, keep: 8 }], tips: [] }
}

/** The hint drawn: "Artifacts" in the tab's colour, its keys bold, their words gray, the dots faint. */
function artHintSpans(text: string): Line {
  const out: Line = []
  const lead = text.match(/^Artifacts/)?.[0]
  if (lead) out.push({ text: lead, style: { fg: C.blue, bold: true } })
  for (const piece of text.slice(lead?.length ?? 0).split(/( · )/)) {
    if (piece === ' · ') out.push({ text: piece, style: { fg: C.faint } })
    else {
      const m = piece.match(/^(\s*)(↑↓|←→|Enter|Esc|[jxu])(?= )(.*)$/)
      if (m) out.push({ text: m[1]! }, { text: m[2]!, style: { bold: true } }, { text: m[3]!, style: { fg: C.gray } })
      else out.push({ text: piece, style: { fg: C.gray } })
    }
  }
  return out
}

let prRefreshing = false
let prTried = 0
/** The status of the PRs Claude opened (not in your review list, which looks its own up): when old, a minute apart at most. */
function refreshClaudePrs() {
  const now = Date.now()
  if (prRefreshing || now - prTried < 60_000) return
  const todo = claudePrsNow().filter(c => {
    const k = S.kept.prs?.[c.url]
    return !k?.done && (k?.state ?? 'OPEN') === 'OPEN' && !reviewing.some(r => r.url === c.url) && now - (k?.checkedAt ?? 0) >= STALE_MS
  }).slice(0, 4)
  if (!todo.length) return
  prTried = now
  prRefreshing = true
  void (async () => {
    for (const c of todo) {
      const r = await gh(['pr', 'view', c.url, '--json', STATUS_FIELDS], cwd)
      const got = r.ok ? parseStatus(r.stdout) : undefined
      const was = S.kept.prs?.[c.url]
      const next = { ...was, ...(got ?? {}), checkedAt: Date.now() }
      // Its comments count as new from the first look on (those before it were there when Claude opened it).
      if (got?.comments != null && was?.seen == null) next.seen = got.comments
      if (got && !got.failed) delete next.failed
      S.kept.prs = { ...S.kept.prs, [c.url]: next }
    }
    keep()
    draw()
  })().finally(() => (prRefreshing = false))
}

/** What Claude has seen of a PR in this session (kept with it): each part sent, once. */
const seenOf = (url: string): string[] => S.kept.reviewSeen?.[url] ?? []
function seenAdd(url: string, labels: string[]): string[] {
  const all = { ...S.kept.reviewSeen }
  all[url] = addSeen([...(all[url] ?? [])], labels)
  S.kept.reviewSeen = all
  return all[url]
}
/**
 * A tool call in answer to a message sent from the review (or one of its agents' calls then): what it
 * looked at of the PR beyond what the app sent (gh, git history, the PR's page) counts in "Claude has
 * seen" too, so the tally never says less than Claude saw.
 */
function seenByTool(keys: string[], tool: { name: string; input: Record<string, unknown> }) {
  const urls = new Set<string>()
  for (const k of keys) {
    const turn = S.turns.findLast(x => x.key === k)
    const mark = turn ? markFor(S.kept.reviewAsks, turn.key, turn.at) : undefined
    if (mark) urls.add(mark.url)
  }
  for (const url of urls) {
    const looks = prLooks(tool.name, tool.input, url)
    if (!looks.length) continue
    seenAdd(url, looks)
    keep()
    if (S.review?.pr?.url === url) S.review.version++
  }
}

// ---- Asking under a part of the PR, answered there (review-inline.ts) ------------------------------

/** The questions asked in reviews, per PR, kept in ~/.clued/review-asks.json. */
const REVIEW_ASKS = `${homedir()}/.clued/review-asks.json`
/** Each PR's conversations as loaded (the view shows the same list): read from the file once. */
const convMem = new Map<string, Conv[]>()
const convsOf = (key: string): Conv[] => {
  let list = convMem.get(key)
  if (!list) convMem.set(key, (list = loadConvs(REVIEW_ASKS, key)))
  return list
}
/** Each PR's notes not sent yet, as loaded (the view shows the same list). */
const notesMem = new Map<string, ReviewNote[]>()
const notesOf = (key: string): ReviewNote[] => {
  let list = notesMem.get(key)
  if (!list) notesMem.set(key, (list = loadNotes(REVIEW_ASKS, key)))
  return list
}
/** Each PR's guide (its chapters), as loaded; undefined: never asked. */
const guideMem = new Map<string, Guide | undefined>()
const guideOf = (key: string): Guide | undefined => {
  if (!guideMem.has(key)) guideMem.set(key, loadGuide(REVIEW_ASKS, key))
  return guideMem.get(key)
}
/** Keeps a PR's conversations, notes and guide; once a moment, however many changes came in it. */
const toSave = new Set<string>()
function saveConvsSoon(key: string) {
  if (!toSave.size) setImmediate(() => {
    for (const k of toSave) if (!saveConvs(REVIEW_ASKS, k, convsOf(k), Date.now(), notesOf(k), guideOf(k))) toast('Couldn\'t save the review\'s questions and notes in ~/.clued.')
    toSave.clear()
  })
  toSave.add(key)
}
/** The review's conversations, once its PR is known: shown again each time it opens, after a restart too. */
function attachConvs(v: ReviewView) {
  if (!v.pr || v.persist) return
  const key = prKey(v.pr)
  v.convs = convsOf(key)
  v.notes = notesOf(key)
  const g = guideOf(key)
  if (g) v.guide = g
  v.persist = () => saveConvsSoon(key)
  v.version++
}
/** A conversation and its PR's key, by its id (the review may be closed, or another PR's open). */
function convById(id: string): { c: Conv; key: string } | undefined {
  for (const [key, list] of convMem) {
    const c = list.find(x => x.id === id)
    if (c) return { c, key }
  }
  return undefined
}

/**
 * An ask from the review (? explain, ✎ fix it, ? explain failure, ? review this PR, ? on lines): a small
 * input right under that part, its words ready and selected (typing replaces them, → keeps them).
 * Nothing goes until Enter; Esc drops it. Asked there before: a follow-up in that conversation.
 */
async function askInline(what: AskWhat) {
  const v = S.review
  if (!v) return
  if (v.typing) return toast('Finish the question first: Enter sends it, Esc drops it.')
  if (v.writing) return toast('Finish your reply first: Enter keeps it, Esc drops it.')
  if (what.kind === 'failure') toast('Getting the log and the test lines it names…')
  const a = await buildAsk(v, what, gh, gitRunner)
  if (S.review !== v || v.typing || v.writing) return
  if ('error' in a) {
    // ✎ fix it off its branch: said in the thread too, with what to do.
    if (what.kind === 'fix' && v.onBranch === false) {
      v.notice = { key: what.key, text: a.error }
      v.version++
    }
    toast(a.error)
    return draw()
  }
  if (what.kind === 'failure') S.toast = ''
  attachConvs(v)
  const there = a.guide ? undefined : v.convs.find(c => c.msgs.length && c.title === a.title && sameWhere(c.where, a.where ?? { kind: 'review' }) && !placeOf(v, c)?.outdated)
  if (there) return replyInline(there.id, a.prompt)
  const c = newConv(v, a, randomUUID().slice(0, 8), Date.now())
  v.convs.push(c)
  startTyping(v, { id: c.id, ask: a }, a.prompt)
}

/** ↩ reply (r) on a conversation: the input under it, to follow up (`text`: its words to start with, selected). */
function replyInline(id: string, text = '') {
  const v = S.review
  if (!v || !v.convs.some(c => c.id === id)) return
  if (v.typing && v.typing.id !== id) return toast('Finish the question first: Enter sends it, Esc drops it.')
  if (v.writing) return toast('Finish your reply first: Enter keeps it, Esc drops it.')
  v.folds.set(`q:${id}`, false)
  startTyping(v, { id }, text)
}

/** The input open under conversation `typing.id`: the box's own words kept aside till it closes. */
function startTyping(v: ReviewView, typing: NonNullable<ReviewView['typing']>, text: string) {
  if (!v.typing) S.reviewSaved = { text: S.text, cursor: S.cursor }
  v.typing = typing
  // Its unit: a note's, the send box's, or the conversation's.
  const unit = typing.note ? noteKey(typing) : typing.send ? SEND_KEY : `q:${typing.id}`
  v.sel = unit
  S.text = text
  S.cursor = text.length
  S.sel = text ? { area: 'input', a: 0, b: text.length } : null
  delete v.restoreTo
  showEnd(v, unit)
  v.version++
  draw()
}

/** The input closes: the box as it was; a conversation with no question yet goes. */
function endTyping(v: ReviewView) {
  const ty = v.typing
  if (!ty) return
  delete v.typing
  S.text = S.reviewSaved?.text ?? ''
  S.cursor = S.reviewSaved?.cursor ?? 0
  S.reviewSaved = null
  S.sel = null
  const at = v.convs.findIndex(c => c.id === ty.id && !c.msgs.length)
  if (at >= 0) {
    v.convs.splice(at, 1)
    if (v.sel === `q:${ty.id}`) delete v.sel
  }
  const n = v.notes.findIndex(x => x.id === ty.id && !x.text.trim())
  if (n >= 0) {
    v.notes.splice(n, 1)
    if (v.sel === noteKey(ty)) delete v.sel
  }
  if (v.sel === SEND_KEY) delete v.sel
  v.version++
}

// ---- ≡ guide me: the files in chapters (review-guide.ts) ------------------------------------------

/** G (or ⇅ usual order / ≡ chapter order): the files by chapter, or in their usual order; kept. */
function guideOrder() {
  const v = S.review
  const g = v?.guide
  if (!v?.pr || !g?.chapters) return
  v.guide = { ...g, on: !g.on }
  guideMem.set(prKey(v.pr), v.guide)
  v.version++
  v.restoreTo = { path: null, offset: 0 }
  saveConvsSoon(prKey(v.pr))
  toast(v.guide.on ? 'The files are in chapter order: G goes back to their usual order.' : 'The files are in their usual order: G shows them by chapter again.')
  draw()
}

/**
 * A turn ended: if it answers a ≡ guide me ask (or a follow-up on one), the chapters in Claude's tag
 * become the PR's guide, the files shown by them; an answer with none to read says so, the files left
 * in their order. `raw`: the answer with its tags.
 */
function guideAnswered(ended: Turn[], raw: string) {
  const keys = new Set(ended.map(t => t.key))
  for (const [key, list] of convMem) {
    const c = list.findLast(x => x.title === GUIDE_TITLE && x.msgs.some(m => m.key && keys.has(m.key)))
    if (!c) continue
    const chapters = chaptersIn(raw)
    const v = S.review?.pr && prKey(S.review.pr) === key ? S.review : undefined
    const paths = v?.files?.map(f => f.path)
    const ok = !!chapters && (!paths || !!groupFiles(chapters, paths))
    const g: Guide = ok ? { at: Date.now(), chapters: chapters!, on: true } : { ...(guideOf(key) ?? {}), at: Date.now(), failed: chapters ? 'none of the chapters Claude gave name a file of this PR' : 'Claude\'s answer had no chapters to read' }
    guideMem.set(key, g)
    saveConvsSoon(key)
    if (v) {
      v.guide = g
      v.version++
      toast(ok ? `Sorted into ${groupFiles(chapters!, paths ?? chapters!.flatMap(x => x.files))!.filter(x => !x.isOther).length} chapters: the files are in that order now (G: their usual order).` : g.chapters ? 'No new chapters came back: the ones from before stay.' : 'No chapters came back: the files stay in their usual order.')
    }
  }
}

// ---- Notes: kept here, sent to Claude together (review-notes.ts) ----------------------------------

const busyTyping = (v: ReviewView) => (v.typing ? (v.typing.note ? 'Finish the note first: Enter keeps it, Esc drops it.' : v.typing.send ? 'Send the notes first (Enter), or Esc.' : 'Finish the question first: Enter sends it, Esc drops it.') : v.writing ? 'Finish your reply first: Enter keeps it, Esc drops it.' : '')

/** a (or ◆ note): a note on the lines picked, a thread or a comment; its input under it. Nothing is sent. */
function addNote(on: NoteOn) {
  const v = S.review
  if (!v) return
  const busy = busyTyping(v)
  if (busy) return toast(busy)
  attachConvs(v)
  const n = newNote(v, on, randomUUID().slice(0, 8), Date.now())
  if ('error' in n) return toast(n.error)
  const parts = noteParts(v, n)
  v.notes.push(n)
  startTyping(v, { id: n.id, note: { label: n.label, parts: 'error' in parts ? [] : parts, isEdit: false } }, '')
}

/** e (or ✎ edit): the note's words in its input again. */
function editNote(id: string) {
  const v = S.review
  const n = v?.notes.find(x => x.id === id)
  if (!v || !n) return
  const busy = busyTyping(v)
  if (busy) return toast(busy)
  const parts = noteParts(v, n)
  startTyping(v, { id, note: { label: n.label, parts: 'error' in parts ? [] : parts, isEdit: true } }, n.text)
}

/** x (or ✕ remove): the note goes; it was never sent. */
function removeNote(id: string) {
  const v = S.review
  const at = v?.notes.findIndex(x => x.id === id) ?? -1
  if (!v?.pr || at < 0) return
  if (v.typing?.id === id) endTyping(v)
  v.notes.splice(at, 1)
  if (v.sel === `note:${id}`) delete v.sel
  v.version++
  saveConvsSoon(prKey(v.pr))
  const k = pendingNotes(v).length
  toast(`Note removed: it was never sent.${k ? ` ${notesCount(k)} left.` : ''}`)
  draw()
}

/** Enter in a note's input: its words kept (nothing sent); none: a new note goes, an edited one stays as it was. */
function saveNote() {
  const v = S.review
  const ty = v?.typing
  if (!v?.pr || !ty?.note) return
  const n = v.notes.find(x => x.id === ty.id)
  const text = S.text.trim()
  if (n && text) n.text = text
  endTyping(v)
  if (!n || !text) return toast(ty.note.isEdit ? 'Nothing written: the note stays as it was.' : 'Nothing written: no note kept.')
  if (n.where.kind === 'lines') delete v.pick
  v.sel = noteKey(n)
  showEnd(v, noteKey(n))
  saveConvsSoon(prKey(v.pr))
  const k = pendingNotes(v).length
  toast(`Note kept here, not sent: ${notesCount(k)} · S sends ${k === 1 ? 'it' : 'them'} to Claude together.`)
}

/** S (or send ▸): the send box at the overview's top, every note and exactly what goes with them; Enter sends. */
async function openSend() {
  const v = S.review
  if (!v) return
  const busy = busyTyping(v)
  if (busy) return toast(busy)
  attachConvs(v)
  const send = await buildSend(v, gitRunner)
  if (S.review !== v || v.typing || v.writing) return
  if ('error' in send) return toast(send.error), draw()
  S.toast = ''
  startTyping(v, { id: SEND_KEY, send }, 'Act on these notes')
  v.restoreTo = { unit: SEND_KEY, row: 1 }
}

/**
 * Enter in the send box: ONE message to Claude, each note with only its parts (each part once), and the
 * request to act on them or answer them. Each note becomes a conversation under its part, its words the
 * question; Claude's part for it (T5.2) lands there as it is written.
 */
function sendNotes() {
  const v = S.review
  const send = v?.typing?.send
  if (!v?.pr || !send) return
  const notes = pendingNotes(v)
  const words = S.text.trim()
  endTyping(v)
  if (!notes.length) return toast('No notes to send.')
  const key = prKey(v.pr)
  const now = Date.now()
  notes.forEach((n, i) => {
    v.convs.push({ id: n.id, where: n.where, ...(n.sha ? { sha: n.sha } : {}), title: NOTE_TITLE, label: n.label, ...(n.lines ? { lines: n.lines } : {}), at: now, msgs: [{ q: n.text, at: now, sub: i + 1 }] })
  })
  v.notes = v.notes.filter(n => !notes.includes(n))
  notesMem.set(key, v.notes)
  v.sel = convKey(notes[0]!)
  v.version++
  saveConvsSoon(key)
  const review: Sent = {
    pr: prRef(v.pr),
    title: NOTE_TITLE.replace('note', notesCount(notes.length)),
    parts: send.parts,
    ...(send.fix ? { fix: true } : {}),
    ...(send.checkout ? { checkout: send.checkout } : {}),
    where: notes[0]!.where,
    ...(v.pr.headSha ? { sha: v.pr.headSha } : {}),
    notes: { pr: key, items: notes.map((n, i) => ({ id: n.id, text: n.text, on: send.on[i] ?? [] })) },
  }
  toast(`Sent ${notesCount(notes.length)} to Claude in one message: the answers come in under each.`)
  queueSend(notesMessage(words, notes), { replyTo: null, about: '', job: '', agent: '', images: [], review })
}

/**
 * Enter in the input: the question goes to the session's Claude as a message from the review (held
 * and queued as any message is), with the part's 📎 attachments the first time and nothing more of the
 * PR after; its answer comes in under it. The review stays where it is.
 */
function sendInline() {
  const v = S.review
  const ty = v?.typing
  if (!v || !ty || !v.pr) return
  const text = S.text.trim()
  if (!text) return toast('Nothing to send: write a question, or Esc.')
  const c = v.convs.find(x => x.id === ty.id)
  if (!c) return endTyping(v)
  const n = c.msgs.length
  const prev = c.msgs.at(-1)
  c.msgs.push({ q: text, at: Date.now() })
  endTyping(v)
  if (c.where.kind === 'lines') delete v.pick
  v.sel = convKey(c)
  showEnd(v, convKey(c))
  v.follow = convKey(c)
  const key = prKey(v.pr)
  const first = !n && ty.ask
  const review: Sent = {
    pr: prRef(v.pr),
    title: c.title,
    parts: first ? ty.ask!.parts : [],
    ...(first && ty.ask!.fix ? { fix: true } : {}),
    ...(first && ty.ask!.checkout ? { checkout: ty.ask!.checkout } : {}),
    ...(first && ty.ask!.guide ? { guide: true } : {}),
    where: c.where,
    ...(c.sha ? { sha: c.sha } : {}),
    inline: { pr: key, id: c.id, n },
    ...(prev ? { followUp: followUpOf(c, prev) } : {}),
  }
  saveConvsSoon(key)
  queueSend(text, { replyTo: null, about: '', job: '', agent: '', images: [], review })
}

/** A question from the review taken in as a message: which one it is, to find its answer. */
function inlineSent(i: NonNullable<Sent['inline']>, turn: Turn) {
  const m = convsOf(i.pr).find(c => c.id === i.id)?.msgs[i.n]
  if (!m) return
  m.key = turn.key
  m.sentAt = turn.at
  if (turn.topicId) m.topic = turn.topicId
  if (S.sessionId) m.session = S.sessionId
  delete m.a
  delete m.aAt
  saveConvsSoon(i.pr)
}

/** A question's message in this session's chat, if it is there. */
function qaTurn(m: Qa): Turn | undefined {
  if (!m.key || (m.session && S.sessionId && m.session !== S.sessionId)) return undefined
  const t = (m.topic ? S.turns.find(x => x.topicId === m.topic && x.key === m.key && !x.reaction) : undefined) ?? S.turns.find(x => x.key === m.key && !x.reaction && Math.abs(x.at - (m.sentAt ?? m.at)) < 10 * 60_000)
  if (t && !m.session && S.sessionId) m.session = S.sessionId
  return t
}

/** Asked again (↻): shown as being answered while Claude's turn for it runs. */
const askedAgainInline = new WeakSet<Qa>()

/**
 * Where a question asked in the review stands: held (sending), waiting for Claude's turn (in queue),
 * being answered (its words so far), answered (every reply part that names it, kept with it once its
 * turn ends), or lost (no reply came, or it never went: ↻ ask again).
 */
function qaState(m: Qa): QaState {
  const h = S.held.find(x => {
    const r = x.from.review
    const i = r?.inline
    if (r?.notes) return r.notes.items.some(n => convMem.get(r.notes!.pr)?.find(c => c.id === n.id)?.msgs[0] === m)
    return !!i && convMem.get(i.pr)?.find(c => c.id === i.id)?.msgs[i.n] === m
  })
  if (h) return { kind: waitsForClaude(h) ? 'queue' : 'sending', text: '' }
  const turn = qaTurn(m)
  if (!turn) return m.a != null ? { kind: 'answered', text: m.a } : { kind: 'lost', text: '' }
  const at = S.turns.indexOf(turn)
  const later = S.turns.slice(at)
  const topic = turn.topicId
  // A note sent with others: only the parts marked for it (T5.2); the rest answer the message as a whole.
  const sub = m.sub != null && topic ? `${topic}.${m.sub}` : ''
  const mineOf = (p: { to: string[]; subs?: string[] }) => (sub ? !!p.subs?.includes(sub) : !!topic && p.to.includes(topic))
  const said = topic ? later.flatMap(t => (t.parts ?? []).filter(mineOf).map(p => p.text)) : []
  const ref = S.box.messages.find(x => x.turn === turn)
  const text = said.join('\n\n') || (sub ? '' : ref?.replyText || '')
  if (ref?.queued) return { kind: 'queue', text: '' }
  if (turn.delivery === 'sending' && !turn.isDone && !S.isWorking) return { kind: 'sending', text: '' }
  const running = S.isWorking ? later.find(t => !t.isDone && !t.reaction) : undefined
  if (running && (running === turn || ref?.active || askedAgainInline.has(m))) {
    // Its words as Claude writes them: the parts that name it (unmarked words, in its own turn).
    const writing = shownSoFar([running.pending, running.live].filter(Boolean).join('\n\n'))
    const live = stripTag(writing).trim() ? splitAnswer(writing, running.topicId ? [running.topicId] : []) : []
    const mine = live.filter(mineOf).map(p => p.text)
    return { kind: 'streaming', text: [text, ...mine].filter(Boolean).join('\n\n') }
  }
  // Answered as one, in no part for this note: in the chat (said under the note).
  if (sub && !text && topic && later.some(t => t.parts?.some(p => p.to.includes(topic)))) {
    if (m.a == null) {
      m.a = ''
      m.aAt = Date.now()
      const i = [...convMem].find(([, list]) => list.some(c => c.msgs.includes(m)))
      if (i) saveConvsSoon(i[0])
    }
    return { kind: 'answered', text: '' }
  }
  if (text) {
    askedAgainInline.delete(m)
    // Kept with the question, once the turn is over: there after a restart, in another session too.
    if (m.a !== text && !running) {
      m.a = text
      m.aAt = Date.now()
      const i = [...convMem].find(([, list]) => list.some(c => c.msgs.includes(m)))
      if (i) saveConvsSoon(i[0])
    }
    return { kind: 'answered', text }
  }
  if (m.a != null && (m.a || m.sub != null)) return { kind: 'answered', text: m.a }
  return { kind: 'lost', text: '' }
}

/** ↗ in chat: the chat, at the question's message; ← back to the review (or Esc) returns. */
function inlineToChat(id: string, n: number) {
  const v = S.review
  const m = convById(id)?.c.msgs[n]
  if (!v?.pr || !m) return
  const turn = qaTurn(m)
  if (!turn) return toast(m.a ? 'It was asked in another session: its answer is kept here.' : 'That question isn\'t in this session\'s chat.')
  const back = { arg: v.ref.arg, pr: prRef(v.pr), title: v.pr.title }
  jumpTo(turn)
  S.reviewBack = back
  draw()
}

/**
 * ↻ ask again, where no reply came: asked as the chat's ↻ does (its reply then names the question),
 * or, with its message not in this session, sent again (the first question with its parts again).
 */
async function askInlineAgain(id: string, n: number) {
  const v = S.review
  const found = convById(id)
  const m = found?.c.msgs[n]
  if (!v?.pr || !found || !m) return
  const turn = qaTurn(m)
  if (turn) {
    askedAgainInline.add(m)
    askAgain(turn)
    return
  }
  const c = found.c
  // A note sent with others, its message not in this session: sent again on its own, with its part.
  if (!n && c.title === NOTE_TITLE) {
    const note: ReviewNote = { id: c.id, where: c.where, ...(c.sha ? { sha: c.sha } : {}), label: c.label, ...(c.lines ? { lines: c.lines } : {}), text: m.q, at: c.at }
    const parts = noteParts(v, note)
    if ('error' in parts) return toast(parts.error)
    const checkout = await checkoutOf(gitRunner, v.cwd, prRef(v.pr), v.pr.headSha)
    m.at = Date.now()
    for (const k of ['key', 'topic', 'sentAt', 'session', 'a', 'aAt'] as const) delete m[k]
    m.sub = 1
    saveConvsSoon(found.key)
    v.version++
    const review: Sent = { pr: prRef(v.pr), title: NOTE_TITLE.replace('note', notesCount(1)), parts, ...(v.onBranch === true ? { fix: true } : {}), checkout, where: c.where, ...(c.sha ? { sha: c.sha } : {}), notes: { pr: found.key, items: [{ id: c.id, text: m.q, on: parts.map(p => p.label) }] } }
    return queueSend(notesMessage('Act on this note', [note]), { replyTo: null, about: '', job: '', agent: '', images: [], review })
  }
  let parts: ReviewAsk['parts'] = []
  let checkout: ReviewAsk['checkout']
  if (!n) {
    if (c.where.kind === 'lines') {
      const p = placeOf(v, c)
      if (p?.outdated) return toast(`Those lines aren't in the diff now: pick them again, then ?.`)
      const f = reviewFiles(v).find(x => x.path === (c.where as { path: string }).path)?.patch
      const a = f ? findLine(f, c.where.a) : -1
      const b = f ? findLine(f, c.where.b) : -1
      if (a < 0 || b < 0) return toast('Those lines aren\'t in the diff now: pick them again, then ?.')
      v.pick = { path: c.where.path, a, b }
    }
    const what: AskWhat = c.where.kind === 'review' ? { kind: 'review' } : c.where.kind === 'failure' ? { kind: 'failure', url: c.where.url } : c.where.kind === 'lines' ? { kind: 'lines' } : { kind: c.title.startsWith('✎') ? 'fix' : 'explain', key: c.where.key }
    const a = await buildAsk(v, what, gh, gitRunner)
    if (c.where.kind === 'lines') delete v.pick
    if ('error' in a) return toast(a.error)
    parts = a.parts
    checkout = a.checkout
  }
  m.at = Date.now()
  for (const k of ['key', 'topic', 'sentAt', 'session', 'a', 'aAt'] as const) delete m[k]
  const prev = n ? c.msgs[n - 1] : undefined
  saveConvsSoon(found.key)
  v.version++
  queueSend(m.q, { replyTo: null, about: '', job: '', agent: '', images: [], review: { pr: prRef(v.pr), title: c.title, parts, ...(checkout ? { checkout } : {}), where: c.where, ...(c.sha ? { sha: c.sha } : {}), inline: { pr: found.key, id, n }, ...(prev ? { followUp: followUpOf(c, prev) } : {}) } })
}

/** What a follow-up says it follows up on: the question, or the note (by its own id, T5.2), and its part. */
function followUpOf(c: Conv, prev: Qa): NonNullable<Sent['followUp']> {
  const topic = prev.topic ? (prev.sub != null ? `${prev.topic}.${prev.sub}` : prev.topic) : undefined
  return { q: prev.q, label: c.label, ...(topic ? { topic } : {}), ...(c.title === NOTE_TITLE ? { isNote: true } : {}), ...(c.title === GUIDE_TITLE ? { isGuide: true } : {}) }
}

/** ← back to the review (or Esc with the box empty): it opens where it was, folds and selection kept. */
function backToReview(overview = false) {
  const b = S.reviewBack
  if (!b) return draw()
  openReview(b.arg, { back: true })
  if (overview && S.review) reviewGoOverview(S.review)
  draw()
}

/**
 * Claude drafts a reply to a thread, aside (a side question: the main chat stays as it is), or a new
 * comment on the PR (NEW_COMMENT: it is sent the whole diff, the description and the conversation).
 * It waits there, not posted; what Claude was sent shows under it, and counts in "Claude has seen".
 */
function draftReply(key: string) {
  const v = S.review
  const isNew = key === NEW_COMMENT
  const th = isNew ? undefined : v?.talk?.threads.find(x => `t:${x.id}` === key)
  if (!v?.pr || (!th && !isNew)) return toast('That thread is gone: r loads the PR again.')
  if (isNew && (!v.files || !v.talk)) return toast(v.files ? 'The comments are still loading.' : 'The changes are still loading.')
  if (v.drafts.get(key)?.state === 'drafting') return toast('Claude is drafting it already.')
  if (v.drafts.get(key)?.state === 'posting') return toast('It is being posted.')
  // Your own words are never written over.
  const mine = v.drafts.get(key)
  if (mine?.by === 'you' && mine.text.trim()) return toast('You have a draft here: x discards it first, then Claude can draft one.')
  if (v.writing) return toast('Finish your reply first: Enter keeps it, Esc drops it.')
  const parts = th ? threadParts(th, reviewFiles(v).find(f => f.path === th.path)?.patch, v.pr.author) : [...wholeParts(v.pr, reviewFiles(v)), conversationPart(v.talk!.comments, v.pr.author)]
  const ref = prRef(v.pr)
  seenAdd(ref.url, parts.map(p => p.label))
  keep()
  const m = passArgs.lastIndexOf('--model')
  const aside = btw.ask(draftQuestion(ref, parts, v.login, isNew), { sessionId: S.sessionId, model: m >= 0 ? passArgs[m + 1] ?? '' : S.model, cwd, after: '' }, { note: isNew ? DRAFT_COMMENT_NOTE : DRAFT_NOTE, hidden: true })
  v.drafts.set(key, { by: 'claude', text: '', state: 'drafting', aside, sent: parts.map(p => ({ label: p.label, ...(p.detail ? { detail: p.detail } : {}) })) })
  if (v.confirm?.key === key) delete v.confirm
  v.sel = key
  showEnd(v, key)
  v.version++
  draw()
}

/** You write a reply to a thread or comment (or edit its draft) in the input box, shown in the review. */
function writeReply(key: string) {
  const v = S.review
  if (!v) return
  const d = v.drafts.get(key)
  if (d && (d.state === 'drafting' || d.state === 'posting')) return toast(d.state === 'drafting' ? 'Claude is still drafting it.' : 'It is being posted.')
  // A reply in the conversation names who it answers (you see it, and can take it out).
  const n = key.startsWith('c:') ? v.talk?.comments.find((x, i) => `c:${x.url || i}` === key) : undefined
  const start = d ? draftText(d) : n && !n.isBot ? `@${n.login} ` : ''
  if (!v.writing) S.reviewSaved = { text: S.text, cursor: S.cursor }
  v.writing = { key }
  v.sel = key
  showEnd(v, key)
  delete v.confirm
  S.text = start
  S.cursor = start.length
  v.version++
  draw()
}

/** The box back to what it had before you wrote the reply. */
function endWriting(v: ReviewView) {
  delete v.writing
  S.text = S.reviewSaved?.text ?? ''
  S.cursor = S.reviewSaved?.cursor ?? 0
  S.reviewSaved = null
  v.version++
}

/** The review behind the chat after an ask (its panel shows in the chat), when the chat itself is in view. */
const reviewBehind = (): ReviewView | null => (S.reviewBack && !S.review && !S.agentView && !S.requestView && !S.jobView && !S.isGameOpen && !S.setupView && !S.sessionsView && !S.bugView ? reviewKept : null)

/** The review's panel in the chat: each click goes back to the review first. */
const backActs: ReviewActs = {
  ...reviewActs,
  goFile: i => (backToReview(), reviewActs.goFile(i)),
  goOverview: () => backToReview(true),
  goThread: key => (backToReview(), reviewActs.goThread(key)),
  toggleViewed: () => backToReview(),
}

/** The chat's banner after an ask: ← back to the review, the PR's chip (a click opens it on GitHub), overview. */
function reviewBackBanner(b: { pr: PrRef; title: string }, w: number): Line {
  const back: Span = { text: '← back to the review', style: { fg: C.cyan, bold: true }, action: () => backToReview() }
  const over: Span[] = [{ text: '  ' }, { text: 'overview', style: { fg: C.gray }, action: () => backToReview(true) }]
  const chip = (title: string): Span => ({ text: ` PR #${b.pr.number}${title ? ` · ${title}` : ''} `, style: { bg: C.green, fg: 16, bold: true }, action: () => void runCmd(urlOpener(b.pr.url, process.platform, IS_WSL)) })
  const full: Line = [back, { text: '  ' }, chip(b.title), ...over]
  if (lineCells(full) <= w) return full
  const room = w - cells('← back to the review') - 2 - cells(` PR #${b.pr.number} · `) - 1 - lineCells(over)
  return clipLine([back, { text: '  ' }, chip(room >= 8 ? clip(b.title, room) : ''), ...(room >= 0 ? over : [])], w)
}

/** Whom a reply being written answers, for the box's label: the thread's first commenter, or the comment's author. */
function replyTarget(v: ReviewView, key: string): string {
  if (key === NEW_COMMENT) return 'PR'
  const n = key.startsWith('t:') ? v.talk?.threads.find(x => `t:${x.id}` === key)?.notes[0] : v.talk?.comments.find((x, i) => `c:${x.url || i}` === key)
  return n ? (key.startsWith('t:') ? `${n.login}'s thread` : n.login) : 'the thread'
}

/**
 * Opens /review in the chat's place, at once: the PR loads in the background (gh), the view says so
 * meanwhile. Alone, the PR of the branch the session works on; else the number or the link given.
 */
function openReview(arg: string, opts: { back?: boolean; goal?: ReviewView['goal'] } = {}) {
  const ref = parseRef(arg)
  if ('error' in ref) return toast(ref.error)
  // In the review again: the chat's way back to it goes.
  S.reviewBack = null
  leaveGame()
  if (!S.agentView && !S.requestView && !S.jobView) S.mainScroll = S.chatScroll
  S.agentView = ''
  S.requestView = ''
  S.jobView = ''
  S.chatScroll = 0
  const here = (S.sessionId && lastCwd(cwd, S.sessionId)) || cwd
  const k = reviewKept
  const same = !!k && k.cwd === here && (k.ref.arg === ref.arg || (!!ref.number && k.pr?.number === ref.number && (!ref.url || k.pr?.url === ref.url)))
  reviewKept = null
  const v = same ? k! : newReview(ref, here)
  S.review = v
  justOpened.add(v)
  if (!ref.url) openedFrom.set(v, here)
  // From a message: to the part it asked about, once loaded (review.ts, reachGoal).
  if (opts.goal) {
    v.goal = opts.goal
    delete v.picker
  }
  // A kept one still loading goes on; else it loads (again). Back from an ask, it stays as it was.
  if (!same || (!v.isLoading && !v.isRefreshing && !opts.back)) void loadReview(v, reviewIo)
  draw()
}

// ---- The /review hint (review-hint.ts): a line under a message that names a PR ------------------

const prFinder = new PrFinder(gh)

/** A message naming a PR: gh looks it up in the background and, if it finds it, the line under the message says /review shows it here. */
function reviewHint(turn: Turn, text: string) {
  const folder = (S.sessionId && lastCwd(cwd, S.sessionId)) || cwd
  void prFinder.hint(text, folder, reposOf(remotes, reviewing, folder), isPrKnown).then(h => {
    // Gone meanwhile (another session, /clear), or another message got there first.
    if (!h || !S.turns.includes(turn) || isPrKnown(h.url)) return
    S.kept.reviewHints = { ...S.kept.reviewHints, [turn.key]: { at: turn.at, ...h } }
    keep()
    draw()
  })
}

/** A PR this session knows already: a hint said so, it was asked about from /review, or the review shows it. */
function isPrKnown(url: string): boolean {
  const k = S.kept
  return Object.values(k.reviewHints ?? {}).some(h => sameUrl(h.url, url)) || Object.keys(k.reviewSeen ?? {}).some(u => sameUrl(u, url)) || Object.values(k.reviewAsks ?? {}).some(l => l.some(m => sameUrl(m.url, url))) || [S.review, reviewKept].some(v => !!v?.pr && sameUrl(v.pr.url, url))
}

/** The hint Enter opens with nothing typed: on the message Alt+↑/↓ picked, else on your latest message, until it is used. */
function liveHint(): ReviewHint | undefined {
  if (S.agentView || S.requestView || S.jobView || S.permissions.length || S.replyTo || S.images.length) return undefined
  const t = S.picked ? S.turns.findLast(x => x.key === S.picked) : S.turns.findLast(x => !x.reaction && !x.followUp && !x.deletes)
  const h = t && hintFor(S.kept.reviewHints, t.key, t.at)
  return h && !h.used ? h : undefined
}

/** The hint Enter would open now: nothing typed and nothing else taking Enter (a search, Claude's question, a picker). Its line ends in "· enter". */
function enterHint(): ReviewHint | undefined {
  if (S.text.trim() || S.search || S.asks.length || S.picker || S.modelPicker || S.artFocus || S.review) return undefined
  return liveHint()
}

/** Enter or a click on the hint: /review of that PR; Enter no longer opens it after. */
function openHint(h: ReviewHint) {
  h.used = true
  keep()
  openReview(h.arg)
}

/** A click on a message sent from the review (its 📎 line, its tag): the review again, at the part it asked about. */
function openAsk(m: AskMark) {
  openReview(m.url, { goal: { where: m.where ?? { kind: 'review' }, ...(m.sha ? { sha: m.sha } : {}) } })
}

/** The review closes: kept, to go back to with /review. */
function closeReview() {
  if (!S.review) return
  delete S.review.picker
  if (S.review.writing) endWriting(S.review)
  if (S.review.typing) endTyping(S.review)
  delete S.review.confirm
  S.reviewPicking = false
  reviewKept = S.review
  S.review = null
}

/** Keys while the review is open: it takes them all but those the app keeps (see reviewKey in review.ts). */
function reviewKey(k: string): boolean {
  const v = S.review!
  const io = {
    ...reviewActs,
    toast,
    refresh: () => void loadReview(v, reviewIo),
    viewedPath: REVIEWS,
    saveWriting: () => {
      const key = v.writing?.key
      const text = S.text.trim()
      endWriting(v)
      if (!key) return
      // Nothing written: a draft there stays as it was.
      if (!text) return toast(v.drafts.has(key) ? 'Nothing written: the draft stays as it was.' : 'Nothing written: no draft kept.')
      v.drafts.set(key, { by: 'you', text, state: 'ready' })
      showEnd(v, key)
      toast('Kept as a draft: p posts it (after a y), e edits it.')
    },
    cancelWriting: () => endWriting(v),
    answer: (yes: boolean) => void answerConfirm(v, yes, postIo),
    sendTyping: () => (v.typing?.note ? saveNote() : v.typing?.send ? sendNotes() : sendInline()),
    cancelTyping: () => endTyping(v),
  }
  if (!reviewKeyOf(v, k, io, { permission: S.permissions.length > 0, ask: S.asks.length > 0 })) return false
  lastInputAt = Date.now()
  S.quitArmed = false
  return true
}

// ---- /feedback: a bug or an idea, opened on GitHub for you to submit (feedback.ts) ----------

/** A report closed with Esc, kept to go on with at the next /feedback. */
let bugDraft: BugView | null = null
/** The input box as it was before /feedback took it over: it comes back when the view closes. */
let bugStash: { text: string; cursor: number; images: typeof S.images; replyTo: typeof S.replyTo } | null = null
let bugPats: Patterns | undefined
/** Flagged wherever they show: your git email and your home folder. */
let bugLiterals: string[] = [homedir()]
const bugFlags = (text: string) => findPrivate(text, (bugPats ??= loadPatterns()), bugLiterals)

/** The images pasted in this chat, to attach (each message's, oldest first). */
function chatImages(): BugView['chat'] {
  const seen = new Set<string>()
  const out: BugView['chat'] = []
  for (const t of S.turns)
    (S.kept.images?.[t.key] ?? []).forEach((path, i) => {
      if (seen.has(path) || !existsSync(path)) return
      seen.add(path)
      out.push({ path, about: `image ${i + 1} of “${preview(t.text.replace(/\[image \d+\]\s*/g, ''), 40)}”` })
    })
  return out
}

/** The diagnostics: what the app knows, the rest asked of the system; /setup's statuses if they come within 5 s. */
async function bugDiagnostics() {
  const io = { env: process.env, platform: process.platform, release: release(), isWsl: IS_WSL, exec: execRan, read: (p: string) => { try { return readFileSync(p, 'utf8') } catch { return undefined } } }
  const late = new Promise<undefined>(r => setTimeout(r, 5000))
  const [commit, os, claude, setup] = await Promise.all([commitOf(io), osName(io), local.facts.version || claudeVersion(io), Promise.race([setupStatuses(systemIo(process.env, IS_WSL), setupOpts()).catch(() => undefined), late])])
  return diagnostics({ version: cluedVersion(), commit, os, isWsl: IS_WSL, env: process.env, images: inlineImages.protocol, node: process.version, claude, model: S.model, cols: width(), rows: height(), ...(setup ? { setup: setupSaid(setup) } : {}) }, { home: homedir(), user: userInfo().username }, (bugPats ??= loadPatterns()))
}

/** Opens /feedback in the chat's place: its fields are edited in the input box; ← back or Esc closes it, the draft kept. */
function openBug(arg: string) {
  leaveGame()
  if (!S.agentView && !S.requestView && !S.jobView) S.mainScroll = S.chatScroll
  S.agentView = ''
  S.requestView = ''
  S.jobView = ''
  S.chatScroll = 0
  const v = !arg && bugDraft ? bugDraft : newBugView(arg)
  bugDraft = null
  v.chat = chatImages()
  v.chatAt = Math.min(v.chatAt, Math.max(0, v.chat.length - 1))
  bugStash = { text: S.text, cursor: S.cursor, images: S.images, replyTo: S.replyTo }
  S.images = []
  S.replyTo = null
  S.text = v.field === 'diagnostics' ? '' : v.text[v.field]
  S.cursor = S.text.length
  S.bugView = v
  if (!v.diag) void bugDiagnostics().then(d => ((v.diag = d), draw()))
  void gitEmail({ exec: execRan }).then(e => (bugLiterals = [homedir(), ...(e ? [e] : [])]))
  draw()
}

/** /feedback's view closes: what was typed stays in the draft (unless it was sent), and the input box is as it was. */
function closeBug(keep = true) {
  const v = S.bugView
  if (!v) return
  bugFocus(v, S, v.field)
  bugDraft = keep ? v : null
  S.bugView = null
  const b = bugStash
  bugStash = null
  S.text = b?.text ?? ''
  S.cursor = b?.cursor ?? 0
  S.images = b?.images ?? []
  S.replyTo = b?.replyTo ?? null
}

/** y on the preview: GitHub's new-issue page opens, filled in (nothing is posted from here); the images in a folder to drag from. */
async function sendBug() {
  const v = S.bugView!
  const why = blocker(v, S, bugFlags)
  if (why) return toast(why)
  const r = reportOf(v, S)
  const images = v.images.slice()
  closeAgent()
  bugDraft = null
  toast('Opening GitHub…')
  logSend('feedback', { images: images.length })
  const o = await openIssue(r, images, {
    platform: process.platform,
    isWsl: IS_WSL,
    env: process.env,
    home: homedir(),
    run: runCmd,
    has: c => !!onPath([c], process.env.PATH ?? ''),
    winPath: p => spawnSync('wslpath', ['-w', p], { encoding: 'utf8', timeout: 5000 }).stdout?.trim() || undefined,
    now: () => new Date(),
  })
  const reopen = () => void runCmd({ cmd: o.opener, args: [o.url] })
  const say: { t: string; fg: number }[] = [
    o.opened
      ? { t: 'GitHub\'s new-issue page is open in your browser, filled in. Check it there, and press Submit to post it: nothing was posted from here. The issue will be public.', fg: C.gray }
      : { t: `Couldn't open a browser (${o.opener} isn't there): click the link to open it, or copy it.`, fg: C.yellow },
  ]
  if (o.cut) say.push({ t: 'The description was cut to fit in the link: paste the rest in on GitHub.', fg: C.yellow })
  if (o.folder) {
    say.push({ t: `Your ${images.length === 1 ? 'image is' : `${images.length} images are`} in ${o.folder.replace(homedir(), '~')}${o.revealed ? ', opened for you' : ''}. ${DRAG_NOTE}${o.clipboard ? ' The first one is on your clipboard too.' : ''}`, fg: C.cyan })
    say.push({ t: IMAGES_WARN, fg: C.yellow })
  }
  local.cards.add({
    title: 'feedback',
    about: o.opened ? 'opened on GitHub, for you to submit' : 'the link to open it on GitHub',
    after: S.turns.at(-1)?.key ?? '',
    body: w => [
      ...say.flatMap(x => wrap([{ text: x.t, style: { fg: x.fg } }], w)),
      [{ text: clip(o.url, w), style: { fg: C.blue, underline: true }, action: reopen }],
    ],
    actions: [{ label: 'open again', run: reopen }, { label: 'copy link', run: () => copyText(o.url, 'Copied the link.') }],
  })
  toast(o.opened ? 'Opened on GitHub: check it, then Submit there.' : 'Couldn\'t open a browser: the link is in the chat.')
}

/** Keys while /feedback is open: typing goes to the input box (the field being edited); false gives the key to the app. */
function bugKeyMain(k: string): boolean {
  const v = S.bugView!
  const a = bugKey(v, k, S)
  if (a === 'pass') return false
  lastInputAt = Date.now()
  S.quitArmed = false
  if (a === 'close') return closeAgent(), true
  if (a === 'preview') {
    setBugStep(v, S, 'preview')
    S.chatScroll = 0
  } else if (a === 'edit') setBugStep(v, S, 'edit')
  else if (a === 'open') void sendBug()
  else if (a === 'up' || a === 'down') {
    if (v.field === 'diagnostics' || !moveRow(a === 'up' ? -1 : 1)) stepField(v, S, a === 'up' ? -1 : 1)
  } else if (a === 'toggle-diag') v.attach = !v.attach
  else if (a === 'toggle-chat') toast(toggleChat(v))
  else if (a === 'drop-last') v.images.pop()
  else if (a === 'add-path') {
    const p = imagePath(S.text)
    const got = p ? attachable(p, 'file') : 'No image file there: PNG, JPEG, GIF or WebP.'
    if (typeof got === 'string') toast(got)
    else {
      v.images.push(got)
      S.text = ''
      S.cursor = 0
    }
  }
  draw()
  return true
}

/**
 * Arabic in Windows Terminal, and a font face without Cascadia Mono NF: once, a note in the chat
 * says /setup installs it. Asked of settings.json once per run, the first time Arabic shows.
 */
let arabicChecked = false
function arabicHint(text: string) {
  if (arabicChecked || !inWt({ env: termEnv, isWsl: IS_WSL }) || hintsBefore.has('arabic') || !hasRtl(text)) return
  arabicChecked = true
  void wtFace(systemIo(process.env, IS_WSL)).then(face => {
    if (face === undefined || faceHasCascadia(face) || !hintOnce('arabic')) return
    const say = `Arabic letters need a font that has them, and Windows Terminal draws with ${face ? `“${face}”` : 'its default font'}: /setup installs Cascadia Mono NF and sets the font face.`
    local.cards.add({ title: 'setup', about: 'Arabic in Windows Terminal', after: S.turns.at(-1)?.key ?? '', body: w => wrap([{ text: say, style: { fg: C.gray, italic: true } }], w), actions: [{ label: 'open /setup', run: openSetup }] })
  })
}

// ---- Inside a request: its chain -----------------------------------------------------------

function openRequest(turn: Turn) {
  leaveGame()
  if (!S.agentView && !S.requestView && !S.jobView) S.mainScroll = S.chatScroll
  S.agentView = ''
  S.jobView = ''
  S.requestView = turn.key
  S.chatScroll = 0
  S.replyTo = null
  draw()
}

/**
 * A request's chain: your message, the messages merged into it or sent about it (quoting it, or from
 * its view), the reply parts naming any of them, follow-ups on them, and the agents that worked on them.
 */
function requestInfo(req: Turn): RequestInfo {
  const board = S.kept.board
  const topic = board.topics.find(t => t.messageKeys.includes(req.key))
  const keys = new Set([req.key, ...(topic?.messageKeys ?? [])])
  const ids = new Set<string>()
  const addIds = () => {
    for (const t of S.turns) if (keys.has(t.key) && t.topicId) ids.add(t.topicId)
    if (topic) ids.add(topic.id)
  }
  // The topics a quoted reply answers (a part, or all of one answer's parts).
  const answers = (anchor: string): string[] => {
    if (anchor.startsWith('part:')) return S.turns.flatMap(t => t.parts ?? []).find(p => p.id === anchor.slice(5))?.to ?? []
    if (anchor.startsWith('claude:')) return S.turns.findLast(t => t.key === anchor.slice(7))?.parts?.flatMap(p => p.to) ?? []
    return []
  }
  // The chain grows until nothing more joins: messages sent about it, quoting one of its messages, or
  // quoting a reply of Claude's to one of them (and so on, down the replies).
  addIds()
  for (let grew = true; grew; ) {
    grew = false
    for (const t of S.turns) {
      if (keys.has(t.key)) continue
      const l = S.kept.links[t.key]
      const quoted = l ? (l.all?.length ? l.all.map(a => a.anchor) : [l.anchor ?? `${l.who}:${l.key}`]) : []
      const joins = (t.aboutRequest && keys.has(t.aboutRequest)) || (l?.who === 'me' && keys.has(l.key))
        || quoted.some(a => (a.startsWith('me:') && keys.has(a.slice(3))) || answers(a).some(id => ids.has(id)))
      if (joins) {
        keys.add(t.key)
        grew = true
      }
    }
    addIds()
  }
  const turns = S.turns.filter(t => keys.has(t.key) || t.followUp?.some(k => keys.has(k)) || t.parts?.some(p => p.to.some(id => ids.has(id))))
  const agents = [...S.agents.values()].filter(a => a.for.some(k => keys.has(k)))
  const ref = S.box.messages.find(m => m.turn === req)
  const state = ref?.active ? 'in progress' : ref?.queued ? 'in queue' : ref?.stale ? 'waiting for Claude' : ref?.dropped ? 'dismissed' : ({ claude: 'waiting', progress: 'in progress', me: 'needs you', done: 'done', failed: 'failed', none: 'not answered', lost: 'reply lost' } as const)[ref?.state ?? 'claude']
  const mark = ref?.active ? SPIN[S.spinAt % SPIN.length]! : ref?.dropped ? '⊘' : ({ claude: '⏳', progress: '▶', me: '✋', done: '✓', failed: '✕', none: '○', lost: '⚠' } as const)[ref?.state ?? 'claude']
  // Dismissed from Not started: whether Claude knows yet, and ↺ restore.
  const home = ref?.dropped ? (ref.homeId ?? ref.topicId) : undefined
  const dropped = home ? { isTold: !S.kept.drops?.includes(home), restore: () => restoreRequest(home) } : undefined
  return { state, mark, isStale: !!ref?.stale, ids: [...ids], agents, turns, keys, ...(dropped ? { dropped } : {}) }
}

// ---- Inside a scheduled job ------------------------------------------------------------

function openJob(id: string) {
  if (!S.jobs.list.some(j => j.toolId === id) && !S.shells.list.some(x => x.id === id)) return toast('That job is no longer here.')
  leaveGame()
  if (!S.agentView && !S.requestView && !S.jobView) S.mainScroll = S.chatScroll
  S.agentView = ''
  S.requestView = ''
  S.jobView = id
  S.chatScroll = 0
  S.replyTo = null
  draw()
}

/** A background command's view: its command and its output so far (it takes the job view's place). */
function openShell(id: string) {
  if (!S.shells.list.some(x => x.id === id)) return toast('That command is no longer here.')
  openJob(id)
}
const shellView = () => (S.jobView ? S.shells.list.find(x => x.id === S.jobView) : undefined)

// ---- The system's own scheduler (crontab, launchd) ------------------------------------------

/**
 * The crontab and launch agents, read off the frame path; a change draws. What this session's calls
 * added or changed is kept with the session (Kept.system), so it is still marked after a restart.
 */
const sysJobs = new SystemJobs({
  crontab: 'crontab', launchctl: 'launchctl', plutil: 'plutil', home: homedir(), uid: process.getuid?.() ?? 0,
  onChange: () => draw(),
  onMarks: m => {
    S.kept.system = { ...S.kept.system, byClaude: m.byClaude, touched: m.touched }
    keep()
  },
})
/** The session sysJobs has the marks of. */
let sysFor: string | undefined
/** The session changed (or started): sysJobs takes its marks, as kept with it. */
function sysSession() {
  if (sysFor === S.sessionId) return
  sysFor = S.sessionId
  sysJobs.useSession(S.kept.system)
}
/** The ids of the Scheduled section's jobs, for an entry that names one (it shows there, not twice). */
const jobIds = () => S.jobs.list.map(j => j.id)
/** Every entry the System tab can list: all but those that are a job the Scheduled section shows. */
const sysAll = () => {
  const ids = jobIds()
  return sysJobs.entries.flatMap(e => {
    const own = claudeCodeOwn(e, ids)
    return own && 'job' in own ? [] : [{ entry: e, isClaude: sysJobs.byClaude.has(e.key), isDaemon: !!own }]
  })
}
/** The System tab lists every entry (show all), or only this session's: those its calls added or changed. Kept with the session. */
const isSysAll = () => !!S.kept.system?.all
const sysShown = () => (isSysAll() ? sysAll() : sysAll().filter(x => x.isClaude))
/** show all N jobs / only this session's. */
function toggleSysAll() {
  S.kept.system = { ...S.kept.system, all: !isSysAll() }
  S.listAt.system = 0
  keep()
  draw()
}
/**
 * The System tab is about this session: it shows once this session's Claude ran something on the
 * scheduler (then even "crontab isn't installed"), or while you have it open (chosen, or an entry's
 * view: another session keeps it until you leave it).
 */
const sysTabOn = () => sysJobs.isTouched || !!S.isSysTab || S.jobView.startsWith('sys:')
/** Which tab the Scheduled section shows: System when chosen, or when there is no job of Claude Code's. */
const isSysShown = () => sysTabOn() && (!!S.isSysTab || !shownJobs(S.jobs, Date.now()).length)
const sysView = (): SysEntry | undefined => (S.jobView.startsWith('sys:') ? sysJobs.find(S.jobView.slice(4)) : undefined)

/** Opens a crontab line's or launch agent's view, in the chat's place; the list is read again as it opens. */
function openSystem(key: string) {
  if (!sysJobs.find(key)) return toast('That entry is no longer there.')
  leaveGame()
  if (!S.agentView && !S.requestView && !S.jobView) S.mainScroll = S.chatScroll
  S.agentView = ''
  S.requestView = ''
  S.jobView = `sys:${key}`
  S.sysConfirm = ''
  S.chatScroll = 0
  S.replyTo = null
  void sysJobs.refresh('look')
  draw()
}

/** ✕ remove's yes: that one entry, as it reads now. The only write clued makes to the scheduler. */
async function removeSystem(key: string) {
  if (S.sysRemoving) return
  S.sysConfirm = ''
  S.sysRemoving = key
  draw()
  try {
    const r = await sysJobs.remove(key)
    toast(r.message)
  } catch (err: any) {
    toast(`Nothing removed: ${String(err?.message ?? err).slice(0, 120)}`)
  } finally {
    S.sysRemoving = ''
    draw()
  }
}
/**
 * ↻ run again on a command that was stopped or failed: asks Claude, in the chat, to run it in the
 * background again (or to have the agent that ran it do so). The message is about the command (it
 * shows in its view) and about the message it was run for.
 */
function rerunShell(id: string) {
  const s = S.shells.list.find(x => x.id === id)
  if (!s || !canRerun(s)) return
  const a = s.by ? S.agents.get(s.by) : undefined
  submit(rerunText(s, a ? { name: who(a, S.agents.values()), ...(a.taskId ? { taskId: a.taskId } : {}), isRunning: a.state === 'running' } : undefined), { shell: s.id })
  toast(`Asked Claude to run “${shellName(s, 40)}” again.`)
}

/** Who ran a background command: Claude itself, or the agent whose step started it. */
function shellBy(x: { by?: string }): { name: string; agent?: Agent } {
  const a = x.by ? S.agents.get(x.by) : undefined
  return a ? { name: who(a, S.agents.values()), agent: a } : { name: '✻ Claude (lead)' }
}

/** Who set a job up: Claude itself, or the agent whose own steps made the call. */
function jobBy(j: Job): { name: string; agent?: Agent } {
  const a = j.by ? S.agents.get(j.by) : undefined
  return a ? { name: who(a, S.agents.values()), agent: a } : { name: j.isOutside ? 'not in this session' : 'Claude (lead)' }
}

/** Asks Claude to delete a job (the app never stops one itself: Claude Code owns it). */
function cancelJob(j: Job) {
  submit(cancelText(j))
  toast('Asked Claude to cancel it.')
}

/** A turn a scheduled job started: Claude goes on by itself, following up on the message the job was made for. */
function firedTurn(now: number, source: string): Turn {
  const turn = newTurn('', now)
  turn.key = firedKey(now)
  const job = onFire(S.jobs, now, { turn: turn.key, source })
  turn.fired = job ? { prompt: job.prompt, source, job: job.toolId } : { source }
  turn.followUp = job?.for.length ? job.for : S.turns.filter(x => !x.reaction && !x.followUp).slice(-1).map(x => x.key)
  S.turns.push(turn)
  S.isWorking = true
  return turn
}

/** The turn (and its anchor) a job's run started, for a click on that run. */
function openFired(key: string) {
  closeAgent()
  S.isResultsOnly = false
  S.pendingJump = `fired:${key}`
  draw()
}

/**
 * How many messages and replies a message's chain holds besides it (0: none yet). Worked out again
 * only when the conversation changed: a new message or reply part, a topic or a link moving.
 */
let chainCache = new Map<Turn, number>()
let chainVersion = ''
/** Once a paint: drops the chain sizes when the conversation moved since they were worked out. */
function checkChains() {
  const b = S.kept.board
  const version = `${S.turns.length}|${S.turns.reduce((n, t) => n + (t.parts?.length ?? 0), 0)}|${b.topics.length}|${b.topics.reduce((m, t) => Math.max(m, t.updatedAt ?? 0), 0)}|${Object.keys(S.kept.links).length}|${S.agents.size}|${[...S.agents.values()].reduce((n, a) => n + a.tasks.length, 0)}|${S.turns.at(-1)?.aboutRequest ?? ''}`
  if (version !== chainVersion) {
    chainCache = new Map()
    chainVersion = version
  }
}
function chainSize(turn: Turn): number {
  let n = chainCache.get(turn)
  if (n == null) {
    const info = requestInfo(turn)
    const parts = info.turns.flatMap(t => t.parts ?? []).filter(p => p.to.some(id => info.ids.includes(id))).length
    n = info.turns.filter(t => info.keys.has(t.key) && t !== turn && !t.reaction).length + parts
    chainCache.set(turn, n)
  }
  return n
}

/** Scrolls to a reply part (in Main when this view hides it) and counts it read. */
/** What decides, in the main chat, which reply parts are drawn as one bubble (replyGroups). */
const groupOpts = (): GroupOpts => ({ isResultsOnly: S.isResultsOnly, work: S.kept.work ?? 'folded', ...(S.awayMark ? { away: S.awayMark } : {}) })

/** The panel's Unread and Read rows: one per bubble the main chat draws (rowsPerBubble). */
const rowPerBubble = (list: PartRef[]) => rowsPerBubble(list, replyGroups(S.turns, groupOpts()).of)

function openPart(id: string) {
  closeAgent()
  S.lastJump = id
  S.replyPick = id
  // An update folded under a later one is drawn once its fold is open. A part no turn holds any
  // more can't be gone to: counted read, so it doesn't sit in Unread for good.
  if (!revealPart(S.turns, id, groupOpts())) {
    markRead([id])
    return toast('That reply is no longer in the chat: marked it read.')
  }
  if (S.anchors[`part:${id}`] == null) {
    S.isResultsOnly = false
  }
  S.pendingJump = `part:${id}`
  draw()
}

function openMessage(turn: Turn) {
  closeAgent()
  if (S.anchors[`me:${turn.key}`] == null) {
    S.isResultsOnly = false
  }
  S.pendingJump = `me:${turn.key}`
  draw()
}

/** Claude's own work right now: its steps listed, the latest one in full, the chat at it. */
/** The view id of Claude's own live view, beside the agents'. */
const MAIN = 'main'

/** Claude's work right now, in a view of its own: every step and word as Claude Code streams it. */
function openWork() {
  const t = S.turns.findLast(x => !x.isDone) ?? S.turns.findLast(x => x.steps.length)
  if (!t) return toast('Claude has not worked yet.')
  leaveGame()
  if (!S.agentView && !S.requestView && !S.jobView) S.mainScroll = S.chatScroll
  S.requestView = ''
  S.jobView = ''
  S.agentView = MAIN
  S.mainKey = t.key
  S.chatScroll = 0
  S.replyTo = null
  draw()
}

/**
 * Claude itself as an agent, for its view: the messages it is on (your message, and the ones it went
 * on with) and everything it did and wrote for them, live while it works.
 */
function mainAgent(): Agent | undefined {
  // While it works, the view follows the newest open message (a queued one becomes the end of the chain).
  const open = openTurn()
  if (open && S.mainKey !== open.key && S.turns.findIndex(x => x.key === S.mainKey) < S.turns.indexOf(open)) S.mainKey = open.key
  const end = S.turns.findLast(x => x.key === S.mainKey)
  if (!end) return undefined
  const idx = S.turns.indexOf(end)
  let start = idx
  while (start > 0 && S.turns[start - 1]!.continued) start--
  const chain = S.turns.slice(start, idx + 1)
  const asks = chain.filter(x => !x.reaction && !x.followUp)
  const log: AgentEntry[] = []
  for (const t of chain) {
    for (const s of t.steps) {
      if (s.said) log.push({ text: stripMarks(s.said) })
      log.push({ step: s })
    }
    for (const e of t.early ?? []) log.push({ text: stripMarks(e) })
    const live = !t.isDone ? shownSoFar(t.live || t.pending) : ''
    if (live) log.push({ text: stripMarks(stripTag(live)) })
  }
  const steps = chain.reduce((n, t) => n + t.steps.length, 0)
  return {
    id: MAIN,
    name: 'Claude',
    type: 'this session',
    isBackground: false,
    for: asks.map(x => x.key),
    tasks: [],
    startedAt: chain[0]!.at,
    ...(end.isDone ? { endedAt: end.at + (end.durationMs ?? 0) } : {}),
    state: !end.isDone ? 'running' : end.error ? 'failed' : 'done',
    steps,
    last: '',
    prompt: asks.map(x => x.text).join('\n\n---\n\n') || (chain[0]!.reaction ? `you reacted ${chain[0]!.reaction}` : ''),
    log,
    ...(end.answer ? { result: stripMarks(end.answer) } : {}),
    asker: asks.length > 1 ? `You asked (${asks.length} messages)` : 'You asked',
    resultLabel: '✓ Claude answered',
  }
}

/** Your messages as the panel lists them: newest first, only the matches while you search. */
const recentList = () => (S.search ? S.box.messages.filter(m => matches(m.turn.text, S.text)) : S.box.messages)

function startSearch() {
  if (S.search) return
  S.search = { text: S.text, cursor: S.cursor }
  S.text = ''
  S.cursor = 0
  S.listAt.recent = 0
  draw()
}

function endSearch() {
  if (!S.search) return
  S.closedAt = Date.now()
  S.text = S.search.text
  S.cursor = S.search.cursor
  S.search = null
  draw()
}

/** A click on one of your messages in the panel: the chat goes to it, and it is the one picked. */
function jumpTo(turn: Turn) {
  S.picked = turn.key
  openMessage(turn)
}

/** Alt+↑/↓ go up and down your messages as the panel lists them: the chat goes there, the panel shows it. */
function pickMessage(down: number) {
  const list = recentList()
  if (!list.length) return toast(S.search ? 'No message matches.' : 'No messages of yours yet.')
  const at = list.findIndex(m => m.turn.key === S.picked)
  const i = at < 0 ? 0 : Math.max(0, Math.min(list.length - 1, at + down))
  if (at >= 0 && i === at) toast(down > 0 ? 'That is the last in the list.' : 'That is the first in the list.')
  S.picked = list[i]!.turn.key
  S.replyPick = list[i]!.replyId ?? ''
  // Keep its row inside the panel's box.
  const max = S.panelLists.recent?.max ?? RECENT_ROWS
  const top = S.listAt.recent ?? 0
  if (i < top) S.listAt.recent = i
  else if (i >= top + max) S.listAt.recent = i - max + 1
  openMessage(list[i]!.turn)
}

/** Alt+→: from the message you are on to Claude's reply to it. */
function openPickedReply() {
  const m = S.box.messages.find(x => x.turn.key === S.picked)
  if (!m) return
  if (m.replyId) return openPart(m.replyId)
  toast(m.state === 'claude' || m.state === 'progress' ? 'No reply yet: Claude is still on it.' : m.state === 'failed' ? 'That one failed: no reply.' : 'No reply to that one.')
}

/**
 * Alt+R: a reply to the reply part you are on (the one Alt+→, Ctrl+N or a click went to, or the reply
 * to the message Alt+↑/↓ picked), else to Claude's latest. The chat goes to it, as ↩ reply under it does.
 */
function replyPicked() {
  const all = S.turns.filter(t => !t.deleted).flatMap(t => (t.parts ?? []).map((_, i) => ({ t, i, id: partId(t, i) })))
  const at = all.find(x => x.id === S.replyPick) ?? all.at(-1)
  if (!at) return toast("No reply of Claude's to reply to yet.")
  if (S.search) endSearch()
  openPart(at.id)
  replyTo('claude', at.t, at.t.parts!.length > 1 ? [at.i] : undefined)
}

/** The next reply you haven't read, after the one Ctrl+N went to last (round to the oldest). */
function nextUnread() {
  const list = S.box.unread
  if (!list.length) return toast('No unread replies.')
  const at = list.findIndex(p => p.id === S.lastJump)
  openPart(list[(at + 1) % list.length]!.id)
}

/** ✓ mark read / ● mark unread, from a reply's hover actions. */
function setRead(ids: string[], isRead: boolean) {
  if (isRead) markRead(ids)
  else {
    const prints = partPrints(S.turns)
    for (const id of ids) {
      S.read.delete(id)
      S.seen.delete(id)
      const p = prints.get(id)
      if (p) S.readPrints.delete(p)
    }
    keepRead()
    keep()
  }
  draw()
}

/** A message as one plain line: Markdown marks and the tag dropped. */
function preview(text: string, max = 80): string {
  const plain = stripMarks(stripTag(text))
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+[.)]|>)\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain
}

/**
 * How long a toast stays: 3.5 s, or CLUED_TOAST_MS. Its row sits under the chat, so its going moves
 * the chat down a row: the tests keep it up, so that never happens under a click on its way.
 */
const TOAST_MS = Number(process.env.CLUED_TOAST_MS) || 3500

function toast(text: string) {
  S.toast = text
  clearTimeout(S.toastTimer)
  S.toastTimer = setTimeout(() => {
    S.toast = ''
    draw()
  }, TOAST_MS)
  draw()
}

function setWork(w: Work) {
  S.kept.work = w
  for (const t of S.turns) for (const s of t.steps) delete s.isOpen
  for (const t of S.turns) t.isOpen = false
  keep()
  toast(w === 'folded' ? 'Claude\'s work: folded into one line.' : w === 'edits' ? 'Claude\'s work: file changes shown as diffs.' : 'Claude\'s work: every step, with diffs and output.')
}

// ---- Claude Code -------------------------------------------------------------------

function start(resume?: string) {
  // Held messages belong to the session they were written in: leaving it (/clear, /resume), they go
  // now or are kept with it (parkHeld). The same session again (/model) keeps them held here.
  if (S.claude && (!resume || resume !== S.sessionId)) {
    parkHeld()
    if (S.sessionId) saveKept(S.sessionId, S.kept, true)
  }
  S.claude?.close()
  // Another session: its side answers go (the same one again, a new model, keeps them).
  if (!resume || resume !== S.sessionId) btw.clear(), local.cards.clear(), (S.reviewBack = null)
  S.isWorking = false
  S.permissions = []
  S.asks = []
  // What the Claude Code before was yet to tell Claude went with it.
  unheard = []
  const wasSession = S.sessionId
  if (resume) {
    S.sessionId = resume
    S.kept = loadKept(resume, cwd)
    S.kept.account = account.name
    const history = readHistory(cwd, resume, S.kept.starts)
    // The same session again (a /model, Claude Code started after it stopped): the chat is read from
    // the session file again, and what only the stream had is not in it.
    const shownWas = resume === wasSession ? shownChars(S.turns) : undefined
    S.turns = history.turns
    S.historyFrom = history.from
    // The context as the session left it, so the status line isn't empty until the next reply.
    S.usage = lastUsage(cwd, resume) ?? S.usage
    S.kept.board = prune(S.kept.board, Date.now())
    // Claude Code starts again on it now: on resume, what it is told after this starts a turn of its
    // own, as it does live (see loadHistory).
    S.kept.starts = [...(S.kept.starts ?? []), Date.now()].slice(-200)
    keep()
    restoreEarly(S.turns)
    assignParts(S.turns, S.kept.board)
    if (shownWas) {
      const now = shownChars(S.turns)
      const lost = [...shownWas].reduce((n, [k, c]) => n + Math.max(0, c - (now.get(k) ?? c)), 0)
      if (lost) logUnshown('read-again', { chars: lost })
    }
    noteOld(S.turns)
    // The jobs the session file shows (the Claude Code that ran them has stopped).
    S.jobs = jobsFromTurns(S.turns, Date.now())
    S.shells = shellsFromTurns(S.turns)
    // Its agents and their tasks; the same session again (a new model) keeps the agents it has live.
    const was = S.agents
    S.agents = new Map(agentsFromTurns(S.turns).map(a => [a.id, resume === wasSession && was.get(a.id) ? was.get(a.id)! : a]))
    // Stopped with the Claude Code before: by a /reload, if the app said so when it quit.
    for (const a of S.agents.values()) if (a.cut) a.cut = S.kept.stopped?.[a.id] ?? 'exit'
  } else {
    S.jobs = newJobs()
    S.shells = newShells()
    S.sessionId = ''
    S.turns = []
    S.historyFrom = 0
    S.kept = { board: emptyBoard(), reactions: {}, links: {} }
  }
  sysSession()
  S.chatScroll = 0
  initRead()
  unparkHeld()
  // The folders /add-dir added to this session go each time it starts.
  // Only the Claude Code running now is heard: the one before (a /model, /branch or /add-dir restart)
  // still exits after this, and its exit would say this one stopped.
  claudeAt = Date.now()
  // The model and effort /model chose for this session: Claude Code starts with them again (a /reload).
  if (resume && S.kept.model) setFlag('--model', S.kept.model)
  if (resume && S.kept.effort) setFlag('--effort', S.kept.effort)
  const claude: Claude = new Claude({ args: [...(resume ? ['--resume', resume] : []), ...passArgs, ...local.dirArgs(resume, S.kept)], cwd, appendSystemPrompt: appGuide(skillInstalled(existsSync, homedir())) }, e => {
    if (S.claude === claude) onEvent(e)
  })
  S.claude = claude
  refreshStatus()
  draw()
}

/** How many characters of Claude's words each turn shows (its replies and its notes), by its key. */
function shownChars(turns: readonly Turn[]): Map<string, number> {
  return new Map(turns.map(t => [t.key, [...(t.parts ?? []).map(p => p.text), ...t.steps.map(s => s.said ?? '')].reduce((n, x) => n + x.length, 0)] as const))
}

/** Mid-turn replies the transcript lost, from the app's own copy. */
function restoreEarly(turns: Turn[]) {
  for (const [key, texts] of Object.entries(S.kept.early ?? {})) {
    const t = turns.findLast(x => x.key === key)
    if (!t) continue
    // In the order they came live, so each keeps its place (and its id).
    const missing = texts.filter(x => !(t.early ?? []).includes(x))
    if (missing.length) t.early = [...texts, ...(t.early ?? []).filter(x => !texts.includes(x))]
  }
}

/**
 * A big session opened on its last part (readHistory): the part before it, as much again, goes above
 * the chat. Its replies count as read (it is old), behind what you read since, which kept.read keeps
 * first; a later part whose id moved with it (the same words again) is found by its fingerprint.
 */
function loadEarlier() {
  if (!S.sessionId || !S.historyFrom) return
  const h = readHistory(cwd, S.sessionId, S.kept.starts, { to: S.historyFrom })
  S.historyFrom = h.from
  if (h.turns.length) {
    restoreEarly(h.turns)
    S.turns = [...h.turns, ...S.turns]
    assignParts(S.turns, S.kept.board)
    noteOld(h.turns)
    const prints = partPrints(S.turns)
    const old = h.turns.flatMap(t => (t.parts ?? []).map((_, i) => partId(t, i)))
    S.read = new Set([...old, ...S.read])
    for (const id of old) {
      const p = prints.get(id)
      if (p) S.readPrints.add(p)
    }
    for (const [id, p] of prints) if (S.readPrints.has(p)) S.read.add(id)
    foldRead(h.turns)
    // Its agents, before the ones known (long done by now).
    S.agents = new Map([...agentsFromTurns(h.turns).filter(a => !S.agents.has(a.id)).map(a => [a.id, a] as const), ...S.agents])
  }
  draw()
}

/**
 * The agents and commands that ended and whose end Claude hasn't been told of yet, first first.
 * Claude Code tells Claude at its next step (with a tool result) while a turn runs, else in a turn of
 * its own once the turn ends: that turn answers them, and is keyed by the first of them, as
 * loadHistory keys it from the notification in the session file (so its replies keep their ids).
 */
let unheard: string[] = []
const endHeard = (id: string | undefined) => {
  if (id && !unheard.includes(id)) unheard.push(id)
}

/** The turn Claude's events belong to: the newest one still open. */
const openTurn = () => S.turns.findLast(t => !t.isDone && !waiting(t))

/** Claude Code echoes each message it takes in (seen once this session): until then, a message isn't Claude's to work on. */
let echoes = false
/**
 * Sent while Claude worked, before any echo was read: whether this Claude Code echoes isn't known yet.
 * Its next event tells. An echo: the message waits to be taken in, as with echoes. Anything else
 * first: it doesn't echo, and folded the message into the running turn (handOver, then). Decided at
 * once, a message sent while the first one's echo was written but not read yet (the app reads late on
 * a busy machine) took that turn's answer, and the app asked Claude again for a reply it had.
 */
let foldLater: { turn: Turn; at: number }[] = []
/** What Claude Code writes for a turn (an echo aside): it doesn't echo if this comes first. */
const TURN_EVENTS = new Set(['text-delta', 'text', 'tool', 'tool-result', 'result', 'permission', 'ask'])
/** Sent, not taken in yet: Claude Code gives it to Claude at its next step, or runs it after this turn. */
const waiting = (t: Turn) => echoes && !!t.delivery && !t.reaction

/**
 * The earlier open turns stop here (their steps stay with them) and the rest of the work, with the
 * words not yet shown, goes on under `turn`: Claude Code folded it into the running turn.
 */
function handOver(turn: Turn, now = Date.now()) {
  for (const t of S.turns.filter(x => !x.isDone && x !== turn && !waiting(x))) {
    // Its words so far move under that message, in the same frame (its line says it went on below).
    const moved = stripTag(shownSoFar([t.pending, t.live].filter(Boolean).join('\n\n'))).length
    if (moved) logUnshown('moved-to-next-message', { from: t.key, to: turn.key, chars: moved })
    turn.pending = [t.pending, turn.pending].filter(Boolean).join('\n\n')
    t.pending = ''
    // Words still streaming go on there too: if Claude Code drops their block, what streamed (its
    // reply marks and tag) is all there is.
    turn.live = t.live + turn.live
    t.live = ''
    t.isDone = true
    t.continued = true
    t.durationMs = now - t.at
  }
}

/**
 * Claude writing with no message of yours open: it went on by itself, as when a background agent
 * comes back. A turn of its own, following up on the messages those agents worked for.
 */
function followUpTurn(): Turn {
  const now = Date.now()
  const bg = [...S.agents.values()].filter(a => a.isBackground)
  const back = bg.filter(a => a.endedAt && now - a.endedAt < 2 * 60 * 1000)
  const from = [...(back.length ? back : bg.filter(a => a.state === 'running')), ...S.shells.list.filter(x => x.endedAt && now - x.endedAt < 2 * 60 * 1000)]
  // The ones whose end started it, when they all worked for the same messages: what Claude writes
  // without a <<reply>> line is about those, not your latest message. Else a guess from what ended lately.
  const told = notifiedFor(S.agents.values(), S.shells.list, unheard)
  const keys = told ?? (from.length ? [...new Set(from.flatMap(a => a.for))] : S.turns.filter(x => !x.reaction && !x.followUp).slice(-1).map(x => x.key))
  const turn = newTurn('', now)
  // Keyed by the agent or command whose end it answers, as the session file will show it on resume.
  turn.key = unheard[0] ? followKey(S.turns, unheard[0]) : `follow-${now.toString(36)}`
  unheard = []
  turn.followUp = keys
  S.turns.push(turn)
  S.isWorking = true
  return turn
}

/** When Claude last did anything (its words, a step, a result): how the app tells it has gone quiet. */
let leadAt = 0

/** Claude itself while it works: the tool it waits on, else the time since it last did anything. */
/** When Claude began asking you (a permission, or its questions): it waits on you, not working. */
let askedAt = 0
/** When Claude's current turn began (its first words or step), and when the last turn that ended began. */
let turnFrom = 0
let settledFrom = 0
function leadPulse(now: number): Pulse {
  if (S.asks.length || S.permissions.length) return { kind: 'you', since: askedAt }
  const t = openTurn()
  const since = Math.max(leadAt, t?.at ?? 0)
  const s = t?.steps.at(-1)
  if (s && s.result == null) return { kind: 'tool', tool: s.tool.name, since: s.at ?? since }
  return { kind: now - since >= QUIET_MS ? 'quiet' : 'step', since }
}

function onEvent(e: ClaudeEvent) {
  local.take(e)
  if (foldLater.length && (e.kind === 'received' || TURN_EVENTS.has(e.kind))) {
    if (e.kind !== 'received') for (const f of foldLater) if (S.turns.includes(f.turn) && !f.turn.isDone) handOver(f.turn, f.at)
    foldLater = []
  }
  if (e.kind !== 'usage' && e.kind !== 'output-tokens') leadAt = Date.now()
  if (!turnFrom && (e.kind === 'text-delta' || e.kind === 'text' || e.kind === 'tool')) turnFrom = Date.now()
  if ((e.kind === 'permission' || e.kind === 'ask') && !S.asks.length && !S.permissions.length) askedAt = Date.now()
  let t = openTurn()
  if (!t && !quitting && (e.kind === 'text-delta' || e.kind === 'text' || e.kind === 'tool')) t = followUpTurn()
  switch (e.kind) {
    case 'auth-failed':
      // The turn ends with NOT_SIGNED_IN (finishTurn), not Claude Code's words as a reply.
      authFailed = true
      break
    case 'received': {
      echoes = true
      const sent = S.turns.findLast(x => x.uuid === e.uuid)
      if (!sent) break
      delete sent.delivery
      // Taken in now: no longer in queue. Mid-turn, the work goes on under it; after the turn, Claude starts on it.
      delete sent.queued
      if (!sent.isDone) {
        handOver(sent)
        S.isWorking = true
      }
      break
    }
    case 'hello':
      S.models = parseModels(e.info.models)
      // Who this account is signed in as, for the lists (clued ls, the picker, /account).
      if (e.info.account?.email)
        try {
          const a = e.info.account
          noteDetails(account, { email: a.email ?? null, plan: planOf({ subscriptionType: a.subscriptionType ?? null, ...(a.apiKeySource ? { authMethod: 'api_key', apiKeySource: a.apiKeySource } : {}) }), org: a.organization ?? null })
        } catch {}
      // The effort Claude Code runs with (a flag, your settings or its default), for /model and the status line.
      S.claude?.settings(r => {
        const level = r.ok ? r.response?.applied?.effort : undefined
        if (typeof level === 'string' && level && level !== effortLevel) {
          effortLevel = level
          refreshStatus()
        }
      })
      break
    case 'init':
      if (!S.sessionId) {
        S.sessionId = e.sessionId
        const kept = loadKept(e.sessionId, cwd)
        if (kept.board.threads.length) {
          S.kept = kept
          initRead()
        }
        // The account it runs as, so it opens as that one again (sessionAccount).
        S.kept.account = account.name
        // At once: a restart (/model) reads it back.
        if (local.settle(S.kept)) saveKept(S.sessionId, S.kept, true)
        sysSession()
      }
      S.model = e.model
      S.commands = e.commands
      modeIs(e.permissionMode)
      break
    case 'text-delta':
      if (t) t.live += e.text
      break
    case 'text':
      if (t) {
        keepTail()
        t.pending = t.pending ? `${t.pending}\n\n${e.text}` : e.text
        arabicHint(e.text)
        // The whole block is here: what streamed of it, on any open turn, is done with.
        for (const x of S.turns) if (!x.isDone) x.live = ''
        // A reply part with its own tag is finished: it shows now, not at Claude's next step.
        if (hasMarks(t.pending) && TAG.test(t.pending)) earlyPart(t, true)
      }
      break
    case 'fired':
      // Crons fire only while Claude Code is idle; if a turn is somehow open, the run counts under it.
      if (t) onFire(S.jobs, Date.now(), { turn: t.key, source: e.source })
      else firedTurn(Date.now(), e.source)
      break
    case 'tool':
      // The messages it works for, as a scheduling call's (one sent from the review: what it looked at counts).
      seenByTool(t?.followUp ?? openFor(), e.tool)
      // A scheduling call: the job it makes shows under Scheduled once its result says so.
      onCall(S.jobs, e.tool, Date.now(), { for: t?.followUp ?? openFor() })
      // crontab, launchctl, a plist in LaunchAgents: the system's scheduler is read again once it has run.
      sysJobs.onCall(e.tool)
      // Claude's own background command: in the folder Claude Code is in now (it moves with cd), for ↻ run again.
      onShellCall(S.shells, e.tool, Date.now(), { for: t?.followUp ?? openFor(), ...(e.tool.name === 'Bash' ? { cwd: (S.sessionId && lastCwd(cwd, S.sessionId)) || cwd } : {}) })
      // A message to an agent is a task of its own: it waits while the agent runs, and continues
      // one that finished (back under Agents, running).
      if (e.tool.name === 'SendMessage') {
        const a = agentFor(S.agents.values(), String(e.tool.input.to ?? ''))
        // Answering one of your messages, the task is for it. Otherwise (a turn of Claude's own:
        // an agent's report, another session's message) it goes on with the agent's own work.
        const isYours = S.turns.some(x => !x.isDone && !x.reaction && !x.followUp && !waiting(x))
        if (a) sendTask(a, e.tool.input, Date.now(), isYours ? openFor() : (a.tasks.at(-1)?.for ?? a.for), e.tool.id)
      }
      if (e.tool.name === 'Agent' || e.tool.name === 'Task') {
        // A subagent: which of your messages it works for are the ones this turn answers.
        const i = e.tool.input
        const forKeys = openFor()
        S.agents.set(e.tool.id, {
          id: e.tool.id,
          name: String(i.description || i.subagent_type || 'agent'),
          type: String(i.subagent_type ?? ''),
          isBackground: i.run_in_background === true,
          for: forKeys,
          startedAt: Date.now(),
          state: 'running',
          steps: 0,
          last: '',
          prompt: String(i.prompt ?? ''),
          log: [],
          tasks: [firstTask(i, Date.now(), forKeys, e.tool.id)],
          ...(typeof i.name === 'string' && i.name ? { alias: i.name } : {}),
        })
      }
      if (t) {
        // Text that streamed in but whose whole block never came (Claude Code sometimes drops a text
        // block written just before a tool call, from the stream and from the transcript): what
        // streamed is all there is, so it is the text. A message sent mid-stream splits the deltas
        // over two open turns: older first.
        const streamed = S.turns.filter(x => !x.isDone && x.live.trim())
        if (streamed.length) {
          const text = streamed.map(x => x.live).join('')
          for (const x of streamed) x.live = ''
          t.pending = t.pending ? `${t.pending}\n\n${text}` : text
        }
        keepTail()
        // Text with reply marks before more work is a reply written early: shown now, kept as parts.
        if (hasMarks(t.pending)) earlyPart(t, false)
        t.steps.push({ tool: e.tool, at: Date.now(), ...(t.pending ? { said: stripMarks(stripTag(t.pending)) } : {}) })
        t.pending = ''
        t.live = ''
      }
      break
    case 'tool-result': {
      // The ends Claude Code had by now reach Claude with this result, not in a turn of their own.
      unheard = []
      onResult(S.jobs, e.id, e.text, e.isError, e.data, Date.now())
      onShellResult(S.shells, e.id, e.text, e.isError, e.data, Date.now())
      void sysJobs.onResult(e.id)
      const a = S.agents.get(e.id)
      if (a) {
        // Its agent id, which SendMessage and its transcript go by (a finished one's result can name it).
        a.taskId = agentIdOf(e.text, e.data, !a.isBackground || e.isError) ?? a.taskId
        if (!a.isBackground || e.isError) {
          endRun(a, e.isError ? 'failed' : 'done', Date.now())
          a.result = e.text
        }
      }
      // A SendMessage that failed: its task did too.
      if (e.isError) for (const x of S.agents.values()) if (x.tasks.some(t => t.toolId === e.id)) sendFailed(x, e.id, Date.now())
      for (const turn of S.turns)
        for (const s of turn.steps)
          if (s.tool.id === e.id) {
            s.result = e.text
            s.isError = e.isError
            const images = toolImages(e.images)
            if (images) s.images = images
          }
      break
    }
    case 'usage':
      S.usage = e.usage
      statusSoon()
      break
    case 'output-tokens':
      S.usage = { ...S.usage, output_tokens: e.tokens }
      statusSoon()
      break
    case 'agent-step': {
      const a = agentOf(e.parent)
      seenByTool(a?.for ?? openFor(), e.tool)
      onCall(S.jobs, e.tool, Date.now(), { by: e.parent, for: a?.for ?? [] })
      sysJobs.onCall(e.tool)
      onShellCall(S.shells, e.tool, Date.now(), { by: e.parent, for: a?.for ?? [] })
      if (a) {
        a.steps++
        a.last = stepLabel({ tool: e.tool }, cwd).text
        a.log.push({ step: { tool: e.tool, at: Date.now() } })
        touch(a, Date.now())
      }
      break
    }
    case 'agent-text': {
      const a = agentOf(e.parent)
      if (a) {
        a.log.push({ text: e.text })
        touch(a, Date.now())
      }
      break
    }
    case 'agent-tool-result': {
      onResult(S.jobs, e.id, e.text, e.isError, e.data, Date.now())
      onShellResult(S.shells, e.id, e.text, e.isError, e.data, Date.now())
      void sysJobs.onResult(e.id)
      const a = agentOf(e.parent)
      if (a) touch(a, Date.now())
      const hit = a?.log.find(x => 'step' in x && x.step.tool.id === e.id)
      if (hit && 'step' in hit) {
        hit.step.result = e.text
        hit.step.isError = e.isError
        const images = toolImages(e.images)
        if (images) hit.step.images = images
      }
      break
    }
    case 'task': {
      // A background shell command's: Claude follows up on its end as it does on an agent's.
      // An agent's command: the agent is the task Claude Code names as its parent.
      const owner = e.parentTaskId ? [...S.agents.values()].find(x => x.taskId === e.parentTaskId) : undefined
      // Claude's own background work (an agent's command is told to that agent, a foreground agent's
      // end is its call's result): Claude is told of its end at its next step or in a turn of its own.
      const known = [...S.agents.values()].find(x => (e.toolUseId && x.id === e.toolUseId) || (e.taskId && x.taskId === e.taskId))
      if (e.phase === 'done' && !e.parentTaskId && (known?.isBackground !== false || e.isBackgrounded === true)) endHeard(e.taskId || e.toolUseId)
      if (onShellTask(S.shells, e, Date.now(), { for: owner?.for ?? openFor(), ...(owner ? { by: owner.id } : {}) })) break
      if (e.phase === 'updated') break
      const a = (e.toolUseId && S.agents.get(e.toolUseId)) || [...S.agents.values()].find(x => x.taskId && x.taskId === e.taskId)
      if (!a) break
      if (e.taskId) a.taskId = e.taskId
      // News from an agent that had finished (continued: a message to it), or that waited on its own
      // background work (that work reported, and Claude Code woke it): it runs again.
      if (e.phase !== 'done' && (a.state !== 'running' || a.waiting)) resumeAgent(a)
      if (e.phase === 'progress' && e.lastTool) a.last = e.lastTool
      if (e.phase === 'done') {
        // Its transcript is read once a second: what it did last is read now, so the view never has
        // it handed back before the steps that came first.
        followAgent(a)
        // Its turn stopped, but background work of its own runs on (Claude Code says so, or lists that
        // work as live): it waits on it, and resumes when it reports; the same task id notifies again.
        // (A foreground agent's end is its call's result.)
        if (e.isWaiting || (e.status === 'completed' && a.isBackground && hasOwnWork(a))) {
          waitAgent(a, Date.now(), e.text ?? '')
          break
        }
        endRun(a, e.status === 'failed' ? 'failed' : e.status === 'stopped' || e.status === 'killed' ? 'stopped' : 'done', Date.now())
        if (e.text) {
          a.last = e.text
          a.result = e.text
        }
      }
      break
    }
    case 'live-tasks':
      onShellLevel(S.shells, e.ids, Date.now())
      if (e.tasks) liveTasks = e.tasks
      break
    case 'notice':
      // Claude Code's notice of an agent's stop, as Claude gets it: one that says the agent waits on its
      // own background work, where the task event alone looked like its end (the same stop: its words,
      // kept as its result, match), has it waiting again. A notice of an earlier stop (it resumed since) changes nothing.
      for (const end of agentEndsIn(e.text, Date.now(), 0)) {
        if (!end.isWaiting) continue
        const a = [...S.agents.values()].find(x => (end.taskId && x.taskId === end.taskId) || (end.toolUseId && x.id === end.toolUseId))
        if (!a || a.state !== 'done' || (a.result ?? '').trim() !== (end.result ?? '').trim()) continue
        waitAgent(a, a.endedAt ?? Date.now(), end.result ?? '')
      }
      break
    case 'rate': {
      const w = (e.info.unifiedWindows ?? {}) as Record<string, { utilization?: number; resetsAt?: number }>
      for (const [k, v] of Object.entries(w)) S.rate[k] = { used_percentage: Math.round((v.utilization ?? 0) * 100), resets_at: v.resetsAt }
      statusSoon()
      break
    }
    case 'result':
      // A turn of Claude's own that wrote nothing (news from an agent or command with nothing new for
      // you): it is still a turn, as the session file shows it, so the next one's key counts it.
      if (!t && unheard.length) followUpTurn()
      finishTurn(e.text, e.isError, e.durationMs)
      gameHeadsUp('Claude answered')
      // A question still on the card when the turn ends (interrupted) can no longer be answered.
      S.asks = []
      S.costUsd = e.costUsd || S.costUsd
      if (e.contextWindow) {
        S.contextWindow = e.contextWindow
        if (S.model && knownWindows[S.model] !== e.contextWindow) {
          knownWindows[S.model] = e.contextWindow
          savePrefs()
        }
      }
      if (e.sessionId) S.sessionId = e.sessionId
      refreshStatus()
      break
    case 'permission':
      S.permissions.push({ requestId: e.requestId, tool: e.tool, input: e.input })
      gameHeadsUp(`Claude asks to use ${e.tool}`)
      notifyWait(`perm:${e.requestId}`, `Claude wants to use ${e.tool} · ${folder()}`, preview(String(e.input.description ?? e.input.command ?? e.input.file_path ?? e.input.url ?? ''), 200))
      break
    case 'mode':
      modeIs(e.mode)
      statusSoon()
      break
    case 'ask': {
      const a = newAsk(e.requestId, e.input)
      // No question in it: ask about the tool like any other.
      if (!a) return onEvent({ kind: 'permission', requestId: e.requestId, tool: 'AskUserQuestion', input: e.input })
      S.asks.push(a)
      gameHeadsUp('Claude asks you something')
      notifyWait(`ask:${e.requestId}`, `Claude asks you · ${folder()}`, preview(a.questions.map(q => q.question).join(' · '), 200))
      break
    }
    case 'status':
      if (e.text === 'compacting') toast('Compacting the conversation…')
      // What came before is left to Claude's summary: a reply to it brings its chain along.
      if (e.text === 'compacted') {
        const last = S.turns.at(-1)
        if (last) last.compacted = true
      }
      break
    case 'exit':
      if (!quitting) {
        const last = e.stderr.trim().split('\n').at(-1) ?? ''
        const turn = openTurn() ?? S.turns.at(-1)
        if (turn) {
          turn.isDone = true
          turn.error = isAuthError(last) ? NOT_SIGNED_IN : `Claude Code stopped${e.code ? ` (exit ${e.code})` : ''}${last ? `: ${last}` : ''}. Send a message to start it again.`
        }
        S.isWorking = false
        S.claude = undefined
        S.asks = []
        gameHeadsUp('Claude Code stopped')
        for (const a of S.agents.values())
          if (a.state === 'running') {
            endRun(a, 'stopped', Date.now())
            a.cut = 'exit'
          }
        liveTasks = []
        // Jobs Claude Code kept only in memory went with it, and so did its background commands.
        onExit(S.jobs, Date.now())
        onShellsExit(S.shells, Date.now())
      }
      break
  }
  // A turn ended (or Claude Code stopped): the next held message may go.
  if (S.held.length) pump()
  if (e.kind === 'text-delta') drawStreamed()
  else draw()
}

const TAG = /<(?:clued|threadline)>[\s\S]*?<\/(?:clued|threadline)>/

/**
 * Text with reply marks, written before more work: a reply written early, shown now and kept as parts.
 * `tail`: nothing has come after it yet (see Turn.tail).
 */
function earlyPart(t: Turn, tail: boolean) {
  // Its own tag, if it has one, settles those messages now rather than at the end of the turn.
  if (TAG.test(t.pending)) {
    // Only the topics it lists: the messages it leaves out are still being worked on.
    const was = S.kept.board.turnTopics
    S.kept.board = { ...settleTurn({ ...S.kept.board, turnTopics: [] }, t.pending, Date.now(), { flat: true, partial: true }).board, turnTopics: was }
  }
  t.early = [...(t.early ?? []), stripTag(t.pending)]
  if (tail) t.tail = t.pending
  else keepEarly(t)
  t.pending = ''
  assignParts(S.turns, S.kept.board)
}

/** Kept by the app too: the transcript may lose an early part. */
function keepEarly(t: Turn) {
  const kept = { ...S.kept.early, [t.key]: t.early ?? [] }
  S.kept.early = Object.fromEntries(Object.entries(kept).slice(-300))
  keep()
}

/** More came after a part shown as soon as it was written: it is an early part for good. */
function keepTail() {
  const t = S.turns.findLast(x => x.tail != null)
  if (!t) return
  delete t.tail
  keepEarly(t)
}

/** Claude Code said it isn't signed in during this turn (an auth-failed event). */
let authFailed = false

function finishTurn(resultText: string, isError: boolean, durationMs: number) {
  settledFrom = turnFrom || Date.now()
  turnFrom = 0
  // A message Claude Code hasn't taken in stays open: it runs next, as a turn of its own.
  const open = S.turns.filter(t => !t.isDone && !waiting(t))
  const last = open.at(-1)
  // What each showed as it was written, to tell (in sent.log) if its answer drops any of it.
  const wasShown = open.map(t => [t, flat(stripMarks(stripTag(shownSoFar([t.pending, t.live].filter(Boolean).join('\n\n')))))] as const)
  // Not signed in, or the sign-in ran out: the turn says so, and how to sign in, as its error alone.
  // Its words are the result's (and, from a Claude Code that doesn't mark them, its reply's too).
  const notSignedIn = isError && (authFailed || isAuthError(resultText))
  authFailed = false
  if (notSignedIn) {
    if (last && last.pending.trim() === resultText.trim()) last.pending = ''
    resultText = ''
  }
  // Words that streamed (and showed) but whose whole block never came: the turn was interrupted, the
  // stream broke off, or Claude Code dropped the block. They stay, as the turn's last words; the
  // result's text, when it holds them whole (with their tag), stands for them.
  // (Only open turns stream: so there is a `last` whenever there are such words.)
  const streamed = open.map(t => t.live).join('')
  const words = stripMarks(stripTag(shownSoFar(streamed)))
  let failure = ''
  if (last && words && !stripMarks(stripTag(last.pending)).includes(words)) {
    const whole = stripMarks(stripTag(resultText)).includes(words) ? resultText : streamed
    last.pending = last.pending ? `${last.pending}\n\n${whole}` : whole
    // A turn that failed: its error is the result's, the words before it Claude's.
    if (isError && whole === streamed) failure = resultText.trim() || 'Claude stopped before the end of this reply.'
  }
  // The turn ended on a part already shown: that part is the final answer (where it is, so it keeps its id).
  const tail = S.turns.findLast(x => x.tail != null)
  let shown = false
  if (tail && !last?.pending && (!resultText.trim() || stripTag(resultText).trim() === stripTag(tail.tail!).trim())) {
    if (tail === last) {
      last.early = last.early!.slice(0, -1)
      last.pending = tail.tail!
    } else {
      // A message sent since: the part stays with the turn it was written in; its tag still settles.
      keepEarly(tail)
      shown = true
    }
    delete tail.tail
  } else keepTail()
  const raw = last?.pending || resultText
  for (const t of open) {
    t.isDone = true
    t.live = ''
    t.durationMs = Date.now() - t.at
  }
  if (last && raw && !shown) {
    last.answer = stripTag(raw)
    last.tagged = tagIds(raw)
    last.pending = ''
    if (isError) last.error = firstLine(failure.trim() || raw, 200)
  }
  if (last && notSignedIn) last.error = NOT_SIGNED_IN
  if (last) last.durationMs = durationMs || last.durationMs
  S.isWorking = S.turns.some(t => !t.isDone)
  if (SERVE && !term && last && !S.isWorking) finished = { key: last.key, text: stripTag(raw).trim().split('\n').find(l => l.trim() && !/^\s*<<.*>>\s*$/.test(l)) ?? '' }
  if (!raw) return
  if (convMem.size) guideAnswered(open, raw)
  const settled = settleTurn(S.kept.board, raw, Date.now(), { flat: true })
  S.kept.board = settled.board
  // Split into replies now the topics are known; new parts start unread (the inbox lists what waits on you).
  assignParts(S.turns, S.kept.board)
  for (const [t, was] of wasShown) {
    const now = flat((t.parts ?? []).map(p => p.text).join(' '))
    if (was && !now.includes(was)) logUnshown('answer-differs', { turn: t.key, shown: was.length, answer: now.length })
  }
  // A new update on the same messages as the updates just before it (an agent reporting in): the chat
  // folds into it those you had read by now, unless meant for you (isForYou). One you have not read stays, unread.
  const newest = S.turns.at(-1)
  if (newest?.followUp && newest.parts?.length) {
    const about = (t: Turn) => [...new Set((t.parts ?? []).flatMap(p => p.to))].sort().join(',')
    const now: Turn[] = []
    for (let i = S.turns.length - 2; i >= 0; i--) {
      const t = S.turns[i]!
      if (t.followUp && !t.parts?.length && !t.steps.length) continue
      if (!t.followUp || !t.parts?.length || about(t) !== about(newest)) break
      if (t.folds || !mayFold(t)) continue
      t.folds = true
      now.push(t)
    }
    // Its line, where it was, says so (chat.ts). One right above the next on the same message joins its bubble instead: not folded.
    const { foldedInto } = now.length ? replyGroups(S.turns, groupOpts()) : { foldedInto: new Map<Turn, Turn>() }
    for (const t of now) if (foldedInto.has(t)) logUnshown('update-folded', { turn: t.key, under: newest.key, parts: t.parts!.length, chars: t.parts!.reduce((n, p) => n + p.text.length, 0) })
  }
  // Claude's reactions, from its tags: on your latest message, or on a topic's message when Claude put
  // "react" on that topic (tagReactions). One each: the first. A message Claude reacted to has its reply
  // (askForLost never asks for it again).
  for (const r of tagReactions(raw)) {
    const mine = S.turns.findLast(x => !x.reaction && !x.followUp)
    const topic = r.topicId ? S.kept.board.topics.find(t => t.id === r.topicId) : undefined
    const target = (r.topicId && S.turns.findLast(x => !x.reaction && !x.followUp && (x.topicId === r.topicId || !!topic?.messageKeys.includes(x.key)))) || mine
    if (target && !S.kept.reactions[target.key]?.some(x => x.by === 'claude')) S.kept.reactions[target.key] = [...(S.kept.reactions[target.key] ?? []), { emoji: r.emoji, by: 'claude' }]
  }
  // Its links, from its tags (a text with several parts has one each).
  for (const m of raw.matchAll(/<(?:clued|threadline)>\s*(\{[\s\S]*?\})\s*<\/(?:clued|threadline)>/g)) autoLink(m[1]!)
  keep()
  askForLost()
}

/** Messages already asked for again: once each, so a reply that never comes can't loop. */
const askedAgain = new Set<string>()

/**
 * Replies Claude's tag settled but never wrote (it drafted them only in its thinking, say): asked for
 * again at once, in one message, so the answers arrive without a click on each "↻ ask again".
 */
function askForLost() {
  if (S.isWorking) return
  const reacted = new Set(Object.entries(S.kept.reactions).filter(([, l]) => l.some(r => r.by === 'claude')).map(([k]) => k))
  // Agents and background commands at work, and ones that just ended (Claude follows up on them next).
  const busy = busyFor(S.agents.values(), S.shells.list, Date.now(), settledFrom)
  const box = inbox(S.turns, S.kept.board, S.read, { isWorking: false, busy, now: Date.now(), reacted })
  // Not a message that itself asked again (↻ ask again): its reply names the message it asked about.
  const lost = box.messages.filter(m => m.state === 'lost' && m.topicId && !askedAgain.has(m.turn.key) && !m.turn.text.includes('never reached the app'))
  if (!lost.length) return
  for (const m of lost) askedAgain.add(m.turn.key)
  const ids = lost.sort((a, b) => S.turns.indexOf(a.turn) - S.turns.indexOf(b.turn)).map(m => m.topicId!)
  submit(lostRepliesPrompt(ids), { reaction: '↻', retry: ids })
}

/**
 * A message you sent without ↩ reply that Claude's tag says refers to an earlier one ("about", or
 * "same_as" when it continues it): linked as if you had replied to that message, so its quote and
 * chain show it. Your own links are never replaced.
 */
function autoLink(json: string) {
  let entries: { id?: unknown; about?: unknown; same_as?: unknown }[] = []
  try {
    entries = ((JSON.parse(json) as { topics?: unknown }).topics ?? []) as typeof entries
  } catch {
    return
  }
  if (!Array.isArray(entries)) return
  for (const e of entries) {
    const target = typeof e.about === 'string' ? e.about : typeof e.same_as === 'string' ? e.same_as : ''
    if (typeof e.id !== 'string' || !target || target === e.id) continue
    const at = S.turns.findLastIndex(t => t.topicId === e.id && !t.reaction)
    if (at < 0) continue
    const turn = S.turns[at]!
    if (S.kept.links[turn.key]) continue
    // The latest message of that topic before this one (a merged topic keeps its messages' keys).
    const topic = S.kept.board.topics.find(t => t.id === target)
    const earlier = S.turns.slice(0, at).findLast(t => !t.reaction && !t.followUp && (t.topicId === target || topic?.messageKeys.includes(t.key)))
    if (!earlier) continue
    S.kept.links[turn.key] = { key: earlier.key, who: 'me', text: preview(earlier.text, 60), anchor: `me:${earlier.key}`, auto: true }
  }
}

/**
 * The chain of the request a quoted message belongs to, for the note, when that message is from before
 * Claude Code's last compaction or more than CHAIN_FAR of your messages back. Empty otherwise.
 */
/** The most agents the note names. */
const AGENTS_NAMED = 8

function chainFor(q: Quote): string {
  const at = S.turns.findLastIndex(t => t.key === q.key)
  if (at < 0) return ''
  const compactedAt = S.turns.findLastIndex(t => t.compacted)
  const since = S.turns.slice(at + 1).filter(t => !t.reaction && !t.followUp && t.text).length
  const why = at <= compactedAt ? 'compacted' : since >= CHAIN_FAR ? 'far' : undefined
  if (!why) return ''
  // The request: the topic the quoted reply answered, else the quoted message's own.
  const topic = q.topics?.length ? S.kept.board.topics.find(t => t.id === q.topics![0]) : undefined
  const reqKey = topic?.messageKeys[0] ?? S.turns[at]!.key
  const req = S.turns.findLast(t => t.key === reqKey) ?? S.turns[at]!
  const info = requestInfo(req)
  const pieces: { who: 'me' | 'claude'; text: string }[] = []
  for (const t of info.turns) {
    if (info.keys.has(t.key) && !t.reaction && t.text) pieces.push({ who: 'me', text: t.text })
    for (const p of t.parts ?? []) if (p.to.some(id => info.ids.includes(id))) pieces.push({ who: 'claude', text: p.text })
  }
  // The message replied to is quoted already (the request's first message stays, as its start).
  const [first, ...more] = pieces
  const rest = more.filter(p => !(p.who === q.who && p.text.trim() === q.text.trim()))
  return first && (rest.length || !(first.who === q.who && first.text.trim() === q.text.trim())) ? chainNote([first, ...rest], why) : ''
}

/** Where a message written now is from: the reply being written, the view you are in, the images attached. */
const here = (): From => ({ replyTo: S.replyTo, about: S.requestView, job: S.jobView, agent: S.agentView, images: S.images })

/** `about`: the request (turn key) it is part of, as when written inside that request's view. */
/** `agent`: the agent (Agent tool use id) it is about, as when written inside that agent's view. */
/** `deletes`: the app telling Claude to ignore a message you deleted (its topic id). */
/** `from`: where it was written (a held message's, from when you pressed Enter). Without it, the app
 * sends it of its own: from the view you are in, but not the reply or images you are writing, which
 * stay in the box. */
function submit(text: string, opts: { reaction?: string; about?: string; agent?: string; shell?: string; retry?: string[]; deletes?: string } = {}, from?: From) {
  if (!S.claude) start(S.sessionId || undefined)
  const at = from ?? { ...here(), replyTo: null, images: [] }
  const now = Date.now()
  const turn = newTurn(text, now)
  arabicHint(text)
  if (opts.reaction) turn.reaction = opts.reaction
  if (opts.retry) turn.retry = opts.retry
  if (opts.deletes) turn.deletes = opts.deletes
  let hidden: string | undefined
  if (!opts.reaction && !text.startsWith('/')) {
    const reply = at.replyTo
    // Your answer to a question: what it asked is back with Claude at once, not still ✋ until the next
    // reply's tag. Quoting a reply answers its question. A plain message answers the question only when
    // just one was open and the message is not a question itself ("btw, what about…?" answers nothing).
    const quoted = reply?.quotes.flatMap(q => q.topics ?? []) ?? []
    const asked = S.kept.board.topics.filter(t => t.status === 'me')
    const answered = new Set(quoted.length ? quoted : asked.length === 1 && !/\?\s*$/.test(text) ? [asked[0]!.id] : [])
    // Without a quote it is a guess: if the reply's tag doesn't take it up, the question is open again.
    const guess = !quoted.length ? { answerGuessed: true as const } : {}
    S.kept.board = { ...S.kept.board, topics: S.kept.board.topics.map(t => (t.status === 'me' && answered.has(t.id) ? { ...t, status: 'claude' as const, updatedAt: now, ...guess } : t)) }
    if (from) sentFrom.set(turn, { from, reopens: asked.filter(t => answered.has(t.id)).map(t => t.id), heard: [...(S.kept.heard ?? [])], dismissed: [...dismissed], drops: [...(S.kept.drops ?? [])] })
    // Written inside a request you dismissed: it is yours again (Claude isn't told to drop it).
    const inDropped = opts.about ?? at.about
    const home = inDropped ? S.kept.board.topics.find(t => t.dropped && t.messageKeys.includes(inDropped)) : undefined
    if (home) restoreRequest(home.id, false)
    const raised = raiseTopic(S.kept.board, { text, key: turn.key, replyTo: null }, now)
    turn.topicId = raised.topicId
    hidden = flatBrief(raised.board, raised.topicId, reply?.quotes ?? [])
    // Sent while Claude works: Claude Code hands it over at Claude's next step, where it is easy to
    // take in as part of the work and leave unanswered.
    const busyOn = S.turns.filter(x => !x.isDone && !x.reaction && x.topicId).map(x => x.topicId!)
    // Added by the smart queue (or Tab) to the message Claude is on: part of that work, not a request of its own.
    const addTo = at.addTo ? S.turns.findLast(t => t.key === at.addTo && !!t.topicId) : undefined
    if (addTo) {
      hidden = `${hidden}\n${addedNote(addTo.topicId!, preview(addTo.text, 80), raised)}`
      if (!reply?.quotes.length) S.kept.links[turn.key] = { key: addTo.key, who: 'me', text: preview(addTo.text, 60), anchor: `me:${addTo.key}`, added: true }
    } else if (busyOn.length)
      hidden = `${hidden}\n${busyNote(busyOn, raised)}`
    // A reply to a message Claude no longer holds word for word: its request's chain comes along.
    const chain = reply?.quotes.length === 1 ? chainFor(reply.quotes[0]!) : ''
    if (chain) hidden = `${hidden}\n${chain}`
    // Several questions in one message: numbered, so a reply can say which it answers (each is quoted).
    // (Notes sent together are numbered by the note instead.)
    const qs = at.review?.notes ? [] : questionsOf(text)
    if (qs.length) hidden = `${hidden}\nIt asks ${qs.length} things: ${qs.map((q, i) => `${raised.topicId}.${i + 1} "${preview(q, 80)}"`).join('; ')}.`
    // From the review: the parts of the PR it attaches, and nothing else of it (review-ask.ts).
    if (at.review) {
      const seen = seenAdd(at.review.pr.url, at.review.parts.map(p => p.label))
      hidden = `${hidden}\n${askNote(at.review, seen, raised.topicId)}`
      S.kept.reviewAsks = { ...S.kept.reviewAsks, [turn.key]: [...(S.kept.reviewAsks?.[turn.key] ?? []), markOf(at.review, now)].slice(-20) }
      // Asked under a part, in the review: its answer shows there too.
      if (at.review.inline) inlineSent(at.review.inline, turn)
      // Notes sent together: each one's answer shows under it.
      for (const n of at.review.notes?.items ?? []) inlineSent({ pr: at.review.notes!.pr, id: n.id, n: 0 }, turn)
    }
    const about = opts.about ?? at.about
    const req = about ? S.turns.findLast(t => t.key === about) : undefined
    if (req) {
      // Written inside a request: part of it, linked to it, and Claude is told so.
      turn.aboutRequest = req.key
      if (!reply?.quotes.length && !addTo) S.kept.links[turn.key] = { key: req.key, who: 'me', text: preview(req.text, 60) }
      hidden = `${hidden}\nThe user wrote this from inside the view of their request ${req.topicId ?? ''} ("${preview(req.text, 80)}"): it is part of that request (use same_as ${req.topicId ?? 'its topic'} unless it is a new subject). Reply to its id.`
    }
    const job = at.job && !opts.shell ? S.jobs.list.find(j => j.toolId === at.job) : undefined
    if (job) turn.aboutJob = job.toolId
    const shellId = opts.shell ?? at.job
    const sh = shellId ? S.shells.list.find(x => x.id === shellId) : undefined
    if (sh) turn.aboutJob = sh.id
    if (sh) hidden = `${hidden}\nThe user ${opts.shell ? 'sent this with ↻ run again on' : 'wrote this from inside the view of'} your background command "${shellName(sh, 80)}" (${sh.taskId ? `task ${sh.taskId}, ` : ''}${shellState(sh)}; command ${JSON.stringify(preview(sh.command, 120))}${sh.outputFile ? `; output in ${sh.outputFile}` : ''}): it is about that command.`
    // ↻ run again: about the message the command was run for, as a reply to it, and part of its request.
    const runFor = opts.shell && sh ? sh.for.map(k => S.turns.findLast(t => t.key === k && !t.reaction)).findLast(t => !!t) : undefined
    if (runFor && !reply?.quotes.length) {
      S.kept.links[turn.key] = { key: runFor.key, who: 'me', text: preview(runFor.text, 60), anchor: `me:${runFor.key}`, auto: true }
      hidden = `${hidden}\nThe command was run for the user's message${runFor.topicId ? ` ${runFor.topicId}` : ''} ("${preview(runFor.text, 80)}"): this is part of that request${runFor.topicId ? ` (use same_as ${runFor.topicId})` : ''}.`
    }
    const sysAt = at.job.startsWith('sys:') ? sysJobs.find(at.job.slice(4)) : undefined
    if (sysAt) {
      turn.aboutJob = at.job
      hidden = `${hidden}\nThe user wrote this from inside the view of an entry of the system's own scheduler (not Claude Code's): ${sysAt.kind === 'cron' ? `their crontab's line ${sysAt.lineNo}, ${JSON.stringify((sysAt.line ?? '').slice(0, 300))}` : `the launch agent ${sysAt.label} (${sysAt.file})`}: it is about that entry.`
    }
    if (job) hidden = `${hidden}\nThe user wrote this from inside the view of your scheduled job ${job.id} (${job.kind === 'wakeup' ? 'ScheduleWakeup' : job.kind === 'remote' ? 'RemoteTrigger' : `CronCreate "${job.cron ?? ''}"`}, ${stateLabel(job)}; prompt "${preview(job.prompt, 120)}"): it is about that job.`
    const inside = opts.agent ? S.agents.get(opts.agent) : at.agent ? S.agents.get(at.agent) : undefined
    if (inside) {
      turn.aboutAgent = inside.id
      hidden = `${hidden}\nThe user wrote this from inside the view of your agent ${who(inside, S.agents.values())}, "${inside.name}" (${stateWords(inside)}; Agent tool use ${inside.id}${inside.taskId ? `, agent id ${inside.taskId}` : ''}): it is about that agent's work. If they want the agent itself to go on, continue it (SendMessage to it, when you can); otherwise answer or do it yourself.`
    }
    // The names the panel gives your agents, so "ask Jake" means something.
    // At most the AGENTS_NAMED newest, so a session with many agents keeps the note short.
    const named = [...S.agents.values()].filter(a => a.state === 'running' || Date.now() - (a.endedAt ?? 0) < 30 * 60_000).slice(-AGENTS_NAMED)
    if (named.length && !inside) hidden = `${hidden}\nThe app shows your agents by these names: ${named.map(a => `${who(a, S.agents.values())} = "${preview(a.name, 50)}" (${stateWords(a)}; Agent tool use ${a.id}${a.taskId ? `, agent id ${a.taskId}` : ''})`).join('; ')}.`
    S.kept.board = raised.board
    const first = reply?.quotes[0]
    if (first) S.kept.links[turn.key] = { key: first.key, who: first.who, text: preview(first.text, 60), ...(first.anchor ? { anchor: first.anchor } : {}), ...(reply!.quotes.length > 1 ? { more: reply!.quotes.length - 1, all: reply!.quotes.map(q => ({ anchor: q.anchor ?? `${q.who}:${q.key}`, text: preview(q.text, 120) })) } : {}) }
    if (dismissed.length) {
      hidden += `\nThe user dismissed your question${dismissed.length > 1 ? 's' : ''} on ${dismissed.join(', ')} without answering: don't wait for an answer, and ask again only if it still matters.`
      dismissed = []
    }
    // Requests you dismissed from Not started (and haven't brought back): Claude drops them.
    const drops = (S.kept.drops ?? []).flatMap(id => {
      const t = S.kept.board.topics.find(x => x.id === id)
      return t?.dropped ? [{ id, title: t.title }] : []
    })
    if (drops.length) hidden += `\n${droppedNote(drops)}`
    if (S.kept.drops) delete S.kept.drops
    if (S.kept.heard?.length) {
      hidden += `\nSince your last reply the user reacted: ${S.kept.heard.map(h => h.text).join('; ')}. Mention it only if it matters.`
      S.kept.heard = []
    }
  }
  // Sent while Claude works: Claude Code folds it into the running turn, so the earlier open
  // turns stop here (their steps stay with them) and the rest of the work shows under this one.
  // With Claude Code's echoes, that happens when it takes the message in (see 'received'): a message
  // sent as Claude writes its last words is run as a turn of its own instead. Without, at its next
  // event (see foldLater).
  if (S.turns.some(x => !x.isDone)) turn.queued = true
  if (!echoes && S.turns.some(x => !x.isDone)) foldLater.push({ turn, at: now })
  S.turns.push(turn)
  S.isWorking = true
  S.chatScroll = 0
  // The images its text still names ([image N]) go with it.
  const images = at.images.filter((_, i) => text.includes(`[image ${i + 1}]`)).flatMap(img => {
    try {
      return [{ media: img.media, data: readFileSync(img.path).toString('base64') }]
    } catch {
      return []
    }
  })
  // Kept by its turn key, so a click on its [image N] opens the file it was sent from, on resume too.
  if (images.length) S.kept.images = { ...S.kept.images, [turn.key]: at.images.map(i => i.path) }
  logSend('sent', { topic: turn.topicId, text, ...(hidden ? { note: hidden } : {}), ...(images.length ? { images: images.length } : {}) })
  // On its way: sending, sent once written, received when Claude Code echoes it back.
  turn.uuid = randomUUID()
  turn.delivery = 'sending'
  S.claude!.send(text, hidden, images, turn.uuid, () => {
    if (turn.delivery !== 'sending') return
    turn.delivery = 'sent'
    draw()
  })
  statusSoon()
  if (S.isDemo && !opts.reaction && !text.startsWith('/')) demoAgents(turn)
  // It names a PR (not asked from the review, which shows it already): gh looks it up, after it went.
  if (!opts.reaction && !opts.retry && !opts.deletes && !opts.shell && !text.startsWith('/') && !at.review) reviewHint(turn, text)
  keep()
  draw()
}

// ---- Holding a message back: a few seconds to take it back, and while Claude works ----------
// Once a message is written to Claude Code's stdin it is Claude Code's. So the app holds each one
// back first: for the hold time (/hold), to ✎ edit or ✕ delete it; and, while Claude works, until
// Claude's turn ends (/queue), because Claude tends to ignore a message Claude Code folds into a
// running turn. Then it goes as a turn of its own, one per turn, oldest first. A message about the
// running work goes as soon as its hold is over, to steer it. Slash commands, reactions and the
// app's own buttons go at once.

/** A held message's key in the panel's list, and its anchor in the chat (`me:` + it). */
const heldKey = (h: Held) => `held-${h.id}`

/** Holds a message back until `until` (and, when it must, until Claude is free). */
function holdBack(text: string, from: From, until: number): Held {
  const h: Held = { id: randomUUID(), text, from, at: Date.now(), until }
  h.timer = setTimeout(pump, Math.max(0, until - Date.now()))
  S.held.push(h)
  return h
}

/** Enter on a message: held back for the hold time (and Claude's turn), or sent at once. */
function sendTyped(text: string) {
  S.awayMark = undefined
  // Tests only (CLUED_TEST_CRASH): this exact message makes the app fail 3 seconds later, as a bug in it would.
  if (process.env.CLUED_TEST_CRASH && text === process.env.CLUED_TEST_CRASH) setTimeout(() => { throw new Error('a test crash') }, 3000)
  const from = here()
  // Gone to the chat from the review: a message about the PR (nothing of it attached).
  if (S.reviewBack && !from.about && !from.job && !from.agent) from.review = { pr: S.reviewBack.pr, title: '', parts: [] }
  // The reply and the images go with this message: the box starts afresh.
  S.replyTo = null
  S.images = []
  queueSend(text, from)
}

/** A message on its way: held for the hold time (and Claude's turn, when it must wait), then sent. */
function queueSend(text: string, from: From) {
  S.chatScroll = 0
  // Never before one held earlier: they go in the order you wrote them.
  const ms = holdMs()
  const h = holdBack(text, from, Math.max(Date.now() + ms, ...S.held.map(x => x.until)))
  askSmart(h)
  pump()
  if (S.held.includes(h)) logSend('held', { text, ms, ...(waitsForClaude(h) ? { queued: true } : {}) })
  draw()
}

// ---- The smart queue: a message that belongs to the work Claude is on goes into it --------------
// While Claude works on a message of yours, one you send that corrects it, adds to it or narrows it
// ("actually…", "also do X", "قصدي…") goes into the running turn as soon as its hold is over; a new
// request waits in queue as before. Its first words tell the obvious ones; Haiku, asked as you press
// Enter, tells the rest within the hold (smart-queue.ts). No answer in time, or any doubt: in queue.
// Tab (or a click) moves a message either way while it can still move.

/** Your messages Claude is working on now, oldest first (none being only sent, a reaction or a command). */
const runningMine = () => S.turns.filter(t => !t.isDone && !waiting(t) && !t.reaction && !t.retry && !t.deletes && !!t.topicId && !t.text.startsWith('/'))

/** Whether a message sent now could go into the running work: the smart queue is on, and Claude is on a message of yours. */
const smartApplies = () => smartOn() && queueOn() && S.isWorking && runningMine().length > 0

/** Starts the classification of a held message sent while Claude works (at Enter, during its hold). */
function askSmart(h: Held) {
  if (!smartApplies() || steers(h.from)) return
  const on = runningMine()
  const last = on.at(-1)!
  const now = Date.now()
  const s: Smart = { started: now, on: last.key }
  const fast = fastPath(h.text, now - last.at)
  if (fast) s.fast = fast
  h.smart = s
  // Told by its first words, and nothing to wait for: no need to ask Haiku.
  if (fast && h.until <= now) return
  void smart.classify(on.map(t => t.text), h.text, doingNow().split(' · ').slice(0, 2).join(' · '), SMART_TIMEOUT_MS).then(o => {
    s.haiku = o
    if (S.held.includes(h)) {
      pump()
      draw()
    }
    logSend('smart', { ...smart.counts })
  })
}

/**
 * Where a held message whose hold is over goes, while Claude works: the message (turn key) it is added
 * to, or undefined to wait in queue. Asks again at the time-out when Haiku hasn't answered yet.
 */
function addTarget(h: Held): string | undefined {
  if (h.choice === 'own' || !smartOn()) return undefined
  const on = runningMine()
  if (!on.length) return undefined
  const key = h.smart?.on ?? on.at(-1)!.key
  // Claude has finished the message it was about (and is on another): it waits as any other would.
  if (!on.some(t => t.key === key)) return undefined
  if (h.choice === 'add') return key
  const d = decide(h.smart, Date.now())
  if (d === 'wait') {
    clearTimeout(h.timer)
    h.timer = setTimeout(pump, Math.max(10, h.smart!.started + SMART_TIMEOUT_MS - Date.now()))
    return undefined
  }
  if (d === 'queue') {
    // Decided: in queue it stays (an answer coming later changes nothing), until you move it.
    h.choice = 'own'
    return undefined
  }
  return key
}

/** ↪ add to current (Tab, or a click) on a held message: into the running turn, as part of the message Claude is on. */
function addHeld(h: Held) {
  const on = runningMine()
  if (!S.isWorking || !on.length) return toast('Claude isn\'t working on a message of yours now: it goes as it is.')
  if (!takeHeld(h)) return
  h.choice = 'add'
  sendAdded(h, h.smart?.on && on.some(t => t.key === h.smart!.on) ? h.smart.on : on.at(-1)!.key)
}

/** A held message sent into the running turn as an addition to message `key`. */
function sendAdded(h: Held, key: string) {
  const how = h.choice === 'add' ? 'tab' : h.smart?.haiku === 'related' ? 'haiku' : 'fast'
  if (how === 'tab') smart.counts.tab++
  if (how === 'fast') smart.counts.fast++
  logSend('added', { how })
  submit(h.text, {}, { ...h.from, addTo: key })
}

/**
 * ↪ send as its own turn instead (Tab, or a click) on a message the smart queue added to the running
 * turn that Claude hasn't taken in yet: Claude Code drops it from its queue, and it waits in queue for
 * a turn of its own. Too late (Claude has it): it stays where it is.
 */
function ownTurn(turn: Turn) {
  const claude = S.claude
  if (!claude || turn.delivery !== 'sent' || turn.deleting || !turn.uuid || !turn.topicId) return
  turn.deleting = true
  claude.cancelQueued(turn.uuid, cancelled => {
    delete turn.deleting
    if (S.claude !== claude || !S.turns.includes(turn)) return draw()
    if (!cancelled) return toast('Claude already has it: it stays with the message it was added to.')
    const from = withdraw(turn, false)
    smart.counts.tab++
    const h = holdBack(turn.text, { ...from, addTo: undefined }, Date.now())
    h.choice = 'own'
    logSend('own-turn', {})
    pump()
    toast('It waits in queue for a turn of its own.')
    draw()
  })
  draw()
}

/** The newest message Tab can move: one held while Claude works (it adds it), or one added that Claude hasn't taken in (it takes it out). */
function tabTarget(): { held: Held } | { turn: Turn } | undefined {
  if (S.isWorking && runningMine().length) {
    const h = S.held.findLast(x => !steers(x.from) && queueOn())
    if (h) return { held: h }
  }
  const turn = S.turns.findLast(t => !!S.kept.links[t.key]?.added && t.delivery === 'sent' && !t.deleting && !t.isDone)
  return turn ? { turn } : undefined
}

/** Whether a held message goes into the running work when its hold ends, as things stand now. */
function leansAdd(h: Held): boolean {
  if (h.choice) return h.choice === 'add'
  return S.isWorking && smartOn() && queueOn() && decide(h.smart, Date.now()) === 'related' && runningMine().some(t => t.key === h.smart!.on)
}

/** Kept for a turn of its own: Tab (or a click) on a held message about to be added. */
function keepOwn(h: Held) {
  h.choice = 'own'
  smart.counts.tab++
  toast('It waits in queue for a turn of its own.')
  draw()
}

/** Tab in the box (no command list open): moves the newest message it can (tabTarget). False: none. */
function tabMove(): boolean {
  const t = tabTarget()
  if (!t) return false
  if ('turn' in t) ownTurn(t.turn)
  else if (leansAdd(t.held)) keepOwn(t.held)
  else addHeld(t.held)
  draw()
  return true
}

/**
 * About the work going on now, so it goes without waiting for the turn to end: a reply to a message
 * or reply part of the running turn or of its topics, or written inside the view of that request, of
 * Claude's live work or of a running agent (to continue it).
 */
function steers(from: From): boolean {
  if (from.agent === MAIN) return true
  if (from.agent && S.agents.get(from.agent)?.state === 'running') return true
  const running = S.turns.filter(t => !t.isDone && !waiting(t))
  const keys = new Set(running.flatMap(t => [t.key, ...(t.followUp ?? [])]))
  const topics = new Set<string>()
  for (const t of S.turns) if (keys.has(t.key) && t.topicId) topics.add(t.topicId)
  for (const t of S.kept.board.topics) if (topics.has(t.id) || t.messageKeys.some(k => keys.has(k))) topics.add(t.id)
  const isRunning = (key: string, ids: readonly string[] = []) => keys.has(key) || ids.some(id => topics.has(id)) || topics.has(S.turns.findLast(t => t.key === key)?.topicId ?? '')
  return !!from.replyTo?.quotes.some(q => isRunning(q.key, q.topics)) || (!!from.about && isRunning(from.about))
}

/** A held message that, its hold over, still waits: Claude is working and it isn't about that work. */
const waitsForClaude = (h: Held) => queueOn() && S.isWorking && !steers(h.from)
/** In queue as you see it: waiting for Claude, and not about to go into its work (the smart queue). */
const inQueueNow = (h: Held) => waitsForClaude(h) && !leansAdd(h)

/**
 * Sends the held messages whose time has come, oldest first: each at the end of its hold, unless it
 * waits for Claude (then the first of those goes once Claude's turn ends, and the next one waits for
 * the turn that one starts). Runs as a hold ends and after each of Claude Code's events.
 */
function pump() {
  if (quitting) return
  const now = Date.now()
  let isSent = false
  for (const h of [...S.held]) {
    if (h.until > now) {
      // Its timer can fire a millisecond before Date.now() gets to `until` (the timer keeps its own
      // clock): set it again for what is left, or the message would wait for Claude's next event.
      clearTimeout(h.timer)
      h.timer = setTimeout(pump, h.until - now)
      break
    }
    if (waitsForClaude(h)) {
      const key = addTarget(h)
      if (!key) continue
      takeHeld(h)
      sendAdded(h, key)
      isSent = true
      continue
    }
    takeHeld(h)
    submit(h.text, {}, h.from)
    isSent = true
  }
  if (isSent) draw()
}

/** ➤ send now on a message waiting for Claude: it goes at once, into the running turn. */
function sendHeldNow(h: Held) {
  if (!takeHeld(h)) return
  submit(h.text, {}, h.from)
}

/**
 * Quitting, /reload or another session: the held messages that would go now go now (rather than be
 * lost), and those waiting for Claude to finish its turn stay held: kept with the session, they come
 * back held when the app opens it again (after /reload, at once) and go from there. Sending those
 * now would put them into the turn Claude Code is about to stop, where Claude would not answer them.
 */
function parkHeld() {
  const wait: Held[] = []
  for (const h of S.held.splice(0)) {
    clearTimeout(h.timer)
    if (waitsForClaude(h)) wait.push(h)
    else submit(h.text, {}, h.from)
  }
  if (wait.length) S.kept.held = [...(S.kept.held ?? []), ...wait.map(h => ({ text: h.text, from: h.from }))]
}

/** The held messages a session kept when the app last closed it: held again, after a fresh hold. */
function unparkHeld() {
  const kept = S.kept.held ?? []
  delete S.kept.held
  for (const k of kept) holdBack(k.text, k.from as From, Date.now() + holdMs())
}

/** Takes a held message off the list: it will not go. */
function takeHeld(h: Held): boolean {
  const at = S.held.indexOf(h)
  if (at < 0) return false
  S.held.splice(at, 1)
  clearTimeout(h.timer)
  return true
}

/** ✕ delete on a held message: gone, as if never sent (no turn, no topic, nothing to Claude). */
function dropHeld(h: Held) {
  if (!takeHeld(h)) return
  logSend('deleted', { text: h.text, held: true })
  toast('Deleted. It never went to Claude.')
}

/**
 * ✎ edit (or Ctrl+Z) on a held message: back in the input box as it was when you pressed Enter, with
 * its images, what it replied to and the view it was written in. Text already in the box goes after
 * it, its images numbered after the held message's.
 */
function editHeld(h: Held) {
  if (!takeHeld(h)) return
  putBack(h.text, h.from)
  logSend('edit', { text: h.text, held: true })
  draw()
}

/** A message taken back: in the box as you wrote it (see editHeld), the cursor at its end. */
function putBack(text: string, from: From) {
  const n = from.images.length
  const rest = n ? S.text.replace(/\[image (\d+)\]/g, (_, d: string) => `[image ${Number(d) + n}]`) : S.text
  S.images = [...from.images, ...S.images]
  S.text = rest.trim() ? `${text}\n${rest}` : text
  S.cursor = text.length
  S.historyAt = -1
  const quotes = [...(from.replyTo?.quotes ?? []), ...(S.replyTo?.quotes ?? [])].filter((q, i, all) => all.findIndex(x => x.key === q.key && x.anchor === q.anchor) === i)
  S.replyTo = quotes.length ? { quotes } : null
  if (from.about || from.agent || from.job) {
    if (!S.agentView && !S.requestView && !S.jobView) S.mainScroll = S.chatScroll
    S.requestView = from.about
    S.agentView = from.agent
    S.jobView = from.job
  }
}

/**
 * What a message you wrote changed as it went to Claude Code, to undo if it is taken back: where it
 * was written, the questions it answered, and the reactions and dismissals its note carried.
 */
const sentFrom = new WeakMap<Turn, { from: From; reopens: string[]; heard: NonNullable<Kept['heard']>; dismissed: string[]; drops: string[] }>()

/** Your newest message: a turn you wrote and sent (not a reaction, a command or the app's own). */
const lastSent = () => S.turns.findLast(t => sentFrom.has(t))

/** The message Already-with-Claude was said for, so ↑ says it once. */
let toldLate = ''

/**
 * ↑ in an empty box, or Ctrl+Z: your newest message back in the box to edit, while it can still be
 * taken back. A held one (in its hold, or in queue for Claude) at once, as ✎ edit does. One written
 * to Claude Code but not taken in yet (✓ sent) when Claude Code drops it from its queue
 * (cancel_async_message): then it is gone as if never sent, its turn and topic too. False: none can
 * be (`sayLate`: say so, once, if it went only seconds ago).
 */
function takeBack(sayLate = false): boolean {
  const h = S.held.at(-1)
  if (h) {
    editHeld(h)
    toast('Took back your message: edit it and press Enter.')
    return true
  }
  const turn = lastSent()
  const claude = S.claude
  if (turn && echoes && claude && turn.delivery === 'sent' && !turn.deleting && !turn.deleted && turn.uuid && turn.topicId) {
    turn.deleting = true
    claude.cancelQueued(turn.uuid, cancelled => {
      delete turn.deleting
      if (S.claude !== claude || !S.turns.includes(turn)) return draw()
      if (!cancelled) return toast('Already with Claude: can\'t be edited.')
      withdraw(turn)
      toast('Took back your message: edit it and press Enter.')
    })
    draw()
    return true
  }
  if (sayLate && turn && turn.key !== toldLate && Date.now() - turn.at < LATE_MS) {
    toldLate = turn.key
    toast('Already with Claude: can\'t be edited.')
  }
  return false
}

/** Within this long of sending, ↑ says why it can't take a message back. */
const LATE_MS = 5000

/**
 * A message Claude Code dropped before Claude read it, taken back: no turn, no topic, back in the box
 * (`back`; otherwise only gone, its From returned to send it again).
 */
function withdraw(turn: Turn, back = true): From {
  const was = sentFrom.get(turn)!
  const id = turn.topicId!
  S.turns.splice(S.turns.indexOf(turn), 1)
  S.isWorking = S.turns.some(t => !t.isDone)
  const b = S.kept.board
  // Its topic number goes to the next message, as if this one never was (when none came since).
  S.kept.board = {
    ...b,
    topics: b.topics.filter(t => t.id !== id).map(t => {
      if (!was.reopens.includes(t.id) || t.status !== 'claude') return t
      const { answerGuessed: _, ...open } = t
      return { ...open, status: 'me' as const }
    }),
    turnTopics: b.turnTopics.filter(x => x !== id),
    nextTopic: `T${b.nextTopic - 1}` === id ? b.nextTopic - 1 : b.nextTopic,
  }
  delete S.kept.links[turn.key]
  if (S.kept.images?.[turn.key]) S.kept.images = Object.fromEntries(Object.entries(S.kept.images).filter(([k]) => k !== turn.key))
  dismissed = [...was.dismissed, ...dismissed]
  const drops = [...new Set([...was.drops, ...(S.kept.drops ?? [])])]
  if (drops.length) S.kept.drops = drops
  S.kept.heard = [...was.heard, ...(S.kept.heard ?? [])]
  if (back) {
    putBack(turn.text, was.from)
    logSend('edit', { topic: id, text: turn.text, how: 'withdrawn' })
  }
  keep()
  draw()
  return was.from
}

/**
 * ✕ delete on a message written to Claude Code that it hasn't taken in yet (✓ sent, not ✓✓). Claude
 * Code can drop a message from its queue (its cancel_async_message control request): then Claude
 * never sees it. When that comes too late (Claude Code took it in meanwhile), or this Claude Code
 * can't, the message is already Claude's: the app tells Claude, in a short note sent right behind
 * it, to ignore it. Either way it shows as deleted and leaves the panel. `quiet`: no toast (the
 * Not started section says what happened).
 */
function unsend(turn: Turn, quiet = false) {
  const claude = S.claude
  if (turn.delivery !== 'sent' || turn.deleting || turn.deleted || !turn.uuid || !turn.topicId || !claude) return
  turn.deleting = true
  logSend('delete', { topic: turn.topicId, text: turn.text })
  claude.cancelQueued(turn.uuid, cancelled => {
    delete turn.deleting
    // Another session since (/clear, /resume): this message is gone from the chat anyway.
    if (S.claude !== claude || !S.turns.includes(turn)) return draw()
    if (cancelled) {
      turn.deleted = 'withdrawn'
      delete turn.delivery
      delete turn.queued
      turn.isDone = true
    } else {
      turn.deleted = 'told'
      submit(deletedPrompt(turn.topicId!, turn.text), { reaction: '✕', deletes: turn.topicId! })
    }
    logSend('deleted', { topic: turn.topicId, how: turn.deleted })
    // Nothing more to do on it, for Claude or for you.
    S.kept.board = { ...S.kept.board, topics: S.kept.board.topics.map(t => (t.id === turn.topicId ? { ...t, status: 'done' as const, updatedAt: Date.now() } : t)) }
    keep()
    if (!quiet) toast(cancelled ? 'Deleted. Claude Code dropped it before Claude read it.' : 'Deleted. It had reached Claude Code, so Claude was told to ignore it.')
    else draw()
  })
  draw()
}

// ---- /demo: fake agents, to see how the panel shows them -----------------------------

const DEMO = [
  { name: 'Explore the codebase', type: 'Explore', steps: ['Searched for useAuth', 'Read src/auth/session.ts', 'Read src/auth/token.ts', 'Searched for refreshToken', 'Read src/api/client.ts'] },
  { name: 'Review the diff', type: 'code-reviewer', steps: ['Ran git diff', 'Read app/panel.ts', 'Read app/main.ts', 'Searched for TODO'] },
  { name: 'Run the test suite', type: 'general-purpose', steps: ['Ran npm test', 'Read test/panel.test.ts', 'Ran npm test -- panel'] },
  { name: 'Check the docs', type: 'web-fetch', steps: ['Fetched docs.example.com/api', 'Fetched docs.example.com/limits'] },
  { name: 'Plan the refactor', type: 'Plan', steps: ['Read app/chat.ts', 'Read app/inbox.ts', 'Updated the plan'] },
]
let demoAt = 0

/** One or two fake agents on this message: they step through made-up work, then finish (one may fail). */
function demoAgents(turn: Turn) {
  const count = 1 + (demoAt % 2)
  for (let k = 0; k < count; k++) {
    const d = DEMO[demoAt++ % DEMO.length]!
    const id = `demo-${crypto.randomUUID()}`
    const prompt = `${d.name} for the user's message: “${preview(turn.text, 80)}”. Report what you find in a few bullet points. (demo)`
    const a: Agent = {
      id, name: d.name, type: d.type, isBackground: false, for: [turn.key], startedAt: Date.now(), state: 'running', steps: 0, last: '',
      prompt,
      log: [{ text: `I'll start by looking around. (demo)` }],
      tasks: [firstTask({ description: d.name, prompt }, Date.now(), [turn.key], id)],
    }
    S.agents.set(id, a)
    const every = 2500 + Math.random() * 2500
    const tick = setInterval(() => {
      if (a.steps < d.steps.length) {
        a.last = d.steps[a.steps]!
        a.log.push({ step: { tool: { id: `${id}-${a.steps}`, name: 'Demo', input: { step: a.last } }, result: `(demo) ${a.last}: ok` } })
        a.steps++
      } else {
        a.result = `**${d.name}** (demo)\n\n${d.steps.map(x => `- ${x}: nothing unusual`).join('\n')}`
        clearInterval(tick)
        endRun(a, demoAt % 4 === 0 && k === 1 ? 'failed' : 'done', Date.now())
      }
      draw()
    }, every)
  }
  draw()
}

// ---- Replies and reactions ---------------------------------------------------------

/**
 * Replies to a message. Claude's reply parts can be gathered: while you are replying to some,
 * ↩ on another adds it (a second click takes it out), and `parts` adds all of an answer's parts.
 */
function replyTo(who: 'me' | 'claude', t: Turn, parts?: number[]) {
  if (who === 'me' || !parts) {
    S.replyTo = { quotes: [{ who, text: who === 'me' ? t.text : stripMarks(t.answer ?? ''), key: t.key, anchor: `${who}:${t.key}` }] }
    return draw()
  }
  const quotes = (S.replyTo?.quotes ?? []).filter(q => q.who === 'claude' && q.anchor?.startsWith('part:'))
  const add = parts.map(i => ({ who, text: t.parts?.[i]?.text ?? '', key: t.key, anchor: `part:${partId(t, i)}`, topics: t.parts?.[i]?.to ?? [] }))
  const isAll = parts.length > 1
  const has = (a: string) => quotes.some(q => q.anchor === a)
  const next = isAll ? [...quotes.filter(q => !add.some(x => x.anchor === q.anchor)), ...add] : has(add[0]!.anchor) ? quotes.filter(q => q.anchor !== add[0]!.anchor) : [...quotes, add[0]!]
  S.replyTo = next.length ? { quotes: next } : null
  draw()
}

/**
 * ↩ answer on Claude's question (or a click on it under Waiting on you): a reply to that part, quoting
 * its question, so the answer is attributed to it as any reply is. The keyboard goes to the message box.
 */
function answerQuestion(t: Turn, i: number) {
  const part = t.parts?.[i]
  const text = part?.text ?? stripMarks(t.answer ?? '')
  if (S.search) endSearch()
  S.replyTo = { quotes: [{ who: 'claude', text: questionOf(text) ?? text, key: t.key, anchor: `part:${partId(t, i)}`, topics: part?.to ?? [] }] }
  draw()
}

/** A question under Waiting on you, by its part id: the chat goes to it, and your answer starts. */
function answerPart(id: string) {
  openPart(id)
  for (const t of S.turns) {
    const i = (t.parts ?? []).findIndex((_, j) => partId(t, j) === id)
    if (i >= 0) return answerQuestion(t, i)
  }
}

/** The replies you read last, newest first (in the order you read them). */
function readList(): PartRef[] {
  const byId = new Map<string, PartRef>()
  for (const turn of S.turns)
    (turn.parts ?? []).forEach((part, index) => {
      const id = partId(turn, index)
      byId.set(id, { id, turn, index, part, preview: preview(part.text) })
    })
  const out: PartRef[] = []
  const ids = [...S.read]
  for (let i = ids.length - 1; i >= 0 && out.length < 50; i--) {
    const r = byId.get(ids[i]!)
    if (r && S.read.has(r.id)) out.push(r)
  }
  return out
}

/** A message whose reply went missing: asks Claude, quoting it, to write that reply again. */
function askAgain(t: Turn) {
  const id = t.topicId ?? S.kept.board.topics.find(x => x.messageKeys.includes(t.key))?.id
  // A reply to that message; the reply and images in the box stay there.
  const from = { ...here(), replyTo: { quotes: [{ who: 'me' as const, text: t.text, key: t.key, anchor: `me:${t.key}` }] }, images: [] }
  submit(`Your reply to this message${id ? ` (${id})` : ''} never reached the app: it shows no answer. Please write that reply again${id ? `, as a part starting with <<reply ${id}>>` : ''}.`, {}, from)
  draw()
}

/**
 * Your reaction on Claude's reply (or one part of it), or a second click taking it back. It shows on
 * the reply at once, and the status line says what comes of it: a yes, a no or ❓ goes to Claude now;
 * anything else Claude hears of with your next message (see reactionSignal).
 */
function react(t: Turn, emoji: string, part?: number) {
  // On one reply part: its own reactions, and Claude hears which part.
  const p = part != null ? t.parts?.[part] : undefined
  const id = p ? `part:${partId(t, part!)}` : `claude:${t.key}`
  // A reply in one part: its reaction may be kept on that part (given while Claude was still writing).
  const one = !p && t.parts?.length === 1 ? `part:${partId(t, 0)}` : ''
  const list = S.kept.reactions[id] ?? []
  const mine = (k: string) => !!S.kept.reactions[k]?.some(r => r.emoji === emoji && r.by === 'me')
  if (mine(id) || (one && mine(one))) {
    for (const k of [id, one].filter(Boolean)) if (S.kept.reactions[k]) S.kept.reactions[k] = S.kept.reactions[k]!.filter(r => !(r.emoji === emoji && r.by === 'me'))
    // Not told yet: Claude never hears of it.
    const pending = !!S.kept.heard?.some(h => (h.id === id || h.id === one) && h.emoji === emoji)
    if (pending) S.kept.heard = S.kept.heard!.filter(h => !((h.id === id || h.id === one) && h.emoji === emoji))
    keep()
    return toast(takenBackStatus(emoji, pending))
  }
  S.kept.reactions[id] = [...list, { emoji, by: 'me' }]
  const busy = S.isWorking
  const answer = p ? p.text : t.answer ?? ''
  // The topics it answers: a part's, or for the whole reply those of its parts (a reply Claude wrote
  // by itself, after an agent or a command, answers no message of its own) and of the message it answers.
  const to = p ? p.to : (t.parts ?? []).flatMap(x => x.to)
  const topics = S.kept.board.topics.filter(x => to.includes(x.id) || x.messageKeys.includes(t.key) || x.messageKeys.some(k => S.turns.some(m => m.key === k && m.topicId && to.includes(m.topicId))))
  const asking = /\?\s*$/.test(stripMarks(answer).trim()) || topics.some(x => x.status === 'me')
  const signal = reactionSignal(emoji, asking)
  if (signal === 'fyi') S.kept.heard = [...(S.kept.heard ?? []), { id, emoji, text: `${emoji} on your message “${preview(answer, 60)}”` }]
  else {
    for (const x of topics) x.status = 'claude'
    // A 👎 on a message the user liked before takes that like back; on any other it says no to this one alone.
    const liked = signal === 'stop' ? [...list, ...(one ? S.kept.reactions[one] ?? [] : [])].find(r => r.by === 'me' && YES.includes(r.emoji))?.emoji : undefined
    submit(reactionPrompt(signal, emoji, answer, topics.map(x => x.id), { asking, ...(liked ? { liked } : {}) }), { reaction: emoji })
    // The reaction is a message about that reply: kept as a link, so Claude's answer to it quotes it.
    const sent = S.turns.at(-1)
    if (sent?.reaction) S.kept.links[sent.key] = { key: t.key, who: 'claude', text: preview(answer, 60), anchor: id.startsWith('part:') ? id : `claude:${t.key}` }
  }
  keep()
  // While Claude works, what is sent now reaches it at its next step.
  toast(reactionStatus(emoji, signal, { asking, busy }))
}

// ---- Saved messages ---------------------------------------------------------------------

/** Saves a message to get back to later, or unsaves it; kept with the session, so a resume has it. */
function saveMessage(anchor: string, who: 'me' | 'claude', text: string) {
  const was = !!S.kept.saved?.some(x => x.anchor === anchor)
  S.kept.saved = toggleSaved(S.kept.saved ?? [], { anchor, who, text: stripMarks(text), at: Date.now() })
  keep()
  toast(was ? 'Unsaved.' : "Saved: it is under ★ in the panel's tab row.")
  draw()
}

/** A click on a saved message: the chat goes to it (in Main, when this view hides it). */
function openSaved(anchor: string) {
  if (anchor.startsWith('part:')) return openPart(anchor.slice(5))
  const turn = S.turns.findLast(t => `me:${t.key}` === anchor)
  if (turn) return jumpTo(turn)
  toast('That message is no longer in this chat.')
}

function jump(anchor: string) {
  const at = S.anchors[anchor]
  if (at == null) return toast('That message is hidden by this view. Show Main to see it.')
  // Put it a third of the way down the chat.
  S.chatScroll = Math.max(0, S.chatTotal - at - Math.floor(S.chatRows * 2 / 3))
  draw()
}

// ---- Status line (your own statusLine command, fed what Claude Code would feed it) --------

/**
 * The statusLine command, effort level and model from your settings (the nearest file that sets
 * each). The effort is Claude Code's own once it says (get_settings), and what /model sets after.
 */
let effortLevel = ''
let settingsModel = ''
const statusCommand = (() => {
  for (const f of [`${cwd}/.claude/settings.local.json`, `${cwd}/.claude/settings.json`, `${claudeHome()}/settings.json`]) {
    try {
      const s = JSON.parse(readFileSync(f, 'utf8'))
      if (!effortLevel && typeof s.effortLevel === 'string') effortLevel = s.effortLevel
      if (!settingsModel && typeof s.model === 'string') settingsModel = s.model
    } catch {}
  }
  for (const f of [`${cwd}/.claude/settings.local.json`, `${cwd}/.claude/settings.json`, `${claudeHome()}/settings.json`]) {
    try {
      const s = JSON.parse(readFileSync(f, 'utf8'))
      if (s.statusLine?.command) return String(s.statusLine.command)
    } catch {}
  }
  return ''
})()

const modelName = (id: string) => {
  const m = id.match(/claude-(\w+)-(\d+)-(\d+)/)
  return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}.${m[3]}` : id || '—'
}

let statusBusy = false
let statusAgain = false
let statusTimer: NodeJS.Timeout | undefined
/** Runs the status line again soon: at most once a second, like Claude Code on each update. */
function statusSoon() {
  if (statusTimer) return
  statusTimer = setTimeout(() => {
    statusTimer = undefined
    refreshStatus()
  }, 1000)
}
// And now and then with nothing happening, for the clock and the "ago" times it shows.
setInterval(() => refreshStatus(), 15_000).unref()
// ---- Permission mode ------------------------------------------------------------------

/** The modes Claude Code started in, reported, or switched to: they stay in the cycle. */
const seenModes = new Set<string>()
/** The modes Claude Code refused this session (auto off for this account…): Shift+Tab passes them by. */
const refusedModes = new Set<string>()
/** Claude Code was launched so that bypassPermissions can be turned on (clued passes these flags through). */
const mayBypass = () => passArgs.includes('--allow-dangerously-skip-permissions') || passArgs.includes('--dangerously-skip-permissions')
/** A mode Claude Code is in now: it can be, so it joins the cycle again. */
function modeIs(mode: string) {
  S.permissionMode = mode
  if (!mode) return
  seenModes.add(mode)
  refusedModes.delete(mode)
}
const MODE_ORDER = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions', 'dontAsk']
const MODES: Record<string, { label: string; fg: number }> = {
  default: { label: '⏵ default mode: asks before edits and commands', fg: C.gray },
  acceptEdits: { label: '⏵⏵ accept edits on', fg: C.magenta },
  plan: { label: '⏸ plan mode on', fg: C.cyan },
  auto: { label: '⏵⏵ auto mode on', fg: C.yellow },
  bypassPermissions: { label: '⏵⏵ bypass permissions on', fg: C.red },
  dontAsk: { label: '⏵⏵ don\'t ask on', fg: C.red },
}
/**
 * The modes Shift+Tab goes through, as in Claude Code: default, accept edits, plan, auto; bypass when
 * Claude Code was launched with its flag; any other it started in or reported. Not one it refused.
 */
function cycleModes(): string[] {
  return MODE_ORDER.filter(m => m === 'default' || (!refusedModes.has(m) && (['acceptEdits', 'plan', 'auto'].includes(m) || seenModes.has(m) || (m === 'bypassPermissions' && mayBypass()))))
}
function cycleMode() {
  if (!S.claude) return toast('Claude Code is not running.')
  const modes = cycleModes()
  const next = modes[(modes.indexOf(S.permissionMode || 'default') + 1) % modes.length]!
  switchMode(next)
}
/**
 * Asks Claude Code for `mode`. Its answer names the mode in effect (shown at once: bypass sends no
 * status event); a refusal shows Claude Code's reason, and the mode leaves the cycle for this session.
 */
function switchMode(mode: string) {
  const claude = S.claude
  if (!claude) return toast('Claude Code is not running.')
  const name = modeName(mode)
  claude.setMode(mode, r => {
    if (S.claude !== claude) return
    if (r.ok) {
      modeIs(typeof r.response?.mode === 'string' && r.response.mode ? r.response.mode : mode)
      statusSoon()
      return draw()
    }
    if (r.code === NO_ANSWER) return toast(`Claude Code didn't answer the switch to ${name}.`)
    if (r.code === NOT_RUNNING) return toast('Claude Code is not running.')
    if (mode !== 'default') refusedModes.add(mode)
    toast(`Claude Code can't switch to ${name}: ${r.error}`)
  })
}
/** A mode in words, for a toast: "auto mode", "bypass permissions"… */
const modeName = (mode: string) => ({ default: 'default mode', acceptEdits: 'accept edits', plan: 'plan mode', auto: 'auto mode', bypassPermissions: 'bypass permissions', dontAsk: 'don\'t ask' } as Record<string, string>)[mode] ?? `${mode} mode`
/**
 * The line under the status line, as in Claude Code: the permission mode, and how to change it. On
 * its right, quietly, the update notice (update.ts), when there is one: at screen row `row`, the
 * line starting at column `x` (0-based), so its words can be clicked.
 */
function modeRow(width: number, row = 0, x = 0): string {
  // With several accounts, the one this session runs as comes first.
  const name = manyAccounts && width >= 40 ? clip(account.name, 16) : ''
  if (!name) return modeRowOf(width, row, x)
  const lead = ` ${name} ·`
  return `${sgr({ fg: C.cyan })}${lead}${sgr()}${modeRowOf(width - cells(lead), row, x + cells(lead))}`
}
function modeRowOf(width: number, row = 0, x = 0): string {
  const m = MODES[S.permissionMode || 'default'] ?? { label: `⏵⏵ ${S.permissionMode} mode on`, fg: C.yellow }
  // Never wider than the chat: a wrapped last row would scroll the whole screen.
  const label = clip(` ${m.label}`, width)
  const hint = ' (shift+tab to cycle)'
  const notice = row ? updateNotice() : undefined
  if (notice) {
    // The notice gets the room it needs: the mode's hint goes first, then the mode's words down to 20 cells.
    const want = notice.reduce((n, sp) => n + cells(sp.text), 0)
    const short = clip(label, Math.max(Math.min(cells(label), 20), width - want - 2))
    const nw = Math.min(want, width - cells(short) - 2)
    if (nw >= 12) {
      const withHint = width - cells(short) - nw >= cells(hint) + 2
      const used = cells(short) + (withHint ? cells(hint) : 0)
      return `${sgr({ fg: m.fg })}${short}${withHint ? sgr({ fg: C.faint }) + hint : ''}${sgr()}${' '.repeat(width - used - nw)}${lineText(fitNotice(notice, nw), nw, row, x + width - nw)}`
    }
  }
  // Narrow: the mode's description goes before its hint, and the hint goes whole, never cut.
  const [name, more] = m.label.split(/(?=: )/)
  const fit = fitHint({ lead: [{ text: ` ${name}`, keep: 9 }, ...(more ? [{ text: more, keep: 2 }] : [])], tips: [{ text: 'shift+tab to cycle', keep: 5 }], gap: ' ' }, width)
  const at = fit.indexOf(' (shift+tab')
  return at < 0 ? `${sgr({ fg: m.fg })}${fit}${sgr()}` : `${sgr({ fg: m.fg })}${fit.slice(0, at)}${sgr({ fg: C.faint })}${fit.slice(at)}${sgr()}`
}

/** The review's note at the right of a status row (`s`, as drawn): '' when the row has no room for it. */
function reviewNote(s: string, w: number, row: number, x: number): string {
  const used = cells(s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, ''))
  const url = S.review ? S.review.pr?.url : S.reviewBack?.pr.url
  const note = seenSpans(url ? seenOf(url) : [], Math.max(20, w - used - 2))
  const nw = lineCells(note)
  if (used + nw + 2 > w) return ''
  return `${sgr()}${' '.repeat(w - used - nw)}${lineText(note, nw, row, x + w - nw)}`
}

function refreshStatus() {
  if (!statusCommand) return
  if (statusBusy) {
    statusAgain = true
    return
  }
  statusBusy = true
  // What Claude Code reports; before the first reply, a guess from the model's name.
  const size = S.contextWindow || knownWindows[S.model] || (/\[1m\]|1m/.test(S.model) ? 1_000_000 : 200_000)
  const used = (S.usage.input_tokens ?? 0) + (S.usage.cache_read_input_tokens ?? 0) + (S.usage.cache_creation_input_tokens ?? 0)
  // Where Claude Code is working now (its shell's cd moves it), as Claude Code tells its status line.
  const here = (S.sessionId && lastCwd(cwd, S.sessionId)) || cwd
  const payload = {
    session_id: S.sessionId || 'new',
    prompt_id: S.turns.at(-1)?.key,
    cwd: here,
    workspace: { current_dir: here, project_dir: cwd },
    model: { id: S.model, display_name: modelName(S.model) },
    ...(effortLevel ? { effort: { level: effortLevel } } : {}),
    context_window: { used_percentage: used ? Math.round((used / size) * 100) : 0, context_window_size: size, current_usage: S.usage },
    cost: { total_cost_usd: S.costUsd },
    // The share of the last request read from the cache.
    ...(used ? { prompt_cache: { hit_ratio: (S.usage.cache_read_input_tokens ?? 0) / used } } : {}),
    rate_limits: S.rate,
    permission_mode: S.permissionMode,
  }
  const child = execFile('sh', ['-c', statusCommand], { env: { ...process.env, COLUMNS: String(chatWidth()) }, timeout: 5000 }, (err, stdout) => {
    statusBusy = false
    // Most runs print what they printed before: no frame for that.
    const rows = stdout.replace(/\n+$/, '').split('\n').slice(0, 6)
    if (!err && JSON.stringify(rows) !== JSON.stringify(S.statusRows)) {
      S.statusRows = rows
      draw()
    }
    if (statusAgain) {
      statusAgain = false
      statusSoon()
    }
  })
  child.stdin?.end(JSON.stringify(payload))
}

// ---- Layout ------------------------------------------------------------------------

/**
 * The terminal the app draws in (app/term.ts): the process's own, or a window attached to it while it
 * keeps running in the background. None while no window is: nothing is drawn, and the layout keeps the
 * last window's size.
 */
let term: Term | null = null
let lastSize = { cols: 100, rows: 30 }
const out = {
  write(s: string) {
    if (s) term?.write(s)
  },
  get columns() {
    return term?.cols ?? lastSize.cols
  },
  get rows() {
    return term?.rows ?? lastSize.rows
  },
}
const width = () => out.columns || 100
const height = () => out.rows || 30
const panelShown = () => width() >= 60
/**
 * The panel's width: the one you dragged it to, else 34, and 26 below NARROW_AT columns so the chat
 * keeps room for its hints and actions (a cut row shows whole once opened, wrapped in place: see grownRows).
 */
const panelW = () => (!panelShown() ? 0 : S.isFolded ? FOLDED : Math.min(S.isWidthSet ? S.panelWidth : width() < NARROW_AT ? PANEL_NARROW : PANEL_WIDE, Math.floor(width() / 2)))
const chatWidth = () => width() - (panelShown() ? panelW() + 1 : 0)

type Region = { row: number; x0: number; x1: number; action: () => void }

/** Whether a cell is on a region, or a cell off its ends on the same row. */
const onRegion = (r: Region, x: number, y: number) => r.row === y && x >= r.x0 - 1 && x <= r.x1 + 1

/** The message the chat shows at a cell of the screen ('' for none, or off the chat). */
const ownerAt = (x: number, y: number) => (x > S.chatLeft && y > S.chatTop && y <= S.chatTop + S.chatRows ? (S.owners[y - 1 - S.chatTop + S.chatOrigin] ?? '') : '')

/**
 * What a click at a cell lands on. Actions under a message show while the pointer is on it, and the
 * pointer may be on another message than the last move said: the chat scrolled (the wheel, Claude's
 * words coming in) with the pointer still, or the move and the click came together, before a frame. So
 * the message under the click gets the pointer first, and a frame still on its way is drawn now: the
 * click lands on what is there, never on a blank an older frame had.
 */
function hitAt(x: number, y: number): Region | undefined {
  const owner = ownerAt(x, y)
  if (owner && owner !== S.hover) {
    S.hover = owner
    draw()
  }
  if (drawQueued) paint()
  return regions.find(r => r.row === y && x >= r.x0 && x <= r.x1)
}

// ---- Selecting text ------------------------------------------------------------------
// A drag in the chat or the input box selects text, and letting go copies it. A press that
// doesn't move stays a click; a double-click selects a word.

type ChatPos = { line: number; col: number }
type Sel = { area: 'chat'; a: ChatPos; b: ChatPos } | { area: 'input'; a: number; b: number }

const IS_WSL = !!process.env.WSL_DISTRO_NAME || /microsoft/i.test((() => { try { return readFileSync('/proc/version', 'utf8') } catch { return '' } })())

/** The chat line and cell under the pointer; with `clamp`, the nearest one (while dragging past an edge). */
function chatPos(x: number, y: number, clamp = false): ChatPos | undefined {
  const top = S.chatTop + 1
  const bottom = S.chatTop + S.chatRows
  if (!clamp && (y < top || y > bottom || x <= S.chatLeft || !S.chatLines.length)) return undefined
  const row = Math.max(top, Math.min(bottom, y))
  const line = Math.max(0, Math.min(S.chatLines.length - 1, S.chatOrigin + (row - 1 - S.chatTop)))
  return { line, col: Math.max(0, x - (S.chatLeft + 2)) }
}

/** The place in the input text under the pointer; with `clamp`, the nearest one. */
function inputPos(x: number, y: number, clamp = false): number | undefined {
  const g = S.inputGeo
  if (!g || !S.text) return undefined
  if (!clamp && (y < g.row || y >= g.row + g.count || x < g.col - 1 || x > g.col + g.inner)) return undefined
  const span = rowSpans(g.inner)[g.first + Math.max(0, Math.min(g.count - 1, y - g.row))]
  if (!span) return undefined
  const col = x - g.col
  const v = rowView(span, g.inner)
  if (v) return span.start + indexAt(v.lay, col - v.off, v.text.length)
  let i = span.start
  let cw = 0
  for (const ch of span.chars) {
    const c = charCells(ch)
    if (cw + c > col) break
    cw += c
    i += ch.length
  }
  return i
}

const ordered = (a: ChatPos, b: ChatPos): [ChatPos, ChatPos] => (a.line < b.line || (a.line === b.line && a.col <= b.col) ? [a, b] : [b, a])

/** The cells a chat line has selected, as [from, to). */
function selCells(line: number): [number, number] | undefined {
  if (S.sel?.area !== 'chat') return undefined
  const [p, q] = ordered(S.sel.a, S.sel.b)
  if (line < p.line || line > q.line) return undefined
  return [line === p.line ? p.col : 0, line === q.line ? q.col + 1 : Infinity]
}

/** The selected text. From the chat, without bubble borders and with the common indent removed. */
function selectedText(): string {
  const sel = S.sel
  if (!sel) return ''
  if (sel.area === 'input') return S.text.slice(Math.min(sel.a, sel.b), Math.max(sel.a, sel.b))
  const [p, q] = ordered(sel.a, sel.b)
  let lines: string[] = []
  for (let i = p.line; i <= q.line; i++) {
    const [from, to] = selCells(i)!
    const line = S.chatLines[i] ?? []
    // Across lines, a row of only buttons (↩ reply under a reply) is not part of the text.
    if (p.line !== q.line && line.some(sp => sp.action) && line.every(sp => sp.action || !sp.text.trim())) {
      lines.push('')
      continue
    }
    lines.push(cellText(line, from, to))
  }
  if (lines.length > 1 || /[│┃▎╭╮╰╯]/.test(lines[0] ?? '')) {
    lines = lines
      .map(l => l.replace(/^\s*[│┃▎]\s?/, '').replace(/\s?[│┃]\s*$/, '').replace(/\s+$/, ''))
      .filter(l => !l || !(/^[\s─╭╮╰╯]*$/.test(l) || /^\s*[╭╰]─/.test(l)))
    // The common indent, not counting a first line that starts mid-row (past text it copies: a code
    // block's gutter is not copied, so a selection from there takes whole lines).
    const isMidRow = p.col > 0 && cellText(S.chatLines[p.line] ?? [], 0, p.col) !== ''
    const rest = isMidRow ? lines.slice(1) : lines
    const indent = Math.min(...rest.filter(l => l.trim()).map(l => l.match(/^ */)![0].length))
    if (Number.isFinite(indent)) lines = lines.map((l, i) => (i === 0 && isMidRow ? l : l.slice(indent)))
  }
  while (lines.length && !lines[0]!.trim()) lines.shift()
  while (lines.length && !lines.at(-1)!.trim()) lines.pop()
  return lines.join('\n')
}

/** Selects the word (or path, or URL) under the pointer. */
function selectWord(area: 'chat' | 'input', x: number, y: number) {
  const isWord = (ch: string) => /[\p{L}\p{N}_\-./:@~#%+=?&]/u.test(ch)
  if (area === 'input') {
    const i = inputPos(x, y)
    if (i == null) return
    let a = i
    let b = i
    while (a > 0 && isWord(S.text[a - 1]!)) a--
    while (b < S.text.length && isWord(S.text[b]!)) b++
    if (b > a) S.sel = { area: 'input', a, b }
    return
  }
  const at = chatPos(x, y)
  if (!at) return
  const chars: { ch: string; col: number }[] = []
  let col = 0
  for (const sp of S.chatLines[at.line] ?? []) for (const ch of sp.text) { chars.push({ ch, col }); col += charCells(ch) }
  let k = chars.findIndex((c, j) => c.col <= at.col && (chars[j + 1]?.col ?? Infinity) > at.col)
  if (k < 0 || !isWord(chars[k]!.ch)) return
  let a = k
  while (a > 0 && isWord(chars[a - 1]!.ch)) a--
  while (k + 1 < chars.length && isWord(chars[k + 1]!.ch)) k++
  S.sel = { area: 'chat', a: { line: at.line, col: chars[a]!.col }, b: { line: at.line, col: chars[k]!.col + charCells(chars[k]!.ch) - 1 } }
}

/** Removes the selected input text; true when there was some. */
function cutSelection(): boolean {
  if (S.sel?.area !== 'input') return false
  const lo = Math.min(S.sel.a, S.sel.b)
  S.text = S.text.slice(0, lo) + S.text.slice(Math.max(S.sel.a, S.sel.b))
  S.cursor = lo
  S.sel = null
  return true
}

/**
 * Puts text on the system clipboard. OSC 52 asks the terminal (Windows Terminal, kitty, WezTerm; iTerm2 only
 * when allowed in its settings), and the system's own tool does it too: PowerShell from WSL, pbcopy, wl-copy or xclip.
 */
function copyText(text: string, note = 'Copied.') {
  interop()
  if (!text) return
  const b64 = Buffer.from(text, 'utf8').toString('base64')
  out.write(`\x1b]52;c;${b64}\x07`)
  const pipe = (cmd: string, args: string[]) => {
    try {
      // With the window's DISPLAY or WAYLAND_DISPLAY (kept running in the background, the window's own).
      const p = spawn(cmd, args, { stdio: ['pipe', 'ignore', 'ignore'], env: termEnv })
      p.on('error', () => {})
      p.stdin.on('error', () => {})
      p.stdin.end(text)
      return true
    } catch {
      return false
    }
  }
  // CLUED_CLIPBOARD=osc52 leaves it to the terminal alone.
  if (termEnv.CLUED_CLIPBOARD === 'osc52') {
  } else if (IS_WSL) {
    if (b64.length < 24000) execFile('powershell.exe', ['-NoProfile', '-Command', `Set-Clipboard -Value ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')))`], () => {})
  } else if (process.platform === 'darwin') pipe('pbcopy', [])
  else if (termEnv.WAYLAND_DISPLAY) pipe('wl-copy', [])
  else if (termEnv.DISPLAY) pipe('xclip', ['-selection', 'clipboard'])
  toast(note)
}
let regions: Region[] = []

/** Input lines: the text cut into rows of `w` cells, and where the cursor sits. */
function inputRows(w: number): { rows: string[]; row: number; col: number } {
  const rows: string[] = []
  let row = 0
  let col = 0
  let idx = 0
  const logical = S.text.split('\n')
  for (let li = 0; li < logical.length; li++) {
    const l = logical[li]!
    let cur = ''
    let cw = 0
    const chars = [...l]
    for (let ci = 0; ci <= chars.length; ci++) {
      if (idx === S.cursor) {
        row = rows.length
        col = cw
      }
      if (ci === chars.length) break
      const ch = chars[ci]!
      const c = charCells(ch)
      if (cw + c > w) {
        rows.push(cur)
        cur = ''
        cw = 0
        if (idx === S.cursor) {
          row = rows.length
          col = 0
        }
      }
      cur += ch
      cw += c
      idx += ch.length
    }
    rows.push(cur)
    idx += 1 // the newline
  }
  // A row with right-to-left text: the cursor where its character is drawn.
  const span = rowSpans(w)[row]
  const v = span && rowView(span, w)
  if (v) col = Math.max(0, Math.min(w, v.off + cursorCell(v.lay, S.cursor - span.start, v.text.length)))
  return { rows, row, col }
}

/**
 * An input row in display order, when its line has right-to-left text (and the app reorders it):
 * a line that reads right to left on the right (`off`: the cells before it). `sel`: in the text.
 */
function rowView(span: { start: number; chars: string[] }, inner: number, sel?: [number, number]) {
  if (bidiMode() !== 'app') return undefined
  const para = lineAt(span.start)
  if (!hasRtl(para)) return undefined
  const text = span.chars.join('')
  const lay = inputRow(text, paragraphDir(para), sel && [sel[0] - span.start, sel[1] - span.start])
  return { lay, text, off: lay.rtl ? Math.max(0, inner - lay.width) : 0 }
}

/** The line of the input text that `at` is in. */
function lineAt(at: number): string {
  const end = S.text.indexOf('\n', at)
  return S.text.slice(S.text.lastIndexOf('\n', at - 1) + 1, end < 0 ? undefined : end)
}

/** Whether the cursor is in a line that reads right to left: there ← goes on through the text, as in any right-to-left field. */
const cursorRtl = () => bidiMode() === 'app' && hasRtl(lineAt(S.cursor)) && paragraphDir(lineAt(S.cursor)) === 'rtl'

/** The input box's rows as the box lays them out: where each starts in the text, and its characters. */
function rowSpans(w: number): { start: number; chars: string[] }[] {
  const out: { start: number; chars: string[] }[] = []
  let idx = 0
  for (const l of S.text.split('\n')) {
    let cur = { start: idx, chars: [] as string[] }
    let cw = 0
    for (const ch of [...l]) {
      const c = charCells(ch)
      if (cw + c > w) {
        out.push(cur)
        cur = { start: idx, chars: [] }
        cw = 0
      }
      cur.chars.push(ch)
      cw += c
      idx += ch.length
    }
    out.push(cur)
    idx += 1
  }
  return out
}

/** Moves the cursor one row up or down inside the box, keeping its column; false at the top or bottom row. */
function moveRow(delta: number): boolean {
  const w = S.inputInner
  const { row, col } = inputRows(w)
  const spans = rowSpans(w)
  const to = spans[row + delta]
  if (!to) return false
  const v = rowView(to, w)
  if (v) {
    S.cursor = to.start + Math.min(indexAt(v.lay, col - v.off, v.text.length), v.text.length)
    return true
  }
  let i = to.start
  let cw = 0
  for (const ch of to.chars) {
    const c = charCells(ch)
    if (cw + c > col) break
    cw += c
    i += ch.length
  }
  S.cursor = i
  return true
}

const wordBack = () => (S.cursor = S.text.slice(0, S.cursor).replace(/\S+\s*$/, '').length)
const wordOn = () => {
  const m = S.text.slice(S.cursor).match(/^\s*\S+/)
  S.cursor += m ? m[0].length : 0
}
/** A word for deleting: letters and digits, or a run of other marks, with the spaces beside it. */
const WORD_BACK = /(?:[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]+)?\s*$/u
const WORD_ON = /^\s*(?:[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]+)?/u
/** Ctrl+Backspace, Alt+Backspace: the word before the cursor. */
const deleteWordBack = () => {
  const before = S.text.slice(0, S.cursor).replace(WORD_BACK, '')
  S.text = before + S.text.slice(S.cursor)
  S.cursor = before.length
}
/** Ctrl+Delete, Alt+D: the word after the cursor. */
const deleteWordOn = () => {
  const n = S.text.slice(S.cursor).match(WORD_ON)?.[0].length ?? 0
  S.text = S.text.slice(0, S.cursor) + S.text.slice(S.cursor + n)
}

/**
 * The image on the clipboard, saved as a PNG under ~/.clued/images (the terminal can't paste one):
 * PowerShell on WSL and Windows, osascript on macOS, wl-paste or xclip on Linux.
 */
function clipboardImage(): string | undefined {
  interop()
  const dir = `${homedir()}/.clued/images`
  mkdirSync(dir, { recursive: true })
  const file = `${dir}/${Date.now()}.png`
  const run = (cmd: string, args: string[], opts: { input?: string } = {}) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 10000, ...opts })
  const isWsl = IS_WSL
  if (isWsl || process.platform === 'win32') {
    const ps = 'Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; $i=[Windows.Forms.Clipboard]::GetImage(); if ($i) { $p=[IO.Path]::Combine([IO.Path]::GetTempPath(), "clued-clip.png"); $i.Save($p, [Drawing.Imaging.ImageFormat]::Png); Write-Output $p }'
    const r = run(isWsl ? 'powershell.exe' : 'powershell', ['-NoProfile', '-STA', '-Command', ps])
    const win = r.stdout?.trim()
    if (!win) return undefined
    const src = isWsl ? run('wslpath', ['-u', win]).stdout?.trim() : win
    if (!src || !existsSync(src)) return undefined
    copyFileSync(src, file)
    return file
  }
  if (process.platform === 'darwin') {
    const r = run('osascript', ['-e', 'set d to (the clipboard as «class PNGf»)', '-e', `set f to open for access POSIX file "${file}" with write permission`, '-e', 'write d to f', '-e', 'close access f'])
    return r.status === 0 && existsSync(file) ? file : undefined
  }
  for (const [cmd, args] of [['wl-paste', ['--type', 'image/png']], ['xclip', ['-selection', 'clipboard', '-t', 'image/png', '-o']]] as const) {
    const r = spawnSync(cmd, [...args], { timeout: 10000 })
    if (r.status === 0 && r.stdout?.length) {
      writeFileSync(file, r.stdout)
      return file
    }
  }
  return undefined
}

const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

/** Adds an image to the next message, as `[image N]` at the cursor. */
function attachImage(path: string) {
  const v = S.bugView
  if (v) {
    // In /feedback: to the report, as [image N] where you are typing.
    const a = attachable(path, 'pasted')
    if (typeof a === 'string') return toast(a)
    v.images.push(a)
    if (v.field === 'title' || v.field === 'description') insert(`[image ${v.images.length}] `)
    return toast('Image attached: you drag it into the issue on GitHub once it opens.')
  }
  const ext = path.split('.').pop()!.toLowerCase()
  S.images.push({ path, media: IMAGE_TYPES[ext] ?? 'image/png' })
  insert(`[image ${S.images.length}] `)
  toast('Image added: it goes with your next message.')
}

/** Opens an image (`image 2`, `the image`) in the system's image viewer (on WSL, Windows' own), or says it is gone. */
function openImage(path: string, name: string) {
  interop()
  if (!existsSync(path)) return toast(`${name[0]!.toUpperCase()}${name.slice(1)} is gone: ${path.replace(homedir(), '~')} isn't there anymore.`)
  const win = IS_WSL ? spawnSync('wslpath', ['-w', path], { encoding: 'utf8', timeout: 5000 }).stdout?.trim() || undefined : undefined
  const [cmd, args] = openerFor(path, process.platform, IS_WSL, win)
  execFile(cmd, args, { timeout: 30000 }, err => {
    if (err) toast(`Couldn't open ${name} with ${cmd}: ${(err as NodeJS.ErrnoException).code === 'ENOENT' ? 'it isn\'t installed' : err.message.split('\n')[0]}.`)
  })
  toast(`Opening ${name}…`)
}

/**
 * A link in Claude's words, clicked: it opens in the default browser, and the status line says so; when
 * it can't, it says why and the link goes on the clipboard, to paste in a browser.
 */
function openLink(url: string) {
  interop()
  const host = hostOf(url)
  void openUrl(urlOpener(url, process.platform, IS_WSL)).then(r => {
    if (r.ok) toast(`↗ opened ${host}`)
    else copyText(url, `Couldn't open ${host}: ${r.error}. The link is on your clipboard.`)
  })
}
onLinkClick(openLink)

/** Images and diagrams in Claude's replies, drawn in the chat (inline-images.ts); a click opens one. */
const inlineImages = new InlineImages({ hint: () => hintOnce('diagrams'), onChange: () => draw(), open: path => openImage(path, 'the image'), size: () => ({ cols: width(), rows: height() }) })
/** The kitty keyboard protocol, where the terminal has it: ⌥⌫ apart from ⌫ (keys.ts). */
let keyProto = new KeyProtocol({ write: s => out.write(s), mode: keysMode(process.env), proc: process })

/** The click on `[image N]` in a message sent with these images (paths), when it has an Nth. */
const imageClick = (paths: readonly string[] | undefined) => (n: number) => {
  const path = paths?.[n - 1]
  return path ? () => openImage(path, `image ${n}`) : undefined
}

/** A message's words as a link to it (a view's header), its [image N] links to its images. */
const messageLink = (t: Turn, max: number): Span[] => imageSpans(`“${preview(t.text, max)}”`, imageClick(S.kept.images?.[t.key]), { fg: C.gray, underline: true }, () => openMessage(t))

/** A pasted or dropped path to an image file (possibly quoted or with escaped spaces), else undefined. */
function imagePath(text: string): string | undefined {
  let p = text.trim().replace(/^['"]|['"]$/g, '').replace(/\\ /g, ' ')
  if (/^[a-zA-Z]:\\/.test(p)) p = spawnSync('wslpath', ['-u', p], { encoding: 'utf8' }).stdout?.trim() || p
  if (p.startsWith('~/')) p = `${homedir()}${p.slice(1)}`
  return /\.(png|jpe?g|gif|webp)$/i.test(p) && !p.includes('\n') && existsSync(p) ? p : undefined
}

function menuItems(): string[] {
  if (S.search || S.bugView || S.review) return []
  // A message brought back with ↑ (a /command among them): the arrows go on through what you sent.
  if (S.historyAt >= 0 && S.text === S.history[S.historyAt]) return []
  // /model's argument: the models Claude Code listed, once you start typing one.
  const arg = S.text.match(/^\/model (\S+)$/)
  if (arg) return S.models.map(x => `model ${x.value}`).filter(c => c.startsWith(`model ${arg[1]}`)).slice(0, 8)
  // /effort's argument: the levels of the model in use.
  const level = S.text.match(/^\/effort (\S+)$/)
  if (level) return effortLevels().map(l => `effort ${l}`).filter(c => c.startsWith(`effort ${level[1]}`))
  // /update's argument: what to follow.
  const follow = S.text.match(/^\/update (\S+)$/)
  if (follow) return ['update main', 'update release'].filter(c => c.startsWith(`update ${follow[1]}`))
  // /login's argument: how to sign in.
  const how = S.text.match(/^\/login (\S+)$/)
  if (how) return LOGIN_ARGS.map(a => `login ${a}`).filter(c => c.startsWith(`login ${how[1]}`))
  const m = S.text.match(/^\/(\S*)$/)
  if (!m) return []
  // Old names (/bug) aren't listed, but typed they offer the command they run as (command.ts ALIASES).
  return menuNames(m[1]!, [...OUR_COMMANDS, ...S.commands, ...LOCAL_COMMANDS, ...PLUGIN_COMMANDS])
}

/**
 * What the / menu says of an item: a model's name and what it is for, an effort level, clued's own
 * words for its commands (local.ts ABOUT), else the description Claude Code gave; none when nothing says.
 */
function menuAbout(c: string): string | undefined {
  const model = c.startsWith('model ') ? S.models.find(x => `model ${x.value}` === c) : undefined
  if (model) return `${model.name}${model.about ? ` · ${model.about}` : ''}`
  if (c.startsWith('effort ')) return `${effortLabel(c.slice(7))}${c.slice(7) === effortLevel ? ' ✔' : ''}`
  if (c.startsWith('login ')) return METHODS.find(m => `login ${m.id}` === c)?.name
  if (c === 'update main' || c === 'update release') return `${c === 'update main' ? 'follow every change on main' : 'follow releases (the default)'}${c.slice(7) === updater.follow() ? ' ✔' : ''}`
  return (Object.hasOwn(ABOUT, c) ? ABOUT[c]!.about : undefined) ?? local.facts.commands.find(x => x.name === c)?.description
}

/** A click on a / menu item runs it, as Enter on it does. */
function pickMenu(c: string) {
  logSend('enter', { text: `/${c}`, mode: 'menu click' })
  S.text = `/${c}`
  S.cursor = S.text.length
  enter()
  draw()
}

/** The slash commands clued knows: its own, and Claude Code's (skills and plugin commands too). */
let known: { from: unknown[]; names: Set<string> } | undefined
function isCommand(name: string): boolean {
  const from = [S.commands, local.facts.commands]
  if (!known || known.from.some((x, i) => x !== from[i])) known = { from, names: new Set([...OUR_COMMANDS, ...Object.keys(ALIASES), ...LOCAL_COMMANDS, ...PLUGIN_COMMANDS, ...S.commands, ...local.facts.commands.map(c => c.name)]) }
  return known.names.has(name)
}

function bottomLines(w: number): { lines: Line[]; cursor?: { row: number; col: number }; textRow?: number; first?: number; count?: number; inner?: number } {
  const L: Line[] = []
  if (S.isQuitCard) L.push(...quitCardLines(w))
  // Permission prompt
  const perm = S.permissions[0]
  if (perm) {
    const what = String(perm.input.command ?? perm.input.file_path ?? perm.input.url ?? perm.input.pattern ?? JSON.stringify(perm.input))
    L.push([{ text: '╭─ ', style: { fg: C.yellow } }, { text: `Claude wants to use ${perm.tool}`, style: { fg: C.yellow, bold: true } }])
    // What it says the command does, then the whole command, wrapped (long ones up to half the screen).
    const about = typeof perm.input.description === 'string' ? perm.input.description : ''
    if (about) for (const l of wrap([{ text: about, style: { fg: C.gray, italic: true } }], w - 4)) L.push([{ text: '│ ', style: { fg: C.yellow } }, ...l])
    const rows = what.split('\n').flatMap(line => wrap([{ text: line }], w - 4))
    const room = Math.max(4, Math.floor(height() / 2) - 6)
    const shown = rows.length > room ? rows.slice(0, room - 1) : rows
    for (const l of shown) L.push([{ text: '│ ', style: { fg: C.yellow } }, ...(l.length ? l : [{ text: '' }])])
    if (shown.length < rows.length) L.push([{ text: '│ ', style: { fg: C.yellow } }, { text: `… ${rows.length - shown.length} more lines  `, style: { fg: C.gray } }, { text: '⧉ copy all', style: { fg: C.cyan }, action: () => copyText(what, 'Copied the whole command.') }])
    L.push([
      { text: '╰─ ', style: { fg: C.yellow } },
      { text: ' Allow (y) ', style: { bg: C.green, fg: 16, bold: true }, action: () => answerPermission(true) },
      pad(2),
      { text: ' Deny (n) ', style: { bg: C.red, fg: 16, bold: true }, action: () => answerPermission(false) },
    ])
  }
  // Claude's question
  const ask = perm ? undefined : S.asks[0]
  if (ask) syncAsk(ask)
  if (ask) L.push(...askLines(ask, w, { pick: n => pickAsk(n), send: () => sendAsk(), dismiss: () => dismissAsk() }))
  // /model's card
  if (S.modelPicker) {
    const p = S.modelPicker
    L.push(...pickerLines(p, w, Math.max(3, Math.floor(height() / 2) - 6), {
      choose: i => {
        move(p, 0, i)
        choosePicked()
      },
      effort: level => {
        p.effort = level
        draw()
      },
      cancel: () => {
        S.modelPicker = null
        draw()
      },
    }))
  }
  // /login's and /logout's steps
  if (auth.flow) L.push(...auth.panel(w))
  // Slash menu
  const items = auth.flow ? [] : menuItems()
  if (items.length && !perm) {
    S.menuAt = Math.min(S.menuAt, items.length - 1)
    L.push(...menuRows(items.map(c => ({ name: c, about: menuAbout(c) })), w, S.menuAt, i => pickMenu(items[i]!)))
  }
  // In the review: its key hints in the box's place (every key is the review's, a question asked under
  // a part is typed there), but while you write a reply.
  if (S.review && !S.review.writing) {
    L.push([{ text: '─'.repeat(w), style: { fg: C.faint } }], reviewFooter(S.review, w, reviewFile(S.review) >= 0))
    return { lines: L }
  }
  // Every session: its keys in the box's place.
  if (S.sessionsView) {
    const hint = sessionsHint(S.sessionsView, sessionsOrder[S.sessionsView.at], w)
    L.push([{ text: '─'.repeat(w), style: { fg: C.faint } }], clipLine(hint.map(h => ({ text: h.text, style: h.bold ? { bold: true, fg: C.white } : { fg: C.gray } })), w))
    return { lines: L }
  }
  // Reply bar
  if (S.replyTo && !S.review) {
    const r = S.replyTo
    const who = r.quotes[0]?.who === 'claude' ? 'Claude' : 'yourself'
    const tail: Span[] = [{ text: '  ✕', style: { bold: true }, action: () => { S.replyTo = null; draw() } }]
    const many = r.quotes.length > 1
    // A reply to a question Claude asked (↩ answer) is your answer to it, and says so.
    const isAnswer = !many && !!r.quotes[0]?.topics?.some(id => S.kept.board.topics.some(t => t.id === id && t.status === 'me'))
    const lead: Span[] = [{ text: '▎', style: { fg: C.cyan } }, { text: many ? ` ↩ Replying to ${r.quotes.length} of Claude's replies ` : isAnswer ? ' ↩ Answering Claude ' : ` ↩ Replying to ${who} `, style: { fg: C.cyan, bold: true } }]
    const room = w - lineCells(lead) - lineCells(tail) - 1
    // Replying to one of several parts: say that ↩ on the others adds them (in the same row, so nothing moves).
    const hint = !many && !isAnswer && r.quotes[0]?.anchor?.startsWith('part:') ? '  ↩ others to add them' : ''
    const q = clip(r.quotes.map(x => (many ? `“${preview(x.text, 40)}”` : preview(x.text, 300))).join(' · '), Math.max(8, room - cells(hint)))
    const h = clip(hint, room - cells(q))
    L.push([...lead, { text: q, style: { fg: C.gray, italic: true } }, { text: h, style: { fg: C.faint } }, pad(room - cells(q) - cells(h)), ...tail])
  }
  // Input box
  const inner = w - 4
  S.inputInner = inner
  // A sign-in code (/login): drawn as dots, in a box of its own; it is never the box's text.
  const secret = auth.box()
  if (secret) {
    const border = { fg: C.yellow }
    const label = clip(secret.label, Math.max(4, w - 4))
    L.push([{ text: '╭─', style: border }, { text: label, style: { fg: C.yellow, bold: true } }, { text: '─'.repeat(Math.max(0, w - 3 - cells(label))) + '╮', style: border }])
    const top = L.length
    const dots = clip(secret.dots, inner)
    const text = dots || clip(secret.hint, inner)
    L.push([{ text: '│ ', style: border }, { text, style: dots ? { fg: C.white } : { fg: C.faint } }, pad(inner - cells(text)), { text: ' │', style: border }])
    L.push([{ text: '╰' + '─'.repeat(w - 2) + '╯', style: border }])
    return { lines: L, cursor: { row: top, col: 2 + cells(dots) }, textRow: top, first: 0, count: 1, inner }
  }
  const { rows, row, col } = inputRows(inner)
  const maxRows = 8
  const first = Math.max(0, Math.min(row - maxRows + 1, rows.length - maxRows))
  const shown = rows.slice(first, first + maxRows)
  // Inside an agent the box is magenta and says so in its border, so you always know where you are writing.
  const inside = S.agentView ? S.agents.get(S.agentView) : undefined
  const req = S.requestView ? S.turns.findLast(t => t.key === S.requestView) : undefined
  const job = S.jobView ? S.jobs.list.find(j => j.toolId === S.jobView) : undefined
  const shell = shellView()
  const sysE = sysView()
  const writing = S.review?.writing ? replyTarget(S.review, S.review.writing.key) : ''
  const border = { fg: S.search || S.bugView ? C.yellow : writing ? C.cyan : req ? C.blue : inside ? C.magenta : job || sysE ? C.yellow : shell ? C.cyan : S.isWorking ? C.faint : C.cyan }
  const label = writing === 'PR' ? ` ＋ your comment on PR #${S.review?.pr?.number ?? ''} · a draft until you post it ` : writing ? ` ↩ your reply to ${writing} · a draft until you post it ` : S.bugView ? ` ⚑ feedback · ${S.bugView.step === 'preview' ? 'preview' : S.bugView.field === 'images' ? 'add an image' : S.bugView.field} ` : S.search ? ' ⌕ search your messages ' : req ? ` ▣ in request ${req.topicId ?? ''}: ${clip(preview(req.text, 60), Math.max(6, w - 30))} ` : inside ? ` ◇ to ${who(inside, S.agents.values())}: ${clip(inside.name, Math.max(6, w - 40))} ` : job ? ` ${jobMark(job)} about the scheduled job: ${clip(jobName(job), Math.max(6, w - 40))} ` : sysE ? ` ${entryMark(sysE).trim()} about the ${sysE.kind === 'cron' ? 'crontab entry' : 'launch agent'}: ${clip(sysE.name, Math.max(6, w - 44))} ` : shell ? ` $ about the background command: ${clip(shellName(shell), Math.max(6, w - 44))} ` : ''
  L.push(label ? [{ text: '╭─', style: border }, { text: clip(label, Math.max(4, w - 4)), style: { fg: S.search || job || sysE || S.bugView ? C.yellow : req ? C.blue : shell || writing ? C.cyan : C.magenta, bold: true } }, { text: '─'.repeat(Math.max(0, w - 4 - cells(clip(label, Math.max(4, w - 4))))) + '╮', style: border }] : [{ text: '╭' + '─'.repeat(w - 2) + '╮', style: border }])
  const top = L.length
  // In pieces: a narrow box drops the least needed ones whole (Esc's warnings and Ctrl+G stay longest).
  const h = (lead: string, more: string, ...tips: [string, number][]): Hint => ({ lead: [{ text: lead, keep: 9 }, ...(more ? [{ text: more, keep: 2 }] : [])], tips: tips.map(([text, keep]) => ({ text, keep })) })
  const back: [string, number] = ['Esc back to chat', 8]
  // Claude's open questions: a reply to one is your answer; with just one open, so is a plain message.
  const asked = S.kept.board.topics.filter(t => t.status === 'me')
  const answering = !!S.replyTo?.quotes.some(q => q.topics?.some(id => asked.some(t => t.id === id)))
  const open = !S.replyTo && asked.length === 1 && S.box.waiting.length === 1 ? preview(S.box.waiting[0]!.question, 200) : ''
  // Asked in an earlier reply, not the one just above the box: "Answer Claude: …" under another
  // message's reply read as that reply asking it (2026-12-01 live eval).
  const lastAnswer = open ? S.turns.findLast(t => t.parts?.length) : undefined
  const earlier = !!lastAnswer && S.box.waiting[0]!.id !== partId(lastAnswer, lastAnswer.parts!.length - 1)
  const placeholder = fitHint(
    S.bugView ? bugPlaceholder(S.bugView)
    : S.setupView ? { lead: [{ text: 'Setup: ↑↓ choose', keep: 9 }, { text: ' · Enter install', keep: 5 }, { text: ' · Esc back to chat', keep: 8 }], tips: [] }
    : S.isGameOpen ? h(`Playing ${GAME_NAME}:`, ' your keys go to the game', back)
    : S.artFocus ? artHint(inner)
    : S.search ? h('Type to search your messages', '', ['↑↓ through the matches', 4], ['Enter go to it', 5], ['Esc done', 8])
    : req ? h('Add to this request', ', or ask about it', back)
    : inside ? h('Ask Claude about this agent', ', or have it continue', back)
    : job ? h('Ask Claude about this job', ', or to change it', back)
    : sysE ? h('Ask Claude about this entry', ', or to change it', back)
    : shell ? h('Ask Claude about this command', '', back)
    : writing ? h('Write your reply', ': nothing is posted until you post it', ['Enter keeps it as a draft', 6], ['Esc cancels', 8])
    : ask?.other ? { lead: [{ text: otherHint(ask, inner), keep: 9 }], tips: [{ text: 'Enter sends', keep: 3 }, { text: 'Esc dismisses the question', keep: 8 }] }
    : ask ? { lead: [{ text: 'Pick an answer above', keep: 9 }, { text: ', or type your own here', keep: 6 }], tips: [{ text: 'Enter sends', keep: 3 }, { text: 'Esc dismisses the question', keep: 8 }] }
    : S.reviewBack && !S.agentView && !S.requestView && !S.jobView ? h(`Message Claude about PR #${S.reviewBack.pr.number} …`, '', ['/ commands', 5], ['Esc back to the review', 7])
    : S.isWorking ? { ...h('Claude is working…', ' you can still send messages', ['Esc interrupts', 8], ['Ctrl+G to play', 7]), gap: ' ' }
    : answering ? h('Type your answer to Claude', '', ['Enter sends', 5], ['Esc cancels it', 6])
    // One question open: what you type answers it (see submit), and the box says so.
    : open ? { lead: [{ text: earlier ? `Answer the earlier question: “${clip(open, Math.max(12, Math.min(40, inner - 31)))}”` : `Answer Claude: “${clip(open, 40)}”`, keep: 9 }, { text: ', or write something new', keep: 4 }], tips: [{ text: '/ commands', keep: 2 }] }
    : h('Message Claude', '', ['/ commands', 5], ['Alt+Enter new line', 3], ['Esc cancels a reply', 4]),
    inner,
  )
  const spans = rowSpans(inner)
  // A slash command the app knows, at the start of the text: drawn in its own colour, as Claude Code does.
  const cmd = S.search ? 0 : commandEnd(S.text, isCommand)
  shown.forEach((r, i) => {
    const text = !S.text && i === 0 ? placeholder : r
    // The selected part of this row, in cells.
    const span = spans[first + i]
    let body: Line = S.text && span ? styleHead([{ text }], cmd - span.start) : !S.text && i === 0 && S.artFocus ? artHintSpans(text) : [{ text, style: !S.text ? { fg: C.faint } : {} }]
    const v = S.text && span ? rowView(span, inner, S.sel?.area === 'input' ? [Math.min(S.sel.a, S.sel.b), Math.max(S.sel.a, S.sel.b)] : undefined) : undefined
    if (v) {
      const room = pad(inner - v.lay.width)
      const laid = styleLaidHead(v.lay, cmd - span!.start)
      L.push([{ text: '│ ', style: border }, ...(v.lay.rtl ? [room, ...laid] : [...laid, room]), { text: ' │', style: border }])
      return
    }
    if (span && S.sel?.area === 'input') {
      const lo = Math.min(S.sel.a, S.sel.b)
      const hi = Math.max(S.sel.a, S.sel.b)
      let idx = span.start
      let at = 0
      let from = -1
      let to = -1
      for (const ch of span.chars) {
        if (idx >= lo && idx < hi) {
          if (from < 0) from = at
          to = at + charCells(ch)
        }
        at += charCells(ch)
        idx += ch.length
      }
      if (from >= 0) body = markCells(body, from, to)
    }
    L.push([{ text: '│ ', style: border }, ...body, pad(inner - cells(text)), { text: ' │', style: border }])
  })
  L.push([{ text: '╰' + '─'.repeat(w - 2) + '╯', style: border }])
  const cursor = { row: top + (row - first), col: 2 + col }
  return { lines: L, cursor, textRow: top, first, count: shown.length, inner }
}

// ---- Drawing -----------------------------------------------------------------------

let drawQueued = false
/**
 * The frame asked for only moves the spinner. Laying out a long chat on each of its 8 frames a second
 * kept a core busy: the main chat copies the messages that can't have changed (see chatEpoch); the
 * other views reuse their last layout (for up to a second, for the timers in it) and only turn the
 * spinners in it.
 */
let spinOnly = false
let chatCache: { key: string; at: number; out: ReturnType<typeof chatLines> } | undefined
/** The panel's rows of the last full frame, for the frames that only move the spinner. */
let panelCache: { key: string; at: number; shown: Line[] } | undefined
/** A spinner: a span that is its glyph, or starts with it and a space. */
const SPIN_SPAN = new RegExp(`^[${SPIN}](?: |$)`)
/**
 * What, besides chatEpoch, a message's lines in the main chat depend on and can change without a
 * draw: the number of turns (a text delta can start a follow-up), whether Claude works, the
 * inbox's states, which follow the time, and the /review hint Enter opens (typing changes it).
 */
function chatEpochKey(ctx: ChatCtx, lost: Set<Turn>, replyOf: Map<Turn, string>, entering?: ReviewHint): string {
  return [chatEpoch, entering ? `${entering.at}${entering.url}` : '', ctx.away ? `${ctx.away.key}${ctx.away.label}` : '', S.turns.length, S.historyFrom, ctx.isWorking, !!ctx.heldBelow, ctx.media?.key ?? '', [...ctx.unread].join(','), [...ctx.waiting].join(','), [...lost].map(t => t.key).join(','), [...replyOf].map(([t, id]) => `${t.key}=${id}`).join(',')].join('|')
}
/** A line of an earlier frame, its spinners turned to `spin`. */
function turnSpins(line: Line, spin: string): Line {
  return line.some(sp => SPIN_SPAN.test(sp.text)) ? line.map(sp => (SPIN_SPAN.test(sp.text) ? { ...sp, text: spin + sp.text.slice(1) } : sp)) : line
}
/**
 * Bumped by every draw: anything may have changed. The chat keeps each message's lines (see
 * TurnCache) only across the frames between, which move the spinner, the time and the streamed words.
 */
let chatEpoch = 0
const turnSegs: TurnCache['segs'] = new WeakMap()
function draw() {
  saveEntry()
  chatEpoch++
  spinOnly = false
  if (drawQueued) return
  drawQueued = true
  setImmediate(paint)
}

/**
 * A frame for the words Claude streams: at most every STREAM_FRAME_MS. Deltas can come 100 times a
 * second, and each frame lays the chat out again. Any other draw (a key, Claude's next event, the end
 * of its turn) paints at once, these words with it.
 */
const STREAM_FRAME_MS = 33
let paintedAt = 0
let streamTimer: NodeJS.Timeout | undefined
function drawStreamed() {
  // Only the words of the turns at work changed: the chat keeps the lines of the others.
  if (drawQueued) {
    spinOnly = false
    return
  }
  if (streamTimer) return
  const wait = STREAM_FRAME_MS - (performance.now() - paintedAt)
  if (wait <= 0) return keepChatFrame()
  streamTimer = setTimeout(() => {
    streamTimer = undefined
    keepChatFrame()
  }, wait)
}
/** A frame for a change the chat's messages don't show (the words streaming, the text you type): no new chatEpoch. */
function keepChatFrame() {
  spinOnly = false
  if (drawQueued) return
  drawQueued = true
  setImmediate(paint)
}

function lineText(line: Line, w: number, row: number, x: number): string {
  let s = ''
  let used = 0
  // A column's edge (the gap before a panel row's time), on a line with right-to-left text, for a
  // terminal that reorders whole rows: a blank it reads as left to right (see holdColumns).
  const edges = bidiMode() === 'terminal' && line.some(sp => sp.edge) && hasRtl(line.map(sp => sp.text).join(''))
  // A span drawn as it came (a preview, a title) with right-to-left words in it: reordered in its own cells.
  for (const sp of clipLine(line, w).map(bidiSpan)) {
    const cw = cells(sp.text)
    if (sp.action && cw) regions.push({ row, x0: x + used + 1, x1: x + used + cw, action: sp.action })
    // An image's cells it is already drawn in: stepped over, not wiped. A link's: its hyperlink too, in no cells.
    const text = sp.image?.skip ? `\x1b[${cw}C` : edges && sp.edge ? sp.text.replace(' ', LTR_BLANK) : sp.text
    s += sgr(sp.style) + (HYPERLINKS && sp.link && cw ? osc8(sp.link, text) : text)
    used += cw
  }
  return s + sgr() + ' '.repeat(Math.max(0, w - used))
}

/**
 * Where your messages and Claude's replies stand (the inbox), and what comes of a change in it: a
 * notification for a new question, the tab's mark. Each full frame; with no window attached, each
 * draw, so a session running in the background still notifies.
 */
function refreshBox() {
  // Agents and background commands at work, and ones that just ended (Claude follows up on them next).
  const busy = busyFor(S.agents.values(), S.shells.list, Date.now(), settledFrom)
  const reacted = new Set(Object.entries(S.kept.reactions).filter(([, l]) => l.some(r => r.by === 'claude')).map(([k]) => k))
  S.box = inbox(S.turns, S.kept.board, S.read, { isWorking: S.isWorking, busy, now: Date.now(), reacted }, S.kept.links)
  // Messages waiting for Claude's turn to end are in queue too, after those Claude Code has (a click goes to them).
  const inQueue = S.held.filter(inQueueNow).map(h => ({ turn: { ...newTurn(h.text, h.at), key: heldKey(h), queued: true }, state: 'claude' as const, queued: true, updatedAt: h.at, event: 'sent' as const }))
  if (inQueue.length) S.box.messages.splice(S.box.messages.findLastIndex(m => m.active || m.queued) + 1, 0, ...inQueue)
  notifyNewQuestions()
  markTab()
  // Sorted by what moved last, but never reordered under the pointer or during a search: the new
  // order shows once you leave the panel. A message not in the old order goes on top.
  if ((S.isOnPanel || S.search) && S.recentOrder.length) {
    const at = new Map(S.recentOrder.map((k, i) => [k, i]))
    const rank = (k: string) => at.get(k) ?? -1
    S.box.messages.sort((a, b) => rank(a.turn.key) - rank(b.turn.key))
  } else S.recentOrder = S.box.messages.map(m => m.turn.key)
  checkChains()
}

function paint() {
  drawQueued = false
  if (quitting) return
  // No window attached: nothing drawn, but what notifies and what `clued ls` says still follows (a
  // frame that only moves the spinner changes neither).
  if (!term) return void (spinOnly || refreshBox())
  paintedAt = performance.now()
  // A full frame shows the streamed words too (a spinner-only one keeps the last chat layout).
  if (streamTimer && !spinOnly) {
    clearTimeout(streamTimer)
    streamTimer = undefined
  }
  const W = width()
  const H = height()
  regions = []
  const frame: string[] = Array.from({ length: H }, () => '')
  const pw = panelW()
  const cx = panelShown() ? pw + 1 : 0
  const cw = W - cx
  // Opened from a message: to the part it asked about, once that has loaded, before any of the
  // frame is drawn, so the footer, banner, panel and toast show it in the same frame as the chat.
  if (S.review?.goal) reachGoal(S.review, text => toast(text))

  if (S.picker) {
    written = undefined
    const off = inlineImages.hide()
    if (off) out.write(off)
    return paintPicker(W, H)
  }
  // A frame that only moves the spinner (or the game) keeps the last full frame's inbox and panel, their
  // spinners turned: building them again for a long chat was most of such a frame. Within a second,
  // for the times they show, like the chat's layout (see spinOnly).
  // The rows shown whole (pointed at, picked) change its lines: a frame kept for another would be stale.
  const isPickGrown = !!S.picked && (!S.text || !!S.search)
  const panelKey = `${W}|${H}|${pw}|${sysJobs.version}|${S.isSysTab}|${isSysAll()}|${S.panelGrow}|${S.panelHover}|${isPickGrown ? S.picked : ''}|${panelTab()}`
  const keepPanel = spinOnly && !S.setupView && !S.sessionsView && !S.review && !reviewBehind() && panelCache?.key === panelKey && Date.now() - panelCache.at < 1000
  if (!keepPanel) refreshBox()
  const lostTurns = new Set(S.box.messages.filter(m => m.state === 'lost').map(m => m.turn))
  const replyByTurn = new Map(S.box.messages.filter(m => m.replyId).map(m => [m.turn, m.replyId!]))

  // Left: the panel, its head pinned, the rest scrolled.
  if (keepPanel) {
    const spin = SPIN[S.spinAt % SPIN.length]!
    panelCache!.shown.forEach((l, r) => (frame[r] = lineText(turnSpins(l, spin), pw, r + 1, 0) + `${sgr({ fg: S.dragging ? C.cyan : C.faint })}│${sgr()}`))
    if (panelShown()) regions.push({ row: -1, x0: pw + 1, x1: pw + 1, action: () => {} }) // the divider (drag)
  } else if (panelShown() && (S.review || reviewBehind())) {
    // The review's panel is drawn once its chat area is laid out (it shows where that is): see below.
    panelCache = undefined
  } else if (panelShown()) {
    // The PRs listed: their status looked up again when old (in the background).
    if (reviewing.length) refreshReviewing()
    refreshClaudePrs()
    const prs = prsNow()
    const { lines, head, foot, lists, tabs } = panelLines(
      {
        others: (w, rw) => otherRows(sessionItems, sessionHeads, w, rw, Date.now(), key => void openSession(sessionItems.find(i => i.key === key)), openSessions),
        tab: panelTab(),
        openTab,
        freshTabs: tabsFresh(prs.list),
        promoted: promotedNow(prs.list),
        drop: dropPromoted,
        isResultsOnly: S.isResultsOnly,
        isWorking: S.isWorking,
        spin: SPIN[S.spinAt % SPIN.length]!,
        isFolded: S.isFolded,
        hscroll: S.hscroll,
        results: () => { S.isResultsOnly = !S.isResultsOnly; draw() },
        fold: folded => { S.isFolded = folded; savePrefs(); draw() },
        readParts: ids => setRead(ids, true),
        unreadParts: ids => setRead(ids, false),
        saved: S.kept.saved ?? [],
        openSaved,
        unsave: anchor => { const x = S.kept.saved?.find(y => y.anchor === anchor); if (x) saveMessage(x.anchor, x.who, x.text) },
        isReadTab: S.isReadTab,
        readTab: on => { S.isReadTab = on; S.listAt.read = 0; draw() },
        readList: S.isReadTab ? rowPerBubble(readList()) : [],
        work: S.kept.work ?? 'folded',
        setWork: w => { setWork(w); draw() },
        agents: [...S.agents.values()],
        main: S.isWorking ? { for: S.turns.filter(x => !x.isDone && !x.reaction && !waiting(x)).flatMap(x => x.followUp ?? [x.key]), last: (() => { const s = openTurn()?.steps.at(-1); return s ? stepLabel(s, cwd).text : 'thinking' })(), pulse: leadPulse(Date.now()) } : undefined,
        turnOf: key => S.turns.findLast(x => x.key === key),
        image: t => imageClick(S.kept.images?.[t.key]),
        openAgent,
        agentView: S.agentView,
        continueAgent,
        openRequest,
        requestView: S.requestView,
        jobs: shownJobs(S.jobs, Date.now()).map(j => ({ job: j, by: j.by ? jobBy(j).name : undefined })),
        openJob,
        ...(sysTabOn() ? { system: { entries: sysShown(), all: sysAll().length, isAll: isSysAll(), toggle: toggleSysAll, ...(sysJobs.note ? { note: sysJobs.note } : {}), isTab: isSysShown(), tab: on => { S.isSysTab = on; S.listAt.system = 0; if (on) void sysJobs.refresh('look'); draw() }, open: openSystem } } : {}),
        jobView: S.jobView,
        shells: shownShells(S.shells, Date.now()).map(x => ({ shell: x, by: x.by ? shellBy(x).name : undefined })),
        openShell,
        rerunShell,
        scroll: S.listAt,
        height: H,
        side: d => { S.hscroll = Math.max(0, S.hscroll + d); draw() },
        box: { ...S.box, unread: rowPerBubble(S.box.unread) },
        openPart,
        answer: answerPart,
        dismiss,
        openMessage,
        openWork,
        picked: S.picked,
        isPickGrown,
        grow: S.panelGrow ? [S.panelGrow] : [],
        toggleRow: togglePanelRow,
        hover: S.panelHover,
        query: S.search ? S.text : null,
        search: startSearch,
        isLegend: S.isLegend,
        legend: () => {
          S.isLegend = !S.isLegend
          if (!S.isLegend) S.closedAt = Date.now()
          draw()
        },
        jumpTo,
        next: nextUnread,
        topicTitle: id => S.kept.board.topics.find(t => t.id === id)?.title,
        // Asks Claude, visibly, to start on it now: sent as part of that request.
        startRequest: m => submit(startText(m), { about: m.turn.key }),
        dropRequest,
        ...(dropShown() ? { justDropped: { undo: undoDrop } } : {}),
        ...(prs.list.length ? { reviews: { list: prs.list, byClaude: prs.byClaude, here: reposOf(remotes, reviewing, (S.sessionId && lastCwd(cwd, S.sessionId)) || cwd), open: (url: string) => openReview(url), done: reviewDone } } : {}),
        artifacts: (() => {
          const just = artJust()
          return {
            list: shownArtifacts(madeNow().all, S.kept.artifacts, just),
            ...(S.kept.artifacts?.sub ? { sub: S.kept.artifacts.sub } : {}),
            fresh: subsFresh(),
            setSub: setArtSub,
            isFocused: S.artFocus,
            picked: S.artPick,
            ...(just ? { justRemoved: just } : {}),
            pick: artPick,
            open: openArtifact,
            inChat: artInChat,
            remove: removeArt,
            undo: undoArt,
            restore: restoreArts,
          }
        })(),
      },
      pw,
    )
    // The head pinned at the top, the open tab and the tab row at the foot, the sections between them scrolled.
    const body = lines.slice(head, lines.length - foot)
    const room = Math.max(0, H - head - foot)
    S.panelHead = head
    S.panelFoot = foot
    S.panelLen = lines.length
    S.panelTabs = tabs
    S.panelLists = lists ?? {}
    S.panelScroll = Math.max(0, Math.min(S.panelScroll, body.length - room))
    const shown = [...lines.slice(0, head), ...body.slice(S.panelScroll, S.panelScroll + room)]
    while (shown.length < H - foot) shown.push([])
    shown.push(...lines.slice(lines.length - foot))
    const rows = Array.from({ length: H }, (_, r) => shown[r] ?? [])
    rows.forEach((l, r) => (frame[r] = lineText(l, pw, r + 1, 0) + `${sgr({ fg: S.dragging ? C.cyan : C.faint })}│${sgr()}`))
    regions.push({ row: -1, x0: pw + 1, x1: pw + 1, action: () => {} }) // the divider (drag)
    panelCache = { key: panelKey, at: Date.now(), shown: rows }
  } else panelCache = { key: panelKey, at: Date.now(), shown: [] }

  // Right, bottom up: status line, input, reply bar, prompts; the chat above.
  // The mode row last: drawn once its screen row is known (its update notice can be clicked).
  const status = [...(S.statusRows.length ? S.statusRows : [`${sgr({ fg: C.gray })} ${modelName(S.model)}  ${S.sessionId ? S.sessionId.slice(0, 8) : 'new session'}${sgr()}`]), '']
  // A toast says what a click or key did, in the status row for its few seconds (after what the row
  // says when it fits whole, else in its place): a row of its own above the box would move the whole chat
  // up a row and back, and a click on its way would land a row off (on the message above the 👍 it was aimed at).
  if (S.toast) {
    const said = status[0]!.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').trimEnd()
    const room = cw - 2 - cells(said) - 3
    status[0] = room >= cells(S.toast) ? `${status[0]!.trimEnd()}${sgr()}   ${sgr({ fg: C.yellow })}${clip(S.toast, room)}${sgr()}` : `${sgr({ fg: C.yellow })} ${clip(S.toast, Math.max(1, cw - 2))}${sgr()}`
  }
  const bottom = bottomLines(cw - 1)
  // Inside an agent: a pinned banner says so, with the message it works on and the way back.
  const inside = S.agentView === MAIN ? mainAgent() : S.agentView ? S.agents.get(S.agentView) : undefined
  if (S.agentView && !inside) S.agentView = ''
  const isMain = S.agentView === MAIN
  const insideFor = inside ? inside.for.map(k => S.turns.findLast(t => t.key === k)).filter((t): t is Turn => !!t) : []
  const req = S.requestView ? S.turns.findLast(t => t.key === S.requestView) : undefined
  if (S.requestView && !req) S.requestView = ''
  const reqInfo = req ? requestInfo(req) : undefined
  const job = S.jobView ? S.jobs.list.find(j => j.toolId === S.jobView) : undefined
  const shell = shellView()
  const sysEntry = sysView()
  if (S.jobView && !job && !shell && !sysEntry) S.jobView = ''
  const jobFor = (job ?? shell)?.for.map(k => S.turns.findLast(t => t.key === k)).filter((t): t is Turn => !!t) ?? []
  // The game's sky fits the chat's place, under its banner, and follows its size; with no room for one,
  // a run pauses. The same seed lays the same sparks (CLUED_GAME_SEED, for the tests).
  if (S.isGameOpen) {
    const size = boardSize(cw - 2, Math.max(3, H - status.length - bottom.lines.length - 1))
    if (size && !game) game = newGame(size.w, size.h, gameBest, Number(process.env.CLUED_GAME_SEED) || Date.now())
    else if (size) resize(game!, size.w, size.h)
    else if (game?.state === 'playing') game.state = 'paused'
  }
  const sessView = S.sessionsView
  const sessBanner = sessView ? sessionsBanner(sessView, sessionItems, sessionHeads, cw - 1, sessionActs) : undefined
  const banner: Line | undefined = sessBanner
    ? sessBanner[0]
    : S.review
    ? reviewBanner(S.review, cw - 1, reviewActs)
    : S.bugView
    ? [
        { text: '← back', style: { fg: C.cyan, bold: true }, action: closeAgent },
        { text: ' ', style: {} },
        { text: ` ⚑ Feedback · ${S.bugView.step === 'preview' ? 'preview' : 'opens on GitHub for you to submit'} `, style: { bg: C.yellow, fg: 16, bold: true } },
      ]
    : S.setupView
    ? [
        { text: '← back', style: { fg: C.cyan, bold: true }, action: closeAgent },
        { text: ' ', style: {} },
        { text: ' ⚙ Setup · optional extras ', style: { bg: C.cyan, fg: 16, bold: true } },
      ]
    : S.isGameOpen
    ? [{ text: '← back', style: { fg: C.cyan, bold: true }, action: closeAgent }, { text: ' ', style: {} }, ...gameBanner(game)]
    : shell
    ? [
        { text: '← back', style: { fg: C.cyan, bold: true }, action: closeAgent },
        { text: ' ', style: {} },
        { text: ` $ Background · ${clip(shellName(shell, 40), 40)} `, style: { bg: C.cyan, fg: 16, bold: true } },
        { text: `  ${shellState(shell)}`, style: { fg: shell.state === 'failed' ? C.red : C.cyan, bold: true } },
        ...(jobFor[0] ? [{ text: '  ↳ ', style: { fg: C.gray } }, ...messageLink(jobFor[0], 40)] : []),
      ]
    : sysEntry
    ? [
        { text: '← back', style: { fg: C.cyan, bold: true }, action: closeAgent },
        { text: ' ', style: {} },
        { text: ` ${entryMark(sysEntry).trim()} System · ${clip(sysEntry.kind === 'cron' ? 'crontab entry' : sysEntry.label ?? 'launch agent', 40)} `, style: { bg: C.yellow, fg: 16, bold: true } },
        ...(sysJobs.byClaude.has(sysEntry.key) ? [{ text: '  ✻ by Claude', style: { fg: C.magenta, bold: true } }] : []),
      ]
    : job
    ? [
        { text: '← back', style: { fg: C.cyan, bold: true }, action: closeAgent },
        { text: ' ', style: {} },
        { text: ` ${jobMark(job)} Scheduled · ${clip(jobName(job, 40), 40)} `, style: { bg: C.yellow, fg: 16, bold: true } },
        { text: `  ${stateLabel(job)}`, style: { fg: C.cyan, bold: true } },
        ...(jobFor[0] ? [{ text: '  ↳ ', style: { fg: C.gray } }, ...messageLink(jobFor[0], 40)] : []),
      ]
    : req && reqInfo
    ? [
        { text: '← back', style: { fg: C.cyan, bold: true }, action: closeAgent },
        { text: ' ', style: {} },
        { text: ` ▣ Request ${req.topicId ?? ''} `, style: { bg: C.blue, fg: 16, bold: true } },
        { text: ` ${reqInfo.mark} ${reqInfo.state}  `, style: { fg: reqInfo.isStale || reqInfo.dropped ? C.gray : C.cyan, bold: true } },
        ...messageLink(req, 50),
      ]
    : inside
    ? [
        { text: '← back', style: { fg: C.cyan, bold: true }, action: closeAgent },
        { text: ' ', style: {} },
        isMain
          ? { text: ` ✻ Claude, live${inside.state === 'running' ? '' : ` · ${inside.state}`} `, style: { bg: C.claude, fg: 231, bold: true } }
          : { text: ` ◇ ${who(inside, S.agents.values())} · ${clip(inside.name, 40)} `, style: { bg: C.magenta, fg: 16, bold: true } },
        ...(insideFor[0] ? [{ text: '  ↳ ', style: { fg: C.gray } }, ...messageLink(insideFor[0], 50)] : []),
      ]
    : S.reviewBack
    ? reviewBackBanner(S.reviewBack, cw - 1)
    : undefined
  // Every session's banner has a second row: its filters.
  const top = sessBanner ? 2 : banner ? 1 : 0
  S.chatTop = top
  const chatRows = Math.max(3, H - status.length - bottom.lines.length - top)
  // The hint Enter opens: its line says so, and the chat lays it out again when that changes (typing doesn't draw).
  const entering = enterHint()
  const ctx: Parameters<typeof chatLines>[0] = {
      turns: S.turns,
      ...(S.awayMark ? { away: S.awayMark } : {}),
      kept: S.kept,
      isResultsOnly: S.isResultsOnly,
      isCommand,
      picked: S.picked,
      cwd,
      now: Date.now(),
      spin: SPIN[S.spinAt % SPIN.length]!,
      toggle: t => { t.isOpen = !t.isOpen; draw() },
      reply: replyTo,
      answer: answerQuestion,
      replying: new Set((S.replyTo?.quotes ?? []).map(q => q.anchor ?? '')),
      react,
      jump,
      save: (anchor, who, text) => saveMessage(anchor, who, text),
      copy: text => copyText(text),
      image: t => imageClick(S.kept.images?.[t.key]),
      hover: S.hover,
      unread: new Set(S.box.unread.map(p => p.id)),
      waiting: new Set(S.box.waiting.map(p => p.id)),
      // The topic's latest message sent before this answer (a topic can hold several).
      messageOf: (id, answering) => {
        const upTo = S.turns.indexOf(answering)
        const before = S.turns.slice(0, upTo + 1)
        // The message given that id; else (older ones) the topic's latest message before this answer.
        const own = before.findLast(t => t.topicId === id) ?? S.turns.find(t => t.topicId === id)
        if (own) return own
        const keys = new Set(S.kept.board.topics.find(t => t.id === id)?.messageKeys ?? [])
        return before.findLast(t => keys.has(t.key)) ?? S.turns.find(t => keys.has(t.key))
      },
      replyOf: t => replyByTurn.get(t),
      isLost: t => lostTurns.has(t),
      chainOf: chainSize,
      openChain: openRequest,
      // A message sent from the review: a click on its 📎 line or its tag opens the review there.
      openAsk,
      reviewHint: t => {
        const h = hintFor(S.kept.reviewHints, t.key, t.at)
        return h ? { arg: h.arg, open: () => openHint(h), enter: h === entering } : undefined
      },
      askAgain,
      work: S.kept.work ?? 'folded',
      poke: draw,
      isWorking: S.isWorking,
      agentName: id => { const a = S.agents.get(id); return a ? `${who(a, S.agents.values())} · ${a.name}` : undefined },
      openAgent,
      continueAgent,
      openMessage,
      setRead,
      dismiss,
      // Only once Claude Code echoes messages: before that, "sent" can't tell taken in from not.
      ...(echoes ? { unsend, ownTurn } : {}),
      ...((): { tabTurn?: string } => {
        const t = S.held.length ? undefined : tabTarget()
        return t && 'turn' in t ? { tabTurn: t.turn.key } : {}
      })(),
      heldBelow: S.held.some(inQueueNow),
      media: inlineImages.media(),
      firedBy: t => {
        const j = t.fired?.job ? S.jobs.list.find(x => x.toolId === t.fired!.job) : undefined
        return j ? { label: `${jobMark(j)} scheduled job ran: “${jobName(j, 50)}”`, open: () => openJob(j.toolId) } : t.fired ? { label: `⏰ a scheduled job ran${t.fired.prompt ? `: “${preview(t.fired.prompt, 50)}”` : ''}` } : undefined
      },
  }
  // The system view's lines follow its list (sysJobs.version) and its confirm step, which change without a turn.
  const viewKey = `${cw}|${req?.key ?? ''}|${inside?.id ?? ''}|${S.agentView}|${job?.toolId ?? ''}|${shell?.id ?? ''}|${sysJobs.version}|${sysEntry ? `${sysEntry.key}|${S.sysConfirm}|${S.sysRemoving}` : ''}`
  // The main chat is laid out on every frame, each message copied from the last frame when nothing
  // it shows can have changed (see chatEpoch). The other views reuse their layout on the spinner's frames.
  const isMainChat = !shell && !job && !sysEntry && !(req && reqInfo) && !inside
  const reuse = !isMainChat && !S.isGameOpen && !S.setupView && !S.sessionsView && !S.bugView && !S.review && spinOnly && chatCache?.key === viewKey && Date.now() - chatCache.at < 1000
  spinOnly = false
  // The game's frames lay out no chat: only the game, 10 times a second.
  if (!reuse && !S.isGameOpen && !S.setupView && !S.sessionsView && !S.bugView && !S.review)
    chatCache = {
      key: viewKey,
      at: Date.now(),
      out: sysEntry
        ? systemLines(sysEntry, {
            isClaude: sysJobs.byClaude.has(sysEntry.key),
            isDaemon: !!claudeCodeOwn(sysEntry, jobIds()),
            isConfirming: S.sysConfirm === sysEntry.key,
            isRemoving: S.sysRemoving === sysEntry.key,
            remove: () => { S.sysConfirm = sysEntry.key; draw() },
            confirm: () => void removeSystem(sysEntry.key),
            keep: () => { S.sysConfirm = ''; draw() },
            copy: text => copyText(text),
            now: Date.now(),
          }, { ...ctx, turns: S.turns.filter(t => t.aboutJob === S.jobView) }, cw - 2)
        : shell
        ? shellLines(shell, {
            by: shellBy(shell),
            for: jobFor,
            ...(shell.outputFile ? { output: readOutput(shell.outputFile) } : {}),
            openMessage,
            openAgent,
            stop: () => { submit(stopText(shell)); toast('Asked Claude to stop it.') },
            rerun: () => rerunShell(shell.id),
            copy: text => copyText(text),
            now: Date.now(),
          }, { ...ctx, turns: S.turns.filter(t => t.aboutJob === shell.id) }, cw - 2)
        : job
        ? jobLines(job, {
            by: jobBy(job),
            for: jobFor,
            runs: job.runs.map(r => ({ at: r.at, ...(r.turn && S.turns.some(t => t.key === r.turn) ? { open: () => openFired(r.turn!) } : {}) })),
            openMessage,
            openAgent,
            cancel: () => cancelJob(job),
            copy: text => copyText(text),
            now: Date.now(),
            ...(() => {
              const e = sysJobs.entries.find(x => { const own = claudeCodeOwn(x, [job.id]); return !!own && 'job' in own })
              return e ? { system: { text: `also in ${e.kind === 'cron' ? `your crontab, line ${e.lineNo}` : `launchd, ${e.label}`}: ${clip((e.line ?? e.command).replace(/\s+/g, ' '), 80)}`, open: () => openSystem(e.key) } } : {}
            })(),
          }, { ...ctx, turns: S.turns.filter(t => t.aboutJob === job.toolId) }, cw - 2)
        : req && reqInfo
        ? requestLines(req, reqInfo, { ...ctx, askStatus: () => submit('What is the status of this request?') }, cw - 2)
        : inside ? agentLines(inside, S.turns.filter(t => t.aboutAgent === inside.id), ctx, cw - 2) : chatLines({ ...ctx, ...(S.historyFrom ? { earlier: { bytes: S.historyFrom, more: loadEarlier } } : {}), cache: { epoch: chatEpochKey(ctx, lostTurns, replyByTurn, entering), segs: turnSegs } }, cw - 2),
    }
  // Side answers (/btw) sit in the chat itself, after the message that was last when asked.
  const setupView = S.setupView
  const bugView = S.bugView
  const review = S.review
  // The review open now, in the panel's Reviews list (added, its status and comments kept up to date).
  if (review) noteShown(review), attachConvs(review)
  const base = review
    ? { lines: reviewChat(review, cw - 2, chatRows, Date.now(), reviewActs, ctx.spin), anchors: {}, owners: [] }
    : bugView
    ? {
        lines: bugLines(bugView, S, cw - 2, {
          focus: f => (bugFocus(bugView, S, f), draw()),
          toggleDiag: () => ((bugView.attach = !bugView.attach), draw()),
          toggleChat: i => ((bugView.chatAt = i), toast(toggleChat(bugView, i))),
          drop: i => (bugView.images.splice(i, 1), draw()),
          preview: () => (setBugStep(bugView, S, 'preview'), (S.chatScroll = 0), draw()),
          open: () => void sendBug(),
          edit: () => (setBugStep(bugView, S, 'edit'), draw()),
          thumb: (name, path, w) => inlineImages.media().image?.(name, path, w),
        }, bugFlags),
        anchors: {},
        owners: [],
      }
    : sessView
    ? { lines: sessionsBody(sessView, cw - 2, chatRows), anchors: {}, owners: [] }
    : setupView
    ? { lines: viewLines(setupView, cw - 2, { pick: i => void pickExtra(setupView, i), yes: () => installExtra(setupView), no: () => { delete setupView.confirm; draw() } }), anchors: {}, owners: [] }
    : S.isGameOpen ? { lines: gameLines(game, cw - 2, chatRows), anchors: {}, owners: [] } : job || shell || sysEntry || req || inside ? chatCache!.out : local.cards.into(btw.into(chatCache!.out, S.turns.map(t => t.key), cw - 2, { copy: text => copyText(text), spin: ctx.spin }), S.turns.map(t => t.key), cw - 2)
  // Held messages last, in every view: they are the newest, and drawn fresh for their countdown.
  const tt = S.held.length ? tabTarget() : undefined
  const tabbed = tt && 'held' in tt ? tt.held : undefined
  const held = S.held.length && !S.isGameOpen && !S.setupView && !S.sessionsView && !S.bugView && !S.review
    ? heldLines(S.held.map(h => {
        const qs = h.from.replyTo?.quotes ?? []
        const queued = inQueueNow(h)
        // While Claude works on a message of yours: where it goes (the smart queue), and Tab or a click to move it.
        const movable = S.isWorking && queueOn() && !steers(h.from) && runningMine().length > 0
        const adds = movable && leansAdd(h) ? S.turns.findLast(t => t.key === (h.smart?.on ?? runningMine().at(-1)!.key)) : undefined
        const move = movable ? (adds ? { label: '↪ send as its own turn instead', act: () => keepOwn(h) } : { label: '↪ add to current', act: () => addHeld(h) }) : undefined
        return { id: h.id, text: h.text, ...(qs.length ? { quote: qs.length > 1 ? `${qs.length} messages` : preview(qs[0]!.text, 60) } : {}), secs: Math.max(1, Math.ceil((h.until - Date.now()) / 1000)), ...(queued && !adds ? { queued, sendNow: () => sendHeldNow(h) } : {}), ...(adds ? { adds: preview(adds.text, 40) } : {}), ...(move ? { move, isTabbed: tabbed === h } : {}), edit: () => editHeld(h), drop: () => dropHeld(h), image: imageClick(h.from.images.map(i => i.path)) }
      }), cw - 2)
    : undefined
  // The game's hint, last: drawn fresh like held messages, so a spinner frame can show it with no layout.
  stepHint()
  const hint = hintWait?.phase === 'shown' ? hintLines(openGame, () => (setGameHints(false), toast('Game hints off. /game hints on brings them back.'))) : undefined
  const anchors = held ? { ...base.anchors, ...Object.fromEntries(Object.entries(held.anchors).map(([k, v]) => [k, v + base.lines.length])) } : base.anchors
  const chat = held || hint ? [...base.lines, ...(held?.lines ?? []), ...(hint ?? [])] : base.lines
  const owners = base.owners.slice()
  held?.owners.forEach((o, i) => (owners[base.lines.length + i] = o))
  S.anchors = anchors
  S.owners = owners
  S.chatLines = chat
  S.chatLeft = cx
  S.chatTotal = chat.length
  S.chatRows = chatRows
  // Scrolled up, the lines on screen stay where they are as more comes in under them (Claude's words,
  // a reply): rows are counted from the bottom, so they would move up under the pointer, and a click
  // aimed at a 👍 would land on what came up into its place. In the same view only.
  const chatView = [cw, S.agentView, S.requestView, S.jobView, !!S.setupView, !!S.sessionsView, !!S.bugView, !!S.review, S.isGameOpen, S.historyFrom].join('|')
  if (S.chatScroll > 0 && !S.pendingJump && chatWas.view === chatView && chat.length > chatWas.total) S.chatScroll += chat.length - chatWas.total
  chatWas = { view: chatView, total: chat.length }
  if (S.pendingJump) {
    const jump = S.pendingJump
    const at = anchors[jump]
    S.pendingJump = ''
    // A reply the chat can't draw: counted read, or it would stay in Unread with nowhere to go.
    const part = jump.startsWith('part:') ? jump.slice(5) : ''
    if (at == null && jump === 'away') {
      // The divider isn't in this view (an agent's, say): the chat stays where it is.
    } else if (at == null)
      setImmediate(() => {
        if (part && !S.read.has(part)) {
          markRead([part])
          toast('Couldn\'t find that reply in the chat: marked it read.')
        } else toast('Couldn\'t find that message in this view.')
      })
    // What came while you were away: from its divider down (the top of the chat).
    else S.chatScroll = Math.max(0, chat.length - at - (jump === 'away' ? chatRows : Math.floor((chatRows * 2) / 3)))
  }
  S.chatScroll = Math.max(0, Math.min(S.chatScroll, chat.length - chatRows))
  const endAt = chat.length - S.chatScroll
  const view = chat.slice(Math.max(0, endAt - chatRows), endAt)
  const lead = chatRows - view.length
  const viewStart = Math.max(0, endAt - chatRows)
  S.chatOrigin = viewStart - lead
  // Unread replies on screen: note which of their lines are in view (the timer adds the time).
  S.inView = new Set()
  for (const p of S.box.unread) {
    const a = anchors[`part:${p.id}`]
    const b = anchors[`partEnd:${p.id}`]
    if (a == null || b == null || a >= endAt || b <= viewStart) continue
    const rec = S.seen.get(p.id) ?? { lines: new Set<number>(), ms: 0, total: 0, words: 0 }
    rec.total = b - a
    rec.words = p.part.text.split(/\s+/).filter(Boolean).length
    for (let i = Math.max(a, viewStart); i < Math.min(b, endAt); i++) rec.lines.add(i - a)
    S.seen.set(p.id, rec)
    S.inView.add(p.id)
  }
  if (banner) frame[0] += ' ' + lineText(banner, cw - 1, 1, cx + 1)
  if (sessBanner) frame[1] += ' ' + lineText(sessBanner[1]!, cw - 1, 2, cx + 1)
  const moreTag = S.chatScroll > 0 ? ` ↓ ${S.chatScroll} more lines ` : ''
  // Images in view, drawn after the text (not under the ↓ tag); one already there isn't wiped.
  let picsOut = ''
  let picsBefore = ''
  if (!S.turns.length && !btw.asides.length && !local.cards.list.length && !S.held.length && !S.isGameOpen && !S.setupView && !S.sessionsView && !S.bugView && !S.review && !sysEntry) {
    const hello = [
      [{ text: 'clued', style: { bold: true, fg: C.cyan } }, { text: `  on Claude Code · ${cwd.replace(homedir(), '~')}`, style: { fg: C.gray } }],
      [{ text: 'Your messages sit on the right, Claude\'s answers on the left, its work folded into one line.', style: { fg: C.gray } }],
      [{ text: 'Click ↩ reply or a reaction under any message. Unread replies and your messages are on the left.', style: { fg: C.gray } }],
    ] as Line[]
    hello.forEach((l, i) => (frame[i + 1 + top] += ' ' + lineText(l, cw - 1, i + 2 + top, cx + 1)))
    for (let r = 0; r < chatRows; r++) if (r < 1 || r > 3) frame[r + top] += ' '.repeat(cw)
    const none = inlineImages.frame([], 0)
    picsOut = none.out
    picsBefore = none.before
  } else {
    const pics = inlineImages.frame(view.map((line, i) => ({ line, row: top + lead + i + 1 })), cx + 2, moreTag ? [{ row: chatRows + top, col0: cx + cw - cells(moreTag) + 1, col1: cx + cw }] : [])
    picsOut = pics.out
    picsBefore = pics.before
    for (let r = 0; r < chatRows; r++) {
      const raw = r >= lead ? pics.lines.get(r - lead) ?? view[r - lead]! : []
      // A reused layout has last frame's spinners: turned to this frame's.
      const line = reuse ? turnSpins(raw, ctx.spin) : raw
      const marked = r >= lead ? selCells(viewStart + r - lead) : undefined
      frame[r + top] += ' ' + lineText(marked ? markCells(line, marked[0], marked[1]) : line, cw - 1, r + top + 1, cx + 1)
    }
  }
  // A scrolled-up chat says so.
  if (moreTag) {
    const tag = moreTag
    regions.unshift({ row: chatRows + top, x0: cx + cw - cells(tag), x1: cx + cw, action: () => { S.chatScroll = 0; draw() } })
    overlays.push({ row: chatRows + top, col: cx + cw - cells(tag) + 1, text: `${sgr({ inverse: true, fg: C.cyan })}${tag}${sgr()}` })
  }
  bottom.lines.forEach((l, i) => (frame[top + chatRows + i] += ' ' + lineText(l, cw - 1, top + chatRows + i + 1, cx + 1)))
  S.inputGeo = bottom.textRow == null ? null : { row: top + chatRows + bottom.textRow + 1, col: cx + 4, first: bottom.first!, count: bottom.count!, inner: bottom.inner! }
  status.forEach((s, i) => {
    const r = top + chatRows + bottom.lines.length + i
    // In the review, the status line says what Claude has of the PR, on its right.
    const note = (S.review || (S.reviewBack && banner && !S.agentView && !S.requestView && !S.jobView)) && i === status.length - 2 ? reviewNote(s, cw - 1, r + 1, cx + 1) : ''
    frame[r] += `${i === status.length - 1 ? modeRow(cw - 1, r + 1, cx) : s + note}${sgr()}\x1b[K`
  })
  // The review's panel, now that its chat area knows where you are.
  // After an ask, in the chat, the panel still shows the PR: a click goes back to the review, there.
  const rv = S.review ?? reviewBehind()
  if (rv && panelShown()) {
    const spin = SPIN[S.spinAt % SPIN.length]!
    const claudeState: Span[] = [S.isWorking ? { text: `${spin} working`, style: { fg: C.cyan } } : { text: '○ idle', style: { fg: C.faint } }]
    rv.seen = rv.pr ? seenOf(rv.pr.url) : []
    const panel = reviewPanel(rv, pw, H, S.review ? reviewActs : backActs, claudeState, Date.now())
    // Under the file picker it dims, as the chat does.
    const rows = rv.picker ? dimLines(panel) : panel
    for (let r = 0; r < H; r++) frame[r] = lineText(rows[r] ?? [], pw, r + 1, 0) + `${sgr({ fg: S.dragging ? C.cyan : C.faint })}│${sgr()}` + frame[r]
    regions.push({ row: -1, x0: pw + 1, x1: pw + 1, action: () => {} }) // the divider (drag)
  }


  // A terminal that reorders whole rows itself (CLUED_BIDI=terminal) keeps each column's text in its cells.
  if (bidiMode() === 'terminal') frame.forEach((f, r) => (frame[r] = holdColumns(f, overlays.filter(o => o.row === r + 1).map(o => o.text).join(''))))
  // Only the rows that changed since the last frame are written (with what is drawn over them): a
  // frame of a long chat is 13 KB, and most frames change a few rows. All of them after anything else
  // drew on the screen (a resize, the session picker), when images are drawn or taken off, and once
  // a second whatever happens, so nothing stays wrong for long.
  const rows = frame.map((f, r) => `\x1b[${r + 1};1H${f}${f.includes('\x1b[K') ? '' : '\x1b[K'}${overlays.filter(o => o.row === r + 1).map(o => `\x1b[${o.row};${o.col}H${o.text}`).join('')}`)
  const strays = overlays.filter(o => o.row < 1 || o.row > H).map(o => `\x1b[${o.row};${o.col}H${o.text}`).join('')
  overlays.length = 0
  const whole = !written || written.length !== H || picsBefore || picsOut || Date.now() - writtenAt > 1000
  let buf = '\x1b[?2026h\x1b[?25l\x1b[H' + picsBefore
  rows.forEach((r, i) => (whole || r !== written![i]) && (buf += r))
  buf += strays + picsOut
  written = rows
  if (whole) writtenAt = Date.now()
  if (bottom.cursor && !S.permissions.length && !S.isGameOpen && !S.setupView && !S.sessionsView && (!S.review || S.review.writing) && S.bugView?.step !== 'preview') {
    const cr = top + chatRows + bottom.cursor.row + 1
    const cc = cx + 1 + bottom.cursor.col + 1
    buf += `\x1b[${cr};${cc}H\x1b[?25h`
    // No cursor to show: it rests on the last row, as after a frame that wrote every row (what a
    // reader of the screen, tests among them, takes as a frame drawn whole).
  } else buf += `\x1b[${H};1H`
  buf += '\x1b[?2026l'
  out.write(buf)
  if (rehover) {
    rehover = false
    S.panelHover = S.isOnPanel ? hoverAt(S.panelRow) : ''
    if (S.panelHover) keepChatFrame()
  }
}

const overlays: { row: number; col: number; text: string }[] = []
/** The chat as the last frame drew it: which view, and how many lines (see paint). */
let chatWas = { view: '', total: 0 }

/**
 * The PR row (see rowKeyOf) at this screen row of the last frame; '' for none. Only a PR's row follows
 * the pointer (its ✓ done, on the same line): no row grows or moves under it.
 */
const hoverAt = (r: number) => {
  const k = r > 0 && panelCache?.shown[r - 1] ? rowKeyOf(panelCache.shown[r - 1]!) ?? '' : ''
  return k.startsWith('reviews:') ? k : ''
}
/** After the wheel moved a panel box: once drawn, the PR under the pointer (if one) shows its ✓ done. */
let rehover = false

/** The rows the last frame wrote (see paint), and when it last wrote them all; none: write them all. */
let written: string[] | undefined
let writtenAt = 0

function paintPicker(W: number, H: number) {
  const p = S.picker!
  const L: Line[] = [
    [{ text: ' Resume a session', style: { bold: true, fg: C.cyan } }, { text: `   ${cwd.replace(homedir(), '~')}`, style: { fg: C.gray } }],
    [{ text: ' ↑↓ choose · Enter open · Esc new session', style: { fg: C.faint } }],
    [],
  ]
  const ago = (ms: number) => {
    const m = Math.round((Date.now() - ms) / 60000)
    return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`
  }
  const room = H - L.length
  const first = Math.max(0, Math.min(p.at - Math.floor(room / 2), p.sessions.length - room))
  // A branch says what it branched from (/branch): its first words are the original's.
  const titles = local.titles(p.sessions, cwd)
  p.sessions.slice(Math.max(0, first), Math.max(0, first) + room).forEach((s, i) => {
    const idx = Math.max(0, first) + i
    const on = idx === p.at
    const open = () => { S.picker = null; start(s.id) }
    L.push([
      { text: on ? ' ▸ ' : '   ', style: { fg: C.cyan }, action: open },
      { text: clip(titles[idx] ?? s.title, W - 20), style: on ? { bold: true, fg: C.cyan } : {}, action: open },
      // Its first blank is the edge of the time's column (see holdColumns).
      { text: `  ${ago(s.mtime)}`, style: { fg: C.gray }, action: open, edge: true },
    ])
  })
  let buf = '\x1b[?2026h\x1b[?25l'
  for (let r = 0; r < H; r++) buf += `\x1b[${r + 1};1H` + holdColumns(lineText(L[r] ?? [], W, r + 1, 0))
  out.write(buf + '\x1b[?2026l')
}

// ---- Input -------------------------------------------------------------------------

function answerPermission(allow: boolean) {
  const p = S.permissions.shift()
  if (p) S.claude?.answerPermission(p.requestId, allow, p.input)
  draw()
}

/** What was in the box when the card last looked (by question): new text there is choosing ✎ Other. */
let askSeen = ''

/** Typing in the box while Claude's question is open chooses ✎ Other on it (ask.ts typedOther). */
function syncAsk(a: Ask) {
  const seen = `${a.requestId}\n${a.at}\n${S.text}`
  if (seen === askSeen) return
  askSeen = seen
  if (S.text.trim()) typedOther(a)
}

/** A number or a click on the card: an option, or ✎ Other, which gives the input box the keys. */
function pickAsk(n: number) {
  const a = S.asks[0]
  if (a) {
    syncAsk(a)
    if (pick(a, n) && a.other && n === askNow(a).options.length) S.artFocus = false
  }
  draw()
}

/** Enter on Claude's question: the options picked on the card, and what's typed in the box when ✎ Other is chosen (or nothing is picked). */
function sendAsk() {
  const a = S.asks[0]
  if (!a) return
  syncAsk(a)
  const typed = S.text.trim()
  const used = !!typed && takesTyped(a)
  const r = answer(a, typed)
  if (r === 'empty') return toast('Pick an option, or type your own answer.')
  if (r === 'type') return toast('Type your answer in the box, or pick one of the options.')
  if (used) {
    S.text = ''
    S.cursor = 0
  }
  if (r === 'done') {
    S.asks.shift()
    logSend('ask', { answers: a.answers })
    S.claude?.answerAsk(a.requestId, answeredInput(a))
  }
  draw()
}

function dismissAsk() {
  const a = S.asks.shift()
  if (a) S.claude?.answerAsk(a.requestId, a.input, DISMISSED)
  draw()
}

function insert(s: string) {
  cutSelection()
  S.text = S.text.slice(0, S.cursor) + s + S.text.slice(S.cursor)
  S.cursor += s.length
  S.historyAt = -1
  // Writing while Claude works on a message of yours: Haiku starts now, so it is warm by Enter.
  if (!S.text.startsWith('/') && !smart.isRunning && smartApplies()) smart.warm()
}

const prevChar = (i: number) => {
  const cp = S.text.codePointAt(i - 2)
  return cp != null && cp > 0xffff ? 2 : 1
}

/** What /help, /status and the rest (app/local.ts) need of the app. */
function localCtx(): LocalCtx {
  const used = (S.usage.input_tokens ?? 0) + (S.usage.cache_read_input_tokens ?? 0) + (S.usage.cache_creation_input_tokens ?? 0)
  return {
    cwd,
    turns: S.turns,
    after: S.turns.at(-1)?.key ?? '',
    own: [...OUR_COMMANDS, ...LOCAL_COMMANDS, ...PLUGIN_COMMANDS],
    status: () => ({ cliVersion: cluedVersion(), sessionId: S.sessionId, cwd, here: (S.sessionId && lastCwd(cwd, S.sessionId)) || cwd, model: S.model, permissionMode: S.permissionMode, contextUsed: used, contextSize: S.contextWindow || knownWindows[S.model] || 0, costUsd: S.costUsd, extra: [
      ...(S.kept.forkOf ? [['Branch of', `${S.kept.forkOf.id}${S.kept.forkOf.name ? ` (as “${S.kept.forkOf.name}”)` : ''}`] as [string, string]] : []),
      ...((S.sessionId ? S.kept.addDirs ?? [] : local.fresh).length ? [['Added folders', (S.sessionId ? S.kept.addDirs ?? [] : local.fresh).join('\n')] as [string, string]] : []),
    ] }),
    copy: (text, note) => copyText(text, note),
    toast,
    account: done => auth.account(line => done(line ? accountLine(line) : line)),
    permissionMode: S.permissionMode,
    setMode: mode => {
      if (!S.claude) start(S.sessionId || undefined)
      switchMode(mode)
    },
    send: text => sendTyped(text),
    sessionId: S.sessionId,
    isWorking: S.isWorking,
    kept: S.kept,
    restart: args => {
      // What the app keeps is read again as Claude Code starts: written first.
      if (S.sessionId) saveKept(S.sessionId, S.kept, true)
      passArgs.push(...args)
      start(S.sessionId || undefined)
      passArgs.splice(passArgs.length - args.length, args.length)
    },
    adopt: (id, more) => {
      S.sessionId = id
      S.kept = { ...S.kept, ...more }
      saveKept(id, S.kept, true)
      sysSession()
      refreshStatus()
    },
    shown: (card: Card) => {
      if (S.agentView || S.requestView || S.jobView) toast(`/${card.title} is in the chat: ← back, or Esc.`)
      else S.pendingJump = `card:${card.id}`
      draw()
    },
  }
}

// ---- /model: switching model and effort on the running Claude Code -----------------------

/** One of Claude Code's flags as the app passes it (the last one given), or undefined. */
function flagOf(flag: string): string | undefined {
  const i = passArgs.lastIndexOf(flag)
  return i >= 0 ? passArgs[i + 1] : undefined
}

/** A flag for each Claude Code the app starts from now on, in place of any given before. */
function setFlag(flag: string, value: string) {
  for (let i = passArgs.indexOf(flag); i >= 0; i = passArgs.indexOf(flag)) passArgs.splice(i, 2)
  passArgs.push(flag, value)
}

/** Claude Code again on this session (it takes the flags set): what the app keeps is written first, as start reads it. */
function restartHere() {
  if (S.sessionId) saveKept(S.sessionId, S.kept, true)
  start(S.sessionId || undefined)
}

/**
 * Switches model, and the effort with it when given: the running Claude Code changes (set_model) and
 * the conversation goes on. One that can't is started again on this session with --model, as before.
 * Either way the choice holds for this session: each start from now on, and after a /reload.
 */
function switchModel(value: string, effort?: string) {
  const remember = () => {
    setFlag('--model', value)
    S.kept.model = value
    keep()
  }
  const claude = S.claude
  const restart = () => {
    remember()
    if (effort) rememberEffort(effort)
    restartHere()
    const m = S.models.find(x => x.value === value)
    toast(`Model: ${modelName(m?.resolved ?? value)}${effort ? ` · ${effortLabel(effort).toLowerCase()}` : ''}`)
  }
  if (!claude) return restart()
  claude.setModel(value, r => {
    if (S.claude !== claude) return
    if (!r.ok && r.code === 'not_found') return toast(`Claude Code has no model “${value}”: ${r.error}`)
    if (!r.ok) return restart()
    if (typeof r.response?.model === 'string' && r.response.model) S.model = r.response.model
    remember()
    if (effort) return switchEffort(effort, modelName(S.model))
    refreshStatus()
    toast(`Model: ${modelName(S.model)}`)
  })
}

function rememberEffort(level: string) {
  setFlag('--effort', level)
  S.kept.effort = level
  effortLevel = level
  keep()
}

/** Claude Code's effort levels, for /effort before it has listed its models. */
const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']

/** The model in use, as Claude Code listed it (undefined before it has). */
const modelInUse = () => S.models[currentAt(S.models, flagOf('--model') ?? settingsModel, S.model)]

/** The effort levels /effort offers: the model in use's, or all of them while its levels aren't known. */
const effortLevels = () => (S.models.length ? (modelInUse()?.efforts ?? EFFORT_LEVELS) : EFFORT_LEVELS)

/** The effort level from now on (apply_flag_settings); a Claude Code that can't is started again with --effort. */
function switchEffort(level: string, model = '') {
  const say = () => toast(`${model ? `Model: ${model} · ${effortLabel(level).toLowerCase()}` : effortLabel(level)}`)
  const claude = S.claude
  if (!claude) return rememberEffort(level), say()
  claude.setEffort(level, r => {
    if (S.claude !== claude) return
    rememberEffort(level)
    if (!r.ok) restartHere()
    refreshStatus()
    say()
  })
}

/** Enter (or a click) on the /model card: what changed switches, and the card closes. */
function choosePicked() {
  const p = S.modelPicker
  if (!p) return
  S.modelPicker = null
  const c = choice(p)
  if (c.model) switchModel(c.model.value, c.effort)
  else if (c.effort) switchEffort(c.effort)
  else toast(`Kept ${p.models[p.at]?.name ?? 'the model'}.`)
  draw()
}

/** Keys while the /model card is open: it takes them all. */
function pickerKey(k: string) {
  const p = S.modelPicker!
  if (k === '\x1b[A') move(p, -1)
  else if (k === '\x1b[B') move(p, 1)
  else if (k === '\x1b[D' || k === '\x1b[C') shiftEffort(p, k === '\x1b[C' ? 1 : -1)
  else if (/^[1-9]$/.test(k)) move(p, 0, Number(k) - 1)
  else if (k === '\r') return choosePicked()
  else if (k === '\x1b' || k === '\x03') S.modelPicker = null
  draw()
}

function runCommand(text: string): boolean {
  const [cmd, ...rest] = text.slice(1).split(/\s+/)
  const arg = rest.join(' ').trim()
  const ctx = localCtx()
  if (local.run(cmd ?? '', arg, ctx)) return true
  if (plugins.command(cmd ?? '', arg, { ...ctx, isBusy: () => S.isWorking, ...(S.claude ? { reload: done => S.claude?.reloadPlugins(done) ?? done({ ok: false, error: 'Claude Code stopped' }) } : {}) })) return true
  if (auth.command(cmd ?? '', arg)) return true
  switch (cmd) {
    case 'exit':
    case 'quit':
      askQuit()
      return true
    case 'detach':
      if (term?.isLocal) toast('clued runs in this window (CLUED_BACKGROUND=off, or it couldn\'t start in the background): nothing to detach from.')
      else detach()
      return true
    case 'reload':
      // bin/clued starts the app again on this session when it exits with 75 (kept running in the
      // background, the holder starts its own successor: see quit).
      quit(75)
      return true
    case 'update':
      openUpdate(arg)
      return true
    case 'clear':
      start()
      toast('New session.')
      return true
    case 'account':
      if (arg) switchAccount(arg)
      else showAccounts()
      return true
    case 'resume':
      S.picker = { sessions: listSessions(cwd), at: 0 }
      draw()
      return true
    case 'effort': {
      // As /model: alone it opens the same card (←/→ the effort); /effort <level> sets it straight away.
      const want = arg.trim().toLowerCase()
      const m = modelInUse()
      const levels = effortLevels()
      if (!want) {
        if (!S.models.length) toast(`Claude Code has not listed its models yet. /effort <level> sets it: ${EFFORT_LEVELS.join(', ')}.`)
        else {
          S.modelPicker = newPicker(S.models, currentAt(S.models, flagOf('--model') ?? settingsModel, S.model), effortLevel)
          draw()
        }
      } else if (m && !m.efforts.length) toast(`${m.name} has no effort levels.`)
      else if (!levels.includes(want)) toast(`No “${want}” effort${m ? ` for ${m.name}` : ''}: ${levels.join(', ')}.`)
      else switchEffort(want)
      return true
    }
    case 'model':
      if (arg) switchModel(arg)
      else if (!S.models.length) toast('Claude Code has not listed its models yet. /model <name> switches: opus, sonnet, haiku or a model id.')
      else {
        S.modelPicker = newPicker(S.models, currentAt(S.models, flagOf('--model') ?? settingsModel, S.model), effortLevel)
        draw()
      }
      return true
    case 'results':
      S.isResultsOnly = !S.isResultsOnly
      draw()
      return true
    case 'demo':
      S.isDemo = arg === 'off' ? false : arg === 'on' ? true : !S.isDemo
      // Your last 3 messages get some at once, and every message you send from now on.
      if (S.isDemo) for (const t of S.turns.filter(x => !x.reaction && !x.text.startsWith('/')).slice(-3)) demoAgents(t)
      toast(S.isDemo ? 'Demo on: fake agents on your last 3 messages and the next ones (drawn only, no tokens). /demo again to stop.' : 'Demo off.')
      return true
    case 'work': {
      // /work folded|edits|all, or /work alone to go round them.
      const order: Work[] = ['folded', 'edits', 'all']
      const want = arg.trim() as Work
      setWork(order.includes(want) ? want : order[(order.indexOf(S.kept.work ?? 'folded') + 1) % 3]!)
      draw()
      return true
    }
    case 'notify': {
      // /notify on|always|off, or /notify alone to go round them; test sends one; uninstall removes
      // the Windows click handler (and turns notifications off, as the next toast would set it up again).
      if (arg.trim() === 'test') {
        notify('Claude asks you · test', 'This is how a question from Claude will look.')
        toast('Sent a test notification.')
        return true
      }
      if (arg.trim() === 'status') {
        const ctx = localCtx()
        ctx.shown(local.cards.add({ title: 'notify', about: 'where notifications go, and how the last one went', after: ctx.after, body: w => notifyStatus().flatMap(t => wrap([{ text: t }], w)) }))
        return true
      }
      const want = arg.trim() as Notify | 'uninstall'
      if (want === 'uninstall') {
        if (!IS_WSL && process.platform !== 'win32') return toast('Nothing to remove: only Windows has a click handler (clued-focus).'), true
        notifyMode = 'off'
        savePrefs()
        void (handler ?? Promise.resolve()).then(() => removeClickHandler(handlerIo())).then(r => {
          handler = handlerDone = undefined
          toast(r.ok ? 'Removed the click handler (clued-focus) and turned notifications off. /notify on sets them up again.' : `Turned notifications off, but could not remove the click handler: ${r.error}`)
        })
        draw()
        return true
      }
      notifyMode = NOTIFY_MODES.includes(want) ? want : NOTIFY_MODES[(NOTIFY_MODES.indexOf(notifyMode) + 1) % 3]!
      savePrefs()
      if (notifyMode !== 'off') void clickHandler()
      toast(notifyMode === 'off' ? 'Notifications off.' : notifyMode === 'always' ? 'Notifications always: each time Claude waits on you, even while you type.' : "Notifications on: each time Claude waits on you, unless you're typing here.")
      draw()
      return true
    }
    case 'setup':
      openSetup()
      return true
    case 'sessions':
      openSessions()
      return true
    case 'review':
      openReview(arg)
      return true
    case 'game': {
      // /game opens Comet, as Ctrl+G does; /game hints on|off: its hint while you wait on Claude.
      const [what, how] = arg.split(/\s+/)
      if (what === 'hints' && (how === 'on' || how === 'off')) {
        setGameHints(how === 'on')
        toast(how === 'on' ? 'Game hints on: after a while of waiting on Claude, a line says Ctrl+G plays Comet.' : 'Game hints off. /game hints on brings them back.')
      } else if (arg) toast(`Usage: /game, or /game hints on | off (hints are ${gameHintsOff ? 'off' : 'on'})`)
      else openGame()
      return true
    }
    case 'feedback':
    case 'bug':
    case 'report':
    case 'issue':
      openBug(arg)
      return true
    case 'btw': {
      if (!arg) return toast('Usage: /btw <question>: a quick side question. It sees the conversation, but stays out of it.'), true
      const m = passArgs.lastIndexOf('--model')
      btw.ask(arg, { sessionId: S.sessionId, model: m >= 0 ? passArgs[m + 1] ?? '' : S.model, cwd, after: S.turns.at(-1)?.key ?? '' })
      if (S.agentView || S.requestView || S.jobView) toast('The side answer is in the chat: ← back, or Esc.')
      else S.chatScroll = 0
      return true
    }
    case 'hold': {
      // /hold <seconds>: how long a message waits before it goes (0 sends at once); /hold alone says.
      const secs = Number(arg.replace(/\s*s$/, ''))
      if (arg && !(arg.trim() && secs >= 0 && secs <= 60)) return toast('Usage: /hold <seconds>, from 0 (send at once) to 60.'), true
      if (arg) {
        holdSet = Math.round(secs * 1000)
        savePrefs()
      }
      const ms = holdMs()
      toast(ms ? `Messages wait ${ms / 1000} s before they go: ✎ edit or ✕ delete under one, Ctrl+Z takes the last one back. /hold 0 sends at once.` : 'Messages go at once. /hold 3 gives you 3 s to edit or delete one.')
      return true
    }
    case 'queue': {
      // /queue on|off, or /queue alone to flip it; /queue smart on|off, or /queue smart alone to say how it does.
      const want = arg.trim()
      const sm = /^smart(?:\s+(\S+))?$/.exec(want)
      if (sm) {
        const to = sm[1]
        if (to && to !== 'on' && to !== 'off') return toast('Usage: /queue smart on | off'), true
        if (to) {
          smartSet = to === 'on'
          savePrefs()
          if (!smartSet) smart.stop()
        }
        toast(smartOn() ? `Smart queue on: ${countsLine(smart.counts)}.` : 'Smart queue off: messages sent while Claude works wait in queue (Tab adds one).')
        return true
      }
      if (want && want !== 'on' && want !== 'off') return toast('Usage: /queue on | off, or /queue smart on | off'), true
      queueSet = want ? want === 'on' : !queueOn()
      savePrefs()
      toast(queueSet ? 'A message you send while Claude works waits for its turn to end, then goes as a turn of its own.' : 'Messages go at once, even while Claude works: Claude Code adds them to the running turn.')
      // Off: what waits goes now.
      pump()
      return true
    }
    case 'panel':
    case 'threads':
      S.isFolded = !S.isFolded
      savePrefs()
      draw()
      return true
  }
  return false
}

function enter() {
  const items = menuItems()
  let text = S.text
  if (items.length && !items.includes(text.slice(1).trim())) text = `/${items[S.menuAt] ?? items[0]}`
  text = text.replace(/\s+$/, '')
  if (!text.trim()) {
    // Nothing typed, under a message that names a PR: its hint opens the review.
    const h = liveHint()
    if (h) openHint(h)
    return
  }
  S.history.push(text)
  S.historyAt = -1
  S.text = ''
  S.cursor = 0
  S.menuAt = 0
  // Slash commands go at once (Claude Code's own ones too); a message waits out the hold first.
  if (text.startsWith('/')) {
    if (runCommand(text)) return
    // The reply and the images in the box go with it, and the box starts afresh.
    const from = here()
    S.replyTo = null
    S.images = []
    return submit(text, {}, from)
  }
  sendTyped(text)
}

/** What an Esc can close, as one string: an Esc that changes it closed something (see key). */
const closable = () => JSON.stringify([S.isGameOpen, !!S.setupView, !!S.sessionsView, S.bugView?.step ?? '', !!S.review, S.review?.picker ? 1 : 0, S.agentView, S.requestView, S.jobView, !!S.search, !!S.replyTo, S.isLegend, S.asks.length, S.picked, S.text, local.cards.list.length, btw.asides.length, !!S.modelPicker, !!S.picker, !!S.sel, auth.flow?.step ?? '', S.artFocus, S.panelGrow, S.tabFocus, panelTab()])

/** After something closed, Esc waits this long before it can interrupt Claude again. */
const ESC_GUARD_MS = 1000

/** A key: Esc remembers whether it closed something (so the next one won't interrupt Claude). */
function key(k: string) {
  if (k !== '\x1b') return keyIn(k)
  const before = closable()
  keyIn(k)
  S.isEscClosed = closable() !== before
  if (S.isEscClosed) S.closedAt = Date.now()
}

/** Enter picks or starts something (the game, /setup, a picker, the review outside a reply, the /feedback preview), not a message. */
const isEnterAPick = () => S.isGameOpen || !!S.setupView || !!S.sessionsView || !!S.picker || !!S.modelPicker || (!!S.review && !S.review.writing && !S.review.typing) || S.bugView?.step === 'preview' || !!auth.flow

function keyIn(k: string) {
  // The window gained or lost focus (unread replies only count as read while you are looking).
  if (k === '\x1b[I' || k === '\x1b[O') {
    S.isFocused = k === '\x1b[I'
    // Gone from the window: the pointer is no longer on the panel, so your messages may reorder.
    if (!S.isFocused && S.isOnPanel) {
      S.isOnPanel = false
      S.panelHover = ''
      draw()
    }
    // And a game being played waits for you.
    if (!S.isFocused && S.isGameOpen && game?.state === 'playing') {
      pauseFor(game, '')
      draw()
    }
    return
  }
  // Shift+Enter, where the terminal sends it apart from Enter (keys.ts): a new line where you type, as
  // Alt+Enter is; Enter, as it always was, where Enter picks or starts something rather than sends.
  if (k === SHIFT_ENTER) k = isEnterAPick() ? '\r' : '\x1b\r'
  // Quitting while Claude works: the card takes every key until you choose (askQuit).
  if (S.isQuitCard && quitCardKey(k)) return
  // /login's and /logout's steps take the keys: a sign-in code never reaches the input box's text.
  if (auth.flow && auth.key(k)) return
  if (S.isGameOpen && !S.picker && gameKey(k)) return
  if (S.setupView && !S.picker && setupKey(k)) return
  if (S.sessionsView && !S.picker && sessionsKey(k)) return
  if (S.bugView && !S.picker && !S.modelPicker && bugKeyMain(k)) return
  if (S.review && !S.picker && !S.modelPicker && reviewKey(k)) return
  lastInputAt = Date.now()
  S.quitArmed = k === '\x03' ? S.quitArmed : false
  // With text selected: Ctrl+C copies it, Esc drops it, typing or Backspace replaces it in the input box.
  if (S.sel) {
    if (k === '\x03') {
      copyText(selectedText())
      S.sel = null
      return draw()
    }
    if (k === '\x1b') {
      S.sel = null
      return draw()
    }
    if (['\x7f', '\b', '\x1b[3~', '\x1b\x7f', '\x1b\b', '\x1b[127;5u', '\x1b[127;3u', '\x1bd', '\x1b[3;5~', '\x1b[3;3~', '\x1b[3;9~', '\x17'].includes(k)) {
      if (cutSelection()) return draw()
    }
    if (S.sel?.area !== 'input' || k.startsWith('\x1b') || k < ' ') S.sel = null
  }
  if (S.picker) {
    const p = S.picker
    if (k === '\x1b[A') p.at = Math.max(0, p.at - 1)
    else if (k === '\x1b[B') p.at = Math.min(p.sessions.length - 1, p.at + 1)
    else if (k === '\r') {
      const s = p.sessions[p.at]
      S.picker = null
      start(s?.id)
    } else if (k === '\x1b' || k === '\x03') {
      S.picker = null
      if (!S.claude) start()
    }
    return draw()
  }
  if (S.modelPicker) return pickerKey(k)
  if (S.artFocus && artifactKey(k)) return
  // A tab just opened keeps Esc (it folds it) and Alt+1…5; any other key goes on to the box.
  const altN = /^\x1b[1-5]$/.test(k) ? Number(k[1]) : 0
  if (altN) return tabKey(altN)
  if (S.tabFocus && k !== '\x1b') S.tabFocus = false
  if (S.permissions.length && (k === 'y' || k === 'Y' || k === 'n' || k === 'N')) return answerPermission(k.toLowerCase() === 'y')
  // Claude's question: a number picks an option, unless you are typing your own answer.
  const asking = !S.permissions.length && S.asks.length > 0 && !S.search
  // Once ✎ Other is the one answer, the keys are the box's: digits too.
  const ownWords = asking && S.asks[0]!.other && !askNow(S.asks[0]!).multiSelect
  if (asking && !S.text && !ownWords && /^[1-9]$/.test(k)) return pickAsk(Number(k) - 1)

  const items = menuItems()
  switch (k) {
    case '\r':
      logSend('enter', { text: S.text, ...(S.search ? { mode: 'search' } : S.permissions.length ? { mode: 'permission' } : asking ? { mode: 'ask' } : {}) })
      // A slash command still runs while Claude asks; anything else answers it.
      if (asking && !items.length) return sendAsk()
      if (S.search) {
        const list = recentList()
        const m = list.find(x => x.turn.key === S.picked) ?? list[0]
        if (!m) return toast('No message matches.')
        return jumpTo(m.turn)
      }
      return enter(), draw()
    case '\x1b\r':
    case '\n':
      insert('\n')
      break
    case '\b':
    case '\x1b\x7f':
    case '\x1b\b':
    case '\x1b[127;5u':
    case '\x1b[127;3u':
      // Ctrl+Backspace (Windows Terminal sends ^H for it, kitty-style terminals CSI 127;5u) or
      // Alt+Backspace (⌥⌫: CSI 127;3u with the kitty keyboard protocol, as iTerm2 sends it once asked,
      // keys.ts; ESC DEL with Option as Esc+ or Meta): the word before the cursor.
      deleteWordBack()
      break
    case '\x1bd':
    case '\x1b[3;5~':
    case '\x1b[3;3~':
    case '\x1b[3;9~': // ⌥Delete in iTerm2 without the keyboard protocol
      deleteWordOn()
      break
    case '\x7f':
      if (S.cursor > 0) {
        const n = prevChar(S.cursor)
        S.text = S.text.slice(0, S.cursor - n) + S.text.slice(S.cursor)
        S.cursor -= n
      }
      break
    case '\x1b[3~':
      S.text = S.text.slice(0, S.cursor) + S.text.slice(S.cursor + 1)
      break
    case '\x1b[D':
    case '\x1b[C':
      // ← back and → on, or the other way round in a line that reads right to left.
      if ((k === '\x1b[D') !== cursorRtl()) S.cursor = Math.max(0, S.cursor - prevChar(S.cursor))
      else S.cursor = Math.min(S.text.length, S.cursor + ((S.text.codePointAt(S.cursor) ?? 0) > 0xffff ? 2 : 1))
      break
    case '\x1b[H':
    case '\x1b[1~': // Home in tmux and screen
    case '\x1b[7~': // and rxvt
    case '\x01':
      S.cursor = S.text.lastIndexOf('\n', S.cursor - 1) + 1
      break
    case '\x1b[F':
    case '\x1b[4~': // End in tmux and screen
    case '\x1b[8~': // and rxvt
    case '\x05': {
      const e = S.text.indexOf('\n', S.cursor)
      S.cursor = e < 0 ? S.text.length : e
      break
    }
    case '\x15':
      S.text = S.text.slice(S.cursor)
      S.cursor = 0
      break
    case '\x0b':
      S.text = S.text.slice(0, S.cursor)
      break
    case '\x17': {
      const before = S.text.slice(0, S.cursor).replace(/\S+\s*$/, '')
      S.text = before + S.text.slice(S.cursor)
      S.cursor = before.length
      break
    }
    case '\x1b[1;3A':
    case '\x1b[1;9A':
    case '\x1b[1;5A':
    case '\x1b\x1b[A':
      pickMessage(-1)
      break
    case '\x1b[1;3B':
    case '\x1b[1;9B':
    case '\x1b[1;5B':
    case '\x1b\x1b[B':
      pickMessage(1)
      break
    case '\x1br':
    case '\x1bR':
      // Alt+R: reply to the reply part you are on, or Claude's latest.
      replyPicked()
      break
    case '\x1bs': {
      // On a message (Alt+↑/↓): save it to get back to later, or unsave it.
      const m = S.picked ? S.box.messages.find(x => x.turn.key === S.picked) : undefined
      if (!m) {
        toast('Pick one of your messages with Alt+↑/↓ first, or use ☆ save under any message.')
        break
      }
      saveMessage(`me:${m.turn.key}`, 'me', m.turn.text)
      break
    }
    case '\x1bb':
    case '\x1b[1;3D':
    case '\x1b[1;9D': // ⌥← in iTerm2 without the keyboard protocol
      // On a message (Alt+↑/↓) with nothing typed: back to it. Otherwise a word back.
      if (S.picked && (!S.text || S.search)) {
        const m = S.box.messages.find(x => x.turn.key === S.picked)
        if (m) openMessage(m.turn)
        break
      }
      S.cursor = S.text.slice(0, S.cursor).replace(/\S+\s*$/, '').length
      break
    case '\x1bf':
    case '\x1b[1;3C':
    case '\x1b[1;9C': {
      // On a message with nothing typed: its reply. Otherwise a word on.
      if (S.picked && (!S.text || S.search)) {
        openPickedReply()
        break
      }
      const m = S.text.slice(S.cursor).match(/^\s*\S+/)
      S.cursor += m ? m[0].length : 0
      break
    }
    case '\x1b[A':
      // Searching: the arrows go up and down the matches, as the panel lists them.
      if (S.search) pickMessage(-1)
      else if (items.length) S.menuAt = Math.max(0, S.menuAt - 1)
      // Inside a message of several rows the arrows move between them; from the top row, your earlier messages.
      // An empty box: your last message back to edit, while it can still be taken back.
      else if (!S.text && S.historyAt < 0 && takeBack(true)) {}
      else if (moveRow(-1)) {}
      else if (S.history.length) {
        S.historyAt = S.historyAt < 0 ? S.history.length - 1 : Math.max(0, S.historyAt - 1)
        S.text = S.history[S.historyAt]!
        S.cursor = S.text.length
      }
      break
    case '\x1b[B':
      if (S.search) pickMessage(1)
      else if (items.length) S.menuAt = Math.min(items.length - 1, S.menuAt + 1)
      else if (moveRow(1)) {}
      else if (S.historyAt >= 0) {
        S.historyAt++
        S.text = S.history[S.historyAt] ?? ''
        if (S.historyAt >= S.history.length) S.historyAt = -1
        S.cursor = S.text.length
      }
      break
    case '\x1b[Z':
      // Shift+Tab: the next permission mode, as in Claude Code.
      cycleMode()
      break
    case '\t':
      if (items.length) {
        S.text = `/${items[S.menuAt]} `
        S.cursor = S.text.length
      }
      // Otherwise the newest message sent while Claude works: into the running work, or out of it (the smart queue).
      else tabMove()
      break
    case '\x1b[5~':
      S.chatScroll += Math.max(3, S.chatRows - 3)
      break
    case '\x1b[6~':
      S.chatScroll = Math.max(0, S.chatScroll - Math.max(3, S.chatRows - 3))
      break
    case '\x1b[1;5D':
    case '\x1b[1;5C':
      // Ctrl+←/→: a word back or on (Windows Terminal and most Linux terminals send these); the other
      // way round in a line that reads right to left.
      if ((k === '\x1b[1;5D') !== cursorRtl()) wordBack()
      else wordOn()
      break
    case '\x16':
    case '\x1bv':
    case '\x1bV': {
      // Ctrl+V or Alt+V: an image on the clipboard (text pastes come through the terminal's own paste).
      const img = clipboardImage()
      if (img) attachImage(img)
      else toast('No image on the clipboard. Text pastes with your terminal\'s paste key; in Windows Terminal, add an image with Alt+V.')
      break
    }
    case '\x1a': {
      // Ctrl+Z: the last message you sent, while it can still be taken back, back in the box to edit (as ↑ in an empty box).
      if (!takeBack()) toast(holdMs() ? 'Nothing to take back: Ctrl+Z works while a message waits to go.' : 'Messages go at once: /hold 3 gives you 3 s to take one back.')
      break
    }
    case '\x07':
      // Ctrl+G: a game to play while Claude works.
      openGame()
      break
    case '\x14':
      // Ctrl+T: every session, this one's and the others'.
      openSessions()
      break
    case '\x06':
      // Ctrl+F: search your messages.
      startSearch()
      break
    case '\x0e':
      // Ctrl+N: the next reply you haven't read.
      nextUnread()
      break
    case '\x0f': {
      // Ctrl+O: open or close the last turn's steps.
      const t = S.turns.findLast(x => x.steps.length)
      if (t) t.isOpen = !t.isOpen
      break
    }
    case '\x1b':
      if (S.search) endSearch()
      else if (items.length) {
        S.text = ''
        S.cursor = 0
        // The next menu starts at its first item, not where this one was left.
        S.menuAt = 0
      } else if (S.replyTo) S.replyTo = null
      // A view (agent, request, job, command) closes before anything else: Esc is how you get back.
      else if (S.agentView || S.requestView || S.jobView) closeAgent()
      // Asked from the review: back to it (an ask not sent is dropped; else only with the box empty).
      else if (S.reviewBack && !S.text) backToReview()
      else if (S.isLegend) S.isLegend = false
      // A panel row a click opened (its whole text, its details) closes.
      else if (S.panelGrow) S.panelGrow = ''
      // A tab just opened from the tab row folds.
      else if (S.tabFocus && panelTab()) return openTab('')
      else if (asking) dismissAsk()
      else if (S.picked) S.picked = ''
      else if (local.cards.dismissLast() || btw.dismissLast()) {}
      else if (S.isWorking) {
        // Just after something closed (by Esc, ← back or Ctrl+G), or when the last Esc closed
        // something: an Esc more, to get out, mustn't stop Claude's work (nor send what waits in queue).
        if (Date.now() - S.closedAt < ESC_GUARD_MS || S.isEscClosed) toast('Esc again to interrupt Claude')
        else {
          S.claude?.interrupt()
          toast('Interrupted.')
        }
      }
      break
    case '\x03':
      if (S.text) {
        S.text = ''
        S.cursor = 0
      } else if (S.isWorking) {
        S.claude?.interrupt()
        toast('Interrupted.')
      } else if (S.quitArmed) return askQuit()
      else {
        S.quitArmed = true
        toast('Press Ctrl+C again to quit.')
      }
      break
    case '\x04':
      if (!S.text) return askQuit()
      break
    default:
      if (k >= ' ' || k.length > 1) {
        if (!k.startsWith('\x1b')) {
          insert(k)
          // Only the box changed (a search changes the panel, and which message is picked): the chat
          // keeps its messages laid out, so typing in a long chat echoes at once.
          if (!S.search) return keepChatFrame()
        }
      }
  }
  draw()
}

function mouse(b: number, x: number, y: number, isPress: boolean) {
  const pw = panelW()
  // Pointer moves (no button held): which message is under it.
  if (b === 35) {
    const onPanel = panelShown() && x <= pw
    const panelRow = onPanel ? y : 0
    if (onPanel !== S.isOnPanel || panelRow !== S.panelRow) {
      const wasOn = S.isOnPanel
      S.isOnPanel = onPanel
      S.panelRow = panelRow
      // A row change redraws only when a PR's row (its ✓ done, on the same line) is left or reached;
      // the chat keeps its laid out messages, as only the panel changed. No row grows under the pointer.
      if (onPanel !== wasOn) {
        S.panelHover = hoverAt(panelRow)
        draw()
      } else if (hoverAt(panelRow) !== S.panelHover) {
        S.panelHover = hoverAt(panelRow)
        keepChatFrame()
      }
    }
    // Off the panel, its rows go back to their start: a sideways scroll is for reading one long row.
    if (!onPanel && S.hscroll) {
      S.hscroll = 0
      draw()
    }
    const owner = ownerAt(x, y)
    if (owner !== S.hover) {
      S.hover = owner
      draw()
    }
    return
  }
  // A double-click is two clicks on one spot in a row: a press anywhere else in between (the mode
  // row's ✕, a tab) makes the next click on that spot a click of its own, however soon it comes.
  if (isPress && b < 64 && !(b & 32) && !(Math.abs(S.lastClick.x - x) <= 1 && S.lastClick.y === y)) S.lastClick.at = 0
  // Drag the divider to resize the panel.
  if (b === 0 && isPress && panelShown() && !S.isFolded && x === pw + 1) {
    S.dragging = true
    return draw()
  }
  if (S.dragging) {
    if (b === 32 || (b === 0 && isPress)) {
      S.panelWidth = Math.max(MIN_FULL, Math.min(Math.floor(width() / 2), x - 1))
      S.isWidthSet = true
    } else {
      S.dragging = false
      savePrefs()
    }
    return draw()
  }
  if (b === 64 || b === 65) {
    const d = b === 64 ? 3 : -3
    if (panelShown() && x <= pw) {
      const H = height()
      // The head, the sections (scrolled), and the open tab and tab row pinned at the foot.
      const line = y - 1 < S.panelHead ? -1 : y - 1 >= H - S.panelFoot ? S.panelLen - S.panelFoot + (y - 1 - (H - S.panelFoot)) : S.panelHead + S.panelScroll + (y - 1 - S.panelHead)
      // Over a section the wheel moves that section's box (a row at a time in small ones).
      const hit = Object.entries(S.panelLists).find(([, l]) => line >= l.start && line < l.end)
      if (hit) {
        const [id, l] = hit
        const step = (l.max > 6 ? 3 : 1) * Math.sign(d)
        S.listAt[id] = Math.max(0, Math.min(l.total - l.max, (S.listAt[id] ?? 0) - step))
      } else S.panelScroll = Math.max(0, S.panelScroll - d)
      // A row opened by a click closes (else its box would keep it in view); the PR under the pointer
      // once the box has moved shows its ✓ done next.
      S.panelGrow = ''
      S.panelHover = ''
      rehover = true
    }
    else if (S.review) {
      S.review.top = Math.max(0, S.review.top - d)
      delete S.review.follow
    } else S.chatScroll = Math.max(0, S.chatScroll + d)
    return draw()
  }
  // Sideways wheel (or Shift+wheel) slides the panel's rows, only with the pointer on the panel: a
  // trackpad's sideways drift over the chat left them shifted, their starts cut off.
  if (b === 66 || b === 67 || b === 68 || b === 69) {
    if (!panelShown() || x > pw) return
    S.hscroll = b === 66 || b === 68 ? Math.max(0, S.hscroll - 4) : S.hscroll + 4
    return draw()
  }
  // In the review, a press on a diff row's line number picks it; Shift+click or a drag takes in more.
  if (S.review && !S.review.picker && (b === 0 || b === 4) && isPress) {
    const pos = chatPos(x, y)
    if (pos && pickAt(S.review, pos.line, pos.col, b === 4 ? 'extend' : 'start')) {
      S.reviewPicking = b === 0
      return draw()
    }
  }
  if (S.reviewPicking) {
    if (b === 32 && S.review) {
      const pos = chatPos(x, y, true)
      if (pos) pickAt(S.review, pos.line, pos.col, 'drag')
    } else if (!isPress) S.reviewPicking = false
    return draw()
  }
  // In the chat or the input box a press may start a selection, so its click happens on release.
  // A click anywhere takes the keys back from the Artifacts tab (one on the tab or a row's mark gives them again).
  artHadKeys = ''
  if (b === 0 && isPress && S.artFocus) {
    artHadKeys = S.artPick
    S.artFocus = false
    draw()
  }
  if (b === 0 && isPress) {
    const area = chatPos(x, y) ? 'chat' : inputPos(x, y) != null ? 'input' : undefined
    // A press in the chat or the box: Esc is theirs again, not the tab's.
    if (area) S.tabFocus = false
    if (area) {
      const hit = hitAt(x, y)
      S.press = { x, y, area, isMoved: false, ...(hit ? { hit } : {}) }
      if (S.sel) {
        S.sel = null
        draw()
      }
      return
    }
  }
  if (S.press && b === 32) {
    const p = S.press
    if (!p.isMoved && x === p.x && y === p.y) return
    // A hand that shakes a cell while clicking an action (an emoji is two cells) still clicks it.
    if (!p.isMoved && p.hit && onRegion(p.hit, x, y)) return
    p.isMoved = true
    if (p.area === 'chat') {
      // Dragging past the top or bottom scrolls the chat. The top is its first row: with no banner that
      // is the window's first row, and the pointer can't go above it.
      if (y <= S.chatTop + 1) S.chatScroll = Math.min(S.chatScroll + 1, Math.max(0, S.chatLines.length - S.chatRows))
      else if (y > S.chatTop + S.chatRows) S.chatScroll = Math.max(0, S.chatScroll - 1)
      const a = S.sel?.area === 'chat' ? S.sel.a : chatPos(p.x, p.y, true)!
      S.sel = { area: 'chat', a, b: chatPos(x, y, true)! }
    } else {
      const a = S.sel?.area === 'input' ? S.sel.a : inputPos(p.x, p.y, true)
      let c = inputPos(x, y, true)
      // Like the chat, the character under the pointer is included.
      if (a != null && c != null && c >= a && c < S.text.length) c += (S.text.codePointAt(c) ?? 0) > 0xffff ? 2 : 1
      if (a != null && c != null) S.sel = { area: 'input', a, b: c }
    }
    return draw()
  }
  if (S.press && b === 0 && !isPress) {
    const p = S.press
    S.press = null
    if (p.isMoved) {
      const text = selectedText()
      if (text) copyText(text, `Copied ${[...text].length} characters.`)
      else S.sel = null
      return draw()
    }
    const now = Date.now()
    const isDouble = now - S.lastClick.at < 400 && Math.abs(S.lastClick.x - x) <= 1 && S.lastClick.y === y
    S.lastClick = { x, y, at: isDouble ? 0 : now }
    // What the press was on, as the screen showed it then: a frame drawn since (Claude's words coming
    // in, a toast) may have moved it from under the pointer.
    const hit = p.hit && onRegion(p.hit, x, y) ? p.hit : hitAt(x, y)
    // A double-click on an action did it once: the second click takes nothing back (👍 on, then off).
    if (isDouble && hit) return draw()
    if (isDouble) {
      selectWord(p.area, x, y)
      const text = selectedText()
      if (text) copyText(text, `Copied “${preview(text, 30)}”.`)
      return draw()
    }
    if (p.area === 'input') {
      const i = inputPos(x, y)
      if (i != null) S.cursor = i
    }
    if (hit) hit.action()
    return draw()
  }
  if (b !== 0 || !isPress) return
  const hit = regions.find(r => r.row === y && x >= r.x0 && x <= r.x1)
  // A click in the panel: Esc is for what it opens, not the tab (a click on a tab gives it Esc again).
  if (b === 0) S.tabFocus = false
  if (hit) hit.action()
}

let pasting = false
let pasteBuf = ''
function input(data: string) {
  let s = data
  while (s.length) {
    if (pasting) {
      const end = s.indexOf('\x1b[201~')
      if (end < 0) {
        pasteBuf += s
        return
      }
      pasteBuf += s.slice(0, end)
      lastInputAt = Date.now()
      // A dropped or pasted image file goes with the message as the image, not as its path.
      // A sign-in code goes to /login, and nowhere else.
      const img = auth.flow ? undefined : imagePath(pasteBuf)
      if (auth.paste(pasteBuf)) {}
      else if (img) attachImage(img)
      else insert(pasteBuf.replace(/\r\n?/g, '\n'))
      pasteBuf = ''
      pasting = false
      s = s.slice(end + 6)
      draw()
      continue
    }
    // The terminal's answers to the app's questions (keys.ts, inline-images.ts): no keys.
    const keysAnswer = keyProto.reply(s)
    if (keysAnswer) {
      s = s.slice(keysAnswer)
      continue
    }
    const answer = inlineImages.reply(s)
    if (answer) {
      s = s.slice(answer)
      continue
    }
    if (s.startsWith('\x1b[200~')) {
      pasting = true
      s = s.slice(6)
      continue
    }
    const m = s.match(/^\x1b\[<(\d+);(\d+);(\d+)([Mm])/)
    if (m) {
      // A click (a button pressed, not a move or the wheel) is you at this tab.
      if (m[4] === 'M' && Number(m[1]) < 64 && !(Number(m[1]) & 32)) lastInputAt = Date.now()
      mouse(Number(m[1]), Number(m[2]), Number(m[3]), m[4] === 'M')
      s = s.slice(m[0].length)
      continue
    }
    // Alt+letter keys the app uses come as ESC and the letter: read them as one key (Alt+V would otherwise be Esc, then v); Alt+1…5 (the tab row) too.
    // So do Alt and an arrow or Delete as ESC and its sequence (Terminal.app with Option as Meta). A
    // kitty-protocol key (CSI … u) is read as the bytes the app has always read (keys.ts).
    const seq = s.match(/^\x1b\[[0-9;:]*[A-Za-z~]|^\x1bO[A-Za-z]|^\x1b\x1b\[(?:[ABCDHF]|3~)|^\x1b[\r\x7f\bbdfrRsvV1-5]|^\x1b(?!\[)/)
    if (seq) {
      const k = seq[0] === '\x1bOA' ? '\x1b[A' : seq[0] === '\x1bOB' ? '\x1b[B' : seq[0] === '\x1bOC' ? '\x1b[C' : seq[0] === '\x1bOD' ? '\x1b[D' : seq[0] === '\x1bOH' ? '\x1b[H' : seq[0] === '\x1bOF' ? '\x1b[F' : normalizeKey(seq[0])
      if (k) key(k)
      s = s.slice(seq[0].length)
      continue
    }
    // Plain text: up to the next escape or control character, sent as one insert.
    const text = s.match(/^[^\x00-\x1f\x7f]+/)
    if (text) {
      key(text[0])
      s = s.slice(text[0].length)
      continue
    }
    key(s[0]!)
    s = s.slice(1)
  }
}

// ---- Run ---------------------------------------------------------------------------

let quitting = false
function quit(code = 0) {
  if (quitting) return
  quitting = true
  auth.stop()
  keepBest()
  // Held messages: what would go now is written to Claude Code before it closes (as a message sent
  // just before quitting would be); what waits for Claude's turn is kept with the session (parkHeld).
  parkHeld()
  S.claude?.close()
  smart.stop()
  btw.close()
  if (IS_WT && tabMark.startsWith('✋')) out.write('\x1b]9;4;0;0\x07')
  // Kept running in the background, a /reload is a stop for now: bin/clued's loop isn't there to start it again.
  const reload = code === 75 && !SERVE
  if (S.sessionId) {
    // Agents still running go with this Claude Code: on resume they say they were stopped, and how.
    const running = [...S.agents.values()].filter(a => a.state === 'running')
    if (running.length) S.kept.stopped = Object.fromEntries([...Object.entries(S.kept.stopped ?? {}), ...running.map(a => [a.id, code === 75 ? 'reload' : 'exit'] as const)].slice(-200))
    saveKept(S.sessionId, S.kept, true)
    if (reload) writeAtomic(`${homedir()}/.clued/reload`, S.sessionId)
  } else if (reload) {
    // No session yet (nothing sent): bin/clued starts a new one, rather than leaving you in the shell.
    mkdirSync(`${homedir()}/.clued`, { recursive: true })
    writeAtomic(`${homedir()}/.clued/reload`, 'new')
  }
  leave(() => (SERVE && code === 75 ? startSuccessor() : finish({ reason: 'stopped', print: S.sessionId && !reload ? `Resume this conversation with: clued --resume ${S.sessionId}\n` : '', code: SERVE ? 0 : code }, 300)))
}

/**
 * Quitting as you asked (/exit, Ctrl+D, Ctrl+C twice): kept running in the background with Claude
 * still at work (its turn, agents, background commands, jobs kept in memory), a card asks first
 * whether to keep it running (k) or stop it (s); else it stops at once.
 */
function askQuit() {
  S.quitArmed = false
  if (SERVE && term && !term.isLocal && busyWords()) {
    S.isQuitCard = true
    return draw()
  }
  quit()
}

/** The quit card's keys: k keeps it running, s stops it, Esc (or Ctrl+C) goes back; Enter does neither. Every other key waits. */
function quitCardKey(k: string): boolean {
  if (k === 'k' || k === 'K') detach()
  else if (k === 's' || k === 'S') {
    S.isQuitCard = false
    quit()
  } else if (k === '\x1b' || k === '\x03') {
    S.isQuitCard = false
    draw()
  } else if (k === '\r') toast('k keeps it running in the background, s stops it (Esc: neither).')
  return true
}

/** The quit card (see askQuit), `w` cells wide. */
function quitCardLines(w: number): Line[] {
  const edge = { fg: C.cyan }
  const bar: Span = { text: '│ ', style: edge }
  const busy = busyWords() || 'nothing now'
  const on = S.box.messages.filter(m => m.active).at(-1)?.turn.text
  const L: Line[] = [[{ text: '╭─ ', style: edge }, { text: 'Claude is still working', style: { fg: C.cyan, bold: true } }, { text: ' · you are quitting clued', style: { fg: C.gray } }]]
  const what: Span[] = [{ text: `Running: ${busy}${on ? `, on “${clip(firstLine(on), 50)}”` : ''}. ` }, { text: `Keep ${busy.includes(' and ') ? 'them' : 'it'} running in the background?`, style: { bold: true } }]
  for (const l of wrap(what, w - 4)) L.push([bar, ...l])
  const note: Span[] = [{ text: 'You still get a notification when Claude asks you something. Run ', style: { fg: C.gray } }, { text: 'clued', style: { fg: C.cyan } }, { text: ' in this folder to come back to it, with everything it did meanwhile.', style: { fg: C.gray } }]
  for (const l of wrap(note, w - 4)) L.push([bar, ...l])
  L.push([
    { text: '╰─ ', style: edge },
    { text: ' Keep running (k) ', style: { bg: C.green, fg: 16, bold: true }, action: () => detach() },
    pad(2),
    { text: ' Stop it (s) ', style: { bg: C.faint, fg: C.white }, action: () => quitCardKey('s') },
    pad(2),
    { text: ' Cancel (Esc) ', style: { bg: C.faint, fg: C.white }, action: () => quitCardKey('\x1b') },
  ])
  return L
}

/** The holder was handed over to its successor (/reload): its files are the successor's now. */
let handedOver = false
/** The socket windows attach through. */
let server: Server | undefined

/**
 * /reload kept running in the background: the same holder id starts again, on the code as it is now
 * and on the same session, with the flags it started with; the window attached comes back to it
 * (app/attach.ts waits for it). Its socket and entry go first, for the successor to make again.
 */
function startSuccessor() {
  const dir = runDir()
  handedOver = true
  server?.close()
  if (entry) removeEntry(dir, entry, true)
  const keep: string[] = []
  for (let i = 0; i < startArgs.length; i++) {
    const a = startArgs[i]!
    if (a === '-c' || a === '--continue') continue
    if (a === '-r' || a === '--resume') {
      if (startArgs[i + 1] && !startArgs[i + 1]!.startsWith('-')) i++
      continue
    }
    // The account it runs as now (/account may have changed it).
    if (a === '--account') {
      i++
      continue
    }
    keep.push(a)
  }
  if (findAccount(account.name)) keep.push('--account', account.name)
  try {
    const log = openSync(logPath(dir, SERVE!), 'w', 0o600)
    const child = spawn(process.execPath, ['--no-warnings', fileURLToPath(import.meta.url), '--serve', SERVE!, ...keep, ...(S.sessionId ? ['--resume', S.sessionId] : [])], { cwd, env: process.env, detached: true, stdio: ['ignore', log, log] })
    child.on('error', () => {})
    child.unref()
    closeSync(log)
    finish({ reason: 'reload' }, 300)
  } catch (err) {
    finish({ reason: 'crashed', print: `clued couldn't start again: ${(err as Error).message}${S.sessionId ? `\nResume this conversation with: clued --resume ${S.sessionId}` : ''}\n`, code: 1 }, 300)
  }
}

/** The terminal modes the app turns on as it takes a terminal: the alternate screen, the mouse, paste, focus. */
const MODES_ON = '\x1b[?1049h\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h\x1b[?2004h\x1b[?1004h\x1b[2J'
/** And off again, the cursor shown (the alternate screen goes last: see giveBack). */
const MODES_OFF = '\x1b[?1004l\x1b[?2004l\x1b[?1003l\x1b[?1002l\x1b[?1006l\x1b[?1000l\x1b[?25h'

/** The terminal modes the app turned on, in force: raw input, the alternate screen, the mouse. */
let isTerminalOurs = false
/** While leaving: what the terminal still sends is taken in here, not read as keys. */
let swallow: ((d: string) => void) | undefined
/** What to do once the terminal is given back (a quit, then an error while it waits: both). */
let afterLeave: (() => void)[] = []
/** A leave waiting for the terminal's last answer: done at once (its window went, another took over). */
let pendingRestore: (() => void) | undefined
/** How long to wait for the terminal's last answer when leaving. */
const LEAVE_MS = 500

/** What gives the terminal back as it was: images off, the modes off, the keyboard protocol off, the main screen. */
function giveBack(): string {
  // The keyboard protocol off while still on the alternate screen: it has its own stack of them.
  const keysOff = keyProto.leave()
  return inlineImages.hide(true) + BIDI_SEQ.end + MODES_OFF + keysOff + '\x1b[?1049l'
}

/**
 * Gives the terminal back as it was. First, what it still has to answer (the questions about its cell
 * size and Sixel, asked as the app starts and on a resize) is taken in, so none of it lands in the
 * shell after the app is gone (iTerm2's ";824;1512t1337;ReportCellSize=…"). A terminal answers in
 * order: so it is asked one more thing (device attributes, which every terminal answers), and once
 * that answer is in, so are all the others; at most LEAVE_MS. Then its modes go off, and `then`.
 */
function leave(then: () => void) {
  afterLeave.push(then)
  // A leave under way waits for its terminal's answer; with no window attached (one left before), none is.
  if (swallow && term) return
  const restore = () => {
    pendingRestore = undefined
    if (isTerminalOurs) {
      out.write(giveBack())
      isTerminalOurs = false
    } else keyProto.leave()
    term?.close()
    const all = afterLeave
    afterLeave = []
    for (const f of all) f()
  }
  swallow = () => {}
  if (!isTerminalOurs || !term) return restore()
  // The Sixel and keyboard questions asked at the start may not be answered yet: their answers come first.
  let left = 1 + (inlineImages.isAsking ? 1 : 0) + (keyProto.isAsking ? 1 : 0)
  let got = ''
  const timer = setTimeout(restore, LEAVE_MS)
  pendingRestore = () => {
    clearTimeout(timer)
    restore()
  }
  swallow = d => {
    got += d
    for (let m = got.match(/\x1b\[\?[\d;]*c/); m; m = got.match(/\x1b\[\?[\d;]*c/)) {
      got = got.slice(m.index! + m[0].length)
      if (--left === 0) return pendingRestore?.()
    }
  }
  out.write('\x1b[c')
}

/**
 * The app is done, its terminal given back (leave): the terminal's last words, then it exits, `ms`
 * later. Kept running in the background with no window attached, an error is kept a few seconds for
 * the window about to attach (`clued --resume` of a session that can't open), else only logged.
 */
function finish(bye: Bye, ms = 0) {
  const t = term
  term = null
  if (t) t.end(bye)
  else if (SERVE && bye.reason === 'crashed' && !everAttached) {
    lastWords = bye
    ms = Math.max(ms, 3000)
  }
  setTimeout(() => process.exit(bye.code ?? 0), ms)
}

/**
 * The app can't go on: the terminal as it was (leave), then one clear line. The stack only with
 * CLUED_DEBUG set, unless `withStack` (an error in the app itself: what a bug report needs). Kept
 * running in the background, the stack goes to its log, and the line says where that is.
 */
function fail(what: string, err: unknown, withStack = false) {
  if (quitting && crashed) return
  quitting = true
  S.claude?.close()
  const e = err as { message?: unknown; stack?: unknown } | undefined
  const reason = (e && typeof e.message === 'string' && e.message) || String(err)
  const stack = withStack || process.env.CLUED_DEBUG ? `${typeof e?.stack === 'string' ? e.stack : String(err)}\n` : ''
  crashed = `${what}: ${reason}`.slice(0, 300)
  // Kept running in the background with no window: a notification says it stopped (the notifier is
  // given a moment to start before the app exits).
  const isAlone = !!SERVE && !term && everAttached && notifyMode !== 'off'
  if (isAlone) notify(`clued stopped on an error · ${folder()}`, `${what}: ${reason}${S.sessionId ? `\nclued --resume ${S.sessionId} opens it again` : ''}`, true)
  leave(() => {
    if (SERVE) {
      process.stderr.write(`${what}: ${reason}\n${stack}`)
      finish({ reason: 'crashed', print: `${what}: ${reason}\n${stack ? `The details are in ${logPath(runDir(), SERVE).replace(homedir(), '~')}\n` : ''}`, code: 1 }, isAlone ? 1500 : 300)
    } else finish({ reason: 'crashed', print: `${what}: ${reason}\n${stack}`, code: 1 })
  })
}

/** The app reorders right-to-left text itself: VTE is told not to (bidi.ts). */
let BIDI_SEQ = modeSequences()
let giveUpTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Takes a terminal: what the app learns of it from its environment (how it draws right-to-left text,
 * images, the keyboard protocol, Windows Terminal's tab, the clipboard), its modes on, its keys read.
 * The same for the app's own terminal as it starts and for each window that attaches to it in the
 * background. `ask`: the terminal is asked about itself at once (askTerminal).
 */
function takeTerminal(t: Term, ask = true) {
  term = t
  lastSize = { cols: t.cols || lastSize.cols, rows: t.rows || lastSize.rows }
  swallow = undefined
  afterLeave = []
  termEnv = t.env
  setBidiMode(detectMode(t.env))
  setArabicMode(detectArabic(t.env))
  BIDI_SEQ = modeSequences(t.env)
  IS_WT = !!t.env.WT_SESSION
  HYPERLINKS = hyperlinks(t.env)
  TAB_ID = IS_WT ? tabId(t.env.WT_SESSION!) : ''
  keyProto.leave()
  keyProto = new KeyProtocol({ write: s => out.write(s), mode: keysMode(t.env), ...(t.isLocal ? { proc: process } : {}) })
  inlineImages.retarget(t.env)
  t.open({ data: d => (swallow ? swallow(d) : input(d)), resize: resized })
  out.write(MODES_ON + BIDI_SEQ.start)
  isTerminalOurs = true
  S.isFocused = true
  tabMark = ''
  written = undefined
  if (ask) askTerminal()
}

/** Asks the terminal about itself: the keyboard protocol, its cell size, Sixel. Its answers are read as the app runs, or taken in as it leaves. */
function askTerminal() {
  // Whether it has the kitty keyboard protocol: asked first, so its device attributes answer first.
  keyProto.start()
  out.write(inlineImages.queries())
  // A terminal that doesn't answer whether it draws Sixel in 2 s: no images.
  clearTimeout(giveUpTimer)
  giveUpTimer = setTimeout(() => inlineImages.giveUp(), 2000)
  giveUpTimer.unref()
}

function resized() {
  if (term) lastSize = { cols: term.cols || lastSize.cols, rows: term.rows || lastSize.rows }
  written = undefined
  out.write(inlineImages.resized())
  refreshStatus()
  draw()
}

// ---- Kept running in the background ---------------------------------------------------
// A holder (main.ts --serve <hid>, started by app/attach.ts) has no terminal of its own: windows
// attach through its socket, one at a time, and leave it running when they go.

/** A window has attached since the holder started. */
let everAttached = false
/** An error that stopped the holder before any window attached: told to the first one. */
let lastWords: Bye | undefined
/** What a window prints as it is left with the session still running (background.ts detachText). */
function detachedNote(): string {
  // With other sessions running in this folder, `clued` there would ask which: the id says.
  const many = entries(runDir()).some(e => e.hid !== SERVE && e.cwd === cwd)
  return detachText({ busy: busyWords(), hid: SERVE!, many }, COLOURS)
}

/** Scheduled jobs that live only in this Claude Code's memory: they end with it. */
const inMemoryJobs = () => S.jobs.list.filter(j => j.state === 'scheduled' && j.kind !== 'remote' && !j.durable).length

/** What would stop with Claude Code, in words ('' for nothing): its turn, agents, background commands, jobs kept in memory. */
function busyWords(): string {
  const r = runningNow()
  const jobs = inMemoryJobs()
  const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  const parts = [...(r.working ? ["Claude's turn"] : []), ...(r.agents ? [many(r.agents, 'running agent')] : []), ...(r.shells ? [many(r.shells, 'background command')] : []), ...(jobs ? [many(jobs, 'scheduled job') + ' kept in memory'] : [])]
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? ''
}

/** What this session is doing, for the all-sessions screen: the step running ("Bash · npm test"), and the agents. */
function doingNow(): string {
  const r = runningNow()
  const step = S.isWorking ? S.turns.at(-1)?.steps.findLast(x => x.result === undefined) : undefined
  const what = step ? (step.tool.name === 'Bash' ? `Bash · ${String(step.tool.input.command ?? '').split('\n')[0]!.slice(0, 80)}` : `${step.tool.name} · ${stepLabel(step, cwd).text.slice(0, 80)}`) : S.isWorking ? 'Claude is writing' : ''
  const more = [...(r.agents ? [`${r.agents} agent${r.agents === 1 ? '' : 's'}`] : []), ...(r.shells ? [`${r.shells} background command${r.shells === 1 ? '' : 's'}`] : [])]
  return [what, ...more].filter(Boolean).join(' · ')
}

/** What `clued ls` says about this session: its state, since when, what it waits on, unread replies, what runs, the cost. */
function entryState(was: Entry): Partial<Entry> {
  const waits = S.box.waiting.length + S.permissions.length + S.asks.length
  const busy = busyWords()
  const state: Entry['state'] = waits ? 'waiting' : busy ? 'working' : !term && S.box.unread.length ? 'done' : 'idle'
  const ask = S.asks[0]
  const waitText = S.permissions[0] ? `Claude wants to use ${S.permissions[0].tool}` : ask ? ask.questions[ask.at]?.question : S.box.waiting[0]?.question
  const title = S.turns.find(t => t.text.trim())?.text.trim().split('\n')[0]!.slice(0, 80)
  const reply = S.box.messages.filter(m => m.replyText).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.replyText?.trim().split('\n')[0]?.slice(0, 160)
  const doing = state === 'working' ? doingNow() : ''
  return { ...(reply ? { lastReply: reply } : {}), ...(doing ? { doing } : { doing: undefined }), ...(account.dir ? { account: account.name } : { account: undefined }), ...(updater.startHead ? { commit: updater.startHead } : {}), ...(rss ? { rss } : {}), state, stateSince: state === was.state ? was.stateSince ?? Date.now() : Date.now(), unread: S.box.unread.length, costUsd: S.costUsd, ...(busy ? { busy } : { busy: undefined }), ...(waitText ? { waitText: waitText.split('\n')[0]!.slice(0, 200) } : { waitText: undefined }), ...(title ? { title } : {}) }
}

/** The entry with what changed, written whole (at most once a second); this holder claims its session. */
function saveEntry(now = false) {
  if (!entry) return
  const write = () => {
    entryTimer = undefined
    if (!entry || quitting) return
    if (S.sessionId && S.sessionId !== claimed) {
      if (claimed) releaseSession(runDir(), claimed, SERVE!)
      if (!claimSession(runDir(), S.sessionId, SERVE!)) process.stderr.write(`another clued has session ${S.sessionId} open too\n`)
      claimed = S.sessionId
      forgetRecent(runDir(), S.sessionId)
    }
    const next: Entry = JSON.parse(JSON.stringify({ ...entry, attached: !!term, ...(S.sessionId ? { sessionId: S.sessionId } : {}), ...entryState(entry) }))
    if (JSON.stringify(next) === JSON.stringify(entry)) return
    entry = { ...next, lastChangeAt: Date.now() }
    try {
      writeEntry(runDir(), entry)
    } catch {}
  }
  if (now) {
    clearTimeout(entryTimer)
    return write()
  }
  entryTimer ??= setTimeout(write, 1000)
}

/** The terminal as it was, for a window whose connection drops without a bye (wire.ts Welcome). */
const panicFor = (env: Record<string, string | undefined>) => MODES_OFF + (keysMode(env) === 'legacy' ? '' : '\x1b[<u') + '\x1b[?1049l'

/** The app is no longer looked at: unread replies stop counting as read, a game being played waits. */
function lookedAway() {
  S.awayMark = undefined
  if (SERVE) away = { at: Date.now(), sigs: new Map(S.turns.map(t => [t.key, turnSig(t)])) }
  S.isFocused = false
  S.isOnPanel = false
  if (S.isGameOpen && game?.state === 'playing') pauseFor(game, '')
}

/** When the last window went, and what each message's turn had then (turnSig): what came since is marked (markAway). */
let away: { at: number; sigs: Map<string, string> } | undefined
/** What changes when something comes in a turn: a reply, an early part, its end, an agent's end, an error. */
const turnSig = (t: Turn) => `${t.parts?.length ?? 0}|${t.early?.length ?? 0}|${t.answer?.length ?? 0}|${t.isDone}|${t.agentEnds?.length ?? 0}|${t.error ?? ''}`
/** A window attached: a divider before the first thing that came while none was, and the chat goes there. */
function markAway() {
  const a = away
  away = undefined
  if (!a) return
  const t = S.turns.find(t => a.sigs.get(t.key) !== turnSig(t))
  if (!t) return
  S.awayMark = { key: t.key, isNew: !a.sigs.has(t.key), label: `while you were away · ${awayFor(Date.now() - a.at)}` }
  S.pendingJump = 'away'
}

/** A window attached. The one before it, if any, is given back, with a word on where clued went. */
function attachWindow(t: SocketTerm) {
  if (lastWords) return t.end(lastWords)
  if (quitting) return t.end({ reason: 'stopped', print: 'This clued session is stopping.\n', code: 0 })
  // A window being left (a detach waiting for its terminal's answer): left now.
  pendingRestore?.()
  const was = term
  if (was && isTerminalOurs) {
    out.write(giveBack())
    isTerminalOurs = false
    was.close()
    was.end({ reason: 'taken', print: `clued moved to another window: ${COLOURS.cyan('clued')} here takes it back.\n` })
  }
  everAttached = true
  t.onDetach = detach
  // A window on a newer clued: this holder starts again on it, the same session, unless something runs.
  t.onReload = () => void (!reloadBusy() && !inMemoryJobs() && quit(75))
  t.onStop = () => quit()
  t.onGone = () => term === t && dropWindow()
  takeTerminal(t)
  markAway()
  saveEntry(true)
  markTab()
  draw()
}

/** Leaves the window attached, the session running: the terminal given back, with a word on how to come back. */
function detach() {
  const t = term
  S.isQuitCard = false
  if (!t || t.isLocal || quitting || swallow) return
  const note = detachedNote()
  lookedAway()
  leave(() => {
    t.end({ reason: 'detached', print: note })
    if (term === t) term = null
    saveEntry(true)
  })
}

/** The window went without a word (closed, its client killed): nothing to give back, nobody looking. */
function dropWindow() {
  lookedAway()
  if (pendingRestore) pendingRestore()
  else {
    keyProto.leave()
    isTerminalOurs = false
    term?.close()
  }
  term = null
  saveEntry(true)
}

/** What a holder stopped on (fail), for its ended record. */
let crashed = ''

/** The memory it and its Claude Code take (`clued ls` shows it), from ps: every MEMORY_MS. */
const MEMORY_MS = 30_000
let rss = 0
function sampleMemory() {
  const pids = [process.pid, S.claude?.pid].filter(Boolean).join(',')
  execFile('ps', ['-o', 'rss=', '-p', pids], { timeout: 5000 }, (err, stdout) => {
    if (err && !stdout) return
    const kb = String(stdout).split('\n').reduce((n, l) => n + (Number(l.trim()) || 0), 0)
    if (kb) rss = kb * 1024
    saveEntry()
  })
}

/**
 * Kept running in the background with no window: once clued's code changed on disk (an update), the
 * holder starts again on it, the same session, when nothing has run for the settle time: nothing
 * running, held or followed up, no scheduled job living only in this Claude Code (it would be lost).
 */
let idleSince = 0
function reloadWhenIdle() {
  const isIdle = !term && !quitting && updater.changed && !reloadBusy() && !inMemoryJobs()
  if (!isIdle) return void (idleSince = 0)
  idleSince ||= Date.now()
  if (Date.now() - idleSince >= UPDATE_SETTLE_MS) quit(75)
}

/** Starts listening for windows; says "ready" on fd 3 (to app/attach.ts) once it does. */
async function startServing(hid: string) {
  const dir = runDir()
  ensureDir(dir)
  const sock = sockPath(dir, hid)
  rmSync(sock, { force: true })
  const token = newToken()
  server = await serve({ sock, token, panic: panicFor, attach: attachWindow })
  entry = { hid, pid: process.pid, cwd, sock, token, v: WIRE_VERSION, startedAt: Date.now(), attached: false }
  writeEntry(dir, entry)
  saveEntry()
  // Its files go with it (unless handed over to its successor); its log stays after an error, for the bug report.
  process.on('exit', code => {
    if (handedOver) return
    // An error: `clued ls` says so once, with the error and how to open the session again.
    if (code !== 0 && entry) markEnded(dir, { ...entry, ...(crashed ? { error: crashed } : {}), lastChangeAt: Date.now() })
    // Stopped as asked: the all-sessions screen lists it as not running (a /reload hands it over instead).
    else if (entry && S.sessionId && S.turns.length) noteRecent(dir, { ...entry, ...entryState(entry), sessionId: S.sessionId, state: 'idle', attached: false })
    removeEntry(dir, entry!, code !== 0)
    if (claimed) releaseSession(dir, claimed, hid)
  })
  setTimeout(sampleMemory, 3000).unref()
  setInterval(sampleMemory, MEMORY_MS).unref()
  setInterval(reloadWhenIdle, 1000).unref()
  if (READY_FD) {
    try {
      writeSync(READY_FD, 'ready\n')
      closeSync(READY_FD)
    } catch {}
  }
}

if (SERVE) {
  // The session starts at once (below); windows can attach once this listens.
  startServing(SERVE).catch(err => {
    console.error(`clued couldn't listen for windows: ${(err as Error).message}`)
    process.exit(1)
  })
} else {
  if (!process.stdin.isTTY) {
    console.error('clued needs a terminal.')
    process.exit(1)
  }
  takeTerminal(new TtyTerm(process.stdin, process.stdout, process.env), false)
}
// Not quit itself: a listener gets the signal's name, which is no exit code.
process.on('SIGTERM', () => quit())
// A window closing: in it, the app goes with it; kept running in the background, it never had one (setsid).
process.on('SIGHUP', () => SERVE || quit())
process.on('uncaughtException', err => fail('clued stopped on an error', err, true))

// The spinner, the turn timer and a slow status refresh.
setInterval(() => {
  // The game's hint comes after a while of waiting: one full frame as it comes.
  if (stepHint()) draw()
  if (S.isWorking || S.box.messages.some(m => m.active) || S.review?.isLoading || (S.review?.pr && !S.review.files)) {
    S.spinAt++
    // Only the spinner moved: the chat's layout from the last frame does (see paint). A game being
    // played draws 10 frames a second of its own, the spinner turned in them.
    if (!drawQueued && !(S.isGameOpen && game?.state === 'playing')) {
      drawQueued = true
      spinOnly = true
      setImmediate(paint)
    }
  }
}, 120)
// The game's steps, while it is open and played.
setInterval(() => {
  if (!S.isGameOpen || game?.state !== 'playing') return
  if (step(game) === 'over') {
    keepBest()
    return draw()
  }
  // Only the game moved: the panel stays as it was (see paint).
  if (!drawQueued) {
    drawQueued = true
    spinOnly = true
    setImmediate(paint)
  }
}, TICK_MS)
/**
 * sent.log trimmed to its last days, and old pasted images no message is kept with deleted, and the
 * kept copies of tool results' images no session has shown for as long (retention.ts): when the app
 * starts, then every hour. The images in the box or held are spared.
 */
function tidy() {
  const lim = limits()
  trimLogFile(SEND_LOG, lim)
  const inUse = [...S.images, ...S.held.flatMap(h => h.from.images)].map(i => i.path)
  cleanImages(`${homedir()}/.clued/images`, `${homedir()}/.clued/sessions`, lim.imageMs, Date.now(), inUse)
  cleanBugDirs(`${homedir()}/${BUG_DIR}`, lim.bugMs)
  cleanUnused(toolImageDir(), lim.imageMs)
}
tidy()
setInterval(tidy, 3_600_000)
/** Time to read a reply: about 4 words a second, at least 3 seconds, at most a minute. */
const readMs = (words: number) => Math.min(60_000, Math.max(3000, (words / 4) * 1000))

// A reply counts as read once all its lines have been on screen and it was in view, with the window
// focused, long enough to read it. Time only adds up while you are looking; it is kept if you look away.
setInterval(() => {
  if (!S.isFocused || S.picker) return
  const done: string[] = []
  for (const id of S.inView) {
    const rec = S.seen.get(id)
    if (!rec) continue
    rec.ms += 1000
    if (rec.lines.size >= rec.total && rec.ms >= readMs(rec.words)) done.push(id)
  }
  if (done.length) {
    markRead(done)
    for (const id of done) S.seen.delete(id)
    draw()
  }
}, 1000)
// A held message's countdown.
setInterval(() => {
  if (S.held.length) draw()
}, 500)
// Running agents' and background commands' clocks, and a command's output as it comes.
setInterval(() => {
  if (!S.isWorking && ([...S.agents.values()].some(a => a.state === 'running') || S.shells.list.some(x => x.state === 'running'))) draw()
}, 1000)
// The system's scheduler: read once as the app starts, then (for changes made outside) only while
// its tab shows in an open panel, and not while a call of Claude's on it is still running.
void sysJobs.refresh('look')
setInterval(() => {
  if (!panelShown() || S.isFolded || panelW() < MIN_FULL || !isSysShown() || sysJobs.isBusy) return
  void sysJobs.refresh('look').then(() => draw())
}, SYSTEM_LOOK_MS)
// Scheduled jobs: "in 3 min" counts down, and finished ones leave the panel after a while.
setInterval(() => {
  if (!S.jobs.list.length) return
  tick(S.jobs, Date.now())
  if (!S.isWorking) draw()
}, 15_000)

// The update notice: the clone's refs looked at soon after the start, then each minute, with the
// daily check on GitHub when it's due (update.ts). A reload waiting for the work to finish goes once
// nothing has run for a moment.
setTimeout(() => void updater.poll().catch(() => {}), Math.min(10_000, UPDATE_POLL_MS))
setInterval(() => void updater.poll().catch(() => {}), UPDATE_POLL_MS)
setInterval(() => {
  if (!updater.pending || quitting) return
  const r = nextPending(updater.pending, reloadBusy(), S.text !== '', Date.now(), UPDATE_SETTLE_MS)
  updater.pending = r.pending
  if (r.go) quit(75)
}, 250)

// The Windows click handler is set up (when it isn't yet) as the app starts, apart from any toast.
if (notifyMode !== 'off') void clickHandler()

try {
  if (wantPicker) {
    const sessions = listSessions(cwd)
    if (sessions.length) S.picker = { sessions, at: 0 }
    else start()
    draw()
  } else start(resumeId)
} catch (err) {
  fail(resumeId ? 'clued couldn\'t open this session' : 'clued couldn\'t start', err)
}
// Only now, past what can fail as the app starts, is the terminal asked about itself (its cell
// size, and whether it draws Sixel): its answers are read as the app runs, or taken in as it leaves.
// A window attaching to it in the background is asked as it attaches (takeTerminal).
if (!quitting && term) askTerminal()
