import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkout, describeLedger, bill } from '../lib/sample-market.ts'
import { guestEstimate } from '../lib/guest-estimate.ts'
import { offerAt, offerCount } from '../lib/world/model.ts'
import { createHash } from 'node:crypto'

test('v1 stock agrees with Postgres and settled receipt pricing cannot drift silently', () => {
  const hash = createHash('sha256')
  for (let i = 0; i < offerCount; i++) {
    const row = offerAt(i)
    assert.equal(
      row.stock,
      i === 0
        ? 18
        : [45, 46].includes(Math.floor((i % 10000) / 200))
          ? 1
          : 1 + ((i * 37 + Math.floor(i / 10000) * 7) % 48),
    )
    hash.update(bill({ [row.id]: 1 }, 'pickup').lines[0])
  }
  for (let j = 1; j <= 500; j++) hash.update(bill({ ['J' + j]: 1 }, 'pickup').lines[0])
  assert.equal(hash.digest('hex'), 'a2b5b6745ef49eb75ff578f8ccfba0dcdab41c0402e957de28b7455cacceb937')
})
test('simulated checkout includes quotes and fees, compares prices and rechecks inventory', () => {
  const plan = guestEstimate('30 A5 notebooks and 2 bindings in Kothrud under ₹1,400', true)!.estimate!
  const pickup = checkout(plan, 'pickup')!
  const delivery = checkout(plan, 'delivery')!
  assert.equal(pickup.total, 137000)
  assert.equal(pickup.over, false)
  assert.equal(delivery.total, 140900)
  assert.equal(delivery.over, true)
  const id = Object.keys(pickup.items).find((s) => s.startsWith('O'))!
  const changed = checkout(plan, 'pickup', { [id]: 48 })
  assert.ok(!changed?.items[id])
  const low = checkout(plan, 'pickup', {}, 'lowest')!
  assert.ok(low.total <= pickup.total)
  assert.equal(checkout({ ...plan, lines: [{ item: 'Rice', qty: 10000 }] }, 'delivery'), null)
})
test('sample report counts only settled orders, access ends when the sample plan expires', () => {
  const data = {
    orders: ['completed', 'cancelled', 'refunded', 'reserved'].map((state, i) => ({
      id: String(i),
      items: { O1: 1 },
      method: 'delivery' as const,
      state,
      created: '',
      until: '',
      catalog: 1 as const,
    })),
    revision: 1,
    until: 'tomorrow',
  }
  const report = describeLedger(data).report!
  assert.equal(report.count, 1)
  assert.equal(report.spent, report.refunded)
  assert.equal(report.fees, '₹39')
  assert.equal(describeLedger({ ...data, until: null }).report, null)
})
