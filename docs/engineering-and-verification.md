# Engineering & Verification Summary (`v0.6.0`)

Consolidated public engineering record for SAMATVA through migration `0016_phase6_draft_recovery.sql`. See [architecture.md](architecture.md), [design-system.md](design-system.md), [phase-6-demo-guide.md](phase-6-demo-guide.md), [phase-5-catalogue-integrity.md](phase-5-catalogue-integrity.md), [phase-5-demo-guide.md](phase-5-demo-guide.md), and [phase-3-runbook.md](phase-3-runbook.md) for operational detail.

## 1. Migration Ledger (`0001–0016`)

| Migration | Scope |
| --- | --- |
| `0001_phase3a_identity_catalog.sql` | Supabase Auth profiles, organizations, memberships, shops, suppliers, supplier links, baseline catalogue SKUs `0–9`, RLS helpers |
| `0002_phase3b_inventory_orders.sql` | Transactional stock balances, immutable `inventory_movements` ledger, delivery slots, quotes, orders, integer paise pricing, concurrency locks |
| `0003_phase3c_procurement_realtime.sql` | Purchase orders, supplier invoices, physical receipts, held stock, shortage claims, supplier replies, mixed replacement arrivals, Realtime broadcasts |
| `0004_phase3d_hardening_rate_limits.sql` | Hardening, rate limits, narrow grants, and org-kind checks |
| `0005_phase3_stabilization.sql` | Forward stabilization fixes for auth redirects, receipt integrity, approval consistency, and delivery quote sync |
| `0006_phase3_final_stabilization.sql` | Final Phase 3 ordering and accounting consistency fixes |
| `0007_phase4_pilot.sql` | `Asia/Kolkata` (`IST`) `private.business_date()`, `get_business_date()`, explicit supplier document provenance, per-sheet draft metadata |
| `0008_phase4_stabilization.sql` | `delivery_slots.slot_date` IST default, document-to-receipt guardrails |
| `0009_phase4_final_stabilization.sql` | Single active draft owner (`owner_draft_id`) per uploaded document, deterministic row locking, exact attachment equality on confirm, max one doc per sheet kind |
| `0010_phase5_universal_commerce.sql` | Multi-capability organizations (`buy`, `sell_retail`, `sell_wholesale`, `service_provider`, `procure`), dynamic catalogue (`sku >= 100`), unit conversions, private wholesale offers, service listings blocked from physical stock, connected B2C enquiries + private B2B procurement + service enquiries |
| `0011_phase5_review_fixes.sql` | Hybrid multi-capability membership checks across DB/RLS/UI, quote-award protection (single award per request, superseded retirement, persisted expiry), strict fulfilment-mode preservation (rejects unsupported `pool` enquiries without silent conversion) |
| `0012_phase5_catalog_integrity.sql` | Unified direct-checkout basket limits (`<= 20` lines, `sku 0..999999`, `qty 1..100`) and explicit `INVALID_ITEM` / `SERVICE_NO_CHECKOUT` validation |
| `0013_catalog_drafts.sql` | Manager-only `catalog_listing_drafts` with UUID + revision locking, atomic publish/draft deletion via `save_catalog_listing`, unpublished legacy visibility hardening, and unit-conversion read scoping |
| `0014_phase6_workspace_context.sql` | `profiles.last_acting_mode`, `public.set_workspace_context` validating active membership/capability/language, owner-scoped `public.request_drafts` table + RLS + `save_request_draft` / `delete_request_draft` |
| `0015_phase6_review_fixes.sql` | `service_enquiries.idempotency_key` + `request_payload_hash` + atomic replay / `IDEMPOTENCY_PAYLOAD_MISMATCH` (`409`); `profiles.preference_version` + row-locked `p_client_seq` preventing out-of-order preference regressions |
| `0016_phase6_draft_recovery.sql` | Requires non-null `p_expected_revision` when updating existing `request_drafts` rows (`STALE_VERSION`) so failed conflict reads can never blindly overwrite unseen changes |

## 2. Capability Status Matrix

| Capability | Status | Notes |
| --- | --- | --- |
| Contextual workspaces (`Personal`, `Selling`, `Supplying`, `Services`) & monotonic preferences | Implemented (local) | Persisted via `0014`/`0015`; delayed cross-page writes never promote stale choices into retries |
| Task-first Home & prioritized Activity (`Needs you`, `Waiting`, `Completed`) | Implemented (local) | Role-scoped Home tasks, explicit all-workspaces toggle, `?focus=<id>` deep links |
| Shared multilingual request composer (Home + mobile floating **Ask** sheet) | Simulated offline | Splits mixed goods/service requests, resolves ambiguous `IST` weekdays, preserves scoped MR/HI/EN corrections, speaks structured readbacks including `₹410` quotes |
| Resilient draft recovery & idempotent enquiry retries | Implemented (local) | Optional `pendingOps` persisted in Postgres + owner-scoped browser storage; `0016` enforces revision checks; conflicts block Explore/send until resolved |
| Role-aware invoice lookup & claim navigation | Implemented (local) | Exact ref queries before history limits; shop → `/merchant?tab=2&focus=...`, supplier → `/supplier?tab=invoices&focus=...`; preserves `₹0 newly billed`; clarifies duplicate refs |
| Hybrid organization acting as retail seller, buyer, and wholesale supplier | Implemented (local) | Membership + capability checks aligned across DB, API, and UI (`0011`) |
| Dynamic catalogue variants, carton conversions & services | Implemented (local) | `sku >= 100`, private listing drafts (`0013`), DB triggers blocking service stock |
| Grocery ₹2,400 PO/invoice/₹300 shortage/23-bottle reconciliation | Implemented (local) | Full three-role connected workflow + disposable runner |
| Stationery 30/18/12/₹360–₹410/PO/12→30 and 10→28+2 partial delivery | Implemented (local) | Retailer-private links keep buyer PII and wholesale costs isolated |
| Document-binding service enquiry | Implemented (local) | Zero rows created in `stock_balances` or `inventory_movements` |
| Direct-checkout limits (`20` lines, `1–100` packs) & availability enquiries (`1–9,999`) | Implemented (local) | Shared limits in `lib/checkout-limits.ts`, API validation, and `0012`/`0013` |
| Receipt document ownership & private signed previews | Implemented (local) | Single active draft owner (`0009`), separate order/invoice slots |
| Single-attempt trial credit protection & per-stage accounting | Implemented (local) | Server-controlled via `SAMATVA_TRIAL_SINGLE_ATTEMPT=1`; tracks `retriesUsed` and `pollAttempts` |
| Multilingual basket assist, voice readback & document OCR | Simulated offline / prior sample live test | Offline runs enforce `SAMATVA_DISABLE_SARVAM=1`; prior live checks used small synthetic printed pages only |
| Translate & Transliteration adapters (`lib/sarvam-extensibility.ts`) | Simulated | Deterministic mocked adapters only; no live endpoints configured |
| Payments, rider dispatch, real SMS/soundbox, hosted production deploy | Planned | Out of scope for `v0.6.0` |

## 3. Release Checkpoint Verification (`0001–0016`, `SAMATVA_DISABLE_SARVAM=1`)

All checks ran offline against isolated disposable local Supabase stacks with `SARVAM_API_KEY` unset (zero live Sarvam calls, zero development database changes):

| Check | Command | Result |
| --- | --- | --- |
| Unit & regression tests | `SAMATVA_DISABLE_SARVAM=1 env -u SARVAM_API_KEY npm test` | **72 / 72 PASS** (`390.6 ms`) |
| Independent catalogue checks | `samatva-catalog-recheck.mjs` + `samatva-0012-regressions.mjs` | **16 / 16 PASS** |
| TypeScript check | `npm run typecheck` | **PASS** (0 errors) |
| Secret & service-role scan | `npm run security:scan` | **PASS** (193 files, 0 secret patterns, 0 `service_role` in `app/` or `lib/`) |
| Whitespace check | `git diff --check` | **PASS** |
| Production build | Next.js production build inside `run-phase6-acceptance.mjs` | **PASS** |
| Phase 6 browser acceptance | `scripts/verify-phase6-browser.mjs` | **6 / 6 PASS** (0 page errors, 0 Sarvam, 0 leaks) |
| Phase 6 review probes | `scripts/verify-phase6-review-browser.mjs` | **6 / 6 PASS** |
| Phase 6 post-`0015` recheck & recovery hardening | `scripts/verify-phase6-recheck-browser.mjs` | **PASS** (Blockers 1–4, `ST-118`, `₹410` quote handoff, unversioned DB/API `409`, second edit `21 → 409`, failed pending save = `0` requests) |
| Draft recovery regression | `scripts/verify-draft-recovery.mjs` | **2 / 2 PASS** (final stored count `21`, `Reused original operation ID true`, `1` service enquiry) |
| Phase 5 DB/RLS/transactions | `scripts/verify-phase5-db.mjs` | **11 / 11 PASS** |
| PostgreSQL 17 backup & restore | `scripts/verify-restore.mjs` | **5 / 5 PASS** (identical counts, RLS enabled, grants revoked, isolation `own=10, other=0`, `IMMUTABLE_LEDGER` preserved) |
| Phase 4 ₹2,400 demo | `scripts/run-phase4-demo.mjs` | **PASS** (`15.0 s`, 0 Sarvam, 0 page/console errors) |
| Phase 5 & legacy regressions (`0001–0016`) | `verify-phase5-journey-browser.mjs`, `verify-phase5-integrity-browser.mjs` (`10/10`), `verify-phase5-trade-browser.mjs`, `verify-phase5-browser.mjs`, `verify-db-and-transactions.mjs` (`18/18`), `verify-browser.mjs` (`12/12`), `verify-fresh-shop-browser.mjs` (`4/4`) | **ALL 7 PASS** |

## 4. Known Limitations

- **Live AI unverified at scale:** Live Sarvam transcription, interpretation, Bulbul speech synthesis, Document AI, Translate, and Transliteration remain disabled offline (`SAMATVA_DISABLE_SARVAM=1`). The multi-intent request resolver runs deterministically/simulated until separately authorized live testing.
- **Buyer-side service provider names:** Buyer views of `service_enquiries` display `"Service provider"` instead of the provider's organization name under existing buyer RLS on `organizations` (kept intentionally without widening table access).
- **Physical device coverage:** Real-device microphone permissions (`getUserMedia` denial) and phone camera uploads have not been tested on physical hardware; `Speak` honestly indicates sample mode when offline.
- **Database upgrade sequencing:** Apply forward migrations `0001–0016` in order before running this release against an older local database.
- **No external money or logistics:** Synthetic prices, delivery fees, and time windows are illustrative. Payment checkout, webhooks, courier dispatch, external messaging, and hosted production infrastructure remain future milestones (see [phase-3-runbook.md](phase-3-runbook.md)).
