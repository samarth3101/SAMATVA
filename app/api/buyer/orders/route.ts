import { getAuthContext } from '../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import { extractPgError, placeOrderSchema } from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'buyer:place_order', 30, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)
  if (auth.ctx.user.is_anonymous)
    return jsonNoStore({ error: 'Sign in with a permanent account to send orders or enquiries.' }, 403)

  try {
    const body = await readJsonBody(req, 16_000)
    const parsed = placeOrderSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid order.' }, 400)
    }

    const { data: rlAllowed } = await auth.ctx.supabase.rpc('consume_rate_limit', {
      p_action: 'place_order',
      p_max: 25,
      p_window_seconds: 60,
    })
    if (rlAllowed === false) {
      return jsonNoStore({ error: 'Too many order attempts. Please wait a minute.' }, 429)
    }

    const { data, error } = await auth.ctx.supabase.rpc('place_order', {
      p_shop_org_id: parsed.data.shopOrgId,
      p_items: parsed.data.items,
      p_mode: parsed.data.mode,
      p_expected_total_paise: parsed.data.expectedTotalPaise,
      p_buyer_note: parsed.data.buyerNote,
      p_idempotency_key: parsed.data.idempotencyKey,
      p_expected_slot_id: parsed.data.expectedSlotId ?? null,
      p_expected_window_label: parsed.data.expectedWindowLabel ?? null,
      p_expected_lines: parsed.data.expectedLines,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ order: data }, 201)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to place order.' }, 500)
  }
}
