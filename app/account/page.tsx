import { SamplePlan } from '../components/sample-market'
import { evaluatorGuestsEnabled } from '../../lib/evaluator-preview'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowRight, Globe, LockKeyhole, LogOut, ShieldCheck } from 'lucide-react'
import { getAuthContext } from '../../lib/dal'
import { langShortLabel, normalizeLang } from '../../lib/i18n'
import { signOutAction, signOutAllAction } from '../actions/auth'
import { ConnectedShell } from '../components/connected-shell'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function AccountPage() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/account')

  const { user, profile, workspaces } = auth.ctx
  const lang = normalizeLang(profile.preferred_language)

  return (
    <>
      <ConnectedShell
        active="account"
        userId={user.id}
        workspaces={workspaces}
        preferredLanguage={profile.preferred_language}
        preferenceVersion={profile.preference_version}
        displayName={profile.display_name}
      />
      <main className="p6-home-main" style={{ maxWidth: 920 }}>
        <div className="sam-card-head" style={{ alignItems: 'flex-end' }}>
          <div>
            <span className="sam-eyebrow" style={{ color: 'var(--sam-indigo)' }}>One identity</span>
            <h1 className="p6-home-title" style={{ marginTop: 4 }}>
              {profile.display_name}
            </h1>
            <p style={{ margin: '4px 0 0', fontSize: 14.5, color: 'var(--sam-ink-secondary)' }}>
              {user.is_anonymous ? 'Guest session' : user.email} ·{' '}
              <span className="sam-status-pill" data-tone={user.email_confirmed_at ? 'leaf' : 'clay'}>
                {user.is_anonymous ? 'Sample data only' : user.email_confirmed_at ? 'Email verified' : 'Verification pending'}
              </span>
            </p>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Link href="/bookings" prefetch={false} className="sam-pill-outline">Bookings</Link>
            <form action={signOutAction} style={{ width: 'auto', margin: 0, padding: 0, background: 'none', boxShadow: 'none' }}>
              <button type="submit" className="sam-pill-outline">
                <LogOut size={15} aria-hidden="true" /> Sign out
              </button>
            </form>
            <form action={signOutAllAction} style={{ width: 'auto', margin: 0, padding: 0, background: 'none', boxShadow: 'none' }}>
              <button type="submit" className="conn-danger">
                Sign out all devices
              </button>
            </form>
          </div>
        </div>

        {user.is_anonymous && evaluatorGuestsEnabled() && <SamplePlan />}
        <section className="sam-card" id="workspaces">
          <div className="sam-card-head">
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <ShieldCheck size={20} color="var(--sam-indigo)" aria-hidden="true" /> Verified memberships &amp; workspaces
            </h2>
            <Link href="/onboarding" className="sam-pill-dark" style={{ minHeight: 42, fontSize: 13.5 }}>
              Create business
            </Link>
          </div>
          <p style={{ fontSize: 14, margin: 0, color: 'var(--sam-ink-secondary)' }}>
            Permissions and capabilities load directly from Postgres memberships, never from browser storage or editable signup metadata.
          </p>
          <div>
            <div className="sam-row">
              <div>
                <b style={{ display: 'block', color: 'var(--sam-ink)' }}>Personal workspace</b>
                <small style={{ color: 'var(--sam-ink-muted)' }}>
                  Private shopping, enquiries &amp; service bookings · always separated from business funds
                </small>
              </div>
              <div style={{ display: 'flex', gap: 12 }}>
                <Link href="/home" className="conn-link">
                  Home <ArrowRight size={14} aria-hidden="true" />
                </Link>
                <Link href="/market" className="conn-link">
                  Grocery basket <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </div>
            </div>
            {workspaces.map((w) => (
              <div key={w.organization_id} className="sam-row">
                <div>
                  <b style={{ display: 'block', color: 'var(--sam-ink)' }}>{w.name}</b>
                  <small style={{ color: 'var(--sam-ink-muted)' }}>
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
                  Open workspace <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </div>
            ))}
          </div>
        </section>

        <div className="sam-grid-2">
          <section className="sam-card">
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <Globe size={19} color="var(--sam-indigo)" aria-hidden="true" /> Language
            </h2>
            <p style={{ margin: 0, fontSize: 14, color: 'var(--sam-ink-secondary)' }}>
              Active language: <strong>{langShortLabel(lang)}</strong>. Switch EN / हिं / मर in the top bar anytime; your choice persists with your workspace context.
            </p>
          </section>

          <section className="sam-card">
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <LockKeyhole size={19} color="var(--sam-indigo)" aria-hidden="true" /> Your data, your call
            </h2>
            <p style={{ margin: 0, fontSize: 14, color: 'var(--sam-ink-secondary)' }}>
              Microphone recording only begins after you tap Speak and grant browser permission. Clips stay local for preview until you explicitly choose Use recording.
            </p>
          </section>
        </div>
      </main>
    </>
  )
}
