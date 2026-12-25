import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import type { EmailOtpType } from '@supabase/supabase-js'
import { getSiteUrl, getSupabasePublicConfig, safeInternalPath } from '../../../lib/config'

const ALLOWED_TYPES = new Set<EmailOtpType>(['signup', 'recovery', 'email', 'email_change'])

function redirectAbsolute(url: string, cookiesToCopy?: NextResponse) {
  const headers = new Headers({
    Location: url,
    'Cache-Control': 'no-store, private',
  })
  if (cookiesToCopy) {
    for (const cookie of cookiesToCopy.headers.getSetCookie()) {
      headers.append('Set-Cookie', cookie)
    }
  }
  return new Response(null, { status: 303, headers })
}

export async function GET(request: NextRequest) {
  const siteOrigin = getSiteUrl()
  const { searchParams } = request.nextUrl
  const tokenHash = searchParams.get('token_hash')
  const type = searchParams.get('type') as EmailOtpType | null
  const next = safeInternalPath(
    searchParams.get('next'),
    type === 'recovery' ? '/reset-password' : '/market',
  )

  if (!tokenHash || !type || !ALLOWED_TYPES.has(type)) {
    return redirectAbsolute(`${siteOrigin}/login?error=invalid_verification_link`)
  }

  const cfg = getSupabasePublicConfig()
  if (!cfg) {
    return redirectAbsolute(`${siteOrigin}/login?error=service_unavailable`)
  }

  const cookieCarrier = new NextResponse(null)
  const supabase = createServerClient(cfg.url, cfg.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet) {
        for (const { name, value, options } of cookiesToSet) {
          cookieCarrier.cookies.set(name, value, options)
        }
      },
    },
  })

  const { error } = await supabase.auth.verifyOtp({
    type,
    token_hash: tokenHash,
  })
  if (error) {
    return redirectAbsolute(`${siteOrigin}/login?error=verification_expired`)
  }

  return redirectAbsolute(`${siteOrigin}${next}`, cookieCarrier)
}
