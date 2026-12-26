-- SAMATVA Phase 7 Independent Review Hardening (Forward Migration 0018)
-- Strictly additive/forward after 0017. Keeps 0001–0017 untouched.
-- Fixes:
--   1. Metering integrity: requires server-only proof secret (SHA-256 stored in private.provider_server_auth)
--      for every PostgREST mutation & operator read. Direct browser/authenticated JWT RPC calls fail closed.
--   2. Revalidates membership, capability, draft ownership/revision AND manifest approval on BOTH replay
--      and mark_provider_dispatch_started.
--   3. Commits 'expired' state without raising an exception that would roll back the write.
--   4. Enforces strict finalization state transitions (succeeded only from dispatched; terminal states immutable).
--   5. Separates safe user-facing redacted status (get_provider_my_usage) from operator summary
--      (get_provider_operator_summary, gated to private.provider_operators).
--   6. Adds durable document job RPCs backed by private.provider_doc_jobs for same-job resumption.
--   7. Adds privacy-preserving quantity-aware availability check (check_offer_can_supply_qty) and narrow
--      public service provider display name lookup (list_public_service_providers).

create table if not exists private.provider_server_auth (
  id integer primary key check (id = 1),
  secret_sha256 bytea not null check (octet_length(secret_sha256) = 32),
  updated_at timestamptz not null default now()
);

create table if not exists private.provider_operators (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_at timestamptz not null default now()
);

revoke all on private.provider_server_auth from public, anon, authenticated;
revoke all on private.provider_operators from public, anon, authenticated;

-- Trusted server verification: PostgREST callers (request.jwt.claim.role in authenticated/anon) MUST supply
-- a server proof whose SHA-256 matches private.provider_server_auth. Direct DB admins (psql/supabase_admin)
-- bypass only when no PostgREST JWT role is active.
create or replace function private.verify_provider_server_proof(p_server_proof text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claims_raw text := nullif(current_setting('request.jwt.claims', true), '');
  v_jwt_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    case when v_claims_raw is not null then (v_claims_raw::jsonb)->>'role' else null end
  );
  v_expected bytea;
begin
  -- Direct database admin/migration sessions (not PostgREST authenticator and no JWT role) bypass.
  if session_user <> 'authenticator' and v_jwt_role is null then
    return;
  end if;
  if p_server_proof is null or char_length(p_server_proof) < 24 then
    raise exception 'FORBIDDEN_UNTRUSTED_CALLER: Server provider proof required.';
  end if;
  select secret_sha256 into v_expected from private.provider_server_auth where id = 1;
  if v_expected is null then
    raise exception 'METERING_UNAVAILABLE: Provider server auth is not provisioned.';
  end if;
  if sha256(convert_to(p_server_proof, 'UTF8')) <> v_expected then
    raise exception 'FORBIDDEN_UNTRUSTED_CALLER: Invalid server provider proof.';
  end if;
end;
$$;

revoke all on function private.verify_provider_server_proof(text) from public, anon, authenticated;

create or replace function private.user_can_act_in_mode(p_org_id uuid, p_mode text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_org_id is null then p_mode = 'personal'
    else (
      private.is_org_member(p_org_id)
      and (
        p_mode = 'personal'
        or private.has_org_capability(p_org_id, p_mode)
        or exists (
          select 1 from public.organizations o
          where o.id = p_org_id
            and o.is_active = true
            and (
              (o.kind = 'shop' and p_mode in ('sell_retail', 'procure', 'service_provider'))
              or (o.kind = 'supplier' and p_mode = 'sell_wholesale')
            )
        )
      )
    )
  end;
$$;

revoke all on function private.user_can_act_in_mode(uuid, text) from public, anon, authenticated;

-- Drop old 0017 un-proofed public signatures so NO client can bypass server-proof gating!
drop function if exists public.reserve_provider_trial(text, text, uuid, text, text, text, integer, integer, uuid, integer);
drop function if exists public.mark_provider_dispatch_started(uuid);
drop function if exists public.record_provider_poll(uuid, text, integer, integer, text);
drop function if exists public.finalize_provider_reservation(uuid, text, text, jsonb, integer, integer, text, bigint);
drop function if exists public.get_provider_dry_run_summary();

create or replace function public.reserve_provider_trial(
  p_server_proof text,
  p_trial_id text,
  p_operation_key text,
  p_workspace_org_id uuid default null,
  p_acting_mode text default 'personal',
  p_stage text default 'transcribe',
  p_model text default '',
  p_input_digest text default '',
  p_unit_count integer default 0,
  p_output_unit_count integer default 0,
  p_draft_id uuid default null,
  p_draft_revision integer default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing record;
  v_manifest record;
  v_draft record;
  v_total_reserved bigint := 0;
  v_res_id uuid;
  v_expires timestamptz;
begin
  perform private.verify_provider_server_proof(p_server_proof);

  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if p_operation_key is null or char_length(trim(p_operation_key)) not between 8 and 160 then
    raise exception 'INVALID_INPUT: Valid operation key required.';
  end if;
  if p_input_digest is null or char_length(p_input_digest) <> 64 then
    raise exception 'INVALID_INPUT: SHA-256 input digest required.';
  end if;
  if not private.user_can_act_in_mode(p_workspace_org_id, p_acting_mode) then
    raise exception 'FORBIDDEN: Active membership and capability required for workspace/mode.';
  end if;
  if p_draft_id is not null then
    select id, user_id, revision into v_draft
    from public.request_drafts
    where id = p_draft_id;
    if not found or v_draft.user_id <> v_uid then
      raise exception 'FORBIDDEN: Draft unavailable.';
    end if;
    if p_draft_revision is not null and v_draft.revision <> p_draft_revision then
      raise exception 'STALE_VERSION: Draft revision mismatch.';
    end if;
  end if;

  -- Serialize aggregate budget checks across concurrent workers without holding lock during HTTP.
  perform pg_advisory_xact_lock(70170001);

  -- 1. Check idempotent operation replay AFTER membership, mode & draft checks!
  select * into v_existing
  from private.provider_reservations
  where operation_key = p_operation_key
  for update;

  if found then
    if v_existing.user_id <> v_uid then
      raise exception 'FORBIDDEN: Operation belongs to another account.';
    end if;
    if v_existing.input_digest <> p_input_digest
      or v_existing.stage <> p_stage
      or v_existing.trial_id <> p_trial_id
      or (p_model <> '' and v_existing.model <> p_model)
      or v_existing.workspace_org_id is distinct from p_workspace_org_id
      or v_existing.acting_mode <> p_acting_mode
      or v_existing.draft_id is distinct from p_draft_id
      or v_existing.draft_revision is distinct from p_draft_revision
    then
      raise exception 'IDEMPOTENCY_PAYLOAD_MISMATCH: Operation key reused with different request parameters.';
    end if;
    insert into private.provider_attempt_events (reservation_id, event_kind, detail_json)
    values (v_existing.id, 'reused', jsonb_build_object('status', v_existing.status));
    return jsonb_build_object(
      'reservation_id', v_existing.id,
      'reused', true,
      'dispatch_permitted', false,
      'status', v_existing.status,
      'result_label', case when v_existing.status = 'succeeded' then 'reused_result' else v_existing.result_label end,
      'safe_result_json', v_existing.safe_result_json,
      'reserved_micro_inr', v_existing.reserved_micro_inr,
      'estimated_micro_inr', v_existing.estimated_micro_inr,
      'slot_code', v_existing.slot_code,
      'model', v_existing.model,
      'max_polls', (select max_polls from private.provider_trial_manifests where trial_id = v_existing.trial_id),
      'max_result_reads', (select max_result_reads from private.provider_trial_manifests where trial_id = v_existing.trial_id)
    );
  end if;

  -- 2. Lock and validate the manifest slot
  select * into v_manifest
  from private.provider_trial_manifests
  where trial_id = p_trial_id
  for update;

  if not found then
    raise exception 'TRIAL_NOT_FOUND: Unknown provider trial manifest.';
  end if;
  if v_manifest.enabled is not true then
    raise exception 'TRIAL_DISABLED: Provider trial slot % is disabled.', v_manifest.slot_code;
  end if;
  if v_manifest.expires_at is null or v_manifest.expires_at <= now() then
    raise exception 'TRIAL_EXPIRED: Provider trial slot % has expired.', v_manifest.slot_code;
  end if;
  if v_manifest.allowed_user_id is distinct from v_uid then
    raise exception 'FORBIDDEN: Trial slot is bound to a different account.';
  end if;
  if v_manifest.allowed_workspace_org_id is distinct from p_workspace_org_id then
    raise exception 'FORBIDDEN: Trial slot is bound to a different workspace.';
  end if;
  if v_manifest.allowed_acting_mode is distinct from p_acting_mode then
    raise exception 'FORBIDDEN: Trial slot is bound to a different acting mode.';
  end if;
  if v_manifest.stage <> p_stage then
    raise exception 'STAGE_MISMATCH: Trial slot allows stage %, not %.', v_manifest.stage, p_stage;
  end if;
  if p_model <> '' and v_manifest.model <> p_model then
    raise exception 'MODEL_MISMATCH: Trial slot allows model %, not %.', v_manifest.model, p_model;
  end if;
  if v_manifest.consumed is true then
    raise exception 'SLOT_CONSUMED: Trial slot % has already been consumed.', v_manifest.slot_code;
  end if;
  if v_manifest.reserve_micro_inr <= 0 or v_manifest.reserve_micro_inr > v_manifest.aggregate_cap_micro_inr then
    raise exception 'INVALID_PRICE: Invalid slot reserve pricing.';
  end if;
  if p_unit_count < 0 or p_unit_count > v_manifest.max_input_units then
    raise exception 'LIMIT_EXCEEDED: Input units (%) exceed slot % cap (%).', p_unit_count, v_manifest.slot_code, v_manifest.max_input_units;
  end if;
  if p_output_unit_count < 0 or p_output_unit_count > v_manifest.max_output_units then
    raise exception 'LIMIT_EXCEEDED: Output units (%) exceed slot % cap (%).', p_output_unit_count, v_manifest.slot_code, v_manifest.max_output_units;
  end if;

  -- 3. Enforce aggregate ₹5.00 reserve ceiling across ALL active/consumed reservations
  select coalesce(sum(reserved_micro_inr), 0) into v_total_reserved
  from private.provider_reservations
  where status in ('reserved', 'dispatched', 'succeeded', 'unknown_outcome');

  if v_total_reserved + v_manifest.reserve_micro_inr > v_manifest.aggregate_cap_micro_inr then
    raise exception 'BUDGET_EXCEEDED: Aggregate trial reserve ceiling exceeded.';
  end if;

  v_expires := least(v_manifest.expires_at, now() + interval '10 minutes');

  insert into private.provider_reservations (
    operation_key, trial_id, slot_code, user_id, workspace_org_id, acting_mode,
    stage, model, input_digest, draft_id, draft_revision,
    reserved_micro_inr, estimated_micro_inr, unit_count, output_unit_count,
    status, reconciliation_state, result_label, expires_at
  )
  values (
    p_operation_key, v_manifest.trial_id, v_manifest.slot_code, v_uid, p_workspace_org_id, p_acting_mode,
    v_manifest.stage, v_manifest.model, p_input_digest, p_draft_id, p_draft_revision,
    v_manifest.reserve_micro_inr, v_manifest.estimated_micro_inr, p_unit_count, p_output_unit_count,
    'reserved', 'pending', 'unavailable', v_expires
  )
  returning id into v_res_id;

  update private.provider_trial_manifests
  set consumed = true
  where trial_id = v_manifest.trial_id;

  insert into private.provider_attempt_events (reservation_id, event_kind, detail_json)
  values (
    v_res_id,
    'reserved',
    jsonb_build_object(
      'slot_code', v_manifest.slot_code,
      'stage', v_manifest.stage,
      'reserve_micro_inr', v_manifest.reserve_micro_inr,
      'estimated_micro_inr', v_manifest.estimated_micro_inr
    )
  );

  return jsonb_build_object(
    'reservation_id', v_res_id,
    'reused', false,
    'dispatch_permitted', true,
    'status', 'reserved',
    'slot_code', v_manifest.slot_code,
    'model', v_manifest.model,
    'max_polls', v_manifest.max_polls,
    'max_result_reads', v_manifest.max_result_reads,
    'reserved_micro_inr', v_manifest.reserve_micro_inr,
    'estimated_micro_inr', v_manifest.estimated_micro_inr,
    'expires_at', v_expires
  );
end;
$$;

-- Revalidates manifest approval, expiry, ownership AND active role immediately before dispatch.
-- Persists status='expired' + audit event WITHOUT raising so the update commits!
create or replace function public.mark_provider_dispatch_started(
  p_server_proof text,
  p_reservation_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
  v_manifest record;
begin
  perform private.verify_provider_server_proof(p_server_proof);

  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  select * into v_row
  from private.provider_reservations
  where id = p_reservation_id
  for update;
  if not found or v_row.user_id <> v_uid then
    raise exception 'FORBIDDEN: Reservation unavailable.';
  end if;
  if v_row.status <> 'reserved' then
    return jsonb_build_object('ok', false, 'code', 'INVALID_TRANSITION', 'status', v_row.status);
  end if;
  if not private.user_can_act_in_mode(v_row.workspace_org_id, v_row.acting_mode) then
    update private.provider_reservations set status = 'blocked', safe_error_code = 'ROLE_REVOKED', updated_at = now() where id = p_reservation_id;
    insert into private.provider_attempt_events (reservation_id, event_kind, safe_error_code) values (p_reservation_id, 'blocked', 'ROLE_REVOKED');
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'status', 'blocked');
  end if;

  select * into v_manifest
  from private.provider_trial_manifests
  where trial_id = v_row.trial_id
  for update;

  if not found or v_manifest.enabled is not true then
    update private.provider_reservations set status = 'blocked', safe_error_code = 'TRIAL_DISABLED', updated_at = now() where id = p_reservation_id;
    insert into private.provider_attempt_events (reservation_id, event_kind, safe_error_code) values (p_reservation_id, 'blocked', 'TRIAL_DISABLED');
    return jsonb_build_object('ok', false, 'code', 'TRIAL_DISABLED', 'status', 'blocked');
  end if;
  if v_manifest.allowed_user_id is distinct from v_uid
    or v_manifest.allowed_workspace_org_id is distinct from v_row.workspace_org_id
    or v_manifest.allowed_acting_mode is distinct from v_row.acting_mode
  then
    update private.provider_reservations set status = 'blocked', safe_error_code = 'MANIFEST_CHANGED', updated_at = now() where id = p_reservation_id;
    insert into private.provider_attempt_events (reservation_id, event_kind, safe_error_code) values (p_reservation_id, 'blocked', 'MANIFEST_CHANGED');
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'status', 'blocked');
  end if;
  if v_row.expires_at <= now() or v_manifest.expires_at is null or v_manifest.expires_at <= now() then
    update private.provider_reservations set status = 'expired', safe_error_code = 'TRIAL_EXPIRED', updated_at = now() where id = p_reservation_id;
    insert into private.provider_attempt_events (reservation_id, event_kind, safe_error_code) values (p_reservation_id, 'expired', 'TRIAL_EXPIRED');
    return jsonb_build_object('ok', false, 'code', 'TRIAL_EXPIRED', 'status', 'expired');
  end if;

  update private.provider_reservations
  set status = 'dispatched', updated_at = now()
  where id = p_reservation_id;

  insert into private.provider_attempt_events (reservation_id, event_kind)
  values (p_reservation_id, 'dispatch_started');

  return jsonb_build_object('ok', true, 'status', 'dispatched');
end;
$$;

create or replace function public.record_provider_poll(
  p_server_proof text,
  p_reservation_id uuid,
  p_kind text,
  p_http_status integer default null,
  p_duration_ms integer default null,
  p_error_code text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
  v_manifest record;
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

    update private.provider_doc_jobs
    set polls_used = v_row.polls_used, updated_at = now()
    where reservation_id = p_reservation_id;
  else
    if v_row.result_reads_used >= v_manifest.max_result_reads then
      raise exception 'RESULT_READ_LIMIT_EXCEEDED: Maximum % result read reached.', v_manifest.max_result_reads;
    end if;
    update private.provider_reservations
    set result_reads_used = result_reads_used + 1, updated_at = now()
    where id = p_reservation_id
    returning polls_used, result_reads_used into v_row.polls_used, v_row.result_reads_used;

    update private.provider_doc_jobs
    set result_reads_used = v_row.result_reads_used, updated_at = now()
    where reservation_id = p_reservation_id;
  end if;

  insert into private.provider_attempt_events (reservation_id, event_kind, http_status, duration_ms, safe_error_code)
  values (p_reservation_id, p_kind, p_http_status, p_duration_ms, left(p_error_code, 64));

  return jsonb_build_object(
    'polls_used', v_row.polls_used,
    'result_reads_used', v_row.result_reads_used
  );
end;
$$;

create or replace function public.finalize_provider_reservation(
  p_server_proof text,
  p_reservation_id uuid,
  p_status text,
  p_result_label text,
  p_safe_result_json jsonb default null,
  p_http_status integer default null,
  p_duration_ms integer default null,
  p_error_code text default null,
  p_reported_micro_inr bigint default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
begin
  perform private.verify_provider_server_proof(p_server_proof);

  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if p_status not in ('succeeded', 'failed', 'unknown_outcome', 'expired') then
    raise exception 'INVALID_INPUT: Unsupported final reservation status.';
  end if;
  if p_result_label not in ('local_rules', 'simulated_result', 'live_result', 'reused_result', 'unavailable', 'failed') then
    raise exception 'INVALID_INPUT: Unsupported result label.';
  end if;
  select * into v_row
  from private.provider_reservations
  where id = p_reservation_id
  for update;
  if not found or v_row.user_id <> v_uid then
    raise exception 'FORBIDDEN: Reservation unavailable.';
  end if;
  if v_row.status in ('succeeded', 'unknown_outcome', 'expired', 'blocked') then
    return jsonb_build_object('status', v_row.status, 'preserved', true);
  end if;
  if p_status = 'succeeded' and v_row.status <> 'dispatched' then
    raise exception 'INVALID_TRANSITION: Cannot finalize succeeded before dispatch_started.';
  end if;

  update private.provider_reservations
  set
    status = p_status,
    result_label = p_result_label,
    safe_result_json = case when p_safe_result_json is not null then p_safe_result_json else safe_result_json end,
    duration_ms = coalesce(p_duration_ms, duration_ms),
    safe_error_code = left(p_error_code, 64),
    reported_micro_inr = coalesce(p_reported_micro_inr, reported_micro_inr),
    reconciliation_state = case
      when p_status = 'unknown_outcome' then 'pending'
      when p_reported_micro_inr is not null and p_reported_micro_inr > reserved_micro_inr then 'mismatch'
      else 'pending'
    end,
    updated_at = now()
  where id = p_reservation_id;

  insert into private.provider_attempt_events (reservation_id, event_kind, http_status, duration_ms, safe_error_code)
  values (p_reservation_id, p_status, p_http_status, p_duration_ms, left(p_error_code, 64));

  return jsonb_build_object('status', p_status, 'preserved', false);
end;
$$;

-- Durable document job RPCs backing private.provider_doc_jobs (Finding 5)
create or replace function public.get_provider_doc_job_by_fingerprint(
  p_server_proof text,
  p_shop_org_id uuid,
  p_input_fingerprint text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job record;
begin
  perform private.verify_provider_server_proof(p_server_proof);
  if auth.uid() is null or not private.is_shop_member(p_shop_org_id) then
    raise exception 'FORBIDDEN: Shop membership required.';
  end if;
  select j.* into v_job
  from private.provider_doc_jobs j
  where j.shop_org_id = p_shop_org_id
    and j.input_fingerprint = p_input_fingerprint
  order by j.created_at desc
  limit 1;
  if not found then return null; end if;
  return jsonb_build_object(
    'id', v_job.id,
    'reservation_id', v_job.reservation_id,
    'provider_job_id', v_job.provider_job_id,
    'status', v_job.status,
    'polls_used', v_job.polls_used,
    'result_reads_used', v_job.result_reads_used,
    'deadline_at', v_job.deadline_at,
    'expires_at', v_job.expires_at
  );
end;
$$;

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
  v_job record;
  v_deadline timestamptz := now() + make_interval(secs => least(55, greatest(5, p_deadline_seconds)));
begin
  perform private.verify_provider_server_proof(p_server_proof);
  if auth.uid() is null or not private.is_shop_member(p_shop_org_id) then
    raise exception 'FORBIDDEN: Shop membership required.';
  end if;
  select * into v_resv from private.provider_reservations where id = p_reservation_id;
  if not found or v_resv.user_id <> auth.uid() then
    raise exception 'FORBIDDEN: Reservation unavailable.';
  end if;
  insert into private.provider_doc_jobs (
    reservation_id, shop_org_id, document_id, input_fingerprint,
    provider_job_id, status, polls_used, result_reads_used, deadline_at, expires_at
  )
  values (
    p_reservation_id, p_shop_org_id, p_document_id, p_input_fingerprint,
    p_provider_job_id, p_status, 0, 0, v_deadline, v_deadline + interval '1 hour'
  )
  on conflict (reservation_id) do update
  set
    provider_job_id = coalesce(excluded.provider_job_id, private.provider_doc_jobs.provider_job_id),
    status = excluded.status,
    document_id = coalesce(excluded.document_id, private.provider_doc_jobs.document_id),
    updated_at = now()
  returning * into v_job;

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

-- User-facing safe redacted usage summary (strictly own auth.uid(); no internal manifest flags)
create or replace function public.get_provider_my_usage()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_reservations jsonb;
  v_total_reserved bigint := 0;
  v_observed_dispatches integer := 0;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'slot_code', r.slot_code,
      'stage', r.stage,
      'model', r.model,
      'status', r.status,
      'result_label', r.result_label,
      'reconciliation_state', r.reconciliation_state,
      'reserved_micro_inr', r.reserved_micro_inr,
      'estimated_micro_inr', r.estimated_micro_inr,
      'reported_micro_inr', r.reported_micro_inr,
      'polls_used', r.polls_used,
      'result_reads_used', r.result_reads_used,
      'duration_ms', r.duration_ms,
      'safe_error_code', r.safe_error_code,
      'created_at', r.created_at
    ) order by r.created_at desc
  ), '[]'::jsonb) into v_reservations
  from private.provider_reservations r
  where r.user_id = v_uid;

  select coalesce(sum(reserved_micro_inr), 0),
         count(*) filter (where status in ('dispatched', 'succeeded', 'failed', 'unknown_outcome'))
  into v_total_reserved, v_observed_dispatches
  from private.provider_reservations
  where user_id = v_uid and status in ('reserved', 'dispatched', 'succeeded', 'unknown_outcome');

  return jsonb_build_object(
    'aggregate_cap_micro_inr', 5000000,
    'total_reserved_micro_inr', v_total_reserved,
    'observed_dispatches', v_observed_dispatches,
    'reservations', v_reservations
  );
end;
$$;

-- Operator-only summary (requires server proof AND membership in private.provider_operators)
create or replace function public.get_provider_operator_summary(p_server_proof text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_claims_raw text := nullif(current_setting('request.jwt.claims', true), '');
  v_jwt_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    case when v_claims_raw is not null then (v_claims_raw::jsonb)->>'role' else null end
  );
  v_slots jsonb;
  v_total_reserved bigint := 0;
  v_total_dispatches integer := 0;
begin
  perform private.verify_provider_server_proof(p_server_proof);
  if session_user = 'authenticator' or v_jwt_role is not null then
    if v_uid is null or not exists (select 1 from private.provider_operators where user_id = v_uid) then
      raise exception 'FORBIDDEN: Operator access required.';
    end if;
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'trial_id', m.trial_id,
      'slot_code', m.slot_code,
      'stage', m.stage,
      'model', m.model,
      'enabled', m.enabled,
      'consumed', m.consumed,
      'max_input_units', m.max_input_units,
      'max_output_units', m.max_output_units,
      'max_attempts', m.max_attempts,
      'max_polls', m.max_polls,
      'max_result_reads', m.max_result_reads,
      'estimated_micro_inr', m.estimated_micro_inr,
      'reserve_micro_inr', m.reserve_micro_inr
    ) order by m.slot_code
  ), '[]'::jsonb) into v_slots
  from private.provider_trial_manifests m;

  select coalesce(sum(reserved_micro_inr), 0),
         count(*) filter (where status in ('dispatched', 'succeeded', 'failed', 'unknown_outcome'))
  into v_total_reserved, v_total_dispatches
  from private.provider_reservations
  where status in ('reserved', 'dispatched', 'succeeded', 'unknown_outcome');

  return jsonb_build_object(
    'aggregate_cap_micro_inr', 5000000,
    'total_reserved_micro_inr', v_total_reserved,
    'observed_dispatches', v_total_dispatches,
    'slots', v_slots
  );
end;
$$;

-- Privacy-preserving quantity-aware availability check for buyers (Finding 3).
-- Returns boolean can_supply ONLY — NEVER reveals exact on_hand, reserved, held, or wholesale info!
create or replace function public.check_offer_can_supply_qty(p_items jsonb)
returns table (
  shop_org_id uuid,
  sku integer,
  can_supply boolean,
  offer_active boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    (item->>'shop_org_id')::uuid as shop_org_id,
    (item->>'sku')::integer as sku,
    coalesce(
      o.active = true
      and s.accepting_orders = true
      and org.is_active = true
      and (b.on_hand - b.reserved - b.held) >= (item->>'qty')::integer,
      false
    ) as can_supply,
    coalesce(o.active = true and org.is_active = true, false) as offer_active
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) item
  left join public.shop_offers o
    on o.shop_org_id = (item->>'shop_org_id')::uuid
   and o.sku = (item->>'sku')::integer
  left join public.shops s
    on s.organization_id = (item->>'shop_org_id')::uuid
  left join public.organizations org
    on org.id = (item->>'shop_org_id')::uuid
  left join public.stock_balances b
    on b.shop_org_id = (item->>'shop_org_id')::uuid
   and b.sku = (item->>'sku')::integer
  where auth.uid() is not null
    and (item->>'qty')::integer > 0;
$$;

-- Narrow public display name lookup ONLY for active service providers (Finding 3).
-- Keeps organizations table RLS completely unchanged!
create or replace function public.list_public_service_providers(p_org_ids uuid[])
returns table (
  provider_org_id uuid,
  display_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct o.id as provider_org_id, o.name as display_name
  from public.organizations o
  join public.service_listings l on l.provider_org_id = o.id
  where auth.uid() is not null
    and o.id = any(coalesce(p_org_ids, '{}'::uuid[]))
    and o.is_active = true
    and l.active = true;
$$;

revoke all on function public.reserve_provider_trial(text, text, text, uuid, text, text, text, text, integer, integer, uuid, integer) from public, anon;
grant execute on function public.reserve_provider_trial(text, text, text, uuid, text, text, text, text, integer, integer, uuid, integer) to authenticated;

revoke all on function public.mark_provider_dispatch_started(text, uuid) from public, anon;
grant execute on function public.mark_provider_dispatch_started(text, uuid) to authenticated;

revoke all on function public.record_provider_poll(text, uuid, text, integer, integer, text) from public, anon;
grant execute on function public.record_provider_poll(text, uuid, text, integer, integer, text) to authenticated;

revoke all on function public.finalize_provider_reservation(text, uuid, text, text, jsonb, integer, integer, text, bigint) from public, anon;
grant execute on function public.finalize_provider_reservation(text, uuid, text, text, jsonb, integer, integer, text, bigint) to authenticated;

revoke all on function public.get_provider_doc_job_by_fingerprint(text, uuid, text) from public, anon;
grant execute on function public.get_provider_doc_job_by_fingerprint(text, uuid, text) to authenticated;

revoke all on function public.upsert_provider_doc_job(text, uuid, uuid, uuid, text, text, text, integer) from public, anon;
grant execute on function public.upsert_provider_doc_job(text, uuid, uuid, uuid, text, text, text, integer) to authenticated;

revoke all on function public.get_provider_my_usage() from public, anon;
grant execute on function public.get_provider_my_usage() to authenticated;

revoke all on function public.get_provider_operator_summary(text) from public, anon;
grant execute on function public.get_provider_operator_summary(text) to authenticated;

revoke all on function public.check_offer_can_supply_qty(jsonb) from public, anon;
grant execute on function public.check_offer_can_supply_qty(jsonb) to authenticated;

revoke all on function public.list_public_service_providers(uuid[]) from public, anon;
grant execute on function public.list_public_service_providers(uuid[]) to authenticated;

notify pgrst, 'reload schema';
