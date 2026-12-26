import { getAuthContext, getProcurementBundle } from '../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../lib/http'
import { extractPgError, procurementRequestSchema } from '../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)
  try {
    const bundle = await getProcurementBundle(auth.ctx.supabase)
    return jsonNoStore(bundle)
  } catch (e) {
    const mapped = extractPgError(e)
    return jsonNoStore({ error: mapped.message }, mapped.status)
  }
}

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'procurement:create', 20, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = procurementRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid procurement request.' }, 400)
    }
    const d = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('create_procurement_request', {
      p_retailer_org_id: d.retailerOrgId,
      p_supplier_org_id: d.supplierOrgId,
      p_sku: d.sku,
      p_requested_qty: d.requestedQty,
      p_carton_size: d.cartonSize,
      p_due_date: d.dueDate,
      p_note: d.note,
      p_source_enquiry_id: d.sourceEnquiryId ?? null,
      p_send: d.send,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ request: data }, 201)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to create procurement request.' }, 500)
  }
}
