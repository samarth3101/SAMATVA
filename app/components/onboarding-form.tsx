'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { OrgCapability } from '../../lib/types'

const CAPABILITY_OPTIONS: { id: OrgCapability; label: string; desc: string }[] = [
  { id: 'buy', label: 'Buy goods & services', desc: 'Source products or book services as a business' },
  { id: 'sell_retail', label: 'Sell retail to customers', desc: 'Publish retail offers, manage stock & delivery slots' },
  { id: 'procure', label: 'Procure from suppliers', desc: 'Raise private restock requests, approve quotes & receive stock' },
  { id: 'sell_wholesale', label: 'Sell wholesale / distribute', desc: 'Receive procurement requests, quote cartons & settle claims' },
  { id: 'service_provider', label: 'Provide services', desc: 'Publish quote-based services with zero physical stock entries' },
]

export function OnboardingForm({ emailVerified }: { emailVerified: boolean }) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [locality, setLocality] = useState('Kothrud, Pune')
  const [deliveryWindowLabel, setDeliveryWindowLabel] = useState('2–4 pm')
  const [capabilities, setCapabilities] = useState<OrgCapability[]>(['buy', 'sell_retail', 'procure'])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function toggleCap(cap: OrgCapability) {
    setCapabilities((prev) =>
      prev.includes(cap) ? prev.filter((c) => c !== cap) : [...prev, cap],
    )
  }

  const isShopSide =
    capabilities.includes('sell_retail') ||
    capabilities.includes('procure') ||
    capabilities.includes('service_provider')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!capabilities.length) {
      setError('Select at least one business capability.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/workspaces/v2', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          locality,
          capabilities,
          deliveryWindowLabel: isShopSide ? deliveryWindowLabel : undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not create workspace.')
      const orgId = data.workspace.organization_id as string
      const kind = data.workspace.kind as 'shop' | 'supplier'
      router.push(
        kind === 'shop'
          ? `/merchant?org=${encodeURIComponent(orgId)}`
          : `/supplier?org=${encodeURIComponent(orgId)}`,
      )
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create workspace.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="auth-card sam-fade-in" style={{ width: 'min(540px, 100%)' }}>
      <div>
        <div className="eyebrow">BUSINESS SETUP</div>
        <h1>Start a business</h1>
        <p>
          One identity can run multiple businesses and combine buying, selling, procuring,
          distributing and service capabilities.
        </p>
      </div>
      {!emailVerified && (
        <p className="auth-error" role="alert">
          Verify your email before creating a business workspace.
        </p>
      )}
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <form className="auth-form" onSubmit={(e) => void submit(e)}>
        <label className="auth-field" htmlFor="org-name">
          Business name
          <input
            id="org-name"
            required
            minLength={2}
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Kiran Stationery or Sahyadri Kitchen"
          />
        </label>
        <label className="auth-field" htmlFor="org-locality">
          Locality / city
          <input
            id="org-locality"
            required
            minLength={2}
            maxLength={120}
            value={locality}
            onChange={(e) => setLocality(e.target.value)}
          />
        </label>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 8 }}>
          <legend style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 6, color: 'var(--sam-ink)' }}>
            How do you work?
          </legend>
          <div className="sam-checkbox-grid">
            {CAPABILITY_OPTIONS.map((opt) => (
              <label key={opt.id} className="sam-checkbox-card" style={{ borderRadius: 16 }}>
                <input
                  type="checkbox"
                  checked={capabilities.includes(opt.id)}
                  onChange={() => toggleCap(opt.id)}
                />
                <span>
                  <strong style={{ display: 'block', fontSize: 14, color: 'var(--sam-ink)' }}>
                    {opt.label}
                  </strong>
                  <small style={{ color: 'var(--sam-ink-muted)' }}>{opt.desc}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {isShopSide && (
          <label className="auth-field" htmlFor="org-window">
            Default fulfilment window
            <input
              id="org-window"
              value={deliveryWindowLabel}
              onChange={(e) => setDeliveryWindowLabel(e.target.value)}
              placeholder="2–4 pm"
            />
          </label>
        )}
        <button type="submit" className="sam-pill-dark" style={{ width: '100%' }} disabled={busy || !emailVerified}>
          {busy ? 'Creating workspace…' : 'Create verified workspace'}
        </button>
      </form>
    </section>
  )
}
