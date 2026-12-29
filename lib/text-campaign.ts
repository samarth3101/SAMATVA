// Keep evaluator sign-in available after the text campaign expires.
// The media/voice trial key is never used here.
export function textDeployment() {
  const project = process.env.SAMATVA_EVALUATOR_PROJECT
  return process.env.VERCEL_ENV === 'production' &&
    process.env.SAMATVA_DISABLE_SARVAM === '0' &&
    !!project && /^[a-z0-9]{20}$/.test(project) &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === 'https://' + project + '.supabase.co' &&
    !!process.env.SAMATVA_TEXT_KEY?.trim() && process.env.SAMATVA_TEXT_PROOF?.length === 64 &&
    process.env.SAMATVA_TRIAL_ACTIVATED !== '1'
}

export function textAvailable() {
  return textDeployment() && Date.now() < Date.parse('2027-01-05T18:30:00Z')
}
