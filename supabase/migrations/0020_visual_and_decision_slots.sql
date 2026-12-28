-- Additional single-use slots. 0018 still serializes ALL stages against the
-- same aggregate cap. No new budget, credentials, permissions or resets.
do $$
declare t text;
begin
  foreach t in array array['provider_trial_manifests','provider_reservations'] loop
    execute format('alter table private.%I drop constraint %I, drop constraint %I',
      t, t || '_slot_code_check', t || '_stage_check');
    execute format($sql$
      alter table private.%I add constraint %I check (
        (slot_code in ('A','B1','B2','C1','C2','D1','D2') and
          stage in ('transcribe','interpret','speak','document_extract','translate','transliterate'))
        or (slot_code in ('V1','V2') and stage='vision' and model='glm5.3-flash')
        or (slot_code='N1' and stage='dictate' and model='dictate-v1')
        or (slot_code='A1' and stage='conversation' and model='voice-agent')
        or (slot_code='S1' and stage='dubbing' and model='studio-dub')
        or (slot_code in ('P1','P2') and stage='decision' and model='sarvam-prism')
      )
    $sql$, t, t || '_stage_slot_check');
  end loop;
end $$;

-- One normalized image per vision slot, UTF-8 bytes for Prism. The two
-- merchant slots additionally require a specific workspace and acting role.
insert into private.provider_trial_manifests
  (trial_id, slot_code, stage, model, max_input_units, max_output_units,
   estimated_micro_inr, reserve_micro_inr, enabled)
values
  ('phase8-v1','V1','vision','glm5.3-flash',1,1200,120000,500000,false),
  ('phase8-v2','V2','vision','glm5.3-flash',1,1200,120000,500000,false),
  ('phase8-p1','P1','decision','sarvam-prism',4096,0,20000,100000,false),
  ('phase8-p2','P2','decision','sarvam-prism',4096,0,20000,100000,false),
  ('phase8-n1','N1','dictate','dictate-v1',12,0,100000,250000,false),
  ('phase8-a1','A1','conversation','voice-agent',60,0,3500000,4000000,false),
  ('phase8-s1','S1','dubbing','studio-dub',6,0,4000000,5000000,false);

-- Hide paid options before a user sends any image or wording. The atomic
-- reservation still rechecks membership, limits and consumption at dispatch.
create function public.provider_assist_ready(
  p_server_proof text, p_trial_id text, p_workspace uuid, p_mode text
) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.verify_provider_server_proof(p_server_proof);
  return exists (
    select 1 from private.provider_trial_manifests m
    where m.trial_id = p_trial_id
      and m.slot_code in ('V1','V2','P1','P2','N1','A1','S1')
      and m.enabled and not m.consumed and m.environment = 'production'
      and m.expires_at > now() and m.allowed_user_id = auth.uid()
      and m.allowed_workspace_org_id is not distinct from p_workspace
      and m.allowed_acting_mode = p_mode
      and private.user_can_act_in_mode(p_workspace, p_mode)
      and (m.slot_code not in ('V2','S1') or private.has_org_role(p_workspace, array['owner','manager']::public.membership_role[]))
      and m.reserve_micro_inr + (
        select coalesce(sum(r.reserved_micro_inr), 0)
        from private.provider_reservations r
        where r.status in ('reserved','dispatched','succeeded','unknown_outcome')
      ) <= m.aggregate_cap_micro_inr
  );
end;
$$;
revoke all on function public.provider_assist_ready(text,text,uuid,text) from public, anon;
grant execute on function public.provider_assist_ready(text,text,uuid,text) to authenticated;
