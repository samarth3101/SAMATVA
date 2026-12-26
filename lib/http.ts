import { extractClientKey, isSameOriginRequest } from './config.ts'
import { checkRateLimit } from './rate-limit.ts'

export function jsonNoStore(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  })
}

export function guardMutationRequest(
  req: Request,
  bucket: string,
  limit = 60,
  windowSeconds = 60,
): Response | null {
  if (!isSameOriginRequest(req)) {
    return jsonNoStore({ error: 'Cross-site request blocked.' }, 403)
  }
  const rl = checkRateLimit(`${bucket}:${extractClientKey(req)}`, limit, windowSeconds)
  if (!rl.allowed) {
    return jsonNoStore(
      { error: 'Too many requests. Please wait a moment and try again.' },
      429,
      { 'Retry-After': String(rl.retryAfterSeconds) },
    )
  }
  return null
}

export async function readJsonBody(req: Request, maxBytes = 64_000): Promise<unknown> {
  const lenHeader = req.headers.get('content-length')
  if (lenHeader && Number(lenHeader) > maxBytes) {
    throw new HttpError('Request payload is too large.', 413)
  }
  const raw = await req.text()
  if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
    throw new HttpError('Request payload is too large.', 413)
  }
  if (!raw.trim()) throw new HttpError('Empty request body.', 400)
  try {
    return JSON.parse(raw)
  } catch {
    throw new HttpError('Malformed JSON payload.', 400)
  }
}

export class HttpError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
    this.name = 'HttpError'
  }
}
