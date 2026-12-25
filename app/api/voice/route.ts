import { interpret, speak, transcribe } from '../../../lib/sarvam'
import { validateDraft } from '../../../lib/market'
import {
  extractClientKey,
  isLocalOriginRequest,
  isSarvamDisabled,
} from '../../../lib/config'
import { checkRateLimit } from '../../../lib/rate-limit'

export const runtime = 'nodejs'
export const maxDuration = 60

const fail = (error: string, status = 400, headers?: HeadersInit) =>
  Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store', ...headers } })

export async function POST(req: Request) {
  if (isSarvamDisabled()) {
    return fail(
      'Sarvam calls are disabled in this Phase 3 runtime (zero live credit budget). Use sample/fixture mode or manual entry.',
      503,
    )
  }
  const key = process.env.SARVAM_API_KEY?.trim()
  if (!key)
    return fail('Sample mode. Add SARVAM_API_KEY to .env.local for voice and custom requests.', 503)
  // Local development guard. Keep disabled on public hosts until auth and quotas exist.
  if (!isLocalOriginRequest(req)) return fail('Local preview only', 403)
  const size = Number(req.headers.get('content-length'))
  if (!size || size > 2000000) return fail('Use a short recording or message.', 413)
  const limit = checkRateLimit(`voice:${extractClientKey(req)}`, 15, 60)
  if (!limit.allowed) {
    return fail('Please wait a minute before retrying.', 429, {
      'Retry-After': String(limit.retryAfterSeconds),
    })
  }
  try {
    if (req.headers.get('content-type')?.startsWith('multipart/form-data')) {
      const file = (await req.formData()).get('clip')
      if (
        !(file instanceof File) ||
        !file.size ||
        file.size > 2000000 ||
        !/^audio\/(webm|mp4|ogg|wav|mpeg)/.test(file.type)
      )
        return fail('Unsupported recording.')
      return Response.json(
        { text: await transcribe(key, file), mode: 'live' },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    }
    const body = await req.json()
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!text || text.length > 650) return fail('Enter 1–650 characters.')
    if (body.action === 'speak') {
      if (!['hi-IN', 'en-IN', 'mr-IN'].includes(body.lang))
        return fail('Choose a supported language.')
      return Response.json(
        { audio: await speak(key, text, body.lang), mode: 'live' },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    }
    const previous = body.previous ? validateDraft(body.previous) : null
    return Response.json(await interpret(key, text, previous), {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (e) {
    const detail = e instanceof Error && /^Sarvam \d+$/.test(e.message) ? ' (' + e.message + ')' : ''
    return fail(
      'Could not process that request' + detail + '. Try again or edit your basket manually.',
      502,
    )
  }
}
