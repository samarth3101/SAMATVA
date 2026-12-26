import { redirect } from 'next/navigation'
import { getAuthContext, getExploreCatalog } from '../../lib/dal'
import { ConnectedShell } from '../components/connected-shell'
import { ExploreClient } from '../components/explore-client'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function ExplorePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; tab?: string; qty?: string; sku?: string }>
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

  return (
    <>
      <ConnectedShell
        active="explore"
        workspaces={auth.ctx.workspaces}
        displayName={auth.ctx.profile.display_name}
      />
      <ExploreClient
        key={JSON.stringify([sku, params.q, params.qty])}
        initialSku={sku}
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
        initialQty={typeof params.qty === 'string' && /^[1-9]\d{0,3}$/.test(params.qty) ? params.qty : ''}
      />
    </>
  )
}
