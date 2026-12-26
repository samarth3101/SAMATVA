import { SignUpForm } from '../components/auth-forms'
import { SamatvaLogo } from '../components/design-primitives'

export const dynamic = 'force-dynamic'

export default function RegisterPage() {
  return (
    <>
      <header className="sam-auth-header">
        <SamatvaLogo href="/" variant="indigo" size={32} />
        <span className="conn-pill">Connected mode</span>
      </header>
      <main className="sam-auth-layout" data-split="true">
        <SignUpForm />
        <aside className="sam-auth-aside" aria-hidden="true">
          <img src="/design/pune.png" alt="" width={2172} height={724} />
          <div className="sam-auth-aside-scrim" />
          <div className="sam-auth-aside-copy">
            <h2>Start personally. Grow into any role.</h2>
            <p>Register once, verify your email, and create multi-capability shop, supplier or service workspaces whenever you need them.</p>
          </div>
        </aside>
      </main>
    </>
  )
}
