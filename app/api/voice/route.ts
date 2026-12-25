import { interpret, speak, transcribe } from '../../../lib/sarvam'
import { validateDraft } from '../../../lib/market'
export const runtime = 'nodejs'
export const maxDuration = 60
const fail = (error: string, status = 400) => Response.json({ error }, { status })
let start = Date.now(),
  used = 0
export async function POST(req: Request) {
  const key = process.env.SARVAM_API_KEY?.trim()
  if (!key)
    return fail('Sample mode. Add SARVAM_API_KEY to .env.local for voice and custom requests.', 503)
  // Local development guard. Keep disabled on public hosts until auth and quotas exist.
  const origin = req.headers.get('origin')
  if (
    !origin ||
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ||
    new URL(origin).host !== req.headers.get('host')
  )
    return fail('Local preview only', 403)
  const size = Number(req.headers.get('content-length'))
  if (!size || size > 2000000) return fail('Use a short recording or message.', 413)
  if (Date.now() - start > 60000) {
    start = Date.now()
    used = 0
  }
  if (++used > 15) return fail('Please wait a minute before retrying.', 429)
  try {
    if (req.headers.get('content-type')?.startsWith('multipart/form-data')) {
      const file = (await req.formData()).get('clip')
      if (!(file instanceof File) || !file.size || !/^audio\/(webm|mp4|ogg|wav|mpeg)/.test(file.type))
        return fail('Unsupported recording.')
      return Response.json({ text: await transcribe(key, file) })
    }
    const body = await req.json()
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!text || text.length > 650) return fail('Enter 1–650 characters.')
    if (body.action === 'speak') {
      if (!['hi-IN', 'en-IN', 'mr-IN'].includes(body.lang)) return fail('Choose a supported language.')
      return Response.json({ audio: await speak(key, text, body.lang) })
    }
    const previous = body.previous ? validateDraft(body.previous) : null
    return Response.json(await interpret(key, text, previous))
  } catch (e) {
    const detail = e instanceof Error && /^Sarvam \d+$/.test(e.message) ? ' (' + e.message + ')' : ''
    return fail(
      'Could not process that request' + detail + '. Try again or edit your basket manually.',
      502,
    )
  }
}
