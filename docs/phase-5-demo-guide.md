# SAMATVA Phase 5 Demo Guide

All instructions below run offline against a **disposable local Supabase stack** with **`SAMATVA_DISABLE_SARVAM=1`** (zero live Sarvam calls, zero credits spent). Do not reset or modify the development database (`SAMATVA` on port `54322`).

## Seeded Synthetic Accounts

Password for all local synthetic accounts: `SamatvaLocal#2026`.

| Account | Identity / Workspace | Capabilities |
| --- | --- | --- |
| `buyer1@samatva.local` | Meera Deshmukh (Personal buyer) | `buy` |
| `kiran@samatva.local` | Kiran Stationery (`Kothrud, Pune`) | `sell_retail`, `procure`, `buy` |
| `deccanpaper@samatva.local` | Deccan Paper Co. (`Pune`) | `sell_wholesale`, `buy` |
| `bindery@samatva.local` | Pune Bindery Studio (`Kothrud, Pune`) | `service_provider`, `buy` |
| `kitchen@samatva.local` | Sahyadri Kitchen (`Baner, Pune`) | `procure`, `sell_retail`, `buy` |
| `buildsupply@samatva.local` | Kothrud BuildSupply (`Kothrud, Pune`) | `sell_retail`, `sell_wholesale`, `procure`, `buy` |
| `asha@samatva.local` / `ravi@samatva.local` / `sahyadri@samatva.local` | Existing Phase 3/4 ₹2,400 grocery demo (unchanged) | `sell_retail` / `sell_wholesale` |

## 1. Stationery Procurement Walkthrough (B2C + Private B2B + Service)

1. Sign in as `buyer1@samatva.local` and open `/explore`.
2. Search `vahi` (simulated transliteration maps it to `वही` and matches **A5 ruled notebook**, SKU `10`).
3. Click **Enquire** on **Kiran Stationery**, enter quantity `30`, needed date, pickup area `Kothrud, Pune`, and submit.
   - Verify no order or stock reservation is created yet.
4. In a separate browser context, sign in as `kiran@samatva.local` and open `/procurement`.
   - Kiran sees **18 available · 12 short**.
   - Send a private procurement request for `12` units to **Deccan Paper Co.** (zero buyer PII is shared; `enquiry_procurement_links` is retailer-private under RLS).
5. In a third context, sign in as `deccanpaper@samatva.local` and open `/procurement`.
   - Confirm no buyer name, retail price or customer enquiry appears.
   - Submit a wholesale quote: `1` carton × `12` units @ `₹30` (`₹360` delivered), arrival `Friday 3–5 pm`.
6. Back in **Kiran Stationery**, approve the quote → Purchase Order is issued, **stock stays 18**.
7. Record physical receipt of `12` units with invoice `DP-INV-001` → stock updates transactionally to **30**.
   - (Optional variant: receive `10` units instead → stock becomes `28` and a shared `2`-unit / `₹60` shortage claim opens automatically.)
8. Kiran clicks **Offer retail terms (`₹1,350`)** (`₹45 × 30`).
9. Back in `buyer1@samatva.local`, review the retail-only offer (zero wholesale price shown) and click **Confirm order terms** → creates a `Requested` order. Stock reserves only when Kiran accepts the order.
10. Adjacent service flow: on `/explore?tab=services`, request a quote from **Pune Bindery Studio** for *Document spiral binding*. Quote and accept under `/procurement#services` — confirm **0** rows in `stock_balances` and `inventory_movements`.

## 2. Dynamic Variant Creation & Private Drafts (No Source Code Changes)

1. Sign in as `kiran@samatva.local`, open `/explore`, and click **Publish variant**.
2. Enter `A4 Copier Paper 75 GSM` (`500 sheets ream`, carton multiplier `5`).
3. To keep it private while preparing, select **Save as unpublished draft** and save. Reopen **Publish variant → Private drafts** to resume. Private drafts have no public SKU, conversion, offer, stock row or search entry, and only active shop owners and managers can view them.
4. To publish, clear **Save as unpublished draft**, enter an explicit positive retail price (`₹280`) and explicit opening stock (`6`; zero is valid), then confirm. A dynamic SKU `>= 100` is allocated automatically and appears immediately for buyers.

## 3. Running Automated Suites Safely

Always use separate disposable databases for the transaction suite, invoice demo and browser suites so shared fixtures (`PO-025`, `ST-118`, Asha oil `0:0:0`) and per-minute assistant rate limits never collide:

```bash
SAMATVA_DISABLE_SARVAM=1 npm test
npm run typecheck
npm run security:scan
node scripts/run-phase4-demo.mjs        # disposable ₹2,400 grocery demo (auto-teardown)
```

Before running Phase 5 scripts manually, point the environment variables (`SAMATVA_BASE_URL`, `SUPABASE_DB_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`) at your disposable `0001–0013` stack and stop the temporary preview server and container on exit:

- `scripts/verify-phase5-db.mjs` — multi-capability roles, quote-award protection, `pool` rejection, checkout limits (`20` lines, `1–100` qty), dynamic `SKU 100`, service `SERVICE_NO_CHECKOUT`, and `0013` private draft visibility/concurrency.
- `scripts/verify-phase5-integrity-browser.mjs` — private drafts, preserved quantities, corrections, quote/order limits, and duplicate order retries.
- `scripts/verify-phase5-trade-browser.mjs` — three simultaneous browser contexts for the full stationery trade flow, partial receipt, and pack UI cases.
- `scripts/verify-phase5-journey-browser.mjs` — `/home` → `/explore` → `/market` readback and quantity preservation journey.
- `scripts/verify-phase5-browser.mjs` — responsive navigation, floating island, transliteration alias, and explicit variant publishing (`320–1440px`).

```bash
npx -y supabase stop --workdir "$DISPOSABLE_WORKDIR" --no-backup
```
