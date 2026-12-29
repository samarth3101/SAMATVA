import 'server-only'
import { getActivityEnquiries, getActivityRestocks } from './activity-reads'

import type { SupabaseClient, User } from '@supabase/supabase-js'
import { createServerSupabase } from './supabase/server'
import type {
  ActingMode,
  ActivityItemDTO,
  AvailabilityEnquiryDTO,
  BuyerOrderDTO,
  CatalogCategoryDTO,
  CatalogVariantDTO,
  DeliverySlotDTO,
  DocumentDraftDTO,
  HeldStockItemDTO,
  InventoryMovementDTO,
  LinkedCounterpartyDTO,
  MembershipRole,
  OrgCapability,
  OrgLinkDTO,
  ProcurementRequestDTO,
  PublicOfferDTO,
  ReceiptDraftDTO,
  ServiceEnquiryDTO,
  ServiceListingDTO,
  ShopOrderDTO,
  ShopWorkspacePayload,
  StockRowDTO,
  SupplierClaimDTO,
  SupplierInvoiceSummaryDTO,
  SupplierQuoteDTO,
  SupplierWorkspacePayload,
  UnitConversionDTO,
  WorkspaceDTO,
} from './types'

export type AuthContext = {
  supabase: SupabaseClient
  user: User
  profile: {
    display_name: string
    preferred_language: string
    last_workspace_id: string | null
    last_acting_mode: ActingMode
    preference_version: number
  }
  workspaces: WorkspaceDTO[]
  shopWorkspaces: WorkspaceDTO[]
  supplierWorkspaces: WorkspaceDTO[]
}

export async function getVerifiedIdentity(client?: SupabaseClient): Promise<
  | { state: 'unavailable'; reason: string }
  | { state: 'unauthenticated' }
  | { state: 'authenticated'; ctx: Pick<AuthContext, 'user' | 'supabase'> }
> {
  const supabase = client ?? await createServerSupabase()
  if (!supabase) {
    return {
      state: 'unavailable',
      reason: 'This installation needs to be connected to its database before you can sign in.',
    }
  }

  let user: User | null = null
  try {
    const { data, error } = await supabase.auth.getUser()
    if (error) {
      // Distinguish auth errors (no session/invalid token) from network unavailability
      const msg = error.message?.toLowerCase() || ''
      if (msg.includes('fetch failed') || msg.includes('econnrefused') || msg.includes('network')) {
        return {
          state: 'unavailable',
          reason: 'We can’t reach the sign-in service right now. Please try again in a moment.',
        }
      }
      return { state: 'unauthenticated' }
    }
    user = data.user
  } catch {
    return {
      state: 'unavailable',
      reason: 'We can’t reach the sign-in service right now. Please try again in a moment.',
    }
  }

  if (!user) return { state: 'unauthenticated' }

  return { state: 'authenticated', ctx: { supabase, user } }
}

export async function getAuthContext(): Promise<
  | { state: 'unavailable'; reason: string }
  | { state: 'unauthenticated' }
  | { state: 'authenticated'; ctx: AuthContext }
> {
  const auth = await getVerifiedIdentity()
  if (auth.state !== 'authenticated') return auth
  const { supabase, user } = auth.ctx
  const [{ data: profileRowV6, error: profErr }, wsV2Res] = await Promise.all([
    supabase
      .from('profiles')
      .select('display_name, preferred_language, last_workspace_id, last_acting_mode, preference_version')
      .eq('id', user.id)
      .maybeSingle(),
    supabase.rpc('get_my_workspaces_v2'),
  ])

  let profileRow = profileRowV6 as Record<string, unknown> | null
  if (profErr && profErr.message?.toLowerCase().includes('preference_version')) {
    const v14Prof = await supabase
      .from('profiles')
      .select('display_name, preferred_language, last_workspace_id, last_acting_mode')
      .eq('id', user.id)
      .maybeSingle()
    profileRow = v14Prof.data as Record<string, unknown> | null
  } else if (profErr && profErr.message?.toLowerCase().includes('last_acting_mode')) {
    const legacyProf = await supabase
      .from('profiles')
      .select('display_name, preferred_language, last_workspace_id')
      .eq('id', user.id)
      .maybeSingle()
    profileRow = legacyProf.data as Record<string, unknown> | null
  }

  let workspaceRows = wsV2Res.data as WorkspaceDTO[] | null
  let wsError = wsV2Res.error
  if (wsError && wsError.message?.toLowerCase().includes('get_my_workspaces_v2')) {
    const legacy = await supabase.rpc('get_my_workspaces')
    workspaceRows = legacy.data as WorkspaceDTO[] | null
    wsError = legacy.error
  }

  if (wsError) {
    return {
      state: 'unavailable',
      reason: 'We couldn’t load your workspaces. Please try again in a moment.',
    }
  }

  return makeContext(supabase, user, profileRow, workspaceRows)
}

function makeContext(
  supabase: SupabaseClient,
  user: User,
  profileRow: Record<string, unknown> | null,
  workspaceRows: WorkspaceDTO[] | null,
): { state: 'authenticated'; ctx: AuthContext } {
  const workspaces = (workspaceRows ?? []).map((w) => ({
    organization_id: w.organization_id,
    kind: w.kind,
    slug: w.slug,
    name: w.name,
    locality: w.locality,
    role: w.role,
    capabilities: (Array.isArray(w.capabilities) && w.capabilities.length
      ? w.capabilities
      : w.kind === 'shop'
        ? ['sell_retail', 'procure', 'buy']
        : ['sell_wholesale', 'buy']) as OrgCapability[],
  }))

  return {
    state: 'authenticated',
    ctx: {
      supabase,
      user,
      profile: {
        display_name:
          (profileRow?.display_name as string | null) ?? user.email?.split('@')[0] ?? 'Neighbour',
        preferred_language: (profileRow?.preferred_language as string | null) ?? 'en-IN',
        last_workspace_id: (profileRow?.last_workspace_id as string | null) ?? null,
        last_acting_mode: ((profileRow?.last_acting_mode as ActingMode | null) ?? 'personal'),
        preference_version: Number(profileRow?.preference_version ?? 0),
      },
      workspaces,
      shopWorkspaces: workspaces.filter(
        (w) =>
          w.kind === 'shop' ||
          Boolean(w.capabilities?.some((c) => ['sell_retail', 'procure', 'service_provider'].includes(c))),
      ),
      supplierWorkspaces: workspaces.filter(
        (w) => w.kind === 'supplier' || Boolean(w.capabilities?.includes('sell_wholesale')),
      ),
    },
  }
}

export async function getCatalogVariants(supabase: SupabaseClient): Promise<CatalogVariantDTO[]> {
  const { data, error } = await supabase
    .from('catalog_variants')
    .select(
      'sku, code, name_en, unit_label, name_mr, name_hi, sort_order, product_id, item_kind, pack_spec, attributes, aliases, catalog_products(category_id, catalog_categories(slug))',
    )
    .eq('is_published', true)
    .eq('visibility', 'public')
    .order('sort_order', { ascending: true })
  if (error) {
    const legacy = await supabase
      .from('catalog_variants')
      .select('sku, code, name_en, unit_label, name_mr, name_hi, sort_order')
      .order('sort_order', { ascending: true })
    if (legacy.error) throw new Error(legacy.error.message)
    return (legacy.data ?? []) as CatalogVariantDTO[]
  }
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => {
    const prod = row.catalog_products as { catalog_categories?: { slug?: string } | null } | null
    return {
      sku: Number(row.sku),
      code: String(row.code),
      name_en: String(row.name_en),
      unit_label: String(row.unit_label),
      name_mr: String(row.name_mr ?? ''),
      name_hi: String(row.name_hi ?? ''),
      sort_order: Number(row.sort_order ?? 0),
      product_id: (row.product_id as string | null) ?? null,
      category_slug: prod?.catalog_categories?.slug ?? 'grocery',
      item_kind: (row.item_kind as 'product' | 'service' | undefined) ?? 'product',
      pack_spec: String(row.pack_spec ?? row.unit_label ?? ''),
      attributes: (row.attributes as Record<string, unknown> | null) ?? {},
      aliases: Array.isArray(row.aliases) ? (row.aliases as string[]) : [],
    }
  })
}

export async function requestPacks(db: SupabaseClient, text: string, known: number[] = []) {
  const { data, error } = await db.rpc('request_packs', { p_text: text, p_known: known })
  if (error) throw new Error('Catalogue lookup unavailable')
  return (data ?? []) as CatalogVariantDTO[]
}

export async function getExploreCatalog(
  supabase: SupabaseClient,
  mode?: 'directory' | { text: string; known: number[] },
): Promise<{
  categories: CatalogCategoryDTO[]
  variants: CatalogVariantDTO[]
  conversions: UnitConversionDTO[]
  offers: PublicOfferDTO[]
  services: ServiceListingDTO[]
  shops: { shop_org_id: string; shop_name: string; locality: string; delivery_window_label: string }[]
}> {
  async function products() {
    if (mode === 'directory') return { items: [], offers: [], conversions: [] }
    const { readPacks } = await import('./discovery')
    if (!mode) return readPacks(supabase, { query: '', category: '', sku: null, locality: '' })
    const items = await requestPacks(supabase, mode.text, mode.known)
    return { items, offers: [], conversions: [] }
  }
  const resolving = mode && mode !== 'directory'
  const [catRes, packs, directory, svcRes] = await Promise.all([
    resolving
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from('catalog_categories')
          .select('id, slug, name_en, name_mr, name_hi, item_kind, sort_order')
          .order('sort_order', { ascending: true }),
    products(),
    resolving ? Promise.resolve({ data: [], error: null }) : supabase.rpc('market_directory'),
    resolving
      ? supabase.rpc('request_services', { p_text: mode.text })
      : supabase
          .from('service_listings')
          .select(
            'id, provider_org_id, variant_sku, title, description, scope_text, service_area, timing_label, indicative_price_paise, quote_required, active',
          )
          .eq('active', true)
          .order('created_at', { ascending: true })
          .order('id')
          .limit(200),
  ])
  if (catRes.error || directory.error || svcRes.error) throw new Error('Directory unavailable')

  const svcRows = (svcRes.data ?? []) as Array<Record<string, unknown>>
  const providerIds = Array.from(new Set(svcRows.map((s) => String(s.provider_org_id))))
  const providerNames = new Map<string, string>()
  if (providerIds.length) {
    const [{ data: orgs }, { data: pubNames }] = await Promise.all([
      supabase.from('organizations').select('id, name').in('id', providerIds),
      supabase.rpc('list_public_service_providers', { p_org_ids: providerIds }),
    ])
    for (const p of (pubNames as Array<{ provider_org_id: string; display_name: string }> | null) ?? []) {
      providerNames.set(String(p.provider_org_id), String(p.display_name))
    }
    for (const o of orgs ?? []) providerNames.set(String(o.id), String(o.name))
  }

  return {
    categories: (catRes.data ?? []) as CatalogCategoryDTO[],
    variants: packs.items,
    conversions: packs.conversions,
    offers: packs.offers,
    services: svcRows.map((s) => ({
      id: String(s.id),
      provider_org_id: String(s.provider_org_id),
      provider_name: providerNames.get(String(s.provider_org_id)) ?? 'Service provider',
      variant_sku: Number(s.variant_sku),
      title: String(s.title),
      description: String(s.description ?? ''),
      scope_text: String(s.scope_text ?? ''),
      service_area: String(s.service_area ?? ''),
      timing_label: String(s.timing_label ?? 'By appointment'),
      indicative_price_paise: s.indicative_price_paise === null ? null : Number(s.indicative_price_paise),
      quote_required: Boolean(s.quote_required),
      active: Boolean(s.active),
    })),
    shops: directory.data ?? [],
  }
}

export async function getAvailabilityEnquiries(
  supabase: SupabaseClient,
  variants?: CatalogVariantDTO[],
): Promise<AvailabilityEnquiryDTO[]> {
  const [{ data, error }, vList] = await Promise.all([
    supabase
      .from('availability_enquiries')
      .select(
        'id, enquiry_number, buyer_user_id, shop_org_id, sku, requested_qty, requested_date, pickup_location, fulfilment_mode, buyer_note, status, retail_offer_unit_paise, retail_offer_total_paise, retail_offer_window, retail_offer_expires_at, linked_order_id, version, created_at, updated_at',
      )
      .order('created_at', { ascending: false })
      .limit(60),
    variants ? Promise.resolve(variants) : getCatalogVariants(supabase),
  ])
  if (error) return []

  const rows = (data ?? []) as Array<Record<string, unknown>>
  const shopIds = Array.from(new Set(rows.map((r) => String(r.shop_org_id))))
  const shopNames = new Map<string, string>()
  if (shopIds.length) {
    const { data: orgs } = await supabase
      .from('shop_availability_projection')
      .select('shop_org_id, shop_name')
      .in('shop_org_id', shopIds)
    for (const o of orgs ?? []) shopNames.set(String(o.shop_org_id), String(o.shop_name))
  }
  const vMap = new Map(vList.map((v) => [v.sku, v]))

  return rows.map((r) => {
    const v = vMap.get(Number(r.sku))
    return {
      id: String(r.id),
      enquiry_number: Number(r.enquiry_number),
      buyer_user_id: String(r.buyer_user_id),
      shop_org_id: String(r.shop_org_id),
      shop_name: shopNames.get(String(r.shop_org_id)) ?? 'Local business',
      sku: Number(r.sku),
      pack_name: v?.name_en ?? `SKU ${String(r.sku)}`,
      unit_label: v?.unit_label ?? 'unit',
      requested_qty: Number(r.requested_qty),
      requested_date: String(r.requested_date),
      pickup_location: String(r.pickup_location),
      fulfilment_mode: (r.fulfilment_mode as 'pickup' | 'pool') ?? 'pickup',
      buyer_note: String(r.buyer_note ?? ''),
      status: String(r.status),
      retail_offer_unit_paise:
        r.retail_offer_unit_paise === null ? null : Number(r.retail_offer_unit_paise),
      retail_offer_total_paise:
        r.retail_offer_total_paise === null ? null : Number(r.retail_offer_total_paise),
      retail_offer_window: (r.retail_offer_window as string | null) ?? null,
      retail_offer_expires_at: (r.retail_offer_expires_at as string | null) ?? null,
      linked_order_id: (r.linked_order_id as string | null) ?? null,
      version: Number(r.version),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }
  })
}

export async function getProcurementBundle(
  supabase: SupabaseClient,
  variants?: CatalogVariantDTO[],
): Promise<{
  requests: ProcurementRequestDTO[]
  quotes: SupplierQuoteDTO[]
  wholesaleOffers: {
    id: string
    supplier_org_id: string
    supplier_name: string
    sku: number
    carton_size: number
    unit_price_paise: number
    delivery_fee_paise: number
    delivery_window_label: string
    moq_cartons: number
  }[]
}> {
  const [reqRes, quoteRes, linkRes, woRes, vList] = await Promise.all([
    supabase
      .from('procurement_requests')
      .select(
        'id, request_number, retailer_org_id, supplier_org_id, sku, carton_size, requested_qty, due_date, note, status, linked_po_id, linked_invoice_id, version, created_at, updated_at',
      )
      .order('created_at', { ascending: false })
      .limit(60),
    supabase
      .from('supplier_quotes')
      .select(
        'id, procurement_request_id, retailer_org_id, supplier_org_id, sku, cartons, units_per_carton, total_units, unit_price_paise, delivery_fee_paise, delivered_total_paise, arrival_window, expires_at, note, status, version, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(80),
    supabase
      .from('enquiry_procurement_links')
      .select('enquiry_id, procurement_request_id'),
    supabase
      .from('wholesale_offers')
      .select(
        'id, supplier_org_id, sku, carton_size, unit_price_paise, delivery_fee_paise, delivery_window_label, moq_cartons',
      )
      .eq('active', true),
    variants ? Promise.resolve(variants) : getCatalogVariants(supabase),
  ])

  const reqRows = (reqRes.data ?? []) as Array<Record<string, unknown>>
  const quoteRows = (quoteRes.data ?? []) as Array<Record<string, unknown>>
  const woRows = (woRes.data ?? []) as Array<Record<string, unknown>>

  const orgIds = Array.from(
    new Set([
      ...reqRows.map((r) => String(r.retailer_org_id)),
      ...reqRows.map((r) => String(r.supplier_org_id)),
      ...quoteRows.map((q) => String(q.supplier_org_id)),
      ...woRows.map((w) => String(w.supplier_org_id)),
    ]),
  )
  const orgNames = new Map<string, string>()
  if (orgIds.length) {
    const { data: orgs } = await supabase
      .from('organizations')
      .select('id, name')
      .in('id', orgIds)
    for (const o of orgs ?? []) orgNames.set(String(o.id), String(o.name))
  }

  const linkMap = new Map<string, string>()
  for (const l of (linkRes.data ?? []) as Array<{ enquiry_id: string; procurement_request_id: string }>) {
    linkMap.set(l.procurement_request_id, l.enquiry_id)
  }
  const vMap = new Map(vList.map((v) => [v.sku, v]))

  return {
    requests: reqRows.map((r) => {
      const v = vMap.get(Number(r.sku))
      return {
        id: String(r.id),
        request_number: Number(r.request_number),
        retailer_org_id: String(r.retailer_org_id),
        retailer_name: orgNames.get(String(r.retailer_org_id)) ?? 'Retailer',
        supplier_org_id: String(r.supplier_org_id),
        supplier_name: orgNames.get(String(r.supplier_org_id)) ?? 'Supplier',
        sku: Number(r.sku),
        pack_name: v?.name_en ?? `SKU ${String(r.sku)}`,
        unit_label: v?.unit_label ?? 'unit',
        carton_size: Number(r.carton_size),
        requested_qty: Number(r.requested_qty),
        due_date: String(r.due_date),
        note: String(r.note ?? ''),
        status: String(r.status),
        linked_po_id: (r.linked_po_id as string | null) ?? null,
        linked_invoice_id: (r.linked_invoice_id as string | null) ?? null,
        version: Number(r.version),
        created_at: String(r.created_at),
        updated_at: String(r.updated_at),
        linked_enquiry_id: linkMap.get(String(r.id)) ?? null,
      }
    }),
    quotes: quoteRows.map((q) => ({
      id: String(q.id),
      procurement_request_id: String(q.procurement_request_id),
      retailer_org_id: String(q.retailer_org_id),
      supplier_org_id: String(q.supplier_org_id),
      supplier_name: orgNames.get(String(q.supplier_org_id)) ?? 'Supplier',
      sku: Number(q.sku),
      cartons: Number(q.cartons),
      units_per_carton: Number(q.units_per_carton),
      total_units: Number(q.total_units),
      unit_price_paise: Number(q.unit_price_paise),
      delivery_fee_paise: Number(q.delivery_fee_paise),
      delivered_total_paise: Number(q.delivered_total_paise),
      arrival_window: String(q.arrival_window),
      expires_at: String(q.expires_at),
      note: String(q.note ?? ''),
      status: String(q.status),
      version: Number(q.version),
      created_at: String(q.created_at),
    })),
    wholesaleOffers: woRows.map((w) => ({
      id: String(w.id),
      supplier_org_id: String(w.supplier_org_id),
      supplier_name: orgNames.get(String(w.supplier_org_id)) ?? 'Supplier',
      sku: Number(w.sku),
      carton_size: Number(w.carton_size),
      unit_price_paise: Number(w.unit_price_paise),
      delivery_fee_paise: Number(w.delivery_fee_paise),
      delivery_window_label: String(w.delivery_window_label),
      moq_cartons: Number(w.moq_cartons),
    })),
  }
}

export async function getServiceEnquiries(supabase: SupabaseClient): Promise<ServiceEnquiryDTO[]> {
  return readServiceEnquiries(supabase).catch(() => [])
}

async function readServiceEnquiries(supabase: SupabaseClient, ids?: string[]): Promise<ServiceEnquiryDTO[]> {
  if (ids && !ids.length) return []
  const query = supabase
    .from('service_enquiries')
    .select(
      'id, enquiry_number, buyer_user_id, provider_org_id, service_listing_id, requested_date, service_area, scope_note, quoted_price_paise, proposed_slot_label, quote_expires_at, provider_note, status, version, created_at, updated_at, service_listings(title)',
    )
    .order('created_at', { ascending: false })
    .limit(60)
  if (ids) query.in('id', ids)
  const { data, error } = await query
  if (error) throw new Error(error.message)

  const rows = (data ?? []) as Array<Record<string, unknown>>
  const providerIds = Array.from(new Set(rows.map((r) => String(r.provider_org_id))))
  const providerNames = new Map<string, string>()
  if (providerIds.length) {
    const [{ data: orgs }, { data: pubNames }] = await Promise.all([
      supabase.from('organizations').select('id, name').in('id', providerIds),
      supabase.rpc('list_public_service_providers', { p_org_ids: providerIds }),
    ])
    for (const p of (pubNames as Array<{ provider_org_id: string; display_name: string }> | null) ?? []) {
      providerNames.set(String(p.provider_org_id), String(p.display_name))
    }
    for (const o of orgs ?? []) providerNames.set(String(o.id), String(o.name))
  }

  return rows.map((r) => {
    const svc = r.service_listings as { title?: string } | null
    return {
      id: String(r.id),
      enquiry_number: Number(r.enquiry_number),
      buyer_user_id: String(r.buyer_user_id),
      provider_org_id: String(r.provider_org_id),
      provider_name: providerNames.get(String(r.provider_org_id)) ?? 'Service provider',
      service_listing_id: String(r.service_listing_id),
      service_title: svc?.title ?? 'Service enquiry',
      requested_date: String(r.requested_date),
      service_area: String(r.service_area),
      scope_note: String(r.scope_note ?? ''),
      quoted_price_paise: r.quoted_price_paise === null ? null : Number(r.quoted_price_paise),
      proposed_slot_label: (r.proposed_slot_label as string | null) ?? null,
      quote_expires_at: (r.quote_expires_at as string | null) ?? null,
      provider_note: String(r.provider_note ?? ''),
      status: String(r.status),
      version: Number(r.version),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }
  })
}

async function getActivityClaims(ctx: AuthContext, ids?: string[]) {
  if (ids && !ids.length) return []
  const orgIds = ctx.workspaces.map((w) => w.organization_id).join(',')
  if (!orgIds) return []
  const query = ctx.supabase
    .from('supplier_claims')
    .select('id, shop_org_id, supplier_org_id, sku, outstanding_qty, value_due_paise, status, shared_with_supplier, version, updated_at, created_at')
    .or(`shop_org_id.in.(${orgIds}),supplier_org_id.in.(${orgIds})`)
    .neq('status', 'closed')
    .order('updated_at', { ascending: false })
    .limit(30)
  if (ids) query.in('id', ids)
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data ?? []
}

type ActivityRef = { kind: string; id: string }
export async function getActivityPage(
  ctx: AuthContext,
  scope = 'all',
  bucket = 'needs_you',
  after: unknown = null,
  mode?: ActingMode,
  snapshot?: unknown,
) {
  const { data, error } = snapshot ? { data: snapshot, error: null } : await ctx.supabase.rpc('activity_window', {
    p_scope: scope,
    p_bucket: bucket,
    p_after: after,
    p_mode: mode ?? null,
  })
  if (error || !data) {
    const fallback = await getUnifiedActivity(ctx)
    return { ...fallback, incomplete: true, window: null }
  }
  const window = data as {
    items: ActivityRef[]
    counts: Record<'needs_you' | 'waiting' | 'completed', number>
    next: ActivityRef | null
  }
  const page = await getUnifiedActivity(ctx, window.items)
  // A decision can change between reading the index and hydrating a row.
  const visible = page.items.filter(
    (i) => i.bucket === bucket && (scope === 'all' || (i.workspaceId ?? 'personal') === scope),
  )
  return { items: visible, incomplete: page.incomplete || visible.length !== window.items.length, window }
}

export async function getUnifiedActivity(ctx: AuthContext, refs?: ActivityRef[]) {
  const ids = (kind: string) => refs?.filter(r => r.kind === kind).map(r => r.id)
  // Keep the available tasks, but never interpret a failed source as an empty inbox.
  let incomplete = false
  async function read<T>(source: string, rows: Promise<T[]>): Promise<T[]> {
    try {
      return await rows
    } catch {
      incomplete = true
      console.warn('Activity read failed', { source })
      return []
    }
  }

  const [orders, enquiries, restocks, svcEnqs, claimRows] = await Promise.all([
    read('orders', getBuyerOrders(ctx.supabase, ctx.user.id, ids('order'))),
    read('enquiries', getActivityEnquiries(ctx.supabase, ids('enquiry'))),
    read('restocks', getActivityRestocks(ctx.supabase, ids('proc'))),
    read('services', readServiceEnquiries(ctx.supabase, ids('service'))),
    read('claims', getActivityClaims(ctx, ids('claim'))),
  ])

  const shopOrgIds = new Set(ctx.shopWorkspaces.map((w) => w.organization_id))
  const supplierOrgIds = new Set(ctx.supplierWorkspaces.map((w) => w.organization_id))
  const allOrgIds = new Set(ctx.workspaces.map((w) => w.organization_id))
  const nowMs = Date.now()
  const items: ActivityItemDTO[] = []

  for (const c of claimRows) {
    const shopId = String(c.shop_org_id)
    const supId = c.supplier_org_id ? String(c.supplier_org_id) : null
    const isShop = shopOrgIds.has(shopId)
    const isSup = Boolean(supId && supplierOrgIds.has(supId) && c.shared_with_supplier)
    if (!isShop && !isSup) continue
    const status = String(c.status)
    const outstanding = Number(c.outstanding_qty ?? 0)
    const valueRs = Math.round(Number(c.value_due_paise ?? 0) / 100)
    const targetOrg = isShop ? shopId : supId!
    const mode: ActingMode = isShop ? 'sell_retail' : 'sell_wholesale'
    const needsYou =
      (isShop && ['draft', 'correction_proposed', 'acknowledged', 'partially_resolved'].includes(status)) ||
      (isSup && status === 'shared')
    items.push({
      id: `claim-${c.id}`,
      entityId: String(c.id),
      entityType: 'claim',
      workspaceId: targetOrg,
      actingMode: mode,
      bucket: needsYou ? 'needs_you' : 'waiting',
      priorityRank: needsYou ? 1 : 3,
      reason: `${outstanding} unit${outstanding === 1 ? '' : 's'} still due (₹${valueRs}).`,
      primaryActionLabel: isShop ? 'Review delivery' : 'Acknowledge claim',
      version: Number(c.version ?? 1),
      kind: 'claim',
      title: `Shortage claim · ${outstanding} units due`,
      subtitle: `₹${valueRs} goods value`,
      status,
      ownerLabel: needsYou ? 'Your review needed' : isShop ? 'Supplier' : 'Shopkeeper',
      href: isShop
        ? `/merchant?org=${encodeURIComponent(shopId)}&tab=2&focus=${encodeURIComponent(String(c.id))}`
        : `/supplier?org=${encodeURIComponent(supId!)}&focus=${encodeURIComponent(String(c.id))}`,
      timestamp: String(c.updated_at || c.created_at),
      urgent: needsYou,
    })
  }

  for (const o of orders) {
    const done = ['Completed', 'Declined', 'Cancelled'].includes(o.status)
    const needsYou = o.status === 'NeedsConfirmation' || o.status === 'Ready'
    items.push({
      id: `order-${o.id}`,
      entityId: o.id,
      entityType: 'order',
      workspaceId: null,
      actingMode: 'personal',
      bucket: done ? 'completed' : needsYou ? 'needs_you' : 'waiting',
      priorityRank: done ? 4 : o.status === 'NeedsConfirmation' ? 1 : o.status === 'Ready' ? 2 : 3,
      reason:
        o.status === 'NeedsConfirmation'
          ? 'Shop updated order terms. Review before confirming.'
          : o.status === 'Ready'
            ? 'Your order is ready for pickup or delivery.'
            : done
              ? `Order ${o.status.toLowerCase()}.`
              : `Waiting on ${o.shop_name}.`,
      primaryActionLabel:
        o.status === 'NeedsConfirmation' ? 'Review changes' : o.status === 'Ready' ? 'View order' : 'Open order',
      version: o.version,
      kind: 'order',
      title: `Order #${o.order_number} · ${o.shop_name}`,
      subtitle: `${o.lines.length} item${o.lines.length === 1 ? '' : 's'} · ₹${(o.total_paise / 100).toFixed(0)}`,
      status: o.status,
      ownerLabel: done ? 'Closed' : o.status === 'Requested' || o.status === 'Accepted' ? o.shop_name : 'You',
      href: `/market?order=${encodeURIComponent(o.id)}`,
      timestamp: o.updated_at || o.created_at,
      urgent: needsYou,
    })
  }

  for (const e of enquiries) {
    const isBuyer = e.buyer_user_id === ctx.user.id
    const isRetailer = shopOrgIds.has(e.shop_org_id)
    const done = ['cancelled', 'declined', 'customer_confirmed'].includes(e.status)
    const offerExpired =
      e.status === 'offered' &&
      e.retail_offer_expires_at &&
      new Date(e.retail_offer_expires_at).getTime() <= nowMs
    const needsYou =
      !done &&
      ((isBuyer && e.status === 'offered' && !offerExpired) ||
        (isRetailer && ['open', 'ready_to_offer'].includes(e.status)) ||
        (isRetailer && Boolean(offerExpired)))
    const mode: ActingMode = isRetailer ? 'sell_retail' : 'personal'
    const wsId = isRetailer ? e.shop_org_id : null
    const priceRs = e.retail_offer_total_paise !== null ? Math.round(e.retail_offer_total_paise / 100) : null
    items.push({
      id: `enq-${e.id}`,
      entityId: e.id,
      entityType: 'availability_enquiry',
      workspaceId: wsId,
      actingMode: mode,
      bucket: done ? 'completed' : needsYou ? 'needs_you' : 'waiting',
      priorityRank: done ? 4 : offerExpired || e.status === 'offered' ? 1 : needsYou ? 2 : 3,
      deadlineIso: e.retail_offer_expires_at || `${e.requested_date}T18:00:00+05:30`,
      reason: offerExpired
        ? 'Pickup offer expired — send a fresh offer.'
        : e.status === 'offered' && isBuyer
          ? `${e.shop_name ?? 'Shop'} offered ${e.requested_qty} × ${e.pack_name}${priceRs !== null ? ` for ₹${priceRs}` : ''}.`
          : e.status === 'open' && isRetailer
            ? `Check stock for ${e.requested_qty} × ${e.pack_name}.`
            : e.status === 'restocking'
              ? 'Availability is pending restock delivery.'
              : undefined,
      primaryActionLabel:
        e.status === 'offered' && isBuyer
          ? 'Review offer'
          : offerExpired && isRetailer
            ? 'Refresh offer'
            : isRetailer && e.status === 'open'
              ? 'Review restock'
              : 'Open enquiry',
      version: e.version,
      kind: 'availability_enquiry',
      title: `${e.requested_qty} × ${e.pack_name}`,
      subtitle: `${e.shop_name ?? 'Shop'} · ${e.pickup_location}`,
      status: offerExpired ? 'expired' : e.status,
      ownerLabel:
        done
          ? 'Closed'
          : e.status === 'offered'
            ? isBuyer
              ? 'You'
              : offerExpired
                ? e.shop_name ?? 'Shop'
                : 'Awaiting buyer'
            : e.shop_name ?? 'Shop',
      href: `/procurement?focus=${encodeURIComponent(e.id)}${wsId ? `&org=${encodeURIComponent(wsId)}&mode=sell_retail` : '&mode=personal'}`,
      timestamp: e.updated_at || e.created_at,
      urgent: needsYou,
    })
  }

  for (const r of restocks) {
    const isRetailer = shopOrgIds.has(r.retailer_org_id)
    const isSupplier = supplierOrgIds.has(r.supplier_org_id)
    const hasExpiredSent = r.quotes.some((q) => new Date(q.expires_at).getTime() <= nowMs)
    const activeSentQuote = r.quotes.find((q) => new Date(q.expires_at).getTime() > nowMs)
    const done = ['received', 'declined', 'cancelled'].includes(r.status)
    const needsYou =
      !done &&
      ((isSupplier && (r.status === 'sent' || (r.status === 'quoted' && hasExpiredSent && !activeSentQuote))) ||
        (isRetailer && (r.status === 'quoted' || r.status === 'po_created' || r.status === 'partially_received')))
    const mode: ActingMode = isSupplier && !isRetailer ? 'sell_wholesale' : isRetailer ? 'procure' : 'sell_wholesale'
    const wsId = isSupplier && !isRetailer ? r.supplier_org_id : r.retailer_org_id
    items.push({
      id: `proc-${r.id}`,
      entityId: r.id,
      entityType: 'procurement_request',
      workspaceId: wsId,
      actingMode: mode,
      bucket: done ? 'completed' : needsYou ? 'needs_you' : 'waiting',
      priorityRank:
        done
          ? 4
          : r.status === 'partially_received' || (hasExpiredSent && !activeSentQuote)
            ? 1
            : needsYou
              ? 2
              : 3,
      deadlineIso: activeSentQuote?.expires_at ?? `${r.due_date}T18:00:00+05:30`,
      reason:
        r.status === 'partially_received'
          ? 'Short delivery recorded. Review outstanding claim.'
          : isSupplier && r.status === 'sent'
            ? `${r.retailer_name ?? 'Shop'} needs ${r.requested_qty} × ${r.pack_name} by ${r.due_date}.`
            : isSupplier && hasExpiredSent && !activeSentQuote
              ? 'Your previous quote expired. Send a revised quote.'
              : isRetailer && activeSentQuote
                ? `${r.supplier_name ?? 'Supplier'} quoted ₹${Math.round(activeSentQuote.delivered_total_paise / 100)} delivered.`
                : isRetailer && r.status === 'po_created'
                  ? 'Count physical delivery when goods arrive.'
                  : undefined,
      primaryActionLabel:
        isSupplier && (r.status === 'sent' || (hasExpiredSent && !activeSentQuote))
          ? 'Prepare quote'
          : isRetailer && r.status === 'quoted'
            ? 'Compare terms'
            : isRetailer && r.status === 'po_created'
              ? 'Confirm delivery'
              : r.status === 'partially_received'
                ? 'Review claim'
                : 'Open restock',
      version: r.version,
      kind: 'procurement_request',
      title: `Restock · ${r.requested_qty} × ${r.pack_name}`,
      subtitle: `${r.retailer_name ?? 'Shop'} → ${r.supplier_name ?? 'Supplier'}`,
      status: hasExpiredSent && !activeSentQuote && r.status === 'quoted' ? 'expired' : r.status,
      ownerLabel:
        done
          ? 'Closed'
          : r.status === 'sent'
            ? r.supplier_name ?? 'Supplier'
            : r.retailer_name ?? 'Shop',
      href: `/procurement?focus=${encodeURIComponent(r.id)}&org=${encodeURIComponent(wsId)}&mode=${mode}`,
      timestamp: r.updated_at || r.created_at,
      urgent: needsYou,
    })
  }

  for (const s of svcEnqs) {
    const isBuyer = s.buyer_user_id === ctx.user.id
    const isProvider = allOrgIds.has(s.provider_org_id)
    const done = ['accepted', 'declined', 'cancelled'].includes(s.status)
    const quoteExpired =
      s.status === 'quoted' && s.quote_expires_at && new Date(s.quote_expires_at).getTime() <= nowMs
    const needsYou =
      !done &&
      ((isBuyer && s.status === 'quoted' && !quoteExpired) ||
        (isProvider && (s.status === 'open' || Boolean(quoteExpired))))
    const wsId = isProvider ? s.provider_org_id : null
    const mode: ActingMode = isProvider ? 'service_provider' : 'personal'
    items.push({
      id: `svc-${s.id}`,
      entityId: s.id,
      entityType: 'service_enquiry',
      workspaceId: wsId,
      actingMode: mode,
      bucket: done ? 'completed' : needsYou ? 'needs_you' : 'waiting',
      priorityRank: done ? 4 : quoteExpired || s.status === 'quoted' ? 1 : needsYou ? 2 : 3,
      deadlineIso: s.quote_expires_at || `${s.requested_date}T18:00:00+05:30`,
      reason: quoteExpired
        ? 'Service quote expired. Offer a fresh time.'
        : isProvider && s.status === 'open'
          ? 'The customer needs a price and time slot.'
          : isBuyer && s.status === 'quoted'
            ? `${s.provider_name ?? 'Provider'} offered ${s.proposed_slot_label ?? 'a time'}${s.quoted_price_paise !== null ? ` for ₹${Math.round(s.quoted_price_paise / 100)}` : ''}.`
            : undefined,
      primaryActionLabel:
        isProvider && (s.status === 'open' || quoteExpired)
          ? 'Offer a time'
          : isBuyer && s.status === 'quoted'
            ? 'Review quote'
            : 'Open service',
      version: s.version,
      kind: 'service_enquiry',
      title: s.service_title,
      subtitle: `${s.provider_name ?? 'Provider'} · ${s.service_area}`,
      status: quoteExpired ? 'expired' : s.status,
      ownerLabel:
        done
          ? 'Closed'
          : s.status === 'quoted'
            ? isBuyer
              ? 'You'
              : 'Awaiting buyer'
            : s.provider_name ?? 'Provider',
      href: `/procurement?focus=${encodeURIComponent(s.id)}${wsId ? `&org=${encodeURIComponent(wsId)}&mode=service_provider` : '&mode=personal'}#services`,
      timestamp: s.updated_at || s.created_at,
      urgent: needsYou,
    })
  }

  return {
    items: items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()),
    incomplete,
  }
}

// The token used by PostgREST is checked independently by Auth. Never return a
// snapshot until the identities agree, including during a session refresh.
export async function getMarketPage<T = unknown>(
  view: 'home' | 'buyer' | 'explore' | 'activity' | 'bookings',
  args: Record<string, unknown> = {},
) {
  const db = await createServerSupabase()
  const unavailable = { state: 'unavailable', reason: 'Unable to load this page. Please try again.' } as const
  if (!db) return unavailable
  const start = performance.now()
  const elapsed = () => Math.round(performance.now() - start)
  const [identity, read] = await Promise.all([
    getVerifiedIdentity(db).then(auth => ({ auth, ms: elapsed() })),
    db.rpc('market_snapshot', { p_view: view, p_args: args }).then(result => ({ result, ms: elapsed() })),
  ])
  if (process.env.SAMATVA_PERF === '1' || elapsed() > 500)
    console.info('market read', { view, identityMs: identity.ms, databaseMs: read.ms })
  const { auth } = identity
  if (auth.state !== 'authenticated') return auth
  const { data, error } = read.result
  if (error || data?.actor !== auth.ctx.user.id || !Array.isArray(data.workspaces) || !data.page)
    return unavailable
  return { ...makeContext(db, auth.ctx.user, data.profile, data.workspaces), page: data.page as T }
}

export function getBuyerPage(after: number[] | null = null) {
  return getMarketPage<{
    items: CatalogVariantDTO[]
    offers: PublicOfferDTO[]
    orders: BuyerOrderDTO[]
    next: number[] | null
  }>('buyer', { after })
}

export async function getBuyerOrders(supabase: SupabaseClient, buyerUserId: string, ids?: string[]): Promise<BuyerOrderDTO[]> {
  if (ids && !ids.length) return []
  const query = supabase
    .from('orders')
    .select(
      'id, order_number, shop_org_id, fulfilment_mode, delivery_window_label, status, subtotal_paise, fee_paise, total_paise, buyer_note, status_note, version, created_at, updated_at, order_lines(sku, pack_name_snapshot, unit_label_snapshot, unit_price_paise, quantity, line_total_paise)',
    )
    .eq('buyer_user_id', buyerUserId)
    .order('created_at', { ascending: false })
    .limit(50)
  if (ids) query.in('id', ids)
  const { data: ordersData, error } = await query
  if (error) throw new Error(error.message)

  const shopIds = Array.from(new Set((ordersData ?? []).map((o) => o.shop_org_id as string)))
  const poolOrderIds = (ordersData ?? [])
    .filter((o) => o.fulfilment_mode === 'pool')
    .map((o) => o.id as string)
  const shopNames = new Map<string, string>()
  const slotStates = new Map<string, { slot_date: string; slot_expired: boolean }>()

  const [namesRes, slotStatesRes] = await Promise.all([
    shopIds.length
      ? supabase.rpc('directory_names', { p_ids: shopIds })
      : Promise.resolve({ data: [] }),
    poolOrderIds.length
      ? supabase.rpc('get_buyer_order_slot_states', { p_order_ids: poolOrderIds })
      : Promise.resolve({ data: [] }),
  ])
  for (const row of namesRes.data ?? []) {
    shopNames.set(row.shop_org_id as string, row.shop_name as string)
  }
  for (const s of (slotStatesRes.data as Array<{ order_id: string; slot_date: string; slot_expired: boolean }> | null) ?? []) {
    slotStates.set(s.order_id, { slot_date: s.slot_date, slot_expired: Boolean(s.slot_expired) })
  }

  return (ordersData ?? []).map((o) => {
    const ss = slotStates.get(o.id as string)
    return {
    id: o.id as string,
    order_number: Number(o.order_number),
    shop_org_id: o.shop_org_id as string,
    shop_name: shopNames.get(o.shop_org_id as string) ?? 'Local shop',
    fulfilment_mode: o.fulfilment_mode as 'pickup' | 'pool',
    delivery_window_label: (o.delivery_window_label as string | null) ?? null,
    slot_date: ss?.slot_date ?? null,
    slot_expired: ss?.slot_expired ?? false,
    status: o.status as BuyerOrderDTO['status'],
    subtotal_paise: Number(o.subtotal_paise),
    fee_paise: Number(o.fee_paise),
    total_paise: Number(o.total_paise),
    buyer_note: (o.buyer_note as string) ?? '',
    status_note: (o.status_note as string) ?? '',
    version: Number(o.version),
    created_at: o.created_at as string,
    updated_at: o.updated_at as string,
    lines: ((o.order_lines as Array<Record<string, unknown>> | null) ?? [])
      .map((l) => ({
        sku: Number(l.sku),
        pack_name: String(l.pack_name_snapshot),
        unit_label: String(l.unit_label_snapshot),
        unit_price_paise: Number(l.unit_price_paise),
        quantity: Number(l.quantity),
        line_total_paise: Number(l.line_total_paise),
      }))
      .sort((a, b) => a.sku - b.sku),
    }
  })
}

async function hydrateClaimsAndInvoices(
  supabase: SupabaseClient,
  scope: { kind: 'shop'; id: string } | { kind: 'supplier'; id: string },
): Promise<{ invoices: SupplierInvoiceSummaryDTO[]; claims: SupplierClaimDTO[] }> {
  const poCol = scope.kind === 'shop' ? 'shop_org_id' : 'supplier_org_id'
  const invQuery = supabase
    .from('supplier_invoices')
    .select(
      'id, shop_org_id, supplier_org_id, supplier_name, po_id, invoice_number, total_paise, newly_billed_paise, status, shared_with_supplier, changes_approved, created_at, supplier_invoice_lines(sku, billed_qty, unit_rate_paise, ordered_qty_snapshot, flags, substitution_approved)',
    )
    .eq(poCol, scope.id)
    .order('created_at', { ascending: false })
    .limit(50)

  const claimQuery = supabase
    .from('supplier_claims')
    .select(
      'id, shop_org_id, supplier_org_id, po_id, invoice_id, sku, claim_type, ordered_qty, billed_qty, received_qty, outstanding_qty, unit_rate_paise, value_due_paise, status, shared_with_supplier, shared_at, supplier_promised_qty, supplier_promised_date, supplier_note, proposed_correction_qty, proposed_correction_note, version, created_at, updated_at',
    )
    .eq(poCol, scope.id)
    .order('created_at', { ascending: false })
    .limit(100)

  const [invRes, claimRes, poRes] = await Promise.all([
    invQuery,
    claimQuery,
    supabase.from('purchase_orders').select('id, po_number').eq(poCol, scope.id).limit(100),
  ])

  if (invRes.error) throw new Error(invRes.error.message)
  if (claimRes.error) throw new Error(claimRes.error.message)
  if (poRes.error) throw new Error(poRes.error.message)

  const poMap = new Map<string, string>()
  for (const po of poRes.data ?? []) poMap.set(po.id as string, po.po_number as string)

  const invRows = invRes.data ?? []
  const invMap = new Map<string, Record<string, unknown>>()
  for (const inv of invRows) invMap.set(inv.id as string, inv as Record<string, unknown>)

  const shopIds = Array.from(
    new Set(
      [...invRows.map((x) => x.shop_org_id as string), ...(claimRes.data ?? []).map((x) => x.shop_org_id as string)],
    ),
  )
  const shopNameMap = new Map<string, string>()
  if (scope.kind === 'supplier' && shopIds.length) {
    const { data: shopOrgs } = await supabase
      .from('organizations')
      .select('id, name')
      .in('id', shopIds)
    for (const s of shopOrgs ?? []) shopNameMap.set(s.id as string, s.name as string)
  }

  const claimRows = claimRes.data ?? []
  const claimIds = claimRows.map((c) => c.id as string)
  const allocMap = new Map<string, SupplierClaimDTO['allocations']>()
  const auditMap = new Map<string, SupplierClaimDTO['audit']>()

  if (claimIds.length) {
    const [allocRes, auditRes] = await Promise.all([
      supabase
        .from('claim_allocations')
        .select('id, claim_id, allocated_qty, allocation_type, new_invoice_id, created_at')
        .in('claim_id', claimIds)
        .order('created_at', { ascending: true }),
      supabase
        .from('claim_audit_events')
        .select('id, claim_id, event_type, actor_role, payload, created_at')
        .in('claim_id', claimIds)
        .order('created_at', { ascending: true }),
    ])
    for (const a of allocRes.data ?? []) {
      const cid = a.claim_id as string
      const list = allocMap.get(cid) ?? []
      list.push({
        id: a.id as string,
        allocated_qty: Number(a.allocated_qty),
        allocation_type: String(a.allocation_type),
        new_invoice_id: (a.new_invoice_id as string | null) ?? null,
        created_at: a.created_at as string,
      })
      allocMap.set(cid, list)
    }
    for (const ev of auditRes.data ?? []) {
      const cid = ev.claim_id as string
      const list = auditMap.get(cid) ?? []
      list.push({
        id: ev.id as string,
        event_type: String(ev.event_type),
        actor_role: String(ev.actor_role),
        payload: (ev.payload as Record<string, unknown>) ?? {},
        created_at: ev.created_at as string,
      })
      auditMap.set(cid, list)
    }
  }

  const invoices: SupplierInvoiceSummaryDTO[] = invRows.map((inv) => ({
    id: inv.id as string,
    shop_org_id: inv.shop_org_id as string,
    shop_name: shopNameMap.get(inv.shop_org_id as string),
    supplier_org_id: (inv.supplier_org_id as string | null) ?? null,
    supplier_name: String(inv.supplier_name),
    po_number: poMap.get(inv.po_id as string) ?? '—',
    invoice_number: String(inv.invoice_number),
    total_paise: Number(inv.total_paise),
    newly_billed_paise: Number(inv.newly_billed_paise),
    status: String(inv.status),
    shared_with_supplier: Boolean(inv.shared_with_supplier),
    changes_approved: Boolean(inv.changes_approved),
    created_at: inv.created_at as string,
    lines: ((inv.supplier_invoice_lines as Array<Record<string, unknown>> | null) ?? [])
      .map((l) => ({
        sku: Number(l.sku),
        billed_qty: Number(l.billed_qty),
        unit_rate_paise: Number(l.unit_rate_paise),
        ordered_qty_snapshot: Number(l.ordered_qty_snapshot),
        flags: Array.isArray(l.flags) ? (l.flags as string[]) : [],
        substitution_approved: Boolean(l.substitution_approved),
      }))
      .sort((a, b) => a.sku - b.sku),
  }))

  const claims: SupplierClaimDTO[] = claimRows.map((c) => {
    const inv = invMap.get(c.invoice_id as string)
    return {
      id: c.id as string,
      shop_org_id: c.shop_org_id as string,
      shop_name: shopNameMap.get(c.shop_org_id as string),
      supplier_org_id: (c.supplier_org_id as string | null) ?? null,
      supplier_name: String(inv?.supplier_name ?? 'Supplier'),
      po_id: c.po_id as string,
      po_number: poMap.get(c.po_id as string) ?? '—',
      invoice_id: c.invoice_id as string,
      invoice_number: String(inv?.invoice_number ?? '—'),
      invoice_status: String(inv?.status ?? 'short'),
      newly_billed_paise: Number(inv?.newly_billed_paise ?? 0),
      sku: Number(c.sku),
      claim_type: String(c.claim_type),
      ordered_qty: Number(c.ordered_qty),
      billed_qty: Number(c.billed_qty),
      received_qty: c.received_qty === null ? null : Number(c.received_qty),
      outstanding_qty: Number(c.outstanding_qty),
      unit_rate_paise: Number(c.unit_rate_paise),
      value_due_paise: Number(c.value_due_paise),
      status: c.status as SupplierClaimDTO['status'],
      shared_with_supplier: Boolean(c.shared_with_supplier),
      shared_at: (c.shared_at as string | null) ?? null,
      supplier_promised_qty: c.supplier_promised_qty === null ? null : Number(c.supplier_promised_qty),
      supplier_promised_date: (c.supplier_promised_date as string | null) ?? null,
      supplier_note: String(c.supplier_note ?? ''),
      proposed_correction_qty:
        c.proposed_correction_qty === null ? null : Number(c.proposed_correction_qty),
      proposed_correction_note: String(c.proposed_correction_note ?? ''),
      version: Number(c.version),
      created_at: c.created_at as string,
      updated_at: c.updated_at as string,
      allocations: allocMap.get(c.id as string) ?? [],
      audit: auditMap.get(c.id as string) ?? [],
    }
  })

  return { invoices, claims }
}

export async function getShopWorkspaceData(
  supabase: SupabaseClient,
  workspace: WorkspaceDTO,
): Promise<ShopWorkspacePayload> {
  const shopOrgId = workspace.organization_id
  const [
    variants,
    ordersRes,
    offersRes,
    stockRes,
    slotsRes,
    movementsRes,
    suppliersRes,
    linksRes,
    docsRes,
    draftsRes,
    heldRes,
    procurement,
    membersRes,
  ] = await Promise.all([
    getCatalogVariants(supabase),
    supabase.rpc('get_shop_orders_summary', { p_shop_org_id: shopOrgId }),
    supabase
      .from('shop_offers')
      .select('sku, retail_price_paise, active')
      .eq('shop_org_id', shopOrgId),
    supabase
      .from('stock_balances')
      .select('sku, on_hand, reserved, held, version, last_confirmed_at')
      .eq('shop_org_id', shopOrgId),
    supabase
      .from('delivery_slots')
      .select(
        'id, slot_key, slot_date, window_label, capacity, reserved_count, seed_peer_count, route_cost_paise, free_group_threshold, is_open, version',
      )
      .eq('shop_org_id', shopOrgId)
      .order('slot_date', { ascending: false })
      .order('slot_key', { ascending: true }),
    supabase
      .from('inventory_movements')
      .select(
        'id, sku, movement_type, on_hand_delta, reserved_delta, held_delta, on_hand_after, reserved_after, held_after, available_after, reference_type, note, created_at',
      )
      .eq('shop_org_id', shopOrgId)
      .order('created_at', { ascending: false })
      .limit(60),
    supabase.rpc('get_linked_suppliers', { p_shop_org_id: shopOrgId }),
    supabase.rpc('get_org_links', { p_org_id: shopOrgId }),
    supabase
      .from('supplier_documents')
      .select('id, supplier_org_id, doc_kind, language, source_origin, origin_label, original_filename, storage_path, review_status, extracted_draft, created_at')
      .eq('shop_org_id', shopOrgId)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('receipt_drafts')
      .select('id, supplier_org_id, supplier_name, po_number, invoice_number, order_total_paise, invoice_total_paise, order_lines, invoice_lines, counts, document_ids, order_document_id, invoice_document_id, order_page_origin, invoice_page_origin, order_page_status, invoice_page_status, revision, status, updated_at')
      .eq('shop_org_id', shopOrgId)
      .eq('status', 'draft')
      .order('updated_at', { ascending: false })
      .limit(20),
    supabase
      .from('held_stock_items')
      .select('id, invoice_id, sku, quantity_held, status, resolution_note, version, created_at')
      .eq('shop_org_id', shopOrgId)
      .order('created_at', { ascending: false })
      .limit(50),
    hydrateClaimsAndInvoices(supabase, { kind: 'shop', id: shopOrgId }),
    ['owner', 'manager'].includes(workspace.role)
      ? supabase
          .from('memberships')
          .select('user_id, role, status, created_at')
          .eq('organization_id', shopOrgId)
          .order('created_at', { ascending: true })
      : Promise.resolve({ data: [], error: null }),
  ])

  if (ordersRes.error) throw new Error(ordersRes.error.message)
  if (offersRes.error) throw new Error(offersRes.error.message)
  if (stockRes.error) throw new Error(stockRes.error.message)
  if (slotsRes.error) throw new Error(slotsRes.error.message)
  if (movementsRes.error) throw new Error(movementsRes.error.message)

  const offerMap = new Map<number, { retail_price_paise: number; active: boolean }>()
  for (const o of offersRes.data ?? []) {
    offerMap.set(Number(o.sku), {
      retail_price_paise: Number(o.retail_price_paise),
      active: Boolean(o.active),
    })
  }
  const stockMap = new Map<number, Record<string, unknown>>()
  for (const s of stockRes.data ?? []) stockMap.set(Number(s.sku), s as Record<string, unknown>)

  const stock: StockRowDTO[] = variants.map((v) => {
    const offer = offerMap.get(v.sku)
    const bal = stockMap.get(v.sku)
    const onHand = Number(bal?.on_hand ?? 0)
    const reserved = Number(bal?.reserved ?? 0)
    const held = Number(bal?.held ?? 0)
    return {
      sku: v.sku,
      name_en: v.name_en,
      unit_label: v.unit_label,
      retail_price_paise: offer?.retail_price_paise ?? 0,
      offer_active: offer?.active ?? false,
      on_hand: onHand,
      reserved,
      held,
      available: onHand - reserved - held,
      version: Number(bal?.version ?? 1),
      last_confirmed_at: (bal?.last_confirmed_at as string | null) ?? null,
    }
  })

  const linkedSuppliers: LinkedCounterpartyDTO[] = (
    (suppliersRes.data as Array<Record<string, unknown>> | null) ?? []
  )
    .filter((r) => String(r.status) === 'active')
    .map((r) => ({
      id: String(r.supplier_org_id),
      name: String(r.name),
      location: String(r.city),
      status: String(r.status),
    }))

  const links = ((linksRes.data as OrgLinkDTO[] | null) ?? []) as OrgLinkDTO[]
  const invNumMap = new Map(procurement.invoices.map((i) => [i.id, i.invoice_number]))
  const heldStock: HeldStockItemDTO[] = ((heldRes.data as Array<Record<string, unknown>> | null) ?? []).map((h) => ({
    id: String(h.id),
    invoice_id: String(h.invoice_id),
    invoice_number: invNumMap.get(String(h.invoice_id)) ?? '—',
    sku: Number(h.sku),
    quantity_held: Number(h.quantity_held),
    status: h.status as HeldStockItemDTO['status'],
    resolution_note: String(h.resolution_note ?? ''),
    version: Number(h.version),
    created_at: String(h.created_at),
  }))

  return {
    workspace,
    orders: ((ordersRes.data as ShopOrderDTO[] | null) ?? []).map((o) => ({
      ...o,
      order_number: Number(o.order_number),
      subtotal_paise: Number(o.subtotal_paise),
      fee_paise: Number(o.fee_paise),
      total_paise: Number(o.total_paise),
      version: Number(o.version),
    })),
    stock,
    slots: ((slotsRes.data as DeliverySlotDTO[] | null) ?? []).map((s) => ({
      ...s,
      slot_date: String(s.slot_date ?? new Date().toISOString().slice(0, 10)),
      capacity: Number(s.capacity),
      reserved_count: Number(s.reserved_count),
      seed_peer_count: Number(s.seed_peer_count),
      route_cost_paise: Number(s.route_cost_paise),
      free_group_threshold: Number(s.free_group_threshold),
      version: Number(s.version),
    })),
    movements: (movementsRes.data ?? []) as InventoryMovementDTO[],
    linkedSuppliers,
    links,
    invoices: procurement.invoices,
    claims: procurement.claims,
    documents: (docsRes.data ?? []) as DocumentDraftDTO[],
    receiptDrafts: ((draftsRes.data ?? []) as ReceiptDraftDTO[]),
    heldStock,
    variants,
    members: ((membersRes.data as Array<Record<string, unknown>> | null) ?? []).map((m) => ({
      user_id: String(m.user_id),
      role: m.role as MembershipRole,
      status: String(m.status),
      created_at: String(m.created_at),
    })),
  }
}

export async function getSupplierWorkspaceData(
  supabase: SupabaseClient,
  workspace: WorkspaceDTO,
): Promise<SupplierWorkspacePayload> {
  const supplierOrgId = workspace.organization_id
  const [variants, shopsRes, linksRes, procurement] = await Promise.all([
    getCatalogVariants(supabase),
    supabase.rpc('get_linked_shops', { p_supplier_org_id: supplierOrgId }),
    supabase.rpc('get_org_links', { p_org_id: supplierOrgId }),
    hydrateClaimsAndInvoices(supabase, { kind: 'supplier', id: supplierOrgId }),
  ])
  if (shopsRes.error) throw new Error(shopsRes.error.message)

  const linkedShops: LinkedCounterpartyDTO[] = (
    (shopsRes.data as Array<Record<string, unknown>> | null) ?? []
  )
    .filter((r) => String(r.status) === 'active')
    .map((r) => ({
      id: String(r.shop_org_id),
      name: String(r.name),
      location: String(r.locality),
      status: String(r.status),
    }))

  return {
    workspace,
    linkedShops,
    links: (linksRes.data as OrgLinkDTO[] | null) ?? [],
    invoices: procurement.invoices,
    claims: procurement.claims,
    variants,
  }
}
