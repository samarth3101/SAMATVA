'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useReducer, useRef, useState, useTransition } from 'react'
import {
  bookingReducer,
  bookingRequest,
  type BookingRequest,
  type Board,
  type Command,
  type Health,
} from '../../lib/booking'
import { createClient } from '../../lib/supabase/client'

const fmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  dateStyle: 'medium',
  timeStyle: 'short',
})
const date = (value: string) => fmt.format(new Date(value))
const money = (paise: number) => '₹' + (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })
const localTime = (value: FormDataEntryValue | null) => new Date(String(value) + ':00+05:30').toISOString()
export function BookingDesk({
  org,
  owner,
  guest,
  board,
  health,
  paged,
  older,
}: {
  org: string | null
  owner: string
  guest: boolean
  board: Board
  health?: Health
  paged: boolean
  older: boolean
}) {
  const router = useRouter()
  const [pending, refresh] = useTransition()
  const [state, dispatch] = useReducer(bookingReducer, { phase: 'ready' })
  const [selected, choose] = useState<string[]>([])
  const [units, setUnits] = useState(1)
  const [history, setHistory] = useState<{ id: string; rows: string[] }>()
  const lock = useRef(false)
  const active = useRef(true)
  const storageKey = 'booking:1:' + owner + ':' + (org ?? 'personal')
  useEffect(() => {
    active.current = true
    try {
      const prior = bookingRequest.safeParse(JSON.parse(sessionStorage.getItem(storageKey) ?? 'null'))
      if (prior.success) {
        dispatch({ type: 'send', request: prior.data })
        dispatch({ type: 'uncertain', op: prior.data.op })
      }
    } catch {
      /* Optional session storage. */
    }
    return () => {
      active.current = false
    }
  }, [storageKey])
  const chosen = board.windows.filter((s) => selected.includes(s.id))
  const total = chosen.reduce((v, w) => v + w.price * units, 0)
  const first = chosen[0]
  const bookings = board.bookings.slice(0, 24)
  const previous = bookings.at(-1)
  const last = board.windows.at(-1)
  const url = org ? '/bookings?org=' + org : '/bookings'
  const sameStay = chosen.every(
    (w, i) =>
      !i ||
      (w.kind === 'stay' &&
        first.kind === 'stay' &&
        w.org === first.org &&
        w.resource === first.resource &&
        chosen[i - 1].ends === w.starts),
  )
  async function send(body: Command, op: string = crypto.randomUUID()) {
    if (lock.current || pending || guest) return
    lock.current = true
    const request: BookingRequest = { op, body }
    dispatch({ type: 'send', request })
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(request))
    } catch {}
    try {
      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(15000),
      })
      const payload = await res.json()
      if (res.status >= 500) throw Error()
      if (!active.current) return
      try {
        sessionStorage.removeItem(storageKey)
      } catch {}
      const message =
        payload.error ??
        (body.action === 'retry' ? 'Recovery checked.' : 'Booking status · ' + payload.result.status)
      dispatch({ type: 'result', op, message })
      choose([])
      setHistory(undefined)
      refresh(() => router.refresh())
    } catch {
      if (active.current) dispatch({ type: 'uncertain', op })
    } finally {
      lock.current = false
    }
  }
  async function inspect(id: string) {
    const { data, error } = await createClient().rpc('booking_history', { p_id: id })
    if (active.current)
      setHistory({
        id,
        rows: error
          ? ['History unavailable.']
          : (data as { state: string; occurred: string }[]).map((x) => x.state + ' · ' + date(x.occurred)),
      })
  }
  return (
    <>
      <p>
        All times are in India Standard Time. Holds last up to five minutes. Confirming a booking records a
        commitment. No payment is collected here.
      </p>
      {guest && <p>Guests can browse. Sign in with a regular account to reserve.</p>}
      <p role="status" aria-live="polite">
        {state.phase === 'sending' ? 'Saving…' : state.message}
      </p>
      {state.phase === 'uncertain' && state.request && (
        <button className="sam-btn-secondary" onClick={() => send(state.request!.body, state.request!.op)}>
          Check request
        </button>
      )}
      <fieldset disabled={pending || state.phase !== 'ready' || guest}>
        {org && health && (
          <>
            <section>
              <h2>{health.plan === 'team' ? 'Team' : 'Starter · Free'}</h2>
              <p>
                Core bookings and records are free. Team adds metered tools when enabled. No subscription
                charges are active.
              </p>
              <p>
                Monthly AI usage and reservations {money(health.usage / 10000)} · Workspace allowance{' '}
                {money(health.limit / 10000)} · {health.unconfirmed} awaiting reconciliation
              </p>
              <p>
                {health.stuck} orders over 24 hours old · {health.receipts} outstanding receipts ·{' '}
                {health.claims} open claims
              </p>
              <p>
                {health.pending} updates queued {health.oldest ? 'since ' + date(health.oldest) : ''}
              </p>
              <Link className="conn-link" href="/activity">
                Review tasks →
              </Link>
              {health.failed.map((event) => (
                <article key={event.id}>
                  Undelivered {event.state} · {date(event.created)}
                  <button
                    className="sam-btn-secondary"
                    onClick={() => send({ action: 'retry', org, event: event.id })}
                  >
                    Requeue update
                  </button>
                </article>
              ))}
            </section>
            <details>
              <summary>Offer availability</summary>
              <form
                className="sam-form-grid"
                onSubmit={(e) => {
                  e.preventDefault()
                  const f = new FormData(e.currentTarget)
                  void send({
                    action: 'publish',
                    org,
                    kind: f.get('kind') as 'stay' | 'service' | 'transport' | 'meal',
                    resource: String(f.get('resource')),
                    starts: localTime(f.get('starts')),
                    ends: localTime(f.get('ends')),
                    cutoff: localTime(f.get('cutoff') || f.get('starts')),
                    units: Number(f.get('units')),
                    price: Math.round(Number(f.get('price')) * 100),
                  })
                }}
              >
                <label className="sam-field">
                  Type
                  <select name="kind">
                    <option value="stay">Room night</option>
                    <option value="meal">Meal service</option>
                    <option value="transport">Transport</option>
                    <option value="service">Appointment</option>
                  </select>
                </label>
                <label className="sam-field">
                  Resource
                  <input
                    name="resource"
                    required
                    minLength={2}
                    maxLength={72}
                    placeholder="Garden double room"
                  />
                </label>
                <label className="sam-field">
                  Start
                  <input type="datetime-local" name="starts" required />
                </label>
                <label className="sam-field">
                  End
                  <input type="datetime-local" name="ends" required />
                </label>
                <label className="sam-field">
                  Cancellation deadline (defaults to start)
                  <input type="datetime-local" name="cutoff" />
                </label>
                <label className="sam-field">
                  Capacity
                  <input name="units" type="number" required min={1} max={10000} defaultValue={1} />
                </label>
                <label className="sam-field">
                  Price per unit (₹)
                  <input name="price" type="number" step="0.01" required min={0} max={1000000} />
                </label>
                <button className="sam-btn-primary">Publish availability</button>
              </form>
            </details>
          </>
        )}
        <section>
          <h2>{org ? 'Customer bookings' : 'My bookings'}</h2>
          {!board.bookings.length && <p>No bookings yet.</p>}
          {bookings.map((b) => (
            <article key={b.id}>
              <strong>
                {b.resource} · {b.units} {b.units === 1 ? 'unit' : 'units'} · {money(b.total)} ·{' '}
                {b.status.replace('_', ' ')}
              </strong>
              <p>
                {b.provider} · {date(b.starts)} – {date(b.ends)}
              </p>
              <small>
                Reference {b.id.slice(0, 8)} ·{' '}
                {b.status === 'held'
                  ? 'Hold ends ' + date(b.expires)
                  : 'Cancellation deadline ' + date(b.cutoff)}
              </small>
              <footer>
                {!org && b.status === 'held' && (
                  <button
                    className="sam-btn-primary"
                    onClick={() => send({ action: 'confirm', id: b.id, version: b.version })}
                  >
                    Confirm {money(b.total)}
                  </button>
                )}
                {['held', 'confirmed'].includes(b.status) && (
                  <button
                    className="sam-btn-secondary"
                    onClick={() => {
                      if (b.status === 'held' || window.confirm('Cancel this confirmed booking?'))
                        void send({ action: 'cancel', id: b.id, version: b.version })
                    }}
                  >
                    {b.status === 'held' ? 'Release hold' : 'Cancel booking'}
                  </button>
                )}
                {org && b.status === 'confirmed' && (
                  <>
                    <button
                      className="sam-btn-secondary"
                      onClick={() => send({ action: 'complete', id: b.id, version: b.version })}
                    >
                      Mark complete
                    </button>
                    <button
                      className="sam-btn-secondary"
                      onClick={() => send({ action: 'no_show', id: b.id, version: b.version })}
                    >
                      Record no-show
                    </button>
                  </>
                )}
                <button className="sam-btn-secondary" onClick={() => inspect(b.id)}>
                  History
                </button>
              </footer>
              {history?.id === b.id && <small>{history.rows.join(' · ') || 'Updates pending.'}</small>}
            </article>
          ))}
          <footer>
            {older && <Link href={url}>Latest bookings</Link>}
            {previous && board.bookings.length > 24 && (
              <Link
                prefetch={false}
                href={
                  url +
                  (org ? '&' : '?') +
                  'updated=' +
                  encodeURIComponent(previous.updated) +
                  '&booking=' +
                  previous.id +
                  '&open=' +
                  previous.live
                }
              >
                More bookings →
              </Link>
            )}
          </footer>
        </section>
        <section>
          <h2>{org ? 'Published availability' : 'Find a time'}</h2>
          {!board.windows.length && <p>No upcoming times available.</p>}
          {board.windows.map((w) => (
            <article key={w.id}>
              <label>
                {!org && (
                  <input
                    type="checkbox"
                    checked={selected.includes(w.id)}
                    disabled={!w.available}
                    onChange={(e) =>
                      choose(e.target.checked ? [...selected, w.id] : selected.filter((id) => id !== w.id))
                    }
                  />
                )}{' '}
                <strong>
                  {w.resource} · {money(w.price)}
                </strong>
              </label>
              <p>
                {w.provider} · {w.kind} · {w.available} available
              </p>
              <small>
                {date(w.starts)} – {date(w.ends)} · Cancel before {date(w.cutoff)}
              </small>
              {org && (
                <footer>
                  <button className="sam-btn-secondary" onClick={() => send({ action: 'close', id: w.id })}>
                    Close availability
                  </button>
                </footer>
              )}
            </article>
          ))}
          {first && (
            <footer>
              <label>
                Units{' '}
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={units || ''}
                  onChange={(e) => setUnits(Number(e.target.value))}
                />
              </label>
              {sameStay ? (
                <button
                  className="sam-btn-primary"
                  disabled={
                    units <= 0 ||
                    units > 100 ||
                    !Number.isInteger(units) ||
                    chosen.some((w) => w.available < units)
                  }
                  onClick={() => send({ action: 'hold', slots: chosen.map((w) => w.id), units, total })}
                >
                  Hold for {money(total)}
                </button>
              ) : (
                <p>Select one time or consecutive nights for the same room.</p>
              )}
            </footer>
          )}
          <footer>
            {paged && <Link href={url}>First page</Link>}
            {last && board.windows.length === 40 && (
              <Link
                href={
                  url + (org ? '&' : '?') + 'after=' + encodeURIComponent(last.starts) + '&cursor=' + last.id
                }
              >
                Next page →
              </Link>
            )}
            <button className="sam-btn-secondary" onClick={() => refresh(() => router.refresh())}>
              Refresh
            </button>
          </footer>
        </section>
      </fieldset>
    </>
  )
}
