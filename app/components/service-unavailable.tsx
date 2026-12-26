import Link from 'next/link'
import { AlertTriangle } from 'lucide-react'

export function ServiceUnavailable({ reason }: { reason: string }) {
  return (
    <main className="sam-auth-layout">
      <section className="auth-card" role="alert">
        <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <AlertTriangle size={28} color="var(--sam-err)" aria-hidden="true" />
          Can’t open your workspace
        </h1>
        <p>{reason}</p>
        <div className="auth-links">
          <a href="/home" className="conn-link">Try again</a>
          <Link href="/" className="conn-link">Back to SAMATVA</Link>
        </div>
      </section>
    </main>
  )
}
