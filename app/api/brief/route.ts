import { z } from 'zod'
import { getAuthContext } from '../../../lib/dal'
import { guardMutationRequest, jsonNoStore, readJsonBody } from '../../../lib/http'
const request = z.object({ org: z.string().uuid(), action: z.enum(['read', 'issue', 'revoke']) }).strict()
export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'brief', 30)
  if (blocked) return blocked
  const auth = await getAuthContext()
  if (auth.state !== 'authenticated' || auth.ctx.user.is_anonymous) return jsonNoStore({}, 403)
  const parsed = request.safeParse(await readJsonBody(req, 1024).catch(() => null))
  if (!parsed.success) return jsonNoStore({}, 400)
  const { org, action } = parsed.data
  const { supabase } = auth.ctx
  const access = await supabase.rpc('manage_brief_access', {
    p_org: org,
    p_action: action === 'read' ? 'status' : action,
  })
  if (access.error) return jsonNoStore({}, 403)
  const result = await supabase.rpc('workspace_brief', { p_org: org })
  return result.data && !result.error ? jsonNoStore({ ...access.data, report: result.data }) : jsonNoStore({}, 403)
}
