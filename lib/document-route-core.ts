import { extract } from './document.ts'
import {
  extractClientKey,
  isAnonymousProviderBlocked,
  isLocalOriginRequest,
  isSarvamDisabled,
  isSarvamTrialMode,
} from './config.ts'
import { checkRateLimit } from './rate-limit.ts'

const fail = (error: string, status: number, headers?: HeadersInit) =>
  Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store', ...headers } })

/**
 * Shared production handler for POST /api/document.
 * Blocks anonymous calls in disabled AND trial modes; enforces local-origin CSRF,
 * size/MIME/magic-byte checks, and rate limits.
 */
export async function handleDocumentPost(req: Request): Promise<Response> {
  if (isSarvamDisabled()) {
    return fail(
      'Sarvam document extraction is disabled in this runtime (zero live credit budget). Use the sample fixture or manual entry.',
      503,
    )
  }
  if (isSarvamTrialMode()) {
    return fail(
      'Anonymous /api/document is blocked in trial mode. Use the authenticated merchant scan desk with an approved slot.',
      403,
    )
  }
  if (isAnonymousProviderBlocked()) {
    return fail(
      'Use the sample or enter the details manually. Live extraction requires explicit activation and a manifest.',
      503,
    )
  }
  const key = process.env.SARVAM_API_KEY?.trim()
  if (!isLocalOriginRequest(req)) return fail('Local preview only', 403)
  if (!key) return fail('Use the sample or enter the details manually.', 503)
  const size = Number(req.headers.get('content-length'))
  if (!size || size > 4300000) return fail('Choose a photo under 4 MB.', 413)
  const limit = checkRateLimit(`document:${extractClientKey(req)}`, 6, 60)
  if (!limit.allowed) {
    return fail('Wait a minute before scanning again.', 429, {
      'Retry-After': String(limit.retryAfterSeconds),
    })
  }
  try {
    const data = await req.formData()
    const file = data.get('page'),
      lang = data.get('language')
    if (
      !(file instanceof File) ||
      !file.size ||
      file.size > 4000000 ||
      !['image/png', 'image/jpeg'].includes(file.type) ||
      typeof lang !== 'string' ||
      !['mr-IN', 'hi-IN', 'en-IN', 'indic'].includes(lang)
    )
      return fail('Choose a PNG or JPEG and a supported language.', 400)
    const sig = Buffer.from(await file.slice(0, 8).arrayBuffer()).toString('hex')
    if (file.type === 'image/png' ? sig !== '89504e470d0a1a0a' : !sig.startsWith('ffd8ff'))
      return fail('Unsupported file.', 400)
    return Response.json(await extract(key, file, lang), {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (e) {
    const status =
      e instanceof Error && /^Sarvam \d+$/.test(e.message) ? ' (' + e.message + ')' : ''
    return fail(
      'Could not read the whole page' + status + '. Check the photo or enter the details manually.',
      502,
    )
  }
}
