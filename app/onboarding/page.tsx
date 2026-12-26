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
        workspaces={auth.ctx.workspaces}
        preferredLanguage={auth.ctx.profile.preferred_language}
        preferenceVersion={auth.ctx.profile.preference_version}
        displayName={auth.ctx.profile.display_name}
      />
      <main className="container auth-wrap">
        <OnboardingForm emailVerified={Boolean(auth.ctx.user.email_confirmed_at)} />
      </main>
    </>
  )
}
