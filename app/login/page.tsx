import { redirect } from 'next/navigation'
import { evaluatorGuestsEnabled, evaluatorPreviewEnabled } from '../../lib/evaluator-preview'
import { getAuthContext } from '../../lib/dal'
import { safeInternalPath } from '../../lib/config'
import { SignInForm } from '../components/auth-forms'
import { AuthScreen, SamatvaLogo } from '../components/design-primitives'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

const ERROR_MESSAGES: Record<string, string> = {
  missing_code: 'Verification link is missing its code. Request a new link.',
  auth_callback_failed: 'Verification link could not be validated or has expired.',
  invalid_verification_link: 'Verification link is invalid.',
  verification_expired: 'Verification link expired. Request a new email.',
  service_unavailable: 'Authentication service is unavailable.',
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; signed_out?: string; scan?: string }>
}) {
  const params = await searchParams
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') {
    return (
      <>
        <header className="sam-auth-header">
          <SamatvaLogo href="/" variant="indigo" size={32} />
        </header>
        <ServiceUnavailable reason={auth.reason} />
      </>
    )
  }

  if (auth.state === 'authenticated') {
    redirect(safeInternalPath(params.next))
  }

  const banner =
    params.scan === 'ended' && params.next === '/scan'
      ? 'Your guest scan has ended. Sign in or create an account to scan again.'
      : params.signed_out
        ? 'Signed out safely.'
        : params.error
          ? (ERROR_MESSAGES[params.error] ?? 'Could not complete sign-in.')
          : undefined

  return (
    <AuthScreen>
      <SignInForm
        next={params.next}
        banner={banner}
        evaluatorEnabled={evaluatorPreviewEnabled()}
        guestEnabled={evaluatorGuestsEnabled()}
      />
    </AuthScreen>
  )
}
