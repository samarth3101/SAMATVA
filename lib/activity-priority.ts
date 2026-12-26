// Pure prioritization and setup-guidance logic for Phase 6C Home & Activity.
// Derives bucket, priority rank, exact destination link, and plain-language action labels
// strictly from real authorized records. Never fabricates urgency or starter data.

import type { ActivityItemDTO, WorkspaceDTO } from './types.ts'

export type SetupSuggestion = {
  workspaceId: string
  workspaceName: string
  title: string
  reason: string
  buttonLabel: string
  href: string
}

export function computeFirstMissingSetup(
  workspaces: WorkspaceDTO[],
  hasPublishedVariantByOrg: Record<string, boolean>,
  hasServiceByOrg: Record<string, boolean>,
  hasLinkedSupplierByOrg: Record<string, boolean>,
): SetupSuggestion | null {
  for (const ws of workspaces) {
    const caps = new Set(
      ws.capabilities && ws.capabilities.length
        ? ws.capabilities
        : ws.kind === 'shop'
          ? ['sell_retail', 'procure', 'buy']
          : ['sell_wholesale', 'buy'],
    )
    const canManage = ws.role === 'owner' || ws.role === 'manager'
    if (!canManage) continue

    if (caps.has('sell_retail') && !hasPublishedVariantByOrg[ws.organization_id]) {
      return {
        workspaceId: ws.organization_id,
        workspaceName: ws.name,
        title: `List your first product for ${ws.name}`,
        reason: 'Add a product with price and opening count so local buyers can find it.',
        buttonLabel: 'List a product',
        href: `/explore?create=variant&org=${encodeURIComponent(ws.organization_id)}`,
      }
    }
    if (caps.has('service_provider') && !hasServiceByOrg[ws.organization_id]) {
      return {
        workspaceId: ws.organization_id,
        workspaceName: ws.name,
        title: `Offer your first service for ${ws.name}`,
        reason: 'Publish a quote-based service with no physical stock records.',
        buttonLabel: 'Offer a service',
        href: `/explore?create=service&org=${encodeURIComponent(ws.organization_id)}`,
      }
    }
    if (caps.has('procure') && !hasLinkedSupplierByOrg[ws.organization_id]) {
      return {
        workspaceId: ws.organization_id,
        workspaceName: ws.name,
        title: `Connect a supplier for ${ws.name}`,
        reason: 'Link a trusted supplier before sending private restock requests.',
        buttonLabel: 'Connect a supplier',
        href: `/merchant?org=${encodeURIComponent(ws.organization_id)}&tab=2`,
      }
    }
  }
  return null
}

/**
 * Sorts authorized tasks by:
 *   1. bucket (`needs_you` -> `waiting` -> `completed`)
 *   2. priorityRank (`1` conflicts/shortages/expiring, `2` pending replies/receipts, `3` waiting, `4` completed)
 *   3. nearest deadline (if present)
 *   4. most recent update
 *   5. stable entity id
 */
export function sortActivityTasks(items: ActivityItemDTO[]): ActivityItemDTO[] {
  const bucketOrder = { needs_you: 0, waiting: 1, completed: 2 }
  return [...items].sort((a, b) => {
    const ba = bucketOrder[a.bucket ?? (a.urgent ? 'needs_you' : 'waiting')]
    const bb = bucketOrder[b.bucket ?? (b.urgent ? 'needs_you' : 'waiting')]
    if (ba !== bb) return ba - bb

    const pa = a.priorityRank ?? (a.urgent ? 2 : 3)
    const pb = b.priorityRank ?? (b.urgent ? 2 : 3)
    if (pa !== pb) return pa - pb

    if (a.deadlineIso && b.deadlineIso && a.deadlineIso !== b.deadlineIso) {
      return new Date(a.deadlineIso).getTime() - new Date(b.deadlineIso).getTime()
    }
    if (a.deadlineIso && !b.deadlineIso) return -1
    if (!a.deadlineIso && b.deadlineIso) return 1

    const ta = new Date(a.timestamp).getTime()
    const tb = new Date(b.timestamp).getTime()
    if (ta !== tb) return tb - ta

    return a.id.localeCompare(b.id)
  })
}

export function pickTopHomeTask(
  items: ActivityItemDTO[],
  activeWorkspaceId?: string | null,
  actingMode?: string | null,
  includeAllWorkspaces = false,
): ActivityItemDTO | null {
  const sorted = sortActivityTasks(items)
  const needsYou = sorted.filter((i) => (i.bucket ?? (i.urgent ? 'needs_you' : 'waiting')) === 'needs_you')
  if (includeAllWorkspaces) return needsYou[0] ?? null
  if (!activeWorkspaceId || actingMode === 'personal') {
    return needsYou.find((i) => !i.workspaceId) ?? null
  }
  const exactRole = needsYou.find(
    (i) =>
      i.workspaceId === activeWorkspaceId &&
      (!actingMode || !i.actingMode || i.actingMode === actingMode),
  )
  return exactRole ?? null
}
