'use client'
import { useRef, useState } from 'react'
import Link from 'next/link'
import { ChartNoAxesColumn, RefreshCw } from 'lucide-react'

type View = {
  token?: string
  expires?: string
  report: {
    asOf: string
    supplier: boolean
    enquiries: number
    quotes: number
    restocking: number
    outstanding: number
    demand: Array<{ product: string; pack: string; requested: number; available: number }>
  }
}
export function BusinessBrief({ org }: { org: string }) {
  const [view, setView] = useState<View>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const seq = useRef(0)
  async function load(action: 'read' | 'issue' | 'revoke') {
    const id = ++seq.current
    setBusy(true)
    setError(false)
    try {
      const res = await fetch('/api/brief', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ org, action }),
      })
      if (!res.ok) throw Error()
      const next = await res.json()
      if (id === seq.current) setView(next)
    } catch {
      if (id === seq.current) {
        setError(true)
        setView(undefined)
      }
    } finally {
      if (id === seq.current) setBusy(false)
    }
  }
  const r = view?.report
  return (
    <details
      className="sam-brief"
      onToggle={(e) => {
        if (e.currentTarget.open) void load('read')
        else {
          seq.current++
          setView(undefined)
          setBusy(false)
        }
      }}
    >
      <summary>
        <ChartNoAxesColumn size={17} />
        Business brief
      </summary>
      <div aria-busy={busy}>
        {error && <p role="alert">Couldn’t check this workspace. Refresh to check access.</p>}
        {busy && !r && <p role="status">Checking your workspace…</p>}
        {r && (
          <>
            <p>
              {r.enquiries} open {r.supplier ? 'requests' : 'enquiries'} · {r.quotes} active quotes ·{' '}
              {r.restocking} pending orders · {r.outstanding} replacement units due
            </p>
            {!r.supplier && (
              <>
                <h3>Demand above available stock</h3>
                <p>Open enquiries from the last 7 days</p>
                {r.demand.length ? (
                  r.demand.map((d, i) => (
                    <p key={i}>
                      <strong>
                        {d.product} · {d.pack}
                      </strong>{' '}
                      — {d.requested} requested, {d.available} available
                    </p>
                  ))
                ) : (
                  <p>No shortfalls in these enquiries.</p>
                )}
              </>
            )}
            <div className="sam-row">
              <Link className="conn-link" href="/activity">
                View tasks →
              </Link>
              <Link className="conn-link" href="/procurement">
                Review procurement →
              </Link>
            </div>
          </>
        )}
        <button type="button" className="sam-quiet" disabled={busy} onClick={() => load('read')}>
          <RefreshCw size={14} />
          Refresh {r && '· ' + new Date(r.asOf).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </button>
        {view && (
          <details
            onToggle={(e) => {
              if (!e.currentTarget.open) setView((v) => v && { ...v, token: undefined })
            }}
          >
            <summary>Connect Cowork</summary>
            <p>
              Read-only access to these totals and product shortfalls for 7 days. Only share the key with a trusted
              MCP client. Creating another key replaces yours for this workspace.
            </p>
            <p>
              Endpoint <code>{window.location.origin}/api/cowork</code>
            </p>
            {view.token && (
              <label>
                Bearer key · copy now, shown once
                <textarea readOnly autoComplete="off" onFocus={(e) => e.target.select()} value={view.token} />
              </label>
            )}
            {view.expires && <p>Expires {new Date(view.expires).toLocaleString()}</p>}
            <div className="sam-row">
              <button type="button" className="sam-quiet" disabled={busy} onClick={() => load('issue')}>
                {view.expires ? 'Replace key' : 'Create read-only key'}
              </button>
              {view.expires && (
                <button type="button" className="sam-quiet" disabled={busy} onClick={() => load('revoke')}>
                  Revoke access
                </button>
              )}
            </div>
          </details>
        )}
      </div>
    </details>
  )
}
