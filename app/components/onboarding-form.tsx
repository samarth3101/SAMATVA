'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

export function OnboardingForm({ emailVerified }: { emailVerified: boolean }) {
  const router = useRouter()
  const [kind, setKind] = useState<'shop' | 'supplier'>('shop')
  const [name, setName] = useState('')
  const [locality, setLocality] = useState('Kothrud, Pune')
  const [deliveryWindowLabel, setDeliveryWindowLabel] = useState('2–4 pm')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          name,
          locality,
          deliveryWindowLabel: kind === 'shop' ? deliveryWindowLabel : undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not create workspace.')
      const orgId = data.workspace.organization_id as string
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
    <section className="auth-card">
      <div>
        <div className="eyebrow">BUSINESS ONBOARDING</div>
        <h1>Create workspace</h1>
        <p>
          Opens a brand-new isolated business where you are the owner. This never grants access to
          another existing shop or supplier.
        </p>
      </div>
      {!emailVerified && (
        <p className="auth-error" role="alert">
          Verify your email in Mailpit before creating a business workspace.
        </p>
      )}
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <form className="auth-form" onSubmit={(e) => void submit(e)}>
        <label className="auth-field" htmlFor="org-kind">
          Business type
          <select
            id="org-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as 'shop' | 'supplier')}
          >
            <option value="shop">Neighbourhood shop (kirana)</option>
            <option value="supplier">Wholesaler / supplier</option>
          </select>
        </label>
        <label className="auth-field" htmlFor="org-name">
          Business name
          <input
            id="org-name"
            required
            minLength={2}
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={kind === 'shop' ? 'e.g. Anand Kirana' : 'e.g. Sahyadri Foods'}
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
        {kind === 'shop' && (
          <label className="auth-field" htmlFor="org-window">
            Default shared-delivery window
            <input
              id="org-window"
              value={deliveryWindowLabel}
              maxLength={60}
              onChange={(e) => setDeliveryWindowLabel(e.target.value)}
            />
          </label>
        )}
        <button className="primary" type="submit" disabled={busy || !emailVerified}>
          {busy ? 'Creating…' : `Create ${kind} workspace`}
        </button>
      </form>
    </section>
  )
}
