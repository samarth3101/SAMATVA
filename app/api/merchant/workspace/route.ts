import type { NextRequest } from 'next/server'
import { getAuthContext, getShopWorkspaceData } from '../../../../lib/dal'
import { jsonNoStore } from '../../../../lib/http'
import { uuidSchema } from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  const requestedShop = req.nextUrl.searchParams.get('shopOrgId')
  if (requestedShop && !uuidSchema.safeParse(requestedShop).success) {
    return jsonNoStore({ error: 'Invalid shop identifier.' }, 400)
  }

  const workspace = requestedShop
    ? auth.ctx.shopWorkspaces.find((w) => w.organization_id === requestedShop)
    : auth.ctx.shopWorkspaces[0]

  if (!workspace) {
    return jsonNoStore({ error: 'You do not have access to this shop workspace.' }, 403)
  }

  try {
    const payload = await getShopWorkspaceData(auth.ctx.supabase, workspace)
    return jsonNoStore(payload)
  } catch (e) {
    return jsonNoStore({ error: e instanceof Error ? e.message : 'Failed to load shop data.' }, 500)
  }
}
