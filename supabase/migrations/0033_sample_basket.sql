-- Guest baskets keep their exact connected pack and quoted price. Allocate only
-- against other demo baskets, never against commercial balances or delivery slots.
create function private.sample_basket(p_id uuid,p_shop uuid,p_mode text,p_items jsonb,p_expected jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  u uuid:=auth.uid();
  t timestamptz;
  q jsonb;
  rows jsonb;
  item record;
  available int;
  key text;
  prior private.sample_orders;
begin
  if u is null or (auth.jwt()->>'is_anonymous') is distinct from 'true' then
    raise exception 'Guest session required' using errcode='42501';
  end if;
  if p_id is null or p_shop is null or p_mode is null or p_mode not in ('pool','pickup')
    or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 20
    or pg_column_size(p_items)>4096 then raise exception 'Invalid sample basket'; end if;
  perform pg_advisory_xact_lock(3101,hashtext(u::text));
  t:=clock_timestamp();
  select * into prior from private.sample_orders where draft=p_id and buyer=u;
  if found then
    if prior.catalog<>2 or prior.items->'expected' is distinct from p_expected
       or prior.items->>'shop' is distinct from p_shop::text or prior.items->>'mode' is distinct from p_mode then
      raise exception 'Already reserved';
    end if;
    return private.sample_activity('list');
  end if;
  if (select count(*) from private.sample_orders where buyer=u)>=50 or
     exists(select from private.sample_orders where buyer=u and state in ('reserved','paid','dispatched')
       and created_at+interval '15 minutes'>t) then raise exception 'Finish the active order first'; end if;
  select value into q from jsonb_array_elements(public.get_shop_quotes(p_items,p_mode))
    where value->>'shop_org_id'=p_shop::text and value->>'eligible'='true';
  if q is null or jsonb_build_object('total',q->'total_paise','lines',q->'lines','slot',q->'slot_id',
    'window',q->'window_label') is distinct from p_expected then raise exception 'Quote changed'; end if;
  select jsonb_agg(jsonb_build_object('name',v.name_en,'unit',v.unit_label,'qty',l.qty,'amount',l.line_total_paise)
    order by l.sku) into rows from jsonb_to_recordset(q->'lines') l(sku int,qty int,line_total_paise int)
    join public.catalog_variants v using(sku);
  if jsonb_array_length(rows) is distinct from jsonb_array_length(p_items) then raise exception 'Check packs'; end if;
  insert into private.sample_orders(draft,buyer,items,method,state,created_at,updated_at,catalog)
    values (p_id,u,jsonb_build_object('shop',p_shop,'seller',q->'shop_name','mode',p_mode,
      'expected',p_expected,'rows',rows,'fee',q->'fee_paise'),
      case when p_mode='pickup' then 'pickup' else 'delivery' end,'reserved',t,t,2);
  perform pg_advisory_xact_lock(3103,hashtext(p_shop::text));
  for item in select * from private.parse_basket(p_items) order by sku loop
    key:='K'||p_shop::text||'/'||item.sku;
    select on_hand-reserved-held into available from public.stock_balances
      where shop_org_id=p_shop and sku=item.sku;
    if available is null or item.qty+(select coalesce(sum(packs),0) from private.sample_holds
      where listing=key and until_at>t)>available then raise exception 'Stock changed'; end if;
    insert into private.sample_holds values(p_id,key,item.qty,t+interval '15 minutes');
  end loop;
  return private.sample_activity('list');
end $$;
alter table private.sample_holds drop constraint sample_holds_packs_check;
alter table private.sample_holds add constraint sample_holds_packs_check
  check (packs between 1 and case when left(listing,1)='K' then 100 else 48 end);
create function public.sample_basket(p_id uuid,p_shop uuid,p_mode text,p_items jsonb,p_expected jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select private.sample_basket(p_id,p_shop,p_mode,p_items,p_expected);
$$;
revoke all on function private.sample_basket(uuid,uuid,text,jsonb,jsonb),public.sample_basket(uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function private.sample_basket(uuid,uuid,text,jsonb,jsonb),public.sample_basket(uuid,uuid,text,jsonb,jsonb) to authenticated;
