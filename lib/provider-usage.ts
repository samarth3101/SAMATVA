// Lightweight server-side accounting for external Sarvam provider attempts.
// Keeps stage counts separate across transcription, interpretation, speech synthesis,
// and document extraction. Note: one interpretation attempt caps retries for that
// single call only — it does NOT cap total spend across separate stages.

export type ProviderStage = 'transcribe' | 'interpret' | 'speak' | 'document_extract' | 'translate' | 'transliterate'

export type StageAccounting = {
  stage: ProviderStage
  mode: 'disabled' | 'simulated' | 'live'
  trialSingleAttempt: boolean
  maxAttempts: number
  attemptsUsed: number
}

export function buildStageAccounting(
  stage: ProviderStage,
  mode: 'disabled' | 'simulated' | 'live',
  maxAttempts: number,
  attemptsUsed: number,
): StageAccounting {
  return {
    stage,
    mode,
    trialSingleAttempt: maxAttempts === 1,
    maxAttempts,
    attemptsUsed,
  }
}
