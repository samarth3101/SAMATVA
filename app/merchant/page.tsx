import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getAuthContext, getShopWorkspaceData } from '../../lib/dal'
import { isSarvamEnabled } from '../../lib/config'
import { ConnectedShell } from '../components/connected-shell'
import { MerchantDashboard } from '../components/merchant-dashboard'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function MerchantPage({
  searchParams,
}: {
  searchParams: Promise<{ org?: string }>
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
          workspaces={auth.ctx.workspaces}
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

  const data = await getShopWorkspaceData(auth.ctx.supabase, workspace)
  return (
    <MerchantDashboard
      key={workspace.organization_id}
      displayName={auth.ctx.profile.display_name}
      providerMode={isSarvamEnabled() ? 'live' : 'simulated'}
      workspaces={auth.ctx.workspaces}
      initialData={data}
    />
  )
}
