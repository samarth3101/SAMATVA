import { occasionSchema } from '../plan-context.ts'
import { z } from 'zod'
import { areas, validItem, emptyPlan, type Plan } from './intent.ts'
import { listing, type Book } from './market.ts'
import { day } from './simulation.ts'
import { products, version } from './model.ts'
export const sessionKey = 'samatva.planner.' + version
export type Session = {
  book: Book
  plan: Plan
  turns: { message: string; reply: string }[]
  remember: boolean
  selected: string[]
}
export const newSession = (): Session => ({
  book: [],
  plan: emptyPlan(),
  turns: [],
  remember: false,
  selected: [],
})
const id = z.string().regex(/^[OJ][1-9]\d{0,4}$/)
const quantity = z.number().int().min(1).max(10000)
const brands = new Set(products.map((p) => p.brand))
export const planSchema = z.object({
  occasion: occasionSchema.optional(),
  lines: z
    .array(
      z.object({
        item: z.string().max(90).refine(validItem),
        qty: quantity,
        brand: z
          .string()
          .refine((b) => brands.has(b))
          .optional(),
      }),
    )
    .max(10),
  budget: z.number().int().min(0).max(1e10),
  area: z.string().refine((v) => !v || areas.includes(v)),
  note: z.string().max(180),
})
const schema = z.object({
  plan: planSchema,
  remember: z.boolean(),
  selected: z.array(id).max(10),
  turns: z.array(z.object({ message: z.string().max(360), reply: z.string().max(512) })).max(12),
  book: z
    .array(
      z.object({
        id: quantity,
        group: quantity,
        budget: z.number().int().min(0).max(1e10),
        quote: z.number().int().positive().max(1e10).optional(),
        at: z.number().int().min(0).max(day.length),
        lines: z
          .array(z.object({ id, packs: quantity, price: z.number().int().nonnegative() }))
          .min(1)
          .max(10),
        status: z.enum(['requested', 'reserved', 'collected', 'cancelled', 'quoted', 'accepted']),
        supplies: z.record(id, quantity),
      }),
    )
    .max(40),
})
export function restoreSession(raw: string | null): Session {
  try {
    if (!raw || raw.length > 100000) return newSession()
    const s = schema.parse(JSON.parse(raw))
    for (const [index, t] of s.book.entries()) {
      if (
        t.id !== index + 1 ||
        Object.keys(t.supplies).some((key) => !t.lines.some((l) => l.id === key && listing(key).source))
      )
        return newSession()
      for (const line of t.lines) if (line.price !== listing(line.id).price) return newSession()
    }
    return s
  } catch {
    return newSession()
  }
}
export function persist(s: Session) {
  // Only the synthetic ticket IDs and quantities persist by default.
  return JSON.stringify(s.remember ? s : { ...newSession(), book: s.book })
}
