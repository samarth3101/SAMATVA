'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, CheckCircle2, Clock } from 'lucide-react'
import { sortActivityTasks } from '../../lib/activity-priority'
import { friendlyStatusLabel, normalizeLang, t, type UiLang } from '../../lib/i18n'
import { formatIstDateTime } from '../../lib/timezone'
import type { ActingMode, ActivityBucket, ActivityItemDTO, WorkspaceDTO } from '../../lib/types'
import { ConnectedShell } from './connected-shell'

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
      <main className="p6-home-main" style={{ maxWidth: 940 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
          <h1 className="p6-home-title">{t(lang, 'activity_title')}</h1>
          <select
            className="p6-select-pill"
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
          <section className="sam-empty">
            {bucket === 'needs_you' ? <CheckCircle2 size={26} color="var(--sam-ok)" /> : <Clock size={26} />}
            <strong style={{ color: 'var(--sam-forest)', fontSize: 17 }}>
              {t(lang, 'caught_up')}
            </strong>
            <p style={{ margin: 0 }}>{t(lang, 'caught_up_sub')}</p>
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
                <div style={{ display: 'grid', gap: 3, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ color: 'var(--sam-forest)', fontSize: 15.5 }}>{item.title}</strong>
                    <span
                      className={`sam-badge ${
                        item.priorityRank === 1
                          ? 'warn'
                          : bucket === 'completed'
                            ? 'ok'
                            : ''
                      }`}
                    >
                      {friendlyStatusLabel(item.status, lang)}
                    </span>
                  </div>
                  <span style={{ fontSize: 13.5, color: 'var(--sam-ink-secondary)' }}>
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
                  {item.primaryActionLabel ?? 'Open'} <ArrowRight size={14} aria-hidden />
                </Link>
              </article>
            ))}
          </section>
        )}
      </main>
    </>
  )
}
