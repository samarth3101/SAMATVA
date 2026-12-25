'use client'
import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import {
  MapPin,
  ShoppingBasket,
  Store,
  ArrowRight,
  Mic,
  Minus,
  Plus,
  Volume2,
  Bike,
  ArrowUpRight,
  RotateCcw,
  Check,
  CircleStop,
  PackageCheck,
  Send,
  X,
  ClipboardList,
} from 'lucide-react'
import {
  products,
  shops,
  initial,
  advance,
  place,
  quotes,
  receive,
  lines,
  type Market as State,
  type Basket,
  type Draft,
  type Mode,
} from '../lib/market'
import { check } from '../lib/receiving'
import { examples, sample, readback } from '../lib/demo'
import Produce from './produce'
import Desk from './desk'
const storage = 'samatva-demo-01'
const format = (n: number) => '₹' + n.toLocaleString('en-IN')
async function api(data: FormData | object) {
  const response = await fetch('/api/voice', {
    method: 'POST',
    body: data instanceof FormData ? data : JSON.stringify(data),
    headers: data instanceof FormData ? {} : { 'Content-Type': 'application/json' },
  })
  const json = await response.json()
  if (!response.ok) throw Error(json.error)
  return json
}
function Voice({
  enabled,
  apply,
  basket,
  clear,
}: {
  enabled: boolean
  apply: (d: Draft) => void
  basket: Basket
  clear: () => void
}) {
  const [input, setInput] = useState(''),
    [draft, setDraft] = useState<Draft | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [recording, record] = useState(false),
    rec = useRef<MediaRecorder | null>(null)
  useEffect(
    () => () => {
      const r = rec.current
      if (r) {
        r.onstop = null
        r.stream.getTracks().forEach((t) => t.stop())
      }
    },
    [],
  )
  function show(d: Draft) {
    setDraft(d)
    setError('')
    if (d.items.length) apply(d)
  }
  async function task(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Please try again.')
    } finally {
      setBusy(false)
    }
  }
  async function submit(text: string) {
    const prev = draft ? { ...draft, items: lines(basket) } : null
    show(await api({ text, previous: prev }))
    setInput('')
  }
  function mic() {
    if (recording) {
      rec.current?.stop()
      return
    }
    if (!enabled) {
      setError(
        'Sample mode · Voice needs a server key. Choose a dish below or add groceries directly.',
      )
      return
    }
    void task(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      try {
        const recorder = new MediaRecorder(stream)
        rec.current = recorder
        const chunks: Blob[] = []
        recorder.ondataavailable = (e) => chunks.push(e.data)
        recorder.onstop = () => {
          stream.getTracks().forEach((t) => t.stop())
          record(false)
          void task(async () => {
            const form = new FormData()
            const type = recorder.mimeType.split(';')[0]
            form.append(
              'clip',
              new Blob(chunks, { type }),
              'request.' + (type.split('/')[1] || 'webm'),
            )
            const { text } = await api(form)
            setInput(text)
          })
        }
        recorder.start()
        record(true)
        setTimeout(() => {
          if (recorder.state === 'recording') recorder.stop()
        }, 22000)
      } catch (e) {
        stream.getTracks().forEach((t) => t.stop())
        throw e
      }
    })
  }
  return (
    <>
      <section className="hero">
        <div className="copy">
          <div className="eyebrow">YOUR NEIGHBOURHOOD MARKET</div>
          <h1>What’s cooking?</h1>
          <p>Tell us the dish. We’ll suggest a basket.</p>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!enabled) {
              setError('Select a sample dish below. Custom requests need a Sarvam key.')
              return
            }
            if (input.trim()) void task(() => submit(input))
          }}
        >
          <button
            type="button"
            className="mic"
            aria-label={recording ? 'Stop recording' : 'Speak your order'}
            disabled={busy}
            onClick={mic}
          >
            {recording ? <CircleStop /> : <Mic />}
          </button>
          <input
            aria-label="Describe a meal"
            value={input}
            disabled={busy || recording}
            maxLength={450}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              recording
                ? 'Listening… tap stop to review'
                : busy
                  ? 'Working…'
                  : enabled
                    ? 'Speak or type in मराठी, हिंदी or English'
                    : 'Try a sample meal below'
            }
          />
          <button
            className="send"
            aria-label="Build basket"
            disabled={busy || recording || !input.trim()}
          >
            <Send size={18} />
          </button>
        </form>
        <div className="examples">
          {examples.map((p, i) => (
            <button
              disabled={busy || recording}
              key={p.label}
              onClick={() => {
                if (enabled) {
                  setInput(p.text)
                  setDraft(null)
                  setError('')
                } else show(sample(i))
              }}
            >
              {p.label}
              <ArrowUpRight size={13} />
            </button>
          ))}
        </div>
      </section>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {draft && (
        <div className="notice flex" aria-live="polite">
          <span lang={draft.language}>{draft.question || 'Review your suggested basket.'}</span>
          {enabled && (
            <button
              disabled={busy}
              aria-label="Play spoken summary"
              onClick={() =>
                task(async () => {
                  const r = await api({
                    action: 'speak',
                    lang: draft.language,
                    text: readback(basket, draft),
                  })
                  await new Audio('data:audio/wav;base64,' + r.audio).play()
                })
              }
            >
              <Volume2 />
            </button>
          )}
          <button
            aria-label="Clear suggestion"
            onClick={() => {
              clear()
              setDraft(null)
            }}
          >
            <X size={18} />
          </button>
        </div>
      )}
    </>
  )
}
function Stepper({
  qty,
  onChange,
  name,
}: {
  qty: number
  onChange: (n: number) => void
  name: string
}) {
  return (
    <div className="step">
      {qty > 0 && (
        <>
          <button aria-label={'Remove ' + name} onClick={() => onChange(qty - 1)}>
            <Minus size={15} />
          </button>
          <b>{qty}</b>
        </>
      )}
      <button aria-label={'Add ' + name} disabled={qty >= 20} onClick={() => onChange(qty + 1)}>
        <Plus size={16} />
      </button>
    </div>
  )
}
function Receiving({ m, save }: { m: State; save: (s: State) => void }) {
  const [count, setCount] = useState(m.received || 10)
  const tea = { sku: 'tea-250', packs: 6, paise: 10000 },
    small = { sku: 'tea-125', packs: 12, paise: 5000 },
    oil = { sku: 'oil', packs: 12, paise: 15000 }
  const result = check(
    [tea, oil],
    [small, oil],
    [
      { id: 'oil1', sku: 'oil', packs: count },
      { id: 'tea1', sku: 'tea-125', packs: 12 },
    ],
    true,
  )
  const due = (result.rows.find((r) => r.sku === 'oil')?.shortAtBillRatePaise ?? 0) / 100
  return (
    <section className="panel receive">
      <div className="eyebrow">ASHA KIRANA · SAMPLE PURCHASE 2401</div>
      <h2>Check a delivery</h2>
      <p>
        Ravi Traders · Order {format(result.orderPaise / 100)} · Bill{' '}
        {format(result.billPaise / 100)}
      </p>
      <div className="case">
        <b>Tea · {m.substitution ? 'Substitution approved' : 'Different pack size'}</b>
        <p>Ordered 6 × 250 g. Billed and received 12 × 125 g. Both cost ₹600.</p>
        {!m.substitution && (
          <button className="outline" onClick={() => save({ ...m, substitution: true })}>
            Approve smaller packs
          </button>
        )}
      </div>
      <div className="case">
        <b>Sunflower oil · 1 L</b>
        <p>Ordered and billed 12 bottles at ₹150 each.</p>
        <label>
          Count so far{' '}
          <select value={count} onChange={(e) => setCount(+e.target.value)}>
            {Array.from({ length: 12 }, (_, i) => i + 1)
              .filter((n) => n >= m.received)
              .map((n) => (
                <option key={n}>{n}</option>
              ))}
          </select>
        </label>
        <p>
          {due
            ? format(due) + ' of oil outstanding at the billed rate.'
            : 'All 12 bottles accounted for.'}
        </p>
        {count > m.received && (
          <button className="primary" onClick={() => save(receive(m, count))}>
            Confirm {count - m.received} into stock
          </button>
        )}
        {m.received > 0 &&
          m.received < 12 &&
          count === m.received &&
          (!m.promised ? (
            <button className="outline" onClick={() => save({ ...m, promised: true })}>
              Log supplier promise for {12 - m.received} more
            </button>
          ) : (
            <>
              <p>Promised for next delivery · {12 - m.received} due</p>
              <button
                className="primary"
                onClick={() => {
                  save(receive(m, 12))
                  setCount(12)
                }}
              >
                Confirm remaining {12 - m.received} arrived
              </button>
            </>
          ))}
      </div>
      <small>Oil receipts update market stock. Tea is a pack-size exercise only.</small>
    </section>
  )
}
export default function Market({ enabled }: { enabled: boolean }) {
  const [m, setMarket] = useState(initial),
    [merchant, setMerchant] = useState(false),
    [basket, setBasket] = useState<Basket>({})
  const [mode, setMode] = useState<Mode>('pool'),
    [choice, setChoice] = useState(-1),
    [alert, setAlert] = useState(''),
    [version, setVersion] = useState(0)
  useEffect(() => {
    function load() {
      try {
        const data = localStorage.getItem(storage)
        const state: State = data ? JSON.parse(data) : initial()
        state.deliveries ??= []
        state.stock = state.stock.map((row, i) => row.concat(initial().stock[i].slice(row.length)))
        setMarket(state)
      } catch {
        setAlert('Storage is unavailable. This session is temporary.')
      }
    }
    load()
    window.addEventListener('storage', load)
    return () => window.removeEventListener('storage', load)
  }, [])
  function save(next: State) {
    setMarket(next)
    setAlert('')
    try {
      localStorage.setItem(storage, JSON.stringify(next))
    } catch {
      setAlert('Cannot save. Changes apply to this tab only.')
    }
  }
  function change(i: number, n: number) {
    const b = { ...basket }
    if (n) b[i] = n
    else delete b[i]
    setChoice(-1)
    setBasket(b)
  }
  const list = lines(basket),
    qs = quotes(m, basket, mode)
  const selected = qs.find((q) => q.eligible && q.i === choice) ?? qs.find((q) => q.eligible)
  const amount = list.reduce((a, x) => a + x.qty, 0)
  function order() {
    if (!selected) return
    save(place(m, basket, mode, selected.i, selected.total))
    setBasket({})
    setChoice(-1)
    setVersion((v) => v + 1)
    window.scrollTo(0, 0)
  }
  function step(id: number, decline = false) {
    try {
      save(advance(m, id, decline))
    } catch (e) {
      setAlert((e as Error).message)
    }
  }
  function switchRole(value: boolean) {
    setMerchant(value)
    setAlert('')
    window.scrollTo(0, 0)
  }
  return (
    <>
      <header>
        <div className="container bar">
          <div className="logo">
            <img src="/icon.svg" alt="" width="34" height="34" />
            SAMATVA
          </div>
          <nav>
            {[false, true].map((v) => (
              <button key={String(v)} aria-pressed={merchant === v} onClick={() => switchRole(v)}>
                {v ? <Store size={17} /> : <ShoppingBasket size={17} />}
                {v ? 'Merchant' : 'Shop'}
                {v && m.orders.some((x) => x.state === 'Requested') && <i />}
              </button>
            ))}
          </nav>
          <span className="location">
            <MapPin size={17} />
            Kothrud, Pune
          </span>
        </div>
      </header>
      <main className="container">
        <div className="topline">
          <span>
            {enabled ? 'Sarvam enabled · Demo shops' : 'Sample mode · Demo shops'} · Saved on this
            browser
          </span>
          <button
            onClick={() => {
              if (confirm('Clear all sample orders, stock changes and basket?')) {
                save(initial())
                setBasket({})
                setVersion((v) => v + 1)
                setChoice(-1)
                setMode('pool')
              }
            }}
          >
            <RotateCcw size={13} /> Reset demo
          </button>
          <Link href="/login" className="mode-switch-link">
            Connected mode <ArrowRight size={13} />
          </Link>
        </div>
        {alert && (
          <p className="notice" role="alert">
            {alert}
          </p>
        )}
        {!merchant && m.orders[0] && (
          <div className="notice flex" aria-live="polite">
            <b>
              Order #{m.orders[0].id} · {m.orders[0].state}
            </b>{' '}
            {shops[m.orders[0].shop].name} · {format(m.orders[0].total)}{' '}
            <button onClick={() => switchRole(true)}>
              View orders <ArrowRight size={16} />
            </button>
          </div>
        )}
        {!merchant ? (
          <div className="grid">
            <div>
              <Voice
                key={version}
                enabled={enabled}
                basket={basket}
                clear={() => setBasket({})}
                apply={(d) => {
                  setChoice(-1)
                  setBasket(Object.fromEntries(d.items.map((x) => [x.sku, x.qty])))
                }}
              />
              <div className="title">
                <h2>Daily essentials</h2>
                <small>From 3 local shops</small>
              </div>
              <div className="tiles">
                {products.map(([name, unit], i) => {
                  const prices = shops.flatMap((s, j) => (m.stock[j][i] > 0 ? [s.prices[i]] : []))
                  return (
                    <article key={name}>
                      <Produce i={i} />
                      <b>{name}</b>
                      <small>{unit}</small>
                      <div className="price">
                        <span>
                          {prices.length ? 'From ' + format(Math.min(...prices)) : 'Sold out'}
                        </span>
                        <Stepper name={name} qty={basket[i] || 0} onChange={(n) => change(i, n)} />
                      </div>
                    </article>
                  )
                })}
              </div>
            </div>
            <aside className="panel" id="basket">
              <div className="title">
                <h2>Your basket</h2>
                <b>{amount}</b>
              </div>
              {!amount ? (
                <div className="empty">
                  <ShoppingBasket size={58} strokeWidth={1.35} />
                  <h3>Ready when you are</h3>
                  <p>Choose a dish or add items to compare local shops.</p>
                </div>
              ) : (
                <>
                  {list.map(({ sku, qty }) => (
                    <div className="line" key={sku}>
                      <div>
                        {products[sku][0]}
                        <small>
                          {products[sku][1]}
                          {selected ? ' · ' + format(shops[selected.i].prices[sku] * qty) : ''}
                        </small>
                      </div>
                      <Stepper name={products[sku][0]} qty={qty} onChange={(n) => change(sku, n)} />
                    </div>
                  ))}
                  <div className="modes">
                    <button
                      aria-pressed={mode === 'pool'}
                      onClick={() => {
                        setMode('pool')
                        setChoice(-1)
                      }}
                    >
                      Shared delivery
                    </button>
                    <button
                      aria-pressed={mode === 'pickup'}
                      onClick={() => {
                        setMode('pickup')
                        setChoice(-1)
                      }}
                    >
                      Pickup
                    </button>
                  </div>
                  {qs.map((q) => (
                    <button
                      className="quote"
                      key={q.i}
                      disabled={!q.eligible}
                      aria-pressed={q === selected}
                      onClick={() => setChoice(q.i)}
                    >
                      <div>
                        {shops[q.i].name}
                        <small>
                          {!q.eligible
                            ? q.missing.length
                              ? 'Short on ' + q.missing.map((x) => products[x.sku][0]).join(', ')
                              : 'Delivery full'
                            : shops[q.i].km +
                              ' km · ' +
                              (mode === 'pool'
                                ? shops[q.i].window + ' · ' + format(q.fee) + ' fee'
                                : 'Pickup')}
                        </small>
                      </div>
                      {q.eligible && (
                        <b>
                          {format(q.total)} {q === selected && <Check size={14} />}
                        </b>
                      )}
                    </button>
                  ))}
                  {selected ? (
                    <>
                      <p className="total">
                        Items {format(selected.subtotal)} +{' '}
                        {mode === 'pool' ? 'delivery' : 'pickup'} {format(selected.fee)}
                      </p>
                      <button className="primary" onClick={order}>
                        Request order · {format(selected.total)} <ArrowRight size={17} />
                      </button>
                      <small>Demo only · No charge or real delivery</small>
                    </>
                  ) : (
                    <p role="alert">No shop can fill this basket. Try fewer packs or pickup.</p>
                  )}
                </>
              )}
              <div className="pool">
                <Bike />
                <div>
                  <b>Share the trip</b>
                  <p>
                    {selected && mode === 'pool'
                      ? selected.peers + ' other orders in this slot. '
                      : ''}
                    ₹30 split across households. At 3 orders, the shop covers delivery.
                  </p>
                </div>
              </div>
            </aside>
            {amount > 0 && (
              <a className="jump" href="#basket">
                View basket · {amount} <ArrowRight size={18} />
              </a>
            )}
          </div>
        ) : (
          <Desk key={version} m={m} save={save} enabled={enabled}>
            <div className="grid">
              <div>
                <div className="title">
                  <h2>Shop orders</h2>
                  <small>All demo shops</small>
                </div>
                {!m.orders.length && (
                  <div className="panel">
                    <p>Request an order in Shop to see it here.</p>
                    <button className="outline" onClick={() => switchRole(false)}>
                      Open market
                    </button>
                  </div>
                )}
                {m.orders.map((o) => (
                  <section className="panel ticket" key={o.id}>
                    <div className="title">
                      <b>
                        #{o.id} · {shops[o.shop].name}
                      </b>
                      <span>{o.state}</span>
                    </div>
                    <p>
                      {lines(o.basket)
                        .map((x) => products[x.sku][0] + ' × ' + x.qty)
                        .join(' · ')}
                    </p>
                    <p>
                      {o.mode === 'pool' ? 'Shared delivery ' + shops[o.shop].window : 'Pickup'} ·{' '}
                      {format(o.total)} including {format(o.fee)} fee
                    </p>
                    {!['Completed', 'Declined'].includes(o.state) && (
                      <div className="flex">
                        <button className="primary" onClick={() => step(o.id)}>
                          <PackageCheck size={18} />
                          {o.state === 'Requested'
                            ? 'Accept & reserve'
                            : o.state === 'Accepted'
                              ? 'Mark ready'
                              : 'Complete handoff'}
                        </button>
                        {o.state === 'Requested' && (
                          <button onClick={() => step(o.id, true)}>Decline</button>
                        )}
                      </div>
                    )}
                  </section>
                ))}
                <section className="panel inventory">
                  <h2>
                    <ClipboardList size={22} /> Available packs
                  </h2>
                  <table>
                    <thead>
                      <tr>
                        <th>Product</th>
                        {shops.map((s) => (
                          <th key={s.name}>{s.name.split(' ')[0]}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {products.map(([p], i) => (
                        <tr key={p}>
                          <td>{p}</td>
                          {m.stock.map((s, j) => (
                            <td key={j}>{s[i]}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              </div>
              <details className="guide">
                <summary>Guided sample · Ravi Traders</summary>
                <Receiving key={version} m={m} save={save} />
              </details>
            </div>
          </Desk>
        )}
      </main>
    </>
  )
}
