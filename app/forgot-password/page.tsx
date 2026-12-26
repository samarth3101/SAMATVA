import Link from 'next/link'
import { ForgotPasswordForm } from '../components/auth-forms'
import { SamatvaBrandMark } from '../components/design-primitives'

export const dynamic = 'force-dynamic'

export default function ForgotPasswordPage() {
  return (
    <>
      <header>
        <div className="container bar conn-bar">
          <Link href="/" className="logo" style={{ textDecoration: 'none', color: 'inherit' }}>
            <SamatvaBrandMark variant="indigo" size={34} />
            SAMATVA
          </Link>
          <span className="conn-pill">Account recovery</span>
        </div>
      </header>
      <main className="container auth-wrap">
        <ForgotPasswordForm />
      </main>
    </>
  )
}
