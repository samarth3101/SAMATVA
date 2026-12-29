import { available, listing, type Book } from '../../lib/world/market'
import { useMemo, useState } from 'react'
import { ArrowRight, ArrowUpRight, ArrowLeft } from 'lucide-react'
import {
  actor,
  actors,
  groups,
  memberships,
  markets,
  place,
  countByMarket,
  incoming,
  outgoing,
  offerAt,
  products,
  variants,
  services,
  recent,
  rupees,
  shopOffers,
  seq,
  offerCount,
  type Actor,
} from '../../lib/world/model'
import { stories } from '../../lib/world/simulation'
import { Person, SearchBox, Pager, contains, qty } from './controls'
function Profile({
  a,
  open,
  browse,
  back,
  story,
  book,
  showSam,
}: {
  book: Book
  showSam: () => void
  a: Actor
  open: (id: string) => void
  browse: () => void
  back: () => void
  story: (i: number) => void
}) {
  const [tradeLimit, showTrades] = useState(5)
  const entries = recent(a.id, tradeLimit + 1)
  const team = memberships.filter((m) => m.person === a.id || m.organisation === a.id)
  const matches = stories
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.steps.some((t) => t.audience.includes(a.id)))
  return (
    <div className="sw-card">
      <button onClick={back} className="sw-text">
        <ArrowLeft size={16} /> Back to directory
      </button>
      <h2>{a.name}</h2>
      <p>
        {a.kind} · {a.language || a.group} · {a.id}
      </p>
      <div className="sw-action">
        <b>{a.offer}</b>
        <p>
          {place(a.market).name} · {place(a.market).area}
        </p>
        {(a.group === 'Retail' || services.some((s) => s.seller === a.id)) && (
          <button className="sw-text" onClick={browse}>
            See listings <ArrowRight size={15} />
          </button>
        )}
      </div>
      {book
        .filter((t) =>
          t.lines.some(
            (l) => listing(l.id).seller === a.id || (t.supplies[l.id] && listing(l.id).source === a.id),
          ),
        )
        .map((t) => (
          <button className="sw-line" onClick={showSam} key={t.id}>
            World request #{t.id} · {listing(t.lines[0].id).seller === a.id ? t.status : 'stock supplied'}{' '}
            <ArrowRight size={15} />
          </button>
        ))}
      {matches.length > 0 && (
        <section>
          <h3>Try their scenarios</h3>
          {matches.map(({ s, i }) => (
            <button className="sw-line" key={i} onClick={() => story(i)}>
              {s.title}
              <ArrowRight size={15} />
            </button>
          ))}
        </section>
      )}
      {team.length > 0 && (
        <section>
          <h3>{a.group === groups.C ? 'Also works at' : 'Team'}</h3>
          {team.map((m) => {
            const person = actor(a.id === m.person ? m.organisation : m.person)
            return (
              <button key={person.id} className="sw-line" onClick={() => open(person.id)}>
                <span>
                  {person.name}
                  <small>{m.role}</small>
                </span>
                <ArrowUpRight size={16} />
              </button>
            )
          })}
        </section>
      )}
      {([outgoing, incoming] as const).map((map, i) => {
        const edges = map.get(a.id) ?? []
        return (
          edges.length > 0 && (
            <section key={i}>
              <h3>
                {i ? 'Customers' : 'Buys from'} · {edges.length}
              </h3>
              <div className="sw-mini">
                {edges.map((e) => {
                  const p = actor(i ? e.buyer : e.provider)
                  return (
                    <button className="sw-line" key={p.id} onClick={() => open(p.id)}>
                      <span>
                        {p.name}
                        <small>{e.need}</small>
                      </span>
                      <ArrowUpRight size={16} />
                    </button>
                  )
                })}
              </div>
            </section>
          )
        )
      })}
      <section>
        <h3>Recent trades</h3>
        {entries.slice(0, tradeLimit).map((e) => (
          <div className="sw-line" key={e.id}>
            <span>
              {e.description}
              <small>
                {actor(e.buyer === a.id ? e.seller : e.buyer).name} · {-e.day} days ago · {e.quantity} ×{' '}
                {e.basis}
              </small>
            </span>
            <b>
              {e.buyer === a.id ? '−' : '+'}
              {rupees(e.paise)}
            </b>
          </div>
        ))}
        {entries.length > tradeLimit && (
          <button className="sw-more" onClick={() => showTrades(tradeLimit + 10)}>
            Earlier trades
          </button>
        )}
      </section>
    </div>
  )
}
export function Directory({
  id,
  open,
  browse,
  story,
  book,
  showSam,
}: {
  book: Book
  showSam: () => void
  id: string
  open: (id: string) => void
  browse: (id: string) => void
  story: (i: number) => void
}) {
  const [q, set] = useState(''),
    [group, setGroup] = useState(''),
    [market, setMarket] = useState(''),
    [limit, setLimit] = useState(16)
  const found = actors.filter(
    (a) =>
      (!group || a.group === group) &&
      (!market || a.market === market) &&
      contains(q, a.id, a.kind, a.group, a.name, a.offer, place(a.market).area),
  )
  const current = id || found[0]?.id
  return (
    <div className="sw-split sw-directory">
      <div className={'sw-card ' + (id ? 'sw-mobile-hide' : '')}>
        <div className="sw-row">
          <h3>Participants</h3>
          <b>{qty(found.length)}</b>
        </div>
        <SearchBox
          value={q}
          set={(v) => {
            set(v)
            open('')
            setLimit(16)
          }}
          hint="Name, trade or area"
        />
        <div className="sw-filters">
          <select
            aria-label="Participant group"
            value={group}
            onChange={(e) => {
              setGroup(e.target.value)
              setLimit(16)
              open('')
            }}
          >
            <option value="">All groups</option>
            {Object.values(groups).map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          <select
            aria-label="Market"
            value={market}
            onChange={(e) => {
              setMarket(e.target.value)
              setLimit(16)
              open('')
            }}
          >
            <option value="">All markets</option>
            {markets.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({countByMarket.get(m.id)?.length})
              </option>
            ))}
          </select>
        </div>
        {market && (
          <p className="sw-note">
            {place(market).area} · {place(market).rule}
          </p>
        )}
        <div className="sw-scroll">
          {found.slice(0, limit).map((a) => (
            <button className="sw-line" key={a.id} aria-pressed={a.id === current} onClick={() => open(a.id)}>
              <Person a={a} />
              <ArrowRight size={15} />
            </button>
          ))}
          <Pager total={found.length} limit={limit} more={() => setLimit(limit + 24)} />
        </div>
      </div>
      <div className={id ? '' : 'sw-mobile-hide'}>
        {current && (
          <Profile
            book={book}
            showSam={showSam}
            key={current}
            a={actor(current)}
            open={open}
            browse={() => browse(current)}
            story={story}
            back={() => open('')}
          />
        )}
      </div>
    </div>
  )
}
export function Catalogue({
  seller,
  delta,
  clear,
  open,
  tick,
}: {
  seller: string
  delta: Map<string, number>
  clear: () => void
  open: (id: string) => void
  tick: number
}) {
  const [q, set] = useState(''),
    [limit, setLimit] = useState(24)
  const [jobs, setJobs] = useState(!!seller && actor(seller).group !== 'Retail')
  const { rows, total } = useMemo(() => {
    if (jobs) {
      const matches = services
        .filter(
          (s) =>
            (!seller || s.seller === seller) &&
            contains(q, s.name, actor(s.seller).name, actor(s.seller).kind),
        )
        .map((s) => ({ id: s.id, name: s.name, price: s.basis, seller: s.seller, details: 'Enquiry only' }))
      return { rows: matches.slice(0, limit), total: matches.length }
    }
    const result = []
    let total = 0
    for (const i of seller ? shopOffers(actor(seller)) : seq(variants.length, (i) => i)) {
      const v = variants[i],
        p = products[v.product]
      if (!contains(q, p.name, p.aliases, p.brand, v.pack, v.id)) continue
      for (const n of seller ? [i] : [i, i + variants.length, i + variants.length * 2]) {
        if (++total > limit) continue
        const o = offerAt(n)
        result.push({
          id: o.id,
          name: p.name,
          price: rupees(o.paise),
          seller: o.seller,
          details: p.brand + ' · ' + v.pack + ' · ' + available(n, tick, delta) + ' available',
        })
      }
    }
    return { rows: result, total }
  }, [q, jobs, seller, tick, limit, delta])
  return (
    <div className="sw-card">
      <div className="sw-row">
        <h2>{seller ? actor(seller).name : 'Local offers'}</h2>
        {seller && (
          <button className="sw-text" onClick={clear}>
            All sellers
          </button>
        )}
      </div>
      {!seller && (
        <div className="sw-roles">
          <button
            aria-pressed={!jobs}
            onClick={() => {
              setJobs(false)
              set('')
              setLimit(24)
            }}
          >
            Goods · {qty(offerCount)}
          </button>
          <button
            aria-pressed={jobs}
            onClick={() => {
              setJobs(true)
              set('')
              setLimit(24)
            }}
          >
            Services · {services.length}
          </button>
        </div>
      )}
      <SearchBox
        value={q}
        set={(v) => {
          set(v)
          setLimit(24)
        }}
        hint={jobs ? 'Search services and stays' : 'Try वही, vahi, cement or rice'}
      />
      <p className="sw-note">
        {qty(total)} matches ·{' '}
        {jobs
          ? 'Review terms with each provider.'
          : 'Availability includes Market day and Ask Sam reservations. Scenarios run separately.'}
      </p>
      <div className="sw-grid">
        {rows.slice(0, limit).map((r) => (
          <button key={r.id} className="sw-offer" onClick={() => open(r.seller)}>
            <span className="sw-row">
              <b>{r.name}</b>
              <strong>{r.price}</strong>
            </span>
            <small>{r.details}</small>
            <span>{actor(r.seller).name} ↗</span>
          </button>
        ))}
      </div>
      <Pager total={total} limit={limit} more={() => setLimit(limit + 24)} />
    </div>
  )
}
