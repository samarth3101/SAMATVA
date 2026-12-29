import { test } from 'node:test'
import assert from 'node:assert/strict'
import { guestEstimate } from '../lib/guest-estimate.ts'
import { estimateContextSchema } from '../lib/request-draft.ts'
import { evaluatorGuestsEnabled } from '../lib/evaluator-preview.ts'

test('regular connected matches and unrelated messages stay on the normal path', () => {
  assert.equal(guestEstimate('30 A5 notebooks', true), null)
  assert.equal(guestEstimate('hi', false), null)
  assert.equal(guestEstimate('something else', false), null)
})
test('itemised estimates use physical packs, exclude quotes, keep a running budget and clear the last line', () => {
  const initial = guestEstimate('30 A5 notebooks and 2 bindings in Kothrud under ₹1,400', true)
  assert.ok(initial?.estimate)
  assert.match(initial.reply, /₹1,290 for goods · ₹110 left · 1 quote needed/)
  assert.match(initial.reply, /15 packs of 2/)
  assert.doesNotMatch(initial.reply, /Deccan Paper|World|supplier|wholesale|receive|reserve/i)
  const reduced = guestEstimate('under ₹1000', false, initial.estimate)
  assert.match(reduced!.reply, /₹290 over budget/)
  const single = guestEstimate('remove binding', true, reduced!.estimate)
  assert.equal(single!.estimate!.lines.length, 1)
  const amended = guestEstimate('make it 10', false, single!.estimate)
  assert.match(amended!.reply, /₹430 for goods · ₹570 left/)
  assert.equal(amended!.estimate!.area, 'Kothrud')
  assert.equal(guestEstimate('remove notebooks', true, amended!.estimate)!.estimate, undefined)
  assert.equal(initial.estimate.lines.length, 2)
})
test('ambiguous changes prompt clarification without losing the original items', () => {
  const initial = guestEstimate('rice and onions under ₹500', true)
  assert.equal(initial!.estimate!.lines.length, 2)
  const answer = guestEstimate('make it 4', false, initial!.estimate)
  assert.match(answer!.reply, /Which item/)
  assert.deepEqual(answer!.estimate, initial!.estimate)
})
test('menus, exclusions and café equipment use the requested headcount', () => {
  const meal = guestEstimate('Vegetarian dinner for 15 under ₹2,000. I already have rice and oil', true)
  assert.match(meal!.reply, /15 people/)
  assert.doesNotMatch(meal!.reply, /Rice|Sunflower oil/)
  const cafe = guestEstimate('Open a café with 18 seats in Baner', true)
  assert.match(cafe!.reply, /18 seats/)
  assert.match(cafe!.reply, /18 Wooden chair/)
  assert.match(cafe!.reply, /5 Dining table/)
  assert.match(cafe!.reply, /2 quotes needed/)
  assert.match(cafe!.reply, /outside Baner/)
})
test('Hindi, Marathi and Roman aliases resolve into bounded, read-only estimates', () => {
  for (const q of ['५ किलो तांदूळ ₹५००', '५ किलो चावल ₹५००', '5 kg rice under ₹500']) {
    const sample = guestEstimate(q, true)
    assert.match(sample!.reply, /5 kg Rice/)
    assert.equal(sample!.estimate!.budget, 50000)
    assert.ok(estimateContextSchema.safeParse(sample!.estimate).success)
    assert.doesNotMatch(JSON.stringify(sample), /storeId|ticket|supplier|wholesale|actorId|source|userId/)
  }
  assert.match(guestEstimate('3 vahi under ₹500', true)!.reply, /3 A5 ruled notebook/)
})
test('a caller cannot submit prices, supplier IDs or unbounded quantities as estimate context', () => {
  const context = { area: '', budget: 0, lines: [{ item: 'Rice', qty: 1 }] }
  for (const extra of [{ price: 1 }, { seller: 'W01' }, { qty: 1.1 }, { qty: 0 }, { qty: 10001 }]) {
    assert.equal(
      estimateContextSchema.safeParse({ ...context, lines: [{ ...context.lines[0], ...extra }] }).success,
      false,
    )
  }
  assert.equal(guestEstimate('make it 2', false, { ...context, area: 'unknown' }), null)
  assert.equal(guestEstimate('make it 2', false, { ...context, lines: [{ item: 'unknown', qty: 1 }] }), null)
})
test('acceptance guest entry is limited to the offline disposable backend', () => {
  const prev = { ...process.env }
  try {
    delete process.env.SAMATVA_EVALUATOR_PREVIEW
    process.env.SAMATVA_EVALUATOR_PROJECT = 'acceptance'
    process.env.SAMATVA_DISABLE_SARVAM = '1'
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:57321'
    assert.equal(evaluatorGuestsEnabled(), true)
    process.env.SAMATVA_DISABLE_SARVAM = '0'
    assert.equal(evaluatorGuestsEnabled(), false)
    process.env.SAMATVA_DISABLE_SARVAM = '1'
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
    assert.equal(evaluatorGuestsEnabled(), false)
  } finally {
    process.env = prev
  }
})

test('Indian shorthand, Marathi digits and incomplete amounts never truncate the budget', () => {
  for (const [amount, paise] of [
    ['1k', 100000],
    ['1.5K', 150000],
    ['२ हजार', 200000],
    ['1.25 lakh', 12500000],
  ] as const) {
    assert.equal(guestEstimate('Dinner for 5 under ₹' + amount, false)?.estimate?.budget, paise)
  }
  assert.match(guestEstimate('Dinner for 5 under ₹1k', true)!.reply, /₹397 left/)
  assert.match(guestEstimate('Dinner for 5 under ₹1000000k', true)!.reply, /crore/)
})
test('resizing keeps exclusions, explicit quantities, extra items, area and budget', () => {
  let e = guestEstimate('Vegetarian dinner for 15 in Baner under ₹2000 without rice', true)?.estimate
  e = guestEstimate('make it 4 onions', true, e)?.estimate
  e = guestEstimate('add 1 kg potato', true, e)?.estimate
  const changed = guestEstimate('make it 20 people', true, e)!
  assert.match(changed.reply, /20 people/)
  assert.doesNotMatch(changed.reply, /Rice/)
  assert.equal(changed.estimate?.lines.find((l) => l.item === 'Onion')?.qty, 4)
  assert.equal(changed.estimate?.lines.find((l) => l.item === 'Potato')?.qty, 1)
  assert.equal(changed.estimate?.lines.find((l) => l.item === 'Paneer 200 g')?.qty, 7)
  assert.equal(changed.estimate?.area, 'Baner')
  assert.equal(changed.estimate?.budget, 200000)
  assert.ok(estimateContextSchema.safeParse(changed.estimate).success)
  assert.match(guestEstimate('आता २५ जणांसाठी', true, changed.estimate)!.reply, /25 people/)
})
test('seat and kg corrections never add unrelated listings', () => {
  const cafe = guestEstimate('Open a café with 18 seats in Baner', true)!
  const larger = guestEstimate('make it 24 seats', true, cafe.estimate)!
  assert.match(larger.reply, /24 Wooden chair/)
  assert.match(larger.reply, /6 Dining table/)
  assert.doesNotMatch(larger.reply, /24 Seat/)
  assert.deepEqual(guestEstimate('make it 300 seats', true, larger.estimate)?.estimate, larger.estimate)
  const rice = guestEstimate('rice under ₹1k', true)!
  assert.match(guestEstimate('actually make it 3 kg', true, rice.estimate)!.reply, /3 kg Rice/)
  assert.match(guestEstimate('अब ४ किलो कर दो', true, rice.estimate)!.reply, /4 kg Rice/)
})
