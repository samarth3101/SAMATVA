'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowRight, CheckCircle2, Clock } from 'lucide-react'
import { useSampleOrders } from './sample-market'
import { sortActivityTasks } from '../../lib/activity-priority'
import { friendlyStatusLabel, normalizeLang, t, type UiLang } from '../../lib/i18n'
import { formatIstDateTime } from '../../lib/timezone'
import type { ActingMode, ActivityBucket, ActivityItemDTO, WorkspaceDTO } from '../../lib/types'
import { ConnectedShell } from './connected-shell'
import { DuskHero } from './design-primitives'

export function ActivityClient({
  samples, userId,
  displayName,
  workspaces,
  activeWorkspaceId,
  actingMode,
  preferredLanguage,
  preferenceVersion,
  items,
  incomplete, bucket, wsFilter, totals, next, hasCursor,
}: {
  samples: boolean
  userId: string
  displayName: string
  workspaces: WorkspaceDTO[]
  activeWorkspaceId?: string
  actingMode: ActingMode
  preferredLanguage: string
  preferenceVersion?: number
  items: ActivityItemDTO[]
  incomplete: boolean
  bucket: ActivityBucket
  wsFilter: string
  totals?: Record<ActivityBucket, number>
  next: string | null
  hasCursor: boolean
}) {
  const [lang, setLang] = useState<UiLang>(normalizeLang(preferredLanguage))
  const router = useRouter()
  function url(scope: string, tab: ActivityBucket, cursor?: string) {
    const params = new URLSearchParams({scope,bucket:tab})
    if (cursor) params.set('after',cursor)
    return '/activity?' + params
  }
  const setBucket = (tab: ActivityBucket) => router.push(url(wsFilter, tab),{scroll:false})
  const setWsFilter = (scope: string) => router.push(url(scope,bucket),{scroll:false})

  const sorted = useMemo(() => sortActivityTasks(items), [items])

  const filtered = useMemo(() => {
    return sorted.filter((item) => {
      const b = item.bucket ?? (item.urgent ? 'needs_you' : 'waiting')
      if (b !== bucket) return false
      if (wsFilter === 'all') return true
      if (wsFilter === 'personal') return !item.workspaceId
      return item.workspaceId === wsFilter
    })
  }, [sorted, bucket, wsFilter])

  const fallbackCounts = useMemo(() => {
    const scope = sorted.filter((item) => {
      if (wsFilter === 'all') return true
      if (wsFilter === 'personal') return !item.workspaceId
      return item.workspaceId === wsFilter
    })
    return {
      needs_you: scope.filter((i) => (i.bucket ?? (i.urgent ? 'needs_you' : 'waiting')) === 'needs_you').length,
      waiting: scope.filter((i) => (i.bucket ?? (i.urgent ? 'needs_you' : 'waiting')) === 'waiting').length,
      completed: scope.filter((i) => (i.bucket ?? (i.urgent ? 'needs_you' : 'waiting')) === 'completed').length,
    }
  }, [sorted, wsFilter])

  const sample = useSampleOrders(samples && !hasCursor && ['personal','all'].includes(wsFilter),bucket)
  const counts = totals ?? fallbackCounts
  return (
    <>
      <ConnectedShell
        userId={userId}
        active="activity"
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        actingMode={actingMode}
        preferredLanguage={lang}
        preferenceVersion={preferenceVersion}
        displayName={displayName}
        onLanguageChange={setLang}
      />
      <main className="p6-home-main sam-split sam-activity">
        <div className="sam-split-intro">
          <DuskHero showArcs={false}>
            <span className="sam-dusk-hero-meta">{t(lang, 'nav_activity')}</span>
            <h1 data-lang={lang}>{t(lang, 'activity_title')}</h1>
          </DuskHero>
          <select
            className="sam-ws-trigger"
            aria-label="Filter by workspace"
            value={wsFilter}
            onChange={(e) => setWsFilter(e.target.value)}
          >
            <option value="all">{t(lang, 'activity_all_workspaces')}</option>
            <option value="personal">{t(lang, 'personal')}</option>
            {workspaces.map((w) => (
              <option key={w.organization_id} value={w.organization_id}>
                {w.name}
              </option>
            ))}
          </select>
        </div>

        <div className="p6-example-chips" role="tablist" aria-label="Task buckets">
          <button
            type="button"
            role="tab"
            aria-selected={bucket === 'needs_you'}
            className="p6-chip"
            data-active={bucket === 'needs_you'}
            onClick={() => setBucket('needs_you')}
          >
            {t(lang, 'activity_needs_you')} <span className="p6-num">({(counts.needs_you ?? 0) + sample.count('needs_you')})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={bucket === 'waiting'}
            className="p6-chip"
            data-active={bucket === 'waiting'}
            onClick={() => setBucket('waiting')}
          >
            {t(lang, 'activity_waiting')} <span className="p6-num">({(counts.waiting ?? 0) + sample.count('waiting')})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={bucket === 'completed'}
            className="p6-chip"
            data-active={bucket === 'completed'}
            onClick={() => setBucket('completed')}
          >
            {t(lang, 'activity_completed')} <span className="p6-num">({(counts.completed ?? 0) + sample.count('completed')})</span>
          </button>
        </div>

        <div style={{ minWidth: 0, display: 'grid', gap: 16, alignContent: 'start' }}>
        {sample.view}
        {sample.view && !filtered.length && !incomplete && !next ? null : filtered.length === 0 && !incomplete && !hasCursor ? (
          <section className="sam-empty" style={{ background: 'var(--sam-surface)' }}>
            {bucket === 'needs_you' ? <CheckCircle2 size={28} color="var(--sam-forest)" aria-hidden="true" /> : <Clock size={28} color="var(--sam-forest)" aria-hidden="true" />}
            <strong style={{ color: 'var(--sam-ink)', fontSize: 18 }}>
              {t(lang, 'caught_up')}
            </strong>
            <p style={{ margin: 0, color: 'var(--sam-ink-secondary)' }}>{t(lang, 'caught_up_sub')}</p>
            <div className="p6-route-links">
              <Link href="/home" className="p6-primary-btn">
                {t(lang, 'nav_ask')}
              </Link>
              <Link href="/explore" className="p6-secondary-btn">
                {t(lang, 'btn_explore')}
              </Link>
            </div>
          </section>
        ) : (
          <section className="p6-task-list">
            {incomplete && (
              <p role="status">
                <a className="sam-section-link" href="/activity">{t(lang, 'activity_partial')}</a>
              </p>
            )}
            {filtered.map((item) => (
              <article key={item.id} className="p6-task-row">
                <div style={{ display: 'grid', gap: 4, minWidth: 0, flex: '1 1 240px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ color: 'var(--sam-ink)', fontSize: 16 }}>{item.title}</strong>
                    <span
                      className="sam-status-pill"
                      data-tone={
                        item.priorityRank === 1
                          ? 'clay'
                          : bucket === 'completed'
                            ? 'leaf'
                            : 'indigo'
                      }
                    >
                      {friendlyStatusLabel(item.status, lang)}
                    </span>
                  </div>
                  <span style={{ fontSize: 14, color: 'var(--sam-ink-secondary)' }}>
                    {item.reason || item.subtitle}
                  </span>
                  <small style={{ color: 'var(--sam-ink-muted)' }}>
                    {item.ownerLabel} · {formatIstDateTime(item.timestamp)}
                  </small>
                </div>
                <Link
                  href={item.href}
                  className={bucket === 'needs_you' ? 'p6-primary-btn' : 'p6-secondary-btn'}
                >
                  {item.primaryActionLabel ?? 'Open'} <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </article>
            ))}
            {(hasCursor || next) && (
              <nav className="p6-route-links" aria-label="Activity pages">
                {hasCursor && <Link href={url(wsFilter,bucket)}>First page</Link>}
                {next && <Link prefetch={false} href={url(wsFilter,bucket,next)}>Next page →</Link>}
              </nav>
            )}
          </section>
        )}
        </div>
      </main>
    </>
  )
}
