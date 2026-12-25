import { redirect } from 'next/navigation'
import { getAuthContext, getBuyerCatalog, getBuyerOrders } from '../../lib/dal'
import { BuyerDashboard } from '../components/buyer-dashboard'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function ConnectedMarketPage() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/market')

  const [{ variants, offers }, orders] = await Promise.all([
    getBuyerCatalog(auth.ctx.supabase),
    getBuyerOrders(auth.ctx.supabase, auth.ctx.user.id),
  ])

  return (
    <BuyerDashboard
      userId={auth.ctx.user.id}
      displayName={auth.ctx.profile.display_name}
      emailVerified={Boolean(auth.ctx.user.email_confirmed_at)}
      workspaces={auth.ctx.workspaces}
      initialVariants={variants}
      initialOffers={offers}
      initialOrders={orders}
    />
  )
}
