'use client'

import { BusinessBrief } from './business-brief'
import { DictateNote } from './voice-tools'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, RefreshCw, Truck } from 'lucide-react'
import { ConnectedShell } from './connected-shell'
import { DuskHero } from './design-primitives'
import { usePrivateRealtimeSync } from '../../lib/supabase/realtime'
import { formatPaise } from '../../lib/config'
import { receiptCatalogue } from '../../lib/receipt-display'
import type { SupplierClaimDTO, SupplierWorkspacePayload, WorkspaceDTO } from '../../lib/types'

function makeKey(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`
}

export function SupplierDashboard({
  userId,
  displayName,
  preferredLanguage,
  preferenceVersion,
  initialFocus,
  workspaces,
  initialData,
}: {
  userId?: string
  displayName: string
  preferredLanguage?: string
  preferenceVersion?: number
  initialFocus?: string
  workspaces: WorkspaceDTO[]
  initialData: SupplierWorkspacePayload
}) {
  const [data, setData] = useState(initialData)
  const catalogue = useMemo(() => receiptCatalogue(data.variants), [data.variants])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (!initialFocus) return
    const el = document.querySelector('[data-focused="true"]')
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [initialFocus, data.invoices.length, data.claims.length])

  const supplierOrgId = data.workspace.organization_id

  const activeOrgIdRef = useRef(supplierOrgId)
  activeOrgIdRef.current = supplierOrgId

  const refresh = useCallback(async () => {
    const requestedOrgId = supplierOrgId
    try {
      const res = await fetch(
        `/api/supplier/workspace?supplierOrgId=${encodeURIComponent(requestedOrgId)}`,
        { cache: 'no-store' },
      )
      if (!res.ok || activeOrgIdRef.current !== requestedOrgId) return
      const payload = (await res.json()) as SupplierWorkspacePayload
      if (activeOrgIdRef.current !== requestedOrgId) return
      setData(payload)
    } catch {
      // Offline state shown in pill
    }
  }, [supplierOrgId])

  const specs = useMemo(
    () => [{ topic: `supplier:${supplierOrgId}`, event: 'supplier_changed' }],
    [supplierOrgId],
  )
  const syncStatus = usePrivateRealtimeSync(specs, refresh, true)

  const openDuePaise = data.claims.reduce((s, c) => s + c.value_due_paise, 0)

  async function respondToLink(linkId: string, approve: boolean) {
    setError('')
    setNotice('')
    try {
      const res = await fetch('/api/links/respond', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ linkId, approve }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not update link.')
      setNotice(`Shop link updated to ${json.link.status}.`)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to respond to link.')
    }
  }

  return (
    <>
      <ConnectedShell
        active="supplier"
        userId={userId}
        workspaces={workspaces}
        activeWorkspaceId={supplierOrgId}
        actingMode="sell_wholesale"
        preferredLanguage={preferredLanguage}
        preferenceVersion={preferenceVersion}
        displayName={displayName}
        syncStatus={syncStatus}
      />
      <main className="p6-home-main">
        <DuskHero tone="retail">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
            <div style={{ display: 'grid', gap: 6 }}>
              <span className="sam-dusk-hero-meta">
                SUPPLIER WORKSPACE · {data.workspace.role.toUpperCase()}
              </span>
              <h1>{data.workspace.name}</h1>
              <p style={{ margin: 0, color: 'rgb(255 255 255 / 88%)', maxWidth: '58ch', fontSize: 15 }}>
                Explicitly shared purchase orders, invoices and discrepancy claims only. Buyer PII,
                retail prices and shop stock remain private.
              </p>
            </div>
            <button type="button" className="sam-btn-light" onClick={() => void refresh()}>
              <RefreshCw size={15} aria-hidden="true" /> Refresh
            </button>
          </div>
        </DuskHero>

        {['owner','manager'].includes(data.workspace.role) && <BusinessBrief key={supplierOrgId} org={supplierOrgId} />}
        <div className="conn-kpi-row">
          <div className="conn-kpi">
            <small>Linked shops</small>
            <b>{data.linkedShops.length}</b>
          </div>
          <div className="conn-kpi">
            <small>Shared invoices</small>
            <b>{data.invoices.length}</b>
          </div>
          <div className="conn-kpi">
            <small>Open claims</small>
            <b>{data.claims.filter((c) => c.outstanding_qty > 0).length}</b>
          </div>
          <div className="conn-kpi">
            <small>Outstanding value</small>
            <b>{formatPaise(openDuePaise)}</b>
          </div>
        </div>

        {error && (
          <p className="notice" role="alert" style={{ background: '#fbe8e4', color: '#8f2d18' }}>
            {error}
          </p>
        )}
        {notice && (
          <p className="notice" role="status" aria-live="polite">
            {notice}
          </p>
        )}

        <div className="conn-stack">
          <section className="panel">
            <h2 style={{ fontSize: 24, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Truck size={20} /> Shared discrepancy claims
            </h2>
            <p style={{ marginBottom: 12 }}>
              Acknowledgements record your commitment only. The shopkeeper must confirm physical
              arrival before shop inventory changes.
            </p>
            {!data.claims.length ? (
              <p>No discrepancy claims have been shared with {data.workspace.name}.</p>
            ) : (
              <div className="conn-stack">
                {data.claims.map((claim) => {
                  const isFocused = Boolean(
                    initialFocus && (claim.id === initialFocus || claim.invoice_id === initialFocus),
                  )
                  return (
                    <div
                      key={claim.id}
                      data-focused={isFocused ? 'true' : undefined}
                      style={
                        isFocused
                          ? { borderRadius: 18, outline: '2px solid var(--sam-forest, #143628)', outlineOffset: 2 }
                          : undefined
                      }
                    >
                      <SupplierClaimCard workspace={supplierOrgId}
                        claim={claim}
                      packLabel={catalogue.label(claim.sku)}
                        refresh={refresh}
                        setError={setError}
                        setNotice={setNotice}
                      />
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          <section className="panel">
            <h2 style={{ fontSize: 22 }}>Shared invoices</h2>
            {!data.invoices.length ? (
              <p>No shared invoices yet.</p>
            ) : (
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="sup-inv-caption"
                className="table-wrapper"
              >
                <table>
                  <caption id="sup-inv-caption">
                    Wholesale invoices explicitly shared by linked shops
                  </caption>
                  <thead>
                    <tr>
                      <th>Shop</th>
                      <th>PO → Invoice</th>
                      <th>Status</th>
                      <th>Total</th>
                      <th>Newly billed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.invoices.map((inv) => {
                      const isFocused = Boolean(
                        initialFocus &&
                          (inv.id === initialFocus ||
                            data.claims.some((c) => c.id === initialFocus && c.invoice_id === inv.id)),
                      )
                      return (
                        <tr
                          key={inv.id}
                          data-focused={isFocused ? 'true' : undefined}
                          style={
                            isFocused
                              ? { outline: '2px solid var(--sam-forest, #143628)', background: '#edf5f0' }
                              : undefined
                          }
                        >
                          <th>{inv.shop_name ?? 'Linked shop'}</th>
                          <td data-label="PO → Invoice">
                            {inv.po_number} → {inv.invoice_number}
                          </td>
                          <td data-label="Status">{inv.status}</td>
                          <td data-label="Total">{formatPaise(inv.total_paise)}</td>
                          <td data-label="Newly billed">{formatPaise(inv.newly_billed_paise)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel">
            <h2 style={{ fontSize: 22 }}>Linked shops &amp; requests</h2>
            <div className="conn-stack" style={{ marginTop: 10 }}>
              {data.links.length === 0 && (
                <p>No shop relationships yet. Shops or suppliers can request a link below.</p>
              )}
              {data.links.map((link) => (
                <div
                  key={link.link_id}
                  className="conn-card-head"
                  style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}
                >
                  <div>
                    <b>{link.shop_name}</b>
                    <small>
                      {link.shop_locality} · status: <strong>{link.status}</strong>
                      {link.requested_by_kind
                        ? ` · requested by ${link.requested_by_kind}`
                        : ''}
                    </small>
                  </div>
                  {link.status === 'pending' && link.requested_by_kind === 'shop' && (
                    <div className="conn-chip-row">
                      <button
                        type="button"
                        className="primary"
                        onClick={() => void respondToLink(link.link_id, true)}
                      >
                        Approve link
                      </button>
                      <button
                        type="button"
                        className="conn-danger"
                        onClick={() => void respondToLink(link.link_id, false)}
                      >
                        Decline
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      </main>
    </>
  )
}

function SupplierClaimCard({
  workspace,
  packLabel,
  claim,
  refresh,
  setError,
  setNotice,
}: {
  packLabel: string
  workspace:string
  claim: SupplierClaimDTO
  refresh: () => Promise<void>
  setError: (s: string) => void
  setNotice: (s: string) => void
}) {
  const pendingReplyRef = useRef<{ sig: string; key: string } | null>(null)
  const [promisedQty, setPromisedQty] = useState(String(claim.outstanding_qty))
  const [promisedDate, setPromisedDate] = useState('')
  const [note, setNote] = useState('')
  const [correctionQty, setCorrectionQty] = useState(String(claim.billed_qty))
  const [busy, setBusy] = useState(false)

  async function reply(action: 'acknowledge' | 'propose_correction') {
    setBusy(true)
    setError('')
    const core = {
      claimId: claim.id,
      expectedVersion: claim.version,
      action,
      promisedQty: action === 'acknowledge' ? Number(promisedQty) : undefined,
      promisedDate: action === 'acknowledge' && promisedDate ? promisedDate : undefined,
      correctionQty: action === 'propose_correction' ? Number(correctionQty) : undefined,
      note: note.trim(),
    }
    const sig = JSON.stringify(core)
    const idempotencyKey =
      pendingReplyRef.current?.sig === sig
        ? pendingReplyRef.current.key
        : makeKey(`sup-${action}`)
    pendingReplyRef.current = { sig, key: idempotencyKey }
    try {
      const res = await fetch('/api/supplier/claims/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...core, idempotencyKey }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not submit response.')
      pendingReplyRef.current = null
      setNotice(
        action === 'acknowledge'
          ? `Acknowledged ${promisedQty} packs due on ${claim.invoice_number}.`
          : `Proposed correction on ${claim.invoice_number}.`,
      )
      setNote('')
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Reply failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <article style={{ borderRadius: 16 }}>
      <div className="conn-card-head">
        <div>
          <b>
            {claim.shop_name ?? 'Linked shop'} · {claim.po_number} → {claim.invoice_number}
          </b>
          <small>
            {packLabel} · Billed {claim.billed_qty}, Received {claim.received_qty ?? '—'},{' '}
            Outstanding: <strong>{claim.outstanding_qty}</strong>
          </small>
        </div>
        <span className={`conn-chip ${claim.status === 'closed' ? 'ok' : 'warn'}`}>
          {claim.status} ·{' '}
          {claim.status === 'closed' && claim.allocations.length > 0
            ? `Resolved ${formatPaise(
                claim.allocations.reduce((sum, a) => sum + a.allocated_qty, 0) * claim.unit_rate_paise,
              )} (${claim.allocations.reduce((sum, a) => sum + a.allocated_qty, 0)} replaced)`
            : formatPaise(claim.value_due_paise)}
        </span>
      </div>

      {(claim.supplier_note || claim.supplier_promised_qty !== null) && (
        <p style={{ marginTop: 6, fontSize: 13 }}>
          {claim.supplier_note ? `Last note: ${claim.supplier_note}` : 'Acknowledged'}
          {claim.supplier_promised_qty !== null
            ? ` (promised ${claim.supplier_promised_qty})`
            : ''}
        </p>
      )}

      {claim.outstanding_qty > 0 && claim.status !== 'closed' && (
        <>
          <div className="conn-inline-form">
            <label style={{ maxWidth: 130 }}>
              Promised qty
              <input
                inputMode="numeric"
                value={promisedQty}
                onChange={(e) => setPromisedQty(e.target.value)}
              />
            </label>
            <label style={{ maxWidth: 160 }}>
              ETA date (optional)
              <input
                type="date"
                value={promisedDate}
                onChange={(e) => setPromisedDate(e.target.value)}
              />
            </label>
            <label>
              Note
              <input
                value={note}
                placeholder="e.g. Sending 2 bottles on next truck"
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <DictateNote key={claim.version} workspace={workspace} value={note} disabled={busy} onApply={setNote} />
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void reply('acknowledge')}
            >
              <Check size={15} /> Acknowledge shortage
            </button>
          </div>
          <details style={{ marginTop: 8 }}>
            <summary style={{ fontSize: 13 }}>Propose correction instead</summary>
            <div className="conn-inline-form">
              <label style={{ maxWidth: 140 }}>
                Proposed qty
                <input
                  inputMode="numeric"
                  value={correctionQty}
                  onChange={(e) => setCorrectionQty(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="outline"
                disabled={busy}
                onClick={() => void reply('propose_correction')}
              >
                Propose correction
              </button>
            </div>
          </details>
        </>
      )}

      {claim.allocations.length > 0 && (
        <small style={{ marginTop: 8 }}>
          Allocations:{' '}
          {claim.allocations
            .map((a) => `${a.allocated_qty} (${a.allocation_type})`)
            .join(', ')}
        </small>
      )}
    </article>
  )
}
