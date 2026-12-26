-- SAMATVA Phase 7 Stabilization Recheck — Forward Migration 0019
-- Atomic Document AI job claiming, single polling owner lease, immutable provider_job_id,
-- and transient poll interruption audit events. Strictly additive; 0001–0018 untouched.

alter table private.provider_doc_jobs
  add column if not exists poll_owner uuid,
  add column if not exists poll_lease_until timestamptz,
  add column if not exists submit_claimed_at timestamptz,
  add column if not exists last_error_code text
    check (last_error_code is null or char_length(last_error_code) <= 64);

-- Prevent duplicate active or completed jobs for the same (shop, file fingerprint) even under raw SQL races.
create unique index if not exists provider_doc_jobs_active_fp_uidx
  on private.provider_doc_jobs (shop_org_id, input_fingerprint)
  where status in ('pending', 'submitted', 'polling', 'completed');

-- Widen provider_attempt_events.event_kind CHECK constraint to allow 'poll_interrupted'
-- without touching or modifying any existing ledger row.
do $$
declare
  v_con text;
begin
  select c.conname into v_con
  from pg_constraint c
  join pg_class t on t.oid = c.conrelid
  join pg_namespace n on n.oid = t.relnamespace
  where n.nspname = 'private'
    and t.relname = 'provider_attempt_events'
    and c.contype = 'c'
    and pg_get_constraintdef(c.oid) like '%event_kind%'
  limit 1;
  if v_con is not null then
    execute format('alter table private.provider_attempt_events drop constraint %I', v_con);
  end if;
end $$;

alter table private.provider_attempt_events
  add constraint provider_attempt_events_event_kind_check
  check (event_kind in (
    'reserved', 'dispatch_started', 'poll', 'poll_interrupted', 'result_read',
    'succeeded', 'failed', 'unknown_outcome', 'reused', 'expired', 'blocked', 'reconciled'
  ));

-- Atomically claim a Document AI job for EITHER initial submission (ONLY by the atomic dispatch
-- winner passing p_allow_submit = true) OR bounded resumption of an already-known job ID under
-- a single exclusive polling lease.
create or replace function public.claim_provider_doc_job(
  p_server_proof text,
  p_reservation_id uuid,
  p_shop_org_id uuid,
  p_document_id uuid default null,
  p_input_fingerprint text default '',
  p_worker_id uuid default null,
  p_allow_submit boolean default false,
  p_deadline_seconds integer default 55
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_resv record;
  v_job record;
  v_max_polls integer := 10;
  v_deadline timestamptz;
  v_lease_until timestamptz := now() + interval '60 seconds';
begin
  perform private.verify_provider_server_proof(p_server_proof);

  if v_uid is null or not private.is_shop_member(p_shop_org_id) then
    raise exception 'FORBIDDEN: Shop membership required.';
  end if;
  if p_worker_id is null then
    raise exception 'INVALID_INPUT: Worker lease ID required.';
  end if;
  if char_length(coalesce(p_input_fingerprint, '')) <> 64 then
    raise exception 'INVALID_INPUT: Expected 64-char SHA-256 input fingerprint.';
  end if;

  -- Serialize per (shop, file fingerprint) across concurrent workers before locking rows.
  perform pg_advisory_xact_lock(hashtextextended(p_shop_org_id::text || ':' || p_input_fingerprint, 7019));

  select * into v_resv
  from private.provider_reservations
  where id = p_reservation_id
  for update;

  if not found or v_resv.user_id <> v_uid or v_resv.workspace_org_id is distinct from p_shop_org_id then
    raise exception 'FORBIDDEN: Reservation unavailable for this shop.';
  end if;
  if v_resv.stage <> 'document_extract' then
    raise exception 'STAGE_MISMATCH: Reservation is not for document extraction.';
  end if;

  if v_resv.status = 'succeeded' then
    return jsonb_build_object(
      'action', 'reused',
      'safe_result_json', v_resv.safe_result_json
    );
  end if;
  if v_resv.status = 'unknown_outcome' then
    return jsonb_build_object('action', 'blocked', 'code', 'OUTCOME_UNKNOWN');
  end if;
  if v_resv.status in ('failed', 'expired', 'blocked') then
    return jsonb_build_object('action', 'blocked', 'code', 'RESERVATION_' || upper(v_resv.status));
  end if;
  if v_resv.status <> 'dispatched' then
    return jsonb_build_object('action', 'blocked', 'code', 'DISPATCH_NOT_STARTED');
  end if;

  select max_polls into v_max_polls
  from private.provider_trial_manifests
  where trial_id = v_resv.trial_id;
  v_max_polls := least(10, greatest(1, coalesce(v_max_polls, 10)));

  select * into v_job
  from private.provider_doc_jobs
  where shop_org_id = p_shop_org_id
    and input_fingerprint = p_input_fingerprint
  order by created_at desc
  limit 1
  for update;

  if not found then
    if p_allow_submit is not true then
      return jsonb_build_object('action', 'blocked', 'code', 'DISPATCH_IN_PROGRESS');
    end if;
    v_deadline := least(
      v_resv.expires_at,
      now() + make_interval(secs => least(55, greatest(5, coalesce(p_deadline_seconds, 55))))
    );
    insert into private.provider_doc_jobs (
      reservation_id, shop_org_id, document_id, input_fingerprint,
      provider_job_id, status, polls_used, result_reads_used,
      deadline_at, expires_at, poll_owner, poll_lease_until, submit_claimed_at
    )
    values (
      p_reservation_id, p_shop_org_id, p_document_id, p_input_fingerprint,
      null, 'pending', 0, 0,
      v_deadline, v_deadline + interval '1 hour', p_worker_id, v_lease_until, now()
    )
    returning * into v_job;

    return jsonb_build_object(
      'action', 'submit',
      'job', jsonb_build_object(
        'id', v_job.id,
        'reservation_id', v_job.reservation_id,
        'provider_job_id', v_job.provider_job_id,
        'status', v_job.status,
        'polls_used', v_job.polls_used,
        'result_reads_used', v_job.result_reads_used,
        'deadline_at', v_job.deadline_at,
        'poll_owner', v_job.poll_owner
      )
    );
  end if;

  if v_job.reservation_id <> p_reservation_id then
    return jsonb_build_object('action', 'blocked', 'code', 'OUTCOME_UNKNOWN');
  end if;
  if v_job.document_id is not null and p_document_id is not null and v_job.document_id <> p_document_id then
    raise exception 'FORBIDDEN: Document job belongs to a different document.';
  end if;
  if v_job.status = 'completed' then
    return jsonb_build_object(
      'action', 'already_completed',
      'job', jsonb_build_object(
        'id', v_job.id,
        'reservation_id', v_job.reservation_id,
        'provider_job_id', v_job.provider_job_id,
        'status', v_job.status,
        'polls_used', v_job.polls_used,
        'result_reads_used', v_job.result_reads_used,
        'deadline_at', v_job.deadline_at
      )
    );
  end if;
  if v_job.status = 'failed' then
    return jsonb_build_object('action', 'blocked', 'code', 'JOB_FAILED');
  end if;
  if v_job.provider_job_id is null then
    if v_job.status = 'pending' and v_job.poll_lease_until is not null and v_job.poll_lease_until > now() then
      return jsonb_build_object('action', 'blocked', 'code', 'DISPATCH_IN_PROGRESS');
    end if;
    return jsonb_build_object('action', 'blocked', 'code', 'OUTCOME_UNKNOWN');
  end if;
  if v_job.result_reads_used >= 1 then
    return jsonb_build_object('action', 'blocked', 'code', 'OUTCOME_UNKNOWN');
  end if;
  if v_job.deadline_at <= now() then
    update private.provider_doc_jobs
    set status = 'timed_out', poll_owner = null, poll_lease_until = null,
        last_error_code = 'JOB_TIMEOUT', updated_at = now()
    where id = v_job.id;
    return jsonb_build_object('action', 'blocked', 'code', 'JOB_TIMEOUT');
  end if;
  if v_job.polls_used >= v_max_polls then
    update private.provider_doc_jobs
    set status = 'poll_limit_reached', poll_owner = null, poll_lease_until = null,
        last_error_code = 'POLL_LIMIT_REACHED', updated_at = now()
    where id = v_job.id;
    return jsonb_build_object('action', 'blocked', 'code', 'POLL_LIMIT_REACHED');
  end if;
  if v_job.poll_owner is not null and v_job.poll_owner <> p_worker_id
     and v_job.poll_lease_until is not null and v_job.poll_lease_until > now()
  then
    return jsonb_build_object('action', 'blocked', 'code', 'POLL_IN_PROGRESS');
  end if;

  update private.provider_doc_jobs
  set
    poll_owner = p_worker_id,
    poll_lease_until = v_lease_until,
    status = 'polling',
    document_id = coalesce(document_id, p_document_id),
    updated_at = now()
  where id = v_job.id
  returning * into v_job;

  return jsonb_build_object(
    'action', 'resume_poll',
    'job', jsonb_build_object(
      'id', v_job.id,
      'reservation_id', v_job.reservation_id,
      'provider_job_id', v_job.provider_job_id,
      'status', v_job.status,
      'polls_used', v_job.polls_used,
      'result_reads_used', v_job.result_reads_used,
      'deadline_at', v_job.deadline_at,
      'poll_owner', v_job.poll_owner
    )
  );
end;
$$;

-- Lease-verified job state update with immutable provider_job_id and terminal protection.
create or replace function public.update_provider_doc_job_state(
  p_server_proof text,
  p_reservation_id uuid,
  p_worker_id uuid,
  p_status text,
  p_provider_job_id text default null,
  p_release_lease boolean default false,
  p_error_code text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_resv record;
  v_job record;
  v_clear_lease boolean;
begin
  perform private.verify_provider_server_proof(p_server_proof);

  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if p_status not in ('pending', 'submitted', 'polling', 'completed', 'failed', 'timed_out', 'poll_limit_reached') then
    raise exception 'INVALID_INPUT: Invalid document job status.';
  end if;

  select * into v_resv
  from private.provider_reservations
  where id = p_reservation_id
  for update;
  if not found or v_resv.user_id <> v_uid then
    raise exception 'FORBIDDEN: Reservation unavailable.';
  end if;

  select * into v_job
  from private.provider_doc_jobs
  where reservation_id = p_reservation_id
  for update;
  if not found then
    raise exception 'JOB_MISSING: Document job not found.';
  end if;

  if v_job.status in ('completed', 'failed') then
    return jsonb_build_object(
      'id', v_job.id,
      'reservation_id', v_job.reservation_id,
      'provider_job_id', v_job.provider_job_id,
      'status', v_job.status,
      'polls_used', v_job.polls_used,
      'result_reads_used', v_job.result_reads_used,
      'deadline_at', v_job.deadline_at,
      'preserved', true
    );
  end if;

  if v_job.poll_owner is not null and v_job.poll_owner <> p_worker_id then
    raise exception 'FORBIDDEN: Document job lease belongs to another worker.';
  end if;

  if v_job.provider_job_id is not null and p_provider_job_id is not null
     and v_job.provider_job_id <> p_provider_job_id
  then
    raise exception 'JOB_ID_IMMUTABLE: Cannot replace an existing provider job ID.';
  end if;

  v_clear_lease := coalesce(p_release_lease, false) or p_status in ('completed', 'failed', 'timed_out', 'poll_limit_reached');

  update private.provider_doc_jobs
  set
    provider_job_id = coalesce(provider_job_id, p_provider_job_id),
    status = p_status,
    poll_owner = case when v_clear_lease then null else poll_owner end,
    poll_lease_until = case when v_clear_lease then null else now() + interval '60 seconds' end,
    last_error_code = case when p_error_code is not null then left(p_error_code, 64) else last_error_code end,
    updated_at = now()
  where id = v_job.id
  returning * into v_job;

  return jsonb_build_object(
    'id', v_job.id,
    'reservation_id', v_job.reservation_id,
    'provider_job_id', v_job.provider_job_id,
    'status', v_job.status,
    'polls_used', v_job.polls_used,
    'result_reads_used', v_job.result_reads_used,
    'deadline_at', v_job.deadline_at,
    'preserved', false
  );
end;
$$;

-- Append an immutable 'poll_interrupted' audit event without changing reservation state.
create or replace function public.record_provider_doc_poll_interrupted(
  p_server_proof text,
  p_reservation_id uuid,
  p_error_code text default 'POLL_INTERRUPTED'
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_resv record;
begin
  perform private.verify_provider_server_proof(p_server_proof);
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  select * into v_resv
  from private.provider_reservations
  where id = p_reservation_id
  for update;
  if not found or v_resv.user_id <> v_uid then
    raise exception 'FORBIDDEN: Reservation unavailable.';
  end if;
  if v_resv.status = 'dispatched' then
    insert into private.provider_attempt_events (reservation_id, event_kind, safe_error_code)
    values (p_reservation_id, 'poll_interrupted', left(coalesce(p_error_code, 'POLL_INTERRUPTED'), 64));
  end if;
end;
$$;

-- Harden existing record_provider_poll to enforce active lease ownership & original deadline when leased.
drop function if exists public.record_provider_poll(text, uuid, text, integer, integer, text);
create or replace function public.record_provider_poll(
  p_server_proof text,
  p_reservation_id uuid,
  p_kind text,
  p_http_status integer default null,
  p_duration_ms integer default null,
  p_error_code text default null,
  p_worker_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
  v_manifest record;
  v_job record;
  v_has_job boolean := false;
begin
  perform private.verify_provider_server_proof(p_server_proof);

  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if p_kind not in ('poll', 'result_read') then
    raise exception 'INVALID_INPUT: Invalid poll event kind.';
  end if;
  select * into v_row
  from private.provider_reservations
  where id = p_reservation_id
  for update;
  if not found or v_row.user_id <> v_uid then
    raise exception 'FORBIDDEN: Reservation unavailable.';
  end if;
  if v_row.status not in ('reserved', 'dispatched') then
    raise exception 'INVALID_TRANSITION: Cannot poll reservation in state %.', v_row.status;
  end if;

  select * into v_job
  from private.provider_doc_jobs
  where reservation_id = p_reservation_id
  for update;
  v_has_job := found;

  if v_has_job then
    if v_job.poll_owner is not null and (p_worker_id is null or v_job.poll_owner <> p_worker_id) then
      raise exception 'FORBIDDEN: Job polling lease belongs to another worker.';
    end if;
    if v_job.deadline_at <= now() then
      raise exception 'JOB_TIMEOUT: Document job exceeded its 55 s deadline.';
    end if;
    if p_kind = 'result_read' and v_job.provider_job_id is null then
      raise exception 'INVALID_TRANSITION: Cannot read result without a provider job ID.';
    end if;
  end if;

  select max_polls, max_result_reads into v_manifest
  from private.provider_trial_manifests
  where trial_id = v_row.trial_id;

  if p_kind = 'poll' then
    if v_row.polls_used >= v_manifest.max_polls then
      raise exception 'POLL_LIMIT_EXCEEDED: Maximum % status polls reached.', v_manifest.max_polls;
    end if;
    update private.provider_reservations
    set polls_used = polls_used + 1, updated_at = now()
    where id = p_reservation_id
    returning polls_used, result_reads_used into v_row.polls_used, v_row.result_reads_used;

    if v_has_job then
      update private.provider_doc_jobs
      set polls_used = v_row.polls_used,
          poll_lease_until = case when poll_owner is not null then now() + interval '60 seconds' else poll_lease_until end,
          updated_at = now()
      where id = v_job.id;
    end if;
  else
    if v_row.result_reads_used >= v_manifest.max_result_reads then
      raise exception 'RESULT_READ_LIMIT_EXCEEDED: Maximum % result read reached.', v_manifest.max_result_reads;
    end if;
    update private.provider_reservations
    set result_reads_used = result_reads_used + 1, updated_at = now()
    where id = p_reservation_id
    returning polls_used, result_reads_used into v_row.polls_used, v_row.result_reads_used;

    if v_has_job then
      update private.provider_doc_jobs
      set result_reads_used = v_row.result_reads_used,
          poll_lease_until = case when poll_owner is not null then now() + interval '60 seconds' else poll_lease_until end,
          updated_at = now()
      where id = v_job.id;
    end if;
  end if;

  insert into private.provider_attempt_events (reservation_id, event_kind, http_status, duration_ms, safe_error_code)
  values (p_reservation_id, p_kind, p_http_status, p_duration_ms, left(p_error_code, 64));

  return jsonb_build_object(
    'polls_used', v_row.polls_used,
    'result_reads_used', v_row.result_reads_used
  );
end;
$$;

-- Tighten legacy upsert_provider_doc_job so it also respects job ID immutability,
-- terminal status preservation, and active worker lease ownership.
create or replace function public.upsert_provider_doc_job(
  p_server_proof text,
  p_reservation_id uuid,
  p_shop_org_id uuid,
  p_document_id uuid default null,
  p_input_fingerprint text default '',
  p_provider_job_id text default null,
  p_status text default 'pending',
  p_deadline_seconds integer default 55
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_resv record;
  v_existing record;
  v_job record;
  v_deadline timestamptz := now() + make_interval(secs => least(55, greatest(5, p_deadline_seconds)));
begin
  perform private.verify_provider_server_proof(p_server_proof);
  if auth.uid() is null or not private.is_shop_member(p_shop_org_id) then
    raise exception 'FORBIDDEN: Shop membership required.';
  end if;
  select * into v_resv from private.provider_reservations where id = p_reservation_id for update;
  if not found or v_resv.user_id <> auth.uid() then
    raise exception 'FORBIDDEN: Reservation unavailable.';
  end if;

  select * into v_existing
  from private.provider_doc_jobs
  where reservation_id = p_reservation_id
  for update;

  if found then
    if v_existing.status in ('completed', 'failed') then
      return jsonb_build_object(
        'id', v_existing.id,
        'reservation_id', v_existing.reservation_id,
        'provider_job_id', v_existing.provider_job_id,
        'status', v_existing.status,
        'polls_used', v_existing.polls_used,
        'result_reads_used', v_existing.result_reads_used,
        'deadline_at', v_existing.deadline_at
      );
    end if;
    if v_existing.poll_owner is not null and v_existing.poll_lease_until is not null and v_existing.poll_lease_until > now() then
      raise exception 'FORBIDDEN: Document job lease is actively owned; use update_provider_doc_job_state.';
    end if;
    if v_existing.provider_job_id is not null and p_provider_job_id is not null and v_existing.provider_job_id <> p_provider_job_id then
      raise exception 'JOB_ID_IMMUTABLE: Cannot replace an existing provider job ID.';
    end if;
    update private.provider_doc_jobs
    set
      provider_job_id = coalesce(provider_job_id, p_provider_job_id),
      status = p_status,
      document_id = coalesce(document_id, p_document_id),
      updated_at = now()
    where id = v_existing.id
    returning * into v_job;
  else
    insert into private.provider_doc_jobs (
      reservation_id, shop_org_id, document_id, input_fingerprint,
      provider_job_id, status, polls_used, result_reads_used, deadline_at, expires_at
    )
    values (
      p_reservation_id, p_shop_org_id, p_document_id, p_input_fingerprint,
      p_provider_job_id, p_status, 0, 0, v_deadline, v_deadline + interval '1 hour'
    )
    returning * into v_job;
  end if;

  return jsonb_build_object(
    'id', v_job.id,
    'reservation_id', v_job.reservation_id,
    'provider_job_id', v_job.provider_job_id,
    'status', v_job.status,
    'polls_used', v_job.polls_used,
    'result_reads_used', v_job.result_reads_used,
    'deadline_at', v_job.deadline_at
  );
end;
$$;

revoke all on function public.claim_provider_doc_job(text, uuid, uuid, uuid, text, uuid, boolean, integer) from public, anon;
grant execute on function public.claim_provider_doc_job(text, uuid, uuid, uuid, text, uuid, boolean, integer) to authenticated;

revoke all on function public.update_provider_doc_job_state(text, uuid, uuid, text, text, boolean, text) from public, anon;
grant execute on function public.update_provider_doc_job_state(text, uuid, uuid, text, text, boolean, text) to authenticated;

revoke all on function public.record_provider_doc_poll_interrupted(text, uuid, text) from public, anon;
grant execute on function public.record_provider_doc_poll_interrupted(text, uuid, text) to authenticated;

revoke all on function public.record_provider_poll(text, uuid, text, integer, integer, text, uuid) from public, anon;
grant execute on function public.record_provider_poll(text, uuid, text, integer, integer, text, uuid) to authenticated;

revoke all on function public.upsert_provider_doc_job(text, uuid, uuid, uuid, text, text, text, integer) from public, anon;
grant execute on function public.upsert_provider_doc_job(text, uuid, uuid, uuid, text, text, text, integer) to authenticated;

notify pgrst, 'reload schema';
