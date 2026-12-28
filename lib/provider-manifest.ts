// Phase 7A/7D — Pure, deterministic Sarvam trial planner, manifest schema & dry-run report builder.
// Holds exact PAYG planning math in integer micro-rupees (1 INR = 1,000,000 micro-INR).
// NEVER authorizes calls on its own; all slots default to enabled: false.
import { z } from 'zod'
import type { ProviderStage } from './provider-usage.ts'

export type AssistSlot = 'V1' | 'V2' | 'P1' | 'P2' | 'N1' | 'A1' | 'S1'
export type TrialSlotCode = 'A' | 'B1' | 'B2' | 'C1' | 'C2' | 'D1' | 'D2'

export const AGGREGATE_RESERVE_CAP_MICRO_INR = 5_000_000 // ₹5.00 hard ceiling
export const MAX_TOTAL_HTTP_ATTEMPTS = 29 // 7 submissions + 2 × (10 status GETs + 1 result GET)

export type SlotPlanSpec = {
  trialId: string
  slotCode: TrialSlotCode
  stage: ProviderStage
  model: string
  unitLabel: string
  maxInputUnits: number
  maxOutputUnits: number
  maxAttempts: 1
  maxPolls: number
  maxResultReads: number
  maxHttpAttempts: number
  deadlineSeconds: number
  estimatedMicroInr: number
  reserveMicroInr: number
  rateDescription: string
  recommendedFirst: boolean
}

export const PHASE7_SLOT_PLANS: readonly SlotPlanSpec[] = [
  {
    trialId: 'plan-slot-a-stt',
    slotCode: 'A',
    stage: 'transcribe',
    model: 'saaras:v4',
    unitLabel: 'seconds',
    maxInputUnits: 12,
    maxOutputUnits: 0,
    maxAttempts: 1,
    maxPolls: 0,
    maxResultReads: 0,
    maxHttpAttempts: 1,
    deadlineSeconds: 28,
    estimatedMicroInr: 98_000, // 12 × ₹0.49 / 60 = ₹0.098
    reserveMicroInr: 250_000, // ₹0.25
    rateDescription: '12 s × ₹0.49 / 60',
    recommendedFirst: true,
  },
  {
    trialId: 'plan-slot-b1-105b',
    slotCode: 'B1',
    stage: 'interpret',
    model: 'sarvam-105b',
    unitLabel: 'tokens',
    maxInputUnits: 2000,
    maxOutputUnits: 400,
    maxAttempts: 1,
    maxPolls: 0,
    maxResultReads: 0,
    maxHttpAttempts: 1,
    deadlineSeconds: 28,
    estimatedMicroInr: 30_000, // (2000 × ₹10 + 400 × ₹25) / 1M = ₹0.030
    reserveMicroInr: 250_000, // ₹0.25
    rateDescription: '(2,000 × ₹10 + 400 × ₹25) / 1M',
    recommendedFirst: false,
  },
  {
    trialId: 'plan-slot-b2-tts',
    slotCode: 'B2',
    stage: 'speak',
    model: 'bulbul:v3',
    unitLabel: 'characters',
    maxInputUnits: 100,
    maxOutputUnits: 0,
    maxAttempts: 1,
    maxPolls: 0,
    maxResultReads: 0,
    maxHttpAttempts: 1,
    deadlineSeconds: 28,
    estimatedMicroInr: 300_000, // 100 × ₹3 / 1000 = ₹0.300
    reserveMicroInr: 500_000, // ₹0.50
    rateDescription: '100 chars × ₹3 / 1,000',
    recommendedFirst: false,
  },
  {
    trialId: 'plan-slot-c1-doc-mr',
    slotCode: 'C1',
    stage: 'document_extract',
    model: 'doc-ai-extract-basic',
    unitLabel: 'page',
    maxInputUnits: 1,
    maxOutputUnits: 0,
    maxAttempts: 1,
    maxPolls: 10,
    maxResultReads: 1,
    maxHttpAttempts: 12,
    deadlineSeconds: 55,
    estimatedMicroInr: 1_000_000, // ₹1.000
    reserveMicroInr: 1_500_000, // ₹1.50
    rateDescription: '1 basic Extract page (≤10 polls + 1 result)',
    recommendedFirst: false,
  },
  {
    trialId: 'plan-slot-c2-doc-en',
    slotCode: 'C2',
    stage: 'document_extract',
    model: 'doc-ai-extract-basic',
    unitLabel: 'page',
    maxInputUnits: 1,
    maxOutputUnits: 0,
    maxAttempts: 1,
    maxPolls: 10,
    maxResultReads: 1,
    maxHttpAttempts: 12,
    deadlineSeconds: 55,
    estimatedMicroInr: 1_000_000, // ₹1.000
    reserveMicroInr: 1_500_000, // ₹1.50
    rateDescription: '1 basic Extract page (≤10 polls + 1 result)',
    recommendedFirst: false,
  },
  {
    trialId: 'plan-slot-d1-translate',
    slotCode: 'D1',
    stage: 'translate',
    model: 'mayura:v1',
    unitLabel: 'characters',
    maxInputUnits: 100,
    maxOutputUnits: 0,
    maxAttempts: 1,
    maxPolls: 0,
    maxResultReads: 0,
    maxHttpAttempts: 1,
    deadlineSeconds: 20,
    estimatedMicroInr: 200_000, // 100 × ₹2 / 1000 = ₹0.200
    reserveMicroInr: 500_000, // ₹0.50
    rateDescription: '100 chars × ₹2 / 1,000',
    recommendedFirst: false,
  },
  {
    trialId: 'plan-slot-d2-translit',
    slotCode: 'D2',
    stage: 'transliterate',
    model: 'transliterate',
    unitLabel: 'characters',
    maxInputUnits: 100,
    maxOutputUnits: 0,
    maxAttempts: 1,
    maxPolls: 0,
    maxResultReads: 0,
    maxHttpAttempts: 1,
    deadlineSeconds: 20,
    estimatedMicroInr: 200_000, // 100 × ₹2 / 1000 = ₹0.200
    reserveMicroInr: 500_000, // ₹0.50
    rateDescription: '100 chars × ₹2 / 1,000',
    recommendedFirst: false,
  },
] as const

export const trialManifestSchema = z.object({
  trialId: z.string().min(6).max(96),
  slotCode: z.enum(['A', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'V1', 'V2', 'P1', 'P2', 'N1', 'A1', 'S1']),
  environment: z.enum(['local', 'staging', 'production']),
  enabled: z.boolean(),
  allowedUserId: z.string().uuid().nullable(),
  allowedWorkspaceOrgId: z.string().uuid().nullable(),
  allowedActingMode: z
    .enum(['personal', 'sell_retail', 'sell_wholesale', 'service_provider', 'procure'])
    .nullable(),
  stage: z.enum(['transcribe', 'interpret', 'speak', 'document_extract', 'translate', 'transliterate', 'vision', 'decision', 'dictate', 'conversation', 'dubbing']),
  model: z.string().min(2).max(64),
  maxInputUnits: z.number().int().min(1),
  maxOutputUnits: z.number().int().min(0),
  maxAttempts: z.literal(1),
  maxPolls: z.number().int().min(0).max(10),
  maxResultReads: z.number().int().min(0).max(1),
  estimatedMicroInr: z.number().int().min(0),
  reserveMicroInr: z.number().int().min(1),
  aggregateCapMicroInr: z.literal(AGGREGATE_RESERVE_CAP_MICRO_INR),
  expiresAt: z.string().datetime().nullable(),
})

export type TrialManifest = z.infer<typeof trialManifestSchema>

export const DISABLED_TRIAL_MANIFEST: {
  schemaVersion: 'phase7-v1'
  authorized: false
  aggregateReserveCapMicroInr: number
  totalEstimatedMicroInr: number
  maxTotalHttpAttempts: number
  note: string
  slots: (TrialManifest & { slotCode: TrialSlotCode })[]
} = {
  schemaVersion: 'phase7-v1',
  authorized: false,
  aggregateReserveCapMicroInr: AGGREGATE_RESERVE_CAP_MICRO_INR,
  totalEstimatedMicroInr: PHASE7_SLOT_PLANS.reduce((s, x) => s + x.estimatedMicroInr, 0),
  maxTotalHttpAttempts: PHASE7_SLOT_PLANS.reduce((s, x) => s + x.maxHttpAttempts, 0),
  note: 'Planning manifest only. ALL seven slots default to enabled: false. Requires separate explicit operator authorization.',
  slots: PHASE7_SLOT_PLANS.map((s) => ({
    trialId: s.trialId,
    slotCode: s.slotCode,
    environment: 'local',
    enabled: false,
    allowedUserId: null,
    allowedWorkspaceOrgId: null,
    allowedActingMode: null,
    stage: s.stage,
    model: s.model,
    maxInputUnits: s.maxInputUnits,
    maxOutputUnits: s.maxOutputUnits,
    maxAttempts: 1,
    maxPolls: s.maxPolls,
    maxResultReads: s.maxResultReads,
    estimatedMicroInr: s.estimatedMicroInr,
    reserveMicroInr: s.reserveMicroInr,
    aggregateCapMicroInr: AGGREGATE_RESERVE_CAP_MICRO_INR,
    expiresAt: null,
  })),
}

export function formatMicroInr(microInr: number): string {
  return `₹${(microInr / 1_000_000).toFixed(3)}`
}

/**
 * Conservative upper-bound token estimator for Indic + English UTF-8 payloads
 * (system prompt + schema + candidate labels + utterance). Avoids undercounting
 * Devanagari bytes when no vendor tokenizer is bundled locally.
 */
export function estimateTokensUpperBound(parts: string[]): number {
  const joined = parts.join('\n')
  const bytes = new TextEncoder().encode(joined).byteLength
  return Math.ceil(bytes / 2) + 32
}

export function buildDryRunReport(
  extraPreventedCalls?: Array<{ path: string; reason: string }>,
  observedDispatches: number | null = null,
) {
  const totalEstimatedMicroInr = PHASE7_SLOT_PLANS.reduce((s, x) => s + x.estimatedMicroInr, 0)
  const totalReserveMicroInr = PHASE7_SLOT_PLANS.reduce((s, x) => s + x.reserveMicroInr, 0)
  const maxTotalHttpAttempts = PHASE7_SLOT_PLANS.reduce((s, x) => s + x.maxHttpAttempts, 0)
  return {
    schemaVersion: 'phase7-dry-run-v1',
    plannedLiveCalls: 0,
    observedDispatches,
    authorized: false,
    totalEstimatedMicroInr,
    totalEstimatedFormatted: formatMicroInr(totalEstimatedMicroInr),
    totalReserveMicroInr,
    totalReserveFormatted: formatMicroInr(totalReserveMicroInr),
    aggregateCapMicroInr: AGGREGATE_RESERVE_CAP_MICRO_INR,
    maxTotalHttpAttempts,
    zeroSpendActions: [
      'page_navigation',
      'renders',
      'language_switch',
      'keystrokes',
      'background_refresh',
      'realtime_reconnect',
      'replay_loaded_audio',
      'reopen_saved_draft',
    ],
    slots: PHASE7_SLOT_PLANS.map((s) => ({
      slotCode: s.slotCode,
      trialId: s.trialId,
      stage: s.stage,
      model: s.model,
      enabled: false,
      maxInputUnits: s.maxInputUnits,
      maxOutputUnits: s.maxOutputUnits,
      unitLabel: s.unitLabel,
      maxAttempts: s.maxAttempts,
      maxPolls: s.maxPolls,
      maxResultReads: s.maxResultReads,
      maxHttpAttempts: s.maxHttpAttempts,
      deadlineSeconds: s.deadlineSeconds,
      estimatedMicroInr: s.estimatedMicroInr,
      estimatedFormatted: formatMicroInr(s.estimatedMicroInr),
      reserveMicroInr: s.reserveMicroInr,
      reserveFormatted: formatMicroInr(s.reserveMicroInr),
      recommendedFirst: s.recommendedFirst,
    })),
    preventedCalls: extraPreventedCalls ?? [
      { path: 'ALL_SLOTS', reason: 'SAMATVA_DISABLE_SARVAM=1 and enabled=false' },
    ],
  }
}

export function getSlotPlan(slotCode: TrialSlotCode): SlotPlanSpec | null {
  return PHASE7_SLOT_PLANS.find((s) => s.slotCode === slotCode) ?? null
}

/**
 * Pure manifest & request gate check run BOTH before reservation and immediately before dispatch.
 * Never trusts client-provided mode, model, retries, price, role, budget or approval.
 */
export function validateManifestForCall(params: {
  manifest: TrialManifest
  environment: 'local' | 'staging' | 'production'
  userId: string
  workspaceOrgId: string | null
  actingMode: string
  stage: ProviderStage
  model: string
  inputUnits: number
  outputUnits?: number
  now?: Date
}): { ok: true } | { ok: false; code: string; message: string } {
  const now = params.now ?? new Date()
  const m = params.manifest
  if (!m.enabled) return { ok: false, code: 'TRIAL_DISABLED', message: `Trial slot ${m.slotCode} is disabled.` }
  if (m.environment !== params.environment) return { ok: false, code: 'ENV_MISMATCH', message: 'Manifest environment mismatch.' }
  if (!m.expiresAt || new Date(m.expiresAt).getTime() <= now.getTime()) {
    return { ok: false, code: 'TRIAL_EXPIRED', message: `Trial slot ${m.slotCode} has expired.` }
  }
  if (!m.allowedUserId || m.allowedUserId !== params.userId) {
    return { ok: false, code: 'FORBIDDEN_USER', message: 'Manifest is bound to a different user account.' }
  }
  if (m.allowedWorkspaceOrgId !== params.workspaceOrgId) {
    return { ok: false, code: 'FORBIDDEN_WORKSPACE', message: 'Manifest is bound to a different workspace.' }
  }
  if (!m.allowedActingMode || m.allowedActingMode !== params.actingMode) {
    return { ok: false, code: 'FORBIDDEN_MODE', message: 'Manifest is bound to a different acting mode.' }
  }
  if (m.stage !== params.stage) return { ok: false, code: 'STAGE_MISMATCH', message: 'Stage not permitted by manifest.' }
  if (m.model !== params.model) return { ok: false, code: 'MODEL_MISMATCH', message: 'Model not permitted by manifest.' }
  if (m.maxAttempts !== 1) return { ok: false, code: 'INVALID_ATTEMPTS', message: 'Trial manifests allow exactly one attempt.' }
  if (!Number.isFinite(m.reserveMicroInr) || m.reserveMicroInr <= 0 || m.reserveMicroInr > AGGREGATE_RESERVE_CAP_MICRO_INR) {
    return { ok: false, code: 'INVALID_PRICE', message: 'Invalid slot pricing reserve.' }
  }
  if (!Number.isFinite(params.inputUnits) || params.inputUnits < 0 || params.inputUnits > m.maxInputUnits) {
    return { ok: false, code: 'LIMIT_EXCEEDED', message: `Input size exceeds ${m.maxInputUnits} limit for slot ${m.slotCode}.` }
  }
  const out = params.outputUnits ?? 0
  if (!Number.isFinite(out) || out < 0 || out > m.maxOutputUnits) {
    return { ok: false, code: 'OUTPUT_LIMIT_EXCEEDED', message: `Output cap exceeds ${m.maxOutputUnits} for slot ${m.slotCode}.` }
  }
  return { ok: true }
}
