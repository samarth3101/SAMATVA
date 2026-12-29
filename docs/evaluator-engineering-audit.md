# SAMATVA engineering audit · 29 December 2026

**Release scope** — The evaluator experience runs on Vercel and Supabase. Shoppers, purchases, subscriptions, couriers and service quotes are fictional. Public AI remains simulated. A production deployment here means a hosted demo. Real commerce needs separate provider, operations, privacy and capacity work.

## Verify in three minutes

1. Visit [SAMATVA](https://samatva-market.vercel.app/). Choose **Experience → Continue as evaluator → Ask Sam**. Use sample data only.
2. Enter “Dinner for 5 under ₹1k”. At opening prices the basket costs ₹603, leaving ₹397. Follow with “make it 20 people”. Sam recalculates portions and retains the budget. Try “Open a café with 18 seats in Baner” then “make it 24 seats”. Expect 24 chairs and six tables.
3. Ask for “30 A5 notebooks and 2 bindings in Kothrud under ₹1,400”. At opening prices, goods cost ₹1,290. **Review sample checkout** adds a simulated ₹80 binding quote. Pickup totals ₹1,370. Delivery adds ₹39 and exceeds the budget, so the reservation is blocked until the budget, quantities or method changes. Other evaluators may temporarily change the available shops.
4. Try “5 kg rice under ₹1k”. Review, choose delivery, reserve and simulate payment. Close the sheet, open **Activity** and simulate dispatch. Check **Waiting**, confirm delivery and look in **Completed**. A second order cancelled after payment shows a simulated refund. Pickup skips dispatch.
5. In [Market](https://samatva-market.vercel.app/market), add a product and choose a shop. Verify the pack, fee and total. Try a sample basket and cancel. In **Account**, simulate Business access, check spending and refunds, then cancel. Revisit Activity to confirm the receipts remain.

## What the implementation covers

| Work | Verified scope | Boundary |
| --- | --- | --- |
| Phases 1–7 | Identity and workspaces, shopping, seller operations, procurement, invoices, claims, receipts, request review, audio lifecycle, permission checks and provider accounting | Permanent accounts own the connected workflows. Guests cannot make commercial commitments. |
| Phase 8 | On-device document and image review, wording checks, local speech, consent flows, business tools and sharing controls | Simulated or recorded responses in this release. The [earlier controlled provider trial](sarvam-verification.md) has separate evidence and known transcription and model errors. |
| Phase 9 | Versioned fictional market with 1,000 shoppers, 460 businesses, 500 product names, 30,000 offers and 500 service listings | The counts describe the dataset. The internal lab has separate tab-local role play. |
| Phase 10 | Scoped queries, booking contention and recovery, background processing and load tests | Performance figures below apply to the specified local workloads. |
| Phases 11–12 | Server-side catalogue matching, pack comparisons, quantities, areas, rupee budgets, meal and café templates, editable follow-ups and actor-scoped chat history | English, Hindi, Marathi and Roman aliases have deterministic coverage. Unsupported phrases can still require clarification. |
| Phases 13–15 | Hosted evaluator walkthrough, internal console separation, shared fictional reservations, service quotes, simulated payment, delivery, refunds, Activity, sample subscription and release checks | These phase labels follow the evaluator scope in the [launch report](launch-readiness.md). No paid API calls or physical fulfilment. |

## Architecture and cost

- **State ownership.** The browser owns unsent edits and the current selection. Supabase owns authenticated histories, order state, inventory holds and access periods. Previous messages are read-only. The latest estimate in the same account and browser thread supplies follow-up context after reload. Signing out of a guest session ends its access. A new identity starts fresh.
- **Read paths.** A bounded server-side index narrows each estimate to pack choices. Chat estimates are indicative. Checkout checks shared availability for the shortlist, recalculates integer paise, and verifies the selection and total. Market baskets use the connected catalogue's pickup availability and item prices plus an optional fictional courier. The two catalogues use separate inventory namespaces and share the sample ledger. No unsafe SKU substitutions or shared caching of personal responses.
- **Write paths.** The API verifies identity, same-origin requests, request shape, rate limits and ownership. PostgreSQL serializes per buyer and locks stock in a consistent order. A draft ID or basket operation ID identifies a reservation. State transitions reject duplicates. Reports use completed purchases, delivery fees and refunded totals. One active order and 50 lifetime sample orders per guest bound the read size. The application requires explicit confirmation at every purchase step.
- **Time and billing.** Holds last 15 minutes. Cancellation releases stock immediately. Completed units return to the fictional pool at the original deadline. Unpaid holds expire, paid unshipped orders refund and dispatched orders settle when the deadline passes. These states are derived on read without a per-order timer service. Personal and Starter are free. The illustrative Business entitlement costs ₹299 for 30 days, unlocks a spending report, does not renew and ends immediately on cancellation. The simulated courier fee is ₹39. Both amounts are demonstration defaults.
- **Separation.** The World lab and its API are excluded from the hosted artifact. App migrations 0031–0034 add private tables with RLS and no direct client grants. Public sample functions use invoker privileges. Private functions check identity and enforce the guest boundary. This simulation intentionally has no gateway, payment instrument, address, carrier integration or production inventory write. The demo RPCs are reachable by guest accounts and are unsuitable for trusted billing. Never use simulated totals as revenue.
- **Provider control.** No paid Sarvam action was authorized for this release. The previous ₹5 testing limit stays closed. Activation requires a fresh approved scope, spend allowance, server credentials, provider checks, expiry and audience policy. The existing operator trial excludes guests. Changing one variable alone will not enable public AI.

## Verification evidence

| Check | Result |
| --- | --- |
| Unit tests | 147 passed including every v1 offer's opening stock, a receipt regression check and planning edits. |
| Build and static checks | TypeScript, production build, dependency audit and repository credential scan. Customer route and static asset inspection covered 74 routes and 38 browser bundles. |
| Backup rehearsal | Pre-release production backup restored into an isolated PostgreSQL 17 container with 92 data table counts checked. Both storage objects matched their size and checksum. Applied migrations to the restored database and exercised sample transactions. |
| Inventory and account isolation | 24 simultaneous test buyers contended for 18 packs. Exactly 18 reservations succeeded and six were refused. Verified cross-buyer denial, duplicate reservation, invalid transitions, cancellation, refund, expiry, stale plan changes, exact basket quotes and unchanged commercial stock and slot counts. |
| Local load | 100 signed-in accounts, 15 seconds plus ramp, 5,088 database requests with zero errors. The 95th percentiles were 58 ms for activity, 92 ms for search and 49 ms for writes. 50 competing holds, account isolation and paging passed. |
| Local web load | 30 seconds plus ramp, 2,931 HTTP requests, zero errors. The 95th and 99th percentiles were 29 and 74 ms. The queue drained from 189 to zero. These short runs covered core pages and bookings before the final basket change. The new checkout has its own contention and browser tests. |
| Hosted checks | Chromium at 1440, 390 and 320 CSS pixels. Mobile emulation cannot verify physical microphone quality, mobile Safari or real network conditions. No production load generator. |

## Security and operational limits

The existing Supabase advisor baseline has four warning categories. One [anonymous privileged function](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable) serves token-protected briefs. Seventy [authenticated privileged functions](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable) require ongoing review. Forty-four [guest access findings](https://supabase.com/docs/guides/database/database-advisors?queryGroups=lint&lint=0012_auth_allow_anonymous_sign_ins) relate to policies that include signed-in anonymous visitors. [Leaked password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection) remains disabled. The new sample endpoints did not increase these counts on staging. See [security controls](phase-10-security.md).

Before real customers, set a retention and cleanup policy for anonymous accounts and receipts, validate sustained traffic on the target tier, review grants and signup abuse protection, and implement real merchant onboarding, payment reconciliation and fulfilment. The [worker capacity notes](phase-10-operations.md) explain the queue limit. The demo does not establish commercial readiness.

## Findings from the repeat review

- The first planning pass read ₹1k as ₹1 and treated café seating changes as a new retail item. Regression tests now cover shorthand, Devanagari digits, multi-turn edits, exclusions and limits. The 30,500 listing receipts have a regression checksum. Keep v1 pricing available to render old receipts if introducing another catalogue version.
- Dated commercial delivery slots had expired in both hosted databases. The guest courier now quotes eligible pickup packs with a simulated fee. It does not manufacture a shop slot. Permanent merchants still need to publish actual availability.
- The first shared checkout function added a database advisor warning. Migration 0032 moved it into the private schema, enabled RLS and retained only the invoker interface. The sample ledger test covers unauthorized callers, replay, stale plan revisions and expiry.
- An early Docker reset timed out. A later photo test timed out while switching from review to chat. A fresh stack completed the reset. The browser test now waits for the photo dialog to close, asserts the reviewed text and checks the resolver response. Layout verification measures overflow after fonts and finite transitions settle.
- Hosted staging passed the evaluator script at all three widths with no commercial orders and no provider calls. The isolated customer artifact and staging source directories were compared before release.

## Release and recovery

Run the [release commands](launch-readiness.md#reproduce-and-release) sequentially on a disposable local stack. The acceptance runner includes the sample database race and browser flows. On an approved hosted evaluator deployment run `node scripts/verify-evaluator.mjs <url>`. This creates three guest sessions and fictional transactions. Verify scheduler health, closed provider slots, zero additional commercial orders and no pending sample subscriptions. Revert the web deployment to the last reviewed release if checks fail. To freeze demo writes, revoke execute on the public sample functions from authenticated accounts. Retain the data for reconciliation. Never reset a populated database to undo this release.
