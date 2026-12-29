# Ask Sam in the virtual market

## Try the complete journey

Run `npm run world:lab` and open [World → Ask Sam](http://127.0.0.1:3547/world#sam). Only this local build mounts the engineering console. It has no login and must stay on a trusted computer. It cannot import a customer conversation. Type the test data below directly.

1. At opening stock, enter “30 A5 notebooks and 2 bindings in Kothrud under ₹1,400”.
2. Sam suggests 15 two-unit packs of notebooks. Compare the listing for 30 single notebooks at Kiran Stationery. At ₹1,350 this option leaves ₹50 for binding and requires 12 more notebooks from Deccan Paper.
3. Select the single notebooks and confirm the World request. The shop and Pune Bindery Studio receive separate requests. The goods remain unreserved until the shop receives stock and reserves the purchase. Try quoting ₹80 for binding. The buyer cannot accept it while only ₹50 remains.
4. Receive the missing stock, reserve it and complete pickup. Inspect Catalogue and the business profile. Cancelling a reservation releases stock. Received goods remain on the shelf even if the customer cancels.
5. Start a new chat and try “Vegetarian dinner for 15 under ₹2,000. I already have rice and oil”. Follow up with “add 2 kg rice”, “replace rice with 3 kg sugar” or “in Kothrud”. Try “Open a café with 12 seats in Baner” for a starter list with two service enquiries.

## Boundaries

- World is a fictional environment for role play. An engineer can make decisions as the shopper, shop and provider. No messages leave the demo, and no charge, real reservation, invoice or account change occurs. Scripted Scenarios still have independent starting states.
- The parser runs locally with deterministic language rules, selected English, Marathi, Hindi and Roman aliases, and two planning templates. It can miss unsupported phrases. Check the proposed quantities, pack sizes and omissions. Prices and totals are in integer paise. Area matching prioritizes an area's offers and labels alternatives elsewhere. Geography does not imply service coverage, routes or a delivery time.
- The World lookup receives an edition and up to ten recognized catalogue needs via a same-origin request with cookies omitted. It receives no raw chat text, customer identifiers, real stock or credentials. It never calls a paid model. A read-only, in-memory SQLite projection is initialized once per warm process with the same generator used by the offline export. History and scenario inserts are skipped. The browser can fall back to its own index if the route is unavailable after the page loads.
- The lab server holds no customer state. Local confirmation derives prices and available packs again from the versioned data and current market clock. Tickets are split by seller. The browser retains up to 40 fictional tickets in tab storage. The chat and active plan survive reload only when opted in. Up to 12 exchanges are kept. New chat clears the conversation, while Reset World clears the simulation. Browser tab storage is editable and is unsuitable for real commitments.
- The local lab covers typed plans, substitutions by explicit request, quote review and simulated pickup. Voice dialogue, real vendor dispatch, persistent shared stock between visitors and general-purpose conversational reasoning are outside this implementation. A future provider must still pass proposed items through the catalogue and the same explicit review.

## Verification

Run `node --test tests/world-sam.test.ts` for database and fallback parity, budget checks, inventory and memory. Run `npm run test:acceptance` on the isolated stack for customer isolation and desktop and mobile journeys. For a standalone World check, set `SAMATVA_BASE_URL` to a local 127.0.0.1 origin and run `node scripts/verify-world-sam.mjs`.

## Customer boundary

Only an anonymous evaluator on an explicitly enabled demo project can receive synthetic estimates from the connected Ask Sam resolver. This flow reuses the catalogue and price rules server-side. It uses no lab endpoint. Normal matching requests use the existing catalogue. Budget questions, menu and café plans, comparisons and supported unmatched items may yield a read-only estimate. A menu is a suggested list and does not account for all dietary restrictions.

A follow-up in the current conversation can carry at most ten item names, quantities, optional brands, an area and a budget. The server derives offers and prices again. The response has no order lines or commercial actions. The evaluator's own saved draft contains the message and reply, subject to existing history ownership checks. The lab has no way to read it. Reloading the same authorized browser thread can restore its latest plan and meal or café headcount. Separate identities cannot inherit it. An explicit checkout action in the hosted evaluator app uses a separate [sample ledger](evaluator-engineering-audit.md) that the local lab cannot access.
