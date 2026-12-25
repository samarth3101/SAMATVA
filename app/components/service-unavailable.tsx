import Link from 'next/link'
import { AlertTriangle, ArrowRight } from 'lucide-react'

export function ServiceUnavailable({ reason }: { reason: string }) {
  return (
    <main className="container auth-wrap">
      <section className="auth-card" role="alert">
        <div className="eyebrow">CONNECTED MODE UNAVAILABLE</div>
        <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <AlertTriangle size={28} />
          Database offline
        </h1>
        <p>{reason}</p>
        <p>
          Connected mode never falls back to browser demo inventory. Start local Supabase and reload,
          or open the separate labelled sample demo.
        </p>
        <div className="auth-links">
          <Link href="/login" className="conn-link">
            Retry sign in
          </Link>
          <Link href="/" className="conn-link">
            Open sample mode <ArrowRight size={15} />
          </Link>
        </div>
      </section>
    </main>
  )
}
