import { trialFor } from '../../../../../lib/provider-scope'
import { getAuthContext } from '../../../../../lib/dal'
import { handleMerchantDocExtractRequest } from '../../../../../lib/document-extract-route-core'
import { jsonNoStore } from '../../../../../lib/http'
import {
  createSupabaseDocJobStore,
  createSupabaseReservationStore,
} from '../../../../../lib/provider-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: Request) {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  const trial = trialFor(auth.ctx.user)
  return handleMerchantDocExtractRequest(req, {
    supabase: auth.ctx.supabase,
    userId: auth.ctx.user.id,
    shopOrgIds: new Set(auth.ctx.shopWorkspaces.map((w) => w.organization_id)),
    reservationStore: createSupabaseReservationStore(auth.ctx.supabase),
    docJobStore: createSupabaseDocJobStore(auth.ctx.supabase),
    environment: 'production',
    operatorActivated: Boolean(trial),
    slot: trial ?? undefined,
  })
}
