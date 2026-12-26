import { redirect } from 'next/navigation'
import { evaluatorPreviewEnabled } from '../../lib/evaluator-preview'
import { getAuthContext } from '../../lib/dal'
import { safeInternalPath } from '../../lib/config'
import { SignInForm } from '../components/auth-forms'
import { SamatvaLogo } from '../components/design-primitives'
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
  searchParams: Promise<{ next?: string; error?: string; signed_out?: string }>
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

  const banner = params.signed_out
    ? 'Signed out safely.'
    : params.error
      ? ERROR_MESSAGES[params.error] ?? 'Could not complete sign-in.'
      : undefined

  return (
    <>
      <header className="sam-auth-header">
        <SamatvaLogo href="/" variant="indigo" size={32} />
      </header>
      <main className="sam-auth-layout" data-split="true">
        <SignInForm next={params.next} banner={banner} evaluatorEnabled={evaluatorPreviewEnabled()} />
        <aside className="sam-auth-aside" aria-hidden="true">
          <img src="/design/pune.png" alt="" width={2172} height={724} />
          <div className="sam-auth-aside-scrim" />
          <div className="sam-auth-aside-copy">
            <h2>One identity across every workspace.</h2>
            <p>Shop for yourself, run a business or supply one. Switch between them with a single account.</p>
          </div>
        </aside>
      </main>
    </>
  )
}
