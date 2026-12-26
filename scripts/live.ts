// Ungoverned direct multi-stage CLI trial script is intentionally disabled (Phase 7 independent review).
// Live provider execution must flow through the authenticated Next.js routes backed by
// executeGovernedTrialCall, migration 0018 server-proof RPCs, and an explicit single-slot manifest.
throw new Error(
  'CLI_DISABLED: scripts/live.ts is disabled because direct multi-stage execution bypasses durable reservation governance. Use the authenticated governed app routes with an explicitly approved single-slot manifest.',
)
