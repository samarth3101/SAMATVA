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
        preferredLanguage={profile.preferred_language}
        preferenceVersion={profile.preference_version}
        displayName={profile.display_name}
      />
      <main className="container sam-page" style={{ maxWidth: 840 }}>
        <div className="sam-card-head">
          <div>
            <span className="sam-eyebrow">ACCOUNT &amp; ACCESS</span>
            <h1 style={{ fontFamily: 'var(--sam-font-display)', fontSize: 'var(--sam-text-3xl)', color: 'var(--sam-forest)' }}>
              {profile.display_name}
            </h1>
            <p>
              {user.email} ·{' '}
              {user.email_confirmed_at ? 'Email verified' : 'Email verification pending'}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <form action={signOutAction} style={{ width: 'auto', margin: 0, padding: 0, background: 'none', boxShadow: 'none' }}>
              <button type="submit" className="sam-btn-secondary">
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

        <section className="sam-card">
          <div className="sam-card-head">
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={20} /> Verified memberships &amp; capabilities
            </h2>
            <Link href="/onboarding" className="sam-btn-secondary">
              Create new business
            </Link>
          </div>
          <p style={{ fontSize: 14 }}>
            Your business permissions and capabilities are loaded directly from Postgres
            memberships, never from browser storage or editable signup metadata.
          </p>
          <div>
            <div className="sam-row">
              <div>
                <b style={{ display: 'block', color: 'var(--sam-forest)' }}>Personal workspace</b>
                <small>Private shopping, enquiries &amp; service bookings · always separated from business funds</small>
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <Link href="/home" className="conn-link">
                  Home <ArrowRight size={14} />
                </Link>
                <Link href="/market" className="conn-link">
                  Market <ArrowRight size={14} />
                </Link>
              </div>
            </div>
            {workspaces.map((w) => (
              <div key={w.organization_id} className="sam-row">
                <div>
                  <b style={{ display: 'block', color: 'var(--sam-forest)' }}>{w.name}</b>
                  <small>
                    {w.kind === 'shop' ? 'Business' : 'Supplier / wholesaler'} · {w.locality} · role:{' '}
                    <strong>{w.role}</strong> · capabilities:{' '}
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
                  Open workspace <ArrowRight size={14} />
                </Link>
              </div>
            ))}
          </div>
        </section>

        <section className="sam-card">
          <h2>Separate offline sample mode</h2>
          <p style={{ fontSize: 14 }}>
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
