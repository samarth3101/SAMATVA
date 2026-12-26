import { type Draft, type Basket, products, lines } from './market.ts'
import type { CatalogVariantDTO } from './types.ts'

export const examples = [
  {
    label: 'Paneer bhaji',
    text: 'आज मला दोघांसाठी पनीरची भाजी बनवायची आहे.',
    language: 'mr-IN',
    question: 'दोघांसाठी हे साहित्य सुचवलं आहे. घरी काय आहे? यादीतून काढू शकता.',
    ids: [0, 1, 2, 3, 6],
  },
  {
    label: 'Aloo matar',
    text: 'दो लोगों के लिए आलू मटर बनाना है।',
    language: 'hi-IN',
    question: 'दो लोगों के लिए ये सामान कैसा रहेगा? जो घर में है उसे हटा दें।',
    ids: [4, 5, 1, 2, 6],
  },
  {
    label: 'Fresh salad',
    text: 'A tomato and onion salad for two',
    language: 'en-IN',
    question: 'Here’s a suggestion for two. Remove anything you already have.',
    ids: [1, 2, 3],
  },
] as const

export function sample(i: number): Draft {
  const p = examples[i]
  return { language: p.language, question: p.question, items: p.ids.map((sku) => ({ sku, qty: 1 })) }
}

/**
 * Formats a human-readable localized readback summary.
 * Resolves authenticated Postgres `variants` first (covering dynamic SKUs >= 10),
 * then falls back to the 10-SKU sample table, and finally to a safe label so
 * changed or removed catalogue records never crash summary playback.
 */
export function readback(b: Basket, d: Draft, variants?: CatalogVariantDTO[]) {
  const langIdx = d.language === 'mr-IN' ? 2 : d.language === 'hi-IN' ? 3 : 0
  const bySku = variants ? new Map(variants.map((v) => [v.sku, v])) : null
  const summary = lines(b)
    .map(({ sku, qty }) => {
      const dbVar = bySku?.get(sku)
      if (dbVar) {
        const localized =
          d.language === 'mr-IN'
            ? dbVar.name_mr || dbVar.name_en
            : d.language === 'hi-IN'
              ? dbVar.name_hi || dbVar.name_en
              : dbVar.name_en
        return `${localized} (${dbVar.unit_label}) × ${qty}`
      }
      const sampleRow = products[sku]
      if (sampleRow) {
        return `${sampleRow[langIdx]} × ${qty}`
      }
      return `Item #${sku} × ${qty}`
    })
    .join(', ')
  return [d.question, summary].filter(Boolean).join(' ')
}
