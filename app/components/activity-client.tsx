'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, CheckCircle2, Clock } from 'lucide-react'
import { sortActivityTasks } from '../../lib/activity-priority'
import { friendlyStatusLabel, normalizeLang, t, type UiLang } from '../../lib/i18n'
import { formatIstDateTime } from '../../lib/timezone'
import type { ActingMode, ActivityBucket, ActivityItemDTO, WorkspaceDTO } from '../../lib/types'
import { ConnectedShell } from './connected-shell'
import { DuskHero } from './design-primitives'

export function ActivityClient({
  displayName,
  workspaces,
  activeWorkspaceId,
  actingMode,
  preferredLanguage,
  preferenceVersion,
  items,
}: {
  displayName: string
  workspaces: WorkspaceDTO[]
  activeWorkspaceId?: string
  actingMode: ActingMode
  preferredLanguage: string
  preferenceVersion?: number
  items: ActivityItemDTO[]
}) {
  const [lang, setLang] = useState<UiLang>(normalizeLang(preferredLanguage))
  const [bucket, setBucket] = useState<ActivityBucket>('needs_you')
  const [wsFilter, setWsFilter] = useState<string>('all')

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

  const counts = useMemo(() => {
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

  return (
    <>
      <ConnectedShell
        active="activity"
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        actingMode={actingMode}
        preferredLanguage={lang}
        preferenceVersion={preferenceVersion}
        displayName={displayName}
        onLanguageChange={setLang}
      />
      <main className="p6-home-main" style={{ maxWidth: 1020 }}>
        <DuskHero tone="personal">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
            <div style={{ display: 'grid', gap: 6 }}>
              <span className="sam-dusk-hero-meta">{t(lang, 'nav_activity')}</span>
              <h1 data-lang={lang}>{t(lang, 'activity_title')}</h1>
            </div>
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
        </DuskHero>

        <div className="p6-example-chips" role="tablist" aria-label="Task buckets">
          <button
            type="button"
            role="tab"
            aria-selected={bucket === 'needs_you'}
            className="p6-chip"
            data-active={bucket === 'needs_you'}
            onClick={() => setBucket('needs_you')}
          >
            {t(lang, 'activity_needs_you')} <span className="p6-num">({counts.needs_you})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={bucket === 'waiting'}
            className="p6-chip"
            data-active={bucket === 'waiting'}
            onClick={() => setBucket('waiting')}
          >
            {t(lang, 'activity_waiting')} <span className="p6-num">({counts.waiting})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={bucket === 'completed'}
            className="p6-chip"
            data-active={bucket === 'completed'}
            onClick={() => setBucket('completed')}
          >
            {t(lang, 'activity_completed')} <span className="p6-num">({counts.completed})</span>
          </button>
        </div>

        {filtered.length === 0 ? (
          <section className="sam-empty" style={{ background: 'var(--sam-surface)' }}>
            {bucket === 'needs_you' ? <CheckCircle2 size={28} color="var(--sam-leaf)" aria-hidden="true" /> : <Clock size={28} color="var(--sam-indigo)" aria-hidden="true" />}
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
          </section>
        )}
      </main>
    </>
  )
}
