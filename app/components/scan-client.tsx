'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowRight, FileText, PackageCheck, Receipt, ShieldCheck } from 'lucide-react'
import { normalizeLang, t, type UiLang } from '../../lib/i18n'
import type { ActingMode, WorkspaceDTO } from '../../lib/types'
import { ConnectedShell } from './connected-shell'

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
      <main className="p6-home-main" style={{ maxWidth: 860 }}>
        <div style={{ display: 'grid', gap: 6 }}>
          <h1 className="p6-home-title">{t(lang, 'scan_title')}</h1>
          <p style={{ margin: 0, color: 'var(--sam-ink-secondary)' }}>
            {t(lang, 'scan_subtitle')}
          </p>
        </div>

        {hasShop ? (
          <section className="sam-card" style={{ gap: 'var(--sam-space-4)' }}>
            {shopOrgs.length > 1 && (
              <label className="sam-field">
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

            <div className="sam-grid-3">
              <Link
                href={`/merchant?org=${encodeURIComponent(chosenOrgId)}&tab=1&sheet=order`}
                className="p6-task-card"
                style={{ textDecoration: 'none' }}
              >
                <FileText size={22} color="var(--sam-forest)" aria-hidden />
                <strong style={{ color: 'var(--sam-forest)' }}>{t(lang, 'scan_po')}</strong>
                <small style={{ color: 'var(--sam-ink-muted)' }}>
                  Upload a photo or saved file before confirming quantities.
                </small>
              </Link>

              <Link
                href={`/merchant?org=${encodeURIComponent(chosenOrgId)}&tab=1&sheet=invoice`}
                className="p6-task-card"
                style={{ textDecoration: 'none' }}
              >
                <Receipt size={22} color="var(--sam-forest)" aria-hidden />
                <strong style={{ color: 'var(--sam-forest)' }}>{t(lang, 'scan_invoice')}</strong>
                <small style={{ color: 'var(--sam-ink-muted)' }}>
                  Compare supplier billed packs against your order and physical count.
                </small>
              </Link>

              <Link
                href={`/merchant?org=${encodeURIComponent(chosenOrgId)}&tab=1`}
                className="p6-task-card"
                style={{ textDecoration: 'none' }}
              >
                <PackageCheck size={22} color="var(--sam-forest)" aria-hidden />
                <strong style={{ color: 'var(--sam-forest)' }}>{t(lang, 'scan_delivery')}</strong>
                <small style={{ color: 'var(--sam-ink-muted)' }}>
                  Resume a draft or enter counted units. Scans never change stock automatically.
                </small>
              </Link>
            </div>

            <div className="sam-context-strip">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <ShieldCheck size={16} aria-hidden />
                Files stay private to your business draft. Ask before selecting any supplier.
              </span>
              <span className="p6-sim-pill">{t(lang, 'sim_badge')}</span>
            </div>
          </section>
        ) : (
          <section className="sam-card" style={{ gap: 'var(--sam-space-3)' }}>
            <strong style={{ color: 'var(--sam-forest)', fontSize: 17 }}>
              Personal shopping lists
            </strong>
            <p style={{ margin: 0, fontSize: 14.5, color: 'var(--sam-ink-secondary)' }}>
              {t(lang, 'scan_personal_note')}
            </p>
            <div className="p6-route-links">
              <Link href="/home" className="p6-primary-btn">
                Type your request <ArrowRight size={15} aria-hidden />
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
