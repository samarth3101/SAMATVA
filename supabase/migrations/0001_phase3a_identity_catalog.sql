-- SAMATVA Phase 3A: Identity, organizations, memberships, catalogue, offers, stock foundation, public projection, and RLS.

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

-- Domain enums
create type public.org_kind as enum ('shop', 'supplier');
create type public.membership_role as enum ('owner', 'manager', 'staff');
create type public.membership_status as enum ('active', 'revoked');

-- Helper trigger for updated_at
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Profiles (linked to auth.users; NEVER stores privileged business roles)
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 120),
  preferred_language text not null default 'en-IN' check (preferred_language in ('en-IN', 'hi-IN', 'mr-IN')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

-- Automatically provision a plain buyer profile on signup.
-- Ignores any role/org/permission claims in user metadata.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  v_name := coalesce(
    nullif(left(trim(coalesce(new.raw_user_meta_data->>'display_name', '')), 120), ''),
    nullif(left(split_part(coalesce(new.email, ''), '@', 1), 120), ''),
    'Neighbour'
  );
  insert into public.profiles (id, display_name)
  values (new.id, v_name)
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Organizations and verified memberships
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  kind public.org_kind not null,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  name text not null check (char_length(trim(name)) between 2 and 120),
  locality text not null default 'Kothrud, Pune' check (char_length(trim(locality)) between 2 and 120),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger organizations_set_updated_at
  before update on public.organizations
  for each row execute function private.set_updated_at();

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.membership_role not null,
  status public.membership_status not null default 'active',
  granted_by uuid references auth.users(id) on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

create index memberships_user_active_idx
  on public.memberships (user_id, organization_id)
  where status = 'active';

create trigger memberships_set_updated_at
  before update on public.memberships
  for each row execute function private.set_updated_at();

-- Shops, suppliers and explicit relationships
create table public.shops (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  distance_meters integer not null default 500 check (distance_meters >= 0),
  delivery_window_label text not null default '2–4 pm' check (char_length(trim(delivery_window_label)) between 2 and 60),
  route_cost_paise integer not null default 3000 check (route_cost_paise >= 0),
  free_group_threshold integer not null default 3 check (free_group_threshold >= 1),
  accepting_orders boolean not null default true,
  updated_at timestamptz not null default now()
);

create trigger shops_set_updated_at
  before update on public.shops
  for each row execute function private.set_updated_at();

create table public.suppliers (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  city text not null default 'Pune' check (char_length(trim(city)) between 2 and 120),
  accepting_orders boolean not null default true,
  updated_at timestamptz not null default now()
);

create trigger suppliers_set_updated_at
  before update on public.suppliers
  for each row execute function private.set_updated_at();

create table public.shop_supplier_links (
  id uuid primary key default gen_random_uuid(),
  shop_org_id uuid not null references public.shops(organization_id) on delete cascade,
  supplier_org_id uuid not null references public.suppliers(organization_id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'paused', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shop_org_id, supplier_org_id)
);

create index shop_supplier_links_supplier_idx
  on public.shop_supplier_links (supplier_org_id, shop_org_id)
  where status = 'active';

create trigger shop_supplier_links_set_updated_at
  before update on public.shop_supplier_links
  for each row execute function private.set_updated_at();

-- Ten exact pack variants matching lib/market.ts
create table public.catalog_variants (
  sku integer primary key check (sku between 0 and 99),
  code text not null unique,
  name_en text not null,
  unit_label text not null,
  name_mr text not null,
  name_hi text not null,
  aliases text[] not null default '{}',
  sort_order integer not null
);

-- Merchant retail offers (NO wholesale prices ever stored here)
create table public.shop_offers (
  shop_org_id uuid not null references public.shops(organization_id) on delete cascade,
  sku integer not null references public.catalog_variants(sku),
  retail_price_paise integer not null check (retail_price_paise > 0),
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (shop_org_id, sku)
);

create trigger shop_offers_set_updated_at
  before update on public.shop_offers
  for each row execute function private.set_updated_at();

-- Private shop stock balances. Hard DB invariant: available = on_hand - reserved - held >= 0
create table public.stock_balances (
  shop_org_id uuid not null,
  sku integer not null,
  on_hand integer not null default 0 check (on_hand >= 0),
  reserved integer not null default 0 check (reserved >= 0),
  held integer not null default 0 check (held >= 0),
  version bigint not null default 1 check (version >= 1),
  last_confirmed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (shop_org_id, sku),
  foreign key (shop_org_id, sku) references public.shop_offers(shop_org_id, sku) on delete cascade,
  constraint stock_nonnegative_available check (on_hand - reserved - held >= 0)
);

create trigger stock_balances_set_updated_at
  before update on public.stock_balances
  for each row execute function private.set_updated_at();

-- Authenticated buyer-facing availability projection (never exposes raw on_hand, reserved, held, or wholesale data)
create table public.shop_availability_projection (
  shop_org_id uuid not null references public.shops(organization_id) on delete cascade,
  sku integer not null references public.catalog_variants(sku),
  shop_name text not null,
  locality text not null,
  distance_meters integer not null,
  delivery_window_label text not null,
  accepting_orders boolean not null,
  retail_price_paise integer not null,
  active boolean not null,
  is_available boolean not null,
  availability_band text not null check (availability_band in ('out_of_stock', 'low_stock', 'in_stock')),
  last_confirmed_at timestamptz,
  version bigint not null default 1,
  updated_at timestamptz not null default now(),
  primary key (shop_org_id, sku)
);

create or replace function private.sync_availability_projection(p_shop_org_id uuid, p_sku integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_available integer;
  v_band text;
  v_org record;
  v_shop record;
  v_offer record;
  v_stock record;
begin
  select o.name, o.locality, o.is_active into v_org
  from public.organizations o
  where o.id = p_shop_org_id and o.kind = 'shop';

  select s.distance_meters, s.delivery_window_label, s.accepting_orders into v_shop
  from public.shops s
  where s.organization_id = p_shop_org_id;

  select f.retail_price_paise, f.active into v_offer
  from public.shop_offers f
  where f.shop_org_id = p_shop_org_id and f.sku = p_sku;

  if not found or v_org.name is null or v_shop.distance_meters is null then
    delete from public.shop_availability_projection
    where shop_org_id = p_shop_org_id and sku = p_sku;
    return;
  end if;

  select b.on_hand, b.reserved, b.held, b.last_confirmed_at, b.version into v_stock
  from public.stock_balances b
  where b.shop_org_id = p_shop_org_id and b.sku = p_sku;

  v_available := coalesce(v_stock.on_hand - v_stock.reserved - v_stock.held, 0);
  v_band := case
    when v_available <= 0 then 'out_of_stock'
    when v_available <= 3 then 'low_stock'
    else 'in_stock'
  end;

  insert into public.shop_availability_projection (
    shop_org_id, sku, shop_name, locality, distance_meters, delivery_window_label,
    accepting_orders, retail_price_paise, active, is_available, availability_band,
    last_confirmed_at, version, updated_at
  )
  values (
    p_shop_org_id, p_sku, v_org.name, v_org.locality, v_shop.distance_meters,
    v_shop.delivery_window_label, (v_org.is_active and v_shop.accepting_orders),
    v_offer.retail_price_paise, v_offer.active, (v_available > 0 and v_offer.active),
    v_band, v_stock.last_confirmed_at, coalesce(v_stock.version, 1), now()
  )
  on conflict (shop_org_id, sku) do update set
    shop_name = excluded.shop_name,
    locality = excluded.locality,
    distance_meters = excluded.distance_meters,
    delivery_window_label = excluded.delivery_window_label,
    accepting_orders = excluded.accepting_orders,
    retail_price_paise = excluded.retail_price_paise,
    active = excluded.active,
    is_available = excluded.is_available,
    availability_band = excluded.availability_band,
    last_confirmed_at = excluded.last_confirmed_at,
    version = public.shop_availability_projection.version + 1,
    updated_at = now();
end;
$$;

create or replace function private.trg_stock_sync_projection()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.sync_availability_projection(old.shop_org_id, old.sku);
    return old;
  end if;
  perform private.sync_availability_projection(new.shop_org_id, new.sku);
  return new;
end;
$$;

create trigger stock_balances_sync_projection
  after insert or update or delete on public.stock_balances
  for each row execute function private.trg_stock_sync_projection();

create trigger shop_offers_sync_projection
  after insert or update or delete on public.shop_offers
  for each row execute function private.trg_stock_sync_projection();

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
  v_shop_id := case when tg_table_name = 'organizations' then new.id else new.organization_id end;
  for v_sku in
    select f.sku from public.shop_offers f where f.shop_org_id = v_shop_id
  loop
    perform private.sync_availability_projection(v_shop_id, v_sku);
  end loop;
  return new;
end;
$$;

create trigger shops_sync_projection
  after update on public.shops
  for each row execute function private.trg_shop_sync_projection();

create trigger orgs_sync_projection
  after update on public.organizations
  for each row
  when (new.kind = 'shop')
  execute function private.trg_shop_sync_projection();

-- Authorization helper functions (private schema, SECURITY DEFINER, empty search_path)
create or replace function private.is_org_member(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.memberships m
      join public.organizations o on o.id = m.organization_id
      where m.organization_id = p_org_id
        and m.user_id = auth.uid()
        and m.status = 'active'
        and o.is_active = true
    );
$$;

create or replace function private.has_org_role(p_org_id uuid, p_roles public.membership_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.memberships m
      join public.organizations o on o.id = m.organization_id
      where m.organization_id = p_org_id
        and m.user_id = auth.uid()
        and m.status = 'active'
        and m.role = any(p_roles)
        and o.is_active = true
    );
$$;

create or replace function private.is_shop_member(p_shop_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.memberships m
      join public.organizations o on o.id = m.organization_id
      where m.organization_id = p_shop_org_id
        and m.user_id = auth.uid()
        and m.status = 'active'
        and o.is_active = true
        and o.kind = 'shop'
    );
$$;

create or replace function private.is_supplier_member(p_supplier_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.memberships m
      join public.organizations o on o.id = m.organization_id
      where m.organization_id = p_supplier_org_id
        and m.user_id = auth.uid()
        and m.status = 'active'
        and o.is_active = true
        and o.kind = 'supplier'
    );
$$;

create or replace function private.is_linked_supplier_for_shop(p_shop_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.shop_supplier_links l
      join public.memberships m on m.organization_id = l.supplier_org_id
      join public.organizations o on o.id = m.organization_id
      where l.shop_org_id = p_shop_org_id
        and l.status = 'active'
        and m.user_id = auth.uid()
        and m.status = 'active'
        and o.is_active = true
        and o.kind = 'supplier'
    );
$$;

create or replace function private.is_linked_shop_for_supplier(p_supplier_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.shop_supplier_links l
      join public.memberships m on m.organization_id = l.shop_org_id
      join public.organizations o on o.id = m.organization_id
      where l.supplier_org_id = p_supplier_org_id
        and l.status = 'active'
        and m.user_id = auth.uid()
        and m.status = 'active'
        and o.is_active = true
        and o.kind = 'shop'
    );
$$;

create or replace function private.is_email_confirmed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users u
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
  );
$$;

grant execute on function private.is_org_member(uuid) to authenticated;
grant execute on function private.has_org_role(uuid, public.membership_role[]) to authenticated;
grant execute on function private.is_shop_member(uuid) to authenticated;
grant execute on function private.is_supplier_member(uuid) to authenticated;
grant execute on function private.is_linked_supplier_for_shop(uuid) to authenticated;
grant execute on function private.is_linked_shop_for_supplier(uuid) to authenticated;
grant execute on function private.is_email_confirmed() to authenticated;

-- Enable RLS on every table
alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.shops enable row level security;
alter table public.suppliers enable row level security;
alter table public.shop_supplier_links enable row level security;
alter table public.catalog_variants enable row level security;
alter table public.shop_offers enable row level security;
alter table public.stock_balances enable row level security;
alter table public.shop_availability_projection enable row level security;

-- Lock down default privileges (no direct writes from clients; narrow explicit grants)
revoke all on public.profiles, public.organizations, public.memberships,
  public.shops, public.suppliers, public.shop_supplier_links,
  public.catalog_variants, public.shop_offers, public.stock_balances,
  public.shop_availability_projection
  from public, anon, authenticated;

grant select on public.profiles to authenticated;
grant update (display_name, preferred_language) on public.profiles to authenticated;
grant select on public.organizations to authenticated;
grant select on public.memberships to authenticated;
grant select on public.shops to authenticated;
grant select on public.suppliers to authenticated;
grant select on public.shop_supplier_links to authenticated;
grant select on public.catalog_variants to authenticated;
grant select on public.shop_offers to authenticated;
grant select on public.stock_balances to authenticated;
grant select on public.shop_availability_projection to authenticated;

-- RLS Policies
-- Profiles: users read and update only their own profile
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = auth.uid());

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- Organizations: visible to active members, or linked counterparties
create policy organizations_select_scoped on public.organizations
  for select to authenticated
  using (
    private.is_org_member(id)
    or (kind = 'shop' and private.is_linked_supplier_for_shop(id))
    or (kind = 'supplier' and private.is_linked_shop_for_supplier(id))
  );

-- Memberships: a user can view their own memberships, or active owner/manager can view org roster
create policy memberships_select_scoped on public.memberships
  for select to authenticated
  using (
    user_id = auth.uid()
    or private.has_org_role(organization_id, array['owner', 'manager']::public.membership_role[])
  );

-- Shops: visible to members and linked suppliers (non-private metadata only)
create policy shops_select_scoped on public.shops
  for select to authenticated
  using (
    private.is_shop_member(organization_id)
    or private.is_linked_supplier_for_shop(organization_id)
  );

-- Suppliers: visible to members and linked shops
create policy suppliers_select_scoped on public.suppliers
  for select to authenticated
  using (
    private.is_supplier_member(organization_id)
    or private.is_linked_shop_for_supplier(organization_id)
  );

-- Relationships: visible only to the participating shop or supplier
create policy shop_supplier_links_select_scoped on public.shop_supplier_links
  for select to authenticated
  using (
    private.is_shop_member(shop_org_id)
    or private.is_supplier_member(supplier_org_id)
  );

-- Catalogue pack definitions: read-only reference for authenticated users
create policy catalog_variants_select_auth on public.catalog_variants
  for select to authenticated
  using (true);

-- Merchant offers: PRIVATE to shop members (retail offers exposed safely via shop_availability_projection)
create policy shop_offers_select_member on public.shop_offers
  for select to authenticated
  using (private.is_shop_member(shop_org_id));

-- Raw stock balances: strictly PRIVATE to active members of that shop
create policy stock_balances_select_member on public.stock_balances
  for select to authenticated
  using (private.is_shop_member(shop_org_id));

-- Availability projection: authenticated buyers/users see availability bands & retail prices only
create policy shop_availability_select_auth on public.shop_availability_projection
  for select to authenticated
  using (true);

-- Audited onboarding RPC: creates a brand-new shop or supplier org and grants caller owner ONLY on that new org.
-- Never grants membership in an existing organization. Requires confirmed email.
create or replace function public.create_business_workspace(
  p_kind public.org_kind,
  p_name text,
  p_locality text,
  p_delivery_window_label text default '2–4 pm'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := trim(coalesce(p_name, ''));
  v_locality text := trim(coalesce(p_locality, ''));
  v_window text := trim(coalesce(nullif(p_delivery_window_label, ''), '2–4 pm'));
  v_slug text;
  v_org_id uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if not private.is_email_confirmed() then
    raise exception 'EMAIL_NOT_VERIFIED: Verify your email before creating a workspace.';
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'INVALID_INPUT: Business name must be 2 to 120 characters.';
  end if;
  if char_length(v_locality) < 2 or char_length(v_locality) > 120 then
    raise exception 'INVALID_INPUT: Locality must be 2 to 120 characters.';
  end if;

  v_slug := regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g');
  v_slug := trim(both '-' from left(v_slug, 44));
  if char_length(v_slug) < 2 then
    v_slug := p_kind::text;
  end if;
  v_slug := v_slug || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8);

  insert into public.organizations (kind, slug, name, locality, created_by)
  values (p_kind, v_slug, v_name, v_locality, v_uid)
  returning id into v_org_id;

  insert into public.memberships (organization_id, user_id, role, status, granted_by)
  values (v_org_id, v_uid, 'owner', 'active', v_uid);

  if p_kind = 'shop' then
    insert into public.shops (organization_id, distance_meters, delivery_window_label)
    values (v_org_id, 500, left(v_window, 60));
  else
    insert into public.suppliers (organization_id, city)
    values (v_org_id, left(v_locality, 120));
  end if;

  return jsonb_build_object(
    'organization_id', v_org_id,
    'kind', p_kind,
    'slug', v_slug,
    'name', v_name,
    'role', 'owner'
  );
end;
$$;

-- Audited membership management: ONLY active owners of the target org can invite (existing confirmed user) or revoke.
create or replace function public.manage_org_membership(
  p_org_id uuid,
  p_action text,
  p_member_user_id uuid default null,
  p_email text default null,
  p_role public.membership_role default 'staff'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_target_user_id uuid;
  v_active_owners integer;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if not private.has_org_role(p_org_id, array['owner']::public.membership_role[]) then
    raise exception 'FORBIDDEN: Only an active owner can manage memberships.';
  end if;

  if p_action = 'revoke' then
    if p_member_user_id is null then
      raise exception 'INVALID_INPUT: Member ID required.';
    end if;
    select count(*) into v_active_owners
    from public.memberships
    where organization_id = p_org_id
      and role = 'owner'
      and status = 'active'
      and user_id <> p_member_user_id;
    if v_active_owners = 0 and exists (
      select 1 from public.memberships
      where organization_id = p_org_id and user_id = p_member_user_id and role = 'owner' and status = 'active'
    ) then
      raise exception 'INVALID_INPUT: Cannot revoke the last active owner.';
    end if;

    update public.memberships
    set status = 'revoked', revoked_at = now()
    where organization_id = p_org_id and user_id = p_member_user_id and status = 'active';
    if not found then
      raise exception 'NOT_FOUND: Active membership not found.';
    end if;
    return jsonb_build_object('status', 'revoked', 'organization_id', p_org_id, 'user_id', p_member_user_id);

  elsif p_action = 'invite_by_email' then
    if p_role = 'owner' then
      raise exception 'FORBIDDEN: Use owner transfer process; cannot invite as owner directly.';
    end if;
    select u.id into v_target_user_id
    from auth.users u
    where lower(u.email) = lower(trim(coalesce(p_email, '')))
      and u.email_confirmed_at is not null;
    if v_target_user_id is null then
      raise exception 'NOT_FOUND: Verified account not found for that email.';
    end if;

    insert into public.memberships (organization_id, user_id, role, status, granted_by, revoked_at)
    values (p_org_id, v_target_user_id, p_role, 'active', v_uid, null)
    on conflict (organization_id, user_id) do update set
      role = case when public.memberships.role = 'owner' then 'owner'::public.membership_role else excluded.role end,
      status = 'active',
      granted_by = v_uid,
      revoked_at = null;
    return jsonb_build_object('status', 'active', 'organization_id', p_org_id, 'user_id', v_target_user_id, 'role', p_role);
  else
    raise exception 'INVALID_INPUT: Unknown membership action.';
  end if;
end;
$$;

-- Safe helper RPC returning caller's verified active memberships (never trusts client params)
create or replace function public.get_my_workspaces()
returns table (
  organization_id uuid,
  kind public.org_kind,
  slug text,
  name text,
  locality text,
  role public.membership_role
)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.kind, o.slug, o.name, o.locality, m.role
  from public.memberships m
  join public.organizations o on o.id = m.organization_id
  where m.user_id = auth.uid()
    and m.status = 'active'
    and o.is_active = true
  order by o.kind, o.name;
$$;

revoke all on function public.create_business_workspace(public.org_kind, text, text, text) from public, anon;
revoke all on function public.manage_org_membership(uuid, text, uuid, text, public.membership_role) from public, anon;
revoke all on function public.get_my_workspaces() from public, anon;

grant execute on function public.create_business_workspace(public.org_kind, text, text, text) to authenticated;
grant execute on function public.manage_org_membership(uuid, text, uuid, text, public.membership_role) to authenticated;
grant execute on function public.get_my_workspaces() to authenticated;
