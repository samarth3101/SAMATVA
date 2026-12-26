import type { CatalogVariantDTO } from './types.ts'

type Variant = Pick<CatalogVariantDTO, 'sku' | 'name_en' | 'unit_label' | 'product_id' | 'item_kind'>
type Line = { sku: number; qty: string }

export function receiptCatalogue(variants: readonly Variant[]) {
  const goods = variants.filter(v => v.item_kind !== 'service')
  const bySku = new Map(goods.map(v => [v.sku, v]))
  const label = (sku: number) => {
    const v = bySku.get(sku)
    return v ? [v.name_en, v.unit_label].filter(Boolean).join(' · ') : `SKU ${sku} · unavailable`
  }
  return { goods, bySku, label }
}

// Use canonical units only for comparison. Never change inventory units or quantities.
function measure(unit: string) {
  const match = /^(\d+(?:\.\d+)?)\s*(kg|g|ml|l)$/i.exec(unit.trim())
  if (!match || !Number(match[1])) return null
  const u = match[2].toLowerCase()
  return { dimension: u.endsWith('g') ? 'mass' : 'volume', size: Number(match[1]) * (u === 'kg' || u === 'l' ? 1000 : 1) }
}

export function compareReceipt(order: Line[], bill: Line[], bySku: Map<number, Variant>) {
  function sum(rows: Line[]) {
    const totals = new Map<number, number>()
    for (const row of rows) {
      if (!bySku.has(row.sku) || !/^\d{1,4}$/.test(row.qty.trim()) || Number(row.qty) < 1) return null
      totals.set(row.sku, (totals.get(row.sku) ?? 0) + Number(row.qty))
    }
    return totals
  }
  const expected = sum(order)
  const invoiced = sum(bill)
  if (!expected || !invoiced || !order.length || !bill.length) return null
  const missing: Line[] = [], extra: Line[] = []
  for (const sku of new Set([...expected.keys(), ...invoiced.keys()])) {
    const delta = (expected.get(sku) ?? 0) - (invoiced.get(sku) ?? 0)
    if (delta) (delta > 0 ? missing : extra).push({ sku, qty: String(Math.abs(delta)) })
  }
  const a = missing.length === 1 && bySku.get(missing[0].sku)
  const b = extra.length === 1 && bySku.get(extra[0].sku)
  let comparable = false
  if (a && b && a.product_id && a.product_id === b.product_id) {
    const x = measure(a.unit_label), y = measure(b.unit_label)
    comparable = !!x && !!y && x.dimension === y.dimension && x.size !== y.size
  }
  return { missing, extra, comparable }
}
