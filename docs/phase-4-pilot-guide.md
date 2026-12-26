# SAMATVA Phase 4 Pilot Walkthrough & Field-Test Sheet

> **Evidence boundary:** Automated tests in `scripts/verify-phase4-demo.mjs` use synthetic data, fictional identities, and a clearly labelled simulated provider (`SAMATVA_DISABLE_SARVAM=1`, zero live Sarvam credits). Keep all synthetic results strictly separate from real merchant/supplier field measurements recorded below.

---

## 0. Repeatable Demo Stack & Pre-flight Checks (Do Not Reuse a Used Dev DB)

The development database already keeps previous test records (for example, Asha Kirana may already have `10` oil bottles and an existing `ST-118` invoice). Never reset the development database for a walkthrough. Instead, run the isolated repeatable demo script:

```bash
SAMATVA_DISABLE_SARVAM=1 node scripts/run-phase4-demo.mjs
```

This script:
1. Creates a disposable local Supabase stack (`SAMATVA_DEMO`, ports `55321–55324`) and applies migrations `0001–0013` + `supabase/seed.sql` (explicitly seeded with `private.business_date()` in `Asia/Kolkata`).
2. Checks required starting preconditions before opening the browsers:
   - `asha_oil` = `0:0:0` (`on_hand:reserved:held`)
   - Existing `ST-118` invoices for Asha Kirana = `0`
   - Open `delivery_slots` dated `>= private.business_date()` (`Asia/Kolkata`) exist for seeded shops
3. Builds and starts a temporary local app server on `http://127.0.0.1:3526` with `SAMATVA_DISABLE_SARVAM=1`, runs `scripts/verify-phase4-demo.mjs`, and **automatically stops both the server and `SAMATVA_DEMO`** on completion, error, `SIGINT`, or `SIGTERM`.

If you want to keep a fresh demo stack open for a live walkthrough, pass `--hold` (e.g. `SAMATVA_DISABLE_SARVAM=1 node scripts/run-phase4-demo.mjs --hold`) and press `Ctrl+C` when finished so both the server and disposable containers are stopped and removed cleanly.

### Supported Test Run Order & Stock Isolation

`scripts/verify-db-and-transactions.mjs` modifies **Asha Kirana's Sunflower oil stock** (even though it uses isolated invoice references like `PO-DB-025`/`ST-DB-118`). Always run the transaction suite and the three-person browser demo against **separate disposable seeded databases** (or run the browser demo first via `scripts/run-phase4-demo.mjs`):

1. **Browser demo (needs `asha_oil=0:0:0` and `ST-118=0`):** `SAMATVA_DISABLE_SARVAM=1 node scripts/run-phase4-demo.mjs` (refuses to start if ports/containers are busy, and `verify-phase4-demo.mjs` aborts with `DIRTY_DEMO_FIXTURE` if Asha already has oil or `ST-118`).
2. **Browser regressions (`verify-browser.mjs` + `verify-fresh-shop-browser.mjs`):** use isolated `PO-BRW-025`/`ST-BRW-118` and fresh unseeded accounts; safe consecutively on the same disposable DB after the demo.
3. **DB & transaction suite (`verify-db-and-transactions.mjs`):** run on its own freshly seeded disposable database (never reuse that DB for the browser demo).

---

## 1. The 90-Second Connected Demonstration Walkthrough

Open **three separate signed-in browser windows** (or phones/profiles):
1. **Buyer window:** `/market` (signed in as `buyer1@samatva.local` in local demo)
2. **Merchant window:** `/merchant` (signed in as `asha@samatva.local` — **Asha Kirana**)
3. **Supplier window:** `/supplier` (signed in as `sahyadri@samatva.local` — **Sahyadri Traders**)

Check that every window displays the green **`Live sync`** badge and **`Asia/Kolkata`** business timezone.

1. **Buyer request & review (~20 s):**
   In `/market`, tap **Paneer bhaji + oil (no onions)** (or type in Marathi: `आज दोघांसाठी पनीरची भाजी करायची आहे. कांदे घरी आहेत. एक लिटर सूर्यफूल तेल पण हवंय.`).
   Review the proposed basket: Paneer, Tomatoes, Coriander, Garam masala, **Sunflower oil (1 L)** — **Onions excluded**.
   *(Optional: try `कोथिंबीर नको` to verify onions stay excluded; try `दोन टोमॅटो` to confirm loose counts never silently become `500 g` packs; try `दूध हवंय` to see unsupported item flagging.)*
   Click **Apply proposed basket**.

2. **Explainable unavailability (~10 s):**
   In the basket panel, note that **Asha Kirana** is disabled with **`Short on Sunflower oil (1 L)`**, while eligible alternatives (e.g. Ravi Stores) show item subtotal, delivery fee, total payable, and dated `IST` delivery window (or Pickup `₹0` fee). **Leave the buyer window open without refreshing.**

3. **Merchant document review & confirmed receipt (~25 s):**
   In `/merchant` → **Check delivery**, confirm the receiving shop (**Asha Kirana**) and linked supplier (**Sahyadri Traders**).
   *(Optional: attach a synthetic WhatsApp PNG/JPEG via **Upload** or **Camera** and save a draft to confirm source labels and unresolved markers survive reload.)*
   Click **Load PO-025 / ST-118 example**. Both order and invoice total **₹2,400**. Notice tea changed from `6 × 250 g` to `12 × 125 g` and oil physical count is **10 of 12** billed bottles.
   Check variant approvals, difference approval, physical verification, and explicitly check **Share resulting claim(s) with Sahyadri Traders** (defaults unchecked; clears on any edit).
   Click **Confirm receipt & update stock**. Stock increases by `10` oil; `2`-bottle shortage claim worth **`₹300`** is created.

4. **Live buyer recovery & order lifecycle (~20 s):**
   Look at the **untouched buyer window**: **`Asha Kirana — This shop can now fill your basket`** appears automatically.
   Click **Select Asha Kirana**, confirm item total + fee + `IST` window, and click **Request order**.
   In `/merchant` → **Orders & stock**:
   - **Accept & reserve** → Sunflower oil available moves **`10 → 9`** (`10` on hand, `1` reserved).
   - **Mark ready** → Buyer sees `Ready` live.
   - **Complete handoff** → Buyer sees `Completed` live; oil stays **`9` available** (`9` on hand, `0` reserved).

5. **Supplier promise & mixed replacement arrival (~15 s):**
   In `/supplier`, **Sahyadri Traders** sees the shared `ST-118` shortage (`2` bottles, `₹300`). Click **Acknowledge shortage**. Asha's oil stays **`9`** (a supplier promise changes zero stock).
   In `/merchant` → **Supplier claims** → `ST-118` → **Arrived with a new purchase?**, enter `PO-026`, `ST-119`, `12` new billed at `₹150`, **`14` total unloaded**, and click **Confirm both allocations**.
   Verify:
   - Final available Sunflower oil = **`23`** (`9 + 2 replacement + 12 new`).
   - **Invoices & new bills** shows **`ST-119` newly billed = `₹1,800`** separately from the **`ST-118` claim badge: `Resolved ₹300 (2 replaced)`**.

---

## 2. Blank Field-Test Sheet (2 Merchants + 1 Supplier — Real Pilot Data Only)

> **Instructions:** Do **not** mix synthetic demo runs into this table. Obtain explicit consent from each participant before storing real phone photos or business names. Keep Sarvam live testing gated to a separately authorized budget.

**Pilot Cohort:**
- **Merchant A:** `______________________` · Locality: `______________` · Date: `____-__-__`
- **Merchant B:** `______________________` · Locality: `______________` · Date: `____-__-__`
- **Supplier:** `________________________` · City: `__________________` · Date: `____-__-__`
- **Device / Network notes (4G/Wi-Fi/phone model):** `______________________________________`

### A. Buyer Basket & Voice Request Log (Target: ≥ 10 real requests)

| # | Date / IST | Lang (`MR`/`HI`/`EN`) | Channel (Mic / Type) | Initial items proposed | Edits per basket (#) | Loose-unit ambiguity caught? (`Y`/`N`) | Unsupported item? | Outcome (Ordered / Cancelled / Manual) | Notes |
| - | ---------- | --------------------- | -------------------- | ---------------------- | -------------------- | ------------------------------------ | ----------------- | ------------------------------------ | ----- |
| 1 | | | | | | | | | |
| 2 | | | | | | | | | |
| 3 | | | | | | | | | |
| 4 | | | | | | | | | |
| 5 | | | | | | | | | |
| 6 | | | | | | | | | |
| 7 | | | | | | | | | |
| 8 | | | | | | | | | |
| 9 | | | | | | | | | |
| 10 | | | | | | | | | |

### B. Merchant Receipt Review Log (Merchant A & B)

| # | Merchant (`A`/`B`) | Doc source (`Camera`/`WhatsApp`/`Manual`/`OCR`) | Receipt review time (sec) | Printed rows (#) | Wrong pack matches (#) | Missing / blank units (#) | Unapproved sub held? (`Y`/`N`) | Draft resumed? (`Y`/`N`) | Claim shared explicitly? (`Y`/`N`) | Notes |
| - | ------------------ | ----------------------------------------------- | ------------------------- | ---------------- | ---------------------- | ------------------------- | ------------------------------ | ------------------------ | ---------------------------------- | ----- |
| 1 | | | | | | | | | | |
| 2 | | | | | | | | | | |
| 3 | | | | | | | | | | |
| 4 | | | | | | | | | | |
| 5 | | | | | | | | | | |
| 6 | | | | | | | | | | |

### C. Supplier Reconciliation & Actual Delivery Cost Log

| # | Date / IST | Merchant (`A`/`B`) | PO → Invoice # | Missing units (#) | Supplier ETA promised? (`Y`/`N`) | Mixed arrival? (`Y`/`N`) | Orders in shared slot (#) | Quoted fee (₹) | Actual delivery cost (₹) | Variance / notes |
| - | ---------- | ------------------ | -------------- | ----------------- | -------------------------------- | ------------------------ | ------------------------- | -------------- | ------------------------ | ---------------- |
| 1 | | | | | | | | | | |
| 2 | | | | | | | | | | |
| 3 | | | | | | | | | | |
| 4 | | | | | | | | | | |
| 5 | | | | | | | | | | |

### D. Field Summary Metrics (fill after pilot)

- **Median receipt review time (seconds):** `________`
- **Total wrong pack matches / total rows reviewed:** `____ / ____`
- **Total missing or ambiguous units caught before stock update:** `____`
- **Mean edits per buyer basket:** `________`
- **Total quoted delivery fees (₹) vs actual delivery costs (₹):** `₹______ vs ₹______`
- **Reconnection or phone-camera friction issues:** `____________________________________`
- **Out-of-scope items deferred (do not record real payments/SMS/soundbox):** Payments, hotel bidding, rider network, catalogue expansion, soundbox listening, SMS reading.
