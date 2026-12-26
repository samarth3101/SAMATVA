# SAMATVA Phase 6 Demo Guide & Usability Sheet

> **Evidence boundary:** Automated checks run offline against isolated disposable stacks with `SAMATVA_DISABLE_SARVAM=1` (zero live provider calls, zero credits). Keep real human usability observations strictly separate from automated verification results.

## 1. Starting an Isolated Demo Stack

Never reset or modify the development database (`SAMATVA` on port `54322`). Run the isolated Phase 6 acceptance runner:

```sh
SAMATVA_DISABLE_SARVAM=1 env -u SARVAM_API_KEY node scripts/run-phase6-acceptance.mjs
```

For manual multi-role walkthroughs, launch a disposable local Supabase stack with migrations `0001–0016` and `supabase/seed.sql` on dedicated ports (e.g., `56321–56324`), build and start Next.js with `SAMATVA_DISABLE_SARVAM=1` pointing to that stack, and open separate browser profiles for each identity.

### Seeded Local Synthetic Accounts

Password for all local synthetic fixtures: `SamatvaLocal#2026`.

| Account | Identity / Workspace | Role / Capabilities |
| --- | --- | --- |
| `buyer1@samatva.local` | Meera Deshmukh (`Personal`) | Buying, availability enquiries, service quotes |
| `kiran@samatva.local` | Kiran Stationery (`Kothrud, Pune`) | `sell_retail`, `procure`, `buy` (starts with `18` A5 ruled notebooks @ `₹45`) |
| `deccanpaper@samatva.local` | Deccan Paper Co. (`Pune`) | `sell_wholesale`, `buy` (linked privately to Kiran Stationery) |
| `bindery@samatva.local` | Pune Bindery Studio (`Kothrud, Pune`) | `service_provider`, `buy` (`Document spiral binding`, zero stock records) |
| `kitchen@samatva.local` | Sahyadri Kitchen (`Baner, Pune`) | `procure`, `sell_retail`, `buy` (`Basmati rice 5 kg`) |
| `buildsupply@samatva.local` | Kothrud BuildSupply (`Kothrud, Pune`) | Hybrid: `sell_retail`, `sell_wholesale`, `procure`, `buy` |
| `asha@samatva.local` / `ravi@samatva.local` / `sahyadri@samatva.local` | Existing Phase 3/4 ₹2,400 grocery demo | Preserved unchanged |

## 2. 90-Second Walkthrough (School Project + Private Restock + Service)

| Time | Screen & Actor | Action |
| --- | --- | --- |
| **0–12 s** | Home (`buyer1`, `मराठी`) | Enter: `मला शनिवारी ३० ए५ वह्या हव्या आहेत आणि दोन प्रोजेक्ट्सचं स्पायरल बाइंडिंग करून घ्यायचं आहे.` Tap **तपासा**. Note the discreet `सॅम्पल AI` indicator (no live provider calls). |
| **12–25 s** | Home Review (`buyer1`) | Inspect two independent lines: **30 × A5 ruled notebook** and **Spiral binding for 2 reports**. Confirm the exact IST calendar date if today is Saturday. Optionally edit only notebooks (`Change notebooks to 24 and remove binding`) to see the scoped diff banner. Select **Kiran Stationery** and send the two requests separately (or send via Explore). |
| **25–40 s** | Trade (`kiran`) | Kiran sees **18 available · 12 short** live without reloading. Send a private restock request for `12` units (`6` per pack) to **Deccan Paper Co.** Zero buyer details are shared. |
| **40–55 s** | Trade (`deccanpaper` → `kiran`) | Deccan sees `12 × A5 ruled notebook` with no buyer PII or retail price. Quote `2` packs × `6` units @ `₹30` + `₹50` delivery = **`₹410`**. Kiran taps **Approve ₹410 purchase order**. Stock stays **18**. |
| **55–70 s** | Trade (`kiran`) | Count physical arrival explicitly: invoice `DP-P6-001`, **`12`** received, claim sharing unchecked → tap **Confirm 12 received**. Stock becomes **30** (`Ready to cover`). Offer Saturday pickup window (`₹1,350`). *(Alternate partial case: enter `10` → stock becomes `28`, `2` outstanding / `₹60` goods value, buyer sees pending availability with Withdraw option.)* |
| **70–83 s** | Trade (`buyer1` & `bindery`) | Buyer sees **`Accept ₹1,350 pickup offer`** live (zero wholesale cost or supplier identity). Confirm retail pickup. Separately, **Pune Bindery Studio** quotes `₹120` / `Saturday 11 am`; buyer can accept or decline without affecting notebook stock. |
| **83–90 s** | Activity (`buyer1` / `kiran`) | Open **Activity** to see **Needs you**, **Waiting**, and **Completed** with responsible party, exact status, and one-tap deep links (`?focus=<id>`). |

*(To demo the ₹2,400 grocery mismatch separately, run `SAMATVA_DISABLE_SARVAM=1 node scripts/run-phase4-demo.mjs` on its own clean stack.)*

## 3. Simulation vs Live Matrix

| Capability | Current Mode | Truthful Status |
| --- | --- | --- |
| Workspaces, hybrid roles (`Selling` vs `Supplying`), RLS, private drafts | Real PostgreSQL 17 + Supabase Auth | Live locally (`0001–0016`) |
| Enquiries, procurement, PO, physical receipt, claims, Realtime | Real PostgreSQL transactions + private Realtime | Live locally (`0001–0016`) |
| Request composer, multi-intent splitting, date/unit resolution, corrections | Deterministic local resolver (`lib/request-draft.ts`) | Simulated AI / local logic |
| Microphone speech capture (`Speak`) | Disabled honestly in sample mode | Simulated notice (typed transcript editable) |
| Read-aloud summary (`Read summary`) | Browser `speechSynthesis` fallback when available | Local browser API (no Bulbul call) |
| Translate / Transliteration | Deterministic local adapters (`lib/sarvam-extensibility.ts`) | Simulated |
| Document AI extraction (PO / Invoice) | Simulated local extractor; manual preview/entry real | Simulated offline (prior small synthetic live checks only) |
| Payments, courier dispatch, SMS/soundbox, hosted deploy | Not implemented in Phase 6 | Planned |

## 4. Blank Human Usability Sheet (Synthetic Tasks Only)

Do **not** mix automated timings into this table. Measure with real first-time participants later.

| # | Role (`Buyer`/`Retailer`/`Supplier`/`Provider`) | Language | Task | Time to start (s) | Time to reviewable draft (s) | Taps | Corrections | Re-entered details? (`Y`/`N`) | Confusion about next actor? |
| - | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Buyer | MR / EN / HI | 30 notebooks + 2 bindings for Saturday | | | | | | |
| 2 | Retailer | EN / MR | Find 12 short, request private restock | | | | | | |
| 3 | Supplier | EN / MR | Quote 2 × 6 @ ₹30 + ₹50 delivery | | | | | | |
| 4 | Provider | EN / MR | Offer Saturday 11 am binding time | | | | | | |
| 5 | Returning Buyer | EN / MR | Reach pending approval from Home in 1 tap | | | | | | |
