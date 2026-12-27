'use client'

import { useEffect, useRef, useState } from 'react'

export type SamTurn = { id: string; message: string; reply: string }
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
  const controller = useRef<AbortController | null>(null)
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
      const res = await fetch('/api/requests/history?' + params, { cache: 'no-store', signal: request.signal })
      if (!res.ok) throw Error('History unavailable')
      const page: HistoryPage = await res.json()
      if (request.signal.aborted) return
      setTurns(current => {
        const seen = new Set(current.map(turn => turn.id))
        return [...page.turns.filter(turn => !seen.has(turn.id)), ...current]
      })
      setBefore(page.before)
    } catch {
      if (!request.signal.aborted) setFailed(true)
    } finally {
      if (!request.signal.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    if (!userId) return
    thread.current = threadId('samatva:sam:' + [userId, workspace ?? 'personal', mode].join(':'))
    setTurns([])
    setBefore(null)
    void load(null)
    return () => {
      controller.current?.abort()
      thread.current = undefined
    }
  }, [userId, workspace, mode])

  function remember(turn: SamTurn) {
    setTurns(current => [...current.filter(item => item.id !== turn.id), turn])
  }
  function forget(id: string) {
    setTurns(current => current.filter(item => item.id !== id))
  }

  return { turns, thread, remember, forget, loading, failed, hasMore: Boolean(before), loadOlder: () => load(before) }
}
