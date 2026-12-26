import { MAX_ENQUIRY_QTY } from './checkout-limits.ts'
import type { CatalogVariantDTO } from './types.ts'
import { normalizeDigits, splitPolarity } from './buyer-assist-guard.ts'

export type DynamicMatchResult = {
  items: { sku: number; qty: number }[]
  ambiguousSkus: number[]
  clarifications: string[]
  matchedLabels: string[]
  matchedSpans: string[]
  excludedDynamicSkus: number[]
}

const WORD_NUM: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  एक: 1,
  दोन: 2,
  दो: 2,
  तीन: 3,
  चार: 4,
  पाच: 5,
  पाँच: 5,
  सहा: 6,
  छह: 6,
  सात: 7,
  आठ: 8,
  नऊ: 9,
  नौ: 9,
  दहा: 10,
  दस: 10,
}

const NUM_WORD_ALT = Object.keys(WORD_NUM).join('|')
const COUNT_NOUN_ALT =
  '(?:x|×|packs?|packets?|cartons?|boxes?|bags?|reams?|units?|copies|bottles?|नग|पॅक|पॅकेट|पैकेट|बोतल|बोरी|कार्टन)'
const UNIT_SIZE_ALT =
  '(?:kg|kgs?|g|gm|grams?|ml|l|litres?|liters?|pages?|sheets?|किलो|ग्रॅम|ग्राम|लिटर|लीटर|पाने|पन्ने)'

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildTermRegex(term: string): RegExp {
  const clean = term.trim()
  const isAscii = /^[a-z0-9\s-]+$/i.test(clean)
  if (!isAscii) return new RegExp(escapeRe(clean), 'iu')
  // Match singular and simple English plural (e.g. notebook / notebooks, box / boxes, bag / bags).
  const words = clean.split(/\s+/).map(escapeRe)
  const last = words[words.length - 1]
  if (last && /^[a-z]{3,}$/i.test(last) && !last.endsWith('s')) {
    words[words.length - 1] = `${last}(?:es|s)?`
  }
  return new RegExp(`\\b${words.join('\\s+')}\\b`, 'i')
}

function extractPackSpecFromLabel(unitLabel: string): { val: number; unit: string } | null {
  const m = /(\d+(?:\.\d+)?)\s*(kg|kgs?|g|gm|grams?|ml|l|litres?|liters?|pages?|sheets?)\b/i.exec(
    normalizeDigits(unitLabel),
  )
  if (!m) return null
  return { val: Number(m[1]), unit: m[2].toLowerCase() }
}

function unitsCompatible(a: string, b: string): boolean {
  const localUnits: Record<string, string> = {
    किलो: 'kg',
    ग्रॅम: 'g',
    ग्राम: 'g',
    लिटर: 'l',
    लीटर: 'l',
    पाने: 'page',
    पन्ने: 'page',
  }
  const norm = (u: string): string =>
    localUnits[u] ??
    (u.startsWith('kg')
      ? 'kg'
      : u.startsWith('g')
        ? 'g'
        : u === 'ml'
          ? 'ml'
          : u.startsWith('l')
            ? 'l'
            : u.startsWith('page')
              ? 'page'
              : u.startsWith('sheet')
                ? 'sheet'
                : u)
  return norm(a) === norm(b)
}

function parseTrailingCount(
  segment: string,
  matchEnd: number,
): { qty: number | null; ambiguous?: string } {
  const after = normalizeDigits(segment.slice(matchEnd)).trim()
  // Hindi/Marathi postpositional counts right after the product noun, e.g. "सीमेंट के दो बैग", "सिमेंटच्या २ गोण्या", "पनीरचे दोन पॅक".
  const mTrail = new RegExp(
    `^(?:के|की|का|च्या|चे|ची|of)?\\s*(\\d+(?:\\.\\d+)?|${NUM_WORD_ALT})\\s*(?:${COUNT_NOUN_ALT}|बैग|गोण्या|गोणी|पॅकेट|कॉपियाँ|कॉपियों|नग)`,
    'iu',
  ).exec(after)
  if (!mTrail) return { qty: null }
  const raw = mTrail[1].toLowerCase()
  if (raw.includes('.')) {
    return { qty: null, ambiguous: `Decimal quantity (${raw}) — please choose whole catalogue units.` }
  }
  const val = /^\d+$/.test(raw) ? Number(raw) : (WORD_NUM[raw] ?? null)
  if (val === null || val <= 0) return { qty: null, ambiguous: 'Quantity must be at least 1 whole unit.' }
  if (val > MAX_ENQUIRY_QTY) {
    return { qty: null, ambiguous: `Quantity (${val}) exceeds the enquiry limit. Please request at most 9,999 packs.` }
  }
  return { qty: val }
}

function parseLeadingCount(
  segment: string,
  matchStart: number,
  unitLabel: string,
  matchEnd?: number,
): {
  qty: number | null
  ambiguous?: string
} {
  const rawBefore = normalizeDigits(segment.slice(0, matchStart)).trim()
  if (/\b(?:half|quarter)\b|अर्ध|आध|पाव/iu.test(rawBefore)) {
    return { qty: null, ambiguous: 'Fractional quantity requested — please confirm whole packs.' }
  }

  // Strip a trailing exact pack-size token (e.g. "50 kg" in "2 x 50 kg cement") so multiplier "2 x" is preserved!
  const packSpec = extractPackSpecFromLabel(unitLabel)
  let before = rawBefore
  if (packSpec) {
    const trailSizeRe = new RegExp(
      `\\s*${escapeRe(String(packSpec.val))}\\s*${UNIT_SIZE_ALT}\\s*(?:${COUNT_NOUN_ALT}\\s*(?:of\\s*)?)?$`,
      'iu',
    )
    before = before.replace(trailSizeRe, '').trim()
  }
  // Strip optional short format/ruling descriptors sitting between count and noun (e.g. "30 A5 notebooks", "३० ए५ वह्या").
  before = before.replace(/\s+(?:a4|a5|a3|ए4|ए5|ए3|ruled|रेघी|plain|blank|spiral)\s*$/iu, '').trim()
  if (/^(?:a4|a5|a3|ए4|ए5|ए3|ruled|रेघी|plain|blank|spiral)$/iu.test(before)) {
    before = ''
  }

  // Explicit multiplier/count right before the item or stripped pack size ("2 x", "3 packs of", "30", "दोन")
  const mMult = new RegExp(
    `(?:^|[\\s,])(\\d+(?:\\.\\d+)?|${NUM_WORD_ALT})\\s*(?:${COUNT_NOUN_ALT}(?:\\s+of)?|of)?\\s*(?:(?:a4|a5|ए4|ए5|ruled|रेघी)\\s+)?$`,
    'iu',
  ).exec(before)
  if (mMult) {
    const raw = mMult[1].toLowerCase()
    if (raw.includes('.')) {
      return { qty: null, ambiguous: `Decimal quantity (${raw}) — please choose whole catalogue units.` }
    }
    const val = /^\d+$/.test(raw) ? Number(raw) : (WORD_NUM[raw] ?? null)
    if (val === null || val <= 0) {
      return { qty: null, ambiguous: 'Quantity must be at least 1 whole unit.' }
    }
    if (val > MAX_ENQUIRY_QTY) {
      return {
        qty: null,
        ambiguous: `Quantity (${val}) exceeds the enquiry limit. Please request at most 9,999 packs.`,
      }
    }
    return { qty: val }
  }
  if (matchEnd !== undefined) {
    const trail = parseTrailingCount(segment, matchEnd)
    if (trail.ambiguous) return trail
    if (trail.qty !== null) return trail
  }
  return { qty: 1 }
}

function isCartonOrBulkTerm(v: CatalogVariantDTO): boolean {
  return (
    /carton|box|bulk|pack of\s+\d+/i.test(v.unit_label) ||
    (v.aliases ?? []).some((a) => /carton|pack/i.test(a))
  )
}

function productGroupKey(v: CatalogVariantDTO): string {
  return v.product_id || v.name_en.trim().toLowerCase()
}

type CandidateHit = {
  variant: CatalogVariantDTO
  seg: string
  segIdx: number
  term: string
  start: number
  end: number
  spanLen: number
  isExactPackMatch: boolean
}

/**
 * Matches dynamic catalogue variants (SKU >= 10) strictly against accessible
 * DB records without modifying the legacy 10-SKU grocery sample catalog.
 * - Handles singular/plural English terms and Devanagari/Roman aliases.
 * - Separates pack multipliers ("2 x 50 kg cement") from pack weight ("50 kg").
 * - Suppresses shorter generic alias hits subsumed by longer pack-specific hits ("notebook carton").
 * - Never adds both a single unit and a carton for one ambiguous product mention; asks for clarification.
 */
function expandVariantTerms(v: CatalogVariantDTO): string[] {
  const raw = [v.name_en, v.name_mr, v.name_hi, ...(v.aliases ?? [])]
    .map((t) => t?.trim())
    .filter((t): t is string => Boolean(t && t.length >= 3))
  const expanded = new Set<string>(raw)
  if (raw.some((t) => /(?:^|\s)वही(?:\s|$)/u.test(t)) && !isCartonOrBulkTerm(v)) {
    expanded.add('वही')
    expanded.add('वह्या')
    expanded.add('ए5 वह्या')
    expanded.add('ए5 वही')
    expanded.add('कॉपियाँ')
    expanded.add('कॉपियों')
  }
  // Also index base localized name stripped of trailing pack spec (e.g. "बासमती चावल 5 kg" -> "बासमती चावल").
  const trailingPackRe = new RegExp(`\\s*(?:\\([^)]*\\)|\\d+(?:\\.\\d+)?\\s*${UNIT_SIZE_ALT})\\s*$`, 'iu')
  for (const t of raw) {
    const stripped = t.replace(trailingPackRe, '').trim()
    if (stripped.length >= 3) expanded.add(stripped)
    // Also strip trailing ASCII grade/model code after Devanagari noun (e.g. "सिमेंट OPC 53" -> "सिमेंट").
    const devBase = /^([\u0900-\u097F]+(?:\s+[\u0900-\u097F]+)?)\s+[A-Za-z0-9]/.exec(stripped)
    if (devBase && devBase[1].trim().length >= 3) expanded.add(devBase[1].trim())
  }
  return Array.from(expanded)
}

export function matchDynamicCatalogItems(
  text: string,
  catalog: CatalogVariantDTO[],
  excludedSkus: number[] = [],
): DynamicMatchResult {
  const dynamic = catalog.filter((v) => v.sku >= 10 && (v.item_kind ?? 'product') === 'product')
  if (!dynamic.length) {
    return {
      items: [],
      ambiguousSkus: [],
      clarifications: [],
      matchedLabels: [],
      matchedSpans: [],
      excludedDynamicSkus: [...excludedSkus].filter((s) => s >= 10),
    }
  }

  const { positive: clauses, negative } = splitPolarity(text)
  // Split after polarity so "without X and Y" still excludes both.
  const positive = clauses.flatMap((c) => c.split(/\s+(?:and|और|आणि|व|&|\+)\s+/iu))
  const negText = negative.join(' ').toLowerCase()
  const excludedSet = new Set(excludedSkus)
  const newlyExcluded = new Set<number>([...excludedSkus].filter((s) => s >= 10))

  // Detect explicit negations of dynamic items
  for (const v of dynamic) {
    const terms = expandVariantTerms(v)
    if (terms.some((term) => buildTermRegex(term).test(negText))) {
      newlyExcluded.add(v.sku)
      excludedSet.add(v.sku)
    }
  }

  // Gather candidate hits per segment
  const hits: CandidateHit[] = []
  for (let segIdx = 0; segIdx < positive.length; segIdx++) {
    // Keep the outer count separate from the carton multiplier.
    const seg = positive[segIdx].replace(/(\b(?:cartons?|boxes?)\s+of)\s+\d+\b/iu, '$1')
    const segNorm = normalizeDigits(seg)
    for (const v of dynamic) {
      if (excludedSet.has(v.sku)) continue
      const terms = expandVariantTerms(v)
      // Pick longest matching term for this variant in this segment
      let best: { term: string; start: number; end: number } | null = null
      for (const term of terms) {
        const re = buildTermRegex(term)
        const m = re.exec(segNorm)
        if (!m) continue
        if (!best || m[0].length > best.end - best.start) {
          best = { term: m[0], start: m.index, end: m.index + m[0].length }
        }
      }
      if (!best) continue
      const packHint =
        /carton|box|कार्टन/iu.test(segNorm) && isCartonOrBulkTerm(v)
          ? true
          : /single|unit|copy|copies|नग/iu.test(segNorm) && !isCartonOrBulkTerm(v)
            ? true
            : false
      hits.push({
        variant: v,
        seg,
        segIdx,
        term: best.term,
        start: best.start,
        end: best.end,
        spanLen: best.end - best.start,
        isExactPackMatch: packHint,
      })
    }
  }

  const items: { sku: number; qty: number }[] = []
  const ambiguousSkus: number[] = []
  const clarifications: string[] = []
  const matchedLabels: string[] = []
  const matchedSpans: string[] = []
  const seenSkus = new Set<number>()

  // Group hits by (segment, product family) so one phrase never emits both single AND carton!
  const byFamily = new Map<string, CandidateHit[]>()
  for (const h of hits) {
    const key = `${h.segIdx}::${productGroupKey(h.variant)}`
    const list = byFamily.get(key) ?? []
    list.push(h)
    byFamily.set(key, list)
  }

  for (const groupHits of byFamily.values()) {
    let selected: CandidateHit[] = groupHits

    // 1. If a longer pack-specific phrase subsumes a shorter generic alias (e.g. "notebook carton" vs "notebook"), keep ONLY the longer match!
    if (selected.length > 1) {
      const maxSpan = Math.max(...selected.map((h) => h.spanLen))
      const longestOnly = selected.filter((h) => h.spanLen === maxSpan)
      const subsumed = selected.some(
        (other) =>
          other.spanLen < maxSpan &&
          longestOnly.some((lng) => other.start >= lng.start && other.end <= lng.end),
      )
      if (subsumed || longestOnly.length < selected.length) {
        selected = longestOnly
      }
    }

    // The base alias may exist only on singles. Resolve an explicit carton
    // against the entire accessible family, never by silently using singles.
    const base = selected[0]
    const phrase = positive[base.segIdx]
    const carton = /(?:\b(?:cartons?|boxes?)\b|कार्टन)(?:\s+of\s+(\d+))?/iu.exec(phrase)
    if (carton) {
      const candidates = dynamic.filter((v) => {
        if (excludedSet.has(v.sku) || productGroupKey(v) !== productGroupKey(base.variant)) return false
        if (!/carton|box|कार्टन/iu.test(v.unit_label) && !v.attributes?.pack_multiplier) return false
        const size =
          v.attributes?.units_per_carton ??
          v.attributes?.pack_multiplier ??
          /(?:carton|box)\s+of\s+(\d+)/iu.exec(v.unit_label)?.[1]
        return !carton[1] || Number(size) === Number(carton[1])
      })
      if (!candidates.length) {
        ambiguousSkus.push(base.variant.sku)
        clarifications.push('Please confirm the carton size for ' + base.variant.name_en + '.')
        continue
      }
      selected = candidates.map((variant) => ({ ...base, variant }))
    } else if (selected.length > 1 && selected.some((h) => h.isExactPackMatch)) {
      selected = selected.filter((h) => h.isExactPackMatch)
    }

    // 3. If still multiple variants of the same product match (e.g. "2 A5 ruled notebook"),
    //    do NOT silently add both! Prefer explicit single-unit only when user did NOT say carton/pack?
    //    Zero-guessing rule: ask which pack size the buyer wants!
    if (selected.length > 1) {
      const labels = selected.map((h) => `"${h.variant.unit_label}" (SKU ${h.variant.sku})`)
      for (const h of selected) ambiguousSkus.push(h.variant.sku)
      matchedSpans.push(...selected.map((h) => h.term))
      clarifications.push(
        `Which pack of ${selected[0].variant.name_en} do you need: ${labels.join(' or ')}?`,
      )
      continue
    }

    const hit = selected[0]
    const v = hit.variant
    matchedSpans.push(hit.term)

    // Check explicit weight/volume/page mismatches against the catalogue unit label
    const segNorm = normalizeDigits(hit.seg)
    const reqUnitMatch = new RegExp(
      `(\\d+(?:\\.\\d+)?)\\s*(${UNIT_SIZE_ALT})(?![\\p{L}\\p{M}])`,
      'iu',
    ).exec(segNorm)
    const packSpec = extractPackSpecFromLabel(v.unit_label)
    if (reqUnitMatch && packSpec) {
      const reqVal = Number(reqUnitMatch[1])
      const reqU = reqUnitMatch[2].toLowerCase()
      const matchesPack = Math.abs(reqVal - packSpec.val) < 0.001 && unitsCompatible(reqU, packSpec.unit)
      if (!matchesPack) {
        ambiguousSkus.push(v.sku)
        clarifications.push(
          `Requested ${reqUnitMatch[0]} for ${v.name_en}, but catalogue pack is "${v.unit_label}". Please confirm pack count.`,
        )
        continue
      }
    }

    const count = parseLeadingCount(hit.seg, hit.start, v.unit_label, hit.end)
    if (count.ambiguous) {
      ambiguousSkus.push(v.sku)
      clarifications.push(`${v.name_en} (${v.unit_label}): ${count.ambiguous}`)
    } else if (count.qty && !seenSkus.has(v.sku)) {
      items.push({ sku: v.sku, qty: count.qty })
      matchedLabels.push(`${v.name_en} (${v.unit_label})`)
      seenSkus.add(v.sku)
    }
  }

  return {
    items,
    ambiguousSkus: Array.from(new Set(ambiguousSkus)),
    clarifications,
    matchedLabels,
    matchedSpans: Array.from(new Set(matchedSpans)),
    excludedDynamicSkus: Array.from(newlyExcluded),
  }
}
