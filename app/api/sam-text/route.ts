import { createHmac } from 'node:crypto'
import { z } from 'zod'
import { getAuthContext } from '../../../lib/dal'
import { extractClientKey } from '../../../lib/config'
import { guardMutationRequest, jsonNoStore, readJsonBody, HttpError } from '../../../lib/http'
import { executeSarvamHttp } from '../../../lib/provider-executor'
import { textAvailable } from '../../../lib/text-campaign'

export const runtime = 'nodejs'
export const maxDuration = 30

const input = z.strictObject({
  text: z.string().trim().min(1).max(320),
  consent: z.literal(true),
})

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'sam-text', 6, 60)
  if (blocked) return blocked
  const fallback = () => jsonNoStore({ error: 'Sarvam is unavailable. You can still use the catalogue.' }, 503)
  if (!textAvailable()) return fallback()
  try {
    const body = input.safeParse(await readJsonBody(req, 2048))
    if (!body.success) return jsonNoStore({ error: 'Choose a short request to share.' }, 400)
    const auth = await getAuthContext()
    if (auth.state !== 'authenticated') return jsonNoStore({ error: 'Sign in to continue.' }, 401)
    const proof = process.env.SAMATVA_TEXT_PROOF!
    const { data, error } = await auth.ctx.supabase.rpc('reserve_sam_text', {
      p_proof: proof,
      p_network: createHmac('sha256', proof).update(extractClientKey(req)).digest('hex'),
    })
    if (error) return fallback()
    if (data !== true) return jsonNoStore({ error: 'AI limit reached. You can still use the catalogue.' }, 429)
    // One attempt per reservation, including timeouts. No tools or order mutations.
    const reply = await executeSarvamHttp({
      url: 'https://api.sarvam.ai/v2/chat/completions',
      method: 'POST',
      timeoutMs: 18000,
      headers: { 'api-subscription-key': process.env.SAMATVA_TEXT_KEY!.trim(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'sarvam-105b', reasoning_effort: 'none', max_tokens: 320, temperature: 0,
        messages: [
          { role: 'system', content: 'You are Sam, a shopping assistant. Reply in the language of the request. Write a concise enquiry the buyer can send to a shop or service provider. Preserve quantities, dates and budget. Ask one useful follow-up if needed. No invented prices, availability, links or claims of action. For unrelated requests ask for shopping details. Plain text, under 60 words.' },
          { role: 'user', content: body.data.text },
        ],
      }),
    })
    if (!reply.ok) return fallback()
    const result = await reply.json()
    const answer = result?.choices?.[0]?.message?.content
    if (typeof answer !== 'string' || !answer.trim() || answer.length > 1500) return fallback()
    return jsonNoStore({ answer: answer.trim(), model: 'sarvam-105b' })
  } catch (err) {
    if (err instanceof HttpError) return jsonNoStore({ error: err.message }, err.status)
    return fallback()
  }
}
