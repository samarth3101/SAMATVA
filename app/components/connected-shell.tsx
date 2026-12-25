'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ShoppingBasket, Store, Truck, User } from 'lucide-react'
import type { WorkspaceDTO } from '../../lib/types'
import type { SyncStatus } from '../../lib/supabase/realtime'

export function ConnectedShell({
  active,
  workspaces,
  activeWorkspaceId,
  displayName,
  syncStatus,
}: {
  active: 'market' | 'merchant' | 'supplier' | 'account' | 'onboarding'
  workspaces: WorkspaceDTO[]
  activeWorkspaceId?: string
  displayName: string
  syncStatus?: SyncStatus
}) {
  const router = useRouter()
  const hasShop = workspaces.some((w) => w.kind === 'shop')
  const hasSupplier = workspaces.some((w) => w.kind === 'supplier')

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

  return (
    <header>
      <div className="container bar conn-bar">
        <Link href="/market" className="logo" style={{ textDecoration: 'none', color: 'inherit' }}>
          <img src="/icon.svg" alt="" width="34" height="34" />
          SAMATVA
        </Link>

        <nav className="conn-nav" aria-label="Workspace navigation">
          <Link href="/market" aria-current={active === 'market' ? 'page' : undefined}>
            <ShoppingBasket size={16} />
            Market
          </Link>
          {hasShop && (
            <Link href="/merchant" aria-current={active === 'merchant' ? 'page' : undefined}>
              <Store size={16} />
              Merchant
            </Link>
          )}
          {hasSupplier && (
            <Link href="/supplier" aria-current={active === 'supplier' ? 'page' : undefined}>
              <Truck size={16} />
              Supplier
            </Link>
          )}
          <Link href="/account" aria-current={active === 'account' ? 'page' : undefined}>
            <User size={16} />
            Account
          </Link>
        </nav>

        <div className="conn-actions">
          {workspaces.length > 1 && (
            <select
              className="conn-switcher"
              aria-label="Switch verified workspace"
              value={active === 'market' ? 'buyer' : activeWorkspaceId ?? ''}
              onChange={(e) => {
                const value = e.target.value
                if (value === 'buyer') {
                  router.push('/market')
                  return
                }
                const target = workspaces.find((w) => w.organization_id === value)
                if (!target) return
                router.push(
                  target.kind === 'shop'
                    ? `/merchant?org=${encodeURIComponent(target.organization_id)}`
                    : `/supplier?org=${encodeURIComponent(target.organization_id)}`,
                )
              }}
            >
              <option value="buyer">Buyer · {displayName}</option>
              {workspaces.map((w) => (
                <option key={w.organization_id} value={w.organization_id}>
                  {w.kind === 'shop' ? 'Shop' : 'Supplier'} · {w.name}
                </option>
              ))}
            </select>
          )}
          <span className={syncClass} role="status" aria-live="polite">
            <span className="conn-dot" aria-hidden />
            {syncLabel}
          </span>
        </div>
      </div>
    </header>
  )
}
