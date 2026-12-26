import { z } from 'zod'
import {
  getAuthContext,
  getExploreCatalog,
  getProcurementBundle,
  getUnifiedActivity,
} from '../../../../lib/dal'
import { getInterpretMaxAttempts, isSarvamDisabled } from '../../../../lib/config'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import { buildStageAccounting } from '../../../../lib/provider-usage'
import { sortActivityTasks } from '../../../../lib/activity-priority'
import { extractInvoiceReference, summarizeInvoiceBalance } from '../../../../lib/invoice-lookup'
import {
  buildDraftReadbackText,
  reconcileDraftPendingOps,
  requestDraftSchema,
  resolveRequestDraft,
  type DraftPendingOp,
} from '../../../../lib/request-draft'
import { extractPgError, uuidSchema } from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const resolveBodySchema = z.object({
  text: z.string().trim().max(650).optional().default(''),
  lookupSkus: z.array(z.number().int().min(0).max(999_999)).max(20).optional(),
  source: z.enum(['typed', 'transcript', 'reviewed_document']).optional().default('typed'),
  language: z.enum(['en-IN', 'hi-IN', 'mr-IN']).optional().default('en-IN'),
  activeWorkspaceId: uuidSchema.nullable().optional(),
  actingMode: z
    .enum(['personal', 'sell_retail', 'sell_wholesale', 'service_provider', 'procure'])
    .optional()
    .default('personal'),
  includeAllWorkspaces: z.boolean().optional().default(false),
  draftId: z.string().max(80).optional(),
  expectedServerRevision: z.number().int().min(1).nullable().optional(),
  previousDraft: requestDraftSchema.nullable().optional(),
  persist: z.boolean().optional().default(false),
})

type ShopOptOut = {
  shopOrgId: string
  shopName: string
  locality: string
  retailPricePaise: number
  availabilityBand: string
  windowLabel: string
}

/**
 * Shared server-side multi-intent request resolver (Phase 6B + independent review fixes).
 * - Never trusts client-provided roles/capabilities: checks active membership & capability.
 * - Supports direct SKU offer lookup (`lookupSkus`) without reparsing display labels.
 * - Separates `expectedServerRevision` from local `draft.revision` to prevent false 409s.
 * - Scopes tasks strictly to the active role/workspace unless `includeAllWorkspaces` is explicit.
 * - Offline by default (`SAMATVA_DISABLE_SARVAM=1` -> zero outbound AI calls).
 */
export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'requests:resolve', 60, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 32_000)
    const parsed = resolveBodySchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid request.' }, 400)
    }

    const d = parsed.data
    // Re-verify active workspace membership & capability strictly server-side
    let verifiedOrgId: string | null = null
    let verifiedMode: 'personal' | 'sell_retail' | 'sell_wholesale' | 'service_provider' | 'procure' = 'personal'
    if (d.activeWorkspaceId) {
      const ws = auth.ctx.workspaces.find((w) => w.organization_id === d.activeWorkspaceId)
      if (!ws) {
        return jsonNoStore({ error: 'You do not have active access to that workspace.' }, 403)
      }
      verifiedOrgId = ws.organization_id
      const caps = new Set(ws.capabilities ?? [])
      if (
        d.actingMode !== 'personal' &&
        (caps.has(d.actingMode) ||
          (ws.kind === 'shop' && (d.actingMode === 'sell_retail' || d.actingMode === 'procure')) ||
          (ws.kind === 'supplier' && d.actingMode === 'sell_wholesale'))
      ) {
        verifiedMode = d.actingMode
      } else {
        verifiedMode = ws.kind === 'supplier' ? 'sell_wholesale' : 'sell_retail'
      }
    }

    const catalog = await getExploreCatalog(auth.ctx.supabase)
    const buildOffersMap = (skus: number[]) => {
      const out: Record<number, ShopOptOut[]> = {}
      for (const sku of Array.from(new Set(skus))) {
        out[sku] = catalog.offers
          .filter((o) => o.sku === sku && o.active)
          .map((o) => ({
            shopOrgId: o.shop_org_id,
            shopName: o.shop_name,
            locality: o.locality,
            retailPricePaise: o.retail_price_paise,
            availabilityBand: o.availability_band,
            windowLabel: o.delivery_window_label,
          }))
      }
      return out
    }

    // Fast direct SKU lookup (fixes 25 kg basmati confirmation dropping shop offers!)
    if (d.lookupSkus && d.lookupSkus.length > 0 && !d.text.trim()) {
      return jsonNoStore({
        shopOptionsBySku: buildOffersMap(d.lookupSkus),
        lookupFailed: false,
      })
    }

    if (!d.text.trim()) {
      return jsonNoStore({ error: 'Enter a request first.' }, 400)
    }

    const draft = resolveRequestDraft({
      text: d.text,
      language: d.language,
      source: d.source,
      scope: { workspaceId: verifiedOrgId, actingAs: verifiedMode },
      catalog: catalog.variants,
      services: catalog.services,
      previous: d.previousDraft ?? null,
      draftId: d.draftId,
    })

    let taskSummary: Array<{ id: string; title: string; reason?: string; primaryActionLabel?: string; href: string }> = []
    let readbackText = buildDraftReadbackText(draft, catalog.variants)
    let matchingQuoteRequests: Array<{ id: string; requestNumber: number; title: string; retailerName: string; href: string }> = []

    if (draft.intent === 'show_tasks') {
      const allTasks = sortActivityTasks(await getUnifiedActivity(auth.ctx))
      const scoped = allTasks.filter((item) => {
        if (item.bucket !== 'needs_you') return false
        if (d.includeAllWorkspaces) return true
        if (!verifiedOrgId || verifiedMode === 'personal') return !item.workspaceId
        return item.workspaceId === verifiedOrgId && (!item.actingMode || item.actingMode === verifiedMode)
      })
      taskSummary = scoped.slice(0, 5).map((item) => ({
        id: item.id,
        title: item.title,
        reason: item.reason,
        primaryActionLabel: item.primaryActionLabel,
        href: item.href,
      }))
      readbackText = taskSummary.length
        ? `${taskSummary.length} task${taskSummary.length === 1 ? '' : 's'} need${taskSummary.length === 1 ? 's' : ''} your review: ${taskSummary.map((t) => t.title).join('; ')}.`
        : d.language === 'mr-IN'
          ? 'या कार्यक्षेत्रात कोणतीही मंजुरी बाकी नाही.'
          : d.language === 'hi-IN'
            ? 'इस कार्यस्थल में कोई मंज़ूरी लंबित नहीं है।'
            : 'No approvals are waiting in this workspace.'
    } else if (draft.intent === 'invoice_balance') {
      const scopedOrgIds = verifiedOrgId
        ? [verifiedOrgId]
        : d.includeAllWorkspaces
          ? auth.ctx.workspaces.map((w) => w.organization_id)
          : []
      if (scopedOrgIds.length === 0) {
        readbackText = 'Switch to a business workspace to check invoice balances.'
        draft.questions.push({
          field: 'workspace',
          message: readbackText,
        })
      } else {
        const orFilter = `shop_org_id.in.(${scopedOrgIds.join(',')}),supplier_org_id.in.(${scopedOrgIds.join(',')})`
        const explicitRef = extractInvoiceReference(d.text)
        let invQuery = auth.ctx.supabase
          .from('supplier_invoices')
          .select('id, invoice_number, shop_org_id, supplier_org_id, supplier_name, total_paise, newly_billed_paise, status')
          .or(orFilter)
        if (explicitRef) {
          invQuery = invQuery.ilike('invoice_number', explicitRef)
        } else {
          invQuery = invQuery.order('created_at', { ascending: false }).limit(40)
        }
        const invRes = await invQuery
        if (invRes.error) {
          const mapped = extractPgError(invRes.error)
          return jsonNoStore({ error: `Could not load invoices: ${mapped.message}` }, mapped.status)
        }
        const matchedInvoices = invRes.data ?? []
        const matchedIds = matchedInvoices.map((i) => String(i.id))
        let claimRows: Array<Record<string, unknown>> = []
        if (matchedIds.length > 0) {
          const claimRes = await auth.ctx.supabase
            .from('supplier_claims')
            .select('id, invoice_id, shop_org_id, supplier_org_id, outstanding_qty, value_due_paise, status')
            .in('invoice_id', matchedIds)
          if (claimRes.error) {
            const mapped = extractPgError(claimRes.error)
            return jsonNoStore({ error: `Could not load invoice claims: ${mapped.message}` }, mapped.status)
          }
          claimRows = (claimRes.data ?? []) as Array<Record<string, unknown>>
        }
        const invMap = new Map(matchedInvoices.map((i) => [String(i.id), String(i.invoice_number)]))
        const summary = summarizeInvoiceBalance(
          d.text,
          matchedInvoices.map((i) => ({
            id: String(i.id),
            invoice_number: String(i.invoice_number),
            shop_org_id: String(i.shop_org_id),
            supplier_org_id: (i.supplier_org_id as string | null) ?? null,
            supplier_name: (i.supplier_name as string | null) ?? null,
            total_paise: Number(i.total_paise),
            newly_billed_paise: Number(i.newly_billed_paise),
            status: String(i.status),
          })),
          claimRows.map((c) => ({
            id: String(c.id),
            invoice_id: String(c.invoice_id),
            invoice_number: invMap.get(String(c.invoice_id)) ?? '',
            outstanding_qty: Number(c.outstanding_qty),
            value_due_paise: Number(c.value_due_paise),
            status: String(c.status),
            shop_org_id: String(c.shop_org_id),
            supplier_org_id: (c.supplier_org_id as string | null) ?? null,
          })),
          {
            activeWorkspaceId: verifiedOrgId,
            actingMode: verifiedMode,
            shopOrgIds: auth.ctx.shopWorkspaces.map((w) => w.organization_id),
            supplierOrgIds: auth.ctx.supplierWorkspaces.map((w) => w.organization_id),
          },
        )
        readbackText = summary.message
        taskSummary = summary.matches.map((m) => ({
          id: m.invoiceId,
          title:
            summary.mode === 'clarify'
              ? `${m.invoiceNumber} · ${m.counterpartyLabel}`
              : `${m.invoiceNumber} · ${m.openQty} due`,
          reason:
            m.billedPaise !== m.totalPaise
              ? `₹${(m.billedPaise / 100).toLocaleString('en-IN')} newly billed (₹${(m.totalPaise / 100).toLocaleString('en-IN')} total) · ₹${(m.openValuePaise / 100).toLocaleString('en-IN')} open claim value`
              : `₹${(m.billedPaise / 100).toLocaleString('en-IN')} newly billed · ₹${(m.openValuePaise / 100).toLocaleString('en-IN')} open claim value`,
          primaryActionLabel: 'Review invoice',
          href: m.href,
        }))
        if (summary.mode === 'clarify') {
          draft.questions.push({ field: 'invoice', message: summary.message })
        }
      }
    } else if (draft.intent === 'supplier_quote_draft' && draft.quoteDraft) {
      const proc = await getProcurementBundle(auth.ctx.supabase, catalog.variants)
      const supOrgIds = new Set(auth.ctx.supplierWorkspaces.map((w) => w.organization_id))
      const openReqs = proc.requests.filter(
        (r) =>
          supOrgIds.has(r.supplier_org_id) &&
          (!verifiedOrgId || r.supplier_org_id === verifiedOrgId) &&
          ['sent', 'quoted', 'declined'].includes(r.status) &&
          !r.linked_po_id,
      )
      matchingQuoteRequests = openReqs.slice(0, 5).map((r) => ({
        id: r.id,
        requestNumber: r.request_number,
        title: `Restock #${r.request_number} · ${r.requested_qty} × ${r.pack_name}`,
        retailerName: r.retailer_name ?? 'Shop',
        href: `/procurement?focus=${encodeURIComponent(r.id)}&org=${encodeURIComponent(r.supplier_org_id)}&mode=sell_wholesale`,
      }))
    }

    const goodsSkus = draft.lines
      .filter((l): l is Extract<typeof l, { kind: 'goods' }> => l.kind === 'goods' && l.sku !== null)
      .map((l) => l.sku!)
    const shopOptionsBySku = buildOffersMap(goodsSkus)

    let persistedId: string | null = null
    let persistedRevision: number | null = null
    if (d.persist) {
      const isUuid = d.draftId && uuidSchema.safeParse(d.draftId).success
      if (isUuid && (d.expectedServerRevision === null || d.expectedServerRevision === undefined)) {
        return jsonNoStore(
          { error: 'Expected revision is required when updating an existing draft.', code: 'STALE_VERSION' },
          409,
        )
      }
      if (isUuid) {
        const { data: existingRow, error: exErr } = await auth.ctx.supabase
          .from('request_drafts')
          .select('draft_json')
          .eq('id', d.draftId!)
          .eq('user_id', auth.ctx.user.id)
          .maybeSingle()
        if (exErr) {
          const mapped = extractPgError(exErr)
          return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
        }
        const storedParsed = existingRow ? requestDraftSchema.safeParse(existingRow.draft_json) : null
        const storedOps = (storedParsed?.success ? storedParsed.data.pendingOps : undefined) as
          | Record<string, DraftPendingOp>
          | undefined
        const mergedOps = reconcileDraftPendingOps(
          [storedOps, d.previousDraft?.pendingOps, draft.pendingOps],
          draft,
        )
        draft.pendingOps = Object.keys(mergedOps).length > 0 ? mergedOps : undefined
      }
      const expectedRev = isUuid ? d.expectedServerRevision! : null
      const { data: saved, error: saveErr } = await auth.ctx.supabase.rpc('save_request_draft', {
        p_draft_id: isUuid ? d.draftId : null,
        p_workspace_org_id: verifiedOrgId,
        p_acting_mode: verifiedMode,
        p_language: d.language,
        p_draft_json: draft,
        p_expected_revision: expectedRev,
      })
      if (!saveErr && saved) {
        const s = saved as { id: string; revision: number }
        persistedId = s.id
        persistedRevision = s.revision
        draft.id = s.id
        draft.revision = s.revision
      } else if (saveErr && !saveErr.message?.toLowerCase().includes('save_request_draft')) {
        const mapped = extractPgError(saveErr)
        return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
      }
    }

    const disabled = isSarvamDisabled()
    const maxAttempts = getInterpretMaxAttempts()
    // Phase 6 resolver runs deterministically/simulated until live multi-intent resolver wiring is authorized.
    const providerMode = 'simulated' as const

    return jsonNoStore({
      draft,
      readbackText,
      shopOptionsBySku,
      taskSummary,
      matchingQuoteRequests,
      persistedId,
      persistedRevision,
      providerMode,
      providerAccounting: buildStageAccounting(
        'interpret',
        disabled || !process.env.SARVAM_API_KEY?.trim() ? 'simulated' : providerMode,
        maxAttempts,
        0,
      ),
    })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Could not review that request. Please try again.' }, 500)
  }
}
