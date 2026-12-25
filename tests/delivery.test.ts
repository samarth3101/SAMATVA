import test from 'node:test'
import assert from 'node:assert/strict'
import { initial, advance, place, quotes } from '../lib/market.ts'
import {
  review,
  confirmDelivery,
  valueDue,
  editable,
  match,
  recordArrival,
  samples,
} from '../lib/delivery.ts'
import { readResult } from '../lib/document.ts'
const sample = () => ({
  shop: 0,
  supplier: 'Sahyadri Traders',
  order: editable(samples[0]),
  bill: editable(samples[1]),
  counts: ['12', '10'],
})
test('same total, different tea, short oil, approval required', () => {
  const draft = sample(),
    m = initial()
  const { report, changes, delivery } = review(draft)
  assert.equal(report.billPaise, 240000)
  assert.equal(report.orderPaise, report.billPaise)
  assert.equal(valueDue(delivery), 30000)
  assert.deepEqual(
    changes.map((r) => r.sku),
    ['9', '8'],
  )
  assert.throws(() => confirmDelivery(m, draft, false))
  assert.equal(m.stock[0][7], 0)
  const saved = confirmDelivery(m, draft, true)
  assert.deepEqual(saved.stock[0].slice(7), [10, 12, 4])
  assert.throws(
    () =>
      confirmDelivery(
        saved,
        { ...draft, supplier: ' sahyadri TRADERS ', bill: { ...draft.bill, reference: 'st-118' } },
        true,
      ),
    /already/,
  )
})
test('no guessed packs, no hidden fractions, missing counts differ from zero', () => {
  assert.equal(match('Tea', '1 kg'), -1)
  assert.equal(match('चहा', '250g'), 9)
  assert.equal(match('Sunflower oil', '1 L'), 7)
  assert.equal(
    readResult({ rows: [{ name: 'Tea', size: '125 g', quantity: null, rate: null }] }).rows[0]
      .quantity,
    null,
  )
  assert.throws(() => readResult({ rows: [] }))
  for (const text of ['', '-1', '10.5', '13', '1e1'])
    assert.throws(() => review({ ...sample(), counts: ['12', text] }))
  assert.equal(valueDue(review({ ...sample(), counts: ['12', '0'] }).delivery), 180000)
  const bad = sample()
  bad.bill.total = '2399'
  assert.throws(() => review(bad), /total/)
  bad.bill.total = '2400'
  bad.bill.rows[0].sku = -1
  assert.throws(() => review(bad), /exact/)
})
test('invoice, household order, partial arrival and replay protection', () => {
  const m = confirmDelivery(initial(), sample(), true)
  const q = quotes(m, { 7: 1 }, 'pickup').find((q) => q.i === 0)!
  assert.equal(q.eligible, true)
  const reserved = advance(place(m, { 7: 1 }, 'pickup', 0, q.total), 101)
  assert.equal(reserved.stock[0][7], 9)
  const first = recordArrival(reserved, 0, 7, 2, '1')
  assert.equal(first.stock[0][7], 10)
  assert.equal(valueDue(first.deliveries[0]), 15000)
  assert.throws(() => recordArrival(first, 0, 7, 2, '1'))
  assert.throws(() => recordArrival(first, 0, 7, 1, '2'))
  const last = recordArrival(first, 0, 7, 1, '1')
  assert.equal(valueDue(last.deliveries[0]), 0)
  assert.equal(last.stock[0][7], 11)
  assert.throws(() => recordArrival(last, 0, 7, 1, '1'))
})
import { splitRestock } from '../lib/delivery.ts'
test('14 in one load clears 2 owed, only 12 newly billed, duplicate blocked atomically', () => {
  const m = confirmDelivery(initial(), sample(), true)
  const form = { order: 'PO-026', invoice: 'ST-119', qty: '12', rate: '150', arrived: '14' }
  const { next, current, charge, old } = splitRestock(m, m.deliveries[0], 7, form)
  assert.deepEqual([current, charge, old], [12, 180000, 2])
  assert.equal(next.stock[0][7], 24)
  assert.deepEqual(next.deliveries.map(valueDue), [0, 0])
  assert.throws(() => splitRestock(next, next.deliveries[1], 7, form))
  assert.throws(() => splitRestock(m, m.deliveries[0], 7, { ...form, invoice: 'ST-118' }))
  assert.throws(() => splitRestock(m, m.deliveries[0], 7, { ...form, arrived: '15' }))
  assert.equal(m.stock[0][7], 10)
  const short = splitRestock(m, m.deliveries[0], 7, { ...form, arrived: '13' })
  assert.deepEqual(short.next.deliveries.map(valueDue), [15000, 0])
})
import { spokenNumber } from '../lib/count.ts'
test('spoken counts accept isolated numbers and refuse mixed or ambiguous speech', () => {
  for (const word of ['दहा।', '१०', 'दस', 'Ten.']) assert.equal(spokenNumber(word), '10')
  for (const word of ['', 'ten or twelve', '12.5', '-5', 'दहा नाही'])
    assert.equal(spokenNumber(word), null)
})
