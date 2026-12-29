'use client'

import { useEffect, useRef, useState } from 'react'

import type { RequestDraft } from '../../lib/request-draft'
export type SamTurn = { estimate?: NonNullable<RequestDraft['samChat']>['estimate']; id: string; message: string; reply: string }
type HistoryPage = { turns: SamTurn[]; before: string | null }

// Only an opaque conversation reference belongs in browser storage. Text stays
// with the authenticated drafts, including on devices sharing an evaluator login.
function threadId(key: string) {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
  try {
    const saved = localStorage.getItem(key)
    if (saved && /^[a-f0-9]{32}$/.test(saved)) return saved
    localStorage.setItem(key, id)
  } catch { /* Private browsing may only support this open conversation. */ }
  return id
}

export function useSamHistory(userId: string | undefined, workspace: string | null, mode: string) {
  const thread = useRef<string | undefined>(undefined)
  const firstPage = useRef<Promise<SamTurn['estimate']> | undefined>(undefined)
  const controller = useRef<AbortController | null>(null)
  // Keep previous visits out of this conversation until the user asks for them.
  const [saved, setSaved] = useState<SamTurn[]>([])
  const [expanded, setExpanded] = useState(false)
  const [turns, setTurns] = useState<SamTurn[]>([])
  const [before, setBefore] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)

  async function load(cursor: string | null) {
    if (!thread.current) return
    controller.current?.abort()
    const request = new AbortController()
    controller.current = request
    const params = new URLSearchParams({ thread: thread.current, mode })
    if (workspace) params.set('workspace', workspace)
    if (cursor) params.set('before', cursor)
    setLoading(true)
    setFailed(false)
    try {
      const res = await fetch('/api/requests/history?' + params, { cache: 'no-store', signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]) })
      if (!res.ok) throw Error('History unavailable')
      const page: HistoryPage = await res.json()
      if (request.signal.aborted) return
      setSaved(current => {
        const seen = new Set(current.map(turn => turn.id))
        return [...page.turns.filter(turn => !seen.has(turn.id)), ...current]
      })
      setBefore(page.before)
      return page.turns.at(-1)?.estimate
    } catch {
      if (!request.signal.aborted) setFailed(true)
    } finally {
      if (!request.signal.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    if (!userId) return
    thread.current = threadId('samatva:sam:' + [userId, workspace ?? 'personal', mode].join(':'))
    setSaved([])
    setExpanded(false)
    setTurns([])
    setBefore(null)
    firstPage.current = load(null)
    return () => {
      controller.current?.abort()
      thread.current = undefined
      firstPage.current = undefined
    }
  }, [userId, workspace, mode])

  function remember(turn: SamTurn) {
    setTurns(current => [...current.filter(item => item.id !== turn.id), turn])
  }
  function forget(id: string) {
    setSaved(current => current.filter(item => item.id !== id))
    setTurns(current => current.filter(item => item.id !== id))
  }

  const currentIds = new Set(turns.map(turn => turn.id))
  const earlier = saved.filter(turn => !currentIds.has(turn.id))
  const hidden = !expanded && earlier.length > 0
  return {
    turns: expanded ? [...earlier, ...turns] : turns,
    // Home can submit before the first page renders. Never reuse another
    // workspace's context, or block sending indefinitely on slow history.
    async latestEstimate() {
      if (turns.length) return
      if (saved.length || !firstPage.current) return saved.at(-1)?.estimate
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        return await Promise.race([firstPage.current, new Promise<undefined>(resolve => {
          timer = setTimeout(() => resolve(undefined), 1200)
        })])
      } finally {
        clearTimeout(timer)
      }
    },
    thread, remember, forget, loading, failed,
    hasMore: hidden || Boolean(before),
    loadOlder() {
      setExpanded(true)
      if (!hidden) void load(before)
    },
  }
}
