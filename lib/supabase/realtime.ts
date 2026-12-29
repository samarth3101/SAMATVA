'use client'

import { useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { createClient } from './client'

export type SyncStatus = 'connecting' | 'live' | 'reconnecting' | 'offline' | 'unavailable'

type BroadcastSpec = {
  topic: string
  event: string
}

/**
 * Subscribes to private Supabase Realtime Broadcast channels, deduplicates stale versions,
 * refetches authorized records on change, reconnect, visibility change and focus, and cleanly
 * removes channels on unmount / topic change / sign-out.
 */
export function usePrivateRealtimeSync(
  specs: BroadcastSpec[],
  onInvalidate: () => void,
  enabled = true,
) {
  const [status, setStatus] = useState<SyncStatus>(enabled ? 'connecting' : 'offline')
  const latestRef = useRef(onInvalidate)
  const seenVersions = useRef<Map<string, number>>(new Map())
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const specKey = specs.map((s) => `${s.topic}::${s.event}`).join('|')

  useEffect(() => {
    latestRef.current = onInvalidate
  }, [onInvalidate])

  useEffect(() => {
    if (!enabled || !specs.length) {
      setStatus('offline')
      return
    }

    seenVersions.current.clear()
    let disposed = false
    let hadSubscribed = false
    const channels: RealtimeChannel[] = []

    const scheduleRefresh = () => {
      if (disposed) return
      if (timerRef.current) return
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        if (!disposed) latestRef.current()
      }, 120)
    }

    let supabase: ReturnType<typeof createClient>
    try {
      supabase = createClient()
    } catch {
      setStatus('unavailable')
      return
    }

    const setup = async () => {
      // Ensure Realtime websocket carries current user JWT for private RLS auth
      try {
        const { data } = await supabase.auth.getSession()
        if (data.session?.access_token) {
          await supabase.realtime.setAuth(data.session.access_token)
        }
      } catch {
        // Proceed and let channel status report error visibly
      }

      if (disposed) return

      const byTopic = new Map<string, string[]>()
      for (const spec of specs) {
        const list = byTopic.get(spec.topic) ?? []
        if (!list.includes(spec.event)) list.push(spec.event)
        byTopic.set(spec.topic, list)
      }

      for (const [topic, events] of byTopic.entries()) {
        const ch = supabase.channel(topic, { config: { private: true } })
        for (const eventName of events) {
          ch.on('broadcast', { event: eventName }, (message: { payload?: Record<string, unknown> }) => {
            if (disposed) return
            const payload = message?.payload ?? {}
            const entity = String(payload.entity ?? eventName)
            const id = String(payload.id ?? payload.shop_org_id ?? '') + ':' + String(payload.sku ?? '')
            const version = Number(payload.version ?? 0)
            const dedupeKey = `${topic}:${entity}:${id}`
            if (version > 0) {
              const prev = seenVersions.current.get(dedupeKey) ?? 0
              if (version <= prev) return
              if (seenVersions.current.size >= 2048) seenVersions.current.clear()
              seenVersions.current.set(dedupeKey, version)
            }
            scheduleRefresh()
          })
        }
        ch.subscribe((state: string) => {
          if (disposed) return
          if (state === 'SUBSCRIBED') {
            setStatus('live')
            if (hadSubscribed) scheduleRefresh()
            hadSubscribed = true
          } else if (state === 'TIMED_OUT' || state === 'CHANNEL_ERROR') {
            setStatus('reconnecting')
          } else if (state === 'CLOSED') {
            setStatus('offline')
          }
        })
        channels.push(ch)
      }
    }

    void setup()

    const handleOnline = () => {
      if (channels.length > 0 && channels.every((c) => c.state === 'joined')) {
        setStatus('live')
      } else {
        setStatus('reconnecting')
      }
      scheduleRefresh()
    }
    const handleOffline = () => setStatus('offline')
    const handleFocus = () => {
      if (navigator.onLine && channels.length > 0 && channels.every((c) => c.state === 'joined')) {
        setStatus('live')
      }
      scheduleRefresh()
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (navigator.onLine && channels.length > 0 && channels.every((c) => c.state === 'joined')) {
          setStatus('live')
        }
        scheduleRefresh()
      }
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      disposed = true
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = null
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleVisibility)
      for (const ch of channels) {
        void supabase.removeChannel(ch)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [specKey, enabled])

  return status
}
