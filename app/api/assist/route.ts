import { presetVoice } from '../../../lib/dubbing'
import { agentConfig } from '../../../lib/media-trial'
import sharp from 'sharp'
import { z } from 'zod'
import { assistTarget } from '../../../lib/assist'
import { assistManifest, assistReady, runAssist } from '../../../lib/assist-server'
import { getAuthContext } from '../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../lib/http'
import { createSupabaseReservationStore } from '../../../lib/provider-store'
import { buildStageAccounting } from '../../../lib/provider-usage'

export const runtime = 'nodejs'
export const maxDuration = 45

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status'), target: assistTarget }).strict(),
  z.object({ action: z.literal('check'), target: assistTarget, text: z.string().trim().min(1).max(650) }).strict(),
  z.object({ action: z.literal('read'), target: assistTarget, jpeg: z.string().max(1_600_000).base64() }).strict(),
])

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'assist', 30)
  if (blocked) return blocked
  const auth = await getAuthContext()
  if (auth.state !== 'authenticated')
    return jsonNoStore({ error: 'Sign in required.' }, auth.state === 'unavailable' ? 503 : 401)
  try {
    const input = schema.safeParse(await readJsonBody(req, 1_610_000))
    if (!input.success) return jsonNoStore({ error: 'Invalid input.' }, 400)
    const d = input.data
    const { user, workspaces, supabase } = auth.ctx
    const manifest = assistManifest(d.target, user, workspaces)
    const available = await assistReady(supabase, manifest)
    if (d.action === 'status') {
      if (d.target.kind === 'conversation') {
        const agent = available ? agentConfig() : null
        return jsonNoStore({ available: !!agent, agent })
      }
      return jsonNoStore({ available: available && (d.target.kind !== 'dubbing' || !!presetVoice()) })
    }
    if (!manifest || !available)
      return jsonNoStore({ error: 'Cloud assistance is disabled for this workspace.' }, 403)
    const deps = {
      manifest,
      userId: user.id,
      workspaceOrgId: d.target.workspace,
      store: createSupabaseReservationStore(supabase),
    }
    let result
    if (
      d.action === 'read' &&
      (d.target.kind === 'product' || d.target.kind === 'listing' || d.target.kind === 'list')
    ) {
      let jpeg: string
      try {
        const photo = sharp(Buffer.from(d.jpeg, 'base64'), { limitInputPixels: 1600 * 1600 })
        const meta = await photo.metadata()
        if (meta.format !== 'jpeg' || Math.max(meta.width, meta.height) > 1600) throw Error()
        jpeg = (
          await photo
            .rotate()
            .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 86 })
            .toBuffer()
        ).toString('base64')
      } catch {
        return jsonNoStore({ error: 'Use a readable JPEG image.' }, 400)
      }
      const cats =
        d.target.kind === 'listing'
          ? await supabase.from('catalog_categories').select('slug').neq('item_kind', 'service')
          : null
      result = await runAssist(
        { kind: d.target.kind, jpeg, categories: cats?.data?.map((c) => c.slug) ?? [] },
        deps,
      )
    } else if (d.action === 'check' && d.target.kind === 'check') {
      result = await runAssist({ kind: 'check', text: d.text }, deps)
    } else return jsonNoStore({ error: 'Invalid operation.' }, 400)
    if (!result.ok)
      return jsonNoStore({ error: 'Assistance unavailable. Review manually.', code: result.code }, 503)
    if (d.action === 'read' && result.resultLabel === 'reused_result') {
      return jsonNoStore({ error: 'Photo already read. Results are not stored.' }, 409)
    }
    return jsonNoStore({
      ...result.data,
      providerProvenance: result.resultLabel,
      providerAccounting: buildStageAccounting(manifest.stage, 'live', 1, result.attemptsUsed, {
        resultLabel: result.resultLabel,
        slotCode: manifest.slotCode,
        model: manifest.model,
        reservedMicroInr: result.reservedMicroInr,
        estimatedMicroInr: result.estimatedMicroInr,
      }),
    })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Assistance unavailable.' }, 503)
  }
}
