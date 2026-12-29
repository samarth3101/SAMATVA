import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react'
import { SamatvaLogo } from '../../components/design-primitives'
import s from '../../components/welcome.module.css'
import { topics } from '../topics'

export const dynamicParams = false

export function generateStaticParams() {
  return topics.map(({ slug }) => ({ topic: slug }))
}

type Props = { params: Promise<{ topic: string }> }

async function findTopic({ params }: Props) {
  const { topic } = await params
  return topics.find(({ slug }) => slug === topic) ?? notFound()
}

export async function generateMetadata(props: Props) {
  const { title, intro } = await findTopic(props)
  return { title: title + ' · SAMATVA', description: intro }
}

export default async function TopicPage(props: Props) {
  const { group, title, intro, detail, steps, action } = await findTopic(props)
  return (
    <main className={`${s.page} ${s.info}`}>
      <nav className={s.nav} aria-label="Main">
        <SamatvaLogo href="/" />
        <Link href="/#footer">
          <ArrowLeft size={16} aria-hidden /> Back to footer
        </Link>
      </nav>
      <div className={s.story}>
        <p className={s.kicker}>{group}</p>
        <h1>{title}</h1>
        <p className={s.intro}>{intro}</p>
        <p>{detail}</p>
        {steps && (
          <section className={s.steps}>
            <h2>How to scan</h2>
            <ol>
              {steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </section>
        )}
        {action && (
          <Link href={action[1]} prefetch={false} className={s.openTopic}>
            {action[0]} <ArrowRight size={17} aria-hidden />
          </Link>
        )}
        <p className={s.more}>
          Want to know more?
          <Link href="/contact">
            Get in touch with us <ArrowUpRight size={17} aria-hidden />
          </Link>
        </p>
      </div>
    </main>
  )
}
