import { products, shops, type Market } from './market.ts'
import { check, type Line } from './receiving.ts'
import type { Paper } from './document.ts'

export const samples: Paper[] = [
  {
    reference: 'PO-025',
    total: 2400,
    rows: [
      { name: 'चहा', size: '250 g', quantity: 6, rate: 100 },
      { name: 'सूर्यफूल तेल', size: '1 L', quantity: 12, rate: 150 },
    ],
  },
  {
    reference: 'ST-118',
    total: 2400,
    rows: [
      { name: 'Tea', size: '125 g', quantity: 12, rate: 50 },
      { name: 'Sunflower oil', size: '1 L', quantity: 12, rate: 150 },
    ],
  },
]
export const pack = (sku: number) => products[sku].slice(0, 2).join(' · ')
const norm = (x: string) => x.trim().toLowerCase().replace(/\s/g, '')
export function match(name: string, size: string) {
  return products.findIndex(
    ([en, unit, mr, hi], i) =>
      norm(unit) === norm(size) &&
      [
        en,
        mr,
        hi,
        ...(i === 7 ? ['सूर्यफूल तेल', 'सूरजमुखी तेल'] : i >= 8 ? ['tea', 'चहा', 'चाय'] : []),
      ].some((x) => norm(x) === norm(name)),
  )
}
export type DraftPage = {
  reference: string
  total: string
  rows: { source: string; size?: string; sku: number; qty: string; rate: string; unresolved?: boolean }[]
}
export function editable(p: Paper): DraftPage {
  return {
    reference: p.reference,
    total: String(p.total ?? ''),
    rows: p.rows.map((r) => {
      const sku = match(r.name, r.size)
      return {
        source: [r.name, r.size].filter(Boolean).join(' '),
        size: r.size || '',
        sku,
        qty: String(r.quantity ?? ''),
        rate: String(r.rate ?? ''),
        unresolved: sku < 0 || r.quantity === null || r.rate === null,
      }
    }),
  }
}
export type Input = {
  shop: number
  supplier: string
  order: DraftPage
  bill: DraftPage
  counts: string[]
}
export type Delivery = {
  shop: number
  supplier: string
  reference: string
  orderReference: string
  order: Line[]
  bill: Line[]
  promised: boolean
  events: { sku: number; qty: number; at: number }[]
}
function amount(text: string) {
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(text))
    throw Error('Check rupee amounts, including the page totals.')
  return Math.round(Number(text) * 100)
}
function count(text: string, max = 9999) {
  if (!/^\d{1,4}$/.test(text) || Number(text) > max)
    throw Error('Count each pack from 0 up to the billed quantity.')
  return Number(text)
}
function convert(p: DraftPage) {
  if (!p.rows.length || p.rows.length > 12) throw Error('Enter the product lines on both pages.')
  if (!p.reference.trim()) throw Error('Enter both document references.')
  const rows = p.rows.map((r) => {
    if (!Number.isInteger(r.sku) || !products[r.sku])
      throw Error('Match every item to an exact catalogue pack.')
    if (!/^\d{1,4}$/.test(r.qty) || !Number(r.qty))
      throw Error('Enter a positive whole pack quantity.')
    return { sku: String(r.sku), packs: Number(r.qty), paise: amount(r.rate) }
  })
  if (rows.reduce((n, r) => n + r.packs * r.paise, 0) !== amount(p.total))
    throw Error(
      'Rows must match the page total. Check rates and quantities. Separate tax or discount lines are unsupported.',
    )
  return rows
}
export function review(input: Input, at = Date.now()) {
  const { shop, supplier, counts } = input
  if (!Number.isInteger(shop) || !shops[shop] || !supplier.trim())
    throw Error('Choose a shop and enter the supplier.')
  const order = convert(input.order),
    bill = convert(input.bill)
  const events = bill
    .map((b, i) => ({ sku: +b.sku, qty: count(counts[i], b.packs), at }))
    .filter((r) => r.qty)
  const report = check(
    order,
    bill,
    events.map((e, i) => ({ id: String(i), sku: String(e.sku), packs: e.qty })),
    true,
  )
  const delivery: Delivery = {
    shop,
    supplier: supplier.trim(),
    reference: input.bill.reference.trim(),
    orderReference: input.order.reference.trim(),
    order,
    bill,
    events,
    promised: false,
  }
  const changes = report.rows.filter((r) => r.flags.some((f) => f !== 'BILL_RECEIPT_QUANTITY'))
  return { report, delivery, changes }
}
export const outstanding = (d: Delivery) =>
  d.bill
    .map((b) => ({
      ...b,
      due: b.packs - d.events.filter((e) => e.sku === +b.sku).reduce((n, e) => n + e.qty, 0),
    }))
    .filter((r) => r.due > 0)
export const valueDue = (d: Delivery) => outstanding(d).reduce((n, r) => n + r.due * r.paise, 0)
function updateStock(m: Market, shop: number, events: Delivery['events']) {
  const stock = m.stock.map((s) => s.slice())
  for (const e of events) stock[shop][e.sku] += e.qty
  return stock
}
export function confirmDelivery(m: Market, input: Input, approveChanges: boolean) {
  const { delivery: d, changes } = review(input)
  if (changes.length && !approveChanges) throw Error('Review and approve the changes first.')
  if (
    m.deliveries.some(
      (x) =>
        x.shop === d.shop &&
        norm(x.supplier) === norm(d.supplier) &&
        norm(x.reference) === norm(d.reference),
    )
  )
    throw Error('Invoice already recorded. Check the ledger for outstanding packs.')
  return { ...m, stock: updateStock(m, d.shop, d.events), deliveries: [d, ...m.deliveries] }
}
export function recordArrival(
  m: Market,
  index: number,
  sku: number,
  previous: number,
  qty: string,
) {
  const d = m.deliveries[index]
  const due = d && outstanding(d).find((r) => +r.sku === sku)?.due
  if (!due || due !== previous || !count(qty, due))
    throw Error('Check the remaining quantity before recording an arrival.')
  const event = { sku, qty: Number(qty), at: Date.now() }
  const next = { ...d, events: [...d.events, event] }
  return {
    ...m,
    stock: updateStock(m, d.shop, [event]),
    deliveries: m.deliveries.map((x, i) => (i === index ? next : x)),
  }
}

// One vehicle can carry both replacements and newly billed packs.
// The merchant explicitly allocates the full old balance before the new purchase.
export type Restock = { order: string; invoice: string; qty: string; rate: string; arrived: string }
export function splitRestock(m: Market, d: Delivery, sku: number, form: Restock) {
  const i = m.deliveries.indexOf(d)
  const old = outstanding(d).find((x) => +x.sku === sku)
  if (i < 0 || !old) throw Error('Open the current supplier entry again.')
  if (norm(d.orderReference) === norm(form.order) || !form.order.trim() || !form.invoice.trim())
    throw Error('Enter new order and invoice numbers.')
  const ordered = count(form.qty),
    arrived = count(form.arrived, 19998)
  if (!ordered || arrived < old.due || arrived > old.due + ordered)
    throw Error('The load must include the full replacement and no more than the new order.')
  const rate = amount(form.rate)
  const line = { source: pack(sku), sku, qty: form.qty, rate: form.rate }
  const draft = { rows: [line], total: ((ordered * rate) / 100).toFixed(2) }
  const replacement = recordArrival(m, i, sku, old.due, String(old.due))
  const current = arrived - old.due
  const next = confirmDelivery(
    replacement,
    {
      shop: d.shop,
      supplier: d.supplier,
      counts: [String(current)],
      order: { ...draft, reference: form.order },
      bill: { ...draft, reference: form.invoice },
    },
    false,
  )
  return { next, current, charge: ordered * rate, old: old.due }
}
