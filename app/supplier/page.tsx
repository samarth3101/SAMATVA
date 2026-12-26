import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getAuthContext, getSupplierWorkspaceData } from '../../lib/dal'
import { ConnectedShell } from '../components/connected-shell'
import { SupplierDashboard } from '../components/supplier-dashboard'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function SupplierPage({
  searchParams,
}: {
  searchParams: Promise<{ org?: string }>
}) {
  const params = await searchParams
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/supplier')

  const requestedOrg = params.org
  const workspace = requestedOrg
    ? auth.ctx.supplierWorkspaces.find((w) => w.organization_id === requestedOrg)
    : auth.ctx.supplierWorkspaces[0]

  if (!workspace) {
    return (
      <>
        <ConnectedShell
          active="supplier"
          workspaces={auth.ctx.workspaces}
          displayName={auth.ctx.profile.display_name}
        />
        <main className="container auth-wrap">
          <section className="auth-card" role="alert">
            <div className="eyebrow">ACCESS RESTRICTED</div>
            <h1>No supplier access</h1>
            <p>
              {requestedOrg
                ? 'You do not hold an active membership for that supplier workspace.'
                : 'Your account is not a member of any supplier workspace yet.'}
            </p>
            <div className="auth-links">
              <Link href="/market" className="conn-link">
                Back to market
              </Link>
              <Link href="/onboarding" className="conn-link">
                Create a new supplier workspace
              </Link>
            </div>
          </section>
        </main>
      </>
    )
  }

  const data = await getSupplierWorkspaceData(auth.ctx.supabase, workspace)
  return (
    <SupplierDashboard
      key={workspace.organization_id}
      displayName={auth.ctx.profile.display_name}
      workspaces={auth.ctx.workspaces}
      initialData={data}
    />
  )
}
