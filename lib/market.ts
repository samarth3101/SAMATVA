import type { Delivery } from './delivery.ts'
export const products = [
  ['Paneer', '200 g', 'पनीर', 'पनीर'],
  ['Tomatoes', '500 g', 'टोमॅटो', 'टमाटर'],
  ['Onions', '500 g', 'कांदे', 'प्याज़'],
  ['Coriander', '1 bunch', 'कोथिंबीर', 'धनिया'],
  ['Potatoes', '1 kg', 'बटाटे', 'आलू'],
  ['Green peas', '250 g', 'मटार', 'मटर'],
  ['Garam masala', '50 g', 'गरम मसाला', 'गरम मसाला'],
  ['Sunflower oil', '1 L', 'तेल', 'तेल'],
  ['Tea · small', '125 g', 'चहा १२५ ग्रॅम', 'चाय १२५ ग्राम'],
  ['Tea · regular', '250 g', 'चहा २५० ग्रॅम', 'चाय २५० ग्राम'],
] as const
export const shops = [
  {
    name: 'Asha Kirana',
    km: 0.4,
    prices: [86, 24, 22, 12, 44, 32, 50, 150, 55, 105],
    capacity: 5,
    window: '2–4 pm',
    peers: 2,
  },
  {
    name: 'Ravi Stores',
    km: 0.7,
    prices: [90, 22, 20, 10, 38, 30, 54, 155, 58, 110],
    capacity: 4,
    window: '3–5 pm',
    peers: 0,
  },
  {
    name: 'Peth Fresh',
    km: 1.1,
    prices: [82, 20, 19, 9, 36, 28, 49, 145, 53, 103],
    capacity: 3,
    window: '1–3 pm',
    peers: 1,
  },
]
export type Basket = Record<number, number>
export type Mode = 'pickup' | 'pool'
export type Lang = 'en-IN' | 'hi-IN' | 'mr-IN'
export type Entry = { sku: number; qty: number }
export type Draft = { language: Lang; question: string; items: Entry[] }
export type Order = {
  id: number
  basket: Basket
  shop: number
  mode: Mode
  fee: number
  total: number
  state: 'Requested' | 'Accepted' | 'Ready' | 'Completed' | 'Declined'
}
export type Market = {
  stock: number[][]
  orders: Order[]
  deliveries: Delivery[]
  received: number
  promised: boolean
  substitution: boolean
}
export function initial(): Market {
  return {
    stock: [
      [8, 12, 18, 6, 16, 9, 5, 0, 0, 4],
      [5, 12, 10, 4, 22, 6, 9, 8, 6, 3],
      [0, 18, 14, 5, 7, 8, 5, 10, 2, 0],
    ],
    orders: [],
    deliveries: [],
    received: 0,
    promised: false,
    substitution: false,
  }
}
export function lines(b: Basket): Entry[] {
  return Object.entries(b).map(([id, qty]) => ({ sku: +id, qty }))
}
export function validateDraft(d: Draft): Draft {
  if (
    !d ||
    !['en-IN', 'hi-IN', 'mr-IN'].includes(d.language) ||
    typeof d.question !== 'string' ||
    d.question.length > 350 ||
    !Array.isArray(d.items) ||
    d.items.length > products.length ||
    (!d.items.length && !d.question.trim())
  )
    throw Error('Bad draft')
  const seen = new Set<number>()
  for (const row of d.items) {
    if (
      !Number.isInteger(row.sku) ||
      !products[row.sku] ||
      seen.has(row.sku) ||
      !Number.isInteger(row.qty) ||
      row.qty < 1 ||
      row.qty > 20
    )
      throw Error('Check quantity or pack')
    seen.add(row.sku)
  }
  return d
}
export function quotes(m: Market, b: Basket, mode: Mode) {
  const entries = lines(b)
  if (!entries.length) return []
  validateDraft({ language: 'en-IN', items: entries, question: '' })
  return shops
    .map((s, i) => {
      const peers =
        s.peers +
        m.orders.filter(
          (o) => o.shop === i && o.mode === 'pool' && ['Accepted', 'Ready'].includes(o.state),
        ).length
      const missing = entries.filter((e) => e.qty > m.stock[i][e.sku])
      const subtotal = entries.reduce((n, e) => n + e.qty * s.prices[e.sku], 0)
      // Synthetic merchant offer. One run costs ₹30, waived for baskets in groups of three.
      const fee = mode === 'pickup' || peers >= 2 ? 0 : Math.ceil(30 / (peers + 1))
      const eligible = !missing.length && (mode === 'pickup' || peers < s.capacity)
      return { i, peers, subtotal, fee, total: subtotal + fee, missing, eligible }
    })
    .sort(
      (a, b) =>
        Number(b.eligible) - Number(a.eligible) ||
        a.total - b.total ||
        shops[a.i].km - shops[b.i].km,
    )
}
export function place(
  m: Market,
  b: Basket,
  mode: Mode,
  shop: number,
  expectedTotal: number,
): Market {
  const q = quotes(m, b, mode).find((q) => q.i === shop)
  if (!q?.eligible || q.total !== expectedTotal) throw Error('Refresh the quote first')
  return {
    ...m,
    orders: [
      {
        id: m.orders.length + 101,
        shop,
        mode,
        basket: { ...b },
        fee: q.fee,
        total: q.total,
        state: 'Requested',
      },
      ...m.orders,
    ],
  }
}
export function advance(m: Market, id: number, decline = false): Market {
  const o = m.orders.find((o) => o.id === id)
  if (!o || ['Completed', 'Declined'].includes(o.state) || (decline && o.state !== 'Requested'))
    throw Error('Order already processed')
  const stock = m.stock.map((x) => x.slice())
  let state: Order['state'] = 'Declined'
  if (!decline) {
    if (o.state === 'Requested') {
      const q = quotes(m, o.basket, o.mode).find((q) => q.i === o.shop)
      if (!q?.eligible) throw Error('Insufficient stock or slot capacity. Decline this request.')
      for (const e of lines(o.basket)) stock[o.shop][e.sku] -= e.qty
      state = 'Accepted'
    } else state = o.state === 'Accepted' ? 'Ready' : 'Completed'
  }
  return { ...m, stock, orders: m.orders.map((x) => (x.id === id ? { ...x, state } : x)) }
}
// Demo case scoped to Asha. Cumulative count, so replays cannot add stock twice.
export function receive(m: Market, total: number): Market {
  if (!Number.isInteger(total) || total <= m.received || total > 12)
    throw Error('Enter a higher confirmed count up to 12')
  const stock = m.stock.map((x) => x.slice())
  stock[0][7] += total - m.received
  return { ...m, stock, received: total, promised: total < 12 && m.promised }
}
