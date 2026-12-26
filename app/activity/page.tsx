import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowRight, Clock } from 'lucide-react'
import { getAuthContext, getUnifiedActivity } from '../../lib/dal'
import { ConnectedShell } from '../components/connected-shell'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

function formatIST(iso: string) {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

export default async function ActivityPage() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/activity')

  const activity = await getUnifiedActivity(auth.ctx)

  return (
    <>
      <ConnectedShell
        active="activity"
        workspaces={auth.ctx.workspaces}
        displayName={auth.ctx.profile.display_name}
      />
      <main className="container sam-page" style={{ maxWidth: 920 }}>
        <div>
          <span className="sam-eyebrow">CHRONOLOGICAL RECORD · IST</span>
          <h1 style={{ fontFamily: 'var(--sam-font-display)', fontSize: 'var(--sam-text-3xl)', color: 'var(--sam-forest)' }}>
            Activity &amp; approvals
          </h1>
          <p>
            Every order, availability enquiry, private procurement request and service quote you
            are authorized to see.
          </p>
        </div>

        <section className="sam-card">
          {activity.length === 0 ? (
            <div className="sam-empty">
              <Clock size={24} />
              <p>Nothing recorded yet.</p>
              <Link href="/explore" className="sam-btn-secondary">
                Explore catalogue
              </Link>
            </div>
          ) : (
            <div>
              {activity.map((item) => (
                <div key={item.id} className="sam-row">
                  <div>
                    <b style={{ display: 'block', color: 'var(--sam-forest)' }}>{item.title}</b>
                    <small>
                      {item.subtitle} · Responsible: <strong>{item.ownerLabel}</strong> ·{' '}
                      {formatIST(item.timestamp)} IST
                    </small>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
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
      </main>
    </>
  )
}
