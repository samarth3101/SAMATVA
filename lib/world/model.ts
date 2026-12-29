import pune from './pune.json' with { type: 'json' }
import { departments } from './catalogue.ts'

export const version = 'pune-1'
export const groups = {
  R: 'Retail',
  H: 'Stays',
  F: 'Food',
  W: 'Supply',
  B: 'Institutions',
  S: 'Services',
  L: 'Operations',
  C: 'Customers',
}

export type Actor = {
  id: string
  name: string
  group: string
  kind: string
  market: string
  offer: string
  language: string
  department?: number
}
export const markets = [
  ...pune.markets,
  ...[
    ['Dairy collection', 'Baramati', 'Morning and evening milk rounds'],
    ['Village cooperative', 'Junnar', 'Consolidated farm orders'],
    ['School district', 'Aundh', 'Term orders and school lists'],
    ['Station road', 'Pimpri', 'Commuter pickup and small packs'],
    ['Small industry estate', 'Hadapsar', 'Parts and workshop services'],
    ['Apartment society', 'Pashan', 'Group buys and common repairs'],
    ['Riverside food lane', 'Karve Nagar', 'Takeaway and catering'],
    ['Neighbourhood bazaar', 'Kharadi', 'Local pickup and returns'],
    ['Office district', 'Magarpatta', 'Recurring facilities contracts'],
    ['Farm tourism', 'Velhe', 'Seasonal stays and harvest visits'],
    ['Town centre', 'Saswad', 'Mixed retail and supply runs'],
  ].map(([name, area, rule], i) => ({ id: 'M' + (25 + i), name, area, rule })),
]
const id = (p: string, i: number) => p + String(i).padStart(2, '0')
export const seq = <T>(n: number, fn: (i: number) => T) => Array.from({ length: n }, (_, i) => fn(i))
const pick = <T>(a: T[], i: number) => a[i % a.length]
const localNames =
  'Anvi Kedar Fatima Aryan Kabir Zoya Sayali Arjun Mira Ishaan Ira Gauri Nishant Pranav Jay Aditi Sana Avni Dev Rohan Pari Abhay Yusuf Neel Lata'.split(
    ' ',
  )
const familyNames =
  'Desai Khan Jain Jadhav Patil Shah More Nair Roy Naik Pawar Ghosh Singh Das Gore Soni Rao Kapoor Kale Gupta Shetty Menon Joshi Yadav Bhosale Verma Kulkarni Kaur Iyer Dubey Shinde Reddy Modi Pandit Saha Dutta Mane Sen Gill Sawant'.split(
    ' ',
  )
const prefixes =
  'Aarohi Parijat Ambar Zinnia Nirmal Tejas Sahaj Sutra Tarang Manas Orion Aangan Prabhat Nila Veda Hilltop Raahi Leela Lotus Surya Aster Jalsa Neelam Vedant'.split(
    ' ',
  )
const targets = { R: 150, H: 40, F: 75, W: 60, B: 35, S: 80, L: 20, C: 1000 }
const satelliteMarkets = [27, 28, 30, 32, 35, 1, 23, 12, 21, 15, 29, 31, 33, 34, 25, 26]
export const actors: Actor[] = []
for (const [p, size] of Object.entries(targets)) {
  const templates = pune.participants.filter((x) => x.id.startsWith(p))
  actors.push(
    ...seq(size, (i) => {
      const key = id(p, i + 1)
      if (p === 'C') {
        const c = pick(pune.customers, i)
        return {
          id: key,
          name:
            i < pune.customers.length
              ? c.name
              : pick(localNames, i) + ' ' + familyNames[Math.floor(i / localNames.length)],
          group: groups.C,
          kind: c.kind,
          language: c.language,
          offer: c.need,
          market: pick(markets, i * 13).id,
        }
      }
      const base = pick(templates, i)
      const branch = i >= templates.length
      const market = branch ? id('M', pick(satelliteMarkets, i * 7 + templates.length)) : base.market
      const label = markets[Number(market.slice(1)) - 1].area
      return {
        ...base,
        id: key,
        market,
        language: '',
        department: p === 'R' ? i % 50 : undefined,
        name: branch
          ? pick(prefixes, i + Math.floor(i / templates.length) * 7) + ' ' + base.kind + ' · ' + label
          : base.name,
      }
    }),
  )
}
// A persona may also manage or work for a business. These are fictional
// assignments only and never map to authentication or Supabase memberships.
export const memberships = actors
  .filter((a) => a.group !== groups.C)
  .flatMap((org, i) => {
    const lead = {
      person: id('C', i + 21),
      organisation: org.id,
      role: org.group === groups.B ? 'Administrator' : 'Owner',
    }
    const staff = {
      person: id('C', i + 481),
      organisation: org.id,
      role:
        org.group === groups.H
          ? 'Purchasing manager'
          : org.group === groups.L
            ? 'Dispatcher'
            : org.group === groups.S
              ? 'Coordinator'
              : 'Stock manager',
    }
    return i % 3 === 0 ? [lead] : [lead, staff]
  })
export const byId = new Map(actors.map((a) => [a.id, a]))
export const actor = (key: string) => byId.get(key)!
export const place = (key: string) => markets[Number(key.slice(1)) - 1]
export const rupees = (paise: number) =>
  '₹' + (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })
const aliases: Record<string, string> = {
  'A5 ruled notebook': 'vahi vahiya notebook वही वह्या कॉपी किताब',
  Rice: 'chawal tandul तांदूळ चावल',
  Onion: 'kanda कांदा प्याज pyaaz',
  'Milk 500 ml': 'doodh दूध',
  'OPC cement 50 kg': 'cement siment सिमेंट सीमेंट',
  'Sunflower oil 1 L': 'tel oil तेल',
  Tea: 'chai चहा चाय',
  'Wheat flour': 'atta पीठ आटा',
  Potato: 'aloo बटाटा आलू',
}
const labels = ['Sahyadri', 'Maitri', 'Mula', 'Dakshin', 'Triveni', 'Pavana']
export const products = departments.flatMap((items, d) =>
  items.flatMap((item) =>
    labels.map((brand, b) => ({
      department: d,
      name: item.name,
      brand,
      aliases: aliases[item.name] ?? '',
      unit: item.unit,
      paise: Math.round((item.paise * (100 + b * 4)) / 10000) * 100,
    })),
  ),
)
export const variants = products
  .flatMap((product, index) =>
    seq(index % 3 === 0 ? 4 : 3, (tier) => {
      const used = [45, 46].includes(product.department)
      const units = used ? 1 : [1, 2, 3, 6][tier]
      const grade = used ? ['Like new', 'Very good', 'Good', 'Fair'][tier] : ''
      return { product: index, units, grade, pack: grade || units + ' × ' + product.unit }
    }),
  )
  .map((v, i) => ({ ...v, id: 'V' + (i + 1) }))
// Each retail specialism has three shops. Derive a price and stock snapshot
// by key so searching one shop never allocates every offer in the city.
export function offerAt(index: number) {
  const v = variants[index % variants.length]
  const p = products[v.product],
    branch = Math.floor(index / variants.length)
  const seller = id('R', p.department + 1 + branch * 50)
  const discount = v.grade
    ? ({ 'Like new': 0, 'Very good': 10, Good: 22, Fair: 35 } as Record<string, number>)[v.grade]
    : v.units === 1
      ? 0
      : 4
  const base = Math.round((p.paise * v.units * (100 + branch * 3 - discount)) / 10000) * 100
  const stock =
    index === 0 ? 18 : p.department === 46 || p.department === 45 ? 1 : 1 + ((index * 37 + branch * 7) % 48)
  return { id: 'O' + (index + 1), seller, variant: v.id, paise: base, stock }
}
export const offerCount = variants.length * 3
export const productAt = (i: number) => products[variants[i % variants.length].product]
function firstOffer(a: Actor & { department: number }) {
  return Math.floor((Number(a.id.slice(1)) - 1) / 50) * variants.length + a.department * 200
}
export function shopOffers(a: Actor) {
  if (a.department === undefined) return []
  const start = firstOffer({ ...a, department: a.department })
  return seq(200, (i) => start + i)
}
const serviceGroups = ['S', 'F', 'H', 'L']
const providers = actors.filter((a) => serviceGroups.includes(a.id[0]))
const menus: Record<string, string[]> = {
  S: ['Standard job', 'Priority visit', 'Recurring work'],
  F: ['Single order', 'Group order', 'Event quote'],
  H: ['Overnight stay', 'Group stay', 'Extended stay'],
  L: ['Single booking', 'Contract service', 'Priority booking'],
}
export const services = seq(500, (i) => {
  const p = pick(providers, i),
    tier = Math.floor(i / providers.length)
  return {
    id: 'J' + (i + 1),
    seller: p.id,
    name: p.offer + ' · ' + menus[p.id[0]][tier],
    basis: 'Request a quote',
  }
})

type Link = { buyer: string; provider: string; need: string }
export const links: Link[] = []
export const outgoing = new Map<string, Link[]>(),
  incoming = new Map<string, Link[]>()
function append<T>(map: Map<string, T[]>, key: string, item: T) {
  if (!map.has(key)) map.set(key, [])
  map.get(key)!.push(item)
}
const seen = new Set<string>()
function connect(buyer: string, provider: string, need: string) {
  const key = buyer + '/' + provider
  if (buyer === provider || seen.has(key)) return
  seen.add(key)
  const edge = { buyer, provider, need }
  links.push(edge)
  append(outgoing, buyer, edge)
  append(incoming, provider, edge)
}
pune.connections.forEach((c) => connect(c.buyer, c.provider, c.need))
// Extend each supply chain with partners in the same trade, including
// alternative quotes. Customers inherit a persona's needs across branches.
const peers = new Map<string, Actor[]>()
for (const a of actors) append(peers, a.kind, a)
const source = new Map<string, Link[]>()
for (const c of pune.connections) append(source, c.buyer, c)
const essentials = ['R02', 'R06', 'R08', 'R01', 'R11', 'F01', 'R07', 'R44', 'R43', 'F04', 'S02', 'S03']
for (const a of actors) {
  const p = a.id[0],
    i = Number(a.id.slice(1)) - 1
  const count = p === 'C' ? pune.customers.length : pune.participants.filter((t) => t.id.startsWith(p)).length
  for (const e of source.get(id(p, (i % count) + 1)) ?? []) {
    const candidates = peers.get(actor(e.provider).kind)!
    const partner = pick(candidates, Math.floor(i / count) + i)
    connect(a.id, partner.id, e.need)
    if (p !== 'C') connect(a.id, pick(candidates, Math.floor(i / count) + i + 1).id, e.need)
  }
}
// Guarantee a buyer for each retail branch before distributing repeat needs.
for (const a of actors.filter((a) => a.group === groups.R)) {
  const number = Number(a.id.slice(1))
  connect(id('C', number + 300), a.id, a.offer)
}
connect('R21', 'W31', 'Wooden chairs')
for (const [i, a] of providers.entries()) {
  if (!incoming.has(a.id)) {
    const client = a.group === groups.L ? id('W', (i % 60) + 1) : id('C', i + 500)
    connect(client, a.id, a.offer)
  }
}
for (let round = 0; links.length < 5000 && round < essentials.length; round++) {
  for (const a of actors) {
    if (a.group !== groups.C || links.length >= 5000) continue
    const base = actor(pick(essentials, Number(a.id.slice(1)) * 5 + round))
    const candidates = peers.get(base.kind)!
    const seller =
      candidates.find((x) => x.market === a.market) ?? pick(candidates, Number(a.id.slice(1)) + round)
    connect(a.id, seller.id, seller.offer)
  }
}

// Recorded deliveries are a prior period, separate from the opening snapshot.
// Only goods have a fixed unit price. Services carry their accepted quote.
const tradeIndex = new Map<string, number[]>()
export const historyCount = 25000
function historyEdge(i: number) {
  return links[(i * 7919) % links.length]
}
function indexTrades() {
  if (tradeIndex.size) return
  for (let i = 0; i < historyCount; i++) {
    const { buyer, provider } = historyEdge(i)
    append(tradeIndex, buyer, i)
    append(tradeIndex, provider, i)
  }
}

export function historyAt(i: number) {
  const edge = historyEdge(i),
    seller = actor(edge.provider)
  const stamp = {
    id: 'T' + (i + 1),
    buyer: edge.buyer,
    seller: edge.provider,
    day: Math.floor((i * 90) / historyCount) - 90,
    minute: 360 + ((i * 7) % 960),
  }
  if (seller.department !== undefined) {
    const range = departments[seller.department]
    const need = edge.need.toLowerCase()
    const match = range.findIndex((x) => need.includes(x.name.toLowerCase().split(' ')[0]))
    const productOffset = (match < 0 ? 0 : match) * 20
    const line =
      firstOffer({ ...seller, department: seller.department }) +
      productOffset +
      (Math.floor(i / links.length) % 3)
    const o = offerAt(line),
      unit = variants[line % variants.length],
      product = products[unit.product]
    const quantity = product.paise > 50000 || [45, 46].includes(seller.department) ? 1 : 1 + (i % 4)
    return {
      ...stamp,
      description: product.name,
      quantity,
      basis: unit.pack,
      paise: o.paise * quantity,
      offerId: o.id,
    }
  }
  const isService = serviceGroups.includes(seller.id[0])
  const amount = isService
    ? seller.group === groups.H
      ? 1600
      : seller.group === groups.F
        ? 120
        : 350
    : seller.group === groups.W
      ? 2200
      : 180
  return {
    ...stamp,
    offerId: null,
    description: edge.need,
    quantity: 1,
    basis: isService ? 'accepted quote' : 'agreed lot',
    paise: (amount + ((i * 23) % amount)) * 100,
  }
}
export function recent(key: string, limit = 5) {
  indexTrades()
  return (tradeIndex.get(key) ?? []).slice(-limit).reverse().map(historyAt)
}

export const countByMarket = new Map<string, Actor[]>()
for (const a of actors) append(countByMarket, a.market, a)
export const plans = [
  {
    name: 'Personal',
    price: 'Free',
    for: 'Individuals and households',
    features: ['Search products and services', 'Request quotes and review orders', 'Track personal activity'],
  },
  {
    name: 'Starter',
    price: 'Free',
    for: 'Occasional sellers and small operators',
    features: [
      'One workspace and basic listings',
      'Manual quotes and stock tracking',
      'Customer enquiries and receipts',
    ],
  },
  {
    name: 'Business',
    price: 'Paid · planned',
    for: 'Teams with recurring operations',
    features: [
      'Multiple locations and team controls',
      'Scheduled reports and automation',
      'Optional metered AI tools',
    ],
  },
]
