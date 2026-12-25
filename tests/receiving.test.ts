import test from 'node:test'
import assert from 'node:assert/strict'
import { check, candidates } from '../lib/receiving.ts'
const oil = { sku: 'oil-1L', packs: 12, paise: 15000 }
const tea = { sku: 'tea-250g', packs: 6, paise: 10000 }
const small = { sku: 'tea-125g', packs: 12, paise: 5000 }
const r1 = { sku: oil.sku, id: 'delivery1-row1', packs: 10 }
const r2 = { sku: oil.sku, id: 'delivery2-row1', packs: 2 }
const record = { source: 'merchant' as const, merchant: 'S1', ref: 'T1', paise: 5000, verified: true }
test('₹600 matches but pack sizes differ', () => {
  const c = check([tea], [small], [{ id: 'a', sku: small.sku, packs: 12 }], true)
  assert.equal(c.orderPaise, c.billPaise)
  assert.equal(c.billPaise, 60000)
  assert.ok(c.reviewRequired)
  assert.ok(c.rows[1].flags.includes('UNORDERED_VARIANT'))
})
test('two fewer oil packs, ₹300 at bill rate', () => {
  const c = check([oil], [oil], [r1], true)
  assert.equal(c.rows[0].shortAtBillRatePaise, 30000)
})
test('second trip resolves shortage and receipt replay adds no stock', () => {
  const c = check([oil], [oil], [r1, r1, r2], true)
  assert.equal(c.rows[0].received, 12)
  assert.equal(c.reviewRequired, false)
})
test('missing count is unknown', () => {
  const c = check([oil], [oil], [], false)
  assert.equal(c.rows[0].received, null)
  assert.equal(c.rows[0].shortAtBillRatePaise, null)
  assert.ok(c.reviewRequired)
})
test('changed rate needs review', () =>
  assert.ok(
    check([oil], [{ ...oil, paise: 15500 }], [r1, r2], true).rows[0].flags.includes('RATE_CHANGED'),
  ))
test('unknown product blocked', () => assert.throws(() => check([{ ...oil, sku: '' }], [oil], [], true)))
test('duplicate lines require review', () => assert.throws(() => check([oil], [oil, oil], [], true)))
test('conflicting delivery replay blocked', () =>
  assert.throws(() => check([oil], [oil], [r1, { ...r1, packs: 9 }], true)))
test('negative or fractional quantities rejected', () => {
  for (const packs of [-1, 1.5]) assert.throws(() => check([oil], [oil], [{ ...r1, packs }], true))
})
test('even agreeing audio and SMS cannot verify money', () =>
  assert.equal(
    candidates('S1', 5000, [
      { ...record, source: 'audio' },
      { ...record, source: 'sms' },
    ]).status,
    'UNVERIFIED',
  ))
test('one reference repeated requires allocation, never automatic settlement', () =>
  assert.equal(candidates('S1', 5000, [record, record]).status, 'CONFIRM_ALLOCATION'))
test('two real ₹50 transactions remain separate', () =>
  assert.equal(candidates('S1', 5000, [record, { ...record, ref: 'T2' }]).status, 'AMBIGUOUS'))
test('wrong merchant, amount or unverified record cannot match', () =>
  assert.equal(
    candidates('S1', 5000, [
      { ...record, merchant: 'S2' },
      { ...record, paise: 500 },
      { ...record, verified: false },
    ]).status,
    'UNVERIFIED',
  ))
