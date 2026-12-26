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

export type StageAccounting = {
  stage: ProviderStage
  mode: 'disabled' | 'simulated' | 'live'
  trialSingleAttempt: boolean
  maxAttempts: number
  attemptsUsed: number
  retriesUsed: number
  pollAttempts: number
}

export function buildStageAccounting(
  stage: ProviderStage,
  mode: 'disabled' | 'simulated' | 'live',
  maxAttempts: number,
  attemptsUsed: number,
  extra?: { retriesUsed?: number; pollAttempts?: number },
): StageAccounting {
  const safeAttempts = Math.max(0, attemptsUsed)
  const inferredRetries = Math.max(0, safeAttempts - 1)
  return {
    stage,
    mode,
    trialSingleAttempt: maxAttempts === 1,
    maxAttempts,
    attemptsUsed: safeAttempts,
    retriesUsed: extra?.retriesUsed ?? (mode === 'live' ? inferredRetries : 0),
    pollAttempts: extra?.pollAttempts ?? 0,
  }
}
