'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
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
import type { WorkspaceDTO } from '../../lib/types'
import type { SyncStatus } from '../../lib/supabase/realtime'
import { FloatingIslandNav, type NavSection } from './floating-island-nav'

export function ConnectedShell({
  active,
  workspaces,
  activeWorkspaceId,
  displayName,
  syncStatus,
}: {
  active: NavSection
  workspaces: WorkspaceDTO[]
  activeWorkspaceId?: string
  displayName: string
  syncStatus?: SyncStatus
}) {
  const router = useRouter()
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
        ? 'Reconnecting…'
        : syncStatus === 'offline'
          ? 'Offline'
          : syncStatus === 'unavailable'
            ? 'Sync unavailable'
            : syncStatus === 'connecting'
              ? 'Connecting…'
              : 'Connected mode'

  const syncClass =
    syncStatus === 'live' || !syncStatus
      ? 'conn-pill'
      : syncStatus === 'reconnecting' || syncStatus === 'connecting'
        ? 'conn-pill warn'
        : 'conn-pill err'

  function handleWorkspaceSwitch(value: string) {
    if (value === 'personal') {
      void fetch('/api/workspaces/preference', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: null }),
      }).catch(() => {})
      router.push('/home')
      return
    }
    const [modePrefix, rawOrgId] = value.includes(':') ? value.split(':') : ['', value]
    const target = workspaces.find((w) => w.organization_id === rawOrgId)
    if (!target) return
    void fetch('/api/workspaces/preference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ organizationId: target.organization_id }),
    }).catch(() => {})

    const openAsSupplier = modePrefix === 'supplier' || (modePrefix === '' && target.kind === 'supplier')
    if (openAsSupplier) {
      router.push(`/supplier?org=${encodeURIComponent(target.organization_id)}`)
    } else {
      router.push(`/merchant?org=${encodeURIComponent(target.organization_id)}`)
    }
  }

  return (
    <>
      <header className="sam-header">
        <div className="container bar conn-bar sam-bar">
          <Link href="/home" className="logo sam-logo">
            <img src="/icon.svg" alt="" width="34" height="34" />
            <span>SAMATVA</span>
          </Link>

          <nav className="conn-nav sam-desktop-nav" aria-label="Workspace navigation">
            <Link href="/home" aria-current={active === 'home' ? 'page' : undefined}>
              <Home size={15} />
              Home
            </Link>
            <Link href="/explore" aria-current={active === 'explore' ? 'page' : undefined}>
              <Compass size={15} />
              Explore
            </Link>
            <Link href="/market" aria-current={active === 'market' ? 'page' : undefined}>
              <ShoppingBasket size={15} />
              Market
            </Link>
            <Link href="/procurement" aria-current={active === 'procurement' ? 'page' : undefined}>
              <Package size={15} />
              Trade
            </Link>
            <Link href="/activity" aria-current={active === 'activity' ? 'page' : undefined}>
              <Clock size={15} />
              Activity
            </Link>
            {hasShop && (
              <Link href="/merchant" aria-current={active === 'merchant' ? 'page' : undefined}>
                <Store size={15} />
                Merchant
              </Link>
            )}
            {hasSupplier && (
              <Link href="/supplier" aria-current={active === 'supplier' ? 'page' : undefined}>
                <Truck size={15} />
                Supplier
              </Link>
            )}
            <Link href="/scan" aria-current={active === 'scan' ? 'page' : undefined}>
              <ScanLine size={15} />
              Scan
            </Link>
            <Link href="/account" aria-current={active === 'account' ? 'page' : undefined}>
              <User size={15} />
              Account
            </Link>
          </nav>

          <div className="conn-actions sam-header-actions">
            <select
              className="conn-switcher sam-ws-pill"
              aria-label="Switch verified workspace"
              value={
                activeWorkspaceId
                  ? active === 'supplier'
                    ? `supplier:${activeWorkspaceId}`
                    : active === 'merchant'
                      ? `shop:${activeWorkspaceId}`
                      : workspaces.find((w) => w.organization_id === activeWorkspaceId)?.kind === 'supplier'
                        ? `supplier:${activeWorkspaceId}`
                        : `shop:${activeWorkspaceId}`
                  : 'personal'
              }
              onChange={(e) => handleWorkspaceSwitch(e.target.value)}
            >
              <option value="personal">Personal · {displayName}</option>
              {workspaces.flatMap((w) => {
                const isShopRole =
                  w.kind === 'shop' ||
                  Boolean(w.capabilities?.some((c) => ['sell_retail', 'procure', 'service_provider'].includes(c)))
                const isSupRole =
                  w.kind === 'supplier' || Boolean(w.capabilities?.includes('sell_wholesale'))
                const opts = []
                if (isShopRole) {
                  opts.push(
                    <option key={`shop-${w.organization_id}`} value={`shop:${w.organization_id}`}>
                      Business · {w.name}
                    </option>,
                  )
                }
                if (isSupRole) {
                  opts.push(
                    <option key={`sup-${w.organization_id}`} value={`supplier:${w.organization_id}`}>
                      Supplier · {w.name}
                    </option>,
                  )
                }
                return opts
              })}
            </select>
            <span className={syncClass} role="status" aria-live="polite">
              <span className="conn-dot" aria-hidden />
              {syncLabel}
            </span>
          </div>
        </div>
      </header>
      <FloatingIslandNav active={active} />
    </>
  )
}
