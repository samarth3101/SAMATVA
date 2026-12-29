import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actors, place, offerAt, offerCount, version, services } from '../lib/world/model.ts'
import { names, kinds, interpret, emptyPlan } from '../lib/world/intent.ts'
import {
  options,
  localCandidates,
  request,
  transition,
  stockChange,
  available,
  quoteBalance,
} from '../lib/world/market.ts'
import { persist, restoreSession, newSession } from '../lib/world/session.ts'
import { guestEstimate } from '../lib/guest-estimate.ts'

// Deterministic independent journeys, not concurrent traffic or real user metrics.
test('rehearse shopper, provider and pickup decisions for the complete synthetic population', (t) => {
  const people = actors.filter((a) => a.group === 'Customers')
  const products = [...names],
    trades = [...kinds]
  const counts = { collected: 0, cancelled: 0, quotes: 0, declined: 0 }
  const sellers = new Set<string>()
  assert.equal(people.length, 1000)
  assert.equal(products.length, 500)
  for (const [i, person] of people.entries()) {
    const item: string = products[i % products.length]
    const area = place(person.market).area
    const parsed = interpret('compare 1 ' + item)
    assert.equal(parsed.plan?.lines[0].item, item)
    assert.equal(parsed.plan?.lines[0].qty, 1, item)
    const plan = {
      ...emptyPlan(),
      area,
      lines: [
        { item, qty: 1 },
        { item: trades[i % trades.length], qty: 1 },
      ],
    }
    const offers = plan.lines.map((line) => options(line, area, 0, new Map(), localCandidates(line)))
    const [buy, service] = offers.map((list) => list[0])
    assert.ok(!buy.service && !buy.short && service.service, item)
    sellers.add(buy.seller)
    sellers.add(service.seller)
    plan.budget = buy.total + 5000
    const book = request([], 0, plan, [buy.id, service.id])
    assert.equal(book.length, 2)
    assert.equal(book[0].status, 'reserved')
    assert.equal(book[1].status, 'requested')
    assert.equal(available(buy.index, 0, stockChange(book)), buy.stock - 1)
    const costly = i % 3 === 0
    const quoted = transition(book, 0, 2, 'quote', costly ? 5001 : 5000)
    assert.equal(quoteBalance(quoted, quoted[1]), 5000)
    if (costly) assert.throws(() => transition(quoted, 0, 2, 'accept'), /budget/)
    const processed = transition(quoted, 0, 2, costly ? 'cancel' : 'accept')
    counts[costly ? 'declined' : 'quotes']++
    const cancel = i % 4 === 0
    const end = transition(processed, 0, 1, cancel ? 'cancel' : 'collect')
    counts[cancel ? 'cancelled' : 'collected']++
    assert.equal(available(buy.index, 0, stockChange(end)), buy.stock - (cancel ? 0 : 1))
    assert.throws(() => transition(end, 0, 1, 'collect'), /closed/)
    const saved = persist({ ...newSession(), book: end, plan })
    const restored = restoreSession(saved)
    assert.deepEqual(restored.book, end)
    assert.deepEqual(restored.plan, emptyPlan())
    assert.equal(offerAt(buy.index).stock, buy.stock)
  }
  t.diagnostic(
    JSON.stringify({
      version,
      offers: offerCount,
      services: services.length,
      participants: people.length,
      sellers: sellers.size,
      ...counts,
    }),
  )
})

test('every retail name produces a bounded shopper summary without operational controls', () => {
  for (const item of names) {
    const r = guestEstimate('compare 1 ' + item, false)
    assert.ok(r?.estimate, item)
    assert.ok(r.reply.length <= 2400, item)
    assert.match(r.reply, /Sample estimate/)
    assert.doesNotMatch(r.reply, /World|As provider|wholesale price|Receive missing stock/)
    assert.deepEqual(r.estimate.lines, [{ item, qty: 1 }])
  }
})
