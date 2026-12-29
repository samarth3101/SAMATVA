import { getBuyerPage } from '../../../../lib/dal'
import { jsonNoStore } from '../../../../lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get('after')
  if (raw !== null && !/^-?\d{1,10},\d{1,10}$/.test(raw)) return jsonNoStore({ error: 'Invalid cursor.' }, 400)
  const after = raw?.split(',').map(Number) ?? null
  if (after?.some(n => n < -2147483648 || n > 2147483647)) return jsonNoStore({ error: 'Invalid cursor.' }, 400)
  const auth = await getBuyerPage(after)
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  const { items: variants, offers, orders, next } = auth.page
  return jsonNoStore({
    next,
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
}
