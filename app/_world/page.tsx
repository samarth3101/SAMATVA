import { SamatvaLogo } from '../components/design-primitives'
import World from './world'
import './world.css'

export const metadata = {
  robots: { index: false, follow: false },
  title: 'SAMATVA World · Pune',
  description: 'Explore a fictional Pune economy and follow a purchase across different businesses.',
}
export default function WorldPage() {
  return (
    <main className="sw">
      <header>
        <SamatvaLogo href="/world" />
        <div>
          <a href="#plans">Plans</a>
        </div>
      </header>
      <section className="sw-hero">
        <span>Engineering · Pune simulation</span>
        <h1>SAMATVA World</h1>
        <p>
          Follow an order through the local economy. Step into each role and see what changes when a delivery
          falls short.
        </p>
      </section>
      <World />
      <footer>
        Fictional people, businesses and prices. Requests stay in this tab. Ask Sam checks fictional listings with no paid AI, real orders or payments.
      </footer>
    </main>
  )
}
