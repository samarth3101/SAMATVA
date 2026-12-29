import Link from 'next/link'
import { topics } from '../info/topics'
import { ArrowLeft } from 'lucide-react'
import { SamatvaLogo } from '../components/design-primitives'
import s from '../components/welcome.module.css'

export const metadata = { title: 'Legal · SAMATVA' }

export default function LegalPage() {
  return (
    <main className={`${s.page} ${s.legal}`}>
      <nav className={s.nav} aria-label="Main">
        <SamatvaLogo href="/" />
        <Link href="/#footer">
          <ArrowLeft size={16} aria-hidden /> Back to footer
        </Link>
      </nav>
      <div className={s.notices}>
        <p className={s.kicker}>Samatva preview</p>
        <h1>Legal</h1>
        {topics
          .filter((topic) => topic.group === 'Legal')
          .map(({ slug, title, intro, detail }) => (
            <section key={slug} id={slug}>
              <h2>{title}</h2>
              <p>{intro}</p>
              <p>{detail}</p>
            </section>
          ))}
        <section>
          <Link href="/contact">Get in touch with us</Link>
        </section>
      </div>
    </main>
  )
}
