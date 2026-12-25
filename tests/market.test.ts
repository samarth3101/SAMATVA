import test from 'node:test'
import assert from 'node:assert/strict'
import { advance, place, initial, quotes, receive, validateDraft } from '../lib/market.ts'
import { sample } from '../lib/demo.ts'
import { interpret, speak, transcribe } from '../lib/sarvam.ts'
const b = { 0: 1, 1: 1 }
test('cheapest eligible complete quote first and no silent split', () => {
  const list = quotes(initial(), b, 'pool')
  assert.equal(list[0].total, 110)
  assert.equal(list[0].fee, 0)
  assert.equal(list[2].eligible, false)
  assert.equal(list[2].missing[0].sku, 0)
  assert.equal(quotes(initial(), b, 'pickup')[1].total, 112)
})
test('invalid or duplicate SKU and fractional quantities fail closed', () => {
  for (const items of [
    [{ sku: 20, qty: 1 }],
    [{ sku: 0, qty: 0.1 }],
    [
      { sku: 1, qty: 1 },
      { sku: 1, qty: 2 },
    ],
  ])
    assert.throws(() => validateDraft({ ...sample(1), items }))
})
test('stale prices blocked', () => assert.throws(() => place(initial(), b, 'pool', 0, 109)))
test('merchant reserves once and only when accepting', () => {
  const requested = place(initial(), b, 'pool', 0, 110)
  assert.equal(requested.stock[0][0], 8)
  assert.equal(advance(requested, 101, true).stock[0][0], 8)
  const done = advance(advance(advance(requested, 101), 101), 101)
  assert.equal(done.stock[0][0], 7)
  assert.equal(done.orders[0].state, 'Completed')
  assert.throws(() => advance(done, 101))
})
test('competing requests cannot oversell last stock in serial workflow', () => {
  const all = { 0: 8 }
  const m = place(place(initial(), all, 'pool', 0, 688), all, 'pool', 0, 688)
  assert.throws(() => advance(advance(m, 101), 102))
})
test('shared slot caps do not block shop pickup', () => {
  let m = initial()
  for (const id of [101, 102, 103]) m = advance(place(m, b, 'pool', 0, 110), id)
  assert.equal(quotes(m, b, 'pool').find((x) => x.i === 0)?.eligible, false)
  assert.equal(quotes(m, b, 'pickup')[0].eligible, true)
})
test('receipt makes oil available, original 10 never counted twice', () => {
  const m = initial()
  const possible = (state: typeof m) =>
    quotes(state, { 7: 1 }, 'pickup').find((x) => x.i === 0)?.eligible
  assert.equal(possible(m), false)
  const partial = receive(m, 10)
  assert.equal(possible(partial), true)
  assert.equal(receive(partial, 12).stock[0][7], 12)
  assert.throws(() => receive(partial, 10))
})
async function withMockTransportAllowed<T>(fn: () => Promise<T>): Promise<T> {
  const prev = process.env.SAMATVA_DISABLE_SARVAM
  delete process.env.SAMATVA_DISABLE_SARVAM
  try {
    return await fn()
  } finally {
    if (prev === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
    else process.env.SAMATVA_DISABLE_SARVAM = prev
  }
}

test('Sarvam request contracts with simulated responses only', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.ok(url.startsWith('https://api.sarvam.ai/'))
    if (init.body instanceof FormData) {
      assert.equal(init.body.get('model'), 'saaras:v4')
      return Response.json({ transcript: 'Paneer' })
    }
    const payload = JSON.parse(String(init.body))
    if (payload.model === 'bulbul:v3') return Response.json({ audios: ['example'] })
    assert.equal(payload.model, 'sarvam-105b')
    return Response.json({ choices: [{ message: { content: JSON.stringify(sample(0)) } }] })
  })
  await withMockTransportAllowed(async () => {
    assert.equal(await transcribe('fake', new File(['example'], 'sample.wav')), 'Paneer')
    assert.deepEqual(await interpret('fake', 'Paneer', null), sample(0))
    assert.equal(await speak('fake', 'hello', 'en-IN'), 'example')
  })
  assert.equal(mock.mock.callCount(), 3)
})
test('loose produce counts require confirmation even if AI proposes whole packs', async (t) => {
  const proposed = {
    language: 'mr-IN',
    question: '',
    items: [
      { sku: 0, qty: 1 },
      { sku: 1, qty: 2 },
    ],
  }
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(proposed) } }] }),
  )
  await withMockTransportAllowed(async () => {
    const d = await interpret('fake', 'मला पनीर आणि 2 टोमॅटो हवे आहेत.', null)
    assert.deepEqual(d.items, [{ sku: 0, qty: 1 }])
    assert.match(d.question, /500 g/)
    assert.equal((await interpret('fake', '2 packs of tomatoes', null)).items.length, 2)
  })
})
test('retry malformed JSON once, never guess a basket', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ choices: [{ message: { content: '{"items":[' } }] }),
  )
  await withMockTransportAllowed(async () => {
    await assert.rejects(interpret('fake', 'One paneer', null), /Invalid basket/)
  })
  assert.equal(mock.mock.callCount(), 2)
})
