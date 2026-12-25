import 'server-only'

import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { getSupabasePublicConfig } from '../config'

export async function createServerSupabase() {
  const cfg = getSupabasePublicConfig()
  if (!cfg) return null

  const cookieStore = await cookies()
  return createServerClient(cfg.url, cfg.anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options)
          }
        } catch {
          // Server Components cannot mutate cookies directly; proxy.ts handles token refresh.
        }
      },
    },
  })
}

export async function requireServerSupabase() {
  const supabase = await createServerSupabase()
  if (!supabase) {
    throw new ServiceUnavailableError(
      'Connected services are unavailable. Check NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.',
    )
  }
  return supabase
}

export class ServiceUnavailableError extends Error {
  status = 503
  constructor(message: string) {
    super(message)
    this.name = 'ServiceUnavailableError'
  }
}
