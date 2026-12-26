import { getAuthContext } from '../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import { createServiceSchema, extractPgError } from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'catalog:create_service', 20, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 12_000)
    const parsed = createServiceSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid service details.' }, 400)
    }

    const d = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('create_service_listing', {
      p_org_id: d.orgId,
      p_title: d.title,
      p_description: d.description,
      p_scope_text: d.scopeText,
      p_service_area: d.serviceArea,
      p_timing_label: d.timingLabel,
      p_indicative_price_paise: d.indicativePricePaise ?? null,
      p_quote_required: d.quoteRequired,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ service: data }, 201)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to publish service listing.' }, 500)
  }
}
