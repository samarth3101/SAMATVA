// Evaluator-only v1. Never import this module into a customer browser bundle.
import { actor, rupees } from './world/model.ts'
import { listing, localCandidates, options } from './world/market.ts'
import type { RequestDraft } from './request-draft.ts'

type Estimate = NonNullable<NonNullable<RequestDraft['samChat']>['estimate']>
type Method = 'pickup' | 'delivery'
type Basket = Record<string, number>
type Stored = {
  id: string
  method: Method
  state: string
  until: string
  created: string
} & (
  | { catalog: 1; items: Basket }
  | {
      catalog: 2
      items: {
        seller: string
        fee: number
        expected: { total: number }
        rows: { qty: number; name: string; unit: string; amount: number }[]
      }
    }
)
type Ledger = { orders: Stored[]; until: string | null; revision: number }

function quote(seller: string) {
  const { kind, group } = actor(seller)
  const rates: Record<string, number> = {
    Binding: 40,
    Electrician: 450,
    Plumber: 400,
    'Luxury hotel': 5500,
    'Budget lodge': 850,
    'Tea stall': 20,
    'Tiffin service': 100,
  }
  return (rates[kind] ?? (group === 'Stays' ? 1800 : group === 'Food' ? 250 : 350)) * 100
}
export function bill(items: Basket, method: Method) {
  const lines = Object.entries(items)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, packs]) => {
      const l = listing(id)
      const amount = (l.service ? quote(l.seller) : l.price) * packs
      return {
        amount,
        text:
          packs * l.units +
          ' × ' +
          l.name +
          ' · ' +
          actor(l.seller).name +
          ' · ' +
          rupees(amount) +
          (l.service ? ' (sample quote)' : ''),
      }
    })
  const fee = method === 'delivery' ? 3900 : 0
  const total = lines.reduce((sum, l) => sum + l.amount, fee)
  return { lines: lines.map((l) => l.text), fee, total, amount: rupees(total) }
}
// Keep the same shortlist through availability and checkout. A rerank here could
// silently pick a fourth listing that was never included in the stock lookup.
export function candidates(plan: Estimate) {
  const delta = new Map<string, number>()
  return plan.lines.map((need) => options(need, plan.area, 0, delta, localCandidates(need)))
}
export function checkout(
  plan: Estimate,
  method: Method,
  taken: Basket = {},
  prefer: 'local' | 'lowest' = 'local',
) {
  const items: Basket = {}
  for (const rows of candidates(plan)) {
    const available = rows.filter((l) => l.service || l.stock - (taken[l.id] ?? 0) >= l.packs)
    if (prefer === 'lowest')
      available.sort(
        (a, b) => (a.total || quote(a.seller) * a.packs) - (b.total || quote(b.seller) * b.packs),
      )
    if (!available.length) return null
    const choice = available[0]
    if (choice.id in items) return null
    items[choice.id] = choice.packs
  }
  const receipt = bill(items, method)
  return { ...receipt, items, method, prefer, over: !!plan.budget && receipt.total > plan.budget }
}
export function describeLedger(data: Ledger) {
  const orders = data.orders.map(({ items, catalog, ...order }) => {
    if (catalog === 2) {
      return {
        ...order,
        fee: items.fee,
        total: items.expected.total,
        amount: rupees(items.expected.total),
        lines: items.rows.map(
          (r) => r.qty + ' × ' + r.name + ' ' + r.unit + ' · ' + items.seller + ' · ' + rupees(r.amount),
        ),
      }
    }
    if (catalog !== 1) throw Error('Unsupported sample catalogue')
    return { ...order, ...bill(items, order.method) }
  })
  const completed = orders.filter((o) => o.state === 'completed')
  const report = data.until
    ? {
        count: completed.length,
        spent: rupees(completed.reduce((sum, o) => sum + o.total, 0)),
        fees: rupees(completed.reduce((sum, o) => sum + o.fee, 0)),
        refunded: rupees(orders.reduce((sum, o) => sum + (o.state === 'refunded' ? o.total : 0), 0)),
      }
    : null
  return { ...data, orders, report }
}
export type SampleLedger = ReturnType<typeof describeLedger>
export type SamplePreview = NonNullable<ReturnType<typeof checkout>>
