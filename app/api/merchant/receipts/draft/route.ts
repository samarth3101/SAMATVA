import { z } from 'zod'
import { getAuthContext } from '../../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../../lib/http'
import { extractPgError, receiptDraftSchema, uuidSchema } from '../../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const discardSchema = z.object({
  draftId: uuidSchema,
  expectedRevision: z.number().int().min(1),
})

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'merchant:receipt_draft', 40, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 64_000)
    const parsed = receiptDraftSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid draft payload.' }, 400)
    }

    const d = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('save_receipt_draft', {
      p_shop_org_id: d.shopOrgId,
      p_draft_id: d.draftId ?? null,
      p_expected_revision: d.expectedRevision ?? null,
      p_supplier_org_id: d.supplierOrgId ?? null,
      p_supplier_name: d.supplierName,
      p_po_number: d.poNumber,
      p_invoice_number: d.invoiceNumber,
      p_order_total_paise: d.orderTotalPaise ?? null,
      p_invoice_total_paise: d.invoiceTotalPaise ?? null,
      p_order_lines: d.orderLines,
      p_invoice_lines: d.invoiceLines,
      p_counts: d.counts,
      p_document_ids: d.documentIds,
      p_order_page_origin: d.orderPageOrigin,
      p_invoice_page_origin: d.invoicePageOrigin,
      p_order_page_status: d.orderPageStatus,
      p_invoice_page_status: d.invoicePageStatus,
      p_order_document_id: d.orderDocumentId ?? null,
      p_invoice_document_id: d.invoiceDocumentId ?? null,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ draft: data }, 201)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to save draft.' }, 500)
  }
}

export async function DELETE(req: Request) {
  const blocked = guardMutationRequest(req, 'merchant:receipt_draft_del', 30, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 4_000)
    const parsed = discardSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid draft ID.' }, 400)
    }
    const { data, error } = await auth.ctx.supabase.rpc('discard_receipt_draft', {
      p_draft_id: parsed.data.draftId,
      p_expected_revision: parsed.data.expectedRevision,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ draft: data })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to discard draft.' }, 500)
  }
}
