import { occasionSchema } from './plan-context.ts'
// Shared, typed multi-intent request draft model and deterministic resolver for Phase 6B.
// Keeps provider extraction separate from catalogue resolution, money, dates, and permissions.
// Same logic drives typed input, editable speech transcripts, and reviewed corrections.

import { z } from 'zod'
import { MAX_CHECKOUT_QTY, MAX_ENQUIRY_QTY } from './checkout-limits.ts'
import { normalizeDigits, splitPolarity, ITEM_PATTERNS, GENERIC_TEA_RE } from './buyer-assist-guard.ts'
import { extractInvoiceReference } from './invoice-lookup.ts'
import { resolveNaturalDateIst, formatIstCalendarDate } from './date-resolve.ts'
import { matchDynamicCatalogItems } from './dynamic-catalog-assist.ts'
import { simulateInterpret } from './simulated-sarvam.ts'
import { products } from './market.ts'
import type { CatalogVariantDTO, ServiceListingDTO } from './types.ts'

export type RequestLang = 'en-IN' | 'hi-IN' | 'mr-IN'

export type GoodsDraftLine = {
  kind: 'goods'
  lineId: string
  sku: number | null
  count: number | null
  requestedPack: string | null
  candidateSkus: number[]
  label: string
  packLabel: string | null
  requestedDate: string | null
  location: string | null
  selectedShopOrgId: string | null
  packChoiceNote: string | null
  overCheckoutLimit: boolean
}

export type ServiceDraftLine = {
  kind: 'service'
  lineId: string
  listingId: string | null
  providerOrgId: string | null
  providerName: string | null
  title: string
  count: number | null
  scopeText: string
  requestedDate: string | null
  location: string | null
}

export type DraftLine = GoodsDraftLine | ServiceDraftLine

export type DraftQuestion = {
  lineId?: string
  field: string
  message: string
  choices?: Array<{ label: string; value: string; sku?: number; count?: number; isoDate?: string }>
}

export type SupplierQuoteDraftPreview = {
  cartons: number
  unitsPerCarton: number
  totalUnits: number
  priceBasis: 'per_unit' | 'per_pack' | 'ambiguous'
  enteredRatePaise: number
  unitRatePaise: number | null
  packRatePaise: number | null
  rateDivisionRemainderPaise?: number
  deliveryFeePaise: number
  goodsSubtotalPaise: number
  deliveredTotalPaise: number
}

export type RequestNextAction = {
  kind:
    | 'choose_variant'
    | 'confirm_date'
    | 'select_shop'
    | 'send_enquiry'
    | 'send_service_enquiry'
    | 'open_market'
    | 'show_tasks'
    | 'open_invoice_balance'
    | 'prefill_supplier_quote'
  lineId?: string
  recordId?: string
  requiresReview: boolean
  label: string
}

export type DraftPendingOp = {
  key: string
  hash: string
  state: 'pending' | 'sent'
  text?: string
}

export function draftLinePayloadHash(
  line: DraftLine,
  sharedDate: string | null,
  sharedLocation: string | null,
): string {
  const reqDate = line.requestedDate ?? sharedDate ?? ''
  const reqLoc = (line.location ?? sharedLocation ?? '').trim().toLowerCase()
  if (line.kind === 'goods') {
    return `g|${line.sku}|${line.count}|${line.selectedShopOrgId}|${reqDate}|${reqLoc}`
  }
  return `s|${line.listingId}|${reqDate}|${reqLoc}|${line.scopeText.trim().toLowerCase()}`
}

/**
 * Preserves operation IDs and states strictly for unchanged lines whose commercial payload
 * hash matches across the correction. Changed or removed lines lose their old entry so they
 * require explicit review and receive a fresh operation ID.
 */
export function reconcileDraftPendingOps(
  sources: Array<Record<string, DraftPendingOp> | undefined>,
  nextDraft: Pick<RequestDraft, 'lines' | 'sharedDate' | 'sharedLocation'>,
): Record<string, DraftPendingOp> {
  const out: Record<string, DraftPendingOp> = {}
  for (const line of nextDraft.lines) {
    const hash = draftLinePayloadHash(line, nextDraft.sharedDate, nextDraft.sharedLocation)
    let chosen: DraftPendingOp | null = null
    for (const src of sources) {
      const candidate = src?.[line.lineId]
      if (!candidate || candidate.hash !== hash) continue
      if (!chosen) {
        chosen = candidate
      } else if (chosen.state === 'pending' && candidate.state === 'sent' && candidate.key === chosen.key) {
        chosen = candidate
      }
    }
    if (chosen) out[line.lineId] = chosen
  }
  return out
}

export const samThreadSchema = z.string().regex(/^[0-9a-f]{32}$/)
// Untrusted conversational context only. No prices, seller IDs or permissions.
export const estimateContextSchema = z.strictObject({
  occasion: occasionSchema.optional(),
  lines: z.array(z.strictObject({
    item: z.string().min(1).max(90),
    qty: z.number().int().min(1).max(10000),
    brand: z.string().max(90).optional(),
  })).min(1).max(10),
  area: z.string().max(80),
  budget: z.number().int().min(0).max(1e10),
})
const samChatSchema = z.object({
  estimate: estimateContextSchema.optional(),
  estimateOnly: z.literal(true).optional(),
  thread: samThreadSchema,
  reply: z.string().max(2400),
})

export type RequestDraft = {
  samChat?: z.infer<typeof samChatSchema>
  id: string
  revision: number
  scope: { workspaceId: string | null; actingAs: string }
  language: RequestLang
  source: 'typed' | 'transcript' | 'reviewed_document'
  originalText: string
  intent:
    | 'greeting'
    | 'commerce_request'
    | 'show_tasks'
    | 'invoice_balance'
    | 'supplier_quote_draft'
    | 'correction'
  lines: DraftLine[]
  exclusions: number[]
  sharedDate: string | null
  sharedLocation: string | null
  questions: DraftQuestion[]
  nextActions: RequestNextAction[]
  changes: string[]
  quoteDraft: SupplierQuoteDraftPreview | null
  pendingOps?: Record<string, DraftPendingOp>
}

export const requestDraftSchema = z.object({
  samChat: samChatSchema.optional(),
  id: z.string().min(1).max(80),
  revision: z.number().int().min(1),
  scope: z.object({
    workspaceId: z.string().uuid().nullable(),
    actingAs: z.enum(['personal', 'sell_retail', 'sell_wholesale', 'service_provider', 'procure']),
  }),
  language: z.enum(['en-IN', 'hi-IN', 'mr-IN']),
  source: z.enum(['typed', 'transcript', 'reviewed_document']),
  originalText: z.string().max(1000),
  intent: z.enum([
    'greeting',
    'commerce_request',
    'show_tasks',
    'invoice_balance',
    'supplier_quote_draft',
    'correction',
  ]),
  lines: z
    .array(
      z.discriminatedUnion('kind', [
        z.object({
          kind: z.literal('goods'),
          lineId: z.string().min(1).max(80),
          sku: z.number().int().min(0).max(999_999).nullable(),
          count: z.number().int().min(1).max(MAX_ENQUIRY_QTY).nullable(),
          requestedPack: z.string().max(80).nullable(),
          candidateSkus: z.array(z.number().int().min(0).max(999_999)).max(12),
          label: z.string().max(160),
          packLabel: z.string().max(80).nullable(),
          requestedDate: z.string().max(20).nullable(),
          location: z.string().max(120).nullable(),
          selectedShopOrgId: z.string().uuid().nullable(),
          packChoiceNote: z.string().max(200).nullable(),
          overCheckoutLimit: z.boolean(),
        }),
        z.object({
          kind: z.literal('service'),
          lineId: z.string().min(1).max(80),
          listingId: z.string().uuid().nullable(),
          providerOrgId: z.string().uuid().nullable(),
          providerName: z.string().max(120).nullable(),
          title: z.string().max(160),
          count: z.number().int().min(1).max(999).nullable(),
          scopeText: z.string().max(300),
          requestedDate: z.string().max(20).nullable(),
          location: z.string().max(120).nullable(),
        }),
      ]),
    )
    .max(20),
  exclusions: z.array(z.number().int().min(0).max(999_999)).max(20),
  sharedDate: z.string().max(20).nullable(),
  sharedLocation: z.string().max(120).nullable(),
  questions: z
    .array(
      z.object({
        lineId: z.string().max(80).optional(),
        field: z.string().max(40),
        message: z.string().max(300),
        choices: z
          .array(
            z.object({
              label: z.string().max(120),
              value: z.string().max(120),
              sku: z.number().int().min(0).max(999_999).optional(),
              count: z.number().int().min(1).max(MAX_ENQUIRY_QTY).optional(),
              isoDate: z.string().max(20).optional(),
            }),
          )
          .max(8)
          .optional(),
      }),
    )
    .max(20),
  nextActions: z
    .array(
      z.object({
        kind: z.enum([
          'choose_variant',
          'confirm_date',
          'select_shop',
          'send_enquiry',
          'send_service_enquiry',
          'open_market',
          'show_tasks',
          'open_invoice_balance',
          'prefill_supplier_quote',
        ]),
        lineId: z.string().max(80).optional(),
        recordId: z.string().max(80).optional(),
        requiresReview: z.boolean(),
        label: z.string().max(160),
      }),
    )
    .max(20),
  changes: z.array(z.string().max(240)).max(20),
  quoteDraft: z
    .object({
      cartons: z.number().int().min(1),
      unitsPerCarton: z.number().int().min(1),
      totalUnits: z.number().int().min(1),
      priceBasis: z.enum(['per_unit', 'per_pack', 'ambiguous']).default('per_unit'),
      enteredRatePaise: z.number().int().min(1).optional(),
      unitRatePaise: z.number().int().min(1).nullable(),
      packRatePaise: z.number().int().min(1).nullable().optional(),
      rateDivisionRemainderPaise: z.number().int().min(0).optional(),
      deliveryFeePaise: z.number().int().min(0),
      goodsSubtotalPaise: z.number().int().min(1),
      deliveredTotalPaise: z.number().int().min(1),
    })
    .transform((q) => ({
      ...q,
      enteredRatePaise: q.enteredRatePaise ?? q.unitRatePaise ?? q.packRatePaise ?? 1,
      packRatePaise: q.packRatePaise ?? (q.priceBasis === 'per_pack' ? (q.enteredRatePaise ?? null) : null),
    }))
    .nullable(),
  pendingOps: z
    .record(
      z.string().max(80),
      z.object({
        key: z.string().min(4).max(128),
        hash: z.string().max(300),
        state: z.enum(['pending', 'sent']),
        text: z.string().max(300).optional(),
      }),
    )
    .optional(),
})

const WORD_NUM_MAP: Record<string, number> = {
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

const KNOWN_AREAS: Array<{ re: RegExp; label: string }> = [
  { re: /\bkothrud\b|कोथरूड|कोथरुड/iu, label: 'Kothrud, Pune' },
  { re: /\bbaner\b|बाणेर/iu, label: 'Baner, Pune' },
  { re: /\bpeth\b|पेठ/iu, label: 'Peth, Pune' },
  { re: /\bshivajinagar\b|शिवाजीनगर/iu, label: 'Shivajinagar, Pune' },
  { re: /\bwarje\b|वारजे/iu, label: 'Warje, Pune' },
]

function detectArea(text: string): string | null {
  for (const a of KNOWN_AREAS) {
    if (a.re.test(text)) return a.label
  }
  return null
}

function parseSmallNumber(raw: string): number | null {
  const norm = normalizeDigits(raw).trim().toLowerCase()
  if (/^\d+$/.test(norm)) return Number(norm)
  return WORD_NUM_MAP[norm] ?? null
}

function localizedVariantName(v: CatalogVariantDTO, lang: RequestLang): string {
  if (lang === 'mr-IN' && v.name_mr) return v.name_mr
  if (lang === 'hi-IN' && v.name_hi) return v.name_hi
  return v.name_en
}

function mentionsLegacyGrocery(text: string): boolean {
  return (
    ITEM_PATTERNS.some((p) => p.terms.test(text)) ||
    GENERIC_TEA_RE.test(text) ||
    /\b(?:salad|bhaji|aloo|matar|sabzi|dinner|meal)\b|भाजी|सॅलड|सलाद/iu.test(text)
  )
}

function detectTasksIntent(text: string): boolean {
  return /\b(?:what\s+needs\s+my\s+approval|pending\s+approvals?|my\s+tasks|needs\s+action)\b|काय\s+मंजूर|मंजूरी|बाकी\s+कामे|क्या\s+मंज़ूर/iu.test(
    text,
  )
}

function detectInvoiceBalanceIntent(text: string): boolean {
  if (extractInvoiceReference(text)) return true
  return /\b(?:still\s+due|open\s+claim|invoice\s+balance|due\s+on\s+(?:this\s+)?invoice|check\s+.+\bbalance)\b|बिलावर\s+बाकी|बिल\s+बाकी|चालान\s+बाकी/iu.test(
    text,
  )
}

export function isQuoteEachAmbiguous(text: string): boolean {
  const norm = normalizeDigits(text)
  const hasPacks = /\b(?:packs?|cartons?|boxes?)\b|पॅक|कार्टन/iu.test(norm)
  const hasBareEach = /\beach\b|प्रत्येकी/iu.test(norm)
  const hasExplicitBasis = /\b(?:per\s+unit|\/unit|per\s+piece|per\s+notebook|per\s+pack|per\s+carton|per\s+box|\/pack|\/carton|\/box|प्रति\s*युनिट|प्रति\s*नग|प्रति\s*पॅक|प्रति\s*कार्टन)\b/iu.test(norm)
  return hasPacks && hasBareEach && !hasExplicitBasis
}

export function applyQuotePriceBasis(
  q: SupplierQuoteDraftPreview,
  basis: 'per_unit' | 'per_pack',
): SupplierQuoteDraftPreview {
  const entered = q.enteredRatePaise
  if (basis === 'per_pack') {
    const goods = q.cartons * entered
    const remainder = entered % q.unitsPerCarton
    return {
      ...q,
      priceBasis: 'per_pack',
      enteredRatePaise: entered,
      packRatePaise: entered,
      unitRatePaise: remainder === 0 ? entered / q.unitsPerCarton : null,
      rateDivisionRemainderPaise: remainder,
      goodsSubtotalPaise: goods,
      deliveredTotalPaise: goods + q.deliveryFeePaise,
    }
  }
  const goods = q.totalUnits * entered
  return {
    ...q,
    priceBasis: 'per_unit',
    enteredRatePaise: entered,
    unitRatePaise: entered,
    packRatePaise: null,
    rateDivisionRemainderPaise: 0,
    goodsSubtotalPaise: goods,
    deliveredTotalPaise: goods + q.deliveryFeePaise,
  }
}

export function parseSupplierQuoteDraftText(text: string): SupplierQuoteDraftPreview | null {
  const norm = normalizeDigits(text)
  if (!/\b(?:quote|rate|deliver|delivery)\b|दर|कोटेशन|डिलिव्हरी/iu.test(norm)) return null

  const rateM =
    /(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?)\s*(?:(?<perpack>per\s+(?:pack|carton|box)|\/(?:pack|carton|box)|प्रति\s*(?:पॅक|कार्टन))|(?<perunit>per\s+(?:unit|piece|notebook)|\/unit|प्रति\s*(?:युनिट|नग))|(?<each>each|प्रत्येकी))/iu.exec(
      norm,
    )
  const packsM =
    /(\d+|one|two|three|four|five|six|seven|eight|nine|ten|एक|दोन|दो|तीन|चार|पाच|पाँच)\s*(?:packs?|cartons?|boxes?|पॅक|कार्टन)\s*(?:of|×|x)\s*(\d+|one|two|three|four|five|six|seven|eight|nine|ten|एक|दोन|दो|तीन|चार|सहा|छह)/iu.exec(
      norm,
    )
  const feeM =
    /(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?)\s*(?:delivery|freight|shipping|डिलिव्हरी)|(?:delivery|freight)\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?)/iu.exec(
      norm,
    )

  if (!rateM || !packsM) return null
  const cartons = parseSmallNumber(packsM[1])
  const unitsPerCarton = parseSmallNumber(packsM[2])
  const enteredRatePaise = Math.round(Number(rateM[1]) * 100)
  const rawFee = feeM ? Number(feeM[1] ?? feeM[2] ?? '0') : 0
  const deliveryFeePaise = Number.isFinite(rawFee) ? Math.round(rawFee * 100) : 0
  if (!cartons || !unitsPerCarton || enteredRatePaise <= 0 || deliveryFeePaise < 0) return null

  const totalUnits = cartons * unitsPerCarton
  const basis: 'per_unit' | 'per_pack' | 'ambiguous' = rateM.groups?.perpack
    ? 'per_pack'
    : rateM.groups?.perunit
      ? 'per_unit'
      : 'ambiguous'

  if (basis === 'per_pack') {
    const goods = cartons * enteredRatePaise
    const remainder = enteredRatePaise % unitsPerCarton
    return {
      cartons,
      unitsPerCarton,
      totalUnits,
      priceBasis: 'per_pack',
      enteredRatePaise,
      unitRatePaise: remainder === 0 ? enteredRatePaise / unitsPerCarton : null,
      packRatePaise: enteredRatePaise,
      rateDivisionRemainderPaise: remainder,
      deliveryFeePaise,
      goodsSubtotalPaise: goods,
      deliveredTotalPaise: goods + deliveryFeePaise,
    }
  }

  const goods = totalUnits * enteredRatePaise
  return {
    cartons,
    unitsPerCarton,
    totalUnits,
    priceBasis: basis,
    enteredRatePaise,
    unitRatePaise: basis === 'per_unit' ? enteredRatePaise : null,
    packRatePaise: null,
    rateDivisionRemainderPaise: 0,
    deliveryFeePaise,
    goodsSubtotalPaise: goods,
    deliveredTotalPaise: goods + deliveryFeePaise,
  }
}

function matchServiceRequests(
  text: string,
  services: ServiceListingDTO[],
): {
  matched: Array<{ listing: ServiceListingDTO | null; title: string; count: number | null; scopeText: string }>
  questions: DraftQuestion[]
} {
  const { positive, negative } = splitPolarity(text)
  const negText = negative.join(' ')
  const posText = normalizeDigits(positive.join(' '))
  const bindingExcluded = /\bbind(?:ings?)?\b|बाइंडिंग|स्पायरल|बांधणी/iu.test(negText)
  const out: Array<{ listing: ServiceListingDTO | null; title: string; count: number | null; scopeText: string }> = []
  const questions: DraftQuestion[] = []

  const hasBinding = !bindingExcluded && /\b(?:spiral\s+bindings?|thermal\s+bindings?|comb\s+bindings?|bindings?|bind)\b|बाइंडिंग|स्पायरल|बांधणी/iu.test(posText)
  const hasLamination = !/\blaminat/iu.test(negText) && /\b(?:laminations?|laminate)\b|लॅमिनेशन|लेमिनेशन/iu.test(posText)

  if (hasBinding) {
    const requestedThermal = /\bthermal\b|थर्मल/iu.test(posText)
    const requestedComb = /\bcomb\b/iu.test(posText)
    const requestedSpiral = /\bspiral\b|स्पायरल/iu.test(posText)

    const svc = requestedThermal
      ? services.find((s) => /\bthermal\b|थर्मल/iu.test(s.title)) ?? null
      : requestedComb
        ? services.find((s) => /\bcomb\b/iu.test(s.title)) ?? null
        : requestedSpiral
          ? services.find((s) => /\bspiral\b|स्पायरल/iu.test(s.title)) ?? null
          : services.find((s) => /\bbind/i.test(`${s.title} ${s.description}`)) ?? null

    // Extract count adjacent to binding or project/report mention
    const countAdj =
      /(\d+|one|two|three|four|five|six|एक|दोन|दो|तीन|चार|पाच|पाँच)\s*(?:spiral\s+|thermal\s+|comb\s+)?(?:bindings?|project(?:s|'s)?|प्रोजेक्ट्स?(?:चं|चे|ची)?|reports?|रिपोर्ट(?:्स)?|copies|sets?|दस्तावेज़|कागदपत्र)/iu.exec(
        posText,
      )
    const countAfter =
      /bindings?\s+(?:for|of)\s+(\d+|one|two|three|four|five|six|एक|दोन|दो|तीन|चार|पाच|पाँच)/iu.exec(
        posText,
      )
    const count = parseSmallNumber(countAdj?.[1] ?? countAfter?.[1] ?? '') ?? null

    if ((requestedThermal || requestedComb) && !svc) {
      const style = requestedThermal ? 'Thermal' : 'Comb'
      out.push({
        listing: null,
        title: `${style} binding`,
        count,
        scopeText: count && count > 0 ? `${style} binding for ${count} report${count === 1 ? '' : 's'}` : `${style} binding request`,
      })
      questions.push({
        field: 'service',
        message: `${style} binding is not currently listed. Choose an available service on Explore or confirm if you want to browse alternatives.`,
      })
    } else {
      const styleLabel = requestedSpiral ? 'Spiral binding' : svc?.title ?? 'Document binding'
      const scopeText =
        count && count > 0
          ? `${styleLabel} for ${count} report${count === 1 ? '' : 's'}`
          : `${styleLabel} request`
      out.push({
        listing: svc,
        title: svc?.title ?? styleLabel,
        count,
        scopeText,
      })
    }
  }

  if (hasLamination) {
    const svc = services.find((s) => /laminat/i.test(s.title)) ?? null
    out.push({
      listing: svc,
      title: svc?.title ?? 'Document lamination',
      count: null,
      scopeText: 'Lamination quote request',
    })
    if (!svc) {
      questions.push({
        field: 'service',
        message: 'Lamination is not currently listed. Check Explore for available services.',
      })
    }
  }

  return { matched: out, questions }
}

/**
 * Checks if a request asks for an exact multiple of an available bulk pack (e.g. "25 kg basmati"
 * when only a "5 kg bag" exists). Returns a clarification proposal instead of silently substituting.
 */
function checkBulkWeightMultiple(
  text: string,
  catalog: CatalogVariantDTO[],
  lang: RequestLang,
): { line: GoodsDraftLine; question: DraftQuestion } | null {
  const norm = normalizeDigits(text)
  const m = /(\d+(?:\.\d+)?)\s*(kg|kgs?|किलो)\s*(?:of\s+)?([a-z\u0900-\u097F]+)/iu.exec(norm)
  if (!m) return null
  const requestedKg = Number(m[1])
  const word = m[3].toLowerCase()
  if (!Number.isFinite(requestedKg) || requestedKg <= 0) return null
  if (/cement|सीमेंट|सिमेंट/i.test(word)) return null // handled directly by cement matcher

  const matched = catalog.filter((v) => {
    if ((v.item_kind ?? 'product') !== 'product' || v.sku < 10) return false
    const bagMatch = /(\d+(?:\.\d+)?)\s*kg\b/i.exec(normalizeDigits(v.unit_label))
    if (!bagMatch) return false
    const haystack = [v.name_en, v.name_mr, v.name_hi, ...(v.aliases ?? [])].join(' ').toLowerCase()
    return haystack.includes(word)
  })
  if (!matched.length) return null

  const v = matched[0]
  const bagKg = Number(/(\d+(?:\.\d+)?)\s*kg\b/i.exec(normalizeDigits(v.unit_label))![1])
  if (Math.abs(requestedKg - bagKg) < 0.001) return null // exact pack already matches

  const ratio = requestedKg / bagKg
  if (Math.abs(ratio - Math.round(ratio)) < 0.001 && Math.round(ratio) >= 2 && Math.round(ratio) <= MAX_ENQUIRY_QTY) {
    const packs = Math.round(ratio)
    const name = localizedVariantName(v, lang)
    const lineId = `goods-sku-${v.sku}`
    const packChoiceNote = `${packs} × ${v.unit_label} (${requestedKg} kg total)`
    return {
      line: {
        kind: 'goods',
        lineId,
        sku: null,
        count: packs,
        requestedPack: `${requestedKg} kg`,
        candidateSkus: [v.sku],
        label: name,
        packLabel: v.unit_label,
        requestedDate: null,
        location: null,
        selectedShopOrgId: null,
        packChoiceNote,
        overCheckoutLimit: packs > MAX_CHECKOUT_QTY,
      },
      question: {
        lineId,
        field: 'pack',
        message:
          lang === 'mr-IN'
            ? `${requestedKg} किलोसाठी ${packChoiceNote} घ्यायचे का?`
            : lang === 'hi-IN'
              ? `${requestedKg} किलो के लिए क्या ${packChoiceNote} चुनें?`
              : `Confirm pack choice for ${requestedKg} kg ${name}: ${packChoiceNote}?`,
        choices: [{ label: `Confirm ${packChoiceNote}`, value: `sku:${v.sku}:count:${packs}`, sku: v.sku, count: packs }],
      },
    }
  }
  return null
}

function isPureCorrection(text: string, previous: RequestDraft | null): boolean {
  if (!previous || previous.lines.length === 0) return false
  return /\b(?:make\s+(?:that|it|the)|change|instead|remove|drop|delete|keep|without|update)\b|ऐवजी|काढा|बदला|करा|कर|ठेवा|करो|करें|रखें|के\s+बजाय|हटा|बदलें|नको|नाही/iu.test(
    text,
  )
}

function applyCorrectionToDraft(
  text: string,
  previous: RequestDraft,
  catalog: CatalogVariantDTO[],
  lang: RequestLang,
  now: Date,
): RequestDraft {
  const norm = normalizeDigits(text)
  const changes: string[] = []
  const questions: DraftQuestion[] = []
  let lines = previous.lines.map((l) => ({ ...l }))
  let sharedDate = previous.sharedDate

  // Date change: "Send it tomorrow instead"
  const dateRes = resolveNaturalDateIst(norm, now, lang)
  if (dateRes.rawMention) {
    if (dateRes.ambiguous) {
      questions.push({
        field: 'date',
        message:
          lang === 'mr-IN'
            ? `“${dateRes.rawMention}” म्हणजे नक्की कोणती तारीख?`
            : lang === 'hi-IN'
              ? `“${dateRes.rawMention}” से आपका मतलब किस तारीख़ से है?`
              : `Which exact calendar date do you mean for “${dateRes.rawMention}”?`,
        choices: dateRes.candidates.map((c) => ({ label: c.label, value: c.iso, isoDate: c.iso })),
      })
    } else if (dateRes.isoDate) {
      if (lines.length > 1 && /\b(?:it|that)\b/i.test(norm)) {
        questions.push({
          field: 'date',
          message: `Move which request to ${formatIstCalendarDate(dateRes.isoDate, lang)}?`,
          choices: lines.map((l) => ({
            label: l.kind === 'goods' ? l.label : l.title,
            value: `date:${l.lineId}:${dateRes.isoDate}`,
          })),
        })
      } else {
        sharedDate = dateRes.isoDate
        lines = lines.map((l) => ({ ...l, requestedDate: dateRes.isoDate }))
        changes.push(`Updated date to ${formatIstCalendarDate(dateRes.isoDate, lang)}.`)
      }
    }
  }

  // Remove service line ("remove binding" / "keep the notebooks, remove binding" / "बाइंडिंग नको")
  if (/\b(?:remove|drop|delete|no)\b|काढा|हटा|नको|नाही/iu.test(norm) && /bind|बाइंडिंग|स्पायरल/iu.test(norm)) {
    const beforeLen = lines.length
    lines = lines.filter((l) => !(l.kind === 'service' && /bind|बाइंडिंग|स्पायरल/iu.test(l.title)))
    if (lines.length < beforeLen) {
      changes.push(
        lang === 'mr-IN'
          ? 'बाइंडिंग विनंती काढली. इतर वस्तू तशाच ठेवल्या आहेत.'
          : lang === 'hi-IN'
            ? 'बाइंडिंग अनुरोध हटाया गया। बाकी वस्तुएँ वैसी ही हैं।'
            : 'Removed binding request. Goods lines are unchanged.',
      )
    }
  }

  // Update quantity:
  // - English: "make notebooks 24", "change notebooks to 24", "make that 24"
  // - Marathi/Hindi instead-form: "30 ऐवजी 24 वह्या", "30 के बजाय 24 कॉपियाँ"
  // - Marathi/Hindi SOV imperative: "वह्या २४ करा", "कॉपियाँ 24 करें", "notebooks 24 करा"
  const qtyChangeEn =
    /(?:make|change|set)\s+(?:that|it|the\s+([a-z\u0900-\u097F]+)|([a-z\u0900-\u097F]+))\s+(?:to\s+)?(\d+)/iu.exec(
      norm,
    )
  const qtyInstead = /(\d+)\s*(?:ऐवजी|के\s*बजाय)\s*(\d+)\s*([a-z\u0900-\u097F]+)?/iu.exec(norm)
  const qtySov = /([a-z\u0900-\u097F]+)\s+(\d+)\s*(?:करा|कर|करो|करें|बदला|बदलें|ठेवा|रखें)/iu.exec(norm)

  let targetWord = ''
  let newQty: number | null = null
  if (qtyInstead) {
    targetWord = (qtyInstead[3] ?? '').toLowerCase()
    newQty = Number(qtyInstead[2])
  } else if (qtyChangeEn) {
    targetWord = (qtyChangeEn[1] ?? qtyChangeEn[2] ?? '').toLowerCase()
    newQty = Number(qtyChangeEn[3])
  } else if (qtySov) {
    targetWord = (qtySov[1] ?? '').toLowerCase()
    newQty = Number(qtySov[2])
  }

  if (newQty !== null) {
    const isGeneric = !targetWord || /^(?:it|that|this|them|ते|हे|वो|ये)$/.test(targetWord)

    if (Number.isInteger(newQty) && newQty >= 1 && newQty <= MAX_ENQUIRY_QTY) {
      if (isGeneric && lines.length > 1) {
        questions.push({
          field: 'count',
          message: `Change which item to ${newQty}?`,
          choices: lines.map((l) => ({
            label: l.kind === 'goods' ? l.label : l.title,
            value: `count:${l.lineId}:${newQty}`,
            count: newQty,
          })),
        })
      } else {
        let matchedOne = false
        lines = lines.map((l) => {
          if (l.kind === 'goods') {
            const hay = `${l.label} ${catalog.find((v) => v.sku === l.sku)?.aliases?.join(' ') ?? ''}`.toLowerCase()
            const matches =
              isGeneric ||
              hay.includes(targetWord) ||
              (targetWord.endsWith('s') && hay.includes(targetWord.slice(0, -1))) ||
              (/वह्या|वही|कॉप|नोटबुक/.test(targetWord) && /notebook|वही|नोटबुक/i.test(hay))
            if (matches) {
              matchedOne = true
              const oldQty = l.count
              changes.push(
                lang === 'mr-IN'
                  ? `${l.label} चे प्रमाण ${oldQty ?? '—'} वरून ${newQty} केले.`
                  : lang === 'hi-IN'
                    ? `${l.label} की मात्रा ${oldQty ?? '—'} से बदलकर ${newQty} की गई।`
                    : `Changed ${l.label} from ${oldQty ?? 'unset'} to ${newQty}.${
                        lines.length > 1 ? ' Other lines are unchanged.' : ''
                      }`,
              )
              return { ...l, count: newQty, overCheckoutLimit: newQty > MAX_CHECKOUT_QTY }
            }
          }
          return l
        })
        if (!matchedOne && lines.length === 1 && lines[0].kind === 'goods') {
          const only = lines[0]
          changes.push(`Changed ${only.label} from ${only.count ?? 'unset'} to ${newQty}.`)
          lines = [{ ...only, count: newQty, overCheckoutLimit: newQty > MAX_CHECKOUT_QTY }]
        }
      }
    }
  }

  const preservedPendingOps = reconcileDraftPendingOps(
    [previous.pendingOps],
    { lines, sharedDate, sharedLocation: previous.sharedLocation },
  )

  return buildDraftEnvelope({
    id: previous.id,
    revision: previous.revision + 1,
    scope: previous.scope,
    language: lang,
    source: previous.source,
    originalText: previous.originalText,
    intent: 'correction',
    lines,
    exclusions: previous.exclusions,
    sharedDate,
    sharedLocation: previous.sharedLocation,
    questions:
      !changes.length && !questions.length
        ? [
            {
              field: 'clarify',
              message:
                lang === 'mr-IN'
                  ? 'बदल स्पष्ट झाला नाही. कृपया कोणत्या वस्तूत काय बदल हवा ते सांगा; सध्याची यादी तशीच ठेवली आहे.'
                  : lang === 'hi-IN'
                    ? 'बदलाव स्पष्ट नहीं हुआ। कृपया बताएँ किस वस्तु में क्या बदलें; वर्तमान सूची वैसी ही है।'
                    : 'Could not apply that change. Your existing draft is preserved — clarify which line or quantity to edit.',
            },
          ]
        : questions,
    changes: changes.length ? changes : [],
    quoteDraft: previous.quoteDraft,
    pendingOps: Object.keys(preservedPendingOps).length > 0 ? preservedPendingOps : undefined,
  })
}

function buildDraftEnvelope(
  base: Omit<RequestDraft, 'nextActions'>,
): RequestDraft {
  const nextActions: RequestNextAction[] = []
  if (base.intent === 'show_tasks') {
    nextActions.push({ kind: 'show_tasks', requiresReview: false, label: 'Open tasks needing you' })
  } else if (base.intent === 'invoice_balance') {
    nextActions.push({ kind: 'open_invoice_balance', requiresReview: false, label: 'Check open claims & invoices' })
  } else if (base.intent === 'supplier_quote_draft' && base.quoteDraft) {
    nextActions.push({
      kind: 'prefill_supplier_quote',
      requiresReview: true,
      label: `Review quote (₹${(base.quoteDraft.deliveredTotalPaise / 100).toFixed(0)} delivered)`,
    })
  } else {
    for (const q of base.questions) {
      if (q.field === 'pack' || q.field === 'variant') {
        nextActions.push({ kind: 'choose_variant', lineId: q.lineId, requiresReview: true, label: 'Choose exact pack' })
      } else if (q.field === 'date') {
        nextActions.push({ kind: 'confirm_date', lineId: q.lineId, requiresReview: true, label: 'Confirm calendar date' })
      }
    }
    for (const l of base.lines) {
      if (l.kind === 'goods' && l.sku !== null && l.count !== null) {
        if (l.sku < 10 && !l.overCheckoutLimit) {
          nextActions.push({ kind: 'open_market', lineId: l.lineId, requiresReview: true, label: `Compare shops for ${l.label}` })
        } else {
          nextActions.push({
            kind: 'send_enquiry',
            lineId: l.lineId,
            requiresReview: true,
            label: `Check availability for ${l.count} × ${l.label}`,
          })
        }
      } else if (l.kind === 'service') {
        nextActions.push({
          kind: 'send_service_enquiry',
          lineId: l.lineId,
          recordId: l.listingId ?? undefined,
          requiresReview: true,
          label: `Request quote: ${l.title}`,
        })
      }
    }
  }
  return { ...base, nextActions }
}

/**
 * Deterministic multi-intent resolver shared across Home, Ask sheet, Explore, and voice transcripts.
 * Never mutates business records, never invents SKUs/totals, never silently substitutes packs.
 */
export function resolveRequestDraft(input: {
  text: string
  language: RequestLang
  source: 'typed' | 'transcript' | 'reviewed_document'
  scope: { workspaceId: string | null; actingAs: string }
  catalog: CatalogVariantDTO[]
  services: ServiceListingDTO[]
  previous?: RequestDraft | null
  draftId?: string
  now?: Date
}): RequestDraft {
  const now = input.now ?? new Date()
  const rawText = input.text.trim()
  const normText = normalizeDigits(rawText)
  const draftId = input.draftId ?? input.previous?.id ?? `draft-${Date.now()}`
  const lang = input.language

  // Only a standalone salutation. "Hi, I need notebooks" still goes to the catalogue.
  const greeting = !input.previous &&
    /^(?:hi+|hey+|hel+o+|hello there|good (?:morning|afternoon|evening)|namaste|namaskar|नमस्ते|नमस्कार|हाय|हैलो|हॅलो)(?:[ ,]+(?:sam|samatva|सॅम|सैम|समत्व))?[\s!.,?।👋]*$/iu.test(rawText)
  if (greeting || detectTasksIntent(rawText)) {
    return buildDraftEnvelope({
      id: draftId,
      revision: (input.previous?.revision ?? 0) + 1,
      scope: input.scope,
      language: lang,
      source: input.source,
      originalText: rawText,
      intent: greeting ? 'greeting' : 'show_tasks',
      lines: [],
      exclusions: [],
      sharedDate: null,
      sharedLocation: null,
      questions: [],
      changes: [],
      quoteDraft: null,
    })
  }

  if (detectInvoiceBalanceIntent(rawText)) {
    return buildDraftEnvelope({
      id: draftId,
      revision: (input.previous?.revision ?? 0) + 1,
      scope: input.scope,
      language: lang,
      source: input.source,
      originalText: rawText,
      intent: 'invoice_balance',
      lines: [],
      exclusions: [],
      sharedDate: null,
      sharedLocation: null,
      questions: [],
      changes: [],
      quoteDraft: null,
    })
  }

  const parsedQuote = parseSupplierQuoteDraftText(rawText)
  if (parsedQuote) {
    const fmt = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
    const packRateGoods = parsedQuote.cartons * parsedQuote.enteredRatePaise
    const packRateTotal = packRateGoods + parsedQuote.deliveryFeePaise
    const unitRateGoods = parsedQuote.totalUnits * parsedQuote.enteredRatePaise
    const unitRateTotal = unitRateGoods + parsedQuote.deliveryFeePaise
    const ambiguousBasis = parsedQuote.priceBasis === 'ambiguous'
    const quoteQuestions: DraftQuestion[] = ambiguousBasis
      ? [
          {
            field: 'price_basis',
            message:
              lang === 'mr-IN'
                ? `“प्रत्येकी ${fmt(parsedQuote.enteredRatePaise)}” म्हणजे प्रति युनिट की प्रति पॅक?`
                : lang === 'hi-IN'
                  ? `“${fmt(parsedQuote.enteredRatePaise)} प्रत्येक” का मतलब प्रति यूनिट है या प्रति पैक?`
                  : `Does ${fmt(parsedQuote.enteredRatePaise)} each mean per unit or per pack of ${parsedQuote.unitsPerCarton}?`,
            choices: [
              {
                label: `Per unit · ${parsedQuote.totalUnits} × ${fmt(parsedQuote.enteredRatePaise)} + ${fmt(parsedQuote.deliveryFeePaise)} = ${fmt(unitRateTotal)}`,
                value: 'basis:unit',
              },
              {
                label: `Per pack · ${parsedQuote.cartons} × ${fmt(parsedQuote.enteredRatePaise)} + ${fmt(parsedQuote.deliveryFeePaise)} = ${fmt(packRateTotal)}`,
                value: 'basis:pack',
              },
            ],
          },
        ]
      : []
    return buildDraftEnvelope({
      id: draftId,
      revision: (input.previous?.revision ?? 0) + 1,
      scope: input.scope,
      language: lang,
      source: input.source,
      originalText: rawText,
      intent: 'supplier_quote_draft',
      lines: [],
      exclusions: [],
      sharedDate: null,
      sharedLocation: null,
      questions: quoteQuestions,
      changes: [],
      quoteDraft: parsedQuote,
    })
  }

  if (isPureCorrection(rawText, input.previous ?? null) && input.previous) {
    return applyCorrectionToDraft(rawText, input.previous, input.catalog, lang, now)
  }

  const dateRes = resolveNaturalDateIst(normText, now, lang)
  const sharedLocation = detectArea(rawText)
  const sharedDate = dateRes.ambiguous ? null : dateRes.isoDate
  const questions: DraftQuestion[] = []
  const lines: DraftLine[] = []
  const exclusions = new Set<number>(input.previous?.exclusions ?? [])

  if (dateRes.ambiguous) {
    questions.push({
      field: 'date',
      message:
        lang === 'mr-IN'
          ? `आज ${dateRes.rawMention} आहे — नक्की कोणती तारीख हवी?`
          : lang === 'hi-IN'
            ? `आज ${dateRes.rawMention} है — कृपया सही तारीख़ चुनें:`
            : `Today is ${dateRes.rawMention} (IST) — confirm which exact calendar date you mean:`,
      choices: dateRes.candidates.map((c) => ({ label: c.label, value: c.iso, isoDate: c.iso })),
    })
  }

  // 1. Check bulk weight multiple (e.g. "25 kg basmati" -> propose 5 x 5 kg bag confirmation)
  const bulkCheck = checkBulkWeightMultiple(normText, input.catalog, lang)
  const bulkHandledSku = bulkCheck?.line.candidateSkus[0] ?? null
  if (bulkCheck) {
    lines.push({ ...bulkCheck.line, requestedDate: sharedDate, location: sharedLocation })
    questions.push(bulkCheck.question)
  }

  // 2. Match dynamic catalogue items (SKU >= 10)
  const dyn = matchDynamicCatalogItems(normText, input.catalog, Array.from(exclusions))
  for (const s of dyn.excludedDynamicSkus) exclusions.add(s)

  for (const it of dyn.items) {
    if (it.sku === bulkHandledSku) continue
    const v = input.catalog.find((c) => c.sku === it.sku)
    if (!v) continue
    lines.push({
      kind: 'goods',
      lineId: `goods-sku-${v.sku}`,
      sku: v.sku,
      count: it.qty,
      requestedPack: v.unit_label,
      candidateSkus: [v.sku],
      label: localizedVariantName(v, lang),
      packLabel: v.unit_label,
      requestedDate: sharedDate,
      location: sharedLocation,
      selectedShopOrgId: null,
      packChoiceNote: null,
      overCheckoutLimit: it.qty > MAX_CHECKOUT_QTY,
    })
  }

  // Handle ambiguous multi-variant dynamic matches (e.g. "30 notebooks" / "2 A5 ruled notebook")
  if (dyn.ambiguousSkus.length > 0 && !(bulkHandledSku && dyn.ambiguousSkus.every((s) => s === bulkHandledSku))) {
    const candidateVars = dyn.ambiguousSkus
      .filter((s) => s !== bulkHandledSku)
      .map((s) => input.catalog.find((c) => c.sku === s))
      .filter((v): v is CatalogVariantDTO => Boolean(v))

    if (candidateVars.length >= 2) {
      const countMatch = /(\d+)\s*(?:x|×)?\s*(?:a5\s+|ruled\s+|notebook|वह्या|वही|कॉप)/iu.exec(normText)
      const parsedCount = countMatch ? Number(countMatch[1]) : 1
      const lineId = `goods-choice-${candidateVars[0].sku}`
      lines.push({
        kind: 'goods',
        lineId,
        sku: null,
        count: parsedCount,
        requestedPack: null,
        candidateSkus: candidateVars.map((v) => v.sku),
        label: localizedVariantName(candidateVars[0], lang),
        packLabel: null,
        requestedDate: sharedDate,
        location: sharedLocation,
        selectedShopOrgId: null,
        packChoiceNote: null,
        overCheckoutLimit: parsedCount > MAX_CHECKOUT_QTY,
      })
      questions.push({
        lineId,
        field: 'variant',
        message:
          dyn.clarifications[0] ??
          `Which pack of ${localizedVariantName(candidateVars[0], lang)} do you need?`,
        choices: candidateVars.map((v) => ({
          label: `${v.unit_label}`,
          value: `sku:${v.sku}`,
          sku: v.sku,
        })),
      })
    } else if (dyn.clarifications.length > 0) {
      for (const c of dyn.clarifications) {
        if (bulkHandledSku && c.toLowerCase().includes('basmati')) continue
        questions.push({ field: 'pack', message: c })
      }
    }
  }

  // 3. Match service listings (e.g., spiral binding for 2 reports; respects exclusions and avoids silent style substitution)
  const svcRes = matchServiceRequests(normText, input.services)
  for (const sq of svcRes.questions) questions.push(sq)
  for (let i = 0; i < svcRes.matched.length; i++) {
    const s = svcRes.matched[i]
    lines.push({
      kind: 'service',
      lineId: `service-${s.listing?.id ?? i}`,
      listingId: s.listing?.id ?? null,
      providerOrgId: s.listing?.provider_org_id ?? null,
      providerName: s.listing?.provider_name ?? null,
      title: s.title,
      count: s.count,
      scopeText: s.scopeText,
      requestedDate: sharedDate,
      location: sharedLocation,
    })
  }

  // 4. Match legacy grocery meal requests (SKU 0–9) when relevant
  if (mentionsLegacyGrocery(rawText)) {
    const sim = simulateInterpret(rawText, null, Array.from(exclusions).filter((s) => s < 10), lang)
    for (const s of sim.excludedSkus) exclusions.add(s)
    for (const it of sim.draft.items) {
      if (exclusions.has(it.sku)) continue
      const v = input.catalog.find((c) => c.sku === it.sku)
      const fallback = products[it.sku]
      lines.push({
        kind: 'goods',
        lineId: `goods-sku-${it.sku}`,
        sku: it.sku,
        count: it.qty,
        requestedPack: v?.unit_label ?? fallback?.[2] ?? null,
        candidateSkus: [it.sku],
        label: v ? localizedVariantName(v, lang) : fallback?.[0] ?? `Item #${it.sku}`,
        packLabel: v?.unit_label ?? fallback?.[2] ?? null,
        requestedDate: sharedDate,
        location: sharedLocation,
        selectedShopOrgId: null,
        packChoiceNote: null,
        overCheckoutLimit: it.qty > MAX_CHECKOUT_QTY,
      })
    }
    if (sim.ambiguousSkus.length > 0 && sim.draft.question) {
      questions.push({ field: 'pack', message: sim.draft.question })
    }
  }

  // Never wipe an existing draft when a follow-up phrase is unclear!
  if (lines.length === 0 && input.previous && input.previous.lines.length > 0) {
    return buildDraftEnvelope({
      ...input.previous,
      revision: input.previous.revision + 1,
      language: lang,
      questions: [
        {
          field: 'clarify',
          message:
            lang === 'mr-IN'
              ? 'तुमचा बदल स्पष्ट झाला नाही. सध्याची विनंती तशीच ठेवली आहे — कृपया कोणती ओळ किंवा संख्या बदलायची ते सांगा.'
              : lang === 'hi-IN'
                ? 'आपका बदलाव स्पष्ट नहीं हुआ। वर्तमान अनुरोध वैसा ही रखा गया है — कृपया बताएँ कि कौन-सी लाइन या मात्रा बदलें।'
                : 'That follow-up was unclear, so your existing draft is unchanged. Clarify which item, date, or quantity to edit.',
        },
      ],
      changes: [],
    })
  }

  if (lines.length === 0 && questions.length === 0) {
    questions.push({
      field: 'item',
      message:
        lang === 'mr-IN'
          ? 'कोणतीही जुळणारी वस्तू किंवा सेवा सापडली नाही. कृपया नाव तपासा किंवा Explore मध्ये पहा.'
          : lang === 'hi-IN'
            ? 'कोई मिलती वस्तु या सेवा नहीं मिली। कृपया नाम बदलें या Explore में देखें।'
            : 'No matching product or service found. Try another wording or browse Explore.',
    })
  }

  return buildDraftEnvelope({
    id: draftId,
    revision: 1,
    scope: input.scope,
    language: lang,
    source: input.source,
    originalText: rawText,
    intent: 'commerce_request',
    lines,
    exclusions: Array.from(exclusions).sort((a, b) => a - b),
    sharedDate,
    sharedLocation,
    questions,
    changes: [],
    quoteDraft: null,
  })
}

export function buildDraftReadbackText(
  draft: RequestDraft,
  catalog: CatalogVariantDTO[],
): string {
  if (draft.intent === 'greeting') {
    if (draft.language === 'hi-IN') return 'नमस्ते! आज मैं आपकी क्या मदद कर सकती हूँ?'
    if (draft.language === 'mr-IN') return 'नमस्कार! आज मी तुम्हाला कशी मदत करू शकते?'
    return 'Hi! What can I help you with today?'
  }
  if (draft.intent === 'supplier_quote_draft' && draft.quoteDraft) {
    const q = draft.quoteDraft
    const fmt = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
    if (q.priceBasis === 'ambiguous') {
      const unitTot = q.totalUnits * q.enteredRatePaise + q.deliveryFeePaise
      const packTot = q.cartons * q.enteredRatePaise + q.deliveryFeePaise
      if (draft.language === 'mr-IN') {
        return `कृपया स्पष्ट करा: ${fmt(q.enteredRatePaise)} प्रत्येकी म्हणजे प्रति युनिट (${fmt(unitTot)}) की प्रति पॅक (${fmt(packTot)})? निवडल्याशिवाय कोट प्रीफिल होणार नाही.`
      }
      if (draft.language === 'hi-IN') {
        return `कृपया स्पष्ट करें: ${fmt(q.enteredRatePaise)} प्रत्येक का मतलब प्रति यूनिट (${fmt(unitTot)}) है या प्रति पैक (${fmt(packTot)})? चुनने से पहले कोट प्रीफिल नहीं होगा।`
      }
      return `Clarify price basis first: does ${fmt(q.enteredRatePaise)} each mean per unit (${fmt(unitTot)} total) or per pack of ${q.unitsPerCarton} (${fmt(packTot)} total)? Nothing has been sent.`
    }
    if (q.priceBasis === 'per_pack') {
      const rateLabel = q.unitRatePaise !== null ? ` (${fmt(q.unitRatePaise)}/unit)` : ' (exact pack rate)'
      if (draft.language === 'mr-IN') {
        return `मसुदा घाऊक कोट: ${q.cartons} पॅक × ${fmt(q.enteredRatePaise)} प्रति पॅक${rateLabel} = ${fmt(q.goodsSubtotalPaise)} माल + ${fmt(q.deliveryFeePaise)} डिलिव्हरी = एकूण ${fmt(q.deliveredTotalPaise)}. काहीही पाठवलेले नाही.`
      }
      if (draft.language === 'hi-IN') {
        return `ड्राफ़्ट थोक कोट: ${q.cartons} पैक × ${fmt(q.enteredRatePaise)} प्रति पैक${rateLabel} = ${fmt(q.goodsSubtotalPaise)} माल + ${fmt(q.deliveryFeePaise)} डिलीवरी = कुल ${fmt(q.deliveredTotalPaise)}। कुछ भेजा नहीं गया है।`
      }
      return `Draft wholesale quote: ${q.cartons} packs of ${q.unitsPerCarton} at ${fmt(q.enteredRatePaise)} per pack${rateLabel} = ${fmt(q.goodsSubtotalPaise)} goods plus ${fmt(q.deliveryFeePaise)} delivery = ${fmt(q.deliveredTotalPaise)} total. Nothing has been sent.`
    }
    const perUnit = q.unitRatePaise ?? q.enteredRatePaise
    if (draft.language === 'mr-IN') {
      return `मसुदा घाऊक कोट: ${q.cartons} पॅक × ${q.unitsPerCarton} (${q.totalUnits} युनिट), ${fmt(perUnit)} प्रति युनिट = ${fmt(q.goodsSubtotalPaise)} माल + ${fmt(q.deliveryFeePaise)} डिलिव्हरी = एकूण ${fmt(q.deliveredTotalPaise)}. काहीही पाठवलेले नाही.`
    }
    if (draft.language === 'hi-IN') {
      return `ड्राफ़्ट थोक कोट: ${q.cartons} पैक × ${q.unitsPerCarton} (${q.totalUnits} यूनिट), ${fmt(perUnit)} प्रति यूनिट = ${fmt(q.goodsSubtotalPaise)} माल + ${fmt(q.deliveryFeePaise)} डिलीवरी = कुल ${fmt(q.deliveredTotalPaise)}। कुछ भेजा नहीं गया है।`
    }
    return `Draft wholesale quote: ${q.cartons} packs of ${q.unitsPerCarton} (${q.totalUnits} units) at ${fmt(perUnit)} per unit = ${fmt(q.goodsSubtotalPaise)} goods plus ${fmt(q.deliveryFeePaise)} delivery = ${fmt(q.deliveredTotalPaise)} total. Nothing has been sent.`
  }
  const parts: string[] = []
  for (const l of draft.lines) {
    if (l.kind === 'goods') {
      const v = l.sku !== null ? catalog.find((c) => c.sku === l.sku) : null
      const name = v ? localizedVariantName(v, draft.language) : l.label
      const pack = v?.unit_label ?? l.packLabel
      parts.push(
        `${l.count ?? '?'} × ${name}${pack ? ` (${pack})` : ''}`,
      )
    } else {
      parts.push(l.scopeText || l.title)
    }
  }
  if (!parts.length) {
    return draft.questions[0]?.message ?? 'No items in this request yet.'
  }
  const dateSuffix = draft.sharedDate ? ` · ${formatIstCalendarDate(draft.sharedDate, draft.language)}` : ''
  const prefix =
    draft.language === 'mr-IN'
      ? 'तपासा: '
      : draft.language === 'hi-IN'
        ? 'जाँच करें: '
        : 'Review: '
  return `${prefix}${parts.join('; ')}${dateSuffix}`
}
