import { getAuthContext } from '../../../../lib/dal'
import { isSarvamDisabled } from '../../../../lib/config'
import { assistManifest, assistReady } from '../../../../lib/assist-server'
import { trialFor } from '../../../../lib/provider-scope'
import { jsonNoStore } from '../../../../lib/http'
import { buildDryRunReport, DISABLED_TRIAL_MANIFEST } from '../../../../lib/provider-manifest'
import { getProviderServerProof } from '../../../../lib/provider-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Redacted read-only dry-run & caller-scoped provider usage endpoint (Phase 7A / 7D / 0018).
 * - Reports observedDispatches from actual DB records (never hardcodes a constant as observed truth).
 * - Ordinary authenticated users see only their own redacted reservation rows via get_provider_my_usage().
 * - Operator-wide slot consumption summary requires server proof + private.provider_operators entry.
 */
export async function GET() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  const disabled = isSarvamDisabled()
  const trial = trialFor(auth.ctx.user)
  const { ctx } = auth
  // Keep the original seven-slot report stable and surface the separately
  // authorized options without including any account or workspace IDs.
  const assistance = []
  for (const workspace of [null, ...ctx.workspaces.map(w => w.organization_id)]) {
    for (const kind of [workspace ? 'listing' : 'list', 'check', 'dictate', 'conversation', 'dubbing'] as const) {
      const slot = assistManifest({ kind, workspace }, ctx.user, ctx.workspaces)
      if (slot) assistance.push({
        slotCode: slot.slotCode, stage: slot.stage, model: slot.model, maxAttempts: slot.maxAttempts,
        reserveMicroInr: slot.reserveMicroInr, available: await assistReady(ctx.supabase, slot),
      })
    }
  }
  const enabled = Boolean(trial) || assistance.some(slot => slot.available)
  const preventedCalls: Array<{ path: string; reason: string }> = []
  if (disabled) {
    preventedCalls.push({ path: 'ALL_SLOTS', reason: 'SAMATVA_DISABLE_SARVAM=1 kill switch active' })
  } else if (!enabled) {
    preventedCalls.push({ path: 'ALL_SLOTS', reason: 'No live trial assigned to this account' })
  }

  let ledgerSummary: Record<string, unknown> | null = null
  let observedDispatches: number | null = null
  try {
    const { data, error } = await auth.ctx.supabase.rpc('get_provider_my_usage')
    if (!error && data && typeof data === 'object') {
      ledgerSummary = data as Record<string, unknown>
      if (typeof ledgerSummary.observed_dispatches === 'number') {
        observedDispatches = ledgerSummary.observed_dispatches
      }
    }
  } catch {
    observedDispatches = null
  }

  let operatorSummary: Record<string, unknown> | null = null
  const proof = getProviderServerProof()
  if (proof) {
    try {
      const { data, error } = await auth.ctx.supabase.rpc('get_provider_operator_summary', {
        p_server_proof: proof,
      })
      if (!error && data && typeof data === 'object') {
        operatorSummary = data as Record<string, unknown>
      }
    } catch {
      operatorSummary = null
    }
  }

  return jsonNoStore({
    runtimeKillSwitch: disabled,
    liveCallsEnabled: enabled,
    assistance,
    dryRun: buildDryRunReport(preventedCalls, observedDispatches),
    manifest: trial ? {
      ...DISABLED_TRIAL_MANIFEST, authorized: true,
      note: 'One attempt per slot. Check the ledger for used slots.',
      slots: DISABLED_TRIAL_MANIFEST.slots.map(s => trial(s.slotCode)),
    } : DISABLED_TRIAL_MANIFEST,
    ledgerSummary,
    operatorSummary,
  })
}
