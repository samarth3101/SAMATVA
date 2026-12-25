import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getAuthContext } from '../../lib/dal'
import { safeInternalPath } from '../../lib/config'
import { SignInForm } from '../components/auth-forms'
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
        <header>
          <div className="container bar conn-bar">
            <Link href="/" className="logo" style={{ textDecoration: 'none', color: 'inherit' }}>
              <img src="/icon.svg" alt="" width="34" height="34" />
              SAMATVA
            </Link>
          </div>
        </header>
        <ServiceUnavailable reason={auth.reason} />
      </>
    )
  }

  if (auth.state === 'authenticated') {
    redirect(safeInternalPath(params.next, '/market'))
  }

  const banner = params.signed_out
    ? 'Signed out safely.'
    : params.error
      ? ERROR_MESSAGES[params.error] ?? 'Could not complete sign-in.'
      : undefined

  return (
    <>
      <header>
        <div className="container bar conn-bar">
          <Link href="/" className="logo" style={{ textDecoration: 'none', color: 'inherit' }}>
            <img src="/icon.svg" alt="" width="34" height="34" />
            SAMATVA
          </Link>
          <span className="conn-pill">Connected mode</span>
        </div>
      </header>
      <main className="container auth-wrap">
        <SignInForm next={params.next} banner={banner} />
      </main>
    </>
  )
}
