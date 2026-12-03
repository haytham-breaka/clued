// The PRs Claude opened in this session, for the panel's PRs section (beside the ones you review with
// /review): found in its `gh pr create` calls' output, or a GitHub PR link it gave as a reply's result.
// Their status (open, merged, closed; checks) is looked up with gh as the review list's is, and kept
// with the session (Kept.prs) with whether you marked one done.

import { isGithubCode, prOf, resultLinks } from './artifacts.ts'
import type { Turn } from './session.ts'
import type { Reviewing } from './reviewing.ts'

export type ClaudePr = { url: string; repo: string; number: number; title: string; at: number }

/** What the session keeps of a PR Claude opened: its status as gh last gave it, and done once you marked it. */
export type PrKept = Partial<Pick<Reviewing, 'title' | 'state' | 'isDraft' | 'checks' | 'failed' | 'comments' | 'seen' | 'lastBy'>> & { checkedAt?: number; done?: boolean }

/** A PR's title from `gh pr create`'s arguments: --title "…" or -t '…'. */
export function titleArg(command: string): string {
  const m = command.match(/(?:--title|-t)(?:=|\s+)(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/)
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').replace(/\\"/g, '"').trim()
}

/** A title quoted on the line that gives a PR's link: Opened PR #164, "Reject expired coupon codes": … */
const quotedOn = (text: string, url: string) => text.split('\n').find(l => l.includes(url))?.match(/[“"]([^”"]{3,120})[”"]/)?.[1]?.trim() ?? ''

/** What one turn opened, kept while the turn stays as it was (its steps, their results, its reply). */
const seen = new WeakMap<Turn, { sig: string; prs: ClaudePr[] }>()

/** The PRs one turn opened: those its `gh pr create` printed, then a PR link its reply gives as the result. */
function turnPrs(t: Turn): ClaudePr[] {
  const reply = (t.parts?.length ? t.parts.map(p => p.text) : [t.answer ?? '']).join('\n\n')
  const sig = `${t.steps.length}|${t.steps.filter(s => s.result != null).length}|${reply.length}|${t.durationMs ?? ''}|${t.repliedAt ?? ''}`
  const hit = seen.get(t)
  if (hit?.sig === sig) return hit.prs
  const out: ClaudePr[] = []
  const add = (pr: ClaudePr) => out.some(x => x.url === pr.url) || out.push(pr)
  for (const s of t.steps) {
    if (s.tool.name !== 'Bash' || s.isError) continue
    const cmd = String(s.tool.input.command ?? '')
    if (!/\bgh\s+pr\s+create\b/.test(cmd)) continue
    for (const m of (s.result ?? '').matchAll(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g)) add({ ...prOf(m[0])!, title: titleArg(cmd) || quotedOn(reply, m[0]), at: s.at ?? t.at })
  }
  for (const l of resultLinks(reply)) {
    const pr = isGithubCode(l.url) ? prOf(l.url) : undefined
    if (pr) add({ ...pr, title: l.text ?? quotedOn(reply, l.url), at: Math.max(t.at + (t.durationMs ?? 0), t.repliedAt ?? 0, ...t.steps.map(s => s.at ?? 0)) })
  }
  seen.set(t, { sig, prs: out })
  return out
}

/** The PRs Claude opened in these turns, newest first, each once (at the first turn that gave it). */
export function claudePrs(turns: readonly Turn[]): ClaudePr[] {
  const out = new Map<string, ClaudePr>()
  for (const t of turns) for (const pr of turnPrs(t)) if (!out.has(pr.url)) out.set(pr.url, pr)
  return [...out.values()].sort((a, b) => b.at - a.at)
}

/**
 * The PRs section's list: the ones you review, and Claude's not marked done (one you also opened with
 * /review is listed once, as Claude's). Each of Claude's has its status from the review list when it
 * is there, else from what the session kept. `byClaude`: when Claude opened each.
 */
export function prList(reviewing: readonly Reviewing[], mine: readonly ClaudePr[], kept: Record<string, PrKept> | undefined): { list: Reviewing[]; byClaude: Map<string, number> } {
  const byClaude = new Map<string, number>()
  const list = [...reviewing]
  for (const c of mine) {
    const k = kept?.[c.url]
    if (k?.done) continue
    byClaude.set(c.url, c.at)
    if (list.some(x => x.url === c.url)) continue
    list.push({
      url: c.url,
      repo: c.repo,
      number: c.number,
      title: k?.title || c.title || 'pull request',
      state: k?.state ?? 'OPEN',
      ...(k?.isDraft ? { isDraft: true } : {}),
      checks: k?.checks ?? 'none',
      ...(k?.failed ? { failed: k.failed } : {}),
      // Its comments since the first look (those before it aren't new to you).
      comments: k?.comments ?? 0,
      seen: k?.seen ?? k?.comments ?? 0,
      ...(k?.lastBy ? { lastBy: k.lastBy } : {}),
      openedAt: c.at,
      checkedAt: k?.checkedAt ?? 0,
    })
  }
  return { list, byClaude }
}
