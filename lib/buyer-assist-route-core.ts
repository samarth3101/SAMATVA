// Phase 7A/7B — Shared governed handler for POST /api/buyer/assist.
// EVERY live provider call (transcribe slot A, interpret slot B1, speak slot B2)
// MUST pass through executeGovernedTrialCall + durable ReservationStore.
// Zero direct calls to transcribe()/interpret()/speak() exist in this route!
import { z } from 'zod'
import { MAX_ENQUIRY_QTY, MAX_CHECKOUT_LINES } from './checkout-limits.ts'
import { isSarvamDisabled, isSarvamEnabled } from './config.ts'
import { validateAudioBuffer, MAX_AUDIO_BYTES, MAX_AUDIO_DURATION_SECONDS } from './audio-guard.ts'
import {
  defaultFetchTransport,
  executeGovernedTrialCall,
  sha256Hex,
  type ProviderTransport,
  type ReservationStore,
} from './provider-executor.ts'
import {
  estimateTokensUpperBound,
  formatMicroInr,
  getSlotPlan,
  type TrialManifest,
} from './provider-manifest.ts'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from './http.ts'
import { buildStageAccounting } from './provider-usage.ts'
import { validateDraft, type Draft, type Lang } from './market.ts'
import {
  buildInterpretDynamicRequest,
  buildSpeakRequest,
  buildTranscribeRequest,
  validateDynamicInterpretResponse,
  type DynamicInterpretOutput,
} from './sarvam.ts'
import { simulateInterpret } from './simulated-sarvam.ts'
import { ITEM_PATTERNS, GENERIC_TEA_RE } from './buyer-assist-guard.ts'
import { matchDynamicCatalogItems } from './dynamic-catalog-assist.ts'
import type { CatalogVariantDTO } from './types.ts'

export const MAX_BULBUL_TRIAL_CHARS = 100

const assistTextSchema = z.object({
  action: z.enum(['interpret', 'speak']).optional().default('interpret'),
  optInAssist: z.boolean().optional().default(false),
  text: z.string().trim().min(1, 'Enter 1–650 characters.').max(650),
  lang: z.enum(['mr-IN', 'hi-IN', 'en-IN']).optional(),
  operationKey: z.string().min(8).max(120).optional(),
  draftId: z.string().uuid().nullable().optional(),
  draftRevision: z.number().int().min(1).nullable().optional(),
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

export type BuyerAssistDeps = {
  userId: string
  workspaceOrgId?: string | null
  actingMode?: string
  catalog: CatalogVariantDTO[]
  candidates?: (text:string) => Promise<CatalogVariantDTO[]>
  reservationStore: ReservationStore | null
  manifest?: TrialManifest | null
  slot?: (code: 'A' | 'B1' | 'B2') => TrialManifest
  transport?: ProviderTransport
  operatorActivated?: boolean
  apiKey?: string | null
  environment?: 'local' | 'staging' | 'production'
  now?: Date
  skipRateLimit?: boolean
}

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
  for (const it of prevDynamic) if (!excludedSet.has(it.sku)) bySku.set(it.sku, it.qty)
  for (const it of newDynamic) if (!excludedSet.has(it.sku)) bySku.set(it.sku, it.qty)
  for (const it of legacyItems) if (!excludedSet.has(it.sku)) bySku.set(it.sku, it.qty)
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
        return v ? `${it.qty} × ${v.name_en} (${v.unit_label})` : `${it.qty} × item`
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

// Validate both fresh and saved proposals against the current catalogue.
// A valid SKU alone does not prove the buyer asked for that product or quantity.
function reviewProposal(
  proposal: DynamicInterpretOutput, text: string, lang: Lang, catalog: CatalogVariantDTO[], excluded: number[],
): DynamicInterpretOutput {
  const dynamic = matchDynamicCatalogItems(text, catalog, excluded)
  const grocery = simulateInterpret(text, null, excluded.filter(s => s < 10), lang)
  const exclusions = new Set([...excluded, ...dynamic.excludedDynamicSkus, ...grocery.excludedSkus])
  const matches = new Map([...grocery.draft.items, ...dynamic.items].map(item => [item.sku, item.qty]))
  const seen = new Set<number>()
  const items = proposal.items.filter(({ sku, qty, evidence }) => {
    if (seen.has(sku) || exclusions.has(sku) || matches.get(sku) !== qty ||
        !catalog.some(v => v.sku === sku) || !evidence.trim() ||
        !text.toLowerCase().includes(evidence.toLowerCase())) return false
    seen.add(sku)
    return true
  })
  return {
    language: lang, items, exclusions: [...exclusions],
    question: buildGuidance(lang, items, dynamic.clarifications, [], catalog),
  }
}

export async function handleBuyerAssistRequest(req: Request, deps: BuyerAssistDeps): Promise<Response> {
  if (!deps.skipRateLimit) {
    const blocked = guardMutationRequest(req, 'buyer:assist', 30, 60)
    if (blocked) return blocked
  }

  const disabled = isSarvamDisabled()
  const operatorActivated = deps.operatorActivated ?? (process.env.SAMATVA_TRIAL_ACTIVATED === '1' && isSarvamEnabled())
  const apiKey = deps.apiKey !== undefined ? deps.apiKey : process.env.SARVAM_API_KEY?.trim() ?? null
  const environment = deps.environment ?? 'local'
  const transport = deps.transport ?? defaultFetchTransport()
  const slotA = getSlotPlan('A')!
  const slotB1 = getSlotPlan('B1')!
  const slotB2 = getSlotPlan('B2')!
  const workspaceOrgId = deps.workspaceOrgId ?? null
  const actingMode = deps.actingMode ?? 'personal'

  try {
    const contentType = req.headers.get('content-type') || ''

    // ── Stage A: Governed Audio Transcription ────────────────────────────────
    if (contentType.startsWith('multipart/form-data')) {
      const len = Number(req.headers.get('content-length'))
      if (!len || len > MAX_AUDIO_BYTES + 200_000) {
        return jsonNoStore({ error: 'Use a short recording (12 s max, under 2 MiB).', code: 'AUDIO_TOO_LARGE' }, 413)
      }
      const form = await req.formData()
      const file = form.get('clip')
      const claimedDurRaw = form.get('durationSeconds')
      const claimedDur = typeof claimedDurRaw === 'string' ? Number(claimedDurRaw) : null
      const opKeyRaw = form.get('operationKey')
      const operationKey =
        typeof opKeyRaw === 'string' && opKeyRaw.length >= 8 ? opKeyRaw.slice(0, 120) : `stt-${deps.userId.slice(0, 8)}-${Date.now()}`

      if (!(file instanceof File)) {
        return jsonNoStore({ error: 'Attach a valid audio recording.', code: 'EMPTY_AUDIO' }, 400)
      }
      const audioBytes = new Uint8Array(await file.arrayBuffer())
      const audioCheck = validateAudioBuffer(
        audioBytes,
        file.type,
        Number.isFinite(claimedDur) ? claimedDur : null,
      )
      if (!audioCheck.ok) {
        const status = audioCheck.code === 'AUDIO_TOO_LARGE' ? 413 : 400
        return jsonNoStore({ error: audioCheck.message, code: audioCheck.code }, status)
      }
      const digest = sha256Hex(audioBytes)
      const inputFingerprint = digest.slice(0, 16)

      if (disabled || !operatorActivated || !apiKey) {
        return jsonNoStore(
          {
            error: disabled
              ? 'Simulated mode · Live microphone transcription is disabled (zero credits). Use a sample transcript or type your request below.'
              : 'Live microphone transcription requires explicit operator activation and an approved slot A manifest.',
            providerMode: 'simulated',
            providerProvenance: 'unavailable',
            code: 'AUDIO_DISABLED_IN_SIMULATION',
            inputFingerprint,
            audioCheck: {
              format: audioCheck.detectedFormat,
              sizeBytes: audioCheck.sizeBytes,
              durationSeconds: audioCheck.durationSeconds,
              maxDurationSeconds: MAX_AUDIO_DURATION_SECONDS,
            },
            dryRun: {
              slotCode: slotA.slotCode,
              model: slotA.model,
              estimate: formatMicroInr(slotA.estimatedMicroInr),
              reserve: formatMicroInr(slotA.reserveMicroInr),
            },
            providerAccounting: buildStageAccounting('transcribe', 'disabled', 1, 0, {
              resultLabel: 'unavailable',
              slotCode: 'A',
              model: 'saaras:v4',
              estimatedMicroInr: slotA.estimatedMicroInr,
            }),
          },
          503,
        )
      }

      const governed = await executeGovernedTrialCall<{ transcript: string }>({
        manifest: deps.slot?.('A') ?? deps.manifest ?? null,
        environment,
        operatorActivated,
        apiKey,
        userId: deps.userId,
        workspaceOrgId,
        actingMode,
        stage: 'transcribe',
        model: 'saaras:v4',
        operationKey,
        inputDigest: digest,
        inputUnits: Math.ceil(audioCheck.durationSeconds),
        outputUnits: 0,
        store: deps.reservationStore,
        transport,
        now: deps.now,
        buildRequest: (k) => buildTranscribeRequest(k, file),
        parseSafeResult: async (resp) => {
          const data = await resp.json()
          const transcript = typeof data?.transcript === 'string' ? data.transcript.trim() : ''
          if (!transcript) throw new Error('EMPTY_TRANSCRIPT')
          return { data: { transcript }, safeResultJson: { transcript, chars: transcript.length } }
        },
      })

      if (!governed.ok) {
        return jsonNoStore(
          {
            error: governed.message,
            code: governed.code,
            providerMode: 'unavailable',
            providerProvenance: governed.resultLabel,
            outcomeUnknown: governed.outcomeUnknown,
            inputFingerprint,
            providerAccounting: buildStageAccounting('transcribe', 'disabled', 1, governed.attemptsUsed, {
              resultLabel: governed.resultLabel,
              slotCode: 'A',
              model: 'saaras:v4',
              safeErrorCode: governed.code,
            }),
          },
          governed.code === 'FORBIDDEN_USER' || governed.code === 'FORBIDDEN_WORKSPACE' ? 403 : 503,
        )
      }

      return jsonNoStore({
        text: governed.data.transcript,
        providerMode: governed.resultLabel === 'reused_result' ? 'simulated' : 'live',
        providerProvenance: governed.resultLabel,
        reservationId: governed.reservationId,
        inputFingerprint,
        providerAccounting: buildStageAccounting('transcribe', 'live', 1, governed.attemptsUsed, {
          resultLabel: governed.resultLabel,
          slotCode: 'A',
          model: 'saaras:v4',
          durationMs: governed.durationMs,
          estimatedMicroInr: governed.estimatedMicroInr,
          reservedMicroInr: governed.reservedMicroInr,
        }),
      })
    }

    // ── JSON actions: interpret / speak ─────────────────────────────────────
    const body = await readJsonBody(req, 16_000)
    const parsed = assistTextSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid assistant request.' }, 400)
    }

    const { action, optInAssist, text, lang, previous, excludedSkus, operationKey, draftId, draftRevision } =
      parsed.data

    // ── Stage B2: Governed Readback (strictly capped at 100 chars!) ─────────
    if (action === 'speak') {
      const targetLang: Lang = lang ?? 'mr-IN'
      if (text.length > MAX_BULBUL_TRIAL_CHARS) {
        return jsonNoStore(
          {
            error: `Spoken summary exceeds the ${MAX_BULBUL_TRIAL_CHARS}-character limit for server synthesis. Use text summary or shorten the line.`,
            code: 'TEXT_LIMIT_EXCEEDED',
          },
          400,
        )
      }
      if (disabled || !operatorActivated || !apiKey) {
        return jsonNoStore({
          audio: null,
          text,
          lang: targetLang,
          providerMode: 'simulated',
          providerProvenance: 'simulated_result',
          providerLabel: 'Simulated read-aloud (server speech disabled — zero calls)',
          dryRun: {
            slotCode: slotB2.slotCode,
            model: slotB2.model,
            estimate: formatMicroInr(slotB2.estimatedMicroInr),
            reserve: formatMicroInr(slotB2.reserveMicroInr),
          },
          providerAccounting: buildStageAccounting('speak', 'simulated', 1, 0, {
            resultLabel: 'simulated_result',
            slotCode: 'B2',
            model: 'bulbul:v3',
            estimatedMicroInr: slotB2.estimatedMicroInr,
          }),
        })
      }

      const opKey = operationKey ?? `tts-${deps.userId.slice(0, 8)}-${sha256Hex(text).slice(0, 12)}`
      const governed = await executeGovernedTrialCall<{ audio: string }>({
        manifest: deps.slot?.('B2') ?? deps.manifest ?? null,
        environment,
        operatorActivated,
        apiKey,
        userId: deps.userId,
        workspaceOrgId,
        actingMode,
        stage: 'speak',
        model: 'bulbul:v3',
        operationKey: opKey,
        inputDigest: sha256Hex(`${targetLang}:${text}`),
        inputUnits: text.length,
        outputUnits: 0,
        draftId: draftId ?? null,
        draftRevision: draftRevision ?? null,
        store: deps.reservationStore,
        transport,
        now: deps.now,
        buildRequest: (k) => buildSpeakRequest(k, text, targetLang),
        parseSafeResult: async (resp) => {
          const data = await resp.json()
          const audio = typeof data?.audios?.[0] === 'string' ? data.audios[0] : ''
          if (!audio) throw new Error('MISSING_AUDIO')
          return { data: { audio }, safeResultJson: { audioLength: audio.length, lang: targetLang } }
        },
      })
      if (!governed.ok) {
        return jsonNoStore(
          {
            error: governed.message,
            code: governed.code,
            providerProvenance: governed.resultLabel,
            outcomeUnknown: governed.outcomeUnknown,
            providerAccounting: buildStageAccounting('speak', 'disabled', 1, governed.attemptsUsed, {
              resultLabel: governed.resultLabel,
              slotCode: 'B2',
              model: 'bulbul:v3',
              safeErrorCode: governed.code,
            }),
          },
          503,
        )
      }
      return jsonNoStore({
        audio: governed.data.audio ?? null,
        text,
        lang: targetLang,
        providerMode: governed.resultLabel === 'reused_result' ? 'simulated' : 'live',
        providerProvenance: governed.resultLabel,
        reservationId: governed.reservationId,
        providerLabel: 'Sarvam Bulbul v3',
        providerAccounting: buildStageAccounting('speak', 'live', 1, governed.attemptsUsed, {
          resultLabel: governed.resultLabel,
          slotCode: 'B2',
          model: 'bulbul:v3',
          durationMs: governed.durationMs,
          estimatedMicroInr: governed.estimatedMicroInr,
          reservedMicroInr: governed.reservedMicroInr,
        }),
      })
    }

    // ── Stage B1: Local-first + opt-in governed dynamic 105B interpretation ──
    const validatedPrev: Draft | null = safeValidatePrev(previous)
    const prevDynamic = validatedPrev ? validatedPrev.items.filter((i) => i.sku >= 10) : []
    const prevLegacy = validatedPrev ? validatedPrev.items.filter((i) => i.sku < 10) : []
    const accessibleCatalog = deps.candidates ? await deps.candidates(text) : deps.catalog
    const labels = accessibleCatalog.map(({ sku, name_en, name_hi, name_mr, unit_label }) =>
      ({ sku, name_en, name_hi, name_mr, unit_label }))
    const targetLang: Lang = lang ?? validatedPrev?.language ?? 'en-IN'

    // Opt-in governed live path (never runs automatically unless caller explicitly passes optInAssist=true AND server activates slot B1)
    if (optInAssist && !disabled && operatorActivated && apiKey) {
      const built = buildInterpretDynamicRequest(apiKey, text, accessibleCatalog, targetLang)
      const estTokens = estimateTokensUpperBound(built.serializedSystemAndUser)
      const opKey = operationKey ?? `int-${deps.userId.slice(0, 8)}-${sha256Hex(text).slice(0, 12)}`
      const governed = await executeGovernedTrialCall<DynamicInterpretOutput>({
        manifest: deps.slot?.('B1') ?? deps.manifest ?? null,
        environment,
        operatorActivated,
        apiKey,
        userId: deps.userId,
        workspaceOrgId,
        actingMode,
        stage: 'interpret',
        model: 'sarvam-105b',
        operationKey: opKey,
        inputDigest: sha256Hex(`${targetLang}:${text}`),
        inputUnits: estTokens,
        outputUnits: 400,
        draftId: draftId ?? null,
        draftRevision: draftRevision ?? null,
        store: deps.reservationStore,
        transport,
        now: deps.now,
        buildRequest: () => built.request,
        parseSafeResult: async (resp) => {
          const data = await resp.json()
          const choice = data?.choices?.[0]
          if (!choice?.message?.content || choice.finish_reason === 'length') {
            throw new Error('INVALID_BASKET_RESPONSE')
          }
          const rawJson = JSON.parse(choice.message.content)
          const checked = validateDynamicInterpretResponse(rawJson, built.allowedSkus)
          if (!checked.ok) throw new Error(checked.code)
          const reviewed = reviewProposal(checked.data, text, targetLang, accessibleCatalog, excludedSkus)
          return { data: reviewed, safeResultJson: reviewed }
        },
      })

      if (!governed.ok) {
        return jsonNoStore(
          {
            error: governed.message,
            code: governed.code,
            providerMode: 'unavailable',
            providerProvenance: governed.resultLabel,
            outcomeUnknown: governed.outcomeUnknown,
            providerAccounting: buildStageAccounting('interpret', 'disabled', 1, governed.attemptsUsed, {
              resultLabel: governed.resultLabel,
              slotCode: 'B1',
              model: 'sarvam-105b',
              safeErrorCode: governed.code,
            }),
          },
          governed.code === 'FORBIDDEN_USER' || governed.code === 'FORBIDDEN_WORKSPACE' ? 403 : 503,
        )
      }

      const reviewed = governed.resultLabel === 'reused_result'
        ? reviewProposal(governed.data, text, targetLang, accessibleCatalog, excludedSkus)
        : governed.data
      return jsonNoStore({
        draft: {
          language: reviewed.language,
          items: reviewed.items.map(({ sku, qty }) => ({ sku, qty })),
          question: reviewed.question,
        },
        labels,
        evidence: reviewed.items,
        excludedSkus: reviewed.exclusions,
        unsupportedItems: [],
        ambiguousSkus: [],
        supported: reviewed.items.length > 0,
        providerMode: governed.resultLabel === 'reused_result' ? 'simulated' : 'live',
        providerProvenance: governed.resultLabel,
        reservationId: governed.reservationId,
        providerLabel: 'Sarvam 105B (governed single-attempt) · review before applying',
        providerAccounting: buildStageAccounting('interpret', 'live', 1, governed.attemptsUsed, {
          resultLabel: governed.resultLabel,
          slotCode: 'B1',
          model: 'sarvam-105b',
          durationMs: governed.durationMs,
          estimatedMicroInr: governed.estimatedMicroInr,
          reservedMicroInr: governed.reservedMicroInr,
        }),
      })
    }

    // If caller explicitly clicked "Help interpret" while offline/unactivated, say so honestly with 0 live calls.
    if (optInAssist && (disabled || !operatorActivated || !apiKey)) {
      return jsonNoStore(
        {
          error: 'Optional AI help is turned off in offline mode — answer the question above or edit the text directly.',
          code: 'ASSIST_DISABLED_IN_OFFLINE',
          providerMode: 'unavailable',
          providerProvenance: 'unavailable',
          dryRun: {
            slotCode: slotB1.slotCode,
            model: slotB1.model,
            estimate: formatMicroInr(slotB1.estimatedMicroInr),
            reserve: formatMicroInr(slotB1.reserveMicroInr),
          },
          providerAccounting: buildStageAccounting('interpret', 'disabled', 1, 0, {
            resultLabel: 'unavailable',
            slotCode: 'B1',
            model: 'sarvam-105b',
            estimatedMicroInr: slotB1.estimatedMicroInr,
          }),
        },
        503,
      )
    }

    // Default local deterministic / simulated matching (zero network, zero cost)
    const dyn = matchDynamicCatalogItems(text, accessibleCatalog, excludedSkus)
    const hasLegacyText = mentionsLegacyGrocery(text)
    const hasPrevLegacy = prevLegacy.length > 0
    const dynamicEdit =
      dyn.items.length > 0 ||
      dyn.ambiguousSkus.length > 0 ||
      dyn.excludedDynamicSkus.some((sku) => !excludedSkus.includes(sku))
    const onlyDynamicHit = dynamicEdit && !hasLegacyText

    const sim = onlyDynamicHit
      ? {
          draft: { language: targetLang, question: '', items: prevLegacy },
          excludedSkus: [...excludedSkus],
          unsupportedItems: [] as string[],
          ambiguousSkus: [] as number[],
          supported: true,
          providerMode: 'simulated' as const,
          providerLabel: 'Local catalogue match (zero calls)',
        }
      : simulateInterpret(
          text,
          hasPrevLegacy ? { language: targetLang, question: '', items: prevLegacy } : null,
          excludedSkus.filter((s) => s < 10),
          lang,
        )

    const mergedExcluded = Array.from(new Set([...sim.excludedSkus, ...dyn.excludedDynamicSkus]))
    const excludedSet = new Set(mergedExcluded)
    const mergedItems = mergeItems(prevDynamic, dyn.items, sim.draft.items, excludedSet)
    const mergedAmbiguous = Array.from(new Set([...sim.ambiguousSkus, ...dyn.ambiguousSkus]))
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
                ? [sim.draft.question]
                : []),
            ],
            filteredUnsupported,
            accessibleCatalog,
          )
    const estimatedTokens = estimateTokensUpperBound([
      text,
      ...accessibleCatalog.slice(0, 20).map((v) => `${v.name_en} ${v.unit_label}`),
    ])

    return jsonNoStore({
      draft: {
        language: sim.draft.language,
        items: mergedItems,
        question: finalQuestion,
      },
      labels,
      excludedSkus: mergedExcluded,
      unsupportedItems: filteredUnsupported,
      ambiguousSkus: mergedAmbiguous,
      dynamicMatches: dyn.matchedLabels,
      supported: mergedItems.length > 0 || mergedAmbiguous.length > 0 ? true : sim.supported,
      providerMode: 'simulated',
      providerProvenance: onlyDynamicHit ? 'local_rules' : 'simulated_result',
      providerLabel: sim.providerLabel,
      inputFingerprint: sha256Hex(text).slice(0, 16),
      dryRun: {
        slotCode: slotB1.slotCode,
        model: slotB1.model,
        estimatedInputTokensUpperBound: estimatedTokens,
        maxInputTokens: slotB1.maxInputUnits,
        estimate: formatMicroInr(slotB1.estimatedMicroInr),
        reserve: formatMicroInr(slotB1.reserveMicroInr),
      },
      providerAccounting: buildStageAccounting('interpret', 'simulated', 1, 0, {
        resultLabel: onlyDynamicHit ? 'local_rules' : 'simulated_result',
        slotCode: 'B1',
        model: 'sarvam-105b',
        estimatedMicroInr: slotB1.estimatedMicroInr,
      }),
    })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    const detail = e instanceof Error && /^Sarvam \d+$/.test(e.message) ? ` (${e.message})` : ''
    return jsonNoStore(
      { error: `Could not process that request${detail}. Edit your basket manually or try again.` },
      502,
    )
  }
}
