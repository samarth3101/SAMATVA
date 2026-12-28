// Lightweight server-side accounting for external Sarvam provider attempts.
// Keeps stage counts separate across transcription, interpretation, speech synthesis,
// translation, transliteration, and document extraction (including retries & job polls).
// Note: one interpretation attempt caps retries for that single call only — it does
// NOT cap total spend across separate stages.

export type ProviderStage =
  | 'transcribe'
  | 'interpret'
  | 'speak'
  | 'document_extract'
  | 'translate'
  | 'transliterate'
  | 'vision'
  | 'decision'
  | 'dictate'
  | 'conversation'
  | 'dubbing'

export type ProviderResultLabel =
  | 'local_rules'
  | 'simulated_result'
  | 'live_result'
  | 'reused_result'
  | 'unavailable'
  | 'failed'

export type StageAccounting = {
  stage: ProviderStage
  mode: 'disabled' | 'simulated' | 'live'
  trialSingleAttempt: boolean
  maxAttempts: number
  attemptsUsed: number
  retriesUsed: number
  pollAttempts: number
  resultReads?: number
  resultLabel?: ProviderResultLabel
  slotCode?: string
  model?: string
  durationMs?: number
  estimatedMicroInr?: number
  reservedMicroInr?: number
  reportedMicroInr?: number | null
  reconciliationState?: 'not_needed' | 'pending' | 'reconciled' | 'mismatch'
  safeErrorCode?: string | null
}

export function buildStageAccounting(
  stage: ProviderStage,
  mode: 'disabled' | 'simulated' | 'live',
  maxAttempts: number,
  attemptsUsed: number,
  extra?: Partial<Omit<StageAccounting, 'stage' | 'mode' | 'maxAttempts' | 'attemptsUsed'>>,
): StageAccounting {
  const safeAttempts = Math.max(0, attemptsUsed)
  const inferredRetries = Math.max(0, safeAttempts - 1)
  const defaultLabel: ProviderResultLabel =
    mode === 'live'
      ? safeAttempts > 0
        ? 'live_result'
        : 'reused_result'
      : mode === 'simulated'
        ? 'simulated_result'
        : 'unavailable'
  return {
    stage,
    mode,
    trialSingleAttempt: maxAttempts === 1,
    maxAttempts,
    attemptsUsed: safeAttempts,
    retriesUsed: extra?.retriesUsed ?? (mode === 'live' ? inferredRetries : 0),
    pollAttempts: extra?.pollAttempts ?? 0,
    resultReads: extra?.resultReads ?? 0,
    resultLabel: extra?.resultLabel ?? defaultLabel,
    slotCode: extra?.slotCode,
    model: extra?.model,
    durationMs: extra?.durationMs,
    estimatedMicroInr: extra?.estimatedMicroInr,
    reservedMicroInr: extra?.reservedMicroInr,
    reportedMicroInr: extra?.reportedMicroInr,
    reconciliationState: extra?.reconciliationState ?? (mode === 'live' ? 'pending' : 'not_needed'),
    safeErrorCode: extra?.safeErrorCode ?? null,
  }
}
