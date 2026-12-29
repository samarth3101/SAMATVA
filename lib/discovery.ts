import type { SupabaseClient } from '@supabase/supabase-js'
import type { CatalogVariantDTO, PublicOfferDTO, UnitConversionDTO } from './types'

export type PackFilter = {
  query: string
  category: string
  locality: string
  sku: number | null
  after?: number[]
}
export type PackPage = {
  items: CatalogVariantDTO[]
  offers: PublicOfferDTO[]
  conversions: UnitConversionDTO[]
  next: number[] | null
}

export async function readPacks(
  db: SupabaseClient,
  filter: PackFilter,
  signal?: AbortSignal,
): Promise<PackPage> {
  const query = db.rpc('pack_page', {
    p_query: filter.query.trim().slice(0, 100),
    p_category: filter.category,
    p_locality: filter.locality,
    p_after: filter.after ?? null,
    p_sku: filter.sku,
  })
  if (signal) query.abortSignal(signal)
  const { data, error } = await query
  if (error || !data) throw new Error('Search unavailable')
  return data as PackPage
}
export async function packDetails(
  db: SupabaseClient,
  items: CatalogVariantDTO[],
  locality = '',
  signal?: AbortSignal,
) {
  const skus = items.map((i) => i.sku)
  if (!skus.length) return { offers: [], conversions: [] }
  const clause = 'in.(' + skus.join(',') + ')'
  const offers = db.rpc('pack_offers', { p_skus: skus, p_locality: locality })
  const conversions = db
    .from('unit_conversions')
    .select('id,from_variant_sku,to_variant_sku,multiplier,label')
    .or('from_variant_sku.' + clause + ',to_variant_sku.' + clause)
    .limit(240)
  if (signal) {
    offers.abortSignal(signal)
    conversions.abortSignal(signal)
  }
  const [o, c] = await Promise.all([offers, conversions])
  if (o.error || c.error) throw new Error('Product details unavailable')
  return { offers: (o.data ?? []) as PublicOfferDTO[], conversions: (c.data ?? []) as UnitConversionDTO[] }
}
