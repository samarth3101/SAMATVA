import type { Board, Health } from '../../lib/booking'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getMarketPage } from '../../lib/dal'
import { ConnectedShell } from '../components/connected-shell'
import { ServiceUnavailable } from '../components/service-unavailable'
import { BookingDesk } from './desk'
import { z } from 'zod'
import styles from './desk.module.css'

export const dynamic = 'force-dynamic'
export default async function Bookings({
  searchParams,
}: {
  searchParams: Promise<{
    org?: string
    after?: string
    cursor?: string
    updated?: string
    open?: string
    booking?: string
  }>
}) {
  const params = await searchParams
  const cursor = z
    .object({ after: z.string().datetime({ offset: true }), cursor: z.string().uuid() })
    .safeParse(params)
  const bookings = z
    .object({
      updated: z.string().datetime({ offset: true }),
      booking: z.string().uuid(),
      open: z.enum(['true', 'false']),
    })
    .safeParse(params)
  const auth = await getMarketPage<{ board: Board; health: Health | null }>('bookings', {
    org: z.string().uuid().safeParse(params.org).data ?? null,
    ...cursor.data,
    ...bookings.data,
  })
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/bookings')
  const { user, workspaces, profile } = auth.ctx
  const managers = workspaces.filter((w) => w.role === 'manager' || w.role === 'owner')
  const org = managers.find((w) => w.organization_id === params.org)?.organization_id ?? null
  if (params.org && !org) redirect('/bookings')
  return (
    <>
      <ConnectedShell
        active="account"
        userId={user.id}
        workspaces={workspaces}
        preferredLanguage={profile.preferred_language}
        preferenceVersion={profile.preference_version}
        displayName={profile.display_name}
      />
      <main className={'p6-home-main ' + styles.desk}>
        <h1 className="p6-home-title">Bookings</h1>
        <nav aria-label="Booking workspace">
          <Link href="/bookings" aria-current={!org ? 'page' : undefined}>
            Personal
          </Link>
          {managers.map((w) => (
            <Link
              prefetch={false}
              key={w.organization_id}
              href={'/bookings?org=' + w.organization_id}
              aria-current={w.organization_id === org ? 'page' : undefined}
            >
              {w.name}
            </Link>
          ))}
        </nav>
          <BookingDesk
            key={JSON.stringify([user.id, org, params.cursor, params.booking])}
            owner={user.id}
            org={org}
            guest={!!user.is_anonymous}
            board={auth.page.board}
            health={auth.page.health ?? undefined}
            paged={cursor.success}
            older={bookings.success}
          />
      </main>
    </>
  )
}
