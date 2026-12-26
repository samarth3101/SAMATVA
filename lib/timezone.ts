// Single shared business timezone for the Pune pilot (must match private.business_date() in SQL).
export const PILOT_TIMEZONE = 'Asia/Kolkata'

const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: PILOT_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/**
 * Returns the YYYY-MM-DD business date in Asia/Kolkata (IST).
 * E.g. 2026-12-25T18:29:00Z -> '2026-12-25' (23:59 IST)
 *      2026-12-25T18:31:00Z -> '2026-12-26' (00:01 IST)
 */
export function businessDateIso(instant: Date = new Date()): string {
  const parts = istDateFormatter.formatToParts(instant)
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970'
  const m = parts.find((p) => p.type === 'month')?.value ?? '01'
  const d = parts.find((p) => p.type === 'day')?.value ?? '01'
  return `${y}-${m}-${d}`
}

export function formatIstDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate
  const dt = new Date(`${isoDate}T00:00:00+05:30`)
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: PILOT_TIMEZONE,
    day: 'numeric',
    month: 'short',
  }).format(dt)
}

export function formatIstDateTime(iso: string): string {
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return iso
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: PILOT_TIMEZONE,
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(dt) + ' IST'
  )
}
