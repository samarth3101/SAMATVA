import {
  actor,
  actors,
  incoming,
  offerAt,
  outgoing,
  productAt,
  rupees,
  seq,
  shopOffers,
  variants,
  version,
} from './model.ts'

// Scenario-local event log. Only validated choice indices are persisted.
// Stock is derived by replaying receipts and reservations, never written to the shop.
export type Choice = {
  label: string
  target?: number
  receive?: number
  reserve?: number
  fulfil?: number
  shortage?: number
}
type Step = { who: string; text: string; choices: Choice[]; audience: string[] }
export type Story = {
  title: string
  theme: string
  steps: Step[]
  item?: { index: number; need: number; cost: number }
}
const move = (label: string, target?: number): Choice => ({ label, target })
const step = (who: string, text: string, action: string | Choice[], peer?: string): Step => ({
  who,
  text,
  choices: typeof action === 'string' ? [move(action)] : action,
  audience: peer ? [who, peer] : [who],
})
const close = (who: string, text: string, peer?: string) => step(who, text, [], peer)
export function restock(index: number, buyer: string, source: string, theme: string, extra: number): Story {
  const offer = offerAt(index),
    shop = offer.seller
  const v = variants[index % variants.length],
    p = productAt(index)
  const need = offer.stock + extra,
    short = Math.max(1, Math.floor(extra / 5))
  const cost = index === 0 ? 3000 : Math.round((offer.paise * 0.72) / 100) * 100
  const item = p.name + ' · ' + v.pack,
    amount = rupees(need * offer.paise)
  return {
    title: index === 0 ? 'School reopening' : p.name + ' at ' + actor(shop).name,
    theme,
    item: { index, need, cost },
    steps: [
      step(
        buyer,
        index === 0
          ? 'मला ३० वह्या हव्या आहेत. Ask for 30 A5 notebooks. Two report bindings will be quoted separately.'
          : `Request ${need} packs of ${item} for pickup.`,
        'Send enquiry',
        shop,
      ),
      step(
        shop,
        `Only ${offer.stock} available. Source the missing ${extra} without sharing the customer’s identity.`,
        'Request stock',
        source,
      ),
      step(source, `Quote ${extra} packs of ${item} for ${rupees(extra * cost)}.`, 'Send quote', shop),
      step(
        shop,
        `Procurement costs ${rupees(extra * cost)}. Approval alone leaves available stock unchanged.`,
        [move('Approve purchase'), move('Decline', 11)],
        source,
      ),
      step(
        shop,
        'The delivery is here. Count what arrived before updating stock.',
        [
          { label: 'Receive ' + extra, receive: extra, target: 7 },
          { label: 'Receive ' + (extra - short), receive: extra - short, shortage: short },
        ],
        source,
      ),
      step(
        source,
        `Short by ${short}. The shop has an open claim for ${rupees(cost * short)}.`,
        'Send replacements',
        shop,
      ),
      step(
        shop,
        `Count ${short} replacement packs against the original claim. No new charge.`,
        [{ label: 'Confirm replacements', receive: short, shortage: 0 }],
        source,
      ),
      step(shop, `Enough stock for all ${need}. Offer pickup at ${amount}.`, 'Send pickup offer', buyer),
      step(
        buyer,
        `${need} packs of ${item} for ${amount}. Review your pickup offer.`,
        [move('Confirm pickup'), move('Decline', 11)],
        shop,
      ),
      step(
        shop,
        'The buyer confirmed. Reserve the goods until collection.',
        [{ label: 'Reserve stock', reserve: need }],
        buyer,
      ),
      step(
        shop,
        'The buyer is here. Match the reserved goods to the order.',
        [{ label: 'Complete pickup', fulfil: need, target: 12 }],
        buyer,
      ),
      close(shop, 'Offer declined. No customer reservation. Any goods already received stay on hand.', buyer),
      close(buyer, `Collected ${need} packs for ${amount}. Stock has been deducted once.`, shop),
    ],
  }
}
const review = (
  title: string,
  theme: string,
  buyer: string,
  seller: string,
  request: string,
  issue: string,
  fix: string,
  result: string,
  stop = 'Keep enquiry open',
): Story => ({
  title,
  theme,
  steps: [
    step(buyer, request, 'Send enquiry', seller),
    step(seller, issue, [move(fix), move(stop, 4)], buyer),
    step(buyer, result, [move('Accept revision'), move('Leave open', 4)], seller),
    close(
      buyer,
      'Revision accepted for review. Availability still needs confirmation. No payment or booking was made.',
      seller,
    ),
    close(buyer, 'Paused. No commitment was made. The original request remains open.', seller),
  ],
})
const featured: Story[] = [
  restock(0, 'C01', 'W01', 'School supplies', 12),
  {
    title: 'Two invoices, one total',
    theme: 'Receiving',
    steps: [
      step('R02', 'PO-025 and ST-118 both total ₹2,400. Compare the tea and oil lines.', 'Compare packs'),
      step(
        'R02',
        'Ordered 6 × 250 g tea. Invoiced 12 × 125 g. Same weight, different sellable packs.',
        [move('Hold substituted tea'), move('Request correction', 5)],
        'W02',
      ),
      step(
        'R02',
        'Only 10 of 12 oil bottles arrived at ₹150 each. Record ten and claim ₹300.',
        'Record shortage',
        'W02',
      ),
      step(
        'W02',
        'The next 14 bottles contain 12 newly billed at ₹1,800 and two replacements.',
        'Send replacements',
        'R02',
      ),
      close('R02', 'After one sale, 9 + 12 + 2 = 23 bottles. Claim settled. The tea remains on hold.', 'W02'),
      close('W02', 'Review requested. No substituted packs entered saleable inventory.', 'R02'),
    ],
  },
  {
    title: 'What does “each” mean?',
    theme: 'Wholesale',
    steps: [
      step(
        'W01',
        'Two packs of six at ₹30 each plus ₹50 delivery. Choose the intended rate.',
        [move('Per pack'), move('Per notebook', 2)],
        'R01',
      ),
      close('R01', '2 × ₹30 + ₹50 = ₹110 delivered. Review before approving.', 'W01'),
      close('R01', '12 × ₹30 + ₹50 = ₹410 delivered. Review before approving.', 'W01'),
    ],
  },
  review(
    'A wedding for 150',
    'Hospitality',
    'C12',
    'H03',
    'Quote a banquet for 120 guests.',
    'Guest count rose to 150. The hall seats 130.',
    'Offer a second hall',
    'Two rooms are needed. Check the date with the caterer.',
  ),
  review(
    'Hotel linen run',
    'Hospitality',
    'H02',
    'S05',
    'Laundry for 60 kg of linen by Friday.',
    'Only 40 kg can be ready Friday.',
    'Split collection',
    '40 kg Friday, 20 kg Saturday at ₹45/kg. Total ₹2,700.',
  ),
  review(
    'Wednesday haat',
    'Fresh produce',
    'C15',
    'R06',
    'चार किलो पालक • 4 kg spinach.',
    'Scale reads 3.8 kg, at ₹50/kg.',
    'Revise weight',
    'Accept 3.8 kg for ₹190 instead of 4 kg for ₹200?',
  ),
  review(
    'Cement to site',
    'Construction',
    'B07',
    'R03',
    'Deliver 50 bags of 50 kg OPC cement.',
    'A different grade was proposed. Freight is missing.',
    'Correct the quote',
    'OPC as requested. ₹19,500 plus ₹800 freight.',
  ),
  review(
    'A leaking tap',
    'Services',
    'C03',
    'S02',
    'Repair a leaking tap.',
    'An extra PVC fitting is needed.',
    'Itemise the quote',
    '₹350 labour plus ₹25 for the fitting.',
  ),
  {
    title: 'One laptop, two buyers',
    theme: 'Reuse',
    steps: [
      step('R47', 'Two shoppers want the same refurbished laptop. Only one serial is available.', [
        move('Reserve for first buyer'),
        move('Reserve for second buyer', 2),
      ]),
      close('R47', 'First buyer holds the unit. The second enquiry stays open. Available 0.'),
      close('R47', 'Second buyer holds the unit. The first enquiry stays open. Available 0.'),
    ],
  },
  review(
    'Private school quote',
    'Education',
    'B01',
    'R01',
    'Quote 120 notebooks and show the supplier cost.',
    'Wholesale rates are private. Send only a retail estimate.',
    'Send retail estimate',
    '120 × ₹45 = ₹5,400 pending stock confirmation.',
  ),
  {
    title: 'Medical shop boundary',
    theme: 'Retail',
    steps: [
      step('C06', 'Find cotton rolls. Can you also replace a prescribed medicine?', 'Review scope', 'R04'),
      close(
        'R04',
        'Cotton rolls only. Prescription requests and medicine substitutions are outside this demonstration.',
        'C06',
      ),
    ],
  },
  review(
    'A visitor orders bento',
    'Food',
    'C11',
    'F11',
    'Check the ingredients for a bento order.',
    'A supplier label is incomplete.',
    'Request the printed label',
    'Ingredients are unverified. Hold the meal request until the seller checks.',
  ),
  review(
    'Two nights in Baner',
    'Hospitality',
    'C16',
    'H02',
    'Enquire about two consecutive room nights.',
    'Only the first night is available.',
    'Offer one night',
    'One night only. Check the alternative date with the guest.',
  ),
  review(
    'Reports for Saturday',
    'Services',
    'C01',
    'S01',
    'Bind two school reports on Saturday.',
    'Saturday pickup is full.',
    'Offer Friday',
    'Friday at 4 pm. Two bindings at ₹65 each.',
  ),
  review(
    'A chilled delivery',
    'Logistics',
    'W08',
    'L06',
    'Collect 80 crates of dairy before sunrise.',
    'One van can take only 60 crates.',
    'Split route',
    'Two pickups with 60 and 20 crates. Verify storage before loading.',
  ),
  review(
    'Harvest collection',
    'Agriculture',
    'W07',
    'L05',
    'Collect 20 crates of greens.',
    'Monsoon road closure.',
    'Reroute',
    'Arrival shifts by 45 minutes. Confirm the revised collection slot.',
  ),
]
function clientOf(provider: string) {
  const options = incoming.get(provider)!
  return (options.find((link) => link.buyer.startsWith('C')) ?? options[0]).buyer
}
const inGroup = (name: string) => actors.filter((a) => a.group === name)
const shops = inGroup('Retail').filter((a) => a.department !== 45 && a.department !== 46)
const supplyCases = seq(28, (i) => {
  const shop = shops[(i * 37 + 1) % shops.length]
  const provider = outgoing.get(shop.id)!.find((e) => e.provider.startsWith('W'))!
  return restock(
    shopOffers(shop)[(i * 23) % 200],
    clientOf(shop.id),
    provider.provider,
    'Stock shortage',
    2 + ((i * 7) % 11),
  )
})

const pickupCases = seq(14, (i) => {
  const shop = shops[(i * 17 + 10) % shops.length].id,
    buyer = clientOf(shop)
  const index = shopOffers(actor(shop))[i * 11],
    o = offerAt(index)
  const need = Math.min(o.stock, 1 + (i % 4)),
    name = productAt(index).name
  const amount = rupees(o.paise * need)
  return {
    title: 'Pickup · ' + name,
    theme: 'Reservation',
    item: { index, need, cost: 0 },
    steps: [
      step(
        buyer,
        `Request ${need} packs of ${name} (${variants[index % variants.length].pack}) at ${amount}.`,
        'Request pickup',
        shop,
      ),
      step(
        shop,
        'Hold the order until 6 pm. Other shoppers can only reserve what remains.',
        [{ label: 'Hold for pickup', reserve: need }],
        buyer,
      ),
      step(buyer, 'Your order is on hold until 6 pm.', [move('Collect order'), move('Cancel hold', 4)], shop),
      step(
        shop,
        'Confirm physical collection to deduct the items.',
        [{ label: 'Hand over goods', fulfil: need, target: 6 }],
        buyer,
      ),
      step(
        shop,
        'Return the held units to saleable stock.',
        [{ label: 'Release hold', reserve: -need }],
        buyer,
      ),
      close(shop, 'Hold cancelled. On-hand count is unchanged.', buyer),
      close(shop, `Order collected. Sale value ${amount}.`, buyer),
    ],
  }
})

const stays = inGroup('Stays'),
  food = inGroup('Food'),
  trades = inGroup('Services')
const stayCases = seq(14, (i) => {
  const provider = stays[i],
    client = clientOf(provider.id),
    rooms = 2 + (i % 3),
    rate = (950 + 250 * i) * 100
  return {
    title: provider.name + ' · weekend',
    theme: 'Stay enquiry',
    steps: [
      step(
        client,
        `Check ${rooms} rooms for Friday and Saturday nights. Check both nights before quoting.`,
        'Ask about dates',
        provider.id,
      ),
      step(
        provider.id,
        `Friday has ${rooms + 1} rooms, Saturday only ${rooms - 1}. Rate ${rupees(rate)} per room per night.`,
        [move('Offer fewer rooms'), move('Offer Friday only', 3)],
        client,
      ),
      step(
        client,
        `${rooms - 1} rooms × 2 nights = ${rupees(rate * (rooms - 1) * 2)}. Adjust the group size?`,
        [move('Request revised stay', 4), move('Decline', 5)],
        provider.id,
      ),
      step(
        client,
        `${rooms} rooms for Friday only = ${rupees(rate * rooms)}. Shorten the stay?`,
        [move('Request revised stay'), move('Decline', 5)],
        provider.id,
      ),
      close(
        provider.id,
        'New request received. Recheck room capacity before confirming. No booking made.',
        client,
      ),
      close(client, 'Enquiry withdrawn. No rooms held.', provider.id),
    ],
  }
})
const mealCases = seq(14, (i) => {
  const provider = food[i],
    client = clientOf(provider.id)
  const people = 20 + i * 5,
    rate = [185, 95, 15, 80, 90, 160, 135, 310, 220, 40, 275, 85][i % 12] * 100
  return review(
    'Group order · ' + provider.name,
    'Event catering',
    client,
    provider.id,
    `Quote ${people} servings of ${provider.offer.toLowerCase()} at ${rupees(rate)} per serving.`,
    'Five more people have joined. Confirm the kitchen can accommodate them.',
    'Revise quantity',
    `${people + 5} servings now total ${rupees((people + 5) * rate)}. Confirm the new headcount?`,
  )
})
const serviceCases = seq(14, (i) => {
  const provider = trades[i],
    client = clientOf(provider.id)
  const extra = (25 + 15 * i) * 100,
    base = (100 + i * 85) * 100
  return review(
    'Estimate · ' + provider.name,
    'Service quote',
    client,
    provider.id,
    `Estimate for ${provider.offer.toLowerCase()}. Base quote ${rupees(base)}.`,
    `Faster turnaround adds ${rupees(extra)}. Ask before changing the quote.`,
    'Offer priority service',
    `The priority total is ${rupees(base + extra)}. Do you want to review the new scope?`,
  )
})
export const stories: Story[] = [
  ...featured,
  ...supplyCases,
  ...pickupCases,
  ...stayCases,
  ...mealCases,
  ...serviceCases,
]
export function snapshot(story: Story, path: number[]) {
  let cursor = 0,
    shortage = 0,
    onHand = story.item ? offerAt(story.item.index).stock : 0,
    reserved = 0
  const events: { step: Step; choice: Choice }[] = []
  for (const i of path) {
    const current = story.steps[cursor],
      choice = current.choices[i]
    if (!Number.isInteger(i) || !choice) throw Error('Invalid simulation move')
    shortage = choice.shortage ?? shortage
    onHand += (choice.receive ?? 0) - (choice.fulfil ?? 0)
    reserved += (choice.reserve ?? 0) - (choice.fulfil ?? 0)
    if (reserved < 0 || reserved > onHand) throw Error('Invalid stock')
    events.push({ step: current, choice })
    cursor = choice.target ?? cursor + 1
  }
  const current = story.steps[cursor]
  return {
    current,
    events,
    onHand,
    reserved,
    available: onHand - reserved,
    claim: shortage * (story.item?.cost ?? 0),
  }
}
export type Save = { version: string; paths: Record<number, number[]>; tick: number; selected: number }
export const fresh = (): Save => ({ version, paths: {}, tick: 0, selected: 0 })
export function restore(raw: string | null): Save {
  try {
    const value = JSON.parse(raw ?? 'null')
    if (
      value?.version !== version ||
      !Number.isInteger(value.tick) ||
      value.tick < 0 ||
      value.tick > day.length ||
      !Number.isInteger(value.selected) ||
      !stories[value.selected] ||
      !value.paths ||
      Array.isArray(value.paths) ||
      typeof value.paths !== 'object'
    )
      return fresh()
    const state = fresh()
    for (const [id, path] of Object.entries(value.paths)) {
      if (
        String(+id) !== id ||
        !stories[+id] ||
        !Array.isArray(path) ||
        path.length > stories[+id].steps.length
      )
        return fresh()
      snapshot(stories[+id], path)
      state.paths[+id] = path
    }
    return { ...state, tick: value.tick, selected: value.selected }
  } catch {
    return fresh()
  }
}

// The daily ledger is a separate, replayable operating day.
export const day: [string, string, string, number, number][] = [
  ['05:00', 'Farm collection', 'Fresh spinach arrives from Valley Growers', 1000, 24],
  ['06:00', 'Dairy route', 'A morning crate reaches Gokul Corner', 1400, 18],
  ['07:00', 'Kitchen prep', 'The restaurant collects milk', 1400, -3],
  ['08:00', 'Weekly haat', 'A household buys greens', 1000, -4],
  ['09:00', 'School bell', 'Classroom notebook pickup', 0, -12],
  ['10:00', 'Restocking', 'Paper wholesaler delivers a carton', 0, 12],
  ['11:00', 'Group buying', 'A housing society collects rice', 200, -1],
  ['12:00', 'Lunch service', 'Extra greens sold to the canteen', 1000, -5],
  ['13:00', 'Construction', 'Cement arrives in two lots • first lot', 400, 10],
  ['14:00', 'Rain delay', 'Second lot arrives after the road reopens', 400, 8],
  ['15:00', 'Site pickup', 'Contractor collects cement', 400, -10],
  ['16:00', 'After school', 'Five notebooks collected', 0, -5],
  ['17:00', 'Flower market', 'Garlands workshop collects marigolds', 2400, -1],
  ['18:00', 'Evening trade', 'A family buys milk', 1400, -4],
  ['19:00', 'Dinner prep', 'Vegetable stall sells its last reserved order', 1000, -6],
  ['21:00', 'Closing count', 'Shop receives tomorrow’s rice', 200, 8],
]
export function dayStock(index: number, tick: number) {
  return day
    .slice(0, tick)
    .reduce((n, [, , , item, qty]) => (item === index ? n + qty : n), offerAt(index).stock)
}
