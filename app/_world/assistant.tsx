'use client'

import { useRef, useState, useEffect } from 'react'
import { ArrowUp, Check, ChevronRight, Globe2 } from 'lucide-react'
import { actor, rupees, version } from '../../lib/world/model'
import { emptyPlan, interpret } from '../../lib/world/intent'
import {
  available,
  listing,
  quoteBalance,
  localCandidates,
  options,
  request,
  stockChange,
  summary,
  transition,
  type Candidates,
  type Ticket,
  type Action,
} from '../../lib/world/market'
import { type Session } from '../../lib/world/session'
import { day } from '../../lib/world/simulation'

const examples = [
  '30 A5 notebooks and 2 bindings in Kothrud',
  'Vegetarian dinner for 15 under ₹2,000. I already have rice and oil',
  'Open a café with 12 seats in Baner',
  'मला ५ किलो तांदूळ आणि २ किलो कांदा',
]
type Props = { session: Session; update: (s: Session) => void; open: (id: string) => void; tick: number }
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Please try again.')
export function Assistant({ session, update, open, tick }: Props) {
  const { book, plan, turns, selected } = session
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [source, setSource] = useState('')
  const [error, setError] = useState('')
  const [matches, setMatches] = useState<Candidates[] | null>(null)
  const controller = useRef<AbortController | null>(null)
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [turns])
  const delta = stockChange(book)
  const lists = plan.lines.map((need, i) =>
    options(need, plan.area, tick, delta, matches?.[i] ?? localCandidates(need)),
  )
  const choices = lists.map((list, i) => list.find((o) => o.id === selected[i]) ?? list[0])
  const totals = summary(plan, choices)
  const unavailable = choices.some((l) => l.short && !l.source)
  const needsQuote = choices.some((l) => l.service || l.short)
  function append(message: string, reply: string) {
    return [...turns, { message, reply }].slice(-12)
  }
  async function send() {
    const message = text.trim()
    if (!message || busy) return
    setText('')
    setError('')
    const result = interpret(message, plan)
    if (!result.plan) {
      update({ ...session, turns: append(message, result.reply) })
      return
    }
    const next = result.plan
    if (!next.lines.length) {
      setMatches(null)
      update({
        ...session,
        plan: next,
        selected: [],
        turns: append(message, 'Your draft is empty. Existing reservations are unchanged.'),
      })
      return
    }
    const ctrl = new AbortController()
    controller.current = ctrl
    setBusy(true)
    const timer = setTimeout(() => ctrl.abort('timeout'), 4500)
    let rows: Candidates[]
    try {
      const response = await fetch('/api/world/plan', {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version, lines: next.lines }),
        signal: ctrl.signal,
      })
      if (!response.ok) throw Error()
      const data = await response.json()
      if (data.version !== version || data.candidates?.length !== next.lines.length) throw Error()
      rows = data.candidates
      setSource('World database')
    } catch {
      if (ctrl.signal.aborted && ctrl.signal.reason !== 'timeout') return
      rows = next.lines.map(localCandidates)
      setSource('Local catalogue')
    } finally {
      clearTimeout(timer)
      controller.current = null
      setBusy(false)
    }
    setMatches(rows)
    const picks = next.lines.map((line, i) => {
      const list = options(line, next.area, tick, delta, rows[i])
      const previous = plan.lines.findIndex((old) => old.item === line.item && old.qty === line.qty)
      return (
        (next.area === plan.area &&
          !/cheaper|cheapest/i.test(message) &&
          list.find((l) => l.id === selected[previous])) ||
        list[0]
      )
    })
    const total = summary(next, picks)
    const reply = [
      next.note,
      total.text + '.',
      total.over
        ? 'Try a smaller quantity or a different budget.'
        : next.area && picks.some((o) => !o.local)
          ? 'Some options are outside ' + next.area + '.'
          : 'Review each selection before confirming.',
    ]
      .filter(Boolean)
      .join(' ')
    update({ ...session, turns: append(message, reply), plan: next, selected: picks.map((o) => o.id) })
  }
  function clear() {
    setText('')
    setMatches(null)
    setError('')
    setSource('')
    update({ ...session, turns: [], plan: emptyPlan(), selected: [] })
  }
  function apply(ticket: Ticket, action: Action, amount?: number) {
    try {
      setError('')
      update({ ...session, book: transition(book, tick, ticket.id, action, amount) })
    } catch (e) {
      setError(errorText(e))
    }
  }
  function submit() {
    try {
      const changed = request(
        book,
        tick,
        plan,
        choices.map((o) => o.id),
      )
      setError('')
      setMatches(null)
      update({
        ...session,
        book: changed,
        plan: emptyPlan(),
        selected: [],
        turns: append(
          'Confirm in World',
          changed
            .slice(book.length)
            .map(
              (t) =>
                '#' + t.id + ' ' + (t.status === 'reserved' ? 'reserved for pickup' : 'awaiting a response'),
            )
            .join(' · ') + '.',
        ),
      })
    } catch (e) {
      setError(errorText(e))
    }
  }
  return (
    <div className="sw-sam">
      <section className="sw-card sw-conversation">
        <div className="sw-row">
          <span className="sw-kicker">
            <Globe2 size={15} /> World · {tick ? day[tick - 1][0] : 'Opening stock'}
          </span>
          <button className="sw-text" disabled={busy} onClick={clear}>
            New chat
          </button>
        </div>
        <h2>Ask Sam</h2>
        <p className="sw-note">
          Try a purchase in fictional Pune. Sam uses local rules and World listings. No money changes hands.
        </p>
        <div ref={log} className="sw-dialogue" role="log" aria-label="World conversation">
          {turns.map((t, i) => (
            <div key={i}>
              <p className="sw-question" dir="auto">
                {t.message}
              </p>
              <p>{t.reply}</p>
            </div>
          ))}
        </div>
        <form
          className="sw-prompt"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <input
            aria-label="Ask Sam in World"
            value={text}
            placeholder={plan.lines.length ? 'Add an item or budget' : 'What do you need?'}
            maxLength={360}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            className="sw-primary"
            type="submit"
            aria-label="Send to Sam"
            disabled={busy || !text.trim()}
          >
            <ArrowUp size={19} />
          </button>
        </form>
        {busy && <p role="status">Checking World listings…</p>}
        <label className="sw-memory">
          <input
            type="checkbox"
            checked={session.remember}
            disabled={busy}
            onChange={(e) => update({ ...session, remember: e.target.checked })}
          />{' '}
          Keep this chat on reload in this tab
        </label>
        {!plan.lines.length && (
          <div className="sw-examples">
            {examples.map((q) => (
              <button key={q} onClick={() => setText(q)}>
                {q}
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        )}
        {!!plan.lines.length && (
          <p className="sw-note">Try “add 2 kg rice”, “remove rice”, “in Kothrud” or “under ₹1,500”.</p>
        )}
      </section>
      <div className="sw-review">
        {error && <p role="alert">{error}</p>}
        {plan.lines.length > 0 && (
          <section className="sw-card">
            <span className="sw-kicker">
              {source || 'World catalogue'}
              {plan.area ? ' · ' + plan.area + ' first' : ''}
            </span>
            <h2>Review your plan</h2>
            {choices.map((l, i) => (
              <div className="sw-choice" key={l.id}>
                <div className="sw-row">
                  <strong>
                    {plan.lines[i].qty} {l.unit === 'kg' ? 'kg' : '×'}{' '}
                    {l.service ? plan.lines[i].item : l.name}
                  </strong>
                  <b>{l.service ? 'Quote' : rupees(l.total)}</b>
                </div>
                <select
                  aria-label={'Compare ' + plan.lines[i].item}
                  disabled={busy}
                  value={l.id}
                  onChange={(e) => {
                    const ids = choices.map((c) => c.id)
                    ids[i] = e.target.value
                    update({ ...session, selected: ids })
                  }}
                >
                  {lists[i].map((o) => (
                    <option key={o.id} value={o.id}>
                      {actor(o.seller).name}
                      {actor(o.seller).name.endsWith(' · ' + o.region) ? '' : ' · ' + o.region}{' '}
                      {o.service
                        ? ''
                        : '· ' +
                          rupees(o.total) +
                          ' · ' +
                          o.packs +
                          ' × ' +
                          o.units +
                          ' ' +
                          o.unit +
                          (o.short ? ' · short ' + o.short : '')}
                    </option>
                  ))}
                </select>
                <small>
                  {l.service
                    ? l.name
                    : l.packs + ' × ' + l.description + ' · ' + l.stock + ' packs available'}
                </small>
                {l.short > 0 && (
                  <p className="sw-note">
                    Short by {l.short} packs.{' '}
                    {l.source
                      ? 'Source from ' + actor(l.source).name + '.'
                      : 'Choose a different shop or reduce the quantity.'}
                  </p>
                )}
                <button className="sw-text" disabled={busy} onClick={() => open(l.seller)}>
                  View business ↗
                </button>
              </div>
            ))}
            <p className="sw-total" aria-live="polite">
              {totals.text}
            </p>
            {plan.budget > 0 && <p className="sw-note">Budget {rupees(plan.budget)} · Quotes excluded</p>}
            <button className="sw-primary" disabled={busy || totals.over || unavailable} onClick={submit}>
              <Check size={16} />
              {needsQuote ? 'Confirm World request' : 'Reserve in World'}
            </button>
          </section>
        )}
        {!plan.lines.length && !book.length && (
          <section className="sw-action sw-intro">
            <span className="sw-kicker">Try it together</span>
            <h2>From a list to pickup</h2>
            <p>
              Ask for notebooks and binding. Compare shops, choose a pack and reserve your goods. Binding goes
              to a service provider for a separate quote.
            </p>
            <p>Change the time in Market day to see how a delivery affects availability.</p>
          </section>
        )}
        {!!book.length && (
          <section className="sw-card">
            <h2>World activity</h2>
            {[...book].reverse().map((t) => {
              const jobs = listing(t.lines[0].id).service
              const remaining = quoteBalance(book, t)
              const over = remaining !== null && t.quote !== undefined && t.quote > remaining
              const restock = t.lines.some(
                (l) => !jobs && l.packs > available(listing(l.id).index, tick, delta),
              )
              return (
                <article className="sw-choice" key={t.id}>
                  <b>
                    #{t.id} · {jobs && t.status === 'requested' ? 'Quote requested' : t.status}
                  </b>
                  {t.lines.map((line) => {
                    const l = listing(line.id)
                    return (
                      <p key={line.id}>
                        {actor(l.seller).name} · {line.packs} × {l.name}{' '}
                        {l.service ? '' : l.description + ' · ' + rupees(line.packs * line.price)}
                        {t.supplies[line.id]
                          ? ' · Received ' + t.supplies[line.id] + ' from ' + actor(l.source).name
                          : ''}
                      </p>
                    )
                  })}
                  <button
                    className="sw-text"
                    disabled={busy}
                    onClick={() => open(listing(t.lines[0].id).seller)}
                  >
                    View business ↗
                  </button>
                  <div className="sw-actions">
                    {jobs && t.status === 'requested' && (
                      <form
                        className="sw-quote"
                        onSubmit={(e) => {
                          e.preventDefault()
                          apply(
                            t,
                            'quote',
                            Math.round(Number(new FormData(e.currentTarget).get('amount')) * 100),
                          )
                        }}
                      >
                        <label>
                          As provider, quote a total in ₹
                          <input
                            name="amount"
                            inputMode="decimal"
                            type="number"
                            min="0.01"
                            max="100000000"
                            step="0.01"
                            required
                          />
                        </label>
                        <button className="sw-outline" disabled={busy}>
                          Offer quote
                        </button>
                      </form>
                    )}
                    {t.quote !== undefined && <strong>{rupees(t.quote)} total</strong>}
                    {t.status === 'quoted' && (
                      <>
                        {remaining !== null && (
                          <span>
                            {rupees(remaining)} left in plan{over ? ' · Over budget' : ''}
                          </span>
                        )}
                        <button
                          className="sw-primary"
                          disabled={busy || over}
                          onClick={() => apply(t, 'accept')}
                        >
                          Accept quote
                        </button>
                      </>
                    )}
                    {t.status === 'requested' && !jobs && (
                      <button
                        disabled={busy}
                        className="sw-primary"
                        onClick={() => apply(t, restock ? 'receive' : 'reserve')}
                      >
                        {restock ? 'Receive missing stock' : 'Reserve for pickup'}
                      </button>
                    )}
                    {t.status === 'reserved' && (
                      <button disabled={busy} className="sw-primary" onClick={() => apply(t, 'collect')}>
                        Complete pickup
                      </button>
                    )}
                    {['requested', 'reserved', 'quoted'].includes(t.status) && (
                      <button disabled={busy} className="sw-text" onClick={() => apply(t, 'cancel')}>
                        Cancel request
                      </button>
                    )}
                  </div>
                </article>
              )
            })}
          </section>
        )}
      </div>
    </div>
  )
}
