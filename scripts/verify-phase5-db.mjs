import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = process.env.SAMATVA_TEST_SUPABASE_URL || 'http://127.0.0.1:55321'
const DB_URL = process.env.SAMATVA_TEST_DB_URL || 'postgresql://postgres:postgres@127.0.0.1:55322/postgres'
const ANON_KEY = process.env.SAMATVA_TEST_ANON_KEY || ''
const SEED_PW = process.env.SAMATVA_SEED_PASSWORD || 'SamatvaLocal#2026'

assert.ok(ANON_KEY, 'Pass SAMATVA_TEST_ANON_KEY from disposable SAMATVA_P5 status.')

const KIRAN_ORG = '30000000-0000-4000-a000-000000000001'
const DECCAN_ORG = '30000000-0000-4000-a000-000000000002'
const BINDERY_ORG = '30000000-0000-4000-a000-000000000003'

function psql(sql) {
  return execFileSync('psql', [DB_URL, '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
  }).trim()
}

function futureDate(days = 2) {
  const d = new Date(Date.now() + days * 86400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d)
}

async function signIn(email) {
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await client.auth.signInWithPassword({ email, password: SEED_PW })
  if (error || !data.session) throw new Error(`Login failed for ${email}: ${error?.message}`)
  return { client, user: data.user }
}

const results = []
async function check(name, fn) {
  await fn()
  results.push(name)
  console.log(`PASS · ${name}`)
}

const buyer = await signIn('buyer1@samatva.local')
const kiran = await signIn('kiran@samatva.local')
const deccan = await signIn('deccanpaper@samatva.local')
const bindery = await signIn('bindery@samatva.local')

await check('5A · Multi-capability workspace holds both shops and suppliers rows & rejects unauthorized preference', async () => {
  const { data: ws, error } = await kiran.client.rpc('create_business_workspace_v2', {
    p_name: 'Kiran Hybrid Hub',
    p_locality: 'Kothrud, Pune',
    p_capabilities: ['buy', 'sell_retail', 'sell_wholesale', 'procure', 'service_provider'],
    p_delivery_window_label: '3–6 pm',
  })
  assert.equal(error, null, error?.message)
  const orgId = ws.organization_id
  assert.equal(psql(`select count(*) from public.shops where organization_id='${orgId}'`), '1')
  assert.equal(psql(`select count(*) from public.suppliers where organization_id='${orgId}'`), '1')

  // Reject setting last_workspace_id to another org where buyer is not a member
  const { error: prefErr } = await buyer.client.rpc('set_last_workspace_preference', {
    p_org_id: orgId,
  })
  assert.ok(prefErr, 'Non-member workspace preference must be rejected')

  // Member can update own UI preference cleanly
  const { error: okPref } = await kiran.client.rpc('set_last_workspace_preference', {
    p_org_id: orgId,
  })
  assert.equal(okPref, null, okPref?.message)
})

let dynamicSku = 0
await check('5B · Merchant creates dynamic variant outside 0–9 with carton conversion & buyer discovers it', async () => {
  const { data, error } = await kiran.client.rpc('create_catalog_variant', {
    p_org_id: KIRAN_ORG,
    p_category_slug: 'stationery',
    p_name_en: 'A4 Copier Paper 75 GSM',
    p_unit_label: '500 sheets ream',
    p_name_mr: 'ए४ झेरॉक्स कागद',
    p_name_hi: 'ए4 कॉपियर पेपर',
    p_aliases: ['kagad', 'copier', 'xerox'],
    p_attributes: { gsm: 75, size: 'A4' },
    p_retail_price_paise: 28000,
    p_initial_stock: 6,
    p_carton_size: 5,
    p_carton_label: 'box of 5',
  })
  assert.equal(error, null, error?.message)
  dynamicSku = Number(data.sku)
  assert.ok(dynamicSku >= 100, `Expected dynamic SKU >= 100, got ${dynamicSku}`)
  assert.ok(data.carton_sku, 'Expected carton SKU created')

  const { data: offers } = await buyer.client
    .from('shop_availability_projection')
    .select('sku, shop_org_id, retail_price_paise, is_available')
    .eq('sku', dynamicSku)
  assert.equal(offers?.length, 1)
  assert.equal(offers[0].retail_price_paise, 28000)
  assert.equal(offers[0].is_available, true)

  // Reject unknown SKU on availability enquiry
  const { error: badSku } = await buyer.client.rpc('create_availability_enquiry', {
    p_shop_org_id: KIRAN_ORG,
    p_sku: 999999,
    p_requested_qty: 2,
    p_requested_date: futureDate(2),
    p_pickup_location: 'Kothrud',
    p_fulfilment_mode: 'pickup',
    p_buyer_note: '',
    p_idempotency_key: 'bad-sku-check',
  })
  assert.ok(badSku, 'Unknown SKU must fail validation')

  // 0012: Quote, place order, accept & reserve dynamic SKU >= 100 (A4 Copier Paper)!
  const { data: dynQuotes, error: dqErr } = await buyer.client.rpc('get_shop_quotes', {
    p_items: [{ sku: dynamicSku, qty: 2 }],
    p_mode: 'pickup',
  })
  assert.equal(dqErr, null, dqErr?.message)
  const kiranDynQuote = (dynQuotes ?? []).find((q) => q.shop_org_id === KIRAN_ORG)
  assert.ok(kiranDynQuote?.eligible, `Expected Kiran eligible for dynamic SKU ${dynamicSku}`)
  assert.equal(kiranDynQuote.total_paise, 56000)

  const { data: dynOrder, error: doErr } = await buyer.client.rpc('place_order', {
    p_shop_org_id: KIRAN_ORG,
    p_items: [{ sku: dynamicSku, qty: 2 }],
    p_mode: 'pickup',
    p_expected_total_paise: 56000,
    p_buyer_note: 'Dynamic SKU 100 direct order',
    p_idempotency_key: `dyn-order-${dynamicSku}`,
  })
  assert.equal(doErr, null, doErr?.message)
  const { error: daErr } = await kiran.client.rpc('transition_order', {
    p_order_id: dynOrder.order_id,
    p_action: 'accept',
    p_expected_version: 1,
    p_idempotency_key: `dyn-accept-${dynamicSku}`,
    p_expected_total_paise: 56000,
    p_reason: 'Reserved dynamic variant',
  })
  assert.equal(daErr, null, daErr?.message)
  assert.equal(psql(`select on_hand||':'||reserved from public.stock_balances where shop_org_id='${KIRAN_ORG}' and sku=${dynamicSku}`), '6:2')

  // 0012: Unified direct checkout limits (20, 21, 30, 100 allowed; 101 rejected clearly; service SKU rejected with SERVICE_NO_CHECKOUT; unknown SKU INVALID_ITEM)
  for (const qty of [20, 21, 30, 100]) {
    const { error: limErr } = await buyer.client.rpc('get_shop_quotes', {
      p_items: [{ sku: 10, qty }],
      p_mode: 'pickup',
    })
    assert.equal(limErr, null, `Direct quote limit must allow qty=${qty}, got ${limErr?.message}`)
  }
  const { error: overErr } = await buyer.client.rpc('get_shop_quotes', {
    p_items: [{ sku: 10, qty: 101 }],
    p_mode: 'pickup',
  })
  assert.ok(overErr?.message.includes('INVALID_QUANTITY'), `Expected INVALID_QUANTITY for 101, got ${overErr?.message}`)

  const { error: svcErr } = await buyer.client.rpc('get_shop_quotes', {
    p_items: [{ sku: 11, qty: 1 }],
    p_mode: 'pickup',
  })
  assert.ok(svcErr?.message.includes('SERVICE_NO_CHECKOUT'), `Expected SERVICE_NO_CHECKOUT for service SKU 11, got ${svcErr?.message}`)

  const { error: unkErr } = await buyer.client.rpc('get_shop_quotes', {
    p_items: [{ sku: 999999, qty: 1 }],
    p_mode: 'pickup',
  })
  assert.ok(unkErr?.message.includes('INVALID_ITEM'), `Expected INVALID_ITEM for unknown SKU, got ${unkErr?.message}`)

  // Unpublished draft variant must fail direct checkout clearly with INVALID_ITEM
  const { data: draftVar } = await kiran.client.rpc('create_catalog_variant', {
    p_org_id: KIRAN_ORG,
    p_category_slug: 'stationery',
    p_name_en: 'Draft Unreleased Pen',
    p_unit_label: '1 pen',
    p_retail_price_paise: null,
    p_initial_stock: 0,
  })
  psql(`update public.catalog_variants set is_published = false where sku = ${draftVar.sku}`)
  const { error: unpubErr } = await buyer.client.rpc('get_shop_quotes', {
    p_items: [{ sku: draftVar.sku, qty: 1 }],
    p_mode: 'pickup',
  })
  assert.ok(unpubErr?.message.includes('INVALID_ITEM'), `Expected INVALID_ITEM for unpublished SKU, got ${unpubErr?.message}`)
})

await check('5B · Service SKU blocked from stock_balances and inventory_movements by DB trigger', async () => {
  let stockFailed = false
  try {
    psql(`insert into public.stock_balances (shop_org_id, sku, on_hand, reserved, held) values ('${BINDERY_ORG}', 11, 5, 0, 0)`)
  } catch (e) {
    stockFailed = String(e.stderr || e.message).includes('cannot hold physical stock')
  }
  assert.equal(stockFailed, true, 'Service SKU must be blocked from stock_balances')

  let moveFailed = false
  try {
    psql(`insert into public.inventory_movements (shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta, on_hand_after, reserved_after, held_after, reference_type, note) values ('${BINDERY_ORG}', 11, 'opening_seed', 1, 0, 0, 1, 0, 0, 'test', 'bad')`)
  } catch (e) {
    moveFailed = String(e.stderr || e.message).includes('cannot hold physical stock')
  }
  assert.equal(moveFailed, true, 'Service SKU must be blocked from inventory_movements')
})

let enquiryId = ''
let procReqId = ''
let quoteId = ''
await check('5C · Full stationery workflow (30 req, 18 avail, 12 short, private ₹360 B2B quote, PO, receipt 12→30, idempotent retry, ₹1,350 retail offer & confirm)', async () => {
  // 1. Buyer sends availability enquiry for 30 notebooks (SKU 10)
  const { data: enq, error: e1 } = await buyer.client.rpc('create_availability_enquiry', {
    p_shop_org_id: KIRAN_ORG,
    p_sku: 10,
    p_requested_qty: 30,
    p_requested_date: futureDate(2),
    p_pickup_location: 'Kothrud, Pune',
    p_fulfilment_mode: 'pickup',
    p_buyer_note: 'Saturday pickup for study group',
    p_idempotency_key: 'p5-enq-30',
  })
  assert.equal(e1, null, e1?.message)
  enquiryId = enq.enquiry_id
  assert.equal(psql(`select reserved from public.stock_balances where shop_org_id='${KIRAN_ORG}' and sku=10`), '0')

  // 2. Kiran creates private B2B procurement request for 12 units (shortage)
  const { data: req, error: e2 } = await kiran.client.rpc('create_procurement_request', {
    p_retailer_org_id: KIRAN_ORG,
    p_supplier_org_id: DECCAN_ORG,
    p_sku: 10,
    p_requested_qty: 12,
    p_carton_size: 12,
    p_due_date: futureDate(1),
    p_note: 'Need 1 carton A5 ruled',
    p_source_enquiry_id: enquiryId,
    p_send: true,
  })
  assert.equal(e2, null, e2?.message)
  procReqId = req.request_id

  // 3. Strict RLS privacy checks BEFORE quoting
  const { data: deccanLinks } = await deccan.client.from('enquiry_procurement_links').select('*')
  const { data: deccanEnqs } = await deccan.client.from('availability_enquiries').select('*')
  const { data: deccanOrders } = await deccan.client.from('orders').select('*')
  assert.equal(deccanLinks?.length ?? 0, 0, 'Supplier must NOT see enquiry_procurement_links')
  assert.equal(deccanEnqs?.length ?? 0, 0, 'Supplier must NOT see buyer availability enquiries')
  assert.equal(deccanOrders?.length ?? 0, 0, 'Supplier must NOT see retail orders')

  const { data: buyerReqs } = await buyer.client.from('procurement_requests').select('*')
  const { data: buyerQuotes } = await buyer.client.from('supplier_quotes').select('*')
  const { data: buyerWo } = await buyer.client.from('wholesale_offers').select('*')
  assert.equal(buyerReqs?.length ?? 0, 0, 'Buyer must NOT see procurement_requests')
  assert.equal(buyerQuotes?.length ?? 0, 0, 'Buyer must NOT see supplier_quotes')
  assert.equal(buyerWo?.length ?? 0, 0, 'Buyer must NOT see wholesale_offers')

  // 4. Deccan submits wholesale quote: 1 carton of 12 @ ₹30 = ₹360
  const { data: q, error: e3 } = await deccan.client.rpc('submit_supplier_quote', {
    p_procurement_request_id: procReqId,
    p_cartons: 1,
    p_units_per_carton: 12,
    p_unit_price_paise: 3000,
    p_delivery_fee_paise: 0,
    p_arrival_window: 'Friday 3–5 pm',
    p_expires_at: new Date(Date.now() + 48 * 3600_000).toISOString(),
    p_note: '1 carton delivered Friday',
  })
  assert.equal(e3, null, e3?.message)
  quoteId = q.quote_id
  assert.equal(q.delivered_total_paise, 36000)

  // Stock STILL 18 before PO and after PO approval
  const { data: app, error: e4 } = await kiran.client.rpc('respond_supplier_quote', {
    p_quote_id: quoteId,
    p_approve: true,
    p_expected_version: 1,
    p_idempotency_key: 'p5-app-quote-1',
  })
  assert.equal(e4, null, e4?.message)
  assert.ok(app.po_id)
  assert.equal(psql(`select on_hand from public.stock_balances where shop_org_id='${KIRAN_ORG}' and sku=10`), '18')

  // 5. Physical receipt of 12 units -> stock becomes 30; idempotent retry stays 30!
  const { data: rcpt, error: e5 } = await kiran.client.rpc('receive_procurement_delivery', {
    p_procurement_request_id: procReqId,
    p_invoice_number: 'DP-INV-001',
    p_received_units: 12,
    p_note: 'Counted 12 notebooks intact',
    p_share_claim: false,
    p_idempotency_key: 'p5-recv-dp-001',
  })
  assert.equal(e5, null, e5?.message)
  assert.equal(rcpt.received_units, 12)
  assert.equal(psql(`select on_hand from public.stock_balances where shop_org_id='${KIRAN_ORG}' and sku=10`), '30')

  const { data: rcptRetry, error: e5r } = await kiran.client.rpc('receive_procurement_delivery', {
    p_procurement_request_id: procReqId,
    p_invoice_number: 'DP-INV-001',
    p_received_units: 12,
    p_note: 'Counted 12 notebooks intact',
    p_share_claim: false,
    p_idempotency_key: 'p5-recv-dp-001',
  })
  assert.equal(e5r, null, e5r?.message)
  assert.equal(rcptRetry.receipt_event_id, rcpt.receipt_event_id)
  assert.equal(psql(`select on_hand from public.stock_balances where shop_org_id='${KIRAN_ORG}' and sku=10`), '30')

  // 6. Retailer sends retail-only offer (₹45 × 30 = ₹1,350), buyer confirms -> order Created (still unreserved until accept)
  const curEnqVer = Number(psql(`select version from public.availability_enquiries where id='${enquiryId}'`))
  const { data: off, error: e6 } = await kiran.client.rpc('offer_enquiry_fulfilment', {
    p_enquiry_id: enquiryId,
    p_window_label: 'Saturday 10 am – 1 pm',
    p_expires_at: new Date(Date.now() + 48 * 3600_000).toISOString(),
    p_expected_version: curEnqVer,
  })
  assert.equal(e6, null, e6?.message)
  assert.equal(off.retail_total_paise, 135000)

  const { data: conf, error: e7 } = await buyer.client.rpc('respond_availability_enquiry', {
    p_enquiry_id: enquiryId,
    p_confirm: true,
    p_expected_version: curEnqVer + 1,
    p_idempotency_key: 'p5-confirm-enq-30',
  })
  assert.equal(e7, null, e7?.message)
  assert.ok(conf.order_id)
  assert.equal(psql(`select status from public.orders where id='${conf.order_id}'`), 'Requested')
  assert.equal(psql(`select reserved from public.stock_balances where shop_org_id='${KIRAN_ORG}' and sku=10`), '0')

  // Merchant accepts -> reserves 30, available becomes 0
  const { error: e8 } = await kiran.client.rpc('transition_order', {
    p_order_id: conf.order_id,
    p_action: 'accept',
    p_expected_version: 1,
    p_idempotency_key: 'p5-accept-enq-30',
    p_expected_total_paise: 135000,
    p_reason: 'Packed for Saturday pickup',
  })
  assert.equal(e8, null, e8?.message)
  assert.equal(psql(`select on_hand||':'||reserved from public.stock_balances where shop_org_id='${KIRAN_ORG}' and sku=10`), '30:30')
})

await check('5C · Partial procurement delivery (10/12) creates shared shortage claim of 2 units (₹60)', async () => {
  const { data: req2 } = await kiran.client.rpc('create_procurement_request', {
    p_retailer_org_id: KIRAN_ORG,
    p_supplier_org_id: DECCAN_ORG,
    p_sku: 10,
    p_requested_qty: 12,
    p_carton_size: 12,
    p_due_date: futureDate(2),
    p_note: 'Second restock carton',
    p_source_enquiry_id: null,
    p_send: true,
  })
  const { data: q2 } = await deccan.client.rpc('submit_supplier_quote', {
    p_procurement_request_id: req2.request_id,
    p_cartons: 1,
    p_units_per_carton: 12,
    p_unit_price_paise: 3000,
    p_delivery_fee_paise: 0,
    p_arrival_window: 'Monday 2–4 pm',
    p_expires_at: new Date(Date.now() + 48 * 3600_000).toISOString(),
    p_note: 'Carton 2',
  })
  await kiran.client.rpc('respond_supplier_quote', {
    p_quote_id: q2.quote_id,
    p_approve: true,
    p_expected_version: 1,
    p_idempotency_key: 'p5-app-quote-2',
  })
  const { data: pr, error: pErr } = await kiran.client.rpc('receive_procurement_delivery', {
    p_procurement_request_id: req2.request_id,
    p_invoice_number: 'DP-INV-002',
    p_received_units: 10,
    p_note: '2 damaged notebooks excluded',
    p_share_claim: true,
    p_idempotency_key: 'p5-recv-dp-002',
  })
  assert.equal(pErr, null, pErr?.message)
  assert.equal(pr.short_units, 2)
  assert.ok(pr.claim_id)
  assert.equal(psql(`select on_hand from public.stock_balances where shop_org_id='${KIRAN_ORG}' and sku=10`), '40')
  assert.equal(psql(`select outstanding_qty||':'||value_due_paise from public.supplier_claims where id='${pr.claim_id}'`), '2:6000')

  const { data: supClaims } = await deccan.client.from('supplier_claims').select('id').eq('id', pr.claim_id)
  assert.equal(supClaims?.length, 1, 'Shared claim must be visible to Deccan Paper Co.')
})

await check('5C · Expired supplier quote persists status=expired without rollback and allows refresh', async () => {
  const { data: req3 } = await kiran.client.rpc('create_procurement_request', {
    p_retailer_org_id: KIRAN_ORG,
    p_supplier_org_id: DECCAN_ORG,
    p_sku: 10,
    p_requested_qty: 12,
    p_carton_size: 12,
    p_due_date: futureDate(3),
    p_note: 'Expiry check',
    p_source_enquiry_id: null,
    p_send: true,
  })
  const { data: q3 } = await deccan.client.rpc('submit_supplier_quote', {
    p_procurement_request_id: req3.request_id,
    p_cartons: 1,
    p_units_per_carton: 12,
    p_unit_price_paise: 3000,
    p_delivery_fee_paise: 0,
    p_arrival_window: 'Tuesday',
    p_expires_at: new Date(Date.now() + 60_000).toISOString(),
    p_note: 'Soon expired',
  })
  psql(`update public.supplier_quotes set expires_at = now() - interval '5 minutes' where id='${q3.quote_id}'`)
  const { data: expRes, error: expErr } = await kiran.client.rpc('respond_supplier_quote', {
    p_quote_id: q3.quote_id,
    p_approve: true,
    p_expected_version: 1,
    p_idempotency_key: 'p5-exp-quote-check',
  })
  assert.equal(expErr, null, expErr?.message)
  assert.equal(expRes?.code, 'QUOTE_EXPIRED', `Expected QUOTE_EXPIRED payload, got ${JSON.stringify(expRes)}`)
  assert.equal(psql(`select status from public.supplier_quotes where id='${q3.quote_id}'`), 'expired', 'Expired status must persist!')
  assert.equal(psql(`select status from public.procurement_requests where id='${req3.request_id}'`), 'sent', 'Parent must return to sent for refreshed quote')

  // Refreshed quote succeeds cleanly after expiry
  const { data: q3b, error: q3bErr } = await deccan.client.rpc('submit_supplier_quote', {
    p_procurement_request_id: req3.request_id,
    p_cartons: 2,
    p_units_per_carton: 6,
    p_unit_price_paise: 3100,
    p_delivery_fee_paise: 5000,
    p_arrival_window: 'Wednesday 2–4 pm',
    p_expires_at: new Date(Date.now() + 48 * 3600_000).toISOString(),
    p_note: 'Refreshed 6-unit packs with ₹50 delivery fee',
  })
  assert.equal(q3bErr, null, q3bErr?.message)
  assert.equal(q3b.delivered_total_paise, 12 * 3100 + 5000)
})

await check('Review 1 · Hybrid business acts as BOTH supplier and retailer, switches cleanly, loses access after revocation', async () => {
  // Fresh verified user registers hybrid business (sell_retail + procure + sell_wholesale)
  const hybridEmail = `hybrid-${Date.now()}@samatva.local`
  const { data: signUp, error: suErr } = await kiran.client.auth.signUp({
    email: hybridEmail,
    password: SEED_PW,
  })
  assert.equal(suErr, null, suErr?.message)
  const hybridUserId = signUp.user.id
  psql(`update auth.users set email_confirmed_at = now() where id = '${hybridUserId}'`)
  const hybrid = await signIn(hybridEmail)

  const { data: hOrg, error: hErr } = await hybrid.client.rpc('create_business_workspace_v2', {
    p_name: 'Deccan Hybrid Mart',
    p_locality: 'Karve Nagar, Pune',
    p_capabilities: ['buy', 'sell_retail', 'procure', 'sell_wholesale'],
    p_delivery_window_label: '4–6 pm',
  })
  assert.equal(hErr, null, hErr?.message)
  assert.equal(hOrg.kind, 'shop')
  const hybridOrgId = hOrg.organization_id

  // Activate supplier link: Kiran (retailer) -> Hybrid (supplier)
  psql(`insert into public.shop_supplier_links (shop_org_id, supplier_org_id, status) values ('${KIRAN_ORG}', '${hybridOrgId}', 'active') on conflict do nothing`)
  // Activate supplier link: Hybrid (retailer) -> Deccan (supplier)
  psql(`insert into public.shop_supplier_links (shop_org_id, supplier_org_id, status) values ('${hybridOrgId}', '${DECCAN_ORG}', 'active') on conflict do nothing`)

  // Kiran sends restock request to Hybrid as SUPPLIER
  const { data: hReq, error: hrErr } = await kiran.client.rpc('create_procurement_request', {
    p_retailer_org_id: KIRAN_ORG,
    p_supplier_org_id: hybridOrgId,
    p_sku: 10,
    p_requested_qty: 12,
    p_carton_size: 6,
    p_due_date: futureDate(2),
    p_note: 'Test hybrid supplier inbox',
    p_source_enquiry_id: null,
    p_send: true,
  })
  assert.equal(hrErr, null, hrErr?.message)

  // Hybrid MUST see the incoming supplier request AND be able to submit a quote!
  const { data: hInbox } = await hybrid.client
    .from('procurement_requests')
    .select('id, status')
    .eq('id', hReq.request_id)
  assert.equal(hInbox?.length, 1, 'Hybrid org must see supplier procurement request in inbox!')

  const { data: hQuote, error: hqErr } = await hybrid.client.rpc('submit_supplier_quote', {
    p_procurement_request_id: hReq.request_id,
    p_cartons: 2,
    p_units_per_carton: 6,
    p_unit_price_paise: 2900,
    p_delivery_fee_paise: 4000,
    p_arrival_window: 'Friday 4–6 pm',
    p_expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
    p_note: 'Hybrid supplier quote',
  })
  assert.equal(hqErr, null, hqErr?.message)
  assert.equal(hQuote.delivered_total_paise, 12 * 2900 + 4000)

  // Hybrid ALSO procures as a RETAILER from Deccan Paper Co.
  const { data: hBuy, error: hbErr } = await hybrid.client.rpc('create_procurement_request', {
    p_retailer_org_id: hybridOrgId,
    p_supplier_org_id: DECCAN_ORG,
    p_sku: 10,
    p_requested_qty: 12,
    p_carton_size: 12,
    p_due_date: futureDate(3),
    p_note: 'Hybrid org procuring as retailer',
    p_source_enquiry_id: null,
    p_send: true,
  })
  assert.equal(hbErr, null, hbErr?.message)
  assert.ok(hBuy.request_id)

  // Unrelated buyer sees ZERO rows from hybrid procurement
  const { data: bSeen } = await buyer.client.from('procurement_requests').select('id').in('id', [hReq.request_id, hBuy.request_id])
  assert.equal(bSeen?.length ?? 0, 0)

  // Revoke membership -> Hybrid user immediately loses access to inbox AND cannot quote!
  psql(`update public.memberships set status = 'revoked' where organization_id = '${hybridOrgId}' and user_id = '${hybridUserId}'`)
  const { data: revokedInbox } = await hybrid.client.from('procurement_requests').select('id').eq('id', hReq.request_id)
  assert.equal(revokedInbox?.length ?? 0, 0, 'Revoked member must lose inbox access immediately')
  const { error: revokedQuote } = await hybrid.client.rpc('submit_supplier_quote', {
    p_procurement_request_id: hReq.request_id,
    p_cartons: 1,
    p_units_per_carton: 12,
    p_unit_price_paise: 2500,
    p_delivery_fee_paise: 0,
    p_arrival_window: 'Blocked',
    p_expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
    p_note: 'Must fail',
  })
  assert.ok(revokedQuote?.message.includes('FORBIDDEN'), `Expected FORBIDDEN after revocation, got ${revokedQuote?.message}`)
})

await check('Review 2 · Revised quote supersedes older quote; stale decline never cancels approved PO; single receipt safe', async () => {
  const { data: req } = await kiran.client.rpc('create_procurement_request', {
    p_retailer_org_id: KIRAN_ORG,
    p_supplier_org_id: DECCAN_ORG,
    p_sku: 10,
    p_requested_qty: 12,
    p_carton_size: 12,
    p_due_date: futureDate(4),
    p_note: 'Competing quote test',
    p_source_enquiry_id: null,
    p_send: true,
  })
  const { data: qA } = await deccan.client.rpc('submit_supplier_quote', {
    p_procurement_request_id: req.request_id,
    p_cartons: 1,
    p_units_per_carton: 12,
    p_unit_price_paise: 3000,
    p_delivery_fee_paise: 0,
    p_arrival_window: 'Thu',
    p_expires_at: new Date(Date.now() + 48 * 3600_000).toISOString(),
    p_note: 'Quote A ₹30',
  })
  const { data: qB } = await deccan.client.rpc('submit_supplier_quote', {
    p_procurement_request_id: req.request_id,
    p_cartons: 1,
    p_units_per_carton: 12,
    p_unit_price_paise: 2900,
    p_delivery_fee_paise: 0,
    p_arrival_window: 'Fri',
    p_expires_at: new Date(Date.now() + 48 * 3600_000).toISOString(),
    p_note: 'Quote B ₹29',
  })
  assert.equal(psql(`select status from public.supplier_quotes where id='${qA.quote_id}'`), 'superseded', 'Quote A must be superseded by Quote B')

  // Approve B (and race a duplicate approve!)
  const [r1, r2] = await Promise.all([
    kiran.client.rpc('respond_supplier_quote', {
      p_quote_id: qB.quote_id,
      p_approve: true,
      p_expected_version: 1,
      p_idempotency_key: 'rev2-approve-b',
    }),
    kiran.client.rpc('respond_supplier_quote', {
      p_quote_id: qB.quote_id,
      p_approve: true,
      p_expected_version: 1,
      p_idempotency_key: 'rev2-approve-b',
    }),
  ])
  assert.equal(r1.error, null, r1.error?.message)
  assert.equal(r2.error, null, r2.error?.message)
  assert.equal(r1.data.po_id, r2.data.po_id, 'Idempotent duplicate approval must return single PO')

  // Attempt to decline stale Quote A MUST fail and MUST NOT cancel parent PO!
  const { error: decAErr } = await kiran.client.rpc('respond_supplier_quote', {
    p_quote_id: qA.quote_id,
    p_approve: false,
    p_expected_version: 1,
    p_idempotency_key: 'rev2-decline-a',
  })
  assert.ok(decAErr, 'Declining superseded quote A must fail')
  assert.equal(psql(`select status from public.procurement_requests where id='${req.request_id}'`), 'po_created')

  // Approved PO receives cleanly ONCE (6-unit pack short test with private claim!)
  const invNum = `DP-REV2-${Date.now()}`
  const { data: rec, error: recErr } = await kiran.client.rpc('receive_procurement_delivery', {
    p_procurement_request_id: req.request_id,
    p_invoice_number: invNum,
    p_received_units: 10,
    p_note: 'Received 10 of 12, keep claim private',
    p_share_claim: false,
    p_idempotency_key: `rev2-recv-${invNum}`,
  })
  assert.equal(recErr, null, recErr?.message)
  assert.equal(rec.short_units, 2)
  assert.equal(psql(`select shared_with_supplier from public.supplier_claims where id='${rec.claim_id}'`), 'f')
})

await check('Review 3 · Unsupported pool fulfilment rejected at enquiry creation and never silently converted', async () => {
  const { error: poolErr } = await buyer.client.rpc('create_availability_enquiry', {
    p_shop_org_id: KIRAN_ORG,
    p_sku: 10,
    p_requested_qty: 1,
    p_requested_date: futureDate(2),
    p_pickup_location: 'Kothrud, Pune',
    p_fulfilment_mode: 'pool',
    p_buyer_note: 'Must reject pool',
    p_idempotency_key: `rev3-pool-${Date.now()}`,
  })
  assert.ok(poolErr?.message.includes('UNSUPPORTED_FULFILMENT'), `Expected UNSUPPORTED_FULFILMENT, got ${poolErr?.message}`)

  // Simulate legacy pool enquiry row -> respond_availability_enquiry MUST NOT silently convert to pickup!
  const legacyEnqId = psql(`
    insert into public.availability_enquiries (
      buyer_user_id, shop_org_id, sku, requested_qty, requested_date,
      pickup_location, fulfilment_mode, status,
      retail_offer_unit_paise, retail_offer_total_paise, retail_offer_window, retail_offer_expires_at
    ) values (
      '${buyer.user.id}', '${KIRAN_ORG}', 10, 1, '${futureDate(2)}',
      'Kothrud', 'pool', 'offered',
      4500, 4500, 'Sat 10 am', now() + interval '2 days'
    ) returning id
  `).split('\n')[0].trim()
  const { error: convErr } = await buyer.client.rpc('respond_availability_enquiry', {
    p_enquiry_id: legacyEnqId,
    p_confirm: true,
    p_expected_version: 1,
    p_idempotency_key: `rev3-legacy-conv-${Date.now()}`,
  })
  assert.ok(convErr?.message.includes('UNSUPPORTED_FULFILMENT'), `Expected conversion block, got ${convErr?.message}`)
  assert.equal(psql(`select linked_order_id is null from public.availability_enquiries where id='${legacyEnqId}'`), 't')
})

await check('5C · Document spiral binding service enquiry completes with zero physical inventory records', async () => {
  const bindingSvcId = psql(`select id from public.service_listings where provider_org_id='${BINDERY_ORG}' limit 1`)
  assert.ok(bindingSvcId, 'Seeded binding service listing must exist')
  const { data: sEnq, error: s1 } = await buyer.client.rpc('create_service_enquiry', {
    p_service_listing_id: bindingSvcId,
    p_requested_date: futureDate(2),
    p_service_area: 'Kothrud, Pune',
    p_scope_note: 'Spiral binding for 2 project reports',
  })
  assert.equal(s1, null, s1?.message)

  const { error: s2 } = await bindery.client.rpc('quote_service_enquiry', {
    p_enquiry_id: sEnq.enquiry_id,
    p_quoted_price_paise: 6000,
    p_proposed_slot_label: 'Saturday 11 am – 1 pm',
    p_expires_at: new Date(Date.now() + 48 * 3600_000).toISOString(),
    p_provider_note: 'Ready in 30 minutes',
    p_expected_version: 1,
  })
  assert.equal(s2, null, s2?.message)

  const { error: s3 } = await buyer.client.rpc('respond_service_enquiry', {
    p_enquiry_id: sEnq.enquiry_id,
    p_accept: true,
    p_expected_version: 2,
  })
  assert.equal(s3, null, s3?.message)
  assert.equal(psql(`select count(*) from public.stock_balances where shop_org_id='${BINDERY_ORG}'`), '0')
  assert.equal(psql(`select count(*) from public.inventory_movements where shop_org_id='${BINDERY_ORG}'`), '0')
})

await check('0013 · Manager-only drafts stay private until a single atomic publication', async () => {
  const details = {
    categorySlug: 'stationery',
    nameEn: 'Unreleased Indigo Register',
    unitLabel: '1 volume',
    cartonSize: 12,
    aliases: ['indigo'],
  }
  const params = { p_org_id: KIRAN_ORG, p_details: details, p_save_as_draft: true }
  const save = (client, changes = {}) => client.rpc('save_catalog_listing', { ...params, ...changes })
  const { data: draft, error } = await save(kiran.client)
  assert.equal(error, null, error?.message)
  assert.ok(draft.draft_id && !draft.sku)
  const ref = { p_draft_id: draft.draft_id, p_revision: draft.revision }
  const terms = { p_save_as_draft: false, p_retail_price_paise: 3500, p_initial_stock: 10 }
  for (const session of [buyer, deccan, kiran]) {
    const res = await session.client.from('catalog_listing_drafts').select('*').eq('id', draft.draft_id)
    assert.equal(res.error, null, res.error?.message)
    assert.equal(res.data.length, session === kiran ? 1 : 0)
    if (session !== kiran) assert.ok((await save(session.client, { ...ref, ...terms })).error)
  }
  const count = (table) =>
    psql('select count(*) from public.' + table + " where name_en='Unreleased Indigo Register'")
  assert.equal(count('catalog_variants'), '0')
  assert.equal(count('catalog_products'), '0')
  assert.ok((await save(kiran.client, { ...ref, p_save_as_draft: false })).error)
  const updated = await save(kiran.client, ref)
  assert.equal(updated.data?.revision, 2, updated.error?.message)
  assert.ok((await save(kiran.client, { ...ref, ...terms })).error)
  const publish = () => save(kiran.client, { ...terms, ...ref, p_revision: 2 })
  const both = await Promise.all([publish(), publish()])
  const published = both.filter((r) => !r.error)
  assert.equal(published.length, 1, JSON.stringify(both.map((r) => r.error)))
  const { sku, carton_sku } = published[0].data
  assert.equal(count('catalog_variants'), '2')
  assert.equal(count('catalog_products'), '1')
  const conversions = await buyer.client
    .from('unit_conversions')
    .select('multiplier')
    .eq('from_variant_sku', carton_sku)
    .eq('to_variant_sku', sku)
  assert.equal(Number(conversions.data?.[0]?.multiplier), 12, conversions.error?.message)
  assert.equal(
    psql("select count(*) from public.catalog_listing_drafts where id='" + draft.draft_id + "'"),
    '0',
  )
})

console.log(`\nALL ${results.length}/${results.length} Phase 5 DB/RLS/Transaction checks PASSED.`)
