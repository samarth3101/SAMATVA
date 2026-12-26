# Phase 5 · Catalogue integrity through migration 0013

Use a disposable stack with migrations 0001–0013 for Phase 6. The original Phase 5 reports describe earlier snapshots. Apply pending migrations in order before pointing this version of the application at an older database. Do not reset existing data.

## Merchant listings

In Explore, choose **Publish variant**, pick the workspace, enter a product and pack, then select **Save as unpublished draft**. Reopen the form and use **Private drafts** to resume. To publish, clear the checkbox, enter a positive price and an explicit opening count (zero is valid), then confirm.

The authenticated route calls save_catalog_listing. A private draft has a UUID and revision. Only active shop managers and owners can read it. It has no public SKU, conversion, offer, inventory or search entry. A row lock and revision check prevent two tabs from publishing the same draft. Publication creates the variant, optional carton and initial stock through the existing transaction and removes the draft atomically. Earlier unpriced public items have no reliable draft marker. Review any such records separately before a production rollout.

## Buyer requests

Direct quotes and orders support 20 distinct physical SKUs with 1–100 packs per line. A larger quantity up to 9,999 can be reviewed and sent to Explore as an availability enquiry. The handoff includes the SKU and requested count. The buyer still chooses a shop and confirms. An enquiry does not reserve stock.

The catalogue matcher treats the outer carton count separately from its contents and checks pack size in each product phrase. For example, “2 cartons of 12 notebooks” proposes two cartons with the seeded catalogue. “2 x 25 किलो सिमेंट” requests clarification where only 50 kg bags exist. Legacy grocery speech guard limits remain separate.

## Offline regression checks

Keep SAMATVA_DISABLE_SARVAM=1 and remove SARVAM_API_KEY from the test environment. Use synthetic accounts, an isolated backend and a production build targeting that backend.

- Run npm test, npm run typecheck and npm run security:scan.
- scripts/verify-phase5-db.mjs includes draft visibility, stale revisions, concurrent publication, conversion and inventory tests.
- Run scripts/verify-phase5-integrity-browser.mjs on a fresh seeded local stack with a fresh app process. Supply SAMATVA_BASE_URL, SUPABASE_DB_URL, NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY for that stack. The suite writes synthetic products, enquiries and orders. It checks draft visibility, saved quantities, corrections, quote and order limits, and duplicate order retries.
- Keep the invoice demo and existing browser suites on separate fresh fixtures. A combined run can hit the assistant's per-minute rate limit.
- Stop the temporary servers and remove only the disposable stacks.

The checks exercise simulated interpretation. Live provider quality, mobile hardware and production deployment remain separate verification steps.
