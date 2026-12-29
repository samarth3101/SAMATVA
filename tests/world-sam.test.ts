import { test } from 'node:test'
import assert from 'node:assert/strict'
import { areas, interpret, names, kinds, type Plan } from '../lib/world/intent.ts'
import {
  localCandidates,
  options,
  request,
  transition,
  quoteBalance,
  available,
  stockChange,
} from '../lib/world/market.ts'
import { queryWorld } from '../lib/world/database.ts'
import { newSession, persist, restoreSession } from '../lib/world/session.ts'

function ask(s: string, p?: Plan) {
  const result = interpret(s, p)
  assert.ok(result.plan, result.reply ?? s)
  return result.plan
}
test('all World items resolve to the same listings on device and in the isolated database', () => {
  for (const item of [...names, ...kinds, 'Stays']) {
    const need = { item, qty: 1 }
    const db = queryWorld(need),
      local = localCandidates(need)
    assert.deepEqual(
      db.goods,
      local.goods.sort((a, b) => a - b),
      item,
    )
    assert.deepEqual(db.jobs, local.jobs, item)
    assert.ok(db.goods.length + db.jobs.length > 0, item)
    for (const area of ['', areas[0]]) {
      const select = (c: typeof db) => options(need, area, 0, new Map(), c)
      assert.deepEqual(select(db), select(localCandidates(need)))
      assert.ok(select(db).length <= 4)
    }
  }
})
test('mixed Marathi, Hindi and Roman requests preserve quantities and scoped edits', () => {
  const plan = ask('मला ३० वह्या आणि २ बाइंडिंग')
  assert.deepEqual(plan.lines, [
    { item: 'A5 ruled notebook', qty: 30 },
    { item: 'Binding', qty: 2 },
  ])
  assert.deepEqual(ask('30 vahi and binding for 2 reports').lines, plan.lines)
  assert.deepEqual(ask('पाच किलो तांदूळ').lines, ask('5kg rice').lines)
  assert.deepEqual(ask('दो किलो चावल').lines, [{ item: 'Rice', qty: 2 }])
  const added = ask('add 3 kg rice', ask('in Kothrud', plan))
  const edited = ask('remove binding', ask('under ₹1,600', added))
  assert.equal(edited.area, 'Kothrud')
  assert.equal(edited.budget, 160000)
  assert.equal(edited.lines.length, 2)
  assert.ok(interpret('make it 4', edited).reply)
  assert.equal(ask('make it 4', ask('2 kg rice')).lines[0].qty, 4)
  for (const text of [
    'hi',
    '0 rice',
    '-2 rice',
    '2.5 kg rice',
    '500g rice',
    '200000 notebooks',
    'unknown product',
  ])
    assert.ok(interpret(text).reply, text)
})
test('meal and café starter lists, ingredient exclusions and budget scaling', () => {
  const dinner = ask(
    'I have 15 guests coming tomorrow. Prepare a vegetarian dinner within ₹2,000. I already have rice and cooking oil.',
  )
  assert.equal(dinner.budget, 200000)
  assert.ok(dinner.lines.every((l) => !['Rice', 'Sunflower oil 1 L'].includes(l.item)))
  assert.equal(dinner.lines.find((l) => l.item === 'Paneer 200 g')?.qty, 5)
  const cafe = ask('I am opening a small café in Kothrud next month within ₹3 lakh')
  assert.equal(cafe.budget, 30000000)
  assert.equal(cafe.lines.find((l) => l.item === 'Wooden chair')?.qty, 12)
  assert.ok(cafe.lines.some((l) => l.item === 'Electrician'))
  assert.ok(!cafe.lines.some((l) => l.item === 'Seat'))
})
test('buyer, shop, supplier and service each have separate decisions and a shared budget', () => {
  const p = ask('30 A5 notebooks and 2 bindings in Kothrud under ₹1400')
  const b = request([], 0, p, ['O1', 'J116'])
  assert.equal(b.length, 2)
  assert.throws(() => transition(b, 0, 1, 'reserve'))
  const replenished = transition(b, 0, 1, 'receive')
  assert.equal(replenished[0].supplies.O1, 12)
  assert.throws(() => transition(replenished, 0, 1, 'receive'))
  const reserved = transition(replenished, 0, 1, 'reserve')
  assert.equal(available(0, 0, stockChange(reserved)), 0)
  const quote = transition(reserved, 0, 2, 'quote', 6000)
  assert.equal(quoteBalance(quote, quote[1]), 5000)
  assert.throws(() => transition(quote, 0, 2, 'accept'))
  const cancelled = transition(quote, 0, 1, 'cancel')
  assert.equal(available(0, 0, stockChange(cancelled)), 30)
  assert.equal(transition(cancelled, 0, 2, 'accept')[1].status, 'accepted')
  const collected = transition(reserved, 0, 1, 'collect')
  assert.throws(() => transition(collected, 0, 1, 'cancel'))
  assert.throws(() => transition(collected, 0, 1, 'collect'))
  assert.equal(available(0, 0, stockChange(collected)), 0)
  assert.equal(available(0, 0, stockChange(b)), 18)
})
test('recheck stock, locality, quantity and price constraints on confirmation', () => {
  const p = ask('10 notebooks in Kothrud')
  assert.equal(request([], 0, p, ['O1'])[0].status, 'reserved')
  assert.equal(request([], 5, p, ['O1'])[0].status, 'requested')
  assert.throws(() => request([], 0, p, ['J1']))
  assert.throws(() => request([], 0, p, ['O200']))
  assert.throws(() => request([], 0, ask('under ₹10', p), ['O1']))
  const availableHere = options(p.lines[0], 'Aundh', 0, new Map(), queryWorld(p.lines[0]))
  assert.equal(availableHere[0].region, 'Aundh')
})
test('session recovery excludes conversation text until opt-in, rejects malformed prices', () => {
  const plan = ask('10 notebooks')
  const s = {
    ...newSession(),
    book: request([], 0, plan, ['O1']),
    plan,
    turns: [{ message: 'private sample', reply: 'hi' }],
  }
  assert.ok(!persist(s).includes('private sample'))
  assert.deepEqual(restoreSession(persist(s)).book, s.book)
  s.remember = true
  assert.deepEqual(restoreSession(persist(s)), s)
  s.book[0].lines[0].price = 1
  assert.deepEqual(restoreSession(persist(s)), newSession())
  assert.deepEqual(restoreSession('{'), newSession())
})

test('change a basket without leaving removed items in the review', () => {
  const start = ask('3 kg rice and 2 kg onions')
  const swapped = ask('replace rice with 5 kg sugar', start)
  assert.deepEqual(swapped.lines, [
    { item: 'Onion', qty: 2 },
    { item: 'Sugar', qty: 5 },
  ])
  assert.deepEqual(ask('only 2 kg rice', start).lines, [{ item: 'Rice', qty: 2 }])
  assert.equal(ask('remove rice', ask('rice')).lines.length, 0)
})
