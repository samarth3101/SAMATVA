import { getSupabasePublicConfig, isSarvamDisabled } from '../../../lib/config'
import { jsonNoStore } from '../../../lib/http'
import { textAvailable } from '../../../lib/text-campaign'
import { activeScope } from '../../../lib/provider-scope'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const cfg = getSupabasePublicConfig()
  let supabaseReachable = false
  let authStatus = 'unconfigured'

  if (cfg) {
    try {
      const res = await fetch(`${cfg.url}/auth/v1/health`, {
        headers: { apikey: cfg.anonKey },
        signal: AbortSignal.timeout(3000),
        cache: 'no-store',
      })
      supabaseReachable = res.ok
      authStatus = res.ok ? 'healthy' : `degraded:${res.status}`
    } catch {
      authStatus = 'unreachable'
    }
  }

  return jsonNoStore(
    {
      ok: supabaseReachable,
      connectedConfigured: Boolean(cfg),
      supabaseReachable,
      authStatus,
      sarvamDisabled: isSarvamDisabled(),
      sarvamLiveEnabled: textAvailable() || Boolean(activeScope()),
      sarvamTextEnabled: textAvailable(),
      timestamp: new Date().toISOString(),
    },
    cfg ? (supabaseReachable ? 200 : 503) : 200,
  )
}
