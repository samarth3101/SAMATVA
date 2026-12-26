'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowRight, ShieldCheck } from 'lucide-react'
import { normalizeLang, t, type UiLang } from '../../lib/i18n'
import type { ActingMode, WorkspaceDTO } from '../../lib/types'
import { ConnectedShell } from './connected-shell'
import { DuskHero, PastelActionCard } from './design-primitives'

export function ScanClient({
  displayName,
  workspaces,
  activeWorkspaceId,
  actingMode,
  preferredLanguage,
  preferenceVersion,
  hasShop,
}: {
  displayName: string
  workspaces: WorkspaceDTO[]
  activeWorkspaceId?: string
  actingMode: ActingMode
  preferredLanguage: string
  preferenceVersion?: number
  hasShop: boolean
}) {
  const [lang, setLang] = useState<UiLang>(normalizeLang(preferredLanguage))
  const [chosenOrgId, setChosenOrgId] = useState(
    workspaces.find((w) => w.kind === 'shop')?.organization_id ?? '',
  )
  const shopOrgs = workspaces.filter(
    (w) =>
      w.kind === 'shop' ||
      Boolean(w.capabilities?.some((c) => ['sell_retail', 'procure'].includes(c))),
  )

  return (
    <>
      <ConnectedShell
        active="scan"
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        actingMode={actingMode}
        preferredLanguage={lang}
        preferenceVersion={preferenceVersion}
        displayName={displayName}
        onLanguageChange={setLang}
      />
      <main className="p6-home-main" style={{ maxWidth: 1020 }}>
        <DuskHero tone={hasShop ? 'retail' : 'personal'}>
          <span className="sam-dusk-hero-meta">
            {hasShop ? 'Private business documents' : 'Scan or type'}
          </span>
          <h1 data-lang={lang}>{t(lang, 'scan_title')}</h1>
          <p style={{ margin: 0, color: 'rgb(255 255 255 / 88%)', fontSize: 16, maxWidth: '52ch' }}>
            {t(lang, 'scan_subtitle')}
          </p>
        </DuskHero>

        {hasShop ? (
          <section className="sam-card" style={{ gap: 'var(--sam-space-4)', borderRadius: 24 }}>
            {shopOrgs.length > 1 && (
              <label className="sam-field" style={{ maxWidth: 360 }}>
                Business workspace
                <select value={chosenOrgId} onChange={(e) => setChosenOrgId(e.target.value)}>
                  {shopOrgs.map((w) => (
                    <option key={w.organization_id} value={w.organization_id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="sam-action-grid">
              <PastelActionCard
                href={`/merchant?org=${encodeURIComponent(chosenOrgId)}&tab=1&sheet=order`}
                tone="indigo"
                art="books"
                title={t(lang, 'scan_po')}
                subtitle="Upload a photo or saved file before confirming quantities."
              />
              <PastelActionCard
                href={`/merchant?org=${encodeURIComponent(chosenOrgId)}&tab=1&sheet=invoice`}
                tone="clay"
                art="binders"
                title={t(lang, 'scan_invoice')}
                subtitle="Compare billed packs against your order and physical count."
              />
              <PastelActionCard
                href={`/merchant?org=${encodeURIComponent(chosenOrgId)}&tab=1`}
                tone="leaf"
                art="van"
                title={t(lang, 'scan_delivery')}
                subtitle="Resume a draft or enter counted units. Scans never change stock automatically."
              />
            </div>

            <div className="sam-context-strip" style={{ background: 'var(--sam-surface-muted)' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <ShieldCheck size={16} color="var(--sam-leaf)" style={{ flexShrink: 0 }} aria-hidden="true" />
                Single-page limit (≤ 12 rows; longer bills switch to manual entry, never truncated). Files stay private to your business draft — confirm supplier and origin manually.
              </span>
              <span className="p6-sim-pill">{t(lang, 'sim_badge')}</span>
            </div>
          </section>
        ) : (
          <section className="sam-card" style={{ gap: 'var(--sam-space-3)', borderRadius: 24 }}>
            <strong style={{ color: 'var(--sam-ink)', fontSize: 18 }}>
              Personal shopping lists
            </strong>
            <p style={{ margin: 0, fontSize: 14.5, color: 'var(--sam-ink-secondary)' }}>
              {t(lang, 'scan_personal_note')}
            </p>
            <div className="p6-route-links">
              <Link href="/home" className="p6-primary-btn">
                Type your request <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <Link href="/onboarding" className="p6-secondary-btn">
                {t(lang, 'btn_run_business')}
              </Link>
            </div>
          </section>
        )}
      </main>
    </>
  )
}
