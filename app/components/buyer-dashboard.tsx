'use client'

import { useWorkspaceRefresh } from './use-workspace-refresh'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Bike,
  Check,
  CircleStop,
  Mic,
  Minus,
  Plus,
  RefreshCw,
  Send,
  ShoppingBasket,
  Volume2,
  X,
} from 'lucide-react'
import { MAX_CHECKOUT_LINES, MAX_CHECKOUT_QTY, MAX_ENQUIRY_QTY } from '../../lib/checkout-limits'
import { MAX_AUDIO_DURATION_SECONDS } from '../../lib/audio-guard'
import { useConsentAudioRecorder } from './use-consent-audio-recorder'
import Produce from '../produce'
import { ConnectedShell } from './connected-shell'
import { readback } from '../../lib/demo'
import { formatPaise } from '../../lib/config'
import { formatIstDate, PILOT_TIMEZONE } from '../../lib/timezone'
import { PHASE4_EXAMPLES } from '../../lib/simulated-sarvam'
import { usePrivateRealtimeSync } from '../../lib/supabase/realtime'
import type { Draft, Lang } from '../../lib/market'
import type {
  BuyerOrderDTO,
  CatalogVariantDTO,
  FulfilmentMode,
  PublicOfferDTO,
  QuoteDTO,
  WorkspaceDTO,
} from '../../lib/types'

import { SampleBasket } from './sample-market'
type Props = {
  sampleBuyer: boolean
  userId: string
  displayName: string
  preferredLanguage?: string
  preferenceVersion?: number
  emailVerified: boolean
  providerMode: 'simulated' | 'live'
  workspaces: WorkspaceDTO[]
  initialVariants: CatalogVariantDTO[]
  initialNext: number[] | null
  initialOffers: PublicOfferDTO[]
  initialOrders: BuyerOrderDTO[]
  initialAsk?: string
}

type ProposalState = {
  draft: Draft
  excludedSkus: number[]
  unsupportedItems: string[]
  ambiguousSkus: number[]
  supported: boolean
  providerMode: 'simulated' | 'live'
  providerLabel: string
}


function makeKey(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`
}

export function BuyerDashboard({
  userId,
  displayName,
  preferredLanguage,
  preferenceVersion,
  sampleBuyer, emailVerified,
  providerMode,
  workspaces,
  initialVariants,
  initialNext,
  initialOffers,
  initialOrders,
  initialAsk = '',
}: Props) {
  const [pageVariants, setPageVariants] = useState(initialVariants)
  const [savedLabels, setSavedLabels] = useState<CatalogVariantDTO[]>([])
  const variants = useMemo(() => [...pageVariants, ...savedLabels], [pageVariants, savedLabels])
  const [nextPage, setNextPage] = useState(initialNext)
  const [cursor, setCursor] = useState('')
  const [loadedCursor, setLoadedCursor] = useState('')
  const paging = cursor !== loadedCursor
  const [offers, setOffers] = useState(initialOffers)
  const [orders, setOrders] = useState(initialOrders)
  const [basket, setBasket] = useState<Record<number, number>>({})
  const [mode, setMode] = useState<FulfilmentMode>('pool')
  const [quotes, setQuotes] = useState<QuoteDTO[]>([])
  const [selectedShop, setSelectedShop] = useState<string>('')
  const [selectedShopAlert, setSelectedShopAlert] = useState('')
  const [newlyEligibleShops, setNewlyEligibleShops] = useState<{ id: string; name: string }[]>([])
  const [buyerNote, setBuyerNote] = useState('')

  // Phase 4A voice / meal request & editable proposal review state
  const [assistLang, setAssistLang] = useState<Lang>('mr-IN')
  const [assistInput, setAssistInput] = useState(initialAsk)
  const [assistBusy, setAssistBusy] = useState(false)
  const [readbackBusy, setReadbackBusy] = useState(false)
  const [assistError, setAssistError] = useState('')
  const [proposal, setProposal] = useState<ProposalState | null>(null)
  const [excludedSkus, setExcludedSkus] = useState<number[]>([])
  const [readbackSummary, setReadbackSummary] = useState<{ text: string; label: string } | null>(null)
  const marketInputVersionRef = useRef(0)
  const marketRecorder = useConsentAudioRecorder({
    scopeKey: `market::${userId || 'buyer'}::${assistLang}`,
    inputVersionRef: marketInputVersionRef,
    deniedMessage: 'Microphone permission was denied. You can type your request below instead.',
    unsupportedMessage: 'Microphone recording is not available in this browser. Type your request below instead.',
    onTranscript: (spokenText) => {
      setAssistInput(spokenText)
    },
  })
  const recording = marketRecorder.isListening

  const [quoting, setQuoting] = useState(false)
  const [quoteStale, setQuoteStale] = useState(false)
  const [quoteEpoch, setQuoteEpoch] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const pendingPlaceRef = useRef<{ sig: string; key: string } | null>(null)
  const quoteReqIdRef = useRef(0)
  const readbackReqIdRef = useRef(0)
  const readbackBusyIdRef = useRef<number | null>(null)
  const readbackAbortRef = useRef<AbortController | null>(null)
  const activeAudioRef = useRef<HTMLAudioElement | null>(null)
  const selectedShopRef = useRef('')
  const initializedSigRef = useRef('')
  const prevEligibilityRef = useRef<{ sig: string; map: Map<string, boolean> }>({
    sig: '',
    map: new Map(),
  })

  const invalidateSummary = useCallback(() => {
    readbackReqIdRef.current += 1
    if (readbackAbortRef.current) {
      readbackAbortRef.current.abort()
      readbackAbortRef.current = null
    }
    if (readbackBusyIdRef.current !== null) {
      readbackBusyIdRef.current = null
      setReadbackBusy(false)
    }
    if (activeAudioRef.current) {
      activeAudioRef.current.pause()
      activeAudioRef.current.currentTime = 0
      activeAudioRef.current = null
    }
    setReadbackSummary(null)
  }, [])

  useEffect(() => {
    selectedShopRef.current = selectedShop
  }, [selectedShop])

  useEffect(
    () => () => {
      readbackReqIdRef.current += 1
      if (readbackAbortRef.current) {
        readbackAbortRef.current.abort()
        readbackAbortRef.current = null
      }
      if (activeAudioRef.current) {
        activeAudioRef.current.pause()
        activeAudioRef.current = null
      }
    },
    [],
  )

  const variantLabel = useCallback(
    (sku: number) => {
      const v = variants.find((x) => x.sku === sku)
      if (!v) return `SKU ${sku}`
      return `${v.name_en} (${v.unit_label})`
    },
    [variants],
  )

  const applied = useRef(false)
  const applySnapshot = useCallback((data: {
    user: { id: string }
    next: number[] | null
    variants: typeof initialVariants
    offers: typeof initialOffers
    orders: typeof initialOrders
  }) => {
    if (data.user.id !== userId) return
    applied.current = true
    setLoadedCursor(cursor)
    setNextPage(data.next)
    setPageVariants(data.variants)
    setOffers(data.offers)
    setOrders(data.orders)
    setQuoteStale(true)
    setQuoteEpoch((e) => e + 1)
  }, [cursor, userId])
  const refreshState = useWorkspaceRefresh('/api/buyer/state' + (cursor ? '?after=' + cursor : ''), applySnapshot)
  useEffect(() => {
    if (!paging) return
    let active = true
    void refreshState().then(() => {
      // The refresh queue keeps the previous data on failure.
      if (active && !applied.current) {
        setCursor(loadedCursor)
        setError('Could not load this page. Please try again.')
      }
    })
    return () => { active = false }
  }, [cursor, loadedCursor, paging, refreshState])

  function showPage(after: number[] | null) {
    const keep = new Set([...Object.keys(basket).map(Number), ...excludedSkus,
      ...(proposal?.draft.items.map(item => item.sku) ?? []), ...(proposal?.ambiguousSkus ?? [])])
    setSavedLabels(Array.from(new Map(variants.filter(v => keep.has(v.sku)).map(v => [v.sku, v])).values()))
    applied.current = false
    setCursor(after?.join(',') ?? '')
  }

  const realtimeSpecs = useMemo(
    () => [
      { topic: 'catalog:public', event: 'catalog_changed' },
      { topic: `buyer:${userId}`, event: 'buyer_changed' },
    ],
    [userId],
  )
  const syncStatus = usePrivateRealtimeSync(realtimeSpecs, refreshState, true)

  const items = useMemo(
    () =>
      Object.entries(basket)
        .filter(([, q]) => q > 0)
        .map(([sku, qty]) => ({ sku: Number(sku), qty }))
        .sort((a, b) => a.sku - b.sku),
    [basket],
  )
  const totalCount = items.reduce((n, x) => n + x.qty, 0)
  const basketSig = useMemo(() => `${mode}:${JSON.stringify(items)}`, [mode, items])

  const fetchQuotes = useCallback(
    async (currentItems: { sku: number; qty: number }[], currentMode: FulfilmentMode) => {
      const reqId = ++quoteReqIdRef.current
      const sig = `${currentMode}:${JSON.stringify(currentItems)}`
      if (!currentItems.length || currentItems.length > MAX_CHECKOUT_LINES || currentItems.some(i => i.qty > MAX_CHECKOUT_QTY)) {
        setQuotes([])
        setQuoteStale(false)
        setQuoting(false)
        setSelectedShopAlert('')
        setNewlyEligibleShops([])
        initializedSigRef.current = ''
        prevEligibilityRef.current = { sig, map: new Map() }
        return
      }
      setQuoting(true)
      setQuoteStale(true)
      try {
        const res = await fetch('/api/buyer/quotes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: currentItems, mode: currentMode }),
          cache: 'no-store',
        })
        const data = await res.json()
        if (reqId !== quoteReqIdRef.current) return
        if (!res.ok) throw new Error(data.error || 'Could not compute quotes.')

        const freshQuotes = (data.quotes ?? []) as QuoteDTO[]
        setQuotes(freshQuotes)
        setQuoteStale(false)

        // Stage 4C + Recheck Finding 2:
        // On the FIRST quote for a new basket+mode signature, pin the initial displayed
        // eligible shop so subsequent replenishment NEVER silently switches the seller.
        const isFirstForBasket = initializedSigRef.current !== sig
        if (isFirstForBasket) {
          initializedSigRef.current = sig
          if (!selectedShopRef.current) {
            const firstEligible = freshQuotes.find((q) => q.eligible)
            if (firstEligible) {
              setSelectedShop(firstEligible.shop_org_id)
              selectedShopRef.current = firstEligible.shop_org_id
            }
          }
        }

        // Detect shops that just became eligible for the EXACT SAME basket
        const prev = prevEligibilityRef.current
        const nextMap = new Map<string, boolean>()
        const recovered: { id: string; name: string }[] = []
        for (const q of freshQuotes) {
          nextMap.set(q.shop_org_id, q.eligible)
          if (prev.sig === sig && prev.map.get(q.shop_org_id) === false && q.eligible) {
            recovered.push({ id: q.shop_org_id, name: q.shop_name })
          }
        }
        prevEligibilityRef.current = { sig, map: nextMap }
        if (recovered.length > 0) {
          setNewlyEligibleShops(recovered)
        } else if (prev.sig !== sig) {
          setNewlyEligibleShops([])
        } else {
          setNewlyEligibleShops((cur) =>
            cur.filter((s) => freshQuotes.some((q) => q.shop_org_id === s.id && q.eligible)),
          )
        }

        // Do NOT silently fall back to a different seller if the buyer's chosen/pinned shop turned ineligible
        const chosenId = selectedShopRef.current
        if (chosenId && !isFirstForBasket) {
          const updatedChosen = freshQuotes.find((q) => q.shop_org_id === chosenId)
          if (!updatedChosen || !updatedChosen.eligible) {
            setSelectedShopAlert(
              `${updatedChosen?.shop_name ?? 'Selected shop'} is no longer eligible (${
                updatedChosen?.slot_full
                  ? 'delivery slot closed or full'
                  : 'stock or pricing changed'
              }). Confirm another shop before ordering.`,
            )
            setSelectedShop('')
            selectedShopRef.current = ''
            pendingPlaceRef.current = null
          } else {
            setSelectedShopAlert('')
          }
        }
      } catch (e) {
        if (reqId !== quoteReqIdRef.current) return
        setQuoteStale(true)
        setError(e instanceof Error ? e.message : 'Quote unavailable.')
      } finally {
        if (reqId === quoteReqIdRef.current) setQuoting(false)
      }
    },
    [],
  )

  const offersVersion = offers.reduce((sum, o) => sum + o.version, 0)
  useEffect(() => {
    void fetchQuotes(items, mode)
  }, [items, mode, offersVersion, quoteEpoch, fetchQuotes])

  // NEVER fall back implicitly to quotes[0] when selectedShop is empty (Finding 2)
  const selected = useMemo(() => {
    if (!selectedShop) return null
    return quotes.find((q) => q.eligible && q.shop_org_id === selectedShop) ?? null
  }, [quotes, selectedShop])

  function updateQty(sku: number, qty: number) {
    if (qty > 0 && !basket[sku] && items.length >= MAX_CHECKOUT_LINES) {
      setError('Use up to 20 different packs per order.')
      return
    }
    pendingPlaceRef.current = null
    invalidateSummary()
    setSelectedShop('')
    selectedShopRef.current = ''
    initializedSigRef.current = ''
    setSelectedShopAlert('')
    setNewlyEligibleShops([])
    setError('')
    setNotice('')
    setQuoteStale(true)
    setBasket((prev) => {
      const next = { ...prev }
      if (qty <= 0) delete next[sku]
      else next[sku] = qty
      return next
    })
  }

  async function submitAssist(textToSend: string, explicitLang?: Lang) {
    const clean = textToSend.trim()
    if (!clean) return
    const targetLang = explicitLang ?? assistLang
    setAssistBusy(true)
    setAssistError('')
    invalidateSummary()
    try {
      const previousDraft: Draft | null = proposal
        ? proposal.draft
        : items.length
          ? { language: targetLang, question: '', items }
          : null
      const res = await fetch('/api/buyer/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'interpret',
          text: clean,
          lang: targetLang,
          previous: previousDraft,
          excludedSkus,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not process request.')
      const nextExcluded: number[] = Array.isArray(json.excludedSkus) ? json.excludedSkus : excludedSkus
      const labels: CatalogVariantDTO[] = json.labels ?? []
      const keep = new Set([...Object.keys(basket).map(Number), ...nextExcluded, ...json.draft.items.map((i: {sku: number}) => i.sku), ...(json.ambiguousSkus ?? [])])
      setSavedLabels(prev => Array.from(new Map([...prev, ...labels].filter(v => keep.has(v.sku)).map(v => [v.sku, v])).values()))
      setExcludedSkus(nextExcluded)
      setAssistLang(json.draft.language)
      setProposal({
        draft: json.draft,
        excludedSkus: nextExcluded,
        unsupportedItems: json.unsupportedItems ?? [],
        ambiguousSkus: json.ambiguousSkus ?? [],
        supported: Boolean(json.supported),
        providerMode: json.providerMode ?? providerMode,
        providerLabel: json.providerLabel ?? 'Simulated provider',
      })
      setAssistInput('')
    } catch (e) {
      setAssistError(
        e instanceof Error
          ? e.message
          : 'Assistant request failed. You can still build or edit your basket manually.',
      )
    } finally {
      setAssistBusy(false)
    }
  }

  function handleMic() {
    setAssistError('')
    void marketRecorder.toggleRecord()
  }

  async function handleReadAloud() {
    if (!proposal) return
    invalidateSummary()
    const reqId = readbackReqIdRef.current
    const controller = new AbortController()
    readbackAbortRef.current = controller
    readbackBusyIdRef.current = reqId
    setReadbackBusy(true)
    setAssistError('')
    try {
      const proposedBasket = Object.fromEntries(proposal.draft.items.map((x) => [x.sku, x.qty]))
      const summary = readback(proposedBasket, proposal.draft, variants)
      const conciseSummary =
        summary.length <= 100
          ? summary
          : readback(proposedBasket, { ...proposal.draft, question: '' }, variants)
      if (conciseSummary.length > 100) {
        setReadbackSummary({
          text: summary,
          label: 'Simulated read-aloud (text summary only — exceeds 100-char voice cap; zero calls)',
        })
        return
      }
      const res = await fetch('/api/buyer/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          action: 'speak',
          lang: proposal.draft.language,
          text: conciseSummary,
        }),
      })
      const json = await res.json()
      // Drop late response if the proposal/basket changed while fetching! (Finding 6)
      if (reqId !== readbackReqIdRef.current) return
      if (!res.ok) throw new Error(json.error || 'Could not play summary.')
      if (json.audio) {
        const audio = new Audio('data:audio/wav;base64,' + json.audio)
        activeAudioRef.current = audio
        await audio.play()
        if (reqId !== readbackReqIdRef.current) {
          audio.pause()
          audio.currentTime = 0
          if (activeAudioRef.current === audio) activeAudioRef.current = null
          return
        }
      }
      setReadbackSummary({
        text: summary,
        label: json.providerLabel ?? 'Summary ready',
      })
    } catch (e) {
      if (reqId !== readbackReqIdRef.current) return
      if (e instanceof Error && e.name === 'AbortError') return
      setAssistError(e instanceof Error ? e.message : 'Read-aloud unavailable.')
    } finally {
      if (readbackAbortRef.current === controller) readbackAbortRef.current = null
      if (readbackBusyIdRef.current === reqId) {
        readbackBusyIdRef.current = null
        setReadbackBusy(false)
      }
    }
  }

  function updateProposalQty(sku: number, qty: number) {
    invalidateSummary()
    setProposal((prev) => {
      if (!prev) return null
      const nextItems =
        qty <= 0
          ? prev.draft.items.filter((x) => x.sku !== sku)
          : prev.draft.items.some((x) => x.sku === sku)
            ? prev.draft.items.map((x) => (x.sku === sku ? { ...x, qty } : x))
            : [...prev.draft.items, { sku, qty }]
      return { ...prev, draft: { ...prev.draft, items: nextItems } }
    })
  }

  function applyProposal() {
    if (!proposal || !proposal.draft.items.length) return
    if (proposal.draft.items.length > MAX_CHECKOUT_LINES) {
      setAssistError('Keep up to 20 different packs in the basket.')
      return
    }
    invalidateSummary()
    const nextBasket = Object.fromEntries(
      proposal.draft.items.map((x) => [x.sku, Math.max(1, x.qty)]),
    )
    const overLimit = proposal.draft.items.filter((x) => x.qty > MAX_CHECKOUT_QTY)
    pendingPlaceRef.current = null
    setSelectedShop('')
    selectedShopRef.current = ''
    initializedSigRef.current = ''
    setSelectedShopAlert('')
    setNewlyEligibleShops([])
    setQuoteStale(true)
    setBasket(nextBasket)
    setNotice(
      overLimit.length
        ? `Kept full requested quantities (over ${MAX_CHECKOUT_QTY} per line). Use an availability enquiry on Explore instead of direct checkout.`
        : `Applied ${proposal.draft.items.length} pack line(s) from review. Compare shops and confirm before ordering.`,
    )
    setProposal(null)
  }

  async function placeOrder() {
    if (!selected || busy || quoting || quoteStale) return
    setBusy(true)
    setError('')
    setNotice('')

    const expectedLines = selected.lines.map((l) => ({
      sku: l.sku,
      qty: l.qty,
      unitPricePaise: l.unit_price_paise,
    }))
    const payloadCore = {
      shopOrgId: selected.shop_org_id,
      items,
      mode,
      expectedTotalPaise: selected.total_paise,
      expectedSlotId: mode === 'pool' ? selected.slot_id : null,
      expectedWindowLabel: mode === 'pool' ? selected.window_label : null,
      expectedLines,
      buyerNote,
    }
    const sig = JSON.stringify(payloadCore)
    const idempotencyKey =
      pendingPlaceRef.current?.sig === sig ? pendingPlaceRef.current.key : makeKey('ord')
    pendingPlaceRef.current = { sig, key: idempotencyKey }

    try {
      const res = await fetch('/api/buyer/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payloadCore, idempotencyKey }),
      })
      const data = await res.json()
      if (!res.ok) {
        if (
          data.code === 'QUOTE_CHANGED' ||
          data.code === 'INSUFFICIENT_STOCK' ||
          data.code === 'SLOT_FULL'
        ) {
          pendingPlaceRef.current = null
          setQuoteStale(true)
          await Promise.all([refreshState(), fetchQuotes(items, mode)])
        }
        throw new Error(data.error || 'Could not place order.')
      }
      pendingPlaceRef.current = null
      invalidateSummary()
      setBasket({})
      setBuyerNote('')
      setSelectedShop('')
      selectedShopRef.current = ''
      initializedSigRef.current = ''
      setSelectedShopAlert('')
      setNewlyEligibleShops([])
      setProposal(null)
      setExcludedSkus([])
      setNotice(
        `Order #${data.order.order_number} requested at ${selected.shop_name}. Stock is reserved only after acceptance.`,
      )
      await refreshState()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Order request failed.')
    } finally {
      setBusy(false)
    }
  }

  async function runOrderAction(order: BuyerOrderDTO, action: 'cancel' | 'confirm_terms'): Promise<boolean> {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const res = await fetch(`/api/orders/${order.id}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          expectedVersion: order.version,
          expectedTotalPaise: action === 'confirm_terms' ? order.total_paise : undefined,
          idempotencyKey: makeKey(`buyer-${action}`),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Action failed.')
      setNotice(
        action === 'cancel'
          ? `Order #${order.order_number} cancelled.`
          : `Updated total confirmed for Order #${order.order_number}.`,
      )
      await refreshState()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update order.')
      await refreshState()
      return false
    } finally {
      setBusy(false)
    }
  }

  const offersBySku = useMemo(() => {
    const map = new Map<number, PublicOfferDTO[]>()
    for (const o of offers) {
      const list = map.get(o.sku) ?? []
      list.push(o)
      map.set(o.sku, list)
    }
    return map
  }, [offers])

  return (
    <>
      <ConnectedShell
        active="market"
        userId={userId}
        workspaces={workspaces}
        preferredLanguage={preferredLanguage}
        preferenceVersion={preferenceVersion}
        displayName={displayName}
        syncStatus={syncStatus}
      />
      <main className="container">
        <div className="topline">
          <span>
            Signed in as {displayName} · Live Postgres ({PILOT_TIMEZONE}) ·{' '}
            {sampleBuyer ? 'Sample data only' : emailVerified ? 'Email verified' : 'Email unverified'} ·{' '}
            {providerMode === 'live' ? 'Sarvam live enabled' : 'Simulated assistant (0 credits)'}
          </span>
          <button onClick={() => void refreshState()} disabled={busy}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>

        {error && (
          <p className="notice" role="alert" style={{ background: '#fbe8e4', color: '#8f2d18' }}>
            {error}
          </p>
        )}
        {notice && (
          <p className="notice" role="status" aria-live="polite">
            {notice}
          </p>
        )}

        <div className="grid">
          <div>
            <section className="hero">
              <div className="copy">
                <div className="eyebrow">
                  CONNECTED MARKET · KOTHRUD, PUNE ·{' '}
                  {providerMode === 'live' ? 'LIVE SARVAM' : 'SIMULATED PROVIDER'}
                </div>
                <h1>What’s cooking?</h1>
                <p>Tell us the dish in Marathi, Hindi or English. Review before applying.</p>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (assistInput.trim()) void submitAssist(assistInput)
                }}
              >
                <button
                  type="button"
                  className="mic"
                  aria-label={
                    marketRecorder.isListening
                      ? 'Stop recording'
                      : marketRecorder.isRequesting
                        ? 'Cancel microphone request'
                        : 'Speak your order'
                  }
                  disabled={assistBusy || marketRecorder.isBusy}
                  onClick={handleMic}
                >
                  {marketRecorder.isListening || marketRecorder.isRequesting ? <CircleStop /> : <Mic />}
                </button>
                <input
                  aria-label="Describe a meal or correction"
                  value={assistInput}
                  disabled={assistBusy || recording}
                  maxLength={450}
                  onChange={(e) => {
                    marketRecorder.onInputEdited()
                    setAssistInput(e.target.value)
                  }}
                  placeholder={
                    recording
                      ? 'Listening… tap stop to review'
                      : assistBusy
                        ? 'Working…'
                        : 'Speak or type in मराठी, हिंदी or English'
                  }
                />
                <button
                  type="submit"
                  className="send"
                  aria-label="Build basket"
                  disabled={assistBusy || recording || !assistInput.trim()}
                >
                  <Send size={18} />
                </button>
              </form>
              <div className="assist-meta-row">
                <label className="assist-lang-label">
                  Language
                  <select
                    aria-label="Request language"
                    value={assistLang}
                    onChange={(e) => setAssistLang(e.target.value as Lang)}
                  >
                    <option value="mr-IN">मराठी</option>
                    <option value="hi-IN">हिन्दी</option>
                    <option value="en-IN">English</option>
                  </select>
                </label>
                <span className="conn-chip">
                  {providerMode === 'live'
                    ? 'Live Sarvam · review before applying'
                    : 'Simulated provider · zero credits'}
                </span>
              </div>
              <div className="examples" style={{ marginTop: 12 }}>
                {PHASE4_EXAMPLES.map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    disabled={assistBusy || recording}
                    onClick={() => {
                      setAssistLang(ex.language)
                      setAssistInput(ex.text)
                      void submitAssist(ex.text, ex.language)
                    }}
                  >
                    {ex.label}
                    <ArrowUpRight size={13} />
                  </button>
                ))}
              </div>
            </section>

            {marketRecorder.micMessage && (
              <div className="notice" role="status" aria-live="polite" style={{ display: 'grid', gap: 8 }}>
                <span>{marketRecorder.micMessage}</span>
                {marketRecorder.isRequesting && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" onClick={marketRecorder.cancelRecording}>
                      Cancel
                    </button>
                  </div>
                )}
                {marketRecorder.isListening && (
                  <small>
                    Elapsed: {marketRecorder.recordSeconds}s / {MAX_AUDIO_DURATION_SECONDS}s
                  </small>
                )}
                {marketRecorder.micState === 'recorded' && marketRecorder.recordedUrl && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" onClick={marketRecorder.replayClip}>
                      Replay
                    </button>
                    <button
                      type="button"
                      disabled={assistBusy || marketRecorder.isBusy}
                      onClick={() => void marketRecorder.useRecording()}
                    >
                      Use recording
                    </button>
                    <button type="button" onClick={marketRecorder.discardClip}>
                      Discard clip
                    </button>
                  </div>
                )}
              </div>
            )}

            {assistError && (
              <div className="notice flex" role="alert" style={{ background: '#fbe8e4', color: '#8f2d18' }}>
                <span>{assistError}</span>
                <button type="button" aria-label="Dismiss assistant error" onClick={() => setAssistError('')}>
                  <X size={16} />
                </button>
              </div>
            )}

            {proposal && (
              <section className="panel proposal-card" aria-live="polite" style={{ marginTop: 16 }}>
                <div className="conn-card-head">
                  <div>
                    <div className="eyebrow">REVIEW PROPOSED BASKET</div>
                    <h2 style={{ fontSize: 22, marginTop: 2 }}>Check before applying</h2>
                  </div>
                  <span className={`conn-chip ${proposal.supported ? 'ok' : 'warn'}`}>
                    {proposal.providerLabel}
                  </span>
                </div>

                <p lang={proposal.draft.language} style={{ color: 'var(--ink)', marginBottom: 10 }}>
                  {proposal.draft.question}
                </p>

                {proposal.excludedSkus.length > 0 && (
                  <div className="conn-chip-row" style={{ marginBottom: 10 }}>
                    {proposal.excludedSkus.map((sku) => (
                      <span className="conn-chip warn" key={sku}>
                        Excluded: {variantLabel(sku)}
                        <button
                          type="button"
                          aria-label={`Allow ${variants.find((v) => v.sku === sku)?.name_en ?? sku}`}
                          onClick={() => {
                            invalidateSummary()
                            setExcludedSkus((cur) => cur.filter((x) => x !== sku))
                            setProposal((p) =>
                              p ? { ...p, excludedSkus: p.excludedSkus.filter((x) => x !== sku) } : null,
                            )
                          }}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {proposal.unsupportedItems.length > 0 && (
                  <p className="auth-error" style={{ fontSize: 13, marginBottom: 10 }}>
                    Unsupported in catalogue: {proposal.unsupportedItems.join(', ')}.
                  </p>
                )}

                {proposal.ambiguousSkus.length > 0 && (
                  <div className="attention" style={{ marginBottom: 10 }}>
                    <b>Confirm pack size first</b>
                    <p>
                      Loose produce counts are never silently converted into packs:{' '}
                      {proposal.ambiguousSkus.map(variantLabel).join(', ')}.
                    </p>
                  </div>
                )}

                {proposal.draft.items.length > 0 ? (
                  <div className="proposal-list">
                    {proposal.draft.items.map((it) => (
                      <div className="line" key={it.sku}>
                        <div>
                          <b>{variants.find((v) => v.sku === it.sku)?.name_en ?? `SKU ${it.sku}`}</b>
                          <small>{variants.find((v) => v.sku === it.sku)?.unit_label}</small>
                        </div>
                        <div className="step">
                          <button
                            type="button"
                            aria-label={`Proposal remove ${variants.find((v) => v.sku === it.sku)?.name_en ?? it.sku}`}
                            onClick={() => updateProposalQty(it.sku, it.qty - 1)}
                          >
                            <Minus size={14} />
                          </button>
                          <b>{it.qty}</b>
                          <button
                            type="button"
                            aria-label={`Proposal add ${variants.find((v) => v.sku === it.sku)?.name_en ?? it.sku}`}
                            disabled={it.qty >= MAX_ENQUIRY_QTY}
                            onClick={() => updateProposalQty(it.sku, it.qty + 1)}
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ fontSize: 13, marginBottom: 10 }}>
                    No packs proposed. Try a correction or add items directly from the catalogue below.
                  </p>
                )}

                {readbackSummary && (
                  <div className="notice" style={{ marginTop: 10, marginBottom: 10 }}>
                    <div>
                      <small>{readbackSummary.label}</small>
                      <span lang={proposal.draft.language}>{readbackSummary.text}</span>
                    </div>
                  </div>
                )}

                <div className="conn-chip-row" style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    className="primary"
                    disabled={!proposal.draft.items.length}
                    onClick={applyProposal}
                  >
                    <Check size={16} /> Apply proposed basket
                  </button>
                  <button
                    type="button"
                    className="outline"
                    disabled={readbackBusy}
                    aria-label="Play spoken summary"
                    onClick={() => void handleReadAloud()}
                  >
                    <Volume2 size={16} /> {readbackBusy ? 'Reading…' : 'Read summary'}
                  </button>
                  <button
                    type="button"
                    className="outline"
                    onClick={() => {
                      invalidateSummary()
                      setProposal(null)
                      setExcludedSkus([])
                    }}
                  >
                    Discard proposal
                  </button>
                </div>
              </section>
            )}

            <div className="title">
              <h2>Daily essentials</h2>
              <small>Availability updates live (no raw stock exposed)</small>
            </div>
            <div className="tiles">
              {pageVariants
                .filter((v) => (v.item_kind ?? 'product') === 'product')
                .map((v) => {
                const skuOffers = offersBySku.get(v.sku) ?? []
                const availableOffers = skuOffers.filter((o) => o.is_available && o.accepting_orders)
                const minPrice = availableOffers.length
                  ? Math.min(...availableOffers.map((o) => o.retail_price_paise))
                  : null
                const band = availableOffers.some((o) => o.availability_band === 'in_stock')
                  ? 'in_stock'
                  : availableOffers.length
                    ? 'low_stock'
                    : 'out_of_stock'
                const qty = basket[v.sku] || 0
                return (
                  <article key={v.sku}>
                    <Produce i={v.sku} categorySlug={v.category_slug} itemKind={v.item_kind} />
                    <b>{v.name_en}</b>
                    <small>
                      {v.unit_label}{' '}
                      <span
                        className={`conn-band-badge ${band === 'low_stock' ? 'low' : band === 'out_of_stock' ? 'out' : ''}`}
                      >
                        {band === 'in_stock'
                          ? 'In stock'
                          : band === 'low_stock'
                            ? 'Low stock'
                            : 'Out of stock'}
                      </span>
                    </small>
                    <div className="price">
                      <span>{minPrice !== null ? 'From ' + formatPaise(minPrice) : 'Sold out'}</span>
                      <div className="step">
                        {qty > 0 && (
                          <>
                            <button
                              type="button"
                              aria-label={`Remove ${v.name_en}`}
                              onClick={() => updateQty(v.sku, qty - 1)}
                            >
                              <Minus size={15} />
                            </button>
                            <b>{qty}</b>
                          </>
                        )}
                        <button
                          type="button"
                          aria-label={`Add ${v.name_en}`}
                          disabled={qty >= MAX_CHECKOUT_QTY}
                          onClick={() => updateQty(v.sku, qty + 1)}
                        >
                          <Plus size={16} />
                        </button>
                      </div>
                    </div>
                    {qty >= MAX_CHECKOUT_QTY && (
                      <small style={{ marginTop: 4 }}>
                        {qty} packs{' '}
                        <a
                          href={`/explore?q=${encodeURIComponent(v.name_en)}&sku=${v.sku}&qty=${qty}`}
                          className="conn-link"
                        >
                          Send availability enquiry
                        </a>
                      </small>
                    )}
                  </article>
                )
              })}
            </div>

            {(loadedCursor || nextPage) && (
              <nav className="title" aria-label="Daily essentials pages" aria-busy={paging}>
                {loadedCursor && <button type="button" className="conn-link" disabled={paging} onClick={() => showPage(null)}>First page</button>}
                {nextPage && <button type="button" className="conn-link" disabled={paging} onClick={() => showPage(nextPage)}>Next products</button>}
              </nav>
            )}

            <section className="panel" style={{ marginTop: 26 }}>
              <div className="title" style={{ marginTop: 0 }}>
                <h2>Your orders</h2>
                <small>{orders.length} orders · private to your account</small>
              </div>
              {!orders.length ? (
                <p>No orders yet. Add essentials to compare eligible shops and request an order.</p>
              ) : (
                <div className="conn-stack">
                  {orders.map((o) => (
                    <div
                      key={o.id}
                      className="ticket"
                      style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}
                    >
                      <div className="conn-card-head">
                        <b>
                          #{o.order_number} · {o.shop_name}
                        </b>
                        <span
                          className={`conn-chip ${
                            o.status === 'Completed'
                              ? 'ok'
                              : ['NeedsConfirmation', 'Declined', 'Cancelled'].includes(o.status)
                                ? 'err'
                                : 'warn'
                          }`}
                        >
                          {o.status}
                        </span>
                      </div>
                      <p>{o.lines.map((l) => `${l.pack_name} × ${l.quantity}`).join(' · ')}</p>
                      <p>
                        {o.fulfilment_mode === 'pool'
                          ? `Shared delivery ${o.delivery_window_label ?? ''}${o.slot_date ? ` (${formatIstDate(o.slot_date)} IST)` : ''}`
                          : 'Pickup'}{' '}
                        · <strong>{formatPaise(o.total_paise)}</strong> (items{' '}
                        {formatPaise(o.subtotal_paise)} + fee {formatPaise(o.fee_paise)})
                      </p>
                      {o.status_note && <small>{o.status_note}</small>}
                      {o.slot_expired && ['Requested', 'NeedsConfirmation'].includes(o.status) && (
                        <p className="auth-error" role="alert" style={{ fontSize: 13, marginTop: 6 }}>
                          Delivery run expired ({o.slot_date}). No stock or slot is reserved. Cancel this request to switch to pickup or confirm a new delivery quote.
                        </p>
                      )}
                      <div className="conn-chip-row" style={{ marginTop: 10 }}>
                        {o.status === 'NeedsConfirmation' && !o.slot_expired && (
                          <button
                            type="button"
                            className="primary"
                            disabled={busy}
                            onClick={() => void runOrderAction(o, 'confirm_terms')}
                          >
                            Confirm updated total · {formatPaise(o.total_paise)}
                          </button>
                        )}
                        {o.slot_expired && ['Requested', 'NeedsConfirmation'].includes(o.status) && (
                          <>
                            <button
                              type="button"
                              className="outline"
                              disabled={busy}
                              onClick={async () => {
                                const nextBasket = Object.fromEntries(o.lines.map((l) => [l.sku, l.quantity]))
                                const ok = await runOrderAction(o, 'cancel')
                                if (!ok) return
                                setBasket(nextBasket)
                                setMode('pickup')
                                setSelectedShop('')
                                setSelectedShopAlert('')
                                setQuoteStale(true)
                                setNotice(`Cancelled expired Order #${o.order_number}. Review the pickup quote and confirm to reorder.`)
                              }}
                            >
                              Cancel &amp; switch to pickup
                            </button>
                            <button
                              type="button"
                              className="outline"
                              disabled={busy}
                              onClick={async () => {
                                const nextBasket = Object.fromEntries(o.lines.map((l) => [l.sku, l.quantity]))
                                const ok = await runOrderAction(o, 'cancel')
                                if (!ok) return
                                setBasket(nextBasket)
                                setMode('pool')
                                setSelectedShop('')
                                setSelectedShopAlert('')
                                setQuoteStale(true)
                                setNotice(`Cancelled expired Order #${o.order_number}. Review a new delivery quote and confirm to reorder.`)
                              }}
                            >
                              Cancel &amp; re-quote delivery
                            </button>
                          </>
                        )}
                        {['Requested', 'NeedsConfirmation'].includes(o.status) && (
                          <button
                            type="button"
                            className="conn-danger"
                            disabled={busy}
                            onClick={() => void runOrderAction(o, 'cancel')}
                          >
                            Cancel request
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <aside className="panel" id="basket">
            <div className="title">
              <h2>Your basket</h2>
              <b>{totalCount}</b>
            </div>
            {!items.length ? (
              <div className="empty">
                <ShoppingBasket size={54} strokeWidth={1.35} />
                <h3>Ready when you are</h3>
                <p>Ask in Marathi, Hindi or English, or add packs to compare local shops.</p>
              </div>
            ) : (
              <>
                {items.map(({ sku, qty }) => {
                  const v = variants.find((x) => x.sku === sku)
                  const qLine = selected?.lines.find((l) => l.sku === sku)
                  return (
                    <div className="line" key={sku}>
                      <div>
                        {v?.name_en ?? `SKU ${sku}`}
                        <small>
                          {v?.unit_label}
                          {qLine ? ' · ' + formatPaise(qLine.line_total_paise) : ''}
                        </small>
                      </div>
                      <div className="step">
                        <button
                          type="button"
                          aria-label={`Decrease ${v?.name_en ?? sku}`}
                          onClick={() => updateQty(sku, qty - 1)}
                        >
                          <Minus size={14} />
                        </button>
                        <b>{qty}</b>
                        <button
                          type="button"
                          aria-label={`Increase ${v?.name_en ?? sku}`}
                          disabled={qty >= MAX_CHECKOUT_QTY}
                          onClick={() => updateQty(sku, qty + 1)}
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>
                  )
                })}

                {items.some(i => i.qty > MAX_CHECKOUT_QTY) && (
                  <div role="status">
                    <p>For more than 100 packs, check availability with a shop first.</p>
                    {items.filter(i => i.qty > MAX_CHECKOUT_QTY).map(i => (
                      <a className="conn-link" key={i.sku} href={`/explore?sku=${i.sku}&qty=${i.qty}`}>
                        Enquire about {i.qty} × {variantLabel(i.sku)}
                      </a>
                    ))}
                  </div>
                )}
                <div className="modes">
                  <button
                    type="button"
                    aria-pressed={mode === 'pool'}
                    onClick={() => {
                      setMode('pool')
                      setSelectedShop('')
                      selectedShopRef.current = ''
                      initializedSigRef.current = ''
                      setSelectedShopAlert('')
                      setNewlyEligibleShops([])
                      setQuoteStale(true)
                      pendingPlaceRef.current = null
                    }}
                  >
                    {sampleBuyer ? 'Sample delivery' : 'Shared delivery'}
                  </button>
                  <button
                    type="button"
                    aria-pressed={mode === 'pickup'}
                    onClick={() => {
                      setMode('pickup')
                      setSelectedShop('')
                      selectedShopRef.current = ''
                      initializedSigRef.current = ''
                      setSelectedShopAlert('')
                      setNewlyEligibleShops([])
                      setQuoteStale(true)
                      pendingPlaceRef.current = null
                    }}
                  >
                    Pickup
                  </button>
                </div>

                {(quoting || quoteStale) && <small>Refreshing server quotes…</small>}
                {selectedShopAlert && (
                  <p className="auth-error" role="alert" style={{ fontSize: 13 }}>
                    {selectedShopAlert}
                  </p>
                )}

                {newlyEligibleShops.map((shop) => (
                  <div
                    key={`${basketSig}-${shop.id}`}
                    className="auth-ok"
                    role="status"
                    aria-live="polite"
                    style={{ marginBottom: 8, display: 'grid', gap: 6 }}
                  >
                    <span>
                      <strong>{shop.name}</strong> — This shop can now fill your basket. Review the
                      current quote before choosing it.
                    </span>
                    <button
                      type="button"
                      className="outline"
                      style={{ justifySelf: 'start', padding: '5px 12px', fontSize: 12 }}
                      onClick={() => {
                        setSelectedShop(shop.id)
                        setSelectedShopAlert('')
                        setNewlyEligibleShops((cur) => cur.filter((x) => x.id !== shop.id))
                        pendingPlaceRef.current = null
                      }}
                    >
                      Select {shop.name}
                    </button>
                  </div>
                ))}

                {quotes.map((q) => {
                  const missingNames = q.missing_skus.map(variantLabel).join(', ')
                  return (
                    <button
                      type="button"
                      className="quote"
                      key={q.shop_org_id}
                      disabled={!q.eligible}
                      aria-pressed={selected?.shop_org_id === q.shop_org_id}
                      onClick={() => {
                        setSelectedShop(q.shop_org_id)
                        setSelectedShopAlert('')
                        pendingPlaceRef.current = null
                      }}
                    >
                      <div>
                        {q.shop_name}
                        <small>
                          {!q.eligible
                            ? q.missing_skus.length
                              ? `Short on ${missingNames}`
                              : 'Shared slot closed or full'
                            : `${(q.distance_meters / 1000).toFixed(1)} km · ${
                                mode === 'pool'
                                  ? `${q.window_label}${q.slot_date ? ` (${formatIstDate(q.slot_date)} IST)` : ''} · ${formatPaise(q.fee_paise)} fee`
                                  : 'Pickup · ₹0 fee'
                              }`}
                        </small>
                      </div>
                      {q.eligible && (
                        <b>
                          {formatPaise(q.total_paise)}{' '}
                          {selected?.shop_org_id === q.shop_org_id && <Check size={14} />}
                        </b>
                      )}
                    </button>
                  )
                })}

                {selected && sampleBuyer ? (
                  <SampleBasket key={basketSig+selected.shop_org_id} items={items} mode={mode}
                    quote={selected} disabled={busy || quoting || quoteStale} />
                ) : selected ? (
                  <>
                    <label
                      className="auth-field"
                      htmlFor="buyer-note"
                      style={{ marginTop: 12, fontSize: 13 }}
                    >
                      Optional note for shop
                      <input
                        id="buyer-note"
                        value={buyerNote}
                        maxLength={240}
                        placeholder="e.g. Ring bell twice"
                        onChange={(e) => {
                          setBuyerNote(e.target.value)
                          pendingPlaceRef.current = null
                        }}
                      />
                    </label>
                    <p className="total">
                      Items {formatPaise(selected.subtotal_paise)} +{' '}
                      {mode === 'pool' ? 'delivery' : 'pickup'} {formatPaise(selected.fee_paise)} ={' '}
                      <strong>{formatPaise(selected.total_paise)}</strong>
                    </p>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy || quoting || quoteStale}
                      onClick={() => void placeOrder()}
                    >
                      {busy
                        ? 'Requesting…'
                        : quoteStale || quoting
                          ? 'Updating quote…'
                          : `Request order · ${formatPaise(selected.total_paise)}`}{' '}
                      <ArrowRight size={17} />
                    </button>
                    <small>Server-verified price &amp; IST slot · No payment processed</small>
                  </>
                ) : (
                  !quoting &&
                  !selectedShopAlert && (
                    <p role="alert" style={{ marginTop: 10, fontSize: 13 }}>
                      No shop can fill this complete basket right now. Try fewer packs or pickup.
                    </p>
                  )
                )}
              </>
            )}

            {!sampleBuyer && <div className="pool">
              <Bike />
              <div>
                <b>Share the trip</b>
                <p>
                  {selected && mode === 'pool'
                    ? `${selected.peers} active orders in this run. `
                    : ''}
                  ₹30 split across households. At 3 orders, the shop waives the delivery fee.
                </p>
              </div>
            </div>}
          </aside>
        </div>
      </main>
    </>
  )
}
