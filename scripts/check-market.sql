-- Synthetic acceptance checks, rollback even on success. Run only on the isolated lab.
begin;
do $$
declare
 org_id uuid:='10000000-0000-4000-a000-000000000001';
 manager uuid:='00000000-0000-4000-a000-000000000011';
 buyer uuid:='00000000-0000-4000-a000-000000000001';
 s1 uuid; s2 uuid; meal uuid; result jsonb; k uuid:=gen_random_uuid(); prototype jsonb; item text;
begin
 perform set_config('request.jwt.claim.sub',manager::text,true);
 prototype:=jsonb_build_object('action','publish','org',org_id,'resource','Demo room','kind','stay','price',50000,'units',1);
 s1:=(public.capacity_command(gen_random_uuid(),prototype||jsonb_build_object('starts',now()+interval '2 days','ends',now()+interval '3 days'))->>'id')::uuid;
 s2:=(public.capacity_command(gen_random_uuid(),prototype||jsonb_build_object('starts',now()+interval '3 days','ends',now()+interval '4 days'))->>'id')::uuid;
 begin
  perform public.capacity_command(gen_random_uuid(),prototype||jsonb_build_object('starts',now()+interval '2 days','ends',now()+interval '4 days'));
  raise exception 'Overlap accepted';
 exception when sqlstate 'PT409' then null;
 end;
 foreach item in array array['service','transport','meal'] loop
  meal:=(public.capacity_command(gen_random_uuid(),prototype||jsonb_build_object('resource',item,'kind',item,'starts',now()+interval '2 days','ends',now()+interval '3 days'))->>'id')::uuid;
 end loop;
 perform set_config('request.jwt.claim.sub',buyer::text,true);
 begin
  perform public.capacity_command(gen_random_uuid(),jsonb_build_object('action','hold','slots',array[s1,meal],'units',1,'total',100000));
  raise exception 'Mixed resources accepted';
 exception when sqlstate 'PT422' then null;
 end;
 begin
  perform public.capacity_command(gen_random_uuid(),jsonb_build_object('action','hold','slots',array[s1,s2],'units',1,'total',1));
  raise exception 'Forged total accepted';
 exception when sqlstate 'PT409' then null;
 end;
 result:=public.capacity_command(k,jsonb_build_object('action','hold','slots',array[s1,s2],'units',1,'total',100000));
 if private.occupied(s1)<>1 or private.occupied(s2)<>1 then raise exception 'Missing room hold'; end if;
 begin
  perform public.capacity_command(gen_random_uuid(),jsonb_build_object('action','hold','slots',array[s2],'units',1,'total',50000));
  raise exception 'Second night oversold';
 exception when sqlstate 'PT409' then null;
 end;
 perform public.capacity_command(gen_random_uuid(),jsonb_build_object('action','cancel','id',result->>'id','version',1));
 if private.occupied(s1)<>0 or private.occupied(s2)<>0 then raise exception 'Leaked capacity'; end if;
 -- Simulate passing a deadline without slowing the suite or changing the host clock.
 foreach item in array array['complete','no_show'] loop
  result:=public.capacity_command(gen_random_uuid(),jsonb_build_object('action','hold','slots',array[meal],'units',1,'total',50000));
  result:=public.capacity_command(gen_random_uuid(),jsonb_build_object('action','confirm','id',result->>'id','version',1));
  update private.capacity_windows set cutoff=now()-interval '1 day' where id=meal;
  begin
   perform public.capacity_command(gen_random_uuid(),jsonb_build_object('action','cancel','id',result->>'id','version',2));
   raise exception 'Late cancellation accepted';
  exception when sqlstate 'PT409' then null;
  end;
  perform set_config('request.jwt.claim.sub',manager::text,true);
  begin
   perform public.capacity_command(gen_random_uuid(),jsonb_build_object('action',item,'id',result->>'id','version',2));
   raise exception 'Early completion or no-show accepted';
  exception when sqlstate 'PT409' then null;
  end;
  update private.capacity_windows set starts=now()-interval '3 hours',ends=now()-interval '1 hour' where id=meal;
  result:=public.capacity_command(gen_random_uuid(),jsonb_build_object('action',item,'id',result->>'id','version',2));
  if result->>'status' not in ('completed','no_show') or private.occupied(meal)<>0 then raise exception 'Unexpected terminal state'; end if;
  update private.capacity_windows set starts=now()+interval '2 days',ends=now()+interval '3 days',cutoff=now()+interval '1 day' where id=meal;
  perform set_config('request.jwt.claim.sub',buyer::text,true);
 end loop;
 begin
  perform public.market_health(org_id);
  raise exception 'Manager metrics exposed';
 exception when insufficient_privilege then null;
 end;
 insert into private.workspace_limits values(org_id,'team',1000,now()+interval '1 day');
 insert into private.provider_reservations(operation_key,trial_id,slot_code,user_id,workspace_org_id,acting_mode,stage,model,input_digest,reserved_micro_inr,estimated_micro_inr,status,expires_at)
 values('lab-first-command','plan-slot-b1-105b','B1',manager,org_id,'sell_retail','interpret','test',repeat('a',64),750,600,'unknown_outcome',now()+interval '1 day');
 begin
  insert into private.provider_reservations(operation_key,trial_id,slot_code,user_id,workspace_org_id,acting_mode,stage,model,input_digest,reserved_micro_inr,estimated_micro_inr,status,expires_at)
  values('lab-next-command','plan-slot-a-stt','A',manager,org_id,'sell_retail','transcribe','test',repeat('b',64),500,500,'reserved',now()+interval '1 day');
  raise exception 'Budget overrun';
 exception when sqlstate 'PT429' then null;
 end;
 if private.workspace_usage(org_id)<>750 then raise exception 'Uncertain dispatch lost its reserve'; end if;
 update private.workspace_limits set plan='starter',monthly_micro_inr=0 where org=org_id;
 perform set_config('request.jwt.claim.sub',manager::text,true);
 if public.market_health(org_id)->>'plan'<>'starter' then raise exception 'Failed downgrade'; end if;
 raise notice 'PASS · contiguous stays, schedule conflicts, price integrity, meal, appointment, transport, workspace quota and downgrade';
end $$;
rollback;

-- Run these as PostgREST's signed-in role so tests exercise the real RLS paths.
begin;
set local role authenticated;
do $$
declare
  buyer text := '00000000-0000-4000-a000-000000000001';
  manager text := '00000000-0000-4000-a000-000000000011';
  args jsonb := '{"org":"10000000-0000-4000-a000-000000000001"}';
  snapshot jsonb;
begin
  if has_function_privilege('anon','public.market_snapshot(text,jsonb)','execute')
    or has_function_privilege('anon','public.buyer_recent_orders()','execute') then
    raise exception 'Unsigned snapshot access';
  end if;
  perform set_config('request.jwt.claim.sub',buyer,true);
  snapshot := public.market_snapshot('buyer',jsonb_build_object('actor',manager));
  if snapshot->>'actor' is distinct from buyer or jsonb_array_length(snapshot#>'{page,items}') not between 1 and 24
    or exists(select from jsonb_array_elements(snapshot#>'{page,orders}') item
       where not exists(select from public.orders o where o.id=(item->>'id')::uuid and o.buyer_user_id=auth.uid()))
    then raise exception 'Incorrect buyer snapshot'; end if;
  if public.market_snapshot('bookings',args)->'page' is distinct from '{}'::jsonb then
    raise exception 'Personal user accessed a manager board';
  end if;
  if public.market_snapshot('activity','{"scope":"invalid"}')->'page' is distinct from public.activity_window()
    then raise exception 'Invalid scope did not fall back to all accessible activity'; end if;
  if public.pack_page(p_query=>'vahi')->'items' is distinct from public.discover_packs(p_query=>'vahi')->'items'
    then raise exception 'Alias lookup changed'; end if;
  perform set_config('request.jwt.claim.sub',manager,true);
  snapshot := public.market_snapshot('bookings',args);
  if snapshot->>'actor' is distinct from manager or snapshot#>>'{page,health,plan}' is null
    or snapshot#>'{page,board,windows}' is null then raise exception 'Manager snapshot missing'; end if;
  raise notice 'PASS · market snapshot permissions, actor binding, paging, scope and alias parity';
end $$;
rollback;

begin;
do $$
begin
  if exists(select from pg_proc p where p.pronamespace='private'::regnamespace
    and (p.prorettype='trigger'::regtype or p.proname in ('store_idempotency','check_idempotency','emit_broadcast'))
    and has_function_privilege('authenticated',p.oid,'execute')) then
    raise exception 'Private implementation executable';
  end if;
  if exists(select from pg_proc p where p.pronamespace='public'::regnamespace and p.prosecdef
    and p.oid <> 'public.workspace_brief(uuid,text)'::regprocedure and has_function_privilege('anon',p.oid,'execute'))
    then raise exception 'Unexpected unsigned privileged entry point'; end if;
  perform set_config('request.jwt.claims','{"role":"authenticated","is_anonymous":true,"sub":"00000000-0000-4000-a000-000000000001"}',true);
  begin
    insert into public.orders default values;
    raise exception 'Guest order accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.service_enquiries default values;
    raise exception 'Guest service enquiry accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.availability_enquiries default values;
    raise exception 'Guest enquiry accepted';
  exception when insufficient_privilege then null;
  end;
end $$;
set local role authenticated;
do $$
begin
  if jsonb_array_length(public.market_snapshot('buyer')#>'{page,items}')=0 then
    raise exception 'Guest catalogue unavailable'; end if;
  if exists(select from public.stock_balances) or exists(select from public.memberships) then
    raise exception 'Guest workspace exposure'; end if;
  raise notice 'PASS · guest catalogue, transaction guards and privileged grants';
end $$;
rollback;
