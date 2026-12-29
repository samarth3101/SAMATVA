import { getVerifiedIdentity } from '../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../lib/http'
import { bookingRequest } from '../../../lib/booking'

export async function POST(req: Request) {
  const started = performance.now(),
    trace = crypto.randomUUID()
  let identityMs = 0, databaseMs = 0
  const respond = (body: unknown, status = 200) => {
    const elapsed = Math.round(performance.now() - started)
    if (status >= 500 || elapsed > 1000) console.warn('booking command', { trace, status, elapsed })
    return jsonNoStore(body, status, { 'X-Request-ID': trace, 'Server-Timing': 'command;dur=' + elapsed + ', identity;dur=' + identityMs + ', database;dur=' + databaseMs })
  }
  const blocked = guardMutationRequest(req, 'booking', 90)
  if (blocked) return blocked
  try {
    const parsed = bookingRequest.safeParse(await readJsonBody(req, 4096))
    if (!parsed.success) return respond({ error: 'Check the selection and dates.' }, 422)
    const identityStart = performance.now()
    const auth = await getVerifiedIdentity()
    identityMs = Math.round(performance.now() - identityStart)
    if (auth.state === 'unavailable') return respond({ error: 'Service unavailable.' }, 503)
    if (auth.state === 'unauthenticated' || auth.ctx.user.is_anonymous)
      return respond({ error: 'Sign in to manage bookings.' }, 401)
    const { body, op } = parsed.data
    const databaseStart = performance.now()
    const { data, error } =
      body.action === 'retry'
        ? await auth.ctx.supabase.rpc('market_recover', { p_org: body.org, p_event: body.event })
        : await auth.ctx.supabase.rpc('capacity_command', { p_op: op, p_body: body })
    databaseMs = Math.round(performance.now() - databaseStart)
    if (error) {
      if (error.code === '42501')
        return respond({ error: 'This action is unavailable for your account.' }, 403)
      if (error.code === 'PT409')
        return respond({ error: error.message + '. Refresh and review the latest availability.' }, 409)
      if (error.code === 'PT429')
        return respond({ error: 'Release an existing hold before making another.' }, 429)
      if (/^(PT422|22|23)/.test(error.code))
        return respond({ error: 'Check dates, price and capacity.' }, 422)
      return respond({ error: 'Request outcome unavailable.' }, 503)
    }
    return respond({ result: data })
  } catch (e) {
    return e instanceof HttpError
      ? respond({ error: e.message }, e.status)
      : respond({ error: 'Request interrupted.' }, 503)
  }
}
