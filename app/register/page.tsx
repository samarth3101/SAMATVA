import Link from 'next/link'
import { SignUpForm } from '../components/auth-forms'

export const dynamic = 'force-dynamic'

export default function RegisterPage() {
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
        <SignUpForm />
      </main>
    </>
  )
}
