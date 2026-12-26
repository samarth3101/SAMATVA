export type OrgKind = 'shop' | 'supplier'
export type MembershipRole = 'owner' | 'manager' | 'staff'
export type FulfilmentMode = 'pickup' | 'pool'
export type OrderStatus =
  | 'Requested'
  | 'NeedsConfirmation'
  | 'Accepted'
  | 'Ready'
  | 'Completed'
  | 'Declined'
  | 'Cancelled'
export type ClaimStatus =
  | 'draft'
  | 'shared'
  | 'acknowledged'
  | 'correction_proposed'
  | 'partially_resolved'
  | 'closed'

export type OrgCapability = 'buy' | 'sell_retail' | 'sell_wholesale' | 'service_provider' | 'procure'

export type WorkspaceDTO = {
  organization_id: string
  kind: OrgKind
  slug: string
  name: string
  locality: string
  role: MembershipRole
  capabilities?: OrgCapability[]
}

export type CatalogCategoryDTO = {
  id: string
  slug: string
  name_en: string
  name_mr: string
  name_hi: string
  item_kind: 'product' | 'service' | 'both'
  sort_order: number
}

export type CatalogVariantDTO = {
  sku: number
  code: string
  name_en: string
  unit_label: string
  name_mr: string
  name_hi: string
  sort_order: number
  product_id?: string | null
  category_slug?: string | null
  item_kind?: 'product' | 'service'
  pack_spec?: string
  attributes?: Record<string, unknown>
  aliases?: string[]
}

export type UnitConversionDTO = {
  id: string
  from_variant_sku: number
  to_variant_sku: number
  multiplier: number
  label: string
}

export type ServiceListingDTO = {
  id: string
  provider_org_id: string
  provider_name: string
  variant_sku: number
  title: string
  description: string
  scope_text: string
  service_area: string
  timing_label: string
  indicative_price_paise: number | null
  quote_required: boolean
  active: boolean
}

export type AvailabilityEnquiryDTO = {
  id: string
  enquiry_number: number
  buyer_user_id: string
  shop_org_id: string
  shop_name?: string
  sku: number
  pack_name: string
  unit_label: string
  requested_qty: number
  requested_date: string
  pickup_location: string
  fulfilment_mode: FulfilmentMode
  buyer_note: string
  status: string
  retail_offer_unit_paise: number | null
  retail_offer_total_paise: number | null
  retail_offer_window: string | null
  retail_offer_expires_at: string | null
  linked_order_id: string | null
  version: number
  created_at: string
  updated_at: string
}

export type ProcurementRequestDTO = {
  id: string
  request_number: number
  retailer_org_id: string
  retailer_name?: string
  supplier_org_id: string
  supplier_name?: string
  sku: number
  pack_name: string
  unit_label: string
  carton_size: number
  requested_qty: number
  due_date: string
  note: string
  status: string
  linked_po_id: string | null
  linked_invoice_id: string | null
  version: number
  created_at: string
  updated_at: string
  linked_enquiry_id?: string | null
}

export type SupplierQuoteDTO = {
  id: string
  procurement_request_id: string
  retailer_org_id: string
  supplier_org_id: string
  supplier_name?: string
  sku: number
  cartons: number
  units_per_carton: number
  total_units: number
  unit_price_paise: number
  delivery_fee_paise: number
  delivered_total_paise: number
  arrival_window: string
  expires_at: string
  note: string
  status: string
  version: number
  created_at: string
}

export type ServiceEnquiryDTO = {
  id: string
  enquiry_number: number
  buyer_user_id: string
  provider_org_id: string
  provider_name?: string
  service_listing_id: string
  service_title: string
  requested_date: string
  service_area: string
  scope_note: string
  quoted_price_paise: number | null
  proposed_slot_label: string | null
  quote_expires_at: string | null
  provider_note: string
  status: string
  version: number
  created_at: string
  updated_at: string
}

export type ActingMode = 'personal' | OrgCapability

export type ActivityBucket = 'needs_you' | 'waiting' | 'completed'

export type ActivityItemDTO = {
  id: string
  entityId?: string
  entityType?: string
  workspaceId?: string | null
  actingMode?: ActingMode
  bucket?: ActivityBucket
  priorityRank?: 1 | 2 | 3 | 4
  deadlineIso?: string | null
  reason?: string
  primaryActionLabel?: string
  version?: number
  kind:
    | 'order'
    | 'availability_enquiry'
    | 'procurement_request'
    | 'supplier_quote'
    | 'service_enquiry'
    | 'claim'
  title: string
  subtitle: string
  status: string
  ownerLabel: string
  href: string
  timestamp: string
  urgent?: boolean
}

export type PublicOfferDTO = {
  shop_org_id: string
  sku: number
  shop_name: string
  locality: string
  distance_meters: number
  delivery_window_label: string
  accepting_orders: boolean
  retail_price_paise: number
  active: boolean
  is_available: boolean
  availability_band: 'out_of_stock' | 'low_stock' | 'in_stock'
  last_confirmed_at: string | null
  version: number
}

export type QuoteDTO = {
  shop_org_id: string
  shop_name: string
  locality: string
  distance_meters: number
  window_label: string
  slot_id: string | null
  slot_date?: string | null
  peers: number
  slot_full: boolean
  subtotal_paise: number
  fee_paise: number
  total_paise: number
  missing_skus: number[]
  eligible: boolean
  lines: { sku: number; qty: number; unit_price_paise: number; line_total_paise: number }[]
}

export type OrderLineDTO = {
  sku: number
  pack_name: string
  unit_label: string
  unit_price_paise: number
  quantity: number
  line_total_paise: number
}

export type BuyerOrderDTO = {
  id: string
  order_number: number
  shop_org_id: string
  shop_name: string
  fulfilment_mode: FulfilmentMode
  delivery_window_label: string | null
  slot_date?: string | null
  slot_expired?: boolean
  status: OrderStatus
  subtotal_paise: number
  fee_paise: number
  total_paise: number
  buyer_note: string
  status_note: string
  version: number
  created_at: string
  updated_at: string
  lines: OrderLineDTO[]
}

export type ShopOrderDTO = {
  id: string
  order_number: number
  buyer_display_name: string
  fulfilment_mode: FulfilmentMode
  delivery_window_label: string | null
  status: OrderStatus
  subtotal_paise: number
  fee_paise: number
  total_paise: number
  buyer_note: string
  status_note: string
  version: number
  created_at: string
  updated_at: string
  lines: OrderLineDTO[]
}

export type StockRowDTO = {
  sku: number
  name_en: string
  unit_label: string
  retail_price_paise: number
  offer_active: boolean
  on_hand: number
  reserved: number
  held: number
  available: number
  version: number
  last_confirmed_at: string | null
}

export type DeliverySlotDTO = {
  id: string
  slot_key: string
  slot_date: string
  window_label: string
  capacity: number
  reserved_count: number
  seed_peer_count: number
  route_cost_paise: number
  free_group_threshold: number
  is_open: boolean
  version: number
}

export type InventoryMovementDTO = {
  id: string
  sku: number
  movement_type: string
  on_hand_delta: number
  reserved_delta: number
  held_delta: number
  on_hand_after: number
  reserved_after: number
  held_after: number
  available_after: number
  reference_type: string
  note: string
  created_at: string
}

export type LinkedCounterpartyDTO = {
  id: string
  name: string
  location: string
  status: string
}

export type SupplierClaimDTO = {
  id: string
  shop_org_id: string
  shop_name?: string
  supplier_org_id: string | null
  supplier_name: string
  po_id: string
  po_number: string
  invoice_id: string
  invoice_number: string
  invoice_status: string
  newly_billed_paise: number
  sku: number
  claim_type: string
  ordered_qty: number
  billed_qty: number
  received_qty: number | null
  outstanding_qty: number
  unit_rate_paise: number
  value_due_paise: number
  status: ClaimStatus
  shared_with_supplier: boolean
  shared_at: string | null
  supplier_promised_qty: number | null
  supplier_promised_date: string | null
  supplier_note: string
  proposed_correction_qty: number | null
  proposed_correction_note: string
  version: number
  created_at: string
  updated_at: string
  allocations: {
    id: string
    allocated_qty: number
    allocation_type: string
    new_invoice_id: string | null
    created_at: string
  }[]
  audit: {
    id: string
    event_type: string
    actor_role: string
    payload: Record<string, unknown>
    created_at: string
  }[]
}

export type SupplierInvoiceSummaryDTO = {
  id: string
  shop_org_id: string
  shop_name?: string
  supplier_org_id: string | null
  supplier_name: string
  po_number: string
  invoice_number: string
  total_paise: number
  newly_billed_paise: number
  status: string
  shared_with_supplier: boolean
  changes_approved: boolean
  created_at: string
  lines: {
    sku: number
    billed_qty: number
    unit_rate_paise: number
    ordered_qty_snapshot: number
    flags: string[]
    substitution_approved: boolean
  }[]
}

export type DocumentDraftDTO = {
  id: string
  supplier_org_id?: string | null
  doc_kind: 'purchase_order' | 'invoice'
  language: string
  source_origin: 'sample_fixture' | 'manual' | 'simulated_provider' | 'sarvam_extract' | string
  origin_label?: string
  original_filename?: string | null
  storage_path?: string | null
  review_status: string
  extracted_draft: Record<string, unknown>
  created_at: string
}

export type DraftOrigin = 'sample_fixture' | 'manual' | 'simulated_provider' | 'sarvam_extract'

export type ReceiptDraftDTO = {
  id: string
  supplier_org_id: string | null
  supplier_name: string
  po_number: string
  invoice_number: string
  order_total_paise: number | null
  invoice_total_paise: number | null
  order_lines: {
    sku: number | null
    qty: number | null
    ratePaise: number | null
    sourceLabel?: string
    sourceSize?: string
    unresolved?: boolean
  }[]
  invoice_lines: {
    sku: number | null
    qty: number | null
    ratePaise: number | null
    sourceLabel?: string
    sourceSize?: string
    unresolved?: boolean
  }[]
  counts: { rowIndex?: number; sku: number | null; physicalQty: number | null; substitutionApproved?: boolean }[]
  document_ids: string[]
  order_document_id?: string | null
  invoice_document_id?: string | null
  order_page_origin?: DraftOrigin
  invoice_page_origin?: DraftOrigin
  order_page_status?: string
  invoice_page_status?: string
  revision: number
  status: 'draft' | 'finalized' | 'discarded'
  updated_at: string
}

export type HeldStockItemDTO = {
  id: string
  invoice_id: string
  invoice_number: string
  sku: number
  quantity_held: number
  status: 'held' | 'released' | 'returned'
  resolution_note: string
  version: number
  created_at: string
}

export type OrgLinkDTO = {
  link_id: string
  shop_org_id: string
  shop_name: string
  shop_locality: string
  supplier_org_id: string
  supplier_name: string
  supplier_city: string
  status: 'pending' | 'active' | 'paused' | 'closed'
  requested_by_kind: OrgKind | null
}

export type ShopWorkspacePayload = {
  workspace: WorkspaceDTO
  orders: ShopOrderDTO[]
  stock: StockRowDTO[]
  slots: DeliverySlotDTO[]
  movements: InventoryMovementDTO[]
  linkedSuppliers: LinkedCounterpartyDTO[]
  links: OrgLinkDTO[]
  invoices: SupplierInvoiceSummaryDTO[]
  claims: SupplierClaimDTO[]
  documents: DocumentDraftDTO[]
  receiptDrafts: ReceiptDraftDTO[]
  heldStock: HeldStockItemDTO[]
  variants: CatalogVariantDTO[]
  members: { user_id: string; role: MembershipRole; status: string; created_at: string }[]
}

export type SupplierWorkspacePayload = {
  workspace: WorkspaceDTO
  linkedShops: LinkedCounterpartyDTO[]
  links: OrgLinkDTO[]
  invoices: SupplierInvoiceSummaryDTO[]
  claims: SupplierClaimDTO[]
  variants: CatalogVariantDTO[]
}
