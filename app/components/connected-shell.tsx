'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Building2,
  ChevronDown,
  Clock,
  Compass,
  Home,
  Package,
  ScanLine,
  ShoppingBasket,
  Store,
  Truck,
  User,
} from 'lucide-react'
import '../phase6.css'
import { modeDisplayLabel, normalizeLang, t, type UiLang } from '../../lib/i18n'
import type { ActingMode, WorkspaceDTO } from '../../lib/types'
import type { SyncStatus } from '../../lib/supabase/realtime'
import { FloatingIslandNav, type NavSection } from './floating-island-nav'

// Shared across SPA route transitions so an in-flight preference write on one route
// keeps strictly monotonic ordering against a subsequent choice on the next route.
// Keyed by userId (or displayName fallback) so accounts never share sequence state.
const prefSeqByUser = new Map<string, number>()
const latestSeqByUser = new Map<string, number>()
const inflightLangByUser = new Map<string, { seq: number; lang: UiLang }>()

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
  const [prefError, setPrefError] = useState<string | null>(null)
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
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  const hasShop = workspaces.some(
    (w) =>
      w.kind === 'shop' ||
      Boolean(w.capabilities?.some((c) => ['sell_retail', 'procure', 'service_provider'].includes(c))),
  )
  const hasSupplier = workspaces.some(
    (w) => w.kind === 'supplier' || Boolean(w.capabilities?.includes('sell_wholesale')),
  )

  const syncLabel =
    syncStatus === 'live'
      ? 'Live sync'
      : syncStatus === 'reconnecting'
        ? t(lang, 'reconnecting_status')
        : syncStatus === 'offline' || syncStatus === 'unavailable'
          ? t(lang, 'offline_status')
          : ''

  const resolvedMode: ActingMode =
    actingMode ??
    (activeWorkspaceId
      ? active === 'supplier'
        ? 'sell_wholesale'
        : active === 'merchant'
          ? 'sell_retail'
          : workspaces.find((w) => w.organization_id === activeWorkspaceId)?.kind === 'supplier'
            ? 'sell_wholesale'
            : 'sell_retail'
      : 'personal')

  const selectValue = activeWorkspaceId ? `${resolvedMode}:${activeWorkspaceId}` : 'personal'

  // Strictly monotonic clientSeq anchored at max(in-memory SPA seq, profiles.preference_version).
  // Stale responses (`staleIgnored: true`) are ALWAYS dropped — never promoted into retries!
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
          // Never promote a stale/superseded choice into a new write!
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
    if (value === 'personal') {
      saveContext(null, 'personal', lang, () => router.refresh())
      router.push('/home')
      return
    }
    const [rawMode, rawOrgId] = value.includes(':') ? value.split(':') : ['sell_retail', value]
    const target = workspaces.find((w) => w.organization_id === rawOrgId)
    if (!target) return
    const nextMode = rawMode as ActingMode
    saveContext(target.organization_id, nextMode, lang, () => router.refresh())
    if (nextMode === 'sell_wholesale') {
      router.push(`/supplier?org=${encodeURIComponent(target.organization_id)}`)
    } else if (nextMode === 'sell_retail' || nextMode === 'procure') {
      router.push(`/merchant?org=${encodeURIComponent(target.organization_id)}`)
    } else {
      router.push(`/procurement?org=${encodeURIComponent(target.organization_id)}&mode=${nextMode}`)
    }
  }

  function handleLanguageSwitch(nextLang: UiLang) {
    setLang(nextLang)
    onLanguageChange?.(nextLang)
    saveContext(activeWorkspaceId ?? null, resolvedMode, nextLang, () => router.refresh())
  }

  const isSecondaryActive = ['market', 'merchant', 'supplier', 'scan', 'onboarding'].includes(active)

  return (
    <>
      <header className="p6-header">
        <div className="p6-bar">
          <Link href="/home" className="p6-brand">
            <img src="/icon.svg" alt="" width="30" height="30" />
            <span>SAMATVA</span>
          </Link>

          <nav className="p6-nav" aria-label="Workspace navigation">
            <Link href="/home" aria-current={active === 'home' ? 'page' : undefined}>
              <Home size={15} /> {t(lang, 'nav_home')}
            </Link>
            <Link href="/explore" aria-current={active === 'explore' ? 'page' : undefined}>
              <Compass size={15} /> {t(lang, 'nav_explore')}
            </Link>
            <Link href="/procurement" aria-current={active === 'procurement' ? 'page' : undefined}>
              <Package size={15} /> {t(lang, 'nav_trade')}
            </Link>
            <Link href="/activity" aria-current={active === 'activity' ? 'page' : undefined}>
              <Clock size={15} /> {t(lang, 'nav_activity')}
            </Link>

            <div className="p6-menu-wrap" ref={menuRef}>
              <button
                type="button"
                className="p6-nav-menu-btn"
                data-active={isSecondaryActive}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => setMenuOpen((v) => !v)}
              >
                {t(lang, 'nav_workspace')} <ChevronDown size={14} />
              </button>
              {menuOpen && (
                <div className="p6-popover" role="menu">
                  <Link href="/market" role="menuitem" onClick={() => setMenuOpen(false)}>
                    <ShoppingBasket size={16} /> {t(lang, 'nav_market')}
                  </Link>
                  {hasShop && (
                    <Link href="/merchant" role="menuitem" onClick={() => setMenuOpen(false)}>
                      <Store size={16} /> {t(lang, 'nav_merchant')}
                    </Link>
                  )}
                  {hasSupplier && (
                    <Link href="/supplier" role="menuitem" onClick={() => setMenuOpen(false)}>
                      <Truck size={16} /> {t(lang, 'nav_supplier')}
                    </Link>
                  )}
                  <Link href="/scan" role="menuitem" onClick={() => setMenuOpen(false)}>
                    <ScanLine size={16} /> {t(lang, 'nav_scan')}
                  </Link>
                  <Link href="/onboarding" role="menuitem" onClick={() => setMenuOpen(false)}>
                    <Building2 size={16} /> {t(lang, 'btn_run_business')}
                  </Link>
                  <Link href="/account" role="menuitem" onClick={() => setMenuOpen(false)}>
                    <User size={16} /> {t(lang, 'nav_account')}
                  </Link>
                </div>
              )}
            </div>

            <Link href="/account" aria-current={active === 'account' ? 'page' : undefined}>
              <User size={15} /> {t(lang, 'nav_account')}
            </Link>
          </nav>

          <div className="p6-controls">
            <select
              className="p6-select-pill sam-ws-pill"
              aria-label="Switch workspace and role"
              value={selectValue}
              onChange={(e) => handleWorkspaceSwitch(e.target.value)}
            >
              <option value="personal">
                {t(lang, 'personal')} · {displayName}
              </option>
              {workspaces.flatMap((w) => {
                const caps = new Set(w.capabilities ?? [])
                const isShopRole =
                  w.kind === 'shop' || caps.has('sell_retail') || caps.has('procure')
                const isSupRole = w.kind === 'supplier' || caps.has('sell_wholesale')
                const isSvcRole = caps.has('service_provider')
                const opts = []
                if (isShopRole) {
                  opts.push(
                    <option key={`sell_retail:${w.organization_id}`} value={`sell_retail:${w.organization_id}`}>
                      {w.name} · {modeDisplayLabel('sell_retail', lang)}
                    </option>,
                  )
                }
                if (isSupRole) {
                  opts.push(
                    <option key={`sell_wholesale:${w.organization_id}`} value={`sell_wholesale:${w.organization_id}`}>
                      {w.name} · {modeDisplayLabel('sell_wholesale', lang)}
                    </option>,
                  )
                }
                if (isSvcRole && !isShopRole) {
                  opts.push(
                    <option key={`service_provider:${w.organization_id}`} value={`service_provider:${w.organization_id}`}>
                      {w.name} · {modeDisplayLabel('service_provider', lang)}
                    </option>,
                  )
                }
                return opts
              })}
            </select>

            <select
              className="p6-lang-pill"
              aria-label="Language"
              value={lang}
              onChange={(e) => handleLanguageSwitch(normalizeLang(e.target.value))}
            >
              <option value="en-IN">EN</option>
              <option value="hi-IN">हिं</option>
              <option value="mr-IN">मर</option>
            </select>

            {syncLabel && (
              <span className="p6-sync-dot" data-status={syncStatus} role="status" aria-live="polite">
                {syncLabel}
              </span>
            )}
          </div>
        </div>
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
      <FloatingIslandNav
        active={active}
        language={lang}
        activeWorkspaceId={activeWorkspaceId ?? null}
        actingMode={resolvedMode}
      />
    </>
  )
}
