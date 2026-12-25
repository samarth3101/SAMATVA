import { getAuthContext } from '../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import { extractPgError, memberManageSchema } from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'workspaces:members', 20, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = memberManageSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid request.' }, 400)
    }
    const d = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('manage_org_membership', {
      p_org_id: d.organizationId,
      p_action: d.action,
      p_member_user_id: d.memberUserId ?? null,
      p_email: d.email ?? null,
      p_role: d.role ?? 'staff',
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ result: data })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to update membership.' }, 500)
  }
}
