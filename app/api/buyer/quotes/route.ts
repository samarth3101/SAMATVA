import { evaluatorGuestsEnabled } from '../../../../lib/evaluator-preview'
import { getAuthContext } from '../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import { extractPgError, quoteRequestSchema } from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'buyer:quotes', 90, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 16_000)
    const parsed = quoteRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid basket.' }, 400)
    }

    const rpc = auth.ctx.user.is_anonymous && evaluatorGuestsEnabled() ? 'sample_quotes' : 'get_shop_quotes'
    const { data, error } = await auth.ctx.supabase.rpc(rpc, {
      p_items: parsed.data.items,
      p_mode: parsed.data.mode,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ quotes: data ?? [] })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to calculate quote.' }, 500)
  }
}
