import { getAuthContext } from '../../../lib/dal'
import { assistManifest, assistReady } from '../../../lib/assist-server'
import { guardMutationRequest, jsonNoStore } from '../../../lib/http'
import { createSupabaseReservationStore } from '../../../lib/provider-store'
import { sha256Hex } from '../../../lib/provider-executor'
import { validateAudioBuffer, MAX_AUDIO_BYTES } from '../../../lib/audio-guard'
import { dictate } from '../../../lib/media-trial'
export const maxDuration = 35
export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'dictate', 10)
  if (blocked) return blocked
  const auth = await getAuthContext()
  if (auth.state !== 'authenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)
  const size = Number(req.headers.get('content-length'))
  if (!(size > 0 && size <= MAX_AUDIO_BYTES + 8192)) return jsonNoStore({ error: 'Use a short WAV clip.' }, 413)
  try {
    const { user, workspaces, supabase } = auth.ctx
    const form = await req.formData()
    const workspace = String(form.get('workspace') ?? '')
    const manifest = assistManifest({ kind: 'dictate', workspace }, user, workspaces)
    if (!manifest || !(await assistReady(supabase, manifest)))
      return jsonNoStore({ error: 'Dictate is disabled.' }, 403)
    const clip = form.get('clip')
    const lang = String(form.get('language'))
    if (!(clip instanceof File) || !['en-IN', 'hi-IN', 'mr-IN'].includes(lang))
      return jsonNoStore({ error: 'Invalid recording.' }, 400)
    const bytes = new Uint8Array(await clip.arrayBuffer())
    const valid = validateAudioBuffer(bytes, clip.type)
    if (!valid.ok || valid.detectedFormat !== 'wav')
      return jsonNoStore({ error: 'Use a WAV clip up to 12 seconds.' }, 400)
    const reply = await dictate(
      { manifest, userId: user.id, workspaceOrgId: workspace, store: createSupabaseReservationStore(supabase) },
      clip,
      sha256Hex(bytes),
      valid.durationSeconds,
      lang,
    )
    if (reply.ok && reply.resultLabel === 'live_result') return jsonNoStore(reply.data)
  } catch {}
  return jsonNoStore({ error: 'Dictation unavailable. Type your note instead.' }, 503)
}
