// Pure helper for matching explicit invoice references (e.g. "ST-118", "DP-P6-001")
// and summarizing authorized open claim balances without leaking unrelated invoices.

export type AuthorizedInvoiceRef = {
  id: string
  invoice_number: string
  shop_org_id: string
  supplier_org_id: string | null
  supplier_name?: string | null
  shop_name?: string | null
  total_paise: number
  newly_billed_paise: number
  status: string
}

export type AuthorizedClaimRef = {
  id: string
  invoice_id: string
  invoice_number: string
  outstanding_qty: number
  value_due_paise: number
  status: string
  shop_org_id: string
  supplier_org_id: string | null
}

export type InvoiceViewerScope = {
  activeWorkspaceId?: string | null
  actingMode?: string | null
  shopOrgIds?: string[]
  supplierOrgIds?: string[]
}

export function extractInvoiceReference(text: string): string | null {
  const m = /\b([A-Za-z]{2,6}-\d{2,6}|[A-Za-z]{2,6}-[A-Za-z0-9]{1,8}-\d{1,6})\b/.exec(text.trim())
  return m ? m[1].toUpperCase() : null
}

function fmtRs(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
}

function buildRoleAwareInvoiceHref(
  inv: AuthorizedInvoiceRef,
  focusId: string,
  viewer?: InvoiceViewerScope,
): string {
  const shopIds = new Set(viewer?.shopOrgIds ?? [])
  const supIds = new Set(viewer?.supplierOrgIds ?? [])
  const actingOrg = viewer?.activeWorkspaceId ?? null
  const actingMode = viewer?.actingMode ?? null

  const isSupplierView =
    (Boolean(inv.supplier_org_id) &&
      actingOrg === inv.supplier_org_id &&
      actingMode !== 'sell_retail' &&
      actingMode !== 'procure') ||
    (Boolean(inv.supplier_org_id) &&
      supIds.has(inv.supplier_org_id!) &&
      !shopIds.has(inv.shop_org_id))

  if (isSupplierView && inv.supplier_org_id) {
    return `/supplier?org=${encodeURIComponent(inv.supplier_org_id)}&tab=invoices&focus=${encodeURIComponent(focusId)}`
  }
  return `/merchant?org=${encodeURIComponent(inv.shop_org_id)}&tab=2&focus=${encodeURIComponent(focusId)}`
}

export function summarizeInvoiceBalance(
  queryText: string,
  invoices: AuthorizedInvoiceRef[],
  claims: AuthorizedClaimRef[],
  viewer?: InvoiceViewerScope,
): {
  mode: 'matched' | 'clarify' | 'none'
  invoiceRef: string | null
  matches: Array<{
    invoiceId: string
    invoiceNumber: string
    billedPaise: number
    totalPaise: number
    openQty: number
    openValuePaise: number
    status: string
    counterpartyLabel: string
    href: string
  }>
  message: string
} {
  const ref = extractInvoiceReference(queryText)
  const buildEntry = (inv: AuthorizedInvoiceRef) => {
    const invClaims = claims.filter((c) => c.invoice_id === inv.id && c.status !== 'closed')
    const openQty = invClaims.reduce((s, c) => s + c.outstanding_qty, 0)
    const openValuePaise = invClaims.reduce((s, c) => s + c.value_due_paise, 0)
    const focusId = invClaims[0]?.id ?? inv.id
    const counterpartyLabel =
      viewer?.actingMode === 'sell_wholesale'
        ? inv.shop_name || 'Shop'
        : inv.supplier_name || 'Supplier'
    // Preserve explicit zero newly_billed_paise — NEVER fall back with truthy `||`!
    const billedPaise =
      typeof inv.newly_billed_paise === 'number' && Number.isFinite(inv.newly_billed_paise)
        ? inv.newly_billed_paise
        : inv.total_paise
    return {
      invoiceId: inv.id,
      invoiceNumber: inv.invoice_number,
      billedPaise,
      totalPaise: inv.total_paise,
      openQty,
      openValuePaise,
      status: inv.status,
      counterpartyLabel,
      href: buildRoleAwareInvoiceHref(inv, focusId, viewer),
    }
  }

  const formatSingleMessage = (e: ReturnType<typeof buildEntry>) => {
    const chargePart =
      e.billedPaise !== e.totalPaise
        ? `${fmtRs(e.billedPaise)} newly billed (${fmtRs(e.totalPaise)} total)`
        : `${fmtRs(e.billedPaise)} newly billed`
    return `${e.invoiceNumber}: ${chargePart}, ${e.openQty} unit${e.openQty === 1 ? '' : 's'} still due (${fmtRs(e.openValuePaise)}).`
  }

  if (ref) {
    const found = invoices.filter((i) => i.invoice_number.toUpperCase() === ref)
    if (!found.length) {
      return {
        mode: 'none',
        invoiceRef: ref,
        matches: [],
        message: `No authorized invoice matched ${ref} in this workspace.`,
      }
    }
    const entries = found.map(buildEntry)
    if (entries.length > 1) {
      const choices = entries
        .map((e) => e.counterpartyLabel || e.invoiceId.slice(0, 6))
        .join(', ')
      return {
        mode: 'clarify',
        invoiceRef: ref,
        matches: entries,
        message: `Multiple authorized records match ${ref} (${choices}). Choose which supplier or shop invoice to review.`,
      }
    }
    const first = entries[0]
    return {
      mode: 'matched',
      invoiceRef: ref,
      matches: entries,
      message: formatSingleMessage(first),
    }
  }

  const withOpenClaims = invoices.map(buildEntry).filter((e) => e.openQty > 0)

  if (withOpenClaims.length === 0) {
    return {
      mode: 'none',
      invoiceRef: null,
      matches: [],
      message: 'No open invoice balances found in this workspace.',
    }
  }
  if (withOpenClaims.length === 1) {
    return {
      mode: 'matched',
      invoiceRef: withOpenClaims[0].invoiceNumber,
      matches: withOpenClaims,
      message: formatSingleMessage(withOpenClaims[0]),
    }
  }
  return {
    mode: 'clarify',
    invoiceRef: null,
    matches: withOpenClaims.slice(0, 5),
    message: `Multiple invoices have open balances (${withOpenClaims
      .slice(0, 5)
      .map((m) => m.invoiceNumber)
      .join(', ')}). Specify which invoice to inspect.`,
  }
}
