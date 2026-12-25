# SAMATVA Phase 3 Stabilization Report

**Date:** 2026-12-25\
**Branch:** `phase-3` (baseline commit `8d0a3a8`, uncommitted working tree preserved — no commits, pushes, or deployments performed)\
**Input review:** `SAMATVA-Phase-3-Independent-Review.md`\
**Sarvam API calls made:** **0** (`SAMATVA_DISABLE_SARVAM=1` enforced throughout; `.env.local` untouched)

---

## 1. Summary

All **seven confirmed findings** from the independent Phase 3 review have been resolved at their root causes, guarded with database-level forward migration [0005_phase3_stabilization.sql](../supabase/migrations/0005_phase3_stabilization.sql) (applied forward to the existing development DB with **zero resets** and **100% preserved records**), and proven with regression tests executed against an isolated disposable Supabase stack (`SAMATVA_VERIFY`, ports `55321–55324`) and disposable Next.js port (`3526`), then torn down cleanly.

The development application and database remain running and available for independent verification at `http://127.0.0.1:3000` (API `http://127.0.0.1:54321`, DB `127.0.0.1:54322`, Studio `http://127.0.0.1:54323`, Mailpit `http://127.0.0.1:54324`).

---

## 2. Finding-by-Finding Resolution & Evidence

### Finding 1 (3C — Stop release): Unfinished count could permanently close a delivery
- **Root cause:** `confirm_delivery_receipt` accepted `p_count_complete = false` and missing/null/duplicate/extraneous rows in `p_counts`, still writing `purchase_orders`, `supplier_invoices` (`reconciled`), and `receipt_events`, which blocked later completion with `DUPLICATE_INVOICE`.
- **Root-cause fix:**
  - Migration `0005` adds private, RLS-protected `public.receipt_drafts` + `save_receipt_draft` / `discard_receipt_draft` RPCs (never touch stock, POs, or invoices).
  - `confirm_delivery_receipt` rejects `p_count_complete IS DISTINCT FROM TRUE`, enforces **exact 1:1 count coverage per invoiced SKU** (no missing, null, duplicate, or extraneous rows), and validates nonnegative whole integers `0..billed_qty` **before any writes**. Physical `0` still creates a full shortage claim and sets invoice status to `short`.
  - Finalizing a draft locks `receipt_drafts`, validates `revision`, and marks it `finalized` atomically so double-finalization fails.
  - Added `audit_incomplete_closed_receipts(shop_org_id)` and forward-migration audit flagging that moves any pre-0005 `count_complete = false` + `reconciled` invoice to `needs_review` and logs `incomplete_receipt_flagged` in `audit_events`. (Dev DB had `0` such rows; remediation SQL was also verified in a rolled-back transaction on the disposable DB.)
  - Updated `lib/validation.ts` (`confirmReceiptSchema`, `receiptDraftSchema`), `app/api/merchant/receipts/draft/route.ts`, `app/api/merchant/receipts/confirm/route.ts`, and `app/components/merchant-dashboard.tsx` (`Save draft & count later`, `Saved resumable drafts`, confirm button disabled until all invoiced SKUs are matched & counted).
- **Evidence:**
  - Unit tests (`tests/phase3-validation.test.ts`): reject `countComplete: false`, missing, duplicate, extraneous SKU counts; accept `0` count and draft `null` counts.
  - Integration (`scripts/verify-db-and-transactions.mjs` on `SAMATVA_VERIFY`): rejected all 5 invalid/incomplete shapes with `0` invoices written; saved draft with oil=`2` & masala=`null` (stock stayed `0`); finalized draft with oil=`0` & masala=`6` creating `8`-bottle shortage (`₹1,200`, `status='short'`); re-finalizing same draft with new key rejected.
  - Pre-0005 flagging check on disposable DB: synthetic `count_complete=false` + `reconciled` receipt flipped to `needs_review` and emitted `incomplete_receipt_flagged`.

### Finding 2 (3A — Stop release): Confirmation and password recovery switched browser hosts
- **Root cause:** `app/auth/callback/route.ts` and `app/auth/confirm/route.ts` redirected using `request.nextUrl.origin` instead of `NEXT_PUBLIC_SITE_URL`, causing host splits between `127.0.0.1` and `localhost`. During verification we also uncovered that **Next.js 16 `proxy.ts`** unconditionally relativizes redirect `Location` headers in `resolve-routes.js` lines 513–524 (`getRelativeURL(value, initUrl)`), turning an absolute `http://127.0.0.1:3526/register` redirect into relative `/register` and looping on `localhost:3526`.
- **Root-cause fix:**
  - `app/auth/callback/route.ts` and `app/auth/confirm/route.ts` now build a cookie carrier `NextResponse`, copy all `Set-Cookie` headers onto a standard `Response(null, { status: 303, headers })`, and emit an explicit absolute `Location` using `getSiteUrl()` (`NEXT_PUBLIC_SITE_URL`).
  - Added `app/components/canonical-host-guard.tsx` (mounted in `app/layout.tsx`) to canonicalize alternate loopback hosts (`localhost` ↔ `127.0.0.1` on the same port) to `NEXT_PUBLIC_SITE_URL` in the browser before auth cookies or PKCE verifiers are created, avoiding Next.js 16 `proxy.ts` origin-stripping.
  - Removed the conditional `if (hashToken && refreshToken)` skip in `scripts/verify-db-and-transactions.mjs` so missing recovery tokens now hard-fail.
- **Evidence:**
  - `curl` proof on both port `3526` and live port `3000`: `http://localhost:3000/auth/callback` returns `303 See Other` with `location: http://127.0.0.1:3000/login?error=missing_code`.
  - Unit tests verify `getCanonicalLoopbackRedirect` redirects only matching loopback host+port and rejects mismatched ports or external origins.
  - Real Chromium E2E (`scripts/verify-browser.mjs`): started at `http://localhost:3526/register` → canonicalized to `127.0.0.1:3526` → submitted registration → followed Mailpit confirmation link in the same context → landed authenticated on `/market` → signed out → submitted `/forgot-password` → followed Mailpit recovery link in the same context → landed on `/reset-password` → updated password → signed in with new password in a second context → sign-out re-protected `/market`.
  - SDK integration test passed mandatory non-optional recovery token extraction and password update.

### Finding 3 (3B & 3C — High): Closed delivery slot stayed selectable
- **Root cause:** `BuyerDashboard` watched only the sum of `shop_availability_projection` offer versions (which never changed on `delivery_slots` updates), had no request-sequence guard for out-of-order quote responses, silently fell back to another eligible shop, and `place_order` only validated `expected_total_paise` (not slot ID, window label, or per-line unit prices).
- **Root-cause fix:**
  - `app/components/buyer-dashboard.tsx`: bumps `quoteEpoch` on every `refreshState()` (broadcast, reconnect, online, focus, visibility, manual Refresh), marks `quoteStale = true` immediately (disabling `Request order`), discards superseded responses via monotonic `quoteReqIdRef`, and stops silently falling back when a buyer's chosen shop turns ineligible (shows explicit alert until re-selected).
  - `lib/supabase/realtime.ts`: recovers `status` cleanly from `reconnecting` back to `live` on `online`/`focus`/`visibilitychange` when channels are already `joined`.
  - `lib/validation.ts`, `app/api/buyer/orders/route.ts`, and migration `0005` (`place_order`): require & bind `expectedSlotId`, `expectedWindowLabel` (for `pool`), and `expectedLines` (`sku`, `qty`, `unitPricePaise`) inside `place_order`, raising `QUOTE_CHANGED` on any mismatch including same-total window or offset-line-price changes.
- **Evidence:**
  - Integration (`scripts/verify-db-and-transactions.mjs`): same-total tampered `window_label`, tampered `slot_id`, and offset line prices (`8500 + 2500 = 11000`) all failed with `QUOTE_CHANGED`.
  - Real Chromium (`scripts/verify-browser.mjs`): buyer left paneer cart open with Asha Kirana selected; merchant closed Asha's slot → buyer's quote disabled automatically with `"is no longer eligible"` alert and **0** `Request order` buttons (no silent fallback, zero buyer interaction); merchant reopened slot → Asha re-enabled automatically.

### Finding 4 (3C — High): Approval survived edits and held goods lacked a resolution path
- **Root cause:** Variant approvals and supplier sharing defaulted checked (`true`); editing invoice rows left consents checked; unapproved held packs left the invoice marked `reconciled` with no RPC or UI to release or return them.
- **Root-cause fix:**
  - `app/components/merchant-dashboard.tsx`: all approval boxes (`subApproved`, `changesApproved`, `physicalVerified`) and `shareOnConfirm` now default **unchecked (`false`)**. Consents are bound to `currentRevHash` (supplier, PO/invoice drafts, sorted doc IDs); editing any row SKU/qty/rate/header/supplier/document clears approvals and affected row counts and disables confirmation until explicitly re-checked.
  - Migration `0005` adds `public.held_stock_items` (RLS shop-only), `hold_returned` movement type, invoice statuses `held_review` / `needs_review`, and `resolve_held_stock(p_held_id, p_expected_version, p_action, p_note, p_idempotency_key)`. `confirm_delivery_receipt` now sets invoice status to `held_review` (never `reconciled`) when any unapproved substitution is held and records a `substitution` claim. `release` frees `held` (increasing `available`) and closes the hold once; `return` decrements `on_hand` & `held`, logs `hold_returned`, and moves invoice to `needs_review`.
  - Added `POST /api/merchant/held/resolve` and the **Held unapproved substitutions** UI panel in Merchant → Supplier claims.
- **Evidence:**
  - Integration: unapproved tea-125g (`substitutionApproved: false`) held 2 packs, marked invoice `held_review`; `release` freed 2 packs once & marked `reconciled`; repeated `release` with new key rejected; `return` reduced `on_hand` & `held` by 2 and marked `needs_review`.
  - Real Chromium: verified all checkboxes default unchecked, checked them, switched Invoice pack 1 to unmatched `-1` → difference approval & physical verification unchecked immediately and `Confirm receipt & update stock` disabled.

### Finding 5 (3C — High): Changed sharing instructions treated as an identical retry
- **Root cause:** `confirm_delivery_receipt`'s idempotency hash omitted `p_share_with_supplier` and `p_document_ids`, and `MerchantDashboard` generated a fresh `idempotencyKey` on every click instead of reusing one key across uncertain retries.
- **Root-cause fix:**
  - Migration `0005` includes every material field in `confirm_delivery_receipt`'s canonical SHA-256 hash (`supplier_org_id`, `supplier_name`, `po_number`, `invoice_number`, totals, lines, counts, `approve_changes`, **`share_with_supplier`**, **sorted `document_ids`**, `draft_id`, `expected_draft_revision`) and validates document ownership. `place_order`'s hash also binds `expected_slot_id`, `expected_window_label`, and `expected_lines`.
  - `MerchantDashboard` (`pendingReceiptRef`, `pendingShareRef`, `pendingArrRef`, `pendingMixRef`, `HeldStockCard`), `BuyerDashboard` (`pendingPlaceRef`), and `SupplierDashboard` (`pendingReplyRef`) all reuse the exact same `idempotencyKey` when retrying an identical payload after an uncertain/dropped response, clearing on any field edit.
- **Evidence:**
  - Integration: identical retry returned same `invoice_id`; retrying same key with `share_with_supplier: true` or changed `document_ids` both raised `IDEMPOTENCY_PAYLOAD_MISMATCH`.
  - Real Chromium: intercepted first `POST /api/merchant/receipts/confirm` (forwarding to server to commit, then fulfilling `502` to simulate lost response), retried clicking Confirm → verified **identical `idempotencyKey`** sent on both requests and succeeded once with 1 shortage claim.

### Finding 6 (3A & 3B): New shop could not start a shared run or link a supplier
- **Root cause:** New shops created via `/onboarding` started with zero `delivery_slots`, no slot creation RPC/UI, no date rollover guard on slots, and no mutually approved supplier-link workflow.
- **Root-cause fix:**
  - Migration `0005` adds `delivery_slots.slot_date` (filtering `get_shop_quotes` and `place_order` to `is_open = true AND slot_date >= current_date`) and `create_delivery_slot` (always starts fresh at `reserved_count = 0, seed_peer_count = 0`).
  - Migration `0005` adds `pending` status + mutual-approval columns on `shop_supplier_links` and RPCs `find_counterparty_orgs`, `request_supplier_link`, `respond_supplier_link` (explicitly forbids initiator self-approval!), and `get_org_links`.
  - Added API routes `/api/merchant/slots/create`, `/api/links/search`, `/api/links/request`, `/api/links/respond`.
  - Updated Merchant (`Create run` form, `Supplier relationships` search/request/approve panel, retail price editor starting from `₹0`) and Supplier (`Linked shops & requests` approve/decline panel).
- **Evidence:**
  - Integration: fresh shop + fresh supplier signed up via Mailpit, onboarded, set oil retail price, created today's slot (verified injected `2020-01-01` full slot was ignored with `peers=0`), verified shop could **not** self-approve link, supplier approved link, shop received 5 of 6 oil bottles & shared claim, buyer ordered from new shop's active run, shop accepted, supplier saw claim.
  - Real Chromium (`scripts/verify-fresh-shop-browser.mjs`): 3 brand-new unseeded accounts registered via Mailpit, created shop & supplier via `/onboarding`, set Sunflower oil price (`₹148`), created today's run, mutually approved supplier link, received 5 of 6 oil bottles & shared claim, supplier acknowledged live, buyer ordered from new shop's run, shop accepted live.

### Finding 7 (3D): Restore procedure, disabled-provider unit tests, and test quality
- **Root cause:** Restore runbook used non-superuser `postgres` with `|| true` and `--no-owner --no-acl`; 3 mocked Sarvam contract tests failed when `SAMATVA_DISABLE_SARVAM=1` was set globally; Realtime denial treated `TIMEOUT` as denial; movement immutability used generic `assert.throws`.
- **Root-cause fix:**
  - Created fail-fast `scripts/verify-restore.mjs` using `supabase_admin` inside the PG17 container with `--exit-on-error` (preserving owners and ACLs, zero `|| true`), verifying exact row counts across 10 tables, `rowsecurity = true` on all `public` tables, zero direct write grants for `anon`/`authenticated`, live simulated Asha RLS query (`10:0`), and `IMMUTABLE_LEDGER` trigger error. Updated `docs/phase-3-runbook.md` accordingly.
  - Updated `tests/market.test.ts` with `withMockTransportAllowed()` scoped strictly around mocked `globalThis.fetch` calls (keeping `lib/sarvam.ts` / `lib/document.ts` guards untouched and tested separately in `tests/phase3-validation.test.ts`).
  - Updated `scripts/verify-db-and-transactions.mjs` to require confirmed `CHANNEL_ERROR`/`CLOSED` denial + positive `SUBSCRIBED` control, assert `/IMMUTABLE_LEDGER/` on both `UPDATE` and `DELETE`, require recovery tokens without conditional skips, and target an isolated disposable stack via `SAMATVA_SUPABASE_WORKDIR`.

---

## 3. Exact Verification Results

| Check / Command | Target | Result |
| --- | --- | --- |
| `SAMATVA_DISABLE_SARVAM=1 npm test` | Local | **PASS — 36/36** (`186 ms`) |
| `npm run typecheck` | Local | **PASS — 0 errors** |
| `node scripts/scan-secrets.mjs` | Local | **PASS — 107 files, 0 secret patterns, 0 `service_role` in `app/` or `lib/`** |
| `SAMATVA_SUPABASE_WORKDIR=... node scripts/verify-db-and-transactions.mjs` | Disposable `SAMATVA_VERIFY` (`55321–55324`) | **PASS — 13/13** |
| `SAMATVA_DB_CONTAINER=supabase_db_SAMATVA_VERIFY node scripts/verify-restore.mjs` | Disposable `SAMATVA_VERIFY` | **PASS — 5/5** (`orders:7, movements:51, claims:5, invoices:6, receipts:6, drafts:1, held:2, memberships:7, stock_rows:31, auth_users:9`, RLS `10:0`, `IMMUTABLE_LEDGER`) |
| Pre-0005 incomplete-receipt flagging check | Disposable `SAMATVA_VERIFY` (rolled back) | **PASS — `needs_review` + `incomplete_receipt_flagged`** |
| `SAMATVA_BASE_URL=http://127.0.0.1:3526 node scripts/verify-browser.mjs` | Disposable `SAMATVA_VERIFY` + port `3526` | **PASS — 11/11** (`0` Sarvam calls, `0` page errors, `0` console errors) |
| `SAMATVA_BASE_URL=http://127.0.0.1:3526 node scripts/verify-fresh-shop-browser.mjs` | Disposable `SAMATVA_VERIFY` + port `3526` | **PASS — 4/4** |
| `npx supabase migration up --local` | Existing dev DB `SAMATVA` (`54322`, **no reset**) | **PASS — `0005` applied; records preserved** (`orders:1, movements:34, claims:1, invoices:1, receipts:1, asha_oil:10:0:0`) |
| `node scripts/verify-restore.mjs` | Upgraded dev DB `SAMATVA` (`54322`) | **PASS — 5/5** (`orders:1, movements:34, claims:1, invoices:1, receipts:1, drafts:0, held:0, memberships:5, stock_rows:30, auth_users:7`, RLS `10:0`, `IMMUTABLE_LEDGER`) |
| `NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000 node scripts/build-local.mjs` | Dev app build | **PASS** (Turbopack `650 ms`, `38` routes + `ƒ Proxy`) |
| Live HTTP hardening checks (`127.0.0.1:3000`) | Live dev server | **PASS** (see command summary in final handoff) |

---

## 4. Files Added / Modified in Stabilization Pass

- **Created:** `supabase/migrations/0005_phase3_stabilization.sql`, `app/components/canonical-host-guard.tsx`, `app/api/merchant/receipts/draft/route.ts`, `app/api/merchant/held/resolve/route.ts`, `app/api/merchant/slots/create/route.ts`, `app/api/links/search/route.ts`, `app/api/links/request/route.ts`, `app/api/links/respond/route.ts`, `scripts/verify-restore.mjs`, `scripts/verify-fresh-shop-browser.mjs`, `docs/phase-3-stabilization-report.md`.
- **Modified:** `lib/config.ts`, `lib/supabase/proxy.ts`, `lib/supabase/realtime.ts`, `lib/types.ts`, `lib/validation.ts`, `lib/dal.ts`, `app/layout.tsx`, `app/auth/callback/route.ts`, `app/auth/confirm/route.ts`, `app/api/buyer/orders/route.ts`, `app/api/merchant/receipts/confirm/route.ts`, `app/components/buyer-dashboard.tsx`, `app/components/merchant-dashboard.tsx`, `app/components/supplier-dashboard.tsx`, `tests/market.test.ts`, `tests/phase3-validation.test.ts`, `scripts/build-local.mjs`, `scripts/start-local-server.mjs`, `scripts/verify-db-and-transactions.mjs`, `scripts/verify-browser.mjs`, `docs/phase-3-runbook.md`.

---

## 5. Remaining Limitations & Outside Local Sign-Off

- **Hosted infrastructure still unverified:** Managed Postgres 17 PITR restore, production SMTP deliverability (SPF/DKIM/DMARC), HTTPS/TLS + HSTS, CAPTCHA, shared multi-instance rate limiting, nonce-based strict CSP, log redaction pipeline, alerts, sustained load, session expiry under long-lived use, and real mobile network reconnection remain out of scope for local verification.
- **Sarvam live mode:** Intentionally disabled (`SAMATVA_DISABLE_SARVAM=1`); connected document upload/extraction to private `supplier-docs` Storage remains gated on staging quotas and consent UX.
- **Single-SKU mixed restock & single active slot selection per shop:** `confirm_mixed_restock` handles one SKU with its full outstanding replacement; buyers see a shop's earliest open dated delivery run (`slot_date >= current_date`). Multiple simultaneous open windows per shop remain a future UI enhancement.
- **Client-side loopback canonicalization:** `CanonicalHostGuard` handles alternate loopback hosts (`localhost` ↔ `127.0.0.1` on the same port) in browsers; production deployments should enforce canonical host redirects at the reverse proxy/CDN edge (and set exact `NEXT_PUBLIC_SITE_URL`).
- **Pre-existing incomplete receipts on hosted/other DBs:** While this local dev DB had `0` incomplete closed receipts, any future DB upgraded via `0005` will flag historical `count_complete=false` + `reconciled` invoices as `needs_review` and log `incomplete_receipt_flagged` for manual audited follow-up rather than rewriting historical stock.
