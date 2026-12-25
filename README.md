# SAMATVA
**Commerce on equal terms.** · Sarvam Year-End Hackathon · Open Initiative

## Problem statement

A household wants to cook a meal and buy the ingredients nearby without paying a separate trip fee for every small order. A kirana needs to know what it can actually sell, even when a handwritten order, a supplier's bill and the physical delivery disagree. A wholesaler needs a record of what is still owed. How can all three work in their own language, using one reliable record of stock and commitments, while the merchant controls price, pickup and delivery capacity?

SAMATVA connects the two sides of the counter. A merchant confirms a delivery. That changes which local shops can fill a basket. A shopper requests a complete basket and chooses pickup or a shared run. Merchant acceptance reserves the packs. The same records can later support replenishment, supplier follow-up and bulk buying.

![SAMATVA sample basket and shop comparison](docs/market.png)

## Run the prototype

Use Node 26 (tested with 26.5) and npm. The app works without a key in labelled sample mode.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). For a production build, run `npm run build` followed by `npm start`. Run `npm test` and `npm run typecheck` for local checks.

**Optional live Sarvam mode** — copy `.env.example` to `.env.local` only if the latter does not exist. Set SARVAM_API_KEY to your own key on the server and restart. Never commit a secret. The voice route accepts only local browser origins. Use a synthetic request and no customer data. Live calls send input to Sarvam and use credits.

- [Saaras v4](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe) transcribes a tap-to-record clip. Tap stop and review the text before sending.
- [Sarvam 105B](https://docs.sarvam.ai/api/token-factory/chat-completions) maps text and corrections to an editable basket constrained to eight pack IDs. In live mode, selecting a sample fills the input. Press Send to interpret it.
- [Bulbul v3](https://docs.sarvam.ai/api-reference/text-to-speech/convert) reads the assistant's question and current quantities when you select the speaker icon. The shopping UI is in English. The assistant targets Marathi, Hindi and English.
- `npm run test:live` uses credits for a synthetic Marathi speech → transcript → basket check. The default test suite mocks the provider and makes no network calls.

## Two-minute demo without a key

[Watch the captioned sample walkthrough (MP4)](https://github.com/samarth3101/SAMATVA/raw/refs/heads/main/docs/walkthrough.mp4)


1. Reset the demo. Choose **Paneer bhaji**. Remove a pantry item, switch to pickup and compare the totals. A cheaper shop lacking paneer is excluded from checkout.
2. Return to **Shared delivery**. Compare the item prices and the explicit fee. Select a shop and request the order. Switch to **Merchant** and accept, mark ready and complete the handoff. Check available packs.
3. Add **Sunflower oil** in Shop. Asha cannot supply it yet. In Merchant compare the sample ₹2,400 order and bill. Six 250 g packs became twelve 125 g packs. The amount and weight match, but packaging changed. Review the tea substitution.
4. Confirm 10 of 12 oil bottles. Record the promise for the other two, then check Asha's availability in Shop. Back in Merchant, confirm arrival of the two remaining bottles. Only the outstanding quantity enters stock. The ₹300 figure is the billed value of the shortage, not savings.
5. Two tabs of the same browser and origin can show the two roles. Demo inventory and orders use local storage. The basket is temporary. Use a single writer at a time.

## Scope and limits

Shops, stock, geography, delivery slots, costs and initial group sizes are fictional examples. No actual payment, message or delivery occurs. A shared run costs ₹30 in this example. A third order qualifies for a merchant-funded fee waiver. Quotes are illustrative, with no retroactive adjustments to earlier orders. These assumptions need field testing. Tea approval is an exercise separate from the eight-item sellable catalogue.

This build demonstrates a local interaction, with no accounts, concurrent stock guarantees or live supplier network. The sample delivery is pre-entered. Document AI, real supplier replies, durable ledger, user verification, payment processing and procurement are planned. No soundbox capture or SMS inbox scanning.

Read the [architecture](docs/architecture.md) and [phased implementation plan](docs/plan.md) for the complete ecosystem, delivery economics, acceptance criteria and boundaries.
