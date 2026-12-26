'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowRight,
  Building2,
  ClipboardCheck,
  Compass,
  Package,
  ScanLine,
  ShoppingBasket,
  Store,
  Truck,
  Wrench,
} from 'lucide-react'
import type { ActivityItemDTO, WorkspaceDTO } from '../../lib/types'

export function PersonalizedHome({
  displayName,
  workspaces,
  activity,
  openEnquiriesCount,
  pendingProcurementCount,
  activeServiceEnquiriesCount,
  categoryCount,
}: {
  displayName: string
  workspaces: WorkspaceDTO[]
  activity: ActivityItemDTO[]
  openEnquiriesCount: number
  pendingProcurementCount: number
  activeServiceEnquiriesCount: number
  categoryCount: number
}) {
  const router = useRouter()
  const [ask, setAsk] = useState('')
  const hasShop = workspaces.some(
    (w) =>
      w.kind === 'shop' ||
      Boolean(w.capabilities?.some((c) => ['sell_retail', 'procure', 'service_provider'].includes(c))),
  )
  const hasSupplier = workspaces.some(
    (w) => w.kind === 'supplier' || Boolean(w.capabilities?.includes('sell_wholesale')),
  )

  const urgent = activity.filter((a) => a.urgent)

  function onAsk(e: React.FormEvent) {
    e.preventDefault()
    const q = ask.trim()
    if (!q) return
    if (/paneer|tomato|onion|oil|tea|potato|peas|masala|पनीर|कांदे|तेल|चहा|टमाटर/i.test(q)) {
      router.push(`/market?ask=${encodeURIComponent(q)}`)
    } else {
      router.push(`/explore?q=${encodeURIComponent(q)}`)
    }
  }

  return (
    <main className="container sam-page">
      <section className="sam-hero">
        <span className="sam-eyebrow">
          {hasShop || hasSupplier ? 'UNIVERSAL WORKSPACE · CONNECTED' : 'PERSONAL WORKSPACE · CONNECTED'}
        </span>
        <h1>Good day, {displayName}. What do you need?</h1>
        <p>
          Buy locally, check real availability, run procurement quietly or offer services — all
          from one calm identity with clear approvals before every commitment.
        </p>

        <form className="sam-ask-bar" onSubmit={onAsk}>
          <label htmlFor="home-ask" className="sam-sr-only">
            Search products, services or meal plans
          </label>
          <input
            id="home-ask"
            type="text"
            placeholder="Notebooks, oil or binding…"
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
          />
          <button type="submit" className="sam-btn-primary">
            Go <ArrowRight size={16} />
          </button>
        </form>

        <div className="sam-quick-chips">
          <Link href="/market" className="sam-chip">
            <ShoppingBasket size={14} /> Grocery basket
          </Link>
          <Link href="/explore?q=notebook" className="sam-chip">
            <Compass size={14} /> Stationery
          </Link>
          <Link href="/explore?tab=services" className="sam-chip">
            <Wrench size={14} /> Services
          </Link>
          <Link href="/procurement" className="sam-chip">
            <Package size={14} /> Procurement &amp; enquiries
          </Link>
          <Link href="/scan" className="sam-chip">
            <ScanLine size={14} /> Scan bill / PO
          </Link>
        </div>
      </section>

      <section className="sam-grid-3" aria-label="Workspace summary">
        <div className="sam-metric">
          <span>Needs attention</span>
          <strong>{urgent.length}</strong>
          <small>
            {urgent.length === 0
              ? 'No approvals waiting right now'
              : 'Items awaiting review or reply'}
          </small>
        </div>
        <div className="sam-metric">
          <span>Active trade threads</span>
          <strong>{openEnquiriesCount + pendingProcurementCount + activeServiceEnquiriesCount}</strong>
          <small>
            {openEnquiriesCount} enquiries · {pendingProcurementCount} restocks ·{' '}
            {activeServiceEnquiriesCount} services
          </small>
        </div>
        <div className="sam-metric">
          <span>Verified businesses</span>
          <strong>{workspaces.length}</strong>
          <small>{categoryCount} live catalogue categories</small>
        </div>
      </section>

      <div className="sam-grid-2">
        <section className="sam-card">
          <div className="sam-card-head">
            <div>
              <span className="sam-eyebrow">ATTENTION &amp; NEXT STEP</span>
              <h2>Recent activity</h2>
            </div>
            <Link href="/activity" className="conn-link">
              View all <ArrowRight size={14} />
            </Link>
          </div>
          {activity.length === 0 ? (
            <div className="sam-empty">
              <ClipboardCheck size={24} />
              <p>No active orders or enquiries yet.</p>
              <Link href="/explore" className="sam-btn-secondary">
                Explore products &amp; services
              </Link>
            </div>
          ) : (
            <div>
              {activity.slice(0, 5).map((item) => (
                <div key={item.id} className="sam-row">
                  <div style={{ minWidth: 0 }}>
                    <b style={{ display: 'block', color: 'var(--sam-forest)' }}>{item.title}</b>
                    <small>
                      {item.subtitle} · Owner: <strong>{item.ownerLabel}</strong>
                    </small>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className={`sam-badge ${item.urgent ? 'warn' : ''}`}>
                      {item.status.replaceAll('_', ' ')}
                    </span>
                    <Link href={item.href} className="conn-link">
                      Open <ArrowRight size={13} />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="sam-card">
          <div className="sam-card-head">
            <div>
              <span className="sam-eyebrow">YOUR IDENTITIES</span>
              <h2>Workspaces &amp; capabilities</h2>
            </div>
            <Link href="/onboarding" className="sam-btn-secondary">
              <Building2 size={15} /> New business
            </Link>
          </div>
          <div>
            <div className="sam-row">
              <div>
                <b style={{ display: 'block', color: 'var(--sam-forest)' }}>Personal workspace</b>
                <small>Private buying, saved enquiries &amp; service bookings</small>
              </div>
              <Link href="/market" className="conn-link">
                Shop <ArrowRight size={13} />
              </Link>
            </div>
            {workspaces.map((w) => (
              <div key={w.organization_id} className="sam-row">
                <div>
                  <b style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--sam-forest)' }}>
                    {w.kind === 'shop' ? <Store size={15} /> : <Truck size={15} />}
                    {w.name}
                  </b>
                  <small>
                    {w.locality} · {w.role} ·{' '}
                    {(w.capabilities ?? [w.kind === 'shop' ? 'sell_retail' : 'sell_wholesale'])
                      .map((c) => c.replaceAll('_', ' '))
                      .join(', ')}
                  </small>
                </div>
                <Link
                  href={
                    w.kind === 'shop'
                      ? `/merchant?org=${encodeURIComponent(w.organization_id)}`
                      : `/supplier?org=${encodeURIComponent(w.organization_id)}`
                  }
                  className="conn-link"
                >
                  Open <ArrowRight size={13} />
                </Link>
              </div>
            ))}
          </div>
          <div className="sam-context-strip">
            <span>Commercial actions always stay separate from personal browsing.</span>
            <Link href="/procurement" className="conn-link">
              Open Trade desk <ArrowRight size={13} />
            </Link>
          </div>
        </section>
      </div>
    </main>
  )
}
