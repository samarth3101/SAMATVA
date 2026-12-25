'use client'

import { useEffect } from 'react'

/**
 * Redirects alternate loopback development hosts (localhost <-> 127.0.0.1 on the same port)
 * to the single configured NEXT_PUBLIC_SITE_URL origin before auth cookies or PKCE verifiers
 * are created. Avoids Next.js 16 proxy.ts stripping absolute Location headers to relative paths.
 */
export function CanonicalHostGuard({ canonicalOrigin }: { canonicalOrigin: string }) {
  useEffect(() => {
    try {
      const target = new URL(canonicalOrigin)
      const current = new URL(window.location.href)
      if (current.host === target.host) return
      const loopback = new Set(['127.0.0.1', 'localhost'])
      const targetPort = target.port || (target.protocol === 'https:' ? '443' : '80')
      const currentPort = current.port || (current.protocol === 'https:' ? '443' : '80')
      if (
        loopback.has(target.hostname.toLowerCase()) &&
        loopback.has(current.hostname.toLowerCase()) &&
        targetPort === currentPort
      ) {
        window.location.replace(`${target.origin}${current.pathname}${current.search}${current.hash}`)
      }
    } catch {
      // Ignore malformed origin
    }
  }, [canonicalOrigin])

  return null
}
