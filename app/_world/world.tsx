'use client'

import { useState, useEffect, useRef } from 'react'
import { Check, RotateCcw } from 'lucide-react'
import { actors, groups, markets, plans, version, historyCount, links } from '../../lib/world/model'
import { fresh, restore, type Save } from '../../lib/world/simulation'
import { Directory, Catalogue } from './directory'
import { Scenarios, MarketDay } from './scenarios'
import { qty } from './controls'
import { Assistant } from './assistant'
import {
  newSession,
  persist,
  restoreSession,
  sessionKey,
  type Session,
} from '../../lib/world/session'
import { stockChange } from '../../lib/world/market'
const tabs = {
  stories: 'Scenarios',
  sam: 'Ask Sam',
  network: 'Directory',
  catalogue: 'Catalogue',
  day: 'Market day',
  plans: 'Plans',
}
type Tab = keyof typeof tabs
const key = 'samatva.world.' + version
function Plans() {
  return (
    <div>
      <h2>Free for everyday use</h2>
      <p>Proposed plans for the product. Every part of World is free to try.</p>
      <section className="sw-grid">
        {plans.map((plan) => (
          <article className="sw-card" key={plan.name}>
            <span className="sw-kicker">{plan.name}</span>
            <h2>{plan.price}</h2>
            <p>{plan.for}</p>
            <section>
              {plan.features.map((f) => (
                <div className="sw-log" key={f}>
                  <Check size={16} />
                  {f}
                </div>
              ))}
            </section>
          </article>
        ))}
      </section>
      <p className="sw-note">
        Business pricing and allowances are still being designed. No billing, automatic upgrades or payment
        details.
      </p>
    </div>
  )
}
export default function World() {
  const [state, setState] = useState(fresh),
    [tab, setTab] = useState<Tab>('stories'),
    [id, setId] = useState(''),
    [seller, setSeller] = useState('')
  const [notice, warn] = useState(false),
    [reset, setReset] = useState(false)
  const [generation, setGeneration] = useState(0)
  const [session, setSession] = useState(newSession)
  function update(value: Session) {
    setSession(value)
    try {
      sessionStorage.setItem(sessionKey, persist(value))
    } catch {
      warn(true)
    }
  }
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    try {
      setState(restore(sessionStorage.getItem(key)))
      const previous = restoreSession(sessionStorage.getItem(sessionKey))
      setSession(previous)
    } catch {
      warn(true)
    }
    const change = () => {
      const value = location.hash.slice(1)
      if (value) nav.current?.scrollIntoView({ block: 'start' })
      setTab(Object.hasOwn(tabs, value) ? (value as Tab) : 'stories')
      setReset(false)
    }
    change()
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  function save(value: Save) {
    setState(value)
    try {
      sessionStorage.setItem(key, JSON.stringify(value))
    } catch {
      warn(true)
    }
  }
  function go(v: Tab) {
    setTab(v)
    setReset(false)
    history.replaceState(null, '', '#' + v)
    nav.current?.scrollIntoView({ block: 'start' })
  }
  function open(value: string) {
    setId(value)
    go('network')
  }
  const customers = actors.filter((a) => a.group === groups.C).length
  const totals = [
    [actors.length - customers, 'organisations'],
    [customers, 'customers'],
    [markets.length, 'markets'],
    [links.length, 'relationships'],
    [historyCount, 'past trades'],
  ] as const
  return (
    <>
      <div className="sw-counts">
        {totals.map(([n, k]) => (
          <span key={k}>
            <b>{qty(n)}</b> {k}
          </span>
        ))}
      </div>
      <nav ref={nav} aria-label="World sections">
        {(Object.keys(tabs) as Tab[]).map((t) => (
          <button
            key={t}
            aria-pressed={t === tab}
            onClick={() => {
              setSeller('')
              setId('')
              go(t)
            }}
          >
            {tabs[t]}
          </button>
        ))}
        <button className="sw-text" onClick={() => setReset(!reset)}>
          <RotateCcw size={14} /> Reset
        </button>
      </nav>
      {reset && (
        <div className="sw-actions sw-note">
          Clear this tab’s scenarios, chat, reservations and market day?
          <button
            className="sw-primary"
            onClick={() => {
              save(fresh())
              update(newSession())
              setId('')
              setSeller('')
              setGeneration((g) => g + 1)
              go('stories')
            }}
          >
            Reset World
          </button>
          <button onClick={() => setReset(false)}>Cancel</button>
        </div>
      )}
      {notice && <p role="status">Tab storage is unavailable. Refreshing will reset this visit.</p>}
      {tab === 'stories' && <Scenarios key={generation} state={state} save={save} open={open} />}
      {tab === 'sam' && <Assistant session={session} update={update} open={open} tick={state.tick} />}
      {tab === 'network' && (
        <Directory
          book={session.book}
          showSam={() => go('sam')}
          id={id}
          open={open}
          browse={(value) => {
            setSeller(value)
            go('catalogue')
          }}
          story={(n) => {
            save({ ...state, selected: n })
            go('stories')
          }}
        />
      )}
      {tab === 'catalogue' && (
        <Catalogue
          delta={stockChange(session.book)}
          key={seller}
          seller={seller}
          tick={state.tick}
          open={open}
          clear={() => setSeller('')}
        />
      )}
      {tab === 'day' && <MarketDay state={state} save={save} open={open} />}
      {tab === 'plans' && <Plans />}
    </>
  )
}
