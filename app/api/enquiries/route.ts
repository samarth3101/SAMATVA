import { z } from 'zod'
import { getAuthContext, getAvailabilityEnquiries } from '../../../lib/dal'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../lib/http'
import {
  availabilityEnquirySchema,
  extractPgError,
  offerEnquirySchema,
  respondEnquirySchema,
} from '../../../lib/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const patchSchema = z.discriminatedUnion('action', [
  offerEnquirySchema.extend({ action: z.literal('offer') }),
  respondEnquirySchema.extend({ action: z.literal('respond') }),
])

export async function GET() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)
  try {
    const enquiries = await getAvailabilityEnquiries(auth.ctx.supabase)
    return jsonNoStore({ enquiries })
  } catch (e) {
    const mapped = extractPgError(e)
    return jsonNoStore({ error: mapped.message }, mapped.status)
  }
}

export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'enquiries:create', 20, 60)
  if (blocked) return blocked

  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return jsonNoStore({ error: auth.reason }, 503)
  if (auth.state === 'unauthenticated') return jsonNoStore({ error: 'Sign in required.' }, 401)
  if (auth.ctx.user.is_anonymous)
    return jsonNoStore({ error: 'Sign in with a permanent account to send orders or enquiries.' }, 403)

  try {
    const body = await readJsonBody(req, 8_000)
    const parsed = availabilityEnquirySchema.safeParse(body)
    if (!parsed.success) {
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid enquiry details.' }, 400)
    }
    const d = parsed.data
    const { data, error } = await auth.ctx.supabase.rpc('create_availability_enquiry', {
      p_shop_org_id: d.shopOrgId,
      p_sku: d.sku,
      p_requested_qty: d.requestedQty,
      p_requested_date: d.requestedDate,
      p_pickup_location: d.pickupLocation,
      p_fulfilment_mode: d.fulfilmentMode,
      p_buyer_note: d.buyerNote,
      p_idempotency_key: d.idempotencyKey,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ enquiry: data }, 201)
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to send availability enquiry.' }, 500)
  }
}

export async function PATCH(req: Request) {
  const blocked = guardMutationRequest(req, 'enquiries:update', 30, 60)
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
      return jsonNoStore({ error: parsed.error.issues[0]?.message ?? 'Invalid enquiry action.' }, 400)
    }

    if (parsed.data.action === 'offer') {
      const { data, error } = await auth.ctx.supabase.rpc('offer_enquiry_fulfilment', {
        p_enquiry_id: parsed.data.enquiryId,
        p_window_label: parsed.data.windowLabel,
        p_expires_at: parsed.data.expiresAt,
        p_expected_version: parsed.data.expectedVersion,
      })
      if (error) {
        const mapped = extractPgError(error)
        return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
      }
      return jsonNoStore({ result: data })
    }

    const { data, error } = await auth.ctx.supabase.rpc('respond_availability_enquiry', {
      p_enquiry_id: parsed.data.enquiryId,
      p_confirm: parsed.data.confirm,
      p_expected_version: parsed.data.expectedVersion,
      p_idempotency_key: parsed.data.idempotencyKey,
    })
    if (error) {
      const mapped = extractPgError(error)
      return jsonNoStore({ error: mapped.message, code: mapped.code }, mapped.status)
    }
    return jsonNoStore({ result: data })
  } catch (e) {
    if (e instanceof HttpError) return jsonNoStore({ error: e.message }, e.status)
    return jsonNoStore({ error: 'Failed to update enquiry.' }, 500)
  }
}
