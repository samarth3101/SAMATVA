import type { SupabaseClient } from '@supabase/supabase-js'
import type { AvailabilityEnquiryDTO, ProcurementRequestDTO, SupplierQuoteDTO } from './types'

type PublicPack = { pack: { name_en: string } | null }
type Enquiry = PublicPack &
  Pick<
    AvailabilityEnquiryDTO,
    | 'id'
    | 'buyer_user_id'
    | 'shop_org_id'
    | 'sku'
    | 'requested_qty'
    | 'requested_date'
    | 'pickup_location'
    | 'status'
    | 'retail_offer_total_paise'
    | 'retail_offer_expires_at'
    | 'version'
    | 'created_at'
    | 'updated_at'
  >

type SentQuote = Pick<SupplierQuoteDTO, 'expires_at' | 'delivered_total_paise'>
type Restock = PublicPack & { quotes: SentQuote[] } & Pick<
    ProcurementRequestDTO,
    | 'id'
    | 'retailer_org_id'
    | 'supplier_org_id'
    | 'sku'
    | 'requested_qty'
    | 'due_date'
    | 'status'
    | 'version'
    | 'created_at'
    | 'updated_at'
  >

// Filter the embedded pack only. An unpublished pack must not hide an existing task.
export async function getActivityEnquiries(db: SupabaseClient, ids?: string[]) {
  if (ids && !ids.length) return []
  const query = db
    .from('availability_enquiries')
    .select(
      'id, buyer_user_id, shop_org_id, sku, requested_qty, requested_date, pickup_location, status, retail_offer_total_paise, retail_offer_expires_at, version, created_at, updated_at, pack:catalog_variants(name_en)',
    )
    .eq('pack.is_published', true)
    .eq('pack.visibility', 'public')
    .order('created_at', { ascending: false })
    .order('id')
    .limit(60)
  if (ids) query.in('id', ids)
  const { data, error } = await query.overrideTypes<Enquiry[], { merge: false }>()
  if (error) throw new Error(error.message)
  if (!data.length) return []

  // Buyers can see shop names through the public projection, not private organizations.
  const { data: shops } = await db.rpc('directory_names', {
    p_ids: [...new Set(data.map((r) => r.shop_org_id))],
  })
  const names = new Map(
    ((shops ?? []) as { shop_org_id: string; shop_name: string }[]).map((s) => [
      s.shop_org_id,
      String(s.shop_name),
    ]),
  )
  return data.map(({ pack, ...row }) => ({
    ...row,
    pack_name: pack?.name_en ?? `SKU ${row.sku}`,
    shop_name: names.get(row.shop_org_id) ?? 'Local business',
  }))
}

export async function getActivityRestocks(db: SupabaseClient, ids?: string[]) {
  if (ids && !ids.length) return []
  // Look up sent quotes per visible request. A busy supplier's unrelated quotes
  // must never push another request's quote out of a global results window.
  const query = db
    .from('procurement_requests')
    .select(
      'id, retailer_org_id, supplier_org_id, sku, requested_qty, due_date, status, version, created_at, updated_at, pack:catalog_variants(name_en), quotes:supplier_quotes(expires_at, delivered_total_paise)',
    )
    .eq('pack.is_published', true)
    .eq('pack.visibility', 'public')
    .eq('quotes.status', 'sent')
    .order('created_at', { ascending: false, referencedTable: 'quotes' })
    .order('created_at', { ascending: false })
    .order('id')
    .limit(60)
  if (ids) query.in('id', ids)
  const { data, error } = await query.overrideTypes<Restock[], { merge: false }>()
  if (error) throw new Error(error.message)
  if (!data.length) return []

  const orgIds = new Set(data.flatMap((r) => [r.retailer_org_id, r.supplier_org_id]))
  const { data: orgs } = await db
    .from('organizations')
    .select('id, name')
    .in('id', [...orgIds])
  const names = new Map((orgs ?? []).map((o) => [o.id, String(o.name)]))
  return data.map(({ pack, ...row }) => ({
    ...row,
    pack_name: pack?.name_en ?? `SKU ${row.sku}`,
    retailer_name: names.get(row.retailer_org_id) ?? 'Retailer',
    supplier_name: names.get(row.supplier_org_id) ?? 'Supplier',
  }))
}
