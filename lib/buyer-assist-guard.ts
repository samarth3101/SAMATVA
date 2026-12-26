// Shared deterministic guardrails for BOTH simulated and live provider buyer requests.
// Ensures scoped negation (leading, postposition, contrast, and unpunctuated spoken text),
// per-product quantities, actual catalogue pack units, tea pack sizes, loose produce
// counts, and unsupported/unknown items are validated consistently before review.
import { guardCounts } from './sarvam.ts'
import { products, type Draft, type Lang } from './market.ts'

// Strictly segment-local patterns: NO `.{0,N}` wildcards that can cross `and` / `,` / other items.
export const ITEM_PATTERNS: { sku: number; terms: RegExp }[] = [
  { sku: 0, terms: /\bpaneer\b|पनीर/iu },
  { sku: 1, terms: /\btomato(?:es)?\b|टोमॅटो|टोमेटो|टमाटर/iu },
  { sku: 2, terms: /\bonions?\b|कांद(?:े|ा|्या)?|प्याज|प्याज़/iu },
  { sku: 3, terms: /\bcoriander\b|कोथिंबीर|धनिया/iu },
  { sku: 4, terms: /\bpotato(?:es)?\b|बटाट(?:े|ा|्या)?|आलू/iu },
  { sku: 5, terms: /\bgreen\s+peas\b|\bpeas\b|मटार|मटर/iu },
  { sku: 6, terms: /\bgaram\s+masala\b|\bmasala\b|गरम\s+मसाला/iu },
  { sku: 7, terms: /\bsunflower\s+oil\b|\boil\b|सूर्यफूल\s+तेल|सूरजमुखी\s+तेल|तेल/iu },
  {
    sku: 8,
    terms:
      /125[ \t]*(?:g|gm|grams?|ग्राम|ग्रॅम)(?:[ \t]+(?:of|pack|packs|packet|packets|पॅक|पैकेट))?[ \t]*(?:tea|चहा|चाय)|(?:tea|चहा|चाय)[ \t]+(?:of[ \t]+)?125(?:[ \t]*(?:g|gm|grams?|ग्राम|ग्रॅम))?/iu,
  },
  {
    sku: 9,
    terms:
      /250[ \t]*(?:g|gm|grams?|ग्राम|ग्रॅम)(?:[ \t]+(?:of|pack|packs|packet|packets|पॅक|पैकेट))?[ \t]*(?:tea|चहा|चाय)|(?:tea|चहा|चाय)[ \t]+(?:of[ \t]+)?250(?:[ \t]*(?:g|gm|grams?|ग्राम|ग्रॅम))?/iu,
  },
]

export const GENERIC_TEA_RE = /\btea\b|चहा|चाय/iu

const UNSUPPORTED_TERMS: { label: string; regex: RegExp }[] = [
  { label: 'Bananas / केळी', regex: /\bbananas?\b|केळ[ीे]|केल[ाे]/iu },
  { label: 'Apples / सफरचंद', regex: /\bapples?\b|सफरचंद|सेब/iu },
  { label: 'Yogurt / दही', regex: /\byogurt\b|\byoghurt\b|\bcurd\b|दही/iu },
  { label: 'Milk / दूध', regex: /\bmilk\b|दूध/iu },
  { label: 'Bread / ब्रेड', regex: /\bbread\b|ब्रेड|पाव/iu },
  { label: 'Rice / तांदूळ', regex: /\brice\b|तांदूळ|चावल/iu },
  { label: 'Eggs / अंडी', regex: /\beggs?\b|अंड[ीे]|अंडा/iu },
  { label: 'Butter / लोणी', regex: /\bbutter\b|लोणी|मक्खन/iu },
  { label: 'Ghee / तूप', regex: /\bghee\b|तूप|घी/iu },
  { label: 'Sugar / साखर', regex: /\bsugar\b|साखर|चीनी/iu },
  { label: 'Salt / मीठ', regex: /\bsalt\b|मीठ|नमक/iu },
  { label: 'Flour / पीठ', regex: /\bflour\b|\batta\b|पीठ|आटा/iu },
  { label: 'Dal / डाळ', regex: /\bdal\b|\blentils?\b|डाळ|दाल/iu },
  { label: 'Cheese / चीज', regex: /\bcheese\b|चीज/iu },
  { label: 'Lemon / लिंबू', regex: /\blemons?\b|लिंबू|नींबू/iu },
  { label: 'Cucumber / काकडी', regex: /\bcucumbers?\b|काकडी|खीरा/iu },
  { label: 'Carrot / गाजर', regex: /\bcarrots?\b|गाजर/iu },
  { label: 'Ginger / आले', regex: /\bginger\b|आल[ें]|अदरक/iu },
  { label: 'Garlic / लसूण', regex: /\bgarlic\b|लसूण|लहसुन/iu },
  { label: 'Chilli / मिरची', regex: /\bchill?i(?:es)?\b|मिरच[ीा]|मिर्च/iu },
]

const WORD_QTY: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  शून्य: 0, एक: 1, दोन: 2, दो: 2, तीन: 3, चार: 4, पाच: 5, पाँच: 5, सहा: 6, छह: 6, सात: 7, आठ: 8, नऊ: 9, नौ: 9, दहा: 10, दस: 10,
}

const FRACTIONAL_WORD_RE =
  /\b(?:half(?:\s+a|\s+an)?|quarter(?:\s+of)?(?:\s+a)?|one\s+and\s+a\s+half)\b|अर्ध[ाीे]|आध[ाीे]|पाव(?:\s+(?:लिटर|लीटर|किलो|ग्राम|ग्रॅम))|दीड|डेढ़|सवा/iu

const NUM_TOKEN =
  '([0-9]+(?:\\.[0-9]+)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|शून्य|एक|दोन|दो|तीन|चार|पाच|पाँच|सहा|छह|सात|आठ|नऊ|नौ|दहा|दस)'

const MEASURE_RE = new RegExp(
  `${NUM_TOKEN}\\s*(kg|kgs?|g|gm|grams?|ml|l|litres?|liters?|किलो|ग्रॅम|ग्राम|मि\\.?ली\\.?|लिटर|लीटर)(?![a-z\\u0900-\\u097F])`,
  'giu',
)

const UNIT_WORD_TO_CANON: Record<string, { kind: 'mass' | 'volume'; mult: number }> = {
  g: { kind: 'mass', mult: 1 },
  gm: { kind: 'mass', mult: 1 },
  gram: { kind: 'mass', mult: 1 },
  grams: { kind: 'mass', mult: 1 },
  ग्राम: { kind: 'mass', mult: 1 },
  ग्रॅम: { kind: 'mass', mult: 1 },
  kg: { kind: 'mass', mult: 1000 },
  kgs: { kind: 'mass', mult: 1000 },
  किलो: { kind: 'mass', mult: 1000 },
  ml: { kind: 'volume', mult: 1 },
  'मि.ली.': { kind: 'volume', mult: 1 },
  'मिली': { kind: 'volume', mult: 1 },
  l: { kind: 'volume', mult: 1000 },
  litre: { kind: 'volume', mult: 1000 },
  litres: { kind: 'volume', mult: 1000 },
  liter: { kind: 'volume', mult: 1000 },
  liters: { kind: 'volume', mult: 1000 },
  लिटर: { kind: 'volume', mult: 1000 },
  लीटर: { kind: 'volume', mult: 1000 },
}

type CatalogUnit = { kind: 'mass' | 'volume' | 'count'; amount: number }

const CATALOG_UNITS: CatalogUnit[] = products.map(([, unit]) => {
  const m = /^(\d+(?:\.\d+)?)\s*(kg|g|ml|L|bunch)$/i.exec(unit.trim())
  if (!m) return { kind: 'count', amount: 1 }
  const val = Number(m[1])
  const u = m[2].toLowerCase()
  if (u === 'bunch') return { kind: 'count', amount: val }
  const spec = UNIT_WORD_TO_CANON[u]
  return spec ? { kind: spec.kind, amount: val * spec.mult } : { kind: 'count', amount: val }
})

export function normalizeDigits(text: string): string {
  return text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
}

function parseRawNumber(raw: string): number | null {
  const clean = normalizeDigits(raw).trim().toLowerCase()
  if (/^\d+(?:\.\d+)?$/.test(clean)) return Number(clean)
  if (clean in WORD_QTY) return WORD_QTY[clean]
  return null
}

export function detectAssistLanguage(
  text: string,
  preferredLang?: Lang,
  fallback: Lang = 'en-IN',
): Lang {
  if (/[\u0900-\u097F]/.test(text)) {
    if (
      /(आहे|आहेत|करायची|बनवायची|हवंय|हवे|हवा|पाहिजे|नको|वगळून|शिवाय|घरी|काढ|दोघांसाठी|कांद[ेा]|कोथिंबीर|सूर्यफूल|दोन|लिटर|अर्धा|दीड)/.test(
        text,
      )
    ) {
      return 'mr-IN'
    }
    if (/(लोगों|है|हैं|चाहिए|बनाना|मत|हटाओ|के\s*बिना|बिना|घर में|लीटर|आधा|डेढ़|प्याज|प्याज़)/.test(text)) {
      return 'hi-IN'
    }
    return preferredLang ?? 'hi-IN'
  }
  return preferredLang ?? fallback
}

// Find rightmost item mention inside `leftText` that belongs strictly to the trailing negation
// (never sweeping across verbs or earlier unrelated items in unpunctuated speech!).
function splitScopedTrailingNegation(clause: string): {
  positiveParts: string[]
  negativeParts: string[]
} | null {
  const trailingRe =
    /(?:घरी\s+आहे(?:त)?|आहे(?:त)?\s+घरी|घर\s+में\s+हैं?|नको|काढ(?:ा|ून)?|हटा(?:ओ|एं|ना)?|मत\s+डाल(?:ो|ें)?|नहीं\s+चाहिए|not\s+needed|\balready\s+have\b)/iu
  const match = trailingRe.exec(clause)
  if (!match) return null

  const leftAll = clause.slice(0, match.index).trim()
  const rightAfter = clause.slice(match.index + match[0].length).trim()
  if (!leftAll) {
    return { positiveParts: rightAfter ? [rightAfter] : [], negativeParts: [] }
  }

  // Locate sentence/verb/conjunction boundaries in leftAll so we isolate ONLY the item phrase right before the negation!
  const boundaryRe =
    /(?:^|\s)(?:आहे|आहेत|करायची|बनवायची|हवंय|हवे|हवा|पाहिजे|चाहिए|बनाना|है|हैं|पण|पर|परंतु|लेकिन|मगर|\bbut\b|\bfor\b|\bmake\b|\bwant\b|\bneed\b)(?=\s|$)/giu
  let cutIdx = 0
  let bm: RegExpExecArray | null
  while ((bm = boundaryRe.exec(leftAll)) !== null) {
    cutIdx = bm.index + bm[0].length
  }

  const beforeBoundary = leftAll.slice(0, cutIdx).trim()
  const negCandidate = leftAll.slice(cutIdx).trim()

  // Verify the isolated tail actually mentions an item (otherwise leave intact conservatively)
  const tailHasItem = ITEM_PATTERNS.some((p) => p.terms.test(negCandidate)) || GENERIC_TEA_RE.test(negCandidate)
  if (!tailHasItem) {
    return { positiveParts: [beforeBoundary, negCandidate, rightAfter].filter(Boolean), negativeParts: [] }
  }

  const posParts: string[] = []
  if (beforeBoundary) posParts.push(beforeBoundary)

  // If negCandidate lists multiple items with `and`/`आणि`/`और`, all of them belong to the negation;
  // otherwise pick from the rightmost item phrase so unrelated earlier nouns stay positive.
  let negPhrase = negCandidate
  if (!/\b(?:and)\b|आणि|और/iu.test(negCandidate)) {
    let bestStart = -1
    for (const pat of ITEM_PATTERNS) {
      const gm = new RegExp(pat.terms.source, 'giu')
      let im: RegExpExecArray | null
      while ((im = gm.exec(negCandidate)) !== null) {
        if (im.index > bestStart) bestStart = im.index
      }
    }
    if (bestStart > 0) {
      const extraPos = negCandidate.slice(0, bestStart).trim()
      if (extraPos) posParts.push(extraPos)
      negPhrase = negCandidate.slice(bestStart).trim()
    }
  }

  const negParts = [negPhrase]
  if (rightAfter) {
    const rest = splitPolarity(rightAfter)
    posParts.push(...rest.positive)
    negParts.push(...rest.negative)
  }
  return { positiveParts: posParts, negativeParts: negParts }
}

function splitLeadingEnglishNegation(clause: string): { positive: string[]; negative: string[] } | null {
  const leadRe = /^(without|excluding|except|remove|exclude|skip|drop|no|don'?t\s+(?:want|need|add))\s+(.+)$/iu
  const m = leadRe.exec(clause)
  if (!m) return null
  const body = m[2].trim()

  // Walk item tokens in `body`: keep only the leading negated item phrase (and any `and`-joined negated item)
  // if a subsequent unrelated positive item follows with no conjunction (e.g. "without onions paneer").
  if (/\b(?:and|or)\b/iu.test(body)) {
    return { positive: [], negative: [body] }
  }
  const hits: { start: number; end: number }[] = []
  for (const pat of ITEM_PATTERNS) {
    const gm = new RegExp(pat.terms.source, 'giu')
    let im: RegExpExecArray | null
    while ((im = gm.exec(body)) !== null) {
      hits.push({ start: im.index, end: im.index + im[0].length })
    }
  }
  hits.sort((a, b) => a.start - b.start)
  if (hits.length >= 2 && hits[1].start > hits[0].end) {
    const negPart = body.slice(0, hits[0].end).trim()
    const posPart = body.slice(hits[1].start).trim()
    return { positive: posPart ? [posPart] : [], negative: negPart ? [negPart] : [] }
  }
  return { positive: [], negative: [body] }
}

/**
 * Splits sentences/clauses WITHOUT breaking decimal numbers like `1.5`, `0.5`, or `१.५`,
 * preserving comma boundaries, contrast conjunctions (`but`, `पण`, `लेकिन`),
 * leading negations (`without onions, paneer`, `बिना प्याज के पनीर`),
 * postposition negations (`प्याज के बिना पनीर`, `कांदा वगळून पनीर`),
 * and scoped trailing negations in unpunctuated speech (`... कांदे घरी आहेत ... तेल पण हवंय`).
 */
export function splitPolarity(text: string): { positive: string[]; negative: string[] } {
  const norm = normalizeDigits(text)
  const positive: string[] = []
  const negative: string[] = []

  // Protect decimals before splitting on punctuation
  const safe = norm.replace(/(\d)\.(\d)/g, '$1__DOT__$2')
  const rawClauses = safe
    .split(/[.।,;!?\n]+/)
    .map((c) => c.replace(/__DOT__/g, '.').trim())
    .filter(Boolean)

  // Split contrast conjunctions (`but`, `पण` when not followed by `हवंय`/`हवे`/`हवा`/`पाहिजे`, `परंतु`, `लेकिन`, `मगर`)
  const clauses: string[] = []
  for (const rc of rawClauses) {
    const parts = rc
      .split(/\s+(?:but|परंतु|लेकिन|मगर)\s+|\s+पण\s+(?!(?:हवंय|हवे|हवा|पाहिजे|लागेल|आहे)\b)/iu)
      .map((s) => s.trim())
      .filter(Boolean)
    clauses.push(...parts)
  }

  const hiPrefixNegRe = /^(?:बिना|बगैर)\s+(.+?)\s+(?:के|वाली|वाला|वाले)\s+(.+)$/iu
  const hiLeadOnlyRe = /^(?:बिना|बगैर)\s+(.+)$/iu
  const postNegRe = /(?:के\s+बिना|के\s+बगैर|वगळून|शिवाय|छोड़कर|को\s+छोड़कर)/iu
  const infixNegRe = /\s+(?:without|excluding|except|but\s+no|no|बिना|बगैर)\s+/iu

  for (const clause of clauses) {
    // 1. Leading Hindi/Marathi prefix negation ("बिना प्याज के पनीर")
    const hiPre = hiPrefixNegRe.exec(clause)
    if (hiPre) {
      if (hiPre[1].trim()) negative.push(hiPre[1].trim())
      if (hiPre[2].trim()) positive.push(hiPre[2].trim())
      continue
    }
    const hiLead = hiLeadOnlyRe.exec(clause)
    if (hiLead) {
      if (hiLead[1].trim()) negative.push(hiLead[1].trim())
      continue
    }

    // 2. Postposition negation ("प्याज के बिना पनीर", "कांदा वगळून पनीर", "कांद्याशिवाय पनीर")
    const postMatch = postNegRe.exec(clause)
    if (postMatch) {
      const left = clause.slice(0, postMatch.index).trim()
      const right = clause.slice(postMatch.index + postMatch[0].length).trim()
      if (left) negative.push(left)
      if (right) positive.push(right)
      continue
    }

    // 3. Leading English negation ("without onions", "no onions", "remove coriander", "without onions paneer")
    const engLead = splitLeadingEnglishNegation(clause)
    if (engLead) {
      positive.push(...engLead.positive)
      negative.push(...engLead.negative)
      continue
    }

    // 4. Scoped trailing negation ("... कांदे घरी आहेत ...", "कांदा नको", "कोथिंबीर नको")
    const scopedTrail = splitScopedTrailingNegation(clause)
    if (scopedTrail) {
      positive.push(...scopedTrail.positiveParts)
      negative.push(...scopedTrail.negativeParts)
      continue
    }

    // 5. Infix negation ("Paneer without onions", "salad no onions")
    const infixMatch = infixNegRe.exec(clause)
    if (infixMatch) {
      const left = clause.slice(0, infixMatch.index).trim()
      const right = clause.slice(infixMatch.index + infixMatch[0].length).trim()
      if (left) positive.push(left)
      if (right) negative.push(right)
      continue
    }

    positive.push(clause)
  }

  return { positive, negative }
}

const KNOWN_STOPWORDS = new Set([
  'a', 'an', 'the', 'for', 'two', 'three', 'four', 'please', 'some', 'want', 'need', 'make',
  'add', 'buy', 'pack', 'packs', 'packet', 'packets', 'of', 'bottle', 'bottles', 'litre', 'litres',
  'liter', 'liters', 'l', 'ml', 'g', 'gm', 'gram', 'grams', 'kg', 'kgs', 'fresh', 'salad', 'bhaji',
  'curry', 'dish', 'one', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'zero', 'half', 'quarter',
  'home', 'also', 'too', 'with', 'without', 'no', 'not', 'only', 'just', 'any', 'both', 'extra',
  'आणि', 'पण', 'हवे', 'हवंय', 'हवा', 'पाहिजे', 'करायची', 'आहे', 'आहेत', 'और', 'भी', 'चाहिए', 'है', 'हैं',
])

export function splitProductSegments(positiveClauses: string[]): string[] {
  const segs: string[] = []
  for (const clause of positiveClauses) {
    const parts = clause
      .split(/\b(?:and|with|plus)\b|आणि|और|\+/iu)
      .map((s) => s.trim())
      .filter(Boolean)
    segs.push(...parts)
  }
  return segs
}

export function findUnsupportedAndUnknown(positiveClauses: string[]): string[] {
  const positiveText = positiveClauses.join(' , ')
  const found = new Set<string>()
  for (const u of UNSUPPORTED_TERMS) {
    if (u.regex.test(positiveText)) found.add(u.label)
  }
  const segs = splitProductSegments(positiveClauses)
  if (segs.length > 1) {
    for (const trimmed of segs) {
      const matchesCatalog =
        ITEM_PATTERNS.some((p) => p.terms.test(trimmed)) ||
        GENERIC_TEA_RE.test(trimmed) ||
        UNSUPPORTED_TERMS.some((u) => u.regex.test(trimmed)) ||
        /\b(?:salad|bhaji|aloo|matar|pulao|sabzi)\b|भाजी|सॅलड|सलाद/iu.test(trimmed)
      if (!matchesCatalog) {
        const words = trimmed
          .split(/\s+/)
          .filter((w) => {
            const lw = w.toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '')
            return lw.length >= 2 && !KNOWN_STOPWORDS.has(lw) && !/^\d/.test(lw)
          })
        if (words.length > 0 && words.length <= 3) {
          const phrase = words.join(' ').replace(/^[.,]+|[.,]+$/g, '')
          if (phrase && !Array.from(found).some((f) => f.toLowerCase().includes(phrase.toLowerCase()))) {
            found.add(phrase)
          }
        }
      }
    }
  }
  return Array.from(found)
}

export type QtyReason = 'decimal' | 'sub_unit' | 'zero' | 'over_limit' | 'size' | 'pack_mismatch'
export type QtyParseResult = {
  qty: number | null
  explicit: boolean
  ambiguous: boolean
  reason?: QtyReason
  requestedUnitText?: string
}

const COUNT_NOUN_PATTERN =
  '(?:bottles?|packs?|packets?|cartons?|boxes?|units?|bunch(?:es)?|पॅक|पॅकेट|पॅकेट्स|पैकेट|बाटली|बाटल्या|बोतल|कार्टन|डब्बा|नग)'

const MULTIPLIER_RE = new RegExp(
  `(?:^|[\\s,])${NUM_TOKEN}[ \\t]*(?:x|×|${COUNT_NOUN_PATTERN}(?:[ \\t]+of)?|of)(?=[ \\t]+|$)`,
  'iu',
)

const LEAD_COUNT_BEFORE_SIZE_RE = new RegExp(
  `(?:^|[\\s,])${NUM_TOKEN}[ \\t]+(?:[0-9]+(?:\\.[0-9]+)?)[ \\t]*(?:kg|kgs?|g|gm|grams?|ml|l|litres?|liters?|किलो|ग्रॅम|ग्राम|मि\\.?ली\\.?|लिटर|लीटर)(?:[ \\t]+${COUNT_NOUN_PATTERN})?(?:[ \\t]+of)?`,
  'iu',
)

function parsePackCountFromWindow(win: string, sizeMatchIndex: number | null): {
  count: number | null
  ambiguousReason?: QtyReason
} {
  const norm = normalizeDigits(win)
  // First check explicit count + size + noun (`two 1 litre bottles of oil`, `3 125g packs of tea`)
  const mLeadSize = LEAD_COUNT_BEFORE_SIZE_RE.exec(norm)
  if (mLeadSize) {
    const val = parseRawNumber(mLeadSize[1])
    if (val === null || !Number.isInteger(val)) return { count: null, ambiguousReason: 'decimal' }
    if (val <= 0) return { count: null, ambiguousReason: 'zero' }
    if (val > 20) return { count: null, ambiguousReason: 'over_limit' }
    return { count: val }
  }
  // Check multiplier / count-noun (`3 bottles of 1L oil`, `2 packs of 1 L oil`, `2 x 1 L oil`, `2 x 125 g tea`, `दोन पॅकेट पनीर`)
  const prefix = sizeMatchIndex !== null ? norm.slice(0, sizeMatchIndex) : norm
  const mMult = MULTIPLIER_RE.exec(prefix)
  if (mMult) {
    const val = parseRawNumber(mMult[1])
    if (val === null || !Number.isInteger(val)) return { count: null, ambiguousReason: 'decimal' }
    if (val <= 0) return { count: null, ambiguousReason: 'zero' }
    if (val > 20) return { count: null, ambiguousReason: 'over_limit' }
    return { count: val }
  }
  return { count: null }
}

/**
 * Slices a segment containing multiple adjacent products (e.g. "200g paneer 1L oil")
 * into exclusive local windows so each product validates ONLY its own measurement and count.
 */
function sliceLocalWindows(segment: string): { sku: number; window: string }[] {
  const hits: { sku: number; start: number; end: number }[] = []
  for (const pat of ITEM_PATTERNS) {
    const gm = new RegExp(pat.terms.source, 'giu')
    let m: RegExpExecArray | null
    while ((m = gm.exec(segment)) !== null) {
      hits.push({ sku: pat.sku, start: m.index, end: m.index + m[0].length })
    }
  }
  if (!hits.length) return []
  // Deduplicate overlapping matches (prefer longest span, e.g. tea 125 g over generic)
  hits.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start))
  const clean: { sku: number; start: number; end: number }[] = []
  for (const h of hits) {
    if (clean.some((c) => h.start >= c.start && h.end <= c.end)) continue
    clean.push(h)
  }
  if (clean.length === 1) return [{ sku: clean[0].sku, window: segment }]
  return clean.map((h, i) => {
    const prevEnd = i === 0 ? 0 : clean[i - 1].end
    const nextStart = i === clean.length - 1 ? segment.length : clean[i + 1].start
    // Include everything from previous item end up to this item end (trailing words right before next item belong to next item!)
    const start = prevEnd
    const end = i === clean.length - 1 ? nextStart : h.end
    return { sku: h.sku, window: segment.slice(start, end).trim() }
  })
}

export type ParsedQuantityBreakdown = QtyParseResult & {
  packCount: number | null
  packSizeBaseAmount: number | null
  totalRequestedBaseAmount: number | null
}

function parseLocalWindowQuantity(localWin: string, sku: number): ParsedQuantityBreakdown {
  const norm = normalizeDigits(localWin)
  if (FRACTIONAL_WORD_RE.test(norm)) {
    return {
      qty: null,
      explicit: true,
      ambiguous: true,
      reason: 'sub_unit',
      packCount: null,
      packSizeBaseAmount: null,
      totalRequestedBaseAmount: null,
    }
  }

  const catUnit = CATALOG_UNITS[sku]
  const measRe = new RegExp(MEASURE_RE.source, 'giu')
  const m = measRe.exec(norm)

  // Case A: Explicit unit measurement present (e.g. "1L", "125 g", "200g", "500 g", "2 litres")
  if (m && catUnit && catUnit.kind !== 'count') {
    const num = parseRawNumber(m[1])
    if (num === null) {
      return {
        qty: null,
        explicit: true,
        ambiguous: true,
        reason: 'decimal',
        packCount: null,
        packSizeBaseAmount: null,
        totalRequestedBaseAmount: null,
      }
    }
    const rawUnit = m[2].toLowerCase()
    const spec = UNIT_WORD_TO_CANON[rawUnit]
    if (spec) {
      if (num <= 0) {
        return {
          qty: null,
          explicit: true,
          ambiguous: true,
          reason: 'zero',
          packCount: null,
          packSizeBaseAmount: null,
          totalRequestedBaseAmount: 0,
        }
      }
      if (spec.kind !== catUnit.kind) {
        return {
          qty: null,
          explicit: true,
          ambiguous: true,
          reason: 'pack_mismatch',
          requestedUnitText: m[0],
          packCount: null,
          packSizeBaseAmount: null,
          totalRequestedBaseAmount: num * spec.mult,
        }
      }

      const baseAmt = num * spec.mult
      const mult = parsePackCountFromWindow(norm, m.index)
      if (mult.ambiguousReason) {
        return {
          qty: null,
          explicit: true,
          ambiguous: true,
          reason: mult.ambiguousReason,
          packCount: null,
          packSizeBaseAmount: baseAmt,
          totalRequestedBaseAmount: null,
        }
      }

      // Separate pack count AND pack size!
      // e.g. "3 bottles of 1L oil" -> packCount = 3, packSize = 1000 ml (matches 1 L) -> qty = 3!
      // e.g. "2 x 125 g tea" -> packCount = 2, packSize = 125 g (matches 125 g) -> qty = 2!
      if (mult.count !== null) {
        if (Math.abs(baseAmt - catUnit.amount) > 0.001) {
          return {
            qty: null,
            explicit: true,
            ambiguous: true,
            reason: 'pack_mismatch',
            requestedUnitText: m[0],
            packCount: mult.count,
            packSizeBaseAmount: baseAmt,
            totalRequestedBaseAmount: mult.count * baseAmt,
          }
        }
        return {
          qty: mult.count,
          explicit: true,
          ambiguous: false,
          packCount: mult.count,
          packSizeBaseAmount: baseAmt,
          totalRequestedBaseAmount: mult.count * baseAmt,
        }
      }

      // No separate packCount: interpret as requested pack size or total volume/quantity.
      if (Math.abs(baseAmt - catUnit.amount) < 0.001) {
        // Exact single-pack size mentioned (e.g. "200g paneer", "1L oil", "125 g tea"):
        // Do NOT overwrite a valid provider quantity > 1!
        return {
          qty: 1,
          explicit: false,
          ambiguous: false,
          packCount: null,
          packSizeBaseAmount: baseAmt,
          totalRequestedBaseAmount: baseAmt,
        }
      }

      // Total volume request for liquid packs like 1 L oil ("2 litres oil" -> 2 x 1 L bottles!)
      if (catUnit.kind === 'volume') {
        if (baseAmt % catUnit.amount !== 0) {
          return {
            qty: null,
            explicit: true,
            ambiguous: true,
            reason: baseAmt < catUnit.amount ? 'sub_unit' : 'decimal',
            requestedUnitText: m[0],
            packCount: null,
            packSizeBaseAmount: null,
            totalRequestedBaseAmount: baseAmt,
          }
        }
        const packs = baseAmt / catUnit.amount
        if (packs > 20) {
          return {
            qty: null,
            explicit: true,
            ambiguous: true,
            reason: 'over_limit',
            packCount: null,
            packSizeBaseAmount: null,
            totalRequestedBaseAmount: baseAmt,
          }
        }
        return {
          qty: packs,
          explicit: true,
          ambiguous: false,
          packCount: packs,
          packSizeBaseAmount: catUnit.amount,
          totalRequestedBaseAmount: baseAmt,
        }
      }

      // Fixed mass pack mismatch (e.g. "500 g paneer" with only 200 g packs) -> clarify!
      return {
        qty: null,
        explicit: true,
        ambiguous: true,
        reason: 'pack_mismatch',
        requestedUnitText: m[0],
        packCount: null,
        packSizeBaseAmount: null,
        totalRequestedBaseAmount: baseAmt,
      }
    }
  }

  // Case B: No unit measurement — check explicit count/multiplier (`दोन पॅकेट पनीर`, `2 packs of paneer`, `3 oil`)
  const mult = parsePackCountFromWindow(norm, null)
  if (mult.ambiguousReason) {
    return {
      qty: null,
      explicit: true,
      ambiguous: true,
      reason: mult.ambiguousReason,
      packCount: null,
      packSizeBaseAmount: null,
      totalRequestedBaseAmount: null,
    }
  }
  if (mult.count !== null) {
    return {
      qty: mult.count,
      explicit: true,
      ambiguous: false,
      packCount: mult.count,
      packSizeBaseAmount: catUnit?.amount ?? null,
      totalRequestedBaseAmount: null,
    }
  }

  const countBodyMap: Record<number, string> = {
    0: 'paneer|पनीर',
    3: 'coriander|कोथिंबीर|धनिया',
    5: 'green\\s+peas|peas|मटार|मटर',
    6: 'garam\\s+masala|masala|गरम\\s+मसाला',
    7: 'sunflower\\s+oil|oil|सूर्यफूल\\s+तेल|सूरजमुखी\\s+तेल|तेल',
  }
  const body = countBodyMap[sku]
  if (body) {
    const cm = new RegExp(`(?:^|[\\s,])${NUM_TOKEN}[ \\t]+(?:${body})`, 'iu').exec(norm)
    if (cm) {
      const val = parseRawNumber(cm[1])
      if (val !== null) {
        if (!Number.isInteger(val)) return { qty: null, explicit: true, ambiguous: true, reason: 'decimal', packCount: null, packSizeBaseAmount: null, totalRequestedBaseAmount: null }
        if (val <= 0) return { qty: null, explicit: true, ambiguous: true, reason: 'zero', packCount: null, packSizeBaseAmount: null, totalRequestedBaseAmount: null }
        if (val > 20) return { qty: null, explicit: true, ambiguous: true, reason: 'over_limit', packCount: null, packSizeBaseAmount: null, totalRequestedBaseAmount: null }
        return { qty: val, explicit: true, ambiguous: false, packCount: val, packSizeBaseAmount: catUnit?.amount ?? null, totalRequestedBaseAmount: null }
      }
    }
  }

  return {
    qty: null,
    explicit: false,
    ambiguous: false,
    packCount: null,
    packSizeBaseAmount: null,
    totalRequestedBaseAmount: null,
  }
}

export function packLabel(sku: number, lang: Lang): string {
  const p = products[sku]
  if (!p) return `SKU ${sku}`
  return `${p[lang === 'mr-IN' ? 2 : lang === 'hi-IN' ? 3 : 0]} (${p[1]})`
}

export type AssistGuardConstraints = {
  lang: Lang
  positiveClauses: string[]
  positiveSegments: string[]
  positiveText: string
  negativeText: string
  newlyExcluded: number[]
  excluded: number[]
  unsupportedItems: string[]
  explicitQtyBySku: Map<number, number>
  forcedAmbiguous: Map<number, QtyReason>
  explicitTeaSize: 8 | 9 | null
}

export function analyzeAssistRequest(
  text: string,
  priorExcludedSkus: number[] = [],
  preferredLang?: Lang,
  fallbackLang: Lang = 'en-IN',
): AssistGuardConstraints {
  const clean = text.trim()
  const lang = detectAssistLanguage(clean, preferredLang, fallbackLang)
  const { positive, negative } = splitPolarity(clean)
  const positiveSegments = splitProductSegments(positive)
  const positiveText = positive.join(' . ')
  const negativeText = negative.join(' . ')

  const excludedSet = new Set<number>(priorExcludedSkus.filter((s) => Number.isInteger(s) && s >= 0))
  const newlyExcludedSet = new Set<number>()
  for (const pat of ITEM_PATTERNS) {
    if (pat.terms.test(negativeText)) {
      newlyExcludedSet.add(pat.sku)
      excludedSet.add(pat.sku)
    }
  }

  const unsupportedItems = findUnsupportedAndUnknown(positive)
  const explicitQtyBySku = new Map<number, number>()
  const forcedAmbiguous = new Map<number, QtyReason>()

  let hasTea125 = false
  let hasTea250 = false

  // Parse quantities and pack sizes strictly within each product's OWN local window!
  for (const seg of positiveSegments) {
    const segHasTea125 = ITEM_PATTERNS.find((p) => p.sku === 8)!.terms.test(seg)
    const segHasTea250 = ITEM_PATTERNS.find((p) => p.sku === 9)!.terms.test(seg)
    if (segHasTea125) hasTea125 = true
    if (segHasTea250) hasTea250 = true

    if (!segHasTea125 && !segHasTea250 && GENERIC_TEA_RE.test(seg)) {
      forcedAmbiguous.set(8, 'size')
      forcedAmbiguous.set(9, 'size')
    }

    const windows = sliceLocalWindows(seg)
    for (const { sku, window: localWin } of windows) {
      if (excludedSet.has(sku)) continue
      const parsed = parseLocalWindowQuantity(localWin, sku)
      if (parsed.ambiguous) {
        forcedAmbiguous.set(sku, parsed.reason ?? 'decimal')
        explicitQtyBySku.delete(sku)
      } else if (parsed.explicit && parsed.qty !== null) {
        explicitQtyBySku.set(sku, parsed.qty)
      }
    }
  }

  const explicitTeaSize: 8 | 9 | null =
    hasTea125 && !hasTea250 ? 8 : hasTea250 && !hasTea125 ? 9 : null

  return {
    lang,
    positiveClauses: positive,
    positiveSegments,
    positiveText,
    negativeText,
    newlyExcluded: Array.from(newlyExcludedSet).sort((a, b) => a - b),
    excluded: Array.from(excludedSet).sort((a, b) => a - b),
    unsupportedItems,
    explicitQtyBySku,
    forcedAmbiguous,
    explicitTeaSize,
  }
}

export type GuardedAssistOutput = {
  draft: Draft
  excludedSkus: number[]
  unsupportedItems: string[]
  ambiguousSkus: number[]
}

export function applyAssistGuards(
  text: string,
  rawDraft: Draft,
  priorExcludedSkus: number[] = [],
  preferredLang?: Lang,
): GuardedAssistOutput {
  const c = analyzeAssistRequest(text, priorExcludedSkus, preferredLang, rawDraft.language)
  const excludedSet = new Set(c.excluded)

  let items = rawDraft.items.map((x) => ({ ...x }))

  // 1. Always enforce exclusions (both prior and newly negated in this message!)
  items = items.filter((x) => !excludedSet.has(x.sku))

  // 2. Enforce unambiguous tea pack size (never allow unrequested size through)
  if (c.explicitTeaSize === 8) items = items.filter((x) => x.sku !== 9)
  if (c.explicitTeaSize === 9) items = items.filter((x) => x.sku !== 8)

  // 3. Enforce explicit unambiguous integer pack counts
  for (const [sku, qty] of c.explicitQtyBySku.entries()) {
    if (excludedSet.has(sku) || c.forcedAmbiguous.has(sku)) continue
    const found = items.find((x) => x.sku === sku)
    if (found) found.qty = qty
    else items.push({ sku, qty })
  }

  // 4. Apply loose produce count guard (e.g. "2 tomatoes", "दोन टोमॅटो")
  const preLoose = { language: c.lang, question: rawDraft.question, items }
  const guarded = guardCounts(c.positiveText || text, preLoose)
  const looseFromItems = preLoose.items
    .filter((it) => !guarded.items.some((g) => g.sku === it.sku))
    .map((it) => it.sku)
  const standaloneGuard = guardCounts(c.positiveText || text, {
    language: c.lang,
    question: '',
    items: [1, 2, 4].map((sku) => ({ sku, qty: 1 })),
  })
  const standaloneLoose = [1, 2, 4].filter(
    (sku) => !standaloneGuard.items.some((g) => g.sku === sku) && !excludedSet.has(sku),
  )

  const ambiguousSet = new Set<number>([...looseFromItems, ...standaloneLoose])
  for (const sku of c.forcedAmbiguous.keys()) ambiguousSet.add(sku)

  const finalItems = guarded.items.filter((x) => !ambiguousSet.has(x.sku))
  const finalAmbiguous = Array.from(ambiguousSet).sort((a, b) => a - b)

  const notes: string[] = []
  if (finalAmbiguous.length > 0) {
    const reasons = new Set(Array.from(c.forcedAmbiguous.values()))
    const names = finalAmbiguous.map((s) => packLabel(s, c.lang)).join(', ')
    if (reasons.has('pack_mismatch')) {
      notes.push(
        c.lang === 'mr-IN'
          ? `${names} — उपलब्ध पॅक आकार तपासा आणि किती पॅक हवेत ते सांगा.`
          : c.lang === 'hi-IN'
            ? `${names} — उपलब्ध पैक आकार देखें और बताएं कितने पैक चाहिए।`
            : `${names} — requested size differs from available pack size. Confirm how many packs you want.`,
      )
    } else if (reasons.has('zero')) {
      notes.push(
        c.lang === 'mr-IN'
          ? `${names} — 0 पॅक नकोत का? कृपया प्रमाण (1–20) स्पष्ट करा.`
          : c.lang === 'hi-IN'
            ? `${names} — 0 पैक नहीं जोड़ सकते। कृपया 1–20 के बीच मात्रा बताएं।`
            : `${names} — quantity 0 cannot be added. Confirm 1–20 packs or remove it.`,
      )
    } else if (reasons.has('over_limit')) {
      notes.push(
        c.lang === 'mr-IN'
          ? `${names} — एका ऑर्डरमध्ये कमाल 20 पॅक चालतात. कृपया प्रमाण स्पष्ट करा.`
          : c.lang === 'hi-IN'
            ? `${names} — अधिकतम 20 पैक समर्थित हैं। कृपया मात्रा स्पष्ट करें।`
            : `${names} — max 20 packs per line supported. Confirm the exact pack count.`,
      )
    } else if (reasons.has('decimal') || reasons.has('sub_unit')) {
      notes.push(
        c.lang === 'mr-IN'
          ? `${names} — उपलब्ध पॅक आकार (उदा. 1 L) चालेल का? अर्धा/दशांश प्रमाण आपोआप बदलले नाही.`
          : c.lang === 'hi-IN'
            ? `${names} — क्या उपलब्ध पैक आकार ठीक रहेगा? आधा/दशमलव मात्रा अपने-आप नहीं बदली गई।`
            : `${names} — confirm whether the available whole pack works (half/fractional quantities are not converted automatically).`,
      )
    } else {
      notes.push(
        c.lang === 'mr-IN'
          ? `${names} — पॅकचा आकार/प्रमाण स्पष्ट करा. आपोआप रूपांतर केले नाही.`
          : c.lang === 'hi-IN'
            ? `${names} — पैक का आकार/मात्रा स्पष्ट करें। अपने-आप रूपांतरण नहीं किया गया।`
            : `${names} — please confirm the exact pack size and count before adding.`,
      )
    }
  }
  if (c.unsupportedItems.length > 0) {
    const names = c.unsupportedItems.join(', ')
    notes.push(
      c.lang === 'mr-IN'
        ? `सध्या कॅटलॉगमध्ये नाही / स्पष्ट करा: ${names}.`
        : c.lang === 'hi-IN'
          ? `अभी कैटलॉग में उपलब्ध नहीं / स्पष्ट करें: ${names}.`
          : `Not in the current pilot catalogue / please clarify: ${names}.`,
    )
  }

  let question = rawDraft.question.trim()
  if (notes.length > 0) {
    question = notes.join(' ').slice(0, 340)
  } else if (!question) {
    question =
      c.lang === 'mr-IN'
        ? 'प्रस्ताव तयार आहे. लागू करण्यापूर्वी प्रमाण तपासा.'
        : c.lang === 'hi-IN'
          ? 'प्रस्ताव तैयार है। लागू करने से पहले मात्रा जाँचें।'
          : 'Proposal ready. Review or edit quantities before applying.'
  }

  return {
    draft: { language: c.lang, question: question.slice(0, 340), items: finalItems },
    excludedSkus: c.excluded,
    unsupportedItems: c.unsupportedItems,
    ambiguousSkus: finalAmbiguous,
  }
}
