'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowRight, Building2, Compass, Wrench } from 'lucide-react'
import { pickTopHomeTask, sortActivityTasks, type SetupSuggestion } from '../../lib/activity-priority'
import { friendlyStatusLabel, modeDisplayLabel, normalizeLang, t, type UiLang } from '../../lib/i18n'
import type { RequestDraft } from '../../lib/request-draft'
import type { ActingMode, ActivityItemDTO, WorkspaceDTO } from '../../lib/types'
import { ConnectedShell } from './connected-shell'
import { RequestComposer, type ShopOpt } from './request-composer'

export function PersonalizedHome({
  userId,
  displayName,
  workspaces,
  activeWorkspaceId,
  actingMode,
  preferredLanguage,
  preferenceVersion,
  activity,
  setupSuggestion,
  initialDraft = null,
  initialServerRevision = null,
  initialShopOptionsBySku = {},
}: {
  userId?: string
  displayName: string
  workspaces: WorkspaceDTO[]
  activeWorkspaceId?: string
  actingMode: ActingMode
  preferredLanguage: string
  preferenceVersion?: number
  activity: ActivityItemDTO[]
  setupSuggestion: SetupSuggestion | null
  initialDraft?: RequestDraft | null
  initialServerRevision?: number | null
  initialShopOptionsBySku?: Record<number, ShopOpt[]>
}) {
  const [lang, setLang] = useState<UiLang>(normalizeLang(preferredLanguage))
  const sorted = sortActivityTasks(activity)
  const scoped = sorted.filter((item) => {
    if (!activeWorkspaceId || actingMode === 'personal') return !item.workspaceId
    return item.workspaceId === activeWorkspaceId && (!item.actingMode || item.actingMode === actingMode)
  })
  const topTask = pickTopHomeTask(sorted, activeWorkspaceId, actingMode)
  const moreTasks = scoped.filter((item) => item.id !== topTask?.id && item.bucket !== 'completed').slice(0, 2)
  const isBusinessMode = Boolean(activeWorkspaceId && actingMode !== 'personal')
  const activeOrg = activeWorkspaceId
    ? workspaces.find((w) => w.organization_id === activeWorkspaceId) ?? null
    : null

  const contextCard = topTask && (
    <section
      className="p6-task-card"
      data-priority={topTask.priorityRank ?? 2}
      aria-label={t(lang, 'continue_heading')}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span className="sam-eyebrow" style={{ color: 'var(--sam-forest)' }}>
          {t(lang, 'continue_heading')}
        </span>
        <span className={`sam-badge ${topTask.priorityRank === 1 ? 'warn' : ''}`}>
          {friendlyStatusLabel(topTask.status, lang)}
        </span>
      </div>
      <div style={{ display: 'grid', gap: 4 }}>
        <strong style={{ fontSize: 16, color: 'var(--sam-forest)' }}>{topTask.title}</strong>
        <span style={{ fontSize: 14, color: 'var(--sam-ink-secondary)' }}>
          {topTask.reason || topTask.subtitle}
        </span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <Link href={topTask.href} className="p6-primary-btn">
          {topTask.primaryActionLabel ?? 'Open'} <ArrowRight size={15} aria-hidden />
        </Link>
        <Link href="/activity" className="conn-link">
          {t(lang, 'see_activity')} <ArrowRight size={14} aria-hidden />
        </Link>
      </div>
    </section>
  )

  const setupCard = !topTask && setupSuggestion && (
    <section className="p6-task-card" aria-label="Setup next step">
      <span className="sam-eyebrow">Next step · {setupSuggestion.workspaceName}</span>
      <strong style={{ fontSize: 16, color: 'var(--sam-forest)' }}>{setupSuggestion.title}</strong>
      <p style={{ margin: 0, fontSize: 14, color: 'var(--sam-ink-secondary)' }}>
        {setupSuggestion.reason}
      </p>
      <div>
        <Link href={setupSuggestion.href} className="p6-primary-btn">
          {setupSuggestion.buttonLabel} <ArrowRight size={15} aria-hidden />
        </Link>
      </div>
    </section>
  )

  const composerSection = (
    <RequestComposer
      userId={userId}
      language={lang}
      activeWorkspaceId={activeWorkspaceId ?? null}
      actingMode={actingMode}
      isPersonal={!isBusinessMode}
      initialDraft={initialDraft}
      initialServerRevision={initialServerRevision}
      initialShopOptionsBySku={initialShopOptionsBySku}
      showExamples={!topTask}
    />
  )

  const quickNavLinks = (
    <nav className="p6-route-links" aria-label="Quick destinations">
      <Link href="/explore" className="p6-secondary-btn">
        <Compass size={16} aria-hidden /> {t(lang, 'btn_explore')}
      </Link>
      <Link href="/explore?tab=services" className="p6-secondary-btn">
        <Wrench size={16} aria-hidden /> {t(lang, 'btn_find_service')}
      </Link>
      <Link href="/onboarding" className="p6-secondary-btn">
        <Building2 size={16} aria-hidden /> {t(lang, 'btn_run_business')}
      </Link>
    </nav>
  )

  return (
    <>
      <ConnectedShell
        active="home"
        userId={userId}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        actingMode={actingMode}
        preferredLanguage={lang}
        preferenceVersion={preferenceVersion}
        displayName={displayName}
        onLanguageChange={setLang}
      />
      <main className="p6-home-main">
        <div style={{ display: 'grid', gap: 4 }}>
          {activeOrg && (
            <span className="sam-eyebrow">
              {activeOrg.name} · {modeDisplayLabel(actingMode, lang)}
            </span>
          )}
          <h1 className="p6-home-title">
            {isBusinessMode && activeOrg
              ? `${activeOrg.name}`
              : t(lang, 'home_prompt')}
          </h1>
        </div>

        <div className="p6-home-grid">
          <div style={{ display: 'grid', gap: 'var(--sam-space-4)' }}>
            {isBusinessMode && contextCard}
            {composerSection}
            {!isBusinessMode && contextCard}
            {!isBusinessMode && setupCard}
            {quickNavLinks}
          </div>

          <aside style={{ display: 'grid', gap: 'var(--sam-space-4)' }} aria-label="Next actions">
            {isBusinessMode && setupCard}

            {moreTasks.length > 0 && (
              <section className="p6-task-list">
                <div style={{ padding: '14px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--sam-ink-muted)' }}>
                    {t(lang, 'see_activity')}
                  </strong>
                  <Link href="/activity" className="conn-link" style={{ fontSize: 13 }}>
                    View all <ArrowRight size={13} aria-hidden />
                  </Link>
                </div>
                {moreTasks.map((item) => (
                  <div key={item.id} className="p6-task-row">
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ display: 'block', fontSize: 14.5, color: 'var(--sam-forest)' }}>
                        {item.title}
                      </strong>
                      <small style={{ color: 'var(--sam-ink-muted)' }}>
                        {item.reason || item.subtitle}
                      </small>
                    </div>
                    <Link href={item.href} className="p6-tool-btn">
                      {item.primaryActionLabel ?? 'Open'}
                    </Link>
                  </div>
                ))}
              </section>
            )}

            {!topTask && !setupCard && (
              <section className="sam-card">
                <h2 style={{ margin: 0, fontSize: 18 }}>{t(lang, 'caught_up')}</h2>
                <p style={{ margin: 0, fontSize: 14, color: 'var(--sam-ink-secondary)' }}>
                  {t(lang, 'caught_up_sub')}
                </p>
                <div className="p6-route-links">
                  <Link href="/explore" className="p6-tool-btn">
                    {t(lang, 'btn_explore')}
                  </Link>
                  <Link href="/market" className="p6-tool-btn">
                    {t(lang, 'nav_market')}
                  </Link>
                </div>
              </section>
            )}

            {workspaces.length > 0 && (
              <section className="p6-task-list" aria-label="Your workspaces">
                <div style={{ padding: '14px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--sam-ink-muted)' }}>
                    {t(lang, 'nav_workspace')}
                  </strong>
                  <Link href="/account" className="conn-link" style={{ fontSize: 13 }}>
                    {t(lang, 'nav_account')}
                  </Link>
                </div>
                {workspaces.map((w) => (
                  <div key={w.organization_id} className="p6-task-row">
                    <div>
                      <strong style={{ display: 'block', fontSize: 14.5, color: 'var(--sam-forest)' }}>
                        {w.name}
                      </strong>
                      <small style={{ color: 'var(--sam-ink-muted)' }}>
                        {w.locality} · {w.role}
                      </small>
                    </div>
                    <Link
                      href={
                        w.kind === 'supplier'
                          ? `/supplier?org=${encodeURIComponent(w.organization_id)}`
                          : `/merchant?org=${encodeURIComponent(w.organization_id)}`
                      }
                      className="conn-link"
                    >
                      Open <ArrowRight size={13} aria-hidden />
                    </Link>
                  </div>
                ))}
              </section>
            )}
          </aside>
        </div>
      </main>
    </>
  )
}
