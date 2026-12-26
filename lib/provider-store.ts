// Phase 7A/7C — Durable Supabase-backed ReservationStore and DocJobStore using migration 0018 RPCs.
// Authenticates via caller session JWT PLUS server-only proof secret
// (SAMATVA_PROVIDER_SERVER_SECRET) whose SHA-256 is stored in private.provider_server_auth.
// Fails closed (returns null) whenever the server proof secret is not configured.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ReservationStore } from './provider-executor.ts'
import type { ProviderResultLabel } from './provider-usage.ts'
import type { DocJobStore } from './document.ts'

export function getProviderServerProof(): string | null {
  const s = process.env.SAMATVA_PROVIDER_SERVER_SECRET?.trim()
  return s && s.length >= 24 ? s : null
}

export function createSupabaseReservationStore(
  supabase: SupabaseClient,
  serverProof: string | null = getProviderServerProof(),
): ReservationStore | null {
  if (!serverProof) return null
  return {
    async reserve(params) {
      const { data, error } = await supabase.rpc('reserve_provider_trial', {
        p_server_proof: serverProof,
        p_trial_id: params.trialId,
        p_operation_key: params.operationKey,
        p_workspace_org_id: params.workspaceOrgId,
        p_acting_mode: params.actingMode,
        p_stage: params.stage,
        p_model: params.model ?? '',
        p_input_digest: params.inputDigest,
        p_unit_count: params.unitCount,
        p_output_unit_count: params.outputUnitCount,
        p_draft_id: params.draftId ?? null,
        p_draft_revision: params.draftRevision ?? null,
      })
      if (error || !data) {
        throw new Error(error?.message || 'RESERVATION_DENIED: Could not reserve trial slot.')
      }
      const row = data as Record<string, unknown>
      return {
        reservationId: String(row.reservation_id),
        reused: Boolean(row.reused),
        dispatchPermitted: Boolean(row.dispatch_permitted),
        status: String(row.status),
        resultLabel: (row.result_label as ProviderResultLabel) ?? 'unavailable',
        safeResultJson: (row.safe_result_json as Record<string, unknown> | null) ?? null,
        reservedMicroInr: Number(row.reserved_micro_inr ?? 0),
        estimatedMicroInr: Number(row.estimated_micro_inr ?? 0),
      }
    },
    async markDispatchStarted(reservationId) {
      const { data, error } = await supabase.rpc('mark_provider_dispatch_started', {
        p_server_proof: serverProof,
        p_reservation_id: reservationId,
      })
      if (error || !data) {
        throw new Error(error?.message || 'DISPATCH_ABORTED: Could not authorize dispatch.')
      }
      const row = data as { ok?: boolean; code?: string; status?: string }
      if (!row.ok) {
        throw new Error(`${row.code || 'DISPATCH_ABORTED'}: Reservation transitioned to ${row.status || 'blocked'}.`)
      }
    },
    async recordPoll(reservationId, kind, httpStatus, durationMs, errorCode) {
      const { data, error } = await supabase.rpc('record_provider_poll', {
        p_server_proof: serverProof,
        p_reservation_id: reservationId,
        p_kind: kind,
        p_http_status: httpStatus ?? null,
        p_duration_ms: durationMs ?? null,
        p_error_code: errorCode ?? null,
      })
      if (error || !data) {
        throw new Error(error?.message || 'POLL_LIMIT_EXCEEDED: Could not record poll attempt.')
      }
      const row = data as Record<string, unknown>
      return {
        pollsUsed: Number(row.polls_used ?? 0),
        resultReadsUsed: Number(row.result_reads_used ?? 0),
      }
    },
    async finalize(params) {
      const { error } = await supabase.rpc('finalize_provider_reservation', {
        p_server_proof: serverProof,
        p_reservation_id: params.reservationId,
        p_status: params.status,
        p_result_label: params.resultLabel,
        p_safe_result_json: params.safeResultJson ?? null,
        p_http_status: params.httpStatus ?? null,
        p_duration_ms: params.durationMs ?? null,
        p_error_code: params.errorCode ?? null,
        p_reported_micro_inr: params.reportedMicroInr ?? null,
      })
      if (error) {
        throw new Error(error.message)
      }
    },
  }
}

export function createSupabaseDocJobStore(
  supabase: SupabaseClient,
  serverProof: string | null = getProviderServerProof(),
): DocJobStore | null {
  if (!serverProof) return null
  return {
    async getByFingerprint(shopOrgId, inputFingerprint) {
      const { data, error } = await supabase.rpc('get_provider_doc_job_by_fingerprint', {
        p_server_proof: serverProof,
        p_shop_org_id: shopOrgId,
        p_input_fingerprint: inputFingerprint,
      })
      if (error || !data) return null
      const row = data as Record<string, unknown>
      return {
        id: String(row.id),
        reservationId: String(row.reservation_id),
        providerJobId: (row.provider_job_id as string | null) ?? null,
        status: String(row.status),
        pollsUsed: Number(row.polls_used ?? 0),
        resultReadsUsed: Number(row.result_reads_used ?? 0),
        deadlineAtMs: new Date(String(row.deadline_at)).getTime(),
      }
    },
    async upsert(params) {
      const { data, error } = await supabase.rpc('upsert_provider_doc_job', {
        p_server_proof: serverProof,
        p_reservation_id: params.reservationId,
        p_shop_org_id: params.shopOrgId,
        p_document_id: params.documentId ?? null,
        p_input_fingerprint: params.inputFingerprint,
        p_provider_job_id: params.providerJobId ?? null,
        p_status: params.status,
        p_deadline_seconds: params.deadlineSeconds ?? 55,
      })
      if (error || !data) {
        throw new Error(error?.message || 'DOC_JOB_SAVE_FAILED')
      }
      const row = data as Record<string, unknown>
      return {
        id: String(row.id),
        reservationId: String(row.reservation_id),
        providerJobId: (row.provider_job_id as string | null) ?? null,
        status: String(row.status),
        pollsUsed: Number(row.polls_used ?? 0),
        resultReadsUsed: Number(row.result_reads_used ?? 0),
        deadlineAtMs: new Date(String(row.deadline_at)).getTime(),
      }
    },
    async claim(params) {
      const { data, error } = await supabase.rpc('claim_provider_doc_job', {
        p_server_proof: serverProof,
        p_reservation_id: params.reservationId,
        p_shop_org_id: params.shopOrgId,
        p_document_id: params.documentId ?? null,
        p_input_fingerprint: params.inputFingerprint,
        p_worker_id: params.workerId,
        p_allow_submit: params.allowSubmit,
        p_deadline_seconds: params.deadlineSeconds ?? 55,
      })
      if (error || !data) {
        throw new Error(error?.message || 'DOC_JOB_CLAIM_FAILED')
      }
      const row = data as Record<string, unknown>
      const j = row.job as Record<string, unknown> | undefined
      return {
        action: row.action as 'submit' | 'resume_poll' | 'reused' | 'already_completed' | 'blocked',
        code: typeof row.code === 'string' ? row.code : undefined,
        safeResultJson: (row.safe_result_json as Record<string, unknown> | null | undefined) ?? null,
        job: j
          ? {
              id: String(j.id),
              reservationId: String(j.reservation_id),
              providerJobId: (j.provider_job_id as string | null) ?? null,
              status: String(j.status),
              pollsUsed: Number(j.polls_used ?? 0),
              resultReadsUsed: Number(j.result_reads_used ?? 0),
              deadlineAtMs: new Date(String(j.deadline_at)).getTime(),
            }
          : undefined,
      }
    },
    async updateState(params) {
      const { data, error } = await supabase.rpc('update_provider_doc_job_state', {
        p_server_proof: serverProof,
        p_reservation_id: params.reservationId,
        p_worker_id: params.workerId,
        p_status: params.status,
        p_provider_job_id: params.providerJobId ?? null,
        p_release_lease: params.releaseLease ?? false,
        p_error_code: params.errorCode ?? null,
      })
      if (error || !data) {
        throw new Error(error?.message || 'DOC_JOB_UPDATE_FAILED')
      }
      const row = data as Record<string, unknown>
      return {
        id: String(row.id),
        reservationId: String(row.reservation_id),
        providerJobId: (row.provider_job_id as string | null) ?? null,
        status: String(row.status),
        pollsUsed: Number(row.polls_used ?? 0),
        resultReadsUsed: Number(row.result_reads_used ?? 0),
        deadlineAtMs: new Date(String(row.deadline_at)).getTime(),
      }
    },
    async recordPollInterrupted(reservationId, errorCode) {
      await supabase.rpc('record_provider_doc_poll_interrupted', {
        p_server_proof: serverProof,
        p_reservation_id: reservationId,
        p_error_code: errorCode ?? 'POLL_INTERRUPTED',
      })
    },
    async recordPoll(reservationId, kind, httpStatus, durationMs, errorCode, workerId) {
      const { data, error } = await supabase.rpc('record_provider_poll', {
        p_server_proof: serverProof,
        p_reservation_id: reservationId,
        p_kind: kind,
        p_http_status: httpStatus ?? null,
        p_duration_ms: durationMs ?? null,
        p_error_code: errorCode ?? null,
        p_worker_id: workerId ?? null,
      })
      if (error || !data) {
        throw new Error(error?.message || 'POLL_LIMIT_EXCEEDED')
      }
      const row = data as Record<string, unknown>
      return {
        pollsUsed: Number(row.polls_used ?? 0),
        resultReadsUsed: Number(row.result_reads_used ?? 0),
      }
    },
  }
}
