import { getAuthContext } from '../../../lib/dal'
import { assistManifest, assistReady } from '../../../lib/assist-server'
import { guardMutationRequest, jsonNoStore } from '../../../lib/http'
import { createSupabaseReservationStore, getProviderServerProof } from '../../../lib/provider-store'
import { sha256Hex } from '../../../lib/provider-executor'
import { captions, type Language } from '../../../lib/promotion'
import { dub, getExport, inspectClip, presetVoice, ticket, verifyTicket } from '../../../lib/dubbing'
export const maxDuration = 55
export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'dub', 12)
  if (blocked) return blocked
  const size = Number(req.headers.get('content-length'))
  if (!(size > 0 && size <= 4100000)) return jsonNoStore({}, 413)
  const auth = await getAuthContext()
  if (auth.state !== 'authenticated') return jsonNoStore({}, 401)
  try {
    const { user, supabase, workspaces } = auth.ctx
    const form = await req.formData()
    const workspace = String(form.get('workspace'))
    const manifest = assistManifest({ kind: 'dubbing', workspace }, user, workspaces)
    const secret = getProviderServerProof(),
      voice = presetVoice()
    if (!manifest || !secret || !voice) return jsonNoStore({}, 403)
    const target = String(form.get('target')) as Language
    if (!Object.hasOwn(captions, target)) return jsonNoStore({}, 400)
    if (form.has('ticket')) {
      const id = verifyTicket(secret, user.id, workspace, String(form.get('ticket')), target)
      return jsonNoStore({ url: await getExport(id, target) })
    }
    if (!(await assistReady(supabase, manifest))) return jsonNoStore({}, 403)
    const source = String(form.get('source')) as Language
    const clip = form.get('clip')
    if (
      form.get('consent') !== 'yes' ||
      !(clip instanceof File) ||
      clip.type !== 'video/mp4' ||
      clip.size > 4000000 ||
      !Object.hasOwn(captions, source) ||
      source === target
    )
      return jsonNoStore({}, 400)
    const bytes = new Uint8Array(await clip.arrayBuffer())
    const duration = await inspectClip(bytes).catch(() => null)
    if (!duration) return jsonNoStore({}, 400)
    const reply = await dub(
      { manifest, userId: user.id, workspaceOrgId: workspace, store: createSupabaseReservationStore(supabase) },
      clip,
      duration,
      sha256Hex(bytes),
      source,
      target,
      voice,
    )
    if (reply.ok && reply.resultLabel === 'live_result')
      return jsonNoStore({
        ticket: ticket(secret, user.id, workspace, reply.data.id, target, Date.now() + 3600000),
      })
  } catch {}
  return jsonNoStore({}, 503)
}
