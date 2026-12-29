// Destructive fixtures confined to the disposable P7 stack. Run before the final reset.
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
const psql = [
  'exec',
  'supabase_db_SAMATVA_P7',
  'psql',
  '-XqAt',
  '-U',
  'postgres',
  '-v',
  'ON_ERROR_STOP=1',
  '-c',
]
const run = (q) =>
  execFileSync('docker', [...psql, q], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const buyers = Array.from({ length: 24 }, () => ({ id: randomUUID(), draft: randomUUID() }))
const as = (b, body, guest = true) =>
  `begin;set local role authenticated;set local request.jwt.claims='{"sub":"${b.id}","is_anonymous":${guest}}';select public.sample_activity(${body});commit;`
assert.equal(
  run("select has_function_privilege('anon','public.sample_activity(text,uuid,jsonb,text,int)','EXECUTE')"),
  'f',
)
assert.equal(run("select has_table_privilege('authenticated','private.sample_orders','SELECT')"), 'f')
run(
  buyers
    .map(
      ({ id, draft }) => `insert into auth.users(id,is_anonymous) values ('${id}',true);
insert into public.request_drafts(id,user_id,draft_json) values ('${draft}','${id}','{"samChat":{"estimateOnly":true,"estimate":{"lines":[{"item":"Rice","qty":1}]}}}');`,
    )
    .join('\n'),
)
const reserve = (b) => as(b, `'reserve','${b.draft}','{"O1":1}','delivery'`)
const failures = []
const winners = (
  await Promise.all(
    buyers.map(async (b) => {
      try {
        await promisify(execFile)('docker', [...psql, reserve(b)])
        return b
      } catch (e) {
        assert.match(e.stderr, /Stock changed/)
        failures.push(b)
      }
    }),
  )
).filter(Boolean)
assert.equal(winners.length, 18)
assert.equal(failures.length, 6)
const b = winners[0],
  other = failures[0]
const state = (buyer) => JSON.parse(run(as(buyer, "'list'")))
assert.deepEqual(state(other).orders, [])
assert.throws(() => run(as(other, "'list'", false)))
assert.throws(() => run(as(other, `'pay','${b.draft}'`)))
assert.throws(() => run(as(b, `'complete','${b.draft}'`)))
run(reserve(b))
assert.equal(state(b).orders.length, 1)
const act = (b, action) => run(as(b, `'${action}','${b.draft}'`))
act(b, 'pay')
assert.throws(() => act(b, 'pay'))
act(b, 'cancel')
assert.equal(state(b).orders[0].state, 'refunded')
run(reserve(other))
assert.equal(run("select sum(packs) from private.sample_holds where listing='O1'"), '18')
run(as(other, "'subscribe',null,null,null,0"))
assert.throws(() => run(as(other, "'unsubscribe',null,null,null,0")))
assert.equal(state(other).revision, 1)
run(as(other, "'unsubscribe',null,null,null,1"))
assert.equal(state(other).until, null)
act(other, 'pay')
act(other, 'dispatch')
act(winners[1], 'pay')
run(
  `update private.sample_orders set created_at=now()-interval '16 minutes'; update private.sample_holds set until_at=now()-interval '1 minute'`,
)
assert.equal(state(other).orders[0].state, 'completed')
assert.equal(state(winners[1]).orders[0].state, 'refunded')
assert.equal(state(winners[2]).orders[0].state, 'expired')
assert.throws(() => act(winners[2], 'pay'))
assert.deepEqual(JSON.parse(run(as(b, `'availability',null,'["O1"]'`))), {})
console.log(
  'PASS sample ledger · 24 concurrent sessions, 18 reserved, 6 refused, no oversell, private reads, replay, refund, stale subscription, expiry',
)

const shopper = buyers[0]
const sale = randomUUID()
const basket = [{ sku: 0, qty: 1 }]
const quote = JSON.parse(
  run(
    as(shopper, "'list'").replace(
      "sample_activity('list')",
      `get_shop_quotes('${JSON.stringify(basket)}','pickup')`,
    ),
  ),
).find((q) => q.eligible)
assert.ok(quote)
const expected = {
  total: quote.total_paise,
  lines: quote.lines,
  slot: quote.slot_id,
  window: quote.window_label,
}
const request = (total) =>
  as(shopper, "'list'").replace(
    "sample_activity('list')",
    `sample_basket('${sale}','${quote.shop_org_id}','pickup','${JSON.stringify(basket)}','${JSON.stringify({ ...expected, total })}')`,
  )
const balances = () => run('select sum(on_hand),sum(held),sum(reserved) from public.stock_balances')
const original = balances()
assert.throws(() => run(request(1)))
const receipt = JSON.parse(run(request(expected.total))).orders[0]
assert.equal(receipt.id, sale)
assert.equal(receipt.items.rows[0].amount, expected.total)
assert.deepEqual(JSON.parse(run(request(expected.total))).orders[0], receipt)
act({ ...shopper, draft: sale }, 'pay')
act({ ...shopper, draft: sale }, 'complete')
assert.equal(balances(), original)
console.log('PASS basket · exact quote, replay, pickup and commercial inventory isolation')

const delivery = randomUUID()
const courier = JSON.parse(
  run(
    as(shopper, "'list'").replace(
      "sample_activity('list')",
      `sample_quotes('${JSON.stringify(basket)}','pool')`,
    ),
  ),
).find((q) => q.shop_org_id === quote.shop_org_id)
assert.equal(courier.total_paise, expected.total + 3900)
assert.equal(courier.slot_id, null)
assert.equal(courier.window_label, 'Sample delivery')
const slots = () => run('select sum(reserved_count) from public.delivery_slots')
const before = slots()
const deliveryArgs = { ...expected, total: courier.total_paise, window: courier.window_label }
run(
  as(shopper, "'list'").replace(
    "sample_activity('list')",
    `sample_basket('${delivery}','${quote.shop_org_id}','pool','${JSON.stringify(basket)}','${JSON.stringify(deliveryArgs)}')`,
  ),
)
act({ ...shopper, draft: delivery }, 'pay')
act({ ...shopper, draft: delivery }, 'cancel')
assert.equal(slots(), before)
assert.equal(balances(), original)
console.log('PASS sample courier · no shared delivery slot or commercial balance change')
