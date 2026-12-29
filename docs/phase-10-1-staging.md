# Phase 10.1 staging report

## What changed

Migration [0027](../supabase/migrations/0027_market_snapshots.sql) provides one signed-in database read for the common path on Home, Explore, Activity, Bookings and the buyer dashboard. The app verifies the user with Auth in parallel and checks that the database actor matches. Activity still hydrates nonempty pages by visible IDs. Business Home and draft recovery can also require additional reads. Booking mutations skip unrelated profile and workspace queries. PostgreSQL remains responsible for membership, capacity, idempotency and state transitions.

Search returns packs, offers and conversions in one call. Buyer refreshes request 24 products by a stable sort key and SKU, the nearest ten active offers per product and up to 50 private orders. The basket keeps the labels needed across pages. Quotes remain authoritative. Private responses stay uncached. This release adds no cache service, worker or subscription. No paid AI key was supplied.

## Deployment and rollback

Apply 0027 before switching app builds. Run the signed-in snapshot and permission checks after the schema reload. The previous app still works with the additive migration. Roll the web build back first if needed. Keep the existing capacity ledger and worker intact. Do not reset the database. Set `SAMATVA_PERF=1` temporarily on a test runner to log view names and the separate Auth and data request durations. Those measurements include transport time and overlap. Booking responses include command, identity and database durations in the Server-Timing header.

## Test boundaries

The protected Vercel preview runs in Mumbai. To respect [Vercel’s load testing requirements](https://vercel.com/docs/production-checklist), the preview receives ordinary browser journeys only. Concurrent HTTP traffic targets a production Next.js build on loopback with the separate Mumbai staging database and Auth service. The 15-variant staging catalogue exercises network and service latency. A disposable local stack supplies 10,000 additional products and 100 synthetic buyers. These numbers cannot establish a Vercel concurrency ceiling or a production SLA.

The [previous report](phase-10-staging.md) describes the baseline. Tests exclude sign-in, warmup, ramp and teardown. Each simulated buyer pauses between requests, searches in several languages, opens pages, refreshes buyer state and cycles through hold, retry, confirm and cancel. Discovery now includes offers and conversions. The read target is p95 below 500 ms per route. Booking commands must stay below 1,000 ms at p95. The error budget is under 1% with zero duplicate or lost effects.

## Finding the remaining bottleneck

After 0027 the first 100-session local burst overlapped a second build. It failed the Activity target at 833 ms. A rerun without that build still failed. Across 2,473 measured requests its combined p95 was 1,028 ms and discovery reached 843 ms. Both runs had zero HTTP errors. In the large fixture an authenticated plan for rice hydrated 1,251 matches before the limit. The small hosted catalogue did not reveal this.

[0028](../supabase/migrations/0028_seek_packs.sql) applies visibility, filters and keyset pagination before retrieving the product detail columns and joining category names. It reuses existing indexes. In a transaction on the disposable fixture, the old and new discovery functions returned equal JSON across 384 combinations of search strings, categories, localities, cursors and SKUs. The mean over 15 local database calls to `pack_page('rice')` went from 7.25 to 2.69 ms. These are warm microbenchmarks, separate from end-to-end results.

## Hosted database measurements

Each result shows requests / p95 in milliseconds. The first two runs used 0027. A single search reached 3,569 ms in the ten-session run. The small sample makes that the reported p99 for search. The 20-session comparison used a 20-second ramp and three minutes of measured traffic. The ten-session run used a ten-second ramp and two minutes of measured traffic.

| Route | Previous 20 p95 | 0027 × 20 | 0027 × 10 | 0028 × 20 | 0028 × 20 for 15 min |
| --- | ---: | ---: | ---: | ---: | ---: |
| search | 241 | 315 / 121 | 83 / 153 | 310 / 127 | 1661 / 125 |
| /activity | 3271 | 144 / 177 | 53 / 178 | 144 / 237 | 711 / 203 |
| /explore | 3938 | 96 / 191 | 40 / 182 | 100 / 222 | 476 / 208 |
| /home | 3146 | 100 / 178 | 40 / 218 | 98 / 304 | 477 / 178 |
| /bookings | 1375 | 52 / 201 | 18 / 216 | 50 / 201 | 240 / 188 |
| /api/buyer/state | 4753 | 51 / 185 | 18 / 184 | 50 / 220 | 238 / 178 |
| /api/bookings | 3459 | 199 / 209 | 61 / 184 | 193 / 257 | 956 / 217 |
| combined | 2780 | 957 / 178 | 313 / 185 | 945 / 201 | 4759 / 185 |

All 6,974 measured requests across the four regional runs succeeded. The two runs after 0028 passed every route threshold. The extended run recorded 80 ms median, 185 ms p95 and 393 ms p99. The slowest read at p95 was Explore at 208 ms. Home reached 668 ms at p99. Of 961 instrumented booking calls including setup and teardown, server-side p95 was 208 ms. Identity and command RPC p95 were 119 and 137 ms individually. One command took 2,538 ms. Preserve retries with the same operation ID and monitor tail latency. The extended run overlapped a separate local endurance test. Timing changes across runs include network and shared infrastructure variation.

The final read-only audit found 472 cumulative bookings and zero open holds or confirmed bookings. All 1,400 events had unique history updates. No current version was missing, no window was oversold at audit time, no delivery was pending or failed and the scheduler logged zero failures. History delivery p95 was 9.622 seconds with the ten-second schedule. There were zero provider reservations.

## Browser and regression results

The protected preview passed twice, including after 0028. Chromium at 1440, 390 and 320 CSS pixels exercised independent guest sessions, access restrictions, catalogue search and basket controls. A manager published availability, a buyer recovered a committed hold after losing the HTTP response and reloading, then confirmed and cancelled. A second buyer could not access the manager board or other buyer’s booking. The worker delivered the history and the manager closed availability. Temporary automation access was revoked after each pass.

The isolated acceptance suite passed the populated migration and clean replay, backup and restore, RLS, ledger protections, billing controls, microphone lifecycle, Ask Sam, World, bookings and four-role procurement. All 125 unit tests passed. The database burst recorded 5,239 requests with zero errors across discovery, activity and writes. Tests also covered permission revocation, lease expiry, pagination over 500 completed entries and worker recovery.

## Disposable 100-session web tests

With 0028 the 30-second burst measured 2,945 requests with zero errors, 27 ms p95 and 73 ms p99. The sampled queue reached 192 events and drained to zero. The buyer state warm response was 20,663 bytes, down from 281,919 bytes on the earlier fixture. Paging, refreshing and returning to the first page retained the basket across all three viewport widths.

The 15-minute production-build test after its 30-second ramp completed 24,100 requests with zero errors at 26.78 requests per second. The combined p95 was 39 ms and p99 was 54 ms. The previous local p95 was 81 ms. Route p95 values were 21 ms for search, 52 ms for Activity, 38 ms for Explore, 31 ms for Home, 36 ms for buyer state, 35 ms for Bookings and 37 ms for commands. The sampled queue peaked at 51 and drained to zero. A separate 50-buyer last-room race produced one hold and 49 conflicts. Eight concurrent retries returned the same hold. Only one competing confirmation succeeded and cancellation released the room.

## Release assessment

The tested Phase 10.1 performance thresholds passed. This is a staging candidate only. Use the [operations checklist](phase-10-operations.md) for rollback, backup, worker and access reviews before a production cutover. The subsequent [security review](phase-10-security.md) covers 0029 and 0030 and the remaining advisor warnings. Monitor slow outliers and keep the deployment protected until the release decision. A larger hosted catalogue and an authorized end-to-end hosted load run would be needed to establish capacity for real traffic.
