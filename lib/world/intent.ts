import type { Occasion } from '../plan-context.ts'
// Parse on device. Only the catalogue keys below cross the World API boundary.
import { markets, products, services, actor } from './model.ts'

export type Need = { item: string; qty: number; brand?: string }
export type Plan = { occasion?: Occasion; lines: Need[]; area: string; budget: number; note: string }
export const emptyPlan = (): Plan => ({ lines: [], area: '', budget: 0, note: '' })
export const kinds = new Set(services.map((s) => actor(s.seller).kind))
export const names = new Set(products.map((p) => p.name))
export const areas = [...new Set(markets.map((m) => m.area))]
const brands = [...new Set(products.map((p) => p.brand))]
export function normalize(input: string) {
  return input
    .normalize('NFC')
    .toLowerCase()
    .replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 2406))
    .replace(/(\d),(?=\d{2,3}\b)/g, '$1')
    .replace(/[^\p{L}\p{M}0-9₹]+/gu, ' ')
    .trim()
}
const dictionary = new Map<string, string>()
function alias(term: string, value: string) {
  const key = normalize(term)
  if (key && !dictionary.has(key)) dictionary.set(key, value)
}
for (const name of names) {
  alias(name, name)
  alias(name + 's', name)
  if (name.endsWith('s')) alias(name.slice(0, -1), name)
}
for (const p of products) for (const word of p.aliases.split(' ')) alias(word, p.name)
for (const s of services) {
  const a = actor(s.seller)
  alias(a.kind, a.kind)
  alias(a.offer, a.kind)
}
for (const [key, terms] of Object.entries({
  'A5 ruled notebook': [
    'a5 notebooks',
    'a5 notebook',
    'notebooks',
    'vahya',
    'ए5 वह्या',
    'वह्या',
    'नोटबुक',
    'कॉपी',
    'notebook',
  ],
  'A4 notebook': ['a4 notebooks'],
  'Blue pen': ['pens', 'pen', 'पेन'],
  'OPC cement 50 kg': ['opc cement', 'cement bags', 'cement', 'cement bag'],
  'PPC cement 50 kg': ['ppc cement'],
  'Paneer 200 g': ['paneer', 'पनीर'],
  'Milk 500 ml': ['milk'],
  'Sunflower oil 1 L': ['sunflower oil'],
  'Coffee 100 g': ['coffee'],
  'Wooden chair': ['chairs', 'chair'],
  'Dining table': ['tables'],
  Binding: ['bind', 'bindings', 'spiral binding', 'report binding', 'बाइंडिंग', 'बाइंडिंगसाठी', 'बाईंडिंग'],
  Plumber: ['plumbing', 'नल', 'प्लंबर'],
  Electrician: ['electric work', 'इलेक्ट्रिशियन'],
  Stays: ['hotel', 'hotels', 'rooms', 'room', 'stay', 'stays', 'होटल', 'हॉटेल'],
  Restaurant: ['thali', 'थाली', 'थाळी'],
}))
  for (const term of terms) alias(term, key)
export const validItem = (item: string) => names.has(item) || kinds.has(item) || item === 'Stays'
const maxTerm = Math.max(...[...dictionary.keys()].map((k) => k.split(' ').length))
const has = (s: string, k: string) => (' ' + s + ' ').includes(' ' + normalize(k) + ' ')
const numbers = new Map<string, number>()
;[
  'one एक',
  'two दो दोन',
  'three तीन',
  'four चार',
  'five पांच पाँच पाच',
  'six छह सहा',
  'seven सात',
  'eight आठ',
  'nine नौ नऊ',
  'ten दस दहा',
  'eleven ग्यारह अकरा',
  'twelve बारह बारा',
].forEach((words, i) => words.split(' ').forEach((w) => numbers.set(w, i + 1)))
const integer = (s: string) => /^\d+$/.test(s)
type Result = { plan: Plan; reply?: never } | { reply: string; plan?: never }
function template({ kind, size: count }: Occasion) {
  const cafe = kind === 'cafe'
  const recipe: [string, number][] = cafe
    ? [
        ['Wooden chair', count],
        ['Dining table', Math.ceil(count / 4)],
        ['Electric kettle', 1],
        ['Coffee 100 g', 2],
        ['Paper cups', 1],
        ['Electrician', 1],
        ['Plumber', 1],
      ]
    : [
        ['Rice', Math.ceil(count / 10)],
        ['Toor dal', Math.ceil(count / 15)],
        ['Paneer 200 g', Math.ceil(count / 3)],
        ['Onion', Math.ceil(count / 12)],
        ['Tomato', Math.ceil(count / 10)],
        ['Sunflower oil 1 L', 1],
      ]
  return new Map(recipe)
}
function describe({ kind, size: count }: Occasion) {
  const cafe = kind === 'cafe'
  return cafe
    ? 'Starter list for ' + count + ' seats. Rent, permits and labour are excluded.'
    : 'Suggested vegetarian basket for ' + count + ' people. Check portions and dietary needs.'
}
export function interpret(message: string, prior: Plan = emptyPlan()): Result {
  const raw = message
    .replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 2406))
    .replace(/(\d+)(?:\.(\d{1,2}))?\s*(k|lakhs?|हजार|लाख)(?=\s|$|[.,!?])/gi, (_, n, f, scale) =>
      String((Number(n) * 100 + Number((f || '').padEnd(2, '0'))) * (/^(k|हजार)$/i.test(scale) ? 10 : 1000)),
    )
  let s = normalize(raw)
    .replace(/ कर दो$/, '')
    .replace(/^(?:(?:actually|please|now|instead|आता|अब) )+/, '')
    .replace(/(\d)(kg|kgs|किलो|litres?|ml|grams?|gm|g)(?= |$)/g, '$1 $2')
    .split(' ')
    .map((word) => numbers.get(word) ?? word)
    .join(' ')
  const fail = (reply: string) => ({ reply })
  if (/^(hi+|hello|hey|namaste|नमस्ते|नमस्कार)( sam)?$/.test(s))
    return fail('Hi! What would you like to find in Pune? Try a product, a service or a budget.')
  if (!s || message.length > 360) return fail('Try a shorter request with a product or service.')
  if (/[0-9०-९][./][0-9०-९]|[-−]\s*[0-9०-९]/.test(raw))
    return fail('Please use whole, positive quantities and rupee amounts.')
  const money =
    s.match(
      /(?:under |within |below |budget (?:of )?|up to |₹\s*|rs |inr |बजट |बजेट )(?:₹\s*)?(\d+)(?![0-9a-z])/,
    ) ?? s.match(/(\d+) (?:rupees|रुपये|रुपयात|रुपयों)/)
  const budget = money ? Number(money[1]) * 100 : 0
  if (money && (!budget || budget > 1e10)) return fail('Enter a budget from ₹1 to ₹10 crore.')
  if (money) s = s.replace(money[0], ' ').trim()
  const foundAreas = areas.filter((a) => has(s, a))
  if (foundAreas.length > 1) return fail('Which one area should I prioritize?')
  const area = foundAreas[0] ?? ''
  const resize =
    prior.occasion &&
    s.match(
      /^(?:(?:make (?:it|that)|change (?:it )?to|for|only) )?(\d+) (people|persons?|guests?|seats?|पाहुणे|लोक|लोग|जणांसाठी|लोगों के लिए|सीट|जागा)(?: instead| करा| कर दो)?$/,
    )
  if (resize && prior.occasion) {
    const size = Number(resize[1])
    if (size < 1 || size > 200) return fail('Choose between 1 and 200 people.')
    if (/^(seats?|सीट|जागा)$/.test(resize[2]) && prior.occasion.kind !== 'cafe')
      return fail('Do you want a café setup or a meal for that many people?')
    const occasion = { ...prior.occasion, size }
    const amounts = template(occasion)
    const lines = prior.lines.map((l) =>
      occasion.fixed.includes(l.item) ? l : { ...l, qty: amounts.get(l.item) ?? l.qty },
    )
    return {
      plan: {
        lines,
        occasion,
        note: describe(occasion),
        area: area || prior.area,
        budget: budget || prior.budget,
      },
    }
  }
  const brand = brands.find((b) => has(s, b))
  const tokens = s.split(/\s+/)
  if (
    /(?:^| )\d+ (g|gm|grams?|ml|litres?|liters?|l|ग्रॅम|ग्राम)(?: |$)/.test(s) &&
    ![...names].some((n) => has(s, n) && /\d/.test(n))
  ) {
    return fail(
      'Please specify a catalogue pack, such as “2 packs of milk 500 ml”, or a whole quantity in kg.',
    )
  }
  const hits: Need[] = []
  const replacing = s.startsWith('replace ') && s.includes(' with ')
  let qty: number | undefined
  let exclude = replacing
  const removed = new Set<string>()
  const edit =
    /^(?:add|also|include|plus|and|make|change|remove|drop|without|instead|replace|only|keep|no |और|आणि|जोडा)/.test(
      s,
    )
  for (let i = 0; i < tokens.length; i++) {
    const word = tokens[i]
    if (integer(word)) {
      qty = Number(word)
      continue
    }
    if (['add', 'include', 'instead', 'plus'].includes(word) || (replacing && word === 'with'))
      exclude = false
    if (
      ['remove', 'without', 'exclude', 'drop', 'no', 'except', 'already', 'have', 'नको', 'छोड़कर'].includes(
        word,
      )
    ) {
      if (word !== 'have' || tokens[i - 1] === 'already') exclude = true
      continue
    }
    for (let n = Math.min(maxTerm, tokens.length - i); n > 0; n--) {
      const key = tokens.slice(i, i + n).join(' ')
      const item = dictionary.get(key)
      if (!item || !validItem(item)) continue
      const after = tokens[i + n]
      if (
        names.has(item) &&
        tokens[i - 1] === 'kg' &&
        !products.some((p) => p.name === item && p.unit === 'kg')
      )
        return fail('Please specify ' + item + ' in catalogue packs, not kg.')
      const amount =
        qty ??
        (after === 'for' && integer(tokens[i + n + 1]) && !names.has(item) ? Number(tokens[i + n + 1]) : 1)
      if (exclude || after === 'नको') removed.add(item)
      else hits.push({ item, qty: amount, ...(brand && names.has(item) ? { brand } : {}) })
      if (after === 'for' && integer(tokens[i + n + 1]) && !names.has(item)) i += 2
      i += n - 1
      qty = undefined
      break
    }
  }
  const dinner = /\b(dinner|meal|lunch)\b|जेवण|खाना/.test(s)
  const cafe = /(?:^| )(?:cafe|café|coffee shop)(?: |$)/.test(s) && /open|start|setup|set up|seats/.test(s)
  if (cafe)
    for (let i = hits.length - 1; i >= 0; i--)
      if (['Coffee 100 g', 'Café', 'Seat'].includes(hits[i].item)) hits.splice(i, 1)
  let occasion: Occasion | undefined
  let note = ''
  if (dinner || cafe) {
    const count = Number(
      s.match(/(\d+) (?:guests?|people|persons?|seats?|पाहुणे|लोग|लोक|जणांसाठी)/)?.[1] ??
        s.match(/for (\d+)/)?.[1] ??
        (cafe ? 12 : 0),
    )
    if (!count || count > 200) return fail('How many people? Try “vegetarian dinner for 15 guests”.')
    occasion = { kind: cafe ? 'cafe' : 'meal', size: count, fixed: hits.map((h) => h.item) }
    for (const [item, n] of template(occasion))
      if (!hits.some((h) => h.item === item)) hits.push({ item, qty: n })
    note = describe(occasion)
  }
  if (hits.length !== new Set(hits.map((h) => h.item)).size)
    return fail('Please give one total quantity for each item.')
  const next = new Map<string, Need>()
  const follow = edit || (!hits.length && !note)
  if (follow && !(/^only /.test(s) && hits.length)) for (const l of prior.lines) next.set(l.item, l)
  if (!occasion && follow && prior.occasion && next.size) {
    const fixed = [...new Set([...prior.occasion.fixed, ...hits.map((h) => h.item)])].filter(
      (item) => !removed.has(item),
    )
    occasion = { ...prior.occasion, fixed }
    note = describe(occasion)
  }
  for (const hit of hits) {
    const current = next.get(hit.item)
    if (current && /^(?:add|also|plus|और|आणि|जोडा) /.test(s)) hit.qty += current.qty
    next.set(hit.item, hit)
  }
  for (const item of removed) next.delete(item)
  if (!hits.length && !removed.size) {
    if (
      qty !== undefined &&
      /^(?:(?:make (?:it|that)|change to|only) )?\d+(?: kg| kgs| किलो)?(?: instead| करा| कर दो)?$/.test(s)
    ) {
      if (next.size !== 1)
        return fail('Which item should change? Try “make it 3 kg rice” or “make it 5” for a single item.')
      const last = prior.lines[0]
      if (/(?: kg| किलो)/.test(s) && !products.some((p) => p.name === last.item && p.unit === 'kg'))
        return fail('Please specify ' + last.item + ' in catalogue packs, not kg.')
      if (occasion) occasion.fixed = [last.item]
      next.set(last.item, { ...last, qty })
    } else if (
      !area &&
      !money &&
      !/^(?:cheaper|compare|show alternatives|anywhere|no budget|all areas|cheapest)$/.test(s)
    )
      return fail('Try an item and quantity, such as “5 kg rice” or “2 bindings”.')
  }
  if (!next.size && removed.size && prior.lines.length) return { plan: emptyPlan() }
  const lines = [...next.values()]
  if (!lines.length) return fail('What should I look for? Include the item, quantity and optional budget.')
  if (lines.length > 10 || lines.some((l) => !Number.isSafeInteger(l.qty) || l.qty < 1 || l.qty > 10000))
    return fail('Try up to 10 different items, with 1–10,000 units each.')
  return {
    plan: {
      lines,
      ...(occasion ? { occasion } : {}),
      area: area || (/anywhere|all areas|cheaper|cheapest/.test(s) ? '' : follow ? prior.area : ''),
      budget: budget || (/no budget/.test(s) ? 0 : follow ? prior.budget : 0),
      note: note || (follow ? prior.note : ''),
    },
  }
}
