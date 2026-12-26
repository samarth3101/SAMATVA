import { z } from 'zod'
import { getAuthContext } from '../../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../../lib/http'
import { uuidSchema } from '../../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const previewSchema = z
  .object({
    shopOrgId: uuidSchema,
    storagePath: z.string().trim().min(5).max(240).optional(),
    documentId: uuidSchema.optional(),
  })
  .refine((v) => Boolean(v.storagePath || v.documentId), {
    message: 'Provide a documentId or storagePath.',
  })

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'merchant:doc_preview', 30, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 2_000)
    const parsed = previewSchema.safeParse(body)
    if (!parsed.success) return jsonNoStore({ error: 'Invalid preview request.' }, 400)
    const { shopOrgId, documentId } = parsed.data

    if (!auth.ctx.shopWorkspaces.some((w) => w.organization_id === shopOrgId)) {
      return jsonNoStore({ error: 'You do not have access to this shop workspace.' }, 403)
    }

    let resolvedPath = parsed.data.storagePath ?? null
    let sourceOrigin: string | null = null
    if (documentId) {
      const { data: docRow, error: docErr } = await auth.ctx.supabase
        .from('supplier_documents')
        .select('id, shop_org_id, storage_path, source_origin, review_status')
        .eq('id', documentId)
        .eq('shop_org_id', shopOrgId)
        .maybeSingle()
      if (docErr || !docRow) {
        return jsonNoStore({ error: 'Document not found for this shop.' }, 404)
      }
      sourceOrigin = String(docRow.source_origin)
      resolvedPath = (docRow.storage_path as string | null) ?? null
      if (!resolvedPath) {
        return jsonNoStore({ signedUrl: null, sourceOrigin, expiresIn: 0 })
      }
    }

    if (!resolvedPath || !resolvedPath.startsWith(`${shopOrgId}/`) || resolvedPath.includes('..')) {
      return jsonNoStore({ error: 'Forbidden storage path.' }, 403)
    }

    const { data, error } = await auth.ctx.supabase.storage
      .from('supplier-docs')
      .createSignedUrl(resolvedPath, 60)
    if (error || !data?.signedUrl) {
      return jsonNoStore({ error: 'Document preview unavailable. Retry preview.' }, 404)
    }
    return jsonNoStore({ signedUrl: data.signedUrl, sourceOrigin, expiresIn: 60 })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Could not generate preview.' }, 500)
  }
}
