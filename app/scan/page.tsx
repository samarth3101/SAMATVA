import { cookies } from 'next/headers'
import { scanCookie, scanState } from '../../lib/scan-session'
import { DocumentReader } from './document-reader'
import { redirect } from 'next/navigation'
import { getAuthContext } from '../../lib/dal'
import type { ActingMode } from '../../lib/types'
import { ScanClient } from '../components/scan-client'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function ScanPage({ searchParams }: { searchParams: Promise<{ read?: string }> }) {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') {
    const marker = (await cookies()).get(scanCookie)?.value
    if (scanState(marker).status === 'ended') redirect('/login?next=/scan&scan=ended')
    return <DocumentReader guest />
  }
  if ((await searchParams).read === '1') return <DocumentReader guest={false} />

  const savedWs = auth.ctx.workspaces.find((w) => w.organization_id === auth.ctx.profile.last_workspace_id)
  const actingMode: ActingMode = savedWs ? auth.ctx.profile.last_acting_mode : 'personal'

  return (
    <ScanClient
      userId={auth.ctx.user.id}
      displayName={auth.ctx.profile.display_name}
      workspaces={auth.ctx.workspaces}
      activeWorkspaceId={savedWs?.organization_id}
      actingMode={actingMode}
      preferredLanguage={auth.ctx.profile.preferred_language}
      preferenceVersion={auth.ctx.profile.preference_version}
      hasShop={auth.ctx.shopWorkspaces.length > 0}
    />
  )
}
