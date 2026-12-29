# SAMATVA World · Phase 9

World lets someone see why a retailer cannot promise stock before counting a delivery. A parent, a retailer, a supplier and the people who perform related services can all be customers in a different transaction. Design future work around a real task each participant can finish and measure.

Run `npm run world:lab` to build the internal [engineering console](http://127.0.0.1:3547/world). Use only synthetic data. Keep this server on a trusted workstation and stop it with Ctrl+C. Never count participants, transactions or simulated outcomes in adoption, sales, conversion or AI quality metrics.

[Ask Sam in World](phase-11-12-world.md) adds an optional catalogue lookup and a separate tab-local purchase flow. The original scripted tour remains available without that API.

## A two-minute tour

1. Start **School reopening**. As Meera, request 30 notebooks. The shop has 18. Source 12 at ₹30 each and approve the purchase. Check that approval has not increased stock.
2. Select **Receive 10**. Switch to Kiran Stationery and check 28 on hand and a ₹60 claim. Meera's perspective omits procurement actions and wholesale amounts. Return to the supplier, send replacements and count them once.
3. Offer 30 at ₹45 each. Accept as Meera, reserve as Kiran and complete pickup. Before pickup, on hand is 30 and available is zero. After pickup both are zero. Restart to try a declined offer or complete delivery.
4. In **Directory**, search for Kiran Stationery, follow its supplier and staff links, inspect earlier trades and compare listings. Try the hotel linen run, an uncertain rate or a cancelled pickup.
5. Jump to 09:00 in **Market day**. Search **Catalogue** for vahi or वही. Kiran has six units of its first listing. At 10:00 its replenishment arrives. Rewind the day to restore the opening count.
6. Open **Plans** for the proposed product tiers. Reset clears the simulation in this tab only.

## What ships

| Phase | Dataset and behaviour |
| --- | --- |
| 9A · Participants | 1,000 fictional people, 460 organisations, 766 team assignments. A personal shopper can also own or work at a business. |
| 9B · Geography | 35 Pune-region market settings with illustrative operating rules. Each actor has one primary setting. |
| 9C · Profiles | 150 retailers across 50 specialisms, 40 stays, 75 food businesses, 60 suppliers, 80 service providers, 35 institutions and 20 operational partners. |
| 9D · Catalogue | 500 base goods across six fictional labels yield 3,000 branded products and 10,000 pack or condition variants. 500 service and hospitality listings use enquiries. Search includes selected Hindi, Marathi and Roman aliases. |
| 9E · Network | 5,000 directed buyer-provider relationships. A relationship illustrates a possible source. It grants no access rights. |
| 9F · Trade | 30,000 merchant offers with integer paise, opening balances and 25,000 synthetic prior trades over 90 days. History is illustrative and independent of opening balances. |
| 9G · Simulation | 16 core cases, 28 further replenishments, 14 pickups, 14 stays, 14 group meals and 14 service estimates. The separate market clock plays 16 stock movements across a Wednesday. |
| 9H · Experience | Role perspectives, activity summaries, directory, catalogue, replay, restart, tab reset and plans. All available without guest signup. |

The 100 cases are parameterised exercises using shared rules. They do not represent 100 distinct production workflows. Room and service outcomes are enquiries, never real bookings. Tests walk every branch. Each case has its own starting point so users can compare choices. Only Market day changes the shared catalogue view. Restart affects one case, rewind affects the day and reset clears both. Tab reload restores valid progress. A duplicate browser tab may inherit an initial snapshot. Subsequent changes are independent. Corrupt or incompatible saves are discarded. If storage is blocked, use in-memory progress.

## Keep the cost of a demo predictable

- The customer build leaves the two _world folders outside its route tree. A temporary loopback build mounts just the engineering page and catalogue endpoint. It receives no Supabase settings or AI credentials. Local access assumes a trusted computer.
- The versioned seed and generators in [lib/world](../lib/world) are the source for the client and offline export. Keep the retail templates and product ranges in matching order. Do not edit the generated database. Bump the world version before changing IDs, choice order, or incompatible simulation paths. A stored session consists of case numbers, choice indices, and clock position. Recompute balances from events instead of copying mutable data.
- The UI only renders a page of results. Offers are derived by index. Recent trade lookups initialise a local index on demand. No server writes per page view or per participant. Catalogue search still scans the local variant set. Benchmark on lower-end phones before increasing the snapshot substantially.
- Financial values are illustrative. People, prices, roles and trade relationships are inspectable by the developer running the simulation. Role-specific presentation teaches what a participant should see. Real permissions stay in Supabase Auth and PostgreSQL policies. Never feed production records or personal data into the generator.

## Product commitments and paid use

Keep basic personal use and low-volume business participation free. Do not put ordinary requests, human review, receipts, corrections, or access to one's own records behind an upgrade. The proposed paid Business tier is for ongoing team and multi-site operations, automation and optional AI capacity. This is a display proposal. There are no quotas, prices, payment requests, entitlements, new access restrictions or automatic upgrades.

Before enabling billing, measure cost per completed task and active workspace, including storage, support and provider usage. Define entitlements per workspace rather than charging someone for being a customer and employee. Enforce future limits on the server with a transaction-safe usage ledger, retry protection, spending controls, visible remaining allowances and manual fallback. Get explicit agreement on prices and paid actions. Keep the existing public AI budget closed.

## Reproduce and inspect

With Node 26 and installed dependencies run these commands from the repo.

~~~sh
env -u SARVAM_API_KEY SAMATVA_DISABLE_SARVAM=1 npm test
npm run typecheck
npm run security:scan
npm run world:export -- /tmp/samatva-pune-v1.sqlite
# Builds a separate temporary engineering app on 127.0.0.1:3548
npm run test:world
# Or run the isolated production build, DB upgrade, restore, World and legacy suites
env -u SARVAM_API_KEY SAMATVA_DISABLE_SARVAM=1 node scripts/run-phase7-acceptance.mjs
~~~

Use a new export path each time. The Node SQLite exporter refuses existing files, uses one transaction, checks foreign keys and integrity, and creates indexes for common queries. The offline copy is for inspection and repeatable experiments. The app does not need a SQLite runtime or a Supabase migration for World.

~~~sql
SELECT seller, area, opening, paise FROM catalogue
 WHERE name = 'A5 ruled notebook' AND brand = 'Sahyadri' AND units = 1 ORDER BY paise;
SELECT a.name, r.need FROM relationship r JOIN actor a ON a.id = r.provider WHERE r.buyer = 'R01';
SELECT m.role, a.name FROM membership m JOIN actor a ON m.person = a.id WHERE m.organisation = 'R01';
SELECT relative_day, description, quantity, paise FROM trade WHERE seller = 'R01'
 ORDER BY relative_day DESC, minute DESC LIMIT 10;
~~~

## Phase 10 handoff

Keep one application and an indexed Postgres deployment until measurements justify separate services. Reuse the existing organisation, membership, catalogue, offer, inventory and claim boundaries. Introduce branch and market participation, schedule or lot constraints and permission-scoped retrieval through small changes with migration and rollback tests. Keep generated IDs separate from production identifiers. Store real commercial data only behind server authorisation, tenant scoping and audit checks. Measure query latency and error rates at pilot traffic before adding caches or vector search. Benchmark low-cost exact and alias matching first.

A future Sam integration should receive only a bounded set of permitted search results with stable IDs and precise units. Recheck permissions, stock, price and confirmation on every commercial write. Do not expose the unrestricted planning database to the assistant. Real bookings, payments, subscriptions, geographic coverage, partner validation and physical-device field tests remain separate release decisions.
