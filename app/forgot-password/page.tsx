import Link from 'next/link'
import { ForgotPasswordForm } from '../components/auth-forms'

export const dynamic = 'force-dynamic'

export default function ForgotPasswordPage() {
  return (
    <>
      <header>
        <div className="container bar conn-bar">
          <Link href="/" className="logo" style={{ textDecoration: 'none', color: 'inherit' }}>
            <img src="/icon.svg" alt="" width="34" height="34" />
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
