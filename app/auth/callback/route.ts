import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { getSiteUrl, getSupabasePublicConfig, safeInternalPath } from '../../../lib/config'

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
  const code = searchParams.get('code')
  const next = safeInternalPath(searchParams.get('next'), '/market')

  if (!code) {
    return redirectAbsolute(`${siteOrigin}/login?error=missing_code`)
  }

  const cfg = getSupabasePublicConfig()
  if (!cfg) {
    return redirectAbsolute(`${siteOrigin}/login?error=service_unavailable`)
  }

  // Collect cookies on a NextResponse carrier, then emit an explicit absolute Location header
  // so Next.js 16 never rewrites 127.0.0.1 <-> localhost into a relative/mismatched redirect.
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

  const { error } = await supabase.auth.exchangeCodeForSession(code)
  if (error) {
    return redirectAbsolute(`${siteOrigin}/login?error=auth_callback_failed`)
  }

  return redirectAbsolute(`${siteOrigin}${next}`, cookieCarrier)
}
