import { z } from 'zod'
import { getAuthContext } from '../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import { requestDraftSchema } from '../../../../lib/request-draft'
import { extractPgError, uuidSchema } from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const saveSchema = z.object({
  draftId: uuidSchema.nullable().optional(),
  expectedRevision: z.number().int().min(1).nullable().optional(),
  draft: requestDraftSchema,
})

export async function GET(req: Request) {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  const id = new URL(req.url).searchParams.get('id')
  if (!id || !uuidSchema.safeParse(id).success) {
    return jsonNoStore({ error: 'Valid draft ID required.' }, 400)
  }

  const { data, error } = await auth.ctx.supabase
    .from('request_drafts')
    .select('id, workspace_org_id, acting_mode, language, revision, draft_json, updated_at')
    .eq('id', id)
    .eq('user_id', auth.ctx.user.id)
    .maybeSingle()

  if (error) {
    const mapped = extractPgError(error)
    return jsonNoStore({ error: mapped.message }, mapped.status)
  }
  if (!data) return jsonNoStore({ error: 'Draft not found.' }, 404)
  return jsonNoStore({ draft: data })
}

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'requests:draft_save', 30, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 32_000)
    const parsed = saveSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid draft.' }, 400)
    }
    const { draftId, expectedRevision, draft } = parsed.data
    if (draftId && (expectedRevision === null || expectedRevision === undefined)) {
      return jsonNoStore(
        { error: 'Expected revision is required when updating an existing draft.', code: 'STALE_VERSION' },
        409,
      )
    }
    const { data, error } = await auth.ctx.supabase.rpc('save_request_draft', {
      p_draft_id: draftId ?? null,
      p_workspace_org_id: draft.scope.workspaceId,
      p_acting_mode: draft.scope.actingAs,
      p_language: draft.language,
      p_draft_json: draft,
      p_expected_revision: expectedRevision ?? null,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ saved: data }, 201)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Could not save draft.' }, 500)
  }
}

export async function DELETE(req: Request) {
  const blocked = guardMutationRequest(req, 'requests:draft_delete', 30, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  const id = new URL(req.url).searchParams.get('id')
  if (!id || !uuidSchema.safeParse(id).success) {
    return jsonNoStore({ error: 'Valid draft ID required.' }, 400)
  }

  const { error } = await auth.ctx.supabase.rpc('delete_request_draft', { p_draft_id: id })
  if (error) {
    const mapped = extractPgError(error)
    return jsonNoStore({ error: mapped.message }, mapped.status)
  }
  return jsonNoStore({ ok: true })
}
