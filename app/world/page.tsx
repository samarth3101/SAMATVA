import { SamatvaLogo } from '../components/design-primitives'
import World from './world'
import './world.css'

export const metadata = {
  title: 'SAMATVA World · Pune',
  description: 'Explore a fictional Pune economy and follow a purchase across different businesses.',
}
export default function WorldPage() {
  return (
    <main className="sw">
      <header>
        <SamatvaLogo href="/" />
        <div>
          <a href="#plans">Plans</a>
          <a href="/home" className="sw-outline">
            Open app ↗
          </a>
        </div>
      </header>
      <section className="sw-hero">
        <span>Pune region · Synthetic demo</span>
        <h1>SAMATVA World</h1>
        <p>
          Follow an order through the local economy. Step into each role and see what changes when a delivery
          falls short.
        </p>
      </section>
      <World />
      <footer>
        Fictional people, businesses and prices. Changes stay in this tab. No real orders, payments or AI
        calls.
      </footer>
    </main>
  )
}
