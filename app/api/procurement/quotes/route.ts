import { getAuthContext } from '../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import {
  extractPgError,
  respondSupplierQuoteSchema,
  supplierQuoteSchema,
} from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'procurement:quote_submit', 20, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = supplierQuoteSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid wholesale quote.' }, 400)
    }
    const d = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('submit_supplier_quote', {
      p_procurement_request_id: d.procurementRequestId,
      p_cartons: d.cartons,
      p_units_per_carton: d.unitsPerCarton,
      p_unit_price_paise: d.unitPricePaise,
      p_delivery_fee_paise: d.deliveryFeePaise,
      p_arrival_window: d.arrivalWindow,
      p_expires_at: d.expiresAt,
      p_note: d.note,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ quote: data }, 201)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to submit supplier quote.' }, 500)
  }
}

export async function PATCH(req: Request) {
  const blocked = guardMutationRequest(req, 'procurement:quote_respond', 20, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = respondSupplierQuoteSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid quote response.' }, 400)
    }
    const d = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('respond_supplier_quote', {
      p_quote_id: d.quoteId,
      p_approve: d.approve,
      p_expected_version: d.expectedVersion,
      p_idempotency_key: d.idempotencyKey,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    const resultObj = data as { code?: string; error?: string; status?: string } | null
    if (resultObj?.code === 'QUOTE_EXPIRED') {
      return jsonNoStore(
        {
          error: resultObj.error ?? 'This wholesale quote expired. Request a refreshed quote.',
          code: 'QUOTE_EXPIRED',
          result: data,
        },
        409,
      )
    }
    return jsonNoStore({ result: data })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to respond to wholesale quote.' }, 500)
  }
}
