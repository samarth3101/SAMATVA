import { quoteRequestSchema } from '../../../lib/validation'
import { z } from 'zod'
import { getVerifiedIdentity } from '../../../lib/dal'
import { evaluatorGuestsEnabled } from '../../../lib/evaluator-preview'
import { guardMutationRequest, jsonNoStore, readJsonBody, HttpError } from '../../../lib/http'
import { requestDraftSchema } from '../../../lib/request-draft'
import { bill, candidates, checkout, describeLedger } from '../../../lib/sample-market'

const id = z.string().uuid()
const review = { id, method: z.enum(['pickup', 'delivery']), prefer: z.enum(['local', 'lowest']) }
const input = z.union([
  quoteRequestSchema
    .extend({
      action: z.literal('basket'),
      id,
      shop: id,
      expected: z.strictObject({
        total: z.number().int().nonnegative(),
        slot: id.nullable(),
        window: z.string().nullable(),
        lines: z
          .array(
            z.strictObject({
              sku: z.number().int(),
              qty: z.number().int(),
              unit_price_paise: z.number().int(),
              line_total_paise: z.number().int(),
            }),
          )
          .max(20),
      }),
    })
    .strict(),
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({ action: z.literal('preview'), ...review }),
  z.strictObject({
    action: z.literal('reserve'),
    ...review,
    items: z.record(z.string().regex(/^[OJ]\d{1,5}$/), z.number().int().positive()),
    total: z.number().int().positive(),
  }),
  z.strictObject({ action: z.enum(['pay', 'dispatch', 'complete', 'cancel']), id }),
  z.strictObject({ action: z.enum(['subscribe', 'unsubscribe']), revision: z.number().int().nonnegative() }),
])
export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'sample', 90)
  if (blocked) return blocked
  if (!evaluatorGuestsEnabled()) return jsonNoStore({ error: 'Sample checkout unavailable.' }, 404)
  try {
    const parsed = input.safeParse(await readJsonBody(req, 8192))
    if (!parsed.success) throw new HttpError('Invalid sample request.')
    const d = parsed.data
    const auth = await getVerifiedIdentity()
    if (auth.state === 'unavailable') throw new HttpError('Please retry shortly.', 503)
    if (auth.state !== 'authenticated' || !auth.ctx.user.is_anonymous)
      throw new HttpError('Use an evaluator session.', 403)
    const { user, supabase } = auth.ctx
    const params: Record<string, unknown> = { p_action: d.action }
    if ('id' in d) params.p_draft = d.id
    if ('revision' in d) params.p_revision = d.revision
    if (d.action === 'preview' || d.action === 'reserve') {
      const { data, error } = await supabase
        .from('request_drafts')
        .select('draft_json')
        .eq('user_id', user.id)
        .eq('id', d.id)
        .is('workspace_org_id', null)
        .maybeSingle()
      if (error) throw new HttpError('Could not load the estimate.', 503)
      const saved = requestDraftSchema.safeParse(data?.draft_json)
      const chat = saved.success ? saved.data.samChat : null
      if (!chat?.estimateOnly || !chat.estimate) throw new HttpError('Estimate unavailable.', 404)
      // Retries after a lost reservation response must recover the same receipt,
      // even if the first reservation consumed the last pack.
      if (d.action === 'reserve') {
        const { data: ledger, error: listError } = await supabase.rpc('sample_activity', { p_action: 'list' })
        if (listError) throw new HttpError('Could not check existing orders.', 503)
        const existing = ledger.orders.find((order: { id: string }) => order.id === d.id)
        if (existing) {
          if (
            existing.catalog !== 1 ||
            existing.method !== d.method ||
            Object.keys(existing.items).length !== Object.keys(d.items).length ||
            Object.entries(d.items).some(([id, packs]) => existing.items[id] !== packs) ||
            bill(existing.items, existing.method).total !== d.total
          )
            throw new HttpError('Already reserved. Check Activity.', 409)
          return jsonNoStore(describeLedger(ledger))
        }
      }
      const plan = chat.estimate
      const ids = candidates(plan).flatMap((rows) => rows.map((r) => r.id))
      const { data: taken, error: stockError } = await supabase.rpc('sample_activity', {
        p_action: 'availability',
        p_items: ids,
      })
      if (stockError) throw new HttpError('Stock check unavailable.', 503)
      const offer = checkout(plan, d.method, taken, d.prefer)
      if (!offer) throw new HttpError('Insufficient stock. Try smaller quantities.', 409)
      if (d.action === 'preview') return jsonNoStore({ offer })
      if (offer.over) throw new HttpError('Above budget. Adjust the estimate first.', 409)
      if (
        offer.total !== d.total ||
        Object.keys(offer.items).length !== Object.keys(d.items).length ||
        Object.entries(offer.items).some(([k, v]) => d.items[k] !== v)
      )
        throw new HttpError('Stock or total changed. Review again.', 409)
      params.p_method = d.method
      params.p_items = offer.items
    }
    const { data, error } =
      d.action === 'basket'
        ? await supabase.rpc('sample_basket', {
            p_id: d.id,
            p_shop: d.shop,
            p_mode: d.mode,
            p_items: d.items,
            p_expected: d.expected,
          })
        : await supabase.rpc('sample_activity', params)
    if (error) {
      if (error.message.includes('Finish the active'))
        throw new HttpError(
          'Finish your active order in Activity first. Each session supports 50 orders.',
          409,
        )
      if (error.code === 'P0001')
        throw new HttpError('Stock or activity changed. Refresh and review again.', 409)
      throw new HttpError('Sample activity unavailable.', 503)
    }
    return jsonNoStore(describeLedger(data))
  } catch (e) {
    return e instanceof HttpError
      ? jsonNoStore({ error: e.message }, e.status)
      : jsonNoStore({ error: 'Sample activity unavailable.' }, 503)
  }
}
