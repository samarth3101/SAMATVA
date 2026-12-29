'use client'

import { useState } from 'react'
import { businessDesk } from '../../lib/workspace-nav'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { pickTopHomeTask, sortActivityTasks, type SetupSuggestion } from '../../lib/activity-priority'
import { friendlyStatusLabel, modeDisplayLabel, normalizeLang, t, type UiLang } from '../../lib/i18n'
import type { RequestDraft } from '../../lib/request-draft'
import type { ActingMode, ActivityItemDTO, WorkspaceDTO } from '../../lib/types'
import { ConnectedShell } from './connected-shell'
import { DuskHero, PastelActionCard } from './design-primitives'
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
  activityIncomplete,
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
  activityIncomplete: boolean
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
  const moreTasks = scoped.filter((item) => item.id !== topTask?.id && item.bucket !== 'completed').slice(0, 3)
  const isBusinessMode = Boolean(activeWorkspaceId && actingMode !== 'personal')
  const activeOrg = activeWorkspaceId
    ? workspaces.find((w) => w.organization_id === activeWorkspaceId) ?? null
    : null

  const heroTone: 'personal' | 'retail' | 'service' =
    isBusinessMode && actingMode === 'service_provider'
      ? 'service'
      : isBusinessMode
        ? 'retail'
        : 'personal'

  const businessHref = activeOrg
    ? businessDesk(activeOrg, actingMode)
    : workspaces.length ? businessDesk(workspaces[0]) : '/account#workspaces'

  const contextCard = topTask && (
    <section
      className="p6-task-card"
      data-priority={topTask.priorityRank ?? 2}
      aria-label={t(lang, 'continue_heading')}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span className="sam-eyebrow" style={{ color: 'var(--sam-indigo)' }}>
          {t(lang, 'continue_heading')}
        </span>
        <span className="sam-status-pill" data-tone={topTask.priorityRank === 1 ? 'clay' : 'indigo'}>
          {friendlyStatusLabel(topTask.status, lang)}
        </span>
      </div>
      <div style={{ display: 'grid', gap: 4 }}>
        <strong style={{ fontSize: 17, color: 'var(--sam-ink)' }}>{topTask.title}</strong>
        <span style={{ fontSize: 14, color: 'var(--sam-ink-secondary)' }}>
          {topTask.reason || topTask.subtitle}
        </span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <Link href={topTask.href} className="p6-primary-btn">
          {topTask.primaryActionLabel ?? 'Open'} <ArrowRight size={15} aria-hidden="true" />
        </Link>
        <Link href="/activity" className="sam-section-link">
          {t(lang, 'see_activity')}
        </Link>
      </div>
    </section>
  )

  const setupCard = !topTask && setupSuggestion && (
    <section className="p6-task-card" aria-label="Setup next step">
      <span className="sam-eyebrow" style={{ color: 'var(--sam-leaf)' }}>
        Next step · {setupSuggestion.workspaceName}
      </span>
      <strong style={{ fontSize: 17, color: 'var(--sam-ink)' }}>{setupSuggestion.title}</strong>
      <p style={{ margin: 0, fontSize: 14, color: 'var(--sam-ink-secondary)' }}>
        {setupSuggestion.reason}
      </p>
      <div>
        <Link href={setupSuggestion.href} className="p6-primary-btn">
          {setupSuggestion.buttonLabel} <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </section>
  )

  const firstName = displayName.trim().split(/\s+/)[0] || displayName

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
      <main className="p6-home-main" data-minimal={!isBusinessMode ? 'true' : undefined}>
        <DuskHero tone={heroTone} panorama={!isBusinessMode} showArcs={false}>
          <div className="sam-dusk-hero-meta">
            <span>
              {isBusinessMode && activeOrg
                ? `${modeDisplayLabel(actingMode, lang)} · ${activeOrg.locality}`
                : `${firstName}`}
            </span>
          </div>
          <h1 data-lang={lang}>
            {isBusinessMode && activeOrg ? activeOrg.name : t(lang, 'home_prompt')}
          </h1>
          <div className="sam-home-hero-composer">
            <RequestComposer
              userId={userId}
              language={lang}
              activeWorkspaceId={activeWorkspaceId ?? null}
              actingMode={actingMode}
              isPersonal={!isBusinessMode}
              initialDraft={initialDraft}
              initialServerRevision={initialServerRevision}
              initialShopOptionsBySku={initialShopOptionsBySku}
            />
          </div>
        </DuskHero>

        <nav className="sam-action-grid sam-home-actions" lang={lang} aria-label={t(lang, 'home_destinations')}>
          <PastelActionCard
            href="/explore"
            tone="indigo"
            art="bag"
            title={t(lang, 'home_buy')}
            subtitle={t(lang, 'home_buy_hint')}
          />
          <PastelActionCard
            href="/explore?tab=services"
            tone="clay"
            art="tool"
            title={t(lang, 'btn_find_service')}
            subtitle={t(lang, 'home_service_hint')}
          />
          <PastelActionCard
            href="/onboarding"
            tone="leaf"
            art="shop"
            title={t(lang, 'home_start')}
            subtitle={t(lang, 'home_start_hint')}
          />
          <PastelActionCard
            href={businessHref}
            tone="sky"
            art="manage"
            title={t(lang, 'home_manage')}
            subtitle={t(lang, workspaces.length ? 'home_manage_hint' : 'home_access_hint')}
          />
          <PastelActionCard
            href="/procurement"
            tone="blush"
            art="van"
            title={t(lang, 'home_supply')}
            subtitle={t(lang, 'home_supply_hint')}
          />
          <PastelActionCard
            href="/explore?tab=businesses"
            tone="lavender"
            art="growth"
            title={t(lang, 'home_grow')}
            subtitle={t(lang, 'home_grow_hint')}
          />
        </nav>

        {isBusinessMode && (
          <div className="sam-home-lower">
            <section aria-label="In progress" style={{ display: 'grid', gap: 14, minWidth: 0 }}>
              <div className="sam-section-head">
                <h2>{lang === 'mr-IN' ? 'सुरू असलेली कामे' : lang === 'hi-IN' ? 'जारी कार्य' : 'In progress'}</h2>
                <Link href="/activity" className="sam-section-link">
                  {lang === 'mr-IN' ? 'सर्व पहा' : lang === 'hi-IN' ? 'सभी देखें' : 'View all'}
                </Link>
              </div>

              {activityIncomplete && (
                <p role="status">{t(lang, 'activity_partial')}</p>
              )}
              {contextCard}
              {setupCard}

              {moreTasks.length > 0 && (
                <div className="p6-task-list">
                  {moreTasks.map((item) => (
                    <div key={item.id} className="p6-task-row">
                      <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                        <strong style={{ display: 'block', fontSize: 15, color: 'var(--sam-ink)' }}>
                          {item.title}
                        </strong>
                        <small style={{ color: 'var(--sam-ink-muted)' }}>
                          {item.reason || item.subtitle}
                        </small>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <span
                          className="sam-status-pill"
                          data-tone={item.priorityRank === 1 ? 'clay' : item.bucket === 'completed' ? 'leaf' : 'indigo'}
                        >
                          {friendlyStatusLabel(item.status, lang)}
                        </span>
                        <Link href={item.href} className="p6-tool-btn">
                          {item.primaryActionLabel ?? 'Open'}
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {!activityIncomplete && !topTask && !setupCard && (
                <section className="sam-card">
                  <h3 style={{ margin: 0, fontSize: 19, color: 'var(--sam-ink)' }}>{t(lang, 'caught_up')}</h3>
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
            </section>

            {workspaces.length > 0 && (
              <aside aria-label="Your workspaces" style={{ display: 'grid', gap: 22, minWidth: 0 }}>
                <section className="p6-task-list" aria-label="Your workspaces">
                  <div style={{ padding: '14px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--sam-ink-muted)' }}>
                      {t(lang, 'nav_workspace')}
                    </strong>
                    <Link href="/account" className="sam-section-link" style={{ fontSize: 13 }}>
                      {t(lang, 'nav_account')}
                    </Link>
                  </div>
                  {workspaces.map((w) => (
                    <div key={w.organization_id} className="p6-task-row">
                      <div>
                        <strong style={{ display: 'block', fontSize: 14.5, color: 'var(--sam-ink)' }}>
                          {w.name}
                        </strong>
                        <small style={{ color: 'var(--sam-ink-muted)' }}>
                          {w.locality} · {w.role}
                        </small>
                      </div>
                      <Link
                        href={businessDesk(w, w.organization_id === activeWorkspaceId ? actingMode : undefined)}
                        className="sam-section-link"
                      >
                        Open →
                      </Link>
                    </div>
                  ))}
                </section>
              </aside>
            )}
          </div>
        )}
      </main>
    </>
  )
}
