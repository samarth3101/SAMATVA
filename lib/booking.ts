import { z } from 'zod'

const id = z.string().uuid()
const time = z.string().datetime({ offset: true })
export const bookingRequest = z
  .object({
    op: id,
    body: z.discriminatedUnion('action', [
      z
        .object({
          action: z.literal('publish'),
          org: id,
          resource: z.string().trim().min(2).max(72),
          kind: z.enum(['stay', 'meal', 'transport', 'service']),
          starts: time,
          ends: time,
          cutoff: time,
          units: z.number().int().min(1).max(10000),
          price: z.number().int().min(0).max(100000000),
        })
        .strict(),
      z
        .object({
          action: z.literal('hold'),
          slots: z.array(id).min(1).max(31),
          units: z.number().int().min(1).max(100),
          total: z.number().int().nonnegative(),
        })
        .strict(),
      z
        .object({
          action: z.enum(['cancel', 'confirm', 'complete', 'no_show']),
          id,
          version: z.number().int().positive(),
        })
        .strict(),
      z.object({ action: z.literal('close'), id }).strict(),
      z.object({ action: z.literal('retry'), org: id, event: z.string().regex(/^[1-9]\d{0,17}$/) }).strict(),
    ]),
  })
  .strict()
export type Command = z.infer<typeof bookingRequest>['body']
export type BookingRequest = z.infer<typeof bookingRequest>
type Flow = { phase: 'ready' | 'sending' | 'uncertain'; request?: BookingRequest; message?: string }
type Signal =
  | { type: 'send'; request: BookingRequest }
  | { type: 'uncertain'; op: string }
  | { type: 'result'; op: string; message: string }
export function bookingReducer(state: Flow, event: Signal): Flow {
  if (event.type === 'send') {
    if (state.phase === 'sending' || (state.phase === 'uncertain' && state.request?.op !== event.request.op))
      return state
    return { phase: 'sending', request: event.request }
  }
  if (state.request?.op !== event.op) return state
  if (event.type === 'uncertain')
    return { ...state, phase: 'uncertain', message: 'Connection interrupted. Check the same request again.' }
  return { phase: 'ready', message: event.message }
}
export type Slot = {
  id: string
  resource: string
  org: string
  provider: string
  starts: string
  ends: string
  cutoff: string
  kind: string
  price: number
  available: number
}
export type Booking = Pick<Slot, 'id' | 'resource' | 'provider' | 'starts' | 'ends' | 'cutoff'> & {
  units: number
  version: number
  total: number
  expires: string
  status: string
  updated: string
  live: boolean
}
export type Board = { windows: Slot[]; bookings: Booking[] }
export type Health = {
  plan: string
  limit: number
  usage: number
  pending: number
  oldest: string | null
  unconfirmed: number
  stuck: number
  receipts: number
  claims: number
  failed: { id: string; state: string; created: string }[]
}
