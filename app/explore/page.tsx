import { redirect } from 'next/navigation'
import { getAuthContext, getExploreCatalog } from '../../lib/dal'
import { requestDraftSchema } from '../../lib/request-draft'
import { ConnectedShell } from '../components/connected-shell'
import { ExploreClient } from '../components/explore-client'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function ExplorePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; tab?: string; category?: string; qty?: string; sku?: string; create?: string; org?: string; draft?: string; line?: string }>
}) {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/explore')

  const params = await searchParams
  const [catalog, drafts] = await Promise.all([
    getExploreCatalog(auth.ctx.supabase),
    auth.ctx.supabase.from('catalog_listing_drafts')
      .select('id,org_id,revision,details').order('updated_at', { ascending: false }),
  ])
  const sku = typeof params.sku === 'string' && /^\d{1,6}$/.test(params.sku) ? Number(params.sku) : null

  let initialDate = ''
  let initialLocation = ''
  let initialBackDraftId: string | undefined
  let resolvedQty = typeof params.qty === 'string' && /^[1-9]\d{0,3}$/.test(params.qty) ? params.qty : ''
  let resolvedSku = sku

  if (typeof params.draft === 'string' && /^[0-9a-f-]{36}$/i.test(params.draft)) {
    const { data: dRow } = await auth.ctx.supabase
      .from('request_drafts')
      .select('id, draft_json')
      .eq('id', params.draft)
      .eq('user_id', auth.ctx.user.id)
      .maybeSingle()
    if (dRow) {
      const parsed = requestDraftSchema.safeParse(dRow.draft_json)
      if (parsed.success) {
        initialBackDraftId = String(dRow.id)
        const line = parsed.data.lines.find((l) => l.lineId === params.line) ?? null
        if (line && line.kind === 'goods') {
          if (line.sku !== null) resolvedSku = line.sku
          if (line.count !== null) resolvedQty = String(line.count)
          initialDate = line.requestedDate ?? parsed.data.sharedDate ?? ''
          initialLocation = line.location ?? parsed.data.sharedLocation ?? ''
        } else {
          initialDate = parsed.data.sharedDate ?? ''
          initialLocation = parsed.data.sharedLocation ?? ''
        }
      }
    }
  }

  return (
    <>
      <ConnectedShell
        active="explore"
        userId={auth.ctx.user.id}
        workspaces={auth.ctx.workspaces}
        preferredLanguage={auth.ctx.profile.preferred_language}
        preferenceVersion={auth.ctx.profile.preference_version}
        displayName={auth.ctx.profile.display_name}
      />
      <ExploreClient
        key={JSON.stringify([params.tab, params.category, resolvedSku, params.q, resolvedQty, params.create, params.org, initialBackDraftId])}
        userId={auth.ctx.user.id}
        initialSku={resolvedSku}
        initialCreate={params.create === 'variant' || params.create === 'service' ? params.create : undefined}
        initialOrgId={typeof params.org === 'string' ? params.org : undefined}
        initialDate={initialDate}
        initialLocation={initialLocation}
        initialBackDraftId={initialBackDraftId}
        drafts={drafts.data ?? []}
        draftError={Boolean(drafts.error)}
        categories={catalog.categories}
        variants={catalog.variants}
        conversions={catalog.conversions}
        offers={catalog.offers}
        services={catalog.services}
        shops={catalog.shops}
        workspaces={auth.ctx.workspaces}
        initialQuery={params.q ?? ''}
        initialTab={params.tab ?? 'products'}
        initialCategory={params.category}
        initialQty={resolvedQty}
      />
    </>
  )
}
