-- Fictional marketplace only. No shared identifiers with commercial stock, orders or billing.
-- Catalogue v1 uses immutable O/J listing IDs. Prices are reproduced from v1 on the server.
create table private.sample_orders (
  draft uuid primary key,
  buyer uuid not null references auth.users on delete cascade,
  items jsonb not null,
  method text not null check (method in ('pickup','delivery')),
  state text not null check (state in ('reserved','paid','dispatched','completed','cancelled','refunded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  catalog integer not null default 1
);
create index sample_buyer_recent on private.sample_orders (buyer,created_at desc);
create table private.sample_holds (
  draft uuid references private.sample_orders on delete cascade,
  listing text not null,
  packs integer not null check (packs between 1 and 48),
  until_at timestamptz not null,
  primary key (draft,listing)
);
create index sample_available on private.sample_holds (listing,until_at) include(packs);
create table private.sample_plans (
  buyer uuid primary key references auth.users on delete cascade,
  valid_until timestamptz not null,
  revision integer not null default 1
);
revoke all on private.sample_orders,private.sample_holds,private.sample_plans from public,anon,authenticated;

create function public.sample_activity(p_action text, p_draft uuid default null, p_items jsonb default null,
  p_method text default null, p_revision int default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  u uuid := auth.uid();
  t timestamptz;
  ord private.sample_orders;
  sub private.sample_plans;
  line record;
  idx integer;
  capacity integer;
  next_state text;
  result jsonb;
begin
  if u is null or (auth.jwt()->>'is_anonymous') is distinct from 'true' then
    raise exception 'Guest session required' using errcode='42501';
  end if;
  if p_action = 'availability' then
    if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>40
       or pg_column_size(p_items)>4096 then raise exception 'Invalid list'; end if;
    select coalesce(jsonb_object_agg(listing,taken),'{}'::jsonb) into result from (
      select listing,sum(packs) taken from private.sample_holds
      where listing in (select jsonb_array_elements_text(p_items)) and until_at>now() group by listing
    ) s;
    return result;
  end if;
  if p_action is distinct from 'list' then
    perform pg_advisory_xact_lock(3101,hashtext(u::text));
  end if;
  t:=clock_timestamp();
  select * into sub from private.sample_plans where buyer=u;
  if p_action in ('subscribe','unsubscribe') then
    if p_revision is distinct from coalesce(sub.revision,0) then raise exception 'Refresh plan'; end if;
    insert into private.sample_plans(buyer,valid_until)
    values (u,case when p_action='subscribe' then t+interval '30 days' else t end)
    on conflict(buyer) do update set valid_until=excluded.valid_until,revision=sub.revision+1
    returning * into sub;
  elsif p_action='reserve' then
    if p_method is null or p_method not in ('delivery','pickup') or
       jsonb_typeof(p_items) is distinct from 'object' or pg_column_size(p_items)>4096 or
       (select count(*) from jsonb_object_keys(p_items)) not between 1 and 10 or
       not exists(select from public.request_drafts where id=p_draft and user_id=u and workspace_org_id is null
         and draft_json#>>'{samChat,estimateOnly}'='true' and draft_json#>'{samChat,estimate,lines}' is not null)
       then raise exception 'Invalid estimate'; end if;
    select * into ord from private.sample_orders where draft=p_draft and buyer=u;
    if found then
      if ord.items<>p_items or ord.method<>p_method then raise exception 'Already reserved'; end if;
    else
      if (select count(*) from private.sample_orders where buyer=u) >= 50 or
         exists(select from private.sample_orders where buyer=u and state in ('reserved','paid','dispatched')
           and created_at+interval '15 minutes'>t) then raise exception 'Finish the active order first'; end if;
      insert into private.sample_orders(draft,buyer,items,method,state,created_at,updated_at)
        values(p_draft,u,p_items,p_method,'reserved',t,t);
      -- Always take locks in the same order across shoppers. No read/then-write race.
      for line in select key,value from jsonb_each(p_items) order by key loop
        if line.key !~ '^[OJ][1-9][0-9]{0,4}$' or jsonb_typeof(line.value)<>'number'
          or line.value::text !~ '^[1-9][0-9]{0,4}$' then raise exception 'Invalid line'; end if;
        idx:=substr(line.key,2)::int-1;
        if left(line.key,1)='J' then
          if idx>=500 or line.value::int>10000 then raise exception 'Invalid service'; end if;
          continue;
        end if;
        if idx>=30000 then raise exception 'Invalid listing'; end if;
        perform pg_advisory_xact_lock(3102,idx);
        capacity:=case when idx=0 then 18 when (idx%10000)/200 in (45,46) then 1
          else 1+((idx*37+(idx/10000)*7)%48) end;
        if line.value::int+(select coalesce(sum(packs),0) from private.sample_holds
          where listing=line.key and until_at>t)>capacity then raise exception 'Stock changed'; end if;
        insert into private.sample_holds values (p_draft,line.key,line.value::int,t+interval '15 minutes');
      end loop;
    end if;
  elsif p_action in ('pay','dispatch','complete','cancel') then
    select * into ord from private.sample_orders where draft=p_draft and buyer=u for update;
    if not found or t>=ord.created_at+interval '15 minutes' then raise exception 'Order unavailable'; end if;
    next_state:=case
      when p_action='pay' and ord.state='reserved' then 'paid'
      when p_action='dispatch' and ord.state='paid' and ord.method='delivery' then 'dispatched'
      when p_action='complete' and (ord.state='dispatched' or (ord.method='pickup' and ord.state='paid')) then 'completed'
      when p_action='cancel' and ord.state='paid' then 'refunded'
      when p_action='cancel' and ord.state='reserved' then 'cancelled' end;
    if next_state is null then raise exception 'Refresh order'; end if;
    update private.sample_orders set state=next_state,updated_at=t where draft=p_draft;
    if p_action='cancel' then delete from private.sample_holds where draft=p_draft; end if;
  elsif p_action is distinct from 'list' then raise exception 'Unknown action';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',draft,'items',items,'method',method,'catalog',catalog,'created',created_at,
    'until',created_at+interval '15 minutes',
    'state',case when created_at+interval '15 minutes'<=t then
      case state when 'reserved' then 'expired' when 'paid' then 'refunded' when 'dispatched' then 'completed' else state end
      else state end) order by created_at desc),'[]') into result
  from private.sample_orders where buyer=u;
  return jsonb_build_object('orders',result,'revision',coalesce(sub.revision,0),
    'until',case when sub.valid_until>t then sub.valid_until end);
end $$;
revoke all on function public.sample_activity(text,uuid,jsonb,text,int) from public,anon,authenticated;
grant execute on function public.sample_activity(text,uuid,jsonb,text,int) to authenticated;
