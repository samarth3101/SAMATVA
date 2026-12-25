# SAMATVA Phase 3 Final Stabilization Report

**Date:** 2026-12-25\
**Branch:** `phase-3` (baseline commit `8d0a3a8`; uncommitted working tree preserved — no commits, pushes, or deployments performed)\
**Input review:** `SAMATVA-Phase-3-Stabilization-Recheck.md`\
**Sarvam API calls made:** **0** (`SAMATVA_DISABLE_SARVAM=1` enforced throughout; `.env.local` untouched)

---

## 1. Summary

All **four defects** reproduced in the Phase 3 stabilization recheck have been:
1. **Reproduced with failing regression tests before any fix** (unit, PostgreSQL integration, and Chromium).
2. **Resolved at their root causes** with minimal targeted changes and forward migration [0006_phase3_final_stabilization.sql](../supabase/migrations/0006_phase3_final_stabilization.sql).
3. **Verified both as a forward upgrade (`0005 → 0006`) and as a clean replay (`0001–0006` + `seed.sql`)** on an isolated disposable Supabase stack (`SAMATVA_RECHECK`, ports `55321–55324`, Next.js port `3526`), then stopped and deleted cleanly.
4. **Applied forward to the existing development database** (`SAMATVA`, port `54322`) with **zero resets** and **100% preserved records**.

All **69 baseline checks** remain passing, plus the new regression tests (**72 total automated suite checks**: 36 unit, 15 DB integration, 5 PG17 restore, 12 primary browser, 4 fresh-shop browser, plus a targeted Chromium check of buyer expired-slot recovery).

The application and local Supabase stack remain running at `http://127.0.0.1:3000` (`54321` API, `54322` DB, `54323` Studio, `54324` Mailpit).

---

## 2. Pre-Fix Reproduction → Root-Cause Fix → Post-Fix Evidence

### Defect 1: Silent loss of incomplete invoice lines when saving drafts
- **Pre-fix failure captured:**
  - Unit (`tests/phase3-validation.test.ts:144`): `receiptDraftSchema` rejected partially entered rows (`sku: -1`, `qty: null`, `ratePaise: null`) — `AssertionError: false !== true`.
  - Chromium (`SAMATVA_RECHECK`, port `3526`): Clearing only `Invoice rate 1` on `PO-025 / ST-118` and clicking `Save draft & count later` produced `HTTP 201` while sending **`invoiceLines: 1`** (`SKUs: [ 7 ]`), silently dropping the 12 tea packs line.
- **Root cause:** `serializeDraftRows` and `saveReceiptDraft` in `app/components/merchant-dashboard.tsx` filtered out incomplete rows (`sku < 0`, blank `qty`, or blank `rate`); `receiptDraftSchema` required complete `docLineSchema` values; `resumeDraft` reconstructed rows only from the filtered payload keyed only by `sku`.
- **Fix:**
  - `lib/validation.ts`: Added `draftDocLineSchema` (nullable `sku` `-1..9`, nullable `qty`, nullable `ratePaise`, `sourceLabel`) and optional `rowIndex` on `receiptDraftSchema` counts. Kept `confirmReceiptSchema` 100% strict (unchanged).
  - `lib/types.ts`: Updated `ReceiptDraftDTO` to reflect nullable draft fields and optional `rowIndex`.
  - `app/components/merchant-dashboard.tsx`: Removed all silent `.filter()` drops from `serializeDraftRows` and `draftCounts`; preserved every row in original index order (`-1`/`null` for blank/unmatched fields, `0` preserved distinctly from `null` for verified zero); raised row-specific errors only for malformed non-blank syntax; updated `resumeDraft` to restore rows verbatim and match counts by `rowIndex` first (falling back to `sku` only for legacy drafts without `rowIndex`).
  - `supabase/migrations/0006_phase3_final_stabilization.sql`: Added array-length (`<= 12`) and JSON-object bounds checks to `save_receipt_draft`.
- **Post-fix evidence:**
  - Unit: `SAMATVA_DISABLE_SARVAM=1 npm test` → **36/36 PASS** (incomplete draft rows accepted; `confirmReceiptSchema` still rejects null rate and `sku: -1`).
  - Chromium (`scripts/verify-browser.mjs`): Tested `PO-025 / ST-118` with cleared `Invoice rate 1`, blank `Physical count row 1`, verified `0` on row 2, and added unmatched row 3 (blank pack/qty/rate/count) → verified outgoing `POST /api/merchant/receipts/draft` returned `201` with **all 3 invoice rows and 3 count rows in exact order**, reloaded the page, clicked `Resume`, verified every field matched identically (`''` vs `'0'`, `'-1'`, `'8'`, `'7'`, `'12'`, `'150'`), and verified `Confirm receipt & update stock` stayed disabled.

### Defect 2: Event-order-dependent supplier reconciliation
- **Pre-fix failure captured** (`SAMATVA_RECHECK`, Postgres):
  - `PRE-FIX Order A (return then oil): {"inv":"reconciled","po":"closed"}`
  - `PRE-FIX Order B mid (oil then tea held): {"inv":"short","po":"partially_received"}`
  - `PRE-FIX Order B final (oil then return): {"inv":"needs_review","po":"partially_received"}`
  - `PRE-FIX Mixed mid (oil mixed then tea held): {"inv":"short","po":"partially_received"}`
- **Root cause:** Status derivation was duplicated across `confirm_delivery_receipt`, `resolve_held_stock`, `confirm_replacement_arrival`, and `confirm_mixed_restock`. `resolve_held_stock` checked transient `p_action = 'return'` rather than persisted returned rows, and `confirm_replacement_arrival` / `confirm_mixed_restock` counted all `supplier_claims` (mixing shortage and substitution claims) and blindly set `reconciled` / `closed`, overwriting unresolved returns.
- **Fix (`supabase/migrations/0006_phase3_final_stabilization.sql`):**
  - Added single shared `private.reconcile_invoice_status(p_invoice_id uuid)` (revoked from `public`, `anon`, `authenticated`; lock order `supplier_invoices → purchase_orders`) deriving status strictly from persisted DB facts:
    1. Open shortage (`claim_type = 'shortage' and outstanding_qty > 0`) → `short` / `partially_received`
    2. Open hold (`held_stock_items.status = 'held'` or open `substitution` claim) → `held_review` / `partially_received`
    3. Unresolved return (`held_stock_items.status = 'returned'`) or `incomplete_receipt_flagged` audit event → `needs_review` / `partially_received`
    4. Otherwise → `reconciled` / `closed`
  - Replaced duplicated status updates in **all four** RPCs (`confirm_delivery_receipt`, `resolve_held_stock`, `confirm_replacement_arrival`, `confirm_mixed_restock` — for both old and new invoices) with calls to `private.reconcile_invoice_status`.
  - Added a one-time idempotent forward repair loop for any existing invoice with held/returned items or incomplete flags.
- **Post-fix evidence:**
  - Forward upgrade `0005 → 0006` on `SAMATVA_RECHECK` automatically repaired the pre-existing inconsistent rows: `PRE-MIX-ST → held_review / partially_received`, `PRE-ST-A → needs_review / partially_received`, `PRE-ST-B → needs_review / partially_received`.
  - Full DB regression (`scripts/verify-db-and-transactions.mjs` after clean `0001–0006` replay): Verified return→oil vs oil→return (both converge to `needs_review` / `partially_received` with oil `+12/0`, tea `0/0`, both claims closed, oil mid-step `held_review`), mixed restock while tea held (`held_review` mid-step → `needs_review` after return), release→oil vs oil→release (both converge to `reconciled` / `closed`), partial arrivals (`1 + return + 1` vs `1 + 1 + return`), and duplicate idempotent retries.

### Defect 3: Delivery date not rechecked when accepting a request
- **Pre-fix failure captured** (`SAMATVA_RECHECK`, Postgres):
  - `scripts/verify-db-and-transactions.mjs:650`: `AssertionError: Accepting an order on an expired delivery slot MUST fail (actual: null, expected: true)` — expired slot was accepted silently.
- **Root cause:** `transition_order` (`p_action = 'accept'`) locked `delivery_slots` and checked `is_open` and capacity, but never checked `slot_date < current_date`.
- **Fix:**
  - `supabase/migrations/0006_phase3_final_stabilization.sql`: Added `private.business_date()` (returning `current_date`, UTC, matching PostgreSQL server config and client `todayIso()`), updated `create_delivery_slot`, `get_shop_quotes`, `place_order`, and `transition_order` (`accept`) to use it uniformly. `accept` raises `SLOT_EXPIRED` when `v_slot.slot_date < private.business_date()` before reserving any stock or incrementing `reserved_count`.
  - Added read-only `public.get_buyer_order_slot_states(p_order_ids uuid[])` (buyer-scoped, exposing only `slot_date` and `slot_expired`, zero private slot capacity/counts).
  - `lib/validation.ts`: Mapped `SLOT_EXPIRED` to HTTP `409`.
  - `lib/types.ts` & `lib/dal.ts`: Added `slot_date` and `slot_expired` to `BuyerOrderDTO`.
  - `app/components/buyer-dashboard.tsx`: Flagged expired `Requested`/`NeedsConfirmation` shared-delivery orders with explicit buyer-confirmed buttons (`Cancel & switch to pickup` and `Cancel & re-quote delivery`); made `runOrderAction` return `boolean` so the basket is only repopulated if cancellation actually succeeds.
- **Post-fix evidence:**
  - DB regression (`scripts/verify-db-and-transactions.mjs`): Placed valid pool order on Ravi Stores, dated only that test slot `current_date - 1`, verified fresh quote returned `eligible: false`, verified `accept` raised `SLOT_EXPIRED`, confirmed `order.status = 'Requested'`, `reserved_count` unchanged, `stock_balances` unchanged, and `0` rows in `stock_reservations`. Simultaneous last-slot race test remained passing (1 winner, 1 `SLOT_FULL`).
  - Chromium UX probe on `SAMATVA_RECHECK`: Verified buyer saw `Delivery run expired` alert, clicked `Cancel & switch to pickup`, and landed on pickup mode with confirmation prompt (no silent reorder).

### Defect 4: Supplier sharing consent survived receipt edits
- **Pre-fix failure captured** (Chromium on `SAMATVA_RECHECK`):
  - `PRE-FIX Defect 4 after Invoice pack 1 = -1 -> diff: false verify: false share: true`.
- **Root cause:** `shareOnConfirm` was not bound to `currentRevHash` (unlike `changesApproved`/`physicalVerified`), `clearConsents` did not reset `shareOnConfirm`, and switching between two linked suppliers did not clear it.
- **Fix (`app/components/merchant-dashboard.tsx`):**
  - Added `shareRevHash` state and `shareBoundValid = Boolean(supplierOrgId) && shareOnConfirm && shareRevHash === currentRevHash`.
  - Reset `shareOnConfirm` and `shareRevHash` inside `clearConsents`, on `Approve variant` toggles, on supplier dropdown changes, on supplier name changes, on doc/draft/row/count edits, and sent `shareWithSupplier: shareBoundValid` on confirm.
- **Post-fix evidence (`scripts/verify-browser.mjs`):**
  - Checked all 3 boxes (`diffBox`, `verifyBox`, `shareBox`), changed `Invoice pack 1` to `-1` → asserted **all 3 cleared (`false`)** and confirm button disabled.
  - Cleared/re-selected `Linked supplier` → asserted sharing checkbox hidden when blank and **all 3 remained unchecked** on re-select.
  - Entered `PO-PRIV-1 / ST-PRIV-1` (2 ordered/billed, 1 received), checked `shareBox`, edited rate `50 → 51` (asserted `shareBox` cleared) → `50`, checked only `verifyBox`, confirmed → asserted `supplierPage` saw **0** references to `ST-PRIV-1` after refresh.

---

## 3. Exact Verification Results

| Check / Command | Target | Result |
| --- | --- | --- |
| `SAMATVA_DISABLE_SARVAM=1 npm test` | Local | **PASS — 36/36** (`321 ms`) |
| `npm run typecheck` | Local | **PASS — 0 errors** |
| `git diff --check` | Local working tree | **PASS** (`DIFF_CHECK_PASS`) |
| `node scripts/scan-secrets.mjs` | Local | **PASS — see post-report run in handoff** (pre-report run: `109 files: 0 secret patterns, 0 service_role references in app/ or lib/`) |
| `npx supabase migration up --local` (upgrade `0005 → 0006`) | Disposable `SAMATVA_RECHECK` (`55322`) | **PASS — repaired `PRE-MIX-ST`, `PRE-ST-A`, `PRE-ST-B`** |
| `npx supabase db reset --local` (clean `0001–0006` + `seed.sql`) | Disposable `SAMATVA_RECHECK` (`55322`) | **PASS** |
| `node scripts/verify-db-and-transactions.mjs` | Disposable `SAMATVA_RECHECK` (`55321–55324`) | **PASS — 15/15** |
| `SAMATVA_DB_CONTAINER=supabase_db_SAMATVA_RECHECK node scripts/verify-restore.mjs` | Disposable `SAMATVA_RECHECK` | **PASS — 5/5** (`orders:8, movements:82, claims:19, invoices:14, receipts:22, drafts:1, held:9, memberships:7, stock_rows:31, auth_users:9`, RLS `10:0`, `IMMUTABLE_LEDGER`) |
| `node scripts/verify-browser.mjs` | Disposable `SAMATVA_RECHECK` + port `3526` | **PASS — 12/12** (`0` Sarvam calls, `0` page errors, `0` console errors) |
| `node scripts/verify-fresh-shop-browser.mjs` | Disposable `SAMATVA_RECHECK` + port `3526` | **PASS — 4/4** |
| Buyer expired-slot UX probe (Chromium) | Disposable `SAMATVA_RECHECK` + port `3526` | **PASS** (`Cancel & switch to pickup` verified) |
| `npx supabase migration up --local` (no reset!) | Dev DB `SAMATVA` (`54322`) | **PASS — `0001–0006` applied; records preserved** (`orders:1, movements:34, claims:1, invoices:1, receipts:1, drafts:0, held:0, memberships:5, stock_rows:30, auth_users:7, asha_oil:10:0:0`) |
| `node scripts/verify-restore.mjs` | Upgraded dev DB `SAMATVA` (`54322`) | **PASS — 5/5** (`RLS 10:0`, `IMMUTABLE_LEDGER`, zero direct write grants) |
| `NEXT_PUBLIC_SITE_URL="http://127.0.0.1:3000" node scripts/build-local.mjs` | Dev app build | **PASS** (Turbopack `790 ms`, `tsc` `1.3 s`, `38` routes + `ƒ Proxy`) |
| Live HTTP hardening checks (`127.0.0.1:3000`) | Live dev server | **PASS** (`/api/health` `200` `sarvamDisabled:true`; `localhost:3000/auth/callback` `303` → `127.0.0.1:3000/login?error=missing_code`; `/api/voice` & `/api/document` `503`; `/api/buyer/state` & `/api/merchant/receipts/draft` `401`; cross-origin `/api/links/request` `403`) |

---

## 4. Files Created / Modified in This Pass

- **Created:** `supabase/migrations/0006_phase3_final_stabilization.sql`, `docs/phase-3-final-stabilization-report.md`.
- **Modified:** `lib/validation.ts`, `lib/types.ts`, `lib/dal.ts`, `app/components/merchant-dashboard.tsx`, `app/components/buyer-dashboard.tsx`, `tests/phase3-validation.test.ts`, `scripts/verify-db-and-transactions.mjs`, `scripts/verify-browser.mjs`.

---

## 5. Remaining Limitations & Outside Local Scope

- **Business-date timezone:** PostgreSQL `current_date` and `todayIso()` currently operate in UTC (`SHOW timezone` = `UTC`). `private.business_date()` centralizes this so switching to `Asia/Kolkata` in production updates slot creation, quoting, placement, acceptance, and expiry checks simultaneously.
- **Hosted-production items remain unverified locally:** Managed Postgres 17 PITR restore, production SMTP deliverability, TLS/HSTS and edge canonical-host redirects, CAPTCHA, shared multi-instance rate limiting, strict nonce-based CSP, log redaction, alerts, sustained load, and real mobile network reconnection.
- **Provider & feature scope:** Live Sarvam remains disabled (`SAMATVA_DISABLE_SARVAM=1`); connected document upload to private Storage remains gated on staging quotas. Multi-SKU mixed restock and multiple concurrent open delivery windows per shop remain future enhancements.
- **Historical draft compatibility:** Pre-`0006` drafts lacking `rowIndex` continue to resume cleanly via SKU fallback; all newly saved drafts store `rowIndex` for exact slot preservation even with duplicate or unmatched lines.
