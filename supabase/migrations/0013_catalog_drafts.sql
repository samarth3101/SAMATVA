-- No SKU, conversion, public search entry or stock exists until publication.
-- Existing unpriced variants can be legitimate wholesale listings. Do not infer intent.
create table public.catalog_listing_drafts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  details jsonb not null check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 16000),
  revision integer not null default 1,
  updated_at timestamptz not null default now()
);
create index catalog_listing_drafts_org on public.catalog_listing_drafts(org_id, updated_at desc);
alter table public.catalog_listing_drafts enable row level security;
revoke all on public.catalog_listing_drafts from public, anon, authenticated;
grant select on public.catalog_listing_drafts to authenticated;
create policy listing_managers on public.catalog_listing_drafts for select to authenticated
  using (private.has_org_role(org_id, array['owner','manager']::public.membership_role[]));

create function public.save_catalog_listing(
  p_org_id uuid, p_details jsonb, p_save_as_draft boolean,
  p_draft_id uuid default null, p_revision integer default null,
  p_retail_price_paise integer default null, p_initial_stock integer default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_revision integer;
  v_result jsonb;
  v_aliases text[];
begin
  if auth.uid() is null or not exists (
    select 1 from public.memberships m join public.shops s on s.organization_id=m.organization_id
    where m.user_id=auth.uid() and m.organization_id=p_org_id
      and m.status='active' and m.role in ('owner','manager')
    for share of m
  ) then
    raise exception 'FORBIDDEN: Active shop manager access required.';
  end if;
  if p_save_as_draft is null or p_details is null or jsonb_typeof(p_details)<>'object'
    or char_length(trim(coalesce(p_details->>'nameEn',''))) not between 2 and 120
    or char_length(trim(coalesce(p_details->>'unitLabel',''))) not between 1 and 48
    or not exists (select 1 from public.catalog_categories where slug=p_details->>'categorySlug' and item_kind in ('product','both'))
    or jsonb_typeof(coalesce(p_details->'aliases','[]')) <> 'array'
    or (p_details->>'cartonSize')::integer not between 2 and 1000
  then raise exception 'INVALID_INPUT: Check the product, category and pack details.'; end if;

  if p_draft_id is not null then
    perform 1 from public.catalog_listing_drafts
      where id=p_draft_id and org_id=p_org_id and revision=p_revision for update;
    if not found then raise exception 'INVALID_INPUT: Draft changed or unavailable. Refresh and reopen it.'; end if;
  end if;
  if p_save_as_draft then
    if p_draft_id is null then
      insert into public.catalog_listing_drafts(org_id,details) values(p_org_id,p_details)
        returning id,revision into v_id,v_revision;
    else
      update public.catalog_listing_drafts set details=p_details, revision=revision+1, updated_at=now()
        where id=p_draft_id and org_id=p_org_id returning id,revision into v_id,v_revision;
    end if;
    return jsonb_build_object('draft_id',v_id,'revision',v_revision,'name_en',p_details->>'nameEn');
  end if;

  if p_retail_price_paise is null or p_retail_price_paise not between 1 and 100000000
    or p_initial_stock is null or p_initial_stock not between 0 and 50000
  then raise exception 'INVALID_INPUT: Enter a positive retail price and opening stock.'; end if;
  v_aliases := array(select jsonb_array_elements_text(p_details->'aliases'));
  v_result := public.create_catalog_variant(
    p_org_id, p_details->>'categorySlug', p_details->>'nameEn', p_details->>'unitLabel',
    p_details->>'nameMr', p_details->>'nameHi', v_aliases, coalesce(p_details->'attributes','{}'),
    p_retail_price_paise, p_initial_stock, (p_details->>'cartonSize')::integer, p_details->>'cartonLabel'
  );
  delete from public.catalog_listing_drafts where id=p_draft_id and org_id=p_org_id;
  return v_result;
end;
$$;
revoke all on function public.save_catalog_listing(uuid,jsonb,boolean,uuid,integer,integer,integer) from public, anon;
grant execute on function public.save_catalog_listing(uuid,jsonb,boolean,uuid,integer,integer,integer) to authenticated;

-- Hide any explicitly unpublished legacy records and related pack conversions too.
alter policy catalog_variants_select_auth on public.catalog_variants
  using ((is_published and visibility='public') or private.is_org_member(created_by_org_id));
alter policy unit_conv_read on public.unit_conversions using (
  exists (select 1 from public.catalog_variants v where v.sku=from_variant_sku)
  and exists (select 1 from public.catalog_variants v where v.sku=to_variant_sku)
);

create or replace function private.validate_basket_catalog_items(p_items jsonb)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_item record;
  v_kind text;
begin
  for v_item in select b.sku from private.parse_basket(p_items) b order by b.sku loop
    select item_kind into v_kind from public.catalog_variants
      where sku=v_item.sku and is_published and visibility='public';
    if not found then
      raise exception 'INVALID_ITEM: Product SKU % is unavailable.', v_item.sku;
    end if;
    if v_kind <> 'product' then
      raise exception 'SERVICE_NO_CHECKOUT: Request a service quote on Explore.';
    end if;
  end loop;
end;
$$;
notify pgrst, 'reload schema';
