import { z } from 'zod'
import { getAuthContext } from '../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import { extractPgError, uuidSchema } from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const prefSchema = z.object({
  organizationId: uuidSchema.nullable(),
  actingMode: z
    .enum(['personal', 'sell_retail', 'sell_wholesale', 'service_provider', 'procure'])
    .optional(),
  language: z.enum(['en-IN', 'hi-IN', 'mr-IN']).nullable().optional(),
  clientSeq: z.number().int().min(1).max(1_000_000_000).optional(),
})

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'workspaces:pref', 40, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 4_000)
    const parsed = prefSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: 'Invalid workspace context.' }, 400)
    }

    const { organizationId, actingMode, language, clientSeq } = parsed.data
    const effectiveMode = organizationId === null ? 'personal' : (actingMode ?? 'sell_retail')

    const { data, error } = await auth.ctx.supabase.rpc('set_workspace_context', {
      p_org_id: organizationId,
      p_acting_mode: effectiveMode,
      p_language: language ?? null,
      p_client_seq: clientSeq ?? null,
    })

    // Graceful fallback when pointed at an older database before migration 0014.
    if (error && error.message?.toLowerCase().includes('set_workspace_context')) {
      const legacy = await auth.ctx.supabase.rpc('set_last_workspace_preference', {
        p_org_id: organizationId,
      })
      if (legacy.error) {
        const mapped = extractPgError(legacy.error)
        return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
      }
      if (language) {
        await auth.ctx.supabase
          .from('profiles')
          .update({ preferred_language: language })
          .eq('id', auth.ctx.user.id)
      }
      return jsonNoStore({
        ok: true,
        organizationId,
        actingMode: effectiveMode,
        language: language ?? auth.ctx.profile.preferred_language,
      })
    }

    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }

    const row = data as {
      last_workspace_id: string | null
      last_acting_mode: string
      preferred_language: string
      preference_version?: number
      stale_ignored?: boolean
    }
    return jsonNoStore({
      ok: true,
      organizationId: row?.last_workspace_id ?? organizationId,
      actingMode: row?.last_acting_mode ?? effectiveMode,
      language: row?.preferred_language ?? language ?? auth.ctx.profile.preferred_language,
      preferenceVersion: row?.preference_version ?? null,
      staleIgnored: Boolean(row?.stale_ignored),
    })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to save workspace context.' }, 500)
  }
}
