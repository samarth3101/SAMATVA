-- Providers publish non-overlapping capacity windows. One booking may consume
-- several consecutive room nights. Existing stock and PO ledgers remain separate.
create table private.capacity_windows (
 id uuid primary key default gen_random_uuid(), org uuid not null references public.organizations,
 kind text not null check(kind in ('stay','meal','service','transport')),
 resource text not null check(length(resource) between 2 and 72),
 starts timestamptz not null, ends timestamptz not null, cutoff timestamptz not null,
 units int not null check(units between 1 and 10000), price int not null check(price between 0 and 100000000),
 closed boolean not null default false, check(ends>starts and ends<=starts+interval '31 days' and cutoff<=starts)
);
create index window_lookup on private.capacity_windows(org,kind,lower(resource),starts);
create index upcoming_windows on private.capacity_windows(starts,id) where not closed;
create table private.capacity_bookings(
 id uuid primary key default gen_random_uuid(), org uuid not null references public.organizations, buyer uuid not null references auth.users,
 units int not null check(units>0), total bigint not null, expires timestamptz not null,
 status text not null check(status in ('held','confirmed','cancelled','expired','completed','no_show')),
 version int not null default 1, updated timestamptz not null default now()
);
create index buyer_bookings on private.capacity_bookings(buyer,(status in ('held','confirmed')) desc,updated desc,id desc);
create index provider_bookings on private.capacity_bookings(org,(status in ('held','confirmed')) desc,updated desc,id desc);
create index stale_bookings on private.capacity_bookings(expires) where status='held';
create table private.capacity_lines(
 booking uuid references private.capacity_bookings, slot uuid references private.capacity_windows,
 primary key(booking,slot)
);
create index slot_occupancy on private.capacity_lines(slot,booking);
create table private.market_commands(
 actor uuid not null, op uuid not null, manager_org uuid references public.organizations, payload jsonb not null, result jsonb not null,
 created timestamptz not null default now(), primary key(actor,op)
);
create table private.market_events(
 id bigint generated always as identity primary key, org uuid not null, booking uuid not null, version int not null,
 state text not null, created timestamptz not null default now(), ready timestamptz not null default now(),
 lease uuid, attempts int not null default 0, delivered timestamptz, failed boolean not null default false,
 unique(booking,version)
);
create index ready_events on private.market_events(ready,id) where delivered is null and not failed;
revoke all on private.capacity_windows,private.capacity_bookings,private.capacity_lines,private.market_commands,private.market_events from public,anon,authenticated;
create function private.booking_event() returns trigger language plpgsql set search_path='' as $$
begin
 insert into private.market_events(org,booking,version,state) values(new.org,new.id,new.version,new.status);
 return new;
end $$;
create trigger capacity_changed after insert or update on private.capacity_bookings for each row execute function private.booking_event();
create function private.occupied(p_slot uuid) returns bigint language sql stable set search_path='' as $$
 select coalesce(sum(b.units),0) from private.capacity_lines l join private.capacity_bookings b on b.id=l.booking
 where l.slot=p_slot and (b.status='confirmed' or (b.status='held' and b.expires>statement_timestamp()))
$$;

create function public.capacity_command(p_op uuid,p_body jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 actor_id uuid:=auth.uid(); action text:=p_body->>'action'; saved private.market_commands;
 w private.capacity_windows; b private.capacity_bookings; first_slot private.capacity_windows;
 ids uuid[]; n int:=0; until_time timestamptz; charge bigint:=0; result_json jsonb;
 org_id uuid; manager boolean; qty int; last_end timestamptz;
begin
 if actor_id is null or p_op is null or p_body is null or length(p_body::text)>4096 or
   coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception 'Sign in required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(actor_id::text,55));
 select * into saved from private.market_commands where actor=actor_id and op=p_op;
 if found then
   if saved.payload<>p_body then raise exception 'Operation key reused' using errcode='PT409'; end if;
   if saved.manager_org is not null and not private.has_org_role(saved.manager_org,array['owner','manager']::public.membership_role[])
    then raise exception 'Manager required' using errcode='42501'; end if;
   return saved.result;
 end if;
 if action='publish' then
  org_id:=(p_body->>'org')::uuid;
  if not private.has_org_role(org_id,array['owner','manager']::public.membership_role[]) then raise exception 'Manager required' using errcode='42501'; end if;
  w.starts:=(p_body->>'starts')::timestamptz; w.ends:=(p_body->>'ends')::timestamptz;
  w.resource:=trim(p_body->>'resource'); w.kind:=p_body->>'kind';
  if w.starts<=clock_timestamp() or w.ends>now()+interval '2 years' then raise exception 'Invalid dates' using errcode='PT422'; end if;
  perform pg_advisory_xact_lock(hashtextextended(org_id::text||lower(w.resource),54));
  if exists(select 1 from private.capacity_windows t where t.org=org_id and lower(t.resource)=lower(w.resource)
     and not t.closed and t.starts<w.ends and t.ends>w.starts) then raise exception 'Overlapping schedule' using errcode='PT409'; end if;
  insert into private.capacity_windows(org,kind,resource,starts,ends,cutoff,units,price)
  values(org_id,w.kind,w.resource,w.starts,w.ends,coalesce((p_body->>'cutoff')::timestamptz,w.starts),
   (p_body->>'units')::int,(p_body->>'price')::int) returning * into w;
  result_json:=jsonb_build_object('id',w.id,'status','published');
 elsif action='close' then
  select * into w from private.capacity_windows where id=(p_body->>'id')::uuid for update;
  if not found or not private.has_org_role(w.org,array['owner','manager']::public.membership_role[]) then raise exception 'Manager required' using errcode='42501'; end if;
  org_id:=w.org;
  if private.occupied(w.id)>0 then raise exception 'Resolve open bookings first' using errcode='PT409'; end if;
  update private.capacity_windows set closed=true where id=w.id;
  result_json:=jsonb_build_object('id',w.id,'status','closed');
 elsif action='hold' then
  qty:=(p_body->>'units')::int;
  ids:=array(select value::uuid from jsonb_array_elements_text(p_body->'slots'));
  if cardinality(ids) not between 1 and 31 or qty is null or qty not between 1 and 100 then raise exception 'Invalid selection' using errcode='PT422'; end if;
  if (select count(*) from private.capacity_bookings where buyer=actor_id and status='held' and expires>now())>=5
    then raise exception 'Too many active holds' using errcode='PT429'; end if;
  for w in select * from private.capacity_windows where id=any(ids) order by starts,id for update loop
   n:=n+1;
   if n=1 then
    first_slot:=w;
    perform 1 from public.organizations where id=w.org and is_active for share;
    if not found then raise exception 'Provider unavailable' using errcode='PT409'; end if;
   elsif w.org<>first_slot.org or w.kind<>'stay' or first_slot.kind<>'stay' or lower(w.resource)<>lower(first_slot.resource) or w.starts<>last_end
     then raise exception 'Select consecutive windows of one stay' using errcode='PT422'; end if;
   if w.closed or w.starts<=clock_timestamp() or private.occupied(w.id)+qty>w.units
    then raise exception 'Capacity unavailable' using errcode='PT409'; end if;
   last_end:=w.ends; charge:=charge+w.price::bigint*qty;
  end loop;
  if n<>cardinality(ids) or charge is distinct from (p_body->>'total')::bigint then raise exception 'Review selection and total' using errcode='PT409'; end if;
  until_time:=least(clock_timestamp()+interval '5 minutes',first_slot.starts);
  insert into private.capacity_bookings(org,buyer,units,total,expires,status)
   values(first_slot.org,actor_id,qty,charge,until_time,'held') returning * into b;
  insert into private.capacity_lines select b.id,unnest(ids);
 else
  select * into b from private.capacity_bookings where id=(p_body->>'id')::uuid for update;
  if not found then raise exception 'Booking unavailable' using errcode='42501'; end if;
  manager:=private.has_org_role(b.org,array['owner','manager']::public.membership_role[]);
  if actor_id<>b.buyer and not manager then raise exception 'Booking unavailable' using errcode='42501'; end if;
  if actor_id<>b.buyer or action in ('no_show','complete') then org_id:=b.org; end if;
  if b.version is distinct from (p_body->>'version')::int then raise exception 'Reload current booking' using errcode='PT409'; end if;
  -- A confirmation crossing expiry must serialize with a replacement hold or
  -- closure. Recheck the clock only after taking the same ordered slot locks.
  if action='confirm' and b.status='held' then
   perform 1 from public.organizations where id=b.org and is_active for share;
   if not found then raise exception 'Provider unavailable' using errcode='PT409'; end if;
   perform 1 from private.capacity_windows cw join private.capacity_lines cl on cl.slot=cw.id
    where cl.booking=b.id order by cw.starts,cw.id for update of cw;
  end if;
  select min(s.cutoff),min(s.starts),max(s.ends) into until_time,w.starts,w.ends from private.capacity_lines l
    join private.capacity_windows s on s.id=l.slot where l.booking=b.id;
  if b.status='held' and b.expires<=clock_timestamp() then b.status:='expired';
  elsif action='confirm' and actor_id=b.buyer and b.status='held' then b.status:='confirmed';
  elsif action='cancel' and (b.status='held' or (b.status='confirmed' and (manager or clock_timestamp()<until_time))) then b.status:='cancelled';
  elsif manager and b.status='confirmed' and action='complete' and w.ends<=now() then b.status:='completed';
  elsif manager and b.status='confirmed' and action='no_show' and w.starts<=now() then b.status:='no_show';
  else raise exception 'Booking transition unavailable' using errcode='PT409'; end if;
  update private.capacity_bookings set status=b.status,version=version+1,updated=clock_timestamp() where id=b.id returning * into b;
 end if;
 result_json:=coalesce(result_json,jsonb_build_object('id',b.id,'status',b.status,'version',b.version,'total',b.total,'expires',b.expires));
 if org_id is not null then
  -- Recheck membership after any lock waits, rolling the command back if it changed.
  perform 1 from public.memberships m join public.organizations o on o.id=m.organization_id
   where m.user_id=actor_id and m.organization_id=org_id and m.status='active'
    and m.role in ('owner','manager') and o.is_active for share of m,o;
  if not found then raise exception 'Manager required' using errcode='42501'; end if;
 end if;
 insert into private.market_commands(actor,op,manager_org,payload,result) values(actor_id,p_op,org_id,p_body,result_json);
 return result_json;
end $$;

create function public.capacity_board(p_org uuid default null,p_after timestamptz default null,p_cursor uuid default null,
 p_open boolean default null,p_updated timestamptz default null,p_booking uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or (p_org is not null and not private.has_org_role(p_org,array['owner','manager']::public.membership_role[]))
 then raise exception 'Workspace unavailable' using errcode='42501'; end if;
 return jsonb_build_object('windows',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
 select w.*,o.name provider,w.units-private.occupied(w.id) available from private.capacity_windows w
 join public.organizations o on o.id=w.org where o.is_active and not w.closed and w.starts>now() and (p_org is null or p_org=w.org)
 and (p_after is null or (w.starts,w.id)>(p_after,p_cursor)) order by w.starts,w.id limit 40) x),
 'bookings',(
 with page as materialized (
  select b.id,b.org,b.units,b.total,b.version,b.expires,b.updated,b.status in ('held','confirmed') as live,
   case when b.status='held' and b.expires<=now() then 'expired' else b.status end status
  from private.capacity_bookings b
  where (case when p_org is null then b.buyer=auth.uid() else b.org=p_org end)
   and (p_booking is null or (b.status in ('held','confirmed'),b.updated,b.id)<(p_open,p_updated,p_booking))
  order by live desc,b.updated desc,b.id desc limit 25
 )
 select coalesce(jsonb_agg(to_jsonb(x) order by x.live desc,x.updated desc,x.id desc),'[]') from (
  select p.*,d.*,o.name provider from page p join public.organizations o on o.id=p.org
  cross join lateral (
   select min(w.starts) starts,max(w.ends) ends,min(w.cutoff) cutoff,min(w.resource) resource
   from private.capacity_lines l join private.capacity_windows w on w.id=l.slot where l.booking=p.id
  ) d
 ) x));
end $$;
revoke execute on function public.capacity_board(uuid,timestamptz,uuid,boolean,timestamptz,uuid),public.capacity_command(uuid,jsonb),private.booking_event(),private.occupied(uuid) from public,anon,authenticated;
grant execute on function public.capacity_board(uuid,timestamptz,uuid,boolean,timestamptz,uuid),public.capacity_command(uuid,jsonb) to authenticated;
