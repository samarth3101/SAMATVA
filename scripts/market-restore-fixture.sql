-- Populated backup check in the disposable acceptance cluster, before its final reset.
do $$
declare wid uuid; b jsonb;
begin
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-a000-000000000011',true);
 wid:=(public.capacity_command(gen_random_uuid(),jsonb_build_object(
 'action','publish','org','10000000-0000-4000-a000-000000000001','resource','Restore fixture',
 'kind','service','units',2,'price',65000,'starts',now()+interval '3 days','ends',now()+interval '73 hours'))->>'id')::uuid;
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-a000-000000000001',true);
 b:=public.capacity_command(gen_random_uuid(),jsonb_build_object('action','hold','slots',array[wid],'units',1,'total',65000));
 perform private.market_tick();
 perform public.capacity_command(gen_random_uuid(),jsonb_build_object('action','confirm','id',b->>'id','version',1));
end $$;
