'use client'

import { useWorkspaceRefresh } from './use-workspace-refresh'

import { DictateNote } from './voice-tools'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Languages,
  Lock,
  Package,
  RefreshCw,
  Truck,
  Wrench,
} from 'lucide-react'
import { ConnectedShell } from './connected-shell'
import { DuskHero } from './design-primitives'
import { usePrivateRealtimeSync } from '../../lib/supabase/realtime'
import { formatRupees, friendlyStatusLabel, normalizeLang, t, type UiLang } from '../../lib/i18n'
import type { SupplierQuoteDraftPreview } from '../../lib/request-draft'
import { formatIstDateTime } from '../../lib/timezone'
import type {
  ActingMode,
  AvailabilityEnquiryDTO,
  LinkedCounterpartyDTO,
  ProcurementRequestDTO,
  ServiceEnquiryDTO,
  StockRowDTO,
  SupplierQuoteDTO,
  UnitConversionDTO,
  WorkspaceDTO,
} from '../../lib/types'

function formatINR(paise: number | null | undefined) {
  return formatRupees(paise)
}

function hasShopCap(w: WorkspaceDTO) {
  return (
    w.kind === 'shop' ||
    Boolean(w.capabilities?.some((c) => ['sell_retail', 'procure', 'service_provider'].includes(c)))
  )
}

function hasSupplierCap(w: WorkspaceDTO) {
  return w.kind === 'supplier' || Boolean(w.capabilities?.includes('sell_wholesale'))
}

function defaultExpiryInput(hoursFromNow = 24) {
  const d = new Date(Date.now() + hoursFromNow * 3600_000)
  // Format local datetime-local string cleanly without inventing fake dates silently.
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function ProcurementConsole({
  userId,
  displayName,
  initialWorkspaces,
  activeWorkspaceId,
  actingMode,
  preferredLanguage,
  preferenceVersion,
  focusId,
  initialQuoteDraft,
  quoteDraftNotice,
  initialEnquiries,
  initialRequests,
  initialQuotes,
  initialServiceEnquiries,
  initialShopStockByOrg,
  initialLinkedSuppliersByOrg,
  initialConversions,
  initialPoLinesByPoId,
}: {
  userId: string
  displayName: string
  initialWorkspaces: WorkspaceDTO[]
  activeWorkspaceId?: string
  actingMode?: ActingMode
  preferredLanguage?: string
  preferenceVersion?: number
  focusId?: string
  initialQuoteDraft?: SupplierQuoteDraftPreview | null
  quoteDraftNotice?: string | null
  initialEnquiries: AvailabilityEnquiryDTO[]
  initialRequests: ProcurementRequestDTO[]
  initialQuotes: SupplierQuoteDTO[]
  initialServiceEnquiries: ServiceEnquiryDTO[]
  initialShopStockByOrg: Record<string, StockRowDTO[]>
  initialLinkedSuppliersByOrg: Record<string, LinkedCounterpartyDTO[]>
  initialConversions: UnitConversionDTO[]
  initialPoLinesByPoId: Record<string, { sku: number; ordered_qty: number; unit_rate_paise: number }>
}) {
  const [lang, setLang] = useState<UiLang>(normalizeLang(preferredLanguage))
  const [lastVerifiedAt, setLastVerifiedAt] = useState<string>(() => new Date().toISOString())
  const [workspaces, setWorkspaces] = useState(initialWorkspaces)
  const [enquiries, setEnquiries] = useState(initialEnquiries)
  const [requests, setRequests] = useState(initialRequests)
  const [quotes, setQuotes] = useState(initialQuotes)
  const [serviceEnquiries, setServiceEnquiries] = useState(initialServiceEnquiries)
  const [shopStockByOrg, setShopStockByOrg] = useState(initialShopStockByOrg)
  const [linkedSuppliersByOrg, setLinkedSuppliersByOrg] = useState(initialLinkedSuppliersByOrg)
  const [conversions, setConversions] = useState(initialConversions)
  const [poLinesByPoId, setPoLinesByPoId] = useState(initialPoLinesByPoId)

  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    quoteDraftNotice ? { kind: 'err', text: quoteDraftNotice } : null,
  )

  // Membership- & capability-based role sets (supports hybrid businesses holding BOTH roles!)
  const shopWorkspaces = useMemo(() => workspaces.filter(hasShopCap), [workspaces])
  const supplierWorkspaces = useMemo(() => workspaces.filter(hasSupplierCap), [workspaces])
  const shopOrgIds = useMemo(
    () => new Set(shopWorkspaces.map((w) => w.organization_id)),
    [shopWorkspaces],
  )
  const supplierOrgIds = useMemo(
    () => new Set(supplierWorkspaces.map((w) => w.organization_id)),
    [supplierWorkspaces],
  )
  const allOrgIds = useMemo(() => new Set(workspaces.map((w) => w.organization_id)), [workspaces])
  const orgNameMap = useMemo(
    () => new Map(workspaces.map((w) => [w.organization_id, w.name])),
    [workspaces],
  )

  // Explicit, blank-by-default draft inputs (preserved across background Realtime refreshes!)
  const [supSelection, setSupSelection] = useState<Record<string, string>>({})
  const [procQty, setProcQty] = useState<Record<string, string>>({})
  const [procPackSize, setProcPackSize] = useState<Record<string, string>>({})
  const [procDueDate, setProcDueDate] = useState<Record<string, string>>({})
  const [retailWindow, setRetailWindow] = useState<Record<string, string>>({})
  const [retailExpiry, setRetailExpiry] = useState<Record<string, string>>({})
  const [quoteCartons, setQuoteCartons] = useState<Record<string, string>>(() =>
    focusId && initialQuoteDraft && initialQuoteDraft.priceBasis !== 'ambiguous'
      ? { [focusId]: String(initialQuoteDraft.cartons) }
      : {},
  )
  const [quotePerCarton, setQuotePerCarton] = useState<Record<string, string>>(() =>
    focusId && initialQuoteDraft && initialQuoteDraft.priceBasis !== 'ambiguous'
      ? { [focusId]: String(initialQuoteDraft.unitsPerCarton) }
      : {},
  )
  const [quoteRateBasis, setQuoteRateBasis] = useState<Record<string, 'per_unit' | 'per_pack'>>(() =>
    focusId && initialQuoteDraft && initialQuoteDraft.priceBasis !== 'ambiguous'
      ? { [focusId]: initialQuoteDraft.priceBasis === 'per_pack' ? 'per_pack' : 'per_unit' }
      : {},
  )
  const [quoteUnitRs, setQuoteUnitRs] = useState<Record<string, string>>(() =>
    focusId && initialQuoteDraft && initialQuoteDraft.priceBasis !== 'ambiguous'
      ? { [focusId]: String((initialQuoteDraft.enteredRatePaise ?? initialQuoteDraft.unitRatePaise ?? 0) / 100) }
      : {},
  )
  const [quoteFeeRs, setQuoteFeeRs] = useState<Record<string, string>>(() =>
    focusId && initialQuoteDraft && initialQuoteDraft.priceBasis !== 'ambiguous'
      ? { [focusId]: String(initialQuoteDraft.deliveryFeePaise / 100) }
      : {},
  )
  const [quoteWindow, setQuoteWindow] = useState<Record<string, string>>({})
  const [quoteExpiry, setQuoteExpiry] = useState<Record<string, string>>({})
  const [recvInvoice, setRecvInvoice] = useState<Record<string, string>>({})
  const [recvUnits, setRecvUnits] = useState<Record<string, string>>({})
  const [recvShareClaim, setRecvShareClaim] = useState<Record<string, boolean>>({})
  const [svcQuoteRs, setSvcQuoteRs] = useState<Record<string, string>>({})
  const [svcQuoteSlot, setSvcQuoteSlot] = useState<Record<string, string>>({})
  const [svcQuoteExpiry, setSvcQuoteExpiry] = useState<Record<string, string>>({})

  const [txPreview, setTxPreview] = useState<{ original: string; translated: string; note: string } | null>(null)

  const applySnapshot = useCallback((payload: {
    workspaces: typeof initialWorkspaces
    enquiries: typeof initialEnquiries
    requests: typeof initialRequests
    quotes: typeof initialQuotes
    serviceEnquiries: typeof initialServiceEnquiries
    shopStockByOrg: typeof initialShopStockByOrg
    linkedSuppliersByOrg: typeof initialLinkedSuppliersByOrg
    conversions: typeof initialConversions
    poLinesByPoId: typeof initialPoLinesByPoId
  }) => {
    setWorkspaces(payload.workspaces)
    setEnquiries(payload.enquiries)
    setRequests(payload.requests)
    setQuotes(payload.quotes)
    setServiceEnquiries(payload.serviceEnquiries)
    setShopStockByOrg(payload.shopStockByOrg)
    setLinkedSuppliersByOrg(payload.linkedSuppliersByOrg)
    setConversions(payload.conversions)
    setPoLinesByPoId(payload.poLinesByPoId)
    setLastVerifiedAt(new Date().toISOString())
  }, [])
  const refreshState = useWorkspaceRefresh('/api/procurement/state', applySnapshot)

  const realtimeSpecs = useMemo(() => {
    const list = [{ topic: `buyer:${userId}`, event: 'buyer_changed' }]
    for (const w of shopWorkspaces) {
      list.push({ topic: `shop:${w.organization_id}`, event: 'shop_changed' })
    }
    for (const w of supplierWorkspaces) {
      list.push({ topic: `supplier:${w.organization_id}`, event: 'supplier_changed' })
    }
    return list
  }, [userId, shopWorkspaces, supplierWorkspaces])

  const syncStatus = usePrivateRealtimeSync(realtimeSpecs, refreshState, true)
  const isOffline = syncStatus === 'offline' || syncStatus === 'unavailable'

  useEffect(() => {
    if (focusId || actingMode !== 'service_provider' || location.hash !== '#services') return
    const frame = requestAnimationFrame(() => {
      const desk = document.getElementById('services')
      desk?.focus({ preventScroll: true })
      desk?.scrollIntoView({ block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [actingMode, activeWorkspaceId, focusId])

  // Scroll smoothly to deep-linked record (?focus=<id>) without approving anything
  useEffect(() => {
    if (!focusId || typeof document === 'undefined') return
    const target = document.querySelector(
      `[data-enquiry-id="${focusId}"], [data-request-id="${focusId}"], [data-service-id="${focusId}"]`,
    )
    if (target instanceof HTMLElement) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [focusId])

  async function callApi(key: string, url: string, method: string, body: unknown, okText: string) {
    setBusyKey(key)
    setNotice(null)
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) {
        await refreshState()
        throw new Error(data.error || 'Action failed.')
      }
      setNotice({ kind: 'ok', text: okText })
      await refreshState()
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Request failed.' })
    } finally {
      setBusyKey(null)
    }
  }

  async function previewTranslation(text: string, targetLang: 'mr-IN' | 'hi-IN') {
    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'translate',
          text,
          sourceLang: 'en-IN',
          targetLang,
        }),
      })
      const data = await res.json()
      if (res.ok) {
        setTxPreview({
          original: data.originalText,
          translated: data.translatedText,
          note: data.note,
        })
      }
    } catch {
      setTxPreview(null)
    }
  }

  function verifiedPackMultiplier(sku: number): number | null {
    const conv = conversions.find((c) => c.to_variant_sku === sku && c.multiplier >= 1)
    return conv ? Number(conv.multiplier) : null
  }

  function parsePositiveInt(raw: string): number | null {
    const t = raw.trim()
    if (!/^\d+$/.test(t)) return null
    const n = Number(t)
    return Number.isInteger(n) && n >= 1 ? n : null
  }

  function parseNonNegInt(raw: string): number | null {
    const t = raw.trim()
    if (!/^\d+$/.test(t)) return null
    const n = Number(t)
    return Number.isInteger(n) && n >= 0 ? n : null
  }

  function parseRupeesStrict(raw: string, allowZero: boolean): number | null {
    const t = raw.trim()
    if (!/^\d+(\.\d{1,2})?$/.test(t)) return null
    const [whole, frac = ''] = t.split('.')
    const paise = Number(whole) * 100 + Number(frac.padEnd(2, '0'))
    if (!Number.isInteger(paise)) return null
    if (allowZero ? paise < 0 : paise <= 0) return null
    return paise
  }

  function toIsoExpiry(inputVal: string): string | null {
    if (!inputVal.trim()) return null
    const d = new Date(inputVal)
    if (Number.isNaN(d.getTime())) return null
    return d.toISOString()
  }

  return (
    <>
      <ConnectedShell
        userId={userId}
        active="procurement"
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        actingMode={actingMode}
        preferredLanguage={lang}
        preferenceVersion={preferenceVersion}
        displayName={displayName}
        syncStatus={syncStatus}
        onLanguageChange={setLang}
      />
      <main className="p6-home-main">
        {isOffline && (
          <div className="sam-alert err" role="alert">
            {t(lang, 'sync_stale_notice')} Last checked: {formatIstDateTime(lastVerifiedAt)}.
          </div>
        )}
        <DuskHero
          tone={
            actingMode === 'service_provider'
              ? 'service'
              : activeWorkspaceId && actingMode !== 'personal'
                ? 'retail'
                : 'personal'
          }
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
            <div style={{ display: 'grid', gap: 6 }}>
              <span className="sam-dusk-hero-meta">
                CONNECTED B2C + B2B TRADE DESK
              </span>
              <h1>Enquiries, procurement &amp; services</h1>
              <p style={{ margin: 0, color: 'rgb(255 255 255 / 88%)', maxWidth: '58ch', fontSize: 15 }}>
                Customer enquiries support shop pickup only and never convert silently to delivery.
                Wholesale quotes, costs and supplier links stay private between retailer and distributor.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="sam-btn-light" style={{ minHeight: 42, fontSize: 13.5 }} onClick={() => void refreshState()}>
                <RefreshCw size={15} aria-hidden="true" /> Refresh
              </button>
              <Link href="/explore" className="sam-btn-ghost-light" style={{ minHeight: 42, fontSize: 13.5 }}>
                New enquiry
              </Link>
              <button
                type="button"
                className="sam-btn-ghost-light"
                style={{ minHeight: 42, fontSize: 13.5 }}
                onClick={() => void previewTranslation('12 notebooks short for Saturday pickup', 'mr-IN')}
              >
                <Languages size={15} aria-hidden="true" /> Preview Marathi note
              </button>
            </div>
          </div>
        </DuskHero>

        {notice && (
          <div className={`sam-alert ${notice.kind}`} role="status" aria-live="polite">
            {notice.text}
          </div>
        )}

        {txPreview && (
          <div className="sam-context-strip">
            <div>
              <strong>Simulated translation preview:</strong> {txPreview.translated}
              <small style={{ display: 'block' }}>
                Original preserved: “{txPreview.original}” · {txPreview.note}
              </small>
            </div>
            <button type="button" className="sam-chip" onClick={() => setTxPreview(null)}>
              Dismiss
            </button>
          </div>
        )}

        {/* SECTION 1: Availability Enquiries */}
        <section className="sam-card">
          <div className="sam-card-head">
            <div>
              <span className="sam-eyebrow">CUSTOMER ↔ RETAILER</span>
              <h2>Availability enquiries ({enquiries.length})</h2>
            </div>
            <span className="sam-badge">Shop pickup only · Retail terms</span>
          </div>

          {enquiries.length === 0 ? (
            <div className="sam-empty">
              <Package size={24} />
              <p>No availability enquiries yet. Start one from Explore.</p>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 14 }}>
              {enquiries.map((e) => {
                const isRetailer = shopOrgIds.has(e.shop_org_id)
                const isBuyer = e.buyer_user_id === userId
                const stockRow = (shopStockByOrg[e.shop_org_id] ?? []).find((s) => s.sku === e.sku)
                const available = stockRow?.available ?? 0
                const shortage = Math.max(0, e.requested_qty - available)
                const linkedSuppliers = linkedSuppliersByOrg[e.shop_org_id] ?? []
                const selectedSup = supSelection[e.id] ?? linkedSuppliers[0]?.id ?? ''
                const verifiedMult = verifiedPackMultiplier(e.sku)
                const reqQtyRaw = procQty[e.id] ?? ''
                const packSizeRaw = procPackSize[e.id] ?? (verifiedMult ? String(verifiedMult) : '')
                const dueDateRaw = procDueDate[e.id] ?? ''
                const winLabel = retailWindow[e.id] ?? ''
                const retailExpRaw = retailExpiry[e.id] ?? ''
                const retailOfferExpired =
                  e.retail_offer_expires_at ? new Date(e.retail_offer_expires_at).getTime() <= Date.now() : false

                return (
                  <article
                    key={e.id}
                    data-enquiry-id={e.id}
                    className={focusId === e.id ? 'p6-highlight-record' : undefined}
                    style={{
                      border: '1px solid var(--sam-line)',
                      borderRadius: 'var(--sam-radius-md)',
                      padding: 16,
                      display: 'grid',
                      gap: 10,
                      background: 'var(--sam-surface-muted)',
                    }}
                  >
                    <div className="sam-card-head">
                      <div>
                        <b style={{ color: 'var(--sam-forest)', fontSize: 16 }}>
                          Enquiry #{e.enquiry_number} · {e.requested_qty} × {e.pack_name}
                        </b>
                        <small>
                          {e.shop_name} · {e.fulfilment_mode === 'pickup' ? 'Shop pickup' : e.fulfilment_mode} ·
                          Needed {e.requested_date} · {e.pickup_location}
                        </small>
                        <small style={{ color: 'var(--sam-ink-secondary)' }}>
                          Acting as:{' '}
                          <strong>
                            {isRetailer ? orgNameMap.get(e.shop_org_id) ?? 'Business' : `Personal · ${displayName}`}
                          </strong>
                        </small>
                      </div>
                      <span
                        className={`sam-badge ${
                          e.status === 'offered' || e.status === 'ready_to_offer'
                            ? 'warn'
                            : e.status === 'customer_confirmed'
                              ? 'ok'
                              : ''
                        }`}
                      >
                        {e.status.replaceAll('_', ' ')}
                      </span>
                    </div>

                    {isBuyer && ['open', 'restocking'].includes(e.status) && (
                      <div className="sam-context-strip">
                        <span>
                          {e.status === 'restocking'
                            ? `${e.shop_name} is checking stock with their supplier. No order has been placed.`
                            : `${e.shop_name} is checking availability for ${e.requested_qty} ${e.pack_name}. No order has been placed.`}
                        </span>
                        <button
                          type="button"
                          className="sam-btn-secondary"
                          disabled={busyKey === `withdraw-${e.id}` || isOffline}
                          onClick={() =>
                            void callApi(
                              `withdraw-${e.id}`,
                              '/api/enquiries',
                              'PATCH',
                              {
                                action: 'respond',
                                enquiryId: e.id,
                                confirm: false,
                                expectedVersion: e.version,
                                idempotencyKey: `resp-enq-${e.id}-v${e.version}-no`,
                              },
                              'Enquiry withdrawn.',
                            )
                          }
                        >
                          Withdraw enquiry
                        </button>
                      </div>
                    )}

                    {isRetailer && ['open', 'restocking', 'ready_to_offer', 'offered'].includes(e.status) && (
                      <div className="sam-context-strip">
                        <span>
                          Stock on shelf: <strong>{available} available</strong> ·{' '}
                          {shortage > 0 ? (
                            <strong style={{ color: 'var(--sam-err)' }}>{shortage} short</strong>
                          ) : (
                            <strong style={{ color: 'var(--sam-ok)' }}>Ready to cover</strong>
                          )}
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                          <Lock size={13} /> Wholesale cost stays private from customer
                        </span>
                      </div>
                    )}

                    {/* Retailer creates private B2B procurement request when short — NO hardcoded pack/date defaults */}
                    {isRetailer &&
                      shortage > 0 &&
                      ['open', 'restocking'].includes(e.status) &&
                      linkedSuppliers.length > 0 && (
                        <div className="sam-form-grid" style={{ alignItems: 'end' }}>
                          <label className="sam-field">
                            Supplier (acting as {orgNameMap.get(e.shop_org_id)})
                            <select
                              value={selectedSup}
                              onChange={(ev) => setSupSelection((m) => ({ ...m, [e.id]: ev.target.value }))}
                            >
                              {linkedSuppliers.map((sup) => (
                                <option key={sup.id} value={sup.id}>
                                  {sup.name} ({sup.location})
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="sam-field">
                            Restock quantity (units, e.g. {shortage} short)
                            <input
                              type="number"
                              min="1"
                              placeholder={`Shortage: ${shortage}`}
                              value={reqQtyRaw}
                              onChange={(ev) => setProcQty((m) => ({ ...m, [e.id]: ev.target.value }))}
                            />
                          </label>
                          <label className="sam-field">
                            Pack / carton size {verifiedMult ? `(verified: ${verifiedMult})` : '(required)'}
                            <input
                              type="number"
                              min="1"
                              placeholder={verifiedMult ? String(verifiedMult) : 'Units per pack'}
                              value={packSizeRaw}
                              onChange={(ev) => setProcPackSize((m) => ({ ...m, [e.id]: ev.target.value }))}
                            />
                          </label>
                          <label className="sam-field">
                            Required due date
                            <input
                              type="date"
                              value={dueDateRaw}
                              onChange={(ev) => setProcDueDate((m) => ({ ...m, [e.id]: ev.target.value }))}
                            />
                          </label>
                          <div style={{ gridColumn: '1 / -1' }}>
                            <button
                              type="button"
                              className="sam-btn-primary"
                              disabled={busyKey === `proc-${e.id}`}
                              onClick={() => {
                                const qty = parsePositiveInt(reqQtyRaw)
                                const cSize = parsePositiveInt(packSizeRaw)
                                if (!selectedSup || !qty || !cSize || !dueDateRaw.trim()) {
                                  setNotice({
                                    kind: 'err',
                                    text: 'Enter explicit supplier, restock quantity, pack/carton size and due date before sending.',
                                  })
                                  return
                                }
                                void callApi(
                                  `proc-${e.id}`,
                                  '/api/procurement',
                                  'POST',
                                  {
                                    retailerOrgId: e.shop_org_id,
                                    supplierOrgId: selectedSup,
                                    sku: e.sku,
                                    requestedQty: qty,
                                    cartonSize: cSize,
                                    dueDate: dueDateRaw.trim(),
                                    note: 'Private restock request (no buyer PII shared)',
                                    sourceEnquiryId: e.id,
                                    send: true,
                                  },
                                  'Private procurement request sent to supplier. Zero buyer details shared.',
                                )
                              }}
                            >
                              {busyKey === `proc-${e.id}` ? 'Sending…' : 'Send private procurement request'}
                            </button>
                          </div>
                        </div>
                      )}

                    {/* Retailer sends retail-only offer when stock covers requested qty */}
                    {isRetailer && shortage === 0 && ['open', 'restocking', 'ready_to_offer'].includes(e.status) && (
                      <div className="sam-form-grid" style={{ alignItems: 'end' }}>
                        <label className="sam-field">
                          Pickup window for customer
                          <input
                            placeholder="e.g. Saturday 10 am – 1 pm"
                            value={winLabel}
                            onChange={(ev) => setRetailWindow((m) => ({ ...m, [e.id]: ev.target.value }))}
                          />
                        </label>
                        <label className="sam-field">
                          Offer expiry (optional local time)
                          <input
                            type="datetime-local"
                            value={retailExpRaw}
                            onChange={(ev) => setRetailExpiry((m) => ({ ...m, [e.id]: ev.target.value }))}
                          />
                        </label>
                        <div style={{ gridColumn: '1 / -1' }}>
                          <button
                            type="button"
                            className="sam-btn-primary"
                            disabled={busyKey === `offer-${e.id}`}
                            onClick={() => {
                              if (!winLabel.trim()) {
                                setNotice({ kind: 'err', text: 'Enter an explicit pickup window for the buyer.' })
                                return
                              }
                              const expIso = toIsoExpiry(retailExpRaw || defaultExpiryInput(48))
                              if (!expIso) {
                                setNotice({ kind: 'err', text: 'Enter a valid offer expiry date/time.' })
                                return
                              }
                              void callApi(
                                `offer-${e.id}`,
                                '/api/enquiries',
                                'PATCH',
                                {
                                  action: 'offer',
                                  enquiryId: e.id,
                                  windowLabel: winLabel.trim(),
                                  expiresAt: expIso,
                                  expectedVersion: e.version,
                                },
                                'Retail pickup terms sent to customer for explicit approval.',
                              )
                            }}
                          >
                            Offer retail pickup terms ({formatINR((stockRow?.retail_price_paise ?? 0) * e.requested_qty)})
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Buyer reviews retail-only offer and confirms explicitly */}
                    {e.status === 'offered' && (
                      <div className="sam-context-strip">
                        <span>
                          Retail pickup offer: <strong>{formatINR(e.retail_offer_unit_paise)} / unit</strong> · Total{' '}
                          <strong>{formatINR(e.retail_offer_total_paise)}</strong> · {e.retail_offer_window}
                          {e.retail_offer_expires_at && (
                            <>
                              {' '}· Expires {formatIstDateTime(e.retail_offer_expires_at)}
                              {retailOfferExpired && <strong style={{ color: 'var(--sam-err)' }}> (EXPIRED)</strong>}
                            </>
                          )}
                        </span>
                        {isBuyer && (
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button
                              type="button"
                              className="sam-btn-primary"
                              disabled={busyKey === `confirm-${e.id}` || retailOfferExpired || isOffline}
                              onClick={() =>
                                void callApi(
                                  `confirm-${e.id}`,
                                  '/api/enquiries',
                                  'PATCH',
                                  {
                                    action: 'respond',
                                    enquiryId: e.id,
                                    confirm: true,
                                    expectedVersion: e.version,
                                    idempotencyKey: `resp-enq-${e.id}-v${e.version}-yes`,
                                  },
                                  'Retail pickup terms confirmed. Order created as Requested (stock reserves at merchant acceptance).',
                                )
                              }
                            >
                              <CheckCircle2 size={16} /> Accept {formatINR(e.retail_offer_total_paise)} pickup offer
                            </button>
                            <button
                              type="button"
                              className="sam-btn-secondary"
                              disabled={busyKey === `decline-${e.id}`}
                              onClick={() =>
                                void callApi(
                                  `decline-${e.id}`,
                                  '/api/enquiries',
                                  'PATCH',
                                  {
                                    action: 'respond',
                                    enquiryId: e.id,
                                    confirm: false,
                                    expectedVersion: e.version,
                                    idempotencyKey: `resp-enq-${e.id}-v${e.version}-no`,
                                  },
                                  'Enquiry withdrawn.',
                                )
                              }
                            >
                              Withdraw
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {e.status === 'customer_confirmed' && (
                      <small style={{ color: 'var(--sam-ok)', fontWeight: 700 }}>
                        Customer confirmed retail pickup order · track in{' '}
                        <Link href={isRetailer ? '/merchant' : '/market'} className="conn-link">
                          {isRetailer ? 'Merchant orders' : 'My orders'} <ArrowRight size={13} />
                        </Link>
                      </small>
                    )}
                  </article>
                )
              })}
            </div>
          )}
        </section>

        {/* SECTION 2: Private B2B Procurement Requests & Wholesale Quotes */}
        {(requests.length > 0 || shopOrgIds.size > 0 || supplierOrgIds.size > 0) && (
          <section className="sam-card">
            <div className="sam-card-head">
              <div>
                <span className="sam-eyebrow">PRIVATE B2B · RETAILER ↔ DISTRIBUTOR</span>
                <h2>Procurement requests &amp; wholesale quotes ({requests.length})</h2>
              </div>
              <span className="sam-badge info">
                <Lock size={12} /> Buyer-hidden
              </span>
            </div>

            {requests.length === 0 ? (
              <div className="sam-empty">
                <Truck size={24} />
                <p>No active B2B restock requests visible for this account.</p>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 14 }}>
                {requests.map((r) => {
                  const isSupplier = supplierOrgIds.has(r.supplier_org_id)
                  const isRetailer = shopOrgIds.has(r.retailer_org_id)
                  const rQuotes = quotes.filter((q) => q.procurement_request_id === r.id)
                  const hasApprovedPo = Boolean(r.linked_po_id)
                  const poLine = r.linked_po_id ? poLinesByPoId[r.linked_po_id] : undefined

                  const qCartRaw = quoteCartons[r.id] ?? ''
                  const qPerRaw = quotePerCarton[r.id] ?? (r.carton_size > 1 ? String(r.carton_size) : '')
                  const qBasis = quoteRateBasis[r.id] ?? 'per_unit'
                  const qRateRaw = quoteUnitRs[r.id] ?? ''
                  const qFeeRaw = quoteFeeRs[r.id] ?? ''
                  const qWinRaw = quoteWindow[r.id] ?? ''
                  const qExpRaw = quoteExpiry[r.id] ?? ''

                  const qCartN = parsePositiveInt(qCartRaw)
                  const qPerN = parsePositiveInt(qPerRaw)
                  const qRateEnteredP = parseRupeesStrict(qRateRaw, false)
                  const qFeeP = parseRupeesStrict(qFeeRaw, true)
                  const qPackRemainder =
                    qBasis === 'per_pack' && qRateEnteredP !== null && qPerN !== null
                      ? qRateEnteredP % qPerN
                      : 0
                  const qEffectiveUnitP =
                    qRateEnteredP === null || qPerN === null
                      ? null
                      : qBasis === 'per_pack'
                        ? qPackRemainder === 0
                          ? qRateEnteredP / qPerN
                          : null
                        : qRateEnteredP
                  const qSubtotalP =
                    qCartN && qPerN && qRateEnteredP !== null
                      ? qBasis === 'per_pack'
                        ? qCartN * qRateEnteredP
                        : qCartN * qPerN * qRateEnteredP
                      : null
                  const qTotalP = qSubtotalP !== null && qFeeP !== null ? qSubtotalP + qFeeP : null

                  const invNumRaw = recvInvoice[r.id] ?? ''
                  const recQtyRaw = recvUnits[r.id] ?? ''
                  const shareShort = recvShareClaim[r.id] ?? false

                  return (
                    <article
                      key={r.id}
                      data-request-id={r.id}
                      className={focusId === r.id ? 'p6-highlight-record' : undefined}
                      style={{
                        border: '1px solid var(--sam-line)',
                        borderRadius: 'var(--sam-radius-md)',
                        padding: 16,
                        display: 'grid',
                        gap: 10,
                        background: 'var(--sam-surface-muted)',
                      }}
                    >
                      <div className="sam-card-head">
                        <div>
                          <b style={{ color: 'var(--sam-forest)', fontSize: 16 }}>
                            Restock #{r.request_number} · {r.requested_qty} × {r.pack_name}
                          </b>
                          <small>
                            {r.retailer_name} → {r.supplier_name} · Due {r.due_date}
                            {r.linked_enquiry_id ? ' · Linked to private enquiry' : ''}
                          </small>
                          <small style={{ color: 'var(--sam-ink-secondary)' }}>
                            Acting as:{' '}
                            <strong>
                              {isSupplier && !isRetailer
                                ? `${orgNameMap.get(r.supplier_org_id)} (Supplier)`
                                : isRetailer && !isSupplier
                                  ? `${orgNameMap.get(r.retailer_org_id)} (Retailer)`
                                  : isSupplier && isRetailer
                                    ? `${orgNameMap.get(r.supplier_org_id)} / ${orgNameMap.get(r.retailer_org_id)} (Hybrid)`
                                    : 'Observer'}
                            </strong>
                          </small>
                        </div>
                        <span
                          className={`sam-badge ${
                            r.status === 'received'
                              ? 'ok'
                              : r.status === 'partially_received'
                                ? 'warn'
                                : r.status === 'declined'
                                  ? 'err'
                                  : ''
                          }`}
                        >
                          {r.status.replaceAll('_', ' ')}
                        </span>
                      </div>

                      {/* Supplier quote submission — NO invented rates, fees, windows or expiry */}
                      {isSupplier && !hasApprovedPo && ['sent', 'quoted', 'declined'].includes(r.status) && (
                        <div className="sam-form-grid" style={{ alignItems: 'end' }}>
                          <DictateNote key={r.id} workspace={r.supplier_org_id} disabled={busyKey === `qsub-${r.id}`} onQuote={q=>{
                            setQuoteCartons(m=>({...m,[r.id]:String(q.cartons)}))
                            setQuotePerCarton(m=>({...m,[r.id]:String(q.unitsPerCarton)}))
                            setQuoteRateBasis(m=>({...m,[r.id]:q.priceBasis==='per_pack'?'per_pack':'per_unit'}))
                            setQuoteUnitRs(m=>({...m,[r.id]:String(q.enteredRatePaise/100)}))
                            setQuoteFeeRs(m=>({...m,[r.id]:String(q.deliveryFeePaise/100)}))
                          }}/>
                          <label className="sam-field">
                            Packs / cartons
                            <input
                              type="number"
                              min="1"
                              placeholder="Enter pack count"
                              value={qCartRaw}
                              onChange={(e) => setQuoteCartons((m) => ({ ...m, [r.id]: e.target.value }))}
                            />
                          </label>
                          <label className="sam-field">
                            Units per pack / carton
                            <input
                              type="number"
                              min="1"
                              placeholder="Enter units/pack"
                              value={qPerRaw}
                              onChange={(e) => setQuotePerCarton((m) => ({ ...m, [r.id]: e.target.value }))}
                            />
                          </label>
                          <label className="sam-field">
                            Rate basis
                            <select
                              aria-label="Rate basis"
                              value={qBasis}
                              onChange={(e) =>
                                setQuoteRateBasis((m) => ({
                                  ...m,
                                  [r.id]: e.target.value === 'per_pack' ? 'per_pack' : 'per_unit',
                                }))
                              }
                            >
                              <option value="per_unit">Per unit</option>
                              <option value="per_pack">Per pack / carton</option>
                            </select>
                          </label>
                          <label className="sam-field">
                            {qBasis === 'per_pack' ? 'Wholesale pack rate (₹)' : 'Wholesale unit rate (₹)'}
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              placeholder={qBasis === 'per_pack' ? 'e.g. 30 per pack' : 'e.g. 30 per unit'}
                              value={qRateRaw}
                              onChange={(e) => setQuoteUnitRs((m) => ({ ...m, [r.id]: e.target.value }))}
                            />
                          </label>
                          <label className="sam-field">
                            Delivery fee (₹, enter 0 if free)
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="Required (0 for free)"
                              value={qFeeRaw}
                              onChange={(e) => setQuoteFeeRs((m) => ({ ...m, [r.id]: e.target.value }))}
                            />
                          </label>
                          <label className="sam-field">
                            Arrival window
                            <input
                              placeholder="e.g. Friday 3–5 pm"
                              value={qWinRaw}
                              onChange={(e) => setQuoteWindow((m) => ({ ...m, [r.id]: e.target.value }))}
                            />
                          </label>
                          <label className="sam-field">
                            Quote expiry
                            <input
                              type="datetime-local"
                              value={qExpRaw}
                              onChange={(e) => setQuoteExpiry((m) => ({ ...m, [r.id]: e.target.value }))}
                            />
                          </label>
                          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="sam-btn-primary"
                              disabled={busyKey === `qsub-${r.id}` || qPackRemainder !== 0}
                              onClick={() => {
                                const expIso = toIsoExpiry(qExpRaw)
                                if (
                                  !qCartN ||
                                  !qPerN ||
                                  qEffectiveUnitP === null ||
                                  qFeeP === null ||
                                  !qWinRaw.trim() ||
                                  !expIso
                                ) {
                                  setNotice({
                                    kind: 'err',
                                    text:
                                      qPackRemainder !== 0
                                        ? 'Pack rate does not divide evenly into whole paise per unit. Adjust pack rate or switch to per-unit pricing without rounding.'
                                        : 'Enter explicit packs, units/pack, rate, delivery fee (0 if free), arrival window and quote expiry.',
                                  })
                                  return
                                }
                                void callApi(
                                  `qsub-${r.id}`,
                                  '/api/procurement/quotes',
                                  'POST',
                                  {
                                    procurementRequestId: r.id,
                                    cartons: qCartN,
                                    unitsPerCarton: qPerN,
                                    unitPricePaise: qEffectiveUnitP,
                                    deliveryFeePaise: qFeeP,
                                    arrivalWindow: qWinRaw.trim(),
                                    expiresAt: expIso,
                                    note: qBasis === 'per_pack' ? `Wholesale quotation (${formatINR(qRateEnteredP)}/pack)` : 'Wholesale quotation',
                                  },
                                  'Wholesale quote submitted to retailer.',
                                )
                              }}
                            >
                              Submit quote{qTotalP !== null ? ` (${formatINR(qTotalP)} delivered)` : ''}
                            </button>
                            {qPackRemainder !== 0 && (
                              <small style={{ color: 'var(--sam-err)' }}>
                                {formatINR(qRateEnteredP)} per pack of {qPerN} does not divide evenly into whole paise per unit — no silent rounding performed.
                              </small>
                            )}
                            {qSubtotalP !== null && qFeeP !== null && qPackRemainder === 0 && (
                              <small>
                                {qBasis === 'per_pack' && qEffectiveUnitP !== null
                                  ? `${qCartN} packs × ${formatINR(qRateEnteredP)}/pack (= ${formatINR(qEffectiveUnitP)}/unit) · `
                                  : ''}
                                Goods {formatINR(qSubtotalP)} + Delivery {formatINR(qFeeP)} ={' '}
                                <strong>{formatINR(qTotalP)}</strong>
                              </small>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Quotes list with itemized delivery, expiry in IST, superseded/expired badges */}
                      {rQuotes.map((q) => {
                        const goodsSubtotal = q.total_units * q.unit_price_paise
                        const isExpiredTime = q.status === 'sent' && new Date(q.expires_at).getTime() <= Date.now()
                        const effectiveStatus = isExpiredTime ? 'expired' : q.status
                        const actionable = isRetailer && !hasApprovedPo && q.status === 'sent'

                        return (
                          <div key={q.id} data-quote-id={q.id} className="sam-context-strip">
                            <div style={{ display: 'grid', gap: 2 }}>
                              <span>
                                Quote: <strong>{q.cartons} × {q.units_per_carton} ({q.total_units} units)</strong> @{' '}
                                <strong>{formatINR(q.unit_price_paise)}</strong> · Goods{' '}
                                {formatINR(goodsSubtotal)} + Delivery {formatINR(q.delivery_fee_paise)} ={' '}
                                <strong>{formatINR(q.delivered_total_paise)}</strong>
                              </span>
                              <small>
                                Arrival: {q.arrival_window} · Expires: {formatIstDateTime(q.expires_at)} · Status:{' '}
                                <strong
                                  style={{
                                    color:
                                      effectiveStatus === 'approved'
                                        ? 'var(--sam-ok)'
                                        : effectiveStatus === 'expired' || effectiveStatus === 'declined'
                                          ? 'var(--sam-err)'
                                          : 'var(--sam-ink-secondary)',
                                  }}
                                >
                                  {effectiveStatus}
                                </strong>
                              </small>
                            </div>
                            {actionable && (
                              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  className="sam-btn-primary"
                                  disabled={busyKey === `qapp-${q.id}` || isExpiredTime || isOffline}
                                  onClick={() =>
                                    void callApi(
                                      `qapp-${q.id}`,
                                      '/api/procurement/quotes',
                                      'PATCH',
                                      {
                                        quoteId: q.id,
                                        approve: true,
                                        expectedVersion: q.version,
                                        idempotencyKey: `approve-q-${q.id}-v${q.version}`,
                                      },
                                      'Quote approved and Purchase Order created. Stock stays unchanged until physical delivery is counted.',
                                    )
                                  }
                                >
                                  Approve {formatINR(q.delivered_total_paise)} purchase order
                                </button>
                                <button
                                  type="button"
                                  className="sam-btn-secondary"
                                  disabled={busyKey === `qdec-${q.id}`}
                                  onClick={() =>
                                    void callApi(
                                      `qdec-${q.id}`,
                                      '/api/procurement/quotes',
                                      'PATCH',
                                      {
                                        quoteId: q.id,
                                        approve: false,
                                        expectedVersion: q.version,
                                        idempotencyKey: `decline-q-${q.id}-v${q.version}`,
                                      },
                                      'Wholesale quote declined.',
                                    )
                                  }
                                >
                                  Decline
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      })}

                      {/* Retailer physical delivery confirmation — blank invoice, blank count, unchecked claim sharing */}
                      {isRetailer && r.status === 'po_created' && (
                        <div className="sam-form-grid" style={{ alignItems: 'end' }}>
                          <div className="sam-context-strip" style={{ gridColumn: '1 / -1' }}>
                            <span>
                              Accepted PO quantity:{' '}
                              <strong>{poLine?.ordered_qty ?? r.requested_qty} units</strong> @{' '}
                              <strong>{formatINR(poLine?.unit_rate_paise)}</strong>
                            </span>
                            <span>Physical count required (enter 0 if none arrived)</span>
                          </div>
                          <label className="sam-field">
                            Supplier invoice / DC number
                            <input
                              placeholder="Enter invoice or DC number"
                              value={invNumRaw}
                              onChange={(e) => setRecvInvoice((m) => ({ ...m, [r.id]: e.target.value }))}
                            />
                          </label>
                          <label className="sam-field">
                            Physically received units (0 allowed)
                            <input
                              type="number"
                              min="0"
                              placeholder="Enter counted units"
                              value={recQtyRaw}
                              onChange={(e) => setRecvUnits((m) => ({ ...m, [r.id]: e.target.value }))}
                            />
                          </label>
                          <label className="sam-checkbox-card" style={{ gridColumn: '1 / -1' }}>
                            <input
                              type="checkbox"
                              checked={shareShort}
                              onChange={(e) =>
                                setRecvShareClaim((m) => ({ ...m, [r.id]: e.target.checked }))
                              }
                            />
                            <span>
                              Share any shortage claim with {r.supplier_name} (unchecked keeps draft private to your shop)
                            </span>
                          </label>
                          <div style={{ gridColumn: '1 / -1' }}>
                            <button
                              type="button"
                              className="sam-btn-primary"
                              disabled={busyKey === `recv-${r.id}` || isOffline}
                              onClick={() => {
                                const counted = parseNonNegInt(recQtyRaw)
                                const poQty = poLine?.ordered_qty ?? r.requested_qty
                                if (!invNumRaw.trim() || counted === null) {
                                  setNotice({
                                    kind: 'err',
                                    text: 'Enter an explicit invoice/DC number and physical unit count (including 0 if none arrived).',
                                  })
                                  return
                                }
                                if (counted > poQty) {
                                  setNotice({
                                    kind: 'err',
                                    text: `Counted units (${counted}) cannot exceed accepted PO quantity (${poQty}).`,
                                  })
                                  return
                                }
                                void callApi(
                                  `recv-${r.id}`,
                                  '/api/procurement/receive',
                                  'POST',
                                  {
                                    procurementRequestId: r.id,
                                    invoiceNumber: invNumRaw.trim(),
                                    receivedUnits: counted,
                                    note: `Counted ${counted} of ${poQty} PO units via Trade desk`,
                                    shareClaim: shareShort,
                                    idempotencyKey: `recv-proc-${r.id}-${invNumRaw.trim()}-${counted}`,
                                  },
                                  'Physical receipt recorded transactionally. Stock balance updated.',
                                )
                              }}
                            >
                              {parseNonNegInt(recQtyRaw) !== null
                                ? `Confirm ${parseNonNegInt(recQtyRaw)} received`
                                : 'Confirm physical arrival & update stock'}
                            </button>
                          </div>
                        </div>
                      )}

                      {r.status === 'partially_received' && (
                        <small style={{ color: 'var(--sam-warn)', display: 'flex', alignItems: 'center', gap: 6 }}>
                          <AlertCircle size={14} /> Short delivery claim recorded. Resolve replacements in{' '}
                          <Link href={isSupplier && !isRetailer ? '/supplier' : '/merchant?tab=2'} className="conn-link">
                            {isSupplier && !isRetailer ? 'Supplier claims' : 'Merchant claims'} <ArrowRight size={13} />
                          </Link>
                        </small>
                      )}
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        )}

        {/* SECTION 3: Adjacent Service Enquiries */}
        <section className="sam-card" id="services" tabIndex={-1}>
          <div className="sam-card-head">
            <div>
              <span className="sam-eyebrow">APPOINTMENT &amp; QUOTE SERVICES</span>
              <h2>Service enquiries ({serviceEnquiries.length})</h2>
            </div>
            <span className="sam-badge info">Zero stock entries</span>
          </div>

          {serviceEnquiries.length === 0 ? (
            <div className="sam-empty">
              <Wrench size={24} />
              <p>No service enquiries yet. Browse services in Explore.</p>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 14 }}>
              {serviceEnquiries.map((s) => {
                const isProvider = allOrgIds.has(s.provider_org_id)
                const isBuyer = s.buyer_user_id === userId
                const qRsRaw = svcQuoteRs[s.id] ?? ''
                const qSlotRaw = svcQuoteSlot[s.id] ?? ''
                const qExpRaw = svcQuoteExpiry[s.id] ?? ''

                return (
                  <article
                    key={s.id}
                    data-service-id={s.id}
                    className={focusId === s.id ? 'p6-highlight-record' : undefined}
                    style={{
                      border: '1px solid var(--sam-line)',
                      borderRadius: 'var(--sam-radius-md)',
                      padding: 16,
                      display: 'grid',
                      gap: 10,
                      background: 'var(--sam-surface-muted)',
                    }}
                  >
                    <div className="sam-card-head">
                      <div>
                        <b style={{ color: 'var(--sam-forest)' }}>
                          Service #{s.enquiry_number} · {s.service_title}
                        </b>
                        <small>
                          {s.provider_name} · {s.requested_date} · {s.service_area}
                        </small>
                        {s.scope_note && <small>Scope: {s.scope_note}</small>}
                      </div>
                      <span className={`sam-badge ${s.status === 'accepted' ? 'ok' : s.status === 'quoted' ? 'warn' : ''}`}>
                        {friendlyStatusLabel(s.status, lang)}
                      </span>
                    </div>

                    {isProvider && s.status === 'open' && (
                      <div className="sam-form-grid" style={{ alignItems: 'end' }}>
                        <label className="sam-field">
                          Quoted price (₹)
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="Enter quoted price"
                            value={qRsRaw}
                            onChange={(e) => setSvcQuoteRs((m) => ({ ...m, [s.id]: e.target.value }))}
                          />
                        </label>
                        <label className="sam-field">
                          Proposed slot
                          <input
                            placeholder="e.g. Saturday 11 am – 1 pm"
                            value={qSlotRaw}
                            onChange={(e) => setSvcQuoteSlot((m) => ({ ...m, [s.id]: e.target.value }))}
                          />
                        </label>
                        <label className="sam-field">
                          Quote expiry
                          <input
                            type="datetime-local"
                            value={qExpRaw}
                            onChange={(e) => setSvcQuoteExpiry((m) => ({ ...m, [s.id]: e.target.value }))}
                          />
                        </label>
                        <div>
                          <button
                            type="button"
                            className="sam-btn-primary"
                            disabled={busyKey === `svq-${s.id}`}
                            onClick={() => {
                              const paise = parseRupeesStrict(qRsRaw, true)
                              const expIso = toIsoExpiry(qExpRaw || defaultExpiryInput(48))
                              if (paise === null || !qSlotRaw.trim() || !expIso) {
                                setNotice({
                                  kind: 'err',
                                  text: 'Enter explicit quoted price, slot window and valid expiry.',
                                })
                                return
                              }
                              void callApi(
                                `svq-${s.id}`,
                                '/api/services/enquiries',
                                'PATCH',
                                {
                                  action: 'quote',
                                  enquiryId: s.id,
                                  quotedPricePaise: paise,
                                  proposedSlotLabel: qSlotRaw.trim(),
                                  expiresAt: expIso,
                                  providerNote: 'Quote confirmed — zero stock touched.',
                                  expectedVersion: s.version,
                                },
                                'Service quote sent to buyer.',
                              )
                            }}
                          >
                            Send service quote
                          </button>
                        </div>
                      </div>
                    )}

                    {s.status === 'quoted' && (
                      <div className="sam-context-strip">
                        <span>
                          Quote: <strong>{formatINR(s.quoted_price_paise)}</strong> · {s.proposed_slot_label}
                          {s.quote_expires_at && (
                            <> · Expires {formatIstDateTime(s.quote_expires_at)}</>
                          )}
                        </span>
                        {isBuyer && (
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button
                              type="button"
                              className="sam-btn-primary"
                              onClick={() =>
                                void callApi(
                                  `sva-${s.id}`,
                                  '/api/services/enquiries',
                                  'PATCH',
                                  {
                                    action: 'respond',
                                    enquiryId: s.id,
                                    accept: true,
                                    expectedVersion: s.version,
                                  },
                                  'Service quote accepted.',
                                )
                              }
                            >
                              Accept service quote
                            </button>
                            <button
                              type="button"
                              className="sam-btn-secondary"
                              onClick={() =>
                                void callApi(
                                  `svd-${s.id}`,
                                  '/api/services/enquiries',
                                  'PATCH',
                                  {
                                    action: 'respond',
                                    enquiryId: s.id,
                                    accept: false,
                                    expectedVersion: s.version,
                                  },
                                  'Service quote declined.',
                                )
                              }
                            >
                              Decline
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )}
        </section>
      </main>
    </>
  )
}
