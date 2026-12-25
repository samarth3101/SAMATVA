import { type Draft, type Basket, products, lines } from './market.ts'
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
export function readback(b: Basket, d: Draft) {
  const lang = d.language === 'mr-IN' ? 2 : d.language === 'hi-IN' ? 3 : 0
  const summary = lines(b)
    .map(({ sku, qty }) => products[sku][lang] + ' × ' + qty)
    .join(', ')
  return [d.question, summary].filter(Boolean).join(' ')
}
