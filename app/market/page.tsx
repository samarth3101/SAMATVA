import { evaluatorGuestsEnabled } from '../../lib/evaluator-preview'
import { redirect } from 'next/navigation'
import { getBuyerPage } from '../../lib/dal'
import { trialFor } from '../../lib/provider-scope'
import { BuyerDashboard } from '../components/buyer-dashboard'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function ConnectedMarketPage({
  searchParams,
}: {
  searchParams: Promise<{ ask?: string }>
}) {
  const params = await searchParams
  const auth = await getBuyerPage()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/market')

  const { items: variants, offers, orders, next } = auth.page

  return (
    <BuyerDashboard
      key={auth.ctx.user.id}
      userId={auth.ctx.user.id}
      displayName={auth.ctx.profile.display_name}
      preferredLanguage={auth.ctx.profile.preferred_language}
      preferenceVersion={auth.ctx.profile.preference_version}
      sampleBuyer={!!auth.ctx.user.is_anonymous && evaluatorGuestsEnabled()}
      emailVerified={Boolean(auth.ctx.user.email_confirmed_at)}
      providerMode={Boolean(trialFor(auth.ctx.user)) ? 'live' : 'simulated'}
      workspaces={auth.ctx.workspaces}
      initialVariants={variants}
      initialNext={next}
      initialOffers={offers}
      initialOrders={orders}
      initialAsk={params.ask ?? ''}
    />
  )
}
