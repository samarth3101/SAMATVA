import { ResetPasswordForm } from '../components/auth-forms'
import { SamatvaLogo } from '../components/design-primitives'

export const dynamic = 'force-dynamic'

export default function ResetPasswordPage() {
  return (
    <>
      <header className="sam-auth-header">
        <SamatvaLogo href="/" variant="indigo" size={32} />
        <span className="conn-pill">Account recovery</span>
      </header>
      <main className="sam-auth-layout" data-split="true">
        <ResetPasswordForm />
        <aside className="sam-auth-aside" aria-hidden="true">
          <img src="/design/pune.png" alt="" width={2172} height={724} />
          <div className="sam-auth-aside-scrim" />
          <div className="sam-auth-aside-copy">
            <h2>Set a fresh password.</h2>
            <p>Your recovery session updates your password directly through Supabase Auth.</p>
          </div>
        </aside>
      </main>
    </>
  )
}
