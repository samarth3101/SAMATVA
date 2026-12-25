# SAMATVA · Phase 3 Implementation Report

**Branch:** `phase-3` (branched from baseline commit `8d0a3a8`)\
**Date:** 2026-12-25\
**Scope:** Phases 3A, 3B, 3C, and 3D implemented and verified locally against isolated Supabase Auth, PostgreSQL 17, Storage, Mailpit, and private Realtime Broadcast. No commits pushed, no external deployments performed, and **zero live Sarvam API calls made**.

---

## 1. Honest Stage Completion Status

| Stage | Status | Evidence Summary |
| --- | --- | --- |
| **3A — Auth & database boundaries** | **Complete (local)** | Isolated Supabase stack (`54321–54324`), 4 migrations, deterministic synthetic seed (2 buyers, 2 independent shopkeepers, 2 independent suppliers + Peth Fresh comparison shop), email confirmation & password recovery via Mailpit, session refresh via Next.js 16 `proxy.ts`, RLS enabled on all exposed tables + `realtime.messages`, strict caller checks, member revocation tested. |
| **3B — Inventory & transactions** | **Complete (local)** | Server-authoritative integer-paise quotes & checkout, stock reservations on acceptance only, `NeedsConfirmation` material term change flow, append-only `inventory_movements` ledger, scoped idempotency store with payload hashing, row locking in deterministic `sku ASC` order, real concurrent last-pack and last-slot race tests passing. |
| **3C — Connected ecosystem & realtime** | **Complete (local)** | Independent `/market`, `/merchant`, and `/supplier` dashboards sharing SAMATVA's design system; PO/invoice/receipt/discrepancy/claim/allocation/audit schema; atomic mixed replacement+new restock closing Scenario 3 cleanly to 23 oil bottles; private Realtime Broadcast with topic RLS verified across 3 independent Chromium browser contexts with zero manual refresh. |
| **3D — Hardening & verification** | **Complete (local; not prod-verified)** | Zod validation, same-origin CSRF checks, bounded in-process + DB-backed rate limits, security headers, secret scan (0 findings, 0 `service_role` in `app/` or `lib/`), PG17 `pg_dump`/`pg_restore` rehearsal, full Supabase stop/start persistence verification, 35/35 unit tests, 13/13 integration checks, 10/10 browser checks, `tsc --noEmit`, and production `next build` passing. Hosted production readiness remains unverified (see Section 12). |

---

## 2. Summary of Implementation & Architecture Changes

SAMATVA remains a modular Next.js 16.5.3 App Router monolith with strict TypeScript, now backed by Supabase Auth and PostgreSQL 17 for connected workflows while preserving the original offline `localStorage` demo intact.

### Key Architectural Shifts
- **Strict mode separation:** `/` remains the labelled **Sample mode** (`localStorage` demo, role toggle, Reset demo, guided Ravi Traders walkthrough, all four Sarvam client integrations preserved). Connected routes (`/login`, `/register`, `/forgot-password`, `/reset-password`, `/market`, `/merchant`, `/supplier`, `/onboarding`, `/account`) never fall back to `localStorage` and render a visible `ServiceUnavailable` screen if Supabase is unconfigured or unreachable.
- **Zero `service_role` in application request paths:** Every Server Component, Route Handler, and Server Action builds a caller-scoped `@supabase/ssr` client using the public/anon key and session cookies, so PostgreSQL RLS and `SECURITY DEFINER` RPC caller checks run natively on every request.
- **Next.js 16 `proxy.ts` + Data Access Layer (`lib/dal.ts`):** `proxy.ts` refreshes tokens and validates JWT claims via `getClaims()` for fast gating on protected prefixes (`/market`, `/merchant`, `/supplier`, `/onboarding`, `/account`). Every Server Component and Route Handler additionally verifies the live session with `supabase.auth.getUser()` to catch global sign-outs and revoked sessions immediately.
- **Projection boundary for buyers:** Buyers never read `stock_balances` or `shop_offers` directly. Trigger-maintained `shop_availability_projection` exposes only retail prices and coarse availability bands (`out_of_stock`, `low_stock`, `in_stock`) plus freshness timestamps.
- **Zero live Sarvam calls:** Added `SAMATVA_DISABLE_SARVAM=1` hard guard in `lib/config.ts`, `lib/sarvam.ts`, `lib/document.ts`, `app/api/voice/route.ts`, and `app/api/document/route.ts`. Simulated fixtures are visibly labelled separately from live provider routes.
- **Preserved design language:** Connected views reuse Fraunces + DM Sans, forest/parchment CSS variables, `Produce` SVG illustrations, and pill navigation in `app/connected.css`. Responsive tables use `@container` stacked layouts and accessible keyboard-focusable scroll regions.

---

## 3. Complete List of Modified and Created Files

### Modified files (11)
- `.env.example` — Added placeholder env vars for Supabase, site URL, `SAMATVA_DISABLE_SARVAM=1`, and rate-limit salt.
- `app/api/document/route.ts` — Added `SAMATVA_DISABLE_SARVAM=1` 503 guard, `no-store` headers, tightened local origin check, and `checkRateLimit`.
- `app/api/voice/route.ts` — Added `SAMATVA_DISABLE_SARVAM=1` 503 guard, `no-store` headers, file size cap, tightened local origin check, and `checkRateLimit`.
- `app/layout.tsx` — Imported `app/connected.css`.
- `app/market.tsx` — Added `Connected mode →` link separating Sample mode from connected routes.
- `app/page.tsx` — Replaced raw key check with `isSarvamEnabled()`.
- `lib/document.ts` — Added `SAMATVA_DISABLE_SARVAM=1` guard inside `extract()`.
- `lib/sarvam.ts` — Added `SAMATVA_DISABLE_SARVAM=1` guard inside `sarvam()`.
- `next.config.ts` — Added `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, and `X-DNS-Prefetch-Control` headers.
- `package.json` — Added `@supabase/supabase-js`, `@supabase/ssr`, `zod`, `server-only`, devDependencies `supabase` (`3.8.0`) and `playwright-core`, and scripts `test:integration`, `test:browser`, `security:scan`.
- `package-lock.json` — Lockfile update for pinned dependencies.

### Created files (61)
- **Supabase config, migrations & seeds:** `supabase/.gitignore`, `supabase/README.md`, `supabase/config.jsonc`, `supabase/seed.sql`, `supabase/migrations/0001_phase3a_identity_catalog.sql`, `supabase/migrations/0002_phase3b_inventory_orders.sql`, `supabase/migrations/0003_phase3c_procurement_realtime.sql`, `supabase/migrations/0004_phase3d_hardening_rate_limits.sql`
- **Next.js proxy & server helpers:** `proxy.ts`, `lib/config.ts`, `lib/dal.ts`, `lib/http.ts`, `lib/rate-limit.ts`, `lib/types.ts`, `lib/validation.ts`, `lib/supabase/client.ts`, `lib/supabase/proxy.ts`, `lib/supabase/realtime.ts`, `lib/supabase/server.ts`
- **Auth actions & routes:** `app/actions/auth.ts`, `app/auth/callback/route.ts`, `app/auth/confirm/route.ts`, `app/login/page.tsx`, `app/register/page.tsx`, `app/forgot-password/page.tsx`, `app/reset-password/page.tsx`
- **Connected UI & pages:** `app/connected.css`, `app/components/auth-forms.tsx`, `app/components/buyer-dashboard.tsx`, `app/components/connected-shell.tsx`, `app/components/merchant-dashboard.tsx`, `app/components/onboarding-form.tsx`, `app/components/service-unavailable.tsx`, `app/components/supplier-dashboard.tsx`, `app/market/page.tsx`, `app/merchant/page.tsx`, `app/supplier/page.tsx`, `app/onboarding/page.tsx`, `app/account/page.tsx`
- **API Route Handlers:** `app/api/health/route.ts`, `app/api/buyer/state/route.ts`, `app/api/buyer/quotes/route.ts`, `app/api/buyer/orders/route.ts`, `app/api/orders/[id]/transition/route.ts`, `app/api/merchant/workspace/route.ts`, `app/api/merchant/slots/route.ts`, `app/api/merchant/receipts/confirm/route.ts`, `app/api/merchant/documents/draft/route.ts`, `app/api/merchant/claims/share/route.ts`, `app/api/merchant/claims/arrival/route.ts`, `app/api/merchant/claims/mixed-restock/route.ts`, `app/api/supplier/workspace/route.ts`, `app/api/supplier/claims/reply/route.ts`, `app/api/workspaces/route.ts`, `app/api/workspaces/members/route.ts`
- **Tests, verification scripts & docs:** `tests/phase3-validation.test.ts`, `scripts/build-local.mjs`, `scripts/start-local-server.mjs`, `scripts/scan-secrets.mjs`, `scripts/verify-db-and-transactions.mjs`, `scripts/verify-browser.mjs`, `docs/phase-3-runbook.md` (plus this report `docs/phase-3-report.md`).

---

## 4. Database Schema & Relationships

- **Identity & tenancy (`0001`):** `profiles` (1:1 `auth.users`, no role column) · `organizations` (`shop` | `supplier`) · `memberships` (unique `(organization_id, user_id)`, `owner` | `manager` | `staff`, `active` | `revoked`) · `shops` · `suppliers` · `shop_supplier_links` (`active` | `paused` | `closed`).
- **Catalogue & stock (`0001`):** `catalog_variants` (SKUs 0–9, English/Marathi/Hindi labels) · `shop_offers` (retail price in integer paise; never wholesale) · `stock_balances` (`on_hand`, `reserved`, `held`, `version`, CHECK `on_hand - reserved - held >= 0`) · `shop_availability_projection` (trigger-maintained authenticated buyer projection exposing coarse bands only).
- **Orders & ledger (`0002`):** `delivery_slots` (CHECK `reserved_count + seed_peer_count <= capacity`) · `orders` (integer paise, `status`, `version`) · `order_lines` (immutable pack & price snapshots) · `stock_reservations` (unique `(order_id, sku)`, `active` | `consumed` | `released`) · `inventory_movements` (append-only via `BEFORE UPDATE OR DELETE` trigger, generated `available_after`) · `command_results` (unique `(actor_user_id, scope_id, action, idempotency_key)` with SHA-256 `payload_hash`).
- **Procurement & claims (`0003`):** `purchase_orders` / `purchase_order_lines` · `supplier_documents` (untrusted extraction drafts; never create stock) · `supplier_invoices` (unique `(shop_org_id, supplier_key, invoice_key)`) / `supplier_invoice_lines` · `receipt_events` / `receipt_lines` (`physical_qty` nullable so unknown differs from `0`) · `supplier_claims` (generated `value_due_paise = outstanding_qty * unit_rate_paise`) · `claim_allocations` · `claim_audit_events` (append-only).
- **Hardening (`0004`):** `rate_limits` (RLS enabled, no direct grants) · `audit_events` (append-only, owner/manager SELECT only) · org-kind validation triggers · `alter default privileges` revoking default public/anon access.

All money values are stored in integer paise; all pack quantities are nonnegative whole integers.

---

## 5. Authentication & Permission Matrix

- Every user signs up as a plain buyer profile via trigger `private.handle_new_user()`, which ignores any role/org/permission fields in `raw_user_meta_data`.
- Email confirmations are enabled locally (`enable_confirmations: true`) using Mailpit (`http://127.0.0.1:54324`).
- Creating a business workspace (`create_business_workspace`) requires confirmed email and only creates a **new** isolated organization; users cannot grant themselves membership in existing businesses.
- Direct `INSERT`/`UPDATE`/`DELETE` grants are revoked on business tables; all mutations go through `SECURITY DEFINER` RPCs with `SET search_path = ''` and explicit caller + membership checks.

| Resource / Action | Unauthenticated | Buyer | Shop Member (own) | Shop Member (other) | Supplier (linked) | Supplier (unrelated) |
| --- | --- | --- | --- | --- | --- | --- |
| `catalog_variants` & `shop_availability_projection` | Denied | Read (coarse band) | Read | Read | Read (no raw stock) | Read (no raw stock) |
| `stock_balances`, `shop_offers`, `delivery_slots`, `inventory_movements` | Denied | Denied | Read (own shop) | Denied | Denied | Denied |
| `orders` / `order_lines` | Denied | Own only | Own shop only | Denied | Denied | Denied |
| `supplier_documents`, `receipt_events`, `receipt_lines` | Denied | Denied | Own shop only | Denied | Denied | Denied |
| `purchase_orders`, `supplier_invoices`, `supplier_claims` | Denied | Denied | Own shop only | Denied | **Shared rows only** | Denied |
| `transition_order` | Denied | `cancel` (`Requested`/`NeedsConfirmation`), `confirm_terms` | `accept`, `ready`, `handoff`, `decline`, `cancel` | Denied | Denied | Denied |
| `confirm_delivery_receipt` / `confirm_mixed_restock` | Denied | Denied | Yes | Denied | Denied | Denied |
| `supplier_reply_to_claim` | Denied | Denied | Denied | Denied | Shared claims only | Denied |
| `manage_org_membership` | Denied | Denied | Owner only (own org) | Denied | Owner only (own org) | Denied |
| Private Realtime `shop:<id>` / `supplier:<id>` / `buyer:<id>` | Denied | Own `buyer:<id>` | Own `shop:<id>` | Denied | Own `supplier:<id>` | Denied |

---

## 6. Migration & Seed Instructions

```sh
npx supabase start        # Starts isolated local stack (Postgres 17 on 54322; host 5432 untouched)
npx supabase db reset     # Replays migrations 0001–0004 and loads supabase/seed.sql
```

Deterministic synthetic seed fixtures (`supabase/seed.sql`):
- **2 buyers:** `buyer1@samatva.local`, `buyer2@samatva.local`
- **2 independent shopkeepers:** `asha@samatva.local` → Asha Kirana, `ravi@samatva.local` → Ravi Stores
- **2 independent suppliers:** `sahyadri@samatva.local` → Sahyadri Traders (linked to Asha only), `deccan@samatva.local` → Deccan Wholesale (linked to Ravi only)
- **3rd catalogue comparison shop:** Peth Fresh (missing paneer, matching `lib/market.ts` parity)
- **No passwords or API keys are printed in this report.** See `supabase/seed.sql` for local-only synthetic fixture definitions.

---

## 7. Realtime Architecture

- Uses **private Supabase Realtime Broadcast** (`config: { private: true }`) authorized via RLS policy `samatva_realtime_read_private` on `realtime.messages` (`rowsecurity = true` verified).
- Topics: `shop:<shop_org_id>`, `supplier:<supplier_org_id>`, `buyer:<user_id>`, and `catalog:public` (authenticated only).
- Post-commit triggers emit **minimal identifiers and versions only** (`{ entity, id, version }` or `{ entity, shop_org_id, sku, version }`) via `realtime.send(..., true)` — raw stock, buyer PII, and wholesale prices are never broadcast.
- `usePrivateRealtimeSync` (`lib/supabase/realtime.ts`) deduplicates stale versions, refetches authorized server data on event/reconnect/`online`/`focus`/`visibilitychange`, and removes channels on topic change or unmount.

---

## 8. Inventory Transaction Guarantees

- **Hard DB invariants:** `stock_balances` enforces `on_hand >= 0`, `reserved >= 0`, `held >= 0`, and `on_hand - reserved - held >= 0`. `delivery_slots` enforces `reserved_count + seed_peer_count <= capacity`.
- **Consistent lock ordering:** `transition_order` locks `orders` → `delivery_slots` → `stock_balances (sku ASC)` → `stock_reservations` to prevent deadlocks and partial reservations.
- **Scoped idempotency:** `private.check_idempotency` acquires `pg_advisory_xact_lock` on `(actor, scope, action, key)`, returning the stored result on exact payload match and raising `IDEMPOTENCY_PAYLOAD_MISMATCH` (`409`) on payload conflict.
- **Immutable auditability:** `inventory_movements`, `claim_audit_events`, and `audit_events` block `UPDATE` and `DELETE` via trigger `private.forbid_ledger_mutation()`.
- **Scenario 3 reconciliation:** `confirm_mixed_restock` atomically allocates the full outstanding replacement (`2` bottles) to close `ST-118` once (`+2 replacement_received`), creates `PO-026`/`ST-119` billing only the `12` newly ordered bottles (`180000` paise = ₹1,800, `+12 receipt_confirmed`), yielding `23` available after the 1-bottle sale from `10`.

---

## 9. Test Commands & Actual Results

All runs executed on `phase-3` with `SAMATVA_DISABLE_SARVAM=1` and **zero live Sarvam calls**:

| Command | Result | Details |
| --- | --- | --- |
| `npm run typecheck` | **PASS** | `tsc --noEmit` exited `0` (0 errors). |
| `npm test` | **PASS** | `35/35` unit tests passed (`249.8 ms`), covering legacy `market`/`delivery`/`receiving`, Zod schemas, CSRF origin checks, open-redirect blocking, integer paise, rate limiting, PG error mapping, and `SAMATVA_DISABLE_SARVAM=1` fetch blocking. |
| `node scripts/build-local.mjs` | **PASS** | Next.js 16.5.3 Turbopack production build succeeded cleanly (`32` routes + `ƒ Proxy`), TypeScript finished with 0 errors. |
| `node scripts/scan-secrets.mjs` | **PASS** | Scanned `96` files: `0` secret patterns, `0` `service_role` references in `app/` or `lib/`. |
| `npx supabase db reset && node scripts/verify-db-and-transactions.mjs` | **PASS** | `13/13` integration checks passed: anon denial, spoofed metadata ignored, Mailpit email verification & password recovery, cross-tenant RLS blocks, direct write denial, member revocation, server quote parity & tamper block, idempotency replay & mismatch, material price change `NeedsConfirmation`, concurrent last-pack race (1 win / 1 `INSUFFICIENT_STOCK`), concurrent last-slot race (1 win / 1 `SLOT_FULL`), immutable movement ledger trigger, Marathi PO-025 + English ST-118 (₹2,400), Scenario 3 (0 → 10 → sell 1 → mixed 14 → **23** avail, ₹1,800 newly billed, closed once), and private Realtime Broadcast authorization & rejection across `shop:`, `buyer:`, and `supplier:` topics. |
| HTTP hardening checks (`curl` against `127.0.0.1:3000`) | **PASS** | `/api/health` returned `200` (`supabaseReachable:true`, `sarvamDisabled:true`); security headers verified (`nosniff`, `DENY`, `strict-origin-when-cross-origin`, `Permissions-Policy`, no `X-Powered-By`); unauth `/market` → `307 /login?next=%2Fmarket`; protected APIs → `401`; `/api/voice` & `/api/document` → `503`; cross-origin POST → `403`. |
| `node scripts/verify-browser.mjs` | **PASS** | `10/10` checks passed across 3 independent Chromium contexts: Sample mode isolated & 390px responsive, cross-shop & buyer→merchant UI denials, live `Live sync` on all 3 roles, Scenario 1 live loop (no refresh), Scenario 3 live claim→ack loop (no refresh), 390×844 zero horizontal overflow on connected dashboards, `0` Sarvam requests, `0` page errors, `0` console errors. |
| PG17 `pg_dump` / `pg_restore` rehearsal (inside `supabase_db_SAMATVA`) | **PASS** | Source and restored disposable DB matched identically: `7` orders, `44` movements, `1` claim, `23` Asha oil bottles. |
| Scenario 5 stop/start persistence (`npx supabase stop && npx supabase start`) | **PASS** | Exact state identical before & after full restart: `1|34|1|acknowledged:2:2|10:0:0|8:1:0` (orders \| movements \| claims \| claim status:due:promised \| oil bal \| paneer bal). |

### Bugs caught and fixed during verification
1. `0003`: Removed `ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY` (already managed/enabled by `supabase_realtime_admin`).
2. `0002`: Replaced inline `case when p_mode = 'pool' then v_slot.id` in `place_order` with local scalar `v_slot_id` / `v_window_label` variables to fix PL/pgSQL unassigned-record error on `pickup` orders; cleaned two unused variable declarations in `get_shop_quotes`.
3. `app/components/merchant-dashboard.tsx` & `app/components/supplier-dashboard.tsx`: Fixed acknowledgement display condition so supplier responses show promised quantities even when the supplier omits a free-text note.

---

## 10. Local Development Startup Instructions

1. Ensure Docker/Colima is running (`colima start`).
2. Start local Supabase: `npx supabase start` (API `http://127.0.0.1:54321`, DB `127.0.0.1:54322`, Studio `http://127.0.0.1:54323`, Mailpit `http://127.0.0.1:54324`).
3. Populate synthetic schema/seeds: `npx supabase db reset`.
4. Build with local Supabase public env injected from `supabase status`: `node scripts/build-local.mjs`.
5. Run production server with Sarvam disabled: `node scripts/start-local-server.mjs` (serves `http://127.0.0.1:3000`).
6. See `docs/phase-3-runbook.md` for backup/restore, migration rollback, and operational details.

Currently running local services left available for independent review:
- Next.js app: `http://127.0.0.1:3000`
- Local Supabase API: `http://127.0.0.1:54321`
- Supabase Studio: `http://127.0.0.1:54323`
- Mailpit local inbox: `http://127.0.0.1:54324`

---

## 11. Required External Configuration (Not Done in Local Phase 3)

- Hosted Supabase project or managed PostgreSQL 17 cluster with automated PITR backups and encrypted storage.
- Production domain TLS/HTTPS + `Strict-Transport-Security` header.
- Verified transactional SMTP provider (SPF/DKIM/DMARC) for email confirmation and password recovery.
- Production `NEXT_PUBLIC_SITE_URL`, `auth.additional_redirect_urls`, random `RATE_LIMIT_SALT`, and CAPTCHA (Turnstile/hCaptcha).
- Shared multi-instance rate-limit store (Redis/Upstash or scheduled pruning of `public.rate_limits`).
- Error tracking, uptime monitoring on `/api/health`, and log redaction pipeline.
- Payment provider integration (explicitly out of scope for Phase 3).
- Production quotas/spend caps before ever removing `SAMATVA_DISABLE_SARVAM=1`.

---

## 12. Known Limitations, Security Assessment & Remaining Risks

- **Not yet production-verified:** Local tests prove transactional correctness, RLS boundaries, realtime auth, and local backup/restart durability, **not** hosted infrastructure security, real SMTP deliverability, TLS termination, multi-device mobile networks, or load-tested throughput.
- **In-process rate limiter:** `lib/rate-limit.ts` is per-process and resets on restart; authenticated order placement also invokes DB-backed `consume_rate_limit`, and production should back HTTP edge limits with a shared store plus periodic pruning of `public.rate_limits`.
- **Single active delivery slot per shop in UI quote selector:** `get_shop_quotes` currently selects the first open slot (`order by slot_key asc limit 1`). Supporting multiple concurrent windows per shop will require exposing explicit slot selection in the buyer UI.
- **New onboarded shops & retail prices:** Newly created shop workspaces start with zero `shop_offers`; merchants configure initial retail prices in **Orders & stock** before selling (no fake prices are invented automatically).
- **Document extraction in connected mode:** Connected `/merchant` saves manual or clearly labelled simulated fixture drafts into `supplier_documents`; live camera upload + Sarvam Document AI extraction remains gated behind `SAMATVA_DISABLE_SARVAM=1` and private `supplier-docs` object storage wiring.
- **Single-SKU mixed restock:** `confirm_mixed_restock` handles one SKU with its full outstanding replacement allocated against a single new purchase order/invoice, matching the Phase 2/3 specification.
- **Host vs container `pg_dump`:** Host Homebrew `pg_dump` is v14.20 while local Supabase runs Postgres 17.12, so backup rehearsals run `pg_dump`/`pg_restore` via the Postgres 17 container (documented in `docs/phase-3-runbook.md`).
- **CSP header:** Baseline security headers (`nosniff`, `DENY`, `Referrer-Policy`, `Permissions-Policy`) are enabled; a nonce-based strict CSP should be finalized against the exact production Supabase/CDN origins during deployment.

---

## 13. Confirmation of Zero Sarvam API Calls

**ZERO live Sarvam API calls were made** during implementation, builds, or testing:
- `npm run test:live` and `npm run test:paper` were **never executed**.
- `.env.local` was **never read, printed, modified, or committed**.
- All server builds/starts and integration/browser checks ran with `SAMATVA_DISABLE_SARVAM=1` (`/api/voice` and `/api/document` verified returning `503`).
- Playwright aborted and counted any request matching `sarvam.ai` and recorded `0` blocked hits.
- Unit tests verified `SAMATVA_DISABLE_SARVAM=1` throws before `fetch` even if a synthetic key is set, while existing mocked Sarvam contract tests (`saaras:v4`, `sarvam-105b`, `bulbul:v3`) still pass.

---

## 14. Recommended Next Steps

1. Run an independent technical & security review on branch `phase-3` (migrations, RLS policies, RPCs, and UI flows).
2. Add an end-to-end UI flow for direct private Storage upload/signed preview in `supplier-docs` (keeping extraction disabled until staging quotas exist).
3. Finalize multi-slot selection per shop, `public.rate_limits` cleanup cron, and nonce-based CSP tuned to the target hosting origin.
4. Provision isolated staging Supabase with verified SMTP, CAPTCHA, PITR backups, monitoring alerts, and TLS before verifying real multi-device flows.
