import { trialFor } from '../../../../lib/provider-scope'
import { getAuthContext, getCatalogVariants } from '../../../../lib/dal'
import { handleBuyerAssistRequest } from '../../../../lib/buyer-assist-route-core'
import { jsonNoStore } from '../../../../lib/http'
import { createSupabaseReservationStore } from '../../../../lib/provider-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: Request) {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  const accessibleCatalog = await getCatalogVariants(auth.ctx.supabase).catch(() => [])
  const trial = trialFor(auth.ctx.user)
  return handleBuyerAssistRequest(req, {
    userId: auth.ctx.user.id,
    workspaceOrgId: auth.ctx.profile.last_workspace_id,
    actingMode: auth.ctx.profile.last_acting_mode ?? 'personal',
    catalog: accessibleCatalog,
    reservationStore: createSupabaseReservationStore(auth.ctx.supabase),
    environment: 'production',
    operatorActivated: Boolean(trial),
    slot: trial ?? undefined,
  })
}
