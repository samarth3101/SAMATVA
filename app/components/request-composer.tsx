'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Mic,
  MicOff,
  Package,
  Square,
  Trash2,
  Volume2,
  Wrench,
} from 'lucide-react'
import { MAX_CHECKOUT_QTY, MAX_ENQUIRY_QTY } from '../../lib/checkout-limits'
import { formatIstCalendarDate } from '../../lib/date-resolve'
import { formatRupees, t, type UiLang } from '../../lib/i18n'
import {
  buildDraftReadbackText,
  draftLinePayloadHash as stableLinePayloadHash,
  type DraftLine,
  type RequestDraft,
} from '../../lib/request-draft'

export type ShopOpt = {
  shopOrgId: string
  shopName: string
  locality: string
  retailPricePaise: number
  availabilityBand: string
  windowLabel: string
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

type MicUiState = 'idle' | 'listening' | 'disabled' | 'denied' | 'unsupported' | 'error'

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
  showExamples = false,
  autoFocus = false,
  compact = false,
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
  showExamples?: boolean
  autoFocus?: boolean
  compact?: boolean
  onClose?: () => void
}) {
  const router = useRouter()
  const [text, setText] = useState(initialText || initialDraft?.originalText || '')
  const [correction, setCorrection] = useState('')
  const [draft, setDraft] = useState<RequestDraft | null>(initialDraft)
  const [readbackText, setReadbackText] = useState('')
  const [shopOpts, setShopOpts] = useState<Record<number, ShopOpt[]>>(initialShopOptionsBySku)
  const [shopLookupErr, setShopLookupErr] = useState<Record<number, string>>({})
  const [taskSummary, setTaskSummary] = useState<TaskSummary[]>([])
  const [quoteMatches, setQuoteMatches] = useState<QuoteReqMatch[]>([])
  const [includeAllWorkspaces, setIncludeAllWorkspaces] = useState(false)
  const [busy, setBusy] = useState(false)
  const [micState, setMicState] = useState<MicUiState>('idle')
  const [micMessage, setMicMessage] = useState('')
  const [photoNote, setPhotoNote] = useState('')
  const [error, setError] = useState('')
  const [conflictMsg, setConflictMsg] = useState('')
  const [conflictState, setConflictState] = useState<{
    localDraft: RequestDraft
    serverDraft: RequestDraft | null
    serverRevision: number | null
  } | null>(null)
  const [saveNotice, setSaveNotice] = useState('')
  const [showSimDetails, setShowSimDetails] = useState(false)
  const [speaking, setSpeaking] = useState(false)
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

  // Stale-request & workspace-switch cancellation guards
  const seqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const scopeKeyRef = useRef(`${activeWorkspaceId ?? 'personal'}::${actingMode}`)

  function cancelSpeechNow() {
    setSpeaking(false)
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
  }

  function stopMediaAndSpeech() {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop()
      streamRef.current = null
    }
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
      scopeKeyRef.current = nextKey
      seqRef.current += 1
      abortRef.current?.abort()
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      stopMediaAndSpeech()
      serverIdRef.current = null
      serverRevRef.current = null
      idemByLineRef.current = {}
      setDraft(null)
      setReadbackText('')
      setShopOpts({})
      setShopLookupErr({})
      setTaskSummary([])
      setQuoteMatches([])
      setSentByLine({})
      setConflictMsg('')
      setConflictState(null)
      setError('')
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
    for (const l of srv.lines) {
      if (l.kind === 'goods' && l.sku !== null) void lookupOffersForSku(l.sku)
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

  async function lookupOffersForSku(sku: number) {
    setShopLookupErr((prev) => {
      const copy = { ...prev }
      delete copy[sku]
      return copy
    })
    try {
      const res = await fetch('/api/requests/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lookupSkus: [sku],
          language,
          activeWorkspaceId,
          actingMode,
        }),
      })
      if (!res.ok) {
        setShopLookupErr((prev) => ({
          ...prev,
          [sku]: 'Could not load shop options right now. Tap Retry.',
        }))
        return
      }
      const data = await res.json()
      if (data?.shopOptionsBySku) {
        setShopOpts((prev) => ({ ...prev, ...data.shopOptionsBySku }))
      }
    } catch {
      setShopLookupErr((prev) => ({
        ...prev,
        [sku]: 'Could not reach shops. Check your connection and retry.',
      }))
    }
  }

  async function runResolve(
    inputText: string,
    source: 'typed' | 'transcript' | 'reviewed_document',
    previous: RequestDraft | null,
    allWsFlag = includeAllWorkspaces,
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
    setBusy(true)
    setError('')
    setConflictMsg('')
    cancelSpeechNow()

    // Flush any pending debounced local edit BEFORE resolving a follow-up correction against the server!
    if (previous && conflictRef.current) {
      setBusy(false)
      return
    }
    if (previous && saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
      const flushed = await persistDraftOrdered(previous)
      if (flushed.status === 'conflict') {
        setBusy(false)
        return
      }
    } else {
      await saveChainRef.current
    }

    try {
      const res = await fetch('/api/requests/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          text: trimmed,
          source,
          language,
          activeWorkspaceId,
          actingMode,
          includeAllWorkspaces: allWsFlag,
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
      if (data.persistedId) {
        serverIdRef.current = data.persistedId
        serverRevRef.current = data.persistedRevision
        syncOpaqueDraftUrl(data.persistedId)
      }
      setDraft(nextDraft)
      setReadbackText(data.readbackText ?? '')
      setShopOpts((prev) => ({ ...prev, ...(data.shopOptionsBySku ?? {}) }))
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
      if (seqRef.current === seq) setBusy(false)
    }
  }

  async function handleDiscard() {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    stopMediaAndSpeech()
    const idToDelete = serverIdRef.current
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

  async function handleSpeakTap() {
    if (micState === 'listening') {
      stopMediaAndSpeech()
      setMicState('idle')
      setMicMessage('')
      return
    }
    setMicState('disabled')
    setMicMessage(t(language, 'mic_disabled_note'))
  }

  function handlePhotoTap() {
    if (isPersonal) {
      setPhotoNote(t(language, 'scan_personal_note'))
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

    // Direct authoritative SKU lookup (never reparses display label — fixes 25 kg basmati!)
    if ((field === 'variant' || field === 'pack') && choice.sku !== undefined) {
      void lookupOffersForSku(choice.sku)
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
        (shopOpts[line.sku] ?? []).find((s) => s.shopOrgId === line.selectedShopOrgId)?.shopName ?? 'the shop'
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
    if (speaking) {
      cancelSpeechNow()
      return
    }
    if (!draft) return
    // Always rebuild spoken summary from the CURRENT structured draft lines before speaking!
    const liveSummary =
      draft.intent === 'show_tasks' || draft.intent === 'invoice_balance'
        ? readbackText
        : buildDraftReadbackText(draft, [])
    setReadbackText(liveSummary)
    setSpeaking(true)
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(liveSummary)
      utter.lang = language
      utter.onend = () => setSpeaking(false)
      utter.onerror = () => setSpeaking(false)
      window.speechSynthesis.cancel()
      window.speechSynthesis.speak(utter)
    }
  }

  const chooseShopLabel =
    language === 'mr-IN' ? 'दुकान निवडा' : language === 'hi-IN' ? 'दुकान चुनें' : t(language, 'btn_choose_shop')
  const viewExploreLabel =
    language === 'mr-IN' ? 'Explore मध्ये पहा' : language === 'hi-IN' ? 'Explore में देखें' : 'View in Explore'
  const canSupplyLabel =
    language === 'mr-IN' ? 'आता उपलब्ध / संख्या तपासा' : language === 'hi-IN' ? 'अभी उपलब्ध / गिनती जाँचें' : 'Can supply now'
  const askPickupLabel =
    language === 'mr-IN' ? 'पिकअपबद्दल विचारा' : language === 'hi-IN' ? 'पिकअप के बारे में पूछें' : 'Ask about pickup'

  return (
    <div style={{ display: 'grid', gap: 'var(--sam-space-3)' }}>
      <form
        className="p6-composer-card"
        onSubmit={(e) => {
          e.preventDefault()
          void runResolve(text, 'typed', null)
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <label
            htmlFor={compact ? 'p6-ask-input' : 'p6-home-input'}
            style={{ fontSize: 13, fontWeight: 700, color: 'var(--sam-ink-secondary)' }}
          >
            {t(language, 'home_prompt')}
          </label>
          <button
            type="button"
            className="p6-sim-pill"
            onClick={() => setShowSimDetails((v) => !v)}
            aria-expanded={showSimDetails}
          >
            {t(language, 'sim_badge')}
          </button>
        </div>

        {showSimDetails && (
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--sam-ink-muted)' }}>
            {t(language, 'sim_notice')}
          </p>
        )}

        <textarea
          id={compact ? 'p6-ask-input' : 'p6-home-input'}
          className="p6-composer-input"
          rows={2}
          autoFocus={autoFocus}
          placeholder={t(language, 'composer_placeholder')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void runResolve(text, 'typed', null)
            }
          }}
        />

        <div className="p6-composer-actions">
          <div className="p6-composer-left">
            <button type="button" className="p6-tool-btn" onClick={handlePhotoTap}>
              <Camera size={16} aria-hidden /> {t(language, 'btn_photo')}
            </button>
            <button type="button" className="p6-tool-btn" onClick={() => void handleSpeakTap()}>
              {micState === 'listening' ? <Square size={15} aria-hidden /> : <Mic size={16} aria-hidden />}
              {micState === 'listening' ? t(language, 'btn_stop_audio') : t(language, 'btn_speak')}
            </button>
          </div>
          <button type="submit" className="p6-primary-btn" disabled={busy || !text.trim()}>
            {busy ? '…' : t(language, 'btn_review')} <ArrowRight size={15} aria-hidden />
          </button>
        </div>
      </form>

      {micMessage && (
        <div className="p6-question-box" role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <MicOff size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
          <span>{micMessage}</span>
        </div>
      )}

      {photoNote && (
        <div className="p6-question-box" role="status" aria-live="polite">
          <span>{photoNote}</span>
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

      {showExamples && !draft && (
        <div className="p6-example-chips" aria-label="Example requests">
          <button type="button" className="p6-chip" onClick={() => setText(t(language, 'example_project'))}>
            {t(language, 'example_project')}
          </button>
          <button type="button" className="p6-chip" onClick={() => setText(t(language, 'example_meal'))}>
            {t(language, 'example_meal')}
          </button>
        </div>
      )}

      {draft && (
        <section className="p6-review-panel" aria-label={t(language, 'review_heading')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontFamily: 'var(--sam-font-display)', fontSize: 19, color: 'var(--sam-forest)' }}>
              {t(language, 'review_heading')}
            </h2>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {(draft.lines.length > 0 || taskSummary.length > 0 || Boolean(draft.quoteDraft)) && (
                <button type="button" className="p6-tool-btn" onClick={toggleReadSummary}>
                  {speaking ? <Square size={14} aria-hidden /> : <Volume2 size={15} aria-hidden />}
                  {speaking ? t(language, 'btn_stop_audio') : t(language, 'btn_read_summary')}
                </button>
              )}
              <button type="button" className="p6-tool-btn" onClick={() => void handleDiscard()}>
                {t(language, 'btn_clear')}
              </button>
            </div>
          </div>

          {speaking && readbackText && (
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
              {taskSummary.length === 0 ? (
                <p style={{ margin: 0, fontSize: 14, color: 'var(--sam-ink-secondary)' }}>
                  {readbackText || t(language, 'caught_up')}
                </p>
              ) : (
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

          {/* Supplier quote preview intent with exact authorized request handoff */}
          {draft.intent === 'supplier_quote_draft' && draft.quoteDraft && (
            <div className="p6-line-card">
              <b style={{ color: 'var(--sam-forest)' }}>Draft wholesale quote</b>
              <p className="p6-num" style={{ margin: 0, fontSize: 14 }}>
                {draft.quoteDraft.cartons} packs × {draft.quoteDraft.unitsPerCarton} units ×{' '}
                {formatRupees(draft.quoteDraft.unitRatePaise)} ={' '}
                <strong>{formatRupees(draft.quoteDraft.goodsSubtotalPaise)}</strong> · Delivery{' '}
                <strong>{formatRupees(draft.quoteDraft.deliveryFeePaise)}</strong> · Total{' '}
                <strong>{formatRupees(draft.quoteDraft.deliveredTotalPaise)}</strong>
              </p>
              <small>Nothing has been sent. Choose the matching restock request to prefill these terms:</small>
              {quoteMatches.length > 0 ? (
                <div className="p6-route-links">
                  {quoteMatches.map((m) => (
                    <Link
                      key={m.id}
                      href={serverIdRef.current ? `${m.href}&draftQuote=${encodeURIComponent(serverIdRef.current)}` : m.href}
                      className="p6-primary-btn"
                      onClick={() => onClose?.()}
                    >
                      Prefill {m.title} <ArrowRight size={14} />
                    </Link>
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
          {draft.questions.map((q, idx) => (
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
              const shops = line.sku !== null ? shopOpts[line.sku] ?? [] : []
              const lookupErr = line.sku !== null ? shopLookupErr[line.sku] : undefined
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
                        onClick={() =>
                          updateLine(line.lineId, (l) => {
                            if (l.kind !== 'goods') return l
                            const next = Math.max(1, (l.count ?? 1) - 1)
                            return { ...l, count: next, overCheckoutLimit: next > MAX_CHECKOUT_QTY }
                          })
                        }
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
                            l.kind === 'goods'
                              ? { ...l, count: n, overCheckoutLimit: n > MAX_CHECKOUT_QTY }
                              : l,
                          )
                        }}
                      />
                      <button
                        type="button"
                        className="p6-qty-btn"
                        aria-label={`Increase ${line.label} quantity`}
                        onClick={() =>
                          updateLine(line.lineId, (l) => {
                            if (l.kind !== 'goods') return l
                            const next = Math.min(MAX_ENQUIRY_QTY, (l.count ?? 0) + 1)
                            return { ...l, count: next, overCheckoutLimit: next > MAX_CHECKOUT_QTY }
                          })
                        }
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
                      <button type="button" className="p6-tool-btn" onClick={() => void lookupOffersForSku(line.sku!)}>
                        Retry
                      </button>
                    </div>
                  )}

                  {line.sku !== null && !lookupErr && shops.length > 0 && (
                    <div style={{ display: 'grid', gap: 8 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--sam-ink-secondary)' }}>
                        {chooseShopLabel}
                      </span>
                      <div style={{ display: 'grid', gap: 6 }}>
                        {shops.map((s) => {
                          const active = line.selectedShopOrgId === s.shopOrgId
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
                                {s.availabilityBand === 'in_stock' ? canSupplyLabel : askPickupLabel}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {line.sku !== null && !lookupErr && shops.length === 0 && (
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
        </section>
      )}
    </div>
  )
}
