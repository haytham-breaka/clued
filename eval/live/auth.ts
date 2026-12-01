// A temp HOME for a live run of the real Claude Code TUI (or clued on it), signed in as the owner,
// without touching the real ~/.claude or ~/.claude.json.
//
// The only access to the real files is one read of ~/.claude/.credentials.json. Into the temp HOME goes
// only Claude's own sign-in, and only its access token: no refresh token (a copy that refreshed would
// rotate it and could sign the owner out), no MCP servers' tokens, no account or organisation ids. The
// copy is made read-only, and wiped and deleted after. When the access token runs out, the run can't
// refresh it: it fails, and the runner stops (minutesLeft() says how long it has). The token is never
// printed or logged.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

/** What goes into the temp credentials file: Claude's sign-in less its refresh token and ids. */
export function minimalCredentials(real: unknown): { claudeAiOauth: Record<string, unknown> } {
  const o = (real as { claudeAiOauth?: Record<string, unknown> })?.claudeAiOauth
  if (!o || typeof o.accessToken !== 'string' || !o.accessToken) throw new Error('no Claude sign-in in the credentials file')
  const keep: Record<string, unknown> = { accessToken: o.accessToken }
  for (const k of ['expiresAt', 'scopes', 'subscriptionType', 'rateLimitTier']) if (o[k] !== undefined) keep[k] = o[k]
  return { claudeAiOauth: keep }
}

/** Minutes until the access token expires (Infinity when the file says no expiry). */
export function minutesLeft(creds: { claudeAiOauth: Record<string, unknown> }, now = Date.now()): number {
  const at = Number(creds.claudeAiOauth.expiresAt)
  return Number.isFinite(at) && at > 0 ? (at - now) / 60_000 : Infinity
}

/**
 * The temp ~/.claude.json: onboarding done and the run's folders trusted, so the TUI opens straight on
 * its prompt. Nothing of the owner's own config.
 */
export function minimalConfig(version: string, trusted: string[]): Record<string, unknown> {
  return {
    hasCompletedOnboarding: true,
    lastOnboardingVersion: version,
    lastReleaseNotesSeen: version,
    theme: 'dark',
    autoUpdates: false,
    numStartups: 10,
    projects: Object.fromEntries(trusted.map(p => [p, { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true, projectOnboardingSeenCount: 1, allowedTools: [] }])),
  }
}

export type SignIn = { minutesLeft: () => number; wipe: () => void }

/**
 * Writes the minimal sign-in (home/.claude/.credentials.json, read-only) and config (home/.claude.json)
 * into a temp HOME. `wipe()` overwrites the credentials copy and deletes it.
 */
export function writeSignIn(home: string, version: string, trusted: string[], realCredentials = join(homedir(), '.claude', '.credentials.json')): SignIn {
  const creds = minimalCredentials(JSON.parse(readFileSync(realCredentials, 'utf8')))
  mkdirSync(join(home, '.claude'), { recursive: true, mode: 0o700 })
  const file = join(home, '.claude', '.credentials.json')
  writeFileSync(file, JSON.stringify(creds), { mode: 0o600 })
  chmodSync(file, 0o400)
  writeFileSync(join(home, '.claude.json'), JSON.stringify(minimalConfig(version, trusted), null, 2))
  let gone = false
  return {
    minutesLeft: () => minutesLeft(creds),
    wipe() {
      if (gone) return
      gone = true
      try {
        if (existsSync(file)) {
          chmodSync(file, 0o600)
          writeFileSync(file, '0'.repeat(4096))
          rmSync(file, { force: true })
        }
      } catch {}
    },
  }
}

export type TempHome = { home: string; minutesLeft: () => number; cleanup: () => void }

/** A temp HOME (under `parent`, default the system's temp dir) with the minimal sign-in and config. */
export function tempHome(opts: { version: string; trusted: (home: string) => string[]; parent?: string; realCredentials?: string }): TempHome {
  const home = realpathSync(mkdtempSync(join(opts.parent ?? tmpdir(), 'clued-live-')))
  chmodSync(home, 0o700)
  const s = writeSignIn(home, opts.version, opts.trusted(home), opts.realCredentials)
  return {
    home,
    minutesLeft: s.minutesLeft,
    cleanup() {
      s.wipe()
      rmSync(home, { recursive: true, force: true })
    },
  }
}
