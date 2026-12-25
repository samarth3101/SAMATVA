import type { NextRequest } from 'next/server'
import { getAuthContext, getSupplierWorkspaceData } from '../../../../lib/dal'
import { jsonNoStore } from '../../../../lib/http'
import { uuidSchema } from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  const requestedId = req.nextUrl.searchParams.get('supplierOrgId')
  if (requestedId && !uuidSchema.safeParse(requestedId).success) {
    return jsonNoStore({ error: 'Invalid supplier identifier.' }, 400)
  }

  const workspace = requestedId
    ? auth.ctx.supplierWorkspaces.find((w) => w.organization_id === requestedId)
    : auth.ctx.supplierWorkspaces[0]

  if (!workspace) {
    return jsonNoStore({ error: 'You do not have access to this supplier workspace.' }, 403)
  }

  try {
    const payload = await getSupplierWorkspaceData(auth.ctx.supabase, workspace)
    return jsonNoStore(payload)
  } catch (e) {
    return jsonNoStore({ error: e instanceof Error ? e.message : 'Failed to load supplier data.' }, 500)
  }
}
