# Phase 10 staging verification · 28 December 2026

## Scope

The candidate used the working tree based on `f464add`. Vercel built the preview from a clean copy of the application sources. Its functions run in Mumbai. The separate Mumbai Supabase project is on Free. The application has no live Sarvam key, and the kill switch is enabled. All users, organizations, products and bookings in this report are synthetic.

The hosted database started at migration 0021. It contained 31 synthetic accounts, 10 organizations and 15 catalogue variants before applying 0022–0026. All three counts matched afterward and 14 public product labels were indexed. The worker ran every ten seconds. No production records were copied.

[Vercel's load-testing requirements](https://vercel.com/docs/production-checklist) restrict high-volume testing. The protected preview received ordinary functional checks. The concurrent tests used a local production build with either a disposable database or the [Supabase staging project](https://supabase.com/docs/guides/deployment/going-into-prod). Neither run measures Vercel concurrency, cold starts or distributed user capacity.

## Browser checks on the protected preview

Chromium at 320, 390 and 1440 CSS pixels exercised regular accounts and three independent evaluator sessions. Guests could browse and received HTTP 401 on booking writes. Cross-origin writes returned 403. The shop published a stay. A buyer held, confirmed and cancelled it, viewed history and could not access the shop workspace from another buyer account. The shop then closed availability. A lost network response after a committed hold was recovered with **Check request** after reload. The returned hold matched exactly and one confirmation control was present. Home, Activity, Bookings and Explore fit each viewport. The search for “vahi” returned notebooks.

The initial browser allowlist flagged Vercel's injected toolbar. The rerun blocked that toolbar explicitly and passed with the application and its own Supabase project allowed. These checks used emulated mobile screens.

## Local endurance test

The [web harness](../scripts/load-market-web.mjs) uses 100 distinct authenticated sessions, 10,000 extra catalogue variants and 2,977 extra enquiries. It ramps from 10 to 100 users over 30 seconds, then measures 15 minutes with 2.1–5.3 seconds between actions. Page requests exercise server rendering and identity checks. Discovery goes directly through PostgREST, as it does in the browser. Booking actions pass through Next.js, including a retry with the original operation key. Latency includes response-body consumption. Body sizes are uncompressed. Authentication, warmup, preflight checks and teardown are excluded from the measured window.

| Path | Requests | p95 | p99 | Errors |
| --- | ---: | ---: | ---: | ---: |
| Discovery | 8,364 | 51 ms | 383 ms | 0 |
| Activity | 3,588 | 112 ms | 526 ms | 0 |
| Explore | 2,399 | 98 ms | 353 ms | 0 |
| Home | 2,399 | 64 ms | 374 ms | 0 |
| Bookings | 1,199 | 92 ms | 521 ms | 0 |
| Buyer state | 1,198 | 115 ms | 551 ms | 0 |
| Booking API | 4,801 | 76 ms | 363 ms | 0 |
| **Total** | **23,948** | **81 ms** | **394 ms** | **0** |

The measured rate was 26.61 requests per second. A separate last-room race during traffic produced one successful hold and 49 conflicts. Eight concurrent replays returned that hold. Two simultaneous confirmations produced one success and one conflict. An unrelated buyer was denied. The room became available after cancellation. The repeatable harness now performs this race before the timed loop.

Including browser and race checks, all 1,222 bookings ended cancelled, and 3,658 events matched 3,658 unique history updates. There were zero missing current versions, oversold windows or failed jobs. The sampled queue peaked at 39 and drained to zero. Delivery p95 was 9.61 seconds with a maximum of 10.92 seconds. The 30-second high-frequency rerun produced 2,915 requests with zero errors, p95 of 76 ms and p99 of 199 ms. Its sampled queue reached 186 and drained without manual ticks.

An initial test restore omitted the scheduler extension but retained schema privileges that depended on it. The [corrected verification](../scripts/verify-restore.mjs) excludes the scheduler schema as well. A new restore preserved all booking rows, events, 3,666 command results and 10,014 public labels. Access policy checks and the immutable ledger test passed. Operators must reapply the named schedule separately on recovery.

## Regional test

The same mix ran from a locally hosted Next.js production build against Mumbai over the network. Twenty accounts ramped up over 20 seconds, followed by three minutes at full concurrency. The staging catalogue has 15 variants. The local endurance test supplied catalogue scale. The targets are p95 under 500 ms for reads and 1,000 ms for booking commands, under 1% errors and zero lost or duplicated effects.

The first 20-session run overlapped local regression work. The second ran alone. A third run reduced concurrency to ten sessions, with a ten-second ramp and two minutes at full concurrency. Each table cell reports the request count and p95 in milliseconds. The regional runs used the same synthetic environment, so booking history grew between runs.

| Path | First 20 | Isolated 20 | Isolated 10 |
| --- | ---: | ---: | ---: |
| search | 307 / 142 ms | 299 / 241 ms | 81 / 359 ms |
| /activity | 148 / 381 ms | 127 / 3,271 ms | 54 / 753 ms |
| /explore | 99 / 1,213 ms | 86 / 3,938 ms | 40 / 880 ms |
| /home | 98 / 448 ms | 86 / 3,146 ms | 40 / 495 ms |
| /bookings | 46 / 562 ms | 44 / 1,375 ms | 18 / 605 ms |
| /api/buyer/state | 46 / 399 ms | 44 / 4,753 ms | 19 / 858 ms |
| /api/bookings | 185 / 375 ms | 171 / 3,459 ms | 60 / 524 ms |
| combined | 929 / 380 ms | 857 / 2,780 ms | 312 / 605 ms |

The three runs measured 2,098 requests and zero errors. At ten sessions, Explore, Activity, buyer state and Bookings still exceeded the read target. Across the hosted tests and browser checks, 111 bookings ended with no open holds or confirmations and no oversold windows. All 326 events matched 326 unique updates. No current version was missing, no scheduler job failed and there were zero provider reservations.

Overall p99 was 1,784 ms, 5,152 ms and 880 ms respectively. The isolated 20-session test **failed the latency gate**. It reached p95 of 3,938 ms on Explore and 3,459 ms on booking commands. The 100-session local result cannot establish hosted capacity.

During the isolated 20-session window, Supabase edge logs showed p95 origin time increasing from about 19 ms at 16:12 UTC to 178 ms at 16:13 and 154 ms at 16:14. It returned to 22 ms in the last partial minute. The slowest profile request took 2,440 ms. Authentication also reached 1,995 ms. SQL execution for the sampled booking command statement averaged about 9 ms and peaked at 645 ms across the staging checks up to that point. These are different layers and sample windows. The logs show an upstream slowdown but do not identify a single root cause.

### Supabase follow-up

After the final run, Supabase reported no critical issues across database health, security and performance checks. The health check also returned no warnings. Security and performance warnings remain for review. A second reconciliation confirmed zero failed scheduler runs, pending events or open bookings.

The following cumulative PostgreSQL measurements group matching statements with more than ten calls. They cover staging checks across multiple runs. Execution time excludes connection acquisition, HTTP transit, rendering and other application work.

| Statement group | Calls | Mean execution | Maximum execution |
| --- | ---: | ---: | ---: |
| Profile reads | 1,641 | 0.07 ms | 4.34 ms |
| Workspace lookup | 1,641 | 0.88 ms | 137.57 ms |
| Product discovery | 783 | 3.39 ms | 196.60 ms |
| Booking command | 444 | 8.01 ms | 644.72 ms |
| Activity window | 381 | 6.86 ms | 260.39 ms |
| Booking board | 149 | 7.89 ms | 345.41 ms |

Compare the 4.34 ms maximum measured for profile SQL with the 2,440 ms profile request recorded at the edge. These aggregates cannot be paired request by request. They support measuring connection waits and API overhead before adding profile indexes. Booking commands also need separate lock-wait measurements.

## Release decision

**Hold production.** Functional tests passed, including 125 unit tests, type checking, the repository secret scan and the isolated acceptance suite. The regional latency measurements need follow-up before promoting this candidate.

1. Instrument elapsed time for identity verification, profile reads, workspace reads, database commands and rendering separately. Keep request IDs and exclude credentials, personal data and payloads. Repeat from a permitted Mumbai-based runner to separate client network effects from hosted service time.
2. The [booking route](../app/api/bookings/route.ts) loads the full [auth context](../lib/dal.ts). During the isolated run, profiles and workspace lookups each received 605 requests across the app. Test an identity-only path for mutations while retaining verified identity, guest denial, database authorization and replay checks. Combine directory reads where the same access policies can be preserved.
3. The buyer state API accounted for 337,740,064 of 531,868,025 local response bytes (63.5%) at 5% of traffic. Test paging and scoped refreshes with products past the database row limit before expanding the catalogue. Keep current order lines and stock checks intact.
4. Review the staging database advisor warnings before opening customer access. They include signed-in access to privileged RPCs, guest-access policies, a mutable search path on the provider ledger trigger function and per-row auth lookups. Some grants support intentionally public or authenticated workflows. The browser and restore checks cover selected permissions only.
5. Repeat the interrupted-response, concurrency, privacy and restore checks after changes. Require the per-route targets to pass repeatedly at the intended traffic level. Run hosted saturation tests only where authorized. Monitor scheduler log growth and preserve a backup and rollback plan for the deployment.
