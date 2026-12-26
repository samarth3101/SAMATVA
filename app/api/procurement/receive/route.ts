import { getAuthContext } from '../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import { extractPgError, receiveProcurementSchema } from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'procurement:receive', 20, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = receiveProcurementSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid receipt details.' }, 400)
    }
    const d = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('receive_procurement_delivery', {
      p_procurement_request_id: d.procurementRequestId,
      p_invoice_number: d.invoiceNumber,
      p_received_units: d.receivedUnits,
      p_note: d.note,
      p_share_claim: d.shareClaim,
      p_idempotency_key: d.idempotencyKey,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ receipt: data }, 201)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to confirm procurement delivery.' }, 500)
  }
}
