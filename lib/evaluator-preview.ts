import { textDeployment } from './text-campaign.ts'
import { configuredScope } from './provider-scope.ts'

// This is the disposable local walkthrough, never a development or hosted account.
export function evaluatorPreviewEnabled() {
  return process.env.SAMATVA_EVALUATOR_PREVIEW === '1' &&
    process.env.SAMATVA_DISABLE_SARVAM === '1' &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === 'http://127.0.0.1:60321' &&
    Boolean(process.env.SAMATVA_SEED_PASSWORD)
}

// Hosted tours create a separate anonymous buyer for each visitor. Pin the
// demo backend explicitly so switching to another database disables the UI.
export function evaluatorGuestsEnabled() {
  const project = process.env.SAMATVA_EVALUATOR_PROJECT
  // Guests never qualify for an operator's bound trial, even if that trial is live.
  if (!project || (process.env.SAMATVA_DISABLE_SARVAM !== '1' && configuredScope()?.project !== project && !textDeployment()) ||
      process.env.SAMATVA_EVALUATOR_PREVIEW === '1') return false
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (project === 'acceptance') return url === 'http://127.0.0.1:57321' && process.env.SAMATVA_DISABLE_SARVAM === '1'
  if (project === 'local-test') return url === 'http://127.0.0.1:59321'
  return /^[a-z0-9]{20}$/.test(project) && url === `https://${project}.supabase.co`
}
