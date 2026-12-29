import { evaluatorGuestsEnabled } from '../../lib/evaluator-preview'
import { z } from 'zod'
import { redirect } from 'next/navigation'
import { getMarketPage, getActivityPage } from '../../lib/dal'
import type { ActingMode } from '../../lib/types'
import { ActivityClient } from '../components/activity-client'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string; bucket?: string; after?: string }>
}) {
  const params = await searchParams
  const bucket = params.bucket === 'waiting' || params.bucket === 'completed' ? params.bucket : 'needs_you'
  let after = null
  if (typeof params.after === 'string' && params.after.length < 450) {
    try {
      after = z
        .object({
          id: z.string().uuid(),
          priority: z.number().int().min(1).max(2),
          changed: z.string().datetime({ offset: true }),
          kind: z.enum(['order', 'enquiry', 'service', 'proc', 'claim']),
        })
        .parse(JSON.parse(params.after))
    } catch {
      /* A malformed cursor opens the first page. */
    }
  }
  const auth = await getMarketPage('activity', {
    scope: typeof params.scope === 'string' && params.scope.length <= 36 ? params.scope : 'all',
    bucket, after,
  })
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/activity')

  const scope =
    params.scope === 'personal' || auth.ctx.workspaces.some((w) => w.organization_id === params.scope)
      ? params.scope!
      : 'all'
  const activity = await getActivityPage(auth.ctx, scope, bucket, after, undefined, auth.page)
  const savedWs = auth.ctx.workspaces.find((w) => w.organization_id === auth.ctx.profile.last_workspace_id)
  const actingMode: ActingMode = savedWs ? auth.ctx.profile.last_acting_mode : 'personal'

  return (
    <ActivityClient
      samples={!!auth.ctx.user.is_anonymous && evaluatorGuestsEnabled()}
      userId={auth.ctx.user.id}
      displayName={auth.ctx.profile.display_name}
      workspaces={auth.ctx.workspaces}
      activeWorkspaceId={savedWs?.organization_id}
      actingMode={actingMode}
      preferredLanguage={auth.ctx.profile.preferred_language}
      preferenceVersion={auth.ctx.profile.preference_version}
      bucket={bucket}
      wsFilter={scope}
      totals={activity.window?.counts}
      next={activity.window?.next ? JSON.stringify(activity.window.next) : null}
      hasCursor={Boolean(after)}
      items={activity.items}
      incomplete={activity.incomplete}
    />
  )
}
