import Link from 'next/link'
import { ArrowLeft, ArrowUpRight } from 'lucide-react'
import { SamatvaLogo } from '../components/design-primitives'
import s from '../components/welcome.module.css'

export const metadata = { title: 'Get in touch · SAMATVA' }

const email = 'samarth.patil3101@gmail.com'

export default function ContactPage() {
  return (
    <main className={`${s.page} ${s.contact}`}>
      <nav className={s.nav} aria-label="Main">
        <SamatvaLogo href="/" />
        <Link href="/">
          <ArrowLeft size={16} aria-hidden /> Back home
        </Link>
      </nav>
      <div className={s.letter}>
        <img src="/design/request.svg" width="180" height="122" alt="" />
        <h1>Get in touch</h1>
        <p>Have a question, an idea or a business you’d like to bring to Samatva? Email our team.</p>
        <a href={`mailto:${email}`}>
          {email} <ArrowUpRight aria-hidden size={19} />
        </a>
      </div>
    </main>
  )
}
