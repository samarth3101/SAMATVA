import { getAuthContext } from '../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import { extractPgError, offerPriceSchema, slotUpdateSchema } from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'merchant:slots', 30, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = slotUpdateSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid slot update.' }, 400)
    }

    const { data, error } = await auth.ctx.supabase.rpc('update_delivery_slot', {
      p_shop_org_id: parsed.data.shopOrgId,
      p_slot_id: parsed.data.slotId,
      p_capacity: parsed.data.capacity,
      p_is_open: parsed.data.isOpen,
      p_expected_version: parsed.data.expectedVersion,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ slot: data })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to update slot.' }, 500)
  }
}

export async function PATCH(req: Request) {
  const blocked = guardMutationRequest(req, 'merchant:offer', 40, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = offerPriceSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid price update.' }, 400)
    }
    const { data, error } = await auth.ctx.supabase.rpc('update_shop_offer', {
      p_shop_org_id: parsed.data.shopOrgId,
      p_sku: parsed.data.sku,
      p_retail_price_paise: parsed.data.retailPricePaise,
      p_active: parsed.data.active,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ offer: data })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to update offer.' }, 500)
  }
}
