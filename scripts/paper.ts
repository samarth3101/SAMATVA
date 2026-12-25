import { readFile } from 'node:fs/promises'
import { extract } from '../lib/document.ts'
import assert from 'node:assert/strict'
const key = process.env.SARVAM_API_KEY?.trim()
if (!key) throw Error('Set SARVAM_API_KEY locally first.')
for (const [name, lang, tea] of [
  ['order-mr', 'mr-IN', 6],
  ['invoice-en', 'en-IN', 12],
] as const) {
  const file = new File([await readFile('public/' + name + '.png')], name + '.png', {
    type: 'image/png',
  })
  const result = await extract(key, file, lang)
  console.log(name, result)
  assert.equal(result.total, 2400)
  assert.deepEqual(
    result.rows.map((r) => [r.quantity, r.rate]),
    [
      [tea, 600 / tea],
      [12, 150],
    ],
  )
}
