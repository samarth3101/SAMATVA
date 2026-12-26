// IST (Asia/Kolkata) natural-language date resolver for Phase 6.
// Always resolves "today", "tomorrow", and weekdays relative to Asia/Kolkata.
// When the requested weekday matches today's weekday in IST, marks the result ambiguous
// and offers both today and next week so the user confirms the exact calendar date.

import { businessDateIso, PILOT_TIMEZONE } from './timezone.ts'

export type DateCandidate = {
  iso: string
  label: string
}

export type ResolvedDateResult = {
  isoDate: string | null
  ambiguous: boolean
  candidates: DateCandidate[]
  rawMention: string | null
  timezone: typeof PILOT_TIMEZONE
}

const WEEKDAY_TOKENS: Array<{ weekday: number; re: RegExp; name: string }> = [
  { weekday: 0, re: /\b(?:sun|sunday)\b|रविवार/iu, name: 'Sunday' },
  { weekday: 1, re: /\b(?:mon|monday)\b|सोमवार/iu, name: 'Monday' },
  { weekday: 2, re: /\b(?:tue|tues|tuesday)\b|मंगळवार|मंगलवार/iu, name: 'Tuesday' },
  { weekday: 3, re: /\b(?:wed|wednesday)\b|बुधवार/iu, name: 'Wednesday' },
  { weekday: 4, re: /\b(?:thu|thur|thurs|thursday)\b|गुरुवार/iu, name: 'Thursday' },
  { weekday: 5, re: /\b(?:fri|friday)\b|शुक्रवार/iu, name: 'Friday' },
  { weekday: 6, re: /\b(?:sat|saturday)\b|शनिवार|शनिवारी/iu, name: 'Saturday' },
]

export function addDaysIst(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T12:00:00+05:30`)
  dt.setUTCDate(dt.getUTCDate() + days)
  return businessDateIso(dt)
}

export function formatIstCalendarDate(isoDate: string, lang: 'en-IN' | 'hi-IN' | 'mr-IN' = 'en-IN'): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate
  const dt = new Date(`${isoDate}T12:00:00+05:30`)
  return new Intl.DateTimeFormat(lang, {
    timeZone: PILOT_TIMEZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(dt)
}

function weekdayIndexIst(isoDate: string): number {
  const dt = new Date(`${isoDate}T12:00:00+05:30`)
  return dt.getUTCDay()
}

export function resolveNaturalDateIst(
  text: string,
  now: Date = new Date(),
  lang: 'en-IN' | 'hi-IN' | 'mr-IN' = 'en-IN',
): ResolvedDateResult {
  const todayIso = businessDateIso(now)
  const raw = text.trim()

  // Explicit ISO date (YYYY-MM-DD)
  const explicitIso = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(raw)
  if (explicitIso) {
    const iso = explicitIso[1]
    return {
      isoDate: iso,
      ambiguous: false,
      candidates: [{ iso, label: formatIstCalendarDate(iso, lang) }],
      rawMention: iso,
      timezone: PILOT_TIMEZONE,
    }
  }

  // Relative: tomorrow / उद्या / कल
  const tomorrowMatch = /\b(?:tomorrow|tmrw)\b|उद्या|कल/iu.exec(raw)
  if (tomorrowMatch) {
    const iso = addDaysIst(todayIso, 1)
    return {
      isoDate: iso,
      ambiguous: false,
      candidates: [{ iso, label: formatIstCalendarDate(iso, lang) }],
      rawMention: tomorrowMatch[0],
      timezone: PILOT_TIMEZONE,
    }
  }

  // Relative: today / आज
  const todayMatch = /\btoday\b|आज/iu.exec(raw)
  if (todayMatch) {
    return {
      isoDate: todayIso,
      ambiguous: false,
      candidates: [{ iso: todayIso, label: formatIstCalendarDate(todayIso, lang) }],
      rawMention: todayMatch[0],
      timezone: PILOT_TIMEZONE,
    }
  }

  // Weekday mention
  const todayWd = weekdayIndexIst(todayIso)
  for (const w of WEEKDAY_TOKENS) {
    const m = w.re.exec(raw)
    if (!m) continue
    const explicitNext = /\bnext\s+/iu.test(raw) || /पुढच्या|अगले/iu.test(raw)
    let delta = (w.weekday - todayWd + 7) % 7
    if (delta === 0) {
      if (explicitNext) {
        const nextIso = addDaysIst(todayIso, 7)
        return {
          isoDate: nextIso,
          ambiguous: false,
          candidates: [{ iso: nextIso, label: formatIstCalendarDate(nextIso, lang) }],
          rawMention: m[0],
          timezone: PILOT_TIMEZONE,
        }
      }
      // Ambiguous: today IS that weekday in IST! Ask the user to confirm today vs next week.
      const nextIso = addDaysIst(todayIso, 7)
      return {
        isoDate: null,
        ambiguous: true,
        candidates: [
          {
            iso: todayIso,
            label:
              lang === 'mr-IN'
                ? `आज (${formatIstCalendarDate(todayIso, lang)})`
                : lang === 'hi-IN'
                  ? `आज (${formatIstCalendarDate(todayIso, lang)})`
                  : `Today (${formatIstCalendarDate(todayIso, lang)})`,
          },
          {
            iso: nextIso,
            label:
              lang === 'mr-IN'
                ? `पुढचा ${formatIstCalendarDate(nextIso, lang)}`
                : lang === 'hi-IN'
                  ? `अगला ${formatIstCalendarDate(nextIso, lang)}`
                  : `Next ${formatIstCalendarDate(nextIso, lang)}`,
          },
        ],
        rawMention: m[0],
        timezone: PILOT_TIMEZONE,
      }
    }
    if (explicitNext && delta < 7) delta += 7
    const targetIso = addDaysIst(todayIso, delta)
    return {
      isoDate: targetIso,
      ambiguous: false,
      candidates: [{ iso: targetIso, label: formatIstCalendarDate(targetIso, lang) }],
      rawMention: m[0],
      timezone: PILOT_TIMEZONE,
    }
  }

  return {
    isoDate: null,
    ambiguous: false,
    candidates: [],
    rawMention: null,
    timezone: PILOT_TIMEZONE,
  }
}
