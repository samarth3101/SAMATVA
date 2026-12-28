import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import { handleMerchantDocExtractRequest } from '../lib/document-extract-route-core.ts'
import { createSupabaseDocJobStore, createSupabaseReservationStore } from '../lib/provider-store.ts'
import { AGGREGATE_RESERVE_CAP_MICRO_INR } from '../lib/provider-manifest.ts'

// Phase 7A / 7D / Migration 0018 — Database & Metering Hardening Verification Suite
// Verifies on an isolated disposable stack (NEVER dev port 54322):
//   - Upgrade 0016 -> 0017 -> 0018 preserves draft, real order, stock balance & RLS
//   - All 14 trial slots default disabled; exact ₹2.828 est, ₹5.00 cap
//   - Direct PostgREST authenticated RPC calls WITHOUT server proof FAIL CLOSED (FORBIDDEN_UNTRUSTED_CALLER)
//   - Operator summary blocked for non-operators, allowed for private.provider_operators member
//   - Disabled/expired/wrong-mode/wrong-owner/revoked/draft-revision-mismatch checks
//   - Two concurrent workers contending for slot A -> exact 1 wins, 1 SLOT_CONSUMED
//   - Expired reservation commits status='expired' WITHOUT rolling back
//   - unknown_outcome stays held immutably; succeeded blocked before dispatch_started
//   - Poll cap (10), result read cap (1), durable doc job persistence, IMMUTABLE_LEDGER trigger
//   - Leaves provider tables POPULATED so caller can verify nonempty provider-ledger PG17 restore!

const API_URL = process.env.SAMATVA_TEST_SUPABASE_URL || 'http://127.0.0.1:57321'
const DB_URL = process.env.SAMATVA_TEST_DB_URL || 'postgresql://postgres:postgres@127.0.0.1:57322/postgres'
const ANON_KEY = process.env.SAMATVA_TEST_ANON_KEY || ''
const CONTAINER = process.env.SAMATVA_TEST_DB_CONTAINER || 'supabase_db_SAMATVA_P7'
const PASSWORD = process.env.SAMATVA_SEED_PASSWORD || process.env.SAMATVA_TEST_PASSWORD || 'SamatvaLocal#2026'
const SERVER_PROOF = process.env.SAMATVA_PROVIDER_SERVER_SECRET || 'synthetic-phase7-test-server-proof-32ch'

if (DB_URL.includes(':54322') || CONTAINER === 'supabase_db_SAMATVA') {
  throw new Error('Refusing to run verify-phase7-db against development stack SAMATVA / port 54322.')
}
if (!ANON_KEY) throw new Error('SAMATVA_TEST_ANON_KEY is required.')

function sql(query) {
  return execFileSync(
    'docker',
    ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-t', '-A'],
    { input: query, encoding: 'utf8' },
  ).trim()
}

function sqlExpectError(query, pattern) {
  try {
    sql(query)
  } catch (err) {
    const out = `${err.stderr || ''}\n${err.stdout || ''}\n${err.message || ''}`
    if (pattern.test(out)) return out
    throw new Error(`Expected SQL error matching ${pattern}, got: ${out}`)
  }
  throw new Error(`Expected SQL error matching ${pattern}, but query succeeded!`)
}

async function signIn(email) {
  const client = createClient(API_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await client.auth.signInWithPassword({ email, password: PASSWORD })
  if (error || !data.user) throw new Error(`Sign-in failed for ${email}: ${error?.message}`)
  return { client, user: data.user }
}

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex')
}

async function main() {
  let passed = 0
  const check = async (name, fn) => {
    await fn()
    passed += 1
    console.log(`PASS · ${name}`)
  }

  // Optional upgrade verification (0016 -> 0017 -> 0018 -> 0019) checking business records & locking schema!
  if (process.argv.includes('--upgrade-check')) {
    await check('Upgrade 0016 -> 0017 -> 0018 -> 0019 -> 0020 preserves draft, order, stock balance, doc-job locks & RLS', async () => {
      assert.equal(sql("select count(*) from public.request_drafts where id = '99999999-0016-4016-8016-000000000001'"), '1')
      assert.equal(sql("select count(*) from public.orders where buyer_note = 'pre-upgrade-0016-order'"), '1')
      const expectedPreStock = process.env.EXPECTED_PRE_STOCK_SKU0 || '8'
      assert.equal(sql("select on_hand from public.stock_balances where shop_org_id = '10000000-0000-4000-a000-000000000001' and sku = 0"), expectedPreStock)
      assert.equal(sql("select count(*) from private.provider_trial_manifests"), '14')
      assert.equal(sql("select count(*) from private.provider_trial_manifests where enabled = true"), '0')
      assert.equal(
        sql("select count(*) from information_schema.columns where table_schema='private' and table_name='provider_doc_jobs' and column_name in ('poll_owner','poll_lease_until','submit_claimed_at')"),
        '3',
      )

      const buyer = await signIn('buyer1@samatva.local')
      const { data: ownDraft } = await buyer.client
        .from('request_drafts')
        .select('id, revision')
        .eq('id', '99999999-0016-4016-8016-000000000001')
        .single()
      assert.equal(ownDraft?.revision, 2)

      const { data: ownOrders } = await buyer.client
        .from('orders')
        .select('id, buyer_note')
        .eq('buyer_note', 'pre-upgrade-0016-order')
      assert.equal(ownOrders?.length, 1, 'Buyer must still see pre-upgrade order after 0017/0018')

      const kiran = await signIn('kiran@samatva.local')
      const { data: leakDraft } = await kiran.client
        .from('request_drafts')
        .select('id')
        .eq('id', '99999999-0016-4016-8016-000000000001')
        .maybeSingle()
      assert.equal(leakDraft, null, 'Other user must not see upgraded draft')
      const { data: leakOrders } = await kiran.client
        .from('orders')
        .select('id')
        .eq('buyer_note', 'pre-upgrade-0016-order')
      assert.equal(leakOrders?.length ?? 0, 0, 'Other user must not see buyer pre-upgrade order')
    })
    console.log(`\nPhase 7 upgrade check PASSED (${passed}/${passed})`)
    return
  }

  // Provision synthetic test server proof hash in disposable DB ONLY
  sql(`
    insert into private.provider_server_auth (id, secret_sha256)
    values (1, sha256(convert_to('${SERVER_PROOF}', 'UTF8')))
    on conflict (id) do update set secret_sha256 = excluded.secret_sha256, updated_at = now();
  `)

  const buyer = await signIn('buyer1@samatva.local')
  const kiran = await signIn('kiran@samatva.local')

  await check('1. All 14 trial slots disabled; Phase 7 ₹2.828 est & ₹5.00 cap; zero direct private grants', async () => {
    const raw = JSON.parse(
      sql(`
        select json_build_object(
          'count', count(*),
          'enabled', count(*) filter (where enabled = true),
          'est', sum(estimated_micro_inr) filter (where slot_code not in ('V1','V2','P1','P2','N1','A1','S1')),
          'cap', max(aggregate_cap_micro_inr)
        )::text from private.provider_trial_manifests
      `),
    )
    assert.equal(raw.count, 14)
    assert.equal(raw.enabled, 0)
    assert.equal(Number(raw.est), 2_828_000)
    assert.equal(Number(raw.cap), 5_000_000)
    const grants = sql(`
      select count(*) from information_schema.role_table_grants
      where table_schema = 'private'
        and table_name like 'provider_%'
        and grantee in ('anon', 'authenticated', 'PUBLIC')
    `)
    assert.equal(grants, '0')
  })

  await check('2. Direct authenticated RPC without server proof fails closed; non-operator blocked from operator summary', async () => {
    const noProof = await buyer.client.rpc('reserve_provider_trial', {
      p_server_proof: '',
      p_trial_id: 'plan-slot-a-stt',
      p_operation_key: 'p7-no-proof-key',
      p_input_digest: sha256('x'),
    })
    assert.ok(noProof.error && /FORBIDDEN_UNTRUSTED_CALLER/i.test(noProof.error.message))

    const badProof = await buyer.client.rpc('finalize_provider_reservation', {
      p_server_proof: 'wrong-proof-value-123456789012345',
      p_reservation_id: '00000000-0000-4000-a000-000000000001',
      p_status: 'succeeded',
      p_result_label: 'live_result',
    })
    assert.ok(badProof.error && /FORBIDDEN_UNTRUSTED_CALLER/i.test(badProof.error.message))

    const nonOp = await buyer.client.rpc('get_provider_operator_summary', {
      p_server_proof: SERVER_PROOF,
    })
    assert.ok(nonOp.error && /FORBIDDEN/i.test(nonOp.error.message), `Expected non-operator block, got ${nonOp.error?.message}`)

    // Grant buyer1 temporarily as operator ONLY inside disposable test to verify authorized read
    sql(`insert into private.provider_operators (user_id) values ('${buyer.user.id}') on conflict do nothing;`)
    const opOk = await buyer.client.rpc('get_provider_operator_summary', { p_server_proof: SERVER_PROOF })
    assert.equal(opOk.error, null)
    assert.equal(opOk.data.slots.length, 14)
    sql(`delete from private.provider_operators where user_id = '${buyer.user.id}';`)
  })

  await check('3. Concurrent workers contend for slot A -> 1 wins, 1 SLOT_CONSUMED; succeeded before dispatch blocked', async () => {
    sql(`
      update private.provider_trial_manifests
      set enabled = true, consumed = false, allowed_user_id = '${buyer.user.id}',
          allowed_workspace_org_id = null, allowed_acting_mode = 'personal',
          expires_at = now() + interval '10 minutes'
      where trial_id = 'plan-slot-a-stt';
    `)
    const digest = sha256('marathi-clip-12s')
    const [w1, w2] = await Promise.all([
      buyer.client.rpc('reserve_provider_trial', {
        p_server_proof: SERVER_PROOF,
        p_trial_id: 'plan-slot-a-stt',
        p_operation_key: 'p7-race-worker-1',
        p_workspace_org_id: null,
        p_acting_mode: 'personal',
        p_stage: 'transcribe',
        p_model: 'saaras:v4',
        p_input_digest: digest,
        p_unit_count: 10,
      }),
      buyer.client.rpc('reserve_provider_trial', {
        p_server_proof: SERVER_PROOF,
        p_trial_id: 'plan-slot-a-stt',
        p_operation_key: 'p7-race-worker-2',
        p_workspace_org_id: null,
        p_acting_mode: 'personal',
        p_stage: 'transcribe',
        p_model: 'saaras:v4',
        p_input_digest: digest,
        p_unit_count: 10,
      }),
    ])
    const okCount = [w1, w2].filter((r) => !r.error && r.data?.dispatch_permitted === true).length
    const failCount = [w1, w2].filter((r) => r.error && /SLOT_CONSUMED/i.test(r.error.message)).length
    assert.equal(okCount, 1)
    assert.equal(failCount, 1)

    const winner = !w1.error ? { key: 'p7-race-worker-1', data: w1.data } : { key: 'p7-race-worker-2', data: w2.data }
    const resvId = winner.data.reservation_id

    // Trying to finalize succeeded BEFORE mark_provider_dispatch_started MUST fail!
    const earlyFin = await buyer.client.rpc('finalize_provider_reservation', {
      p_server_proof: SERVER_PROOF,
      p_reservation_id: resvId,
      p_status: 'succeeded',
      p_result_label: 'live_result',
    })
    assert.ok(earlyFin.error && /INVALID_TRANSITION/i.test(earlyFin.error.message))

    const started = await buyer.client.rpc('mark_provider_dispatch_started', {
      p_server_proof: SERVER_PROOF,
      p_reservation_id: resvId,
    })
    assert.equal(started.error, null)
    assert.equal(started.data.ok, true)

    const fin = await buyer.client.rpc('finalize_provider_reservation', {
      p_server_proof: SERVER_PROOF,
      p_reservation_id: resvId,
      p_status: 'succeeded',
      p_result_label: 'live_result',
      p_safe_result_json: { transcript: 'synthetic ok', chars: 12 },
      p_http_status: 200,
      p_duration_ms: 420,
    })
    assert.equal(fin.error, null)

    // Restart replay reuses result with zero new dispatch
    const freshBuyer = await signIn('buyer1@samatva.local')
    const replay = await freshBuyer.client.rpc('reserve_provider_trial', {
      p_server_proof: SERVER_PROOF,
      p_trial_id: 'plan-slot-a-stt',
      p_operation_key: winner.key,
      p_workspace_org_id: null,
      p_acting_mode: 'personal',
      p_stage: 'transcribe',
      p_model: 'saaras:v4',
      p_input_digest: digest,
      p_unit_count: 10,
    })
    assert.equal(replay.data.reused, true)
    assert.equal(replay.data.dispatch_permitted, false)
    assert.equal(replay.data.result_label, 'reused_result')

    // Different digest fails
    const mismatch = await freshBuyer.client.rpc('reserve_provider_trial', {
      p_server_proof: SERVER_PROOF,
      p_trial_id: 'plan-slot-a-stt',
      p_operation_key: winner.key,
      p_workspace_org_id: null,
      p_acting_mode: 'personal',
      p_stage: 'transcribe',
      p_model: 'saaras:v4',
      p_input_digest: sha256('DIFFERENT'),
      p_unit_count: 10,
    })
    assert.ok(mismatch.error && /IDEMPOTENCY_PAYLOAD_MISMATCH/i.test(mismatch.error.message))

    // Other user sees 0 reservations via get_provider_my_usage()
    const kUsage = await kiran.client.rpc('get_provider_my_usage')
    assert.equal(kUsage.data.reservations.length, 0)
  })

  await check('3b. Visual and decision slots require proof, an exact binding and headroom in the existing ledger', async () => {
    const org = sql("select id from public.organizations where slug = 'kiran-stationery'")
    const target = { p_server_proof: SERVER_PROOF, p_trial_id: 'phase8-v2', p_workspace: org, p_mode: 'sell_retail' }
    const ready = async (account, request) => {
      const result = await account.client.rpc('provider_assist_ready', request)
      assert.equal(result.error, null)
      return result.data
    }
    assert.equal(await ready(kiran, target), false)
    assert.match((await kiran.client.rpc('provider_assist_ready', {...target, p_server_proof: ''})).error.message, /FORBIDDEN/)
    // Only local fixtures. Check eligibility and rejection without any provider dispatch.
    sql(`update private.provider_trial_manifests set environment = 'production', enabled = true,
          allowed_user_id = '${kiran.user.id}', allowed_workspace_org_id = '${org}', allowed_acting_mode = 'sell_retail',
          expires_at = now() + interval '10 minutes' where trial_id = 'phase8-v2';`)
    assert.equal(await ready(kiran, target), true)
    assert.equal(await ready(buyer, target), false)
    sql(`update private.provider_trial_manifests set consumed = true where trial_id = 'phase8-v2';`)
    assert.equal(await ready(kiran, target), false)
    sql(`update private.provider_trial_manifests set consumed = false, expires_at = now() - interval '1 minute' where trial_id = 'phase8-v2';`)
    assert.equal(await ready(kiran, target), false)
    assert.equal(await ready(kiran, {...target, p_mode:'procure'}), false)
    sql(`update private.provider_trial_manifests set expires_at = now() + interval '10 minutes', reserve_micro_inr = 5000000 where trial_id = 'phase8-v2';`)
    assert.equal(await ready(kiran, target), false)
    const attempt = await kiran.client.rpc('reserve_provider_trial', {
      p_server_proof: SERVER_PROOF, p_trial_id:'phase8-v2', p_operation_key:'phase8-budget-denied',
      p_workspace_org_id:org, p_acting_mode:'sell_retail', p_stage:'vision', p_model:'glm5.3-flash',
      p_input_digest:sha256('synthetic-image'), p_unit_count:1, p_output_unit_count:1200,
    })
    assert.match(attempt.error.message, /BUDGET_EXCEEDED/)
    const decision = await buyer.client.rpc('reserve_provider_trial', {
      p_server_proof: SERVER_PROOF, p_trial_id:'phase8-p1', p_operation_key:'phase8-disabled',
      p_stage:'decision', p_model:'sarvam-prism', p_input_digest:sha256('fixture'), p_unit_count:128,
    })
    assert.match(decision.error.message, /TRIAL_DISABLED/)
    sql(`update private.provider_trial_manifests set enabled=false, environment='local', reserve_micro_inr=500000,
         allowed_user_id=null, allowed_workspace_org_id=null, allowed_acting_mode=null, expires_at=null where trial_id='phase8-v2';`)
  })

  await check('4. Expired dispatch persists status=expired WITHOUT rolling back; unknown_outcome stays held', async () => {
    // Expire test on slot B2
    sql(`
      update private.provider_trial_manifests
      set enabled = true, consumed = false, allowed_user_id = '${buyer.user.id}',
          allowed_workspace_org_id = null, allowed_acting_mode = 'personal',
          expires_at = now() + interval '5 minutes'
      where trial_id = 'plan-slot-b2-tts';
    `)
    const b2 = await buyer.client.rpc('reserve_provider_trial', {
      p_server_proof: SERVER_PROOF,
      p_trial_id: 'plan-slot-b2-tts',
      p_operation_key: 'p7-expire-b2-key',
      p_workspace_org_id: null,
      p_acting_mode: 'personal',
      p_stage: 'speak',
      p_model: 'bulbul:v3',
      p_input_digest: sha256('short text'),
      p_unit_count: 10,
    })
    assert.equal(b2.error, null)
    sql(`update private.provider_trial_manifests set expires_at = now() - interval '1 minute' where trial_id = 'plan-slot-b2-tts';`)
    const exp = await buyer.client.rpc('mark_provider_dispatch_started', {
      p_server_proof: SERVER_PROOF,
      p_reservation_id: b2.data.reservation_id,
    })
    assert.equal(exp.error, null)
    assert.equal(exp.data.ok, false)
    assert.equal(exp.data.code, 'TRIAL_EXPIRED')
    const persistedStatus = sql(`select status from private.provider_reservations where id = '${b2.data.reservation_id}'`)
    assert.equal(persistedStatus, 'expired', 'Expired status MUST persist in DB, not roll back!')

    // unknown_outcome hold on B1
    sql(`
      update private.provider_trial_manifests
      set enabled = true, consumed = false, allowed_user_id = '${buyer.user.id}',
          allowed_workspace_org_id = null, allowed_acting_mode = 'personal',
          expires_at = now() + interval '10 minutes'
      where trial_id = 'plan-slot-b1-105b';
    `)
    const b1 = await buyer.client.rpc('reserve_provider_trial', {
      p_server_proof: SERVER_PROOF,
      p_trial_id: 'plan-slot-b1-105b',
      p_operation_key: 'p7-timeout-b1-key',
      p_workspace_org_id: null,
      p_acting_mode: 'personal',
      p_stage: 'interpret',
      p_model: 'sarvam-105b',
      p_input_digest: sha256('prompt-timeout'),
      p_unit_count: 500,
      p_output_unit_count: 200,
    })
    await buyer.client.rpc('mark_provider_dispatch_started', { p_server_proof: SERVER_PROOF, p_reservation_id: b1.data.reservation_id })
    await buyer.client.rpc('finalize_provider_reservation', {
      p_server_proof: SERVER_PROOF,
      p_reservation_id: b1.data.reservation_id,
      p_status: 'unknown_outcome',
      p_result_label: 'unavailable',
      p_error_code: 'TIMEOUT',
    })
    const revert = await buyer.client.rpc('finalize_provider_reservation', {
      p_server_proof: SERVER_PROOF,
      p_reservation_id: b1.data.reservation_id,
      p_status: 'failed',
      p_result_label: 'failed',
    })
    assert.equal(revert.data.preserved, true)
    assert.equal(revert.data.status, 'unknown_outcome')
  })

  await check('5. Durable doc job RPCs, poll cap (10), result read cap (1) & IMMUTABLE_LEDGER enforced', async () => {
    const kiranShopId = sql("select id from public.organizations where slug = 'kiran-stationery'")
    sql(`
      update private.provider_trial_manifests
      set enabled = true, consumed = false, allowed_user_id = '${kiran.user.id}',
          allowed_workspace_org_id = '${kiranShopId}', allowed_acting_mode = 'sell_retail',
          expires_at = now() + interval '10 minutes'
      where trial_id = 'plan-slot-c1-doc-mr';
    `)
    const fp = sha256('po-025-single-page')
    const r = await kiran.client.rpc('reserve_provider_trial', {
      p_server_proof: SERVER_PROOF,
      p_trial_id: 'plan-slot-c1-doc-mr',
      p_operation_key: 'p7-doc-poll-cap-key',
      p_workspace_org_id: kiranShopId,
      p_acting_mode: 'sell_retail',
      p_stage: 'document_extract',
      p_model: 'doc-ai-extract-basic',
      p_input_digest: fp,
      p_unit_count: 1,
    })
    assert.equal(r.error, null)
    const id = r.data.reservation_id

    const jobUp = await kiran.client.rpc('upsert_provider_doc_job', {
      p_server_proof: SERVER_PROOF,
      p_reservation_id: id,
      p_shop_org_id: kiranShopId,
      p_input_fingerprint: fp,
      p_provider_job_id: 'job_persisted_001',
      p_status: 'submitted',
      p_deadline_seconds: 55,
    })
    assert.equal(jobUp.error, null)
    const jobRead = await kiran.client.rpc('get_provider_doc_job_by_fingerprint', {
      p_server_proof: SERVER_PROOF,
      p_shop_org_id: kiranShopId,
      p_input_fingerprint: fp,
    })
    assert.equal(jobRead.data.provider_job_id, 'job_persisted_001')

    for (let i = 1; i <= 10; i++) {
      const p = await kiran.client.rpc('record_provider_poll', {
        p_server_proof: SERVER_PROOF,
        p_reservation_id: id,
        p_kind: 'poll',
        p_http_status: 200,
      })
      assert.equal(p.data.polls_used, i)
    }
    const p11 = await kiran.client.rpc('record_provider_poll', {
      p_server_proof: SERVER_PROOF,
      p_reservation_id: id,
      p_kind: 'poll',
      p_http_status: 200,
    })
    assert.ok(p11.error && /POLL_LIMIT_EXCEEDED/i.test(p11.error.message))

    const rr1 = await kiran.client.rpc('record_provider_poll', {
      p_server_proof: SERVER_PROOF,
      p_reservation_id: id,
      p_kind: 'result_read',
      p_http_status: 200,
    })
    assert.equal(rr1.error, null)
    const rr2 = await kiran.client.rpc('record_provider_poll', {
      p_server_proof: SERVER_PROOF,
      p_reservation_id: id,
      p_kind: 'result_read',
      p_http_status: 200,
    })
    assert.ok(rr2.error && /RESULT_READ_LIMIT_EXCEEDED/i.test(rr2.error.message))

    sqlExpectError(
      "update private.provider_attempt_events set event_kind = 'failed' where id = (select min(id) from private.provider_attempt_events)",
      /IMMUTABLE_LEDGER/i,
    )
    sqlExpectError(
      'delete from private.provider_attempt_events where id = (select min(id) from private.provider_attempt_events)',
      /IMMUTABLE_LEDGER/i,
    )
  })

  await check('6. Quantity-aware buyer availability (30 vs 18) & public service provider name RPC preserve privacy', async () => {
    const kiranShopId = sql("select id from public.organizations where slug = 'kiran-stationery'")
    const q30 = await buyer.client.rpc('check_offer_can_supply_qty', {
      p_items: [{ shop_org_id: kiranShopId, sku: 10, qty: 30 }],
    })
    assert.equal(q30.error, null)
    assert.equal(q30.data[0].can_supply, false, 'Kiran has 18 available so 30 must return false')
    assert.equal('on_hand' in q30.data[0], false, 'Exact stock balance must NEVER be exposed')

    const q10 = await buyer.client.rpc('check_offer_can_supply_qty', {
      p_items: [{ shop_org_id: kiranShopId, sku: 10, qty: 10 }],
    })
    assert.equal(q10.data[0].can_supply, true, 'Kiran has 18 available so 10 must return true')

    const binderyId = sql("select id from public.organizations where slug = 'pune-bindery-studio'")
    const pubSvc = await buyer.client.rpc('list_public_service_providers', { p_org_ids: [binderyId] })
    assert.equal(pubSvc.error, null)
    assert.equal(pubSvc.data[0].display_name, 'Pune Bindery Studio')
  })

  // Phase 7 Recheck (Findings 1 & 2): Real-DB overlapping route handlers + transient poll resume + immutability!
  await check('7. Real DB overlapping doc-extract handlers submit exactly once & protect job ID/lease', async () => {
    const kiranShopId = sql("select id from public.organizations where slug = 'kiran-stationery'")
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1])
    const storagePath = `${kiranShopId}/recheck-concurrent.png`
    const up = await kiran.client.storage.from('supplier-docs').upload(storagePath, new Blob([pngBytes], { type: 'image/png' }), { contentType: 'image/png', upsert: true })
    assert.equal(up.error, null, `Upload failed: ${up.error?.message}`)
    const docRpc = await kiran.client.rpc('save_supplier_document_draft', {
      p_shop_org_id: kiranShopId,
      p_doc_kind: 'purchase_order',
      p_language: 'en-IN',
      p_source_origin: 'manual',
      p_extracted_draft: { reference: '', total: null, rows: [{ name: '', size: '', quantity: null, rate: null }] },
      p_storage_path: storagePath,
      p_supplier_org_id: null,
      p_origin_label: 'recheck_concurrent',
      p_original_filename: 'recheck-concurrent.png',
      p_mime_type: 'image/png',
    })
    assert.equal(docRpc.error, null)
    const docId = String(docRpc.data.document_id)

    sql(`
      update private.provider_trial_manifests
      set enabled = true, consumed = false, allowed_user_id = '${kiran.user.id}',
          allowed_workspace_org_id = '${kiranShopId}', allowed_acting_mode = 'sell_retail',
          expires_at = now() + interval '10 minutes'
      where trial_id = 'plan-slot-c2-doc-en';
    `)

    const resStore = createSupabaseReservationStore(kiran.client, SERVER_PROOF)
    const rawJobStore = createSupabaseDocJobStore(kiran.client, SERVER_PROOF)
    assert.ok(resStore && rawJobStore)

    // Delay the first claim call so both handlers overlap cleanly against the REAL Postgres 0019 stack!
    let claimSeen = 0
    let releaseClaim
    let claimReady
    const gate = new Promise((r) => { releaseClaim = r })
    const ready = new Promise((r) => { claimReady = r })
    const delayedJobStore = {
      ...rawJobStore,
      async claim(params) {
        if (++claimSeen === 1) {
          claimReady()
          await gate
        } else {
          releaseClaim()
        }
        return rawJobStore.claim(params)
      },
    }

    let submits = 0
    let polls = 0
    let reads = 0
    const fakeTransport = async (r) => {
      if (r.method === 'POST') {
        submits += 1
        return Response.json({ job_id: `db-job-${submits}` })
      }
      if (r.url.endsWith('/status')) {
        polls += 1
        return Response.json({ status: 'completed' })
      }
      reads += 1
      return Response.json({
        status: 'completed',
        result: { reference: 'PO-DB-1', total: 600, rows: [{ name: 'Notebook', size: 'A5', quantity: 12, rate: 50 }] },
      })
    }
    const manifest = {
      trialId: 'plan-slot-c2-doc-en',
      slotCode: 'C2',
      environment: 'local',
      enabled: true,
      allowedUserId: kiran.user.id,
      allowedWorkspaceOrgId: kiranShopId,
      allowedActingMode: 'sell_retail',
      stage: 'document_extract',
      model: 'doc-ai-extract-basic',
      maxInputUnits: 1,
      maxOutputUnits: 0,
      maxAttempts: 1,
      maxPolls: 10,
      maxResultReads: 1,
      estimatedMicroInr: 1_000_000,
      reserveMicroInr: 1_500_000,
      aggregateCapMicroInr: AGGREGATE_RESERVE_CAP_MICRO_INR,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    }

    const callOnce = async (store) => {
      const fd = new FormData()
      fd.set('shopOrgId', kiranShopId)
      fd.set('docKind', 'purchase_order')
      fd.set('existingDocumentId', docId)
      const res = await handleMerchantDocExtractRequest(
        new Request('http://127.0.0.1:57321/api/merchant/documents/extract', {
          method: 'POST',
          headers: { 'content-length': '2048' },
          body: fd,
        }),
        {
          supabase: kiran.client,
          userId: kiran.user.id,
          shopOrgIds: new Set([kiranShopId]),
          reservationStore: resStore,
          docJobStore: store,
          manifest,
          transport: fakeTransport,
          operatorActivated: true,
          apiKey: 'fake-key-only',
          skipRateLimit: true,
        },
      )
      return { status: res.status, body: await res.json() }
    }

    const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
    try {
      delete process.env.SAMATVA_DISABLE_SARVAM
      const first = callOnce(delayedJobStore)
      await ready
      const timer = setTimeout(releaseClaim, 1000)
      const [r1, r2] = await Promise.all([first, callOnce(delayedJobStore)])
      clearTimeout(timer)
      const statuses = [r1.status, r2.status].sort()
      assert.deepEqual(statuses, [200, 503], `Expected [200, 503], got ${JSON.stringify([r1, r2])}`)
      const blocked = r1.status === 503 ? r1 : r2
      assert.equal(blocked.body.code, 'DISPATCH_IN_PROGRESS')
      assert.equal(submits, 1, `Expected 1 POST across real DB overlap, got ${submits}`)
      assert.equal(reads, 1, `Expected 1 result read, got ${reads}`)
      const winner = r1.status === 200 ? r1 : r2
      assert.equal(winner.body.providerProvenance, 'live_result')
      assert.equal(sql(`select status from private.provider_reservations where id = '${winner.body.reservationId}'`), 'succeeded')
      // Replay after success returns reused_result with zero extra calls!
      const replay = await callOnce(rawJobStore)
      assert.equal(replay.status, 200)
      assert.equal(replay.body.providerProvenance, 'reused_result')
      assert.equal(submits, 1)
      assert.equal(polls, 1)
      assert.equal(reads, 1)
    } finally {
      if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
      else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
    }
  })

  await check('8. Real DB transient poll drop resumes same job, enforces lease/immutability & blocks uncertain result read', async () => {
    const kiranShopId = sql("select id from public.organizations where slug = 'kiran-stationery'")
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2])
    const storagePath = `${kiranShopId}/recheck-resume.png`
    const up = await kiran.client.storage.from('supplier-docs').upload(storagePath, new Blob([pngBytes], { type: 'image/png' }), { contentType: 'image/png', upsert: true })
    assert.equal(up.error, null)
    const docRpc = await kiran.client.rpc('save_supplier_document_draft', {
      p_shop_org_id: kiranShopId,
      p_doc_kind: 'invoice',
      p_language: 'en-IN',
      p_source_origin: 'manual',
      p_extracted_draft: { reference: '', total: null, rows: [{ name: '', size: '', quantity: null, rate: null }] },
      p_storage_path: storagePath,
      p_supplier_org_id: null,
      p_origin_label: 'recheck_resume',
      p_original_filename: 'recheck-resume.png',
      p_mime_type: 'image/png',
    })
    assert.equal(docRpc.error, null)
    const docId = String(docRpc.data.document_id)

    sql(`
      insert into private.provider_trial_manifests (
        trial_id, slot_code, environment, enabled, allowed_user_id, allowed_workspace_org_id,
        allowed_acting_mode, stage, model, max_input_units, max_output_units, max_attempts,
        max_polls, max_result_reads, estimated_micro_inr, reserve_micro_inr, aggregate_cap_micro_inr, expires_at
      )
      values (
        'test-slot-c1-res', 'C1', 'local', true, '${kiran.user.id}', '${kiranShopId}',
        'sell_retail', 'document_extract', 'doc-ai-extract-basic', 1, 0, 1,
        10, 1, 1000000, 1500000, 5000000, now() + interval '10 minutes'
      )
      on conflict (trial_id) do update
      set enabled = true, consumed = false, expires_at = now() + interval '10 minutes';
    `)

    const resStore = createSupabaseReservationStore(kiran.client, SERVER_PROOF)
    const jobStore = createSupabaseDocJobStore(kiran.client, SERVER_PROOF)
    let submits = 0
    let polls = 0
    let reads = 0
    const fakeTransport = async (r) => {
      if (r.method === 'POST') {
        submits += 1
        return Response.json({ job_id: 'resume-db-job-1' })
      }
      if (r.url.endsWith('/status')) {
        polls += 1
        if (polls === 2) throw new Error('TRANSIENT_POLL_DROP_2')
        return Response.json({ status: polls >= 3 ? 'completed' : 'processing' })
      }
      reads += 1
      return Response.json({
        status: 'completed',
        result: { reference: 'INV-RES-1', total: 410, rows: [{ name: 'Notebook', size: '6-pack', quantity: 2, rate: 180 }] },
      })
    }
    const manifest = {
      trialId: 'test-slot-c1-res',
      slotCode: 'C1',
      environment: 'local',
      enabled: true,
      allowedUserId: kiran.user.id,
      allowedWorkspaceOrgId: kiranShopId,
      allowedActingMode: 'sell_retail',
      stage: 'document_extract',
      model: 'doc-ai-extract-basic',
      maxInputUnits: 1,
      maxOutputUnits: 0,
      maxAttempts: 1,
      maxPolls: 10,
      maxResultReads: 1,
      estimatedMicroInr: 1_000_000,
      reserveMicroInr: 1_500_000,
      aggregateCapMicroInr: AGGREGATE_RESERVE_CAP_MICRO_INR,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    }
    const callOnce = async () => {
      const fd = new FormData()
      fd.set('shopOrgId', kiranShopId)
      fd.set('docKind', 'invoice')
      fd.set('existingDocumentId', docId)
      const res = await handleMerchantDocExtractRequest(
        new Request('http://127.0.0.1:57321/api/merchant/documents/extract', {
          method: 'POST',
          headers: { 'content-length': '2048' },
          body: fd,
        }),
        {
          supabase: kiran.client,
          userId: kiran.user.id,
          shopOrgIds: new Set([kiranShopId]),
          reservationStore: resStore,
          docJobStore: jobStore,
          manifest,
          transport: fakeTransport,
          operatorActivated: true,
          apiKey: 'fake-key-only',
          skipRateLimit: true,
        },
      )
      return { status: res.status, body: await res.json() }
    }

    const prevDisable = process.env.SAMATVA_DISABLE_SARVAM
    try {
      delete process.env.SAMATVA_DISABLE_SARVAM
      // Attempt 1: poll 2 drops -> 502 EXTRACTION_FAILED, retryableResume=true, reservation stays 'dispatched', lease released!
      const a1 = await callOnce()
      assert.equal(a1.status, 502)
      assert.equal(a1.body.code, 'EXTRACTION_FAILED')
      assert.equal(a1.body.retryableResume, true)
      assert.equal(submits, 1)
      assert.equal(polls, 2)
      assert.equal(reads, 0)
      const row1 = JSON.parse(sql("select json_build_object('res_status', r.status, 'job_status', j.status, 'job_id', j.provider_job_id, 'owner', j.poll_owner, 'polls', j.polls_used, 'reads', j.result_reads_used, 'int_ev', (select count(*) from private.provider_attempt_events e where e.reservation_id = r.id and e.event_kind = 'poll_interrupted'))::text from private.provider_reservations r join private.provider_doc_jobs j on j.reservation_id = r.id where r.trial_id = 'test-slot-c1-res'"))
      assert.equal(row1.res_status, 'dispatched')
      assert.equal(row1.job_status, 'polling')
      assert.equal(row1.job_id, 'resume-db-job-1')
      assert.equal(row1.owner, null)
      assert.equal(row1.polls, 2)
      assert.equal(row1.reads, 0)
      assert.equal(row1.int_ev, 1)

      // Prove provider_job_id immutability and lease isolation at DB level!
      const resvId = sql("select id from private.provider_reservations where trial_id = 'test-slot-c1-res'")
      const claimW1 = await kiran.client.rpc('claim_provider_doc_job', {
        p_server_proof: SERVER_PROOF,
        p_reservation_id: resvId,
        p_shop_org_id: kiranShopId,
        p_document_id: docId,
        p_input_fingerprint: sql(`select input_fingerprint from private.provider_doc_jobs where reservation_id = '${resvId}'`),
        p_worker_id: '11111111-1111-4111-8111-aaaaaaaaaaaa',
        p_allow_submit: false,
      })
      assert.equal(claimW1.data.action, 'resume_poll')
      const claimW2 = await kiran.client.rpc('claim_provider_doc_job', {
        p_server_proof: SERVER_PROOF,
        p_reservation_id: resvId,
        p_shop_org_id: kiranShopId,
        p_document_id: docId,
        p_input_fingerprint: sql(`select input_fingerprint from private.provider_doc_jobs where reservation_id = '${resvId}'`),
        p_worker_id: '22222222-2222-4222-8222-bbbbbbbbbbbb',
        p_allow_submit: false,
      })
      assert.equal(claimW2.data.action, 'blocked')
      assert.equal(claimW2.data.code, 'POLL_IN_PROGRESS')
      const stealPoll = await kiran.client.rpc('record_provider_poll', {
        p_server_proof: SERVER_PROOF,
        p_reservation_id: resvId,
        p_kind: 'poll',
        p_worker_id: '22222222-2222-4222-8222-bbbbbbbbbbbb',
      })
      assert.ok(stealPoll.error && /FORBIDDEN/i.test(stealPoll.error.message))
      const replaceJobId = await kiran.client.rpc('update_provider_doc_job_state', {
        p_server_proof: SERVER_PROOF,
        p_reservation_id: resvId,
        p_worker_id: '11111111-1111-4111-8111-aaaaaaaaaaaa',
        p_status: 'polling',
        p_provider_job_id: 'attacker-different-job',
        p_release_lease: true,
      })
      assert.ok(replaceJobId.error && /JOB_ID_IMMUTABLE/i.test(replaceJobId.error.message))
      // Release lease cleanly so Attempt 2 resumes via the real handler!
      await kiran.client.rpc('update_provider_doc_job_state', {
        p_server_proof: SERVER_PROOF,
        p_reservation_id: resvId,
        p_worker_id: '11111111-1111-4111-8111-aaaaaaaaaaaa',
        p_status: 'polling',
        p_release_lease: true,
      })

      // Attempt 2: resumes SAME job -> poll 3 completes -> 1 result read -> 200 live_result!
      const a2 = await callOnce()
      assert.equal(a2.status, 200)
      assert.equal(a2.body.providerProvenance, 'live_result')
      assert.equal(submits, 1)
      assert.equal(polls, 3)
      assert.equal(reads, 1)
      assert.equal(sql(`select status from private.provider_reservations where id = '${resvId}'`), 'succeeded')

      // Attempt 3: replays cached result without hitting transport!
      const a3 = await callOnce()
      assert.equal(a3.status, 200)
      assert.equal(a3.body.providerProvenance, 'reused_result')
      assert.equal(submits, 1)
      assert.equal(polls, 3)
      assert.equal(reads, 1)
    } finally {
      if (prevDisable === undefined) delete process.env.SAMATVA_DISABLE_SARVAM
      else process.env.SAMATVA_DISABLE_SARVAM = prevDisable
    }
  })

  // Confirm nonempty provider ledger counts exist for PG17 restore verification immediately afterwards!
  await check('9. Nonempty provider reservations, events & doc_jobs ready for restore verification', async () => {
    const cnt = JSON.parse(
      sql(`
        select json_build_object(
          'reservations', (select count(*) from private.provider_reservations),
          'events', (select count(*) from private.provider_attempt_events),
          'doc_jobs', (select count(*) from private.provider_doc_jobs)
        )::text
      `),
    )
    assert.ok(cnt.reservations >= 6 && cnt.events >= 25 && cnt.doc_jobs >= 3, JSON.stringify(cnt))
    console.log('   Populated provider ledger:', JSON.stringify(cnt))
  })

  console.log(`\nPhase 7 DB & Metering Hardening verification PASSED (${passed}/${passed})`)
}

main().catch((err) => {
  console.error('\nPhase 7 DB verification FAILED:', err)
  process.exit(1)
})
