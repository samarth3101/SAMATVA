import { getAuthContext } from '../../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../../lib/http'
import { confirmReceiptSchema, extractPgError } from '../../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'merchant:confirm_receipt', 30, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 64_000)
    const parsed = confirmReceiptSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid receipt details.' }, 400)
    }

    const d = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('confirm_delivery_receipt', {
      p_shop_org_id: d.shopOrgId,
      p_supplier_org_id: d.supplierOrgId ?? null,
      p_supplier_name: d.supplierName,
      p_po_number: d.poNumber,
      p_invoice_number: d.invoiceNumber,
      p_order_total_paise: d.orderTotalPaise,
      p_invoice_total_paise: d.invoiceTotalPaise,
      p_order_lines: d.orderLines,
      p_invoice_lines: d.invoiceLines,
      p_counts: d.counts,
      p_count_complete: true,
      p_approve_changes: d.approveChanges,
      p_share_with_supplier: d.shareWithSupplier,
      p_document_ids: d.documentIds,
      p_idempotency_key: d.idempotencyKey,
      p_draft_id: d.draftId ?? null,
      p_expected_draft_revision: d.expectedDraftRevision ?? null,
      p_order_document_id: d.orderDocumentId ?? null,
      p_invoice_document_id: d.invoiceDocumentId ?? null,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ receipt: data }, 201)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to confirm receipt.' }, 500)
  }
}
