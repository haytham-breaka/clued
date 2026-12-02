// When a message went or a reply was written, as the chat shows it beside each: the user's own
// short time (Intl, so 12 or 24 hours as their locale has it), with the weekday for an earlier day of
// this week and the date for one older than that. An unknown time shows nothing, never a wrong one.

/**
 * The locale times are written in, from LC_ALL, LC_TIME or LANG (`en_US.UTF-8` → `en-US`). The C and
 * POSIX locales, and one Intl doesn't know, read as `en-GB`: a 24-hour clock, `Mon`, `2 Dec`.
 */
export function localeOf(env: Record<string, string | undefined> = process.env): string {
  const raw = [env.LC_ALL, env.LC_TIME, env.LANG].find(v => v?.trim()) ?? ''
  const tag = raw.split(/[.@]/)[0]!.replace(/_/g, '-')
  if (!tag || tag === 'C' || tag === 'POSIX') return 'en-GB'
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([tag]).length ? tag : 'en-GB'
  } catch {
    return 'en-GB'
  }
}

type Formats = { time: Intl.DateTimeFormat; day: Intl.DateTimeFormat; date: Intl.DateTimeFormat; year: Intl.DateTimeFormat }
const formats = new Map<string, Formats>()

function formatsOf(locale: string): Formats {
  let f = formats.get(locale)
  if (!f) {
    // A 24-hour clock gets two digits (09:05, as the panel writes it); a 12-hour one doesn't (9:05 AM).
    const cycle = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hourCycle
    const hour = cycle === 'h23' || cycle === 'h24' ? '2-digit' : 'numeric'
    f = {
      time: new Intl.DateTimeFormat(locale, { hour, minute: '2-digit' }),
      day: new Intl.DateTimeFormat(locale, { weekday: 'short' }),
      date: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }),
      year: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }),
    }
    formats.set(locale, f)
  }
  return f
}

let LOCALE: string | undefined
/** The locale from the environment, worked out once. */
const defaultLocale = () => (LOCALE ??= localeOf())

/** Midnight of `at`'s day, in local time. */
const dayStart = (at: number) => new Date(at).setHours(0, 0, 0, 0)

/**
 * `14:32` today, `Mon 14:32` on an earlier day of the last six, `2 Dec 14:32` before that (the
 * locale's order, and its year when it isn't this one). '' when the time is unknown (0, or not a time).
 */
export function msgTime(at: number | undefined, now: number, locale = defaultLocale()): string {
  if (!at || !Number.isFinite(at) || at <= 0) return ''
  const f = formatsOf(locale)
  // A narrow no-break space (12-hour clocks: 9:05 AM) is a plain one on the terminal.
  const fmt = (x: Intl.DateTimeFormat) => x.format(at).replace(/[  ]/g, ' ')
  const time = fmt(f.time)
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000)
  if (days === 0) return time
  if (days > 0 && days < 7) return `${fmt(f.day)} ${time}`
  return `${fmt(new Date(at).getFullYear() === new Date(now).getFullYear() ? f.date : f.year)} ${time}`
}

/** When Claude wrote its reply in this turn: its last words in the session file, else when the turn ended; undefined when unknown. */
export function replyTime(t: { at: number; durationMs?: number; repliedAt?: number }): number | undefined {
  if (t.repliedAt) return t.repliedAt
  return t.at && t.durationMs != null ? t.at + t.durationMs : undefined
}

/** The chat shows times from this many columns: narrower, they go first, before any of a message's words. */
export const TIMES_MIN_WIDTH = 30
