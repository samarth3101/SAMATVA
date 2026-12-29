import { deskModes } from '../../lib/workspace-nav'
import { redirect } from 'next/navigation'
import { computeFirstMissingSetup } from '../../lib/activity-priority'
import { getMarketPage, getActivityPage } from '../../lib/dal'
import { requestDraftSchema, type RequestDraft } from '../../lib/request-draft'
import type { ActingMode } from '../../lib/types'
import { PersonalizedHome } from '../components/personalized-home'
import type { ShopOpt } from '../components/request-composer'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ draft?: string }>
}) {
  const auth = await getMarketPage('home')
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/home')

  const params = await searchParams
  const savedWs = auth.ctx.workspaces.find(
    (w) => w.organization_id === auth.ctx.profile.last_workspace_id,
  )
  const activeWorkspaceId = savedWs?.organization_id
  let actingMode: ActingMode = 'personal'
  if (savedWs) {
    const savedMode = auth.ctx.profile.last_acting_mode
    const modes = deskModes(savedWs)
    actingMode = modes.includes(savedMode) ? savedMode : modes[0] ?? 'personal'
  }
  const isBusinessMode = Boolean(activeWorkspaceId && actingMode !== 'personal')

  const pages = isBusinessMode && activeWorkspaceId
    ? await Promise.all(['needs_you', 'waiting'].map(bucket =>
        getActivityPage(auth.ctx, activeWorkspaceId, bucket, null, actingMode)))
    : []
  const activity = pages.flatMap(page => page.items)
  const incomplete = pages.some(page => page.incomplete)
  const orgIds = auth.ctx.workspaces.map((w) => w.organization_id)
  const hasPublishedVariantByOrg: Record<string, boolean> = {}
  const hasServiceByOrg: Record<string, boolean> = {}
  const hasLinkedSupplierByOrg: Record<string, boolean> = {}

  const checkSetup = isBusinessMode && !incomplete && orgIds.length > 0 && activity.length < 3
  if (checkSetup) {
    const [offersRes, svcsRes, linksRes] = await Promise.all([
      auth.ctx.supabase
        .from('shop_offers')
        .select('shop_org_id')
        .in('shop_org_id', orgIds)
        .eq('active', true),
      auth.ctx.supabase
        .from('service_listings')
        .select('provider_org_id')
        .in('provider_org_id', orgIds)
        .eq('active', true),
      auth.ctx.supabase
        .from('shop_supplier_links')
        .select('shop_org_id')
        .in('shop_org_id', orgIds)
        .eq('status', 'active'),
    ])
    for (const r of offersRes.data ?? []) hasPublishedVariantByOrg[String(r.shop_org_id)] = true
    for (const r of svcsRes.data ?? []) hasServiceByOrg[String(r.provider_org_id)] = true
    for (const r of linksRes.data ?? []) hasLinkedSupplierByOrg[String(r.shop_org_id)] = true
  }

  const setupSuggestion = checkSetup
    ? computeFirstMissingSetup(
        auth.ctx.workspaces,
        hasPublishedVariantByOrg,
        hasServiceByOrg,
        hasLinkedSupplierByOrg,
      )
    : null

  // Restore saved opaque request draft strictly scoped to this owner (and current workspace access under RLS).
  let initialDraft: RequestDraft | null = null
  let initialServerRevision: number | null = null
  const initialShopOptionsBySku: Record<number, ShopOpt[]> = {}

  if (typeof params.draft === 'string' && /^[0-9a-f-]{36}$/i.test(params.draft)) {
    const { data: row } = await auth.ctx.supabase
      .from('request_drafts')
      .select('id, revision, workspace_org_id, draft_json')
      .eq('id', params.draft)
      .eq('user_id', auth.ctx.user.id)
      .maybeSingle()

    if (row) {
      const parsed = requestDraftSchema.safeParse(row.draft_json)
      if (parsed.success) {
        initialDraft = { ...parsed.data, id: String(row.id) }
        initialServerRevision = Number(row.revision)
        const skus = Array.from(
          new Set(
            initialDraft.lines
              .filter((l): l is Extract<typeof l, { kind: 'goods' }> => l.kind === 'goods' && l.sku !== null)
              .map((l) => l.sku!),
          ),
        )
        if (skus.length > 0) {
          const { data: offers } = await auth.ctx.supabase
            .from('shop_availability_projection')
            .select('shop_org_id, shop_name, locality, sku, retail_price_paise, availability_band, delivery_window_label')
            .in('sku', skus)
            .eq('active', true)
          for (const sku of skus) {
            initialShopOptionsBySku[sku] = (offers ?? [])
              .filter((o) => Number(o.sku) === sku)
              .map((o) => ({
                shopOrgId: String(o.shop_org_id),
                shopName: String(o.shop_name),
                locality: String(o.locality),
                retailPricePaise: Number(o.retail_price_paise),
                availabilityBand: String(o.availability_band),
                windowLabel: String(o.delivery_window_label),
              }))
          }
        }
      }
    }
  }

  return (
    <PersonalizedHome
      userId={auth.ctx.user.id}
      displayName={auth.ctx.profile.display_name}
      workspaces={auth.ctx.workspaces}
      activeWorkspaceId={activeWorkspaceId}
      actingMode={actingMode}
      preferredLanguage={auth.ctx.profile.preferred_language}
      preferenceVersion={auth.ctx.profile.preference_version}
      activity={activity}
      activityIncomplete={incomplete}
      setupSuggestion={setupSuggestion}
      initialDraft={initialDraft}
      initialServerRevision={initialServerRevision}
      initialShopOptionsBySku={initialShopOptionsBySku}
    />
  )
}
