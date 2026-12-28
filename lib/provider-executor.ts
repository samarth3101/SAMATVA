// Phase 7A — Single server-only executor for ALL outbound Sarvam HTTP traffic.
// Enforces:
//   1. Global kill switch (SAMATVA_DISABLE_SARVAM=1) beats every other flag or key.
//   2. Only Sarvam API and signed Voice Agent session endpoints; redirect: 'error'.
//   3. Zero hidden retries on governed trial calls; timeout marks outcome unknown and keeps reserve held.
//   4. Durable reservation commit BEFORE calling transport (no DB lock held across HTTP).
//   5. Redacted telemetry only — SHA-256 input digest, zero raw inputs/audio/transcripts/keys.
import crypto from 'node:crypto'
import { isSarvamDisabled } from './config.ts'
import {
  AGGREGATE_RESERVE_CAP_MICRO_INR,
  type TrialManifest,
  validateManifestForCall,
} from './provider-manifest.ts'
import type { ProviderResultLabel, ProviderStage } from './provider-usage.ts'

export type ProviderHttpRequest = {
  url: string
  method: 'GET' | 'POST'
  headers: Record<string, string>
  body?: FormData | string
  timeoutMs: number
}

export type ProviderTransport = (req: ProviderHttpRequest) => Promise<Response>

export class ProviderGateError extends Error {
  code: string
  status: number
  constructor(code: string, message: string, status = 403) {
    super(message)
    this.name = 'ProviderGateError'
    this.code = code
    this.status = status
  }
}

export function createThrowingTransport(reason = 'External provider network calls are disabled.'): ProviderTransport {
  return async () => {
    throw new ProviderGateError('NETWORK_DISABLED', reason, 503)
  }
}

export function sha256Hex(value: string | Uint8Array): string {
  return crypto.createHash('sha256').update(value).digest('hex')
}

function permittedEndpoint(req: ProviderHttpRequest) {
  return req.url.startsWith('https://api.sarvam.ai/') ||
    (req.method === 'GET' && /^https:\/\/apps\.sarvam\.ai\/api\/app-runtime\/orgs\/[a-zA-Z0-9_-]+\/workspaces\/[a-zA-Z0-9_-]+\/apps\/[a-zA-Z0-9_-]+\/url\?interaction_type=call$/.test(req.url))
}

export function defaultFetchTransport(): ProviderTransport {
  return async (req) => {
    if (isSarvamDisabled()) {
      throw new ProviderGateError('PROVIDER_DISABLED', 'Sarvam API calls are disabled in this runtime.', 503)
    }
    if (!permittedEndpoint(req)) {
      throw new ProviderGateError('INVALID_HOST', 'Blocked outbound request to disallowed host.', 400)
    }
    return fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      redirect: 'error',
      signal: AbortSignal.timeout(req.timeoutMs),
      cache: 'no-store',
    })
  }
}

/**
 * Low-level single-host HTTP gate used by lib/sarvam.ts and lib/document.ts.
 * Always checks SAMATVA_DISABLE_SARVAM=1 before any transport invocation.
 */
export async function executeSarvamHttp(
  req: ProviderHttpRequest,
  transport?: ProviderTransport,
): Promise<Response> {
  if (isSarvamDisabled()) {
    throw new ProviderGateError('PROVIDER_DISABLED', 'Sarvam API calls are disabled in this runtime.', 503)
  }
  if (!permittedEndpoint(req)) {
    throw new ProviderGateError('INVALID_HOST', 'Blocked outbound request to disallowed host.', 400)
  }
  const fn = transport ?? defaultFetchTransport()
  return fn(req)
}

export type ReservationStore = {
  reserve: (params: {
    trialId: string
    operationKey: string
    workspaceOrgId: string | null
    actingMode: string
    stage: ProviderStage
    model?: string
    inputDigest: string
    unitCount: number
    outputUnitCount: number
    draftId?: string | null
    draftRevision?: number | null
  }) => Promise<{
    reservationId: string
    reused: boolean
    dispatchPermitted: boolean
    status: string
    resultLabel: ProviderResultLabel
    safeResultJson: Record<string, unknown> | null
    reservedMicroInr: number
    estimatedMicroInr: number
  }>
  markDispatchStarted: (reservationId: string) => Promise<void>
  recordPoll?: (
    reservationId: string,
    kind: 'poll' | 'result_read',
    httpStatus?: number | null,
    durationMs?: number | null,
    errorCode?: string | null,
  ) => Promise<{ pollsUsed: number; resultReadsUsed: number }>
  finalize: (params: {
    reservationId: string
    status: 'succeeded' | 'failed' | 'unknown_outcome' | 'expired'
    resultLabel: ProviderResultLabel
    safeResultJson?: Record<string, unknown> | null
    httpStatus?: number | null
    durationMs?: number | null
    errorCode?: string | null
    reportedMicroInr?: number | null
  }) => Promise<void>
}

export type GovernedCallResult<T> = {
  ok: true
  resultLabel: 'live_result' | 'reused_result'
  reservationId: string
  data: T
  durationMs: number
  attemptsUsed: number
  reservedMicroInr: number
  estimatedMicroInr: number
  reconciliationState: 'pending'
} | {
  ok: false
  code: string
  message: string
  resultLabel: 'unavailable' | 'failed'
  reservationId: string | null
  attemptsUsed: number
  outcomeUnknown: boolean
}

/**
 * Governed trial execution path:
 * - Kill switch wins over manifest and key.
 * - Validates manifest binding, expiry, stage, model, input/output bounds & pricing.
 * - Commits durable reservation BEFORE calling transport (no DB lock during network).
 * - Never retries on error or timeout; marks timeout/network ambiguity as unknown_outcome
 *   and leaves reservation consumed.
 * - Fails closed if metering store is unavailable.
 */
export async function executeGovernedTrialCall<T>(params: {
  manifest: TrialManifest | null
  environment: 'local' | 'staging' | 'production'
  operatorActivated: boolean
  apiKey: string | null | undefined
  userId: string
  workspaceOrgId: string | null
  actingMode: string
  stage: ProviderStage
  model: string
  operationKey: string
  inputDigest: string
  inputUnits: number
  outputUnits?: number
  draftId?: string | null
  draftRevision?: number | null
  store: ReservationStore | null
  transport: ProviderTransport
  buildRequest: (apiKey: string) => ProviderHttpRequest
  parseSafeResult: (response: Response) => Promise<{ data: T; safeResultJson: Record<string, unknown>; reportedMicroInr?: number | null }>
  now?: Date
}): Promise<GovernedCallResult<T>> {
  if (isSarvamDisabled()) {
    return {
      ok: false,
      code: 'KILL_SWITCH_ACTIVE',
      message: 'Provider calls are disabled by server kill switch.',
      resultLabel: 'unavailable',
      reservationId: null,
      attemptsUsed: 0,
      outcomeUnknown: false,
    }
  }
  if (!params.operatorActivated) {
    return {
      ok: false,
      code: 'TRIAL_NOT_ACTIVATED',
      message: 'A key alone cannot activate calls; explicit operator activation is required.',
      resultLabel: 'unavailable',
      reservationId: null,
      attemptsUsed: 0,
      outcomeUnknown: false,
    }
  }
  if (!params.apiKey?.trim()) {
    return {
      ok: false,
      code: 'MISSING_CREDENTIAL',
      message: 'Provider credential is not configured.',
      resultLabel: 'unavailable',
      reservationId: null,
      attemptsUsed: 0,
      outcomeUnknown: false,
    }
  }
  if (!params.manifest) {
    return {
      ok: false,
      code: 'MISSING_MANIFEST',
      message: 'No active trial manifest found for this stage.',
      resultLabel: 'unavailable',
      reservationId: null,
      attemptsUsed: 0,
      outcomeUnknown: false,
    }
  }
  if (params.manifest.reserveMicroInr <= 0 || params.manifest.reserveMicroInr > AGGREGATE_RESERVE_CAP_MICRO_INR) {
    return {
      ok: false,
      code: 'INVALID_PRICE',
      message: 'Trial slot pricing is invalid.',
      resultLabel: 'unavailable',
      reservationId: null,
      attemptsUsed: 0,
      outcomeUnknown: false,
    }
  }
  const check = validateManifestForCall({
    manifest: params.manifest,
    environment: params.environment,
    userId: params.userId,
    workspaceOrgId: params.workspaceOrgId,
    actingMode: params.actingMode,
    stage: params.stage,
    model: params.model,
    inputUnits: params.inputUnits,
    outputUnits: params.outputUnits,
    now: params.now,
  })
  if (!check.ok) {
    return {
      ok: false,
      code: check.code,
      message: check.message,
      resultLabel: 'unavailable',
      reservationId: null,
      attemptsUsed: 0,
      outcomeUnknown: false,
    }
  }
  if (!params.store) {
    return {
      ok: false,
      code: 'METERING_UNAVAILABLE',
      message: 'Durable metering store unavailable; failing closed with zero outbound calls.',
      resultLabel: 'unavailable',
      reservationId: null,
      attemptsUsed: 0,
      outcomeUnknown: false,
    }
  }

  // Step 1: Reserve atomically (transaction commits BEFORE dispatch!)
  let resv
  try {
    resv = await params.store.reserve({
      trialId: params.manifest.trialId,
      operationKey: params.operationKey,
      workspaceOrgId: params.workspaceOrgId,
      actingMode: params.actingMode,
      stage: params.stage,
      model: params.model,
      inputDigest: params.inputDigest,
      unitCount: params.inputUnits,
      outputUnitCount: params.outputUnits ?? 0,
      draftId: params.draftId,
      draftRevision: params.draftRevision,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Reservation failed.'
    const code = /^([A-Z_]+):/.exec(msg)?.[1] ?? 'RESERVATION_DENIED'
    return {
      ok: false,
      code,
      message: msg,
      resultLabel: 'unavailable',
      reservationId: null,
      attemptsUsed: 0,
      outcomeUnknown: false,
    }
  }

  // Reused idempotent result or already-consumed/pending operation: NEVER dispatch again!
  if (resv.reused || !resv.dispatchPermitted) {
    if (resv.status === 'succeeded' && resv.safeResultJson) {
      return {
        ok: true,
        resultLabel: 'reused_result',
        reservationId: resv.reservationId,
        data: resv.safeResultJson as unknown as T,
        durationMs: 0,
        attemptsUsed: 0,
        reservedMicroInr: resv.reservedMicroInr,
        estimatedMicroInr: resv.estimatedMicroInr,
        reconciliationState: 'pending',
      }
    }
    return {
      ok: false,
      code: resv.status === 'unknown_outcome' ? 'OUTCOME_UNKNOWN' : 'ALREADY_RESERVED',
      message:
        resv.status === 'unknown_outcome'
          ? 'Previous dispatch outcome is unknown; reserve remains held. Do not retry automatically.'
          : 'This operation is already in progress or resolved.',
      resultLabel: 'unavailable',
      reservationId: resv.reservationId,
      attemptsUsed: 0,
      outcomeUnknown: resv.status === 'unknown_outcome',
    }
  }

  // Step 2: Recheck immediately before dispatch and mark dispatched
  try {
    await params.store.markDispatchStarted(resv.reservationId)
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Could not transition reservation before dispatch.'
    return {
      ok: false,
      code: 'DISPATCH_ABORTED',
      message: msg,
      resultLabel: 'unavailable',
      reservationId: resv.reservationId,
      attemptsUsed: 0,
      outcomeUnknown: false,
    }
  }

  // Step 3: Execute exactly ONE transport request (no retry, no redirect, no DB lock held)
  const started = Date.now()
  try {
    const httpReq = params.buildRequest(params.apiKey.trim())
    const response = await executeSarvamHttp(httpReq, params.transport)
    const durationMs = Math.max(0, Date.now() - started)

    if (!response.ok) {
      await params.store.finalize({
        reservationId: resv.reservationId,
        status: 'failed',
        resultLabel: 'failed',
        httpStatus: response.status,
        durationMs,
        errorCode: `HTTP_${response.status}`,
      })
      return {
        ok: false,
        code: `HTTP_${response.status}`,
        message: `Provider returned HTTP ${response.status}. No automatic retry performed.`,
        resultLabel: 'failed',
        reservationId: resv.reservationId,
        attemptsUsed: 1,
        outcomeUnknown: false,
      }
    }

    const parsed = await params.parseSafeResult(response)
    await params.store.finalize({
      reservationId: resv.reservationId,
      status: 'succeeded',
      resultLabel: 'live_result',
      safeResultJson: parsed.safeResultJson,
      httpStatus: response.status,
      durationMs,
      reportedMicroInr: parsed.reportedMicroInr ?? null,
    })

    return {
      ok: true,
      resultLabel: 'live_result',
      reservationId: resv.reservationId,
      data: parsed.data,
      durationMs,
      attemptsUsed: 1,
      reservedMicroInr: resv.reservedMicroInr,
      estimatedMicroInr: resv.estimatedMicroInr,
      reconciliationState: 'pending',
    }
  } catch (e) {
    const durationMs = Math.max(0, Date.now() - started)
    const code = e instanceof ProviderGateError ? e.code : 'TIMEOUT_OR_NETWORK'
    // Ambiguous network/timeout error AFTER dispatch_started -> keep reserve consumed!
    await params.store.finalize({
      reservationId: resv.reservationId,
      status: 'unknown_outcome',
      resultLabel: 'failed',
      durationMs,
      errorCode: code,
    }).catch(() => {})
    return {
      ok: false,
      code,
      message: 'Dispatch outcome is unknown after timeout or transport failure. Reserve stays held; do not resubmit.',
      resultLabel: 'failed',
      reservationId: resv.reservationId,
      attemptsUsed: 1,
      outcomeUnknown: true,
    }
  }
}
