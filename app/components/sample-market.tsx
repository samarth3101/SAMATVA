'use client'
import Link from 'next/link'
import { useEffect, useState, useRef } from 'react'
import type { SampleLedger, SamplePreview } from '../../lib/sample-market'
import type { ActivityBucket, QuoteDTO } from '../../lib/types'
import { formatIstDateTime } from '../../lib/timezone'

type Order = SampleLedger['orders'][number]
const active = (o: Order) => ['reserved', 'paid', 'dispatched'].includes(o.state)
const bucketFor = (o: Order) =>
  active(o) ? (o.state === 'dispatched' ? 'waiting' : 'needs_you') : 'completed'
function useSample(load = false) {
  const [ledger, setLedger] = useState<SampleLedger>()
  const [offer, setOffer] = useState<SamplePreview>()
  const [busy, setBusy] = useState(load)
  const [error, setError] = useState('')
  async function run(action: string, args: Record<string, unknown> = {}, signal?: AbortSignal) {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...args }),
        signal,
      })
      const data = await res.json()
      if (signal?.aborted) return
      if (!res.ok) {
        setError(data.error || 'Review your sample activity again.')
        setOffer(undefined)
        return
      }
      if (action === 'preview') setOffer(data.offer)
      else {
        setLedger(data)
        setOffer(undefined)
      }
    } catch {
      if (!signal?.aborted) setError('Could not check activity. Refresh before retrying.')
    } finally {
      if (!signal?.aborted) setBusy(false)
    }
  }
  useEffect(() => {
    if (!load) return
    const ctrl = new AbortController()
    void run('list', {}, ctrl.signal)
    return () => ctrl.abort()
  }, [load])
  useEffect(() => {
    const end = ledger?.orders.find(active)?.until
    const deadlines = [end, ledger?.until].filter(Boolean).map((s) => Date.parse(s!))
    if (!deadlines.length) return
    const timer = setTimeout(
      () => void run('list'),
      Math.min(2147483000, Math.max(1000, Math.min(...deadlines) - Date.now() + 500)),
    )
    return () => clearTimeout(timer)
  }, [ledger])
  const notice = error ? (
    <p role="alert">
      {error}{' '}
      <button type="button" className="sam-quiet" onClick={() => run('list')}>
        Refresh
      </button>
    </p>
  ) : null
  return { run, busy, ledger, offer, notice }
}
type Controls = ReturnType<typeof useSample>
function Receipt({ bill }: { bill: Pick<Order, 'lines' | 'amount' | 'fee'> }) {
  return (
    <div>
      {bill.lines.map((l, i) => (
        <div key={i}>{l}</div>
      ))}
      {bill.fee > 0 && <div>Delivery · ₹{bill.fee / 100}</div>}
      <strong>Total {bill.amount}</strong>
    </div>
  )
}
function OrderRow({ order: o, controls: { run, busy } }: { order: Order; controls: Controls }) {
  const act = (name: string, text: string) => (
    <button
      type="button"
      disabled={busy}
      className="sam-pill-outline"
      onClick={() => run(name, { id: o.id })}
    >
      {text}
    </button>
  )
  return (
    <article className="sample-order">
      <strong>
        Sample #{o.id.slice(0, 6)} · {o.state} · {o.amount}
      </strong>
      <details>
        <summary>
          {o.method === 'pickup' ? 'Pickup' : 'Delivery'} · {formatIstDateTime(o.created)}
        </summary>
        <Receipt bill={o} />
      </details>
      {active(o) && (
        <small>Hold ends {formatIstDateTime(o.until)}. Unshipped payments then refund automatically.</small>
      )}
      {o.state === 'dispatched' && (
        <small>On the way · automatically delivered at the end of the hold.</small>
      )}
      <div className="sample-actions">
        {o.state === 'reserved' && act('pay', 'Simulate payment')}
        {o.state === 'paid' && o.method === 'delivery' && act('dispatch', 'Simulate dispatch')}
        {o.state === 'paid' && o.method === 'pickup' && act('complete', 'Confirm pickup')}
        {o.state === 'dispatched' && act('complete', 'Confirm delivery')}
        {['reserved', 'paid'].includes(o.state) &&
          act('cancel', o.state === 'paid' ? 'Cancel & refund' : 'Cancel order')}
      </div>
    </article>
  )
}
export function SampleCheckout({ id }: { id: string }) {
  const controls = useSample()
  const { run, busy, offer, ledger, notice } = controls
  const order = ledger?.orders.find((o) => o.id === id)
  const preview = (method = 'pickup', prefer = 'local') => run('preview', { id, method, prefer })
  return (
    <div className="sample-order" aria-live="polite">
      {order ? (
        <OrderRow order={order} controls={controls} />
      ) : offer ? (
        <>
          <strong>Simulated checkout · no real charge</strong>
          <div className="sample-actions">
            <button
              type="button"
              className="sam-quiet"
              disabled={busy}
              onClick={() => preview(offer.method === 'pickup' ? 'delivery' : 'pickup', offer.prefer)}
            >
              {offer.method === 'pickup' ? 'Switch to delivery (+₹39)' : 'Switch to free pickup'}
            </button>
            <button
              type="button"
              className="sam-quiet"
              disabled={busy}
              onClick={() => preview(offer.method, offer.prefer === 'local' ? 'lowest' : 'local')}
            >
              {offer.prefer === 'local' ? 'Compare lowest prices' : 'Prefer nearby shops'}
            </button>
          </div>
          <Receipt bill={offer} />
          {offer.over ? (
            <span>Over budget. Change the list or budget in chat.</span>
          ) : (
            <div>
              <button
                type="button"
                className="sam-pill-dark"
                disabled={busy}
                onClick={() =>
                  run('reserve', {
                    id,
                    method: offer.method,
                    prefer: offer.prefer,
                    items: offer.items,
                    total: offer.total,
                  })
                }
              >
                Reserve for {offer.method} · 15 min
              </button>
            </div>
          )}
        </>
      ) : (
        <div>
          <button type="button" className="sam-pill-outline" disabled={busy} onClick={() => preview()}>
            Review sample checkout
          </button>
        </div>
      )}
      {notice}
      {(order || notice) && (
        <Link className="sam-section-link" href="/activity">
          Track in Activity
        </Link>
      )}
    </div>
  )
}
export function SamplePlan() {
  const { run, ledger, notice, busy } = useSample(true)
  return (
    <section className="sam-card" aria-label="Sample plan">
      <h2>Sample plan · {ledger?.report ? 'Business' : 'Personal'}</h2>
      <p>
        Personal shopping and basic selling on Starter are free. Try Business reporting with a simulated ₹299
        payment for 30 days. No real charge or automatic renewal.
      </p>
      {ledger?.report && (
        <>
          <strong>
            {ledger.report.count} completed · {ledger.report.spent} spent · {ledger.report.fees} delivery ·{' '}
            {ledger.report.refunded} refunded
          </strong>
          <small>
            Reports available until {formatIstDateTime(ledger.until!)}. Cancelling ends access immediately.
            Orders stay in Activity.
          </small>
        </>
      )}
      {ledger && (
        <div>
          <button
            type="button"
            className="sam-pill-outline"
            disabled={busy}
            onClick={() => run(ledger.report ? 'unsubscribe' : 'subscribe', { revision: ledger.revision })}
          >
            {ledger.report ? 'Cancel sample plan' : 'Simulate Business subscription'}
          </button>
        </div>
      )}
      {notice}
    </section>
  )
}
export function useSampleOrders(enabled: boolean, bucket: ActivityBucket) {
  const controls = useSample(enabled)
  const orders = enabled ? (controls.ledger?.orders ?? []) : []
  const count = (b: ActivityBucket) => orders.filter((o) => bucketFor(o) === b).length
  const list = orders.filter((o) => bucketFor(o) === bucket)
  const view =
    enabled && (controls.notice || orders.length) ? (
      <section className="sam-card">
        <div className="sample-actions">
          <strong>Sample orders</strong>
          <button
            type="button"
            className="sam-quiet"
            disabled={controls.busy}
            onClick={() => controls.run('list')}
          >
            Refresh
          </button>
        </div>
        {controls.notice}
        {list.map((o) => (
          <OrderRow key={o.id} order={o} controls={controls} />
        ))}
      </section>
    ) : null
  return { count, view: list.length || controls.notice ? view : null }
}

export function SampleBasket({
  items,
  mode,
  quote,
  disabled,
}: {
  items: { sku: number; qty: number }[]
  mode: 'pool' | 'pickup'
  quote: QuoteDTO
  disabled: boolean
}) {
  const controls = useSample()
  const id = useRef('')
  const order = controls.ledger?.orders.find((o) => o.id === id.current)
  const submit = () => {
    id.current ||= crypto.randomUUID()
    void controls.run('basket', {
      id: id.current,
      shop: quote.shop_org_id,
      items,
      mode,
      expected: {
        total: quote.total_paise,
        lines: quote.lines,
        slot: quote.slot_id,
        window: quote.window_label,
      },
    })
  }
  return (
    <div className="sample-order" aria-live="polite">
      {order ? (
        <OrderRow controls={controls} order={order} />
      ) : (
        <>
          <small>Sample checkout · No real charge or shop request. Your hold lasts 15 minutes.</small>
          <button className="primary" type="button" disabled={disabled || controls.busy} onClick={submit}>
            Reserve sample basket · ₹{quote.total_paise / 100}
          </button>
        </>
      )}
      {controls.notice}
      <Link href="/activity" className="sam-section-link">
        Track in Activity
      </Link>
    </div>
  )
}
