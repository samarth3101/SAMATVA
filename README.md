<p align="center">
  <img src="public/brand/samatva-indigo.svg" width="52" height="52" alt="">
</p>

<h1 align="center">Samatva · समत्व</h1>

<p align="center"><strong>One request connects a customer, a local business and its suppliers.</strong></p>
<p align="center">
  <a href="https://samatva-market.vercel.app/"><strong>Open the live demo</strong></a> &nbsp;·&nbsp;
  <a href="#try-it-in-a-minute">Try it in a minute</a> &nbsp;·&nbsp;
  <a href="#where-sarvam-fits">Sarvam integrations</a> &nbsp;·&nbsp;
  <a href="#run-locally">Run locally</a>
</p>

[![Samatva homepage with an illustrated Pune market at sunset](docs/screenshots/samatva-landing.jpg)](https://samatva-market.vercel.app/)

**A customer needs 30 notebooks. The shop has 18. What happens to the other 12?**

With Samatva, the shop can request the missing notebooks from its supplier, check the delivery and send the customer an offer. The supplier sees the quantity the shop needs. The customer’s identity and the shop’s wholesale price stay private.

Built for the **Sarvam Year-End Hackathon · Open Initiative**. Samatva supports requests in English, Marathi and Hindi.

## Try it in a minute

1. [Open Samatva](https://samatva-market.vercel.app/) and choose **Experience it → Continue as evaluator**. You can start without an email or password.
2. On Home, type **30 A5 notebooks under ₹1,400** and press Enter. Ask Sam opens automatically. The sample catalogue prices 15 packs of two at ₹1,290.
3. Say **make it 10** in the same chat. The estimate changes to ₹430. Try adding binding to see how a service that needs a quote differs from priced goods.
4. Open **Activity** to follow a sample order, or [try the document scanner](https://samatva-market.vercel.app/scan) with the sample invoice. Review the text before using it.

**What’s live?** The hosted app runs real account isolation, a shared sample catalogue and simulated checkout. Ask Sam uses catalogue rules for estimates. Document scanning runs on your device. Select **Draft enquiry with Sarvam AI** below a short Ask Sam response for a live Sarvam 105B draft. Only the selected message is shared. Cloud transcription, real payments and dispatch remain off. [See the results of the private Sarvam tests](docs/sarvam-verification.md).

## Ask Sam

Enter a request on Home or open Ask Sam from the navigation bar. You can attach a photo, correct the text and send it. Sam keeps your conversation in the current workspace. Choose **Earlier messages** to retrieve older replies. A suggestion alone never places an order.

| Try asking | What to check |
| --- | --- |
| “30 A5 notebooks and 2 bindings in Kothrud under ₹1,400” | Pack counts, the remaining budget and which work needs a quote |
| “Under ₹1,000” | How the new budget changes the estimate |
| “३० वह्या हव्या आहेत” | How Sam handles a Marathi request for 30 notebooks |

[Buyer walkthrough](docs/launch-readiness.md) · [Four-role walkthrough](docs/phase-7-demo-guide.md) · [Recorded market demo](docs/walkthrough.mp4) · [Recorded delivery check](docs/receiving.mp4)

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

The hosted evaluator offers [live enquiry drafting](app/api/sam-text/route.ts) for messages of up to 320 characters. Each user can request three drafts. A network can request ten per hour. Across the demo, ten attempts per minute and 100 total are available until the end of January 5, 2027 IST. Each attempt reserves its slot before dispatch, with no retries and up to 180 output tokens. The draft is for review only. Catalogue estimates and checkout work independently. Local walkthroughs keep cloud calls disabled. A [private hosted test](docs/sarvam-verification.md) exercised all six capabilities with seven one-time submissions. Noisy shops, handwriting and phone cameras still need field testing.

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

Open [SAMATVA](http://127.0.0.1:3000/), choose **Experience it** and sign in with a [local demo account](docs/phase-5-demo-guide.md#seeded-synthetic-accounts). Personal Home offers six actions for buying products, finding services, starting, managing and growing a business, and sourcing supplies. The [grocery basket](http://127.0.0.1:3000/market) remains available after sign-in.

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

### Local simulation

SAMATVA World is an internal tool for testing fictional stock, supplier relationships, reservations and quotes. Start it with `npm run world:lab` on a trusted workstation. The customer build excludes its screens and API. See the [launch report](docs/launch-readiness.md), [engineering tour](docs/phase-9-world.md) and [planner checks](docs/phase-11-12-world.md).

### Booking operations

Apply the forward migrations through `0034` in a local Supabase project. Open **Account → Bookings**. A shop owner can offer a time and a buyer can hold, confirm or cancel it. For asynchronous history, run `select private.market_tick(100)` as the database operator or enable the [optional job](supabase/operations/market-worker.sql) with pg_cron. The test runner handles this on its own disposable stack.

[System design, state ownership, caching and load tests](docs/phase-10-architecture.md)

## Engineering and verification

Next.js, React and TypeScript power the app. Supabase Auth identifies each user. PostgreSQL row-level security controls which records they can read. Realtime tells each workspace when to refresh.

**Available stock = on hand − reserved − held.** A quote changes none of those numbers. A confirmed receipt changes stock on hand. Accepting an order reserves the goods until pickup.

| Question | Evidence |
| --- | --- |
| Can two buyers reserve the last pack? | [Concurrent order and inventory checks](scripts/verify-db-and-transactions.mjs) |
| Can a supplier see the customer’s details? | [Three simultaneous buyer, shop and supplier sessions](scripts/verify-phase5-trade-browser.mjs) |
| Can a buyer find an unpublished listing? | [Draft access and publication tests](scripts/verify-phase5-db.mjs) |
| Does a 101-pack request stay at 101? | [Saved enquiry and checkout boundary tests](scripts/verify-phase5-integrity-browser.mjs) |

### Reproduce the checks

Use Node.js 26, Docker and PostgreSQL client tools. Run these after `npm ci`. The integration suites use disposable local databases. Run one at a time.

```sh
npx playwright-core install chromium webkit
unset SARVAM_API_KEY
export SAMATVA_DISABLE_SARVAM=1
SAMATVA_TEST_WEBKIT=1 npm run test:release
QUICK=1 npm run test:load
QUICK=1 npm run test:load:web
```

The release command runs TypeScript, unit tests, a credential scan, dependency audit, the delivery demo, legacy regressions and the current acceptance suite. Omit `QUICK=1` for 15-minute measurements. The [release review](docs/release-candidate.md) records the results, timeout spike and limits of the local tests.

[System design](docs/phase-10-architecture.md) · [Access controls](docs/phase-10-security.md) · [Sarvam test results](docs/sarvam-verification.md) · [Catalogue rules](docs/phase-5-catalogue-integrity.md) · [Photography credits](docs/footer-photography.md)
