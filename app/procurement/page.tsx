import { redirect } from 'next/navigation'
import {
  getAuthContext,
  getAvailabilityEnquiries,
  getCatalogVariants,
  getProcurementBundle,
  getServiceEnquiries,
} from '../../lib/dal'
import { requestDraftSchema, type SupplierQuoteDraftPreview } from '../../lib/request-draft'
import type { ActingMode, LinkedCounterpartyDTO, StockRowDTO, UnitConversionDTO } from '../../lib/types'
import { ConnectedShell } from '../components/connected-shell'
import { ProcurementConsole } from '../components/procurement-console'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function ProcurementPage({
  searchParams,
}: {
  searchParams: Promise<{ focus?: string; org?: string; mode?: string; draftQuote?: string }>
}) {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/procurement')
  const params = await searchParams

  const variants = await getCatalogVariants(auth.ctx.supabase)
  const [enquiries, proc, serviceEnquiries, convRes] = await Promise.all([
    getAvailabilityEnquiries(auth.ctx.supabase, variants),
    getProcurementBundle(auth.ctx.supabase, variants),
    getServiceEnquiries(auth.ctx.supabase),
    auth.ctx.supabase
      .from('unit_conversions')
      .select('id, from_variant_sku, to_variant_sku, multiplier, label'),
  ])

  const shopStockByOrg: Record<string, StockRowDTO[]> = {}
  const linkedSuppliersByOrg: Record<string, LinkedCounterpartyDTO[]> = {}

  await Promise.all(
    auth.ctx.shopWorkspaces.map(async (ws) => {
      const [balRes, offRes, supRes] = await Promise.all([
        auth.ctx.supabase
          .from('stock_balances')
          .select('sku, on_hand, reserved, held, version, last_confirmed_at')
          .eq('shop_org_id', ws.organization_id),
        auth.ctx.supabase
          .from('shop_offers')
          .select('sku, retail_price_paise, active')
          .eq('shop_org_id', ws.organization_id),
        auth.ctx.supabase.rpc('get_linked_suppliers', { p_shop_org_id: ws.organization_id }),
      ])
      const offerMap = new Map<number, { retail_price_paise: number; active: boolean }>()
      for (const o of offRes.data ?? []) {
        offerMap.set(Number(o.sku), {
          retail_price_paise: Number(o.retail_price_paise),
          active: Boolean(o.active),
        })
      }
      const balMap = new Map<number, Record<string, unknown>>()
      for (const b of balRes.data ?? []) balMap.set(Number(b.sku), b as Record<string, unknown>)

      shopStockByOrg[ws.organization_id] = variants.map((v) => {
        const b = balMap.get(v.sku)
        const off = offerMap.get(v.sku)
        const onHand = Number(b?.on_hand ?? 0)
        const reserved = Number(b?.reserved ?? 0)
        const held = Number(b?.held ?? 0)
        return {
          sku: v.sku,
          name_en: v.name_en,
          unit_label: v.unit_label,
          retail_price_paise: off?.retail_price_paise ?? 0,
          offer_active: off?.active ?? false,
          on_hand: onHand,
          reserved,
          held,
          available: onHand - reserved - held,
          version: Number(b?.version ?? 1),
          last_confirmed_at: (b?.last_confirmed_at as string | null) ?? null,
        }
      })

      linkedSuppliersByOrg[ws.organization_id] = (
        (supRes.data as Array<Record<string, unknown>> | null) ?? []
      )
        .filter((r) => String(r.status) === 'active')
        .map((r) => ({
          id: String(r.supplier_org_id),
          name: String(r.name),
          location: String(r.city),
          status: String(r.status),
        }))
    }),
  )

  const poIds = Array.from(
    new Set(proc.requests.map((r) => r.linked_po_id).filter((x): x is string => Boolean(x))),
  )
  const poLinesByPoId: Record<string, { sku: number; ordered_qty: number; unit_rate_paise: number }> = {}
  if (poIds.length) {
    const { data: pols } = await auth.ctx.supabase
      .from('purchase_order_lines')
      .select('po_id, sku, ordered_qty, unit_rate_paise')
      .in('po_id', poIds)
    for (const l of pols ?? []) {
      poLinesByPoId[String(l.po_id)] = {
        sku: Number(l.sku),
        ordered_qty: Number(l.ordered_qty),
        unit_rate_paise: Number(l.unit_rate_paise),
      }
    }
  }

  const conversions: UnitConversionDTO[] = ((convRes.data ?? []) as Array<Record<string, unknown>>).map((c) => ({
    id: String(c.id),
    from_variant_sku: Number(c.from_variant_sku),
    to_variant_sku: Number(c.to_variant_sku),
    multiplier: Number(c.multiplier),
    label: String(c.label),
  }))

  const requestedOrg =
    typeof params.org === 'string' &&
    auth.ctx.workspaces.some((w) => w.organization_id === params.org)
      ? params.org
      : undefined
  const validSavedWs =
    requestedOrg ??
    (auth.ctx.workspaces.some((w) => w.organization_id === auth.ctx.profile.last_workspace_id)
      ? auth.ctx.profile.last_workspace_id ?? undefined
      : undefined)
  const actingMode: ActingMode = validSavedWs
    ? params.mode === 'sell_retail' ||
      params.mode === 'sell_wholesale' ||
      params.mode === 'service_provider' ||
      params.mode === 'procure'
      ? params.mode
      : auth.ctx.profile.last_acting_mode
    : 'personal'
  const focusId =
    typeof params.focus === 'string' && /^[0-9a-f-]{8,64}$/i.test(params.focus)
      ? params.focus
      : undefined

  let initialQuoteDraft: SupplierQuoteDraftPreview | null = null
  let quoteDraftNotice: string | null = null
  if (typeof params.draftQuote === 'string' && /^[0-9a-f-]{36}$/i.test(params.draftQuote)) {
    const { data: qdRow } = await auth.ctx.supabase
      .from('request_drafts')
      .select('draft_json')
      .eq('id', params.draftQuote)
      .eq('user_id', auth.ctx.user.id)
      .maybeSingle()
    if (qdRow) {
      const parsed = requestDraftSchema.safeParse(qdRow.draft_json)
      if (parsed.success && parsed.data.intent === 'supplier_quote_draft' && parsed.data.quoteDraft) {
        if (parsed.data.quoteDraft.priceBasis === 'ambiguous') {
          quoteDraftNotice = 'Quote draft was not prefilled because the price basis (per unit vs per pack) was still unresolved.'
        } else {
          initialQuoteDraft = parsed.data.quoteDraft
        }
      }
    }
  }

  return (
    <ProcurementConsole
      userId={auth.ctx.user.id}
      displayName={auth.ctx.profile.display_name}
      initialWorkspaces={auth.ctx.workspaces}
      activeWorkspaceId={validSavedWs}
      actingMode={actingMode}
      preferredLanguage={auth.ctx.profile.preferred_language}
      preferenceVersion={auth.ctx.profile.preference_version}
      focusId={focusId}
      initialQuoteDraft={initialQuoteDraft}
      quoteDraftNotice={quoteDraftNotice}
      initialEnquiries={enquiries}
      initialRequests={proc.requests}
      initialQuotes={proc.quotes}
      initialServiceEnquiries={serviceEnquiries}
      initialShopStockByOrg={shopStockByOrg}
      initialLinkedSuppliersByOrg={linkedSuppliersByOrg}
      initialConversions={conversions}
      initialPoLinesByPoId={poLinesByPoId}
    />
  )
}
