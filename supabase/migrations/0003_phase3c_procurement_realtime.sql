-- SAMATVA Phase 3C: Purchase orders, supplier invoices, physical receipts, discrepancies,
-- claim allocations, supplier replies, audit trail, private storage policies, and Realtime Broadcast auth.

create table public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  shop_org_id uuid not null references public.shops(organization_id),
  supplier_org_id uuid references public.suppliers(organization_id),
  supplier_name text not null check (char_length(trim(supplier_name)) between 1 and 120),
  supplier_key text not null,
  po_number text not null check (char_length(trim(po_number)) between 1 and 96),
  po_key text not null,
  total_paise integer not null check (total_paise >= 0),
  currency text not null default 'INR' check (currency = 'INR'),
  shared_with_supplier boolean not null default false,
  status text not null check (status in ('draft', 'issued', 'partially_received', 'received', 'closed')),
  version bigint not null default 1 check (version >= 1),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shop_org_id, supplier_key, po_key)
);

create trigger purchase_orders_set_updated_at
  before update on public.purchase_orders
  for each row execute function private.set_updated_at();

create table public.purchase_order_lines (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.purchase_orders(id) on delete cascade,
  sku integer not null references public.catalog_variants(sku),
  ordered_qty integer not null check (ordered_qty > 0),
  unit_rate_paise integer not null check (unit_rate_paise >= 0),
  source_label text not null default '' check (char_length(source_label) <= 120),
  unique (po_id, sku)
);

-- Untrusted extracted drafts / uploaded document metadata. NEVER creates stock on insert!
create table public.supplier_documents (
  id uuid primary key default gen_random_uuid(),
  shop_org_id uuid not null references public.shops(organization_id),
  po_id uuid references public.purchase_orders(id) on delete set null,
  doc_kind text not null check (doc_kind in ('purchase_order', 'invoice')),
  language text not null default 'indic' check (language in ('mr-IN', 'hi-IN', 'en-IN', 'indic')),
  source_origin text not null check (source_origin in ('sample_fixture', 'manual', 'sarvam_extract')),
  storage_path text check (storage_path is null or char_length(storage_path) <= 240),
  extracted_draft jsonb not null,
  review_status text not null default 'pending_review' check (review_status in ('pending_review', 'approved', 'rejected')),
  uploaded_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  shop_org_id uuid not null references public.shops(organization_id),
  supplier_org_id uuid references public.suppliers(organization_id),
  supplier_name text not null check (char_length(trim(supplier_name)) between 1 and 120),
  supplier_key text not null,
  po_id uuid not null references public.purchase_orders(id),
  invoice_number text not null check (char_length(trim(invoice_number)) between 1 and 96),
  invoice_key text not null,
  total_paise integer not null check (total_paise >= 0),
  newly_billed_paise integer not null check (newly_billed_paise >= 0),
  shared_with_supplier boolean not null default false,
  changes_approved boolean not null default false,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  status text not null check (status in ('open', 'short', 'reconciled')),
  version bigint not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Hard duplicate invoice prevention scoped to shop + normalized supplier + normalized invoice number
  unique (shop_org_id, supplier_key, invoice_key)
);

create trigger supplier_invoices_set_updated_at
  before update on public.supplier_invoices
  for each row execute function private.set_updated_at();

create table public.supplier_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.supplier_invoices(id) on delete cascade,
  sku integer not null references public.catalog_variants(sku),
  billed_qty integer not null check (billed_qty > 0),
  unit_rate_paise integer not null check (unit_rate_paise >= 0),
  ordered_qty_snapshot integer not null default 0 check (ordered_qty_snapshot >= 0),
  ordered_rate_paise_snapshot integer check (ordered_rate_paise_snapshot is null or ordered_rate_paise_snapshot >= 0),
  flags text[] not null default '{}',
  substitution_approved boolean not null default false,
  unique (invoice_id, sku)
);

-- Confirmed physical receipt events (ONLY this table posts stock additions)
create table public.receipt_events (
  id uuid primary key default gen_random_uuid(),
  shop_org_id uuid not null references public.shops(organization_id),
  invoice_id uuid references public.supplier_invoices(id),
  receipt_kind text not null check (receipt_kind in ('initial_delivery', 'replacement_arrival', 'mixed_restock')),
  count_complete boolean not null,
  confirmed_by uuid not null references auth.users(id),
  confirmed_at timestamptz not null default now(),
  idempotency_key text not null,
  note text not null default '' check (char_length(note) <= 240),
  unique (shop_org_id, idempotency_key)
);

create table public.receipt_lines (
  id uuid primary key default gen_random_uuid(),
  receipt_event_id uuid not null references public.receipt_events(id) on delete cascade,
  sku integer not null references public.catalog_variants(sku),
  -- NULL explicitly represents an unknown physical count; 0 represents a verified zero!
  physical_qty integer check (physical_qty is null or physical_qty >= 0),
  posted_to_stock_qty integer not null check (posted_to_stock_qty >= 0),
  held_qty integer not null default 0 check (held_qty >= 0),
  unique (receipt_event_id, sku)
);

create table public.supplier_claims (
  id uuid primary key default gen_random_uuid(),
  shop_org_id uuid not null references public.shops(organization_id),
  supplier_org_id uuid references public.suppliers(organization_id),
  invoice_id uuid not null references public.supplier_invoices(id),
  po_id uuid not null references public.purchase_orders(id),
  sku integer not null references public.catalog_variants(sku),
  claim_type text not null check (claim_type in ('shortage', 'substitution', 'rate_change', 'unmatched')),
  ordered_qty integer not null check (ordered_qty >= 0),
  billed_qty integer not null check (billed_qty >= 0),
  received_qty integer check (received_qty is null or received_qty >= 0),
  outstanding_qty integer not null check (outstanding_qty >= 0),
  unit_rate_paise integer not null check (unit_rate_paise >= 0),
  value_due_paise integer generated always as (outstanding_qty * unit_rate_paise) stored,
  status text not null check (status in ('draft', 'shared', 'acknowledged', 'correction_proposed', 'partially_resolved', 'closed')),
  shared_with_supplier boolean not null default false,
  shared_at timestamptz,
  supplier_promised_qty integer check (supplier_promised_qty is null or supplier_promised_qty >= 0),
  supplier_promised_date date,
  supplier_note text not null default '' check (char_length(supplier_note) <= 400),
  proposed_correction_qty integer check (proposed_correction_qty is null or proposed_correction_qty >= 0),
  proposed_correction_note text not null default '' check (char_length(proposed_correction_note) <= 400),
  version bigint not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (invoice_id, sku, claim_type)
);

create index supplier_claims_shop_idx on public.supplier_claims (shop_org_id, created_at desc);
create index supplier_claims_supplier_shared_idx
  on public.supplier_claims (supplier_org_id, created_at desc)
  where shared_with_supplier = true;

create trigger supplier_claims_set_updated_at
  before update on public.supplier_claims
  for each row execute function private.set_updated_at();

create table public.claim_allocations (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.supplier_claims(id),
  receipt_event_id uuid not null references public.receipt_events(id),
  new_invoice_id uuid references public.supplier_invoices(id),
  sku integer not null references public.catalog_variants(sku),
  allocated_qty integer not null check (allocated_qty > 0),
  allocation_type text not null check (allocation_type in ('replacement', 'mixed_replacement')),
  actor_user_id uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.claim_audit_events (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.supplier_claims(id),
  shop_org_id uuid not null references public.shops(organization_id),
  supplier_org_id uuid references public.suppliers(organization_id),
  event_type text not null,
  actor_user_id uuid references auth.users(id),
  actor_role text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create trigger claim_audit_events_immutable
  before update or delete on public.claim_audit_events
  for each row execute function private.forbid_ledger_mutation();

-- RLS & Grants
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_lines enable row level security;
alter table public.supplier_documents enable row level security;
alter table public.supplier_invoices enable row level security;
alter table public.supplier_invoice_lines enable row level security;
alter table public.receipt_events enable row level security;
alter table public.receipt_lines enable row level security;
alter table public.supplier_claims enable row level security;
alter table public.claim_allocations enable row level security;
alter table public.claim_audit_events enable row level security;

revoke all on public.purchase_orders, public.purchase_order_lines, public.supplier_documents,
  public.supplier_invoices, public.supplier_invoice_lines, public.receipt_events,
  public.receipt_lines, public.supplier_claims, public.claim_allocations, public.claim_audit_events
  from public, anon, authenticated;

grant select on public.purchase_orders, public.purchase_order_lines, public.supplier_documents,
  public.supplier_invoices, public.supplier_invoice_lines, public.receipt_events,
  public.receipt_lines, public.supplier_claims, public.claim_allocations, public.claim_audit_events
  to authenticated;

-- Shop members see all their procurement records; suppliers see ONLY explicitly shared rows for active links.
create policy po_select_scoped on public.purchase_orders
  for select to authenticated
  using (
    private.is_shop_member(shop_org_id)
    or (
      shared_with_supplier = true
      and supplier_org_id is not null
      and private.is_supplier_member(supplier_org_id)
      and exists (
        select 1 from public.shop_supplier_links l
        where l.shop_org_id = purchase_orders.shop_org_id
          and l.supplier_org_id = purchase_orders.supplier_org_id
          and l.status = 'active'
      )
    )
  );

create policy po_lines_select_scoped on public.purchase_order_lines
  for select to authenticated
  using (
    exists (
      select 1 from public.purchase_orders po
      where po.id = purchase_order_lines.po_id
        and (
          private.is_shop_member(po.shop_org_id)
          or (
            po.shared_with_supplier = true
            and po.supplier_org_id is not null
            and private.is_supplier_member(po.supplier_org_id)
            and exists (
              select 1 from public.shop_supplier_links l
              where l.shop_org_id = po.shop_org_id
                and l.supplier_org_id = po.supplier_org_id
                and l.status = 'active'
            )
          )
        )
    )
  );

-- Uploaded documents are private to the shop that uploaded them
create policy supplier_documents_select_shop on public.supplier_documents
  for select to authenticated
  using (private.is_shop_member(shop_org_id));

create policy invoices_select_scoped on public.supplier_invoices
  for select to authenticated
  using (
    private.is_shop_member(shop_org_id)
    or (
      shared_with_supplier = true
      and supplier_org_id is not null
      and private.is_supplier_member(supplier_org_id)
      and exists (
        select 1 from public.shop_supplier_links l
        where l.shop_org_id = supplier_invoices.shop_org_id
          and l.supplier_org_id = supplier_invoices.supplier_org_id
          and l.status = 'active'
      )
    )
  );

create policy invoice_lines_select_scoped on public.supplier_invoice_lines
  for select to authenticated
  using (
    exists (
      select 1 from public.supplier_invoices inv
      where inv.id = supplier_invoice_lines.invoice_id
        and (
          private.is_shop_member(inv.shop_org_id)
          or (
            inv.shared_with_supplier = true
            and inv.supplier_org_id is not null
            and private.is_supplier_member(inv.supplier_org_id)
            and exists (
              select 1 from public.shop_supplier_links l
              where l.shop_org_id = inv.shop_org_id
                and l.supplier_org_id = inv.supplier_org_id
                and l.status = 'active'
            )
          )
        )
    )
  );

-- Physical receipt logs stay private to shop members
create policy receipt_events_select_shop on public.receipt_events
  for select to authenticated
  using (private.is_shop_member(shop_org_id));

create policy receipt_lines_select_shop on public.receipt_lines
  for select to authenticated
  using (
    exists (
      select 1 from public.receipt_events re
      where re.id = receipt_lines.receipt_event_id
        and private.is_shop_member(re.shop_org_id)
    )
  );

-- Claims: shop sees all; supplier sees ONLY shared claims for active links
create policy claims_select_scoped on public.supplier_claims
  for select to authenticated
  using (
    private.is_shop_member(shop_org_id)
    or (
      shared_with_supplier = true
      and supplier_org_id is not null
      and private.is_supplier_member(supplier_org_id)
      and exists (
        select 1 from public.shop_supplier_links l
        where l.shop_org_id = supplier_claims.shop_org_id
          and l.supplier_org_id = supplier_claims.supplier_org_id
          and l.status = 'active'
      )
    )
  );

create policy claim_allocations_select_scoped on public.claim_allocations
  for select to authenticated
  using (
    exists (
      select 1 from public.supplier_claims c
      where c.id = claim_allocations.claim_id
        and (
          private.is_shop_member(c.shop_org_id)
          or (
            c.shared_with_supplier = true
            and c.supplier_org_id is not null
            and private.is_supplier_member(c.supplier_org_id)
          )
        )
    )
  );

create policy claim_audit_events_select_scoped on public.claim_audit_events
  for select to authenticated
  using (
    private.is_shop_member(shop_org_id)
    or (
      supplier_org_id is not null
      and private.is_supplier_member(supplier_org_id)
      and exists (
        select 1 from public.supplier_claims c
        where c.id = claim_audit_events.claim_id
          and c.shared_with_supplier = true
          and c.supplier_org_id = claim_audit_events.supplier_org_id
      )
    )
  );

-- Normalize keys consistently with lib/delivery.ts
create or replace function private.norm_key(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(regexp_replace(trim(coalesce(p_text, '')), '\s+', '', 'g'));
$$;

-- Save untrusted document extraction draft (never touches stock!)
create or replace function public.save_supplier_document_draft(
  p_shop_org_id uuid,
  p_doc_kind text,
  p_language text,
  p_source_origin text,
  p_extracted_draft jsonb,
  p_storage_path text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc_id uuid;
begin
  if not private.is_shop_member(p_shop_org_id) then
    raise exception 'FORBIDDEN: Only shop members can save document drafts.';
  end if;
  if p_doc_kind not in ('purchase_order', 'invoice') then
    raise exception 'INVALID_INPUT: Invalid document kind.';
  end if;
  if p_source_origin not in ('sample_fixture', 'manual', 'sarvam_extract') then
    raise exception 'INVALID_INPUT: Invalid source origin.';
  end if;
  insert into public.supplier_documents (
    shop_org_id, doc_kind, language, source_origin, storage_path, extracted_draft, uploaded_by
  )
  values (
    p_shop_org_id, p_doc_kind, p_language, p_source_origin, p_storage_path, p_extracted_draft, auth.uid()
  )
  returning id into v_doc_id;
  return jsonb_build_object('document_id', v_doc_id, 'review_status', 'pending_review');
end;
$$;

-- Confirm reviewed delivery receipt atomically.
-- Reconciles PO vs Invoice vs Physical Count (NULL = unknown count, 0 = verified zero).
-- Unapproved substitutions/unordered variants go to HELD (not available!).
-- Duplicate (shop, supplier, invoice) blocked atomically.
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
  v_stock record;
  v_claim_id uuid;
  v_claim_ids uuid[] := '{}';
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
      raise exception 'FORBIDDEN: Supplier is not actively linked to this shop.';
    end if;
    select o.name into v_supplier_name from public.organizations o where o.id = p_supplier_org_id;
  end if;

  v_supplier_key := private.norm_key(coalesce(v_supplier_name, ''));
  v_po_key := private.norm_key(v_po_number);
  v_inv_key := private.norm_key(v_inv_number);

  v_hash := private.canonical_sha256(jsonb_build_object(
    'shop_org_id', p_shop_org_id,
    'supplier_org_id', p_supplier_org_id,
    'supplier_key', v_supplier_key,
    'po_key', v_po_key,
    'inv_key', v_inv_key,
    'order_total_paise', p_order_total_paise,
    'invoice_total_paise', p_invoice_total_paise,
    'order_lines', p_order_lines,
    'invoice_lines', p_invoice_lines,
    'counts', p_counts,
    'count_complete', p_count_complete,
    'approve_changes', p_approve_changes
  ));
  v_cached := private.check_idempotency(v_uid, p_shop_org_id, 'confirm_delivery', p_idempotency_key, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  -- Validate order lines and build lookup map
  if jsonb_typeof(p_order_lines) <> 'array' or jsonb_array_length(p_order_lines) = 0 then
    raise exception 'INVALID_INPUT: Enter purchase order lines.';
  end if;
  for v_line in select * from jsonb_array_elements(p_order_lines)
  loop
    v_sku := (v_line->>'sku')::integer;
    v_qty := (v_line->>'qty')::integer;
    v_rate := (v_line->>'ratePaise')::integer;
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

  -- Detect ordered SKUs completely missing from invoice
  for v_sku in select k::integer from jsonb_object_keys(v_order_map) k
  loop
    if not (v_inv_map ? v_sku::text) then
      v_changes_exist := true;
    end if;
  end loop;

  if v_changes_exist and not p_approve_changes then
    raise exception 'APPROVAL_REQUIRED: Order and invoice differ. Review and approve changes first.';
  end if;

  -- Parse physical counts (null preserved as unknown!)
  for v_line in select * from jsonb_array_elements(coalesce(p_counts, '[]'::jsonb))
  loop
    v_sku := (v_line->>'sku')::integer;
    v_count_map := jsonb_set(
      v_count_map,
      array[v_sku::text],
      jsonb_build_object(
        'qty', v_line->'physicalQty',
        'sub_approved', coalesce((v_line->>'substitutionApproved')::boolean, false)
      )
    );
  end loop;

  -- Block duplicates atomically
  if exists (
    select 1 from public.supplier_invoices
    where shop_org_id = p_shop_org_id
      and supplier_key = v_supplier_key
      and invoice_key = v_inv_key
  ) then
    raise exception 'DUPLICATE_INVOICE: Invoice % from % is already recorded.', v_inv_number, v_supplier_name;
  end if;

  -- Create or fail PO duplicate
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
    p_order_total_paise, (p_share_with_supplier and p_supplier_org_id is not null),
    case when p_count_complete then 'received' else 'partially_received' end, v_uid
  )
  returning id into v_po_id;

  for v_sku in select k::integer from jsonb_object_keys(v_order_map) k order by k::integer asc
  loop
    insert into public.purchase_order_lines (po_id, sku, ordered_qty, unit_rate_paise, source_label)
    values (
      v_po_id,
      v_sku,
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
    (p_share_with_supplier and p_supplier_org_id is not null),
    p_approve_changes, v_uid, now(), 'open'
  )
  returning id into v_inv_id;

  insert into public.receipt_events (
    shop_org_id, invoice_id, receipt_kind, count_complete, confirmed_by, idempotency_key, note
  )
  values (
    p_shop_org_id, v_inv_id, 'initial_delivery', p_count_complete, v_uid, trim(p_idempotency_key),
    'Confirmed delivery for ' || v_inv_number
  )
  returning id into v_receipt_id;

  -- Process invoice lines in deterministic SKU ASC order
  for v_sku in select k::integer from jsonb_object_keys(v_inv_map) k order by k::integer asc
  loop
    v_qty := (v_inv_map->(v_sku::text)->>'qty')::integer;
    v_rate := (v_inv_map->(v_sku::text)->>'rate')::integer;
    v_ord_qty := coalesce((v_order_map->(v_sku::text)->>'qty')::integer, 0);
    v_ord_rate := case when v_order_map ? v_sku::text then (v_order_map->(v_sku::text)->>'rate')::integer else null end;
    v_flags := '{}';

    if v_ord_qty = 0 then
      v_flags := array_append(v_flags, 'UNORDERED_VARIANT');
    end if;
    if v_ord_qty <> v_qty then
      v_flags := array_append(v_flags, 'ORDER_BILL_QUANTITY');
    end if;
    if v_ord_rate is not null and v_ord_rate <> v_rate then
      v_flags := array_append(v_flags, 'RATE_CHANGED');
    end if;

    v_phys := case
      when (v_count_map->(v_sku::text)->'qty') is null or jsonb_typeof(v_count_map->(v_sku::text)->'qty') = 'null' then null
      else (v_count_map->(v_sku::text)->>'qty')::integer
    end;
    v_sub_approved := coalesce((v_count_map->(v_sku::text)->>'sub_approved')::boolean, false);

    if v_phys is not null and v_phys > v_qty then
      raise exception 'INVALID_QUANTITY: Physical count (%) cannot exceed billed quantity (%).', v_phys, v_qty;
    end if;

    if not p_count_complete or v_phys is null then
      v_post_stock := 0;
      v_hold_qty := 0;
    elsif v_ord_qty = 0 and not (p_approve_changes and v_sub_approved) then
      -- Unapproved substitution stays on HOLD rather than becoming available to buyers
      v_post_stock := v_phys;
      v_hold_qty := v_phys;
      v_flags := array_append(v_flags, 'SUBSTITUTION_HOLD');
    else
      v_post_stock := v_phys;
      v_hold_qty := 0;
    end if;

    if p_count_complete and v_phys is not null and v_phys < v_qty then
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
      -- Ensure offer & balance exist (never silently lower existing retail price)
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
        'Invoice ' || v_inv_number || case when v_hold_qty > 0 then ' (on hold awaiting substitution approval)' else '' end
      );
    end if;

    -- Create shortage claim when verified physical count is below billed qty
    if p_count_complete and v_phys is not null and v_phys < v_qty then
      v_short := v_qty - v_phys;
      insert into public.supplier_claims (
        shop_org_id, supplier_org_id, invoice_id, po_id, sku, claim_type,
        ordered_qty, billed_qty, received_qty, outstanding_qty, unit_rate_paise,
        status, shared_with_supplier, shared_at
      )
      values (
        p_shop_org_id, p_supplier_org_id, v_inv_id, v_po_id, v_sku, 'shortage',
        v_ord_qty, v_qty, v_phys, v_short, v_rate,
        case when p_share_with_supplier and p_supplier_org_id is not null then 'shared' else 'draft' end,
        (p_share_with_supplier and p_supplier_org_id is not null),
        case when p_share_with_supplier and p_supplier_org_id is not null then now() else null end
      )
      returning id into v_claim_id;

      v_claim_ids := array_append(v_claim_ids, v_claim_id);

      insert into public.claim_audit_events (claim_id, shop_org_id, supplier_org_id, event_type, actor_user_id, actor_role, payload)
      values (
        v_claim_id, p_shop_org_id,
        case when p_share_with_supplier and p_supplier_org_id is not null then p_supplier_org_id else null end,
        case when p_share_with_supplier and p_supplier_org_id is not null then 'claim_created_and_shared' else 'claim_created_draft' end,
        v_uid, 'shop',
        jsonb_build_object('sku', v_sku, 'short_qty', v_short, 'value_due_paise', v_short * v_rate, 'invoice_number', v_inv_number)
      );
    end if;
  end loop;

  update public.supplier_invoices
  set status = case when v_any_short then 'short' else 'reconciled' end
  where id = v_inv_id;

  update public.purchase_orders
  set status = case when v_any_short then 'partially_received' else 'closed' end
  where id = v_po_id;

  if p_document_ids is not null and cardinality(p_document_ids) > 0 then
    update public.supplier_documents
    set review_status = 'approved', po_id = v_po_id
    where id = any(p_document_ids) and shop_org_id = p_shop_org_id;
  end if;

  v_result := jsonb_build_object(
    'po_id', v_po_id,
    'invoice_id', v_inv_id,
    'receipt_event_id', v_receipt_id,
    'claim_ids', to_jsonb(v_claim_ids),
    'status', case when v_any_short then 'short' else 'reconciled' end
  );
  perform private.store_idempotency(v_uid, p_shop_org_id, 'confirm_delivery', p_idempotency_key, v_hash, v_result);
  return v_result;
end;
$$;

-- Shopkeeper explicitly shares a discrepancy claim with a linked supplier
create or replace function public.share_supplier_claim(
  p_claim_id uuid,
  p_supplier_org_id uuid,
  p_expected_version bigint,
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
  v_claim record;
  v_hash text;
  v_cached jsonb;
  v_next_version bigint;
  v_result jsonb;
begin
  select * into v_claim from public.supplier_claims where id = p_claim_id for update;
  if not found then raise exception 'NOT_FOUND: Claim not found.'; end if;
  if not private.is_shop_member(v_claim.shop_org_id) then
    raise exception 'FORBIDDEN: Only shop members can share claims.';
  end if;
  if not exists (
    select 1 from public.shop_supplier_links l
    where l.shop_org_id = v_claim.shop_org_id
      and l.supplier_org_id = p_supplier_org_id
      and l.status = 'active'
  ) then
    raise exception 'FORBIDDEN: Supplier is not actively linked to this shop.';
  end if;

  v_hash := private.canonical_sha256(jsonb_build_object(
    'claim_id', p_claim_id,
    'supplier_org_id', p_supplier_org_id,
    'expected_version', p_expected_version,
    'note', trim(coalesce(p_note, ''))
  ));
  v_cached := private.check_idempotency(v_uid, v_claim.shop_org_id, 'share_claim', p_idempotency_key, v_hash);
  if v_cached is not null then return v_cached; end if;

  if v_claim.version <> p_expected_version then
    raise exception 'STALE_VERSION: Claim changed. Refresh first.';
  end if;

  update public.purchase_orders
  set supplier_org_id = p_supplier_org_id, shared_with_supplier = true, version = version + 1
  where id = v_claim.po_id;

  update public.supplier_invoices
  set supplier_org_id = p_supplier_org_id, shared_with_supplier = true, version = version + 1
  where id = v_claim.invoice_id;

  update public.supplier_claims
  set supplier_org_id = p_supplier_org_id,
      shared_with_supplier = true,
      shared_at = coalesce(shared_at, now()),
      status = case when status = 'draft' then 'shared' else status end,
      version = version + 1
  where id = p_claim_id
  returning version into v_next_version;

  insert into public.claim_audit_events (claim_id, shop_org_id, supplier_org_id, event_type, actor_user_id, actor_role, payload)
  values (
    p_claim_id, v_claim.shop_org_id, p_supplier_org_id, 'claim_shared', v_uid, 'shop',
    jsonb_build_object('note', left(trim(coalesce(p_note, '')), 400), 'outstanding_qty', v_claim.outstanding_qty)
  );

  v_result := jsonb_build_object('claim_id', p_claim_id, 'status', case when v_claim.status = 'draft' then 'shared' else v_claim.status end, 'version', v_next_version);
  perform private.store_idempotency(v_uid, v_claim.shop_org_id, 'share_claim', p_idempotency_key, v_hash, v_result);
  return v_result;
end;
$$;

-- Authorized supplier acknowledges shortage or proposes correction (NEVER adds stock!)
create or replace function public.supplier_reply_to_claim(
  p_claim_id uuid,
  p_expected_version bigint,
  p_action text,
  p_promised_qty integer,
  p_promised_date date,
  p_correction_qty integer,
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
  v_claim record;
  v_hash text;
  v_cached jsonb;
  v_next_status text;
  v_next_version bigint;
  v_result jsonb;
begin
  select * into v_claim from public.supplier_claims where id = p_claim_id for update;
  if not found then raise exception 'NOT_FOUND: Claim not found.'; end if;
  if not v_claim.shared_with_supplier or v_claim.supplier_org_id is null then
    raise exception 'FORBIDDEN: Claim has not been shared with a supplier.';
  end if;
  if not private.is_supplier_member(v_claim.supplier_org_id) then
    raise exception 'FORBIDDEN: You do not belong to this claim''s supplier.';
  end if;
  if not exists (
    select 1 from public.shop_supplier_links l
    where l.shop_org_id = v_claim.shop_org_id
      and l.supplier_org_id = v_claim.supplier_org_id
      and l.status = 'active'
  ) then
    raise exception 'FORBIDDEN: Shop-supplier relationship is not active.';
  end if;
  if p_action not in ('acknowledge', 'propose_correction') then
    raise exception 'INVALID_INPUT: Unknown supplier reply action.';
  end if;

  v_hash := private.canonical_sha256(jsonb_build_object(
    'claim_id', p_claim_id,
    'expected_version', p_expected_version,
    'action', p_action,
    'promised_qty', p_promised_qty,
    'promised_date', p_promised_date,
    'correction_qty', p_correction_qty,
    'note', trim(coalesce(p_note, ''))
  ));
  v_cached := private.check_idempotency(v_uid, v_claim.supplier_org_id, 'supplier_reply', p_idempotency_key, v_hash);
  if v_cached is not null then return v_cached; end if;

  if v_claim.version <> p_expected_version then
    raise exception 'STALE_VERSION: Claim changed. Refresh first.';
  end if;
  if v_claim.status = 'closed' or v_claim.outstanding_qty = 0 then
    raise exception 'INVALID_TRANSITION: Claim is already closed.';
  end if;

  if p_action = 'acknowledge' then
    if coalesce(p_promised_qty, v_claim.outstanding_qty) > v_claim.outstanding_qty then
      raise exception 'INVALID_QUANTITY: Promised quantity cannot exceed outstanding claim.';
    end if;
    v_next_status := 'acknowledged';
    update public.supplier_claims
    set status = v_next_status,
        supplier_promised_qty = coalesce(p_promised_qty, v_claim.outstanding_qty),
        supplier_promised_date = p_promised_date,
        supplier_note = left(trim(coalesce(p_note, '')), 400),
        version = version + 1
    where id = p_claim_id
    returning version into v_next_version;
  else
    if p_correction_qty is null or p_correction_qty < 0 or p_correction_qty > v_claim.billed_qty then
      raise exception 'INVALID_QUANTITY: Correction quantity must be within billed packs.';
    end if;
    v_next_status := 'correction_proposed';
    update public.supplier_claims
    set status = v_next_status,
        proposed_correction_qty = p_correction_qty,
        proposed_correction_note = left(trim(coalesce(p_note, '')), 400),
        supplier_note = left(trim(coalesce(p_note, '')), 400),
        version = version + 1
    where id = p_claim_id
    returning version into v_next_version;
  end if;

  insert into public.claim_audit_events (claim_id, shop_org_id, supplier_org_id, event_type, actor_user_id, actor_role, payload)
  values (
    p_claim_id, v_claim.shop_org_id, v_claim.supplier_org_id,
    case when p_action = 'acknowledge' then 'supplier_acknowledged' else 'supplier_correction_proposed' end,
    v_uid, 'supplier',
    jsonb_build_object(
      'promised_qty', case when p_action = 'acknowledge' then coalesce(p_promised_qty, v_claim.outstanding_qty) else null end,
      'promised_date', p_promised_date,
      'correction_qty', p_correction_qty,
      'note', left(trim(coalesce(p_note, '')), 400)
    )
  );

  v_result := jsonb_build_object('claim_id', p_claim_id, 'status', v_next_status, 'version', v_next_version);
  perform private.store_idempotency(v_uid, v_claim.supplier_org_id, 'supplier_reply', p_idempotency_key, v_hash, v_result);
  return v_result;
end;
$$;

-- Merchant confirms physical arrival of replacement packs (partial or full)
create or replace function public.confirm_replacement_arrival(
  p_claim_id uuid,
  p_expected_version bigint,
  p_arrived_qty integer,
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
  v_claim record;
  v_hash text;
  v_cached jsonb;
  v_receipt_id uuid;
  v_stock record;
  v_remaining integer;
  v_next_status text;
  v_next_version bigint;
  v_open_other integer;
  v_result jsonb;
begin
  select * into v_claim from public.supplier_claims where id = p_claim_id for update;
  if not found then raise exception 'NOT_FOUND: Claim not found.'; end if;
  if not private.is_shop_member(v_claim.shop_org_id) then
    raise exception 'FORBIDDEN: Only shop members can confirm physical arrival.';
  end if;

  v_hash := private.canonical_sha256(jsonb_build_object(
    'claim_id', p_claim_id,
    'expected_version', p_expected_version,
    'arrived_qty', p_arrived_qty,
    'note', trim(coalesce(p_note, ''))
  ));
  v_cached := private.check_idempotency(v_uid, v_claim.shop_org_id, 'replacement_arrival', p_idempotency_key, v_hash);
  if v_cached is not null then return v_cached; end if;

  if v_claim.version <> p_expected_version then
    raise exception 'STALE_VERSION: Claim changed. Refresh first.';
  end if;
  if v_claim.outstanding_qty <= 0 or v_claim.status = 'closed' then
    raise exception 'INVALID_TRANSITION: Claim is already closed.';
  end if;
  if p_arrived_qty <= 0 or p_arrived_qty > v_claim.outstanding_qty then
    raise exception 'INVALID_QUANTITY: Arrived quantity must be between 1 and %.', v_claim.outstanding_qty;
  end if;

  select * into v_stock
  from public.stock_balances
  where shop_org_id = v_claim.shop_org_id and sku = v_claim.sku
  for update;

  insert into public.receipt_events (shop_org_id, invoice_id, receipt_kind, count_complete, confirmed_by, idempotency_key, note)
  values (v_claim.shop_org_id, v_claim.invoice_id, 'replacement_arrival', true, v_uid, trim(p_idempotency_key), left(coalesce(nullif(trim(p_note), ''), 'Replacement arrival'), 240))
  returning id into v_receipt_id;

  insert into public.receipt_lines (receipt_event_id, sku, physical_qty, posted_to_stock_qty, held_qty)
  values (v_receipt_id, v_claim.sku, p_arrived_qty, p_arrived_qty, 0);

  update public.stock_balances
  set on_hand = on_hand + p_arrived_qty,
      last_confirmed_at = now(),
      version = version + 1
  where shop_org_id = v_claim.shop_org_id and sku = v_claim.sku
  returning * into v_stock;

  insert into public.inventory_movements (
    shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta,
    on_hand_after, reserved_after, held_after, reference_type, reference_id,
    actor_user_id, idempotency_key, note
  )
  values (
    v_claim.shop_org_id, v_claim.sku, 'replacement_received', p_arrived_qty, 0, 0,
    v_stock.on_hand, v_stock.reserved, v_stock.held, 'receipt_event', v_receipt_id,
    v_uid, trim(p_idempotency_key), 'Replacement against claim'
  );

  insert into public.claim_allocations (claim_id, receipt_event_id, sku, allocated_qty, allocation_type, actor_user_id)
  values (p_claim_id, v_receipt_id, v_claim.sku, p_arrived_qty, 'replacement', v_uid);

  v_remaining := v_claim.outstanding_qty - p_arrived_qty;
  v_next_status := case when v_remaining = 0 then 'closed' else 'partially_resolved' end;

  update public.supplier_claims
  set outstanding_qty = v_remaining,
      received_qty = coalesce(received_qty, 0) + p_arrived_qty,
      status = v_next_status,
      version = version + 1
  where id = p_claim_id
  returning version into v_next_version;

  select count(*) into v_open_other
  from public.supplier_claims
  where invoice_id = v_claim.invoice_id and outstanding_qty > 0;

  if v_open_other = 0 then
    update public.supplier_invoices set status = 'reconciled', version = version + 1 where id = v_claim.invoice_id;
    update public.purchase_orders set status = 'closed', version = version + 1 where id = v_claim.po_id;
  end if;

  insert into public.claim_audit_events (claim_id, shop_org_id, supplier_org_id, event_type, actor_user_id, actor_role, payload)
  values (
    p_claim_id, v_claim.shop_org_id,
    case when v_claim.shared_with_supplier then v_claim.supplier_org_id else null end,
    case when v_remaining = 0 then 'replacement_closed' else 'replacement_partial' end,
    v_uid, 'shop',
    jsonb_build_object('arrived_qty', p_arrived_qty, 'remaining_qty', v_remaining)
  );

  v_result := jsonb_build_object(
    'claim_id', p_claim_id,
    'receipt_event_id', v_receipt_id,
    'allocated_qty', p_arrived_qty,
    'outstanding_qty', v_remaining,
    'status', v_next_status,
    'on_hand_after', v_stock.on_hand,
    'available_after', v_stock.on_hand - v_stock.reserved - v_stock.held,
    'version', v_next_version
  );
  perform private.store_idempotency(v_uid, v_claim.shop_org_id, 'replacement_arrival', p_idempotency_key, v_hash, v_result);
  return v_result;
end;
$$;

-- Atomic mixed load: full old replacement + new purchase order/invoice in ONE vehicle & ONE transaction!
-- Example Scenario 3: 2 old oil bottles owed + 12 new ordered at ₹150 = 14 unloaded.
-- Old claim closes exactly once (+2 replacement_received), new invoice bills ONLY 12 new (₹1,800),
-- +12 receipt_confirmed -> net +14 stock.
create or replace function public.confirm_mixed_restock(
  p_claim_id uuid,
  p_expected_version bigint,
  p_new_po_number text,
  p_new_invoice_number text,
  p_new_ordered_qty integer,
  p_new_rate_paise integer,
  p_total_unloaded_qty integer,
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
  v_claim record;
  v_old_inv record;
  v_old_po record;
  v_hash text;
  v_cached jsonb;
  v_new_po_key text := private.norm_key(p_new_po_number);
  v_new_inv_key text := private.norm_key(p_new_invoice_number);
  v_old_alloc integer;
  v_new_received integer;
  v_new_short integer;
  v_new_charge integer;
  v_new_po_id uuid;
  v_new_inv_id uuid;
  v_receipt_id uuid;
  v_stock record;
  v_new_claim_id uuid;
  v_open_other integer;
  v_result jsonb;
begin
  select * into v_claim from public.supplier_claims where id = p_claim_id for update;
  if not found then raise exception 'NOT_FOUND: Claim not found.'; end if;
  if not private.is_shop_member(v_claim.shop_org_id) then
    raise exception 'FORBIDDEN: Only shop members can confirm restock allocations.';
  end if;

  v_hash := private.canonical_sha256(jsonb_build_object(
    'claim_id', p_claim_id,
    'expected_version', p_expected_version,
    'new_po_key', v_new_po_key,
    'new_inv_key', v_new_inv_key,
    'new_ordered_qty', p_new_ordered_qty,
    'new_rate_paise', p_new_rate_paise,
    'total_unloaded_qty', p_total_unloaded_qty,
    'note', trim(coalesce(p_note, ''))
  ));
  v_cached := private.check_idempotency(v_uid, v_claim.shop_org_id, 'mixed_restock', p_idempotency_key, v_hash);
  if v_cached is not null then return v_cached; end if;

  select * into v_old_inv from public.supplier_invoices where id = v_claim.invoice_id for update;
  select * into v_old_po from public.purchase_orders where id = v_claim.po_id for update;

  if v_claim.version <> p_expected_version then
    raise exception 'STALE_VERSION: Claim changed. Refresh first.';
  end if;
  if v_claim.outstanding_qty <= 0 or v_claim.status = 'closed' then
    raise exception 'INVALID_TRANSITION: Original shortage is already closed.';
  end if;
  if trim(coalesce(p_new_po_number, '')) = '' or trim(coalesce(p_new_invoice_number, '')) = '' then
    raise exception 'INVALID_INPUT: Enter new order and invoice numbers.';
  end if;
  if v_new_po_key = v_old_po.po_key then
    raise exception 'DUPLICATE_PO: Enter a new purchase order number.';
  end if;
  if v_new_inv_key = v_old_inv.invoice_key then
    raise exception 'DUPLICATE_INVOICE: Enter a new invoice number.';
  end if;
  if p_new_ordered_qty <= 0 or p_new_rate_paise < 0 then
    raise exception 'INVALID_QUANTITY: New ordered quantity must be positive and rate nonnegative.';
  end if;

  v_old_alloc := v_claim.outstanding_qty;
  if p_total_unloaded_qty < v_old_alloc or p_total_unloaded_qty > v_old_alloc + p_new_ordered_qty then
    raise exception 'INVALID_QUANTITY: Unloaded total must include the full % replacement and not exceed %.',
      v_old_alloc, v_old_alloc + p_new_ordered_qty;
  end if;

  if exists (
    select 1 from public.supplier_invoices
    where shop_org_id = v_claim.shop_org_id
      and supplier_key = v_old_inv.supplier_key
      and invoice_key = v_new_inv_key
  ) then
    raise exception 'DUPLICATE_INVOICE: Invoice % already exists.', p_new_invoice_number;
  end if;

  if exists (
    select 1 from public.purchase_orders
    where shop_org_id = v_claim.shop_org_id
      and supplier_key = v_old_po.supplier_key
      and po_key = v_new_po_key
  ) then
    raise exception 'DUPLICATE_PO: Purchase order % already exists.', p_new_po_number;
  end if;

  v_new_received := p_total_unloaded_qty - v_old_alloc;
  v_new_short := p_new_ordered_qty - v_new_received;
  v_new_charge := p_new_ordered_qty * p_new_rate_paise;

  select * into v_stock
  from public.stock_balances
  where shop_org_id = v_claim.shop_org_id and sku = v_claim.sku
  for update;

  insert into public.purchase_orders (
    shop_org_id, supplier_org_id, supplier_name, supplier_key, po_number, po_key,
    total_paise, shared_with_supplier, status, created_by
  )
  values (
    v_claim.shop_org_id, v_old_po.supplier_org_id, v_old_po.supplier_name, v_old_po.supplier_key,
    trim(p_new_po_number), v_new_po_key, v_new_charge, v_old_po.shared_with_supplier,
    case when v_new_short > 0 then 'partially_received' else 'closed' end, v_uid
  )
  returning id into v_new_po_id;

  insert into public.purchase_order_lines (po_id, sku, ordered_qty, unit_rate_paise)
  values (v_new_po_id, v_claim.sku, p_new_ordered_qty, p_new_rate_paise);

  insert into public.supplier_invoices (
    shop_org_id, supplier_org_id, supplier_name, supplier_key, po_id,
    invoice_number, invoice_key, total_paise, newly_billed_paise,
    shared_with_supplier, changes_approved, approved_by, approved_at, status
  )
  values (
    v_claim.shop_org_id, v_old_inv.supplier_org_id, v_old_inv.supplier_name, v_old_inv.supplier_key,
    v_new_po_id, trim(p_new_invoice_number), v_new_inv_key, v_new_charge, v_new_charge,
    v_old_inv.shared_with_supplier, true, v_uid, now(),
    case when v_new_short > 0 then 'short' else 'reconciled' end
  )
  returning id into v_new_inv_id;

  insert into public.supplier_invoice_lines (
    invoice_id, sku, billed_qty, unit_rate_paise, ordered_qty_snapshot, ordered_rate_paise_snapshot, flags
  )
  values (
    v_new_inv_id, v_claim.sku, p_new_ordered_qty, p_new_rate_paise, p_new_ordered_qty, p_new_rate_paise,
    case when v_new_short > 0 then array['BILL_RECEIPT_QUANTITY']::text[] else '{}'::text[] end
  );

  insert into public.receipt_events (
    shop_org_id, invoice_id, receipt_kind, count_complete, confirmed_by, idempotency_key, note
  )
  values (
    v_claim.shop_org_id, v_new_inv_id, 'mixed_restock', true, v_uid, trim(p_idempotency_key),
    left(coalesce(nullif(trim(p_note), ''), 'Mixed delivery: ' || v_old_alloc || ' replacement + ' || v_new_received || ' new'), 240)
  )
  returning id into v_receipt_id;

  insert into public.receipt_lines (receipt_event_id, sku, physical_qty, posted_to_stock_qty, held_qty)
  values (v_receipt_id, v_claim.sku, p_total_unloaded_qty, p_total_unloaded_qty, 0);

  -- Record 1st movement: replacement closing old claim
  update public.stock_balances
  set on_hand = on_hand + v_old_alloc,
      last_confirmed_at = now(),
      version = version + 1
  where shop_org_id = v_claim.shop_org_id and sku = v_claim.sku
  returning * into v_stock;

  insert into public.inventory_movements (
    shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta,
    on_hand_after, reserved_after, held_after, reference_type, reference_id,
    actor_user_id, idempotency_key, note
  )
  values (
    v_claim.shop_org_id, v_claim.sku, 'replacement_received', v_old_alloc, 0, 0,
    v_stock.on_hand, v_stock.reserved, v_stock.held, 'receipt_event', v_receipt_id,
    v_uid, trim(p_idempotency_key), 'Replacement closing ' || v_old_inv.invoice_number
  );

  -- Record 2nd movement: newly purchased units (if any arrived)
  if v_new_received > 0 then
    update public.stock_balances
    set on_hand = on_hand + v_new_received,
        last_confirmed_at = now(),
        version = version + 1
    where shop_org_id = v_claim.shop_org_id and sku = v_claim.sku
    returning * into v_stock;

    insert into public.inventory_movements (
      shop_org_id, sku, movement_type, on_hand_delta, reserved_delta, held_delta,
      on_hand_after, reserved_after, held_after, reference_type, reference_id,
      actor_user_id, idempotency_key, note
    )
    values (
      v_claim.shop_org_id, v_claim.sku, 'receipt_confirmed', v_new_received, 0, 0,
      v_stock.on_hand, v_stock.reserved, v_stock.held, 'receipt_event', v_receipt_id,
      v_uid, trim(p_idempotency_key), 'New purchase ' || trim(p_new_invoice_number)
    );
  end if;

  insert into public.claim_allocations (claim_id, receipt_event_id, new_invoice_id, sku, allocated_qty, allocation_type, actor_user_id)
  values (p_claim_id, v_receipt_id, v_new_inv_id, v_claim.sku, v_old_alloc, 'mixed_replacement', v_uid);

  -- Close old claim exactly once
  update public.supplier_claims
  set outstanding_qty = 0,
      received_qty = coalesce(received_qty, 0) + v_old_alloc,
      status = 'closed',
      version = version + 1
  where id = p_claim_id;

  select count(*) into v_open_other
  from public.supplier_claims
  where invoice_id = v_old_inv.id and outstanding_qty > 0;

  if v_open_other = 0 then
    update public.supplier_invoices set status = 'reconciled', version = version + 1 where id = v_old_inv.id;
    update public.purchase_orders set status = 'closed', version = version + 1 where id = v_old_po.id;
  end if;

  insert into public.claim_audit_events (claim_id, shop_org_id, supplier_org_id, event_type, actor_user_id, actor_role, payload)
  values (
    p_claim_id, v_claim.shop_org_id,
    case when v_claim.shared_with_supplier then v_claim.supplier_org_id else null end,
    'mixed_restock_closed', v_uid, 'shop',
    jsonb_build_object(
      'old_replacement_qty', v_old_alloc,
      'new_received_qty', v_new_received,
      'newly_billed_paise', v_new_charge,
      'new_invoice_number', trim(p_new_invoice_number)
    )
  );

  -- If the new delivery itself was short, create a fresh claim on the NEW invoice
  if v_new_short > 0 then
    insert into public.supplier_claims (
      shop_org_id, supplier_org_id, invoice_id, po_id, sku, claim_type,
      ordered_qty, billed_qty, received_qty, outstanding_qty, unit_rate_paise,
      status, shared_with_supplier, shared_at
    )
    values (
      v_claim.shop_org_id, v_old_inv.supplier_org_id, v_new_inv_id, v_new_po_id, v_claim.sku, 'shortage',
      p_new_ordered_qty, p_new_ordered_qty, v_new_received, v_new_short, p_new_rate_paise,
      case when v_old_inv.shared_with_supplier and v_old_inv.supplier_org_id is not null then 'shared' else 'draft' end,
      (v_old_inv.shared_with_supplier and v_old_inv.supplier_org_id is not null),
      case when v_old_inv.shared_with_supplier and v_old_inv.supplier_org_id is not null then now() else null end
    )
    returning id into v_new_claim_id;
  end if;

  v_result := jsonb_build_object(
    'closed_claim_id', p_claim_id,
    'old_replacement_qty', v_old_alloc,
    'new_po_id', v_new_po_id,
    'new_invoice_id', v_new_inv_id,
    'new_received_qty', v_new_received,
    'newly_billed_paise', v_new_charge,
    'new_claim_id', v_new_claim_id,
    'on_hand_after', v_stock.on_hand,
    'available_after', v_stock.on_hand - v_stock.reserved - v_stock.held
  );
  perform private.store_idempotency(v_uid, v_claim.shop_org_id, 'mixed_restock', p_idempotency_key, v_hash, v_result);
  return v_result;
end;
$$;

revoke all on function public.save_supplier_document_draft(uuid, text, text, text, jsonb, text) from public, anon;
revoke all on function public.confirm_delivery_receipt(uuid, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, boolean, boolean, boolean, uuid[], text) from public, anon;
revoke all on function public.share_supplier_claim(uuid, uuid, bigint, text, text) from public, anon;
revoke all on function public.supplier_reply_to_claim(uuid, bigint, text, integer, date, integer, text, text) from public, anon;
revoke all on function public.confirm_replacement_arrival(uuid, bigint, integer, text, text) from public, anon;
revoke all on function public.confirm_mixed_restock(uuid, bigint, text, text, integer, integer, integer, text, text) from public, anon;

grant execute on function public.save_supplier_document_draft(uuid, text, text, text, jsonb, text) to authenticated;
grant execute on function public.confirm_delivery_receipt(uuid, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, boolean, boolean, boolean, uuid[], text) to authenticated;
grant execute on function public.share_supplier_claim(uuid, uuid, bigint, text, text) to authenticated;
grant execute on function public.supplier_reply_to_claim(uuid, bigint, text, integer, date, integer, text, text) to authenticated;
grant execute on function public.confirm_replacement_arrival(uuid, bigint, integer, text, text) to authenticated;
grant execute on function public.confirm_mixed_restock(uuid, bigint, text, text, integer, integer, integer, text, text) to authenticated;

-- Private storage policies for supplier-docs bucket (path prefix must be <shop_org_id>/)
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'objects') then
    execute $pol$
      drop policy if exists supplier_docs_select_shop on storage.objects;
      create policy supplier_docs_select_shop on storage.objects
        for select to authenticated
        using (
          bucket_id = 'supplier-docs'
          and split_part(name, '/', 1) ~ '^[0-9a-f-]{36}$'
          and private.is_shop_member(split_part(name, '/', 1)::uuid)
        );
      drop policy if exists supplier_docs_insert_shop on storage.objects;
      create policy supplier_docs_insert_shop on storage.objects
        for insert to authenticated
        with check (
          bucket_id = 'supplier-docs'
          and split_part(name, '/', 1) ~ '^[0-9a-f-]{36}$'
          and private.is_shop_member(split_part(name, '/', 1)::uuid)
        );
    $pol$;
  end if;
end $$;

-- Private Realtime Broadcast authorization on realtime.messages
-- Topics:
--   shop:<shop_org_id>       -> active shop members only
--   supplier:<supplier_id>   -> active supplier members only
--   buyer:<user_id>          -> that authenticated user only
--   catalog:public           -> authenticated users only (availability band changes, NO raw stock)
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'realtime' and table_name = 'messages') then
    -- Note: Supabase Realtime manages and already enables RLS on realtime.messages.
    -- Create the private Broadcast SELECT policy without calling ALTER TABLE on a role-owned table.
    execute $pol$
      drop policy if exists samatva_realtime_read_private on realtime.messages;
      create policy samatva_realtime_read_private on realtime.messages
        for select to authenticated
        using (
          realtime.messages.extension = 'broadcast'
          and (
            (
              realtime.topic() = 'catalog:public'
              and auth.uid() is not null
            )
            or (
              split_part(realtime.topic(), ':', 1) = 'shop'
              and split_part(realtime.topic(), ':', 2) ~ '^[0-9a-f-]{36}$'
              and private.is_shop_member(split_part(realtime.topic(), ':', 2)::uuid)
            )
            or (
              split_part(realtime.topic(), ':', 1) = 'supplier'
              and split_part(realtime.topic(), ':', 2) ~ '^[0-9a-f-]{36}$'
              and private.is_supplier_member(split_part(realtime.topic(), ':', 2)::uuid)
            )
            or (
              split_part(realtime.topic(), ':', 1) = 'buyer'
              and split_part(realtime.topic(), ':', 2) ~ '^[0-9a-f-]{36}$'
              and auth.uid() = split_part(realtime.topic(), ':', 2)::uuid
            )
          )
        );
    $pol$;
  end if;
end $$;

-- Minimal-payload post-commit broadcast triggers (identifiers & versions only; clients re-fetch authorized records!)
create or replace function private.emit_broadcast(p_topic text, p_event text, p_payload jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
    perform realtime.send(p_payload, p_event, p_topic, true);
  end if;
end;
$$;

create or replace function private.trg_broadcast_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.emit_broadcast(
    'shop:' || new.shop_org_id::text,
    'shop_changed',
    jsonb_build_object('entity', 'order', 'id', new.id, 'version', new.version)
  );
  perform private.emit_broadcast(
    'buyer:' || new.buyer_user_id::text,
    'buyer_changed',
    jsonb_build_object('entity', 'order', 'id', new.id, 'version', new.version)
  );
  return new;
end;
$$;

create trigger orders_broadcast
  after insert or update on public.orders
  for each row execute function private.trg_broadcast_order();

create or replace function private.trg_broadcast_projection()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.emit_broadcast(
    'catalog:public',
    'catalog_changed',
    jsonb_build_object('entity', 'availability', 'shop_org_id', new.shop_org_id, 'sku', new.sku, 'version', new.version)
  );
  perform private.emit_broadcast(
    'shop:' || new.shop_org_id::text,
    'shop_changed',
    jsonb_build_object('entity', 'stock', 'sku', new.sku, 'version', new.version)
  );
  return new;
end;
$$;

create trigger projection_broadcast
  after insert or update on public.shop_availability_projection
  for each row execute function private.trg_broadcast_projection();

create or replace function private.trg_broadcast_claim()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.emit_broadcast(
    'shop:' || new.shop_org_id::text,
    'shop_changed',
    jsonb_build_object('entity', 'claim', 'id', new.id, 'version', new.version)
  );
  if new.shared_with_supplier and new.supplier_org_id is not null then
    perform private.emit_broadcast(
      'supplier:' || new.supplier_org_id::text,
      'supplier_changed',
      jsonb_build_object('entity', 'claim', 'id', new.id, 'version', new.version)
    );
  end if;
  return new;
end;
$$;

create trigger claims_broadcast
  after insert or update on public.supplier_claims
  for each row execute function private.trg_broadcast_claim();

create or replace function private.trg_broadcast_slot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.emit_broadcast(
    'shop:' || new.shop_org_id::text,
    'shop_changed',
    jsonb_build_object('entity', 'slot', 'id', new.id, 'version', new.version)
  );
  perform private.emit_broadcast(
    'catalog:public',
    'catalog_changed',
    jsonb_build_object('entity', 'slot', 'shop_org_id', new.shop_org_id, 'version', new.version)
  );
  return new;
end;
$$;

create trigger slots_broadcast
  after insert or update on public.delivery_slots
  for each row execute function private.trg_broadcast_slot();
