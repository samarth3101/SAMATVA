-- SAMATVA Phase 3D: Durable rate limiting, redacted audit events, and extra policy/index hardening.

create table public.rate_limits (
  bucket_key text not null,
  window_start timestamptz not null,
  hit_count integer not null default 1 check (hit_count >= 1),
  primary key (bucket_key, window_start)
);

alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from public, anon, authenticated;

-- Append-only security & operational audit log (redacted payloads only; no secrets or raw PII)
create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete set null,
  actor_user_id uuid references auth.users(id) on delete set null,
  event_type text not null check (char_length(event_type) between 2 and 80),
  entity_type text not null check (char_length(entity_type) between 2 and 80),
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_events_org_created_idx on public.audit_events (organization_id, created_at desc);

alter table public.audit_events enable row level security;
revoke all on public.audit_events from public, anon, authenticated;
grant select on public.audit_events to authenticated;

create policy audit_events_select_owner on public.audit_events
  for select to authenticated
  using (
    organization_id is not null
    and private.has_org_role(organization_id, array['owner', 'manager']::public.membership_role[])
  );

create trigger audit_events_immutable
  before update or delete on public.audit_events
  for each row execute function private.forbid_ledger_mutation();

-- Authenticated rate limit check for high-sensitivity mutations
create or replace function public.consume_rate_limit(
  p_action text,
  p_max integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_key text;
  v_window timestamptz;
  v_hits integer;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if p_max < 1 or p_max > 1000 or p_window_seconds < 1 or p_window_seconds > 3600 then
    raise exception 'INVALID_INPUT: Invalid rate limit parameters.';
  end if;
  v_key := left(trim(p_action), 64) || ':' || v_uid::text;
  v_window := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);

  insert into public.rate_limits (bucket_key, window_start, hit_count)
  values (v_key, v_window, 1)
  on conflict (bucket_key, window_start) do update set
    hit_count = public.rate_limits.hit_count + 1
  returning hit_count into v_hits;

  return v_hits <= p_max;
end;
$$;

revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon;
grant execute on function public.consume_rate_limit(text, integer, integer) to authenticated;

-- Helpful lookup RPC for active shopkeepers to see linked suppliers (only basic org display fields)
create or replace function public.get_linked_suppliers(p_shop_org_id uuid)
returns table (
  supplier_org_id uuid,
  name text,
  city text,
  status text
)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.name, s.city, l.status
  from public.shop_supplier_links l
  join public.organizations o on o.id = l.supplier_org_id
  join public.suppliers s on s.organization_id = l.supplier_org_id
  where l.shop_org_id = p_shop_org_id
    and private.is_shop_member(p_shop_org_id)
    and o.is_active = true
  order by o.name asc;
$$;

-- Helpful lookup RPC for active suppliers to see linked shops (never exposes buyer PII, stock or retail prices)
create or replace function public.get_linked_shops(p_supplier_org_id uuid)
returns table (
  shop_org_id uuid,
  name text,
  locality text,
  status text
)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.name, o.locality, l.status
  from public.shop_supplier_links l
  join public.organizations o on o.id = l.shop_org_id
  where l.supplier_org_id = p_supplier_org_id
    and private.is_supplier_member(p_supplier_org_id)
    and o.is_active = true
  order by o.name asc;
$$;

-- Note: allow supplier to read basic buyer-free order number/info? No! Suppliers only see PO/Invoice/Claims.
-- Helpful read RPC for shop org members to view buyer display name ONLY for orders placed with THEIR shop (minimal PII).
create or replace function public.get_shop_orders_summary(p_shop_org_id uuid)
returns table (
  id uuid,
  order_number bigint,
  buyer_display_name text,
  fulfilment_mode text,
  delivery_window_label text,
  status text,
  subtotal_paise integer,
  fee_paise integer,
  total_paise integer,
  buyer_note text,
  status_note text,
  version bigint,
  created_at timestamptz,
  updated_at timestamptz,
  lines jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    o.id,
    o.order_number,
    coalesce(p.display_name, 'Shopper'),
    o.fulfilment_mode,
    o.delivery_window_label,
    o.status,
    o.subtotal_paise,
    o.fee_paise,
    o.total_paise,
    o.buyer_note,
    o.status_note,
    o.version,
    o.created_at,
    o.updated_at,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'sku', ol.sku,
            'pack_name', ol.pack_name_snapshot,
            'unit_label', ol.unit_label_snapshot,
            'unit_price_paise', ol.unit_price_paise,
            'quantity', ol.quantity,
            'line_total_paise', ol.line_total_paise
          ) order by ol.sku asc
        )
        from public.order_lines ol
        where ol.order_id = o.id
      ),
      '[]'::jsonb
    )
  from public.orders o
  left join public.profiles p on p.id = o.buyer_user_id
  where o.shop_org_id = p_shop_org_id
    and private.is_shop_member(p_shop_org_id)
  order by o.created_at desc;
$$;

-- Check constraint on org_kind matching shops/suppliers cleanly via trigger
create or replace function private.verify_org_kind_shop()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.organizations where id = new.organization_id and kind = 'shop') then
    raise exception 'INVALID_INPUT: Organization must be of kind shop.';
  end if;
  return new;
end;
$$;

create or replace function private.verify_org_kind_supplier()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.organizations where id = new.organization_id and kind = 'supplier') then
    raise exception 'INVALID_INPUT: Organization must be of kind supplier.';
  end if;
  return new;
end;
$$;

create trigger shops_verify_kind
  before insert or update on public.shops
  for each row execute function private.verify_org_kind_shop();

create trigger suppliers_verify_kind
  before insert or update on public.suppliers
  for each row execute function private.verify_org_kind_supplier();

-- Extra helpful indexes
create index if not exists stock_reservations_order_idx on public.stock_reservations (order_id) where status = 'active';
create index if not exists claim_allocations_claim_idx on public.claim_allocations (claim_id);
create index if not exists command_results_created_idx on public.command_results (created_at);

revoke all on function public.get_linked_suppliers(uuid) from public, anon;
revoke all on function public.get_linked_shops(uuid) from public, anon;
revoke all on function public.get_shop_orders_summary(uuid) from public, anon;

grant execute on function public.get_linked_suppliers(uuid) to authenticated;
grant execute on function public.get_linked_shops(uuid) to authenticated;
grant execute on function public.get_shop_orders_summary(uuid) to authenticated;

-- Also verify default privileges on public schema don't auto-expose future tables unexpectedly
alter default privileges in schema public revoke all on tables from public, anon;
alter default privileges in schema public revoke all on functions from public, anon;
