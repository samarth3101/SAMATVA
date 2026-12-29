-- The directory has one row per public shop. Seek the first SKU using the
-- existing projection primary key, independent of the number of offers per shop.
create function public.market_directory() returns table(shop_org_id uuid,shop_name text,locality text,delivery_window_label text)
language sql stable security invoker set search_path='' as $$
 with recursive directory as (
 (select s.shop_org_id,s.shop_name,s.locality,s.delivery_window_label from public.shop_availability_projection s
 order by s.shop_org_id,s.sku limit 1)
 union all
 select t.* from directory d cross join lateral (
 select s.shop_org_id,s.shop_name,s.locality,s.delivery_window_label from public.shop_availability_projection s
 where s.shop_org_id>d.shop_org_id order by s.shop_org_id,s.sku limit 1) t)
 select * from directory limit 200
$$;
create index pack_shop_distance on public.shop_availability_projection(sku,distance_meters,shop_org_id) where active;
create function public.pack_offers(p_skus int[],p_locality text default '') returns setof public.shop_availability_projection
language sql stable security invoker set search_path='' as $$
 select t.* from unnest(p_skus[1:96]) k(sku) cross join lateral (
 select a.* from public.shop_availability_projection a where a.sku=k.sku and a.active
 and (p_locality='' or a.locality=p_locality) order by a.distance_meters,a.shop_org_id limit 10) t
$$;
-- Resolve at most six meaningful terms locally. The language model never receives the directory.
create function public.request_packs(p_text text,p_known int[] default '{}') returns setof public.catalog_variants
language sql stable security invoker set search_path='' as $$
 with terms as (
 select distinct word from regexp_split_to_table(lower(left(p_text,650)), '[[:space:],./!?;]+') word
 where length(word)>=3 and word not in ('for','and','the','please','need','want','get','from','with','order')
 order by word limit 6
 ), matched as (
 select distinct t.sku from terms cross join lateral (
 select l.sku from public.market_labels l where l.terms like '%'||replace(replace(replace(word,'!','!!'),'%','!%'),'_','!_')||'%' escape '!'
 order by l.sku limit 6) t
 ), ranked as (
 select unnest(p_known[1:36]) sku,0 rank
 union all select sku,1 from public.market_labels order by rank,sku limit 60
 ), candidates as (
 select sku,min(rank) rank from (select * from ranked union all select sku,2 from matched) a group by sku
 )
 select v.* from candidates k join public.catalog_variants v on k.sku=v.sku
 where v.is_published and v.visibility='public' order by k.rank,v.sort_order,v.sku limit 96
$$;
revoke execute on function public.market_directory(),public.pack_offers(int[],text),public.request_packs(text,int[]) from public,anon;
grant execute on function public.market_directory(),public.pack_offers(int[],text),public.request_packs(text,int[]) to authenticated;

-- Keep the seed vocabulary but let a new service outrank an unrelated old one.
create index service_term_lookup on public.service_listings using gin
 (lower(title||' '||scope_text||' '||service_area) extensions.gin_trgm_ops) where active;
create index service_first_page on public.service_listings(created_at,id) where active;
create function public.request_services(p_text text) returns setof public.service_listings
language sql stable security invoker set search_path='' as $$
 with terms as (
  select distinct term from regexp_split_to_table(lower(left(p_text,650)), '[[:space:],./!?;]+') term
  where length(term)>=3 and term not in ('for','and','the','please','need','want','get','from','with','order')
  order by term limit 6
 ), ids as (
  select hit.id,0 as priority from terms cross join lateral (
   select id from public.service_listings where active and
    lower(title||' '||scope_text||' '||service_area) like
    '%'||replace(replace(replace(term,'!','!!'),'%','!%'),'_','!_')||'%' escape '!'
   order by created_at,id limit 6
  ) hit
  union all
  (select id,1 from public.service_listings where active order by created_at,id limit 48)
 )
 select s.* from (select id,min(priority) priority from ids group by id) k
 join public.service_listings s on s.id=k.id order by k.priority,s.created_at,s.id limit 48
$$;
revoke execute on function public.request_services(text) from public,anon;
grant execute on function public.request_services(text) to authenticated;
