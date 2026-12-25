import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowRight, LogOut, ShieldCheck } from 'lucide-react'
import { getAuthContext } from '../../lib/dal'
import { signOutAction, signOutAllAction } from '../actions/auth'
import { ConnectedShell } from '../components/connected-shell'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function AccountPage() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/account')

  const { user, profile, workspaces } = auth.ctx

  return (
    <>
      <ConnectedShell
        active="account"
        workspaces={workspaces}
        displayName={profile.display_name}
      />
      <main className="container" style={{ maxWidth: 820, paddingTop: 28 }}>
        <div className="conn-header-band">
          <div>
            <div className="eyebrow">ACCOUNT &amp; ACCESS</div>
            <h1>{profile.display_name}</h1>
            <p>
              {user.email} ·{' '}
              {user.email_confirmed_at ? 'Email verified' : 'Email verification pending'}
            </p>
          </div>
          <div className="conn-chip-row">
            <form action={signOutAction} style={{ width: 'auto', margin: 0, padding: 0, background: 'none', boxShadow: 'none' }}>
              <button type="submit" className="outline">
                <LogOut size={15} /> Sign out
              </button>
            </form>
            <form action={signOutAllAction} style={{ width: 'auto', margin: 0, padding: 0, background: 'none', boxShadow: 'none' }}>
              <button type="submit" className="conn-danger">
                Sign out all devices
              </button>
            </form>
          </div>
        </div>

        <section className="panel" style={{ marginBottom: 18 }}>
          <div className="conn-card-head">
            <h2 style={{ fontSize: 24, display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={20} /> Verified memberships
            </h2>
            <Link href="/onboarding" className="outline" style={{ textDecoration: 'none' }}>
              Create new business
            </Link>
          </div>
          <p style={{ marginBottom: 14 }}>
            Your business permissions are loaded directly from Postgres memberships, never from
            browser storage or editable signup metadata.
          </p>
          <div className="conn-stack">
            <div className="ticket" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              <div className="conn-card-head">
                <div>
                  <b>Buyer profile</b>
                  <small>Personal shopping workspace · browse availability &amp; own orders</small>
                </div>
                <Link href="/market" className="conn-link">
                  Open market <ArrowRight size={14} />
                </Link>
              </div>
            </div>
            {workspaces.map((w) => (
              <div
                key={w.organization_id}
                className="ticket"
                style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}
              >
                <div className="conn-card-head">
                  <div>
                    <b>{w.name}</b>
                    <small>
                      {w.kind === 'shop' ? 'Neighbourhood shop' : 'Supplier / wholesaler'} ·{' '}
                      {w.locality} · role: <strong>{w.role}</strong>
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
                    Open workspace <ArrowRight size={14} />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="panel">
          <h2 style={{ fontSize: 22 }}>Sample mode</h2>
          <p style={{ margin: '8px 0 12px' }}>
            The offline localStorage demo remains completely separate and never imports stock into
            Postgres.
          </p>
          <Link href="/" className="conn-link">
            Open separate sample mode <ArrowRight size={14} />
          </Link>
        </section>
      </main>
    </>
  )
}
