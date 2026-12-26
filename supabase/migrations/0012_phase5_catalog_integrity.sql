-- SAMATVA Phase 5 Catalogue Integrity & Unified Direct-Checkout Limits (Forward Migration 0012)
-- Fixes:
--   1. Unified direct-checkout basket limits across DB, API (lib/validation.ts) & UI:
--      - Up to 20 distinct lines per basket
--      - Dynamic catalogue SKU IDs 0..999999 (unblocks SKU >= 100 such as A4 copier paper!)
--      - Direct checkout quantity 1..100 per line (larger orders use availability enquiries)
--   2. Distinct, explicit rejection of unknown, unpublished, or service-only SKUs
--      (never conflating SKU range with quantity limits)
--   3. Support hybrid multi-capability shops inside get_shop_quotes
-- Preserves all Phase 3/4/5 data and migrations 0001-0011 untouched.

create or replace function private.parse_basket(p_items jsonb)
returns table (sku integer, qty integer)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_item jsonb;
  v_sku integer;
  v_qty integer;
  v_seen integer[] := '{}';
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'INVALID_INPUT: Basket must include at least one item.';
  end if;
  if jsonb_array_length(p_items) > 20 then
    raise exception 'INVALID_INPUT: Direct checkout allows up to 20 distinct items per basket.';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item->'sku') <> 'number' or jsonb_typeof(v_item->'qty') <> 'number' then
      raise exception 'INVALID_INPUT: Invalid sku or qty type.';
    end if;
    if (v_item->>'sku') !~ '^\d+$' or (v_item->>'qty') !~ '^\d+$' then
      raise exception 'INVALID_INPUT: Quantities and SKUs must be whole numbers.';
    end if;
    v_sku := (v_item->>'sku')::integer;
    v_qty := (v_item->>'qty')::integer;
    if v_sku < 0 or v_sku > 999999 then
      raise exception 'INVALID_ITEM: Product SKU % is out of range.', v_sku;
    end if;
    if v_qty < 1 or v_qty > 100 then
      raise exception 'INVALID_QUANTITY: Direct checkout allows 1 to 100 packs per line. Send an availability enquiry for larger quantities.';
    end if;
    if v_sku = any(v_seen) then
      raise exception 'INVALID_INPUT: Duplicate product SKU in basket.';
    end if;
    v_seen := array_append(v_seen, v_sku);
    sku := v_sku;
    qty := v_qty;
    return next;
  end loop;
end;
$$;

create or replace function private.validate_basket_catalog_items(p_items jsonb)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_item record;
  v_row record;
begin
  for v_item in select b.sku, b.qty from private.parse_basket(p_items) b order by b.sku asc
  loop
    select sku, item_kind, is_published, name_en into v_row
    from public.catalog_variants
    where sku = v_item.sku;

    if not found then
      raise exception 'INVALID_ITEM: Product SKU % does not exist.', v_item.sku;
    end if;
    if not v_row.is_published then
      raise exception 'INVALID_ITEM: Product "%" (SKU %) is not published.', v_row.name_en, v_item.sku;
    end if;
    if v_row.item_kind <> 'product' then
      raise exception 'SERVICE_NO_CHECKOUT: "%" (SKU %) is a service and cannot enter direct checkout. Request a service quote on Explore.', v_row.name_en, v_item.sku;
    end if;
  end loop;
end;
$$;

create or replace function public.get_shop_quotes(
  p_items jsonb,
  p_mode text default 'pool'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_shop record;
  v_slot record;
  v_item record;
  v_offer record;
  v_stock record;
  v_subtotal integer;
  v_fee integer;
  v_peers integer;
  v_missing integer[];
  v_eligible boolean;
  v_quotes jsonb := '[]'::jsonb;
  v_line_details jsonb;
begin
  if auth.uid() is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if p_mode not in ('pickup', 'pool') then
    raise exception 'INVALID_INPUT: Mode must be pickup or pool.';
  end if;

  perform private.validate_basket_catalog_items(p_items);

  for v_shop in
    select o.id, o.name, o.locality, s.distance_meters, s.delivery_window_label,
           s.route_cost_paise, s.free_group_threshold, s.accepting_orders
    from public.shops s
    join public.organizations o on o.id = s.organization_id
    where o.is_active = true
      and (o.kind = 'shop' or 'sell_retail' = any(o.capabilities))
    order by s.distance_meters asc, o.name asc
  loop
    select * into v_slot
    from public.delivery_slots ds
    where ds.shop_org_id = v_shop.id
      and ds.is_open = true
      and ds.slot_date >= private.business_date()
    order by ds.slot_date asc, ds.slot_key asc
    limit 1;

    v_peers := coalesce(v_slot.seed_peer_count + v_slot.reserved_count, 0);
    v_subtotal := 0;
    v_missing := '{}';
    v_line_details := '[]'::jsonb;

    for v_item in select b.sku, b.qty from private.parse_basket(p_items) b order by b.sku asc
    loop
      select f.retail_price_paise, f.active into v_offer
      from public.shop_offers f
      where f.shop_org_id = v_shop.id and f.sku = v_item.sku;

      select (st.on_hand - st.reserved - st.held) as avail into v_stock
      from public.stock_balances st
      where st.shop_org_id = v_shop.id and st.sku = v_item.sku;

      if v_offer.retail_price_paise is null or not v_offer.active or coalesce(v_stock.avail, 0) < v_item.qty then
        v_missing := array_append(v_missing, v_item.sku);
      end if;

      if v_offer.retail_price_paise is not null then
        v_subtotal := v_subtotal + (v_offer.retail_price_paise * v_item.qty);
        v_line_details := v_line_details || jsonb_build_object(
          'sku', v_item.sku,
          'qty', v_item.qty,
          'unit_price_paise', v_offer.retail_price_paise,
          'line_total_paise', v_offer.retail_price_paise * v_item.qty
        );
      end if;
    end loop;

    if p_mode = 'pickup' then
      v_fee := 0;
      v_eligible := v_shop.accepting_orders and cardinality(v_missing) = 0;
    else
      v_fee := private.compute_pool_fee_paise(
        coalesce(v_slot.route_cost_paise, v_shop.route_cost_paise),
        coalesce(v_slot.free_group_threshold, v_shop.free_group_threshold),
        v_peers
      );
      v_eligible := v_shop.accepting_orders
        and cardinality(v_missing) = 0
        and v_slot.id is not null
        and v_peers < v_slot.capacity;
    end if;

    v_quotes := v_quotes || jsonb_build_object(
      'shop_org_id', v_shop.id,
      'shop_name', v_shop.name,
      'locality', v_shop.locality,
      'distance_meters', v_shop.distance_meters,
      'window_label', coalesce(v_slot.window_label, v_shop.delivery_window_label),
      'slot_id', case when p_mode = 'pool' then v_slot.id else null end,
      'slot_date', case when p_mode = 'pool' then v_slot.slot_date else null end,
      'peers', v_peers,
      'slot_full', case when p_mode = 'pool' then (v_slot.id is null or v_peers >= v_slot.capacity) else false end,
      'subtotal_paise', v_subtotal,
      'fee_paise', v_fee,
      'total_paise', v_subtotal + v_fee,
      'missing_skus', to_jsonb(v_missing),
      'eligible', v_eligible,
      'lines', v_line_details
    );
  end loop;

  select coalesce(jsonb_agg(q order by (q->>'eligible')::boolean desc, (q->>'total_paise')::integer asc, (q->>'distance_meters')::integer asc, q->>'shop_name' asc), '[]'::jsonb)
  into v_quotes
  from jsonb_array_elements(v_quotes) q;

  return v_quotes;
end;
$$;

create or replace function public.place_order(
  p_shop_org_id uuid,
  p_items jsonb,
  p_mode text,
  p_expected_total_paise integer,
  p_buyer_note text,
  p_idempotency_key text,
  p_expected_slot_id uuid default null,
  p_expected_window_label text default null,
  p_expected_lines jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_hash text;
  v_cached jsonb;
  v_shop record;
  v_slot record;
  v_slot_id uuid := null;
  v_window_label text := null;
  v_item record;
  v_offer record;
  v_variant record;
  v_stock record;
  v_exp_line jsonb;
  v_exp_map jsonb := '{}'::jsonb;
  v_subtotal integer := 0;
  v_fee integer := 0;
  v_total integer;
  v_peers integer := 0;
  v_order_id uuid;
  v_order_number bigint;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if p_mode not in ('pickup', 'pool') then
    raise exception 'INVALID_INPUT: Mode must be pickup or pool.';
  end if;

  perform private.validate_basket_catalog_items(p_items);

  v_hash := private.canonical_sha256(jsonb_build_object(
    'shop_org_id', p_shop_org_id,
    'items', p_items,
    'mode', p_mode,
    'expected_total_paise', p_expected_total_paise,
    'buyer_note', trim(coalesce(p_buyer_note, '')),
    'expected_slot_id', p_expected_slot_id,
    'expected_window_label', p_expected_window_label,
    'expected_lines', p_expected_lines
  ));
  v_cached := private.check_idempotency(v_uid, p_shop_org_id, 'place_order', p_idempotency_key, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  if p_expected_lines is not null then
    if jsonb_typeof(p_expected_lines) <> 'array' then
      raise exception 'INVALID_INPUT: Expected lines must be an array.';
    end if;
    if jsonb_array_length(p_expected_lines) <> jsonb_array_length(p_items) then
      raise exception 'QUOTE_CHANGED: Basket lines changed. Refresh your quote.';
    end if;
    for v_exp_line in select * from jsonb_array_elements(p_expected_lines)
    loop
      v_exp_map := jsonb_set(
        v_exp_map,
        array[(v_exp_line->>'sku')::text],
        jsonb_build_object(
          'qty', (v_exp_line->>'qty')::integer,
          'unit_price_paise', (v_exp_line->>'unitPricePaise')::integer
        )
      );
    end loop;
  end if;

  select o.id, o.is_active, s.accepting_orders, s.delivery_window_label,
         s.route_cost_paise, s.free_group_threshold
  into v_shop
  from public.shops s
  join public.organizations o on o.id = s.organization_id
  where s.organization_id = p_shop_org_id
  for share;

  if not found or not v_shop.is_active or not v_shop.accepting_orders then
    raise exception 'NOT_FOUND: This shop is not currently accepting orders.';
  end if;

  if p_mode = 'pool' then
    select * into v_slot
    from public.delivery_slots ds
    where ds.shop_org_id = p_shop_org_id
      and ds.is_open = true
      and ds.slot_date >= private.business_date()
    order by ds.slot_date asc, ds.slot_key asc
    limit 1
    for share;

    if not found then
      raise exception 'SLOT_FULL: No open shared delivery slot for this shop.';
    end if;
    if p_expected_slot_id is not null and v_slot.id <> p_expected_slot_id then
      raise exception 'QUOTE_CHANGED: Selected delivery slot changed. Refresh your quote.';
    end if;
    if p_expected_window_label is not null and v_slot.window_label <> p_expected_window_label then
      raise exception 'QUOTE_CHANGED: Delivery window changed to %. Refresh your quote.', v_slot.window_label;
    end if;

    v_peers := v_slot.seed_peer_count + v_slot.reserved_count;
    if v_peers >= v_slot.capacity then
      raise exception 'SLOT_FULL: This shared delivery slot is full.';
    end if;
    v_fee := private.compute_pool_fee_paise(v_slot.route_cost_paise, v_slot.free_group_threshold, v_peers);
    v_slot_id := v_slot.id;
    v_window_label := v_slot.window_label;
  end if;

  for v_item in select b.sku, b.qty from private.parse_basket(p_items) b order by b.sku asc
  loop
    select f.retail_price_paise, f.active into v_offer
    from public.shop_offers f
    where f.shop_org_id = p_shop_org_id and f.sku = v_item.sku
    for share;

    if not found or not v_offer.active then
      raise exception 'INSUFFICIENT_STOCK: One or more items are unavailable at this shop.';
    end if;

    if p_expected_lines is not null then
      if not (v_exp_map ? v_item.sku::text)
         or (v_exp_map->(v_item.sku::text)->>'qty')::integer <> v_item.qty
         or (v_exp_map->(v_item.sku::text)->>'unit_price_paise')::integer <> v_offer.retail_price_paise then
        raise exception 'QUOTE_CHANGED: Item prices changed for SKU %. Refresh your quote.', v_item.sku;
      end if;
    end if;

    select (st.on_hand - st.reserved - st.held) as avail into v_stock
    from public.stock_balances st
    where st.shop_org_id = p_shop_org_id and st.sku = v_item.sku
    for share;

    if not found or v_stock.avail < v_item.qty then
      raise exception 'INSUFFICIENT_STOCK: One or more items are short at this shop.';
    end if;

    v_subtotal := v_subtotal + (v_offer.retail_price_paise * v_item.qty);
  end loop;

  v_total := v_subtotal + v_fee;
  if v_total <> p_expected_total_paise then
    raise exception 'QUOTE_CHANGED: Fresh total is % paise.', v_total;
  end if;

  insert into public.orders (
    buyer_user_id, shop_org_id, slot_id, fulfilment_mode, delivery_window_label,
    status, subtotal_paise, fee_paise, total_paise, buyer_note
  )
  values (
    v_uid, p_shop_org_id, v_slot_id,
    p_mode, v_window_label,
    'Requested', v_subtotal, v_fee, v_total, left(trim(coalesce(p_buyer_note, '')), 240)
  )
  returning id, order_number into v_order_id, v_order_number;

  for v_item in select b.sku, b.qty from private.parse_basket(p_items) b order by b.sku asc
  loop
    select f.retail_price_paise into v_offer
    from public.shop_offers f
    where f.shop_org_id = p_shop_org_id and f.sku = v_item.sku;

    select cv.name_en, cv.unit_label into v_variant
    from public.catalog_variants cv
    where cv.sku = v_item.sku;

    insert into public.order_lines (
      order_id, sku, pack_name_snapshot, unit_label_snapshot,
      unit_price_paise, quantity, line_total_paise
    )
    values (
      v_order_id, v_item.sku, v_variant.name_en, v_variant.unit_label,
      v_offer.retail_price_paise, v_item.qty, v_offer.retail_price_paise * v_item.qty
    );
  end loop;

  v_result := jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', 'Requested',
    'subtotal_paise', v_subtotal,
    'fee_paise', v_fee,
    'total_paise', v_total,
    'slot_id', v_slot_id,
    'window_label', v_window_label,
    'version', 1
  );
  perform private.store_idempotency(v_uid, p_shop_org_id, 'place_order', p_idempotency_key, v_hash, v_result);
  return v_result;
end;
$$;

revoke all on function private.validate_basket_catalog_items(jsonb) from public, anon;
revoke all on function public.get_shop_quotes(jsonb, text) from public, anon;
revoke all on function public.place_order(uuid, jsonb, text, integer, text, text, uuid, text, jsonb) from public, anon;

grant execute on function private.validate_basket_catalog_items(jsonb) to authenticated;
grant execute on function public.get_shop_quotes(jsonb, text) to authenticated;
grant execute on function public.place_order(uuid, jsonb, text, integer, text, text, uuid, text, jsonb) to authenticated;

notify pgrst, 'reload schema';
