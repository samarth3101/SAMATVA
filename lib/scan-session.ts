// This browser-session marker only gates local OCR. It is never an account
// credential and cannot authorize a database, storage or provider request.
export const scanCookie = 'samatva-guest-scan'
export const guestWindow = 15 * 60_000

export function scanState(value: string | undefined, now = Date.now()) {
  if (value === undefined) return { status: 'new' } as const
  const match = /^(\d{13})\.([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(
    value,
  )
  const expires = Number(match?.[1])
  if (!match || expires <= now || expires > now + guestWindow) return { status: 'ended' } as const
  return { status: 'active', id: match[2], remaining: expires - now } as const
}
