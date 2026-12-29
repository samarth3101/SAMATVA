-- Read one bounded page in the caller's transaction. Never cache user data across sessions.
create function public.pack_page(p_query text default '', p_category text default '',
 p_locality text default '', p_after int[] default null, p_sku int default null)
returns jsonb language sql stable security invoker set search_path='' as $$
 with page as materialized (
   select public.discover_packs(p_query,p_category,p_locality,p_after,24,p_sku) as result
 ), keys as (
   select array(select (item->>'sku')::int from jsonb_array_elements(result->'items') item) skus from page
 )
 select result || jsonb_build_object(
   'offers',coalesce((select jsonb_agg(o) from public.pack_offers(skus,p_locality) o),'[]'),
   'conversions',coalesce((select jsonb_agg(c) from (
     select id,from_variant_sku,to_variant_sku,multiplier,label from public.unit_conversions
     where from_variant_sku=any(skus) or to_variant_sku=any(skus) order by id limit 240
   ) c),'[]'))
 from page,keys
$$;

create function public.buyer_recent_orders() returns jsonb
language sql stable security invoker set search_path='' as $$
 with recent as materialized (
   select id,order_number,shop_org_id,fulfilment_mode,delivery_window_label,status,subtotal_paise,
     fee_paise,total_paise,coalesce(buyer_note,'') buyer_note,coalesce(status_note,'') status_note,
     version,created_at,updated_at
   from public.orders where buyer_user_id=(select auth.uid()) order by created_at desc,id desc limit 50
 ), names as (
   select * from public.directory_names(array(select distinct shop_org_id from recent))
 ), slots as (
   select * from public.get_buyer_order_slot_states(array(select id from recent where fulfilment_mode='pool'))
 )
 select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object(
   'shop_name',coalesce(n.shop_name,'Local shop'),'slot_date',s.slot_date,
   'slot_expired',coalesce(s.slot_expired,false),
   'lines',coalesce((select jsonb_agg(jsonb_build_object(
      'sku',l.sku,'pack_name',l.pack_name_snapshot,'unit_label',l.unit_label_snapshot,
      'unit_price_paise',l.unit_price_paise,'quantity',l.quantity,'line_total_paise',l.line_total_paise
    ) order by l.sku) from public.order_lines l where l.order_id=r.id),'[]'))
   order by r.created_at desc,r.id desc),'[]')
 from recent r left join names n on n.shop_org_id=r.shop_org_id left join slots s on s.order_id=r.id
$$;

create function public.explore_directory() returns jsonb
language sql stable security invoker set search_path='' as $$
 with listings as materialized (
   select id,provider_org_id,variant_sku,title,coalesce(description,'') description,
     coalesce(scope_text,'') scope_text,coalesce(service_area,'') service_area,
     coalesce(timing_label,'By appointment') timing_label,indicative_price_paise,quote_required,active,created_at
   from public.service_listings where active order by created_at,id limit 200
 ), providers as (
   select * from public.list_public_service_providers(array(select distinct provider_org_id from listings))
 )
 select jsonb_build_object(
   'categories',coalesce((select jsonb_agg(c) from (
     select id,slug,name_en,name_mr,name_hi,item_kind,sort_order from public.catalog_categories
     order by sort_order,id limit 1000) c),'[]'),
   'shops',coalesce((select jsonb_agg(s) from public.market_directory() s),'[]'),
   'services',coalesce((select jsonb_agg((to_jsonb(l)-'created_at') || jsonb_build_object(
     'provider_name',coalesce(o.name,p.display_name,'Service provider')) order by l.created_at,l.id)
     from listings l left join public.organizations o on o.id=l.provider_org_id
     left join providers p on p.provider_org_id=l.provider_org_id),'[]'),
   'drafts',coalesce((select jsonb_agg(d) from (
     select id,org_id,revision,details from public.catalog_listing_drafts order by updated_at desc,id limit 1000
   ) d),'[]'))
$$;

create function public.market_snapshot(p_view text,p_args jsonb default '{}') returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
 actor uuid := auth.uid();
 spaces jsonb;
 page jsonb;
 scope text := p_args->>'scope';
 org uuid;
 cursor_pair int[];
begin
 if actor is null then raise insufficient_privilege; end if;
 select coalesce(jsonb_agg(w),'[]') into spaces from public.get_my_workspaces_v2() w;
 case p_view
 when 'home' then page := '{}'::jsonb;
 when 'buyer' then
   if jsonb_typeof(p_args->'after')='array' then
     cursor_pair := array[(p_args#>>'{after,0}')::int,(p_args#>>'{after,1}')::int];
   end if;
   page := public.pack_page(p_after=>cursor_pair) || jsonb_build_object('orders',public.buyer_recent_orders());
 when 'explore' then page := public.explore_directory();
 when 'activity' then
   if scope is null or (scope <> 'personal' and not exists(
       select from jsonb_array_elements(spaces) w where w->>'organization_id'=scope))
   then scope := 'all'; end if;
   page := public.activity_window(scope,coalesce(p_args->>'bucket','needs_you'),nullif(p_args->'after','null'::jsonb));
 when 'bookings' then
   page := '{}'::jsonb; -- The route redirects non-managers without loading a board.
   org := (p_args->>'org')::uuid;
   if org is null or exists(select from jsonb_array_elements(spaces) w
       where w->>'organization_id'=org::text and w->>'role' in ('manager','owner')) then
     page := jsonb_build_object('board',public.capacity_board(org,(p_args->>'after')::timestamptz,
       (p_args->>'cursor')::uuid,(p_args->>'open')::boolean,(p_args->>'updated')::timestamptz,
       (p_args->>'booking')::uuid),'health',case when org is not null then public.market_health(org) end);
   end if;
 else raise invalid_parameter_value;
 end case;
 return jsonb_build_object('actor',actor,'workspaces',spaces,'page',page,
   'profile',(select to_jsonb(p) from (select display_name,preferred_language,last_workspace_id,
     last_acting_mode,preference_version from public.profiles where id=actor) p));
end
$$;
revoke execute on function public.market_snapshot(text,jsonb),public.pack_page(text,text,text,int[],int),
 public.explore_directory(),public.buyer_recent_orders() from public,anon;
grant execute on function public.market_snapshot(text,jsonb),public.pack_page(text,text,text,int[],int),
 public.explore_directory(),public.buyer_recent_orders() to authenticated;
