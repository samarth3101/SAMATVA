import { redirect } from 'next/navigation'
import { getAuthContext } from '../../lib/dal'
import { ConnectedShell } from '../components/connected-shell'
import { OnboardingForm } from '../components/onboarding-form'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function OnboardingPage() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/onboarding')

  return (
    <>
      <ConnectedShell
        active="onboarding"
        userId={auth.ctx.user.id}
        workspaces={auth.ctx.workspaces}
        preferredLanguage={auth.ctx.profile.preferred_language}
        preferenceVersion={auth.ctx.profile.preference_version}
        displayName={auth.ctx.profile.display_name}
      />
      <main className="sam-auth-layout" data-split="true">
        <OnboardingForm emailVerified={Boolean(auth.ctx.user.email_confirmed_at)} />
        <aside className="sam-auth-aside" aria-hidden="true" style={{ background: 'var(--sam-grad-retail)', alignContent: 'center', minHeight: 420, maxHeight: 540, position: 'sticky', top: 108 }}>
          <img src="/design/arcs.svg" alt="" width={360} height={240} style={{ opacity: 0.7 }} />
          <div className="sam-auth-aside-copy">
            <h2>One workspace, every capability you need.</h2>
            <p>Combine retail selling, private supplier procurement, wholesale distribution, or service enquiries without switching accounts.</p>
          </div>
        </aside>
      </main>
    </>
  )
}
