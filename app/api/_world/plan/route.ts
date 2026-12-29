import { z } from 'zod'
import { guardMutationRequest, HttpError, jsonNoStore, readJsonBody } from '../../../../lib/http'
import { queryWorld } from '../../../../lib/world/database'
import { validItem } from '../../../../lib/world/intent'
import { products, version } from '../../../../lib/world/model'

export const runtime = 'nodejs'
const brands = new Set(products.map((p) => p.brand))
const input = z.strictObject({
  version: z.literal(version),
  lines: z
    .array(
      z.strictObject({
        item: z.string().max(90).refine(validItem),
        qty: z.number().int().min(1).max(10000),
        brand: z
          .string()
          .refine((b) => brands.has(b))
          .optional(),
      }),
    )
    .min(1)
    .max(10),
})
export async function POST(req: Request) {
  const blocked = guardMutationRequest(req, 'world-plan', 60)
  if (blocked) return blocked
  try {
    const result = input.safeParse(await readJsonBody(req, 4096))
    if (!result.success) return jsonNoStore({ error: 'Review the World catalogue selection.' }, 422)
    return jsonNoStore({ version, candidates: result.data.lines.map(queryWorld) })
  } catch (error) {
    return jsonNoStore(
      { error: 'World lookup unavailable.' },
      error instanceof HttpError ? error.status : 503,
    )
  }
}
