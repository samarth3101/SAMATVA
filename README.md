<p align="center">
  <img src="public/brand/samatva-indigo.svg" width="56" height="56" alt="">
</p>

<h1 align="center">SAMATVA · समत्व</h1>

<p align="center"><strong>One identity. One connected ecosystem. Equal opportunity to grow.</strong></p>

<p align="center">
  <a href="https://samatva-market.vercel.app/"><strong>Try SAMATVA</strong></a> &nbsp;·&nbsp;
  <a href="#follow-a-request">How it works</a> &nbsp;·&nbsp;
  <a href="#the-invoice-challenge">Invoice challenge</a> &nbsp;·&nbsp;
  <a href="#run-locally">Run locally</a>
</p>

SAMATVA brings customers, shops, suppliers and service providers into one local marketplace. A shop can check a request against its shelves, source what’s missing and get back to the customer without retyping the order or sharing private prices.

<p align="center">
  <a href="https://github.com/samarth3101/SAMATVA/raw/refs/heads/main/docs/walkthrough.mp4"><strong>Market demo</strong> (0:41)</a> &nbsp;·&nbsp;
  <a href="https://github.com/samarth3101/SAMATVA/raw/refs/heads/main/docs/receiving.mp4"><strong>Delivery check</strong> (0:59)</a> &nbsp;·&nbsp;
  <a href="https://github.com/samarth3101/SAMATVA/releases/download/v0.5.0/SAMATVA-Checkpoint-2.mp4"><strong>Checkpoint 2</strong></a>
</p>

<p align="center">
  <picture>
    <source media="(max-width: 520px)" srcset="docs/screenshots/phase-6/home-390.png">
    <img src="docs/screenshots/phase-6/home-1440.png" alt="SAMATVA task-first Home with multilingual request composer, acting-capability workspace switcher and caught-up status">
  </picture>
</p>

## Engineering simulation

SAMATVA World is an internal tool for testing fictional stock, supplier relationships, reservations and quotes. Start it with `npm run world:lab` on a trusted workstation. The customer build excludes its screens and API. See the [launch report](docs/launch-readiness.md), [engineering tour](docs/phase-9-world.md) and [planner checks](docs/phase-11-12-world.md).

## Marketplace operations · Phase 10

Apply the forward migrations through `0034` in a local Supabase project. Open **Account → Bookings**. A shop owner can offer a time and a buyer can hold, confirm or cancel it. For asynchronous history, run `select private.market_tick(100)` as the database operator or enable the [optional job](supabase/operations/market-worker.sql) with pg_cron. The test runner handles this on its own disposable stack.

[System design, state ownership, caching and load tests](docs/phase-10-architecture.md)

## Try the hosted demo

Open [SAMATVA](https://samatva-market.vercel.app/) and choose **Experience → Continue as evaluator**. Each guest gets a separate buyer session. Try asking for “30 A5 notebooks” or browse **Buy products → Stationery & office**. Use sample data only. Signing out ends access to that guest’s history.

The demo uses a synthetic catalogue and simulated AI. Guests can save drafts, try checkout, simulate delivery or refunds and view receipts in Activity. A permanent account is required for commercial orders, enquiries and reservations. See the [engineering audit and verification steps](docs/evaluator-engineering-audit.md). The walkthrough accounts work only in the local setup. See the [evaluator security review](docs/phase-10-security.md) for access rules and remaining warnings.

## Ask Sam

Evaluators can ask “30 A5 notebooks and 2 bindings in Kothrud under ₹1,400”, then “under ₹1,000”. Sam shows a **sample estimate**, separates pending service quotes from priced goods, and updates the budget. Estimates use synthetic data. Choose **Review sample checkout** to compare totals and explicitly reserve fictional stock. In Account, try Business reporting and cancel without any real payment. Normal connected enquiries keep their own price and stock checks.

Open **Ask Sam** from the navigation bar and type a request. Your messages stay beside Sam’s replies. Open **Review your request** to check quantities and suppliers before you confirm. Earlier replies are read-only.

After sending a message, choose **Earlier messages** above the conversation to return to saved exchanges in the same browser profile, account and workspace role. The browser keeps a conversation identifier. The text is stored with your account’s request drafts. The chat displays previous exchanges without sending them as context for new requests.

[Try the four-role walkthrough](docs/phase-7-demo-guide.md)

## Follow a request

> **“३० वह्या हव्या आहेत.”** &nbsp; I need 30 notebooks.

Meera needs 30 notebooks. Kiran Stationery in Pune has 18. Can the shop fill her request without promising stock it hasn’t received?

| Who | What happens | Available |
| --- | --- | ---: |
| Meera | Asks for 30 A5 notebooks. She hasn’t committed to buying them yet. | 18 |
| Kiran Stationery | Requests the missing 12 from Deccan Paper. Meera’s identity stays private. | 18 |
| Deccan Paper | Quotes ₹360 for one carton of 12. Kiran approves the purchase order. | 18 |
| Kiran Stationery | Counts all 12 on arrival and confirms receipt. Meera sees that the shop can fill her request. | **30** |
| Meera | Reviews the ₹1,350 pickup offer and confirms. Kiran accepts and reserves all 30. | **0** |

**What if only 10 arrive?** Kiran has 28 available and a ₹60 claim for the missing pair. Meera’s request stays open until the shop can fill it.

The same account can buy for a household, run a shop or supply other businesses. A restaurant can source rice by the bag. A contractor can check the weight of a cement pack. A bindery can quote a price and a time for two reports without creating inventory.

[Try the Phase 6 school-project walkthrough](docs/phase-6-demo-guide.md) · [Explore the Activity inbox](docs/screenshots/phase-6/activity-1440.png) · [Review the mixed Marathi draft](docs/screenshots/phase-6/mixed-review-390.png) · [See the trade desk](docs/screenshots/phase-6/retailer-shortage-1440.png)

## What’s new in v0.6.0

- **One identity, contextual workspaces** — Remember **Personal**, **Selling**, **Supplying** and **Services** independently across Home, Explore, Trade, Activity, Merchant, Supplier and Market (`profiles.last_acting_mode`, monotonic `preference_version` so delayed responses never reverse a newer choice).
- **Task-first Home & Activity** — Start immediately from **“What do you need?”** with the top role-scoped decision right beside the composer, or filter **Needs you**, **Waiting** and **Completed** inside [Activity](docs/screenshots/phase-6/activity-1440.png).
- **Multilingual request composition** — Split mixed requests like *“मला शनिवारी ३० ए५ वह्या हव्या आहेत आणि दोन प्रोजेक्ट्सचं स्पायरल बाइंडिंग करून घ्यायचं आहे”* into independent editable lines, ask exact `IST` dates when a weekday is ambiguous, keep scoped corrections intact, and speak structured readbacks (including `₹410` wholesale quote previews).
- **Explicit approvals & resilient draft recovery** — Separate local vs. server revisions reject unversioned updates on existing drafts (`0016`, `409 STALE_VERSION`) and block Explore navigation on unresolved conflicts; per-line operation IDs persist in Postgres (`pendingOps`) and owner-scoped browser storage so reloads, modal dismissals and unrelated edits never duplicate enquiries.
- **Role-aware invoice & supplier handoffs** — Asking about `ST-118` routes shops to `/merchant?tab=2&focus=...` and linked suppliers to `/supplier?tab=invoices&focus=...`, preserves explicit `₹0 newly billed`, and clarifies duplicate invoice references across suppliers.

| [Buyer approval · ₹1,350](docs/screenshots/phase-6/buyer-approval-1440.png) | [Supplier quote · ₹410](docs/screenshots/phase-6/supplier-terms-1440.png) |
| :---: | :---: |
| [![Buyer pickup offer ₹1,350 and separate service enquiry](docs/screenshots/phase-6/buyer-approval-1440.png)](docs/screenshots/phase-6/buyer-approval-1440.png) | [![Deccan Paper wholesale quote form prefilled with 2 packs of 6 at ₹30 plus ₹50 delivery](docs/screenshots/phase-6/supplier-terms-1440.png)](docs/screenshots/phase-6/supplier-terms-1440.png) |

## The invoice challenge

Asha Kirana’s purchase order and supplier invoice both total **₹2,400**. Even the total weight of tea matches. Would you accept the delivery?

| [Purchase order · Marathi](public/order-mr.png) | [Supplier invoice · English](public/invoice-en.png) |
| :---: | :---: |
| [![Marathi purchase order PO-025 for tea and sunflower oil](public/order-mr.png)](public/order-mr.png) | [![English invoice ST-118 for the same total](public/invoice-en.png)](public/invoice-en.png) |

<details>
<summary><strong>Reveal the pack change and the ₹300 shortage</strong></summary>

The shop ordered **6 × 250 g** of tea. The supplier billed **12 × 125 g**. Both add up to 1.5 kg and ₹600, but the shop sells them as different products. SAMATVA flags the substitution for the merchant to review.

The second discrepancy only appears at the door. Both documents list 12 bottles of oil. Asha counts **10**. She confirms those 10 and records a claim for the other two at ₹150 each.

After one sale, nine bottles remain. The next delivery brings 14 bottles. Two settle the old claim and 12 belong to the new ₹1,800 invoice. The ledger ends at **23 bottles**, with the replacement counted once.

[Reproduce the delivery check](docs/phase-4-pilot-guide.md) · [Inspect the browser test](scripts/verify-phase4-demo.mjs)

</details>

## Where Sarvam fits

A customer can say *“कांदे घरी आहेत”* (“I have onions at home”) while describing a meal. SAMATVA treats that as a reason to leave onions out of the basket. The customer can review every pack before accepting the suggestion.

| Integration | What it does in SAMATVA |
| --- | --- |
| [Saaras v4](lib/sarvam.ts) | Transcribes spoken requests, including speech that mixes languages. |
| [Sarvam 105B](lib/sarvam.ts) | Proposes catalogue items and quantities. [Catalogue rules](lib/dynamic-catalog-assist.ts) check pack sizes and ask about ambiguous requests. |
| [Bulbul v3](lib/sarvam.ts) | Reads the reviewed basket back in Marathi, Hindi or English. |
| [Document AI Extract](lib/document.ts) | Reads printed order and invoice lines into an editable draft. The merchant confirms what arrived. |
| [Mayura translation](lib/language-trial.ts) | Translates short messages while preserving the original text and checking commercial terms. |
| [Transliteration](lib/language-trial.ts) | Converts short search terms between Latin and Devanagari scripts. |

The public demo and local walkthroughs use synthetic data and simulated AI. A [private hosted test](docs/sarvam-verification.md) exercised all six capabilities with seven one-time submissions. Noisy shops, handwriting and phone cameras still need field testing.

### Visual shopping and wording checks

- **Ask Sam** · Open the camera, choose a printed shopping list or product label and select English, Hindi or Marathi. Read it on your device, correct the text and add it to your message. Press Send when ready.
- **Explore** · Use the camera by Find to search by label. Shop owners and managers can also use **Publish variant → Read label** to prefill a new listing. Check the name, pack, category and aliases, then enter the price and opening stock yourself.
- **Review your request → Check wording** · Look for ambiguous rates, unclear quantities, excluded items and availability enquiries. Existing quote calculations and confirmation steps remain authoritative.

The browser loads Tesseract and the selected language files from this app. Local reading works best with sharp, printed text. Images stay on the device. Once you send a message, its text follows the usual request and history settings.

[Phase 8 cloud adapters](lib/assist-server.ts) support GLM-5.3 Flash for lists and labels and Sarvam Prism for a second wording check. Both have been tested with fixtures only. The previous seven live submissions did not test these models. [Migration 0020](supabase/migrations/0020_visual_and_decision_slots.sql) adds seven disabled, single-use slots under the same ₹5 total test limit. It grants no new budget. Cloud controls require a separate server assignment, a matching active database slot and remaining budget. A user must explicitly choose to send a photo or wording. The provider ledger keeps no photo or transcription.

### Voice, operations and promotions

- **Ask Sam** plays the introduction once per account in a browser tab. Tap the bubble to stop playback or hear just the question again. The microphone is a separate control. The glass bubble floats gently during playback and stays still when reduced motion is enabled.
- **Dictate quote** lets suppliers compare the per-pack and per-unit totals before filling in a quote. Merchants and suppliers can also review delivery notes, audit notes and replies.
- **Manage business → Business brief** shows real workspace counts and stock shortfalls. Managers can grant seven days of read-only access to a compatible MCP client and revoke it early.
- **Grow business → Create promotion** offers editable caption templates in six languages and an SRT download. Local video preview stays on the device.

[Phase 8 demo and verification guide](docs/phase-8-demo.md) covers the public walkthrough, business accounts, integration boundaries and tests. The new paid integrations are off. No additional live usage is claimed.

## Run locally

Use Node.js 26, npm and a running Docker-compatible container engine. The local scripts read the public connection settings directly from Supabase and keep live Sarvam calls disabled. No Sarvam key is needed.

```sh
git clone https://github.com/samarth3101/SAMATVA.git
cd SAMATVA
npm ci
npx supabase start
```

The first startup creates fictional businesses and accounts. If you already have a local database, back it up and run `npx supabase migration up --local` before building.

```sh
node scripts/build-local.mjs
node scripts/start-local-server.mjs
```

Open [SAMATVA](http://127.0.0.1:3000/), choose **Experience** and sign in with a [local demo account](docs/phase-5-demo-guide.md#seeded-synthetic-accounts). Personal Home offers six actions for buying products, finding services, starting, managing and growing a business, and sourcing supplies. The [grocery basket](http://127.0.0.1:3000/market) remains available after sign-in.

If the connection settings change, rebuild before restarting. Next.js embeds the public URL and public key at build time. Never put a secret or service role key in a public variable.

<details>
<summary><strong>Walk through a request across three workspaces</strong></summary>

Open [Home](http://127.0.0.1:3000/home) in three separate browser profiles. Use only synthetic data.

| Sign in as | Start here |
| --- | --- |
| `buyer1@samatva.local` | In **Explore**, search for `vahi` and enquire about 30 A5 notebooks. |
| `kiran@samatva.local` | In **Trade**, open the enquiry and request the missing 12 from Deccan Paper. |
| `deccanpaper@samatva.local` | In **Trade**, quote for the carton. Return to Kiran’s session to approve and receive it. |

Follow the [demo guide](docs/phase-5-demo-guide.md) to finish the order or request a binding service. Stop the app with Ctrl+C. Run `npx supabase stop` when you’re done with the local stack.

</details>

## Engineering and verification

Next.js, React and TypeScript power the app. Supabase Auth identifies each user. PostgreSQL row-level security controls which records they can read. Realtime tells each workspace when to refresh.

**Available stock = on hand − reserved − held.** A quote changes none of those numbers. A confirmed receipt changes stock on hand. Accepting an order reserves the goods until pickup.

| Question | Evidence |
| --- | --- |
| Can two buyers reserve the last pack? | [Concurrent order and inventory checks](scripts/verify-db-and-transactions.mjs) |
| Can a supplier see the customer’s details? | [Three simultaneous buyer, shop and supplier sessions](scripts/verify-phase5-trade-browser.mjs) |
| Can a buyer find an unpublished listing? | [Draft access and publication tests](scripts/verify-phase5-db.mjs) |
| Does a 101-pack request stay at 101? | [Saved enquiry and checkout boundary tests](scripts/verify-phase5-integrity-browser.mjs) |

<details>
<summary><strong>Reproduce the release checks</strong></summary>

```sh
SAMATVA_DISABLE_SARVAM=1 npm test
npm run typecheck
npm run security:scan
git diff --check
```

The [v0.6.0 verification record](docs/engineering-and-verification.md) covers migrations `0001–0016`, 72 passing unit tests, 16 independent catalogue checks, `verify-draft-recovery.mjs`, type checking, the secret scan, PG17 restore, the ₹2,400 Phase 4 demo, all Phase 6 Chromium suites and all seven Phase 5 and legacy regression suites.

The acceptance runner checks the populated upgrade through migration `0034`, World, bookings, on-device OCR, photo review, wording checks, provider accounting, backup and restore, chat history, microphone behavior and the four-role browser journey. It requires Docker, `psql` and Chromium or Chrome. Set `CHROME_EXECUTABLE` if needed.

```sh
env -u SARVAM_API_KEY SAMATVA_DISABLE_SARVAM=1 npm run test:acceptance
# Run separately on a small Docker host
env -u SARVAM_API_KEY SAMATVA_DISABLE_SARVAM=1 npm run test:load
env -u SARVAM_API_KEY SAMATVA_DISABLE_SARVAM=1 npm run test:load:web
```

To replay the ₹2,400 delivery scenario separately:

```sh
SAMATVA_DISABLE_SARVAM=1 env -u SARVAM_API_KEY node scripts/run-phase4-demo.mjs
```

Both runners start temporary databases and apps on dedicated ports and shut them down on exit.

</details>

**Release scope** · [v0.6.0](https://github.com/samarth3101/SAMATVA/tree/v0.6.0) runs locally with synthetic accounts and prices. The hosted evaluator demo uses the current main branch. Offline verification keeps `SAMATVA_DISABLE_SARVAM=1`. Payments, courier dispatch, external notifications and physical-device camera and microphone tests remain future work.

[Architecture](docs/architecture.md) · [Catalogue rules](docs/phase-5-catalogue-integrity.md) · [Design system](docs/design-system.md) · [Operations](docs/phase-3-runbook.md) · [Roadmap](docs/plan.md)

---

<p align="center">Built for the Sarvam Year-End Hackathon · Open Initiative</p>
