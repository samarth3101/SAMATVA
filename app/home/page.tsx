import { redirect } from 'next/navigation'
import {
  getAuthContext,
  getAvailabilityEnquiries,
  getExploreCatalog,
  getProcurementBundle,
  getServiceEnquiries,
  getUnifiedActivity,
} from '../../lib/dal'
import { ConnectedShell } from '../components/connected-shell'
import { PersonalizedHome } from '../components/personalized-home'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function HomePage() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/home')

  const [activity, catalog, enquiries, proc, svcEnqs] = await Promise.all([
    getUnifiedActivity(auth.ctx),
    getExploreCatalog(auth.ctx.supabase),
    getAvailabilityEnquiries(auth.ctx.supabase),
    getProcurementBundle(auth.ctx.supabase),
    getServiceEnquiries(auth.ctx.supabase),
  ])

  const validSavedWs = auth.ctx.workspaces.some(
    (w) => w.organization_id === auth.ctx.profile.last_workspace_id,
  )
    ? auth.ctx.profile.last_workspace_id ?? undefined
    : undefined

  return (
    <>
      <ConnectedShell
        active="home"
        workspaces={auth.ctx.workspaces}
        activeWorkspaceId={validSavedWs}
        displayName={auth.ctx.profile.display_name}
      />
      <PersonalizedHome
        displayName={auth.ctx.profile.display_name}
        workspaces={auth.ctx.workspaces}
        activity={activity}
        openEnquiriesCount={enquiries.filter((e) => !['cancelled', 'declined', 'customer_confirmed'].includes(e.status)).length}
        pendingProcurementCount={proc.requests.filter((r) => !['received', 'declined', 'cancelled'].includes(r.status)).length}
        activeServiceEnquiriesCount={svcEnqs.filter((s) => !['declined', 'cancelled'].includes(s.status)).length}
        categoryCount={catalog.categories.length}
      />
    </>
  )
}
