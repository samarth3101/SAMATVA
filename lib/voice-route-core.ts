import { interpret, speak, transcribe } from './sarvam.ts'
import { validateDraft } from './market.ts'
import {
  extractClientKey,
  getInterpretMaxAttempts,
  isAnonymousProviderBlocked,
  isLocalOriginRequest,
  isSarvamDisabled,
  isSarvamTrialMode,
} from './config.ts'
import { checkRateLimit } from './rate-limit.ts'
import { buildStageAccounting } from './provider-usage.ts'

const fail = (error: string, status = 400, headers?: HeadersInit) =>
  Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store', ...headers } })

/**
 * Shared production handler for POST /api/voice.
 * Enforces SAMATVA_DISABLE_SARVAM=1, blocks anonymous calls in trial mode,
 * checks local-origin CSRF, rate limits, and server-controlled single-attempt cap.
 */
export async function handleVoicePost(req: Request): Promise<Response> {
  if (isSarvamDisabled()) {
    return fail(
      'Sarvam calls are disabled in this runtime (zero live credit budget). Use sample/fixture mode or manual entry.',
      503,
    )
  }
  if (isSarvamTrialMode()) {
    return fail(
      'Anonymous /api/voice is blocked in trial mode. Use the authenticated workspace flow with an approved slot.',
      403,
    )
  }
  if (isAnonymousProviderBlocked()) {
    return fail(
      'Sample mode. Explicit operator trial activation and manifest are required for live calls.',
      503,
    )
  }
  const key = process.env.SARVAM_API_KEY?.trim()
  if (!key) {
    return fail('Sample mode. Add SARVAM_API_KEY to .env.local for voice and custom requests.', 503)
  }
  if (!isLocalOriginRequest(req)) return fail('Local preview only', 403)
  const size = Number(req.headers.get('content-length'))
  if (!size || size > 2_000_000) return fail('Use a short recording or message.', 413)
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
        file.size > 2_000_000 ||
        !/^audio\/(webm|mp4|ogg|wav|mpeg)/.test(file.type)
      ) {
        return fail('Unsupported recording.')
      }
      return Response.json(
        {
          text: await transcribe(key, file),
          mode: 'live',
          providerAccounting: buildStageAccounting('transcribe', 'live', 1, 1),
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    }
    const body = await req.json()
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!text || text.length > 650) return fail('Enter 1–650 characters.')
    if (body.action === 'speak') {
      if (!['hi-IN', 'en-IN', 'mr-IN'].includes(body.lang)) {
        return fail('Choose a supported language.')
      }
      return Response.json(
        {
          audio: await speak(key, text, body.lang),
          mode: 'live',
          providerAccounting: buildStageAccounting('speak', 'live', 1, 1),
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    }
    const previous = body.previous ? validateDraft(body.previous) : null
    // Server-controlled attempt budget — ignores any client-provided maxAttempts.
    const maxAttempts = getInterpretMaxAttempts()
    let attemptsUsed = 0
    const draft = await interpret(key, text, previous, undefined, {
      maxAttempts,
      onAttempt: (n) => {
        attemptsUsed = n
      },
    })
    return Response.json(
      {
        ...draft,
        providerAccounting: buildStageAccounting('interpret', 'live', maxAttempts, attemptsUsed),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (e) {
    const detail = e instanceof Error && /^Sarvam \d+$/.test(e.message) ? ' (' + e.message + ')' : ''
    return fail(
      'Could not process that request' + detail + '. Try again or edit your basket manually.',
      502,
    )
  }
}
