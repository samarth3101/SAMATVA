import { getAuthContext, getExploreCatalog } from '../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import { createVariantSchema, extractPgError } from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)
  try {
    const catalog = await getExploreCatalog(auth.ctx.supabase)
    return jsonNoStore(catalog)
  } catch (e) {
    const mapped = extractPgError(e)
    return jsonNoStore({ error: mapped.message }, mapped.status)
  }
}

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'catalog:create_variant', 20, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 12_000)
    const parsed = createVariantSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid variant details.' }, 400)
    }

    const { orgId, saveAsDraft, draftId, revision, retailPricePaise, initialStock, ...details } = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('save_catalog_listing', {
      p_org_id: orgId,
      p_details: details,
      p_save_as_draft: saveAsDraft,
      p_draft_id: draftId ?? null,
      p_revision: revision ?? null,
      p_retail_price_paise: saveAsDraft ? null : retailPricePaise,
      p_initial_stock: saveAsDraft ? null : initialStock,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ variant: data }, 201)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to publish variant.' }, 500)
  }
}
