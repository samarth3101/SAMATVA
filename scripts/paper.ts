// Ungoverned direct multi-page document CLI script is intentionally disabled (Phase 7 independent review).
// Live provider execution must flow through /api/merchant/documents/extract backed by
// executeGovernedTrialCall, private.provider_doc_jobs, and an explicit single-slot manifest.
throw new Error(
  'CLI_DISABLED: scripts/paper.ts is disabled because direct multi-page execution bypasses durable job and reservation governance. Use the authenticated governed /api/merchant/documents/extract route.',
)
