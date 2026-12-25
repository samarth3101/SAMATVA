import { getAuthContext } from '../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../lib/http'
import { createOrgSchema, extractPgError } from '../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)
  return jsonNoStore({ workspaces: auth.ctx.workspaces })
}

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'workspaces:create', 10, 300)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = createOrgSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid workspace details.' }, 400)
    }
    const { data, error } = await auth.ctx.supabase.rpc('create_business_workspace', {
      p_kind: parsed.data.kind,
      p_name: parsed.data.name,
      p_locality: parsed.data.locality,
      p_delivery_window_label: parsed.data.deliveryWindowLabel ?? '2–4 pm',
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ workspace: data }, 201)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to create business workspace.' }, 500)
  }
}
