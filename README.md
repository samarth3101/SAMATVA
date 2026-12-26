# SAMATVA · समत्व

**One identity. One connected ecosystem. Equal opportunity to grow.**

Sarvam Year-End Hackathon · Open Initiative · `v0.5.0` (Phase 5 local checkpoint, migrations `0001–0013`)

[Market walkthrough video](https://github.com/samarth3101/SAMATVA/raw/refs/heads/main/docs/walkthrough.mp4) · [Bilingual delivery check video](https://github.com/samarth3101/SAMATVA/raw/refs/heads/main/docs/receiving.mp4) · [Run locally](#setup) · [Architecture](docs/architecture.md) · [Verification](docs/engineering-and-verification.md)

## Why SAMATVA exists

Commerce is fragmented across disconnected apps, paper bills, voice notes and private phone calls. A household asks for dinner ingredients or notebooks in its own language without knowing which local shop actually has them. A retailer balances walk-in customers, mismatched WhatsApp bills and phone-based restocking. A distributor receives partial-delivery claims with no shared history. Service providers operate outside product catalogues altogether.

SAMATVA connects buyers, retailers, wholesalers, distributors, service providers and business operators under one identity and one reliable record of stock, quotes, commitments and approvals. Grocery is the original neighbourhood demonstration category; the underlying workspaces, catalogue and trade flows extend across stationery, construction materials, restaurant procurement and quote-based services.

Every participant sees:
- What they can do from their active workspace.
- What requires attention or approval next.
- Who they are transacting with — without leaking private wholesale prices or buyer data.

## Product overview

![SAMATVA desktop home workspace showing unified search, attention items and multi-capability identities](docs/screenshots/home-1440.png)

| Mobile home (`390 px`, floating island) | Dynamic catalogue explorer (`1440 px`) | Connected B2C + B2B trade desk (`1440 px`) |
| --- | --- | --- |
| ![SAMATVA mobile home workspace with centered floating island navigation](docs/screenshots/home-390.png) | ![SAMATVA explore screen spanning grocery, stationery, construction, restaurant supplies and services](docs/screenshots/explore-1440.png) | ![SAMATVA trade desk separating customer availability enquiries from private B2B procurement](docs/screenshots/procurement-1440.png) |

## Connected workflows

### 1. Grocery: two ₹2,400 documents and a ₹300 shortage
Open the [Marathi purchase order](public/order-mr.png) and [English invoice](public/invoice-en.png). Both total ₹2,400 and carry the same total weight of tea.

1. **Check pack variants:** Six `250 g` tea packs were ordered; twelve `125 g` packs were billed. The merchant decides whether substitutes belong on the shelf.
2. **Count physical goods:** Twelve ₹150 oil bottles were billed; ten arrived. Confirmed receipt offers ten bottles for sale and records a `2`-bottle (`₹300`) supplier claim.
3. **Fulfil a customer order:** A buyer compares complete-basket quotes and chooses pickup or a shared delivery window. Acceptance reserves one bottle; handoff leaves nine.
4. **Reconcile a mixed arrival:** Fourteen bottles arrive on the next truck. Two close the earlier shortage and twelve attach to the new ₹1,800 bill. **Final available stock is 23 bottles.**

![SAMATVA sample showing a grocery basket and nearby shop options](docs/market.png)

A supplier's promise leaves shelf availability unchanged until the merchant confirms physical receipt. Uploaded documents bind to a single active draft owner with separate order and invoice slots and private signed previews.

### 2. Stationery: B2C enquiry to private B2B restocking
1. A buyer enquires for **30 A5 ruled notebooks** from Kiran Stationery (`Kothrud, Pune`) — no order or reservation is created yet.
2. Kiran sees **18 available · 12 short** and sends a private procurement request for **12** units to Deccan Paper Co. Retailer-private links keep buyer identity and retail terms hidden from the distributor.
3. Deccan submits a wholesale quote (e.g., `1` carton × `12` @ `₹30` = `₹360`). Older quotes are retired automatically once an award is made, and expired quotes persist as `expired`.
4. Approval issues a purchase order with zero stock change. Physical receipt updates stock transactionally (`12 → 30`, or partial `10 → 28` plus an open `2`-unit / `₹60` claim).
5. Kiran offers retail terms (`₹1,350`). The buyer explicitly confirms before a `Requested` order is created.

### 3. Services without physical inventory
Quote-based services (such as document spiral binding at Pune Bindery Studio) share the same enquiry and workspace flow while database triggers block service SKUs from ever writing rows to `stock_balances` or `inventory_movements`.

## Current capabilities and evidence status

| Capability | Status | Details |
| --- | --- | --- |
| Multi-capability workspaces (`buy`, `sell_retail`, `sell_wholesale`, `service_provider`, `procure`) | Implemented (local) | One account manages personal and business workspaces; a hybrid organization can sell retail, procure and quote as a supplier (`0010`, `0011`) |
| Dynamic catalogue, unit conversions & private listing drafts | Implemented (local) | Database-backed categories, products and variants (`sku >= 100`), carton conversions, private wholesale offers, manager-only `catalog_listing_drafts` (`0013`) |
| Inventory, reservations & immutable ledger | Implemented (local) | PostgreSQL transactions, integer paise pricing, concurrency locks, unified direct checkout (`20` lines, `1–100` qty) vs availability enquiries (`1–9,999`) |
| Connected B2C + B2B trade, receipts & Realtime sync | Implemented (local) | Role-scoped RLS, private Realtime refresh across buyer, merchant, supplier and trade sessions, quote-award protection, strict fulfilment-mode preservation (`0011`) |
| Design system & responsive navigation | Implemented (local) | Forest, ivory and gold tokens (`Fraunces` + `DM Sans` + Devanagari fallbacks), adaptive desktop header, safe-area mobile floating island (`Home · Explore · Voice · Activity · Scan`) |
| Single-attempt AI trial credit protection & accounting | Implemented (local) | Server-controlled `SAMATVA_TRIAL_SINGLE_ATTEMPT=1` plus per-stage usage tracking across transcription, interpretation, readback, OCR, translation and transliteration |
| Saaras v4, Sarvam 105B, Bulbul v3 & Document AI Extract | Simulated offline / prior sample live checks | Offline verification enforces `SAMATVA_DISABLE_SARVAM=1`; prior live checks used small synthetic printed samples only (no handwriting, noisy shop audio or field phone cameras yet) |
| Translate & Transliteration adapters | Simulated | Deterministic local adapters in `lib/sarvam-extensibility.ts`; no live provider endpoints configured |
| Payment checkout, courier dispatch, SMS/soundbox & hosted deployment | Planned | Out of scope for `v0.5.0`; all sample prices, fees and accounts are synthetic |

## Architecture and stack

- **Application:** Next.js 16.5 App Router, React 19, TypeScript 5.9, Zod 4 validation
- **Backend & data:** Supabase (PostgreSQL 17, Auth, Row Level Security, private Storage, Realtime) with forward migrations `0001–0013`
- **Design system:** Centralized CSS tokens in [`app/tokens.css`](app/tokens.css) and [`app/phase5.css`](app/phase5.css) — see [docs/design-system.md](docs/design-system.md)
- **AI boundary:** Server-side integrations under `lib/sarvam.ts`, `lib/document.ts`, `lib/buyer-assist-guard.ts`, and `lib/dynamic-catalog-assist.ts`; deterministic application and database rules remain authoritative for prices, quantities, inventory and authorization
- **Key documentation:** [Architecture](docs/architecture.md) · [Catalogue integrity (`0013`)](docs/phase-5-catalogue-integrity.md) · [Design system](docs/design-system.md) · [Phase 5 demo guide](docs/phase-5-demo-guide.md) · [Phase 4 pilot guide](docs/phase-4-pilot-guide.md) · [Operations runbook](docs/phase-3-runbook.md) · [Engineering & verification](docs/engineering-and-verification.md) · [Roadmap](docs/plan.md)

## Setup

Use Node.js 26 and npm. All local workflows below run with `SAMATVA_DISABLE_SARVAM=1` (zero Sarvam credits).

```sh
git clone https://github.com/samarth3101/SAMATVA.git
cd SAMATVA
npm ci
```

### Option A — Guided offline sample (`/` only)

```sh
SAMATVA_DISABLE_SARVAM=1 npm run dev
```

Open `http://127.0.0.1:3000/` to explore the `localStorage` single-device walkthrough (meal request, shop comparison, ₹2,400 receiving check and replacement ledger).

### Option B — Connected local ecosystem

Requires a Docker-compatible runtime and the bundled Supabase CLI. Migrations `0001–0013` and synthetic seed fixtures load automatically on first startup.

```sh
npx supabase start
node scripts/build-local.mjs
node scripts/start-local-server.mjs
```

Open `http://127.0.0.1:3000/home` (Supabase Studio: `http://127.0.0.1:54323`, local Mailpit inbox: `http://127.0.0.1:54324`). If upgrading an existing local database, run `npx supabase migration up --local` instead of resetting.

Use separate browser profiles to test simultaneous roles. Local-only synthetic credentials are documented in [`supabase/seed.sql`](supabase/seed.sql) and [docs/phase-5-demo-guide.md](docs/phase-5-demo-guide.md); never seed these fixtures in hosted environments.

| Workspace | Route | Seeded local account |
| --- | --- | --- |
| Buyer (personal) | `/home`, `/explore`, `/market` | `buyer1@samatva.local` |
| Grocery merchant & supplier | `/merchant`, `/supplier` | `asha@samatva.local`, `ravi@samatva.local`, `sahyadri@samatva.local` |
| Stationery retailer | `/explore`, `/procurement` | `kiran@samatva.local` |
| Paper distributor | `/procurement` | `deccanpaper@samatva.local` |
| Bindery service provider | `/explore`, `/procurement` | `bindery@samatva.local` |
| Restaurant / Construction | `/explore`, `/procurement` | `kitchen@samatva.local`, `buildsupply@samatva.local` |

### Option C — Isolated ₹2,400 demo runner

To run the three-role grocery walkthrough on a clean disposable stack without touching your development database:

```sh
SAMATVA_DISABLE_SARVAM=1 node scripts/run-phase4-demo.mjs
```

For optional live sample testing, copy `.env.example` to an untracked `.env.local` and configure server-side credentials before deliberately disabling simulation mode. Live requests consume Sarvam credits.

## Verification results (`v0.5.0`, offline)

Executed with `SAMATVA_DISABLE_SARVAM=1`:

| Check | Result |
| --- | --- |
| `SAMATVA_DISABLE_SARVAM=1 npm test` | **56 / 56 pass** |
| `npm run typecheck` | **Pass** (0 errors) |
| `npm run security:scan` | **Pass** (168 files, 0 secret patterns, 0 `service_role` in `app/` or `lib/`) |
| `git diff --check` | **Pass** |
| `node scripts/build-local.mjs` | **Pass** |

Additional disposable-database and Chromium suites (`verify-phase5-db.mjs`, `verify-phase5-integrity-browser.mjs`, `verify-phase5-trade-browser.mjs`, `verify-phase5-journey-browser.mjs`, `verify-phase5-browser.mjs`, `verify-db-and-transactions.mjs`, `verify-browser.mjs`, `verify-fresh-shop-browser.mjs`, `verify-restore.mjs`) live under `scripts/` — keep suites on separate fresh seeded databases as detailed in [docs/engineering-and-verification.md](docs/engineering-and-verification.md).

## Limitations

- Live Sarvam speech recognition, interpretation, readback, Document AI, translation and transliteration are disabled during offline checks and have not been validated on noisy audio, handwritten bills or field phone cameras.
- Prices, fees, time windows and identities are synthetic; payments, rider dispatch and external notifications are not implemented.
- Hosted deployment hardening (HTTPS, verified SMTP, distributed rate limiting, Auth CAPTCHA, managed PITR backups and monitoring) is required before accepting real user records.

## Roadmap

1. **Live Sarvam sample evaluation:** Run a capped, single-attempt synthetic trial across speech transcription, correction with exclusion, readback and one printed bill.
2. **Field pilot:** Validate receipt review speed, mismatch catch rates, shared-run cost and phone-camera friction with consenting local merchants and a supplier.
3. **Production foundations:** Hosted Supabase/Postgres deployment, verified messaging and email delivery, payment sandbox checkout, and multi-location operational tooling.
4. **Broader ecosystem:** Cross-language B2B communication, recurring institutional procurement, sealed distributor quote comparison and fairness audits across neighbourhoods.
