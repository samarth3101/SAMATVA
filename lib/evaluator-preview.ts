// This is the disposable local walkthrough, never a development or hosted account.
export function evaluatorPreviewEnabled() {
  return process.env.SAMATVA_EVALUATOR_PREVIEW === '1' &&
    process.env.SAMATVA_DISABLE_SARVAM === '1' &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === 'http://127.0.0.1:60321' &&
    Boolean(process.env.SAMATVA_SEED_PASSWORD)
}
