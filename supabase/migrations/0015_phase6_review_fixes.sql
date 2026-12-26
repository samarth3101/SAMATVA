-- SAMATVA Phase 6 Independent Review Fixes (Forward Migration 0015)
-- Strictly additive. Keeps migrations 0001–0014 and existing records untouched.
-- 1. Service enquiry idempotency (`idempotency_key` + `request_payload_hash` + atomic unique index)
--    so retries/dropped responses return the original enquiry and conflicting reuse fails cleanly.
-- 2. Monotonic preference ordering (`profiles.preference_version` + `p_client_seq`) so delayed
--    out-of-order workspace or language preference saves can never overwrite a newer choice.

alter table public.service_enquiries
  add column if not exists idempotency_key text
    check (idempotency_key is null or char_length(idempotency_key) between 4 and 128),
  add column if not exists request_payload_hash text;

create unique index if not exists service_enquiries_buyer_idem_idx
  on public.service_enquiries (buyer_user_id, idempotency_key)
  where idempotency_key is not null;

drop function if exists public.create_service_enquiry(uuid, date, text, text);

create or replace function public.create_service_enquiry(
  p_service_listing_id uuid,
  p_requested_date date,
  p_service_area text,
  p_scope_note text default '',
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_svc record;
  v_id uuid;
  v_num bigint;
  v_status text;
  v_clean_area text := left(trim(coalesce(p_service_area, '')), 120);
  v_clean_scope text := left(trim(coalesce(p_scope_note, '')), 300);
  v_clean_key text := nullif(trim(coalesce(p_idempotency_key, '')), '');
  v_payload_hash text;
  v_existing record;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if v_clean_key is not null and char_length(v_clean_key) not between 4 and 128 then
    raise exception 'INVALID_INPUT: Invalid idempotency key.';
  end if;
  if char_length(v_clean_area) < 2 then
    raise exception 'INVALID_INPUT: Service area is required.';
  end if;

  select * into v_svc
  from public.service_listings
  where id = p_service_listing_id and active = true;
  if not found then
    raise exception 'NOT_FOUND: Service listing unavailable.';
  end if;

  if p_requested_date < private.business_date() then
    raise exception 'INVALID_INPUT: Requested date cannot be in the past.';
  end if;

  v_payload_hash := md5(
    p_service_listing_id::text || '|' ||
    p_requested_date::text || '|' ||
    lower(v_clean_area) || '|' ||
    lower(v_clean_scope)
  );

  if v_clean_key is not null then
    insert into public.service_enquiries (
      buyer_user_id, provider_org_id, service_listing_id,
      requested_date, service_area, scope_note, status,
      idempotency_key, request_payload_hash
    )
    values (
      v_uid, v_svc.provider_org_id, v_svc.id,
      p_requested_date, v_clean_area, v_clean_scope, 'open',
      v_clean_key, v_payload_hash
    )
    on conflict (buyer_user_id, idempotency_key) where idempotency_key is not null do nothing
    returning id, enquiry_number, status into v_id, v_num, v_status;

    if v_id is null then
      select id, enquiry_number, status, request_payload_hash
        into v_existing
      from public.service_enquiries
      where buyer_user_id = v_uid and idempotency_key = v_clean_key
      for share;

      if v_existing.request_payload_hash is distinct from v_payload_hash then
        raise exception 'IDEMPOTENCY_PAYLOAD_MISMATCH: This send key was already used with different service details. Review and try again.';
      end if;

      return jsonb_build_object(
        'enquiry_id', v_existing.id,
        'enquiry_number', v_existing.enquiry_number,
        'status', v_existing.status,
        'idempotent_replay', true
      );
    end if;
  else
    insert into public.service_enquiries (
      buyer_user_id, provider_org_id, service_listing_id,
      requested_date, service_area, scope_note, status
    )
    values (
      v_uid, v_svc.provider_org_id, v_svc.id,
      p_requested_date, v_clean_area, v_clean_scope, 'open'
    )
    returning id, enquiry_number, status into v_id, v_num, v_status;
  end if;

  perform private.emit_broadcast(
    'shop:' || v_svc.provider_org_id::text,
    'shop_changed',
    jsonb_build_object('entity', 'service_enquiry', 'id', v_id)
  );
  perform private.emit_broadcast(
    'buyer:' || v_uid::text,
    'buyer_changed',
    jsonb_build_object('entity', 'service_enquiry', 'id', v_id)
  );

  return jsonb_build_object(
    'enquiry_id', v_id,
    'enquiry_number', v_num,
    'status', v_status,
    'idempotent_replay', false
  );
end;
$$;

revoke all on function public.create_service_enquiry(uuid, date, text, text, text) from public, anon;
grant execute on function public.create_service_enquiry(uuid, date, text, text, text) to authenticated;

-- 2. Monotonic preference ordering so out-of-order delayed preference saves cannot regress state.
alter table public.profiles
  add column if not exists preference_version bigint not null default 0;

drop function if exists public.set_workspace_context(uuid, text, text);

create or replace function public.set_workspace_context(
  p_org_id uuid default null,
  p_acting_mode text default 'personal',
  p_language text default null,
  p_client_seq bigint default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_mode text := coalesce(p_acting_mode, 'personal');
  v_lang text := p_language;
  v_kind public.org_kind;
  v_caps text[];
  v_allowed boolean := false;
  v_cur_ver bigint;
  v_cur_org uuid;
  v_cur_mode text;
  v_cur_lang text;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;

  if v_mode not in ('personal', 'sell_retail', 'sell_wholesale', 'service_provider', 'procure') then
    raise exception 'INVALID_INPUT: Unsupported acting capability.';
  end if;

  if v_lang is not null and v_lang not in ('en-IN', 'hi-IN', 'mr-IN') then
    raise exception 'INVALID_INPUT: Unsupported language.';
  end if;

  select preference_version, last_workspace_id, last_acting_mode, preferred_language
    into v_cur_ver, v_cur_org, v_cur_mode, v_cur_lang
  from public.profiles
  where id = v_uid
  for update;

  if p_client_seq is not null and p_client_seq <= v_cur_ver then
    return jsonb_build_object(
      'last_workspace_id', v_cur_org,
      'last_acting_mode', v_cur_mode,
      'preferred_language', v_cur_lang,
      'preference_version', v_cur_ver,
      'stale_ignored', true
    );
  end if;

  if p_org_id is null then
    v_mode := 'personal';
  else
    select o.kind, coalesce(o.capabilities, array[]::text[])
      into v_kind, v_caps
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    where m.user_id = v_uid
      and m.organization_id = p_org_id
      and m.status = 'active';

    if not found then
      raise exception 'FORBIDDEN: Active membership required for this workspace.';
    end if;

    if v_mode = 'personal' then
      v_allowed := true;
    elsif v_mode = any(v_caps) then
      v_allowed := true;
    elsif v_kind = 'shop' and v_mode in ('sell_retail', 'procure') then
      v_allowed := true;
    elsif v_kind = 'supplier' and v_mode = 'sell_wholesale' then
      v_allowed := true;
    end if;

    if not v_allowed then
      raise exception 'FORBIDDEN: This workspace does not have the requested capability.';
    end if;
  end if;

  update public.profiles
  set
    last_workspace_id = p_org_id,
    last_acting_mode = v_mode,
    preferred_language = coalesce(v_lang, preferred_language),
    preference_version = greatest(v_cur_ver + 1, coalesce(p_client_seq, v_cur_ver + 1)),
    updated_at = now()
  where id = v_uid
  returning last_workspace_id, last_acting_mode, preferred_language, preference_version
    into v_cur_org, v_cur_mode, v_cur_lang, v_cur_ver;

  return jsonb_build_object(
    'last_workspace_id', v_cur_org,
    'last_acting_mode', v_cur_mode,
    'preferred_language', v_cur_lang,
    'preference_version', v_cur_ver,
    'stale_ignored', false
  );
end;
$$;

revoke all on function public.set_workspace_context(uuid, text, text, bigint) from public, anon;
grant execute on function public.set_workspace_context(uuid, text, text, bigint) to authenticated;

notify pgrst, 'reload schema';
