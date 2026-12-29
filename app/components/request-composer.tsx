'use client'

import { useAskSam, type HomeRequest } from './island-host'
import { SarvamEnquiry } from './sarvam-enquiry'
import { SamDrop } from './sam-drop'
import { SampleCheckout } from './sample-market'
import { Conversation } from './voice-tools'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { PhotoReview, WordingCheck } from './photo-review'
import { SamatvaBrandMark } from './design-primitives'
import { useRouter } from 'next/navigation'
import {
  ArrowRight,
  Camera,
  History,
  CheckCircle2,
  Mic,
  MicOff,
  Package,
  Paperclip,
  Play,
  Square,
  Trash2,
  Volume2,
  Wrench,
} from 'lucide-react'
import { MAX_AUDIO_DURATION_SECONDS } from '../../lib/audio-guard'
import { MAX_CHECKOUT_QTY, MAX_ENQUIRY_QTY } from '../../lib/checkout-limits'
import { formatIstCalendarDate } from '../../lib/date-resolve'
import { formatRupees, t, type UiLang } from '../../lib/i18n'
import {
  applyQuotePriceBasis,
  buildDraftReadbackText,
  draftLinePayloadHash as stableLinePayloadHash,
  type DraftLine,
  type RequestDraft,
} from '../../lib/request-draft'
import { useSamHistory } from './use-sam-history'
import { useConsentAudioRecorder } from './use-consent-audio-recorder'

const chatLabels = {
  'en-IN': { you: 'You', older: 'Earlier messages', retry: 'Retry history', loading: 'Loading…' },
  'hi-IN': { you: 'आप', older: 'पुराने संदेश', retry: 'फिर से लोड करें', loading: 'लोड हो रहा है…' },
  'mr-IN': { you: 'तुम्ही', older: 'आधीचे संदेश', retry: 'पुन्हा लोड करा', loading: 'लोड होत आहे…' },
}

function UserMessage({ message, language }: { message: string; language: UiLang }) {
  return <p className="sam-message" aria-label={chatLabels[language].you} dir="auto">{message}</p>
}

function RequestReview({ language, reply, expandable, children }: {
  language: UiLang
  reply?: string
  expandable: boolean
  children: React.ReactNode
}) {
  const heading = t(language, 'review_heading')
  return (
    <section className="p6-review-panel" aria-label={heading}>
      {reply && (
        <>
          <strong className="sam-speaker">Sam</strong>
          <p className="sam-reply" dir="auto" role="status">{reply}</p>
        </>
      )}
      {expandable ? (
        <details className="sam-review-controls">
          <summary>{heading}</summary>
          {children}
        </details>
      ) : children}
      {reply && <small className="sam-disclosure">{t(language, 'sim_notice')}</small>}
    </section>
  )
}

export type ShopOpt = {
  shopOrgId: string
  shopName: string
  locality: string
  retailPricePaise: number
  availabilityBand: string
  windowLabel: string
  canSupplyQty?: boolean | null
}

type TaskSummary = {
  id: string
  title: string
  reason?: string
  primaryActionLabel?: string
  href: string
}

type QuoteReqMatch = {
  id: string
  requestNumber: number
  title: string
  retailerName: string
  href: string
}

type LineLookupEntry = {
  scopeKey: string
  draftId: string
  lineId: string
  sku: number
  qty: number | null
  seq: number
  status: 'pending' | 'ready' | 'error'
  shops: ShopOpt[]
  error?: string
}

function makeClientKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  return `${prefix}-${rand}`.slice(0, 96)
}

type OpRecord = { key: string; hash: string; state: 'pending' | 'sent'; text?: string }

type SaveResult =
  | { status: 'ok'; id: string; revision: number }
  | { status: 'conflict'; serverRevision: number | null; serverDraft: RequestDraft | null }
  | { status: 'offline' | 'error'; message: string }

function opStorageKey(userId: string | undefined, draftId: string, lineId: string): string {
  return `samatva:op:${userId ?? 'anon'}:${draftId}:${lineId}`
}

function readStoredOp(storageKey: string): OpRecord | null {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return null
    const parsed = JSON.parse(raw) as OpRecord
    return parsed?.key && parsed?.hash && parsed?.state ? parsed : null
  } catch {
    return null
  }
}

function writeStoredOp(storageKey: string, entry: OpRecord) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(entry))
  } catch {
    // ignore quota / restricted storage
  }
}

function clearStoredOp(storageKey: string) {
  try {
    window.localStorage.removeItem(storageKey)
  } catch {
    // ignore
  }
}

function formatLineCountsComparison(localDraft: RequestDraft, serverDraft: RequestDraft | null): string {
  if (!serverDraft) {
    return 'This draft was updated elsewhere. Resolve the conflict before sending or opening Explore.'
  }
  const diffs: string[] = []
  for (const loc of localDraft.lines) {
    if (loc.kind !== 'goods') continue
    const srv = serverDraft.lines.find((l) => l.kind === 'goods' && l.lineId === loc.lineId)
    if (srv && srv.kind === 'goods' && srv.count !== loc.count) {
      diffs.push(`${loc.label}: this tab ${loc.count ?? '—'} vs saved elsewhere ${srv.count ?? '—'}`)
    }
  }
  if (diffs.length > 0) {
    return `Edit conflict (${diffs.join('; ')}). Choose which version to keep before sending or opening Explore.`
  }
  return 'This draft was updated in another tab. Choose which version to keep before sending or opening Explore.'
}

function friendlyNetworkError(err: unknown): string {
  if (err instanceof Error && err.message && !/failed to fetch|load failed|networkerror/i.test(err.message)) {
    return err.message
  }
  return 'Connection lost before confirmation. Retry safely — duplicates are prevented.'
}

export function RequestComposer({
  userId,
  language,
  activeWorkspaceId,
  actingMode,
  isPersonal,
  initialText = '',
  initialDraft = null,
  initialServerRevision = null,
  initialShopOptionsBySku = {},
  compact = false,
  homeRequest,
  onClose,
}: {
  userId?: string
  language: UiLang
  activeWorkspaceId: string | null
  actingMode: string
  isPersonal: boolean
  initialText?: string
  initialDraft?: RequestDraft | null
  initialServerRevision?: number | null
  initialShopOptionsBySku?: Record<number, ShopOpt[]>
  compact?: boolean
  homeRequest?: HomeRequest
  onClose?: () => void
}) {
  const router = useRouter()
  const initialScopeKey = `${activeWorkspaceId ?? 'personal'}::${actingMode}`
  const initialDraftId = initialDraft && /^[0-9a-f-]{36}$/i.test(initialDraft.id) ? initialDraft.id : initialDraft?.id ?? 'local'
  const askSam = useAskSam()
  const inputSource = useRef<HomeRequest['source']>('typed')
  const [text, setText] = useState(initialText || initialDraft?.originalText || '')
  const [correction, setCorrection] = useState('')
  const [draft, setDraft] = useState<RequestDraft | null>(initialDraft)
  const [readbackText, setReadbackText] = useState('')
  const [lookupByLine, setLookupByLine] = useState<Record<string, LineLookupEntry>>(() => {
    const seeded: Record<string, LineLookupEntry> = {}
    if (initialDraft) {
      for (const l of initialDraft.lines) {
        if (l.kind === 'goods' && l.sku !== null) {
          const raw = initialShopOptionsBySku[l.sku] ?? []
          seeded[l.lineId] = {
            scopeKey: initialScopeKey,
            draftId: initialDraftId,
            lineId: l.lineId,
            sku: l.sku,
            qty: l.count ?? null,
            seq: 0,
            status: 'ready',
            // SSR options do not carry quantity-aware stock probes; stay neutral until checked!
            shops: raw.map((o) => ({ ...o, canSupplyQty: o.canSupplyQty === true ? null : o.canSupplyQty ?? null })),
          }
        }
      }
    }
    return seeded
  })
  const [taskSummary, setTaskSummary] = useState<TaskSummary[]>([])
  const [quoteMatches, setQuoteMatches] = useState<QuoteReqMatch[]>([])
  const [includeAllWorkspaces, setIncludeAllWorkspaces] = useState(false)
  const [busy, setBusy] = useState(Boolean(homeRequest))
  const [photoOpen, setPhotoOpen] = useState(false)
  const [error, setError] = useState('')
  const [optionalAssistNote, setOptionalAssistNote] = useState('')
  const [conflictMsg, setConflictMsg] = useState('')
  const [conflictState, setConflictState] = useState<{
    localDraft: RequestDraft
    serverDraft: RequestDraft | null
    serverRevision: number | null
  } | null>(null)
  const [saveNotice, setSaveNotice] = useState('')
  const [speaking, setSpeaking] = useState(false)
  const [showSummary, setShowSummary] = useState(false)
  const [sentByLine, setSentByLine] = useState<Record<string, { ok: boolean; text: string }>>({})
  const [sendBusyLine, setSendBusyLine] = useState<string | null>(null)

  // Separate last-acknowledged server revision from local draft.revision (fixes false 409 STALE_VERSION!)
  const serverIdRef = useRef<string | null>(
    initialDraft && /^[0-9a-f-]{36}$/i.test(initialDraft.id) ? initialDraft.id : null,
  )
  const serverRevRef = useRef<number | null>(initialServerRevision)
  const conflictRef = useRef(false)
  conflictRef.current = conflictState !== null
  const saveChainRef = useRef<Promise<SaveResult>>(Promise.resolve({ status: 'ok', id: '', revision: 0 }))
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latestDraftRef = useRef<RequestDraft | null>(initialDraft)
  latestDraftRef.current = draft

  // Operation IDs persist in BOTH draft.pendingOps (Postgres) and owner-scoped localStorage!
  const idemByLineRef = useRef<Record<string, { hash: string; key: string }>>({})

  // Hydrate sent & uncertain operation state from restored draft / localStorage on mount!
  useEffect(() => {
    if (!initialDraft) return
    const restoredSent: Record<string, { ok: boolean; text: string }> = {}
    const dId = serverIdRef.current ?? initialDraft.id
    for (const line of initialDraft.lines) {
      const hash = stableLinePayloadHash(line, initialDraft.sharedDate, initialDraft.sharedLocation)
      const fromDraft = initialDraft.pendingOps?.[line.lineId]
      const fromLocal = readStoredOp(opStorageKey(userId, dId, line.lineId))
      const op =
        fromDraft && fromDraft.hash === hash
          ? fromDraft
          : fromLocal && fromLocal.hash === hash
            ? fromLocal
            : null
      if (!op) continue
      idemByLineRef.current[line.lineId] = { hash: op.hash, key: op.key }
      if (op.state === 'sent') {
        restoredSent[line.lineId] = { ok: true, text: op.text ?? 'Sent earlier.' }
      } else {
        restoredSent[line.lineId] = {
          ok: false,
          text: 'Previous attempt may have reached the server. Retry safely — duplicates are prevented.',
        }
      }
    }
    if (Object.keys(restoredSent).length > 0) {
      setSentByLine(restoredSent)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDraft?.id, userId])

  // Stale-request, availability lookup & workspace-switch cancellation guards
  const seqRef = useRef(0)
  const helpSeqRef = useRef(0)
  const inputVersionRef = useRef(0)
  const mountedRef = useRef(true)
  const abortRef = useRef<AbortController | null>(null)
  const helpAbortRef = useRef<AbortController | null>(null)
  const lookupSeqByLineRef = useRef<Record<string, number>>({})
  const lookupAbortByLineRef = useRef<Record<string, AbortController>>({})
  const draftRef = useRef<RequestDraft | null>(draft)
  draftRef.current = draft
  const scopeKeyRef = useRef(initialScopeKey)

  const currentScopeKey = `${activeWorkspaceId ?? 'personal'}::${actingMode}::${language}`
  const recorder = useConsentAudioRecorder({
    scopeKey: currentScopeKey,
    inputVersionRef,
    deniedMessage: t(language, 'mic_denied_note'),
    unsupportedMessage: t(language, 'mic_unsupported_note'),
    onTranscript: (spokenText) => {
      inputSource.current = 'transcript'
      setText(spokenText)
      focusComposer()
    },
    onBeforeStart: () => {
      cancelSpeechNow()
    },
  })

  const [hasVerifiedLocalVoice, setHasVerifiedLocalVoice] = useState(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      helpAbortRef.current?.abort()
      abortRef.current?.abort()
      cancelAllLookups()
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      stopMediaAndSpeech()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function findVerifiedLocalVoice(targetLang: UiLang): SpeechSynthesisVoice | null {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null
    const voices = window.speechSynthesis.getVoices?.() ?? []
    const prefix = targetLang.split('-')[0]
    // Web Speech exposes language and name, but no gender metadata. Keep all
    // summaries local and prefer familiar feminine voices when installed.
    const sameLanguage = voices.filter(v => v.localService === true && v.lang?.split(/[-_]/)[0].toLowerCase() === prefix)
    const preferred = (v: SpeechSynthesisVoice) => /\b(female|veena|neerja|heera|samantha|ava|karen|moira|serena|tessa|lekha|swara|mukta|aarohi)\b/i.test(v.name)
    const exact = sameLanguage.filter(v => v.lang.toLowerCase().replace('_','-') === targetLang.toLowerCase())
    return exact.find(preferred) ?? sameLanguage.find(preferred) ?? exact[0] ?? sameLanguage[0] ?? null
  }

  useEffect(() => {
    const syncVoice = () => setHasVerifiedLocalVoice(findVerifiedLocalVoice(language) !== null)
    syncVoice()
    const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null
    synth?.addEventListener?.('voiceschanged', syncVoice)
    return () => {
      synth?.removeEventListener?.('voiceschanged', syncVoice)
    }
  }, [language])

  function cancelSpeechNow() {
    setShowSummary(false)
    setSpeaking(false)
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
  }

  function cancelLineLookup(lineId: string) {
    lookupSeqByLineRef.current[lineId] = (lookupSeqByLineRef.current[lineId] ?? 0) + 1
    lookupAbortByLineRef.current[lineId]?.abort()
    delete lookupAbortByLineRef.current[lineId]
  }

  function cancelAllLookups() {
    for (const lineId of Object.keys(lookupAbortByLineRef.current)) {
      lookupAbortByLineRef.current[lineId]?.abort()
    }
    lookupAbortByLineRef.current = {}
    for (const lineId of Object.keys(lookupSeqByLineRef.current)) {
      lookupSeqByLineRef.current[lineId] = (lookupSeqByLineRef.current[lineId] ?? 0) + 1
    }
  }

  function stopMediaAndSpeech() {
    helpSeqRef.current += 1
    helpAbortRef.current?.abort()
    helpAbortRef.current = null
    recorder.resetMic()
    cancelSpeechNow()
  }

  function syncOpaqueDraftUrl(draftUuid: string | null) {
    if (compact || typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (draftUuid) {
      url.searchParams.set('draft', draftUuid)
    } else {
      url.searchParams.delete('draft')
    }
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  }

  // Cancel late requests, stop audio, and reset scoped draft state on workspace/role switch!
  useEffect(() => {
    const nextKey = `${activeWorkspaceId ?? 'personal'}::${actingMode}`
    if (scopeKeyRef.current !== nextKey) {
      setPhotoOpen(false)
      scopeKeyRef.current = nextKey
      setResumed(false)
      setSending('')
      setBusy(false)
      seqRef.current += 1
      abortRef.current?.abort()
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      stopMediaAndSpeech()
      cancelAllLookups()
      serverIdRef.current = null
      serverRevRef.current = null
      idemByLineRef.current = {}
      setDraft(null)
      setReadbackText('')
      setLookupByLine({})
      setTaskSummary([])
      setQuoteMatches([])
      setSentByLine({})
      setConflictMsg('')
      setConflictState(null)
      setError('')
      setOptionalAssistNote('')
      syncOpaqueDraftUrl(null)
    }
  }, [activeWorkspaceId, actingMode])

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      abortRef.current?.abort()
      stopMediaAndSpeech()
    }
  }, [])

  function invalidateSummaryAndSent(lineId?: string) {
    cancelSpeechNow()
    setReadbackText('')
    if (lineId) {
      setSentByLine((prev) => {
        if (!prev[lineId]) return prev
        const copy = { ...prev }
        delete copy[lineId]
        return copy
      })
    }
  }

  function persistDraftOrdered(
    snapshot: RequestDraft,
    explicitExpectedRev?: number | null,
  ): Promise<SaveResult> {
    const task = async (): Promise<SaveResult> => {
      try {
        const res = await fetch('/api/requests/draft', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            draftId: serverIdRef.current,
            expectedRevision:
              explicitExpectedRev !== undefined ? explicitExpectedRev : serverRevRef.current,
            draft: snapshot,
          }),
        })
        if (res.status === 409) {
          let serverDraft: RequestDraft | null = null
          let serverRevision: number | null = null
          if (serverIdRef.current) {
            try {
              const latest = await fetch(`/api/requests/draft?id=${encodeURIComponent(serverIdRef.current)}`, {
                cache: 'no-store',
              })
              if (latest.ok) {
                const payload = await latest.json()
                serverDraft = (payload.draft?.draft_json as RequestDraft) ?? null
                serverRevision = typeof payload.draft?.revision === 'number' ? payload.draft.revision : null
              }
            } catch {
              // fall back to generic conflict prompt
            }
          }
          setConflictState({ localDraft: snapshot, serverDraft, serverRevision })
          setConflictMsg(
            serverDraft && serverRevision !== null
              ? formatLineCountsComparison(snapshot, serverDraft)
              : 'Conflict detected, but the latest saved version could not be loaded. Your edit is kept locally — retry loading before overwriting.',
          )
          return { status: 'conflict', serverRevision, serverDraft }
        }
        if (!res.ok) {
          const msg = 'Could not save draft right now. Retry before sending or opening Explore.'
          setSaveNotice(msg)
          return { status: 'error', message: msg }
        }
        const data = await res.json()
        const saved = data.saved as { id: string; revision: number } | undefined
        if (saved?.id) {
          serverIdRef.current = saved.id
          serverRevRef.current = saved.revision
          syncOpaqueDraftUrl(saved.id)
          setSaveNotice('')
          setConflictMsg('')
          setConflictState(null)
          return { status: 'ok', id: saved.id, revision: saved.revision }
        }
        return { status: 'error', message: 'Draft save returned no confirmation.' }
      } catch {
        const msg = 'Draft offline — changes remain editable on this screen. Reconnect before opening Explore.'
        setSaveNotice(msg)
        return { status: 'offline', message: msg }
      }
    }
    const next = saveChainRef.current.then(task, task)
    saveChainRef.current = next
    return next
  }

  async function resolveConflictUseServer() {
    if (!conflictState?.serverDraft) {
      window.location.reload()
      return
    }
    const srv = { ...conflictState.serverDraft, id: serverIdRef.current ?? conflictState.serverDraft.id }
    serverRevRef.current = conflictState.serverRevision
    setDraft(srv)
    setConflictState(null)
    setConflictMsg('')
    setSaveNotice('')
    cancelSpeechNow()
    setReadbackText('')
    cancelAllLookups()
    for (const l of srv.lines) {
      if (l.kind === 'goods' && l.sku !== null) {
        void lookupOffersForLine(l.lineId, l.sku, l.count ?? null, srv.id)
      }
    }
  }

  async function retryLoadConflictSnapshot() {
    const id = serverIdRef.current
    if (!id || !conflictState) return
    try {
      const latest = await fetch(`/api/requests/draft?id=${encodeURIComponent(id)}`, { cache: 'no-store' })
      if (!latest.ok) {
        setConflictMsg('Could not load the latest saved version yet. Keep retrying before overwriting.')
        return
      }
      const payload = await latest.json()
      const serverDraft = (payload.draft?.draft_json as RequestDraft) ?? null
      const serverRevision = typeof payload.draft?.revision === 'number' ? payload.draft.revision : null
      if (!serverDraft || serverRevision === null) {
        setConflictMsg('Saved version response was incomplete. Retry loading before overwriting.')
        return
      }
      setConflictState({ localDraft: conflictState.localDraft, serverDraft, serverRevision })
      setConflictMsg(formatLineCountsComparison(conflictState.localDraft, serverDraft))
    } catch {
      setConflictMsg('Still offline — could not load the latest saved version. Your edit stays safe here.')
    }
  }

  async function resolveConflictKeepLocal() {
    // NEVER overwrite blindly without a reviewed server snapshot and revision!
    if (!conflictState?.serverDraft || conflictState.serverRevision === null) {
      setConflictMsg('Load the latest saved version first before keeping your edit.')
      return
    }
    const res = await persistDraftOrdered(conflictState.localDraft, conflictState.serverRevision)
    if (res.status === 'ok') {
      setConflictState(null)
      setConflictMsg('')
    }
  }

  function scheduleSave(snapshot: RequestDraft) {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      void persistDraftOrdered(snapshot)
    }, 220)
  }

  function applyLocalDraftUpdate(updater: (prev: RequestDraft) => RequestDraft, editedLineId?: string) {
    setDraft((prev) => {
      if (!prev) return prev
      const next = updater(prev)
      scheduleSave(next)
      return next
    })
    invalidateSummaryAndSent(editedLineId)
  }

  async function lookupOffersForLine(
    lineId: string,
    sku: number,
    qty: number | null,
    explicitDraftId?: string,
  ) {
    const scopeKey = scopeKeyRef.current
    const draftId = explicitDraftId ?? serverIdRef.current ?? draftRef.current?.id ?? 'local'
    const seq = (lookupSeqByLineRef.current[lineId] ?? 0) + 1
    lookupSeqByLineRef.current[lineId] = seq
    lookupAbortByLineRef.current[lineId]?.abort()
    const ctrl = new AbortController()
    lookupAbortByLineRef.current[lineId] = ctrl

    // Mark line PENDING immediately and clear every previous canSupplyQty so stale positive labels never linger!
    setLookupByLine((prev) => {
      const prior = prev[lineId]
      const keepShops =
        prior && prior.scopeKey === scopeKey && prior.draftId === draftId && prior.sku === sku
          ? prior.shops.map((o) => ({ ...o, canSupplyQty: null }))
          : []
      return {
        ...prev,
        [lineId]: {
          scopeKey,
          draftId,
          lineId,
          sku,
          qty,
          seq,
          status: 'pending',
          shops: keepShops,
        },
      }
    })

    const isStillCurrent = () => {
      if (!mountedRef.current) return false
      if (scopeKeyRef.current !== scopeKey) return false
      if (lookupSeqByLineRef.current[lineId] !== seq) return false
      const currentDraftId = serverIdRef.current ?? draftRef.current?.id ?? 'local'
      if (currentDraftId !== draftId) return false
      const activeLine = draftRef.current?.lines.find((l) => l.kind === 'goods' && l.lineId === lineId)
      if (!activeLine || activeLine.kind !== 'goods') return false
      if (activeLine.sku !== sku || (activeLine.count ?? null) !== qty) return false
      return true
    }

    try {
      const res = await fetch('/api/requests/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          lookupSkus: [sku],
          lookupQtyBySku: qty && qty > 0 ? { [String(sku)]: qty } : undefined,
          language,
          activeWorkspaceId,
          actingMode,
        }),
      })
      if (!isStillCurrent()) return
      if (!res.ok) {
        setLookupByLine((prev) => {
          const prior = prev[lineId]
          const keepShops =
            prior && prior.scopeKey === scopeKey && prior.draftId === draftId && prior.sku === sku
              ? prior.shops.map((o) => ({ ...o, canSupplyQty: null }))
              : []
          return {
            ...prev,
            [lineId]: {
              scopeKey,
              draftId,
              lineId,
              sku,
              qty,
              seq,
              status: 'error',
              shops: keepShops,
              error: 'Could not load shop options right now. Tap Retry.',
            },
          }
        })
        return
      }
      const data = await res.json()
      if (!isStillCurrent()) return
      const nextShops = ((data?.shopOptionsBySku?.[sku] ?? data?.shopOptionsBySku?.[String(sku)] ?? []) as ShopOpt[]).map(
        (o) => ({ ...o, canSupplyQty: typeof o.canSupplyQty === 'boolean' ? o.canSupplyQty : null }),
      )
      setLookupByLine((prev) => ({
        ...prev,
        [lineId]: {
          scopeKey,
          draftId,
          lineId,
          sku,
          qty,
          seq,
          status: 'ready',
          shops: nextShops,
        },
      }))
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return
      if (!isStillCurrent()) return
      setLookupByLine((prev) => {
        const prior = prev[lineId]
        const keepShops =
          prior && prior.scopeKey === scopeKey && prior.draftId === draftId && prior.sku === sku
            ? prior.shops.map((o) => ({ ...o, canSupplyQty: null }))
            : []
        return {
          ...prev,
          [lineId]: {
            scopeKey,
            draftId,
            lineId,
            sku,
            qty,
            seq,
            status: 'error',
            shops: keepShops,
            error: 'Could not reach shops. Check your connection and retry.',
          },
        }
      })
    } finally {
      if (lookupAbortByLineRef.current[lineId] === ctrl) {
        delete lookupAbortByLineRef.current[lineId]
      }
    }
  }

  const history = useSamHistory(compact ? userId : undefined, activeWorkspaceId, actingMode)
  const labels = chatLabels[language]
  const [resumed, setResumed] = useState(false)
  const [aiDraft, setAiDraft] = useState<string | null>(null)
  const [sending, setSending] = useState(homeRequest?.text ?? '')
  const docked = compact && Boolean(resumed || busy || draft || error || conflictMsg)
  const message = sending || draft?.originalText
  const older = history.turns.filter(turn => turn.id !== draft?.id || Boolean(sending))
  const currentRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLFormElement>(null)
  const responseRef = useRef<HTMLDivElement>(null)
  const startBarTop = useRef<number | null>(null)
  const revealAfter = useRef(0)

  // Measure before changing layout, then animate only the translation to the new position.
  useLayoutEffect(() => {
    const bar = composerRef.current
    const response = responseRef.current
    if (!docked || !bar || !response) return
    const start = startBarTop.current
    startBarTop.current = null
    const current = currentRef.current
    if (current) {
      // Keep the start of a long reply visible; short exchanges settle at the bottom.
      response.scrollTop += current.getBoundingClientRect().top - response.getBoundingClientRect().top - 8
    }
    // Keep focus in the dialog when the touch keyboard or send button disappears.
    if (busy && (matchMedia('(pointer: coarse)').matches || document.activeElement === document.body)) {
      response.focus({ preventScroll: true })
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (start !== null) {
      const distance = start - bar.getBoundingClientRect().top
      bar.animate([{ translate: `0 ${distance}px` }, { translate: '0 0' }], {
        duration: 540, easing: 'cubic-bezier(.22,.75,.2,1)',
      })
      revealAfter.current = performance.now() + 320
    }
    if (!busy && current) {
      current.querySelector('.sam-feedback')?.animate([{ opacity: 0, translate: '0 12px' }, { opacity: 1, translate: '0 0' }], {
        duration: 360, easing: 'cubic-bezier(.22,.75,.2,1)',
        delay: Math.max(0, revealAfter.current - performance.now()), fill: 'backwards',
      })
    }
  }, [busy, docked, draft?.id])

  // The history hook has assigned this workspace's thread by now. Cancel a
  // discarded mount (including Strict Mode replay) before starting its request.
  useEffect(() => {
    if (!homeRequest) return
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) void runResolve(homeRequest.text, homeRequest.source, null)
    })
    return () => { cancelled = true }
  }, [homeRequest])

  async function runResolve(
    inputText: string,
    source: 'typed' | 'transcript' | 'reviewed_document',
    previous: RequestDraft | null,
    scopeOverride?: boolean,
  ) {
    const trimmed = inputText.trim()
    if (!trimmed) {
      setError(t(language, 'no_match'))
      return
    }
    const seq = ++seqRef.current
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    if (compact && !docked && composerRef.current) {
      startBarTop.current = composerRef.current.getBoundingClientRect().top
    }
    const newMessage = compact && !previous && scopeOverride === undefined
    const submittedVersion = inputVersionRef.current
    let delivered = false
    if (newMessage) {
      inputSource.current = 'typed'
      setSending(trimmed)
      setText('')
    }
    setBusy(true)
    setError('')
    setConflictMsg('')
    cancelSpeechNow()

    try {
      // Preserve pending edits before submitting a follow-up or correction.
      if (previous && conflictRef.current) return
      if ((previous || compact) && saveTimerRef.current && draft) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
        const flushed = await persistDraftOrdered(previous ?? draft)
        if (flushed.status === 'conflict' || (compact && flushed.status !== 'ok')) return
      } else {
        await saveChainRef.current
      }
      const estimate = newMessage ? (draft ? draft.samChat?.estimate : await history.latestEstimate()) : undefined
      if (seqRef.current !== seq || ctrl.signal.aborted) return
      const res = await fetch('/api/requests/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(25000)]),
        body: JSON.stringify({
          text: trimmed,
          samThread: history.thread.current,
          estimate,
          source,
          language,
          activeWorkspaceId,
          actingMode,
          includeAllWorkspaces: scopeOverride ?? includeAllWorkspaces,
          draftId: previous ? (serverIdRef.current ?? previous.id) : undefined,
          expectedServerRevision: previous ? serverRevRef.current : null,
          previousDraft: previous,
          persist: true,
        }),
      })
      const data = await res.json()
      if (seqRef.current !== seq) return
      if (res.status === 409) {
        setConflictMsg(data.error || 'Draft was updated elsewhere. Reload the latest version.')
        return
      }
      if (!res.ok) {
        setError(data.error || 'Could not review that request.')
        return
      }
      const nextDraft = data.draft as RequestDraft
      const resolvedDraftId = data.persistedId ?? nextDraft.id
      if (data.persistedId) {
        serverIdRef.current = data.persistedId
        serverRevRef.current = data.persistedRevision
        syncOpaqueDraftUrl(data.persistedId)
      } else if (!previous) {
        serverIdRef.current = null
        serverRevRef.current = null
        syncOpaqueDraftUrl(null)
      }
      cancelAllLookups()
      const currentScope = scopeKeyRef.current
      const rawBySku = (data.shopOptionsBySku ?? {}) as Record<number | string, ShopOpt[]>
      const nextLookup: Record<string, LineLookupEntry> = {}
      for (const l of nextDraft.lines) {
        if (l.kind === 'goods' && l.sku !== null) {
          const nextSeq = (lookupSeqByLineRef.current[l.lineId] ?? 0) + 1
          lookupSeqByLineRef.current[l.lineId] = nextSeq
          const opts = rawBySku[l.sku] ?? rawBySku[String(l.sku)] ?? []
          nextLookup[l.lineId] = {
            scopeKey: currentScope,
            draftId: resolvedDraftId,
            lineId: l.lineId,
            sku: l.sku,
            qty: l.count ?? null,
            seq: nextSeq,
            status: 'ready',
            shops: opts.map((o) => ({ ...o, canSupplyQty: typeof o.canSupplyQty === 'boolean' ? o.canSupplyQty : null })),
          }
        }
      }
      if (compact) {
        history.remember({
          id: nextDraft.id,
          message: nextDraft.originalText,
          reply: nextDraft.samChat?.reply ?? data.readbackText ?? nextDraft.questions[0]?.message ?? '',
        })
        setResumed(true)
        setOptionalAssistNote('')
      }
      setAiDraft(data.sarvamTextEnabled && newMessage ? nextDraft.id : null)
      setDraft(nextDraft)
      delivered = true
      setReadbackText(data.readbackText ?? '')
      setLookupByLine(nextLookup)
      setTaskSummary(data.taskSummary ?? [])
      setQuoteMatches(data.matchingQuoteRequests ?? [])
      if (previous) {
        setCorrection('')
        // Reconcile client op refs and UI badges strictly with preserved server pendingOps!
        const nextOps = nextDraft.pendingOps ?? {}
        const nextMem: Record<string, { hash: string; key: string }> = {}
        const nextBadges: Record<string, { ok: boolean; text: string }> = {}
        for (const l of nextDraft.lines) {
          const op = nextOps[l.lineId]
          if (!op) continue
          nextMem[l.lineId] = { hash: op.hash, key: op.key }
          if (op.state === 'sent') {
            nextBadges[l.lineId] = { ok: true, text: op.text ?? 'Sent earlier.' }
          } else {
            nextBadges[l.lineId] = {
              ok: false,
              text: 'Previous attempt may have reached the server. Retry safely — duplicates are prevented.',
            }
          }
        }
        idemByLineRef.current = nextMem
        setSentByLine(nextBadges)
      } else {
        setSentByLine({})
        idemByLineRef.current = {}
      }
    } catch (e) {
      if ((e as Error)?.name === 'AbortError' || seqRef.current !== seq) return
      setError('Could not reach the server. Check your connection and try again.')
    } finally {
      if (seqRef.current === seq) {
        // Restore a failed send only if the user hasn't started another message.
        if (newMessage && !delivered && inputVersionRef.current === submittedVersion) {
          inputSource.current = source
          setText(value => value || inputText)
        }
        setSending('')
        setBusy(false)
      }
    }
  }

  async function handleDiscard() {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    stopMediaAndSpeech()
    cancelAllLookups()
    const idToDelete = serverIdRef.current
    if (compact && draft) {
      history.forget(draft.id)
      setResumed(history.turns.some(turn => turn.id !== draft.id))
    }
    if (draft) {
      for (const l of draft.lines) {
        clearStoredOp(opStorageKey(userId, idToDelete ?? draft.id, l.lineId))
      }
    }
    serverIdRef.current = null
    serverRevRef.current = null
    idemByLineRef.current = {}
    setDraft(null)
    setReadbackText('')
    setLookupByLine({})
    setTaskSummary([])
    setQuoteMatches([])
    setSentByLine({})
    setConflictMsg('')
    setConflictState(null)
    setSaveNotice('')
    setError('')
    syncOpaqueDraftUrl(null)
    if (idToDelete) {
      try {
        await fetch(`/api/requests/draft?id=${encodeURIComponent(idToDelete)}`, {
          method: 'DELETE',
        })
      } catch {
        // non-blocking cleanup
      }
    }
  }

  async function handleHelpInterpret() {
    if (!draft) return
    const mySeq = ++helpSeqRef.current
    const startScope = scopeKeyRef.current
    const startInputVersion = inputVersionRef.current
    helpAbortRef.current?.abort()
    const ctrl = new AbortController()
    helpAbortRef.current = ctrl
    setBusy(true)
    try {
      const res = await fetch('/api/buyer/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          action: 'interpret',
          optInAssist: true,
          text: draft.originalText,
          lang: language,
          draftId: serverIdRef.current,
          draftRevision: serverRevRef.current,
        }),
      })
      const data = await res.json()
      if (
        !mountedRef.current ||
        helpSeqRef.current !== mySeq ||
        scopeKeyRef.current !== startScope ||
        inputVersionRef.current !== startInputVersion
      ) {
        return
      }
      if (!res.ok) {
        setOptionalAssistNote(
          data.error ||
            (language === 'mr-IN'
              ? 'पर्यायी AI मदत ऑफलाइन मोडमध्ये बंद आहे — वरील प्रश्नाचे उत्तर द्या किंवा मजकूर थेट बदला.'
              : language === 'hi-IN'
                ? 'वैकल्पिक AI मदद ऑफ़लाइन मोड में बंद है — ऊपर के प्रश्न का उत्तर दें या सीधे बदलाव करें।'
                : 'Optional AI help is turned off in offline mode — answer the prompt above or edit the text directly.'),
        )
        return
      }
      if (data.draft?.question) {
        setOptionalAssistNote(String(data.draft.question))
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return
      if (!mountedRef.current || helpSeqRef.current !== mySeq) return
      setOptionalAssistNote('Could not reach optional interpretation help. Your draft remains editable.')
    } finally {
      if (mountedRef.current && helpSeqRef.current === mySeq) {
        helpAbortRef.current = null
        setBusy(false)
      }
    }
  }

  function handleUseSampleTranscript() {
    const sample = t(language, 'example_project')
    recorder.resetMic()
    submitMessage(sample, 'transcript')
  }

  function handlePhotoTap() {
    if (isPersonal) {
      setPhotoOpen(true)
      return
    }
    onClose?.()
    router.push('/scan')
  }

  function updateLine(lineId: string, updater: (l: DraftLine) => DraftLine) {
    applyLocalDraftUpdate(
      (prev) => ({
        ...prev,
        revision: prev.revision + 1,
        lines: prev.lines.map((l) => (l.lineId === lineId ? updater(l) : l)),
      }),
      lineId,
    )
  }

  function removeLine(lineId: string) {
    cancelLineLookup(lineId)
    setLookupByLine((prev) => {
      if (!(lineId in prev)) return prev
      const copy = { ...prev }
      delete copy[lineId]
      return copy
    })
    applyLocalDraftUpdate(
      (prev) => ({
        ...prev,
        revision: prev.revision + 1,
        lines: prev.lines.filter((l) => l.lineId !== lineId),
        changes: [
          language === 'mr-IN'
            ? 'ओळ काढली. इतर ओळी तशाच ठेवल्या आहेत.'
            : language === 'hi-IN'
              ? 'लाइन हटाई गई। बाकी आइटम वैसे ही हैं।'
              : 'Removed line. Other lines are unchanged.',
        ],
      }),
      lineId,
    )
  }

  function chooseQuestionOption(
    field: string,
    lineId: string | undefined,
    choice: { sku?: number; count?: number; isoDate?: string; label: string; value: string },
  ) {
    applyLocalDraftUpdate((prev) => {
      let nextSharedDate = prev.sharedDate
      let nextLines = prev.lines.map((l) => ({ ...l }))
      if (field === 'date' && choice.isoDate) {
        nextSharedDate = choice.isoDate
        nextLines = nextLines.map((l) => ({ ...l, requestedDate: choice.isoDate! }))
      } else if (field === 'date' && choice.value.startsWith('date:')) {
        const [, targetId, iso] = choice.value.split(':')
        nextLines = nextLines.map((l) => (l.lineId === targetId ? { ...l, requestedDate: iso } : l))
      } else if ((field === 'variant' || field === 'pack') && choice.sku !== undefined && lineId) {
        nextLines = nextLines.map((l) => {
          if (l.kind === 'goods' && l.lineId === lineId) {
            const nextCount = choice.count ?? l.count
            return {
              ...l,
              sku: choice.sku!,
              packLabel: choice.label,
              count: nextCount,
              overCheckoutLimit: (nextCount ?? 0) > MAX_CHECKOUT_QTY,
            }
          }
          return l
        })
      } else if (field === 'price_basis') {
        if (!prev.quoteDraft) return prev
        const basis = choice.value === 'basis:pack' ? 'per_pack' : 'per_unit'
        const updatedQuote = applyQuotePriceBasis(prev.quoteDraft, basis)
        return {
          ...prev,
          revision: prev.revision + 1,
          quoteDraft: updatedQuote,
          questions: prev.questions.filter((qItem) => qItem.field !== 'price_basis'),
          changes: [`Confirmed price basis: ${choice.label}`],
        }
      } else if (field === 'count' && choice.count !== undefined && choice.value.startsWith('count:')) {
        const [, targetId, rawCount] = choice.value.split(':')
        const n = Number(rawCount)
        nextLines = nextLines.map((l) =>
          l.kind === 'goods' && l.lineId === targetId
            ? { ...l, count: n, overCheckoutLimit: n > MAX_CHECKOUT_QTY }
            : l,
        )
      }
      return {
        ...prev,
        revision: prev.revision + 1,
        sharedDate: nextSharedDate,
        lines: nextLines,
        questions: prev.questions.filter((q) => !(q.field === field && q.lineId === lineId)),
        changes: [`Confirmed: ${choice.label}`],
      }
    }, lineId)

    // Direct authoritative SKU lookup (line-scoped & quantity-aware without reparsing display label!)
    if ((field === 'variant' || field === 'pack') && choice.sku !== undefined && lineId) {
      const targetLine = draft?.lines.find((l) => l.kind === 'goods' && l.lineId === lineId)
      const qVal = choice.count ?? (targetLine && targetLine.kind === 'goods' ? targetLine.count : null)
      void lookupOffersForLine(lineId, choice.sku, qVal)
    }
  }

  function getOrCreatePersistedOp(line: DraftLine): { key: string; hash: string } {
    const hash = stableLinePayloadHash(line, draft?.sharedDate ?? null, draft?.sharedLocation ?? null)
    const dId = serverIdRef.current ?? draft?.id ?? 'local'
    const sKey = opStorageKey(userId, dId, line.lineId)
    const fromMem = idemByLineRef.current[line.lineId]
    if (fromMem && fromMem.hash === hash) return fromMem
    const fromDraft = draft?.pendingOps?.[line.lineId]
    if (fromDraft && fromDraft.hash === hash) {
      idemByLineRef.current[line.lineId] = { hash, key: fromDraft.key }
      return { hash, key: fromDraft.key }
    }
    const fromLocal = readStoredOp(sKey)
    if (fromLocal && fromLocal.hash === hash) {
      idemByLineRef.current[line.lineId] = { hash, key: fromLocal.key }
      return { hash, key: fromLocal.key }
    }
    const key = makeClientKey(line.kind === 'goods' ? 'enq' : 'svc')
    idemByLineRef.current[line.lineId] = { hash, key }
    return { hash, key }
  }

  async function persistOpState(lineId: string, entry: OpRecord): Promise<SaveResult | null> {
    const curDraft = latestDraftRef.current
    const dId = serverIdRef.current ?? curDraft?.id ?? 'local'
    writeStoredOp(opStorageKey(userId, dId, lineId), entry)
    if (!curDraft) return null
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const updated: RequestDraft = {
      ...curDraft,
      pendingOps: { ...(curDraft.pendingOps ?? {}), [lineId]: entry },
    }
    latestDraftRef.current = updated
    setDraft(updated)
    return persistDraftOrdered(updated)
  }

  async function sendGoodsEnquiry(line: Extract<DraftLine, { kind: 'goods' }>) {
    if (conflictRef.current) {
      setError('Resolve the edit conflict before sending.')
      return
    }
    // FIX: SKU 0 (Paneer) is VALID! Check `line.sku === null`, never `!line.sku`.
    if (line.sku === null || !line.count || !line.selectedShopOrgId) {
      setError('Select a pack, quantity, and shop before sending.')
      return
    }
    const reqDate = line.requestedDate ?? draft?.sharedDate
    const reqLoc = (line.location ?? draft?.sharedLocation ?? '').trim()
    if (!reqDate || !reqLoc) {
      setError('Confirm the pickup date and area before sending.')
      return
    }
    setSendBusyLine(line.lineId)
    setError('')
    try {
      const op = getOrCreatePersistedOp(line)
      const saved = await persistOpState(line.lineId, { key: op.key, hash: op.hash, state: 'pending' })
      if (!saved || saved.status !== 'ok') {
        setSentByLine((prev) => ({
          ...prev,
          [line.lineId]: {
            ok: false,
            text:
              saved?.status === 'conflict'
                ? 'Resolve the edit conflict before sending.'
                : 'Could not save the retry key before sending. Nothing was sent — try again.',
          },
        }))
        return
      }
      const res = await fetch('/api/enquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shopOrgId: line.selectedShopOrgId,
          sku: line.sku,
          requestedQty: line.count,
          requestedDate: reqDate,
          pickupLocation: reqLoc,
          fulfilmentMode: 'pickup',
          buyerNote: `Requested for ${formatIstCalendarDate(reqDate, language)}`,
          idempotencyKey: op.key,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not send enquiry.')
      const shopName =
        (lookupByLine[line.lineId]?.shops ?? []).find((s) => s.shopOrgId === line.selectedShopOrgId)?.shopName ?? 'the shop'
      const okText = `Sent to ${shopName} for ${line.count} × ${line.label}. No order has been placed yet.`
      await persistOpState(line.lineId, { key: op.key, hash: op.hash, state: 'sent', text: okText })
      setSentByLine((prev) => ({
        ...prev,
        [line.lineId]: { ok: true, text: okText },
      }))
      router.refresh()
    } catch (e) {
      setSentByLine((prev) => ({
        ...prev,
        [line.lineId]: { ok: false, text: friendlyNetworkError(e) },
      }))
    } finally {
      setSendBusyLine(null)
    }
  }

  async function sendServiceEnquiry(line: Extract<DraftLine, { kind: 'service' }>) {
    if (conflictRef.current) {
      setError('Resolve the edit conflict before sending.')
      return
    }
    if (!line.listingId) {
      setError('Choose a service listing from Explore before sending.')
      return
    }
    const reqDate = line.requestedDate ?? draft?.sharedDate
    const reqLoc = (line.location ?? draft?.sharedLocation ?? '').trim()
    if (!reqDate || !reqLoc) {
      setError('Confirm the preferred date and service area before sending.')
      return
    }
    setSendBusyLine(line.lineId)
    setError('')
    try {
      const op = getOrCreatePersistedOp(line)
      const saved = await persistOpState(line.lineId, { key: op.key, hash: op.hash, state: 'pending' })
      if (!saved || saved.status !== 'ok') {
        setSentByLine((prev) => ({
          ...prev,
          [line.lineId]: {
            ok: false,
            text:
              saved?.status === 'conflict'
                ? 'Resolve the edit conflict before sending.'
                : 'Could not save the retry key before sending. Nothing was sent — try again.',
          },
        }))
        return
      }
      const res = await fetch('/api/services/enquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceListingId: line.listingId,
          requestedDate: reqDate,
          serviceArea: reqLoc,
          scopeNote: line.scopeText,
          idempotencyKey: op.key,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not request service quote.')
      const okText = `Sent to ${line.providerName ?? 'the provider'}. Waiting for a price and time.`
      await persistOpState(line.lineId, { key: op.key, hash: op.hash, state: 'sent', text: okText })
      setSentByLine((prev) => ({
        ...prev,
        [line.lineId]: { ok: true, text: okText },
      }))
      router.refresh()
    } catch (e) {
      setSentByLine((prev) => ({
        ...prev,
        [line.lineId]: { ok: false, text: friendlyNetworkError(e) },
      }))
    } finally {
      setSendBusyLine(null)
    }
  }

  async function openLineInExplore(line: Extract<DraftLine, { kind: 'goods' }>) {
    if (conflictRef.current) {
      return
    }
    if (draft) {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      const saved = await persistDraftOrdered(draft)
      if (saved.status !== 'ok') {
        // Never navigate to Explore with stale or conflicted server state!
        return
      }
    }
    onClose?.()
    if (serverIdRef.current) {
      router.push(
        `/explore?draft=${encodeURIComponent(serverIdRef.current)}&line=${encodeURIComponent(line.lineId)}&sku=${line.sku}&qty=${line.count}`,
      )
    } else {
      router.push(`/explore?sku=${line.sku}&qty=${line.count}`)
    }
  }

  function toggleReadSummary() {
    if (speaking || showSummary) {
      cancelSpeechNow()
      return
    }
    if (!draft) return
    // Always rebuild spoken summary from the CURRENT structured draft lines before speaking!
    const liveSummary = draft.samChat?.estimateOnly ? draft.samChat.reply :
      draft.intent === 'show_tasks' || draft.intent === 'invoice_balance'
        ? readbackText
        : buildDraftReadbackText(draft, [])
    setReadbackText(liveSummary)
    const localVoice = findVerifiedLocalVoice(language)
    if (localVoice && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(liveSummary)
      utter.lang = localVoice.lang
      utter.rate = 0.93
      utter.volume = 0.84
      utter.voice = localVoice
      utter.onstart = () => setSpeaking(true)
      utter.onend = () => setSpeaking(false)
      utter.onerror = (e) => {
        setSpeaking(false)
        if (e.error !== 'canceled' && e.error !== 'interrupted') setShowSummary(true)
      }
      window.speechSynthesis.cancel()
      window.speechSynthesis.speak(utter)
    } else {
      setShowSummary(true)
    }
  }

  async function openPrefillInTrade(href: string) {
    if (!draft || draft.quoteDraft?.priceBasis === 'ambiguous') return
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const saved = await persistDraftOrdered(draft)
    if (saved.status !== 'ok') return
    onClose?.()
    router.push(`${href}&draftQuote=${encodeURIComponent(saved.id)}`)
  }

  const chooseShopLabel =
    language === 'mr-IN' ? 'दुकान निवडा' : language === 'hi-IN' ? 'दुकान चुनें' : t(language, 'btn_choose_shop')
  const viewExploreLabel =
    language === 'mr-IN' ? 'Explore मध्ये पहा' : language === 'hi-IN' ? 'Explore में देखें' : 'View in Explore'
  const canSupplyLabel =
    language === 'mr-IN' ? 'आता उपलब्ध' : language === 'hi-IN' ? 'अभी उपलब्ध' : 'Can supply now'
  const checkingAvailLabel =
    language === 'mr-IN' ? 'उपलब्धता तपासत आहे…' : language === 'hi-IN' ? 'उपलब्धता जांच रहे हैं…' : 'Checking availability…'
  const askForQtyLabel = (count: number | null) =>
    language === 'mr-IN'
      ? `${count ?? ''} युनिटबद्दल विचारा`
      : language === 'hi-IN'
        ? `${count ?? ''} यूनिट के बारे में पूछें`
        : `Ask about ${count ?? ''} units`

  const recording = recorder.isListening || recorder.isRequesting
  const micLabel = recorder.isListening ? t(language, 'btn_stop_audio') : recorder.isRequesting ? 'Cancel' : t(language, 'btn_speak')
  const micButton = (
    <button
      type="button"
      className="p6-tool-btn"
      aria-label={micLabel}
      disabled={recorder.isBusy || (compact && busy)}
      onClick={() => void recorder.toggleRecord()}
    >
      {recording ? <Square size={15} aria-hidden /> : <Mic size={16} aria-hidden />}
    </button>
  )

  function focusComposer() {
    requestAnimationFrame(() => composerRef.current?.querySelector<HTMLElement>('.p6-composer-input')?.focus({ preventScroll: true }))
  }

  function submitMessage(value: string, source: HomeRequest['source']) {
    const trimmed = value.trim()
    if (busy || recorder.isBusy || !trimmed || recording) return
    if (compact) {
      void runResolve(trimmed, source, null)
      return
    }
    const opener = composerRef.current?.querySelector('input')
    if (!opener || !askSam?.current?.({ text: trimmed, source, opener })) return
    recorder.resetMic()
    inputSource.current = 'typed'
    setText('')
  }

  function editRequest(value: string) {
    if (!value.trim()) inputSource.current = 'typed'
    recorder.onInputEdited()
    setText(value)
  }

  const composer = (
    <form
      ref={composerRef}
      className="p6-composer-card"
      onSubmit={(e) => {
        e.preventDefault()
        submitMessage(text, inputSource.current)
      }}
    >
      {!compact ? (
        <>
          <SamatvaBrandMark size={26} />
          <input
            id="p6-home-input"
            type="text"
            enterKeyHint="send"
            onKeyDown={event => {
              if (event.key === 'Enter' && (event.repeat || event.nativeEvent.isComposing)) event.preventDefault()
            }}
            className="p6-composer-input"
            aria-label={t(language, 'home_prompt')}
            placeholder={t(language, 'home_request')}
            value={text}
            onChange={(e) => editRequest(e.target.value)}
          />
          <button type="button" className="sam-request-upload" onClick={() => setPhotoOpen(true)}
            disabled={busy || recording || recorder.isBusy} aria-label={t(language, 'btn_photo')} title={t(language, 'btn_photo')}>
            <Paperclip size={21} aria-hidden />
          </button>
          {text.trim() && !recording ? (
            <button type="submit" className="p6-tool-btn" aria-label={t(language, 'btn_review')} disabled={busy || recorder.isBusy}>
              {busy ? '…' : <ArrowRight size={20} aria-hidden />}
            </button>
          ) : micButton}
        </>
      ) : (
        <>
          <button type="button" className="sam-attach" disabled={busy || recording || recorder.isBusy} onClick={handlePhotoTap}
            aria-label={t(language, 'btn_photo')} title={t(language, 'btn_photo')}>
            <Camera size={21} aria-hidden />
          </button>
          <textarea
            aria-label={t(language, 'home_prompt')}
            id="p6-ask-input"
            enterKeyHint="send"
            className="p6-composer-input"
            rows={1}
            placeholder={language === 'hi-IN' ? 'अपनी भाषा में पूछें' : language === 'mr-IN' ? 'तुमच्या भाषेत विचारा' : 'Ask in your language'}
            value={text}
            onChange={(e) => editRequest(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (e.repeat) return
                e.currentTarget.form?.requestSubmit()
              }
            }}
          />
          <div className="p6-composer-left">
            {isPersonal && !docked ? (
              <Conversation key={currentScopeKey} language={language} apply={editRequest}
                hasText={Boolean(text)} recording={recording} clearMicStatus={() => recorder.setMicMessage('')}
                disabled={busy || recorder.isBusy || recorder.micState === 'recorded'}
                record={() => void recorder.toggleRecord()}>
                {micButton}
              </Conversation>
            ) : micButton}
          </div>
          {text.trim() && !recording && (
            <button type="submit" className="sam-send" disabled={busy || recorder.isBusy}
              aria-label={t(language, 'btn_review')} title={t(language, 'btn_review')}>
              {busy ? '…' : <ArrowRight size={20} aria-hidden />}
            </button>
          )}
        </>
      )}
    </form>
  )

  const feedback = (
    <>
      {recorder.micMessage && (
        <div className="p6-question-box sam-mic-feedback" role="status" aria-live="polite" style={{ display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <MicOff size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
            <span>{recorder.micMessage}</span>
          </div>
          {recorder.isRequesting && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="p6-tool-btn" onClick={recorder.cancelRecording}>
                Cancel
              </button>
            </div>
          )}
          {recorder.isListening && (
            <small className="p6-num">Elapsed: {recorder.recordSeconds}s / {MAX_AUDIO_DURATION_SECONDS}s</small>
          )}
          {recorder.micState === 'recorded' && recorder.recordedUrl && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="p6-tool-btn"
                onClick={recorder.replayClip}
              >
                <Play size={14} aria-hidden /> Replay
              </button>
              <button type="button" className="p6-primary-btn" disabled={busy || recorder.isBusy} onClick={() => void recorder.useRecording()}>
                Use recording
              </button>
              <button type="button" className="p6-tool-btn" onClick={recorder.discardClip}>
                Discard clip
              </button>
            </div>
          )}
          {(recorder.micState === 'disabled' || recorder.micState === 'denied' || recorder.micState === 'unsupported' || recorder.micState === 'error') && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="p6-chip" onClick={handleUseSampleTranscript}>
                Try sample transcript
              </button>
            </div>
          )}
        </div>
      )}

      {conflictMsg && (
        <div className="sam-alert err" role="alert" style={{ display: 'grid', gap: 8 }}>
          <span>{conflictMsg}</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {conflictState && (!conflictState.serverDraft || conflictState.serverRevision === null) ? (
              <button
                type="button"
                className="p6-tool-btn"
                onClick={() => void retryLoadConflictSnapshot()}
              >
                Retry loading saved version
              </button>
            ) : (
              <button
                type="button"
                className="p6-tool-btn"
                onClick={() => void resolveConflictUseServer()}
              >
                Use saved version
              </button>
            )}
            {conflictState && (
              <button
                type="button"
                className="p6-secondary-btn"
                disabled={!conflictState.serverDraft || conflictState.serverRevision === null}
                onClick={() => void resolveConflictKeepLocal()}
              >
                Keep my edit
              </button>
            )}
          </div>
        </div>
      )}

      {saveNotice && (
        <small style={{ color: 'var(--sam-warn)', fontWeight: 600 }}>{saveNotice}</small>
      )}

      {error && (
        <div className="sam-alert err" role="alert">
          {error}
        </div>
      )}

      {compact && !docked && (
        <div className="ask-tools">
          <Link href="/activity" onClick={onClose}>
            <History size={17} aria-hidden />
            {t(language, 'nav_activity')}
          </Link>
        </div>
      )}

      {compact && draft?.samChat?.estimateOnly ? (
        <section className="p6-review-panel" aria-label="Sample estimate">
          <strong className="sam-speaker">Sam</strong>
          <p className="sam-reply" dir="auto" role="status">{draft.samChat.reply}</p>
          <button type="button" className="p6-tool-btn" onClick={toggleReadSummary} aria-pressed={speaking || showSummary}>
            {speaking ? <Square size={14} aria-hidden /> : <Volume2 size={15} aria-hidden />}
            {speaking ? t(language, 'btn_stop_audio') : t(language, 'btn_read_summary')}
          </button>
          {draft.samChat.estimate && serverIdRef.current === draft.id && <SampleCheckout key={draft.id} id={draft.id} />}
          {showSummary && !speaking && <p role="status">Local voice unavailable. The estimate is shown above.</p>}
        </section>
      ) : compact && draft?.intent === 'greeting' ? (
        <>
          <strong className="sam-speaker">Sam</strong>
          <p className="sam-reply" dir="auto" role="status">{buildDraftReadbackText(draft, [])}</p>
        </>
      ) : draft && (
        <RequestReview
          key={draft.id}
          language={language}
          reply={compact ? draft.samChat?.reply || readbackText || buildDraftReadbackText(draft, []) : undefined}
          expandable={compact && Boolean(draft.lines.length || draft.quoteDraft || taskSummary.length)}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {!compact && <h2 style={{ margin: 0, fontFamily: 'var(--sam-font-display)', fontSize: 19, color: 'var(--sam-forest)' }}>
              {t(language, 'review_heading')}
            </h2>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {(draft.lines.length > 0 || taskSummary.length > 0 || Boolean(draft.quoteDraft)) && (
                <button type="button" className="p6-tool-btn" onClick={toggleReadSummary} aria-pressed={speaking || showSummary}>
                  {speaking && compact && <span className="sam-orb sam-readback" aria-hidden><SamDrop mode="speaking" /></span>}
                  {speaking ? <Square size={14} aria-hidden /> : <Volume2 size={15} aria-hidden />}
                  {speaking
                    ? t(language, 'btn_stop_audio')
                    : hasVerifiedLocalVoice
                      ? `${t(language, 'btn_read_summary')} · Browser voice (local)`
                      : t(language, 'btn_read_summary')}
                </button>
              )}
              {(draft.lines.length === 0 || draft.questions.length > 0) && (
                <button
                  type="button"
                  className="p6-tool-btn"
                  disabled={busy}
                  onClick={() => void handleHelpInterpret()}
                >
                  {language === 'mr-IN' ? 'मदतीसाठी विचारा' : language === 'hi-IN' ? 'समझने में मदद' : 'Help interpret'}
                </button>
              )}
              <button type="button" className="p6-tool-btn" onClick={() => void handleDiscard()}>
                {t(language, 'btn_clear')}
              </button>
            </div>
          </div>

          {!compact && (
            <div className="p6-diff-note" style={{ display: 'grid', gap: 2 }}>
              <small>{t(language, 'sim_notice')}</small>
              <small>
                <strong>
                  {language === 'mr-IN'
                    ? `ऐकलेले (${draft.source === 'transcript' ? 'नमुना मसुदा' : draft.source}):`
                    : language === 'hi-IN'
                      ? `जो सुना (${draft.source === 'transcript' ? 'सैंपल टेक्स्ट' : draft.source}):`
                      : `What was heard (${draft.source === 'transcript' ? 'sample transcript' : draft.source}):`}
                </strong>{' '}
                {draft.originalText}
              </small>
              <small>
                <strong>
                  {language === 'mr-IN'
                    ? 'SAMATVA ला समजलेले:'
                    : language === 'hi-IN'
                      ? 'SAMATVA ने क्या समझा:'
                      : 'What SAMATVA understood:'}
                </strong>{' '}
                {draft.intent === 'supplier_quote_draft' && draft.quoteDraft
                  ? draft.quoteDraft.priceBasis === 'ambiguous'
                    ? `${draft.quoteDraft.cartons} packs × ${draft.quoteDraft.unitsPerCarton} (${language === 'mr-IN' ? 'खाली प्रति नग किंवा प्रति पॅक निवडा' : language === 'hi-IN' ? 'नीचे प्रति इकाई या प्रति पैक चुनें' : 'confirm per unit or per pack below'})`
                    : `${draft.quoteDraft.cartons} packs × ${draft.quoteDraft.unitsPerCarton} (${formatRupees(draft.quoteDraft.deliveredTotalPaise)} total)`
                  : draft.lines.length > 0
                    ? draft.lines.map((l) => (l.kind === 'goods' ? `${l.count ?? '?'} × ${l.label}` : l.scopeText || l.title)).join('; ')
                    : language === 'mr-IN'
                      ? 'खाली स्पष्टीकरण आवश्यक'
                      : language === 'hi-IN'
                        ? 'नीचे स्पष्टीकरण आवश्यक'
                        : 'Needs clarification below'}
              </small>
              <small>
                <strong>
                  {language === 'mr-IN'
                    ? 'पुष्टी केल्यावर काय होईल:'
                    : language === 'hi-IN'
                      ? 'पुष्टि करने पर क्या होगा:'
                      : 'What will happen on confirmation:'}
                </strong>{' '}
                {language === 'mr-IN'
                  ? 'तुम्ही खालील स्वतंत्र पाठवा किंवा मंजूर करा बटण दाबेपर्यंत कोणतीही ऑर्डर, कोट किंवा बदल केला जात नाही.'
                  : language === 'hi-IN'
                    ? 'जब तक आप नीचे अलग से भेजने या पुष्टि का बटन नहीं दबाते, कोई ऑर्डर, कोट या बदलाव नहीं होता।'
                    : 'Nothing is ordered, quoted, or changed until you tap a specific send or confirm button below.'}
              </small>
            </div>
          )}

          {(draft.intent === 'commerce_request' || draft.intent === 'supplier_quote_draft') && draft.originalText && (
            <WordingCheck key={currentScopeKey + draft.id} language={language} workspace={isPersonal ? null : activeWorkspaceId}
              text={draft.originalText} ambiguous={draft.quoteDraft?.priceBasis === 'ambiguous'} />
          )}

          {optionalAssistNote && (
            <div className="p6-question-box" role="status" aria-live="polite">
              <span>{optionalAssistNote}</span>
            </div>
          )}

          {(showSummary || (speaking && !compact)) && readbackText && (
            <div className="p6-diff-note" role="status" aria-live="polite">
              {readbackText}
            </div>
          )}

          {draft.changes.length > 0 && (
            <div className="p6-diff-note" role="status" aria-live="polite">
              {draft.changes.join(' ')}
            </div>
          )}

          {/* Task summary / invoice balance intents */}
          {(draft.intent === 'show_tasks' || draft.intent === 'invoice_balance') && (
            <div style={{ display: 'grid', gap: 8 }}>
              {draft.intent === 'show_tasks' && (
                <label className="sam-checkbox-card" style={{ padding: '8px 12px', fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={includeAllWorkspaces}
                    onChange={(e) => {
                      const next = e.target.checked
                      setIncludeAllWorkspaces(next)
                      void runResolve(draft.originalText, draft.source, null, next)
                    }}
                  />
                  <span>Show tasks across all my workspaces</span>
                </label>
              )}
              {taskSummary.length === 0 ? (!compact && (
                <p style={{ margin: 0, fontSize: 14, color: 'var(--sam-ink-secondary)' }}>
                  {readbackText || t(language, 'caught_up')}
                </p>
              )) : (
                taskSummary.map((item) => (
                  <div key={item.id} className="p6-line-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
                    <div>
                      <b style={{ color: 'var(--sam-forest)' }}>{item.title}</b>
                      {item.reason && <small style={{ display: 'block' }}>{item.reason}</small>}
                    </div>
                    <Link href={item.href} className="p6-secondary-btn" onClick={() => onClose?.()}>
                      {item.primaryActionLabel ?? 'Open'} <ArrowRight size={14} />
                    </Link>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Supplier quote preview intent with explicit price-basis guard & save flush */}
          {draft.intent === 'supplier_quote_draft' && draft.quoteDraft && (
            <div className="p6-line-card">
              <b style={{ color: 'var(--sam-forest)' }}>Draft wholesale quote</b>
              {draft.quoteDraft.priceBasis === 'ambiguous' ? (
                <small style={{ color: 'var(--sam-warn)', fontWeight: 600 }}>
                  Choose per unit ({formatRupees(draft.quoteDraft.totalUnits * draft.quoteDraft.enteredRatePaise + draft.quoteDraft.deliveryFeePaise)}) or per pack ({formatRupees(draft.quoteDraft.cartons * draft.quoteDraft.enteredRatePaise + draft.quoteDraft.deliveryFeePaise)}) below before unlocking Trade prefill.
                </small>
              ) : draft.quoteDraft.priceBasis === 'per_pack' ? (
                <p className="p6-num" style={{ margin: 0, fontSize: 14 }}>
                  {draft.quoteDraft.cartons} packs × {formatRupees(draft.quoteDraft.enteredRatePaise)}/pack
                  {draft.quoteDraft.unitRatePaise !== null
                    ? ` (${formatRupees(draft.quoteDraft.unitRatePaise)}/unit)`
                    : ' (exact pack rate — does not divide evenly)'}{' '}
                  = <strong>{formatRupees(draft.quoteDraft.goodsSubtotalPaise)}</strong> · Delivery{' '}
                  <strong>{formatRupees(draft.quoteDraft.deliveryFeePaise)}</strong> · Total{' '}
                  <strong>{formatRupees(draft.quoteDraft.deliveredTotalPaise)}</strong>
                </p>
              ) : (
                <p className="p6-num" style={{ margin: 0, fontSize: 14 }}>
                  {draft.quoteDraft.cartons} packs × {draft.quoteDraft.unitsPerCarton} units ×{' '}
                  {formatRupees(draft.quoteDraft.unitRatePaise ?? draft.quoteDraft.enteredRatePaise)} ={' '}
                  <strong>{formatRupees(draft.quoteDraft.goodsSubtotalPaise)}</strong> · Delivery{' '}
                  <strong>{formatRupees(draft.quoteDraft.deliveryFeePaise)}</strong> · Total{' '}
                  <strong>{formatRupees(draft.quoteDraft.deliveredTotalPaise)}</strong>
                </p>
              )}
              <small>Nothing has been sent. Choose the matching restock request to prefill these terms:</small>
              {draft.quoteDraft.priceBasis === 'ambiguous' ? (
                <small style={{ color: 'var(--sam-ink-muted)' }}>
                  Trade prefill is locked until you confirm the price basis.
                </small>
              ) : quoteMatches.length > 0 ? (
                <div className="p6-route-links">
                  {quoteMatches.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className="p6-primary-btn"
                      onClick={() => void openPrefillInTrade(m.href)}
                    >
                      Prefill {m.title} <ArrowRight size={14} />
                    </button>
                  ))}
                </div>
              ) : (
                <Link href="/procurement" className="p6-secondary-btn" onClick={() => onClose?.()}>
                  Open Trade desk <ArrowRight size={14} />
                </Link>
              )}
            </div>
          )}

          {/* Clarifying questions with one-tap choices */}
          {draft.questions.map((q, idx) => compact && !q.choices?.length && draft.samChat?.reply.includes(q.message) ? null : (
            <div key={`${q.field}-${idx}`} className="p6-question-box" role="status" aria-live="polite">
              <span>{q.message}</span>
              {q.choices && q.choices.length > 0 && (
                <div className="p6-example-chips">
                  {q.choices.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      className="p6-chip"
                      onClick={() => chooseQuestionOption(q.field, q.lineId, c)}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}

          {/* Shared date & pickup area */}
          {draft.lines.length > 0 && (
            <div className="sam-form-grid">
              <label className="sam-field">
                {t(language, 'confirm_date')}
                <input
                  type="date"
                  value={draft.sharedDate ?? ''}
                  onChange={(e) => {
                    const iso = e.target.value || null
                    applyLocalDraftUpdate((prev) => ({
                      ...prev,
                      revision: prev.revision + 1,
                      sharedDate: iso,
                      lines: prev.lines.map((l) => ({ ...l, requestedDate: iso })),
                    }))
                  }}
                />
              </label>
              <label className="sam-field">
                {t(language, 'pickup_area')}
                <input
                  placeholder="e.g. Kothrud, Pune"
                  value={draft.sharedLocation ?? ''}
                  onChange={(e) => {
                    const loc = e.target.value || null
                    applyLocalDraftUpdate((prev) => ({
                      ...prev,
                      revision: prev.revision + 1,
                      sharedLocation: loc,
                      lines: prev.lines.map((l) => ({ ...l, location: loc })),
                    }))
                  }}
                />
              </label>
            </div>
          )}

          {/* Independently editable lines */}
          {draft.lines.map((line) => {
            const lineResult = sentByLine[line.lineId]
            if (line.kind === 'goods') {
              const currentScope = scopeKeyRef.current
              const currentDraftId = serverIdRef.current ?? draft.id
              const entry = lookupByLine[line.lineId]
              const isFreshMatch = Boolean(
                entry &&
                  entry.scopeKey === currentScope &&
                  entry.draftId === currentDraftId &&
                  entry.lineId === line.lineId &&
                  entry.sku === line.sku &&
                  entry.qty === (line.count ?? null) &&
                  (entry.seq === (lookupSeqByLineRef.current[line.lineId] ?? 0)),
              )
              const isSameSkuEntry = Boolean(
                entry &&
                  entry.scopeKey === currentScope &&
                  entry.draftId === currentDraftId &&
                  entry.sku === line.sku,
              )
              const shops = isSameSkuEntry ? entry.shops : []
              const lookupErr = isFreshMatch && entry.status === 'error' ? entry.error : undefined
              const isPendingLookup = isFreshMatch && entry.status === 'pending'
              const chosenShop = shops.find((s) => s.shopOrgId === line.selectedShopOrgId)
              const estPaise =
                chosenShop && line.count ? chosenShop.retailPricePaise * line.count : null
              return (
                <article key={line.lineId} className="p6-line-card" data-draft-line={line.lineId}>
                  <div className="p6-line-head">
                    <div>
                      <b style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--sam-forest)' }}>
                        <Package size={16} aria-hidden /> {line.label}
                      </b>
                      <small style={{ display: 'block', color: 'var(--sam-ink-muted)' }}>
                        {line.packLabel ?? 'Choose pack size above'}
                        {line.packChoiceNote ? ` · ${line.packChoiceNote}` : ''}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="p6-tool-btn"
                      aria-label={`Remove ${line.label}`}
                      onClick={() => removeLine(line.lineId)}
                    >
                      <Trash2 size={15} aria-hidden />
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <div className="p6-qty-stepper">
                      <button
                        type="button"
                        className="p6-qty-btn"
                        aria-label={`Decrease ${line.label} quantity`}
                        onClick={() => {
                          const next = Math.max(1, (line.count ?? 1) - 1)
                          updateLine(line.lineId, (l) =>
                            l.kind === 'goods' ? { ...l, count: next, overCheckoutLimit: next > MAX_CHECKOUT_QTY } : l,
                          )
                          if (line.sku !== null) void lookupOffersForLine(line.lineId, line.sku, next)
                        }}
                      >
                        −
                      </button>
                      <input
                        type="number"
                        className="p6-qty-input"
                        min={1}
                        max={MAX_ENQUIRY_QTY}
                        aria-label={`${line.label} quantity`}
                        value={line.count ?? ''}
                        onChange={(e) => {
                          const n = Number(e.target.value)
                          if (!Number.isInteger(n) || n < 1 || n > MAX_ENQUIRY_QTY) return
                          updateLine(line.lineId, (l) =>
                            l.kind === 'goods' ? { ...l, count: n, overCheckoutLimit: n > MAX_CHECKOUT_QTY } : l,
                          )
                          if (line.sku !== null) void lookupOffersForLine(line.lineId, line.sku, n)
                        }}
                      />
                      <button
                        type="button"
                        className="p6-qty-btn"
                        aria-label={`Increase ${line.label} quantity`}
                        onClick={() => {
                          const next = Math.min(MAX_ENQUIRY_QTY, (line.count ?? 0) + 1)
                          updateLine(line.lineId, (l) =>
                            l.kind === 'goods' ? { ...l, count: next, overCheckoutLimit: next > MAX_CHECKOUT_QTY } : l,
                          )
                          if (line.sku !== null) void lookupOffersForLine(line.lineId, line.sku, next)
                        }}
                      >
                        +
                      </button>
                    </div>
                    {line.overCheckoutLimit && (
                      <small style={{ color: 'var(--sam-warn)', fontWeight: 600 }}>
                        Above 100 packs — send an availability enquiry instead.
                      </small>
                    )}
                  </div>

                  {line.sku !== null && lookupErr && (
                    <div className="sam-alert err" role="alert" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span>{lookupErr}</span>
                      <button
                        type="button"
                        className="p6-tool-btn"
                        onClick={() => void lookupOffersForLine(line.lineId, line.sku!, line.count ?? null)}
                      >
                        Retry
                      </button>
                    </div>
                  )}

                  {line.sku !== null && shops.length > 0 && (
                    <div style={{ display: 'grid', gap: 8 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--sam-ink-secondary)' }}>
                        {chooseShopLabel}
                      </span>
                      <div style={{ display: 'grid', gap: 6 }}>
                        {shops.map((s) => {
                          const active = line.selectedShopOrgId === s.shopOrgId
                          const statusLabel = isPendingLookup
                            ? checkingAvailLabel
                            : isFreshMatch && entry.status === 'ready' && s.canSupplyQty === true
                              ? canSupplyLabel
                              : askForQtyLabel(line.count)
                          return (
                            <button
                              key={s.shopOrgId}
                              type="button"
                              className="p6-chip"
                              data-active={active}
                              onClick={() =>
                                updateLine(line.lineId, (l) =>
                                  l.kind === 'goods' ? { ...l, selectedShopOrgId: s.shopOrgId } : l,
                                )
                              }
                            >
                              <span style={{ flex: 1 }}>
                                <strong>{s.shopName}</strong> · {s.locality} ·{' '}
                                <span className="p6-num">{formatRupees(s.retailPricePaise)}</span> each ·{' '}
                                {statusLabel}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {line.sku !== null && !lookupErr && !isPendingLookup && shops.length === 0 && (
                    <small style={{ color: 'var(--sam-ink-muted)' }}>
                      No active retail offers published for this pack yet.
                    </small>
                  )}

                  {lineResult && (
                    <div className={`sam-alert ${lineResult.ok ? 'ok' : 'err'}`} role="status">
                      {lineResult.ok && <CheckCircle2 size={14} style={{ display: 'inline', marginRight: 6 }} />}
                      {lineResult.text}
                    </div>
                  )}

                  <div className="p6-route-links">
                    {line.sku !== null && line.count !== null && line.sku < 10 && !line.overCheckoutLimit && (
                      <Link
                        href={`/market?ask=${encodeURIComponent(`${line.count} ${line.label}`)}`}
                        className="p6-secondary-btn"
                        onClick={() => onClose?.()}
                      >
                        Compare shops &amp; delivery <ArrowRight size={14} />
                      </Link>
                    )}
                    {line.sku !== null && chosenShop && !lineResult?.ok && (
                      <button
                        type="button"
                        className="p6-primary-btn"
                        disabled={sendBusyLine === line.lineId}
                        onClick={() => void sendGoodsEnquiry(line)}
                      >
                        {sendBusyLine === line.lineId
                          ? 'Sending…'
                          : `Ask ${chosenShop.shopName} about ${line.count} ${line.label}${estPaise ? ` (~${formatRupees(estPaise)})` : ''}`}
                      </button>
                    )}
                    {line.sku !== null && line.count !== null && (
                      <button
                        type="button"
                        className="p6-tool-btn"
                        onClick={() => void openLineInExplore(line)}
                      >
                        {viewExploreLabel}
                      </button>
                    )}
                  </div>
                </article>
              )
            }

            return (
              <article key={line.lineId} className="p6-line-card" data-draft-line={line.lineId}>
                <div className="p6-line-head">
                  <div>
                    <b style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--sam-forest)' }}>
                      <Wrench size={16} aria-hidden /> {line.title}
                    </b>
                    <small style={{ display: 'block', color: 'var(--sam-ink-muted)' }}>
                      {line.providerName ? `${line.providerName} · ` : ''}
                      {line.scopeText}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="p6-tool-btn"
                    aria-label={`Remove ${line.title}`}
                    onClick={() => removeLine(line.lineId)}
                  >
                    <Trash2 size={15} aria-hidden />
                  </button>
                </div>

                {lineResult && (
                  <div className={`sam-alert ${lineResult.ok ? 'ok' : 'err'}`} role="status">
                    {lineResult.text}
                  </div>
                )}

                <div className="p6-route-links">
                  {line.listingId && !lineResult?.ok ? (
                    <button
                      type="button"
                      className="p6-primary-btn"
                      disabled={sendBusyLine === line.lineId}
                      onClick={() => void sendServiceEnquiry(line)}
                    >
                      {sendBusyLine === line.lineId
                        ? 'Sending…'
                        : `Request quote${line.providerName ? ` · ${line.providerName}` : ''}`}
                    </button>
                  ) : !lineResult?.ok ? (
                    <Link href="/explore?tab=services" className="p6-secondary-btn" onClick={() => onClose?.()}>
                      Browse services <ArrowRight size={14} />
                    </Link>
                  ) : null}
                </div>
              </article>
            )
          })}

          {draft.lines.length > 0 && (
            <form
              className="p6-correction-form"
              onSubmit={(e) => {
                e.preventDefault()
                if (!correction.trim()) return
                void runResolve(correction, draft.source, draft)
              }}
            >
              <input
                type="text"
                style={{ flex: '1 1 200px', minHeight: 44, borderRadius: 16, border: '1px solid var(--sam-line-strong)', padding: '0 14px', background: 'var(--sam-surface)' }}
                placeholder={t(language, 'correction_placeholder')}
                value={correction}
                onChange={(e) => setCorrection(e.target.value)}
              />
              <button type="submit" className="p6-secondary-btn" disabled={busy || !correction.trim()}>
                {t(language, 'btn_apply_edit')}
              </button>
            </form>
          )}
        </RequestReview>
      )}
    </>
  )

  return (
    <div className="request-entry" data-resting={!compact} data-recording={recording}
      data-docked={docked || undefined} style={{ display: 'grid', gap: 'var(--sam-space-3)' }}>
      {composer}
      {photoOpen && <PhotoReview workspace={activeWorkspaceId} key={currentScopeKey} kind="list" language={language}
        remaining={text.trimEnd() ? 648 - text.trimEnd().length : 650}
        onClose={() => setPhotoOpen(false)} onApply={item => {
          const entry = [item.text, item.unit].filter(Boolean).join(' ')
          inputSource.current = 'reviewed_document'
          editRequest([text.trimEnd(), entry].filter(Boolean).join(', '))
          focusComposer()
        }} />}
      {compact ? (
        <div ref={responseRef} tabIndex={-1} className="sam-response">
          {(docked && (history.hasMore || history.failed)) && (
            <button type="button" className="sam-older" disabled={history.loading} onClick={history.loadOlder}>
              {history.loading ? labels.loading : history.failed ? labels.retry : labels.older}
            </button>
          )}
          {docked && older.map(turn => (
            <div className="sam-turn" key={turn.id}>
              <UserMessage message={turn.message} language={language} />
              <strong className="sam-speaker">Sam</strong>
              <p className="sam-reply" dir="auto">{turn.reply}</p>
            </div>
          ))}
          <div className="sam-current" ref={currentRef}>
            {message && <UserMessage message={message} language={language} />}
            {busy && (
              <div className="sam-thinking" role="status">
                <span className="sam-orb" aria-hidden="true"><SamDrop mode="thinking" /></span>
                <span>{language === 'hi-IN' ? 'सैम सोच रही है…' : language === 'mr-IN' ? 'सॅम विचार करत आहे…' : 'Sam is thinking…'}</span>
              </div>
            )}
            <div className="sam-feedback" hidden={busy}>
              {feedback}
              {!busy && !error && draft && draft.id === aiDraft && draft.originalText && draft.originalText.length <= 320 && (
                <SarvamEnquiry key={draft.id + draft.originalText} text={draft.originalText} />
              )}
            </div>
          </div>
        </div>
      ) : feedback}
    </div>
  )
}
