import { useState, useRef } from 'react'
import { ArrowRight, ArrowUpRight, Check, RotateCcw, Clock3 } from 'lucide-react'
import { actor, offerAt, products, variants, rupees } from '../../lib/world/model'
import { stories, snapshot, day, dayStock, type Save } from '../../lib/world/simulation'
import { Person, SearchBox, Pager, contains } from './controls'
type SetState = (state: Save) => void
export function Scenarios({
  state,
  save,
  open,
}: {
  state: Save
  save: SetState
  open: (id: string) => void
}) {
  const i = state.selected,
    story = stories[i],
    path = state.paths[i] ?? []
  const { events, current, onHand, reserved, available, claim } = snapshot(story, path)
  const [view, setView] = useState('')
  const [q, set] = useState('')
  const [limit, setLimit] = useState(12)
  const focus = useRef<HTMLDivElement>(null)
  const roles = Array.from(new Set(story.steps.flatMap((s) => s.audience)))
  const role = view && roles.includes(view) ? view : current.who
  const active = role === current.who
  const offers = story.item ? offerAt(story.item.index) : null
  const records = events.filter((e) => e.step.audience.includes(role))
  const shown = stories
    .map((s, n) => ({ s, n }))
    .filter(({ s }) => contains(q, s.title, s.theme, ...s.steps.map((t) => actor(t.who).name)))
  const choose = (n: number) => {
    setView('')
    save({ ...state, selected: n })
    focus.current?.scrollIntoView({ block: 'nearest' })
  }
  function advance(n?: number) {
    const paths = { ...state.paths }
    if (n === undefined) delete paths[i]
    else paths[i] = [...path, n]
    save({ ...state, paths })
    setView('')
  }
  return (
    <div className="sw-split">
      <div className="sw-card sw-story" ref={focus}>
        <div className="sw-row">
          <span className="sw-kicker">
            {story.theme} · {i + 1} / {stories.length}
          </span>
          <button disabled={!path.length} className="sw-text" onClick={() => advance()}>
            <RotateCcw size={15} /> Restart
          </button>
        </div>
        <h2>{story.title}</h2>
        <div className="sw-roles" role="group" aria-label="Perspectives">
          {roles.map((r) => (
            <button key={r} aria-pressed={role === r} onClick={() => setView(r)}>
              {actor(r).name}
            </button>
          ))}
        </div>
        <div className="sw-action" aria-live="polite">
          <button className="sw-row sw-who" onClick={() => open(role)}>
            <Person a={actor(role)} />
            <ArrowUpRight size={17} />
          </button>
          {offers && role === offers.seller && (
            <div className="sw-figures">
              {[
                ['On hand', onHand],
                ['Reserved', reserved],
                ['Available', available],
                ['Claim', rupees(claim)],
              ].map(([label, value]) => (
                <div key={label}>
                  <small>{label}</small>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
          )}
          {active ? (
            <>
              <p>{current.text}</p>
              <div className="sw-actions">
                {current.choices.map((c, n) => (
                  <button
                    key={c.label}
                    className={n ? 'sw-outline' : 'sw-primary'}
                    onClick={() => advance(n)}
                  >
                    {c.label}
                    <ArrowRight size={16} />
                  </button>
                ))}
                {!current.choices.length && (
                  <button className="sw-primary" onClick={() => choose((i + 1) % stories.length)}>
                    Next scenario <ArrowRight size={16} />
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <p>
                {current.choices.length ? 'Waiting for the next participant.' : 'This scenario has ended.'}
              </p>
              <button className="sw-outline" onClick={() => setView('')}>
                {current.choices.length ? 'Continue in next role' : 'View outcome'}
                <ArrowRight size={16} />
              </button>
            </>
          )}
        </div>
        <section>
          <h3>Activity for {actor(role).name}</h3>
          {records.length ? (
            records.map((e, n) => (
              <div className="sw-log" key={n}>
                <Check size={16} />
                <span>
                  {e.choice.label}
                  <small>{actor(e.step.who).name}</small>
                </span>
              </div>
            ))
          ) : (
            <p>
              Nothing yet. Each action moves you to the next role. Switch names above to review that
              participant’s activity.
            </p>
          )}
        </section>
      </div>
      <div className="sw-card sw-choose">
        <h3>Choose a scenario</h3>
        <SearchBox
          value={q}
          set={(v) => {
            set(v)
            setLimit(12)
          }}
          hint="Search scenarios"
        />
        <div className="sw-scroll">
          {shown.slice(0, limit).map(({ s, n }) => (
            <button className="sw-line" aria-pressed={i === n} key={n} onClick={() => choose(n)}>
              <span>
                <b>{s.title}</b>
                <small>
                  {s.theme}
                  {state.paths[n]?.length
                    ? snapshot(s, state.paths[n]).current.choices.length
                      ? ' · In progress'
                      : ' · Complete'
                    : ''}
                </small>
              </span>
              <ArrowRight size={17} />
            </button>
          ))}
          <Pager total={shown.length} limit={limit} more={() => setLimit(limit + 16)} />
        </div>
      </div>
    </div>
  )
}
export function MarketDay({
  state,
  save,
  open,
}: {
  state: Save
  save: SetState
  open: (id: string) => void
}) {
  const { tick } = state
  const set = (n: number) => save({ ...state, tick: n })
  return (
    <div className="sw-split">
      <div className="sw-card">
        <span className="sw-kicker">Wednesday · Pune · IST</span>
        <h2>{tick ? day[tick - 1][0] : 'Before dawn'}</h2>
        <p>{tick ? day[tick - 1][2] : 'Follow a trading day. Each step changes stock in the catalogue.'}</p>
        <div className="sw-actions">
          <button className="sw-primary" onClick={() => set(tick === day.length ? 0 : tick + 1)}>
            {tick === day.length ? 'Replay day' : 'Next event · ' + day[tick][0]} <Clock3 size={16} />
          </button>
          <button className="sw-text" disabled={!tick} onClick={() => set(0)}>
            Rewind
          </button>
        </div>
        <section>
          <h3>Stock on hand</h3>
          {Array.from(new Set(day.map((d) => d[3]))).map((index) => {
            const o = offerAt(index)
            return (
              <button className="sw-line" key={index} onClick={() => open(o.seller)}>
                <span>
                  {products[variants[index].product].name}
                  <small>{actor(o.seller).name}</small>
                </span>
                <b>
                  {o.stock} → {dayStock(index, tick)}
                </b>
              </button>
            )
          })}
        </section>
      </div>
      <div className="sw-card">
        <h3>Jump to an event</h3>
        <div className="sw-scroll">
          {day.map(([time, t, , item, d], i) => (
            <button key={time} aria-pressed={i === tick - 1} className="sw-line" onClick={() => set(i + 1)}>
              <span>
                {time} · {t}
                <small>{actor(offerAt(item).seller).name}</small>
              </span>
              <b>
                {d > 0 ? '+' : ''}
                {d}
              </b>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
