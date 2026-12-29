'use client'
import { useEffect, useState } from 'react'
import { createClient } from '../../lib/supabase/client'
import { readPacks, type PackPage } from '../../lib/discovery'

// One view owns its in-flight reads. Never present the prior query's matches
// under a new term, even when cancellation races with response delivery.
export function usePackPage(
  active: boolean,
  term: string,
  alias: string,
  category: string,
  sku: number | null,
  owner: string,
  locality: string,
) {
  const [cursor, setCursor] = useState<{ key: string; after?: number[] }>({ key: '' })
  const [result, setResult] = useState<{ key: string; page?: PackPage; failed?: boolean }>()
  const [retry, setRetry] = useState(0)
  const normalized = term.trim().toLowerCase()
  const search = normalized.length > 3 && /[^s]s$/.test(normalized) ? normalized.slice(0, -1) : normalized
  const key = JSON.stringify([owner, locality, search, alias, category, sku])
  const after = cursor.key === key ? cursor.after : undefined
  const request = JSON.stringify([key, after, retry])
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    const timer = setTimeout(
      async () => {
        try {
          const db = createClient()
          const filter = { query: sku === null ? search : '', category, sku, locality, after }
          let page = await readPacks(db, filter, controller.signal)
          if (!page.items.length && alias && !after && sku === null)
            page = await readPacks(db, { ...filter, query: alias }, controller.signal)
          if (!controller.signal.aborted) setResult({ key: request, page })
        } catch {
          if (!controller.signal.aborted) setResult({ key: request, failed: true })
        }
      },
      after || sku !== null ? 0 : 160,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [request, active, after, search, category, sku, alias, locality])
  const current = active && result?.key === request ? result : undefined
  return {
    page: current?.page,
    failed: current?.failed,
    loading: active && !current,
    retry: () => setRetry((r) => r + 1),
    first: after ? () => setCursor({ key }) : null,
    next: current?.page?.next ? () => setCursor({ key, after: current.page!.next! }) : null,
  }
}
