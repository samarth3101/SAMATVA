# SAMATVA · operating one marketplace across many trades

**Decision** — Keep one deployable Next.js application and PostgreSQL database. Give each domain its own commands, read queries, permissions and tests. Use the same schema and transaction code locally and in hosted environments. Keep [World](phase-9-world.md) isolated as reproducible synthetic fixtures. Its simulated trades confer no permissions and provide no evidence of concurrent capacity.

Phase 10 adds [five migrations](../supabase/migrations), a booking desk at `/bookings`, scoped Activity pages, bounded discovery and an isolated load harness. [The runbook](phase-10-operations.md) covers deployment, measurements and limitations. The trade examples below describe the wider product direction. The implemented booking contract covers scheduled capacity. Retail inventory and wholesale procurement retain their existing ledgers.

## 10A · Read what the user can act on

Activity, business Home and Ask Sam share one inbox. [Activity reads](../lib/activity-reads.ts) fetch public pack names through the visible enquiries and restock requests. A hidden pack retains its task with an SKU fallback. The supplier quote belongs to its request, so unrelated quotes cannot push it out of a global list. Customer enquiries stay separate from private supplier terms.

For the enquiry and restock branches together, the previous path made up to nine database API calls on a normal populated read. The new path makes at most four, or two when both lists are empty. This count excludes authentication, orders, claims and services. The two catalogue downloads, wholesale offer list, enquiry links and separate quote list are gone from these branches. Existing Trade screens still get their full detail.

- [Migration 0022](../supabase/migrations/0022_activity_sent_quotes.sql) indexes sent quotes by request and newest first. Test the migration on representative staging data and schedule index creation around writes on busy installations.
- [Lookup measurement](../scripts/measure-activity-quotes.sql) compares the same 60 lookups with and without that index on 50,000 temporary quote revisions. The acceptance runner executes it in a disposable database. Check the row counts and plan. Timings exclude RLS, the parent query, network and concurrent traffic.
- If a primary task source fails, show available tasks with an incomplete notice. Business Home suppresses the all-clear and setup suggestion. Ask Sam warns before reading the available summary. Missing display names use neutral labels.
- [Migration 0023](../supabase/migrations/0023_market_reads.sql) computes visibility, bucket totals and priority before selecting IDs. Each Activity URL includes scope and bucket, plus a cursor over priority, update time, type and ID for subsequent pages. The hydration pass reads at most 24 selected tasks. A row that changes bucket between reads produces a partial-results notice. Concurrent changes can move rows across pages. Refresh page one for the latest ordering.
- Home reads the selected business mode's action and waiting pages. Ask reads up to five matching decisions from the action page. Shop names come from a distinct projection lookup. Booking history is a separate view in Account.

## 10B · Own each piece of state once

| State | Owner | Rule |
| --- | --- | --- |
| Membership, capabilities, offers, orders, reservations, invoices, usage | PostgreSQL | Check identity, workspace capability and version on every write. The UI can display a pending action. Only a committed result confirms it. |
| Initial page and private summaries | Server Components and domain reads | Use the signed-in database client. Parallelize independent bounded reads and deduplicate identical work within a request. |
| Search, filters, page cursor | URL for shareable, non-sensitive inputs | Reset the cursor when scope or sort changes. Keep private requests and transcripts out of URLs. |
| Modals and controls | Local React state | Keep ephemeral state near the control. |
| Voice, drafts, receiving and checkout | Feature reducer with explicit transitions | Ignore late responses for a previous draft or workspace. Keep editable input separate from the submitted snapshot. |
| Repeated remote reads in an interactive desk | One scoped query cache if measurements justify it | Pilot TanStack Query where several widgets need the same mutable result. Retire competing manual refresh loops there. Avoid copying server records into Redux or Zustand. |

Buyer, merchant, supplier and procurement components remount on identity changes. Merchant and supplier also remount on organization changes. [Scoped refresh](../lib/scoped-refresh.ts) combines invalidations during a read into one trailing read. Aborting on unmount blocks results for the previous scope. Realtime deduplication is capped at 2,048 entity keys. [Explore](../app/components/use-pack-page.ts) debounces typing for 160 ms and rejects results from a different search or account. Product cursors stay in component memory. There is no global client store or separate cache service.

## 10C · Model the business promise

Share identity, location, pricing units, audit history, consent and dispute handling. Give the scarce resource to the domain that can enforce its rules.

| Domain | What can be promised | What can go wrong |
| --- | --- | --- |
| Retail and wholesale | Units by SKU, store and batch where needed | Last-unit races, pack conversion, held stock, substitution consent, expiry, returns |
| Hospitality | Room type and quantity for each local night of a stay | One unavailable night, late arrival, cancellation cutoff, no-show |
| Meals | Kitchen capacity by time window plus ingredients | Preparation already started, substitutions, delivery delay |
| Services and transport | Qualified person, equipment or vehicle over a time range | Conflicting assignments, travel buffers, reassignment, partial service |
| Procurement and finance | Approved quantities, terms and amounts in integer minor units | Changed quotes, short delivery, disputed invoice, duplicate credit |

[Capacity commands](../supabase/migrations/0024_capacity.sql) publish non-overlapping windows per organization and resource name. Stays can reserve up to 31 adjoining windows atomically. Meals, appointments and transport use one window. Providers define a resource and enter the price per unit and the cancellation deadline in IST. The server enforces total price in paise, limits each buyer to five active holds, expires a hold at five minutes or start time, and checks version and capacity inside the transaction. The manager can close an empty window, cancel, mark completion after the end or record a no-show after the start. A buyer can release a hold or cancel a confirmed booking before cutoff. Distinct resource names represent distinct pools. Route planning, ingredient deduction, room assignment, refunds and payment collection require domain-specific integrations.

**Worked case.** A buyer requests 30 notebooks. The shop has 18 available and requests 12 more. A quote for two packs of six at ₹30 per unit plus ₹50 delivery totals ₹410. At ₹30 per pack the total is ₹110. Ambiguous terms require a choice before approval. A purchase order adds no sellable stock. Receiving ten units adds ten once and opens a two-unit discrepancy worth ₹60 at the per-unit rate, with freight accounted separately. With no competing reservations the shop has 28. Offer a later date or ask consent for a partial pickup. Record a replacement or a credit once. Recheck availability before promising 30. A customer cancellation releases only that customer's hold. It cannot silently cancel the shop's supplier commitment.

## 10D · Write contracts and recovery

1. Validate the command, resolve the actor and acting workspace server-side, then check capability and any plan limits. Use a stable operation key per booking intent and actor. Bind it to the exact command body and recheck the manager scope on replay. Reject reuse with a different payload.
2. In one short transaction, lock affected rows in stable order or use conditional updates. Recheck price, expiry, capacity and expected version. Record inventory or financial movements, the new state, the command result and a durable event together.
3. Return the committed ID and version. A retry after a lost response recovers the original result. A stale edit returns a conflict and the desk reloads the authorized state. A timeout keeps the action pending until reconciled. The desk stores the pending command in session storage under its actor and scope. Check request resubmits the same key. Closing the tab can lose that key. Check the board before starting a new intent.
4. Deliver notifications and external jobs after commit. Use a leased Postgres outbox, idempotent consumers, bounded retries with jitter and an operator queue for unresolved failures. Reconcile uncertain payments or provider charges before retrying. Keep external calls outside database locks.

## 10E · Discovery, caching and API cost

- Start with indexed, localized search scoped by market and category. Return a deterministic cursor and a small result page. Retrieve details on demand. Measure rows examined, bytes, API calls and latency as the catalogue grows.
- PostgreSQL materializes English, Hindi, Marathi and alias search terms only for published public goods. A trigger replaces or removes the label within the same transaction as the change. A trigram index and stable sort key support discovery. Explore shows 24 products at a time with up to ten active offers per SKU and optional locality filtering. Directory results are capped at 200 shops and 200 services. Separate cursor support for those directories and migration of the older full basket reads remain future work.
- Next.js handles versioned assets. Private reads bypass shared caches. Public taxonomy can move to an edge cache if traffic warrants revisioned invalidation.
- Treat displayed prices and availability as hints. Recheck at reservation and confirmation. Realtime messages carry a resource ID and revision. Coalesce burst refreshes, refetch after reconnect and discard older versions. Add a shared cache only when measured repeated reads justify its cost and invalidation work.

## 10F · AI, free participation and paid operations

Sam retrieves up to 96 product candidates and 48 service candidates, combining a base vocabulary with term matches and any known product IDs. Quantity probes and offer selection run only for resolved goods. These are local candidates, separate from any provider payload. Ask for clarification when two interpretations change the outcome. Submit confirmed actions through the same commands as manual use. Keep manual workflows available when the provider is down or the budget is exhausted.

Keep simple personal and occasional shop use free. Measure cost per completed task by workspace before setting prices. Proposed paid features cover team automation, integrations and metered AI. Enforce quotas in shared storage, reserve before dispatch and reconcile actual usage. An instance-local rate limit alone cannot enforce a global budget. Preserve access to records, corrections and open disputes on downgrade. Public paid provider calls and billing remain disabled.

## 10G · Prove capacity

Proposed initial staging gates, subject to revision after measuring the baseline.

- Use isolated synthetic accounts and separately seeded live-schema fixtures. Measure cold and warm runs in the intended region with the normal authentication and row policies. Start at 10 concurrent sessions, ramp to 100 and hold for 15 minutes. Mix 60% discovery, 25% Activity, 10% state changes and 5% cancellations or retries. Record throughput and cost alongside latency.
- Target warm API p95 below 500 ms for reads and 1 second for writes, excluding provider jobs. Track p99, unexpected error rate (target below 1%), database pool wait, lock wait, query plans, payload size, oldest queued job and provider spend. Report expected business conflicts separately.
- Race 50 different attempts for the last unit or room, replay the winner after losing its response, expire a hold during confirmation, switch roles mid-request and interrupt a worker after dispatch. Require zero oversells, cross-workspace disclosures, duplicate effects or unreconciled movements. Verify recovery after the spike. Stop the release on any invariant failure.

## 10H · Operate and evolve

Track request ID, operation, duration, recovery status and redacted error category. Keep raw transcripts, documents and secrets out of logs. Give operators scoped views of stuck orders, missing receipts and exhausted quotas with audited retry and correction actions. Test backup restore, compare ledger totals, and rehearse rollback before rollout. Use backwards-compatible migrations and release by workspace cohort.

Rehearse with a hosted staging database and regional traffic before raising capacity targets. Split a service only when a measured bottleneck or failure domain needs independent operation. Document the trigger, owner, data contract and rollback before adding infrastructure.
