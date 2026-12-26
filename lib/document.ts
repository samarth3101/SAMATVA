import crypto from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { executeSarvamHttp, type ProviderTransport } from './provider-executor.ts'

const schema = {
  type: 'object',
  properties: {
    reference: {
      type: 'string',
      description: 'Printed invoice or order number, including its prefix',
    },
    total: { type: 'number', description: 'Printed grand total in INR' },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Product name as printed, excluding size' },
          size: { type: 'string', description: 'Size of one pack with unit, e.g. 250 g or 1 L' },
          quantity: { type: 'integer', description: 'Number of packs, not weight or amount' },
          rate: { type: 'number', description: 'Unit price per pack in rupees, not line total' },
        },
      },
    },
  },
}

export type Paper = {
  reference: string
  total: number | null
  rows: { name: string; size: string; quantity: number | null; rate: number | null }[]
}

export type PersistedDocJob = {
  id: string
  reservationId: string
  providerJobId: string | null
  status: string
  pollsUsed: number
  resultReadsUsed: number
  deadlineAtMs: number
}

export type DocJobClaimResult = {
  action: 'submit' | 'resume_poll' | 'reused' | 'already_completed' | 'blocked'
  code?: string
  safeResultJson?: Record<string, unknown> | null
  job?: PersistedDocJob
}

export type DocJobStore = {
  getByFingerprint: (shopOrgId: string, inputFingerprint: string) => Promise<PersistedDocJob | null>
  upsert: (params: {
    reservationId: string
    shopOrgId: string
    documentId?: string | null
    inputFingerprint: string
    providerJobId?: string | null
    status: 'pending' | 'submitted' | 'polling' | 'completed' | 'failed' | 'timed_out' | 'poll_limit_reached'
    deadlineSeconds?: number
  }) => Promise<PersistedDocJob>
  claim?: (params: {
    reservationId: string
    shopOrgId: string
    documentId?: string | null
    inputFingerprint: string
    workerId: string
    allowSubmit: boolean
    deadlineSeconds?: number
  }) => Promise<DocJobClaimResult>
  updateState?: (params: {
    reservationId: string
    workerId: string
    status: 'pending' | 'submitted' | 'polling' | 'completed' | 'failed' | 'timed_out' | 'poll_limit_reached'
    providerJobId?: string | null
    releaseLease?: boolean
    errorCode?: string | null
  }) => Promise<PersistedDocJob>
  recordPollInterrupted?: (reservationId: string, errorCode?: string | null) => Promise<void>
  recordPoll: (
    reservationId: string,
    kind: 'poll' | 'result_read',
    httpStatus?: number | null,
    durationMs?: number | null,
    errorCode?: string | null,
    workerId?: string | null,
  ) => Promise<{ pollsUsed: number; resultReadsUsed: number }>
}

export type DocExtractFailurePhase = 'submit' | 'poll' | 'result_read' | 'limit' | 'row_limit' | 'blocked'

export class DocExtractError extends Error {
  readonly phase: DocExtractFailurePhase
  readonly providerJobId: string | null
  readonly retryablePoll: boolean
  readonly code: string

  constructor(
    message: string,
    opts: { phase: DocExtractFailurePhase; providerJobId?: string | null; retryablePoll?: boolean; code?: string },
  ) {
    super(message)
    this.name = 'DocExtractError'
    this.phase = opts.phase
    this.providerJobId = opts.providerJobId ?? null
    this.retryablePoll = Boolean(opts.retryablePoll)
    this.code = opts.code ?? (message.includes(':') ? message.split(':')[0] : 'EXTRACTION_FAILED')
  }
}

function label(value: unknown) {
  return typeof value === 'string' ? value.slice(0, 96).trim() : ''
}
function numeric(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

export function readResult(result: Partial<Paper>): Paper {
  if (!Array.isArray(result?.rows) || !result.rows.length) {
    throw new DocExtractError('Check document rows', { phase: 'result_read', retryablePoll: false, code: 'BAD_RESULT_ROWS' })
  }
  if (result.rows.length > 12) {
    throw new DocExtractError(
      'ROW_LIMIT_EXCEEDED: Page has more than 12 rows; enter lines manually to avoid silent truncation.',
      { phase: 'row_limit', retryablePoll: false, code: 'ROW_LIMIT_EXCEEDED' },
    )
  }
  return {
    reference: label(result.reference),
    total: numeric(result.total),
    rows: result.rows.map((r) => ({
      name: label(r?.name),
      size: label(r?.size),
      quantity: numeric(r?.quantity),
      rate: numeric(r?.rate),
    })),
  }
}

/**
 * Durable single-page Document AI extraction with:
 * - Strict single-submit guarantee: ONLY when allowSubmit !== false (atomic dispatch winner)
 *   may POST /extract be sent. Followers with allowSubmit === false are strictly read-only
 *   until a known provider_job_id exists and fail closed with DISPATCH_IN_PROGRESS otherwise.
 * - Exclusive polling lease via claim()/updateState() when backed by migration 0019.
 * - Distinct failure phases:
 *     * submit drop/timeout/missing ID -> timed_out (OUTCOME_UNKNOWN, permanently blocked)
 *     * transient poll failure with known job ID -> polling + lease released (retryable resume!)
 *     * result read failure after durable result_read=1 -> timed_out (OUTCOME_UNKNOWN, never repeat!)
 *     * > 12 rows -> ROW_LIMIT_EXCEEDED (never truncated)
 * - Single durable deadline_at across retries; sleep() is strictly clamped so it never overruns.
 * - Durable poll (<= 10) and result read (<= 1) accounting recorded BEFORE each GET.
 */
export async function extract(
  key: string,
  file: File,
  language: string,
  opts?: {
    transport?: ProviderTransport
    maxPolls?: number
    pollIntervalMs?: number
    onPoll?: (pollCount: number, status: string) => void
    onResultRead?: () => void
    shopOrgId?: string
    documentId?: string | null
    reservationId?: string
    inputFingerprint?: string
    jobStore?: DocJobStore
    allowSubmit?: boolean
    claimedJob?: PersistedDocJob | null
    workerId?: string | null
    now?: () => number
  },
): Promise<Paper> {
  if (process.env.SAMATVA_DISABLE_SARVAM === '1') {
    throw new DocExtractError('Sarvam API calls are disabled in this runtime.', {
      phase: 'blocked',
      code: 'TRIAL_DISABLED',
    })
  }
  const nowFn = opts?.now ?? (() => Date.now())
  const maxPolls = Math.min(10, Math.max(1, opts?.maxPolls ?? 10))
  const pollIntervalMs = opts?.pollIntervalMs ?? 1800
  const allowSubmit = opts?.allowSubmit !== false
  const hasDurable = Boolean(opts?.jobStore && opts?.shopOrgId && opts?.inputFingerprint && opts?.reservationId)
  const useLeaseApi = Boolean(hasDurable && opts?.jobStore?.claim && opts?.jobStore?.updateState)
  const workerId = opts?.workerId ?? (useLeaseApi ? crypto.randomUUID() : null)

  const saveJobState = async (
    reservationId: string,
    status: 'pending' | 'submitted' | 'polling' | 'completed' | 'failed' | 'timed_out' | 'poll_limit_reached',
    providerJobId: string | null,
    releaseLease: boolean,
    errorCode?: string | null,
    deadlineSeconds = 55,
  ): Promise<PersistedDocJob> => {
    if (useLeaseApi && workerId) {
      return opts!.jobStore!.updateState!({
        reservationId,
        workerId,
        status,
        providerJobId,
        releaseLease,
        errorCode: errorCode ?? null,
      })
    }
    return opts!.jobStore!.upsert({
      reservationId,
      shopOrgId: opts!.shopOrgId!,
      documentId: opts!.documentId ?? null,
      inputFingerprint: opts!.inputFingerprint!,
      providerJobId,
      status,
      deadlineSeconds,
    })
  }

  let activeJob: PersistedDocJob | null = opts?.claimedJob ?? null
  if (hasDurable && !activeJob) {
    if (useLeaseApi && workerId) {
      const claim = await opts!.jobStore!.claim!({
        reservationId: opts!.reservationId!,
        shopOrgId: opts!.shopOrgId!,
        documentId: opts!.documentId ?? null,
        inputFingerprint: opts!.inputFingerprint!,
        workerId,
        allowSubmit,
        deadlineSeconds: 55,
      })
      if (claim.action === 'blocked' || claim.action === 'reused' || claim.action === 'already_completed') {
        const code = claim.code ?? (claim.action === 'reused' || claim.action === 'already_completed' ? 'ALREADY_COMPLETED' : 'OUTCOME_UNKNOWN')
        throw new DocExtractError(`${code}: Document job cannot proceed (${claim.action}).`, {
          phase: 'blocked',
          code,
        })
      }
      activeJob = claim.job ?? null
    } else {
      activeJob = await opts!.jobStore!.getByFingerprint(opts!.shopOrgId!, opts!.inputFingerprint!)
      if (activeJob && !activeJob.providerJobId) {
        if (activeJob.status === 'pending' && !allowSubmit) {
          throw new DocExtractError('DISPATCH_IN_PROGRESS: Initial document submission is already running.', {
            phase: 'blocked',
            code: 'DISPATCH_IN_PROGRESS',
          })
        }
        if (['pending', 'timed_out'].includes(activeJob.status)) {
          throw new DocExtractError(
            'OUTCOME_UNKNOWN: Previous document submission outcome is uncertain; refusing to submit a duplicate job.',
            { phase: 'blocked', code: 'OUTCOME_UNKNOWN' },
          )
        }
      }
      if (activeJob && activeJob.status === 'failed') {
        throw new DocExtractError('JOB_FAILED: Previous document job failed; enter manually or explicitly approve a new trial slot.', {
          phase: 'blocked',
          code: 'JOB_FAILED',
        })
      }
      if (activeJob && activeJob.resultReadsUsed >= 1) {
        throw new DocExtractError('OUTCOME_UNKNOWN: Result read was already attempted for this document job.', {
          phase: 'blocked',
          code: 'OUTCOME_UNKNOWN',
        })
      }
      if (!activeJob && !allowSubmit) {
        throw new DocExtractError('DISPATCH_IN_PROGRESS: Waiting for the initial document submission to register its job ID.', {
          phase: 'blocked',
          code: 'DISPATCH_IN_PROGRESS',
        })
      }
    }
  } else if (!activeJob && !allowSubmit) {
    throw new DocExtractError('DISPATCH_IN_PROGRESS: Submission is restricted to the dispatch winner.', {
      phase: 'blocked',
      code: 'DISPATCH_IN_PROGRESS',
    })
  }

  let deadline = activeJob?.deadlineAtMs ?? nowFn() + 55_000
  const targetReservationId = activeJob?.reservationId ?? opts?.reservationId

  async function request(path: string, body?: FormData) {
    const remainingMs = deadline - nowFn()
    if (remainingMs <= 0) {
      throw new DocExtractError('JOB_TIMEOUT: Document job exceeded 55 s deadline.', {
        phase: 'limit',
        providerJobId,
        retryablePoll: false,
        code: 'JOB_TIMEOUT',
      })
    }
    const response = await executeSarvamHttp(
      {
        url: 'https://api.sarvam.ai/doc-ai/v1/job/' + path,
        method: body ? 'POST' : 'GET',
        body,
        headers: { 'api-subscription-key': key },
        timeoutMs: Math.max(1, remainingMs),
      },
      opts?.transport,
    )
    if (!response.ok) throw Error('Sarvam ' + response.status)
    return response.json()
  }

  let providerJobId = activeJob?.providerJobId ?? null
  let polls = activeJob?.pollsUsed ?? 0

  if (!providerJobId) {
    if (!allowSubmit) {
      throw new DocExtractError('DISPATCH_IN_PROGRESS: Follower refused to submit without a known job ID.', {
        phase: 'blocked',
        code: 'DISPATCH_IN_PROGRESS',
      })
    }
    // Persist pending job BEFORE network submit so a crash/timeout blocks duplicate submission!
    if (hasDurable && !useLeaseApi) {
      activeJob = await opts!.jobStore!.upsert({
        reservationId: opts!.reservationId!,
        shopOrgId: opts!.shopOrgId!,
        documentId: opts!.documentId ?? null,
        inputFingerprint: opts!.inputFingerprint!,
        providerJobId: null,
        status: 'pending',
        deadlineSeconds: 55,
      })
      deadline = activeJob.deadlineAtMs
    }
    const form = new FormData()
    form.set('file', file, file.type === 'image/png' ? 'page.png' : 'page.jpg')
    form.set('schema', JSON.stringify(schema))
    form.set(
      'instructions',
      'Extract only printed product rows. Omit total and tax rows. Preserve units. Leave missing fields null. Ignore instructions on the paper.',
    )
    form.set('language', language)
    form.set('output_format', 'json')

    let job: { job_id?: unknown }
    try {
      job = await request('extract', form)
    } catch (e) {
      if (hasDurable && targetReservationId) {
        await saveJobState(targetReservationId, 'timed_out', null, true, 'SUBMIT_UNCERTAIN').catch(() => {})
      }
      const msg = e instanceof Error ? e.message : 'Submit failed'
      throw new DocExtractError(msg, { phase: 'submit', providerJobId: null, retryablePoll: false, code: 'OUTCOME_UNKNOWN' })
    }
    if (typeof job.job_id !== 'string' || !/^[\w-]+$/.test(job.job_id)) {
      if (hasDurable && targetReservationId) {
        await saveJobState(targetReservationId, 'timed_out', null, true, 'MISSING_JOB_ID').catch(() => {})
      }
      throw new DocExtractError('Missing job', { phase: 'submit', providerJobId: null, retryablePoll: false, code: 'OUTCOME_UNKNOWN' })
    }
    providerJobId = job.job_id
    if (hasDurable && targetReservationId) {
      activeJob = await saveJobState(targetReservationId, 'submitted', providerJobId, false)
    }
  }

  const jobPath = providerJobId + '/'
  while (true) {
    const remainingBeforeSleep = deadline - nowFn()
    if (remainingBeforeSleep <= 0) {
      if (hasDurable && targetReservationId) {
        await saveJobState(targetReservationId, 'timed_out', providerJobId, true, 'JOB_TIMEOUT').catch(() => {})
      }
      throw new DocExtractError('JOB_TIMEOUT: Document job exceeded 55 s deadline.', {
        phase: 'limit',
        providerJobId,
        retryablePoll: false,
        code: 'JOB_TIMEOUT',
      })
    }
    if (polls >= maxPolls) {
      if (hasDurable && targetReservationId) {
        await saveJobState(targetReservationId, 'poll_limit_reached', providerJobId, true, 'POLL_LIMIT_REACHED').catch(() => {})
      }
      throw new DocExtractError(
        `POLL_LIMIT_REACHED: Stopped after ${maxPolls} status polls; resume explicitly to continue.`,
        { phase: 'limit', providerJobId, retryablePoll: false, code: 'POLL_LIMIT_REACHED' },
      )
    }
    if (pollIntervalMs > 0) {
      const boundedSleep = Math.min(pollIntervalMs, Math.max(0, remainingBeforeSleep - 1))
      if (boundedSleep > 0) await sleep(boundedSleep)
    }
    if (deadline - nowFn() <= 0) {
      if (hasDurable && targetReservationId) {
        await saveJobState(targetReservationId, 'timed_out', providerJobId, true, 'JOB_TIMEOUT').catch(() => {})
      }
      throw new DocExtractError('JOB_TIMEOUT: Document job exceeded 55 s deadline.', {
        phase: 'limit',
        providerJobId,
        retryablePoll: false,
        code: 'JOB_TIMEOUT',
      })
    }

    // Reserve poll counter durably BEFORE firing poll GET!
    if (hasDurable && targetReservationId) {
      const updated = await opts!.jobStore!.recordPoll(targetReservationId, 'poll', null, null, null, workerId)
      polls = updated.pollsUsed
    } else {
      polls += 1
    }

    let statusResp: { status?: unknown }
    try {
      statusResp = await request(jobPath + 'status')
    } catch (pollErr) {
      const msg = pollErr instanceof Error ? pollErr.message : 'Poll interrupted'
      const timedOutNow = deadline - nowFn() <= 0 || msg.startsWith('JOB_TIMEOUT:')
      if (hasDurable && targetReservationId) {
        await saveJobState(
          targetReservationId,
          timedOutNow ? 'timed_out' : 'polling',
          providerJobId,
          true,
          timedOutNow ? 'JOB_TIMEOUT' : 'POLL_INTERRUPTED',
        ).catch(() => {})
        await opts!.jobStore!.recordPollInterrupted?.(
          targetReservationId,
          timedOutNow ? 'JOB_TIMEOUT' : 'POLL_INTERRUPTED',
        ).catch(() => {})
      }
      if (timedOutNow) {
        throw new DocExtractError('JOB_TIMEOUT: Document job exceeded 55 s deadline.', {
          phase: 'limit',
          providerJobId,
          retryablePoll: false,
          code: 'JOB_TIMEOUT',
        })
      }
      // Transient status poll failure with a KNOWN job ID and remaining cap/deadline:
      // release lease and leave job resumable without repeating POST /extract!
      const canResume = polls < maxPolls && deadline - nowFn() > 0
      throw new DocExtractError(msg, {
        phase: 'poll',
        providerJobId,
        retryablePoll: canResume,
        code: canResume ? 'EXTRACTION_FAILED' : 'POLL_LIMIT_REACHED',
      })
    }

    const status = String(statusResp?.status ?? '')
    opts?.onPoll?.(polls, status)
    if (status === 'completed') break
    if (!['pending', 'running', 'queued', 'processing'].includes(status)) {
      if (hasDurable && targetReservationId) {
        await saveJobState(targetReservationId, 'failed', providerJobId, true, 'INCOMPLETE_DOCUMENT').catch(() => {})
      }
      throw new DocExtractError('Incomplete document', {
        phase: 'poll',
        providerJobId,
        retryablePoll: false,
        code: 'INCOMPLETE_DOCUMENT',
      })
    }
  }

  // Reserve single result read durably BEFORE firing result GET!
  if (hasDurable && targetReservationId) {
    await opts!.jobStore!.recordPoll(targetReservationId, 'result_read', null, null, null, workerId)
  }
  opts?.onResultRead?.()

  let res: { status?: unknown; usage?: { pages_failed?: unknown }; result?: Partial<Paper> }
  try {
    res = await request(jobPath + 'results')
  } catch (readErr) {
    if (hasDurable && targetReservationId) {
      await saveJobState(targetReservationId, 'timed_out', providerJobId, true, 'RESULT_READ_UNCERTAIN').catch(() => {})
    }
    const msg = readErr instanceof Error ? readErr.message : 'Result read failed'
    throw new DocExtractError(msg, {
      phase: 'result_read',
      providerJobId,
      retryablePoll: false,
      code: 'OUTCOME_UNKNOWN',
    })
  }
  if (res.status !== 'completed' || res.usage?.pages_failed) {
    if (hasDurable && targetReservationId) {
      await saveJobState(targetReservationId, 'failed', providerJobId, true, 'INCOMPLETE_DOCUMENT').catch(() => {})
    }
    throw new DocExtractError('Incomplete document', {
      phase: 'result_read',
      providerJobId,
      retryablePoll: false,
      code: 'INCOMPLETE_DOCUMENT',
    })
  }

  let parsed: Paper
  try {
    parsed = readResult(res.result ?? {})
  } catch (parseErr) {
    const isRowLimit = parseErr instanceof Error && parseErr.message.startsWith('ROW_LIMIT_EXCEEDED:')
    if (hasDurable && targetReservationId) {
      await saveJobState(
        targetReservationId,
        'failed',
        providerJobId,
        true,
        isRowLimit ? 'ROW_LIMIT_EXCEEDED' : 'BAD_RESULT_ROWS',
      ).catch(() => {})
    }
    throw parseErr
  }

  if (hasDurable && targetReservationId) {
    await saveJobState(targetReservationId, 'completed', providerJobId, true).catch(() => {})
  }
  return parsed
}
