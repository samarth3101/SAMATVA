'use client'
import { useState, type ReactNode } from 'react'
import {
  Camera,
  Upload,
  ScanLine,
  PackageCheck,
  ArrowRight,
  Plus,
  X,
  Check,
  ClipboardList,
  Copy,
} from 'lucide-react'
import SpeakCount from './count'
import { splitRestock, type Restock } from '../lib/delivery'
import { products, shops, type Market } from '../lib/market'
import {
  editable,
  pack,
  samples,
  review,
  confirmDelivery,
  recordArrival,
  outstanding,
  valueDue,
  type DraftPage,
  type Delivery,
} from '../lib/delivery'
const money = (p: number) => '₹' + (p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })
const blank = () =>
  editable({
    reference: '',
    total: null,
    rows: [{ name: '', size: '', quantity: null, rate: null }],
  })
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Try again.')
type Page = { draft: DraftPage; image: string; status: string; lang: string }
function samplePage(i: number): Page {
  return {
    draft: editable(samples[i]),
    image: i ? '/invoice-en.png' : '/order-mr.png',
    status: 'Sample values',
    lang: i ? 'en-IN' : 'mr-IN',
  }
}
function emptyPage(): Page {
  return { draft: blank(), image: '', status: 'Manual entry', lang: 'indic' }
}
async function photo(file: File) {
  if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 12500000)
    throw Error('Choose a JPEG or PNG up to 12 MB.')
  const img = await createImageBitmap(file)
  const scale = Math.min(1, 1950 / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.width * scale)
  canvas.height = Math.round(img.height * scale)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  img.close()
  return canvas.toDataURL('image/jpeg', 0.9)
}
function Sheet({
  i,
  page,
  enabled,
  change,
  setBusy,
  onError,
}: {
  i: number
  page: Page
  enabled: boolean
  change: (p: Page) => void
  setBusy: (v: string) => void
  onError: (s: string) => void
}) {
  const name = i ? 'Invoice' : 'Order'
  const { draft: d, image, status, lang } = page
  function edit(fields: Partial<DraftPage>) {
    change({ ...page, draft: { ...d, ...fields }, status: 'Edited' })
  }
  async function upload(file: File) {
    setBusy('Preparing photo…')
    onError('')
    try {
      change({ ...emptyPage(), image: await photo(file), status: 'Ready to read' })
    } catch (e) {
      onError(errorText(e))
    } finally {
      setBusy('')
    }
  }
  async function scan() {
    setBusy('Reading ' + name.toLowerCase() + ' with Sarvam…')
    onError('')
    try {
      const file = await (await fetch(image)).blob()
      const body = new FormData()
      body.set('page', file, 'page.' + (file.type === 'image/png' ? 'png' : 'jpg'))
      body.set('language', lang)
      const res = await fetch('/api/document', { method: 'POST', body })
      const data = await res.json()
      if (!res.ok) throw Error(data.error)
      change({ ...page, draft: editable(data), status: 'Sarvam · verify below' })
    } catch (e) {
      onError(errorText(e))
    } finally {
      setBusy('')
    }
  }
  return (
    <section className="panel sheet">
      <div className="flex">
        <h2>{name}</h2>
        <span className="stamp">{status}</span>
      </div>
      {image ? (
        <details open>
          <summary>Source image</summary>
          <img src={image} alt={name + ' source'} />
        </details>
      ) : (
        <div className="drop">
          <ScanLine size={32} />
          Choose a page or enter rows below.
        </div>
      )}
      <div className="tools">
        {[false, true].map((camera) => (
          <label key={String(camera)} className="outline file">
            {camera ? <Camera size={16} /> : <Upload size={16} />}
            {camera ? 'Camera' : 'Upload'}
            <input
              type="file"
              accept="image/jpeg,image/png"
              aria-label={name + (camera ? ' camera' : ' upload')}
              capture={camera ? 'environment' : undefined}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void upload(file)
              }}
            />
          </label>
        ))}
        <button onClick={() => change(emptyPage())}>Clear</button>
      </div>
      {image && enabled && (
        <div className="tools">
          <select
            aria-label={name + ' language'}
            value={lang}
            onChange={(e) => change({ ...page, lang: e.target.value })}
          >
            <option value="indic">Auto · Indic</option>
            <option value="mr-IN">Marathi</option>
            <option value="hi-IN">Hindi</option>
            <option value="en-IN">English</option>
          </select>
          <button className="primary" onClick={scan}>
            <ScanLine size={16} />
            Read {name.toLowerCase()}
          </button>
        </div>
      )}
      <div className="fields">
        <label>
          {name} number
          <input
            value={d.reference}
            maxLength={96}
            onChange={(e) => edit({ reference: e.target.value })}
          />
        </label>
        <label>
          Total (₹)
          <input
            aria-label={name + ' total'}
            inputMode="decimal"
            value={d.total}
            onChange={(e) => edit({ total: e.target.value })}
          />
        </label>
      </div>
      {d.rows.map((r, j) => {
        const update = (fields: Partial<typeof r>) =>
          edit({ rows: d.rows.map((old, k) => (j === k ? { ...old, ...fields } : old)) })
        return (
          <div className="paper-row" key={j}>
            <small>{r.source.trim() || 'Manual row ' + (j + 1)}</small>
            <div className="row-fields">
              <label>
                Catalogue pack
                <select
                  aria-label={name + ' pack ' + (j + 1)}
                  value={r.sku}
                  onChange={(e) => update({ sku: Number(e.target.value) })}
                >
                  <option value={-1}>Choose exact pack</option>
                  {products.map((_, k) => (
                    <option key={k} value={k}>
                      {pack(k)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Packs
                <input
                  aria-label={name + ' quantity ' + (j + 1)}
                  value={r.qty}
                  inputMode="numeric"
                  onChange={(e) => update({ qty: e.target.value })}
                />
              </label>
              <label>
                Rate (₹)
                <input
                  aria-label={name + ' rate ' + (j + 1)}
                  value={r.rate}
                  inputMode="decimal"
                  onChange={(e) => update({ rate: e.target.value })}
                />
              </label>
              <button
                aria-label={'Remove ' + name + ' row ' + (j + 1)}
                onClick={() => edit({ rows: d.rows.filter((_, k) => j !== k) })}
              >
                <X size={18} />
              </button>
            </div>
          </div>
        )
      })}
      <button
        disabled={d.rows.length >= 12}
        onClick={() => edit({ rows: [...d.rows, blank().rows[0]] })}
      >
        <Plus size={16} />
        Add row
      </button>
    </section>
  )
}
type Props = { m: Market; save: (next: Market) => void; enabled: boolean; children: ReactNode }
export default function Desk({ m, save, enabled, children }: Props) {
  const [tab, setTab] = useState(0),
    [shop, setShop] = useState(0),
    [supplier, setSupplier] = useState('Sahyadri Traders')
  const [pages, setPages] = useState(() => [samplePage(0), samplePage(1)]),
    [counts, setCounts] = useState(['12', '10'])
  const [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [approved, approve] = useState(false),
    [checked, verify] = useState(false)
  function go(n: number) {
    setError('')
    setTab(n)
    window.scrollTo(0, 0)
  }
  function reset(sample: boolean) {
    setPages(sample ? [samplePage(0), samplePage(1)] : [emptyPage(), emptyPage()])
    setSupplier(sample ? 'Sahyadri Traders' : '')
    setCounts(sample ? ['12', '10'] : [])
    setShop(0)
    invalidate()
  }
  function invalidate() {
    approve(false)
    verify(false)
    setError('')
  }
  const input = { shop, supplier, order: pages[0].draft, bill: pages[1].draft, counts }
  let result,
    reason = ''
  try {
    result = review(input)
  } catch (e) {
    reason = errorText(e)
  }
  const total = m.deliveries.reduce((n, d) => n + valueDue(d), 0)
  return (
    <>
      <div className="desk-tabs">
        {['Orders & stock', 'Check delivery', 'Supplier ledger'].map((label, i) => (
          <button key={label} aria-pressed={tab === i} onClick={() => go(i)}>
            {label}
            {i === 2 && total > 0 ? ' · ' + money(total) : ''}
          </button>
        ))}
      </div>
      {tab === 0 ? (
        <>
          <div className="banner">
            <div>
              <b>From paper to shelf</b>
              <p>Compare a list, an invoice and the packs in front of you.</p>
            </div>
            <button className="primary" onClick={() => go(1)}>
              Check a new delivery <ArrowRight size={16} />
            </button>
          </div>
          {children}
        </>
      ) : tab === 1 ? (
        <div className="desk">
          <div className="desk-head">
            <div>
              <div className="eyebrow">RECEIVING</div>
              <h1>Check a delivery</h1>
            </div>
            <div className="tools">
              <button disabled={!!busy} onClick={() => reset(true)}>
                Load example
              </button>
              <button disabled={!!busy} className="outline" onClick={() => reset(false)}>
                Start blank
              </button>
            </div>
          </div>
          <p>
            {enabled
              ? 'Read sends a page to Sarvam and replaces its fields. Speak sends a short recording. Both use credits.'
              : 'Sample mode. Use the example or enter rows manually.'}{' '}
            Use fictional data only. Photos stay out of the ledger.
          </p>
          <fieldset disabled={!!busy}>
            <div className="fields sides">
              <label>
                Receiving shop
                <select
                  value={shop}
                  onChange={(e) => {
                    setShop(+e.target.value)
                    invalidate()
                  }}
                >
                  {shops.map((s, i) => (
                    <option value={i} key={i}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Supplier
                <input
                  maxLength={80}
                  value={supplier}
                  onChange={(e) => {
                    setSupplier(e.target.value)
                    invalidate()
                  }}
                />
              </label>
            </div>
            <div className="sides">
              {pages.map((page, i) => (
                <Sheet
                  key={i}
                  i={i}
                  page={page}
                  enabled={enabled}
                  setBusy={setBusy}
                  onError={setError}
                  change={(p) => {
                    setPages(pages.map((v, j) => (j === i ? p : v)))
                    invalidate()
                    if (i && p.draft !== page.draft) setCounts([])
                  }}
                />
              ))}
            </div>
            <section className="panel summary">
              <div className="eyebrow">PHYSICAL CHECK</div>
              <h2>What actually arrived?</h2>
              <p>Count individual packs. Enter 0 for a missing item. Blank means unchecked.</p>
              {input.bill.rows.map((r, i) => (
                <div className="count" key={[i, r.sku, r.qty, input.bill.reference].join('/')}>
                  <span>
                    {r.sku >= 0 ? pack(r.sku) : 'Unmatched row'}
                    <small>{r.qty || '—'} billed</small>
                  </span>
                  <input
                    placeholder="Count"
                    aria-label={'Received row ' + (i + 1)}
                    inputMode="numeric"
                    value={counts[i] ?? ''}
                    onChange={(e) => {
                      const next = counts.slice()
                      next[i] = e.target.value
                      setCounts(next)
                      invalidate()
                    }}
                  />
                  {enabled && r.sku >= 0 && (
                    <SpeakCount
                      label={pack(r.sku)}
                      apply={(n) => {
                        setCounts((prev) => {
                          const next = prev.slice()
                          next[i] = n
                          return next
                        })
                        invalidate()
                      }}
                    />
                  )}
                </div>
              ))}
              {result ? (
                <>
                  <div className="metrics">
                    {[
                      ['Ordered', result.report.orderPaise],
                      ['Billed', result.report.billPaise],
                      ['Short at bill rate', valueDue(result.delivery)],
                    ].map(([k, v]) => (
                      <div key={k}>
                        <small>{k}</small>
                        <b>{money(+v)}</b>
                      </div>
                    ))}
                  </div>
                  {result.changes.length > 0 && (
                    <div className="attention">
                      <b>Order and invoice differ</b>
                      {result.changes.some((r) => r.sku === '9' && r.ordered > 0) &&
                        result.changes.some((r) => r.sku === '8' && r.invoiced > 0) && (
                          <p>Check the tea pack size before accepting the smaller variant.</p>
                        )}
                      {result.changes.map((r) => (
                        <div key={r.sku}>
                          {pack(+r.sku)} · {r.ordered} ordered → {r.invoiced} billed{' '}
                          {r.flags.includes('RATE_CHANGED') ? '· rate changed' : ''}
                        </div>
                      ))}
                      <label>
                        <input
                          type="checkbox"
                          checked={approved}
                          onChange={(e) => approve(e.target.checked)}
                        />{' '}
                        I approve these changes.
                      </label>
                    </div>
                  )}
                  {outstanding(result.delivery).map((x) => (
                    <p key={x.sku}>
                      <strong>
                        {x.due} × {pack(+x.sku)}
                      </strong>{' '}
                      still due from {supplier}.
                    </p>
                  ))}
                  <label>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => verify(e.target.checked)}
                    />{' '}
                    I checked both documents and counted the goods for {shops[shop].name}.
                  </label>
                  <button
                    className="primary"
                    disabled={!checked || (!!result.changes.length && !approved)}
                    onClick={() => {
                      try {
                        save(confirmDelivery(m, input, approved))
                        reset(false)
                        go(2)
                      } catch (e) {
                        setError(errorText(e))
                      }
                    }}
                  >
                    <PackageCheck size={18} />
                    Confirm receipt & update stock
                  </button>
                </>
              ) : (
                <p className="attention">{reason}</p>
              )}
            </section>
          </fieldset>
          {busy && (
            <div className="desk-toast" role="status">
              {busy}
            </div>
          )}
          {error && (
            <div role="alert" className="desk-toast">
              {error}
              <button onClick={() => setError('')}>Dismiss</button>
            </div>
          )}
        </div>
      ) : (
        <div className="desk">
          <div className="desk-head">
            <div>
              <div className="eyebrow">ALL SHOPS · LOCAL DEMO</div>
              <h1>Supplier ledger</h1>
            </div>
            <button className="primary" onClick={() => go(1)}>
              Check delivery <ArrowRight size={17} />
            </button>
          </div>
          <p>
            {money(total)} outstanding at billed rates across {m.deliveries.length} invoices. This
            tracks goods owed, not cash payments.
          </p>
          {!m.deliveries.length && (
            <div className="panel empty">
              <ClipboardList size={38} />
              <h2>No deliveries yet</h2>
              <p>Confirm a counted delivery to start the ledger.</p>
            </div>
          )}
          {m.deliveries.map((d, i) => (
            <LedgerRow
              key={JSON.stringify([d.shop, d.supplier, d.reference])}
              d={d}
              index={i}
              m={m}
              save={save}
            />
          ))}
        </div>
      )}
    </>
  )
}
function LedgerRow({
  d,
  index,
  m,
  save,
}: {
  d: Delivery
  index: number
  m: Market
  save: Props['save']
}) {
  const [lang, language] = useState(0),
    [status, notify] = useState(''),
    [qty, setQty] = useState<Record<string, string>>({})
  const missing = outstanding(d)
  const items = missing
    .map(
      (r) => r.due + ' × ' + products[+r.sku][[0, 2, 3][lang]] + ' (' + products[+r.sku][1] + ')',
    )
    .join(', ')
  const message = [
    `Invoice ${d.reference} is short by ${items}. Please confirm when you can send the balance.`,
    `बिल ${d.reference} मधील ${items} कमी आले आहे. उरलेला माल कधी पाठवणार ते कळवा.`,
    `बिल ${d.reference} में ${items} कम मिले हैं। बाकी सामान कब भेजेंगे, कृपया बताएं।`,
  ][lang]
  return (
    <section className="panel summary">
      <div className="flex">
        <h2>{d.supplier}</h2>
        <span className="stamp">{missing.length ? money(valueDue(d)) + ' due' : 'Reconciled'}</span>
      </div>
      <p>
        {shops[d.shop].name} · {d.orderReference} → {d.reference}
      </p>
      {d.bill.map((r) => (
        <div className="flex" key={r.sku}>
          <b>{pack(+r.sku)}</b>
          <span>
            {r.packs - (missing.find((v) => v.sku === r.sku)?.due ?? 0)} / {r.packs} received
          </span>
        </div>
      ))}
      {missing.length > 0 && (
        <>
          <div className="attention">
            <div className="flex">
              <b>Supplier message</b>
              <select
                aria-label="Draft language"
                value={lang}
                onChange={(e) => {
                  language(+e.target.value)
                  notify('')
                }}
              >
                {['English', 'मराठी', 'हिन्दी'].map((x, i) => (
                  <option key={x} value={i}>
                    {x}
                  </option>
                ))}
              </select>
            </div>
            <p>{message}</p>
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(message)
                  notify('Copied. Nothing was sent.')
                } catch {
                  notify('Select the text above to copy it.')
                }
              }}
            >
              <Copy size={15} />
              Copy draft
            </button>
          </div>
          {d.promised ? (
            <b>
              <Check size={16} /> Supplier promise logged
            </b>
          ) : (
            <button
              className="outline"
              onClick={() =>
                save({
                  ...m,
                  deliveries: m.deliveries.map((r, i) =>
                    i === index ? { ...r, promised: true } : r,
                  ),
                })
              }
            >
              Log supplier promise
            </button>
          )}
          {missing.map((r) => (
            <div key={r.sku}>
              <div className="tools">
                <label>
                  {r.due} × {pack(+r.sku)} due
                  <input
                    aria-label={'Later arrival ' + pack(+r.sku)}
                    placeholder="Arrived now"
                    inputMode="numeric"
                    value={qty[r.sku] ?? ''}
                    onChange={(e) => setQty({ ...qty, [r.sku]: e.target.value })}
                  />
                </label>
                <button
                  className="primary"
                  onClick={() => {
                    try {
                      save(recordArrival(m, index, +r.sku, r.due, qty[r.sku]))
                      setQty({ ...qty, [r.sku]: '' })
                      notify('Recorded into stock.')
                    } catch (e) {
                      notify(errorText(e))
                    }
                  }}
                >
                  Confirm arrival
                </button>
              </div>
              <Combined m={m} d={d} save={save} sku={+r.sku} />
            </div>
          ))}
        </>
      )}
      <small role="status">{status}</small>
      <details>
        <summary>Purchase & receipt history</summary>
        {d.order.map((r) => (
          <small key={r.sku}>
            Ordered · {r.packs} × {pack(+r.sku)} at {money(r.paise)}
          </small>
        ))}
        {d.bill.map((r) => (
          <small key={r.sku}>
            Billed · {r.packs} × {pack(+r.sku)} at {money(r.paise)}
          </small>
        ))}
        {d.events.map((r, i) => (
          <small key={i}>
            {new Date(r.at).toLocaleString('en-IN')} · +{r.qty} {pack(r.sku)}
          </small>
        ))}
      </details>
    </section>
  )
}
function Combined({
  m,
  d,
  sku,
  save,
}: {
  m: Market
  d: Delivery
  sku: number
  save: Props['save']
}) {
  const [form, update] = useState<Restock>({
    order: '',
    invoice: '',
    qty: '',
    rate: '',
    arrived: '',
  })
  let split,
    reason = ''
  try {
    split = splitRestock(m, d, sku, form)
  } catch (e) {
    reason = errorText(e)
  }
  return (
    <details className="mixed">
      <summary>Arrived with a new purchase?</summary>
      <p>
        Use for one product when the full replacement arrives alongside a new order. Only new packs
        are billed. Compare the new order and bill first.
      </p>
      <div className="fields">
        {(
          [
            ['order', 'New order number'],
            ['invoice', 'New invoice number'],
            ['qty', 'New packs ordered & billed'],
            ['rate', 'New rate (₹)'],
            ['arrived', 'Total unloaded including replacements'],
          ] as const
        ).map(([field, label]) => (
          <label key={field}>
            {label}
            <input
              value={form[field]}
              maxLength={60}
              inputMode={
                field === 'rate'
                  ? 'decimal'
                  : field === 'qty' || field === 'arrived'
                    ? 'numeric'
                    : 'text'
              }
              onChange={(e) => update({ ...form, [field]: e.target.value })}
            />
          </label>
        ))}
      </div>
      {split ? (
        <div className="attention">
          <b>
            {split.old} replacement + {split.current} new · {money(split.charge)} newly billed
          </b>
          <p>
            {d.reference} will close. {+form.qty - split.current} packs will remain due on{' '}
            {form.invoice}. Stock will increase by {form.arrived}.
          </p>
          <button className="primary" onClick={() => save(split.next)}>
            Confirm both allocations
          </button>
        </div>
      ) : (
        <small>{reason}</small>
      )}
    </details>
  )
}
