import { z } from 'zod'
import { getAuthContext } from '../../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../../lib/http'
import { samples } from '../../../../../lib/delivery'
import { extractPgError, uuidSchema } from '../../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const draftSchema = z.object({
  shopOrgId: uuidSchema,
  docKind: z.enum(['purchase_order', 'invoice']),
  language: z.enum(['mr-IN', 'hi-IN', 'en-IN', 'indic']).default('indic'),
  sourceOrigin: z.enum(['sample_fixture', 'manual']),
  extractedDraft: z
    .object({
      reference: z.string().max(96),
      total: z.number().finite().nonnegative().nullable(),
      rows: z
        .array(
          z.object({
            name: z.string().max(96),
            size: z.string().max(48),
            quantity: z.number().int().nonnegative().nullable(),
            rate: z.number().finite().nonnegative().nullable(),
          }),
        )
        .min(1)
        .max(12),
    })
    .optional(),
})

/**
 * Saves a document extraction draft (sample fixture or manual entry).
 * Zero live Sarvam calls; NEVER adds stock.
 */
export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'merchant:doc_draft', 30, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 32_000)
    const parsed = draftSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid document draft.' }, 400)
    }

    const d = parsed.data
    const payload =
      d.sourceOrigin === 'sample_fixture'
        ? d.docKind === 'purchase_order'
          ? samples[0]
          : samples[1]
        : d.extractedDraft

    if (!payload) {
      return jsonNoStore({ error: 'Draft rows are required for manual entry.' }, 400)
    }

    const { data, error } = await auth.ctx.supabase.rpc('save_supplier_document_draft', {
      p_shop_org_id: d.shopOrgId,
      p_doc_kind: d.docKind,
      p_language: d.language,
      p_source_origin: d.sourceOrigin,
      p_extracted_draft: payload,
      p_storage_path: null,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore(
      {
        document: data,
        draft: payload,
        mode: d.sourceOrigin === 'sample_fixture' ? 'simulated_fixture' : 'manual',
      },
      201,
    )
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to save document draft.' }, 500)
  }
}
