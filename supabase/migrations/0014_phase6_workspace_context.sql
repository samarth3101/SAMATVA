-- SAMATVA Phase 6 Forward Migration (0014)
-- Strictly additive. Keeps migrations 0001–0013 and existing records untouched.
-- 1. Persists acting capability separately from organization (`profiles.last_acting_mode`)
--    so hybrid businesses remember e.g. "Kiran · Selling" vs "Kiran · Supplying".
-- 2. Adds `public.set_workspace_context` validating active membership, capability, and language.
-- 3. Adds owner-scoped `public.request_drafts` table + RPCs so multi-line requests move
--    across Home, Ask, Explore, and Market via opaque UUIDs instead of query strings or localStorage.

alter table public.profiles
  add column if not exists last_acting_mode text not null default 'personal'
  check (last_acting_mode in ('personal', 'sell_retail', 'sell_wholesale', 'service_provider', 'procure'));

create or replace function public.set_workspace_context(
  p_org_id uuid default null,
  p_acting_mode text default 'personal',
  p_language text default null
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
    updated_at = now()
  where id = v_uid;

  return jsonb_build_object(
    'last_workspace_id', p_org_id,
    'last_acting_mode', v_mode,
    'preferred_language', (select preferred_language from public.profiles where id = v_uid)
  );
end;
$$;

revoke all on function public.set_workspace_context(uuid, text, text) from public, anon;
grant execute on function public.set_workspace_context(uuid, text, text) to authenticated;

-- Private, owner-scoped multi-line request drafts (opaque ID only in URLs; zero cross-user access).
create table if not exists public.request_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_org_id uuid references public.organizations(id) on delete cascade,
  acting_mode text not null default 'personal'
    check (acting_mode in ('personal', 'sell_retail', 'sell_wholesale', 'service_provider', 'procure')),
  language text not null default 'en-IN'
    check (language in ('en-IN', 'hi-IN', 'mr-IN')),
  revision integer not null default 1 check (revision >= 1),
  draft_json jsonb not null
    check (jsonb_typeof(draft_json) = 'object' and octet_length(draft_json::text) <= 24000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists request_drafts_user_updated_idx
  on public.request_drafts(user_id, updated_at desc);

alter table public.request_drafts enable row level security;
revoke all on public.request_drafts from public, anon, authenticated;
grant select on public.request_drafts to authenticated;

drop policy if exists request_drafts_owner_select on public.request_drafts;
create policy request_drafts_owner_select on public.request_drafts
  for select to authenticated
  using (
    user_id = auth.uid()
    and (workspace_org_id is null or private.is_org_member(workspace_org_id))
  );

create or replace function public.save_request_draft(
  p_draft_id uuid default null,
  p_workspace_org_id uuid default null,
  p_acting_mode text default 'personal',
  p_language text default 'en-IN',
  p_draft_json jsonb default '{}'::jsonb,
  p_expected_revision integer default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_mode text := coalesce(p_acting_mode, 'personal');
  v_lang text := coalesce(p_language, 'en-IN');
  v_id uuid;
  v_rev integer;
  v_updated timestamptz;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if v_mode not in ('personal', 'sell_retail', 'sell_wholesale', 'service_provider', 'procure') then
    raise exception 'INVALID_INPUT: Unsupported acting capability.';
  end if;
  if v_lang not in ('en-IN', 'hi-IN', 'mr-IN') then
    raise exception 'INVALID_INPUT: Unsupported language.';
  end if;
  if p_draft_json is null or jsonb_typeof(p_draft_json) <> 'object' or octet_length(p_draft_json::text) > 24000 then
    raise exception 'INVALID_INPUT: Draft payload invalid or too large.';
  end if;
  if p_workspace_org_id is null then
    v_mode := 'personal';
  elsif not private.is_org_member(p_workspace_org_id) then
    raise exception 'FORBIDDEN: Active membership required for draft workspace.';
  end if;

  if p_draft_id is null then
    insert into public.request_drafts (user_id, workspace_org_id, acting_mode, language, revision, draft_json)
    values (v_uid, p_workspace_org_id, v_mode, v_lang, 1, p_draft_json)
    returning id, revision, updated_at into v_id, v_rev, v_updated;
  else
    select revision into v_rev
    from public.request_drafts
    where id = p_draft_id and user_id = v_uid
    for update;

    if not found then
      raise exception 'NOT_FOUND: Draft unavailable.';
    end if;
    if p_expected_revision is not null and v_rev <> p_expected_revision then
      raise exception 'STALE_VERSION: Draft was updated elsewhere. Refresh and retry.';
    end if;

    update public.request_drafts
    set
      workspace_org_id = p_workspace_org_id,
      acting_mode = v_mode,
      language = v_lang,
      draft_json = p_draft_json,
      revision = revision + 1,
      updated_at = now()
    where id = p_draft_id and user_id = v_uid
    returning id, revision, updated_at into v_id, v_rev, v_updated;
  end if;

  return jsonb_build_object('id', v_id, 'revision', v_rev, 'updated_at', v_updated);
end;
$$;

revoke all on function public.save_request_draft(uuid, uuid, text, text, jsonb, integer) from public, anon;
grant execute on function public.save_request_draft(uuid, uuid, text, text, jsonb, integer) to authenticated;

create or replace function public.delete_request_draft(p_draft_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_deleted integer := 0;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  delete from public.request_drafts where id = p_draft_id and user_id = v_uid;
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

revoke all on function public.delete_request_draft(uuid) from public, anon;
grant execute on function public.delete_request_draft(uuid) to authenticated;

notify pgrst, 'reload schema';
