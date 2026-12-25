import { getAuthContext } from '../../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../../lib/http'
import { extractPgError, resolveHeldSchema } from '../../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'merchant:resolve_held', 30, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = resolveHeldSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid held stock action.' }, 400)
    }

    const d = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('resolve_held_stock', {
      p_held_id: d.heldId,
      p_expected_version: d.expectedVersion,
      p_action: d.action,
      p_note: d.note,
      p_idempotency_key: d.idempotencyKey,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ result: data })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to resolve held stock.' }, 500)
  }
}
