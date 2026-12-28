// Server-side deployment binding. Supabase checks the same scope again on
// reservation and dispatch, and owns the consumed flags and spending limit.
import { z } from 'zod'
import { isSarvamEnabled } from './config.ts'
import { DISABLED_TRIAL_MANIFEST, type TrialManifest, type TrialSlotCode } from './provider-manifest.ts'

const scopeSchema = z.object({
  user: z.string().uuid(),
  shop: z.string().uuid(),
  expires: z.string().datetime(),
  project: z.string().regex(/^[a-z0-9]{20}$/),
}).strict()

export function configuredScope() {
  if (!isSarvamEnabled() || !['phase7-v1', 'phase8-v1'].includes(process.env.SARVAM_TRIAL_MANIFEST_ID ?? '') ||
      process.env.VERCEL_ENV !== 'production' || process.env.SAMATVA_DISABLE_SARVAM !== '0' ||
      (process.env.SAMATVA_PROVIDER_SERVER_SECRET?.trim().length ?? 0) < 24) return null
  try {
    const scope = scopeSchema.parse(JSON.parse(process.env.SAMATVA_TRIAL_SCOPE ?? ''))
    if (process.env.NEXT_PUBLIC_SUPABASE_URL !== `https://${scope.project}.supabase.co`) return null
    return scope
  } catch {
    return null
  }
}

export function activeScope() {
  const scope = configuredScope()
  return scope && Date.parse(scope.expires) > Date.now() ? scope : null
}

export function trialFor(user: { id: string; is_anonymous?: boolean }) {
  const scope = activeScope()
  if (process.env.SARVAM_TRIAL_MANIFEST_ID !== 'phase7-v1' || !scope || user.is_anonymous || scope.user !== user.id) return null
  return (code: TrialSlotCode): TrialManifest => {
    const slot = DISABLED_TRIAL_MANIFEST.slots.find(s => s.slotCode === code)!
    const doc = slot.stage === 'document_extract'
    return {
      ...slot, enabled: true, environment: 'production', expiresAt: scope.expires,
      allowedUserId: scope.user, allowedWorkspaceOrgId: doc ? scope.shop : null,
      allowedActingMode: doc ? 'sell_retail' : 'personal',
    }
  }
}
