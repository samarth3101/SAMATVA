import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  actors,
  markets,
  memberships,
  links,
  products,
  variants,
  services,
  offerAt,
  offerCount,
  shopOffers,
  actor,
  byId,
  incoming,
  outgoing,
  historyAt,
  historyCount,
  plans,
} from '../lib/world/model.ts'
import { stories, snapshot, restore, fresh, day, dayStock } from '../lib/world/simulation.ts'

test('World covers planned participants, markets and connected trading partners', () => {
  const count = (prefix: string) => actors.filter((a) => a.id.startsWith(prefix)).length
  assert.deepEqual([...'RHFWBSLC'].map(count), [150, 40, 75, 60, 35, 80, 20, 1000])
  assert.equal(byId.size, actors.length)
  assert.equal(new Set(actors.map((a) => a.name)).size, actors.length)
  assert.equal(markets.length, 35)
  assert.deepEqual(new Set(actors.map((a) => a.market)), new Set(markets.map((m) => m.id)))
  assert.equal(new Set(memberships.map((m) => m.organisation)).size, 460)
  for (const m of memberships) {
    assert.equal(actor(m.person).group, 'Customers')
    assert.notEqual(actor(m.organisation).group, 'Customers')
  }
  assert.equal(links.length, 5000)
  assert.equal(new Set(links.map((e) => e.buyer + '/' + e.provider)).size, links.length)
  for (const e of links) {
    assert.ok(byId.has(e.buyer) && byId.has(e.provider) && e.buyer !== e.provider)
    assert.ok(!e.provider.startsWith('C'))
  }
  for (const a of actors) {
    assert.ok(outgoing.has(a.id))
    if (!['C', 'B'].includes(a.id[0])) assert.ok(incoming.has(a.id), a.id)
  }
  assert.deepEqual(
    plans.map((p) => p.price),
    ['Free', 'Free', 'Paid · planned'],
  )
})
test('Catalogue has distinct variants and three comparable sellers per variant', () => {
  assert.equal(products.length, 3000)
  assert.equal(variants.length, 10000)
  assert.equal(new Set(variants.map((v) => v.id)).size, variants.length)
  assert.equal(new Set(variants.map((v) => v.product + '/' + v.units + '/' + v.grade)).size, variants.length)
  const all = new Set()
  for (const shop of actors.filter((a) => a.group === 'Retail')) {
    const indices = shopOffers(shop)
    assert.equal(indices.length, 200)
    for (const i of indices) {
      const o = offerAt(i)
      assert.equal(o.seller, shop.id)
      assert.equal(o.variant, variants[i % variants.length].id)
      assert.ok(Number.isSafeInteger(o.paise) && o.paise > 0 && o.stock >= 0)
      all.add(o.id)
    }
  }
  assert.equal(all.size, 30000)
  assert.equal(services.length, 500)
  for (const s of services) assert.equal(shopOffers(actor(s.seller)).length, 0)
})
test('Prior trades are reproducible and tied to linked parties and valid offers', () => {
  assert.equal(historyCount, 25000)
  for (let i = 0; i < historyCount; i++) {
    const t = historyAt(i)
    assert.ok(t.day < 0 && t.day >= -90 && t.paise > 0 && t.minute < 1440)
    assert.ok(outgoing.get(t.buyer)?.some((e) => e.provider === t.seller))
    if (t.offerId) {
      const o = offerAt(Number(t.offerId.slice(1)) - 1)
      assert.equal(o.seller, t.seller)
      assert.equal(o.paise * t.quantity, t.paise)
    }
  }
  assert.equal(offerCount, 30000)
})
test('Every decision branch in all 100 scenarios terminates without overselling', () => {
  assert.equal(stories.length, 100)
  for (const s of stories) {
    const reached = new Set()
    function walk(path: number[]) {
      assert.ok(path.length < s.steps.length, s.title)
      const { current, available, onHand, reserved } = snapshot(s, path)
      assert.ok(current && actor(current.who))
      assert.ok(current.audience.includes(current.who))
      for (const id of current.audience) assert.ok(byId.has(id))
      if (current.audience.length === 2) {
        const [a, b] = current.audience
        assert.ok(
          outgoing.get(a)?.some((e) => e.provider === b) || outgoing.get(b)?.some((e) => e.provider === a),
          s.title + ' ' + a + ' ' + b,
        )
      }
      reached.add(current)
      assert.equal(onHand - reserved, available)
      assert.ok(available >= 0 && reserved >= 0)
      if (!current.choices.length) assert.equal(reserved, 0)
      current.choices.forEach((_, i) => walk([...path, i]))
    }
    walk([])
    assert.equal(reached.size, s.steps.length, s.title)
  }
})
test('Short receipt raises a claim, replacement settles once, pickup and recovery stay consistent', () => {
  const inspect = (...path: number[]) => snapshot(stories[0], path)
  const order = [0, 0, 0, 0]
  assert.equal(inspect(...order).available, 18)
  const short = [...order, 1]
  assert.equal(inspect(...short).available, 28)
  assert.equal(inspect(...short).claim, 6000)
  const received = [...short, 0, 0]
  assert.equal(inspect(...received).claim, 0)
  assert.equal(inspect(...received).onHand, 30)
  assert.equal(inspect(...received, 0, 0, 0).reserved, 30)
  assert.equal(inspect(...received, 0, 0, 0, 0).onHand, 0)
  assert.throws(() => inspect(...received, 0, 0, 0, 0, 0))
  assert.equal(inspect(...received, 0, 1).available, 30)
  const state = { ...fresh(), paths: { 0: short }, tick: 5 }
  assert.deepEqual(restore(JSON.stringify(state)), state)
  for (const bad of [
    { paths: { 0: [-1] } },
    { paths: { 999: [1] } },
    { tick: -1 },
    { version: 'stale' },
    { selected: 100 },
    { paths: { 0: ['0'] } },
  ]) {
    assert.deepEqual(restore(JSON.stringify({ ...state, ...bad })), fresh())
  }
  assert.deepEqual(restore('broken'), fresh())
})
test('Market day can jump, replay or rewind without mutating any scenario', () => {
  for (const [i, [, , , index]] of day.entries()) assert.ok(dayStock(index, i + 1) >= 0)
  assert.equal(dayStock(0, 5), 6)
  assert.equal(dayStock(0, day.length), 13)
  assert.equal(dayStock(0, 0), 18)
  assert.equal(snapshot(stories[0], []).available, 18)
})
test('A returned hold restores availability without a phantom receipt', () => {
  const pickup = stories.find((s) => s.theme === 'Reservation')!
  const opening = snapshot(pickup, [])
  assert.equal(snapshot(pickup, [0, 0]).reserved, pickup.item!.need)
  const cancelled = snapshot(pickup, [0, 0, 1, 0])
  assert.equal(cancelled.available, opening.available)
  assert.equal(cancelled.claim, 0)
})
test('Used listings distinguish condition and never sell multi-unit lots', () => {
  const used = variants.filter((v) => v.grade)
  assert.equal(used.length, 400)
  for (const v of used) assert.equal(v.units, 1)
})
