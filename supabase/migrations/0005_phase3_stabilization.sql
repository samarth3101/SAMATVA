-- SAMATVA Phase 3 Stabilization Forward Migration (0005)
-- Preserves all existing records, ledgers, memberships, and IDs.
-- Addresses independent review findings 1, 3, 4, 5, and 6 at the database boundary.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Expand status / movement constraints safely and flag any prior incomplete closed receipts
-- ─────────────────────────────────────────────────────────────────────────────
do $$
declare
  v_con text;
begin
  select c.conname into v_con
  from pg_constraint c
  where c.conrelid = 'public.supplier_invoices'::regclass
    and c.contype = 'c'
    and pg_get_constraintdef(c.oid) like '%reconciled%';
  if v_con is not null then
    execute format('alter table public.supplier_invoices drop constraint %I', v_con);
  end if;

  alter table public.supplier_invoices
    add constraint supplier_invoices_status_check
    check (status in ('open', 'short', 'held_review', 'needs_review', 'reconciled'));

  select c.conname into v_con
  from pg_constraint c
  where c.conrelid = 'public.inventory_movements'::regclass
    and c.contype = 'c'
    and pg_get_constraintdef(c.oid) like '%order_handoff%';
  if v_con is not null then
    execute format('alter table public.inventory_movements drop constraint %I', v_con);
  end if;

  alter table public.inventory_movements
    add constraint inventory_movements_movement_type_check
    check (
      movement_type in (
        'opening_seed',
        'receipt_confirmed',
        'replacement_received',
        'order_reserved',
        'order_reservation_released',
        'order_handoff',
        'hold_placed',
        'hold_released',
        'hold_returned',
        'manual_adjustment'
      )
    );

  select c.conname into v_con
  from pg_constraint c
  where c.conrelid = 'public.shop_supplier_links'::regclass
    and c.contype = 'c'
    and pg_get_constraintdef(c.oid) like '%paused%';
  if v_con is not null then
    execute format('alter table public.shop_supplier_links drop constraint %I', v_con);
  end if;

  alter table public.shop_supplier_links
    add constraint shop_supplier_links_status_check
    check (status in ('pending', 'active', 'paused', 'closed'));
end $$;

-- Flag any pre-existing incomplete receipts that were previously marked reconciled
do $$
declare
  v_row record;
begin
  for v_row in
    select distinct si.id as invoice_id, si.shop_org_id, si.invoice_number, re.id as receipt_event_id
    from public.receipt_events re
    join public.supplier_invoices si on si.id = re.invoice_id
    where re.count_complete = false
      and si.status = 'reconciled'
  loop
    update public.supplier_invoices
    set status = 'needs_review', version = version + 1
    where id = v_row.invoice_id;

    insert into public.audit_events (organization_id, event_type, entity_type, entity_id, metadata)
    values (
      v_row.shop_org_id,
      'incomplete_receipt_flagged',
      'supplier_invoice',
      v_row.invoice_id,
      jsonb_build_object(
        'invoice_number', v_row.invoice_number,
        'receipt_event_id', v_row.receipt_event_id,
        'reason', 'Pre-0005 receipt recorded with count_complete=false'
      )
    );
  end loop;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Resumable receipt drafts (NEVER modify stock, POs, or invoices)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.receipt_drafts (
  id uuid primary key default gen_random_uuid(),
  shop_org_id uuid not null references public.shops(organization_id) on delete cascade,
  supplier_org_id uuid references public.suppliers(organization_id),
  supplier_name text not null default '' check (char_length(supplier_name) <= 120),
  po_number text not null default '' check (char_length(po_number) <= 96),
  invoice_number text not null default '' check (char_length(invoice_number) <= 96),
  order_total_paise integer check (order_total_paise is null or order_total_paise >= 0),
  invoice_total_paise integer check (invoice_total_paise is null or invoice_total_paise >= 0),
  order_lines jsonb not null default '[]'::jsonb,
  invoice_lines jsonb not null default '[]'::jsonb,
  counts jsonb not null default '[]'::jsonb,
  document_ids uuid[] not null default '{}',
  revision integer not null default 1 check (revision >= 1),
  status text not null default 'draft' check (status in ('draft', 'finalized', 'discarded')),
  finalized_invoice_id uuid references public.supplier_invoices(id),
  finalized_receipt_event_id uuid references public.receipt_events(id),
  created_by uuid references auth.users(id),
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists receipt_drafts_shop_status_idx
  on public.receipt_drafts (shop_org_id, status, updated_at desc);

drop trigger if exists receipt_drafts_set_updated_at on public.receipt_drafts;
create trigger receipt_drafts_set_updated_at
  before update on public.receipt_drafts
  for each row execute function private.set_updated_at();

alter table public.receipt_drafts enable row level security;
revoke all on public.receipt_drafts from public, anon, authenticated;
grant select on public.receipt_drafts to authenticated;

drop policy if exists receipt_drafts_select_shop on public.receipt_drafts;
create policy receipt_drafts_select_shop on public.receipt_drafts
  for select to authenticated
  using (private.is_shop_member(shop_org_id));

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Held stock tracking table for unapproved substitutions / unordered variants
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.held_stock_items (
  id uuid primary key default gen_random_uuid(),
  shop_org_id uuid not null references public.shops(organization_id) on delete cascade,
  invoice_id uuid not null references public.supplier_invoices(id),
  receipt_event_id uuid not null references public.receipt_events(id),
  claim_id uuid references public.supplier_claims(id),
  sku integer not null references public.catalog_variants(sku),
  quantity_held integer not null check (quantity_held > 0),
  status text not null default 'held' check (status in ('held', 'released', 'returned')),
  resolution_note text not null default '' check (char_length(resolution_note) <= 240),
  resolved_by uuid references auth.users(id),
  resolved_at timestamptz,
  version bigint not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (receipt_event_id, sku)
);

create index if not exists held_stock_shop_status_idx
  on public.held_stock_items (shop_org_id, status, created_at desc);

drop trigger if exists held_stock_items_set_updated_at on public.held_stock_items;
create trigger held_stock_items_set_updated_at
  before update on public.held_stock_items
  for each row execute function private.set_updated_at();

alter table public.held_stock_items enable row level security;
revoke all on public.held_stock_items from public, anon, authenticated;
grant select on public.held_stock_items to authenticated;

drop policy if exists held_stock_select_shop on public.held_stock_items;
create policy held_stock_select_shop on public.held_stock_items
  for select to authenticated
  using (private.is_shop_member(shop_org_id));

-- Backfill any pre-existing held receipt lines into held_stock_items safely
insert into public.held_stock_items (
  shop_org_id, invoice_id, receipt_event_id, sku, quantity_held, status
)
select re.shop_org_id, re.invoice_id, re.id, rl.sku, rl.held_qty, 'held'
from public.receipt_lines rl
join public.receipt_events re on re.id = rl.receipt_event_id
where rl.held_qty > 0 and re.invoice_id is not null
on conflict (receipt_event_id, sku) do nothing;

-- Flag any pre-existing invoice that has open held goods still marked reconciled
update public.supplier_invoices si
set status = 'held_review', version = version + 1
where si.status = 'reconciled'
  and exists (
    select 1 from public.held_stock_items hs
    where hs.invoice_id = si.id and hs.status = 'held'
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Delivery slot date & rollover safety + supplier link mutual approval columns
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.delivery_slots
  add column if not exists slot_date date not null default current_date;

create index if not exists delivery_slots_shop_date_idx
  on public.delivery_slots (shop_org_id, slot_date, is_open);

alter table public.shop_supplier_links
  add column if not exists requested_by_kind public.org_kind,
  add column if not exists requested_by_user_id uuid references auth.users(id),
  add column if not exists approved_by_user_id uuid references auth.users(id),
  add column if not exists approved_at timestamptz;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. RPCs for resumable drafts & incomplete receipt audit (Finding 1)
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.save_receipt_draft(
  p_shop_org_id uuid,
  p_draft_id uuid default null,
  p_expected_revision integer default null,
  p_supplier_org_id uuid default null,
  p_supplier_name text default '',
  p_po_number text default '',
  p_invoice_number text default '',
  p_order_total_paise integer default null,
  p_invoice_total_paise integer default null,
  p_order_lines jsonb default '[]'::jsonb,
  p_invoice_lines jsonb default '[]'::jsonb,
  p_counts jsonb default '[]'::jsonb,
  p_document_ids uuid[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing record;
  v_id uuid;
  v_rev integer;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if not private.is_shop_member(p_shop_org_id) then
    raise exception 'FORBIDDEN: Only shop members can save receipt drafts.';
  end if;
  if jsonb_typeof(coalesce(p_order_lines, '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_invoice_lines, '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_counts, '[]'::jsonb)) <> 'array' then
    raise exception 'INVALID_INPUT: Lines and counts must be arrays.';
  end if;
  if p_document_ids is not null and cardinality(p_document_ids) > 0 then
    if exists (
      select 1 from unnest(p_document_ids) d_id
      where not exists (
        select 1 from public.supplier_documents sd
        where sd.id = d_id and sd.shop_org_id = p_shop_org_id
      )
    ) then
      raise exception 'FORBIDDEN: Document does not belong to this shop.';
    end if;
  end if;

  if p_draft_id is null then
    insert into public.receipt_drafts (
      shop_org_id, supplier_org_id, supplier_name, po_number, invoice_number,
      order_total_paise, invoice_total_paise, order_lines, invoice_lines,
      counts, document_ids, revision, status, created_by, updated_by
    )
    values (
      p_shop_org_id, p_supplier_org_id, left(trim(coalesce(p_supplier_name, '')), 120),
      left(trim(coalesce(p_po_number, '')), 96), left(trim(coalesce(p_invoice_number, '')), 96),
      p_order_total_paise, p_invoice_total_paise,
      coalesce(p_order_lines, '[]'::jsonb), coalesce(p_invoice_lines, '[]'::jsonb),
      coalesce(p_counts, '[]'::jsonb), coalesce(p_document_ids, '{}'::uuid[]),
      1, 'draft', v_uid, v_uid
    )
    returning id, revision into v_id, v_rev;
  else
    select * into v_existing
    from public.receipt_drafts
    where id = p_draft_id and shop_org_id = p_shop_org_id
    for update;
    if not found then
      raise exception 'NOT_FOUND: Receipt draft not found.';
    end if;
    if v_existing.status <> 'draft' then
      raise exception 'INVALID_TRANSITION: Only open drafts can be edited.';
    end if;
    if p_expected_revision is null or v_existing.revision <> p_expected_revision then
      raise exception 'STALE_VERSION: Draft was updated elsewhere. Reload before saving.';
    end if;

    update public.receipt_drafts
    set supplier_org_id = p_supplier_org_id,
        supplier_name = left(trim(coalesce(p_supplier_name, '')), 120),
        po_number = left(trim(coalesce(p_po_number, '')), 96),
        invoice_number = left(trim(coalesce(p_invoice_number, '')), 96),
        order_total_paise = p_order_total_paise,
        invoice_total_paise = p_invoice_total_paise,
        order_lines = coalesce(p_order_lines, '[]'::jsonb),
        invoice_lines = coalesce(p_invoice_lines, '[]'::jsonb),
        counts = coalesce(p_counts, '[]'::jsonb),
        document_ids = coalesce(p_document_ids, '{}'::uuid[]),
        revision = revision + 1,
        updated_by = v_uid
    where id = p_draft_id
    returning id, revision into v_id, v_rev;
  end if;

  perform private.emit_broadcast(
    'shop:' || p_shop_org_id::text,
    'shop_changed',
    jsonb_build_object('entity', 'receipt_draft', 'id', v_id, 'version', v_rev)
  );
  return jsonb_build_object('draft_id', v_id, 'revision', v_rev, 'status', 'draft');
end;
$$;

create or replace function public.discard_receipt_draft(
  p_draft_id uuid,
  p_expected_revision integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing record;
  v_rev integer;
begin
  select * into v_existing from public.receipt_drafts where id = p_draft_id for update;
  if not found then raise exception 'NOT_FOUND: Receipt draft not found.'; end if;
  if not private.is_shop_member(v_existing.shop_org_id) then
    raise exception 'FORBIDDEN: Only shop members can discard drafts.';
  end if;
  if v_existing.status <> 'draft' then
    raise exception 'INVALID_TRANSITION: Draft is already %.', v_existing.status;
  end if;
  if v_existing.revision <> p_expected_revision then
    raise exception 'STALE_VERSION: Draft changed elsewhere.';
  end if;
  update public.receipt_drafts
  set status = 'discarded', revision = revision + 1, updated_by = auth.uid()
  where id = p_draft_id
  returning revision into v_rev;
  return jsonb_build_object('draft_id', p_draft_id, 'revision', v_rev, 'status', 'discarded');
end;
$$;

create or replace function public.audit_incomplete_closed_receipts(p_shop_org_id uuid)
returns table (
  invoice_id uuid,
  invoice_number text,
  receipt_event_id uuid,
  invoice_status text,
  count_complete boolean,
  confirmed_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select si.id, si.invoice_number, re.id, si.status, re.count_complete, re.confirmed_at
  from public.receipt_events re
  join public.supplier_invoices si on si.id = re.invoice_id
  where re.shop_org_id = p_shop_org_id
    and private.is_shop_member(p_shop_org_id)
    and re.count_complete = false;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Hardened confirm_delivery_receipt (Findings 1, 4, 5, 6)
--    - Derives completeness strictly on server
--    - Requires EXACT 1:1 count per invoiced SKU (non-null integer 0..billed_qty)
--    - Rejects missing, duplicate, or extraneous count rows BEFORE any writes
--    - Marks invoice 'held_review' (never 'reconciled') when goods are held
--    - Includes share_with_supplier, sorted document_ids, draft_id & revision in idempotency hash
--    - Requires retail offer row to exist before confirming stock (never invents prices)
-- ─────────────────────────────────────────────────────────────────────────────
drop function if exists public.confirm_delivery_receipt(
  uuid, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, boolean, boolean, boolean, uuid[], text
);

create or replace function public.confirm_delivery_receipt(
  p_shop_org_id uuid,
  p_supplier_org_id uuid,
  p_supplier_name text,
  p_po_number text,
  p_invoice_number text,
  p_order_total_paise integer,
  p_invoice_total_paise integer,
  p_order_lines jsonb,
  p_invoice_lines jsonb,
  p_counts jsonb,
  p_count_complete boolean,
  p_approve_changes boolean,
  p_share_with_supplier boolean,
  p_document_ids uuid[],
  p_idempotency_key text,
  p_draft_id uuid default null,
  p_expected_draft_revision integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_sorted_docs uuid[];
  v_hash text;
  v_cached jsonb;
  v_draft record;
  v_supplier_name text := trim(coalesce(p_supplier_name, ''));
  v_supplier_key text;
  v_po_number text := trim(coalesce(p_po_number, ''));
  v_po_key text;
  v_inv_number text := trim(coalesce(p_invoice_number, ''));
  v_inv_key text;
  v_order_calc integer := 0;
  v_inv_calc integer := 0;
  v_line jsonb;
  v_sku integer;
  v_qty integer;
  v_rate integer;
  v_order_map jsonb := '{}'::jsonb;
  v_inv_map jsonb := '{}'::jsonb;
  v_count_map jsonb := '{}'::jsonb;
  v_changes_exist boolean := false;
  v_po_id uuid;
  v_inv_id uuid;
  v_receipt_id uuid;
  v_ord_qty integer;
  v_ord_rate integer;
  v_flags text[];
  v_phys integer;
  v_sub_approved boolean;
  v_post_stock integer;
  v_hold_qty integer;
  v_short integer;
  v_any_short boolean := false;
  v_any_held boolean := false;
  v_stock record;
  v_claim_id uuid;
  v_claim_ids uuid[] := '{}';
  v_final_inv_status text;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if not private.is_shop_member(p_shop_org_id) then
    raise exception 'FORBIDDEN: Only shop members can confirm receipts.';
  end if;
  if v_supplier_name = '' or v_po_number = '' or v_inv_number = '' then
    raise exception 'INVALID_INPUT: Supplier name, order number and invoice number are required.';
  end if;

  if p_supplier_org_id is not null then
    if not exists (
      select 1 from public.shop_supplier_links l
      where l.shop_org_id = p_shop_org_id
        and l.supplier_org_id = p_supplier_org_id
        and l.status = 'active'
    ) then
      raise exception 'FORBIDDEN: Supplier link must be mutually approved and active.';
    end if;
    select o.name into v_supplier_name from public.organizations o where o.id = p_supplier_org_id;
  end if;

  select coalesce(array_agg(x order by x), '{}'::uuid[]) into v_sorted_docs
  from unnest(coalesce(p_document_ids, '{}'::uuid[])) x;

  if cardinality(v_sorted_docs) > 0 then
    if exists (
      select 1 from unnest(v_sorted_docs) d_id
      where not exists (
        select 1 from public.supplier_documents sd
        where sd.id = d_id and sd.shop_org_id = p_shop_org_id
      )
    ) then
      raise exception 'FORBIDDEN: One or more document IDs do not belong to this shop.';
    end if;
  end if;

  v_supplier_key := private.norm_key(coalesce(v_supplier_name, ''));
  v_po_key := private.norm_key(v_po_number);
  v_inv_key := private.norm_key(v_inv_number);

  -- COMPLETE retry fingerprint covering every material field (Finding 5)
  v_hash := private.canonical_sha256(jsonb_build_object(
    'shop_org_id', p_shop_org_id,
    'supplier_org_id', p_supplier_org_id,
    'supplier_name', v_supplier_name,
    'supplier_key', v_supplier_key,
    'po_number', v_po_number,
    'po_key', v_po_key,
    'inv_number', v_inv_number,
    'inv_key', v_inv_key,
    'order_total_paise', p_order_total_paise,
    'invoice_total_paise', p_invoice_total_paise,
    'order_lines', p_order_lines,
    'invoice_lines', p_invoice_lines,
    'counts', p_counts,
    'count_complete', p_count_complete,
    'approve_changes', p_approve_changes,
    'share_with_supplier', coalesce(p_share_with_supplier, false),
    'document_ids', to_jsonb(v_sorted_docs),
    'draft_id', p_draft_id,
    'expected_draft_revision', p_expected_draft_revision
  ));
  v_cached := private.check_idempotency(v_uid, p_shop_org_id, 'confirm_delivery', p_idempotency_key, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  -- Explicitly block incomplete count flag BEFORE any writes (Finding 1)
  if p_count_complete is distinct from true then
    raise exception 'INCOMPLETE_COUNT: Final confirmation requires verified physical counts for every invoiced SKU. Save a resumable draft instead.';
  end if;

  -- Lock & verify resumable draft if finalizing one
  if p_draft_id is not null then
    select * into v_draft from public.receipt_drafts
    where id = p_draft_id and shop_org_id = p_shop_org_id
    for update;
    if not found then
      raise exception 'NOT_FOUND: Receipt draft not found.';
    end if;
    if v_draft.status <> 'draft' then
      raise exception 'INVALID_TRANSITION: Receipt draft has already been %.', v_draft.status;
    end if;
    if p_expected_draft_revision is null or v_draft.revision <> p_expected_draft_revision then
      raise exception 'STALE_VERSION: Draft changed since you opened it. Reload before confirming.';
    end if;
  end if;

  -- Validate order lines
  if jsonb_typeof(p_order_lines) <> 'array' or jsonb_array_length(p_order_lines) = 0 then
    raise exception 'INVALID_INPUT: Enter purchase order lines.';
  end if;
  for v_line in select * from jsonb_array_elements(p_order_lines)
  loop
    v_sku := (v_line->>'sku')::integer;
    v_qty := (v_line->>'qty')::integer;
    v_rate := (v_line->>'ratePaise')::integer;
    if not exists (select 1 from public.catalog_variants cv where cv.sku = v_sku) then
      raise exception 'INVALID_INPUT: Unknown SKU % on purchase order.', v_sku;
    end if;
    if v_qty <= 0 or v_rate < 0 then
      raise exception 'INVALID_QUANTITY: Quantities must be positive whole packs and rates nonnegative.';
    end if;
    if v_order_map ? v_sku::text then
      raise exception 'INVALID_INPUT: Duplicate SKU on purchase order.';
    end if;
    v_order_map := jsonb_set(v_order_map, array[v_sku::text], jsonb_build_object('qty', v_qty, 'rate', v_rate, 'label', coalesce(v_line->>'sourceLabel', '')));
    v_order_calc := v_order_calc + (v_qty * v_rate);
  end loop;
  if v_order_calc <> p_order_total_paise then
    raise exception 'INVALID_INPUT: Order rows total (%) does not match order page total (%).', v_order_calc, p_order_total_paise;
  end if;

  -- Validate invoice lines and detect differences vs order
  if jsonb_typeof(p_invoice_lines) <> 'array' or jsonb_array_length(p_invoice_lines) = 0 then
    raise exception 'INVALID_INPUT: Enter invoice lines.';
  end if;
  for v_line in select * from jsonb_array_elements(p_invoice_lines)
  loop
    v_sku := (v_line->>'sku')::integer;
    v_qty := (v_line->>'qty')::integer;
    v_rate := (v_line->>'ratePaise')::integer;
    if not exists (select 1 from public.catalog_variants cv where cv.sku = v_sku) then
      raise exception 'INVALID_INPUT: Unknown SKU % on invoice.', v_sku;
    end if;
    if v_qty <= 0 or v_rate < 0 then
      raise exception 'INVALID_QUANTITY: Invoice quantities must be positive whole packs.';
    end if;
    if v_inv_map ? v_sku::text then
      raise exception 'INVALID_INPUT: Duplicate SKU on invoice.';
    end if;
    v_inv_map := jsonb_set(v_inv_map, array[v_sku::text], jsonb_build_object('qty', v_qty, 'rate', v_rate, 'label', coalesce(v_line->>'sourceLabel', '')));
    v_inv_calc := v_inv_calc + (v_qty * v_rate);

    if not (v_order_map ? v_sku::text) then
      v_changes_exist := true;
    else
      if (v_order_map->(v_sku::text)->>'qty')::integer <> v_qty
         or (v_order_map->(v_sku::text)->>'rate')::integer <> v_rate then
        v_changes_exist := true;
      end if;
    end if;
  end loop;
  if v_inv_calc <> p_invoice_total_paise then
    raise exception 'INVALID_INPUT: Invoice rows total (%) does not match invoice page total (%).', v_inv_calc, p_invoice_total_paise;
  end if;

  for v_sku in select k::integer from jsonb_object_keys(v_order_map) k
  loop
    if not (v_inv_map ? v_sku::text) then
      v_changes_exist := true;
    end if;
  end loop;

  if v_changes_exist and not p_approve_changes then
    raise exception 'APPROVAL_REQUIRED: Order and invoice differ. Review and approve changes first.';
  end if;

  -- Strictly validate 1:1 physical counts BEFORE any writes (Finding 1)
  if jsonb_typeof(p_counts) <> 'array' then
    raise exception 'INCOMPLETE_COUNT: Counts must be provided for every invoiced SKU.';
  end if;
  for v_line in select * from jsonb_array_elements(p_counts)
  loop
    if (v_line->>'sku') is null or (v_line->>'sku') !~ '^\d+$' then
      raise exception 'INVALID_INPUT: Invalid SKU in counts.';
    end if;
    v_sku := (v_line->>'sku')::integer;
    if v_count_map ? v_sku::text then
      raise exception 'INVALID_INPUT: Duplicate count row for SKU %.', v_sku;
    end if;
    if not (v_inv_map ? v_sku::text) then
      raise exception 'INVALID_INPUT: Extraneous count row for SKU % not on invoice.', v_sku;
    end if;
    if (v_line->'physicalQty') is null
       or jsonb_typeof(v_line->'physicalQty') <> 'number'
       or (v_line->>'physicalQty') !~ '^\d+$' then
      raise exception 'INCOMPLETE_COUNT: Physical count for SKU % must be a verified whole number (0 or higher). Save a draft for unfinished counts.', v_sku;
    end if;
    v_phys := (v_line->>'physicalQty')::integer;
    v_qty := (v_inv_map->(v_sku::text)->>'qty')::integer;
    if v_phys < 0 or v_phys > v_qty then
      raise exception 'INVALID_QUANTITY: Physical count (%) for SKU % must be between 0 and billed quantity (%).', v_phys, v_sku, v_qty;
    end if;
    v_count_map := jsonb_set(
      v_count_map,
      array[v_sku::text],
      jsonb_build_object(
        'qty', v_phys,
        'sub_approved', coalesce((v_line->>'substitutionApproved')::boolean, false)
      )
    );
  end loop;

  -- Every invoiced SKU MUST have a verified count
  for v_sku in select k::integer from jsonb_object_keys(v_inv_map) k order by k::integer asc
  loop
    if not (v_count_map ? v_sku::text) then
      raise exception 'INCOMPLETE_COUNT: Missing physical count for invoiced SKU %.', v_sku;
    end if;
    -- Ensure retail offer exists before posting stock (never invent prices!)
    if (v_count_map->(v_sku::text)->>'qty')::integer > 0
       and not exists (
         select 1 from public.shop_offers f
         where f.shop_org_id = p_shop_org_id and f.sku = v_sku
       ) then
      raise exception 'INVALID_INPUT: Set a retail price for SKU % in Orders & stock before confirming delivery stock.', v_sku;
    end if;
  end loop;

  -- Duplicate invoice / PO checks
  if exists (
    select 1 from public.supplier_invoices
    where shop_org_id = p_shop_org_id
      and supplier_key = v_supplier_key
      and invoice_key = v_inv_key
  ) then
    raise exception 'DUPLICATE_INVOICE: Invoice % from % is already recorded.', v_inv_number, v_supplier_name;
  end if;

  if exists (
    select 1 from public.purchase_orders
    where shop_org_id = p_shop_org_id
      and supplier_key = v_supplier_key
      and po_key = v_po_key
  ) then
    raise exception 'DUPLICATE_PO: Purchase order % from % is already recorded.', v_po_number, v_supplier_name;
  end if;

  insert into public.purchase_orders (
    shop_org_id, supplier_org_id, supplier_name, supplier_key, po_number, po_key,
    total_paise, shared_with_supplier, status, created_by
  )
  values (
    p_shop_org_id, p_supplier_org_id, v_supplier_name, v_supplier_key, v_po_number, v_po_key,
    p_order_total_paise, (coalesce(p_share_with_supplier, false) and p_supplier_org_id is not null),
    'issued', v_uid
  )
  returning id into v_po_id;

  for v_sku in select k::integer from jsonb_object_keys(v_order_map) k order by k::integer asc
  loop
    insert into public.purchase_order_lines (po_id, sku, ordered_qty, unit_rate_paise, source_label)
    values (
      v_po_id, v_sku,
      (v_order_map->(v_sku::text)->>'qty')::integer,
      (v_order_map->(v_sku::text)->>'rate')::integer,
      coalesce(v_order_map->(v_sku::text)->>'label', '')
    );
  end loop;

  insert into public.supplier_invoices (
    shop_org_id, supplier_org_id, supplier_name, supplier_key, po_id,
    invoice_number, invoice_key, total_paise, newly_billed_paise,
    shared_with_supplier, changes_approved, approved_by, approved_at, status
  )
  values (
    p_shop_org_id, p_supplier_org_id, v_supplier_name, v_supplier_key, v_po_id,
    v_inv_number, v_inv_key, p_invoice_total_paise, p_invoice_total_paise,
    (coalesce(p_share_with_supplier, false) and p_supplier_org_id is not null),
    p_approve_changes, v_uid, now(), 'open'
  )
  returning id into v_inv_id;

  insert into public.receipt_events (
    shop_org_id, invoice_id, receipt_kind, count_complete, confirmed_by, idempotency_key, note
  )
  values (
    p_shop_org_id, v_inv_id, 'initial_delivery', true, v_uid, trim(p_idempotency_key),
    'Confirmed delivery for ' || v_inv_number
  )
  returning id into v_receipt_id;

  for v_sku in select k::integer from jsonb_object_keys(v_inv_map) k order by k::integer asc
  loop
    v_qty := (v_inv_map->(v_sku::text)->>'qty')::integer;
    v_rate := (v_inv_map->(v_sku::text)->>'rate')::integer;
    v_ord_qty := coalesce((v_order_map->(v_sku::text)->>'qty')::integer, 0);
    v_ord_rate := case when v_order_map ? v_sku::text then (v_order_map->(v_sku::text)->>'rate')::integer else null end;
    v_flags := '{}';

    if v_ord_qty = 0 then v_flags := array_append(v_flags, 'UNORDERED_VARIANT'); end if;
    if v_ord_qty <> v_qty then v_flags := array_append(v_flags, 'ORDER_BILL_QUANTITY'); end if;
    if v_ord_rate is not null and v_ord_rate <> v_rate then v_flags := array_append(v_flags, 'RATE_CHANGED'); end if;

    v_phys := (v_count_map->(v_sku::text)->>'qty')::integer;
    v_sub_approved := coalesce((v_count_map->(v_sku::text)->>'sub_approved')::boolean, false);

    if v_ord_qty = 0 and not (p_approve_changes and v_sub_approved) then
      v_post_stock := v_phys;
      v_hold_qty := v_phys;
      if v_hold_qty > 0 then
        v_flags := array_append(v_flags, 'SUBSTITUTION_HOLD');
        v_any_held := true;
      end if;
    else
      v_post_stock := v_phys;
      v_hold_qty := 0;
    end if;

    if v_phys < v_qty then
      v_flags := array_append(v_flags, 'BILL_RECEIPT_QUANTITY');
      v_any_short := true;
    end if;

    insert into public.supplier_invoice_lines (
      invoice_id, sku, billed_qty, unit_rate_paise, ordered_qty_snapshot,
      ordered_rate_paise_snapshot, flags, substitution_approved
    )
    values (
      v_inv_id, v_sku, v_qty, v_rate, v_ord_qty, v_ord_rate, v_flags, (p_approve_changes and v_sub_approved)
    );

    insert into public.receipt_lines (receipt_event_id, sku, physical_qty, posted_to_stock_qty, held_qty)
    values (v_receipt_id, v_sku, v_phys, v_post_stock, v_hold_qty);

    if v_post_stock > 0 then
      insert into public.stock_balances (shop_org_id, sku, on_hand, reserved, held)
      values (p_shop_org_id, v_sku, 0, 0, 0)
      on conflict (shop_org_id, sku) do nothing;

      select * into v_stock
      from public.stock_balances
      where shop_org_id = p_shop_org_id and sku = v_sku
      for update;

      update public.stock_balances
      set on_hand = on_hand + v_post_stock,
          held = held + v_hold_qty,
          last_confirmed_at = now(),
          version = version + 1
      where shop_org_id = p_shop_org_id and sku = v_sku
      returning * into v_stock;

      insert into public.inventory_movements (
        shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta,
        on_hand_after, reserved_after, held_after, reference_type, reference_id,
        actor_user_id, idempotency_key, note
      )
      values (
        p_shop_org_id, v_sku,
        case when v_hold_qty > 0 then 'hold_placed' else 'receipt_confirmed' end,
        v_post_stock, 0, v_hold_qty,
        v_stock.on_hand, v_stock.reserved, v_stock.held,
        'receipt_event', v_receipt_id, v_uid, trim(p_idempotency_key),
        'Invoice ' || v_inv_number || case when v_hold_qty > 0 then ' (held awaiting substitution resolution)' else '' end
      );
    end if;

    v_claim_id := null;
    -- Shortage claim when verified physical count < billed qty (including physical 0!)
    if v_phys < v_qty then
      v_short := v_qty - v_phys;
      insert into public.supplier_claims (
        shop_org_id, supplier_org_id, invoice_id, po_id, sku, claim_type,
        ordered_qty, billed_qty, received_qty, outstanding_qty, unit_rate_paise,
        status, shared_with_supplier, shared_at
      )
      values (
        p_shop_org_id, p_supplier_org_id, v_inv_id, v_po_id, v_sku, 'shortage',
        v_ord_qty, v_qty, v_phys, v_short, v_rate,
        case when coalesce(p_share_with_supplier, false) and p_supplier_org_id is not null then 'shared' else 'draft' end,
        (coalesce(p_share_with_supplier, false) and p_supplier_org_id is not null),
        case when coalesce(p_share_with_supplier, false) and p_supplier_org_id is not null then now() else null end
      )
      returning id into v_claim_id;

      v_claim_ids := array_append(v_claim_ids, v_claim_id);

      insert into public.claim_audit_events (claim_id, shop_org_id, supplier_org_id, event_type, actor_user_id, actor_role, payload)
      values (
        v_claim_id, p_shop_org_id,
        case when coalesce(p_share_with_supplier, false) and p_supplier_org_id is not null then p_supplier_org_id else null end,
        case when coalesce(p_share_with_supplier, false) and p_supplier_org_id is not null then 'claim_created_and_shared' else 'claim_created_draft' end,
        v_uid, 'shop',
        jsonb_build_object('sku', v_sku, 'short_qty', v_short, 'value_due_paise', v_short * v_rate, 'invoice_number', v_inv_number)
      );
    end if;

    -- Held stock item + substitution claim when unapproved variant was received
    if v_hold_qty > 0 then
      insert into public.supplier_claims (
        shop_org_id, supplier_org_id, invoice_id, po_id, sku, claim_type,
        ordered_qty, billed_qty, received_qty, outstanding_qty, unit_rate_paise,
        status, shared_with_supplier, shared_at
      )
      values (
        p_shop_org_id, p_supplier_org_id, v_inv_id, v_po_id, v_sku, 'substitution',
        v_ord_qty, v_qty, v_phys, v_hold_qty, v_rate,
        case when coalesce(p_share_with_supplier, false) and p_supplier_org_id is not null then 'shared' else 'draft' end,
        (coalesce(p_share_with_supplier, false) and p_supplier_org_id is not null),
        case when coalesce(p_share_with_supplier, false) and p_supplier_org_id is not null then now() else null end
      )
      returning id into v_claim_id;

      insert into public.held_stock_items (
        shop_org_id, invoice_id, receipt_event_id, claim_id, sku, quantity_held, status
      )
      values (
        p_shop_org_id, v_inv_id, v_receipt_id, v_claim_id, v_sku, v_hold_qty, 'held'
      );

      insert into public.claim_audit_events (claim_id, shop_org_id, supplier_org_id, event_type, actor_user_id, actor_role, payload)
      values (
        v_claim_id, p_shop_org_id,
        case when coalesce(p_share_with_supplier, false) and p_supplier_org_id is not null then p_supplier_org_id else null end,
        'held_substitution_recorded',
        v_uid, 'shop',
        jsonb_build_object('sku', v_sku, 'held_qty', v_hold_qty, 'invoice_number', v_inv_number)
      );
    end if;
  end loop;

  v_final_inv_status := case
    when v_any_short then 'short'
    when v_any_held then 'held_review'
    else 'reconciled'
  end;

  update public.supplier_invoices set status = v_final_inv_status where id = v_inv_id;
  update public.purchase_orders
  set status = case when v_any_short or v_any_held then 'partially_received' else 'closed' end
  where id = v_po_id;

  if cardinality(v_sorted_docs) > 0 then
    update public.supplier_documents
    set review_status = 'approved', po_id = v_po_id
    where id = any(v_sorted_docs) and shop_org_id = p_shop_org_id;
  end if;

  if p_draft_id is not null then
    update public.receipt_drafts
    set status = 'finalized',
        finalized_invoice_id = v_inv_id,
        finalized_receipt_event_id = v_receipt_id,
        revision = revision + 1,
        updated_by = v_uid
    where id = p_draft_id;
  end if;

  v_result := jsonb_build_object(
    'po_id', v_po_id,
    'invoice_id', v_inv_id,
    'receipt_event_id', v_receipt_id,
    'claim_ids', to_jsonb(v_claim_ids),
    'status', v_final_inv_status,
    'held_review', v_any_held,
    'draft_id', p_draft_id
  );
  perform private.store_idempotency(v_uid, p_shop_org_id, 'confirm_delivery', p_idempotency_key, v_hash, v_result);

  perform private.emit_broadcast(
    'shop:' || p_shop_org_id::text,
    'shop_changed',
    jsonb_build_object('entity', 'receipt', 'id', v_receipt_id, 'version', 1)
  );
  return v_result;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. Audited held stock resolution RPC (Finding 4)
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.resolve_held_stock(
  p_held_id uuid,
  p_expected_version bigint,
  p_action text,
  p_note text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_held record;
  v_stock record;
  v_hash text;
  v_cached jsonb;
  v_note text := left(trim(coalesce(p_note, '')), 240);
  v_open_short integer;
  v_open_held integer;
  v_next_inv_status text;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  if p_action not in ('release', 'return') then
    raise exception 'INVALID_INPUT: Action must be release or return.';
  end if;

  select * into v_held from public.held_stock_items where id = p_held_id for update;
  if not found then raise exception 'NOT_FOUND: Held stock record not found.'; end if;
  if not private.is_shop_member(v_held.shop_org_id) then
    raise exception 'FORBIDDEN: Only shop members can resolve held stock.';
  end if;

  v_hash := private.canonical_sha256(jsonb_build_object(
    'held_id', p_held_id,
    'expected_version', p_expected_version,
    'action', p_action,
    'note', v_note
  ));
  v_cached := private.check_idempotency(v_uid, v_held.shop_org_id, 'resolve_held', p_idempotency_key, v_hash);
  if v_cached is not null then return v_cached; end if;

  if v_held.version <> p_expected_version then
    raise exception 'STALE_VERSION: Held stock record changed elsewhere.';
  end if;
  if v_held.status <> 'held' then
    raise exception 'INVALID_TRANSITION: Held stock is already %.', v_held.status;
  end if;

  select * into v_stock
  from public.stock_balances
  where shop_org_id = v_held.shop_org_id and sku = v_held.sku
  for update;

  if p_action = 'release' then
    update public.stock_balances
    set held = held - v_held.quantity_held,
        last_confirmed_at = now(),
        version = version + 1
    where shop_org_id = v_held.shop_org_id and sku = v_held.sku
    returning * into v_stock;

    insert into public.inventory_movements (
      shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta,
      on_hand_after, reserved_after, held_after, reference_type, reference_id,
      actor_user_id, idempotency_key, note
    )
    values (
      v_held.shop_org_id, v_held.sku, 'hold_released', 0, 0, -v_held.quantity_held,
      v_stock.on_hand, v_stock.reserved, v_stock.held, 'held_stock', v_held.id,
      v_uid, trim(p_idempotency_key), coalesce(nullif(v_note, ''), 'Approved and released held substitution')
    );

    update public.supplier_invoice_lines
    set substitution_approved = true
    where invoice_id = v_held.invoice_id and sku = v_held.sku;

    if v_held.claim_id is not null then
      update public.supplier_claims
      set outstanding_qty = 0, status = 'closed', version = version + 1
      where id = v_held.claim_id;

      insert into public.claim_audit_events (claim_id, shop_org_id, event_type, actor_user_id, actor_role, payload)
      values (
        v_held.claim_id, v_held.shop_org_id, 'held_stock_released', v_uid, 'shop',
        jsonb_build_object('sku', v_held.sku, 'qty', v_held.quantity_held, 'note', v_note)
      );
    end if;

    update public.held_stock_items
    set status = 'released', resolution_note = v_note, resolved_by = v_uid, resolved_at = now(), version = version + 1
    where id = v_held.id;
  else
    update public.stock_balances
    set on_hand = on_hand - v_held.quantity_held,
        held = held - v_held.quantity_held,
        last_confirmed_at = now(),
        version = version + 1
    where shop_org_id = v_held.shop_org_id and sku = v_held.sku
    returning * into v_stock;

    insert into public.inventory_movements (
      shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta,
      on_hand_after, reserved_after, held_after, reference_type, reference_id,
      actor_user_id, idempotency_key, note
    )
    values (
      v_held.shop_org_id, v_held.sku, 'hold_returned', -v_held.quantity_held, 0, -v_held.quantity_held,
      v_stock.on_hand, v_stock.reserved, v_stock.held, 'held_stock', v_held.id,
      v_uid, trim(p_idempotency_key), coalesce(nullif(v_note, ''), 'Returned unapproved substitution to supplier')
    );

    if v_held.claim_id is not null then
      update public.supplier_claims
      set outstanding_qty = 0, status = 'closed', supplier_note = coalesce(nullif(v_note, ''), 'Returned to supplier'), version = version + 1
      where id = v_held.claim_id;

      insert into public.claim_audit_events (claim_id, shop_org_id, event_type, actor_user_id, actor_role, payload)
      values (
        v_held.claim_id, v_held.shop_org_id, 'held_stock_returned', v_uid, 'shop',
        jsonb_build_object('sku', v_held.sku, 'qty', v_held.quantity_held, 'note', v_note)
      );
    end if;

    update public.held_stock_items
    set status = 'returned', resolution_note = v_note, resolved_by = v_uid, resolved_at = now(), version = version + 1
    where id = v_held.id;
  end if;

  select count(*) into v_open_short
  from public.supplier_claims
  where invoice_id = v_held.invoice_id and claim_type = 'shortage' and outstanding_qty > 0;

  select count(*) into v_open_held
  from public.held_stock_items
  where invoice_id = v_held.invoice_id and status = 'held';

  v_next_inv_status := case
    when v_open_short > 0 then 'short'
    when v_open_held > 0 then 'held_review'
    when p_action = 'return' then 'needs_review'
    else 'reconciled'
  end;

  update public.supplier_invoices
  set status = v_next_inv_status, version = version + 1
  where id = v_held.invoice_id;

  if v_next_inv_status = 'reconciled' then
    update public.purchase_orders set status = 'closed', version = version + 1
    where id = (select po_id from public.supplier_invoices where id = v_held.invoice_id);
  end if;

  v_result := jsonb_build_object(
    'held_id', v_held.id,
    'status', case when p_action = 'release' then 'released' else 'returned' end,
    'invoice_status', v_next_inv_status,
    'on_hand_after', v_stock.on_hand,
    'held_after', v_stock.held,
    'available_after', v_stock.on_hand - v_stock.reserved - v_stock.held,
    'version', v_held.version + 1
  );
  perform private.store_idempotency(v_uid, v_held.shop_org_id, 'resolve_held', p_idempotency_key, v_hash, v_result);

  perform private.emit_broadcast(
    'shop:' || v_held.shop_org_id::text,
    'shop_changed',
    jsonb_build_object('entity', 'held_stock', 'id', v_held.id, 'version', v_held.version + 1)
  );
  return v_result;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. Delivery slot creation + active date filter in quotes & place_order (Findings 3 & 6)
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.create_delivery_slot(
  p_shop_org_id uuid,
  p_slot_date date,
  p_window_label text,
  p_capacity integer,
  p_route_cost_paise integer default 3000,
  p_free_group_threshold integer default 3
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_label text := trim(coalesce(p_window_label, ''));
  v_slug text;
  v_slot_key text;
  v_id uuid;
begin
  if not private.has_org_role(p_shop_org_id, array['owner', 'manager']::public.membership_role[]) then
    raise exception 'FORBIDDEN: Only shop owners or managers can create delivery runs.';
  end if;
  if p_slot_date is null or p_slot_date < current_date then
    raise exception 'INVALID_INPUT: Delivery run date cannot be in the past.';
  end if;
  if char_length(v_label) < 2 or char_length(v_label) > 60 then
    raise exception 'INVALID_INPUT: Window label must be 2 to 60 characters.';
  end if;
  if p_capacity < 1 or p_capacity > 100 then
    raise exception 'INVALID_QUANTITY: Slot capacity must be between 1 and 100.';
  end if;
  if p_route_cost_paise < 0 or p_free_group_threshold < 1 then
    raise exception 'INVALID_INPUT: Route cost must be nonnegative and group threshold at least 1.';
  end if;

  v_slug := trim(both '-' from regexp_replace(lower(v_label), '[^a-z0-9]+', '-', 'g'));
  if v_slug = '' then v_slug := 'run'; end if;
  v_slot_key := to_char(p_slot_date, 'YYYY-MM-DD') || '-' || left(v_slug, 40);

  if exists (select 1 from public.delivery_slots where shop_org_id = p_shop_org_id and slot_key = v_slot_key) then
    raise exception 'DUPLICATE_RECORD: A delivery run for % (%) already exists.', p_slot_date, v_label;
  end if;

  -- Fresh run ALWAYS starts with reserved_count = 0 and seed_peer_count = 0 (no prior-day carryover!)
  insert into public.delivery_slots (
    shop_org_id, slot_key, slot_date, window_label, capacity,
    reserved_count, seed_peer_count, route_cost_paise, free_group_threshold, is_open
  )
  values (
    p_shop_org_id, v_slot_key, p_slot_date, v_label, p_capacity,
    0, 0, p_route_cost_paise, p_free_group_threshold, true
  )
  returning id into v_id;

  return jsonb_build_object(
    'slot_id', v_id,
    'slot_key', v_slot_key,
    'slot_date', p_slot_date,
    'window_label', v_label,
    'capacity', p_capacity,
    'reserved_count', 0,
    'is_open', true,
    'version', 1
  );
end;
$$;

-- Update get_shop_quotes to ignore expired past-day slots and include slot_date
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
    where ds.shop_org_id = v_shop.id
      and ds.is_open = true
      and ds.slot_date >= current_date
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

-- Hardened place_order binding expected slot_id, window_label & per-line prices (Finding 3)
drop function if exists public.place_order(uuid, jsonb, text, integer, text, text);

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
      and ds.slot_date >= current_date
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

-- ─────────────────────────────────────────────────────────────────────────────
-- 9. Mutually approved shop–supplier relationship RPCs (Finding 6)
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.find_counterparty_orgs(
  p_kind public.org_kind,
  p_query text default ''
)
returns table (
  organization_id uuid,
  kind public.org_kind,
  name text,
  slug text,
  locality text
)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.kind, o.name, o.slug, o.locality
  from public.organizations o
  where auth.uid() is not null
    and o.kind = p_kind
    and o.is_active = true
    and (
      trim(coalesce(p_query, '')) = ''
      or o.name ilike '%' || trim(p_query) || '%'
      or o.slug ilike '%' || trim(p_query) || '%'
      or o.locality ilike '%' || trim(p_query) || '%'
    )
  order by o.name asc
  limit 25;
$$;

create or replace function public.request_supplier_link(
  p_shop_org_id uuid,
  p_supplier_org_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_shop boolean := private.has_org_role(p_shop_org_id, array['owner', 'manager']::public.membership_role[]);
  v_is_sup boolean := private.has_org_role(p_supplier_org_id, array['owner', 'manager']::public.membership_role[]);
  v_req_kind public.org_kind;
  v_existing record;
  v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  if not v_is_shop and not v_is_sup then
    raise exception 'FORBIDDEN: Only an owner or manager of the shop or supplier can request a link.';
  end if;
  if not exists (select 1 from public.shops where organization_id = p_shop_org_id) then
    raise exception 'NOT_FOUND: Shop not found.';
  end if;
  if not exists (select 1 from public.suppliers where organization_id = p_supplier_org_id) then
    raise exception 'NOT_FOUND: Supplier not found.';
  end if;

  v_req_kind := case when v_is_shop then 'shop'::public.org_kind else 'supplier'::public.org_kind end;

  select * into v_existing
  from public.shop_supplier_links
  where shop_org_id = p_shop_org_id and supplier_org_id = p_supplier_org_id
  for update;

  if found then
    if v_existing.status = 'active' then
      return jsonb_build_object('link_id', v_existing.id, 'status', 'active');
    end if;
    if v_existing.status = 'pending' then
      return jsonb_build_object('link_id', v_existing.id, 'status', 'pending', 'requested_by_kind', v_existing.requested_by_kind);
    end if;
    update public.shop_supplier_links
    set status = 'pending',
        requested_by_kind = v_req_kind,
        requested_by_user_id = v_uid,
        approved_by_user_id = null,
        approved_at = null
    where id = v_existing.id
    returning id into v_id;
  else
    insert into public.shop_supplier_links (
      shop_org_id, supplier_org_id, status, requested_by_kind, requested_by_user_id
    )
    values (p_shop_org_id, p_supplier_org_id, 'pending', v_req_kind, v_uid)
    returning id into v_id;
  end if;

  insert into public.audit_events (organization_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (
    case when v_is_shop then p_shop_org_id else p_supplier_org_id end,
    v_uid, 'supplier_link_requested', 'shop_supplier_link', v_id,
    jsonb_build_object('requested_by_kind', v_req_kind)
  );

  perform private.emit_broadcast('shop:' || p_shop_org_id::text, 'shop_changed', jsonb_build_object('entity', 'link', 'id', v_id, 'version', 1));
  perform private.emit_broadcast('supplier:' || p_supplier_org_id::text, 'supplier_changed', jsonb_build_object('entity', 'link', 'id', v_id, 'version', 1));
  return jsonb_build_object('link_id', v_id, 'status', 'pending', 'requested_by_kind', v_req_kind);
end;
$$;

create or replace function public.respond_supplier_link(
  p_link_id uuid,
  p_approve boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_link record;
  v_is_counterparty boolean;
  v_next_status text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;
  select * into v_link from public.shop_supplier_links where id = p_link_id for update;
  if not found then raise exception 'NOT_FOUND: Link request not found.'; end if;
  if v_link.status <> 'pending' then
    raise exception 'INVALID_TRANSITION: Link is already %.', v_link.status;
  end if;

  -- Strict mutual approval: the initiator CANNOT self-approve!
  if v_link.requested_by_kind = 'shop' then
    v_is_counterparty := private.has_org_role(v_link.supplier_org_id, array['owner', 'manager']::public.membership_role[]);
  elsif v_link.requested_by_kind = 'supplier' then
    v_is_counterparty := private.has_org_role(v_link.shop_org_id, array['owner', 'manager']::public.membership_role[]);
  else
    v_is_counterparty := false;
  end if;

  if not v_is_counterparty then
    raise exception 'FORBIDDEN: Counterparty owner or manager approval is required.';
  end if;

  v_next_status := case when p_approve then 'active' else 'closed' end;
  update public.shop_supplier_links
  set status = v_next_status,
      approved_by_user_id = v_uid,
      approved_at = now()
  where id = p_link_id;

  insert into public.audit_events (organization_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (
    case when v_link.requested_by_kind = 'shop' then v_link.supplier_org_id else v_link.shop_org_id end,
    v_uid,
    case when p_approve then 'supplier_link_approved' else 'supplier_link_declined' end,
    'shop_supplier_link', p_link_id,
    jsonb_build_object('status', v_next_status)
  );

  perform private.emit_broadcast('shop:' || v_link.shop_org_id::text, 'shop_changed', jsonb_build_object('entity', 'link', 'id', p_link_id, 'version', 2));
  perform private.emit_broadcast('supplier:' || v_link.supplier_org_id::text, 'supplier_changed', jsonb_build_object('entity', 'link', 'id', p_link_id, 'version', 2));
  return jsonb_build_object('link_id', p_link_id, 'status', v_next_status);
end;
$$;

create or replace function public.get_org_links(p_org_id uuid)
returns table (
  link_id uuid,
  shop_org_id uuid,
  shop_name text,
  shop_locality text,
  supplier_org_id uuid,
  supplier_name text,
  supplier_city text,
  status text,
  requested_by_kind public.org_kind
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    l.id,
    l.shop_org_id,
    so.name,
    so.locality,
    l.supplier_org_id,
    po.name,
    sup.city,
    l.status,
    l.requested_by_kind
  from public.shop_supplier_links l
  join public.organizations so on so.id = l.shop_org_id
  join public.organizations po on po.id = l.supplier_org_id
  join public.suppliers sup on sup.organization_id = l.supplier_org_id
  where (l.shop_org_id = p_org_id and private.is_shop_member(p_org_id))
     or (l.supplier_org_id = p_org_id and private.is_supplier_member(p_org_id))
  order by case l.status when 'pending' then 0 when 'active' then 1 else 2 end, so.name, po.name;
$$;

-- Narrow grants for all new/replaced RPCs
revoke all on function public.save_receipt_draft(uuid, uuid, integer, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, uuid[]) from public, anon;
revoke all on function public.discard_receipt_draft(uuid, integer) from public, anon;
revoke all on function public.audit_incomplete_closed_receipts(uuid) from public, anon;
revoke all on function public.confirm_delivery_receipt(uuid, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, boolean, boolean, boolean, uuid[], text, uuid, integer) from public, anon;
revoke all on function public.resolve_held_stock(uuid, bigint, text, text, text) from public, anon;
revoke all on function public.create_delivery_slot(uuid, date, text, integer, integer, integer) from public, anon;
revoke all on function public.get_shop_quotes(jsonb, text) from public, anon;
revoke all on function public.place_order(uuid, jsonb, text, integer, text, text, uuid, text, jsonb) from public, anon;
revoke all on function public.find_counterparty_orgs(public.org_kind, text) from public, anon;
revoke all on function public.request_supplier_link(uuid, uuid) from public, anon;
revoke all on function public.respond_supplier_link(uuid, boolean) from public, anon;
revoke all on function public.get_org_links(uuid) from public, anon;

grant execute on function public.save_receipt_draft(uuid, uuid, integer, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, uuid[]) to authenticated;
grant execute on function public.discard_receipt_draft(uuid, integer) to authenticated;
grant execute on function public.audit_incomplete_closed_receipts(uuid) to authenticated;
grant execute on function public.confirm_delivery_receipt(uuid, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, boolean, boolean, boolean, uuid[], text, uuid, integer) to authenticated;
grant execute on function public.resolve_held_stock(uuid, bigint, text, text, text) to authenticated;
grant execute on function public.create_delivery_slot(uuid, date, text, integer, integer, integer) to authenticated;
grant execute on function public.get_shop_quotes(jsonb, text) to authenticated;
grant execute on function public.place_order(uuid, jsonb, text, integer, text, text, uuid, text, jsonb) to authenticated;
grant execute on function public.find_counterparty_orgs(public.org_kind, text) to authenticated;
grant execute on function public.request_supplier_link(uuid, uuid) to authenticated;
grant execute on function public.respond_supplier_link(uuid, boolean) to authenticated;
grant execute on function public.get_org_links(uuid) to authenticated;

-- Reload PostgREST schema cache cleanly when applied
notify pgrst, 'reload schema';
