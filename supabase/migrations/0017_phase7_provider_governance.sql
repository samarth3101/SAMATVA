-- SAMATVA Phase 7A Provider Governance & Durable Metering (Forward Migration 0017)
-- Strictly additive. Keeps migrations 0001–0016 and existing user/business records untouched.
-- ALL seven trial slots are seeded DISABLED (enabled = false). Zero live calls authorized.
-- Private tables hold ZERO raw user inputs, transcripts, filenames, audio bytes, keys or full vendor payloads.

create table if not exists private.provider_trial_manifests (
  trial_id text primary key check (char_length(trial_id) between 6 and 96),
  slot_code text not null check (slot_code in ('A', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2')),
  environment text not null default 'local' check (environment in ('local', 'staging', 'production')),
  enabled boolean not null default false,
  allowed_user_id uuid references auth.users(id),
  allowed_workspace_org_id uuid references public.organizations(id),
  allowed_acting_mode text
    check (allowed_acting_mode is null or allowed_acting_mode in ('personal', 'sell_retail', 'sell_wholesale', 'service_provider', 'procure')),
  stage text not null check (stage in ('transcribe', 'interpret', 'speak', 'document_extract', 'translate', 'transliterate')),
  model text not null check (char_length(model) between 2 and 64),
  max_input_units integer not null check (max_input_units >= 1),
  max_output_units integer not null default 0 check (max_output_units >= 0),
  max_attempts integer not null default 1 check (max_attempts = 1),
  max_polls integer not null default 0 check (max_polls between 0 and 10),
  max_result_reads integer not null default 0 check (max_result_reads between 0 and 1),
  estimated_micro_inr bigint not null check (estimated_micro_inr >= 0),
  reserve_micro_inr bigint not null check (reserve_micro_inr > 0),
  aggregate_cap_micro_inr bigint not null default 5000000 check (aggregate_cap_micro_inr = 5000000),
  expires_at timestamptz,
  consumed boolean not null default false,
  created_at timestamptz not null default now(),
  constraint provider_manifest_enabled_requires_binding
    check (enabled = false or (allowed_user_id is not null and allowed_acting_mode is not null and expires_at is not null))
);

create table if not exists private.provider_reservations (
  id uuid primary key default gen_random_uuid(),
  operation_key text not null unique check (char_length(operation_key) between 8 and 160),
  trial_id text not null references private.provider_trial_manifests(trial_id),
  slot_code text not null check (slot_code in ('A', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2')),
  user_id uuid not null references auth.users(id),
  workspace_org_id uuid references public.organizations(id),
  acting_mode text not null
    check (acting_mode in ('personal', 'sell_retail', 'sell_wholesale', 'service_provider', 'procure')),
  stage text not null check (stage in ('transcribe', 'interpret', 'speak', 'document_extract', 'translate', 'transliterate')),
  model text not null,
  input_digest text not null check (char_length(input_digest) = 64),
  draft_id uuid,
  draft_revision integer,
  reserved_micro_inr bigint not null check (reserved_micro_inr >= 0),
  estimated_micro_inr bigint not null check (estimated_micro_inr >= 0),
  reported_micro_inr bigint check (reported_micro_inr is null or reported_micro_inr >= 0),
  unit_count integer not null default 0 check (unit_count >= 0),
  output_unit_count integer not null default 0 check (output_unit_count >= 0),
  status text not null check (status in ('reserved', 'dispatched', 'succeeded', 'failed', 'unknown_outcome', 'expired', 'blocked')),
  reconciliation_state text not null default 'pending'
    check (reconciliation_state in ('not_needed', 'pending', 'reconciled', 'mismatch')),
  result_label text not null default 'local_rules'
    check (result_label in ('local_rules', 'simulated_result', 'live_result', 'reused_result', 'unavailable', 'failed')),
  safe_result_json jsonb
    check (safe_result_json is null or (jsonb_typeof(safe_result_json) = 'object' and octet_length(safe_result_json::text) <= 8000)),
  polls_used integer not null default 0 check (polls_used between 0 and 10),
  result_reads_used integer not null default 0 check (result_reads_used between 0 and 1),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  safe_error_code text check (safe_error_code is null or char_length(safe_error_code) <= 64),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists provider_reservations_user_idx
  on private.provider_reservations(user_id, created_at desc);

create table if not exists private.provider_attempt_events (
  id bigserial primary key,
  reservation_id uuid not null references private.provider_reservations(id),
  event_kind text not null
    check (event_kind in ('reserved', 'dispatch_started', 'poll', 'result_read', 'succeeded', 'failed', 'unknown_outcome', 'reused', 'expired', 'blocked', 'reconciled')),
  http_status integer,
  duration_ms integer,
  safe_error_code text,
  detail_json jsonb not null default '{}'::jsonb
    check (jsonb_typeof(detail_json) = 'object' and octet_length(detail_json::text) <= 2000),
  created_at timestamptz not null default now()
);

create index if not exists provider_attempt_events_res_idx
  on private.provider_attempt_events(reservation_id, id asc);

create or replace function private.block_provider_event_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'IMMUTABLE_LEDGER: provider_attempt_events rows cannot be modified or deleted.';
end;
$$;

drop trigger if exists trg_provider_attempt_events_immutable on private.provider_attempt_events;
create trigger trg_provider_attempt_events_immutable
  before update or delete on private.provider_attempt_events
  for each row execute function private.block_provider_event_mutation();

create table if not exists private.provider_doc_jobs (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid not null unique references private.provider_reservations(id),
  shop_org_id uuid not null references public.shops(organization_id),
  document_id uuid references public.supplier_documents(id),
  input_fingerprint text not null check (char_length(input_fingerprint) = 64),
  extraction_version text not null default 'basic-v1',
  provider_job_id text check (provider_job_id is null or provider_job_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  status text not null check (status in ('pending', 'submitted', 'polling', 'completed', 'failed', 'timed_out', 'poll_limit_reached')),
  polls_used integer not null default 0 check (polls_used between 0 and 10),
  result_reads_used integer not null default 0 check (result_reads_used between 0 and 1),
  deadline_at timestamptz not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Revoke ALL direct client access to private provider tables.
revoke all on private.provider_trial_manifests from public, anon, authenticated;
revoke all on private.provider_reservations from public, anon, authenticated;
revoke all on private.provider_attempt_events from public, anon, authenticated;
revoke all on private.provider_doc_jobs from public, anon, authenticated;

-- Seed all 7 planning slots DISABLED by default (exact brief math: ₹2.828 est, ₹5.00 reserve ceiling).
insert into private.provider_trial_manifests (
  trial_id, slot_code, environment, enabled, stage, model,
  max_input_units, max_output_units, max_attempts, max_polls, max_result_reads,
  estimated_micro_inr, reserve_micro_inr, aggregate_cap_micro_inr
)
values
  ('plan-slot-a-stt',       'A',  'local', false, 'transcribe',       'saaras:v4',                12,   0, 1,  0, 0,   98000,  250000, 5000000),
  ('plan-slot-b1-105b',     'B1', 'local', false, 'interpret',        'sarvam-105b',            2000, 400, 1,  0, 0,   30000,  250000, 5000000),
  ('plan-slot-b2-tts',      'B2', 'local', false, 'speak',            'bulbul:v3',               100,   0, 1,  0, 0,  300000,  500000, 5000000),
  ('plan-slot-c1-doc-mr',   'C1', 'local', false, 'document_extract', 'doc-ai-extract-basic',      1,   0, 1, 10, 1, 1000000, 1500000, 5000000),
  ('plan-slot-c2-doc-en',   'C2', 'local', false, 'document_extract', 'doc-ai-extract-basic',      1,   0, 1, 10, 1, 1000000, 1500000, 5000000),
  ('plan-slot-d1-translate','D1', 'local', false, 'translate',        'mayura-translate-planned',100,   0, 1,  0, 0,  200000,  500000, 5000000),
  ('plan-slot-d2-translit', 'D2', 'local', false, 'transliterate',    'transliterate-planned',   100,   0, 1,  0, 0,  200000,  500000, 5000000)
on conflict (trial_id) do nothing;

-- Atomic server-side reservation. Commits BEFORE any outbound network request.
create or replace function public.reserve_provider_trial(
  p_trial_id text,
  p_operation_key text,
  p_workspace_org_id uuid default null,
  p_acting_mode text default 'personal',
  p_stage text default 'transcribe',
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
  v_total_reserved bigint := 0;
  v_res_id uuid;
  v_expires timestamptz;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if p_operation_key is null or char_length(trim(p_operation_key)) not between 8 and 160 then
    raise exception 'INVALID_INPUT: Valid operation key required.';
  end if;
  if p_input_digest is null or char_length(p_input_digest) <> 64 then
    raise exception 'INVALID_INPUT: SHA-256 input digest required.';
  end if;

  -- Serialize aggregate budget checks across concurrent workers without holding lock during HTTP.
  perform pg_advisory_xact_lock(70170001);

  -- 1. Check idempotent operation replay first
  select * into v_existing
  from private.provider_reservations
  where operation_key = p_operation_key
  for update;

  if found then
    if v_existing.user_id <> v_uid then
      raise exception 'FORBIDDEN: Operation belongs to another account.';
    end if;
    if v_existing.input_digest <> p_input_digest or v_existing.stage <> p_stage or v_existing.trial_id <> p_trial_id then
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
      'model', v_existing.model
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
  if p_workspace_org_id is not null and not private.is_org_member(p_workspace_org_id) then
    raise exception 'FORBIDDEN: Active membership required for workspace.';
  end if;
  if v_manifest.stage <> p_stage then
    raise exception 'STAGE_MISMATCH: Trial slot allows stage %, not %.', v_manifest.stage, p_stage;
  end if;
  if v_manifest.consumed is true then
    raise exception 'SLOT_CONSUMED: Trial slot % has already been consumed.', v_manifest.slot_code;
  end if;
  if p_unit_count < 0 or p_unit_count > v_manifest.max_input_units then
    raise exception 'LIMIT_EXCEEDED: Input units (%) exceed slot % cap (%).', p_unit_count, v_manifest.slot_code, v_manifest.max_input_units;
  end if;
  if p_output_unit_count < 0 or p_output_unit_count > v_manifest.max_output_units then
    raise exception 'LIMIT_EXCEEDED: Output units (%) exceed slot % cap (%).', p_output_unit_count, v_manifest.slot_code, v_manifest.max_output_units;
  end if;

  -- 3. Enforce aggregate ₹5.00 reserve ceiling across ALL active/consumed slots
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

create or replace function public.mark_provider_dispatch_started(p_reservation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
begin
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
    raise exception 'INVALID_TRANSITION: Reservation is already in state %.', v_row.status;
  end if;
  if v_row.expires_at <= now() then
    update private.provider_reservations set status = 'expired', updated_at = now() where id = p_reservation_id;
    insert into private.provider_attempt_events (reservation_id, event_kind) values (p_reservation_id, 'expired');
    raise exception 'TRIAL_EXPIRED: Reservation expired prior to dispatch.';
  end if;

  update private.provider_reservations
  set status = 'dispatched', updated_at = now()
  where id = p_reservation_id;

  insert into private.provider_attempt_events (reservation_id, event_kind)
  values (p_reservation_id, 'dispatch_started');

  return true;
end;
$$;

create or replace function public.record_provider_poll(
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
  else
    if v_row.result_reads_used >= v_manifest.max_result_reads then
      raise exception 'RESULT_READ_LIMIT_EXCEEDED: Maximum % result read reached.', v_manifest.max_result_reads;
    end if;
    update private.provider_reservations
    set result_reads_used = result_reads_used + 1, updated_at = now()
    where id = p_reservation_id
    returning polls_used, result_reads_used into v_row.polls_used, v_row.result_reads_used;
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
  if v_row.status in ('succeeded', 'unknown_outcome') then
    -- Preserve terminal/uncertain outcome immutably so it can never revert to unused!
    return jsonb_build_object('status', v_row.status, 'preserved', true);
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

create or replace function public.get_provider_dry_run_summary()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_slots jsonb;
  v_reservations jsonb;
  v_total_reserved bigint := 0;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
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

  select coalesce(sum(reserved_micro_inr), 0) into v_total_reserved
  from private.provider_reservations
  where user_id = v_uid and status in ('reserved', 'dispatched', 'succeeded', 'unknown_outcome');

  return jsonb_build_object(
    'aggregate_cap_micro_inr', 5000000,
    'total_reserved_micro_inr', v_total_reserved,
    'slots', v_slots,
    'reservations', v_reservations
  );
end;
$$;

revoke all on function public.reserve_provider_trial(text, text, uuid, text, text, text, integer, integer, uuid, integer) from public, anon;
grant execute on function public.reserve_provider_trial(text, text, uuid, text, text, text, integer, integer, uuid, integer) to authenticated;

revoke all on function public.mark_provider_dispatch_started(uuid) from public, anon;
grant execute on function public.mark_provider_dispatch_started(uuid) to authenticated;

revoke all on function public.record_provider_poll(uuid, text, integer, integer, text) from public, anon;
grant execute on function public.record_provider_poll(uuid, text, integer, integer, text) to authenticated;

revoke all on function public.finalize_provider_reservation(uuid, text, text, jsonb, integer, integer, text, bigint) from public, anon;
grant execute on function public.finalize_provider_reservation(uuid, text, text, jsonb, integer, integer, text, bigint) to authenticated;

revoke all on function public.get_provider_dry_run_summary() from public, anon;
grant execute on function public.get_provider_dry_run_summary() to authenticated;

notify pgrst, 'reload schema';
