import Link from 'next/link'
import { footerDirectory } from '../info/topics'
import Image from 'next/image'
import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Building2,
  Check,
  House,
  Plus,
  SlidersHorizontal,
  Store,
} from 'lucide-react'
import { SamatvaBrandMark, SamatvaLogo } from './design-primitives'
import '@fontsource/fraunces/latin-300-italic.css'
import s from './welcome.module.css'

const offers = [
  'Local shopping',
  'Service bookings',
  'Business listings',
  'Bulk sourcing',
  'Stock tracking',
  'Delivery checks',
  'Document scanning',
  'Price comparisons',
  'Service quotes',
  'Order tracking',
  'Multilingual search',
  'Digital receipts',
]

const features = [
  [
    'For shoppers',
    'Compare pack sizes and prices, ask for a service quote and review the total before you confirm.',
  ],
  [
    'For shops',
    'List your products, check what’s in stock and request the missing quantities from your suppliers.',
  ],
  [
    'For suppliers and service providers',
    'Quote by the pack or by the job, agree on terms and track each request through completion.',
  ],
]

// Pick on the server so hydration and later renders keep the same crossfade sequence.
// Each set is disjoint, with a local Indian scene first and two cached Picsum photos.
const photoSets = [
  ['jaipur', 'munnar', 'jodhpur'],
  ['1016', '1043', '1047'],
  ['1015', '1039', '1053'],
]

const plans = [
  {
    name: 'Personal & Starter',
    icon: House,
    price: '₹0',
    period: 'per month',
    benefits: ['Local shopping', 'Service bookings', 'Business listings'],
  },
  {
    name: 'Business',
    icon: Store,
    price: '₹299',
    period: 'per 30 days',
    benefits: ['Order reports', 'Spending and fees', 'Refund tracking'],
  },
  {
    name: 'Enterprise',
    icon: Building2,
    price: 'By quote',
    benefits: ['Multiple locations', 'Staff permissions', 'Supplier coordination'],
  },
  {
    name: 'Customization you need',
    icon: SlidersHorizontal,
    price: 'By quote',
    benefits: ['Custom workflows', 'Approval rules', 'Tailored reports'],
  },
]

export function WelcomeLanding({ isSignedIn }: { isSignedIn: boolean }) {
  const photos = photoSets.map((set) => set[Math.floor(Math.random() * set.length)])
  const entry = isSignedIn ? '/home' : '/login?next=/home'
  const footerGroups = footerDirectory(isSignedIn)

  return (
    <main className={s.page}>
      <div className={s.hero} id="top">
        <div className={s.scene}>
          {/* Account for the 3:1 panorama when cover crops it on narrow screens. */}
          <Image src="/design/pune.png" alt="" fill sizes="max(100vw, 1800px)" preload />
        </div>
        <div className={s.nav}>
          <SamatvaLogo href="/" variant="white" />
        </div>
        <div className={s.pitch}>
          <h1>
            Rooted in India.
            <br />
            <em>Open to the world.</em>
          </h1>
          <p>
            Shop nearby, find a supplier or reach new customers.
            <br />
            <strong>Samatva</strong> connects people and businesses in the language they speak.
          </p>
          <div className={s.actions}>
            <Link href={entry} className="sam-btn-light">
              Experience it <ArrowRight size={18} aria-hidden />
            </Link>
            <Link href="/contact" className="sam-btn-ghost-light">
              Get in touch
            </Link>
          </div>
        </div>
      </div>

      <div className={s.ticker}>
        <input
          className={s.pause}
          type="checkbox"
          aria-label="Pause feature scrolling"
          title="Pause or resume scrolling"
        />
        <div className={s.track}>
          {[0, 1].map((copy) => (
            <ul key={copy} className={s.strip} aria-label="What we offer" aria-hidden={copy === 1}>
              {offers.map((offer) => (
                <li key={offer}>
                  <SamatvaBrandMark size={18} />
                  {offer}
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>

      <section id="process" className={s.process} aria-labelledby="process-title">
        <p className={s.kicker}>Build with us</p>
        <h2 id="process-title">The Samatva ecosystem</h2>
        <picture className={s.ecosystem}>
          <source media="(max-width: 879px)" srcSet="/design/samatva-connections-compact.svg" />
          <img
            src="/design/samatva-connections.svg"
            width="1200"
            height="610"
            loading="lazy"
            alt="Samatva connects a family with a professional to fix a leak, a shop with a rice supplier, and a team with a restaurant for lunch."
          />
        </picture>
      </section>

      <section id="plans" className={s.plans} aria-labelledby="plans-title">
        <p className={s.kicker}>Samatva plans</p>
        <h2 id="plans-title">Plans that grow with you.</h2>
        <div className={s.planGrid}>
          {plans.map(({ name, icon: Icon, price, period, benefits }) => (
            <article key={name} className={s.plan}>
              <Icon aria-hidden size={24} strokeWidth={1.6} />
              <h3>{name}</h3>
              <p className={s.price}>
                {price}
                {period && <span>{period}</span>}
              </p>
              <ul>
                {benefits.map((benefit) => (
                  <li key={benefit}>
                    <Check aria-hidden size={16} />
                    {benefit}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
        <p className={s.planNote}>
          <Link href="/contact">
            Get help choosing a plan <ArrowUpRight size={16} aria-hidden />
          </Link>
        </p>
      </section>

      <section id="platform" className={s.about} aria-labelledby="about-title">
        <div>
          <p className={s.kicker}>About the platform</p>
          <h2 id="about-title">One account for both sides of the counter.</h2>
          <p>
            Order groceries for home, run a shop or supply a restaurant. Switch workspaces to keep personal
            orders and business records separate.
          </p>
        </div>
        <div className={s.features}>
          {features.map(([title, text]) => (
            <details key={title} name="audience">
              <summary>
                {title}
                <Plus size={20} aria-hidden />
              </summary>
              <div className={s.answer}>
                <p>{text}</p>
              </div>
            </details>
          ))}
        </div>
      </section>

      <footer className={s.footer} id="footer">
        <div className={s.directory}>
          <div className={s.signature}>
            <SamatvaLogo href="/#top" size={38} />
            <p>
              Rooted in India.
              <br />
              Open to the world.
            </p>
            <small>
              © {new Date().getFullYear()} Samatva
              <br />
              All rights reserved.
            </small>
            <div className={s.stores}>
              <span>Coming soon</span>
              <button type="button" disabled>
                <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="currentColor">
                  <path d="M3 2.5v19l9.5-9.5zm1.5-1 9 9 2.8-2.8zm0 21 11.8-6.2-2.8-2.8zM15 12l3.2 3.2 4-2.2q1.2-1 0-2l-4-2.2z" />
                </svg>
                <span>
                  <small>Get it on</small>Google Play
                </span>
              </button>
              <button type="button" disabled>
                <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="currentColor">
                  <path d="M16.8 1c.1 2.8-2 5-4.6 5.1C12 3.7 14 1.3 16.8 1ZM20 7.9c-3 2.2-2.8 6.6.8 8.3-.7 2.3-3 6.6-5.2 6.6-1.3 0-2.1-.8-3.6-.8-1.6 0-2.5.8-3.6.8C6 22.8 3 17.4 3 12.8c0-3.8 2.3-6.5 5.5-6.5 1.5 0 2.7.9 3.6.9 1 0 2.5-1 4-1 1.6 0 3 .7 3.9 1.7Z" />
                </svg>
                <span>
                  <small>Download on the</small>App Store
                </span>
              </button>
            </div>
          </div>
          {footerGroups.map(({ title, links }) => (
            <nav aria-label={title} key={title}>
              <h3>{title}</h3>
              {links.map(([label, href]) => (
                <Link key={href} href={href} prefetch={false}>
                  {label}
                  {href === '#top' && <ArrowUp aria-hidden size={15} />}
                  {href === '/contact' && <ArrowUpRight aria-hidden size={15} />}
                </Link>
              ))}
            </nav>
          ))}
        </div>
        <div className={s.slideshow}>
          <input
            className={s.pause}
            type="checkbox"
            aria-label="Pause footer slideshow"
            title="Pause or resume photos"
          />
          <div className={s.wordmark} aria-hidden="true">
            {photos.map((photo) => (
              <img key={photo} src={`/design/footer/${photo}.webp`} loading="lazy" alt="" />
            ))}
          </div>
        </div>
      </footer>
    </main>
  )
}
