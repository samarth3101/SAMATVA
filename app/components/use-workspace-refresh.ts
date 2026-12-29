'use client'
import { useCallback, useEffect, useRef } from 'react'
import { scopedRefresh } from '../../lib/scoped-refresh'

export function useWorkspaceRefresh<T>(endpoint: string, apply: (snapshot: T) => void) {
  const queue = useRef<ReturnType<typeof scopedRefresh<T>> | null>(null)
  useEffect(() => {
    const instance = scopedRefresh<T>(async (signal) => {
      const res = await fetch(endpoint, {
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      })
      if (!res.ok) throw Error('Workspace unavailable')
      return res.json()
    }, apply)
    queue.current = instance
    return () => {
      instance.dispose()
      queue.current = null
    }
  }, [endpoint, apply])
  return useCallback(() => queue.current?.refresh() ?? Promise.resolve(), [])
}
