import { runLanguageTrial } from '../../../lib/language-trial'
import { trialFor } from '../../../lib/provider-scope'
import { createSupabaseReservationStore } from '../../../lib/provider-store'
import { z } from 'zod'
import { getAuthContext } from '../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../lib/http'
import { translateMessage, transliterateSearchTerm } from '../../../lib/sarvam-extensibility'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const reqSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('translate'),
    text: z.string().trim().min(1).max(400),
    sourceLang: z.enum(['en-IN', 'hi-IN', 'mr-IN']),
    targetLang: z.enum(['en-IN', 'hi-IN', 'mr-IN']),
  }),
  z.object({
    mode: z.literal('transliterate'),
    language: z.enum(['mr-IN', 'hi-IN']).default('mr-IN'),
    query: z.string().trim().min(1).max(120),
    targetScript: z.enum(['Devanagari', 'Latin']).optional().default('Devanagari'),
  }),
])

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'translate', 40, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)

  try {
    const body = await readJsonBody(req, 6_000)
    const parsed = reqSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: 'Invalid translation or transliteration request.' }, 400)
    }
    const trial = trialFor(auth.ctx.user)
    if (trial) {
      return await runLanguageTrial(parsed.data, {
        manifest: trial(parsed.data.mode === 'translate' ? 'D1' : 'D2'),
        userId: auth.ctx.user.id, workspaceOrgId: auth.ctx.profile.last_workspace_id,
        actingMode: auth.ctx.profile.last_acting_mode ?? 'personal',
        store: createSupabaseReservationStore(auth.ctx.supabase),
      })
    }
    if (parsed.data.mode === 'translate') {
      const result = await translateMessage(
        parsed.data.text,
        parsed.data.sourceLang,
        parsed.data.targetLang,
      )
      return jsonNoStore(result)
    }
    const result = await transliterateSearchTerm(parsed.data.query, parsed.data.targetScript)
    return jsonNoStore(result)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Translation adapter unavailable.' }, 500)
  }
}
