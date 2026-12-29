-- Seek only IDs and sort keys first. Product and category hydration is bounded
-- by the page size. Published rows and labels are maintained atomically by 0023.
create or replace function public.discover_packs(p_query text default '', p_category text default '', p_locality text default '',
 p_after integer[] default null, p_size int default 24, p_sku int default null)
returns jsonb language sql stable security invoker set search_path='' set plan_cache_mode=force_custom_plan as $$
 with candidates as materialized (
  select v.sku,v.sort_order
  from public.catalog_variants v
  where v.is_published and v.visibility='public' and v.item_kind='product'
    and (p_sku is null or v.sku=p_sku)
    and (p_after is null or (v.sort_order,v.sku)>(p_after[1],p_after[2]))
    and (p_category='' or coalesce((
      select c.slug from public.catalog_products p join public.catalog_categories c on c.id=p.category_id
      where p.id=v.product_id
    ),'grocery')=p_category)
    and (p_locality='' or exists(select 1 from public.shop_availability_projection s
      where s.sku=v.sku and s.locality=p_locality and s.active))
    and (p_query='' or v.sku in (
      select m.sku from public.market_labels m where m.terms
      like '%'||replace(replace(replace(lower(left(trim(p_query),100)),'!','!!'),'%','!%'),'_','!_')||'%' escape '!'
    ))
  order by v.sort_order,v.sku limit least(48,greatest(1,p_size))+1
 ), page as (
  select v.sku,v.code,v.name_en,v.name_mr,v.name_hi,v.unit_label,v.sort_order,v.aliases,v.item_kind,v.pack_spec,
    v.product_id,coalesce(c.slug,'grocery') category_slug
  from (select sku from candidates order by sort_order,sku limit least(48,greatest(1,p_size))) k
  join public.catalog_variants v on v.sku=k.sku
  left join public.catalog_products p on p.id=v.product_id
  left join public.catalog_categories c on c.id=p.category_id
 )
 select jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(page) order by sort_order,sku),'[]'),
   'next',case when (select count(*) from candidates)>count(*) then
     (select array[x.sort_order,x.sku] from page x order by x.sort_order desc,x.sku desc limit 1) end)
 from page
$$;
