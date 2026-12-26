# SAMATVA · समत्व

**Commerce on equal terms**\
Sarvam Year-End Hackathon · Open Initiative · Local prototype

[Watch the market walkthrough](https://github.com/samarth3101/SAMATVA/raw/refs/heads/main/docs/walkthrough.mp4) · [Watch the bilingual delivery check](https://github.com/samarth3101/SAMATVA/raw/refs/heads/main/docs/receiving.mp4) · [Run locally](#run-locally)

> “आज पनीरची भाजी करायची आहे. काय काय घेऊ?”\
> “I’m making paneer bhaji today. What should I buy?”

A shopper wants dinner ingredients at neighbourhood prices. A kirana owner wants to reach households beyond the people who walk through the door. A supplier needs to know which items arrived and which are still owed.

SAMATVA connects these decisions through one question. **What can this shop actually promise a customer right now?**

![SAMATVA sample showing a grocery basket and the nearby shop options](docs/market.png)

## From the kitchen to the shop and back

| Who | What they can do |
| --- | --- |
| Household | Start with a meal or shopping list, review proposed packs, compare shops that can fill the whole basket and choose pickup or a shared delivery window. |
| Shopkeeper | Check delivered goods against the order and bill, review substitutions, manage available stock and reserve packs when accepting an order. |
| Supplier | See discrepancies the merchant has shared, acknowledge a short delivery and track replacements alongside new purchases. |

A small order can be expensive to deliver on its own. The idea is to let a shop group nearby orders into a run when its own staff have capacity. Buyers can compare the fee and time window with pickup before committing. The sample uses fictional shops and illustrative fees. A field trial will need to measure the cost per stop and the wait customers will accept.

## Two ₹2,400 documents and a ₹300 shortage

Open the [Marathi purchase order](public/order-mr.png) and [English invoice](public/invoice-en.png). The totals match. So does the weight of tea.

1. **Check the packs.** The shop ordered six 250 g packs of tea. The bill lists twelve 125 g packs. A merchant needs to decide whether the smaller packs belong on the shelf.
2. **Count the goods.** The invoice lists twelve ₹150 oil bottles. Ten arrived. The shop can offer ten after confirmation, and the supplier owes two worth ₹300.
3. **Fill an order.** A customer buys one bottle. Acceptance reserves it. Handoff leaves nine on the shelf.
4. **Process the next delivery.** Fourteen bottles arrive together. Two close the earlier shortage. Twelve belong to the new ₹1,800 bill. **The shop now has 23 available bottles.**

The ₹300 is the value of missing goods. A supplier’s promise leaves availability unchanged until the merchant confirms receipt.

## Run locally

Use Node.js 26 and npm. Start from a fresh clone. Both paths below work without Sarvam credits.

```sh
git clone https://github.com/samarth3101/SAMATVA.git
cd SAMATVA
npm ci
```

### Guided sample

```sh
SAMATVA_DISABLE_SARVAM=1 npm run dev
```

Open [the sample](http://127.0.0.1:3000/), select **Paneer bhaji**, remove an ingredient you already have and compare pickup with shared delivery. In **Merchant → Check delivery**, review the two sample documents and enter the physical counts. Try the replacement scenario in **Supplier ledger**.

The sample uses browser storage and a role switch. It is useful for exploring the workflow on one device. Stop the server with Ctrl+C before starting the connected app on the same port.

### Connected workspaces

Use a Docker-compatible runtime and the Supabase CLI included in the project. On first startup the local stack applies migrations and loads synthetic fixtures. These commands build the app with local Supabase settings and disable live Sarvam calls.

```sh
npx supabase start
node scripts/build-local.mjs
node scripts/start-local-server.mjs
```

Use three separate browser profiles so each has its own session. The local-only test password is defined in [the seed file](supabase/seed.sql). Keep these fixtures out of hosted environments.

| Workspace | Local test user | Try this |
| --- | --- | --- |
| [Buyer](http://127.0.0.1:3000/market) | `buyer1@samatva.local` | Compare offers and request an available basket from Asha Kirana. |
| [Merchant](http://127.0.0.1:3000/merchant) | `asha@samatva.local` | Accept the request and watch available stock change. Confirm a short delivery and share the claim. |
| [Supplier](http://127.0.0.1:3000/supplier) | `sahyadri@samatva.local` | Acknowledge a shared claim. Check the merchant view before confirming any replacement. |

Stop the app with Ctrl+C. If you started the local stack for this session, use `npx supabase stop` to stop it. See the [operations guide](docs/phase-3-runbook.md) for existing databases, migrations, backups and recovery.

## Where Sarvam fits

The guided sample includes optional live integrations. Its request examples cover Marathi, Hindi and English. The interface is in English. The connected setup above exercises authentication, inventory and fulfilment with live AI disabled.

| Product | Role in the workflow | Human decision |
| --- | --- | --- |
| Saaras v4 | Transcribes a recorded request or spoken count. | Review the transcript or correct the count. |
| Sarvam 105B | Maps a request and corrections to the available catalogue. | Check quantities, exclusions and pack sizes. |
| Bulbul v3 | Reads back a basket or clarification. | Confirm or revise the basket. |
| Document AI | Extracts order and invoice fields from images. | Verify each line and physically count the goods. |

For optional live sample testing, see [.env.example](.env.example). Keep `SARVAM_API_KEY` server-side in an untracked `.env.local`. Live requests consume credits. Prior extraction checks used synthetic printed pages. Handwriting, noisy shop audio and real phone cameras still need field testing.

## Engineering and verification

Next.js and TypeScript serve the storefront and role-specific workspaces. Supabase Auth identifies users. PostgreSQL transactions reserve stock and delivery capacity, and row-level security scopes records to the relevant participants. Private Realtime events prompt the other workspaces to refresh. The inventory ledger records each movement.

```sh
SAMATVA_DISABLE_SARVAM=1 npm test
npm run typecheck
npm run security:scan
```

The [transaction tests](scripts/verify-db-and-transactions.mjs) include two customers competing for the final pack or delivery slot. The [browser tests](scripts/verify-browser.mjs) exercise the connected roles. Run these state-changing suites only against a disposable local stack. See the [verification report](docs/phase-3-final-stabilization-report.md) for results and limitations.

## The wider market

The long-term goal is to give a neighbourhood shop the same chance to win an order as a larger seller. A household should be able to ask for a meal in its own language and see who can supply it, when and at what total cost. The shop should control its prices, service area, pickup times and delivery capacity.

Next comes a pilot with shopkeepers and a supplier. Measure receipt time, missed discrepancies, successful basket fulfilment and the real cost of a shared run. Use those results to guide expansion into verified local storefronts, multilingual reordering, payments and bulk requests where hotels and restaurants can compare distributor quotes.

The current prototype uses synthetic data. It does not process money, dispatch riders or run a live wholesale exchange.
