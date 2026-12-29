import { NextRequest, NextResponse } from 'next/server'
import { isSameOriginRequest } from '../../../lib/config'
import { guestWindow, scanCookie, scanState } from '../../../lib/scan-session'

export async function POST(request: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' }
  const fail = (status: number) => new Response(null, { status, headers })
  if (!isSameOriginRequest(request)) return fail(403)

  const action = request.headers.get('x-scan-action')
  if (action !== 'open' && action !== 'complete') return fail(400)
  const now = Date.now()
  const state = scanState(request.cookies.get(scanCookie)?.value, now)
  if (state.status === 'ended') return fail(410)

  // No Max-Age. Keep the spent marker for the rest of the browser session.
  const options = {
    path: '/scan',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: request.nextUrl.protocol === 'https:',
  }
  if (action === 'complete') {
    if (state.status !== 'active' || state.id !== request.headers.get('x-scan-id')) return fail(410)
    const response = NextResponse.json({ remaining: state.remaining }, { headers })
    response.cookies.set(scanCookie, 'used', options)
    return response
  }
  if (state.status === 'active') return NextResponse.json(state, { headers })
  const id = crypto.randomUUID()
  const response = NextResponse.json({ id, remaining: guestWindow }, { headers })
  response.cookies.set(scanCookie, `${now + guestWindow}.${id}`, options)
  return response
}
