import { z } from 'zod'
import { getAuthContext } from '../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import { extractPgError, uuidSchema } from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const prefSchema = z.object({
  organizationId: uuidSchema.nullable(),
})

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'workspaces:pref', 30, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 4_000)
    const parsed = prefSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: 'Invalid workspace preference.' }, 400)
    }

    const { error } = await auth.ctx.supabase.rpc('set_last_workspace_preference', {
      p_org_id: parsed.data.organizationId,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ ok: true, organizationId: parsed.data.organizationId })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to save preference.' }, 500)
  }
}
