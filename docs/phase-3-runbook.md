# SAMATVA Phase 3 Operations Runbook

## Local development startup

1. Start Docker/Colima (`colima start`).
2. Start local Supabase (isolated ports `54321–54324`, Postgres 17 on `54322`; does not touch host Postgres on `5432`):
   ```sh
   npx supabase start
   ```
3. Copy `.env.example` to a local env file (do not commit credentials or overwrite an existing `.env.local`). Populate `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from `npx supabase status`, set `NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000`, and keep `SAMATVA_DISABLE_SARVAM=1` during Phase 3 testing.
4. Apply forward migrations cleanly without resetting existing data:
   ```sh
   npx supabase migration up --local
   ```
   (For a brand-new empty local database only, run `npx supabase db reset`.)
5. Build and run with `SAMATVA_DISABLE_SARVAM=1`:
   ```sh
   node scripts/build-local.mjs
   node scripts/start-local-server.mjs
   ```
6. Local URLs (canonical origin `http://127.0.0.1:3000`; `localhost:3000` GET navigations redirect to `127.0.0.1:3000` so cookies and PKCE verifiers share one host):
   - Sample mode (offline `localStorage` demo): `http://127.0.0.1:3000/`
   - Connected buyer market: `http://127.0.0.1:3000/market`
   - Merchant workspace: `http://127.0.0.1:3000/merchant`
   - Supplier workspace: `http://127.0.0.1:3000/supplier`
   - Local Mailpit inbox (email verification & password recovery): `http://127.0.0.1:54324`
   - Supabase Studio: `http://127.0.0.1:54323`

## Migration & rollback procedure

- Forward migrations live in `supabase/migrations/0001_phase3a_identity_catalog.sql` through `0013_catalog_drafts.sql`.
- Apply pending migrations in order without resetting existing data. Never reset an active database to apply a new change. Apply additive forward migrations (`supabase migration up --local`) after rehearsing on a disposable clone database.
- Rollback strategy:
  1. Take a pre-deploy logical backup using the privileged administration role (`supabase_admin` locally; equivalent superuser/managed backup role on hosted Postgres).
  2. Deploy schema changes additively before removing old columns or RPC signatures.
  3. If a release fails after migration, revert the application deployment first, then restore the pre-migration dump into a clean database with `--exit-on-error`. Never run destructive `DROP` scripts on active ledgers (`inventory_movements`, `claim_audit_events`, `audit_events`).

## Backup & restore rehearsal (Postgres 17, fail-fast)

Host Homebrew `pg_dump` (v14.20) cannot dump the Postgres 17.12 container. Use the matching Postgres 17 binaries inside `supabase_db_SAMATVA` as **`supabase_admin`** (non-superuser `postgres` cannot restore platform-managed `log_min_messages` GUCs or the `secrets` table). **Do not** mask errors with `|| true`, and **do not** strip ACLs/owners when verifying permission equivalence:

```sh
# Automated fail-fast rehearsal (verifies counts, RLS flags, revoked direct writes, RLS isolation, and IMMUTABLE_LEDGER):
node scripts/verify-restore.mjs

# Manual equivalent:
docker exec supabase_db_SAMATVA pg_dump -U supabase_admin -d postgres --format=custom --file /tmp/samatva-backup.dump
docker exec supabase_db_SAMATVA psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE samatva_restore_check TEMPLATE template0;"
docker exec supabase_db_SAMATVA pg_restore -U supabase_admin -d samatva_restore_check --exit-on-error /tmp/samatva-backup.dump
docker exec supabase_db_SAMATVA psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE samatva_restore_check;"
docker exec supabase_db_SAMATVA rm -f /tmp/samatva-backup.dump
```

Supported backup scope: full logical dump of the local `postgres` database (covering `public`, `auth`, `storage`, and platform schemas) restored into a clean Postgres 17 instance with `--exit-on-error`. For hosted Supabase, rely on managed PITR/automated backups and confirm restored roles, grants, and Storage objects before cutover.

## Unit tests under `SAMATVA_DISABLE_SARVAM=1`

```sh
SAMATVA_DISABLE_SARVAM=1 npm test
```

The production guard inside `lib/sarvam.ts` and `lib/document.ts` remains active whenever `SAMATVA_DISABLE_SARVAM=1`. The three mocked-transport contract tests in `tests/market.test.ts` isolate `process.env.SAMATVA_DISABLE_SARVAM` only around their fake `globalThis.fetch` mock, while `tests/phase3-validation.test.ts` separately verifies the guard throws before `fetch`.

## Production deployment requirements (not verified in local prototype)

- Managed Postgres 17 with automated PITR daily backups and encrypted volumes.
- Enforce HTTPS/TLS everywhere and add `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` at the edge/proxy.
- Configure a verified transactional SMTP provider (SPF, DKIM, DMARC) for email confirmation and password recovery.
- Restrict `auth.additional_redirect_urls` and `NEXT_PUBLIC_SITE_URL` to exact production origins.
- Set a strong random `RATE_LIMIT_SALT` and back rate limiting with Redis/Upstash or Postgres scheduled cleanup so multi-instance limits stay synchronized.
- Enable Supabase Auth CAPTCHA (Turnstile/hCaptcha) and stricter email/login rate limits.
- Keep `SAMATVA_DISABLE_SARVAM=1` in staging/CI; enable live Sarvam only behind authenticated quotas and spend caps.
- Configure alerts on `/api/health` returning `503`, elevated `409` (`INSUFFICIENT_STOCK`, `SLOT_FULL`, `IDEMPOTENCY_PAYLOAD_MISMATCH`, `QUOTE_CHANGED`), `403` cross-tenant attempts, `429` rate-limit hits, `23514` constraint errors, and unresolved `supplier_claims` or `held_stock_items`.
- Redact logs: never log `Authorization`, cookies, passwords, API keys, reset links, or raw buyer notes/PII.
