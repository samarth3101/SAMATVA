'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Bike,
  Check,
  Minus,
  Plus,
  RefreshCw,
  ShoppingBasket,
  X,
} from 'lucide-react'
import Produce from '../produce'
import { ConnectedShell } from './connected-shell'
import { examples, sample } from '../../lib/demo'
import { formatPaise } from '../../lib/config'
import { usePrivateRealtimeSync } from '../../lib/supabase/realtime'
import type {
  BuyerOrderDTO,
  CatalogVariantDTO,
  FulfilmentMode,
  PublicOfferDTO,
  QuoteDTO,
  WorkspaceDTO,
} from '../../lib/types'

type Props = {
  userId: string
  displayName: string
  emailVerified: boolean
  workspaces: WorkspaceDTO[]
  initialVariants: CatalogVariantDTO[]
  initialOffers: PublicOfferDTO[]
  initialOrders: BuyerOrderDTO[]
}

function makeKey(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`
}

export function BuyerDashboard({
  userId,
  displayName,
  emailVerified,
  workspaces,
  initialVariants,
  initialOffers,
  initialOrders,
}: Props) {
  const [variants, setVariants] = useState(initialVariants)
  const [offers, setOffers] = useState(initialOffers)
  const [orders, setOrders] = useState(initialOrders)
  const [basket, setBasket] = useState<Record<number, number>>({})
  const [mode, setMode] = useState<FulfilmentMode>('pool')
  const [quotes, setQuotes] = useState<QuoteDTO[]>([])
  const [selectedShop, setSelectedShop] = useState<string>('')
  const [selectedShopAlert, setSelectedShopAlert] = useState('')
  const [buyerNote, setBuyerNote] = useState('')
  const [suggestion, setSuggestion] = useState<{ language: string; question: string } | null>(null)
  const [quoting, setQuoting] = useState(false)
  const [quoteStale, setQuoteStale] = useState(false)
  const [quoteEpoch, setQuoteEpoch] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const pendingPlaceRef = useRef<{ sig: string; key: string } | null>(null)
  const quoteReqIdRef = useRef(0)
  const selectedShopRef = useRef('')

  useEffect(() => {
    selectedShopRef.current = selectedShop
  }, [selectedShop])

  const refreshState = useCallback(async () => {
    try {
      const res = await fetch('/api/buyer/state', { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json()
      setVariants(data.variants)
      setOffers(data.offers)
      setOrders(data.orders)
      // Always trigger a fresh quote check after any state refresh (including slot close/reopen!)
      setQuoteStale(true)
      setQuoteEpoch((e) => e + 1)
    } catch {
      // Offline state is surfaced by sync status pill
    }
  }, [])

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

  const fetchQuotes = useCallback(
    async (currentItems: { sku: number; qty: number }[], currentMode: FulfilmentMode) => {
      const reqId = ++quoteReqIdRef.current
      if (!currentItems.length) {
        setQuotes([])
        setQuoteStale(false)
        setQuoting(false)
        setSelectedShopAlert('')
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
        // Ignore superseded out-of-order responses
        if (reqId !== quoteReqIdRef.current) return
        if (!res.ok) throw new Error(data.error || 'Could not compute quotes.')

        const freshQuotes = (data.quotes ?? []) as QuoteDTO[]
        setQuotes(freshQuotes)
        setQuoteStale(false)

        // Do NOT silently fall back to a different seller if the buyer's chosen shop turned ineligible
        const chosenId = selectedShopRef.current
        if (chosenId) {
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

  // Re-quote whenever basket, mode, offer version, or any realtime/focus/reconnect refresh completes
  const offersVersion = offers.reduce((sum, o) => sum + o.version, 0)
  useEffect(() => {
    void fetchQuotes(items, mode)
  }, [items, mode, offersVersion, quoteEpoch, fetchQuotes])

  // Clear silent fallback: if user had chosen a shop and it became ineligible, selected stays null until re-chosen!
  const selected = useMemo(() => {
    if (selectedShop) {
      return quotes.find((q) => q.eligible && q.shop_org_id === selectedShop) ?? null
    }
    if (selectedShopAlert) return null
    return quotes.find((q) => q.eligible) ?? null
  }, [quotes, selectedShop, selectedShopAlert])

  function updateQty(sku: number, qty: number) {
    pendingPlaceRef.current = null
    setSelectedShopAlert('')
    setError('')
    setNotice('')
    setQuoteStale(true)
    setBasket((prev) => {
      const next = { ...prev }
      if (qty <= 0) delete next[sku]
      else next[sku] = Math.min(20, qty)
      return next
    })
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
      setBasket({})
      setBuyerNote('')
      setSelectedShop('')
      setSelectedShopAlert('')
      setSuggestion(null)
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
        workspaces={workspaces}
        displayName={displayName}
        syncStatus={syncStatus}
      />
      <main className="container">
        <div className="topline">
          <span>
            Signed in as {displayName} · Live Postgres catalogue ·{' '}
            {emailVerified ? 'Email verified' : 'Email unverified'}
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
                <div className="eyebrow">CONNECTED MARKET · KOTHRUD, PUNE</div>
                <h1>What’s cooking?</h1>
                <p>Compare live shop availability and server-verified prices.</p>
              </div>
              <div className="examples" style={{ marginTop: 18 }}>
                {examples.map((ex, i) => (
                  <button
                    key={ex.label}
                    type="button"
                    onClick={() => {
                      const d = sample(i)
                      setSuggestion({ language: d.language, question: d.question })
                      setBasket(Object.fromEntries(d.items.map((x) => [x.sku, x.qty])))
                      setSelectedShopAlert('')
                      setQuoteStale(true)
                      pendingPlaceRef.current = null
                    }}
                  >
                    {ex.label}
                    <ArrowUpRight size={13} />
                  </button>
                ))}
              </div>
              <small style={{ marginTop: 10 }}>
                Fixture meal suggestions · Live Sarvam voice is disabled in this Phase 3 runtime
              </small>
            </section>

            {suggestion && (
              <div className="notice flex" aria-live="polite">
                <span lang={suggestion.language}>
                  <strong>Fixture suggestion:</strong> {suggestion.question}
                </span>
                <button
                  type="button"
                  aria-label="Clear suggestion"
                  onClick={() => setSuggestion(null)}
                >
                  <X size={16} />
                </button>
              </div>
            )}

            <div className="title">
              <h2>Daily essentials</h2>
              <small>Availability updates live (no raw stock exposed)</small>
            </div>
            <div className="tiles">
              {variants.map((v) => {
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
                    <Produce i={v.sku} />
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
                          disabled={qty >= 20}
                          onClick={() => updateQty(v.sku, qty + 1)}
                        >
                          <Plus size={16} />
                        </button>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>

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
                          ? `Shared delivery ${o.delivery_window_label ?? ''}`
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
                <p>Choose a suggestion or add packs to get live server quotes.</p>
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
                          disabled={qty >= 20}
                          onClick={() => updateQty(sku, qty + 1)}
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>
                  )
                })}

                <div className="modes">
                  <button
                    type="button"
                    aria-pressed={mode === 'pool'}
                    onClick={() => {
                      setMode('pool')
                      setSelectedShopAlert('')
                      setQuoteStale(true)
                      pendingPlaceRef.current = null
                    }}
                  >
                    Shared delivery
                  </button>
                  <button
                    type="button"
                    aria-pressed={mode === 'pickup'}
                    onClick={() => {
                      setMode('pickup')
                      setSelectedShopAlert('')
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

                {quotes.map((q) => {
                  const missingNames = q.missing_skus
                    .map((s) => variants.find((v) => v.sku === s)?.name_en ?? `#${s}`)
                    .join(', ')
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
                                  ? `${q.window_label}${q.slot_date ? ` (${q.slot_date})` : ''} · ${formatPaise(q.fee_paise)} fee`
                                  : 'Pickup'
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

                {selected ? (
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
                      {mode === 'pool' ? 'delivery' : 'pickup'} {formatPaise(selected.fee_paise)}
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
                    <small>Server-verified price &amp; slot · No payment processed in Phase 3</small>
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

            <div className="pool">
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
            </div>
          </aside>
        </div>
      </main>
    </>
  )
}
