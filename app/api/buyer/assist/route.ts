import { MAX_ENQUIRY_QTY, MAX_CHECKOUT_LINES } from '../../../../lib/checkout-limits'
import { z } from 'zod'
import { getAuthContext, getCatalogVariants } from '../../../../lib/dal'
import { getInterpretMaxAttempts, isSarvamDisabled } from '../../../../lib/config'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import { buildStageAccounting } from '../../../../lib/provider-usage'
import { validateDraft, type Draft, type Lang } from '../../../../lib/market'
import { interpret, speak, transcribe } from '../../../../lib/sarvam'
import { simulateInterpret } from '../../../../lib/simulated-sarvam'
import { applyAssistGuards, ITEM_PATTERNS, GENERIC_TEA_RE } from '../../../../lib/buyer-assist-guard'
import { matchDynamicCatalogItems } from '../../../../lib/dynamic-catalog-assist'
import type { CatalogVariantDTO } from '../../../../lib/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const assistTextSchema = z.object({
  action: z.enum(['interpret', 'speak']).optional().default('interpret'),
  text: z.string().trim().min(1, 'Enter 1–650 characters.').max(650),
  lang: z.enum(['mr-IN', 'hi-IN', 'en-IN']).optional(),
  excludedSkus: z.array(z.number().int().min(0).max(999_999)).max(MAX_CHECKOUT_LINES).optional().default([]),
  previous: z
    .object({
      language: z.enum(['mr-IN', 'hi-IN', 'en-IN']),
      question: z.string().max(350),
      items: z
        .array(
          z.object({
            sku: z.number().int().min(0).max(999_999),
            qty: z.number().int().min(1).max(MAX_ENQUIRY_QTY),
          }),
        )
        .max(MAX_CHECKOUT_LINES),
    })
    .nullable()
    .optional(),
})

function safeValidatePrev(previous: Draft | null | undefined): Draft | null {
  if (!previous) return null
  const hasDynamic = previous.items.some((i) => i.sku >= 10)
  if (!hasDynamic) return validateDraft(previous)
  return previous
}

function mentionsLegacyGrocery(text: string): boolean {
  return (
    ITEM_PATTERNS.some((p) => p.terms.test(text)) ||
    GENERIC_TEA_RE.test(text) ||
    /\b(?:salad|bhaji|aloo|matar|sabzi|dinner|meal)\b|भाजी|सॅलड|सलाद/iu.test(text)
  )
}

function mergeItems(
  prevDynamic: { sku: number; qty: number }[],
  newDynamic: { sku: number; qty: number }[],
  legacyItems: { sku: number; qty: number }[],
  excludedSet: Set<number>,
): { sku: number; qty: number }[] {
  const bySku = new Map<number, number>()
  for (const it of prevDynamic) {
    if (!excludedSet.has(it.sku)) bySku.set(it.sku, it.qty)
  }
  for (const it of newDynamic) {
    if (!excludedSet.has(it.sku)) bySku.set(it.sku, it.qty)
  }
  for (const it of legacyItems) {
    if (!excludedSet.has(it.sku)) bySku.set(it.sku, it.qty)
  }
  return Array.from(bySku.entries())
    .map(([sku, qty]) => ({ sku, qty }))
    .sort((a, b) => a.sku - b.sku)
}

function buildGuidance(
  lang: Lang,
  mergedItems: { sku: number; qty: number }[],
  clarifications: string[],
  unsupported: string[],
  catalog: CatalogVariantDTO[],
): string {
  const parts: string[] = []
  if (clarifications.length) parts.push(...clarifications)
  if (unsupported.length) {
    parts.push(`Not found in your accessible catalogue: ${unsupported.join(', ')}.`)
  }
  if (!parts.length && mergedItems.length) {
    const names = mergedItems
      .map((it) => {
        const v = catalog.find((c) => c.sku === it.sku)
        return v ? `${it.qty} × ${v.name_en} (${v.unit_label})` : `${it.qty} × SKU ${it.sku}`
      })
      .join(', ')
    parts.push(
      lang === 'mr-IN'
        ? `तपासून लागू करा: ${names}.`
        : lang === 'hi-IN'
          ? `जाँच कर लागू करें: ${names}.`
          : `Review before applying: ${names}.`,
    )
  }
  if (!parts.length) {
    parts.push(
      lang === 'mr-IN'
        ? 'कोणतीही जुळणारी वस्तू सापडली नाही. कृपया नाव किंवा प्रमाण स्पष्ट करा.'
        : lang === 'hi-IN'
          ? 'कोई मिलती वस्तु नहीं मिली। कृपया नाम या मात्रा स्पष्ट करें।'
          : 'No matching catalogue item found. Try a product name like notebook, cement, paneer or oil.',
    )
  }
  return parts.join(' ')
}

/**
 * Authenticated buyer voice / meal-request assistant endpoint.
 * - Enforces server-controlled attempt cap (`SAMATVA_TRIAL_SINGLE_ATTEMPT=1`); client
 *   payload fields cannot increase maxAttempts.
 * - Resolves dynamic catalogue SKUs (>= 10) alongside grocery SKUs (0–9), preserving
 *   untouched dynamic lines and explicit exclusions across follow-up edits.
 */
export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'buyer:assist', 30, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  const disabled = isSarvamDisabled()
  const apiKey = process.env.SARVAM_API_KEY?.trim()
  const liveReady = !disabled && Boolean(apiKey)

  try {
    const contentType = req.headers.get('content-type') || ''

    if (contentType.startsWith('multipart/form-data')) {
      const len = Number(req.headers.get('content-length'))
      if (!len || len > 2_000_000) return jsonNoStore({ error: 'Use a short recording (under 2 MB).' }, 413)
      const form = await req.formData()
      const file = form.get('clip')
      if (
        !(file instanceof File) ||
        !file.size ||
        file.size > 2_000_000 ||
        !/^audio\/(webm|mp4|ogg|wav|mpeg)/.test(file.type)
      ) {
        return jsonNoStore({ error: 'Unsupported audio recording format.' }, 400)
      }
      if (!liveReady || !apiKey) {
        return jsonNoStore(
          {
            error:
              'Simulated mode · Live microphone transcription is disabled (zero credits). Tap a Marathi/Hindi/English prompt or type your request below.',
            providerMode: 'simulated',
            code: 'AUDIO_DISABLED_IN_SIMULATION',
            providerAccounting: buildStageAccounting('transcribe', 'disabled', getInterpretMaxAttempts(), 0),
          },
          503,
        )
      }
      const transcript = await transcribe(apiKey, file)
      return jsonNoStore({
        text: transcript,
        providerMode: 'live',
        providerAccounting: buildStageAccounting('transcribe', 'live', 1, 1),
      })
    }

    const body = await readJsonBody(req, 16_000)
    const parsed = assistTextSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid assistant request.' }, 400)
    }

    const { action, text, lang, previous, excludedSkus } = parsed.data

    if (action === 'speak') {
      const targetLang: Lang = lang ?? 'mr-IN'
      if (!liveReady || !apiKey) {
        return jsonNoStore({
          audio: null,
          text,
          lang: targetLang,
          providerMode: 'simulated',
          providerLabel: 'Simulated read-aloud (Sarvam Bulbul v3 disabled — zero credits)',
          providerAccounting: buildStageAccounting('speak', 'simulated', 1, 0),
        })
      }
      const audio = await speak(apiKey, text, targetLang)
      return jsonNoStore({
        audio,
        text,
        lang: targetLang,
        providerMode: 'live',
        providerLabel: 'Sarvam Bulbul v3',
        providerAccounting: buildStageAccounting('speak', 'live', 1, 1),
      })
    }

    const validatedPrev: Draft | null = safeValidatePrev(previous)
    const prevDynamic = validatedPrev ? validatedPrev.items.filter((i) => i.sku >= 10) : []
    const prevLegacy = validatedPrev ? validatedPrev.items.filter((i) => i.sku < 10) : []
    const maxAttempts = getInterpretMaxAttempts()
    const accessibleCatalog: CatalogVariantDTO[] = await getCatalogVariants(auth.ctx.supabase).catch(() => [])
    const targetLang: Lang = lang ?? validatedPrev?.language ?? 'en-IN'

    if (!liveReady || !apiKey) {
      const dyn = matchDynamicCatalogItems(text, accessibleCatalog, excludedSkus)
      const hasLegacyText = mentionsLegacyGrocery(text)
      const hasPrevLegacy = prevLegacy.length > 0
      const dynamicEdit = dyn.items.length > 0 || dyn.ambiguousSkus.length > 0 ||
        dyn.excludedDynamicSkus.some(sku => !excludedSkus.includes(sku))
      const onlyDynamicHit = dynamicEdit && !hasLegacyText

      const sim = onlyDynamicHit
        ? {
            draft: { language: targetLang, question: '', items: prevLegacy },
            excludedSkus: [...excludedSkus],
            unsupportedItems: [] as string[],
            ambiguousSkus: [] as number[],
            supported: true,
            providerMode: 'simulated' as const,
            providerLabel: 'Simulated provider · catalogue match (zero credits)',
          }
        : simulateInterpret(
            text,
            hasPrevLegacy ? { language: targetLang, question: '', items: prevLegacy } : null,
            excludedSkus.filter((s) => s < 10),
            lang,
          )

      const mergedExcluded = Array.from(
        new Set([...sim.excludedSkus, ...dyn.excludedDynamicSkus]),
      )
      const excludedSet = new Set(mergedExcluded)
      const mergedItems = mergeItems(prevDynamic, dyn.items, sim.draft.items, excludedSet)
      const mergedAmbiguous = Array.from(new Set([...sim.ambiguousSkus, ...dyn.ambiguousSkus]))

      // Remove false "unsupported" flags for terms actually resolved by accessible dynamic variants (e.g. "Rice / तांदूळ").
      const dynWords = dyn.matchedSpans.map((s) => s.toLowerCase())
      const filteredUnsupported = sim.unsupportedItems.filter(
        (u) => !dynWords.some((w) => u.toLowerCase().includes(w) || w.includes(u.toLowerCase().split('/')[0].trim())),
      )

      const finalQuestion =
        hasLegacyText && !dynamicEdit && !prevDynamic.length
          ? sim.draft.question
          : buildGuidance(
              sim.draft.language,
              mergedItems,
              [
                ...dyn.clarifications,
                ...(!onlyDynamicHit && sim.draft.question && (!sim.supported || sim.ambiguousSkus.length)
                  ? [sim.draft.question] : []),
              ],
              filteredUnsupported,
              accessibleCatalog,
            )

      return jsonNoStore({
        draft: {
          language: sim.draft.language,
          items: mergedItems,
          question: finalQuestion,
        },
        excludedSkus: mergedExcluded,
        unsupportedItems: filteredUnsupported,
        ambiguousSkus: mergedAmbiguous,
        dynamicMatches: dyn.matchedLabels,
        supported: mergedItems.length > 0 || mergedAmbiguous.length > 0 ? true : sim.supported,
        providerMode: 'simulated',
        providerLabel: sim.providerLabel,
        providerAccounting: buildStageAccounting('interpret', 'simulated', maxAttempts, 0),
      })
    }

    let attemptsUsed = 0
    const rawDraft = await interpret(
      apiKey,
      text,
      prevLegacy.length ? { language: targetLang, question: '', items: prevLegacy } : null,
      lang,
      {
        maxAttempts,
        onAttempt: (n) => {
          attemptsUsed = n
        },
      },
    )
    const guarded = applyAssistGuards(text, rawDraft, excludedSkus.filter((s) => s < 10), lang)
    const dyn = matchDynamicCatalogItems(text, accessibleCatalog, [...guarded.excludedSkus, ...excludedSkus.filter((s) => s >= 10)])
    const mergedExcluded = Array.from(new Set([...guarded.excludedSkus, ...dyn.excludedDynamicSkus]))
    const excludedSet = new Set(mergedExcluded)
    const mergedItems = mergeItems(prevDynamic, dyn.items, guarded.draft.items, excludedSet)
    const dynWords = dyn.matchedSpans.map((s) => s.toLowerCase())
    const filteredUnsupported = guarded.unsupportedItems.filter(
      (u) => !dynWords.some((w) => u.toLowerCase().includes(w) || w.includes(u.toLowerCase().split('/')[0].trim())),
    )

    return jsonNoStore({
      draft: {
        ...guarded.draft,
        items: mergedItems,
        question: buildGuidance(
          guarded.draft.language,
          mergedItems,
          dyn.clarifications.length || dyn.items.length || prevDynamic.length ? dyn.clarifications : guarded.draft.question ? [guarded.draft.question] : [],
          filteredUnsupported,
          accessibleCatalog,
        ),
      },
      excludedSkus: mergedExcluded,
      unsupportedItems: filteredUnsupported,
      ambiguousSkus: Array.from(new Set([...guarded.ambiguousSkus, ...dyn.ambiguousSkus])),
      dynamicMatches: dyn.matchedLabels,
      supported: true,
      providerMode: 'live',
      providerLabel:
        maxAttempts === 1
          ? 'Sarvam 105B (single-attempt trial) · review before applying'
          : 'Sarvam 105B · review before applying',
      providerAccounting: buildStageAccounting('interpret', 'live', maxAttempts, attemptsUsed),
    })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    const detail = e instanceof Error && /^Sarvam \d+$/.test(e.message) ? ` (${e.message})` : ''
    return jsonNoStore(
      {
        error: `Could not process that request${detail}. Edit your basket manually or try again.`,
      },
      502,
    )
  }
}
