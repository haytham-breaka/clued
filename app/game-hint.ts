// The game's hint: a calm line at the bottom of the chat, once per wait, telling someone who is
// waiting on Claude that Ctrl+G plays Comet. It shows after Claude has worked on their message for a
// while (GAME_HINT_MS), while they aren't typing and no view is open; it goes when Claude's turn
// ends, Claude asks something, they start typing or the game opens, and doesn't come back in that
// wait. After HINT_PLAYS runs it stops for good, as does its ✕ (/game hints on brings it back): both
// kept in ~/.clued/panel.json. Pure: the app steps it as it draws.

import { C, pad } from './text.ts'
import type { Line } from './text.ts'

/** How long Claude works on your message before the hint shows (CLUED_GAME_HINT_MS, for the tests). */
export const GAME_HINT_MS = 15_000
/** Text in the box with no key for this long: you aren't typing, so the hint may show. */
export const IDLE_MS = 5_000
/** After this many runs of the game you know it: no more hints. */
export const HINT_PLAYS = 3

/** waiting: not shown yet; shown: on screen; spent: shown and gone, not again this wait. */
export type HintPhase = 'waiting' | 'shown' | 'spent'
/** One wait on Claude, from when it started working; null while it isn't. */
export type HintWait = { since: number; phase: HintPhase } | null

/** What the hint depends on, as the app is now. */
export type HintNow = {
  now: number
  /** Claude is working. */
  working: boolean
  /** Claude asks something: a question card or a permission prompt. */
  asking: boolean
  /** A view is in the chat's place (an agent's, a request's, the game's, /setup's...). */
  viewOpen: boolean
  /** There is text in the box. */
  hasText: boolean
  /** When you last pressed a key or clicked. */
  lastKeyAt: number
  /** Runs of the game played so far (panel.json's gamePlays). */
  plays: number
  /** Hints turned off with their ✕ (panel.json's gameHints: false). */
  off: boolean
  delayMs: number
}

/** The delay from the environment (CLUED_GAME_HINT_MS), else GAME_HINT_MS. */
export function hintDelay(env: Record<string, string | undefined>): number {
  const ms = Number(env.CLUED_GAME_HINT_MS)
  return env.CLUED_GAME_HINT_MS && Number.isFinite(ms) && ms >= 0 ? ms : GAME_HINT_MS
}

/** You are typing: text in the box, and a key not long ago. */
export const isTyping = (n: HintNow) => n.hasText && n.now - n.lastKeyAt < IDLE_MS

/** Whether the hint may be on screen now (once per wait aside). */
export function hintAllowed(n: HintNow): boolean {
  return n.working && !n.asking && !n.viewOpen && !n.off && n.plays < HINT_PLAYS && !isTyping(n)
}

/**
 * The wait after this moment: it starts when Claude starts working and ends with its turn; the hint
 * shows once the delay is over and it is allowed, and once it can't stay it is spent.
 */
export function nextHint(w: HintWait, n: HintNow): HintWait {
  if (!n.working) return null
  const at = w ?? { since: n.now, phase: 'waiting' as const }
  if (at.phase === 'waiting' && n.now - at.since >= n.delayMs && hintAllowed(n)) return { since: at.since, phase: 'shown' }
  if (at.phase === 'shown' && !hintAllowed(n)) return { since: at.since, phase: 'spent' }
  return at
}

export const HINT_TEXT = 'Waiting? Ctrl+G to play Comet while Claude works'

/** The hint's lines, at the bottom of the chat: a gap, then the line, its words opening the game and ✕ turning hints off. */
export function hintLines(open: () => void, off: () => void, indent = 4): Line[] {
  return [
    [],
    [
      pad(indent),
      { text: '✦ ', style: { fg: C.cyan }, action: open },
      { text: HINT_TEXT, style: { fg: C.gray }, action: open },
      { text: '   ', style: {} },
      { text: '✕', style: { fg: C.faint }, action: off },
    ],
  ]
}
