import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getAuthContext, getShopWorkspaceData } from '../../lib/dal'
import { trialFor } from '../../lib/provider-scope'
import { ConnectedShell } from '../components/connected-shell'
import { MerchantDashboard } from '../components/merchant-dashboard'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function MerchantPage({
  searchParams,
}: {
  searchParams: Promise<{ org?: string; tab?: string; focus?: string }>
}) {
  const params = await searchParams
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/merchant')

  const requestedOrg = params.org
  const workspace = requestedOrg
    ? auth.ctx.shopWorkspaces.find((w) => w.organization_id === requestedOrg)
    : auth.ctx.shopWorkspaces[0]

  if (!workspace) {
    return (
      <>
        <ConnectedShell
          active="merchant"
          userId={auth.ctx.user.id}
          workspaces={auth.ctx.workspaces}
          preferredLanguage={auth.ctx.profile.preferred_language}
          preferenceVersion={auth.ctx.profile.preference_version}
          displayName={auth.ctx.profile.display_name}
        />
        <main className="container auth-wrap">
          <section className="auth-card" role="alert">
            <div className="eyebrow">ACCESS RESTRICTED</div>
            <h1>No shop access</h1>
            <p>
              {requestedOrg
                ? 'You do not hold an active membership for that shop workspace.'
                : 'Your account is not a member of any neighbourhood shop workspace yet.'}
            </p>
            <div className="auth-links">
              <Link href="/market" className="conn-link">
                Back to market
              </Link>
              <Link href="/onboarding" className="conn-link">
                Create a new shop workspace
              </Link>
            </div>
          </section>
        </main>
      </>
    )
  }

  const parsedTab =
    params.tab === '1' || params.tab === '2' || params.tab === '3'
      ? (Number(params.tab) as 0 | 1 | 2 | 3)
      : 0
  const initialFocus =
    typeof params.focus === 'string' && /^[0-9a-f-]{8,64}$/i.test(params.focus)
      ? params.focus
      : undefined
  const data = await getShopWorkspaceData(auth.ctx.supabase, workspace)
  return (
    <MerchantDashboard
      key={auth.ctx.user.id + ':' + workspace.organization_id}
      userId={auth.ctx.user.id}
      displayName={auth.ctx.profile.display_name}
      preferredLanguage={auth.ctx.profile.preferred_language}
      preferenceVersion={auth.ctx.profile.preference_version}
      initialTab={parsedTab}
      initialFocus={initialFocus}
      providerMode={Boolean(trialFor(auth.ctx.user)) ? 'live' : 'simulated'}
      workspaces={auth.ctx.workspaces}
      initialData={data}
    />
  )
}
