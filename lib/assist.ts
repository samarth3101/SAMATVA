import { z } from 'zod'

export const photoKinds = ['list', 'product', 'listing'] as const
export type PhotoKind = (typeof photoKinds)[number]
export const assistTarget = z
  .object({
    kind: z.enum([...photoKinds, 'check', 'dictate', 'conversation', 'dubbing']),
    workspace: z.string().uuid().nullable(),
  })
  .strict()
export type AssistTarget = z.infer<typeof assistTarget>
export const photoResult = z
  .object({
    text: z.string().trim().min(1).max(600),
    unit: z.string().trim().max(48),
    aliases: z.array(z.string().trim().min(1).max(48)).max(4),
    category: z.string().max(50),
  })
  .strict()
export type PhotoResult = z.infer<typeof photoResult>

// Local device OCR is a transcription, never an inventory or price source.
export function fromPrint(raw: string, kind: PhotoKind): PhotoResult {
  const lines = raw
    .split(/[\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!lines.some((line) => /\p{L}/u.test(line))) throw Error('No readable text')
  if (kind === 'list') return photoResult.parse({ text: lines.join(', '), unit: '', aliases: [], category: '' })
  const unitRE =
    /[0-9०-९]+(?:\.[0-9०-९]+)?\s*(?:kg|ml|litres?|ltr|g|l|pages?|sheets?|किलो|ग्रॅम|ग्राम|लीटर|लिटर)(?!\p{L})/iu
  const unit = lines.join(' ').match(unitRE)?.[0] ?? ''
  const text = lines
    .map((l) => l.replace(unitRE, '').trim())
    .find((l) => /\p{L}/u.test(l) && !/₹|mrp|Rs\./i.test(l))
  return photoResult.parse({ text, unit, aliases: [], category: '' })
}

export const checks = ['clarify_price', 'clarify_pack', 'check_exclusion', 'availability', 'review'] as const
export type Check = (typeof checks)[number]

export function localCheck(text: string): Check {
  if (/\beach\b|प्रत्येकी|हरेक/iu.test(text) && /pack|carton|box|पॅक|पैक|कार्टन/iu.test(text))
    return 'clarify_price'
  if (
    /\b(without|exclude|except|skip|no|don't need|already have|have .{1,60} at home)\b|नको|नहीं|घरी आहे|घर पर है/iu.test(
      text,
    )
  )
    return 'check_exclusion'
  if (/\b(in stock|available|availability|do you have)\b|उपलब्ध|मिळेल|मिलेगा/iu.test(text)) return 'availability'
  if (/\b(pack|carton|box)(s|es)?\b|पॅक|पैक|कार्टन/iu.test(text)) return 'clarify_pack'
  return 'review'
}
