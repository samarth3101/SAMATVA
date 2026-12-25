# SAMATVA
**Commerce on equal terms.** · Sarvam Year-End Hackathon · Open Initiative

## Problem statement

A household wants to cook a meal and buy the ingredients nearby without paying a separate trip fee for every small order. A kirana needs to know what it can actually sell, even when a handwritten order, a supplier's bill and the physical delivery disagree. A wholesaler needs a record of what is still owed. How can all three work in their own language, using one reliable record of stock and commitments, while the merchant controls price, pickup and delivery capacity?

SAMATVA connects the two sides of the counter. A merchant confirms a delivery. That changes which local shops can fill a basket. A shopper requests a complete basket and chooses pickup or a shared run. Merchant acceptance reserves the packs. The same records can later support replenishment, supplier follow-up and bulk buying.

## Can you spot the missing ₹300?

[Watch the live Document AI walkthrough](https://github.com/samarth3101/SAMATVA/raw/refs/heads/main/docs/receiving.mp4) · [Marathi purchase order](public/order-mr.png) · [English invoice](public/invoice-en.png)

Both pages total ₹2,400. Even the weight of tea is identical. A shop ordered six 250 g packs and was billed for twelve 125 g packs. The merchant counts ten of twelve bottles of oil. The ₹300 shortage only becomes visible after comparing all three sources. When the next truck brings fourteen bottles, two close the previous invoice and only twelve are newly billed.

![SAMATVA sample basket and shop comparison](docs/market.png)

## Run the prototype

Use Node 26 (tested with 26.5) and npm. The app works without a key in labelled sample mode.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). For a production build, run `npm run build` followed by `npm start`. Run `npm test` and `npm run typecheck` for local checks.

**Optional live Sarvam mode** — copy `.env.example` to `.env.local` only if the latter does not exist. Set SARVAM_API_KEY to your own key on the server and restart. Never commit a secret. The voice and document routes accept only local browser origins. Use a synthetic request and no customer data. Live calls send input to Sarvam and use credits.

- [Saaras v4](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe) transcribes a tap-to-record clip. Tap stop and review the text before sending.
- [Sarvam 105B](https://docs.sarvam.ai/api/token-factory/chat-completions) maps text and corrections to an editable basket constrained to ten pack IDs. In live mode, selecting a sample fills the input. Press Send to interpret it.
- [Bulbul v3](https://docs.sarvam.ai/api-reference/text-to-speech/convert) reads the assistant's question and current quantities when you select the speaker icon. The shopping UI is in English. The assistant targets Marathi, Hindi and English.
- [Document AI Extract](https://docs.sarvam.ai/doc-ai/extract/configuration) reads a single uploaded or camera image into an editable draft. Review and match exact pack sizes before confirming. `npm run test:paper` sends two synthetic pages and checks quantities, rates and totals. This uses credits.
- `npm run test:live` uses credits for a synthetic Marathi speech → transcript → basket check. The default test suite mocks the provider and makes no network calls.

## Try the delivery desk

1. Open Merchant → Check delivery. The example starts with labelled sample fields. With a server key, click **Read order**, then **Read invoice** to replace these fields with live results. For your own synthetic exercise use **Start blank**, select a receiving shop and supplier and upload two JPEGs or PNGs. Select the page language. Verify the sources before relying on the draft.
2. Check the two tea pack sizes. Enter **12** for tea and **10** for oil after reading the invoice. Speak accepts one number per row. Check both approvals only after reviewing the changes. Confirm the receipt. No image, model output or promise alone adds stock.
3. In Supplier ledger, change the draft language and log a promise if agreed. The text is a local template. Nothing is sent automatically.
4. In Shop, add one Sunflower oil and request Asha Kirana. Accept it in Merchant, mark ready, complete the handoff. Nine oil bottles remain.
5. Open Supplier ledger. Either confirm the two replacements alone, or select **Arrived with a new purchase?** and enter PO-026, ST-119, 12 new packs at ₹150 each, 14 unloaded. Confirm the split. Check that both invoices are reconciled and 23 oil bottles are available. The new bill is ₹1,800. The extra two bottles were billed on ST-118.

## Original guided demo without a key

[Watch the captioned sample walkthrough (MP4)](https://github.com/samarth3101/SAMATVA/raw/refs/heads/main/docs/walkthrough.mp4)


1. Reset the demo. Choose **Paneer bhaji**. Remove a pantry item, switch to pickup and compare the totals. A cheaper shop lacking paneer is excluded from checkout.
2. Return to **Shared delivery**. Compare the item prices and the explicit fee. Select a shop and request the order. Switch to **Merchant** and accept, mark ready and complete the handoff. Check available packs.
3. Add **Sunflower oil** in Shop. Asha cannot supply it yet. In Merchant expand **Guided sample · Ravi Traders** to compare the separate sample ₹2,400 order and bill. Six 250 g packs became twelve 125 g packs. The amount and weight match, but packaging changed. Review the tea substitution.
4. Confirm 10 of 12 oil bottles. Record the promise for the other two, then check Asha's availability in Shop. Back in Merchant, confirm arrival of the two remaining bottles. Only the outstanding quantity enters stock. The ₹300 figure is the billed value of the shortage, not savings.
5. Two tabs of the same browser and origin can show the two roles. Demo inventory and orders use local storage. The basket is temporary. Use a single writer at a time.

## Scope and limits

Shops, stock, geography, delivery slots, costs and initial group sizes are fictional examples. No actual payment, message or delivery occurs. A shared run costs ₹30 in this example. A third order qualifies for a merchant-funded fee waiver. Quotes are illustrative, with no retroactive adjustments to earlier orders. These assumptions need field testing. The older guided Ravi Traders exercise updates only oil. The new delivery desk supports both tea variants as separate saleable products.

This build demonstrates a local interaction, with no accounts, concurrent stock guarantees or live supplier network. The supplier ledger lives in this browser. Start blank for new documents. Use one writer at a time. A matching shop, supplier name and invoice number blocks duplicate recording in the local workflow. This cannot detect a deliberately renamed duplicate. No separate tax, discount, over-delivery or variable-weight lines. The mixed-load shortcut is for one matching SKU with its full old replacement included. The role switch and local-origin checks do not provide identities or access control. Real supplier replies, a shared database, user verification, payment processing and wholesale bidding are planned.

Live test scope was two clean synthetic printed pages and three synthesized one-number examples (दहा, बारह, fourteen). Tests do not establish handwriting accuracy, regional speech quality or noisy-store reliability. No soundbox capture or SMS inbox scanning.

Read the [architecture](docs/architecture.md) and [phased implementation plan](docs/plan.md) for the complete ecosystem, delivery economics, acceptance criteria and boundaries.
