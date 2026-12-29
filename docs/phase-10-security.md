# Phase 10.1 evaluator security review

This release serves a public evaluator sandbox with simulated providers. Keep paid calls disabled. Before enabling real transactions or paid features, review grants and data retention again and add abuse controls appropriate to public signup.

## Access boundaries

- Evaluator sessions have authenticated JWTs. They can use the catalogue, basket, personal preferences and their own request drafts. Migrations 0029 and 0030 restrict workspace access and supplier storage. The API and database both reject commercial guest orders and service or availability enquiries. Membership checks also apply to writes from privileged functions.
- The ledger mutation guard uses a fixed search path. Internal trigger, helper and operator functions no longer have unnecessary client execution grants. Realtime checks the topic and the caller's scope.
- The browser imports the Sarvam browser SDK. The optional Node audio dependency has an [unpatched advisory](https://github.com/advisories/GHSA-w5fc-gj3h-26rx). The npm override maps it to a local module that refuses native playback. After SDK changes, run `npm ci`, `npm ls speaker`, `npm audit` and the browser tests. Remove the override once upstream no longer depends on the affected package or supplies a verified fix.

## Remaining advisor warnings

Staging at migration 0030 had 70 authenticated security-definer function warnings. These entry points require independent permission checks because their owners can bypass row policies. Keep client grants limited to intended RPCs. The anonymous workspace brief RPC requires a valid, unexpired, revocable sharing token. Review all new functions and never log sharing tokens.

The 44 anonymous-sign-in warnings reflect policies on the authenticated role, which includes guests. Retain cross-user isolation checks and recheck both restrictive policies and privileged writes after changes. Supabase leaked-password protection is unavailable on this project's Free plan. Reassess it before accepting real customers.

## Verification and recovery

Run `npm run test:acceptance` against the disposable stack. The SQL checks include guest restrictions, booking permissions and private ledger integrity. Run `node scripts/verify-evaluator.mjs <url>` only on a designated evaluator deployment. It creates three guest accounts, sample drafts, checkout records and cancelled sample subscriptions. See the [engineering audit](evaluator-engineering-audit.md) for details.

Keep role, schema, managed schema, migration history and data dumps outside source control. Back up Storage file contents separately. Check file integrity, restore into an isolated database, compare table counts and rehearse pending migrations. Keep the last working deployment available. See [operations](phase-10-operations.md) for worker, monitoring and rollback steps.
