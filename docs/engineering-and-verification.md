# Engineering & Verification Summary (`v0.5.0`)

Consolidated public engineering record for SAMATVA through migration `0013_catalog_drafts.sql`. See [architecture.md](architecture.md), [design-system.md](design-system.md), [phase-5-catalogue-integrity.md](phase-5-catalogue-integrity.md), [phase-5-demo-guide.md](phase-5-demo-guide.md), and [phase-3-runbook.md](phase-3-runbook.md) for operational detail.

## 1. Migration Ledger (`0001–0013`)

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

## 2. Capability Status Matrix

| Capability | Status | Notes |
| --- | --- | --- |
| Personal + multi-business workspaces & capability switching | Implemented (local) | Verified with RLS scoping and stale-response guards |
| Hybrid organization acting as retail seller, buyer, and wholesale supplier | Implemented (local) | Membership + capability checks aligned across DB, API, and UI (`0011`) |
| Dynamic catalogue variants, carton conversions & services | Implemented (local) | `sku >= 100`, private listing drafts (`0013`), DB triggers blocking service stock |
| Grocery ₹2,400 PO/invoice/₹300 shortage/23-bottle reconciliation | Implemented (local) | Full three-role connected workflow + disposable runner |
| Stationery 30/18/12/₹360/PO/12→30 and 10→28+2 partial delivery | Implemented (local) | Retailer-private links keep buyer PII and wholesale costs isolated |
| Document-binding service enquiry | Implemented (local) | Zero rows created in `stock_balances` or `inventory_movements` |
| Direct-checkout limits (`20` lines, `1–100` packs) & availability enquiries (`1–9,999`) | Implemented (local) | Shared limits in `lib/checkout-limits.ts`, API validation, and `0012`/`0013` |
| Design system, responsive layouts (`320–1440 px`) & floating island nav | Implemented (local) | `app/tokens.css`, `app/phase5.css`, safe-area mobile capsule |
| Receipt document ownership & private signed previews | Implemented (local) | Single active draft owner (`0009`), separate order/invoice slots |
| Single-attempt trial credit protection & per-stage accounting | Implemented (local) | Server-controlled via `SAMATVA_TRIAL_SINGLE_ATTEMPT=1` |
| Multilingual basket assist, voice readback & document OCR | Simulated offline / prior sample live test | Offline runs enforce `SAMATVA_DISABLE_SARVAM=1`; prior live checks used synthetic printed pages only |
| Translate & Transliteration adapters (`lib/sarvam-extensibility.ts`) | Simulated | Deterministic mocked adapters only; no live endpoints configured |
| Payments, rider dispatch, real SMS/soundbox, hosted production deploy | Planned | Out of scope for `v0.5.0` |

## 3. Release Checkpoint Verification (`SAMATVA_DISABLE_SARVAM=1`)

Checks executed offline for this `v0.5.0` release checkpoint:

| Check | Command | Result |
| --- | --- | --- |
| Unit & regression tests | `SAMATVA_DISABLE_SARVAM=1 npm test` | **56 / 56 PASS** |
| TypeScript check | `npm run typecheck` | **PASS** (0 errors) |
| Secret & service-role scan | `npm run security:scan` | **PASS** (168 files, 0 secret patterns, 0 `service_role` in `app/` or `lib/`) |
| Whitespace check | `git diff --check` | **PASS** |
| Production build | `node scripts/build-local.mjs` | **PASS** |

Additional disposable-database and Chromium suites maintained in `scripts/` (run against isolated local stacks with migrations `0001–0013`):

- `scripts/verify-phase5-db.mjs` — hybrid roles, quote-award protection, `pool` rejection, checkout limits, `SKU 100`, service/draft rejection, and `0013` manager-only draft concurrency.
- `scripts/verify-phase5-integrity-browser.mjs` — private drafts, quantity preservation, corrections, quote/order limits, and duplicate order retries.
- `scripts/verify-phase5-trade-browser.mjs` — three simultaneous browser contexts for stationery procurement, partial delivery, and pack UI cases.
- `scripts/verify-phase5-journey-browser.mjs` — `/home` → `/explore` → `/market` dynamic readback and quantity handoff.
- `scripts/verify-phase5-browser.mjs` — responsive navigation (`320–1440 px`), floating island, transliteration alias, and variant publishing.
- `scripts/run-phase4-demo.mjs` / `scripts/verify-phase4-demo.mjs` — isolated ₹2,400 grocery demo with auto-teardown.
- `scripts/verify-db-and-transactions.mjs`, `scripts/verify-browser.mjs`, `scripts/verify-fresh-shop-browser.mjs`, and `scripts/verify-restore.mjs` — baseline concurrency, multi-role browser, fresh-shop onboarding, and PostgreSQL 17 backup/restore checks.

Keep the invoice demo, transaction suite, and browser suites on separate fresh fixtures so shared stock and per-minute assistant rate limits do not interfere.

## 4. Known Limitations

- **Live AI unverified at scale:** Live Sarvam transcription, interpretation, Bulbul speech synthesis, Document AI, Translate, and Transliteration are disabled in offline verification (`SAMATVA_DISABLE_SARVAM=1`). Earlier live Document AI and speech checks used small synthetic samples only; noisy audio, handwriting, and real phone cameras require field validation.
- **Database upgrade sequencing:** Apply forward migrations `0001–0013` in order before running this release against an older local database. Existing unpriced public legacy items have no automatic draft marker and should be reviewed separately before a production rollout.
- **No external money or logistics:** Synthetic prices, delivery fees, and time windows are illustrative. Payment checkout, provider webhooks, courier dispatch, and external messaging are planned for future milestones.
- **Local-only hosting:** Production HTTPS, transactional SMTP, distributed rate limiting, Auth CAPTCHA, managed PITR backups, and monitoring are required before accepting real user data (see [phase-3-runbook.md](phase-3-runbook.md)).
