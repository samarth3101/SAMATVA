import { actor, offerAt, variants, services, products, place, offerCount, outgoing, rupees } from './model.ts'
import { dayStock } from './simulation.ts'
import { names, type Need, type Plan } from './intent.ts'

export type Candidates = { goods: number[]; jobs: number[] }
export function matchService(need: Need, index: number) {
  const seller = actor(services[index].seller)
  return need.item === 'Stays' ? seller.group === 'Stays' : seller.kind === need.item
}
const lookup = new Map<string, number[]>()
for (const [i, v] of variants.entries()) {
  const name = products[v.product].name
  const list = lookup.get(name) ?? []
  list.push(i, i + variants.length, i + 2 * variants.length)
  lookup.set(name, list)
}
// Same bounded public catalogue as the server, available on a disconnected tab.
export function localCandidates(need: Need): Candidates {
  if (names.has(need.item))
    return {
      goods: (lookup.get(need.item) ?? []).filter(
        (i) => !need.brand || products[variants[i % variants.length].product].brand === need.brand,
      ),
      jobs: [],
    }
  return { goods: [], jobs: services.flatMap((_, i) => (matchService(need, i) ? [i] : [])) }
}
export type Line = { id: string; packs: number; price: number }
export type Ticket = {
  id: number
  group: number
  budget: number
  quote?: number
  at: number
  lines: Line[]
  status: 'requested' | 'reserved' | 'collected' | 'cancelled' | 'quoted' | 'accepted'
  supplies: Record<string, number>
}
export type Book = Ticket[]
export function stockChange(book: Book) {
  const map = new Map<string, number>()
  for (const t of book)
    for (const l of t.lines) {
      if (!l.id.startsWith('O')) continue
      const taken = t.status === 'reserved' || t.status === 'collected' ? l.packs : 0
      map.set(l.id, (map.get(l.id) ?? 0) + (t.supplies[l.id] ?? 0) - taken)
    }
  return map
}
export function available(index: number, tick: number, delta: Map<string, number>) {
  return Math.max(0, dayStock(index, tick) + (delta.get('O' + (index + 1)) ?? 0))
}
export function listing(id: string) {
  const i = Number(id.slice(1)) - 1
  if (!Number.isInteger(i) || i < 0 || String(i + 1) !== id.slice(1)) throw Error('Invalid listing')
  if (id.startsWith('J') && services[i]) {
    const job = services[i]
    return {
      id,
      index: i,
      name: job.name,
      unit: 'request',
      seller: job.seller,
      price: 0,
      units: 1,
      source: '',
      description: 'Quote required',
      service: true,
    }
  }
  if (!id.startsWith('O') || i >= offerCount) throw Error('Unknown listing')
  const offer = offerAt(i),
    v = variants[i % variants.length],
    p = products[v.product]
  const supplier = outgoing
    .get(offer.seller)
    ?.find(
      (l) => l.provider.startsWith('W') && l.need.toLowerCase().includes(p.name.split(' ')[0].toLowerCase()),
    )
  return {
    id,
    index: i,
    name: p.name,
    unit: p.unit,
    seller: offer.seller,
    price: offer.paise,
    units: v.units,
    source: supplier?.provider ?? '',
    description: p.brand + ' · ' + v.pack,
    service: false,
  }
}
export function options(
  need: Need,
  area: string,
  tick: number,
  delta: Map<string, number>,
  candidates: Candidates,
) {
  const list = [...candidates.goods.map((i) => 'O' + (i + 1)), ...candidates.jobs.map((i) => 'J' + (i + 1))]
  const ranked = list
    .flatMap((id) => {
      const l = listing(id)
      if (need.qty % l.units !== 0) return []
      const packs = need.qty / l.units
      const region = place(actor(l.seller).market).area
      const stock = l.service ? 0 : available(l.index, tick, delta)
      const short = l.service ? 0 : Math.max(0, packs - stock)
      return [{ ...l, packs, region, stock, short, total: l.price * packs, local: !area || area === region }]
    })
    .sort(
      (a, b) =>
        Number(b.local) - Number(a.local) ||
        Number(!!a.short) - Number(!!b.short) ||
        a.total - b.total ||
        a.short - b.short ||
        a.index - b.index,
    )
  // Compare shops, rather than showing three variants of a single shop.
  const choices = ranked.filter((l, i) => ranked.findIndex((r) => r.seller === l.seller) === i).slice(0, 3)
  // Keep the first single-unit offer visible for restocking and market-day comparisons.
  const single = ranked
    .filter((l) => l.units === 1 && l.seller === choices[0]?.seller && l.source)
    .sort((a, b) => a.index - b.index)[0]
  if (single && !choices.includes(single)) choices.push(single)
  return choices
}
export function summary(plan: Plan, choices: ReturnType<typeof options>[number][]) {
  const total = choices.reduce((n, l) => n + l.total, 0)
  const quotes = choices.filter((l) => l.service).length
  const difference = plan.budget - total
  const amount = total ? rupees(total) + ' for goods' : ''
  const budget =
    plan.budget && total
      ? ' · ' + rupees(Math.abs(difference)) + (difference < 0 ? ' over budget' : ' left')
      : ''
  const extra = quotes ? quotes + (quotes === 1 ? ' quote needed' : ' quotes needed') : ''
  return {
    total,
    over: !!plan.budget && difference < 0,
    text: [amount + budget, extra].filter(Boolean).join(' · '),
  }
}
export function request(book: Book, tick: number, plan: Plan, ids: string[]): Book {
  if (
    book.length >= 40 ||
    !ids.length ||
    ids.length !== plan.lines.length ||
    new Set(ids).size !== ids.length
  )
    throw Error('Review your selection or reset World to start over.')
  const delta = stockChange(book)
  const selected = plan.lines.map((need, i) => {
    const l = options(need, plan.area, tick, delta, localCandidates(need)).find((v) => v.id === ids[i])
    if (!l) throw Error('Offers changed. Review the new options.')
    if (l.short && !l.source) throw Error('Insufficient stock. Select another offer or reduce the quantity.')
    return l
  })
  if (summary(plan, selected).over) throw Error('Adjust the basket or budget first.')
  const result = [...book]
  const group = book.length + 1
  // Quote and stock decisions are specific to one provider. Never reserve another shop's goods on their behalf.
  const sellers = new Set(selected.map((l) => l.seller))
  if (book.length + sellers.size > 40) throw Error('Reset World to start a new batch.')
  for (const seller of sellers) {
    const part = selected.filter((l) => l.seller === seller)
    const lines = part.map(({ id, packs, price }) => ({ id, packs, price }))
    result.push({
      id: result.length + 1,
      group,
      budget: plan.budget,
      at: tick,
      lines,
      status: part.some((l) => l.short || l.service) ? 'requested' : 'reserved',
      supplies: {},
    })
  }
  return result
}
export function quoteBalance(book: Book, t: Ticket) {
  if (!t.budget) return null
  const spent = book.reduce((sum, v) => {
    if (v.group !== t.group || v.status === 'cancelled') return sum
    return (
      sum + (v.status === 'accepted' ? (v.quote ?? 0) : v.lines.reduce((n, l) => n + l.packs * l.price, 0))
    )
  }, 0)
  return t.budget - spent
}
export type Action = 'quote' | 'accept' | 'receive' | 'reserve' | 'collect' | 'cancel'
export function transition(book: Book, tick: number, id: number, action: Action, amount?: number): Book {
  const t = book.find((v) => v.id === id)
  if (!t || !['requested', 'reserved', 'quoted'].includes(t.status))
    throw Error('This request has already closed.')
  const next = { ...t, supplies: { ...t.supplies } }
  const replace = () => book.map((v) => (v.id === id ? next : v))
  if (action === 'cancel') {
    next.status = 'cancelled'
    return replace()
  }
  if (listing(t.lines[0].id).service) {
    if (
      action === 'quote' &&
      t.status === 'requested' &&
      amount &&
      Number.isSafeInteger(amount) &&
      amount > 0 &&
      amount <= 1e10
    ) {
      next.status = 'quoted'
      next.quote = amount
      return replace()
    }
    if (action === 'accept' && t.status === 'quoted' && t.quote) {
      const left = quoteBalance(book, t)
      if (left !== null && t.quote > left) throw Error('That quote exceeds the remaining budget.')
      next.status = 'accepted'
      return replace()
    }
    throw Error('Check the quote amount and current status.')
  }
  if (action === 'collect' && t.status === 'reserved') {
    next.status = 'collected'
    return replace()
  }
  if (t.status !== 'requested') throw Error('Already reserved.')
  const delta = stockChange(book)
  let received = false
  for (const line of t.lines) {
    const l = listing(line.id)
    if (l.service) continue
    if (l.price !== line.price) throw Error('The price changed. Please request a new offer.')
    const missing = line.packs - available(l.index, tick, delta)
    if (missing > 0) {
      if (action !== 'receive' || !l.source) throw Error('The seller must receive the missing stock first.')
      next.supplies[l.id] = (next.supplies[l.id] ?? 0) + missing
      received = true
    }
  }
  if (action === 'receive' && received) return replace()
  if (action !== 'reserve' || t.lines.some((line) => listing(line.id).service))
    throw Error('Services require a separate quote.')
  next.status = 'reserved'
  return replace()
}
