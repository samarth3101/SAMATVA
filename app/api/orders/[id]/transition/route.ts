import { getAuthContext } from '../../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../../lib/http'
import { extractPgError, orderTransitionSchema, uuidSchema } from '../../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutationRequest(req, 'order:transition', 60, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  const { id } = await context.params
  const orderIdCheck = uuidSchema.safeParse(id)
  if (!orderIdCheck.success) return jsonNoStore({ error: 'Invalid order ID.' }, 400)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = orderTransitionSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid transition.' }, 400)
    }

    const { data, error } = await auth.ctx.supabase.rpc('transition_order', {
      p_order_id: orderIdCheck.data,
      p_action: parsed.data.action,
      p_expected_version: parsed.data.expectedVersion,
      p_idempotency_key: parsed.data.idempotencyKey,
      p_expected_total_paise: parsed.data.expectedTotalPaise ?? null,
      p_reason: parsed.data.reason ?? '',
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ result: data })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to update order.' }, 500)
  }
}
