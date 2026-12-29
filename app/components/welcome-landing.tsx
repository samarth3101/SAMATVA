import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { SamatvaLogo } from './design-primitives'

export function WelcomeLanding({ isSignedIn }: { isSignedIn: boolean }) {
  return (
    <main className="sam-welcome-shell">
      <div className="sam-welcome-hero">
        <div className="sam-welcome-scene">
          <img
            src="/design/pune.png"
            alt="Pune neighbourhood market at dusk"
            width={2172}
            height={724}
            fetchPriority="high"
          />
        </div>
        <div className="sam-welcome-nav">
          <SamatvaLogo href="/" variant="indigo" size={34} />
        </div>
        <div className="sam-welcome-hero-content">
          <h1>One place to buy, sell and supply.</h1>
          <p>We connect you with the customers, suppliers and services you need to grow.</p>
          <Link href={isSignedIn ? '/home' : '/login?next=/home'} className="sam-btn-light">
            Experience <ArrowRight size={17} aria-hidden="true" />
          </Link>
          <Link href="/world" prefetch={false} className="sam-world-link">Explore SAMATVA World</Link>
        </div>
      </div>

      <div className="sam-welcome-perspectives">
        <section>
          <h2>Personal &amp; local orders</h2>
          <p>Compare local shops and request goods and services together.</p>
        </section>
        <section>
          <h2>Shops &amp; receiving</h2>
          <p>Track stock, source what’s missing and check deliveries against orders.</p>
        </section>
        <section>
          <h2>Distributors &amp; services</h2>
          <p>Quote by the pack or by the job and keep customer details private.</p>
        </section>
      </div>
    </main>
  )
}
