import 'server-only'

import type { SupabaseClient, User } from '@supabase/supabase-js'
import { createServerSupabase } from './supabase/server'
import type {
  BuyerOrderDTO,
  CatalogVariantDTO,
  DeliverySlotDTO,
  DocumentDraftDTO,
  HeldStockItemDTO,
  InventoryMovementDTO,
  LinkedCounterpartyDTO,
  MembershipRole,
  OrgLinkDTO,
  PublicOfferDTO,
  ReceiptDraftDTO,
  ShopOrderDTO,
  ShopWorkspacePayload,
  StockRowDTO,
  SupplierClaimDTO,
  SupplierInvoiceSummaryDTO,
  SupplierWorkspacePayload,
  WorkspaceDTO,
} from './types'

export type AuthContext = {
  supabase: SupabaseClient
  user: User
  profile: { display_name: string; preferred_language: string }
  workspaces: WorkspaceDTO[]
  shopWorkspaces: WorkspaceDTO[]
  supplierWorkspaces: WorkspaceDTO[]
}

export async function getAuthContext(): Promise<
  | { state: 'unavailable'; reason: string }
  | { state: 'unauthenticated' }
  | { state: 'authenticated'; ctx: AuthContext }
> {
  const supabase = await createServerSupabase()
  if (!supabase) {
    return {
      state: 'unavailable',
      reason:
        'Connected Supabase services are not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.',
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
          reason: 'Cannot reach the authentication service. Start local Supabase and try again.',
        }
      }
      return { state: 'unauthenticated' }
    }
    user = data.user
  } catch {
    return {
      state: 'unavailable',
      reason: 'Cannot reach the authentication service. Start local Supabase and try again.',
    }
  }

  if (!user) return { state: 'unauthenticated' }

  const [{ data: profileRow }, { data: workspaceRows, error: wsError }] = await Promise.all([
    supabase
      .from('profiles')
      .select('display_name, preferred_language')
      .eq('id', user.id)
      .maybeSingle(),
    supabase.rpc('get_my_workspaces'),
  ])

  if (wsError) {
    return {
      state: 'unavailable',
      reason: 'Database query failed: ' + wsError.message,
    }
  }

  const workspaces = ((workspaceRows as WorkspaceDTO[] | null) ?? []).map((w) => ({
    organization_id: w.organization_id,
    kind: w.kind,
    slug: w.slug,
    name: w.name,
    locality: w.locality,
    role: w.role,
  }))

  return {
    state: 'authenticated',
    ctx: {
      supabase,
      user,
      profile: {
        display_name:
          profileRow?.display_name ?? user.email?.split('@')[0] ?? 'Neighbour',
        preferred_language: profileRow?.preferred_language ?? 'en-IN',
      },
      workspaces,
      shopWorkspaces: workspaces.filter((w) => w.kind === 'shop'),
      supplierWorkspaces: workspaces.filter((w) => w.kind === 'supplier'),
    },
  }
}

export async function getCatalogVariants(supabase: SupabaseClient): Promise<CatalogVariantDTO[]> {
  const { data, error } = await supabase
    .from('catalog_variants')
    .select('sku, code, name_en, unit_label, name_mr, name_hi, sort_order')
    .order('sort_order', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []) as CatalogVariantDTO[]
}

export async function getBuyerCatalog(supabase: SupabaseClient): Promise<{
  variants: CatalogVariantDTO[]
  offers: PublicOfferDTO[]
}> {
  const [variants, offersRes] = await Promise.all([
    getCatalogVariants(supabase),
    supabase
      .from('shop_availability_projection')
      .select(
        'shop_org_id, sku, shop_name, locality, distance_meters, delivery_window_label, accepting_orders, retail_price_paise, active, is_available, availability_band, last_confirmed_at, version',
      )
      .order('distance_meters', { ascending: true })
      .order('sku', { ascending: true }),
  ])
  if (offersRes.error) throw new Error(offersRes.error.message)
  return { variants, offers: (offersRes.data ?? []) as PublicOfferDTO[] }
}

export async function getBuyerOrders(supabase: SupabaseClient, buyerUserId: string): Promise<BuyerOrderDTO[]> {
  const { data: ordersData, error } = await supabase
    .from('orders')
    .select(
      'id, order_number, shop_org_id, fulfilment_mode, delivery_window_label, status, subtotal_paise, fee_paise, total_paise, buyer_note, status_note, version, created_at, updated_at, order_lines(sku, pack_name_snapshot, unit_label_snapshot, unit_price_paise, quantity, line_total_paise)',
    )
    .eq('buyer_user_id', buyerUserId)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw new Error(error.message)

  const shopIds = Array.from(new Set((ordersData ?? []).map((o) => o.shop_org_id as string)))
  const poolOrderIds = (ordersData ?? [])
    .filter((o) => o.fulfilment_mode === 'pool')
    .map((o) => o.id as string)
  const shopNames = new Map<string, string>()
  const slotStates = new Map<string, { slot_date: string; slot_expired: boolean }>()

  const [namesRes, slotStatesRes] = await Promise.all([
    shopIds.length
      ? supabase
          .from('shop_availability_projection')
          .select('shop_org_id, shop_name')
          .in('shop_org_id', shopIds)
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
      .select('id, doc_kind, language, source_origin, review_status, extracted_draft, created_at')
      .eq('shop_org_id', shopOrgId)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('receipt_drafts')
      .select('id, supplier_org_id, supplier_name, po_number, invoice_number, order_total_paise, invoice_total_paise, order_lines, invoice_lines, counts, document_ids, revision, status, updated_at')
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
