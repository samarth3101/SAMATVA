-- SAMATVA Phase 5 Universal Commerce Forward Migration (0010)
-- Covers Stages 5A (universal multi-capability workspaces),
-- 5B (dynamic catalogue, unit conversions, wholesale offers & services),
-- and 5C (connected B2C availability enquiries -> private B2B procurement requests
-- -> wholesale quotes -> PO -> physical receipt -> retail offer -> order,
-- plus adjacent service enquiries with zero physical inventory).
-- Preserves all Phase 3/4 records, historical SKUs 0-9, RLS isolation, and existing RPC signatures.

-- ─────────────────────────────────────────────────────────────────────────────
-- 5A · Multi-capability organizations & safe preference field
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.organizations
  add column if not exists capabilities text[] not null default '{}'::text[];

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.organizations'::regclass
      and conname = 'organizations_capabilities_check'
  ) then
    alter table public.organizations
      add constraint organizations_capabilities_check
      check (capabilities <@ array['buy','sell_retail','sell_wholesale','service_provider','procure']::text[]);
  end if;
end $$;

-- Fix latent 0001 trigger bug: PL/pgSQL evaluates both CASE branches against the active row type.
create or replace function private.trg_shop_sync_projection()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sku integer;
  v_shop_id uuid;
begin
  if tg_table_name = 'organizations' then
    v_shop_id := new.id;
  else
    v_shop_id := new.organization_id;
  end if;
  for v_sku in
    select f.sku from public.shop_offers f where f.shop_org_id = v_shop_id
  loop
    perform private.sync_availability_projection(v_shop_id, v_sku);
  end loop;
  return new;
end;
$$;

update public.organizations
set capabilities = case
  when kind = 'shop' then array['sell_retail','procure','buy']::text[]
  else array['sell_wholesale','buy']::text[]
end
where cardinality(capabilities) = 0;

-- Allow multi-capability organizations to hold both shops and suppliers records.
create or replace function private.verify_org_kind_shop()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.organizations
    where id = new.organization_id
      and (
        kind = 'shop'
        or 'sell_retail' = any(capabilities)
        or 'procure' = any(capabilities)
        or 'service_provider' = any(capabilities)
      )
  ) then
    raise exception 'INVALID_INPUT: Organization must have shop, retail, procure, or service_provider capability.';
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
  if not exists (
    select 1 from public.organizations
    where id = new.organization_id
      and (
        kind = 'supplier'
        or 'sell_wholesale' = any(capabilities)
      )
  ) then
    raise exception 'INVALID_INPUT: Organization must have supplier or sell_wholesale capability.';
  end if;
  return new;
end;
$$;

alter table public.profiles
  add column if not exists last_workspace_id uuid references public.organizations(id) on delete set null;

create or replace function public.get_my_workspaces_v2()
returns table (
  organization_id uuid,
  kind public.org_kind,
  slug text,
  name text,
  locality text,
  role public.membership_role,
  capabilities text[]
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    o.id as organization_id,
    o.kind,
    o.slug,
    o.name,
    o.locality,
    m.role,
    o.capabilities
  from public.memberships m
  join public.organizations o on o.id = m.organization_id
  where m.user_id = auth.uid()
    and m.status = 'active'
    and o.is_active = true
  order by o.created_at asc, o.name asc;
$$;

revoke all on function public.get_my_workspaces_v2() from public, anon;
grant execute on function public.get_my_workspaces_v2() to authenticated;

create or replace function private.has_org_capability(p_org_id uuid, p_cap text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and o.is_active = true
      and p_cap = any(o.capabilities)
  );
$$;

revoke all on function private.has_org_capability(uuid, text) from public, anon;
grant execute on function private.has_org_capability(uuid, text) to authenticated;

create or replace function public.create_business_workspace_v2(
  p_name text,
  p_locality text,
  p_capabilities text[],
  p_delivery_window_label text default '2–4 pm'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_verified timestamptz;
  v_name text := trim(coalesce(p_name, ''));
  v_locality text := trim(coalesce(p_locality, ''));
  v_caps text[];
  v_primary_kind public.org_kind;
  v_slug text;
  v_org_id uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  select email_confirmed_at into v_verified from auth.users where id = v_uid;
  if v_verified is null then
    raise exception 'EMAIL_NOT_VERIFIED: Verify your email before creating a business workspace.';
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'INVALID_INPUT: Business name must be 2 to 120 characters.';
  end if;
  if char_length(v_locality) < 2 or char_length(v_locality) > 120 then
    raise exception 'INVALID_INPUT: Locality must be 2 to 120 characters.';
  end if;

  select coalesce(array_agg(distinct x order by x), '{}'::text[]) into v_caps
  from unnest(coalesce(p_capabilities, '{}'::text[])) x
  where x in ('buy','sell_retail','sell_wholesale','service_provider','procure');

  if cardinality(v_caps) = 0 then
    raise exception 'INVALID_INPUT: Select at least one business capability.';
  end if;
  if not ('buy' = any(v_caps)) then
    v_caps := array_append(v_caps, 'buy');
  end if;

  v_primary_kind := case
    when ('sell_retail' = any(v_caps) or 'service_provider' = any(v_caps) or 'procure' = any(v_caps)) then 'shop'::public.org_kind
    else 'supplier'::public.org_kind
  end;

  v_slug := left(
    regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'),
    44
  ) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  v_slug := trim(both '-' from v_slug);
  if char_length(v_slug) < 3 then
    v_slug := 'biz-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  end if;

  insert into public.organizations (kind, slug, name, locality, capabilities, created_by)
  values (v_primary_kind, v_slug, v_name, v_locality, v_caps, v_uid)
  returning id into v_org_id;

  insert into public.memberships (organization_id, user_id, role, status, granted_by)
  values (v_org_id, v_uid, 'owner', 'active', v_uid);

  if v_primary_kind = 'shop' then
    insert into public.shops (organization_id, distance_meters, delivery_window_label, accepting_orders)
    values (v_org_id, 600, coalesce(nullif(trim(p_delivery_window_label), ''), '2–4 pm'), true);
  end if;
  if 'sell_wholesale' = any(v_caps) then
    insert into public.suppliers (organization_id, city, accepting_orders)
    values (v_org_id, v_locality, true)
    on conflict (organization_id) do nothing;
  end if;

  return jsonb_build_object(
    'organization_id', v_org_id,
    'kind', v_primary_kind,
    'slug', v_slug,
    'name', v_name,
    'locality', v_locality,
    'capabilities', to_jsonb(v_caps),
    'role', 'owner'
  );
end;
$$;

-- Safe UI-only workspace preference update (validates membership; NEVER grants privileges)
create or replace function public.set_last_workspace_preference(p_org_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if p_org_id is not null and not exists (
    select 1 from public.memberships m
    where m.organization_id = p_org_id
      and m.user_id = auth.uid()
      and m.status = 'active'
  ) then
    raise exception 'FORBIDDEN: You are not an active member of that workspace.';
  end if;
  update public.profiles
  set last_workspace_id = p_org_id
  where id = auth.uid();
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5B · Dynamic catalogue, categories, unit conversions, wholesale offers & services
-- ─────────────────────────────────────────────────────────────────────────────
do $$
declare
  v_con text;
begin
  for v_con in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.catalog_variants'::regclass
      and c.contype = 'c'
      and (
        c.conname = 'catalog_variants_sku_check'
        or pg_get_constraintdef(c.oid) like '%<= 99%'
        or pg_get_constraintdef(c.oid) like '%between 0 and 99%'
      )
  loop
    execute format('alter table public.catalog_variants drop constraint %I', v_con);
  end loop;
  if not exists (
    select 1 from pg_constraint c
    where c.conrelid = 'public.catalog_variants'::regclass
      and c.conname = 'catalog_variants_sku_nonneg_check'
  ) then
    alter table public.catalog_variants
      add constraint catalog_variants_sku_nonneg_check check (sku >= 0);
  end if;
  -- Lift legacy 20-unit retail order line cap so wholesale/bulk enquiries (e.g. 30 notebooks) convert cleanly.
  alter table public.order_lines drop constraint if exists order_lines_quantity_check;
  alter table public.order_lines
    add constraint order_lines_quantity_check check (quantity >= 1 and quantity <= 9999);
end $$;

create sequence if not exists public.catalog_variant_sku_seq start with 100 increment by 1;

create table if not exists public.catalog_categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  name_en text not null,
  name_mr text not null default '',
  name_hi text not null default '',
  parent_id uuid references public.catalog_categories(id) on delete set null,
  item_kind text not null default 'product' check (item_kind in ('product','service','both')),
  sort_order integer not null default 100,
  created_at timestamptz not null default now()
);

create table if not exists public.catalog_products (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
  category_id uuid not null references public.catalog_categories(id),
  item_kind text not null default 'product' check (item_kind in ('product','service')),
  name_en text not null,
  name_mr text not null default '',
  name_hi text not null default '',
  description text not null default '',
  created_by_org_id uuid references public.organizations(id) on delete set null,
  is_published boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.catalog_variants
  add column if not exists id uuid not null default gen_random_uuid(),
  add column if not exists product_id uuid references public.catalog_products(id),
  add column if not exists item_kind text not null default 'product',
  add column if not exists unit_code text not null default 'pack',
  add column if not exists base_unit_qty numeric not null default 1,
  add column if not exists pack_spec text not null default '',
  add column if not exists attributes jsonb not null default '{}'::jsonb,
  add column if not exists created_by_org_id uuid references public.organizations(id) on delete set null,
  add column if not exists is_published boolean not null default true,
  add column if not exists visibility text not null default 'public';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.catalog_variants'::regclass and conname = 'catalog_variants_id_unique'
  ) then
    alter table public.catalog_variants add constraint catalog_variants_id_unique unique (id);
  end if;
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.catalog_variants'::regclass and conname = 'catalog_variants_item_kind_check'
  ) then
    alter table public.catalog_variants add constraint catalog_variants_item_kind_check check (item_kind in ('product','service'));
  end if;
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.catalog_variants'::regclass and conname = 'catalog_variants_base_unit_qty_check'
  ) then
    alter table public.catalog_variants add constraint catalog_variants_base_unit_qty_check check (base_unit_qty > 0);
  end if;
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.catalog_variants'::regclass and conname = 'catalog_variants_visibility_check'
  ) then
    alter table public.catalog_variants add constraint catalog_variants_visibility_check check (visibility in ('public','org_private'));
  end if;
end $$;

-- Seed stable universal categories (safe idempotent upsert on any dev/prod DB)
insert into public.catalog_categories (slug, name_en, name_mr, name_hi, item_kind, sort_order)
values
  ('grocery', 'Grocery & pantry', 'किराणा आणि धान्य', 'किराना और राशन', 'product', 10),
  ('stationery', 'Stationery & office', 'स्टेशनरी', 'स्टेशनरी', 'product', 20),
  ('construction', 'Construction materials', 'बांधकाम साहित्य', 'निर्माण सामग्री', 'product', 30),
  ('restaurant', 'Restaurant procurement', 'रेस्टॉरंट पुरवठा', 'रेस्टोरेंट आपूर्ति', 'product', 40),
  ('services', 'Local services', 'स्थानिक सेवा', 'स्थानीय सेवाएं', 'service', 50)
on conflict (slug) do nothing;

-- Backfill existing grocery variants (SKUs 0-9) into dynamic products without touching IDs
do $$
declare
  v_cat uuid;
  v_prod uuid;
  v_row record;
begin
  select id into v_cat from public.catalog_categories where slug = 'grocery';
  for v_row in
    select sku, code, name_en, name_mr, name_hi, unit_label
    from public.catalog_variants
    where sku between 0 and 9 and product_id is null
  loop
    insert into public.catalog_products (slug, category_id, item_kind, name_en, name_mr, name_hi)
    values (
      case when v_row.sku in (8, 9) then 'grocery-tea' else 'grocery-' || v_row.code end,
      v_cat,
      'product',
      case when v_row.sku in (8, 9) then 'Tea' else v_row.name_en end,
      case when v_row.sku in (8, 9) then 'चहा' else v_row.name_mr end,
      case when v_row.sku in (8, 9) then 'चाय' else v_row.name_hi end
    )
    on conflict (slug) do update set name_en = excluded.name_en
    returning id into v_prod;

    update public.catalog_variants
    set product_id = v_prod,
        pack_spec = v_row.unit_label,
        unit_code = case
          when v_row.unit_label like '%L%' then 'bottle_l'
          when v_row.unit_label like '%kg%' then 'pack_kg'
          when v_row.unit_label like '%bunch%' then 'bunch'
          else 'pack_g'
        end
    where sku = v_row.sku;
  end loop;
end $$;

create table if not exists public.unit_conversions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references public.catalog_products(id) on delete cascade,
  from_variant_sku integer not null references public.catalog_variants(sku),
  to_variant_sku integer not null references public.catalog_variants(sku),
  multiplier numeric not null check (multiplier > 0),
  label text not null check (char_length(trim(label)) between 2 and 120),
  approved_by_org_id uuid references public.organizations(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (from_variant_sku, to_variant_sku)
);

-- Strictly private wholesale offers (never visible to buyers or unlinked shops)
create table if not exists public.wholesale_offers (
  id uuid primary key default gen_random_uuid(),
  supplier_org_id uuid not null references public.suppliers(organization_id) on delete cascade,
  sku integer not null references public.catalog_variants(sku),
  pack_label text not null check (char_length(trim(pack_label)) between 2 and 80),
  units_per_pack integer not null default 1 check (units_per_pack >= 1),
  unit_price_paise integer not null check (unit_price_paise > 0),
  moq_packs integer not null default 1 check (moq_packs >= 1),
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (supplier_org_id, sku)
);

create trigger wholesale_offers_set_updated_at
  before update on public.wholesale_offers
  for each row execute function private.set_updated_at();

-- Service listings (NEVER create stock_balances or inventory_movements!)
create table if not exists public.service_listings (
  id uuid primary key default gen_random_uuid(),
  provider_org_id uuid not null references public.organizations(id) on delete cascade,
  category_id uuid not null references public.catalog_categories(id),
  variant_sku integer not null references public.catalog_variants(sku),
  title text not null check (char_length(trim(title)) between 2 and 120),
  description text not null default '' check (char_length(description) <= 400),
  scope_text text not null default '' check (char_length(scope_text) <= 240),
  service_area text not null check (char_length(trim(service_area)) between 2 and 120),
  timing_label text not null default 'By appointment' check (char_length(trim(timing_label)) between 2 and 80),
  indicative_price_paise integer check (indicative_price_paise is null or indicative_price_paise >= 0),
  quote_required boolean not null default true,
  active boolean not null default true,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger service_listings_set_updated_at
  before update on public.service_listings
  for each row execute function private.set_updated_at();

-- Hard DB invariant: service SKUs can NEVER enter stock_balances or inventory_movements!
create or replace function private.block_service_inventory()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
begin
  select item_kind into v_kind from public.catalog_variants where sku = new.sku;
  if v_kind = 'service' then
    raise exception 'INVALID_INPUT: Service items (%) cannot hold physical stock or create inventory movements.', new.sku;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_stock_balances_no_services on public.stock_balances;
create trigger trg_stock_balances_no_services
  before insert or update on public.stock_balances
  for each row execute function private.block_service_inventory();

drop trigger if exists trg_inventory_movements_no_services on public.inventory_movements;
create trigger trg_inventory_movements_no_services
  before insert on public.inventory_movements
  for each row execute function private.block_service_inventory();

-- Dynamic merchant variant creation & publishing (outside hardcoded 0-9 demo range!)
create or replace function public.create_catalog_variant(
  p_org_id uuid,
  p_category_slug text,
  p_name_en text,
  p_unit_label text,
  p_name_mr text default '',
  p_name_hi text default '',
  p_aliases text[] default '{}',
  p_attributes jsonb default '{}'::jsonb,
  p_retail_price_paise integer default null,
  p_initial_stock integer default 0,
  p_carton_size integer default null,
  p_carton_label text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cat_id uuid;
  v_prod_id uuid;
  v_sku integer;
  v_carton_sku integer;
  v_code text;
  v_name text := trim(coalesce(p_name_en, ''));
  v_unit text := trim(coalesce(p_unit_label, ''));
  v_is_shop boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  if not exists (
    select 1 from public.memberships m
    where m.organization_id = p_org_id
      and m.user_id = v_uid
      and m.status = 'active'
      and m.role in ('owner', 'manager')
  ) then
    raise exception 'FORBIDDEN: Only active business owners or managers can create catalogue variants.';
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'INVALID_INPUT: Product name must be 2 to 120 characters.';
  end if;
  if char_length(v_unit) < 1 or char_length(v_unit) > 48 then
    raise exception 'INVALID_INPUT: Unit label is required.';
  end if;
  if p_initial_stock < 0 or p_initial_stock > 50000 then
    raise exception 'INVALID_QUANTITY: Opening stock must be between 0 and 50000.';
  end if;
  if p_retail_price_paise is not null and p_retail_price_paise <= 0 then
    raise exception 'INVALID_INPUT: Retail price must be positive.';
  end if;

  select id into v_cat_id from public.catalog_categories where slug = trim(p_category_slug);
  if v_cat_id is null then
    raise exception 'NOT_FOUND: Unknown category %.', p_category_slug;
  end if;

  v_sku := nextval('public.catalog_variant_sku_seq')::integer;
  v_code := left(regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'), 40) || '-' || v_sku::text;

  insert into public.catalog_products (
    slug, category_id, item_kind, name_en, name_mr, name_hi, created_by_org_id, is_published
  )
  values (
    v_code, v_cat_id, 'product', v_name,
    coalesce(nullif(trim(p_name_mr), ''), v_name),
    coalesce(nullif(trim(p_name_hi), ''), v_name),
    p_org_id, true
  )
  returning id into v_prod_id;

  insert into public.catalog_variants (
    sku, code, product_id, item_kind, name_en, unit_label, pack_spec,
    name_mr, name_hi, aliases, sort_order, attributes, created_by_org_id, is_published, visibility
  )
  values (
    v_sku, v_code, v_prod_id, 'product', v_name, v_unit, v_unit,
    coalesce(nullif(trim(p_name_mr), ''), v_name),
    coalesce(nullif(trim(p_name_hi), ''), v_name),
    coalesce(p_aliases, '{}'::text[]),
    v_sku,
    coalesce(p_attributes, '{}'::jsonb),
    p_org_id, true, 'public'
  );

  if p_carton_size is not null and p_carton_size > 1 then
    v_carton_sku := nextval('public.catalog_variant_sku_seq')::integer;
    insert into public.catalog_variants (
      sku, code, product_id, item_kind, name_en, unit_label, pack_spec,
      name_mr, name_hi, aliases, sort_order, base_unit_qty, attributes, created_by_org_id, is_published, visibility
    )
    values (
      v_carton_sku, v_code || '-carton-' || p_carton_size::text, v_prod_id, 'product',
      v_name, coalesce(nullif(trim(p_carton_label), ''), 'carton of ' || p_carton_size::text),
      coalesce(nullif(trim(p_carton_label), ''), 'carton of ' || p_carton_size::text),
      coalesce(nullif(trim(p_name_mr), ''), v_name),
      coalesce(nullif(trim(p_name_hi), ''), v_name),
      coalesce(p_aliases, '{}'::text[]),
      v_carton_sku,
      p_carton_size,
      coalesce(p_attributes, '{}'::jsonb) || jsonb_build_object('pack_multiplier', p_carton_size),
      p_org_id, true, 'public'
    );
    insert into public.unit_conversions (product_id, from_variant_sku, to_variant_sku, multiplier, label, approved_by_org_id)
    values (
      v_prod_id, v_carton_sku, v_sku, p_carton_size,
      '1 ' || coalesce(nullif(trim(p_carton_label), ''), 'carton') || ' = ' || p_carton_size::text || ' × ' || v_unit,
      p_org_id
    );
  end if;

  select exists (select 1 from public.shops where organization_id = p_org_id) into v_is_shop;
  if v_is_shop and p_retail_price_paise is not null then
    insert into public.shop_offers (shop_org_id, sku, retail_price_paise, active)
    values (p_org_id, v_sku, p_retail_price_paise, true)
    on conflict (shop_org_id, sku) do update
      set retail_price_paise = excluded.retail_price_paise, active = true;

    insert into public.stock_balances (shop_org_id, sku, on_hand, reserved, held, last_confirmed_at)
    values (p_org_id, v_sku, p_initial_stock, 0, 0, case when p_initial_stock > 0 then now() else null end)
    on conflict (shop_org_id, sku) do nothing;

    if p_initial_stock > 0 then
      insert into public.inventory_movements (
        shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta,
        on_hand_after, reserved_after, held_after, reference_type, actor_user_id, note
      )
      values (
        p_org_id, v_sku, 'opening_seed', p_initial_stock, 0, 0,
        p_initial_stock, 0, 0, 'catalog_create', v_uid, 'Merchant-declared opening stock'
      );
    end if;

    perform private.sync_availability_projection(p_org_id, v_sku);
    perform private.emit_broadcast('catalog:public', 'catalog_changed', jsonb_build_object('sku', v_sku, 'shop_org_id', p_org_id));
  end if;

  return jsonb_build_object(
    'sku', v_sku,
    'product_id', v_prod_id,
    'carton_sku', v_carton_sku,
    'code', v_code,
    'name_en', v_name,
    'unit_label', v_unit
  );
end;
$$;

create or replace function public.create_service_listing(
  p_org_id uuid,
  p_title text,
  p_description text,
  p_scope_text text,
  p_service_area text,
  p_timing_label text default 'By appointment',
  p_indicative_price_paise integer default null,
  p_quote_required boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cat_id uuid;
  v_prod_id uuid;
  v_sku integer;
  v_listing_id uuid;
  v_title text := trim(coalesce(p_title, ''));
  v_slug text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  if not exists (
    select 1 from public.memberships m
    where m.organization_id = p_org_id and m.user_id = v_uid and m.status = 'active' and m.role in ('owner','manager')
  ) then
    raise exception 'FORBIDDEN: Only active owners or managers can publish service listings.';
  end if;
  if not private.has_org_capability(p_org_id, 'service_provider') then
    raise exception 'FORBIDDEN: This workspace does not hold the service_provider capability.';
  end if;
  if char_length(v_title) < 2 or char_length(v_title) > 120 then
    raise exception 'INVALID_INPUT: Service title must be 2 to 120 characters.';
  end if;

  select id into v_cat_id from public.catalog_categories where slug = 'services';
  v_sku := nextval('public.catalog_variant_sku_seq')::integer;
  v_slug := left(regexp_replace(lower(v_title), '[^a-z0-9]+', '-', 'g'), 40) || '-svc-' || v_sku::text;

  insert into public.catalog_products (slug, category_id, item_kind, name_en, name_mr, name_hi, description, created_by_org_id)
  values (v_slug, v_cat_id, 'service', v_title, v_title, v_title, coalesce(trim(p_description), ''), p_org_id)
  returning id into v_prod_id;

  insert into public.catalog_variants (
    sku, code, product_id, item_kind, name_en, unit_label, pack_spec,
    name_mr, name_hi, sort_order, created_by_org_id, is_published, visibility
  )
  values (
    v_sku, v_slug, v_prod_id, 'service', v_title, 'service', 'appointment',
    v_title, v_title, v_sku, p_org_id, true, 'public'
  );

  insert into public.service_listings (
    provider_org_id, category_id, variant_sku, title, description,
    scope_text, service_area, timing_label, indicative_price_paise, quote_required, active
  )
  values (
    p_org_id, v_cat_id, v_sku, v_title, coalesce(trim(p_description), ''),
    coalesce(trim(p_scope_text), ''), trim(p_service_area),
    coalesce(nullif(trim(p_timing_label), ''), 'By appointment'),
    p_indicative_price_paise, coalesce(p_quote_required, true), true
  )
  returning id into v_listing_id;

  perform private.emit_broadcast('catalog:public', 'catalog_changed', jsonb_build_object('service_id', v_listing_id));
  return jsonb_build_object('service_id', v_listing_id, 'sku', v_sku, 'title', v_title);
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5C · Availability enquiries, private B2B procurement requests, wholesale quotes & services
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.availability_enquiries (
  id uuid primary key default gen_random_uuid(),
  enquiry_number bigint generated always as identity (start with 201),
  buyer_user_id uuid not null references auth.users(id),
  shop_org_id uuid not null references public.shops(organization_id),
  sku integer not null references public.catalog_variants(sku),
  requested_qty integer not null check (requested_qty between 1 and 9999),
  requested_date date not null,
  pickup_location text not null check (char_length(trim(pickup_location)) between 2 and 120),
  fulfilment_mode text not null default 'pickup' check (fulfilment_mode in ('pickup','pool')),
  buyer_note text not null default '' check (char_length(buyer_note) <= 240),
  status text not null default 'open' check (
    status in ('open','restocking','ready_to_offer','offered','customer_confirmed','declined','cancelled')
  ),
  retail_offer_unit_paise integer check (retail_offer_unit_paise is null or retail_offer_unit_paise > 0),
  retail_offer_total_paise integer check (retail_offer_total_paise is null or retail_offer_total_paise > 0),
  retail_offer_window text check (retail_offer_window is null or char_length(retail_offer_window) <= 80),
  retail_offer_expires_at timestamptz,
  linked_order_id uuid references public.orders(id) on delete set null,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger availability_enquiries_set_updated_at
  before update on public.availability_enquiries
  for each row execute function private.set_updated_at();

create table if not exists public.procurement_requests (
  id uuid primary key default gen_random_uuid(),
  request_number bigint generated always as identity (start with 301),
  retailer_org_id uuid not null references public.shops(organization_id),
  supplier_org_id uuid not null references public.suppliers(organization_id),
  sku integer not null references public.catalog_variants(sku),
  carton_size integer not null default 1 check (carton_size >= 1),
  requested_qty integer not null check (requested_qty between 1 and 50000),
  due_date date not null,
  note text not null default '' check (char_length(note) <= 240),
  status text not null default 'draft' check (
    status in ('draft','sent','quoted','approved','po_created','partially_received','received','declined','cancelled')
  ),
  linked_po_id uuid references public.purchase_orders(id) on delete set null,
  linked_invoice_id uuid references public.supplier_invoices(id) on delete set null,
  version integer not null default 1 check (version >= 1),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger procurement_requests_set_updated_at
  before update on public.procurement_requests
  for each row execute function private.set_updated_at();

-- Strictly retailer-private bridge linking a customer enquiry to a B2B restock request.
-- Suppliers CANNOT read this table or infer customer identity / demand triggers!
create table if not exists public.enquiry_procurement_links (
  id uuid primary key default gen_random_uuid(),
  retailer_org_id uuid not null references public.shops(organization_id),
  enquiry_id uuid not null references public.availability_enquiries(id) on delete cascade,
  procurement_request_id uuid not null references public.procurement_requests(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (enquiry_id, procurement_request_id)
);

-- Strictly private wholesale quotes between retailer and supplier (buyers see ZERO rows!)
create table if not exists public.supplier_quotes (
  id uuid primary key default gen_random_uuid(),
  procurement_request_id uuid not null references public.procurement_requests(id) on delete cascade,
  retailer_org_id uuid not null references public.shops(organization_id),
  supplier_org_id uuid not null references public.suppliers(organization_id),
  sku integer not null references public.catalog_variants(sku),
  cartons integer not null check (cartons >= 1),
  units_per_carton integer not null check (units_per_carton >= 1),
  total_units integer generated always as (cartons * units_per_carton) stored,
  unit_price_paise integer not null check (unit_price_paise > 0),
  delivery_fee_paise integer not null default 0 check (delivery_fee_paise >= 0),
  delivered_total_paise integer not null check (delivered_total_paise > 0),
  arrival_window text not null check (char_length(trim(arrival_window)) between 2 and 80),
  expires_at timestamptz not null,
  note text not null default '' check (char_length(note) <= 240),
  status text not null default 'sent' check (status in ('sent','approved','declined','expired','withdrawn')),
  version integer not null default 1 check (version >= 1),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger supplier_quotes_set_updated_at
  before update on public.supplier_quotes
  for each row execute function private.set_updated_at();

create table if not exists public.service_enquiries (
  id uuid primary key default gen_random_uuid(),
  enquiry_number bigint generated always as identity (start with 401),
  buyer_user_id uuid not null references auth.users(id),
  provider_org_id uuid not null references public.organizations(id),
  service_listing_id uuid not null references public.service_listings(id),
  requested_date date not null,
  service_area text not null check (char_length(trim(service_area)) between 2 and 120),
  scope_note text not null default '' check (char_length(scope_note) <= 300),
  quoted_price_paise integer check (quoted_price_paise is null or quoted_price_paise >= 0),
  proposed_slot_label text check (proposed_slot_label is null or char_length(proposed_slot_label) <= 80),
  quote_expires_at timestamptz,
  provider_note text not null default '' check (char_length(provider_note) <= 240),
  status text not null default 'open' check (status in ('open','quoted','accepted','declined','cancelled')),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger service_enquiries_set_updated_at
  before update on public.service_enquiries
  for each row execute function private.set_updated_at();

-- Enable RLS and revoke all direct writes from public/anon/authenticated
alter table public.catalog_categories enable row level security;
alter table public.catalog_products enable row level security;
alter table public.unit_conversions enable row level security;
alter table public.wholesale_offers enable row level security;
alter table public.service_listings enable row level security;
alter table public.availability_enquiries enable row level security;
alter table public.procurement_requests enable row level security;
alter table public.enquiry_procurement_links enable row level security;
alter table public.supplier_quotes enable row level security;
alter table public.service_enquiries enable row level security;

revoke all on public.catalog_categories, public.catalog_products, public.unit_conversions,
  public.wholesale_offers, public.service_listings, public.availability_enquiries,
  public.procurement_requests, public.enquiry_procurement_links, public.supplier_quotes,
  public.service_enquiries from public, anon, authenticated;

grant select on public.catalog_categories, public.catalog_products, public.unit_conversions,
  public.wholesale_offers, public.service_listings, public.availability_enquiries,
  public.procurement_requests, public.enquiry_procurement_links, public.supplier_quotes,
  public.service_enquiries to authenticated;

create policy cat_categories_read on public.catalog_categories for select to authenticated using (true);
create policy cat_products_read on public.catalog_products for select to authenticated using (is_published = true or (created_by_org_id is not null and private.is_org_member(created_by_org_id)));
create policy unit_conv_read on public.unit_conversions for select to authenticated using (true);

create policy wholesale_offers_read on public.wholesale_offers for select to authenticated
  using (
    private.is_supplier_member(supplier_org_id)
    or exists (
      select 1 from public.shop_supplier_links l
      where l.supplier_org_id = wholesale_offers.supplier_org_id
        and l.status = 'active'
        and private.is_shop_member(l.shop_org_id)
    )
  );

create policy service_listings_read on public.service_listings for select to authenticated
  using (active = true or private.is_org_member(provider_org_id));

create policy avail_enq_read on public.availability_enquiries for select to authenticated
  using (buyer_user_id = auth.uid() or private.is_shop_member(shop_org_id));

create policy proc_req_read on public.procurement_requests for select to authenticated
  using (
    private.is_shop_member(retailer_org_id)
    or (status <> 'draft' and private.is_supplier_member(supplier_org_id))
  );

create policy enq_proc_links_read on public.enquiry_procurement_links for select to authenticated
  using (private.is_shop_member(retailer_org_id));

create policy sup_quotes_read on public.supplier_quotes for select to authenticated
  using (private.is_shop_member(retailer_org_id) or private.is_supplier_member(supplier_org_id));

create policy svc_enq_read on public.service_enquiries for select to authenticated
  using (buyer_user_id = auth.uid() or private.is_org_member(provider_org_id));

-- ─────────────────────────────────────────────────────────────────────────────
-- 5C Transactional RPCs
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.create_availability_enquiry(
  p_shop_org_id uuid,
  p_sku integer,
  p_requested_qty integer,
  p_requested_date date,
  p_pickup_location text,
  p_fulfilment_mode text default 'pickup',
  p_buyer_note text default '',
  p_idempotency_key text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_kind text;
  v_hash text;
  v_cached jsonb;
  v_id uuid;
  v_num bigint;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  if not exists (select 1 from public.shops where organization_id = p_shop_org_id) then
    raise exception 'NOT_FOUND: Selected shop does not exist.';
  end if;
  select item_kind into v_kind from public.catalog_variants where sku = p_sku and is_published = true;
  if v_kind is null or v_kind <> 'product' then
    raise exception 'INVALID_INPUT: Select a valid published product variant.';
  end if;
  if p_requested_qty < 1 or p_requested_qty > 9999 then
    raise exception 'INVALID_QUANTITY: Requested quantity must be between 1 and 9999.';
  end if;
  if p_requested_date < private.business_date() then
    raise exception 'INVALID_INPUT: Requested date cannot be in the past.';
  end if;
  if p_fulfilment_mode not in ('pickup','pool') then
    raise exception 'INVALID_INPUT: Invalid fulfilment mode.';
  end if;

  v_hash := private.canonical_sha256(jsonb_build_object(
    'shop', p_shop_org_id, 'sku', p_sku, 'qty', p_requested_qty,
    'date', p_requested_date, 'loc', trim(p_pickup_location), 'mode', p_fulfilment_mode
  ));
  if trim(coalesce(p_idempotency_key, '')) <> '' then
    v_cached := private.check_idempotency(v_uid, p_shop_org_id, 'create_enquiry', p_idempotency_key, v_hash);
    if v_cached is not null then return v_cached; end if;
  end if;

  insert into public.availability_enquiries (
    buyer_user_id, shop_org_id, sku, requested_qty, requested_date,
    pickup_location, fulfilment_mode, buyer_note, status
  )
  values (
    v_uid, p_shop_org_id, p_sku, p_requested_qty, p_requested_date,
    left(trim(p_pickup_location), 120), p_fulfilment_mode, left(trim(coalesce(p_buyer_note, '')), 240), 'open'
  )
  returning id, enquiry_number into v_id, v_num;

  v_result := jsonb_build_object('enquiry_id', v_id, 'enquiry_number', v_num, 'status', 'open');
  if trim(coalesce(p_idempotency_key, '')) <> '' then
    perform private.store_idempotency(v_uid, p_shop_org_id, 'create_enquiry', p_idempotency_key, v_hash, v_result);
  end if;

  perform private.emit_broadcast('shop:' || p_shop_org_id::text, 'shop_changed', jsonb_build_object('entity','availability_enquiry','id',v_id));
  perform private.emit_broadcast('buyer:' || v_uid::text, 'buyer_changed', jsonb_build_object('entity','availability_enquiry','id',v_id));
  return v_result;
end;
$$;

create or replace function public.create_procurement_request(
  p_retailer_org_id uuid,
  p_supplier_org_id uuid,
  p_sku integer,
  p_requested_qty integer,
  p_carton_size integer,
  p_due_date date,
  p_note text default '',
  p_source_enquiry_id uuid default null,
  p_send boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_num bigint;
  v_status text := case when p_send then 'sent' else 'draft' end;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  if not private.is_shop_member(p_retailer_org_id) then
    raise exception 'FORBIDDEN: Only shop members can create procurement requests.';
  end if;
  if not exists (
    select 1 from public.shop_supplier_links l
    where l.shop_org_id = p_retailer_org_id and l.supplier_org_id = p_supplier_org_id and l.status = 'active'
  ) then
    raise exception 'FORBIDDEN: Supplier link must be mutually approved and active.';
  end if;
  if not exists (select 1 from public.catalog_variants where sku = p_sku and item_kind = 'product') then
    raise exception 'INVALID_INPUT: Select a valid physical product SKU.';
  end if;
  if p_requested_qty < 1 or p_requested_qty > 50000 or p_carton_size < 1 then
    raise exception 'INVALID_QUANTITY: Invalid procurement quantity or carton multiplier.';
  end if;

  if p_source_enquiry_id is not null then
    perform 1 from public.availability_enquiries
    where id = p_source_enquiry_id and shop_org_id = p_retailer_org_id
    for update;
    if not found then
      raise exception 'NOT_FOUND: Linked customer enquiry not found for this shop.';
    end if;
  end if;

  insert into public.procurement_requests (
    retailer_org_id, supplier_org_id, sku, carton_size, requested_qty, due_date, note, status, created_by
  )
  values (
    p_retailer_org_id, p_supplier_org_id, p_sku, p_carton_size, p_requested_qty, p_due_date,
    left(trim(coalesce(p_note, '')), 240), v_status, v_uid
  )
  returning id, request_number into v_id, v_num;

  if p_source_enquiry_id is not null then
    insert into public.enquiry_procurement_links (retailer_org_id, enquiry_id, procurement_request_id)
    values (p_retailer_org_id, p_source_enquiry_id, v_id)
    on conflict do nothing;

    update public.availability_enquiries
    set status = case when p_send and status = 'open' then 'restocking' else status end,
        version = version + 1
    where id = p_source_enquiry_id and shop_org_id = p_retailer_org_id;
  end if;

  perform private.emit_broadcast('shop:' || p_retailer_org_id::text, 'shop_changed', jsonb_build_object('entity','procurement_request','id',v_id));
  if p_send then
    perform private.emit_broadcast('supplier:' || p_supplier_org_id::text, 'supplier_changed', jsonb_build_object('entity','procurement_request','id',v_id));
  end if;
  return jsonb_build_object('request_id', v_id, 'request_number', v_num, 'status', v_status);
end;
$$;

create or replace function public.submit_supplier_quote(
  p_procurement_request_id uuid,
  p_cartons integer,
  p_units_per_carton integer,
  p_unit_price_paise integer,
  p_delivery_fee_paise integer,
  p_arrival_window text,
  p_expires_at timestamptz,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_req record;
  v_total integer;
  v_qid uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  select * into v_req from public.procurement_requests where id = p_procurement_request_id for update;
  if not found then raise exception 'NOT_FOUND: Procurement request not found.'; end if;
  if not private.is_supplier_member(v_req.supplier_org_id) then
    raise exception 'FORBIDDEN: Only the addressed supplier can submit a quote.';
  end if;
  if v_req.status not in ('sent','quoted') then
    raise exception 'INVALID_TRANSITION: Cannot quote a request in status %.', v_req.status;
  end if;
  if p_cartons < 1 or p_units_per_carton < 1 or p_unit_price_paise <= 0 or p_delivery_fee_paise < 0 then
    raise exception 'INVALID_INPUT: Quote quantities and rates must be valid positive integers.';
  end if;
  if p_expires_at <= now() then
    raise exception 'INVALID_INPUT: Quote expiry must be in the future.';
  end if;

  v_total := (p_cartons * p_units_per_carton * p_unit_price_paise) + p_delivery_fee_paise;

  insert into public.supplier_quotes (
    procurement_request_id, retailer_org_id, supplier_org_id, sku, cartons,
    units_per_carton, unit_price_paise, delivery_fee_paise, delivered_total_paise,
    arrival_window, expires_at, note, status, created_by
  )
  values (
    v_req.id, v_req.retailer_org_id, v_req.supplier_org_id, v_req.sku, p_cartons,
    p_units_per_carton, p_unit_price_paise, p_delivery_fee_paise, v_total,
    left(trim(p_arrival_window), 80), p_expires_at, left(trim(coalesce(p_note, '')), 240), 'sent', v_uid
  )
  returning id into v_qid;

  update public.procurement_requests
  set status = 'quoted', version = version + 1
  where id = v_req.id;

  -- Strictly notify retailer and supplier only — NEVER buyer!
  perform private.emit_broadcast('shop:' || v_req.retailer_org_id::text, 'shop_changed', jsonb_build_object('entity','supplier_quote','id',v_qid));
  perform private.emit_broadcast('supplier:' || v_req.supplier_org_id::text, 'supplier_changed', jsonb_build_object('entity','supplier_quote','id',v_qid));
  return jsonb_build_object('quote_id', v_qid, 'delivered_total_paise', v_total, 'status', 'sent');
end;
$$;

create or replace function public.respond_supplier_quote(
  p_quote_id uuid,
  p_approve boolean,
  p_expected_version integer,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_q record;
  v_req record;
  v_sup_name text;
  v_po_number text;
  v_po_id uuid;
  v_hash text;
  v_cached jsonb;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  select * into v_q from public.supplier_quotes where id = p_quote_id for update;
  if not found then raise exception 'NOT_FOUND: Supplier quote not found.'; end if;
  if not private.is_shop_member(v_q.retailer_org_id) then
    raise exception 'FORBIDDEN: Only the receiving shop can approve or decline this quote.';
  end if;

  v_hash := private.canonical_sha256(jsonb_build_object('quote', p_quote_id, 'approve', p_approve, 'ver', p_expected_version));
  v_cached := private.check_idempotency(v_uid, v_q.retailer_org_id, 'respond_sup_quote', p_idempotency_key, v_hash);
  if v_cached is not null then return v_cached; end if;

  if v_q.version <> p_expected_version then
    raise exception 'STALE_VERSION: Quote changed elsewhere. Reload first.';
  end if;
  if v_q.status <> 'sent' then
    raise exception 'INVALID_TRANSITION: Quote is already %.', v_q.status;
  end if;

  select * into v_req from public.procurement_requests where id = v_q.procurement_request_id for update;

  if not p_approve then
    update public.supplier_quotes set status = 'declined', version = version + 1 where id = v_q.id;
    update public.procurement_requests set status = 'declined', version = version + 1 where id = v_req.id;
    v_result := jsonb_build_object('quote_id', v_q.id, 'status', 'declined');
  else
    if v_q.expires_at <= now() then
      update public.supplier_quotes set status = 'expired', version = version + 1 where id = v_q.id;
      raise exception 'QUOTE_EXPIRED: This wholesale quote expired. Request a refreshed quote.';
    end if;

    select name into v_sup_name from public.organizations where id = v_q.supplier_org_id;
    v_po_number := 'PO-PROC-' || v_req.request_number::text;

    -- Creates Purchase Order ONLY — ZERO stock added until physical receipt is confirmed!
    insert into public.purchase_orders (
      shop_org_id, supplier_org_id, supplier_name, supplier_key, po_number, po_key,
      total_paise, shared_with_supplier, status, created_by
    )
    values (
      v_q.retailer_org_id, v_q.supplier_org_id, v_sup_name, private.norm_key(v_sup_name),
      v_po_number, private.norm_key(v_po_number), v_q.delivered_total_paise, true, 'issued', v_uid
    )
    returning id into v_po_id;

    insert into public.purchase_order_lines (po_id, sku, ordered_qty, unit_rate_paise, source_label)
    values (v_po_id, v_q.sku, v_q.total_units, v_q.unit_price_paise, v_q.cartons || ' × ' || v_q.units_per_carton);

    update public.supplier_quotes set status = 'approved', version = version + 1 where id = v_q.id;
    update public.procurement_requests
    set status = 'po_created', linked_po_id = v_po_id, version = version + 1
    where id = v_req.id;

    v_result := jsonb_build_object('quote_id', v_q.id, 'po_id', v_po_id, 'po_number', v_po_number, 'status', 'approved');
  end if;

  perform private.store_idempotency(v_uid, v_q.retailer_org_id, 'respond_sup_quote', p_idempotency_key, v_hash, v_result);
  perform private.emit_broadcast('shop:' || v_q.retailer_org_id::text, 'shop_changed', jsonb_build_object('entity','procurement_request','id',v_req.id));
  perform private.emit_broadcast('supplier:' || v_q.supplier_org_id::text, 'supplier_changed', jsonb_build_object('entity','supplier_quote','id',v_q.id));
  return v_result;
end;
$$;

create or replace function public.receive_procurement_delivery(
  p_procurement_request_id uuid,
  p_invoice_number text,
  p_received_units integer,
  p_note text,
  p_share_claim boolean,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_req record;
  v_po record;
  v_pol record;
  v_inv_id uuid;
  v_rcpt_id uuid;
  v_stock record;
  v_short integer;
  v_claim_id uuid;
  v_inv_num text := trim(coalesce(p_invoice_number, ''));
  v_hash text;
  v_cached jsonb;
  v_new_status text;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  select * into v_req from public.procurement_requests where id = p_procurement_request_id for update;
  if not found then raise exception 'NOT_FOUND: Procurement request not found.'; end if;
  if not private.is_shop_member(v_req.retailer_org_id) then
    raise exception 'FORBIDDEN: Only receiving shop members can confirm physical arrival.';
  end if;
  if v_inv_num = '' then raise exception 'INVALID_INPUT: Enter supplier invoice number.'; end if;

  v_hash := private.canonical_sha256(jsonb_build_object(
    'req', p_procurement_request_id, 'inv', private.norm_key(v_inv_num),
    'qty', p_received_units, 'share', coalesce(p_share_claim, false)
  ));
  v_cached := private.check_idempotency(v_uid, v_req.retailer_org_id, 'recv_proc_deliv', p_idempotency_key, v_hash);
  if v_cached is not null then return v_cached; end if;

  if v_req.status <> 'po_created' or v_req.linked_po_id is null then
    raise exception 'INVALID_TRANSITION: Procurement request must have an issued PO before confirming delivery.';
  end if;

  select * into v_po from public.purchase_orders where id = v_req.linked_po_id for update;
  select * into v_pol from public.purchase_order_lines where po_id = v_po.id and sku = v_req.sku;
  if p_received_units < 0 or p_received_units > v_pol.ordered_qty then
    raise exception 'INVALID_QUANTITY: Physical count (%) must be between 0 and ordered units (%).', p_received_units, v_pol.ordered_qty;
  end if;

  if exists (
    select 1 from public.supplier_invoices
    where shop_org_id = v_req.retailer_org_id
      and supplier_key = v_po.supplier_key
      and invoice_key = private.norm_key(v_inv_num)
  ) then
    raise exception 'DUPLICATE_INVOICE: Invoice % from % is already recorded.', v_inv_num, v_po.supplier_name;
  end if;

  v_short := v_pol.ordered_qty - p_received_units;

  insert into public.supplier_invoices (
    shop_org_id, supplier_org_id, supplier_name, supplier_key, po_id,
    invoice_number, invoice_key, total_paise, newly_billed_paise,
    shared_with_supplier, changes_approved, approved_by, approved_at, status
  )
  values (
    v_req.retailer_org_id, v_po.supplier_org_id, v_po.supplier_name, v_po.supplier_key, v_po.id,
    v_inv_num, private.norm_key(v_inv_num), v_po.total_paise, v_po.total_paise,
    coalesce(p_share_claim, false), true, v_uid, now(),
    case when v_short > 0 then 'short' else 'reconciled' end
  )
  returning id into v_inv_id;

  insert into public.supplier_invoice_lines (
    invoice_id, sku, billed_qty, unit_rate_paise, ordered_qty_snapshot, ordered_rate_paise_snapshot, flags, substitution_approved
  )
  values (
    v_inv_id, v_req.sku, v_pol.ordered_qty, v_pol.unit_rate_paise, v_pol.ordered_qty, v_pol.unit_rate_paise,
    case when v_short > 0 then array['BILL_RECEIPT_QUANTITY']::text[] else '{}'::text[] end,
    true
  );

  insert into public.receipt_events (
    shop_org_id, invoice_id, receipt_kind, count_complete, confirmed_by, idempotency_key, note
  )
  values (
    v_req.retailer_org_id, v_inv_id, 'initial_delivery', true, v_uid, trim(p_idempotency_key),
    coalesce(nullif(trim(p_note), ''), 'Confirmed procurement arrival for ' || v_po.po_number)
  )
  returning id into v_rcpt_id;

  insert into public.receipt_lines (receipt_event_id, sku, physical_qty, posted_to_stock_qty, held_qty)
  values (v_rcpt_id, v_req.sku, p_received_units, p_received_units, 0);

  if p_received_units > 0 then
    insert into public.stock_balances (shop_org_id, sku, on_hand, reserved, held)
    values (v_req.retailer_org_id, v_req.sku, 0, 0, 0)
    on conflict (shop_org_id, sku) do nothing;

    select * into v_stock from public.stock_balances
    where shop_org_id = v_req.retailer_org_id and sku = v_req.sku for update;

    update public.stock_balances
    set on_hand = on_hand + p_received_units,
        last_confirmed_at = now(),
        version = version + 1
    where shop_org_id = v_req.retailer_org_id and sku = v_req.sku
    returning * into v_stock;

    insert into public.inventory_movements (
      shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta,
      on_hand_after, reserved_after, held_after, reference_type, reference_id,
      actor_user_id, idempotency_key, note
    )
    values (
      v_req.retailer_org_id, v_req.sku, 'receipt_confirmed', p_received_units, 0, 0,
      v_stock.on_hand, v_stock.reserved, v_stock.held, 'receipt_event', v_rcpt_id,
      v_uid, trim(p_idempotency_key), 'Procurement ' || v_po.po_number || ' / ' || v_inv_num
    );
  end if;

  if v_short > 0 then
    insert into public.supplier_claims (
      shop_org_id, supplier_org_id, invoice_id, po_id, sku, claim_type,
      ordered_qty, billed_qty, received_qty, outstanding_qty, unit_rate_paise,
      status, shared_with_supplier, shared_at
    )
    values (
      v_req.retailer_org_id, v_po.supplier_org_id, v_inv_id, v_po.id, v_req.sku, 'shortage',
      v_pol.ordered_qty, v_pol.ordered_qty, p_received_units, v_short, v_pol.unit_rate_paise,
      case when coalesce(p_share_claim, false) then 'shared' else 'draft' end,
      coalesce(p_share_claim, false),
      case when coalesce(p_share_claim, false) then now() else null end
    )
    returning id into v_claim_id;

    insert into public.claim_audit_events (claim_id, shop_org_id, supplier_org_id, event_type, actor_user_id, actor_role, payload)
    values (
      v_claim_id, v_req.retailer_org_id,
      case when coalesce(p_share_claim, false) then v_po.supplier_org_id else null end,
      case when coalesce(p_share_claim, false) then 'claim_created_and_shared' else 'claim_created_draft' end,
      v_uid, 'shop',
      jsonb_build_object('sku', v_req.sku, 'short_qty', v_short, 'value_due_paise', v_short * v_pol.unit_rate_paise, 'invoice_number', v_inv_num)
    );
  end if;

  v_new_status := case when v_short > 0 then 'partially_received' else 'received' end;
  update public.purchase_orders
  set status = case when v_short > 0 then 'partially_received' else 'closed' end,
      version = version + 1
  where id = v_po.id;

  update public.procurement_requests
  set status = v_new_status, linked_invoice_id = v_inv_id, version = version + 1
  where id = v_req.id;

  -- Mark linked customer enquiries ready_to_offer ONLY when stock now covers them (NEVER promises or reserves yet!)
  update public.availability_enquiries e
  set status = 'ready_to_offer', version = e.version + 1
  from public.enquiry_procurement_links l, public.stock_balances b
  where l.procurement_request_id = v_req.id
    and l.enquiry_id = e.id
    and b.shop_org_id = e.shop_org_id
    and b.sku = e.sku
    and e.status in ('open','restocking')
    and (b.on_hand - b.reserved - b.held) >= e.requested_qty;

  perform private.sync_availability_projection(v_req.retailer_org_id, v_req.sku);

  v_result := jsonb_build_object(
    'request_id', v_req.id,
    'invoice_id', v_inv_id,
    'receipt_event_id', v_rcpt_id,
    'received_units', p_received_units,
    'short_units', v_short,
    'claim_id', v_claim_id,
    'status', v_new_status
  );
  perform private.store_idempotency(v_uid, v_req.retailer_org_id, 'recv_proc_deliv', p_idempotency_key, v_hash, v_result);

  perform private.emit_broadcast('shop:' || v_req.retailer_org_id::text, 'shop_changed', jsonb_build_object('entity','procurement_receipt','id',v_rcpt_id));
  perform private.emit_broadcast('catalog:public', 'catalog_changed', jsonb_build_object('sku',v_req.sku,'shop_org_id',v_req.retailer_org_id));
  if v_short > 0 and coalesce(p_share_claim, false) then
    perform private.emit_broadcast('supplier:' || v_po.supplier_org_id::text, 'supplier_changed', jsonb_build_object('entity','claim','id',v_claim_id));
  end if;
  return v_result;
end;
$$;

-- Retailer sends RETAIL-ONLY terms to buyer (reads shop_offers.retail_price_paise — NEVER wholesale!)
create or replace function public.offer_enquiry_fulfilment(
  p_enquiry_id uuid,
  p_window_label text,
  p_expires_at timestamptz,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e record;
  v_price integer;
  v_avail integer;
begin
  if auth.uid() is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  select * into v_e from public.availability_enquiries where id = p_enquiry_id for update;
  if not found then raise exception 'NOT_FOUND: Enquiry not found.'; end if;
  if not private.is_shop_member(v_e.shop_org_id) then
    raise exception 'FORBIDDEN: Only the shop can offer fulfilment terms.';
  end if;
  if v_e.version <> p_expected_version then
    raise exception 'STALE_VERSION: Enquiry changed elsewhere.';
  end if;
  if v_e.status not in ('open','restocking','ready_to_offer') then
    raise exception 'INVALID_TRANSITION: Cannot offer fulfilment for status %.', v_e.status;
  end if;
  if p_expires_at <= now() then
    raise exception 'INVALID_INPUT: Offer expiry must be in the future.';
  end if;

  select retail_price_paise into v_price from public.shop_offers
  where shop_org_id = v_e.shop_org_id and sku = v_e.sku and active = true;
  if v_price is null then raise exception 'INVALID_INPUT: Set an active retail price before offering fulfilment.'; end if;

  select (on_hand - reserved - held) into v_avail from public.stock_balances
  where shop_org_id = v_e.shop_org_id and sku = v_e.sku;
  if coalesce(v_avail, 0) < v_e.requested_qty then
    raise exception 'INSUFFICIENT_STOCK: Available stock (%) is below requested quantity (%).', coalesce(v_avail, 0), v_e.requested_qty;
  end if;

  update public.availability_enquiries
  set status = 'offered',
      retail_offer_unit_paise = v_price,
      retail_offer_total_paise = v_price * v_e.requested_qty,
      retail_offer_window = left(trim(p_window_label), 80),
      retail_offer_expires_at = p_expires_at,
      version = version + 1
  where id = v_e.id;

  perform private.emit_broadcast('buyer:' || v_e.buyer_user_id::text, 'buyer_changed', jsonb_build_object('entity','availability_enquiry','id',v_e.id));
  perform private.emit_broadcast('shop:' || v_e.shop_org_id::text, 'shop_changed', jsonb_build_object('entity','availability_enquiry','id',v_e.id));
  return jsonb_build_object(
    'enquiry_id', v_e.id,
    'status', 'offered',
    'retail_unit_paise', v_price,
    'retail_total_paise', v_price * v_e.requested_qty
  );
end;
$$;

-- Buyer explicitly confirms retail terms -> creates Requested order (reserves ONLY at merchant acceptance!)
create or replace function public.respond_availability_enquiry(
  p_enquiry_id uuid,
  p_confirm boolean,
  p_expected_version integer,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_e record;
  v_v record;
  v_ord_id uuid;
  v_ord_num bigint;
  v_hash text;
  v_cached jsonb;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  select * into v_e from public.availability_enquiries where id = p_enquiry_id for update;
  if not found or v_e.buyer_user_id <> v_uid then
    raise exception 'FORBIDDEN: Only the requesting buyer can respond.';
  end if;

  v_hash := private.canonical_sha256(jsonb_build_object('enq', p_enquiry_id, 'confirm', p_confirm, 'ver', p_expected_version));
  v_cached := private.check_idempotency(v_uid, v_e.shop_org_id, 'resp_avail_enq', p_idempotency_key, v_hash);
  if v_cached is not null then return v_cached; end if;

  if v_e.version <> p_expected_version then
    raise exception 'STALE_VERSION: Enquiry changed elsewhere.';
  end if;

  if not p_confirm then
    if v_e.status not in ('open','restocking','ready_to_offer','offered') then
      raise exception 'INVALID_TRANSITION: Enquiry cannot be withdrawn from %.', v_e.status;
    end if;
    update public.availability_enquiries set status = 'cancelled', version = version + 1 where id = v_e.id;
    v_result := jsonb_build_object('enquiry_id', v_e.id, 'status', 'cancelled');
  else
    if v_e.status <> 'offered' then
      raise exception 'INVALID_TRANSITION: Shop has not offered fulfilment terms yet.';
    end if;
    if v_e.retail_offer_expires_at is not null and v_e.retail_offer_expires_at <= now() then
      raise exception 'QUOTE_EXPIRED: Retail offer expired. Ask the shop to refresh terms.';
    end if;

    select name_en, unit_label into v_v from public.catalog_variants where sku = v_e.sku;
    insert into public.orders (
      buyer_user_id, shop_org_id, fulfilment_mode, delivery_window_label, status,
      subtotal_paise, fee_paise, total_paise, buyer_note, status_note
    )
    values (
      v_uid, v_e.shop_org_id, 'pickup', v_e.retail_offer_window, 'Requested',
      v_e.retail_offer_total_paise, 0, v_e.retail_offer_total_paise,
      left(v_e.buyer_note, 240), 'Confirmed from availability enquiry #' || v_e.enquiry_number::text
    )
    returning id, order_number into v_ord_id, v_ord_num;

    insert into public.order_lines (order_id, sku, pack_name_snapshot, unit_label_snapshot, unit_price_paise, quantity, line_total_paise)
    values (v_ord_id, v_e.sku, v_v.name_en, v_v.unit_label, v_e.retail_offer_unit_paise, v_e.requested_qty, v_e.retail_offer_total_paise);

    update public.availability_enquiries
    set status = 'customer_confirmed', linked_order_id = v_ord_id, version = version + 1
    where id = v_e.id;

    v_result := jsonb_build_object('enquiry_id', v_e.id, 'order_id', v_ord_id, 'order_number', v_ord_num, 'status', 'customer_confirmed');
  end if;

  perform private.store_idempotency(v_uid, v_e.shop_org_id, 'resp_avail_enq', p_idempotency_key, v_hash, v_result);
  perform private.emit_broadcast('shop:' || v_e.shop_org_id::text, 'shop_changed', jsonb_build_object('entity','order','id',coalesce(v_ord_id, v_e.id)));
  perform private.emit_broadcast('buyer:' || v_uid::text, 'buyer_changed', jsonb_build_object('entity','availability_enquiry','id',v_e.id));
  return v_result;
end;
$$;

-- Service enquiry workflow (ZERO stock or inventory movement ever created!)
create or replace function public.create_service_enquiry(
  p_service_listing_id uuid,
  p_requested_date date,
  p_service_area text,
  p_scope_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_svc record;
  v_id uuid;
  v_num bigint;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  select * into v_svc from public.service_listings where id = p_service_listing_id and active = true;
  if not found then raise exception 'NOT_FOUND: Service listing unavailable.'; end if;
  if p_requested_date < private.business_date() then
    raise exception 'INVALID_INPUT: Requested date cannot be in the past.';
  end if;

  insert into public.service_enquiries (
    buyer_user_id, provider_org_id, service_listing_id, requested_date, service_area, scope_note, status
  )
  values (
    v_uid, v_svc.provider_org_id, v_svc.id, p_requested_date,
    left(trim(p_service_area), 120), left(trim(coalesce(p_scope_note, '')), 300), 'open'
  )
  returning id, enquiry_number into v_id, v_num;

  perform private.emit_broadcast('shop:' || v_svc.provider_org_id::text, 'shop_changed', jsonb_build_object('entity','service_enquiry','id',v_id));
  perform private.emit_broadcast('buyer:' || v_uid::text, 'buyer_changed', jsonb_build_object('entity','service_enquiry','id',v_id));
  return jsonb_build_object('enquiry_id', v_id, 'enquiry_number', v_num, 'status', 'open');
end;
$$;

create or replace function public.quote_service_enquiry(
  p_enquiry_id uuid,
  p_quoted_price_paise integer,
  p_proposed_slot_label text,
  p_expires_at timestamptz,
  p_provider_note text default '',
  p_expected_version integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e record;
begin
  if auth.uid() is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  select * into v_e from public.service_enquiries where id = p_enquiry_id for update;
  if not found then raise exception 'NOT_FOUND: Service enquiry not found.'; end if;
  if not private.is_org_member(v_e.provider_org_id) then
    raise exception 'FORBIDDEN: Only the service provider can reply with a quote.';
  end if;
  if v_e.version <> p_expected_version then
    raise exception 'STALE_VERSION: Service enquiry changed elsewhere.';
  end if;
  if v_e.status <> 'open' then
    raise exception 'INVALID_TRANSITION: Service enquiry is already %.', v_e.status;
  end if;
  if p_quoted_price_paise < 0 or p_expires_at <= now() then
    raise exception 'INVALID_INPUT: Provide a valid price and future expiry.';
  end if;

  update public.service_enquiries
  set status = 'quoted',
      quoted_price_paise = p_quoted_price_paise,
      proposed_slot_label = left(trim(p_proposed_slot_label), 80),
      quote_expires_at = p_expires_at,
      provider_note = left(trim(coalesce(p_provider_note, '')), 240),
      version = version + 1
  where id = v_e.id;

  perform private.emit_broadcast('buyer:' || v_e.buyer_user_id::text, 'buyer_changed', jsonb_build_object('entity','service_enquiry','id',v_e.id));
  perform private.emit_broadcast('shop:' || v_e.provider_org_id::text, 'shop_changed', jsonb_build_object('entity','service_enquiry','id',v_e.id));
  return jsonb_build_object('enquiry_id', v_e.id, 'status', 'quoted');
end;
$$;

create or replace function public.respond_service_enquiry(
  p_enquiry_id uuid,
  p_accept boolean,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_e record;
  v_next text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  select * into v_e from public.service_enquiries where id = p_enquiry_id for update;
  if not found or v_e.buyer_user_id <> v_uid then
    raise exception 'FORBIDDEN: Only the requesting buyer can respond.';
  end if;
  if v_e.version <> p_expected_version then
    raise exception 'STALE_VERSION: Service enquiry changed elsewhere.';
  end if;
  if p_accept then
    if v_e.status <> 'quoted' then raise exception 'INVALID_TRANSITION: Wait for a provider quote first.'; end if;
    if v_e.quote_expires_at is not null and v_e.quote_expires_at <= now() then
      raise exception 'QUOTE_EXPIRED: Service quote expired.';
    end if;
    v_next := 'accepted';
  else
    if v_e.status not in ('open','quoted') then
      raise exception 'INVALID_TRANSITION: Cannot decline from %.', v_e.status;
    end if;
    v_next := case when v_e.status = 'open' then 'cancelled' else 'declined' end;
  end if;

  update public.service_enquiries set status = v_next, version = version + 1 where id = v_e.id;
  perform private.emit_broadcast('shop:' || v_e.provider_org_id::text, 'shop_changed', jsonb_build_object('entity','service_enquiry','id',v_e.id));
  perform private.emit_broadcast('buyer:' || v_uid::text, 'buyer_changed', jsonb_build_object('entity','service_enquiry','id',v_e.id));
  return jsonb_build_object('enquiry_id', v_e.id, 'status', v_next);
end;
$$;

-- Narrow grants
revoke all on function public.create_business_workspace_v2(text, text, text[], text) from public, anon;
revoke all on function public.set_last_workspace_preference(uuid) from public, anon;
revoke all on function public.create_catalog_variant(uuid, text, text, text, text, text, text[], jsonb, integer, integer, integer, text) from public, anon;
revoke all on function public.create_service_listing(uuid, text, text, text, text, text, integer, boolean) from public, anon;
revoke all on function public.create_availability_enquiry(uuid, integer, integer, date, text, text, text, text) from public, anon;
revoke all on function public.create_procurement_request(uuid, uuid, integer, integer, integer, date, text, uuid, boolean) from public, anon;
revoke all on function public.submit_supplier_quote(uuid, integer, integer, integer, integer, text, timestamptz, text) from public, anon;
revoke all on function public.respond_supplier_quote(uuid, boolean, integer, text) from public, anon;
revoke all on function public.receive_procurement_delivery(uuid, text, integer, text, boolean, text) from public, anon;
revoke all on function public.offer_enquiry_fulfilment(uuid, text, timestamptz, integer) from public, anon;
revoke all on function public.respond_availability_enquiry(uuid, boolean, integer, text) from public, anon;
revoke all on function public.create_service_enquiry(uuid, date, text, text) from public, anon;
revoke all on function public.quote_service_enquiry(uuid, integer, text, timestamptz, text, integer) from public, anon;
revoke all on function public.respond_service_enquiry(uuid, boolean, integer) from public, anon;

grant execute on function public.create_business_workspace_v2(text, text, text[], text) to authenticated;
grant execute on function public.set_last_workspace_preference(uuid) to authenticated;
grant execute on function public.create_catalog_variant(uuid, text, text, text, text, text, text[], jsonb, integer, integer, integer, text) to authenticated;
grant execute on function public.create_service_listing(uuid, text, text, text, text, text, integer, boolean) to authenticated;
grant execute on function public.create_availability_enquiry(uuid, integer, integer, date, text, text, text, text) to authenticated;
grant execute on function public.create_procurement_request(uuid, uuid, integer, integer, integer, date, text, uuid, boolean) to authenticated;
grant execute on function public.submit_supplier_quote(uuid, integer, integer, integer, integer, text, timestamptz, text) to authenticated;
grant execute on function public.respond_supplier_quote(uuid, boolean, integer, text) to authenticated;
grant execute on function public.receive_procurement_delivery(uuid, text, integer, text, boolean, text) to authenticated;
grant execute on function public.offer_enquiry_fulfilment(uuid, text, timestamptz, integer) to authenticated;
grant execute on function public.respond_availability_enquiry(uuid, boolean, integer, text) to authenticated;
grant execute on function public.create_service_enquiry(uuid, date, text, text) to authenticated;
grant execute on function public.quote_service_enquiry(uuid, integer, text, timestamptz, text, integer) to authenticated;
grant execute on function public.respond_service_enquiry(uuid, boolean, integer) to authenticated;

grant usage, select on sequence public.catalog_variant_sku_seq to authenticated;

notify pgrst, 'reload schema';
