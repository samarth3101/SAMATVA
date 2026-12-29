'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { deskModes, businessDesk } from '../../lib/workspace-nav'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Globe2,
  Bell,
  Building2,
  Package,
  ScanLine,
  ShoppingBasket,
  Store,
  Truck,
  User,
} from 'lucide-react'
import { modeDisplayLabel, normalizeLang, t, type UiLang } from '../../lib/i18n'
import type { ActingMode, WorkspaceDTO } from '../../lib/types'
import type { SyncStatus } from '../../lib/supabase/realtime'
import { SamatvaLogo } from './design-primitives'
import { useIslandHost } from './island-host'
import { FloatingIslandNav, type NavSection } from './floating-island-nav'

// Shared across SPA route transitions so an in-flight preference write on one route
// keeps strictly monotonic ordering against a subsequent choice on the next route.
const prefSeqByUser = new Map<string, number>()
const latestSeqByUser = new Map<string, number>()
const inflightLangByUser = new Map<string, { seq: number; lang: UiLang }>()

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'U'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase()
}

export function ConnectedShell({
  active,
  userId,
  workspaces,
  activeWorkspaceId,
  actingMode,
  preferredLanguage,
  preferenceVersion,
  displayName,
  syncStatus,
  onLanguageChange,
}: {
  active: NavSection
  userId?: string
  workspaces: WorkspaceDTO[]
  activeWorkspaceId?: string
  actingMode?: ActingMode
  preferredLanguage?: string
  preferenceVersion?: number
  displayName: string
  syncStatus?: SyncStatus
  onLanguageChange?: (lang: UiLang) => void
}) {
  const router = useRouter()
  const userKey = userId ?? `name:${displayName}`
  const serverLang = normalizeLang(preferredLanguage)
  const serverVer = preferenceVersion ?? 0

  const [lang, setLang] = useState<UiLang>(() => {
    const inflight = inflightLangByUser.get(userKey)
    if (inflight && inflight.seq > serverVer) return inflight.lang
    return serverLang
  })
  const [menuOpen, setMenuOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const [prefError, setPrefError] = useState<string | null>(null)
  const profileRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const mountedRef = useRef(true)
  const lastSavedRef = useRef<{ orgId: string | null; mode: ActingMode; lang: UiLang; seq: number } | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 6)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const cur = prefSeqByUser.get(userKey) ?? 0
    if (serverVer > cur) {
      prefSeqByUser.set(userKey, serverVer)
    }
    const inflight = inflightLangByUser.get(userKey)
    if (inflight && serverVer >= inflight.seq) {
      inflightLangByUser.delete(userKey)
      setLang(serverLang)
    } else if (!inflight) {
      setLang(serverLang)
    }
  }, [userKey, serverLang, serverVer])

  useEffect(() => {
    if (!menuOpen) return
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false)
        profileRef.current?.focus({ preventScroll: true })
      }
    }
    const onFocus = (event: FocusEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('focusin', onFocus)
    document.addEventListener('pointerdown', onDocClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('pointerdown', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  const hasShop = workspaces.some(w => deskModes(w).includes('sell_retail'))
  const hasSupplier = workspaces.some(w => deskModes(w).includes('sell_wholesale'))

  const syncLabel =
    syncStatus === 'live'
      ? 'Live sync'
      : syncStatus === 'reconnecting'
        ? t(lang, 'reconnecting_status')
        : syncStatus === 'offline' || syncStatus === 'unavailable'
          ? t(lang, 'offline_status')
          : ''

  const selectedWorkspace = workspaces.find(w => w.organization_id === activeWorkspaceId)
  const availableModes = selectedWorkspace ? deskModes(selectedWorkspace) : []
  const intendedMode = actingMode ?? (active === 'supplier' ? 'sell_wholesale' : 'sell_retail')
  const resolvedMode = availableModes.includes(intendedMode) ? intendedMode : availableModes[0] ?? 'personal'

  const setIsland = useIslandHost()
  useLayoutEffect(() => {
    const island = (
      <FloatingIslandNav
        active={active}
        userId={userId}
        language={lang}
        activeWorkspaceId={activeWorkspaceId ?? null}
        actingMode={resolvedMode}
      />
    )
    setIsland(island)
    // A leaving page cannot clear the island already supplied by a newer page.
    return () => setIsland(current => current === island ? null : current)
  }, [setIsland, active, userId, lang, activeWorkspaceId, resolvedMode])

  const selectValue = activeWorkspaceId && resolvedMode !== 'personal' ? `${resolvedMode}:${activeWorkspaceId}` : 'personal'
  const initials = initialsFromName(displayName)

  // Strictly monotonic clientSeq anchored at max(in-memory SPA seq, profiles.preference_version).
  // Stale responses (`staleIgnored: true`) are ALWAYS dropped — never promoted into retries.
  function saveContext(
    orgId: string | null,
    nextMode: ActingMode,
    nextLang: UiLang,
    afterCommit?: () => void,
  ) {
    const base = Math.max(prefSeqByUser.get(userKey) ?? 0, serverVer)
    const seq = base + 1
    prefSeqByUser.set(userKey, seq)
    latestSeqByUser.set(userKey, seq)
    inflightLangByUser.set(userKey, { seq, lang: nextLang })
    lastSavedRef.current = { orgId, mode: nextMode, lang: nextLang, seq }
    if (mountedRef.current) setPrefError(null)

    void (async () => {
      try {
        const res = await fetch('/api/workspaces/preference', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            organizationId: orgId,
            actingMode: nextMode,
            language: nextLang,
            clientSeq: seq,
          }),
        })
        if (!mountedRef.current) return
        if (!res.ok) {
          const d = await res.json().catch(() => ({}))
          if (latestSeqByUser.get(userKey) === seq) {
            setPrefError(d.error || 'Could not save your workspace preference.')
          }
          return
        }
        const data = await res.json().catch(() => ({}))
        if (typeof data.preferenceVersion === 'number' && data.preferenceVersion > (prefSeqByUser.get(userKey) ?? 0)) {
          prefSeqByUser.set(userKey, data.preferenceVersion)
        }
        if (data.staleIgnored) {
          if (inflightLangByUser.get(userKey)?.seq === seq) inflightLangByUser.delete(userKey)
          return
        }
        if (latestSeqByUser.get(userKey) === seq) {
          afterCommit?.()
        }
      } catch {
        if (mountedRef.current && latestSeqByUser.get(userKey) === seq) {
          setPrefError('Could not save your workspace preference. Check your connection.')
        }
      }
    })()
  }

  function handleWorkspaceSwitch(value: string) {
    setMenuOpen(false)
    profileRef.current?.focus({ preventScroll: true })
    if (value === 'personal') {
      saveContext(null, 'personal', lang, () => router.refresh())
      router.push('/home')
      return
    }
    const [rawMode, rawOrgId] = value.includes(':') ? value.split(':') : ['sell_retail', value]
    const target = workspaces.find((w) => w.organization_id === rawOrgId)
    if (!target) return
    const nextMode = rawMode as ActingMode
    if (!deskModes(target).includes(nextMode)) return
    saveContext(target.organization_id, nextMode, lang, () => router.refresh())
    router.push(businessDesk(target, nextMode))
  }

  function handleLanguageSwitch(nextLang: UiLang) {
    setMenuOpen(false)
    profileRef.current?.focus({ preventScroll: true })
    setLang(nextLang)
    onLanguageChange?.(nextLang)
    saveContext(activeWorkspaceId ?? null, resolvedMode, nextLang, () => router.refresh())
  }

  return (
    <>
      <header className="sam-app-header" data-scrolled={scrolled ? 'true' : 'false'}>
        <div className="sam-app-bar">
          <SamatvaLogo href="/home" variant="indigo" size={34} />
          <div className="sam-profile" ref={menuRef}>
            <button
              type="button"
              ref={profileRef}
              className="sam-header-circle sam-header-avatar"
              aria-label={`${t(lang, 'nav_account')} (${displayName})`}
              title={displayName}
              aria-controls={menuOpen ? 'sam-profile-panel' : undefined}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(open => !open)}
            >
              {initials}
            </button>
            {syncStatus === 'live' && (
              <span className="sam-profile-live" role="status" title="Live sync">
                <span>Live sync</span>
              </span>
            )}
            {menuOpen && (
              <div id="sam-profile-panel" className="sam-more-popover">
                <Link href="/account" className="sam-profile-identity" onClick={() => setMenuOpen(false)}>
                  <User size={18} aria-hidden="true" />
                  <span><strong>{displayName}</strong><small>{t(lang, 'nav_account')}</small></span>
                </Link>
                <div className="sam-profile-settings">
                  <label>
                    {lang === 'mr-IN' ? 'कार्यक्षेत्र' : lang === 'hi-IN' ? 'कार्यक्षेत्र' : 'Workspace'}
                    <select
                      className="sam-ws-trigger p6-select-pill sam-ws-pill"
                      data-personal={!activeWorkspaceId || resolvedMode === 'personal' ? 'true' : 'false'}
                      aria-label="Switch workspace and role"
                      value={selectValue}
                      onChange={(e) => handleWorkspaceSwitch(e.target.value)}
                    >
                      <option value="personal">{t(lang, 'personal')}</option>
                      {workspaces.flatMap(w => deskModes(w).map(mode => (
                        <option key={`${mode}:${w.organization_id}`} value={`${mode}:${w.organization_id}`}>
                          {w.name} · {modeDisplayLabel(mode, lang)}
                        </option>
                      )))}
                    </select>
                  </label>
                  <label>
                    {lang === 'en-IN' ? 'Language' : 'भाषा'}
                    <select
                      className="sam-lang-select p6-lang-pill"
                      aria-label="Language"
                      value={lang}
                      onChange={(e) => handleLanguageSwitch(normalizeLang(e.target.value))}
                    >
                      <option value="en-IN">English</option>
                      <option value="hi-IN">हिन्दी</option>
                      <option value="mr-IN">मराठी</option>
                    </select>
                  </label>
                </div>
                <nav aria-label="Desks and shortcuts">
                  <Link href="/activity" aria-current={active === 'activity' ? 'page' : undefined} onClick={() => setMenuOpen(false)}>
                    <Bell size={16} aria-hidden="true" /> {t(lang, 'nav_activity')}
                  </Link>
                  <Link href="/procurement" aria-current={active === 'procurement' ? 'page' : undefined} onClick={() => setMenuOpen(false)}>
                    <Package size={16} aria-hidden="true" /> {t(lang, 'nav_trade')}
                  </Link>
                  <Link href="/market" aria-current={active === 'market' ? 'page' : undefined} onClick={() => setMenuOpen(false)}>
                    <ShoppingBasket size={16} aria-hidden="true" /> {t(lang, 'nav_market')}
                  </Link>
                  {hasShop && (
                    <Link href="/merchant" aria-current={active === 'merchant' ? 'page' : undefined} onClick={() => setMenuOpen(false)}>
                      <Store size={16} aria-hidden="true" /> {t(lang, 'nav_merchant')}
                    </Link>
                  )}
                  {hasSupplier && (
                    <Link href="/supplier" aria-current={active === 'supplier' ? 'page' : undefined} onClick={() => setMenuOpen(false)}>
                      <Truck size={16} aria-hidden="true" /> {t(lang, 'nav_supplier')}
                    </Link>
                  )}
                  <Link href="/scan" aria-current={active === 'scan' ? 'page' : undefined} onClick={() => setMenuOpen(false)}>
                    <ScanLine size={16} aria-hidden="true" /> {t(lang, 'nav_scan')}
                  </Link>
                  <Link href="/world" prefetch={false} onClick={() => setMenuOpen(false)}>
                    <Globe2 size={16} aria-hidden="true" /> SAMATVA World
                  </Link>
                  <Link href="/onboarding" aria-current={active === 'onboarding' ? 'page' : undefined} onClick={() => setMenuOpen(false)}>
                    <Building2 size={16} aria-hidden="true" /> Create workspace
                  </Link>
                </nav>
              </div>
            )}
          </div>
        </div>

        {syncLabel && syncStatus !== 'live' && (
          <div className="p6-pref-err" role="status" aria-live="polite" style={{ background: syncStatus === 'reconnecting' ? 'var(--sam-peach)' : 'var(--sam-err-soft)', color: syncStatus === 'reconnecting' ? 'var(--sam-clay)' : 'var(--sam-err)' }}>
            <span>{syncLabel}</span>
          </div>
        )}

        {prefError && (
          <div className="p6-pref-err" role="alert">
            <span>{prefError}</span>
            <button
              type="button"
              onClick={() => {
                const last = lastSavedRef.current
                if (last) saveContext(last.orgId, last.mode, last.lang, () => router.refresh())
              }}
            >
              Retry
            </button>
          </div>
        )}
      </header>
    </>
  )
}
