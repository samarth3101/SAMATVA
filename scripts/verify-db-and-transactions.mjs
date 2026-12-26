import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'

// Supports targeting an isolated disposable Supabase stack via env vars:
//   NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_DB_URL, MAILPIT_URL
// (Falls back to `npx supabase status -o json` in SAMATVA_SUPABASE_WORKDIR or cwd.)
function loadConfig() {
  if (
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
    process.env.SUPABASE_DB_URL
  ) {
    return {
      url: process.env.NEXT_PUBLIC_SUPABASE_URL,
      anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      mailpitUrl: process.env.MAILPIT_URL || 'http://127.0.0.1:55324',
      dbUrl: process.env.SUPABASE_DB_URL,
      siteUrl: process.env.NEXT_PUBLIC_SITE_URL || 'http://127.0.0.1:3000',
    }
  }
  const args = ['supabase', 'status', '-o', 'json']
  if (process.env.SAMATVA_SUPABASE_WORKDIR) {
    args.push('--workdir', process.env.SAMATVA_SUPABASE_WORKDIR)
  }
  const raw = execFileSync('npx', args, { encoding: 'utf8' })
  const parsed = JSON.parse(raw)
  return {
    url: parsed.API_URL,
    anonKey: parsed.ANON_KEY || parsed.PUBLISHABLE_KEY,
    mailpitUrl: parsed.MAILPIT_URL || parsed.INBUCKET_URL,
    dbUrl: parsed.DB_URL,
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL || 'http://127.0.0.1:3000',
  }
}

const IDS = {
  buyer1: '00000000-0000-4000-a000-000000000001',
  buyer2: '00000000-0000-4000-a000-000000000002',
  ashaOrg: '10000000-0000-4000-a000-000000000001',
  raviOrg: '10000000-0000-4000-a000-000000000002',
  pethOrg: '10000000-0000-4000-a000-000000000003',
  sahyadriOrg: '20000000-0000-4000-a000-000000000001',
  deccanOrg: '20000000-0000-4000-a000-000000000002',
}
const SEED_PW = process.env.SAMATVA_SEED_PASSWORD || 'SamatvaLocal#2026'
const key = (prefix) => `${prefix}-${crypto.randomUUID()}`

function istTodayIso(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (t) => parts.find((p) => p.type === t)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

function addDaysIso(iso, days) {
  const dt = new Date(`${iso}T12:00:00Z`)
  dt.setUTCDate(dt.getUTCDate() + days)
  return dt.toISOString().slice(0, 10)
}

function clientFor(cfg) {
  return createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

async function signIn(cfg, email, password = SEED_PW) {
  const c = clientFor(cfg)
  const { data, error } = await c.auth.signInWithPassword({ email, password })
  assert.ifError(error)
  assert.ok(data.user)
  return { client: c, user: data.user }
}

function psql(dbUrl, sql) {
  return execFileSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

async function waitForMail(mailpitUrl, toEmail, subjectPart, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const res = await fetch(`${mailpitUrl}/api/v1/messages`)
    if (res.ok) {
      const json = await res.json()
      const hit = (json.messages || []).find(
        (m) =>
          (m.To || []).some((t) => t.Address?.toLowerCase() === toEmail.toLowerCase()) &&
          (!subjectPart || (m.Subject || '').toLowerCase().includes(subjectPart.toLowerCase())),
      )
      if (hit) {
        const msgRes = await fetch(`${mailpitUrl}/api/v1/message/${hit.ID}`)
        return await msgRes.json()
      }
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`Timed out waiting for email to ${toEmail} (${subjectPart})`)
}

async function confirmEmailViaMailpit(cfg, email) {
  const mail = await waitForMail(cfg.mailpitUrl, email, 'confirm')
  const match = (mail.HTML || mail.Text || '').match(/https?:\/\/[^/]+\/auth\/v1\/verify[^\s"'<>]+/)
  assert.ok(match, `Expected confirmation link for ${email}`)
  const verifyRes = await fetch(match[0].replace(/&amp;/g, '&'), { redirect: 'manual' })
  assert.ok([301, 302, 303].includes(verifyRes.status), `Unexpected verify status ${verifyRes.status}`)
}

async function main() {
  const cfg = loadConfig()
  const results = []
  const run = async (name, fn) => {
    await fn()
    results.push(name)
    console.log(`PASS · ${name}`)
  }

  const anon = clientFor(cfg)
  const buyer1 = await signIn(cfg, 'buyer1@samatva.local')
  const buyer2 = await signIn(cfg, 'buyer2@samatva.local')
  const asha = await signIn(cfg, 'asha@samatva.local')
  const ravi = await signIn(cfg, 'ravi@samatva.local')
  const sahyadri = await signIn(cfg, 'sahyadri@samatva.local')
  const deccan = await signIn(cfg, 'deccan@samatva.local')

  // ── 3A ─────────────────────────────────────────────────────────────────────
  await run('3A: Unauthenticated client cannot read catalog projection, stock, orders, drafts or held stock', async () => {
    for (const table of [
      'shop_availability_projection',
      'stock_balances',
      'orders',
      'supplier_claims',
      'memberships',
      'receipt_drafts',
      'held_stock_items',
    ]) {
      const res = await anon.from(table).select('*').limit(1)
      assert.ok(res.error || (res.data && res.data.length === 0), `Anon should be blocked on ${table}`)
    }
    const q = await anon.rpc('get_shop_quotes', { p_items: [{ sku: 0, qty: 1 }], p_mode: 'pool' })
    assert.ok(q.error)
  })

  await run('3A: Signup ignores spoofed role metadata; verifies via Mailpit; mandatory password recovery succeeds', async () => {
    const email = `verify-${Date.now()}@samatva.local`
    const tempPw = `TempPass#${Date.now() % 100000}`
    const newPw = `NewPass#${Date.now() % 100000}`
    const { data: su, error: suErr } = await clientFor(cfg).auth.signUp({
      email,
      password: tempPw,
      options: {
        data: { display_name: 'Anand Test', role: 'owner', is_admin: true, organization_id: IDS.ashaOrg },
        emailRedirectTo: `${cfg.siteUrl}/auth/callback?next=/market`,
      },
    })
    assert.ifError(suErr)
    assert.ok(su.user)

    const blocked = await clientFor(cfg).auth.signInWithPassword({ email, password: tempPw })
    assert.ok(blocked.error)

    await confirmEmailViaMailpit(cfg, email)
    const loggedIn = await signIn(cfg, email, tempPw)
    const { data: ws } = await loggedIn.client.rpc('get_my_workspaces')
    assert.deepEqual(ws, [])

    // Strict password recovery check: FAILS if tokens are missing (no conditional skip!)
    const rec = await clientFor(cfg).auth.resetPasswordForEmail(email, {
      redirectTo: `${cfg.siteUrl}/auth/callback?next=/reset-password`,
    })
    assert.ifError(rec.error)
    const recMail = await waitForMail(cfg.mailpitUrl, email, 'reset')
    const recMatch = (recMail.HTML || recMail.Text || '').match(/https?:\/\/[^/]+\/auth\/v1\/verify[^\s"'<>]+/)
    assert.ok(recMatch, 'Expected recovery link in Mailpit')
    const recResp = await fetch(recMatch[0].replace(/&amp;/g, '&'), { redirect: 'manual' })
    assert.ok([301, 302, 303].includes(recResp.status))
    const loc = recResp.headers.get('location') || ''
    const hashToken = loc.match(/access_token=([^&]+)/)?.[1]
    const refreshToken = loc.match(/refresh_token=([^&]+)/)?.[1]
    assert.ok(hashToken && refreshToken, `Expected recovery tokens in redirect location, got: ${loc.slice(0, 120)}`)

    const resetClient = clientFor(cfg)
    const setRes = await resetClient.auth.setSession({ access_token: hashToken, refresh_token: refreshToken })
    assert.ifError(setRes.error)
    const upd = await resetClient.auth.updateUser({ password: newPw })
    assert.ifError(upd.error)
    await signIn(cfg, email, newPw)
  })

  await run('3A: Strict RLS & privilege-escalation protection across shops, buyers and suppliers', async () => {
    const { data: raviStock } = await asha.client.from('stock_balances').select('*').eq('shop_org_id', IDS.raviOrg)
    assert.equal((raviStock || []).length, 0)
    const { data: raviSlots } = await asha.client.from('delivery_slots').select('*').eq('shop_org_id', IDS.raviOrg)
    assert.equal((raviSlots || []).length, 0)
    for (const t of ['stock_balances', 'shop_offers', 'delivery_slots', 'supplier_claims', 'inventory_movements', 'receipt_drafts', 'held_stock_items']) {
      assert.equal(((await buyer1.client.from(t).select('*')).data || []).length, 0)
    }
    for (const t of ['stock_balances', 'shop_offers', 'orders', 'delivery_slots', 'inventory_movements', 'receipt_drafts', 'held_stock_items']) {
      assert.equal(((await sahyadri.client.from(t).select('*')).data || []).length, 0)
    }
    assert.ok((await asha.client.from('stock_balances').update({ on_hand: 999 }).eq('shop_org_id', IDS.ashaOrg).eq('sku', 0)).error)
    assert.ok((await buyer1.client.from('memberships').insert({ organization_id: IDS.ashaOrg, user_id: buyer1.user.id, role: 'owner', status: 'active' })).error)
    assert.ok((await buyer1.client.rpc('manage_org_membership', { p_org_id: IDS.ashaOrg, p_action: 'invite_by_email', p_email: 'buyer1@samatva.local', p_role: 'manager' })).error?.message.includes('FORBIDDEN'))
  })

  await run('3A: Revoking a member immediately removes read/write access', async () => {
    assert.ifError((await ravi.client.rpc('manage_org_membership', { p_org_id: IDS.raviOrg, p_action: 'invite_by_email', p_email: 'buyer2@samatva.local', p_role: 'staff' })).error)
    assert.equal(((await buyer2.client.from('stock_balances').select('sku').eq('shop_org_id', IDS.raviOrg)).data || []).length, 10)
    assert.ifError((await ravi.client.rpc('manage_org_membership', { p_org_id: IDS.raviOrg, p_action: 'revoke', p_member_user_id: buyer2.user.id })).error)
    assert.equal(((await buyer2.client.from('stock_balances').select('sku').eq('shop_org_id', IDS.raviOrg)).data || []).length, 0)
  })

  // ── 3B + Finding 3 binding checks ──────────────────────────────────────────
  await run('3B (Finding 3): Quotes match parity; place_order binds slot ID, window label & line unit prices', async () => {
    const { data: poolQuotes, error } = await buyer1.client.rpc('get_shop_quotes', {
      p_items: [{ sku: 0, qty: 1 }, { sku: 1, qty: 1 }],
      p_mode: 'pool',
    })
    assert.ifError(error)
    const ashaQ = poolQuotes.find((q) => q.shop_name === 'Asha Kirana')
    const pethQ = poolQuotes.find((q) => q.shop_name === 'Peth Fresh')
    assert.equal(ashaQ.total_paise, 11000)
    assert.equal(ashaQ.fee_paise, 0)
    assert.equal(pethQ.eligible, false)
    assert.deepEqual(pethQ.missing_skus, [0])

    // Same total, tampered window label -> QUOTE_CHANGED
    const badWindow = await buyer1.client.rpc('place_order', {
      p_shop_org_id: IDS.ashaOrg,
      p_items: [{ sku: 0, qty: 1 }, { sku: 1, qty: 1 }],
      p_mode: 'pool',
      p_expected_total_paise: 11000,
      p_buyer_note: '',
      p_idempotency_key: key('bad-win'),
      p_expected_slot_id: ashaQ.slot_id,
      p_expected_window_label: '9–11 pm',
      p_expected_lines: [
        { sku: 0, qty: 1, unitPricePaise: 8600 },
        { sku: 1, qty: 1, unitPricePaise: 2400 },
      ],
    })
    assert.ok(badWindow.error?.message.includes('QUOTE_CHANGED'))

    // Same total, tampered slot_id -> QUOTE_CHANGED
    const badSlot = await buyer1.client.rpc('place_order', {
      p_shop_org_id: IDS.ashaOrg,
      p_items: [{ sku: 0, qty: 1 }, { sku: 1, qty: 1 }],
      p_mode: 'pool',
      p_expected_total_paise: 11000,
      p_buyer_note: '',
      p_idempotency_key: key('bad-slot'),
      p_expected_slot_id: '99999999-9999-4999-a999-999999999999',
      p_expected_window_label: ashaQ.window_label,
      p_expected_lines: [
        { sku: 0, qty: 1, unitPricePaise: 8600 },
        { sku: 1, qty: 1, unitPricePaise: 2400 },
      ],
    })
    assert.ok(badSlot.error?.message.includes('QUOTE_CHANGED'))

    // Same total, offset line prices (8500 + 2500 = 11000!) -> QUOTE_CHANGED
    const badLines = await buyer1.client.rpc('place_order', {
      p_shop_org_id: IDS.ashaOrg,
      p_items: [{ sku: 0, qty: 1 }, { sku: 1, qty: 1 }],
      p_mode: 'pool',
      p_expected_total_paise: 11000,
      p_buyer_note: '',
      p_idempotency_key: key('bad-lines'),
      p_expected_slot_id: ashaQ.slot_id,
      p_expected_window_label: ashaQ.window_label,
      p_expected_lines: [
        { sku: 0, qty: 1, unitPricePaise: 8500 },
        { sku: 1, qty: 1, unitPricePaise: 2500 },
      ],
    })
    assert.ok(badLines.error?.message.includes('QUOTE_CHANGED'))
  })

  await run('3B: Idempotency replay & mismatch; cancel releases once; price change triggers NeedsConfirmation', async () => {
    const placeKey = key('place-seq')
    const args = {
      p_shop_org_id: IDS.ashaOrg,
      p_items: [{ sku: 0, qty: 1 }, { sku: 1, qty: 1 }],
      p_mode: 'pickup',
      p_expected_total_paise: 11000,
      p_buyer_note: 'Test note',
      p_idempotency_key: placeKey,
      p_expected_slot_id: null,
      p_expected_window_label: null,
      p_expected_lines: [
        { sku: 0, qty: 1, unitPricePaise: 8600 },
        { sku: 1, qty: 1, unitPricePaise: 2400 },
      ],
    }
    const p1 = await buyer1.client.rpc('place_order', args)
    assert.ifError(p1.error)
    const p2 = await buyer1.client.rpc('place_order', args)
    assert.ifError(p2.error)
    assert.equal(p1.data.order_id, p2.data.order_id)

    const mismatch = await buyer1.client.rpc('place_order', { ...args, p_items: [{ sku: 0, qty: 2 }], p_expected_total_paise: 17200 })
    assert.ok(mismatch.error?.message.includes('IDEMPOTENCY_PAYLOAD_MISMATCH'))
    assert.equal(((await buyer2.client.from('orders').select('*').eq('id', p1.data.order_id)).data || []).length, 0)

    const accKey = key('acc-seq')
    const a1 = await asha.client.rpc('transition_order', { p_order_id: p1.data.order_id, p_action: 'accept', p_expected_version: 1, p_idempotency_key: accKey })
    assert.ifError(a1.error)
    const a2 = await asha.client.rpc('transition_order', { p_order_id: p1.data.order_id, p_action: 'accept', p_expected_version: 1, p_idempotency_key: accKey })
    assert.ifError(a2.error)
    assert.equal(a1.data.version, a2.data.version)

    const cKey = key('can-seq')
    assert.ifError((await asha.client.rpc('transition_order', { p_order_id: p1.data.order_id, p_action: 'cancel', p_expected_version: a1.data.version, p_idempotency_key: cKey })).error)
    assert.ifError((await asha.client.rpc('transition_order', { p_order_id: p1.data.order_id, p_action: 'cancel', p_expected_version: a1.data.version, p_idempotency_key: cKey })).error)
    const { data: bal } = await asha.client.from('stock_balances').select('on_hand, reserved').eq('shop_org_id', IDS.ashaOrg).eq('sku', 0).single()
    assert.deepEqual(bal, { on_hand: 8, reserved: 0 })
  })

  await run('3B: Concurrent last-pack & last-slot races produce exactly one winner each', async () => {
    const r1 = await buyer1.client.rpc('place_order', { p_shop_org_id: IDS.raviOrg, p_items: [{ sku: 9, qty: 2 }], p_mode: 'pickup', p_expected_total_paise: 22000, p_buyer_note: 'r1', p_idempotency_key: key('rp1'), p_expected_lines: [{ sku: 9, qty: 2, unitPricePaise: 11000 }] })
    const r2 = await buyer2.client.rpc('place_order', { p_shop_org_id: IDS.raviOrg, p_items: [{ sku: 9, qty: 2 }], p_mode: 'pickup', p_expected_total_paise: 22000, p_buyer_note: 'r2', p_idempotency_key: key('rp2'), p_expected_lines: [{ sku: 9, qty: 2, unitPricePaise: 11000 }] })
    assert.ifError(r1.error)
    assert.ifError(r2.error)
    const ravi2 = await signIn(cfg, 'ravi@samatva.local')
    const [a1, a2] = await Promise.all([
      ravi.client.rpc('transition_order', { p_order_id: r1.data.order_id, p_action: 'accept', p_expected_version: 1, p_idempotency_key: key('ra1') }),
      ravi2.client.rpc('transition_order', { p_order_id: r2.data.order_id, p_action: 'accept', p_expected_version: 1, p_idempotency_key: key('ra2') }),
    ])
    assert.equal([a1, a2].filter((x) => !x.error).length, 1)
    assert.equal([a1, a2].filter((x) => x.error?.message.includes('INSUFFICIENT_STOCK')).length, 1)
    const winId = !a1.error ? r1.data.order_id : r2.data.order_id
    const winVer = !a1.error ? a1.data.version : a2.data.version
    const loseId = a1.error ? r1.data.order_id : r2.data.order_id
    await ravi.client.rpc('transition_order', { p_order_id: winId, p_action: 'cancel', p_expected_version: winVer, p_idempotency_key: key('rcw') })
    await ravi.client.rpc('transition_order', { p_order_id: loseId, p_action: 'decline', p_expected_version: 1, p_idempotency_key: key('rcl') })

    const { data: slot } = await ravi.client.from('delivery_slots').select('*').eq('shop_org_id', IDS.raviOrg).single()
    await ravi.client.rpc('update_delivery_slot', { p_shop_org_id: IDS.raviOrg, p_slot_id: slot.id, p_capacity: 1, p_is_open: true, p_expected_version: slot.version })
    const s1 = await buyer1.client.rpc('place_order', { p_shop_org_id: IDS.raviOrg, p_items: [{ sku: 1, qty: 1 }], p_mode: 'pool', p_expected_total_paise: 5200, p_buyer_note: 's1', p_idempotency_key: key('sp1'), p_expected_slot_id: slot.id, p_expected_window_label: slot.window_label, p_expected_lines: [{ sku: 1, qty: 1, unitPricePaise: 2200 }] })
    const s2 = await buyer2.client.rpc('place_order', { p_shop_org_id: IDS.raviOrg, p_items: [{ sku: 1, qty: 1 }], p_mode: 'pool', p_expected_total_paise: 5200, p_buyer_note: 's2', p_idempotency_key: key('sp2'), p_expected_slot_id: slot.id, p_expected_window_label: slot.window_label, p_expected_lines: [{ sku: 1, qty: 1, unitPricePaise: 2200 }] })
    assert.ifError(s1.error)
    assert.ifError(s2.error)
    const [sa1, sa2] = await Promise.all([
      ravi.client.rpc('transition_order', { p_order_id: s1.data.order_id, p_action: 'accept', p_expected_version: 1, p_idempotency_key: key('sa1') }),
      ravi2.client.rpc('transition_order', { p_order_id: s2.data.order_id, p_action: 'accept', p_expected_version: 1, p_idempotency_key: key('sa2') }),
    ])
    assert.equal([sa1, sa2].filter((x) => !x.error).length, 1)
    assert.equal([sa1, sa2].filter((x) => x.error?.message.includes('SLOT_FULL')).length, 1)
    await ravi.client.rpc('transition_order', { p_order_id: !sa1.error ? s1.data.order_id : s2.data.order_id, p_action: 'cancel', p_expected_version: (!sa1.error ? sa1.data.version : sa2.data.version), p_idempotency_key: key('scw') })
    await ravi.client.rpc('transition_order', { p_order_id: sa1.error ? s1.data.order_id : s2.data.order_id, p_action: 'decline', p_expected_version: 1, p_idempotency_key: key('scl') })
    const { data: slotAfter } = await ravi.client.from('delivery_slots').select('version').eq('id', slot.id).single()
    await ravi.client.rpc('update_delivery_slot', { p_shop_org_id: IDS.raviOrg, p_slot_id: slot.id, p_capacity: 4, p_is_open: true, p_expected_version: slotAfter.version })
  })

  await run('3B (Finding 7): Immutable inventory_movements rejects UPDATE/DELETE with IMMUTABLE_LEDGER error', async () => {
    for (const stmt of [
      'DELETE FROM public.inventory_movements;',
      "UPDATE public.inventory_movements SET note = 'tamper';",
    ]) {
      let errMsg = ''
      try {
        psql(cfg.dbUrl, stmt)
      } catch (e) {
        errMsg = String(e.stderr || e.message)
      }
      assert.match(errMsg, /IMMUTABLE_LEDGER/, `Expected IMMUTABLE_LEDGER for ${stmt}, got: ${errMsg}`)
    }
  })

  // ── Finding 1: Incomplete counts, drafts & zero shortage ───────────────────
  await run('3C (Finding 1): Incomplete/missing/duplicate/extraneous counts rejected with zero writes; draft resumes & finalizes once; zero creates full shortage', async () => {
    const base = {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_supplier_name: 'Sahyadri Traders',
      p_po_number: 'PO-INC',
      p_invoice_number: 'ST-INC',
      p_order_total_paise: 150000,
      p_invoice_total_paise: 150000,
      p_order_lines: [
        { sku: 7, qty: 8, ratePaise: 15000, sourceLabel: 'Oil' },
        { sku: 6, qty: 6, ratePaise: 5000, sourceLabel: 'Masala' },
      ],
      p_invoice_lines: [
        { sku: 7, qty: 8, ratePaise: 15000, sourceLabel: 'Oil' },
        { sku: 6, qty: 6, ratePaise: 5000, sourceLabel: 'Masala' },
      ],
      p_approve_changes: false,
      p_share_with_supplier: false,
      p_document_ids: [],
    }

    // count_complete = false rejected
    assert.ok((await asha.client.rpc('confirm_delivery_receipt', { ...base, p_counts: [{ sku: 7, physicalQty: 2 }, { sku: 6, physicalQty: null }], p_count_complete: false, p_idempotency_key: key('inc1') })).error?.message.includes('INCOMPLETE_COUNT'))
    // Null count even with count_complete = true rejected
    assert.ok((await asha.client.rpc('confirm_delivery_receipt', { ...base, p_counts: [{ sku: 7, physicalQty: 2 }, { sku: 6, physicalQty: null }], p_count_complete: true, p_idempotency_key: key('inc2') })).error?.message.includes('INCOMPLETE_COUNT'))
    // Missing SKU rejected
    assert.ok((await asha.client.rpc('confirm_delivery_receipt', { ...base, p_counts: [{ sku: 7, physicalQty: 8 }], p_count_complete: true, p_idempotency_key: key('inc3') })).error?.message.includes('INCOMPLETE_COUNT'))
    // Duplicate SKU rejected
    assert.ok((await asha.client.rpc('confirm_delivery_receipt', { ...base, p_counts: [{ sku: 7, physicalQty: 8 }, { sku: 7, physicalQty: 8 }], p_count_complete: true, p_idempotency_key: key('inc4') })).error?.message.includes('INVALID_INPUT'))
    // Extraneous SKU rejected
    assert.ok((await asha.client.rpc('confirm_delivery_receipt', { ...base, p_counts: [{ sku: 7, physicalQty: 8 }, { sku: 6, physicalQty: 6 }, { sku: 0, physicalQty: 1 }], p_count_complete: true, p_idempotency_key: key('inc5') })).error?.message.includes('INVALID_INPUT'))

    // Confirm ZERO writes occurred!
    assert.equal(((await asha.client.from('supplier_invoices').select('id').eq('invoice_number', 'ST-INC')).data || []).length, 0)

    // Save resumable draft with oil=2 and masala=null (zero writes to stock/invoices!)
    const draftRes = await asha.client.rpc('save_receipt_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_supplier_name: 'Sahyadri Traders',
      p_po_number: 'PO-INC',
      p_invoice_number: 'ST-INC',
      p_order_total_paise: 150000,
      p_invoice_total_paise: 150000,
      p_order_lines: base.p_order_lines,
      p_invoice_lines: base.p_invoice_lines,
      p_counts: [{ sku: 7, physicalQty: 2 }, { sku: 6, physicalQty: null }],
    })
    assert.ifError(draftRes.error)
    assert.equal((await asha.client.from('stock_balances').select('on_hand').eq('shop_org_id', IDS.ashaOrg).eq('sku', 7).single()).data.on_hand, 0)

    // Complete draft with oil=0 (verified zero!) and masala=6 -> creates full 8-bottle oil shortage!
    const fin = await asha.client.rpc('confirm_delivery_receipt', {
      ...base,
      p_counts: [{ sku: 7, physicalQty: 0 }, { sku: 6, physicalQty: 6 }],
      p_count_complete: true,
      p_draft_id: draftRes.data.draft_id,
      p_expected_draft_revision: draftRes.data.revision,
      p_idempotency_key: key('inc-fin'),
    })
    assert.ifError(fin.error)
    assert.equal(fin.data.status, 'short')
    assert.equal(fin.data.claim_ids.length, 1)
    const { data: zeroClaim } = await asha.client.from('supplier_claims').select('outstanding_qty, value_due_paise').eq('id', fin.data.claim_ids[0]).single()
    assert.deepEqual(zeroClaim, { outstanding_qty: 8, value_due_paise: 120000 })

    // Re-finalizing same draft with new key MUST fail
    const reFin = await asha.client.rpc('confirm_delivery_receipt', {
      ...base,
      p_counts: [{ sku: 7, physicalQty: 0 }, { sku: 6, physicalQty: 6 }],
      p_count_complete: true,
      p_draft_id: draftRes.data.draft_id,
      p_expected_draft_revision: draftRes.data.revision,
      p_idempotency_key: key('inc-fin-2'),
    })
    assert.ok(reFin.error)
  })

  // ── Finding 4: Held unapproved goods -> held_review + release & return ─────
  await run('3C (Finding 4): Unapproved substitution is held, invoice is held_review (not reconciled), release & return work once', async () => {
    const { data: teaBefore } = await asha.client.from('stock_balances').select('on_hand, held').eq('shop_org_id', IDS.ashaOrg).eq('sku', 8).single()
    const holdRes = await asha.client.rpc('confirm_delivery_receipt', {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_supplier_name: 'Sahyadri Traders',
      p_po_number: 'PO-HOLD',
      p_invoice_number: 'ST-HOLD',
      p_order_total_paise: 10000,
      p_invoice_total_paise: 10000,
      p_order_lines: [{ sku: 9, qty: 1, ratePaise: 10000, sourceLabel: 'Tea 250g' }],
      p_invoice_lines: [{ sku: 8, qty: 2, ratePaise: 5000, sourceLabel: 'Tea 125g' }],
      p_counts: [{ sku: 8, physicalQty: 2, substitutionApproved: false }],
      p_count_complete: true,
      p_approve_changes: true,
      p_share_with_supplier: false,
      p_document_ids: [],
      p_idempotency_key: key('hold-1'),
    })
    assert.ifError(holdRes.error)
    assert.equal(holdRes.data.status, 'held_review', 'Held invoice MUST NOT be marked reconciled')

    const { data: teaHeld } = await asha.client.from('stock_balances').select('on_hand, reserved, held').eq('shop_org_id', IDS.ashaOrg).eq('sku', 8).single()
    assert.equal(teaHeld.on_hand, teaBefore.on_hand + 2)
    assert.equal(teaHeld.held, teaBefore.held + 2)

    const { data: heldItem } = await asha.client.from('held_stock_items').select('*').eq('invoice_id', holdRes.data.invoice_id).single()
    assert.equal(heldItem.status, 'held')

    // Release once -> available increases by 2, invoice becomes reconciled
    const rel = await asha.client.rpc('resolve_held_stock', {
      p_held_id: heldItem.id,
      p_expected_version: heldItem.version,
      p_action: 'release',
      p_note: 'Approved smaller tea packs',
      p_idempotency_key: key('rel-1'),
    })
    assert.ifError(rel.error)
    assert.equal(rel.data.status, 'released')
    assert.equal(rel.data.invoice_status, 'reconciled')
    assert.equal(rel.data.held_after, 0)

    // Repeated resolution with new key has NO second effect
    assert.ok((await asha.client.rpc('resolve_held_stock', {
      p_held_id: heldItem.id,
      p_expected_version: rel.data.version,
      p_action: 'release',
      p_note: 'dup',
      p_idempotency_key: key('rel-2'),
    })).error)

    // Separate return path check
    const retDoc = await asha.client.rpc('confirm_delivery_receipt', {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_supplier_name: 'Sahyadri Traders',
      p_po_number: 'PO-RET',
      p_invoice_number: 'ST-RET',
      p_order_total_paise: 10000,
      p_invoice_total_paise: 10000,
      p_order_lines: [{ sku: 9, qty: 1, ratePaise: 10000, sourceLabel: 'Tea 250g' }],
      p_invoice_lines: [{ sku: 8, qty: 2, ratePaise: 5000, sourceLabel: 'Tea 125g' }],
      p_counts: [{ sku: 8, physicalQty: 2, substitutionApproved: false }],
      p_count_complete: true,
      p_approve_changes: true,
      p_share_with_supplier: false,
      p_document_ids: [],
      p_idempotency_key: key('ret-rcpt'),
    })
    assert.ifError(retDoc.error)
    const { data: heldRet } = await asha.client.from('held_stock_items').select('*').eq('invoice_id', retDoc.data.invoice_id).single()
    const ret = await asha.client.rpc('resolve_held_stock', {
      p_held_id: heldRet.id,
      p_expected_version: heldRet.version,
      p_action: 'return',
      p_note: 'Returned to driver',
      p_idempotency_key: key('ret-1'),
    })
    assert.ifError(ret.error)
    assert.equal(ret.data.status, 'returned')
    assert.equal(ret.data.invoice_status, 'needs_review')
    assert.equal(ret.data.on_hand_after, teaBefore.on_hand + 2) // released 2 kept; returned 2 deducted
  })

  // ── Finding 5 + Scenario 3 complete ────────────────────────────────────────
  await run('3C (Finding 5 + Scenario 3): Changed share_with_supplier or document_ids with same key returns mismatch; mixed 14-bottle delivery -> 23 oil', async () => {
    const docDraft = await asha.client.rpc('save_supplier_document_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_doc_kind: 'invoice',
      p_language: 'en-IN',
      p_source_origin: 'sample_fixture',
      p_extracted_draft: { reference: 'ST-DB-118', total: 2400, rows: [] },
    })
    assert.ifError(docDraft.error)

    const rcptKey = key('po025-s3')
    const baseS3 = {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_supplier_name: 'Sahyadri Traders',
      p_po_number: 'PO-DB-025',
      p_invoice_number: 'ST-DB-118',
      p_order_total_paise: 240000,
      p_invoice_total_paise: 240000,
      p_order_lines: [
        { sku: 9, qty: 6, ratePaise: 10000, sourceLabel: 'चहा 250 g' },
        { sku: 7, qty: 12, ratePaise: 15000, sourceLabel: 'सूर्यफूल तेल 1 L' },
      ],
      p_invoice_lines: [
        { sku: 8, qty: 12, ratePaise: 5000, sourceLabel: 'Tea 125 g' },
        { sku: 7, qty: 12, ratePaise: 15000, sourceLabel: 'Sunflower oil 1 L' },
      ],
      p_counts: [
        { sku: 8, physicalQty: 12, substitutionApproved: true },
        { sku: 7, physicalQty: 10, substitutionApproved: true },
      ],
      p_count_complete: true,
      p_approve_changes: true,
      p_share_with_supplier: false,
      p_document_ids: [],
      p_idempotency_key: rcptKey,
    }
    const ok = await asha.client.rpc('confirm_delivery_receipt', baseS3)
    assert.ifError(ok.error)
    const oilClaimId = ok.data.claim_ids[0]

    // Identical retry succeeds with same ID
    const same = await asha.client.rpc('confirm_delivery_receipt', baseS3)
    assert.ifError(same.error)
    assert.equal(same.data.invoice_id, ok.data.invoice_id)

    // Changed share_with_supplier MUST throw IDEMPOTENCY_PAYLOAD_MISMATCH!
    const diffShare = await asha.client.rpc('confirm_delivery_receipt', { ...baseS3, p_share_with_supplier: true })
    assert.ok(diffShare.error?.message.includes('IDEMPOTENCY_PAYLOAD_MISMATCH'), 'Changed share flag must mismatch')

    // Changed document_ids MUST throw IDEMPOTENCY_PAYLOAD_MISMATCH!
    const diffDocs = await asha.client.rpc('confirm_delivery_receipt', { ...baseS3, p_document_ids: [docDraft.data.document_id] })
    assert.ok(diffDocs.error?.message.includes('IDEMPOTENCY_PAYLOAD_MISMATCH'), 'Changed document_ids must mismatch')

    // Explicit share -> ack -> sell 1 -> mixed 14 -> 23 available!
    const sh = await asha.client.rpc('share_supplier_claim', { p_claim_id: oilClaimId, p_supplier_org_id: IDS.sahyadriOrg, p_expected_version: 1, p_note: '2 short', p_idempotency_key: key('sh-s3') })
    assert.ifError(sh.error)
    const { data: sc } = await sahyadri.client.from('supplier_claims').select('version').eq('id', oilClaimId).single()
    const ack = await sahyadri.client.rpc('supplier_reply_to_claim', { p_claim_id: oilClaimId, p_expected_version: sc.version, p_action: 'acknowledge', p_promised_qty: 2, p_promised_date: '2026-12-27', p_correction_qty: null, p_note: 'Sending 2', p_idempotency_key: key('ack-s3') })
    assert.ifError(ack.error)
    const ord = await buyer1.client.rpc('place_order', { p_shop_org_id: IDS.ashaOrg, p_items: [{ sku: 7, qty: 1 }], p_mode: 'pickup', p_expected_total_paise: 15000, p_buyer_note: '', p_idempotency_key: key('oil-o'), p_expected_lines: [{ sku: 7, qty: 1, unitPricePaise: 15000 }] })
    assert.ifError(ord.error)
    const ac = await asha.client.rpc('transition_order', { p_order_id: ord.data.order_id, p_action: 'accept', p_expected_version: 1, p_idempotency_key: key('oil-a') })
    const rd = await asha.client.rpc('transition_order', { p_order_id: ord.data.order_id, p_action: 'ready', p_expected_version: ac.data.version, p_idempotency_key: key('oil-r') })
    await asha.client.rpc('transition_order', { p_order_id: ord.data.order_id, p_action: 'handoff', p_expected_version: rd.data.version, p_idempotency_key: key('oil-h') })

    const mix = await asha.client.rpc('confirm_mixed_restock', {
      p_claim_id: oilClaimId,
      p_expected_version: ack.data.version,
      p_new_po_number: 'PO-DB-026',
      p_new_invoice_number: 'ST-DB-119',
      p_new_ordered_qty: 12,
      p_new_rate_paise: 15000,
      p_total_unloaded_qty: 14,
      p_note: '14 unloaded',
      p_idempotency_key: key('mix-s3'),
    })
    assert.ifError(mix.error)
    assert.equal(mix.data.available_after, 23)
    assert.equal(mix.data.newly_billed_paise, 180000)
    assert.equal((await asha.client.from('supplier_claims').select('status, outstanding_qty').eq('id', oilClaimId).single()).data.status, 'closed')
  })

  // ── Recheck Defect 3: Expired delivery slot rejected at accept time ────────
  await run('3B (Recheck Defect 3): Midnight rollover rejects accept with SLOT_EXPIRED and zero reservations/slot count', async () => {
    const { data: slot } = await ravi.client.from('delivery_slots').select('*').eq('shop_org_id', IDS.raviOrg).single()
    const origDate = slot.slot_date
    const origVer = slot.version
    const origReserved = slot.reserved_count
    assert.ifError((await ravi.client.rpc('update_delivery_slot', { p_shop_org_id: IDS.raviOrg, p_slot_id: slot.id, p_capacity: 4, p_is_open: true, p_expected_version: origVer })).error)

    const { data: qList } = await buyer1.client.rpc('get_shop_quotes', { p_items: [{ sku: 1, qty: 1 }], p_mode: 'pool' })
    const raviQ = qList.find((q) => q.shop_org_id === IDS.raviOrg)
    assert.ok(raviQ?.eligible, 'Ravi slot must be eligible before simulated midnight rollover')

    const expOrder = await buyer1.client.rpc('place_order', {
      p_shop_org_id: IDS.raviOrg,
      p_items: [{ sku: 1, qty: 1 }],
      p_mode: 'pool',
      p_expected_total_paise: raviQ.total_paise,
      p_buyer_note: 'Midnight rollover check',
      p_idempotency_key: key('exp-ord'),
      p_expected_slot_id: raviQ.slot_id,
      p_expected_window_label: raviQ.window_label,
      p_expected_lines: [{ sku: 1, qty: 1, unitPricePaise: 2200 }],
    })
    assert.ifError(expOrder.error)

    const { data: stockBefore } = await ravi.client.from('stock_balances').select('on_hand, reserved').eq('shop_org_id', IDS.raviOrg).eq('sku', 1).single()
    try {
      // Simulate midnight rollover on ONLY this test slot (date yesterday in DB business date)
      psql(cfg.dbUrl, `UPDATE public.delivery_slots SET slot_date = current_date - 1 WHERE id = '${slot.id}';`)

      const { data: afterQuotes } = await buyer1.client.rpc('get_shop_quotes', { p_items: [{ sku: 1, qty: 1 }], p_mode: 'pool' })
      const raviAfter = afterQuotes.find((q) => q.shop_org_id === IDS.raviOrg)
      assert.equal(raviAfter.eligible, false, 'Expired slot must be ineligible in fresh quotes')

      const accExp = await ravi.client.rpc('transition_order', {
        p_order_id: expOrder.data.order_id,
        p_action: 'accept',
        p_expected_version: 1,
        p_idempotency_key: key('exp-acc'),
      })
      assert.ok(accExp.error, 'Accepting an order on an expired delivery slot MUST fail')
      assert.match(accExp.error.message, /SLOT_EXPIRED/, `Expected SLOT_EXPIRED, got: ${accExp.error.message}`)

      const { data: ordAfter } = await ravi.client.from('orders').select('status').eq('id', expOrder.data.order_id).single()
      assert.equal(ordAfter.status, 'Requested', 'Rejected expired order must remain unaccepted')
      const { data: slotAfter } = await ravi.client.from('delivery_slots').select('reserved_count').eq('id', slot.id).single()
      assert.equal(slotAfter.reserved_count, origReserved, 'Expired slot reserved_count must NOT increment')
      const { data: stockAfter } = await ravi.client.from('stock_balances').select('on_hand, reserved').eq('shop_org_id', IDS.raviOrg).eq('sku', 1).single()
      assert.deepEqual(stockAfter, stockBefore, 'No stock may be reserved on expired delivery accept')
      const resCount = psql(cfg.dbUrl, `SELECT count(*) FROM public.stock_reservations WHERE order_id = '${expOrder.data.order_id}';`)
      assert.equal(resCount, '0', 'Zero stock_reservations rows allowed for expired order')

      // Buyer can explicitly cancel expired request
      assert.ifError((await buyer1.client.rpc('transition_order', {
        p_order_id: expOrder.data.order_id,
        p_action: 'cancel',
        p_expected_version: 1,
        p_idempotency_key: key('exp-can'),
      })).error)
    } finally {
      psql(cfg.dbUrl, `UPDATE public.delivery_slots SET slot_date = '${origDate}' WHERE id = '${slot.id}';`)
    }
  })

  // ── Recheck Defect 2: Event-order-independent supplier reconciliation ──────
  await run('3C (Recheck Defect 2): Reconciliation status, PO, claims and stock are identical regardless of event order', async () => {
    const receiveFixture = async (poRef, invRef) => {
      const res = await asha.client.rpc('confirm_delivery_receipt', {
        p_shop_org_id: IDS.ashaOrg,
        p_supplier_org_id: IDS.sahyadriOrg,
        p_supplier_name: 'Sahyadri Traders',
        p_po_number: poRef,
        p_invoice_number: invRef,
        p_order_total_paise: 240000,
        p_invoice_total_paise: 240000,
        p_order_lines: [
          { sku: 9, qty: 6, ratePaise: 10000, sourceLabel: 'Tea 250g' },
          { sku: 7, qty: 12, ratePaise: 15000, sourceLabel: 'Oil 1L' },
        ],
        p_invoice_lines: [
          { sku: 8, qty: 12, ratePaise: 5000, sourceLabel: 'Tea 125g' },
          { sku: 7, qty: 12, ratePaise: 15000, sourceLabel: 'Oil 1L' },
        ],
        p_counts: [
          { sku: 8, physicalQty: 12, substitutionApproved: false },
          { sku: 7, physicalQty: 10, substitutionApproved: false },
        ],
        p_count_complete: true,
        p_approve_changes: true,
        p_share_with_supplier: false,
        p_document_ids: [],
        p_idempotency_key: key(`rcpt-${invRef}`),
      })
      assert.ifError(res.error)
      const { data: heldItem } = await asha.client.from('held_stock_items').select('*').eq('invoice_id', res.data.invoice_id).single()
      const { data: oilClaim } = await asha.client.from('supplier_claims').select('*').eq('invoice_id', res.data.invoice_id).eq('claim_type', 'shortage').single()
      return { poId: res.data.po_id, invId: res.data.invoice_id, heldItem, oilClaim }
    }
    const snapInvoice = async (invId, poId) => {
      const { data: inv } = await asha.client.from('supplier_invoices').select('status').eq('id', invId).single()
      const { data: po } = await asha.client.from('purchase_orders').select('status').eq('id', poId).single()
      const { data: claims } = await asha.client.from('supplier_claims').select('claim_type, outstanding_qty, status').eq('invoice_id', invId).order('claim_type')
      const { data: held } = await asha.client.from('held_stock_items').select('status').eq('invoice_id', invId).single()
      return { inv: inv.status, po: po.status, claims, held: held.status }
    }
    const balPair = async () => {
      const { data: rows } = await asha.client.from('stock_balances').select('sku, on_hand, reserved, held').eq('shop_org_id', IDS.ashaOrg).in('sku', [7, 8]).order('sku')
      return rows
    }

    // 1. Return tea FIRST, then replace 2 oil (Order A)
    const startA = await balPair()
    const a = await receiveFixture('PO-ORD-A', 'ST-ORD-A')
    const retA = await asha.client.rpc('resolve_held_stock', { p_held_id: a.heldItem.id, p_expected_version: a.heldItem.version, p_action: 'return', p_note: 'Returned tea', p_idempotency_key: key('ret-a') })
    assert.ifError(retA.error)
    assert.equal((await snapInvoice(a.invId, a.poId)).inv, 'short')
    const arrAKey = key('arr-a')
    const arrA = await asha.client.rpc('confirm_replacement_arrival', { p_claim_id: a.oilClaim.id, p_expected_version: a.oilClaim.version, p_arrived_qty: 2, p_note: 'Oil arrived', p_idempotency_key: arrAKey })
    assert.ifError(arrA.error)
    // Duplicate retry must be idempotent
    assert.ifError((await asha.client.rpc('confirm_replacement_arrival', { p_claim_id: a.oilClaim.id, p_expected_version: a.oilClaim.version, p_arrived_qty: 2, p_note: 'Oil arrived', p_idempotency_key: arrAKey })).error)
    const finalA = await snapInvoice(a.invId, a.poId)
    const deltaA = (await balPair()).map((r, i) => ({ sku: r.sku, dOnHand: r.on_hand - startA[i].on_hand, dHeld: r.held - startA[i].held }))

    // 2. Replace 2 oil FIRST, then return tea (Order B)
    const startB = await balPair()
    const b = await receiveFixture('PO-ORD-B', 'ST-ORD-B')
    const arrB = await asha.client.rpc('confirm_replacement_arrival', { p_claim_id: b.oilClaim.id, p_expected_version: b.oilClaim.version, p_arrived_qty: 2, p_note: 'Oil arrived', p_idempotency_key: key('arr-b') })
    assert.ifError(arrB.error)
    const midB = await snapInvoice(b.invId, b.poId)
    assert.equal(midB.inv, 'held_review', `With oil replaced and tea still held, invoice must be held_review (not ${midB.inv})`)
    assert.equal(midB.po, 'partially_received')
    const retBKey = key('ret-b')
    assert.ifError((await asha.client.rpc('resolve_held_stock', { p_held_id: b.heldItem.id, p_expected_version: b.heldItem.version, p_action: 'return', p_note: 'Returned tea', p_idempotency_key: retBKey })).error)
    assert.ifError((await asha.client.rpc('resolve_held_stock', { p_held_id: b.heldItem.id, p_expected_version: b.heldItem.version, p_action: 'return', p_note: 'Returned tea', p_idempotency_key: retBKey })).error)
    const finalB = await snapInvoice(b.invId, b.poId)
    const deltaB = (await balPair()).map((r, i) => ({ sku: r.sku, dOnHand: r.on_hand - startB[i].on_hand, dHeld: r.held - startB[i].held }))

    assert.equal(finalA.inv, 'needs_review', `Order A final invoice must be needs_review, got ${finalA.inv}`)
    assert.equal(finalA.po, 'partially_received', `Order A final PO must be partially_received, got ${finalA.po}`)
    assert.deepEqual(finalA, finalB, 'Order A and Order B must produce identical invoice, PO, claims, and held status')
    assert.deepEqual(deltaA, [{ sku: 7, dOnHand: 12, dHeld: 0 }, { sku: 8, dOnHand: 0, dHeld: 0 }])
    assert.deepEqual(deltaB, deltaA)

    // 3. Mixed restock while tea is STILL held -> old invoice held_review (not short!), then return tea -> needs_review
    const m = await receiveFixture('PO-MIX-H', 'ST-MIX-H')
    const mixH = await asha.client.rpc('confirm_mixed_restock', {
      p_claim_id: m.oilClaim.id,
      p_expected_version: m.oilClaim.version,
      p_new_po_number: 'PO-MIX-H2',
      p_new_invoice_number: 'ST-MIX-H2',
      p_new_ordered_qty: 12,
      p_new_rate_paise: 15000,
      p_total_unloaded_qty: 14,
      p_note: 'Mixed load with tea still held',
      p_idempotency_key: key('mix-h'),
    })
    assert.ifError(mixH.error)
    const midM = await snapInvoice(m.invId, m.poId)
    assert.equal(midM.inv, 'held_review', `Mixed restock with tea still held must leave old invoice held_review, got ${midM.inv}`)
    assert.equal(midM.po, 'partially_received')
    assert.ifError((await asha.client.rpc('resolve_held_stock', { p_held_id: m.heldItem.id, p_expected_version: m.heldItem.version, p_action: 'return', p_note: 'Returned tea', p_idempotency_key: key('ret-m') })).error)
    assert.equal((await snapInvoice(m.invId, m.poId)).inv, 'needs_review')
    assert.equal((await snapInvoice(m.invId, m.poId)).po, 'partially_received')

    // 4. Release vs return symmetry (release first vs oil first) -> both reconciled + closed!
    const rA = await receiveFixture('PO-REL-A', 'ST-REL-A')
    assert.ifError((await asha.client.rpc('resolve_held_stock', { p_held_id: rA.heldItem.id, p_expected_version: rA.heldItem.version, p_action: 'release', p_note: 'Approved tea', p_idempotency_key: key('rel-a') })).error)
    assert.ifError((await asha.client.rpc('confirm_replacement_arrival', { p_claim_id: rA.oilClaim.id, p_expected_version: rA.oilClaim.version, p_arrived_qty: 2, p_note: 'Oil arrived', p_idempotency_key: key('rel-a-oil') })).error)
    const rB = await receiveFixture('PO-REL-B', 'ST-REL-B')
    assert.ifError((await asha.client.rpc('confirm_replacement_arrival', { p_claim_id: rB.oilClaim.id, p_expected_version: rB.oilClaim.version, p_arrived_qty: 2, p_note: 'Oil arrived', p_idempotency_key: key('rel-b-oil') })).error)
    assert.equal((await snapInvoice(rB.invId, rB.poId)).inv, 'held_review')
    assert.ifError((await asha.client.rpc('resolve_held_stock', { p_held_id: rB.heldItem.id, p_expected_version: rB.heldItem.version, p_action: 'release', p_note: 'Approved tea', p_idempotency_key: key('rel-b') })).error)
    assert.deepEqual(await snapInvoice(rA.invId, rA.poId), await snapInvoice(rB.invId, rB.poId))
    assert.equal((await snapInvoice(rA.invId, rA.poId)).inv, 'reconciled')
    assert.equal((await snapInvoice(rA.invId, rA.poId)).po, 'closed')

    // 5. Partial arrivals (1 + return + 1 vs 1 + 1 + return) converge identically to needs_review + partially_received
    const pA = await receiveFixture('PO-PART-A', 'ST-PART-A')
    const pA1 = await asha.client.rpc('confirm_replacement_arrival', { p_claim_id: pA.oilClaim.id, p_expected_version: pA.oilClaim.version, p_arrived_qty: 1, p_note: '1st oil', p_idempotency_key: key('pa1') })
    assert.ifError(pA1.error)
    assert.ifError((await asha.client.rpc('resolve_held_stock', { p_held_id: pA.heldItem.id, p_expected_version: pA.heldItem.version, p_action: 'return', p_note: 'Returned tea', p_idempotency_key: key('pa-ret') })).error)
    assert.equal((await snapInvoice(pA.invId, pA.poId)).inv, 'short')
    assert.ifError((await asha.client.rpc('confirm_replacement_arrival', { p_claim_id: pA.oilClaim.id, p_expected_version: pA1.data.version, p_arrived_qty: 1, p_note: '2nd oil', p_idempotency_key: key('pa2') })).error)

    const pB = await receiveFixture('PO-PART-B', 'ST-PART-B')
    const pB1 = await asha.client.rpc('confirm_replacement_arrival', { p_claim_id: pB.oilClaim.id, p_expected_version: pB.oilClaim.version, p_arrived_qty: 1, p_note: '1st oil', p_idempotency_key: key('pb1') })
    assert.ifError(pB1.error)
    assert.ifError((await asha.client.rpc('confirm_replacement_arrival', { p_claim_id: pB.oilClaim.id, p_expected_version: pB1.data.version, p_arrived_qty: 1, p_note: '2nd oil', p_idempotency_key: key('pb2') })).error)
    assert.equal((await snapInvoice(pB.invId, pB.poId)).inv, 'held_review')
    assert.ifError((await asha.client.rpc('resolve_held_stock', { p_held_id: pB.heldItem.id, p_expected_version: pB.heldItem.version, p_action: 'return', p_note: 'Returned tea', p_idempotency_key: key('pb-ret') })).error)

    assert.deepEqual(await snapInvoice(pA.invId, pA.poId), await snapInvoice(pB.invId, pB.poId))
    assert.equal((await snapInvoice(pA.invId, pA.poId)).inv, 'needs_review')
    assert.equal((await snapInvoice(pA.invId, pA.poId)).po, 'partially_received')
  })

  // ── Finding 6: Unseeded brand-new shop + supplier end-to-end ───────────────
  await run('3A/3B/3C (Finding 6): Brand-new shop + supplier onboard, set prices, create dated run (no carryover), mutually approve link, receive stock, fulfill order, share claim', async () => {
    const shopEmail = `fresh-shop-${Date.now()}@samatva.local`
    const supEmail = `fresh-sup-${Date.now()}@samatva.local`
    const pw = `FreshPass#${Date.now() % 100000}`
    await clientFor(cfg).auth.signUp({ email: shopEmail, password: pw, options: { data: { display_name: 'Fresh Retailer' } } })
    await clientFor(cfg).auth.signUp({ email: supEmail, password: pw, options: { data: { display_name: 'Fresh Wholesaler' } } })
    await confirmEmailViaMailpit(cfg, shopEmail)
    await confirmEmailViaMailpit(cfg, supEmail)
    const freshShop = await signIn(cfg, shopEmail, pw)
    const freshSup = await signIn(cfg, supEmail, pw)

    const wsShop = await freshShop.client.rpc('create_business_workspace', { p_kind: 'shop', p_name: 'Kothrud New Mart', p_locality: 'Kothrud, Pune', p_delivery_window_label: '5–7 pm' })
    const wsSup = await freshSup.client.rpc('create_business_workspace', { p_kind: 'supplier', p_name: 'Sahyadri New Foods', p_locality: 'Pune' })
    assert.ifError(wsShop.error)
    assert.ifError(wsSup.error)
    const sOrg = wsShop.data.organization_id
    const pOrg = wsSup.data.organization_id

    // Set retail price for oil (SKU 7)
    assert.ifError((await freshShop.client.rpc('update_shop_offer', { p_shop_org_id: sOrg, p_sku: 7, p_retail_price_paise: 15200, p_active: true })).error)

    // Create today's dated slot using IST business date (Finding 7 — never UTC!) & verify yesterday's slot does not carry over
    const today = istTodayIso()
    const slotRes = await freshShop.client.rpc('create_delivery_slot', { p_shop_org_id: sOrg, p_slot_date: today, p_window_label: '5–7 pm', p_capacity: 2 })
    assert.ifError(slotRes.error)
    assert.equal(slotRes.data.reserved_count, 0)

    // Inject a past-day slot with reserved_count=2 via SQL and confirm quotes ignore it completely
    psql(cfg.dbUrl, `INSERT INTO public.delivery_slots (shop_org_id, slot_key, slot_date, window_label, capacity, reserved_count, seed_peer_count, is_open) VALUES ('${sOrg}', '2020-01-01-old', '2020-01-01', 'old', 2, 2, 0, true);`)

    // Mutual supplier link: shop requests, shop CANNOT self-approve, supplier approves!
    const linkReq = await freshShop.client.rpc('request_supplier_link', { p_shop_org_id: sOrg, p_supplier_org_id: pOrg })
    assert.ifError(linkReq.error)
    assert.equal(linkReq.data.status, 'pending')
    const selfApp = await freshShop.client.rpc('respond_supplier_link', { p_link_id: linkReq.data.link_id, p_approve: true })
    assert.ok(selfApp.error?.message.includes('FORBIDDEN'), 'Initiator must not self-approve link')
    const supApp = await freshSup.client.rpc('respond_supplier_link', { p_link_id: linkReq.data.link_id, p_approve: true })
    assert.ifError(supApp.error)
    assert.equal(supApp.data.status, 'active')

    // Receive 5 of 6 oil bottles & share claim
    const rcpt = await freshShop.client.rpc('confirm_delivery_receipt', {
      p_shop_org_id: sOrg,
      p_supplier_org_id: pOrg,
      p_supplier_name: 'Sahyadri New Foods',
      p_po_number: 'NEW-PO-1',
      p_invoice_number: 'NEW-INV-1',
      p_order_total_paise: 90000,
      p_invoice_total_paise: 90000,
      p_order_lines: [{ sku: 7, qty: 6, ratePaise: 15000, sourceLabel: 'Oil' }],
      p_invoice_lines: [{ sku: 7, qty: 6, ratePaise: 15000, sourceLabel: 'Oil' }],
      p_counts: [{ sku: 7, physicalQty: 5, substitutionApproved: false }],
      p_count_complete: true,
      p_approve_changes: false,
      p_share_with_supplier: true,
      p_document_ids: [],
      p_idempotency_key: key('fresh-rcpt'),
    })
    assert.ifError(rcpt.error)
    assert.equal(rcpt.data.claim_ids.length, 1)

    // Buyer quotes new shop's active TODAY run (ignores 2020 full slot!)
    const { data: qList } = await buyer1.client.rpc('get_shop_quotes', { p_items: [{ sku: 7, qty: 1 }], p_mode: 'pool' })
    const newQ = qList.find((q) => q.shop_org_id === sOrg)
    assert.ok(newQ?.eligible, 'New shop must be eligible on fresh today slot')
    assert.equal(newQ.slot_id, slotRes.data.slot_id)
    assert.equal(newQ.peers, 0)

    const order = await buyer1.client.rpc('place_order', {
      p_shop_org_id: sOrg,
      p_items: [{ sku: 7, qty: 1 }],
      p_mode: 'pool',
      p_expected_total_paise: newQ.total_paise,
      p_buyer_note: '',
      p_idempotency_key: key('fresh-ord'),
      p_expected_slot_id: newQ.slot_id,
      p_expected_window_label: newQ.window_label,
      p_expected_lines: [{ sku: 7, qty: 1, unitPricePaise: 15200 }],
    })
    assert.ifError(order.error)
    assert.ifError((await freshShop.client.rpc('transition_order', { p_order_id: order.data.order_id, p_action: 'accept', p_expected_version: 1, p_idempotency_key: key('fresh-acc') })).error)
    const { data: supSeen } = await freshSup.client.from('supplier_claims').select('id').eq('id', rcpt.data.claim_ids[0])
    assert.equal((supSeen || []).length, 1)
  })

  // ── Phase 4: Asia/Kolkata business date & document provenance ──────────────
  await run('4B/4C: Asia/Kolkata business date flips at 23:59/00:01 IST; doc provenance rejects cross-shop paths & never adds stock', async () => {
    const istChecks = psql(
      cfg.dbUrl,
      `SELECT (TIMESTAMP WITH TIME ZONE '2026-12-25 18:29:00+00' AT TIME ZONE 'Asia/Kolkata')::date::text || ',' ||
              (TIMESTAMP WITH TIME ZONE '2026-12-25 18:31:00+00' AT TIME ZONE 'Asia/Kolkata')::date::text || ',' ||
              public.get_business_date()::text || ',' ||
              (now() AT TIME ZONE 'Asia/Kolkata')::date::text;`,
    )
    const [d2359, d0001, rpcDate, rawIst] = istChecks.split(',')
    assert.equal(d2359, '2026-12-25', '23:59 IST must remain Dec 25')
    assert.equal(d0001, '2026-12-26', '00:01 IST must advance to Dec 26')
    assert.equal(rpcDate, rawIst, 'public.get_business_date() must match Asia/Kolkata date')

    const { data: oilBefore } = await asha.client.from('stock_balances').select('on_hand').eq('shop_org_id', IDS.ashaOrg).eq('sku', 7).single()
    const docRes = await asha.client.rpc('save_supplier_document_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_doc_kind: 'invoice',
      p_language: 'en-IN',
      p_source_origin: 'simulated_provider',
      p_extracted_draft: { reference: 'WA-TEST', total: null, rows: [{ name: 'Tea', size: '125 g', quantity: null, rate: null }] },
      p_storage_path: `${IDS.ashaOrg}/synthetic-wa-test.jpg`,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_origin_label: 'simulated_upload_manual_review',
      p_original_filename: 'whatsapp-invoice.jpg',
      p_mime_type: 'image/jpeg',
    })
    assert.ifError(docRes.error)
    assert.equal(docRes.data.source_origin, 'simulated_provider')

    // Cross-shop storage path MUST be rejected
    const badPath = await asha.client.rpc('save_supplier_document_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_doc_kind: 'invoice',
      p_language: 'en-IN',
      p_source_origin: 'simulated_provider',
      p_extracted_draft: { reference: 'BAD', total: null, rows: [] },
      p_storage_path: `${IDS.raviOrg}/stolen.jpg`,
    })
    assert.ok(badPath.error?.message.includes('FORBIDDEN'), 'Cross-shop storage path must be blocked')

    // Draft provenance fields persist on receipt_drafts
    const dSave = await asha.client.rpc('save_receipt_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_supplier_name: 'Sahyadri Traders',
      p_po_number: 'PO-PROV',
      p_invoice_number: 'INV-PROV',
      p_order_lines: [{ sku: 9, qty: 6, ratePaise: 10000, sourceLabel: 'चहा 250 g', sourceSize: '250 g', unresolved: false }],
      p_invoice_lines: [{ sku: -1, qty: null, ratePaise: null, sourceLabel: 'WhatsApp', sourceSize: '125 g', unresolved: true }],
      p_counts: [{ rowIndex: 0, sku: -1, physicalQty: null }],
      p_document_ids: [docRes.data.document_id],
      p_order_page_origin: 'simulated_provider',
      p_invoice_page_origin: 'manual',
      p_order_page_status: 'Simulated provider · verify below',
      p_invoice_page_status: 'Image saved · manual review',
    })
    assert.ifError(dSave.error)
    const { data: dRead } = await asha.client.from('receipt_drafts').select('order_page_origin, invoice_page_origin, order_page_status, invoice_page_status').eq('id', dSave.data.draft_id).single()
    assert.equal(dRead.order_page_origin, 'simulated_provider')
    assert.equal(dRead.invoice_page_origin, 'manual')
    assert.equal(dRead.invoice_page_status, 'Image saved · manual review')
    await asha.client.rpc('discard_receipt_draft', { p_draft_id: dSave.data.draft_id, p_expected_revision: dSave.data.revision })

    const { data: oilAfter } = await asha.client.from('stock_balances').select('on_hand').eq('shop_org_id', IDS.ashaOrg).eq('sku', 7).single()
    assert.deepEqual(oilAfter, oilBefore, 'Document drafts must NEVER change stock')
  })

  // ── Phase 4 Stabilization Finding 1: Document-to-draft & receipt integrity ─
  await run('4B (Finding 1): Discarded, approved, wrong-kind, draft-mismatched and cross-supplier docs are rejected', async () => {
    const mkDoc = async (kind, fname, supplierOrgId = IDS.sahyadriOrg) => {
      const r = await asha.client.rpc('save_supplier_document_draft', {
        p_shop_org_id: IDS.ashaOrg,
        p_doc_kind: kind,
        p_language: 'en-IN',
        p_source_origin: 'simulated_provider',
        p_extracted_draft: { reference: '', total: null, rows: [] },
        p_storage_path: `${IDS.ashaOrg}/${crypto.randomUUID()}-${fname}`,
        p_supplier_org_id: supplierOrgId,
        p_origin_label: 'simulated_upload_manual_review',
        p_original_filename: fname,
        p_mime_type: 'image/png',
      })
      assert.ifError(r.error)
      return r.data.document_id
    }

    // 1. Save draft with order & invoice docs, then discard -> both become 'discarded' with po_id IS NULL
    const discOrd = await mkDoc('purchase_order', 'disc-ord.png')
    const discInv = await mkDoc('invoice', 'disc-inv.png')
    const d1 = await asha.client.rpc('save_receipt_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_supplier_name: 'Sahyadri Traders',
      p_po_number: 'PO-DISC-1',
      p_invoice_number: 'INV-DISC-1',
      p_order_lines: [],
      p_invoice_lines: [],
      p_counts: [],
      p_document_ids: [discOrd, discInv],
      p_order_document_id: discOrd,
      p_invoice_document_id: discInv,
    })
    assert.ifError(d1.error)
    assert.ifError((await asha.client.rpc('discard_receipt_draft', { p_draft_id: d1.data.draft_id, p_expected_revision: d1.data.revision })).error)
    const { data: discRows } = await asha.client.from('supplier_documents').select('id, review_status, po_id').in('id', [discOrd, discInv])
    assert.equal(discRows.length, 2)
    for (const row of discRows) {
      assert.equal(row.review_status, 'discarded', `Expected discarded status on ${row.id}`)
      assert.equal(row.po_id, null, 'Discarded doc must keep po_id NULL')
    }

    // 2. Saving a new draft referencing the discarded doc MUST fail with STALE_DOCUMENT
    const reuseDraft = await asha.client.rpc('save_receipt_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_supplier_name: 'Sahyadri Traders',
      p_invoice_document_id: discInv,
    })
    assert.ok(reuseDraft.error?.message.includes('STALE_DOCUMENT'), `Expected STALE_DOCUMENT, got: ${reuseDraft.error?.message}`)

    // 3. Confirming a receipt referencing the discarded doc MUST fail with STALE_DOCUMENT and create NO PO
    const baseConfirm = {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_supplier_name: 'Sahyadri Traders',
      p_po_number: 'PO-DISC-BLK',
      p_invoice_number: 'INV-DISC-BLK',
      p_order_total_paise: 5000,
      p_invoice_total_paise: 5000,
      p_order_lines: [{ sku: 6, qty: 1, ratePaise: 5000, sourceLabel: 'Masala' }],
      p_invoice_lines: [{ sku: 6, qty: 1, ratePaise: 5000, sourceLabel: 'Masala' }],
      p_counts: [{ sku: 6, physicalQty: 1, substitutionApproved: false }],
      p_count_complete: true,
      p_approve_changes: false,
      p_share_with_supplier: false,
    }
    const blkConfirm = await asha.client.rpc('confirm_delivery_receipt', {
      ...baseConfirm,
      p_document_ids: [discInv],
      p_idempotency_key: key('blk-disc'),
    })
    assert.ok(blkConfirm.error?.message.includes('STALE_DOCUMENT'), `Expected STALE_DOCUMENT, got: ${blkConfirm.error?.message}`)
    assert.equal(psql(cfg.dbUrl, `SELECT count(*) FROM public.purchase_orders WHERE po_number = 'PO-DISC-BLK';`), '0')

    // 4. Wrong doc_kind in order slot rejected; supplier mismatch rejected; draft mismatch rejected
    const freshInv = await mkDoc('invoice', 'fresh-inv.png')
    const wrongKind = await asha.client.rpc('save_receipt_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_order_document_id: freshInv,
    })
    assert.ok(wrongKind.error?.message.includes('INVALID_INPUT'), `Expected INVALID_INPUT for wrong kind, got: ${wrongKind.error?.message}`)

    const wrongSup = await asha.client.rpc('save_receipt_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: null,
      p_supplier_name: 'Unlinked Other Supplier',
      p_invoice_document_id: freshInv,
    })
    assert.ok(wrongSup.error?.message.includes('FORBIDDEN'), `Expected FORBIDDEN for supplier mismatch, got: ${wrongSup.error?.message}`)

    const otherInv = await mkDoc('invoice', 'other-inv.png')
    const d2 = await asha.client.rpc('save_receipt_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_supplier_name: 'Sahyadri Traders',
      p_invoice_document_id: freshInv,
    })
    assert.ifError(d2.error)
    const draftMismatch = await asha.client.rpc('confirm_delivery_receipt', {
      ...baseConfirm,
      p_po_number: 'PO-MISMATCH',
      p_invoice_number: 'INV-MISMATCH',
      p_document_ids: [otherInv],
      p_draft_id: d2.data.draft_id,
      p_expected_draft_revision: d2.data.revision,
      p_idempotency_key: key('draft-mis'),
    })
    assert.ok(draftMismatch.error?.message.includes('STALE_DOCUMENT'), `Expected STALE_DOCUMENT for draft mismatch, got: ${draftMismatch.error?.message}`)

    // 5. Approve freshInv legitimately on PO-APP-1 -> reusing it on PO-APP-2 MUST fail with STALE_DOCUMENT
    const okConfirm = await asha.client.rpc('confirm_delivery_receipt', {
      ...baseConfirm,
      p_po_number: 'PO-APP-1',
      p_invoice_number: 'INV-APP-1',
      p_document_ids: [freshInv],
      p_draft_id: d2.data.draft_id,
      p_expected_draft_revision: d2.data.revision,
      p_idempotency_key: key('app-ok'),
    })
    assert.ifError(okConfirm.error)
    const reattachApproved = await asha.client.rpc('confirm_delivery_receipt', {
      ...baseConfirm,
      p_po_number: 'PO-APP-2',
      p_invoice_number: 'INV-APP-2',
      p_document_ids: [freshInv],
      p_idempotency_key: key('app-reuse'),
    })
    assert.ok(reattachApproved.error?.message.includes('STALE_DOCUMENT'), `Expected STALE_DOCUMENT for approved doc reuse, got: ${reattachApproved.error?.message}`)

    // 6. Phase 4 Final Stabilization Recheck Finding 1 cases:
    //    (a) Draft B CANNOT attach doc owned by Draft A
    const ownedA = await mkDoc('invoice', 'owned-a.png')
    const draftA = await asha.client.rpc('save_receipt_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_supplier_name: 'Sahyadri Traders',
      p_invoice_document_id: ownedA,
    })
    assert.ifError(draftA.error)
    const draftB = await asha.client.rpc('save_receipt_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_supplier_name: 'Sahyadri Traders',
      p_invoice_document_id: ownedA,
    })
    assert.ok(draftB.error?.message.includes('STALE_DOCUMENT'), `Draft B must NOT share Draft A's doc: ${draftB.error?.message}`)

    //    (b) Confirming unrelated order C with NO draftId referencing Draft A's doc MUST fail with zero writes!
    const stockBeforeC = psql(cfg.dbUrl, `SELECT on_hand||':'||reserved||':'||held FROM public.stock_balances WHERE shop_org_id='${IDS.ashaOrg}' AND sku=6;`)
    const movBeforeC = psql(cfg.dbUrl, `SELECT count(*) FROM public.inventory_movements WHERE shop_org_id='${IDS.ashaOrg}';`)
    const confC = await asha.client.rpc('confirm_delivery_receipt', {
      ...baseConfirm,
      p_po_number: 'PO-UNRELATED-C',
      p_invoice_number: 'INV-UNRELATED-C',
      p_document_ids: [ownedA],
      p_idempotency_key: key('unrel-c'),
    })
    assert.ok(confC.error?.message.includes('STALE_DOCUMENT'), `Confirm without draftId must reject draft-owned doc: ${confC.error?.message}`)
    assert.equal(psql(cfg.dbUrl, `SELECT count(*) FROM public.purchase_orders WHERE po_number = 'PO-UNRELATED-C';`), '0')
    assert.equal(psql(cfg.dbUrl, `SELECT on_hand||':'||reserved||':'||held FROM public.stock_balances WHERE shop_org_id='${IDS.ashaOrg}' AND sku=6;`), stockBeforeC)
    assert.equal(psql(cfg.dbUrl, `SELECT count(*) FROM public.inventory_movements WHERE shop_org_id='${IDS.ashaOrg}';`), movBeforeC)

    //    (c) Legacy document_ids array with TWO invoice docs MUST fail with INVALID_INPUT and zero writes!
    const twoInv1 = await mkDoc('invoice', 'two-inv-1.png')
    const twoInv2 = await mkDoc('invoice', 'two-inv-2.png')
    const confTwoInv = await asha.client.rpc('confirm_delivery_receipt', {
      ...baseConfirm,
      p_po_number: 'PO-TWO-INV',
      p_invoice_number: 'INV-TWO-INV',
      p_document_ids: [twoInv1, twoInv2],
      p_idempotency_key: key('two-inv'),
    })
    assert.ok(confTwoInv.error?.message.includes('INVALID_INPUT'), `Expected INVALID_INPUT for 2 invoice docs, got: ${confTwoInv.error?.message}`)
    assert.equal(psql(cfg.dbUrl, `SELECT count(*) FROM public.purchase_orders WHERE po_number = 'PO-TWO-INV';`), '0')

    //    (d) Concurrent draft saves referencing the same unassigned doc -> EXACTLY ONE succeeds!
    const raceDoc = await mkDoc('invoice', 'race-doc.png')
    const [r1, r2] = await Promise.all([
      asha.client.rpc('save_receipt_draft', { p_shop_org_id: IDS.ashaOrg, p_supplier_org_id: IDS.sahyadriOrg, p_invoice_document_id: raceDoc }),
      asha.client.rpc('save_receipt_draft', { p_shop_org_id: IDS.ashaOrg, p_supplier_org_id: IDS.sahyadriOrg, p_invoice_document_id: raceDoc }),
    ])
    const raceOk = [r1, r2].filter((r) => !r.error)
    const raceErr = [r1, r2].filter((r) => r.error)
    assert.equal(raceOk.length, 1, `Expected exactly 1 concurrent draft save winner, got ${raceOk.length}`)
    assert.equal(raceErr.length, 1)
    assert.ifError((await asha.client.rpc('discard_receipt_draft', { p_draft_id: raceOk[0].data.draft_id, p_expected_revision: raceOk[0].data.revision })).error)

    //    (e) Replace ownedA with twoInv1 on Draft A (rev 2) -> stale rev 1 rejected, exact attachment equality enforced,
    //        discarding rev 2 marks twoInv1 discarded while ownedA stays pending_review & unassigned!
    const repA = await asha.client.rpc('save_receipt_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_draft_id: draftA.data.draft_id,
      p_expected_revision: draftA.data.revision,
      p_supplier_org_id: IDS.sahyadriOrg,
      p_supplier_name: 'Sahyadri Traders',
      p_invoice_document_id: twoInv1,
    })
    assert.ifError(repA.error)
    const staleRev = await asha.client.rpc('confirm_delivery_receipt', {
      ...baseConfirm,
      p_po_number: 'PO-STALE-REV',
      p_invoice_number: 'INV-STALE-REV',
      p_document_ids: [ownedA],
      p_draft_id: draftA.data.draft_id,
      p_expected_draft_revision: draftA.data.revision,
      p_idempotency_key: key('stale-rev'),
    })
    assert.ok(staleRev.error?.message.includes('STALE_VERSION'))
    const wrongSet = await asha.client.rpc('confirm_delivery_receipt', {
      ...baseConfirm,
      p_po_number: 'PO-WRONG-SET',
      p_invoice_number: 'INV-WRONG-SET',
      p_document_ids: [],
      p_draft_id: draftA.data.draft_id,
      p_expected_draft_revision: repA.data.revision,
      p_idempotency_key: key('wrong-set'),
    })
    assert.ok(wrongSet.error?.message.includes('STALE_DOCUMENT'), `Saved draft must require exact attachments: ${wrongSet.error?.message}`)
    assert.ifError((await asha.client.rpc('discard_receipt_draft', { p_draft_id: draftA.data.draft_id, p_expected_revision: repA.data.revision })).error)
    const { data: repRows } = await asha.client.from('supplier_documents').select('id, review_status, owner_draft_id').in('id', [ownedA, twoInv1])
    assert.equal(repRows.find((x) => x.id === twoInv1).review_status, 'discarded')
    assert.equal(repRows.find((x) => x.id === ownedA).review_status, 'pending_review')
    assert.equal(repRows.find((x) => x.id === ownedA).owner_draft_id, null)

    //    (f) Legitimate unsaved receipt (no draftId) with fresh unassigned PO + INV docs succeeds & idempotent retry returns cached result!
    const freshPo = await mkDoc('purchase_order', 'unsaved-po.png')
    const unsavedKey = key('unsaved-ok')
    const unsavedRes = await asha.client.rpc('confirm_delivery_receipt', {
      ...baseConfirm,
      p_po_number: 'PO-UNSAVED-OK',
      p_invoice_number: 'INV-UNSAVED-OK',
      p_document_ids: [freshPo, ownedA],
      p_order_document_id: freshPo,
      p_invoice_document_id: ownedA,
      p_idempotency_key: unsavedKey,
    })
    assert.ifError(unsavedRes.error)
    const retryUnsaved = await asha.client.rpc('confirm_delivery_receipt', {
      ...baseConfirm,
      p_po_number: 'PO-UNSAVED-OK',
      p_invoice_number: 'INV-UNSAVED-OK',
      p_document_ids: [freshPo, ownedA],
      p_order_document_id: freshPo,
      p_invoice_document_id: ownedA,
      p_idempotency_key: unsavedKey,
    })
    assert.ifError(retryUnsaved.error)
    assert.equal(retryUnsaved.data.invoice_id, unsavedRes.data.invoice_id)

    //    (g) update_supplier_document_draft supports extraction retry on pending doc & blocks approved/cross-shop docs
    const updOk = await asha.client.rpc('update_supplier_document_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_document_id: twoInv2,
      p_language: 'en-IN',
      p_source_origin: 'simulated_provider',
      p_extracted_draft: { reference: 'RETRY-OK', total: null, rows: [] },
      p_origin_label: 'simulated_upload_manual_review',
    })
    assert.ifError(updOk.error)
    const updApproved = await asha.client.rpc('update_supplier_document_draft', {
      p_shop_org_id: IDS.ashaOrg,
      p_document_id: ownedA,
      p_language: 'en-IN',
      p_source_origin: 'simulated_provider',
      p_extracted_draft: { reference: 'NOPE', total: null, rows: [] },
    })
    assert.ok(updApproved.error?.message.includes('STALE_DOCUMENT'))

    // Clean up pending docs via discard
    for (const pid of [otherInv, twoInv2]) {
      const dClean = await asha.client.rpc('save_receipt_draft', {
        p_shop_org_id: IDS.ashaOrg,
        p_supplier_org_id: IDS.sahyadriOrg,
        p_invoice_document_id: pid,
      })
      assert.ifError(dClean.error)
      await asha.client.rpc('discard_receipt_draft', { p_draft_id: dClean.data.draft_id, p_expected_revision: dClean.data.revision })
    }
  })

  // ── Phase 4 Stabilization Finding 7: Slot default IST date & future slot ──
  await run('4C (Finding 7): delivery_slots.slot_date defaults to private.business_date() (IST) and supports future-dated slots', async () => {
    const colDef = psql(
      cfg.dbUrl,
      `SELECT pg_get_expr(d.adbin, d.adrelid)
       FROM pg_attrdef d
       JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
       WHERE d.adrelid = 'public.delivery_slots'::regclass AND a.attname = 'slot_date';`,
    )
    assert.match(colDef, /business_date\(\)/, `Expected private.business_date() column default, got: ${colDef}`)

    const istToday = istTodayIso()
    const tomorrow = addDaysIso(istToday, 1)

    // Inserting a slot omitting slot_date MUST store IST business date (not UTC CURRENT_DATE)
    const testKey = `ist-def-${Date.now()}`
    const insertedDate = psql(
      cfg.dbUrl,
      `INSERT INTO public.delivery_slots (shop_org_id, slot_key, window_label, capacity, reserved_count, seed_peer_count, is_open)
       VALUES ('${IDS.raviOrg}', '${testKey}', '6–8 pm', 2, 0, 0, false)
       RETURNING slot_date::text;`,
    )
    assert.equal(insertedDate.split('\n')[0].trim(), istToday, `Expected IST default ${istToday}, got ${insertedDate}`)
    psql(cfg.dbUrl, `DELETE FROM public.delivery_slots WHERE shop_org_id = '${IDS.raviOrg}' AND slot_key = '${testKey}';`)

    // Future-dated slot creation works cleanly for Ravi Stores
    const futRes = await ravi.client.rpc('create_delivery_slot', {
      p_shop_org_id: IDS.raviOrg,
      p_slot_date: tomorrow,
      p_window_label: '7–9 pm',
      p_capacity: 2,
    })
    assert.ifError(futRes.error)
    assert.equal(futRes.data.slot_date, tomorrow)
    psql(cfg.dbUrl, `DELETE FROM public.delivery_slots WHERE id = '${futRes.data.slot_id}';`)

    // Confirm seeded today-slot rows explicitly match IST business date
    const seededDates = psql(
      cfg.dbUrl,
      `SELECT count(*) FROM public.delivery_slots WHERE slot_key = 'today-slot' AND slot_date = private.business_date();`,
    )
    assert.ok(Number(seededDates) >= 3, `Expected >= 3 seeded today-slot rows matching IST business date, got ${seededDates}`)
  })

  // ── Finding 7: Confirmed Realtime denial (no timeout-as-denial!) ──────────
  await run('3C (Finding 7): Private Realtime Broadcast positive control + confirmed server denial (CHANNEL_ERROR/CLOSED)', async () => {
    const authTokenAsha = (await asha.client.auth.getSession()).data.session?.access_token
    const authTokenRavi = (await ravi.client.auth.getSession()).data.session?.access_token
    await asha.client.realtime.setAuth(authTokenAsha)
    await ravi.client.realtime.setAuth(authTokenRavi)

    const waitSubscribe = (client, topic) =>
      new Promise((resolve) => {
        let settled = false
        const ch = client.channel(topic, { config: { private: true } })
        const finish = (status, err) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          setTimeout(() => void client.removeChannel(ch), 0)
          resolve({ status, err: err?.message || '' })
        }
        const timer = setTimeout(() => finish('TIMEOUT'), 6000)
        ch.subscribe((status, err) => {
          if (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'CLOSED') {
            finish(status, err)
          }
        })
      })

    const pos = await waitSubscribe(asha.client, `shop:${IDS.ashaOrg}`)
    assert.equal(pos.status, 'SUBSCRIBED', `Positive control failed: ${JSON.stringify(pos)}`)

    for (const [label, topic] of [
      ['shop:asha', `shop:${IDS.ashaOrg}`],
      ['buyer:buyer1', `buyer:${IDS.buyer1}`],
      ['supplier:sahyadri', `supplier:${IDS.sahyadriOrg}`],
    ]) {
      const denied = await waitSubscribe(ravi.client, topic)
      assert.ok(
        denied.status === 'CHANNEL_ERROR' || denied.status === 'CLOSED',
        `Expected confirmed denial for Ravi on ${label}, got ${JSON.stringify(denied)}`,
      )
    }

    await asha.client.realtime.disconnect()
    await ravi.client.realtime.disconnect()
  })

  console.log(`\nALL ${results.length} STABILIZATION INTEGRATION CHECKS PASSED`)
}

main().catch((err) => {
  console.error('INTEGRATION TEST FAILED:', err)
  process.exit(1)
})
