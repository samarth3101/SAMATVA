import type { NextConfig } from 'next'

// Public values are frozen into browser bundles. Reject incomplete connected
// builds here, before a later server restart can mask a missing client key.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
const publicKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim()
if ((supabaseUrl || publicKey || process.env.SAMATVA_EVALUATOR_PREVIEW === '1') &&
    (!supabaseUrl || !publicKey || !/^https?:$/.test(new URL(supabaseUrl).protocol))) {
  throw new Error('Incomplete Supabase configuration. For local use, start Supabase and run node scripts/build-local.mjs.')
}

const config: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), microphone=(self), geolocation=()',
          },
          { key: 'X-DNS-Prefetch-Control', value: 'off' },
        ],
      },
    ]
  },
}

export default config
