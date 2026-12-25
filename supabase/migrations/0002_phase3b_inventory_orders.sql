-- SAMATVA Phase 3B: Delivery slots, orders, reservations, append-only movements, idempotency, and stock transactions.

-- Delivery slots per shop
create table public.delivery_slots (
  id uuid primary key default gen_random_uuid(),
  shop_org_id uuid not null references public.shops(organization_id) on delete cascade,
  slot_key text not null check (char_length(trim(slot_key)) between 2 and 64),
  window_label text not null check (char_length(trim(window_label)) between 2 and 60),
  capacity integer not null check (capacity >= 0),
  reserved_count integer not null default 0 check (reserved_count >= 0),
  seed_peer_count integer not null default 0 check (seed_peer_count >= 0),
  route_cost_paise integer not null default 3000 check (route_cost_paise >= 0),
  free_group_threshold integer not null default 3 check (free_group_threshold >= 1),
  is_open boolean not null default true,
  cutoff_at timestamptz,
  version bigint not null default 1 check (version >= 1),
  updated_at timestamptz not null default now(),
  unique (shop_org_id, slot_key),
  constraint delivery_slot_capacity_check check (reserved_count + seed_peer_count <= capacity)
);

create trigger delivery_slots_set_updated_at
  before update on public.delivery_slots
  for each row execute function private.set_updated_at();

-- Customer orders (integer paise only)
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number bigint generated always as identity (start with 101),
  buyer_user_id uuid not null references auth.users(id),
  shop_org_id uuid not null references public.shops(organization_id),
  slot_id uuid references public.delivery_slots(id),
  fulfilment_mode text not null check (fulfilment_mode in ('pickup', 'pool')),
  delivery_window_label text,
  status text not null check (
    status in ('Requested', 'NeedsConfirmation', 'Accepted', 'Ready', 'Completed', 'Declined', 'Cancelled')
  ),
  subtotal_paise integer not null check (subtotal_paise >= 0),
  fee_paise integer not null check (fee_paise >= 0),
  total_paise integer not null check (total_paise = subtotal_paise + fee_paise),
  buyer_note text not null default '' check (char_length(buyer_note) <= 240),
  status_note text not null default '' check (char_length(status_note) <= 240),
  quoted_at timestamptz not null default now(),
  version bigint not null default 1 check (version >= 1),
  accepted_at timestamptz,
  ready_at timestamptz,
  completed_at timestamptz,
  declined_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index orders_buyer_created_idx on public.orders (buyer_user_id, created_at desc);
create index orders_shop_created_idx on public.orders (shop_org_id, created_at desc);

create trigger orders_set_updated_at
  before update on public.orders
  for each row execute function private.set_updated_at();

-- Immutable pack and price snapshots per order line
create table public.order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  sku integer not null references public.catalog_variants(sku),
  pack_name_snapshot text not null,
  unit_label_snapshot text not null,
  unit_price_paise integer not null check (unit_price_paise > 0),
  quantity integer not null check (quantity between 1 and 20),
  line_total_paise integer not null check (line_total_paise = unit_price_paise * quantity),
  unique (order_id, sku)
);

-- Stock reservations linked to orders (active -> consumed | released exactly once)
create table public.stock_reservations (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  shop_org_id uuid not null,
  sku integer not null,
  quantity integer not null check (quantity > 0),
  status text not null check (status in ('active', 'consumed', 'released')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (order_id, sku),
  foreign key (shop_org_id, sku) references public.stock_balances(shop_org_id, sku)
);

-- Append-only inventory movement ledger
create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  shop_org_id uuid not null references public.shops(organization_id),
  sku integer not null references public.catalog_variants(sku),
  movement_type text not null check (
    movement_type in (
      'opening_seed',
      'receipt_confirmed',
      'replacement_received',
      'order_reserved',
      'order_reservation_released',
      'order_handoff',
      'hold_placed',
      'hold_released',
      'manual_adjustment'
    )
  ),
  on_hand_delta integer not null,
  reserved_delta integer not null,
  held_delta integer not null,
  on_hand_after integer not null check (on_hand_after >= 0),
  reserved_after integer not null check (reserved_after >= 0),
  held_after integer not null check (held_after >= 0),
  available_after integer generated always as (on_hand_after - reserved_after - held_after) stored,
  reference_type text not null,
  reference_id uuid,
  actor_user_id uuid references auth.users(id),
  idempotency_key text,
  note text not null default '' check (char_length(note) <= 240),
  created_at timestamptz not null default now(),
  constraint movement_nonnegative_available check (on_hand_after - reserved_after - held_after >= 0)
);

create index inventory_movements_shop_created_idx
  on public.inventory_movements (shop_org_id, created_at desc);

create or replace function private.forbid_ledger_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'IMMUTABLE_LEDGER: Append-only table cannot be modified or deleted.';
end;
$$;

create trigger inventory_movements_immutable
  before update or delete on public.inventory_movements
  for each row execute function private.forbid_ledger_mutation();

-- Scoped idempotency store (actor + scope + action + idempotency_key)
create table public.command_results (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid not null references auth.users(id),
  scope_id uuid not null,
  action text not null,
  idempotency_key text not null check (char_length(trim(idempotency_key)) between 8 and 128),
  payload_hash text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  unique (actor_user_id, scope_id, action, idempotency_key)
);

-- RLS & Grants
alter table public.delivery_slots enable row level security;
alter table public.orders enable row level security;
alter table public.order_lines enable row level security;
alter table public.stock_reservations enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.command_results enable row level security;

revoke all on public.delivery_slots, public.orders, public.order_lines,
  public.stock_reservations, public.inventory_movements, public.command_results
  from public, anon, authenticated;

grant select on public.delivery_slots to authenticated;
grant select on public.orders to authenticated;
grant select on public.order_lines to authenticated;
grant select on public.stock_reservations to authenticated;
grant select on public.inventory_movements to authenticated;
-- command_results is internal to SECURITY DEFINER RPCs; no direct table access for clients.

-- Delivery slots: only shop members read raw slot counts directly (buyers get fee/eligibility via get_shop_quotes RPC)
create policy delivery_slots_select_member on public.delivery_slots
  for select to authenticated
  using (private.is_shop_member(shop_org_id));

-- Orders: ONLY the buyer who placed it, or active members of that shop
create policy orders_select_scoped on public.orders
  for select to authenticated
  using (
    buyer_user_id = auth.uid()
    or private.is_shop_member(shop_org_id)
  );

-- Order lines: visible iff parent order is visible
create policy order_lines_select_scoped on public.order_lines
  for select to authenticated
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_lines.order_id
        and (o.buyer_user_id = auth.uid() or private.is_shop_member(o.shop_org_id))
    )
  );

-- Reservations and movements: strictly PRIVATE to active members of that shop
create policy stock_reservations_select_member on public.stock_reservations
  for select to authenticated
  using (private.is_shop_member(shop_org_id));

create policy inventory_movements_select_member on public.inventory_movements
  for select to authenticated
  using (private.is_shop_member(shop_org_id));

-- Internal helpers for idempotency & fee computation
create or replace function private.compute_pool_fee_paise(
  p_route_cost_paise integer,
  p_free_group_threshold integer,
  p_active_peers integer
)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when p_active_peers >= (p_free_group_threshold - 1) then 0
    -- Match lib/market.ts ceil(₹30 / (peers + 1)) in whole rupees converted to integer paise
    else (ceil((p_route_cost_paise::numeric / 100.0) / greatest(p_active_peers + 1, 1)) * 100)::integer
  end;
$$;

create or replace function private.canonical_sha256(p_payload jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(convert_to(p_payload::text, 'UTF8'), 'sha256'), 'hex');
$$;

create or replace function private.check_idempotency(
  p_actor uuid,
  p_scope uuid,
  p_action text,
  p_key text,
  p_payload_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing record;
begin
  if p_key is null or char_length(trim(p_key)) < 8 or char_length(trim(p_key)) > 128 then
    raise exception 'INVALID_INPUT: Idempotency key must be 8 to 128 characters.';
  end if;
  -- Serialize concurrent identical calls with the same scoped key inside the transaction
  perform pg_advisory_xact_lock(
    hashtextextended(p_actor::text || ':' || p_scope::text || ':' || p_action || ':' || trim(p_key), 0)
  );
  select payload_hash, result into v_existing
  from public.command_results
  where actor_user_id = p_actor
    and scope_id = p_scope
    and action = p_action
    and idempotency_key = trim(p_key);
  if found then
    if v_existing.payload_hash <> p_payload_hash then
      raise exception 'IDEMPOTENCY_PAYLOAD_MISMATCH: Key already used with different payload.';
    end if;
    return v_existing.result;
  end if;
  return null;
end;
$$;

create or replace function private.store_idempotency(
  p_actor uuid,
  p_scope uuid,
  p_action text,
  p_key text,
  p_payload_hash text,
  p_result jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.command_results (actor_user_id, scope_id, action, idempotency_key, payload_hash, result)
  values (p_actor, p_scope, p_action, trim(p_key), p_payload_hash, p_result);
$$;

-- Helper: validate basket JSON array [{sku, qty}]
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
  if jsonb_array_length(p_items) > 10 then
    raise exception 'INVALID_INPUT: Basket exceeds catalog size.';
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
    if v_sku < 0 or v_sku > 99 or v_qty < 1 or v_qty > 20 then
      raise exception 'INVALID_QUANTITY: Each pack quantity must be an integer from 1 to 20.';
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

-- Server-authoritative quotes (replaces client quotes() in connected mode; never exposes raw stock counts!)
create or replace function public.get_shop_quotes(
  p_items jsonb,
  p_mode text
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

  -- Validate basket structure up front
  perform 1 from private.parse_basket(p_items);

  for v_shop in
    select o.id, o.name, o.locality, s.distance_meters, s.delivery_window_label,
           s.route_cost_paise, s.free_group_threshold, s.accepting_orders
    from public.shops s
    join public.organizations o on o.id = s.organization_id
    where o.is_active = true and o.kind = 'shop'
    order by s.distance_meters asc, o.name asc
  loop
    select * into v_slot
    from public.delivery_slots ds
    where ds.shop_org_id = v_shop.id and ds.is_open = true
    order by ds.slot_key asc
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

  -- Deterministic ranking: eligible desc, total asc, distance asc, name asc
  select coalesce(jsonb_agg(q order by (q->>'eligible')::boolean desc, (q->>'total_paise')::integer asc, (q->>'distance_meters')::integer asc, q->>'shop_name' asc), '[]'::jsonb)
  into v_quotes
  from jsonb_array_elements(v_quotes) q;

  return v_quotes;
end;
$$;

-- Place order: computes price on server from locked offer/slot rows. Does NOT reserve stock yet!
create or replace function public.place_order(
  p_shop_org_id uuid,
  p_items jsonb,
  p_mode text,
  p_expected_total_paise integer,
  p_buyer_note text,
  p_idempotency_key text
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

  v_hash := private.canonical_sha256(jsonb_build_object(
    'shop_org_id', p_shop_org_id,
    'items', p_items,
    'mode', p_mode,
    'expected_total_paise', p_expected_total_paise,
    'buyer_note', trim(coalesce(p_buyer_note, ''))
  ));
  v_cached := private.check_idempotency(v_uid, p_shop_org_id, 'place_order', p_idempotency_key, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  -- Lock shop, slot and offers in deterministic order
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
    where ds.shop_org_id = p_shop_org_id and ds.is_open = true
    order by ds.slot_key asc
    limit 1
    for share;

    if not found then
      raise exception 'SLOT_FULL: No open shared delivery slot for this shop.';
    end if;
    v_peers := v_slot.seed_peer_count + v_slot.reserved_count;
    if v_peers >= v_slot.capacity then
      raise exception 'SLOT_FULL: This shared delivery slot is full.';
    end if;
    v_fee := private.compute_pool_fee_paise(v_slot.route_cost_paise, v_slot.free_group_threshold, v_peers);
    v_slot_id := v_slot.id;
    v_window_label := v_slot.window_label;
  end if;

  -- Verify offers & availability (without reserving yet)
  for v_item in select b.sku, b.qty from private.parse_basket(p_items) b order by b.sku asc
  loop
    select f.retail_price_paise, f.active into v_offer
    from public.shop_offers f
    where f.shop_org_id = p_shop_org_id and f.sku = v_item.sku
    for share;

    if not found or not v_offer.active then
      raise exception 'INSUFFICIENT_STOCK: One or more items are unavailable at this shop.';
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
    'version', 1
  );
  perform private.store_idempotency(v_uid, p_shop_org_id, 'place_order', p_idempotency_key, v_hash, v_result);
  return v_result;
end;
$$;

-- Order transitions: accept, ready, handoff, decline, cancel, confirm_terms
-- Strict lock order: orders -> delivery_slots -> stock_balances (sku ASC) -> stock_reservations
create or replace function public.transition_order(
  p_order_id uuid,
  p_action text,
  p_expected_version bigint,
  p_idempotency_key text,
  p_expected_total_paise integer default null,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_order record;
  v_hash text;
  v_cached jsonb;
  v_slot record;
  v_line record;
  v_offer record;
  v_stock record;
  v_res record;
  v_new_subtotal integer := 0;
  v_new_fee integer := 0;
  v_terms_changed boolean := false;
  v_is_shop boolean;
  v_is_buyer boolean;
  v_next_status text;
  v_next_version bigint;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if p_action not in ('accept', 'ready', 'handoff', 'decline', 'cancel', 'confirm_terms') then
    raise exception 'INVALID_INPUT: Unknown order action.';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'NOT_FOUND: Order not found.';
  end if;

  v_is_shop := private.is_shop_member(v_order.shop_org_id);
  v_is_buyer := (v_order.buyer_user_id = v_uid);
  if not v_is_shop and not v_is_buyer then
    raise exception 'FORBIDDEN: You do not have access to this order.';
  end if;

  v_hash := private.canonical_sha256(jsonb_build_object(
    'order_id', p_order_id,
    'action', p_action,
    'expected_version', p_expected_version,
    'expected_total_paise', p_expected_total_paise,
    'reason', trim(coalesce(p_reason, ''))
  ));
  v_cached := private.check_idempotency(v_uid, v_order.shop_org_id, 'order_' || p_action, p_idempotency_key, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  if v_order.version <> p_expected_version then
    raise exception 'STALE_VERSION: Order has changed. Refresh before retrying.';
  end if;

  -- Buyer confirms updated material terms
  if p_action = 'confirm_terms' then
    if not v_is_buyer then
      raise exception 'FORBIDDEN: Only the buyer can confirm updated terms.';
    end if;
    if v_order.status <> 'NeedsConfirmation' then
      raise exception 'INVALID_TRANSITION: Order is not awaiting confirmation.';
    end if;
    if p_expected_total_paise is null or p_expected_total_paise <> v_order.total_paise then
      raise exception 'QUOTE_CHANGED: Confirm the current updated total.';
    end if;
    v_next_status := 'Requested';
    update public.orders
    set status = v_next_status,
        status_note = 'Updated terms confirmed by buyer',
        quoted_at = now(),
        version = version + 1
    where id = v_order.id
    returning version into v_next_version;

  -- Shop accepts: re-verify current price & fee, atomically reserve ALL lines + shared slot
  elsif p_action = 'accept' then
    if not v_is_shop then
      raise exception 'FORBIDDEN: Only shop staff can accept orders.';
    end if;
    if v_order.status <> 'Requested' then
      raise exception 'INVALID_TRANSITION: Order cannot be accepted from state %.', v_order.status;
    end if;

    if v_order.fulfilment_mode = 'pool' then
      select * into v_slot
      from public.delivery_slots
      where id = v_order.slot_id
      for update;
      if not found or not v_slot.is_open or (v_slot.seed_peer_count + v_slot.reserved_count) >= v_slot.capacity then
        raise exception 'SLOT_FULL: Shared delivery slot is full or closed.';
      end if;
      v_new_fee := private.compute_pool_fee_paise(
        v_slot.route_cost_paise,
        v_slot.free_group_threshold,
        v_slot.seed_peer_count + v_slot.reserved_count
      );
      -- Never silently raise an agreed fee; require buyer confirmation if fee increased.
      if v_new_fee > v_order.fee_paise then
        v_terms_changed := true;
      else
        -- Honour original or lower fee (e.g. more peers joined).
        v_new_fee := least(v_new_fee, v_order.fee_paise);
      end if;
    end if;

    -- Recheck current retail offer prices (never raise price without buyer confirmation)
    for v_line in select * from public.order_lines where order_id = v_order.id order by sku asc
    loop
      select f.retail_price_paise, f.active into v_offer
      from public.shop_offers f
      where f.shop_org_id = v_order.shop_org_id and f.sku = v_line.sku
      for share;
      if not found or not v_offer.active then
        raise exception 'INSUFFICIENT_STOCK: Item is no longer active in this shop.';
      end if;
      if v_offer.retail_price_paise <> v_line.unit_price_paise then
        v_terms_changed := true;
        update public.order_lines
        set unit_price_paise = v_offer.retail_price_paise,
            line_total_paise = v_offer.retail_price_paise * v_line.quantity
        where id = v_line.id;
      end if;
      v_new_subtotal := v_new_subtotal + (v_offer.retail_price_paise * v_line.quantity);
    end loop;

    if v_terms_changed then
      v_next_status := 'NeedsConfirmation';
      update public.orders
      set status = v_next_status,
          subtotal_paise = v_new_subtotal,
          fee_paise = v_new_fee,
          total_paise = v_new_subtotal + v_new_fee,
          status_note = 'Price or delivery fee changed. Buyer confirmation required.',
          version = version + 1
      where id = v_order.id
      returning version into v_next_version;
      v_result := jsonb_build_object(
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'status', v_next_status,
        'total_paise', v_new_subtotal + v_new_fee,
        'version', v_next_version,
        'needs_confirmation', true
      );
      perform private.store_idempotency(v_uid, v_order.shop_org_id, 'order_' || p_action, p_idempotency_key, v_hash, v_result);
      return v_result;
    end if;

    -- Lock every stock row in deterministic SKU ASC order and verify full availability
    for v_line in select * from public.order_lines where order_id = v_order.id order by sku asc
    loop
      select * into v_stock
      from public.stock_balances
      where shop_org_id = v_order.shop_org_id and sku = v_line.sku
      for update;

      if not found or (v_stock.on_hand - v_stock.reserved - v_stock.held) < v_line.quantity then
        raise exception 'INSUFFICIENT_STOCK: Not enough available packs for SKU %.', v_line.sku;
      end if;
    end loop;

    -- Atomically reserve all lines & shared slot
    for v_line in select * from public.order_lines where order_id = v_order.id order by sku asc
    loop
      update public.stock_balances
      set reserved = reserved + v_line.quantity,
          version = version + 1
      where shop_org_id = v_order.shop_org_id and sku = v_line.sku
      returning * into v_stock;

      insert into public.stock_reservations (order_id, shop_org_id, sku, quantity, status)
      values (v_order.id, v_order.shop_org_id, v_line.sku, v_line.quantity, 'active');

      insert into public.inventory_movements (
        shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta,
        on_hand_after, reserved_after, held_after, reference_type, reference_id,
        actor_user_id, idempotency_key, note
      )
      values (
        v_order.shop_org_id, v_line.sku, 'order_reserved', 0, v_line.quantity, 0,
        v_stock.on_hand, v_stock.reserved, v_stock.held, 'order', v_order.id,
        v_uid, trim(p_idempotency_key), 'Reserved for order #' || v_order.order_number
      );
    end loop;

    if v_order.fulfilment_mode = 'pool' then
      update public.delivery_slots
      set reserved_count = reserved_count + 1,
          version = version + 1
      where id = v_order.slot_id;
    end if;

    v_next_status := 'Accepted';
    update public.orders
    set status = v_next_status,
        fee_paise = v_new_fee,
        total_paise = subtotal_paise + v_new_fee,
        accepted_at = now(),
        status_note = 'Accepted and reserved',
        version = version + 1
    where id = v_order.id
    returning version into v_next_version;

  -- Mark ready (preserves reservations and slot)
  elsif p_action = 'ready' then
    if not v_is_shop then
      raise exception 'FORBIDDEN: Only shop staff can mark orders ready.';
    end if;
    if v_order.status <> 'Accepted' then
      raise exception 'INVALID_TRANSITION: Only Accepted orders can be marked Ready.';
    end if;
    v_next_status := 'Ready';
    update public.orders
    set status = v_next_status,
        ready_at = now(),
        status_note = 'Packed and ready',
        version = version + 1
    where id = v_order.id
    returning version into v_next_version;

  -- Complete handoff (deducts on_hand and releases reservation atomically)
  elsif p_action = 'handoff' then
    if not v_is_shop then
      raise exception 'FORBIDDEN: Only shop staff can complete handoff.';
    end if;
    if v_order.status <> 'Ready' then
      raise exception 'INVALID_TRANSITION: Only Ready orders can be handed off.';
    end if;

    for v_res in
      select * from public.stock_reservations
      where order_id = v_order.id and status = 'active'
      order by sku asc
      for update
    loop
      select * into v_stock
      from public.stock_balances
      where shop_org_id = v_res.shop_org_id and sku = v_res.sku
      for update;

      update public.stock_balances
      set on_hand = on_hand - v_res.quantity,
          reserved = reserved - v_res.quantity,
          version = version + 1
      where shop_org_id = v_res.shop_org_id and sku = v_res.sku
      returning * into v_stock;

      update public.stock_reservations
      set status = 'consumed', resolved_at = now()
      where id = v_res.id;

      insert into public.inventory_movements (
        shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta,
        on_hand_after, reserved_after, held_after, reference_type, reference_id,
        actor_user_id, idempotency_key, note
      )
      values (
        v_res.shop_org_id, v_res.sku, 'order_handoff', -v_res.quantity, -v_res.quantity, 0,
        v_stock.on_hand, v_stock.reserved, v_stock.held, 'order', v_order.id,
        v_uid, trim(p_idempotency_key), 'Handed off order #' || v_order.order_number
      );
    end loop;

    v_next_status := 'Completed';
    update public.orders
    set status = v_next_status,
        completed_at = now(),
        status_note = 'Handed off',
        version = version + 1
    where id = v_order.id
    returning version into v_next_version;

  -- Decline (no stock change)
  elsif p_action = 'decline' then
    if not v_is_shop then
      raise exception 'FORBIDDEN: Only shop staff can decline orders.';
    end if;
    if v_order.status not in ('Requested', 'NeedsConfirmation') then
      raise exception 'INVALID_TRANSITION: Only Requested or NeedsConfirmation orders can be declined.';
    end if;
    v_next_status := 'Declined';
    update public.orders
    set status = v_next_status,
        declined_at = now(),
        status_note = left(coalesce(nullif(trim(p_reason), ''), 'Declined by shop'), 240),
        version = version + 1
    where id = v_order.id
    returning version into v_next_version;

  -- Cancel (buyer cancels Requested/NeedsConfirmation; shop cancels Accepted/Ready releasing reservations once)
  elsif p_action = 'cancel' then
    if v_order.status in ('Requested', 'NeedsConfirmation') then
      if not v_is_buyer and not v_is_shop then
        raise exception 'FORBIDDEN: Not permitted to cancel this order.';
      end if;
    elsif v_order.status in ('Accepted', 'Ready') then
      if not v_is_shop then
        raise exception 'FORBIDDEN: Ask the shop to cancel an already accepted order.';
      end if;
      -- Release active reservations exactly once
      for v_res in
        select * from public.stock_reservations
        where order_id = v_order.id and status = 'active'
        order by sku asc
        for update
      loop
        select * into v_stock
        from public.stock_balances
        where shop_org_id = v_res.shop_org_id and sku = v_res.sku
        for update;

        update public.stock_balances
        set reserved = reserved - v_res.quantity,
            version = version + 1
        where shop_org_id = v_res.shop_org_id and sku = v_res.sku
        returning * into v_stock;

        update public.stock_reservations
        set status = 'released', resolved_at = now()
        where id = v_res.id;

        insert into public.inventory_movements (
          shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta,
          on_hand_after, reserved_after, held_after, reference_type, reference_id,
          actor_user_id, idempotency_key, note
        )
        values (
          v_res.shop_org_id, v_res.sku, 'order_reservation_released', 0, -v_res.quantity, 0,
          v_stock.on_hand, v_stock.reserved, v_stock.held, 'order', v_order.id,
          v_uid, trim(p_idempotency_key), 'Released reservation for cancelled order #' || v_order.order_number
        );
      end loop;

      if v_order.fulfilment_mode = 'pool' and v_order.slot_id is not null then
        update public.delivery_slots
        set reserved_count = greatest(0, reserved_count - 1),
            version = version + 1
        where id = v_order.slot_id;
      end if;
    else
      raise exception 'INVALID_TRANSITION: Order in state % cannot be cancelled.', v_order.status;
    end if;

    v_next_status := 'Cancelled';
    update public.orders
    set status = v_next_status,
        cancelled_at = now(),
        status_note = left(coalesce(nullif(trim(p_reason), ''), 'Cancelled'), 240),
        version = version + 1
    where id = v_order.id
    returning version into v_next_version;
  end if;

  v_result := jsonb_build_object(
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'status', v_next_status,
    'version', v_next_version
  );
  perform private.store_idempotency(v_uid, v_order.shop_org_id, 'order_' || p_action, p_idempotency_key, v_hash, v_result);
  return v_result;
end;
$$;

-- Merchant updates delivery slot policy (version-checked)
create or replace function public.update_delivery_slot(
  p_shop_org_id uuid,
  p_slot_id uuid,
  p_capacity integer,
  p_is_open boolean,
  p_expected_version bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slot record;
  v_next_version bigint;
begin
  if not private.has_org_role(p_shop_org_id, array['owner', 'manager']::public.membership_role[]) then
    raise exception 'FORBIDDEN: Only shop owners or managers can update delivery slots.';
  end if;
  select * into v_slot
  from public.delivery_slots
  where id = p_slot_id and shop_org_id = p_shop_org_id
  for update;
  if not found then
    raise exception 'NOT_FOUND: Delivery slot not found.';
  end if;
  if v_slot.version <> p_expected_version then
    raise exception 'STALE_VERSION: Delivery slot was updated elsewhere.';
  end if;
  if p_capacity < (v_slot.seed_peer_count + v_slot.reserved_count) then
    raise exception 'INVALID_QUANTITY: Capacity cannot be lower than active reserved orders.';
  end if;

  update public.delivery_slots
  set capacity = p_capacity,
      is_open = p_is_open,
      version = version + 1
  where id = p_slot_id
  returning version into v_next_version;

  return jsonb_build_object('slot_id', p_slot_id, 'capacity', p_capacity, 'is_open', p_is_open, 'version', v_next_version);
end;
$$;

-- Merchant updates retail offer price/active flag
create or replace function public.update_shop_offer(
  p_shop_org_id uuid,
  p_sku integer,
  p_retail_price_paise integer,
  p_active boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_org_role(p_shop_org_id, array['owner', 'manager']::public.membership_role[]) then
    raise exception 'FORBIDDEN: Only shop owners or managers can update prices.';
  end if;
  if p_retail_price_paise <= 0 or p_retail_price_paise > 100000000 then
    raise exception 'INVALID_INPUT: Price must be positive integer paise.';
  end if;

  insert into public.shop_offers (shop_org_id, sku, retail_price_paise, active)
  values (p_shop_org_id, p_sku, p_retail_price_paise, p_active)
  on conflict (shop_org_id, sku) do update set
    retail_price_paise = excluded.retail_price_paise,
    active = excluded.active;

  insert into public.stock_balances (shop_org_id, sku, on_hand, reserved, held)
  values (p_shop_org_id, p_sku, 0, 0, 0)
  on conflict (shop_org_id, sku) do nothing;

  return jsonb_build_object('shop_org_id', p_shop_org_id, 'sku', p_sku, 'retail_price_paise', p_retail_price_paise, 'active', p_active);
end;
$$;

revoke all on function public.get_shop_quotes(jsonb, text) from public, anon;
revoke all on function public.place_order(uuid, jsonb, text, integer, text, text) from public, anon;
revoke all on function public.transition_order(uuid, text, bigint, text, integer, text) from public, anon;
revoke all on function public.update_delivery_slot(uuid, uuid, integer, boolean, bigint) from public, anon;
revoke all on function public.update_shop_offer(uuid, integer, integer, boolean) from public, anon;

grant execute on function public.get_shop_quotes(jsonb, text) to authenticated;
grant execute on function public.place_order(uuid, jsonb, text, integer, text, text) to authenticated;
grant execute on function public.transition_order(uuid, text, bigint, text, integer, text) to authenticated;
grant execute on function public.update_delivery_slot(uuid, uuid, integer, boolean, bigint) to authenticated;
grant execute on function public.update_shop_offer(uuid, integer, integer, boolean) to authenticated;
