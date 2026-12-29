# Phase 10 operations and release checks

See the [Phase 10.1 retest](phase-10-1-staging.md) and [Phase 10 staging results](phase-10-staging.md) for regional timings, release risks and preview checks.

## Local and staging setup

1. Back up the database. In a staging clone apply migrations 0022 through 0030 in order using the normal migration runner. Keep the old app serving until the API schema reloads. The migrations add indexes, functions, tables and triggers. The backfill and index builds can block writes. Measure their duration and choose a quiet period on populated installations.
2. Enable pg_cron in the target database if the operator chooses that scheduler. Run [the named schedule](../supabase/operations/market-worker.sql) once as the database operator. Alternatively have a trusted scheduler call `select private.market_tick(100)` every 10 seconds. A tick handles up to 100 expired holds and 100 pending in-app updates. No external delivery credentials are required. The page checks expiry even if scheduling is down. In that case history will lag.
3. Try **Account → Bookings** with two different regular accounts. Publish from a managed organization, reserve from Personal, confirm and check both histories. Check that a different buyer cannot see the booking. An anonymous evaluator can only browse. Bookings neither charge a card nor send external notifications.
4. Keep public AI simulated. Enrollment in `private.workspace_limits` is an operator decision. There is no customer-write access to that table. An enrolled Starter or expired plan blocks new workspace reservations. Team adds a calendar-month UTC ceiling in micro-rupees. Unknown outcomes consume the reserve. Other workspaces retain the existing restricted operator trial rules. The existing provider gate and total test cap still apply. This feature does not collect subscription fees.
5. Run the acceptance and load suites sequentially on a host with Docker, the repository toolchain, PostgreSQL client and Chrome. Each suite creates and destroys its own local stack. Keep the local development stack separate. The load suite uses ports 58321 and 58322. Acceptance uses 57321, 57322 and 3531.

```sh
env -u SARVAM_API_KEY SAMATVA_DISABLE_SARVAM=1 npm test
npm run typecheck
npm run security:scan
env -u SARVAM_API_KEY SAMATVA_DISABLE_SARVAM=1 npm run test:acceptance
env -u SARVAM_API_KEY SAMATVA_DISABLE_SARVAM=1 npm run test:load
env -u SARVAM_API_KEY SAMATVA_DISABLE_SARVAM=1 npm run test:load:web
```

Run the two load commands sequentially. Both start a disposable stack on ports 58321 and 58322. The web suite also builds a copy of the app, starts Next on an available loopback port and uses authenticated cookies. Set `QUICK=1` for shorter pauses and a 15-second database run or a 30-second web run. Compare these bursts separately from endurance results.

## Recovery

The command endpoint returns a request ID and server duration. Investigate 5xx or slow responses by ID. Never log request bodies, transcripts or provider keys. A 409 requires a fresh review. Use **Check request** for an uncertain result. The same actor and key with different inputs will be refused.

A manager sees open orders older than 24 hours, outstanding receipts, claims, queue age, quota use and uncertain provider submissions on their booking desk. Resolve operational records through their original workflows. Reconcile provider charges using the existing operator ledger before any new attempt. A manager can requeue failed booking updates. Each requeue records actor, scope, event and time. Workers use skip-locked claiming, 45-second leases and five attempts. The consumer keys history by event ID and displays booking version order.

Page the operator on a failed event, on repeated API errors above 1%, or when oldest pending age exceeds 90 seconds for multiple ticks. Check database connections, job errors, lock waits and pool saturation before increasing concurrency. Back off optional refresh traffic first. The database operator can inspect backlog without reading customer details.

```sql
select count(*) filter (where failed) as failed,
       count(*) filter (where not failed) as pending,
       now() - min(created) as oldest_age
from private.market_events where delivered is null;

select count(*) as missing_current_events
from private.capacity_bookings b
where not exists (
  select 1 from private.market_events e where e.booking=b.id and e.version=b.version
);
```

To pause the named job use `select cron.unschedule('samatva-market')`. Roll web traffic back to the previous compatible app if needed. Preserve the command results, capacity, event and accounting tables. If booking writes must be frozen, revoke execute on `public.capacity_command(uuid,jsonb)` from authenticated and keep read access for reconciliation. Regrant only after verifying the ledger and resuming the scheduler. Rolling back the web app alone leaves the RPC reachable. The workspace budget trigger continues to enforce existing limits. Never reset a populated deployment to undo these migrations.

The verification restore excludes the cluster-specific `pg_cron` extension and its `cron` schema, including its default privileges. For disaster recovery, keep a separate record of schedules, reinstall them on the primary only and verify delivery before resuming writes.

The isolated acceptance restore compares counts and confirmed paise, command records, queued events and delivered history alongside inventory and provider ledgers. Repeat restoration in a separate staging database with current backups before rollout. Track command, event and schedule-log growth. Do not prune keys within the replay period or discard financial history without an approved retention policy.

## Load protocol and interpretation

The workload authenticates 100 synthetic accounts against local Supabase Auth. It adds 10,000 products and 2,977 enquiries. The first buyer has one actionable offer behind 500 completed enquiries. It verifies a last-room race separately from latency samples. Each of 50 buyers sends a distinct operation. One must win, 49 must conflict and replay must return the same result. The harness pages completed records, checks aliases, invalidates an unpublished label and checks visibility.

For the endurance run, 10 sessions ramp to 100 in 30 seconds, then hold for 900 seconds. Each virtual user pauses 1.5–4 seconds between requests. The 20-step loop contains 12 product searches, five Activity reads, a hold, a replay and a cancellation. Per-route thresholds are p95 under 500 ms for reads and 1,000 ms for commands, with under 1% errors. Every run must drain the queue and reconcile event and delivery counts. Bytes count response bodies before transport overhead. Lock and queue metrics are periodic samples.

The measured paths use authenticated HTTP against PostgREST with normal row policies and booking functions. They exclude browser rendering, Next.js orchestration, remote network latency, payment processors and paid AI. Repeat this workload on a separately provisioned staging environment with regional clients, representative large tenants and host pool metrics before making an availability commitment. Keep credentials and fixtures out of production.

## Local verification record

The 15-minute steady window after ramp completed 32,599 HTTP requests at 36.22 requests per second across 100 signed-in sessions. The first Activity read before ramp took 12 ms. The queue peaked at 50 sampled events and the oldest sampled age was 11.1 seconds. All events drained and no active test holds remained. Zero sampled lock waiters does not exclude shorter waits between samples.

| Authenticated RPC group | Requests | p50 | p95 | p99 | Body bytes | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Product discovery | 19,553 | 15 ms | 26 ms | 37 ms | 91,525,043 | 0 |
| Activity window | 8,141 | 7 ms | 15 ms | 24 ms | 7,367,115 | 0 |
| Hold, replay and cancel | 4,905 | 6 ms | 12 ms | 20 ms | 704,133 | 0 |

Two earlier attempts exposed limits. Before the label and membership query changes, a sampled p95 reached 3,335 ms. Starting a second database suite during a subsequent run on the 4 GB Docker VM produced pool timeouts and 276 errors in 16,759 requests (1.65%). That run failed the target. The table reports the isolated rerun. Operators should reserve headroom and measure connection pool waits during regional staging tests. No hosted traffic or paid providers were involved.

The endurance timings precede the final confirmation lock, active-organization checks, booking history paging and service candidate changes. A follow-up 15-second high-frequency run covered those changes at 340.27 requests per second with zero errors across 5,104 requests. Search p95 was 82 ms, Activity 39 ms and commands 46 ms. The run also verified expiry during a blocked confirmation, subsequent reuse of that room, manager access removal on an existing token, cursor pagination, and a real pg_cron worker run followed by unscheduling.

That burst peaked at 453 queued events with the oldest sampled age at 13.8 seconds. The harness explicitly ran additional ticks after traffic stopped to verify recovery. The default schedule can consume at most 10 events per second on average. Sustained event production above that rate needs more worker throughput. Shorten the interval or add independent skip-locked workers, then retest against the database connection budget.

The populated restore preserved 65,000 paise in confirmed bookings, three command results, one delivered update and one queued event alongside six provider reservations, 38 attempt events and three document jobs.

The isolated production build served 60 Next.js requests across a buyer and a shop account in batches of ten. p95 was 179 ms across five destinations including the private buyer API and an unauthorized workspace redirect. The browser test exercised the booking journey at 320 and 1440 CSS pixels, lease loss, duplicate suppression, failed-event recovery, cancellation and closing availability. The four-role procurement journey verified that the supplier quote remained outside the buyer inbox. On the synthetic 50,000-row quote sample the 60-lookup plan took 494.236 ms before indexing and 0.208 ms after indexing. Those numbers cover only the inner SQL lookup.

Additional local regression coverage passed all 124 unit tests, the populated upgrade and provider accounting checks, 11 Phase 5 database and permission checks, and 18 stabilization integration checks on a separate disposable database. Browser checks also covered World, Explore, OCR, voice, microphone cleanup, chat history, stock races, quote interpretation, receiving and fulfillment. The public app and hosted database were unchanged.
