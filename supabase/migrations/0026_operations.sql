-- Manager-only operational views and operator-set limits. No billing or external dispatch.
create table private.workspace_limits (
 org uuid primary key references public.organizations, plan text not null default 'starter' check(plan in ('starter','team')),
 monthly_micro_inr bigint not null default 0 check(monthly_micro_inr>=0),
 until_at timestamptz not null, check(plan='team' or monthly_micro_inr=0)
);
create index provider_month on private.provider_reservations(workspace_org_id,created_at);
create function private.workspace_usage(p_org uuid) returns bigint language sql stable set search_path='' as $$
 select coalesce(sum(case when status='succeeded' and reported_micro_inr is not null then reported_micro_inr
  else reserved_micro_inr end),0)::bigint from private.provider_reservations where workspace_org_id=p_org
 and created_at>=date_trunc('month',now(),'UTC') and status not in ('expired','blocked')
$$;
create function private.workspace_budget() returns trigger language plpgsql set search_path='' as $$
declare policy private.workspace_limits;
begin
 if new.workspace_org_id is null then return new; end if;
 select * into policy from private.workspace_limits where org=new.workspace_org_id for update;
 -- Unenrolled organisations remain governed by the existing operator-only trial gate.
 if not found then return new; end if;
 if policy.plan<>'team' or policy.until_at<=now() or
    private.workspace_usage(policy.org)+new.reserved_micro_inr>policy.monthly_micro_inr then
  raise exception 'Workspace limit reached' using errcode='PT429';
 end if;
 return new;
end $$;
create trigger check_workspace_budget before insert on private.provider_reservations for each row execute function private.workspace_budget();

-- One delivery per event. Lease acquisition can be committed independently of the consumer.
create table private.booking_updates (
 event_id bigint primary key references private.market_events(id), booking uuid not null references private.capacity_bookings,
 version int not null, state text not null, created timestamptz not null default now()
);
create index updates_by_booking on private.booking_updates(booking,version desc);
create table private.recovery_log (
 id bigint generated always as identity primary key, actor uuid not null, org uuid not null, event_id bigint not null,
 occurred timestamptz not null default now()
);
revoke all on private.workspace_limits,private.booking_updates,private.recovery_log from public,anon,authenticated;
create function private.take_events(p_size int) returns setof private.market_events language plpgsql set search_path='' as $$
begin
 update private.market_events set failed=true,lease=null where id in (
  select id from private.market_events where delivered is null and not failed and ready<=now() and attempts>=5
  order by ready,id limit 100 for update skip locked);
 return query
 with batch as (select id from private.market_events where delivered is null and not failed and ready<=now() and attempts<5
  order by ready,id limit least(100,greatest(1,p_size)) for update skip locked)
 update private.market_events e set lease=gen_random_uuid(),attempts=e.attempts+1,
  ready=clock_timestamp()+interval '45 seconds' from batch where batch.id=e.id returning e.*;
end $$;
create function private.finish_event(p_id bigint,p_lease uuid,p_ok boolean) returns boolean language plpgsql set search_path='' as $$
declare e private.market_events;
begin
 select * into e from private.market_events where id=p_id and lease=p_lease and ready>clock_timestamp() and delivered is null for update;
 if not found then return false; end if;
 if p_ok then
  insert into private.booking_updates(event_id,booking,version,state) values(e.id,e.booking,e.version,e.state)
    on conflict(event_id) do nothing;
  update private.market_events set delivered=clock_timestamp(),lease=null where id=e.id;
 else
  update private.market_events set ready=clock_timestamp()+make_interval(secs=>power(2,e.attempts)+random()*3),
   failed=e.attempts>=5,lease=null where id=e.id;
 end if;
 return true;
end $$;
create function private.market_tick(p_size int default 100) returns int language plpgsql set search_path='' as $$
declare e private.market_events; n int:=0;
begin
 update private.capacity_bookings set status='expired',version=version+1,updated=clock_timestamp() where id in (
  select id from private.capacity_bookings where status='held' and expires<=now() order by expires
  limit least(100,greatest(1,p_size)) for update skip locked);
 for e in select * from private.take_events(p_size) loop
  begin
   if private.finish_event(e.id,e.lease,true) then n:=n+1; end if;
  exception when others then
   perform private.finish_event(e.id,e.lease,false);
  end;
 end loop;
 return n;
end $$;
create function public.market_recover(p_org uuid,p_event bigint) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not private.has_org_role(p_org,array['owner','manager']::public.membership_role[]) then raise exception 'Manager required' using errcode='42501'; end if;
 update private.market_events set failed=false,attempts=0,ready=now(),lease=null where id=p_event and org=p_org and failed and delivered is null;
 if not found then return false; end if;
 insert into private.recovery_log(actor,org,event_id) values(auth.uid(),p_org,p_event);
 return true;
end $$;
create index org_market_events on private.market_events(org,created) where delivered is null;
create index open_claims_ops on public.supplier_claims(shop_org_id,updated_at) where status<>'closed';
create index outstanding_orders_ops on public.orders(shop_org_id,updated_at) where status in ('Requested','NeedsConfirmation','Accepted','Ready');
create function public.market_health(p_org uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare policy private.workspace_limits; usage_total bigint;
begin
 if auth.uid() is null or not private.has_org_role(p_org,array['owner','manager']::public.membership_role[])
 then raise exception 'Manager required' using errcode='42501'; end if;
 select * into policy from private.workspace_limits where org=p_org and until_at>now();
 usage_total:=private.workspace_usage(p_org);
 return jsonb_build_object(
 'plan',coalesce(policy.plan,'starter'),'limit',coalesce(policy.monthly_micro_inr,0),'usage',usage_total,
 'unconfirmed',(select count(*) from private.provider_reservations where workspace_org_id=p_org and status='unknown_outcome'),
 'stuck',(select count(*) from public.orders where shop_org_id=p_org and status in ('Requested','NeedsConfirmation','Accepted','Ready') and updated_at<now()-interval '24 hours'),
 'receipts',(select count(*) from public.purchase_orders where shop_org_id=p_org and status in ('issued','partially_received')),
 'claims',(select count(*) from public.supplier_claims where shop_org_id=p_org and status<>'closed'),
 'pending',(select count(*) from private.market_events where org=p_org and delivered is null),
 'oldest',(select min(created) from private.market_events where org=p_org and delivered is null),
 'failed',coalesce((select jsonb_agg(to_jsonb(e)) from (select id::text,state,created from private.market_events
 where org=p_org and failed and delivered is null order by created,id limit 20) e),'[]'));
end $$;
create function public.booking_history(p_id uuid) returns table(version int,state text,occurred timestamptz)
language sql security definer stable set search_path='' as $$
 select u.version,u.state,e.created from private.booking_updates u join private.market_events e on e.id=u.event_id
 join private.capacity_bookings b on b.id=u.booking
 where b.id=p_id and (b.buyer=auth.uid() or private.has_org_role(b.org,array['owner','manager']::public.membership_role[]))
 order by u.version
$$;
revoke all on function private.workspace_usage(uuid),private.workspace_budget(),private.take_events(int),
 private.finish_event(bigint,uuid,boolean),private.market_tick(int),public.market_health(uuid),public.market_recover(uuid,bigint),
 public.booking_history(uuid) from public,anon,authenticated;
grant execute on function public.market_health(uuid),public.market_recover(uuid,bigint),public.booking_history(uuid) to authenticated;
