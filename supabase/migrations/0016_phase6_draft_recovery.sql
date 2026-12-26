-- SAMATVA Phase 6 Draft Recovery Hardening (Forward Migration 0016)
-- Strictly additive. Keeps migrations 0001–0015 and existing records untouched.
-- Rejects unversioned updates (p_expected_revision IS NULL) on existing request_drafts rows
-- so a failed conflict read can never silently overwrite an unseen revision.
-- New drafts (p_draft_id IS NULL) continue creating at revision 1 without an expected revision.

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
    if p_expected_revision is null then
      raise exception 'STALE_VERSION: Expected revision is required when updating an existing draft.';
    end if;

    select revision into v_rev
    from public.request_drafts
    where id = p_draft_id and user_id = v_uid
    for update;

    if not found then
      raise exception 'NOT_FOUND: Draft unavailable.';
    end if;
    if v_rev <> p_expected_revision then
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

notify pgrst, 'reload schema';
