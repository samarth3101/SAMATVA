import { redirect } from 'next/navigation'
import { getAuthContext, getUnifiedActivity } from '../../lib/dal'
import type { ActingMode } from '../../lib/types'
import { ActivityClient } from '../components/activity-client'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function ActivityPage() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/activity')

  const activity = await getUnifiedActivity(auth.ctx)
  const savedWs = auth.ctx.workspaces.find(
    (w) => w.organization_id === auth.ctx.profile.last_workspace_id,
  )
  const actingMode: ActingMode = savedWs ? auth.ctx.profile.last_acting_mode : 'personal'

  return (
    <ActivityClient
      userId={auth.ctx.user.id}
      displayName={auth.ctx.profile.display_name}
      workspaces={auth.ctx.workspaces}
      activeWorkspaceId={savedWs?.organization_id}
      actingMode={actingMode}
      preferredLanguage={auth.ctx.profile.preferred_language}
      preferenceVersion={auth.ctx.profile.preference_version}
      items={activity}
    />
  )
}
