# SAMATVA architecture

## Current implementation (Phase 7)

Next.js 16.5 App Router, React 19, TypeScript 5.9, and Supabase (PostgreSQL 17, Auth, RLS, Storage, Realtime). The public welcome page at `/` sends signed-in users to `/home` and visitors to sign-in. Old `/sample` links resolve to Home through the same access checks. Connected universal commerce spans `/home`, `/explore`, `/market`, `/procurement`, `/activity`, `/scan`, `/merchant`, `/supplier`, `/account` and `/onboarding` with migrations `0001–0019` and synthetic seed fixtures across Grocery, Stationery, Construction, Restaurant procurement and Services.

### Entry and navigation

- Sign-in and email confirmation default to Home. Explicit internal destinations such as `/market` still open directly. A failed connection offers a retry and a link to the welcome page.
- The shared island stays mounted as users switch pages. Ask Sam uses the active workspace and language. Personal Home has six shortcuts. Business workspaces retain their task lists.
- The isolated local tour uses a server-selected synthetic buyer. The [hosted evaluator demo](https://samatva-market.vercel.app/) creates a separate anonymous Supabase buyer in each fresh browser session. Both modes require disabled Sarvam calls.

### Hosted evaluator setup

- Use a dedicated Supabase project. Apply migrations 0001–0030 to an empty database. Run `node scripts/evaluator-seed.mjs` and apply the resulting SQL once. It rejects nonempty projects and leaves the synthetic accounts without login passwords. Keep the ordinary local seed out of hosted deployments.
- Enable anonymous sign-ins and configure the public origin and callback redirects for `/auth/callback?next=/home` and `/auth/callback?next=/reset-password`. Create the private `supplier-docs` bucket for JPEG and PNG files up to 5 MiB.
- Configure the Vercel project with `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, a random server-only `RATE_LIMIT_SALT`, `SAMATVA_DISABLE_SARVAM=1` and `SAMATVA_EVALUATOR_PROJECT` matching the dedicated Supabase project reference. Leave local tour flags, seed credentials and provider keys unset.
- Verify the public deployment with `node scripts/verify-evaluator.mjs https://samatva-market.vercel.app` using a Playwright Chromium installation. This creates three guest accounts and a synthetic request. Signing out ends access to the guest session but does not erase stored records.
- Migrations `0017–0019` add usage reservations, an append-only attempt history and document job coordination. Run `node scripts/run-phase7-acceptance.mjs` against disposable fixtures to check the upgrade, restoration and browser flow.

### Phase 6 experience updates (`0014_phase6_workspace_context.sql`)

- **Task-first shell & role context (6A):** `profiles.last_acting_mode`, `public.set_workspace_context()`, compact desktop header with Workspace popover, hybrid role separation (`Selling` vs `Supplying`), and mobile floating island `Home · Explore · Ask · Activity · Scan`.
- **Shared multi-intent composer & drafts (6B):** `lib/request-draft.ts`, `lib/date-resolve.ts` (IST weekday ambiguity), `lib/i18n.ts` (EN/HI/MR), `/api/requests/resolve`, `/api/requests/draft`, and owner-scoped `public.request_drafts` (opaque UUIDs instead of raw text in URLs or `localStorage`).
- **Prioritized tasks & deep links (6C):** `lib/activity-priority.ts`, `getUnifiedActivity()` task buckets (`needs_you | waiting | completed`), open claims surfacing, `?focus=<id>&org=<orgId>&mode=<mode>` Trade links, explicit consequence labels (`Approve ₹410 purchase order`, `Confirm 12 received`, `Accept ₹1,350 pickup offer`), and buyer `Withdraw enquiry`.
- **Scoped styling & accounting (6D):** `.p6-*` styles in `app/phase6.css` (imported only inside `ConnectedShell`, isolating public `/`), category SVGs on Explore cards, and `retriesUsed` / `pollAttempts` tracking in `lib/provider-usage.ts`.

### Phase 5 stability updates through 0013

Migration 0011 adds hybrid membership checks and quote award protections. Migration 0012 validates dynamic catalogue items at checkout. Migration 0013 separates private listing drafts from searchable products and limits draft access to active workspace owners and managers. [Read the current rules and offline checks](phase-5-catalogue-integrity.md) before extending these flows.

### Phase 5 architectural extensions (`0010_phase5_universal_commerce.sql`)
- **Universal multi-capability workspaces (5A):** `organizations.capabilities` (`buy`, `sell_retail`, `sell_wholesale`, `service_provider`, `procure`), `profiles.last_workspace_id`, `get_my_workspaces_v2()`, `create_business_workspace_v2()`, and updated `verify_org_kind_shop()` / `verify_org_kind_supplier()` triggers so one organization can both buy/sell retail and distribute wholesale without role lock-in.
- **Dynamic catalogue & services (5B):** `catalog_categories`, `catalog_products`, lifted `catalog_variants_sku_check` (`sku >= 0`, `catalog_variant_sku_seq` starting at `100`), lifted `order_lines_quantity_check` (`1..9999`), `unit_conversions`, strictly private `wholesale_offers`, `service_listings`, and `private.block_service_inventory()` triggers blocking service SKUs from `stock_balances` and `inventory_movements`.
- **Connected B2C + Private B2B trade (5C):** `availability_enquiries` (customer ↔ retailer), `procurement_requests` + `supplier_quotes` (retailer ↔ distributor), retailer-private `enquiry_procurement_links` (RLS blocks suppliers from seeing customer demand triggers or PII), `service_enquiries` (zero stock), and transactional RPCs (`create_availability_enquiry`, `create_procurement_request`, `submit_supplier_quote`, `respond_supplier_quote`, `receive_procurement_delivery`, `offer_enquiry_fulfilment`, `respond_availability_enquiry`, `create_service_enquiry`, `quote_service_enquiry`, `respond_service_enquiry`).
- **Design system & navigation (5D):** Centralized CSS tokens (`app/tokens.css`, `app/phase5.css`), forest/ivory/gold palette, Fraunces + DM Sans + Devanagari fallbacks, 4px spacing, consistent radii (`12/16/24/32/999px`), adaptive desktop header, and centered safe-area-aware mobile floating island (`Home | Explore | Voice | Activity | Scan`).
- **Sarvam credit protection & extensibility:** Server-controlled single-attempt trial mode (`SAMATVA_TRIAL_SINGLE_ATTEMPT=1` via `lib/config.ts`), per-stage accounting (`lib/provider-usage.ts`), and mocked `translateMessage` / `transliterateSearchTerm` adapters (`lib/sarvam-extensibility.ts`) with zero live calls.

| Code | Responsibility |
|---|---|
| app/market/page.tsx, app/components/buyer-dashboard.tsx | Shopper basket and order review |
| app/components/merchant-dashboard.tsx | Merchant queue, document review, receiving and approvals |
| app/api/document/route.ts, lib/document.ts | Local POST, one JPEG/PNG, Sarvam Extract, bounded job polling and nullable draft fields. No partial job acceptance |
| lib/delivery.ts, lib/count.ts | Exact pack matching, integer paise, duplicate invoice checks, historical receipts and allocation of a mixed load |
| app/api/voice/route.ts | Server secret, local origin guard, size limits, timeouts and simple per-process rate limit |
| lib/sarvam.ts | Saaras audio, Sarvam 105B structured drafts and Bulbul response |
| lib/market.ts | Catalogue, validation, merchant quotes, order transitions and oil receipts |
| lib/receiving.ts | Three-way pack comparison and simulated transaction candidate matching |
| tests | Synthetic business cases and mocked API contract checks |

## Target design

Adopt a modular monolith first. Keep the Next.js UI and server API in one repo with Postgres, private object storage and a background worker. Move heavy tasks to a queue before considering separate services.

~~~mermaid
flowchart TD
  A[Household or hotel] --> C[Next.js mobile web]
  B[Merchant, wholesaler or distributor] --> C
  C --> D[Authenticated server API and role checks]
  D --> E[Multilingual assistant]
  E --> F[Saaras · 105B · Bulbul]
  D --> G[Camera and uploads]
  G --> H[Private objects and extraction worker]
  H --> I[Sarvam Document AI]
  I --> J[Review proposed lines and evidence]
  E --> J
  J --> K[Catalogue, receipts and claims]
  D --> L[Basket pricing, RFQ and slots]
  L --> M[Order and fulfilment transactions]
  K --> N[(Postgres with PostGIS)]
  M --> N
  D --> O[Payments and adjustments]
  P[Verified provider events] --> O
  O --> N
  N --> Q[Transactional outbox]
  Q --> R[Notifications, realtime updates and reporting]
  R --> C
~~~

## Ownership and data

Use separate business and personal workspaces. A business can buy wholesale and sell retail. Memberships grant scoped roles such as owner, cashier, warehouse, driver or procurement staff. Only the affected counterparties see an order. Customers see public price, availability and promised window, never another household's cart, supplier rates or address.

| Domain | Core records and invariants |
|---|---|
| Identity and trust | users, businesses, memberships, storefronts, verification checks, consent, reports. Label each verified attribute separately. A verified telephone number proves only access to that number. |
| Catalogue | products, pack variants, approved aliases per shop, current offers and price history. A box requires a confirmed multiplier. A size change creates another variant. |
| Inventory | receipt and return events, signed movements, holds, reservations. Available = on hand minus reserved minus held. Confirmed receipts add physical packs, acceptance reserves them, handoff consumes and releases the reservation atomically. |
| Procurement | suppliers, purchase orders, line commitments, document versions, delivery counts, discrepancies, replies and allocations. Each replacement points back to the shortage it resolves. |
| Sales | baskets, quotes, price snapshots, orders, line substitutions, cancellations, refunds. Buyers approve every material change to products, fees and terms. |
| Fulfilment | service zones, slot cutoff, maximum orders and load, group runs, assignments, proof of handoff. No assumption that every shop has the same quiet hours. |
| Money | invoices, provider events, receipts, open balances, journal entries, allocations and reversals. Store integer paise and currency. Keep physical movement independent of payment. Require balanced journal postings. |
| Wholesale | hotel shopping lists, recurring drafts, quote requests, bid revisions, deadlines, awards, purchase orders. Compare delivered cost, units, minimum quantities and availability. |
| Audit | source references, document crop or page, actor, time, approval, event ID and superseded event. Preserve history with compensating entries. |

Primary keys are stable IDs. Scope records by tenant, enforce row-level policies and check membership on the server. Use a separate counterparty projection with the minimum shared fields. Unique keys cover tenant plus command ID, provider plus merchant plus event ID, and receipt plus source line. Use optimistic versions for edits. Lock inventory and slots in stable order for checkout. Commit transitions and notification outbox rows together. Retry delivery with idempotent consumers.

## Six interacting workflows

### 1. Voice and shopping
Capture only on tap, show an editable transcript, constrain model output to approved products, ask for servings, missing units or pantry exclusions in the user's language. No model-generated prices. If a recipe ingredient is unavailable, flag it and offer manual selection. Never silently substitute. Support typed fallback and spoken readback. Treat all document and voice text as untrusted data with no authorization to write or message.

### 2. Find a shop and share delivery
Request location permission or accept a manual locality. Filter PostGIS coverage, current store hours, slot capacity and catalogue freshness. Require a complete basket. Show unavailable variants. Rank eligible shops by the buyer's chosen priority such as delivered price or time. Display item sum, service fees, delivery, ETA and stock confirmation time. Break equivalent ties fairly and record why a shop was ranked. No sponsored priority. Record small-shop impressions and acceptance rates for fairness review.

Group only accepted orders for the same merchant, zone and compatible time window. Merchant sets route cost, subsidy, cutoff, load cap and minimums. Quote an upper fee bound. At cutoff allocate integer paise fairly, reconcile differences and refund reductions. Never raise the agreed price after a cancellation. If underfilled, offer the quoted service, consent-based rescheduling, pickup or cancellation. Track actual staff minutes and travel cost. Allow split orders only after explicit fee and timing approval. Hide full addresses until assignment.

### 3. Digitize orders and stock
Capture a paper list in-store or upload a photo received on WhatsApp. Optionally suggest nearby shops for fresh on-site captures. For uploads, ask the business name in the speaker's language. Use a selected contact or manual entry and require confirmation. Store no full phonebook. Never infer remote shop location from the uploader's coordinates.

Upload to private storage, run [Document AI Extract](https://docs.sarvam.ai/doc-ai/extract/overview) in a retryable job, preserve nullable fields and highlight source locations. Review uncertain quantities, units, promotional packs, duplicate documents and price changes. A list creates a purchase draft. A bill records a claim. Only an approved physical receipt enters inventory. Unsupported tax, discount or weight conversions go to review.

### 4. Reconcile and remember
Compare confirmed SKU, quantity, unit rate and actual count. Unknown count differs from zero. Keep unauthorized substitutions on hold. Calculate the value at issue separately from realized savings. Draft a translated supplier message. User approves the exact recipient and message. A scoped link or authenticated reply records a promise. On a later delivery, show old and new quantities separately. For 12 newly ordered bottles plus 2 owed, allocate 2 against the shortage and 12 to the new purchase in one transaction. Never create a second charge for the replacement. Report unresolved balances with links to evidence.

### 5. Payment and ledger
Integrate approved payment-provider sandbox checkout first. Confirm payments on the server through verified provider events and status checks, validate amount, currency and merchant, deduplicate references and handle failed, pending, refunded and partial states. Equal amounts can be different transactions. Log cash or credit manually with approval. No background microphone, soundbox automation or SMS access. Never treat a browser success screen as proof of payment.

### 6. Business network
Expose a read-only assistant over scoped ledger queries. Show source links with every balance or claim. Add order-scoped messages, tap-to-call, alerts, low-stock suggestions, opt-in merchant transfers and recurring procurement. Allow restaurants and hotels to compare sealed wholesale quotes until deadline, then select an offer. Keep supplier pricing private. Each accepted bid creates the same purchase and receiving records as a manual order.

## API and operational boundaries

| Planned endpoints | Contract |
|---|---|
| POST /api/voice | Current local route. Audio to transcript, text to basket, or approved text to speech. Add auth, durable quotas and size enforcement at the edge before hosting. |
| POST /documents, GET /documents/:id, POST /receipts/confirm | Upload or job handle, extraction result, idempotent receipt with reviewer and source version |
| POST /quotes, POST /orders, POST /orders/:id/events | Expiring shop offers, reviewed totals, expected version and explicit state transition |
| POST /claims/:id/replies, POST /claims/:id/allocations | Scoped supplier response, confirmed later receipt and original claim |
| POST /slots, POST /runs/:id/close | Merchant policy, capacity and final allocation with fee ceiling |
| POST /checkout, POST /provider/events | Provider session, verified status and retry-safe ledger allocation |
| POST /rfqs, POST /rfqs/:id/bids, POST /rfqs/:id/award | Item specifications, private quotation and authorized award |

For deployment use HTTPS, scoped secrets, isolated staging, short-lived signed file access, deletion and retention controls, anonymized demo data and consent before cloud processing. Minimize raw audio retention. Store no secrets in browser logs or public fixtures. Support offline drafts only, with conflict review on reconnect. Queue external calls with deadlines and retry bounds. Monitor errors, model usage, review rates, negative inventory attempts and unfulfilled claims. Test backup restoration and tenant isolation before accepting real records.
