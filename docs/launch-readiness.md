# SAMATVA · Evaluator launch report

**Evaluator release.** See the [current engineering audit](evaluator-engineering-audit.md) for the checkout walkthrough, release checks and limitations. The original test baseline below predates the sample checkout.

Phases 13–15 below are the release scope used here. The repository did not specify separate acceptance criteria for those phases.

## What this release is for

An evaluator can experience connected local commerce using fictional participants. A private engineering tool exercises the other sides of a transaction. The release does not claim real merchants, sales, service coverage or measured customer adoption.

| Phase | Release scope | How to verify |
| --- | --- | --- |
| 11 | One versioned dataset for the engineering catalogue, SQLite export and read-only lookup. | All 500 product names and supported service categories agree across the database and offline lookup. |
| 12 | Item and service planning, quantities, pack sizes, location, budget and follow-up edits. | Run the [internal walkthrough](phase-11-12-world.md) including a reservation shortfall, a supplier receipt and an unaffordable service quote. |
| 13 | Guest estimates in the normal Ask Sam chat. | Use the evaluator walkthrough below. A permanent account uses its connected catalogue. |
| 14 | Separate engineering console, repeatable synthetic journeys and permission tests. | The customer build excludes the console and API. A release check inspects its route manifest and browser files. |
| 15 | Release verification. | Rebuild with simulated providers, run database and web checks, and review the release conditions below. |

## Two-minute evaluator walkthrough

1. Choose **Experience → Continue as evaluator → Ask Sam**. Ask for “30 A5 notebooks and 2 bindings in Kothrud under ₹1,400”.
2. At the opening prices, 15 packs of two cost ₹1,290. ₹110 remains. Binding still needs a quote. The estimate does not reserve or order anything.
3. Say “under ₹1,000”. The same basket is ₹290 over budget. Send “remove binding”, then “make it 10”. The ten notebooks cost ₹430.
4. Try “Vegetarian dinner for 15 under ₹2,000. I already have rice and oil” or “Open a café with 18 seats in Baner”. These are editable starter lists. Locality is a preference. Alternatives outside the area are marked.
5. Close the chat and open **Buy products** to compare connected listings. Try **Scan** with a sample document and check **Activity**. Guest sessions also support simulated checkout and order tracking. Permanent accounts are required for commercial actions.

## Earlier baseline at migration 0030 · December 29, 2026

The release candidate was built in a fresh local directory with no project environment file. No production system or paid provider was used in these tests.

| Check | Result |
| --- | --- |
| Clean installation, type checking and production build | Passed |
| Unit and simulation tests | 141 passed, zero skipped |
| Dependency audit and secret scan | No findings in these checks |
| Customer build separation | 73 routes and 38 browser assets checked. The former engineering page and POST endpoint returned 404. The checker also rejected the earlier build that exposed World. |
| 15-minute local database exercise, 100 test accounts | 32,491 requests, zero errors. 95th percentile times were 24 ms for activity, 20 ms for search and 19 ms for writes. |
| Evaluator browser checks | Chromium at 1440, 390 and 320 CSS pixels passed guest sign-in, estimates, follow-ups, history isolation, cart and sign-out. Mobile checks use emulated viewports. |
| Database migration and recovery | Replayed upgrades through 0030. Restored a populated synthetic provider ledger on PostgreSQL 17 and checked row counts, row-level security, grants, account isolation and immutability. |
| Local web load, 30 seconds plus ramp | 2,951 requests, zero errors, 32 ms at the 95th percentile and 67 ms at the 99th. The background queue drained from 119 to zero. |
| Full acceptance suite | Passed with separate evaluator and regular sign-in configurations. Includes booking recovery, Ask Sam history, camera and document review, microphone lifecycle, quotes, permissions and the engineering console. |
| Booking contention, revocation and recovery | 50 competing holds, access revocation, scheduler and recovery checks passed. |

These timings measure local tests. They do not establish hosted capacity.

## Evidence and limits

- The deterministic rehearsal uses all 1,000 fictional shoppers in separate runs across 500 kinds of goods. The chosen test inputs produce 750 pickups, 250 cancellations, 666 accepted quotes and 334 above-budget quotes that must be refused. These counts are test cases, not sales, users or concurrent sessions.
- The engineering console runs only on a trusted workstation with `npm run world:lab`. The engineering controls have no route in the customer build. Synthetic data is versioned in the repository and is not confidential. Never substitute private records.
- Guest estimates use rule-based interpretation and sample prices. They are separate from the connected ordering paths. Text and reviewed transcripts can be interpreted. Local speech depends on the device. Migrations 0031–0034 add shared fictional reservations and order tracking. General-purpose voice dialogue, real payments and autonomous dispatch remain outside the evaluator scope.
- Public AI stays simulated. Keep the paid trial closed. The current application requires migrations through 0034.

## Reproduce and release

Use Node with built-in SQLite, Docker, the Supabase CLI and Chromium. Run from a clean checkout with the development and disposable test ports kept separate. Run acceptance and load checks sequentially.

```sh
npm ci
npm run typecheck
npm test
npm run security:scan
npm audit
env -u SARVAM_API_KEY SAMATVA_DISABLE_SARVAM=1 npm run test:acceptance
env -u SARVAM_API_KEY SAMATVA_DISABLE_SARVAM=1 npm run test:load
env -u SARVAM_API_KEY SAMATVA_DISABLE_SARVAM=1 QUICK=1 npm run test:load:web
```

After deploying a reviewed build, verify the target's health, disabled provider state, anonymous sign-in, separation of two guest histories, and the absence of both retired routes. Confirm the existing scheduler still processes expiry events. If a check fails, suspend the release. An earlier deployment may expose World again, so verify its routes before using it for rollback. See [operations](phase-10-operations.md).
