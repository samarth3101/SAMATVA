# Samatva engineering verification · 29 December 2026

This record covers the local evaluator release with fictional transactions and simulated AI. The four-card plan layout was checked separately in Chromium and WebKit at nine widths.

## Walk through the change

Open the [evaluator demo](https://samatva-market.vercel.app/login?next=/home) and choose **Continue as evaluator**. On Home, enter “30 A5 notebooks under ₹1,400” and press Enter. Ask Sam should open with one user message and an estimate of ₹1,290 in the sample catalogue. Try “make it 10” for ₹430. Close the chat and try a sample invoice with the attachment button. Review the recognized text, choose **Add to message** and send. A voice transcript can be edited before sending when transcription is available.

## Request flow and boundaries

- **Home → Ask Sam.** A one-use in-memory handoff opens the existing chat and submits after the correct thread is ready. Typing alone leaves Home clear. Dismissal, retries, stale capture results, keyboard focus and reduced motion are handled. Explicit draft recovery retains its own review screen.
- **AI and orders.** The authenticated /api/requests/resolve route limits JSON to 32,000 bytes and text to 650 characters. The evaluator can use rule-based personal estimates for text and transcripts. Connected requests use catalogue data and require quotes where applicable. A reply does not confirm a purchase. Evaluator checkout, payment and fulfilment are simulations. Live Sarvam calls were disabled during verification.
- **Media.** Device OCR lets users correct a photo before sending text. The standalone guest scanner allows one local trial within 15 minutes. Its browser marker conveys no account permissions and clearing browser data can reset the trial. Microphone capture requires permission and approval before uploading. Synthetic media exercises the handoff. Real phone transcription accuracy remains unverified.
- **State and history.** The handoff puts no request text in the URL or local storage. Browser storage holds an opaque thread reference scoped by user, workspace and mode. Authenticated drafts and row-level access rules scope saved messages. History uses pages of 25 with a timestamp and UUID cursor to handle ties. Older pages load on demand. Loaded turns grow during an open conversation. Measure long sessions before treating this as bounded memory.
- **Timeouts and caching.** A new submission waits up to 1.2 seconds for recent estimate context, then can proceed without it. History and resolution have client timeouts of 8 and 25 seconds respectively. Local checks found private, non-cacheable responses for Home, Scan and request history. Public information and contact pages are static. The OCR worker has a one-day public cache lifetime.

## Verification record

| Check | Observation |
| --- | --- |
| Source and build | Clean npm install, TypeScript and Next.js production build passed without local environment files. The customer bundle check covered 78 routes and 41 browser assets. |
| Unit and simulation | All 153 passed. No skips or cancellations. |
| Dependencies and source | npm audit reported zero known vulnerabilities. The source scan found no matching secret patterns or elevated database keys in app or lib. |
| Legacy | All 13 suites passed together, including authenticated drafts, cross-shop access, email confirmation and recovery in local mail, real-time updates, 18 transaction checks, 11 database checks and restoration. The separate Phase 4 delivery replay also passed. |
| Current | Phase 7, Phase 8, World and marketplace passed. The evaluator ran at 1440, 390 and 320 CSS pixels. Personal histories remained separate. Home sent the approved transcript and corrected OCR text once each in Chromium and WebKit. Both engines exercised guest scan at desktop and phone widths. |
| Data and recovery | Both populated upgrade and clean replay through 0034 passed. The test ledger restore verified grants, isolation and immutability. All ten provider accounting checks passed. Of 24 concurrent guest requests for 18 places, 18 succeeded and six were refused. |
| Paging and concurrency | 27 chat turns with tied timestamps crossed two pages without gaps or duplicates. The load suite checked 500 completed items, 50 competing holds, retry, cancellation, access revocation, worker scheduling and recovery. |

## Performance and reliability

A dedicated local stack ran with 100 signed-in test users. Each sustained run used a 30-second ramp and a 15-minute measurement window. The targets are below 500 ms at the 95th percentile for reads and below one second for writes. The database suite also requires an error rate below 1% for each operation. The web suite requires zero errors.

| Sustained check | Requests | 95th percentile | 99th percentile | Errors |
| --- | ---: | ---: | ---: | ---: |
| Database activity | 7,986 | 15 ms | 646 ms | 12 |
| Database search | 19,147 | 15 ms | 1,059 ms | 34 |
| Database commands | 4,803 | 13 ms | 503 ms | 1 |
| Web, all paths | 24,191 | 26 ms | 80 ms | 0 |

Both sustained checks passed. The database run recorded 47 errors in 31,936 requests (0.15%). Sampled errors were timeouts. The count rose during minute nine when host memory swapping spiked and stayed unchanged for the rest of the run. The timing suggests resource contention, but does not establish a cause. The test found no open holds or missing updates after cleanup. The web event queue went from a sampled peak of 51 to zero.

The faster burst checks were variable. Two database attempts missed the read target. A separate rerun handled 5,285 requests with no errors and 95th percentiles of 17 ms for Activity, 35 ms for search and 12 ms for writes. Three web bursts had no request errors but exceeded latency budgets. The worst combined 95th percentile was 3,835 ms. The acceptance suite also recorded 2,251 ms at the 95th percentile in a 60-request batch test. Database sampling now runs asynchronously so it cannot block the request timer while Docker starts a query. The thresholds and traffic profiles are unchanged.

The final 30-second web burst passed with 2,971 requests, zero errors, 17 ms at the 95th percentile and 26 ms at the 99th. Activity was the slowest route at 25 ms at the 95th percentile. The queue drained from 125 to zero. Run the same scenarios on dedicated staging infrastructure before promising capacity. The local tests do not measure production traffic.

## Engineering changes

The legacy browser tests now send through the Home composer, wait for the matching Ask Sam response and open the saved draft explicitly for recovery tests. They check that typing alone leaves the page clear. Browser tests use Playwright’s installed Chromium or an explicit CHROME_EXECUTABLE. The multilingual test supplies a deterministic speech voice. The workspace test waits for both the preference response and the destination.

The demo and acceptance runners isolate production builds from local environment files and separate fixture groups with fresh databases. The legacy runner reports every failed group and returns a failure code. The HTTP check covers the public site, contact address, legal page, footer visibility, 23 information pages, authentication redirects, private cache headers and disabled providers.

Registration and password recovery now direct people to their inbox. The in-process limiter retains an existing active window when the 4,096-entry map fills. A new test covers that case and expiry. This process-local map supplements database limits. It cannot enforce a global quota across server instances.

## Reproduce

Use Node 26, npm, Docker and PostgreSQL client tools. Start from a clean source copy. Run the suites sequentially on an idle machine. Each integration runner owns its disposable database. Keep the development project running separately if needed.

```sh
npm ci
npx playwright-core install chromium webkit
unset SARVAM_API_KEY
export SAMATVA_DISABLE_SARVAM=1
SAMATVA_TEST_WEBKIT=1 npm run test:release
QUICK=1 npm run test:load
QUICK=1 npm run test:load:web
```

The release command runs type checking, unit tests, the secret scan, dependency audit, the delivery demo, legacy suites and current acceptance. Remove QUICK for the longer local endurance tests. The load runners use only disposable local fixtures. After deployment, run `node scripts/verify-release-http.mjs https://samatva-market.vercel.app` against the intended evaluator origin.
