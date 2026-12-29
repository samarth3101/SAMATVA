import { z } from 'zod'
import { getAuthContext, getServiceEnquiries } from '../../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import {
  extractPgError,
  quoteServiceEnquirySchema,
  respondServiceEnquirySchema,
  serviceEnquirySchema,
} from '../../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const patchSchema = z.discriminatedUnion('action', [
  quoteServiceEnquirySchema.extend({ action: z.literal('quote') }),
  respondServiceEnquirySchema.extend({ action: z.literal('respond') }),
])

export async function GET() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)
  try {
    const enquiries = await getServiceEnquiries(auth.ctx.supabase)
    return jsonNoStore({ enquiries })
  } catch (e) {
    const mapped = extractPgError(e)
    return jsonNoStore({ error: mapped.message }, mapped.status)
  }
}

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'services:enquiry_create', 20, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)
  if (auth.ctx.user.is_anonymous)
    return jsonNoStore({ error: 'Sign in with a permanent account to send orders or enquiries.' }, 403)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = serviceEnquirySchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid service enquiry.' }, 400)
    }
    const d = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('create_service_enquiry', {
      p_service_listing_id: d.serviceListingId,
      p_requested_date: d.requestedDate,
      p_service_area: d.serviceArea,
      p_scope_note: d.scopeNote,
      p_idempotency_key: d.idempotencyKey ?? null,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ enquiry: data }, 201)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to submit service enquiry.' }, 500)
  }
}

export async function PATCH(req: Request) {
  const blocked = guardMutationRequest(req, 'services:enquiry_update', 20, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)
  if (auth.ctx.user.is_anonymous)
    return jsonNoStore({ error: 'Sign in with a permanent account to send orders or enquiries.' }, 403)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = patchSchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid service enquiry action.' }, 400)
    }
    if (parsed.data.action === 'quote') {
      const d = parsed.data
      const { data, error } = await auth.ctx.supabase.rpc('quote_service_enquiry', {
        p_enquiry_id: d.enquiryId,
        p_quoted_price_paise: d.quotedPricePaise,
        p_proposed_slot_label: d.proposedSlotLabel,
        p_expires_at: d.expiresAt,
        p_provider_note: d.providerNote,
        p_expected_version: d.expectedVersion,
      })
      if (error) {
        const mapped = extractPgError(error)
        return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
      }
      return jsonNoStore({ result: data })
    }
    const { data, error } = await auth.ctx.supabase.rpc('respond_service_enquiry', {
      p_enquiry_id: parsed.data.enquiryId,
      p_accept: parsed.data.accept,
      p_expected_version: parsed.data.expectedVersion,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ result: data })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to update service enquiry.' }, 500)
  }
}
