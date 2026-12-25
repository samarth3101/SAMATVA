import { getAuthContext } from '../../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../../lib/http'
import { extractPgError, supplierClaimReplySchema } from '../../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'supplier:reply', 30, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = supplierClaimReplySchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid reply details.' }, 400)
    }

    const d = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('supplier_reply_to_claim', {
      p_claim_id: d.claimId,
      p_expected_version: d.expectedVersion,
      p_action: d.action,
      p_promised_qty: d.promisedQty ?? null,
      p_promised_date: d.promisedDate ?? null,
      p_correction_qty: d.correctionQty ?? null,
      p_note: d.note,
      p_idempotency_key: d.idempotencyKey,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ claim: data })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to submit supplier reply.' }, 500)
  }
}
