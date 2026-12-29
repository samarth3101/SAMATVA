import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

// Fail-fast PostgreSQL 17 backup & restore verification against a disposable database.
// Uses the local superuser administration role (`supabase_admin`) so platform-managed
// schemas (auth, storage, secrets, GUCs) restore cleanly with `--exit-on-error` and NO `--no-acl`/`--no-owner` stripping.
const container = process.env.SAMATVA_DB_CONTAINER || 'supabase_db_SAMATVA'
const tempDb = `samatva_restore_${Date.now()}`
const dumpPath = `/tmp/${tempDb}.dump`

function dockerExec(args) {
  return execFileSync('docker', ['exec', container, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function query(db, sql) {
  return dockerExec(['psql', '-U', 'supabase_admin', '-d', db, '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql])
}

try {
  console.log(`Creating custom-format PG17 backup from ${container} as supabase_admin…`)
  dockerExec([
    'pg_dump',
    '-U', 'supabase_admin',
    '-d', 'postgres',
    // pg_cron is tied to the cluster's scheduler database. A recovery test
    // in another database must never activate a second copy of its jobs.
    '--exclude-extension=pg_cron', '--exclude-schema=cron',
    '--format=custom',
    '--file', dumpPath,
  ])

  dockerExec([
    'psql', '-U', 'supabase_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
    '-c', `CREATE DATABASE ${tempDb} TEMPLATE template0;`,
  ])

  console.log(`Restoring into disposable DB ${tempDb} with --exit-on-error (preserving owners & ACLs)…`)
  dockerExec([
    'pg_restore',
    '-U', 'supabase_admin',
    '-d', tempDb,
    '--exit-on-error',
    dumpPath,
  ])

  // 1. Compare exact business row counts & balances (including private provider ledger if present!)
  const hasProviderTables = query(
    tempDb,
    `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'private' AND table_name = 'provider_reservations';`,
  )
  const providerFragment =
    hasProviderTables === '1'
      ? `,
      'provider_reservations', (SELECT count(*) FROM private.provider_reservations),
      'provider_attempt_events', (SELECT count(*) FROM private.provider_attempt_events),
      'provider_doc_jobs', (SELECT count(*) FROM private.provider_doc_jobs)`
      : ''
  const marketFragment = query('postgres', "select to_regclass('private.capacity_bookings') is not null") === 't'
    ? `,
      'confirmed_paise', (select coalesce(sum(total),0) from private.capacity_bookings where status='confirmed'),
      'capacity_lines', (select count(*) from private.capacity_lines),
      'bookings', (select count(*) from private.capacity_bookings),
      'events', (select count(*) from private.market_events),
      'public_labels', (select count(*) from public.market_labels),
      'command_results', (select count(*) from private.market_commands),
      'delivered_updates', (select count(*) from private.booking_updates),
      'queued_events', (select count(*) from private.market_events where delivered is null)`
    : ''
  const countSql = `
    SELECT json_build_object(
      'orders', (SELECT count(*) FROM public.orders),
      'movements', (SELECT count(*) FROM public.inventory_movements),
      'claims', (SELECT count(*) FROM public.supplier_claims),
      'invoices', (SELECT count(*) FROM public.supplier_invoices),
      'receipts', (SELECT count(*) FROM public.receipt_events),
      'drafts', (SELECT count(*) FROM public.receipt_drafts),
      'held', (SELECT count(*) FROM public.held_stock_items),
      'memberships', (SELECT count(*) FROM public.memberships),
      'stock_rows', (SELECT count(*) FROM public.stock_balances),
      'auth_users', (SELECT count(*) FROM auth.users)${providerFragment}${marketFragment}
    )::text;
  `
  const srcCounts = JSON.parse(query('postgres', countSql))
  const dstCounts = JSON.parse(query(tempDb, countSql))
  assert.deepEqual(dstCounts, srcCounts, 'Restored row counts must match source exactly')
  console.log('PASS · Row counts match identically:', JSON.stringify(dstCounts))

  // 2. Verify RLS enabled on every public table
  const unguarded = query(
    tempDb,
    `SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND rowsecurity = false;`,
  )
  assert.equal(unguarded, '0', 'All public tables must have RLS enabled after restore')
  console.log('PASS · RLS enabled on every public table after restore')

  // 3. Verify direct write grants remain revoked for anon/authenticated on protected tables
  const badGrants = query(
    tempDb,
    `SELECT count(*) FROM information_schema.role_table_grants
     WHERE table_schema = 'public'
       AND grantee IN ('anon', 'authenticated')
       AND table_name IN ('stock_balances', 'orders', 'memberships', 'inventory_movements', 'receipt_drafts', 'held_stock_items')
       AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE');`,
  )
  assert.equal(badGrants, '0', 'Protected tables must not grant direct writes to anon/authenticated')
  console.log('PASS · Protected table write grants remain revoked after restore')

  // 4. Verify live RLS isolation inside a rolled-back transaction as Asha
  const rlsProbeLines = query(
    tempDb,
    `BEGIN;
     SET LOCAL ROLE authenticated;
     SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000011","role":"authenticated"}', true);
     SELECT (SELECT count(*) FROM public.stock_balances WHERE shop_org_id = '10000000-0000-4000-a000-000000000001') || ':' ||
            (SELECT count(*) FROM public.stock_balances WHERE shop_org_id = '10000000-0000-4000-a000-000000000002');
     ROLLBACK;`,
  )
    .split('\n')
    .map((l) => l.trim())
  const rlsProbe = rlsProbeLines.find((l) => /^\d+:\d+$/.test(l))
  assert.equal(rlsProbe, '10:0', `Expected own=10, other=0 under Asha RLS in restored DB, got ${rlsProbe}`)
  console.log('PASS · Authenticated RLS isolation verified in restored DB (own=10, other=0)')

  // 5. Verify direct inventory_movements DELETE still raises IMMUTABLE_LEDGER
  let ledgerErr = ''
  try {
    query(tempDb, 'DELETE FROM public.inventory_movements;')
  } catch (e) {
    ledgerErr = String(e.stderr || e.message)
  }
  assert.match(ledgerErr, /IMMUTABLE_LEDGER/, 'Restored DB must preserve immutable movement trigger')
  if (hasProviderTables === '1' && Number(dstCounts.provider_attempt_events) > 0) {
    let provErr = ''
    try {
      query(tempDb, 'DELETE FROM private.provider_attempt_events;')
    } catch (e) {
      provErr = String(e.stderr || e.message)
    }
    assert.match(provErr, /IMMUTABLE_LEDGER/, 'Restored DB must preserve immutable provider_attempt_events trigger')
  }
  console.log('PASS · IMMUTABLE_LEDGER trigger preserved in restored DB')
} finally {
  try {
    dockerExec(['psql', '-U', 'supabase_admin', '-d', 'postgres', '-c', `DROP DATABASE IF EXISTS ${tempDb};`])
  } catch {
    // Best-effort cleanup
  }
  try {
    dockerExec(['rm', '-f', dumpPath])
  } catch {
    // Best-effort cleanup
  }
}
