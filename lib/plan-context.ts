import { z } from 'zod'

// Store overrides, never derived prices or seller decisions, between turns.
export const occasionSchema = z.strictObject({
  kind: z.enum(['meal', 'cafe']),
  size: z.number().int().min(1).max(200),
  fixed: z.array(z.string().min(1).max(90)).max(10),
})
export type Occasion = z.infer<typeof occasionSchema>
