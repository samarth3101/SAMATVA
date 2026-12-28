import { z } from 'zod'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { defaultFetchTransport, sha256Hex, type ProviderTransport } from './provider-executor.ts'
import { activeScope } from './provider-scope.ts'
import { runMedia, type MediaDeps } from './media-trial.ts'
import type { Language } from './promotion.ts'

const base = 'https://api.sarvam.ai/dubbing/jobs'
const jobId = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/)
export function presetVoice() {
  const id = process.env.SAMATVA_STUDIO_VOICE_ID
  return id && /^[a-z0-9_-]{1,90}$/i.test(id) ? id : null
}
export async function inspectClip(bytes: Uint8Array) {
  const { Input, BufferSource, MP4 } = await import('mediabunny')
  const input = new Input({ formats: [MP4], source: new BufferSource(bytes) })
  try {
    const tracks = await input.getTracks()
    if (tracks.length !== 2 || !(await input.getPrimaryVideoTrack()) || !(await input.getPrimaryAudioTrack()))
      throw Error()
    const duration = await input.computeDuration()
    const start = await input.getFirstTimestamp()
    if (!(duration > 0 && start >= 0 && duration <= 6)) throw Error()
    return Math.ceil(duration)
  } finally {
    input.dispose()
  }
}
function signedAsset(url: string, kind: 'uploads' | 'exports') {
  const u = new URL(url)
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    !(
      (u.hostname === 'api.sarvam.ai' && u.pathname.startsWith('/dubbing/' + kind + '/')) ||
      /^[a-z0-9]+\.blob\.core\.windows\.net$/.test(u.hostname)
    )
  )
    throw Error()
  return u.href
}
// One reservation covers a single create/upload/start sequence. Never retry a partial sequence.
export async function dub(
  deps: MediaDeps,
  clip: File,
  units: number,
  hash: string,
  source: Language,
  target: Language,
  voice: string,
  upload: typeof fetch = fetch,
) {
  const send = deps.transport ?? defaultFetchTransport()
  const transport: ProviderTransport = async (req) => {
    const res = await send(req)
    if (!res.ok) return res
    const job = z
      .object({ job_id: jobId, upload_url: z.string(), voice_cloning: z.literal(false) })
      .parse((await res.json()).data)
    if (!activeScope()) throw Error()
    const put = await upload(signedAsset(job.upload_url, 'uploads'), {
      method: 'PUT',
      body: clip,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'video/mp4', 'x-ms-blob-type': 'BlockBlob' },
    })
    if (!put.ok || !activeScope()) throw Error()
    const started = await send({
      method: 'POST',
      url: base + '/' + job.job_id + '/start',
      headers: req.headers,
      timeoutMs: 12000,
    })
    if (!started.ok) throw Error()
    return Response.json({ id: job.job_id })
  }
  return runMedia(
    { ...deps, transport },
    'dubbing',
    sha256Hex([hash, source, target, voice].join(':')),
    units,
    (key) => ({
      method: 'POST',
      url: base,
      headers: { 'api-subscription-key': key, 'content-type': 'application/json' },
      timeoutMs: 12000,
      body: JSON.stringify({
        src_lang: source,
        target_langs: [target],
        export_options: ['video'],
        voice_cloning: false,
        voice_id: voice,
        num_speakers: 1,
      }),
    }),
    async (res) => z.object({ id: jobId }).parse(await res.json()),
  )
}
export function ticket(
  secret: string,
  user: string,
  workspace: string,
  id: string,
  target: string,
  until: number,
) {
  const sig = createHmac('sha256', secret)
    .update(JSON.stringify(['studio', user, workspace, id, target, until]))
    .digest('hex')
  return [id, until, sig].join('.')
}
export function verifyTicket(secret: string, user: string, workspace: string, value: string, target: string) {
  const [id, expiry] = value.split('.')
  if (!jobId.safeParse(id).success || !(Number(expiry) > Date.now())) throw Error()
  const expected = ticket(secret, user, workspace, id, target, Number(expiry))
  if (Buffer.byteLength(value) !== expected.length || !timingSafeEqual(Buffer.from(value), Buffer.from(expected)))
    throw Error()
  return id
}
export async function getExport(id: string, target: string, send = defaultFetchTransport()) {
  const result = await send({
    method: 'GET',
    url: base + '/' + jobId.parse(id) + '/export-status',
    timeoutMs: 8000,
    headers: { 'api-subscription-key': process.env.SARVAM_API_KEY! },
  })
  if (!result.ok) throw Error()
  const list = z
    .array(
      z.object({
        target_language: z.string(),
        export_type: z.string(),
        status: z.string(),
        is_stale: z.boolean(),
        download_url: z.string().nullish(),
      }),
    )
    .parse((await result.json()).data.exports)
  const row = list.find((e) => e.target_language === target && e.export_type === 'video' && !e.is_stale)
  if (row?.status === 'failed') throw Error()
  return row?.status === 'completed' && row.download_url ? signedAsset(row.download_url, 'exports') : null
}
