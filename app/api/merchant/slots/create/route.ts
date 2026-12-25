import { getAuthContext } from '../../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../../lib/http'
import { createSlotSchema, extractPgError } from '../../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'merchant:slots_create', 20, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = createSlotSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid delivery run details.' }, 400)
    }
    const d = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('create_delivery_slot', {
      p_shop_org_id: d.shopOrgId,
      p_slot_date: d.slotDate,
      p_window_label: d.windowLabel,
      p_capacity: d.capacity,
      p_route_cost_paise: d.routeCostPaise,
      p_free_group_threshold: d.freeGroupThreshold,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ slot: data }, 201)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to create delivery run.' }, 500)
  }
}
