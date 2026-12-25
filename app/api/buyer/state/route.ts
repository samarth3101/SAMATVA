import { getAuthContext, getBuyerCatalog, getBuyerOrders } from '../../../../lib/dal'
import { jsonNoStore } from '../../../../lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const [{ variants, offers }, orders] = await Promise.all([
      getBuyerCatalog(auth.ctx.supabase),
      getBuyerOrders(auth.ctx.supabase, auth.ctx.user.id),
    ])
    return jsonNoStore({
      variants,
      offers,
      orders,
      user: {
        id: auth.ctx.user.id,
        display_name: auth.ctx.profile.display_name,
        email_verified: Boolean(auth.ctx.user.email_confirmed_at),
      },
      workspaces: auth.ctx.workspaces,
    })
  } catch (e) {
    return jsonNoStore({ error: e instanceof Error ? e.message : 'Failed to load catalog.' }, 500)
  }
}
