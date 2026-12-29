// Shared environment & formatting helpers. Never import secrets into client components.

/**
 * Global kill switch wins over EVERY other environment flag or key.
 * Default is strictly disabled unless operator explicitly activates a trial manifest.
 */
export function isSarvamDisabled(): boolean {
  return process.env.SAMATVA_DISABLE_SARVAM === '1'
}

/**
 * Server-controlled single-attempt trial mode.
 * Clients can NEVER raise or override this budget.
 */
export function isSarvamTrialMode(): boolean {
  return (
    process.env.SAMATVA_TRIAL_SINGLE_ATTEMPT === '1' ||
    process.env.SAMATVA_TRIAL_ACTIVATED === '1'
  )
}

export function getInterpretMaxAttempts(): 1 | 2 {
  return isSarvamTrialMode() ? 1 : 2
}

/**
 * A bare SARVAM_API_KEY can NEVER activate outbound provider calls.
 * Requires kill switch off, explicit operator activation, a manifest ID, AND a key.
 */
export function isSarvamEnabled(): boolean {
  return (
    !isSarvamDisabled() &&
    process.env.SAMATVA_TRIAL_ACTIVATED === '1' &&
    Boolean(process.env.SARVAM_TRIAL_MANIFEST_ID?.trim()) &&
    Boolean(process.env.SARVAM_API_KEY?.trim())
  )
}

export function isAnonymousProviderBlocked(): boolean {
  return isSarvamDisabled() || isSarvamTrialMode() || !isSarvamEnabled()
}

export function getSupabasePublicConfig(): { url: string; anonKey: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim()
  if (!url || !anonKey) return null
  try {
    const parsed = new URL(url)
    if (!['http:', 'https:'].includes(parsed.protocol)) return null
  } catch {
    return null
  }
  return { url: url.replace(/\/+$/, ''), anonKey }
}

export function getSiteUrl(): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (configured) {
    try {
      const parsed = new URL(configured)
      if (['http:', 'https:'].includes(parsed.protocol)) return parsed.origin
    } catch {
      // Fall through to safe local default.
    }
  }
  // The preview hostname is assigned at deploy time. Never build auth
  // callbacks from an inbound Host header or point a preview at localhost.
  const preview = process.env.VERCEL_URL?.trim()
  if (process.env.VERCEL_ENV === 'preview' && preview && /^[a-z0-9-]+\.vercel\.app$/i.test(preview)) {
    return 'https://' + preview
  }
  return 'http://127.0.0.1:3000'
}

/**
 * If a user navigates via an alternate loopback host (e.g. localhost vs 127.0.0.1)
 * on the same port as NEXT_PUBLIC_SITE_URL, return the canonical redirect URL so
 * cookies and PKCE verifiers always live on one trusted origin.
 */
export function getCanonicalLoopbackRedirect(requestUrl: string, hostHeader: string | null): string | null {
  if (!hostHeader) return null
  let canonical: URL
  let current: URL
  try {
    canonical = new URL(getSiteUrl())
    current = new URL(requestUrl)
  } catch {
    return null
  }
  const incomingHost = hostHeader.trim().toLowerCase()
  const canonicalHost = canonical.host.toLowerCase()
  if (incomingHost === canonicalHost) return null

  const loopback = new Set(['127.0.0.1', 'localhost'])
  const [incomingName, incomingPort = canonical.protocol === 'https:' ? '443' : '80'] =
    incomingHost.split(':')
  const canonicalPort = canonical.port || (canonical.protocol === 'https:' ? '443' : '80')
  if (
    loopback.has(canonical.hostname.toLowerCase()) &&
    loopback.has(incomingName) &&
    incomingPort === canonicalPort
  ) {
    return `${canonical.origin}${current.pathname}${current.search}`
  }
  return null
}

export function safeInternalPath(raw: unknown, fallback = '/home'): string {
  if (typeof raw !== 'string') return fallback
  const value = raw.trim()
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return fallback
  // Reject control characters or scheme injection inside relative strings.
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback
  try {
    const resolved = new URL(value, 'http://localhost')
    if (resolved.origin !== 'http://localhost') return fallback
    return resolved.pathname + resolved.search + resolved.hash
  } catch {
    return fallback
  }
}

export function isSameOriginRequest(req: Request): boolean {
  const origin = req.headers.get('origin')
  const host = req.headers.get('host')
  if (!origin || !host) return false
  try {
    const parsed = new URL(origin)
    if (!['http:', 'https:'].includes(parsed.protocol)) return false
    return parsed.host === host
  } catch {
    return false
  }
}

export function isLocalOriginRequest(req: Request): boolean {
  if (!isSameOriginRequest(req)) return false
  const origin = req.headers.get('origin')
  if (!origin) return false
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
}

export function formatPaise(paise: number): string {
  const rupees = paise / 100
  return (
    '₹' +
    rupees.toLocaleString('en-IN', {
      minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    })
  )
}

export function extractClientKey(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  const realIp = req.headers.get('x-real-ip')?.trim()
  return (forwarded || realIp || 'local').slice(0, 80)
}
