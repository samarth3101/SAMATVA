-- Authorization stays with the caller's RLS policies.
create extension if not exists pg_trgm with schema extensions;
create function public.pack_terms(text,text,text,text,text,text[]) returns text
language sql immutable parallel safe set search_path='' as $$
 select lower($1||' '||$2||' '||$3||' '||$4||' '||$5||' '||array_to_string($6,' '))
$$;
-- Only public search terms are materialized. Update in the publishing transaction.
create table public.market_labels(sku integer primary key, terms text not null);
revoke all on public.market_labels from public,anon,authenticated;
grant select on public.market_labels to authenticated;
alter table public.market_labels enable row level security;
create policy read_public_labels on public.market_labels for select to authenticated using (true);
create function private.refresh_market_labels() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op<>'INSERT' then delete from public.market_labels where sku=old.sku; end if;
 if tg_op<>'DELETE' and new.is_published and new.visibility='public' and new.item_kind='product' then
 insert into public.market_labels values(new.sku,public.pack_terms(new.name_en,new.name_mr,new.name_hi,new.unit_label,new.code,new.aliases));
 end if;
 return null;
end $$;
revoke all on function private.refresh_market_labels() from public,anon,authenticated;
create trigger update_market_labels after insert or update or delete on public.catalog_variants
 for each row execute function private.refresh_market_labels();
insert into public.market_labels select sku,public.pack_terms(name_en,name_mr,name_hi,unit_label,code,aliases)
 from public.catalog_variants where is_published and visibility='public' and item_kind='product';
create index catalog_label_search on public.market_labels using gin(terms extensions.gin_trgm_ops);
create index catalog_visible_page on public.catalog_variants(sort_order,sku) where is_published and visibility='public';
create index offer_locality_sku on public.shop_availability_projection(locality,sku) where active;
create function public.discover_packs(p_query text default '', p_category text default '', p_locality text default '',
 p_after integer[] default null, p_size int default 24, p_sku int default null)
returns jsonb language sql stable security invoker set search_path='' set plan_cache_mode=force_custom_plan as $$
 with candidates as (
  select v.sku,v.code,v.name_en,v.name_mr,v.name_hi,v.unit_label,v.sort_order,v.aliases,v.item_kind,v.pack_spec,
    v.product_id,coalesce(c.slug,'grocery') category_slug
  from public.catalog_variants v
  join public.market_labels m on m.sku=v.sku
  left join public.catalog_products p on p.id=v.product_id
  left join public.catalog_categories c on c.id=p.category_id
  where v.is_published and v.visibility='public' and v.item_kind='product'
    and (p_sku is null or v.sku=p_sku)
    and (p_after is null or (v.sort_order,v.sku)>(p_after[1],p_after[2]))
    and (p_category='' or coalesce(c.slug,'grocery')=p_category)
    and (p_locality='' or exists(select 1 from public.shop_availability_projection s
      where s.sku=v.sku and s.locality=p_locality and s.active))
    and (p_query='' or m.terms
      like '%'||replace(replace(replace(lower(left(trim(p_query),100)),'!','!!'),'%','!%'),'_','!_')||'%' escape '!')
  order by v.sort_order,v.sku limit least(48,greatest(1,p_size))+1
 ), page as (select * from candidates order by sort_order,sku limit least(48,greatest(1,p_size)))
 select jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(page) order by sort_order,sku),'[]'),
   'next',case when (select count(*) from candidates)>count(*) then
     (select array[x.sort_order,x.sku] from page x order by x.sort_order desc,x.sku desc limit 1) end)
 from page
$$;
create function public.directory_names(p_ids uuid[]) returns table(shop_org_id uuid,shop_name text)
language sql stable security invoker set search_path='' as $$
 select i.id,s.shop_name from unnest(p_ids[1:120]) i(id)
 cross join lateral (select a.shop_name from public.shop_availability_projection a where a.shop_org_id=i.id order by a.sku limit 1) s
$$;
create index enquiry_buyer_activity on public.availability_enquiries(buyer_user_id,status,updated_at desc);
create index enquiry_shop_activity on public.availability_enquiries(shop_org_id,status,updated_at desc);
create index request_shop_activity on public.procurement_requests(retailer_org_id,status,updated_at desc);
create index request_supply_activity on public.procurement_requests(supplier_org_id,status,updated_at desc);
create index service_buyer_activity on public.service_enquiries(buyer_user_id,status,updated_at desc);
create index service_provider_activity on public.service_enquiries(provider_org_id,status,updated_at desc);

-- Stable per-user ordering and counts over all visible work. Hydrate only selected IDs.
create function public.activity_window(p_scope text default 'all',p_bucket text default 'needs_you',
 p_after jsonb default null,p_size int default 24,p_mode text default null)
returns jsonb language sql stable security invoker set search_path='' as $$
with mine as materialized (select organization_id id from public.memberships where user_id=(select auth.uid()) and status='active'),
raw(kind,id,mode,ws,changed,done,actionable,urgent) as (
 select 'order',id,'personal',null::uuid,updated_at,status in ('Completed','Declined','Cancelled'),
  status in ('NeedsConfirmation','Ready'),status='NeedsConfirmation' from public.orders where buyer_user_id=(select auth.uid())
 union all
 select 'enquiry',id,case when shop_org_id = any(array(select id from mine)) then 'sell_retail' else 'personal' end,case when shop_org_id = any(array(select id from mine)) then shop_org_id end,updated_at,
 status in ('cancelled','declined','customer_confirmed'),
 (buyer_user_id=(select auth.uid()) and status='offered' and coalesce(retail_offer_expires_at>now(),true))
 or (shop_org_id = any(array(select id from mine)) and (status in ('open','ready_to_offer') or (status='offered' and retail_offer_expires_at<=now()))),
 status='offered' from public.availability_enquiries
 where buyer_user_id=(select auth.uid()) or shop_org_id = any(array(select id from mine))
 union all
 select 'proc',r.id,case when retailer_org_id = any(array(select id from mine)) then 'procure' else 'sell_wholesale' end,case when retailer_org_id = any(array(select id from mine)) then retailer_org_id else supplier_org_id end,r.updated_at,
 status in ('received','declined','cancelled'),
 (retailer_org_id = any(array(select id from mine)) and status in ('quoted','po_created','partially_received'))
 or (supplier_org_id = any(array(select id from mine)) and (status='sent' or (status='quoted'
 and exists(select 1 from public.supplier_quotes q where q.procurement_request_id=r.id and q.status='sent' and expires_at<=now())
 and not exists(select 1 from public.supplier_quotes q where q.procurement_request_id=r.id and q.status='sent' and expires_at>now())))),
 status='partially_received' from public.procurement_requests r
 where retailer_org_id = any(array(select id from mine)) or supplier_org_id = any(array(select id from mine))
 union all
 select 'service',id,case when provider_org_id = any(array(select id from mine)) then 'service_provider' else 'personal' end,case when provider_org_id = any(array(select id from mine)) then provider_org_id end,updated_at,
 status in ('accepted','declined','cancelled'),
 (buyer_user_id=(select auth.uid()) and status='quoted' and coalesce(quote_expires_at>now(),true))
 or (provider_org_id = any(array(select id from mine)) and (status='open' or (status='quoted' and quote_expires_at<=now()))),
 status='quoted' from public.service_enquiries where buyer_user_id=(select auth.uid()) or provider_org_id = any(array(select id from mine))
 union all
 select 'claim',id,case when shop_org_id = any(array(select id from mine)) then 'sell_retail' else 'sell_wholesale' end,case when shop_org_id = any(array(select id from mine)) then shop_org_id else supplier_org_id end,updated_at,false,
 (shop_org_id = any(array(select id from mine)) and status in ('draft','correction_proposed','acknowledged','partially_resolved'))
 or (supplier_org_id = any(array(select id from mine)) and shared_with_supplier and status='shared'),true
 from public.supplier_claims where status<>'closed' and (shop_org_id = any(array(select id from mine)) or (shared_with_supplier and supplier_org_id = any(array(select id from mine))))
), ranked as materialized (
 select kind,id,changed,case when urgent then 1 else 2 end priority,
 case when done then 'completed' when actionable then 'needs_you' else 'waiting' end bucket
 from raw where (p_scope='all' or coalesce(ws::text,'personal')=p_scope) and (p_mode is null or mode=p_mode)
), candidates as (
 select * from ranked where bucket=p_bucket and (p_after is null or
 (priority,changed,kind,id)>((p_after->>'priority')::int,(p_after->>'changed')::timestamptz,p_after->>'kind',(p_after->>'id')::uuid))
 order by priority,changed,kind,id limit least(40,greatest(1,p_size))+1
), page as (select * from candidates order by priority,changed,kind,id limit least(40,greatest(1,p_size)))
select jsonb_build_object('counts',(select jsonb_build_object('needs_you',count(*) filter(where bucket='needs_you'),
'waiting',count(*) filter(where bucket='waiting'),'completed',count(*) filter(where bucket='completed')) from ranked),
'items',coalesce(jsonb_agg(to_jsonb(page) order by priority,changed,kind,id),'[]'),
'next',case when (select count(*) from candidates)>count(*) then (select to_jsonb(x) from page x order by priority desc,changed desc,kind desc,id desc limit 1) end) from page
$$;
revoke execute on function public.pack_terms(text,text,text,text,text,text[]), public.directory_names(uuid[]),
 public.activity_window(text,text,jsonb,int,text),public.discover_packs(text,text,text,int[],int,int) from public,anon;
grant execute on function public.pack_terms(text,text,text,text,text,text[]), public.directory_names(uuid[]),
 public.activity_window(text,text,jsonb,int,text),public.discover_packs(text,text,text,int[],int,int) to authenticated;
