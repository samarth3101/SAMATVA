# SAMATVA implementation plan

## Phase 6 status (Dec 26 — local offline implementation through migration 0014)

- **6A · Task-first Home & role context:** Unified single-row header with Workspace menu, acting-capability separation (`Selling` vs `Supplying`), language persistence (`en-IN`, `hi-IN`, `mr-IN`), task-first Home with capability-gated new-business setup prompts, and mobile floating island `Home · Explore · Ask · Activity · Scan`.
- **6B · Shared multi-intent composer:** Versioned Zod-validated `RequestDraft`, `Asia/Kolkata` date ambiguity handling, Hindi/Marathi trailing counts and Devanagari digits in EN mode, multi-line split (`30 notebooks` + `2 report bindings`), scoped edits with diff banners, localized readback cancellation, owner-scoped `public.request_drafts`, and personal `/scan` privacy guard.
- **6C · Connected next actions:** Prioritized Activity buckets (`Needs you`, `Waiting`, `Completed`), open claims surfacing, exact deep links (`?focus=<id>&org=<orgId>&mode=<mode>`), explicit approval labels (`Approve ₹410 purchase order`, `Confirm 12 received`, `Accept ₹1,350 pickup offer`), and buyer enquiry withdrawal.
- **6D · Consistency & offline verification:** Scoped `.p6-*` CSS preserving public `/`, category SVGs on Explore, EN/HI/MR localization, `retriesUsed`/`pollAttempts` stage accounting, isolated Phase 6 acceptance runner (`0001–0014`), and screenshots under `docs/screenshots/phase-6/`.

## Phase 5 status (v0.5.0 checkpoint — local through migration 0013)

- **Phase 4 final fixes:** Pack count vs unit size independence (`lib/buyer-assist-guard.ts`) and server-controlled single-attempt trial mode (`SAMATVA_TRIAL_SINGLE_ATTEMPT=1` + `lib/provider-usage.ts`).
- **5A Universal identity & business foundation:** Multi-capability workspaces (`buy`, `sell_retail`, `sell_wholesale`, `service_provider`, `procure`), hybrid dual-role org helpers (`0011`), always-visible switcher, UI-only preference persistence, workspace-switch stale-response guards.
- **5B Dynamic catalogue & services:** Database-backed categories, products, variants beyond SKUs `0–9` (`catalog_variant_sku_seq`), unit conversions, private wholesale offers, service listings with DB triggers blocking physical inventory entries, checkout validation for dynamic SKUs (`0012`), and manager-only private listing drafts (`0013`).
- **5C Connected B2C + B2B commerce:** Stationery 30/18/12/₹360/PO/12→30 and partial 10→28+2 claim workflows, retailer-private `enquiry_procurement_links`, retail-only offer (`₹1,350`) with explicit buyer approval, quote-award protection and persisted expiry (`0011`), strict fulfilment-mode preservation, idempotent receipt retry, and adjacent document-binding service enquiry with zero stock movements.
- **5D Premium UI/UX & design system:** `app/tokens.css`, `app/phase5.css`, mobile floating island (`Home | Explore | Voice | Activity | Scan`), personalized `/home`, `/explore`, `/procurement`, `/activity`, `/scan`, verified across `320px–1440px`.
- **Remaining before live pilot / Phase 6:** Separately authorized single-attempt live Sarvam trial (transcription, correction with exclusion, readback, one synthetic document), real-phone camera check, field trial with merchants/suppliers, and hosted deployment hardening.

## Milestone 1 · Dec 25 · One complete local transaction

Build the household and shop views, eight pack variants, Marathi/Hindi/English request examples, editable quantities, complete-shop comparison, pickup, grouped delivery, acceptance, fulfilment and a delivery discrepancy. The sample flow is implemented. Gate the live showcase on a real synthetic voice round trip, record the tested capabilities and publish only reviewed files. Use [the update form](https://www.sarvam.ai/year-end-hackathon#update) with the registered email, public repo and integrations actually used. Review and scoring belong to the organizers.

**Check** — an ineligible shop cannot receive the request. Accepting reserves once. Asha's missing oil cannot appear for sale until a confirmed receipt. The customer can decline every AI suggestion. Verify one actual spoken request in each supported language before claiming language quality.

## Milestone 2 · Dec 26 · Paper to confirmed stock

Implemented locally ahead of schedule on Dec 25. Camera and image selection, nullable fields, Document AI, editable source review, a receiving shop selector, typed and spoken counts, ten pack variants, duplicate invoice checks, supplier message drafts, promises and later allocations are available. Live extraction was tested with a synthetic printed Marathi order and English invoice. Merchant search, real handwriting, physical camera tests and field timing remain open.

**Check** — two totals of ₹2,400 still reveal a changed tea pack size and two outstanding oil bottles. A photo, price suggestion or supplier promise alone cannot change stock. Time the check against the manual procedure.

## Milestone 3 · Dec 27 · Two devices and one promise

The 14-bottle allocation is implemented locally for one SKU. Next, move synthetic shops to Postgres. Add role-scoped access and stock transactions first, then realtime events and a second browser. Add supplier acknowledgement, old-claim allocation and merchant-controlled zones and delivery slots. Simulate the shared route with three different orders. If authentication slips, keep a controlled local demo with no real records.

**Check** — two simultaneous requests for the last pack cannot both succeed. An allocation of 14 bottles closes a 2-bottle shortage and receives 12 new packs. A cancelled run does not increase the approved customer charge. Do not claim production readiness without these checks.

## Milestone 4 · Dec 28 · Field validation

Ask two merchants and one wholesaler about their last discrepancy, quiet hours, staff travel time, pack size changes and who should pay for a small delivery. Use consented, de-identified or synthetic documents. Try ten unseen cases and log exact counts before correction, missed differences, false alerts and completion time. Record the true cost of one shared run against separate trips. Ask households whether they would wait or collect. Publish only measured results with denominators.

Submit one specific [Sarvam product feedback report](https://tally.so/r/EqK2bo) with reproduction steps and redacted examples. If the core flow is stable, add payment sandbox checkout. Cut that feature first if needed.

## Milestone 5 · Dec 29 · Submit

Freeze by noon IST. Verify a clean clone, no credentials, online and offline fallback, merchant handoff, stock, spoken responses and a concise demo video. Target 6 PM IST for the separate final submission through the announced Discord process. [Official FAQ](https://www.sarvam.ai/year-end-hackathon/faq) gives midnight at the start of Dec 30 IST as the deadline.

### Demo sequence

1. Show an oil request that Asha cannot supply yet.
2. Check the ₹2,400 order and bill. Receive only ten bottles. Keep two due.
3. Ask for paneer bhaji and one bottle of oil. Edit the basket, compare whole-shop prices and choose shared delivery.
4. Have the shop accept. Show the available quantity fall from ten to nine.
5. Receive the two owed bottles. Show eleven available and the promise closed. Explain which inputs were simulated.

### Progress checklist

Commit meaningful work each build day. Submit the repository and progress updates as evidence becomes available. For optional public posts share separate milestones, using the required tags and [wall](https://www.sarvam.ai/year-end-hackathon/wall). Candidate topics include the initial problem, the pack mismatch, a voice correction, delivery economics and the final demo. No automatic posting. The progress form is separate from final submission.

## After the sprint

1. **Pilot one neighbourhood.** Scope roles, verification, consent, full ledger, refunds, courier handoff and private operational reporting. Gate expansion on stock accuracy, real route cost and merchant retention.
2. **Connect merchant supply.** Ship supplier-specific catalogue aliases, stock transfers, pricing history, reorder proposals, credit tracking and translated communication. Require confirmation for every outgoing message or commercial commitment.
3. **Add institutional buying.** Hotels and restaurants save recurring baskets. Distributors and small wholesalers receive eligible quote requests. Compare minimums, delivered prices and fulfilment windows. Convert accepted bids into purchase orders and use the existing receipt workflow.
4. **Scale fairly.** Audit seller exposure by area and shop size. Add multi-location operations, reliability monitoring and more tested languages. Consider native clients only when field evidence identifies a real limitation of mobile web.
