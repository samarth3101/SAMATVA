-- SAMATVA Phase 3 Final Stabilization Forward Migration (0006)
-- Addresses stabilization recheck defects 2 and 3 (+ safe draft array bounds and buyer slot-expiry reader).
-- Preserves all existing records, ledgers, memberships, and IDs.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Single shared business-date helper (Defect 3)
--    Quote, placement, slot creation, and acceptance all share this exact date.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function private.business_date()
returns date
language sql
stable
set search_path = ''
as $$
  select current_date;
$$;

grant execute on function private.business_date() to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Single shared, event-order-independent reconciliation routine (Defect 2)
--    Derives invoice status and PO status strictly from persisted DB facts:
--      - open shortage claims (claim_type = 'shortage' and outstanding_qty > 0)
--      - open holds (held_stock_items.status = 'held' OR open substitution claims)
--      - unresolved returns (held_stock_items.status = 'returned')
--        or pre-0005 incomplete_receipt_flagged audit event
--    Lock order: supplier_invoices -> purchase_orders
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function private.reconcile_invoice_status(p_invoice_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv record;
  v_po record;
  v_open_short integer := 0;
  v_open_held integer := 0;
  v_unresolved_returns integer := 0;
  v_flagged_incomplete boolean := false;
  v_next_inv_status text;
  v_next_po_status text;
begin
  select id, po_id, status into v_inv
  from public.supplier_invoices
  where id = p_invoice_id
  for update;
  if not found then
    return null;
  end if;

  select id, status into v_po
  from public.purchase_orders
  where id = v_inv.po_id
  for update;

  select count(*) into v_open_short
  from public.supplier_claims
  where invoice_id = p_invoice_id
    and claim_type = 'shortage'
    and outstanding_qty > 0;

  select
    (select count(*) from public.held_stock_items
     where invoice_id = p_invoice_id and status = 'held')
    + (select count(*) from public.supplier_claims
       where invoice_id = p_invoice_id and claim_type = 'substitution' and outstanding_qty > 0)
  into v_open_held;

  select count(*) into v_unresolved_returns
  from public.held_stock_items
  where invoice_id = p_invoice_id
    and status = 'returned';

  select exists (
    select 1 from public.audit_events
    where entity_type = 'supplier_invoice'
      and entity_id = p_invoice_id
      and event_type = 'incomplete_receipt_flagged'
  ) into v_flagged_incomplete;

  v_next_inv_status := case
    when v_open_short > 0 then 'short'
    when v_open_held > 0 then 'held_review'
    when v_unresolved_returns > 0 or v_flagged_incomplete then 'needs_review'
    else 'reconciled'
  end;

  v_next_po_status := case
    when v_next_inv_status = 'reconciled' then 'closed'
    else 'partially_received'
  end;

  if v_inv.status is distinct from v_next_inv_status then
    update public.supplier_invoices
    set status = v_next_inv_status,
        version = version + 1
    where id = v_inv.id;
  end if;

  if v_po.id is not null and v_po.status is distinct from v_next_po_status then
    update public.purchase_orders
    set status = v_next_po_status,
        version = version + 1
    where id = v_po.id;
  end if;

  return v_next_inv_status;
end;
$$;

revoke all on function private.reconcile_invoice_status(uuid) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Bound array size and element shape in save_receipt_draft (Defect 1 defense)
--    Allows nullable sku (-1/null), qty, ratePaise, rowIndex, and physicalQty so
--    incomplete rows are persisted verbatim in original order.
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
  if jsonb_array_length(coalesce(p_order_lines, '[]'::jsonb)) > 12
     or jsonb_array_length(coalesce(p_invoice_lines, '[]'::jsonb)) > 12
     or jsonb_array_length(coalesce(p_counts, '[]'::jsonb)) > 12 then
    raise exception 'INVALID_INPUT: Drafts support at most 12 rows per section.';
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_order_lines, '[]'::jsonb)) el where jsonb_typeof(el) <> 'object')
     or exists (select 1 from jsonb_array_elements(coalesce(p_invoice_lines, '[]'::jsonb)) el where jsonb_typeof(el) <> 'object')
     or exists (select 1 from jsonb_array_elements(coalesce(p_counts, '[]'::jsonb)) el where jsonb_typeof(el) <> 'object') then
    raise exception 'INVALID_INPUT: Draft rows must be JSON objects.';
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

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Update all 4 procurement RPCs to derive invoice/PO status via
--    private.reconcile_invoice_status (Defect 2)
-- ─────────────────────────────────────────────────────────────────────────────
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

  if p_count_complete is distinct from true then
    raise exception 'INCOMPLETE_COUNT: Final confirmation requires verified physical counts for every invoiced SKU. Save a resumable draft instead.';
  end if;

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

  for v_sku in select k::integer from jsonb_object_keys(v_inv_map) k order by k::integer asc
  loop
    if not (v_count_map ? v_sku::text) then
      raise exception 'INCOMPLETE_COUNT: Missing physical count for invoiced SKU %.', v_sku;
    end if;
    if (v_count_map->(v_sku::text)->>'qty')::integer > 0
       and not exists (
         select 1 from public.shop_offers f
         where f.shop_org_id = p_shop_org_id and f.sku = v_sku
       ) then
      raise exception 'INVALID_INPUT: Set a retail price for SKU % in Orders & stock before confirming delivery stock.', v_sku;
    end if;
  end loop;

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

  v_final_inv_status := private.reconcile_invoice_status(v_inv_id);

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

  v_next_inv_status := private.reconcile_invoice_status(v_held.invoice_id);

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
  v_inv_status text;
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

  v_inv_status := private.reconcile_invoice_status(v_claim.invoice_id);

  insert into public.claim_audit_events (claim_id, shop_org_id, supplier_org_id, event_type, actor_user_id, actor_role, payload)
  values (
    p_claim_id, v_claim.shop_org_id,
    case when v_claim.shared_with_supplier then v_claim.supplier_org_id else null end,
    case when v_remaining = 0 then 'replacement_closed' else 'replacement_partial' end,
    v_uid, 'shop',
    jsonb_build_object('arrived_qty', p_arrived_qty, 'remaining_qty', v_remaining, 'invoice_status', v_inv_status)
  );

  v_result := jsonb_build_object(
    'claim_id', p_claim_id,
    'receipt_event_id', v_receipt_id,
    'allocated_qty', p_arrived_qty,
    'outstanding_qty', v_remaining,
    'status', v_next_status,
    'invoice_status', v_inv_status,
    'on_hand_after', v_stock.on_hand,
    'available_after', v_stock.on_hand - v_stock.reserved - v_stock.held,
    'version', v_next_version
  );
  perform private.store_idempotency(v_uid, v_claim.shop_org_id, 'replacement_arrival', p_idempotency_key, v_hash, v_result);
  return v_result;
end;
$$;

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
  v_old_inv_status text;
  v_new_inv_status text;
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
    'issued', v_uid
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
    v_old_inv.shared_with_supplier, true, v_uid, now(), 'open'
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

  update public.supplier_claims
  set outstanding_qty = 0,
      received_qty = coalesce(received_qty, 0) + v_old_alloc,
      status = 'closed',
      version = version + 1
  where id = p_claim_id;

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

  -- Derive both old and new invoice/PO states from persisted facts via the single shared routine
  v_old_inv_status := private.reconcile_invoice_status(v_old_inv.id);
  v_new_inv_status := private.reconcile_invoice_status(v_new_inv_id);

  insert into public.claim_audit_events (claim_id, shop_org_id, supplier_org_id, event_type, actor_user_id, actor_role, payload)
  values (
    p_claim_id, v_claim.shop_org_id,
    case when v_claim.shared_with_supplier then v_claim.supplier_org_id else null end,
    'mixed_restock_closed', v_uid, 'shop',
    jsonb_build_object(
      'old_replacement_qty', v_old_alloc,
      'new_received_qty', v_new_received,
      'newly_billed_paise', v_new_charge,
      'new_invoice_number', trim(p_new_invoice_number),
      'old_invoice_status', v_old_inv_status,
      'new_invoice_status', v_new_inv_status
    )
  );

  v_result := jsonb_build_object(
    'closed_claim_id', p_claim_id,
    'old_replacement_qty', v_old_alloc,
    'old_invoice_status', v_old_inv_status,
    'new_po_id', v_new_po_id,
    'new_invoice_id', v_new_inv_id,
    'new_invoice_status', v_new_inv_status,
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

-- Forward repair: reconcile any pre-existing invoice that has held/returned items or incomplete flags
do $$
declare
  v_inv_id uuid;
begin
  for v_inv_id in
    select distinct si.id
    from public.supplier_invoices si
    where exists (select 1 from public.held_stock_items hs where hs.invoice_id = si.id)
       or exists (
         select 1 from public.audit_events ae
         where ae.entity_type = 'supplier_invoice'
           and ae.entity_id = si.id
           and ae.event_type = 'incomplete_receipt_flagged'
       )
  loop
    perform private.reconcile_invoice_status(v_inv_id);
  end loop;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Align delivery date check across slot creation, quotes, placement, and
--    acceptance using private.business_date() (Defect 3)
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
  if p_slot_date is null or p_slot_date < private.business_date() then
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
      if not found or not v_slot.is_open then
        raise exception 'SLOT_FULL: Shared delivery slot is full or closed.';
      end if;
      if v_slot.slot_date < private.business_date() then
        raise exception 'SLOT_EXPIRED: This shared delivery run (% on %) has expired. Decline this request or ask the buyer to choose pickup or re-quote a new delivery run and confirm.', v_slot.window_label, v_slot.slot_date;
      end if;
      if (v_slot.seed_peer_count + v_slot.reserved_count) >= v_slot.capacity then
        raise exception 'SLOT_FULL: Shared delivery slot is full or closed.';
      end if;
      v_new_fee := private.compute_pool_fee_paise(
        v_slot.route_cost_paise,
        v_slot.free_group_threshold,
        v_slot.seed_peer_count + v_slot.reserved_count
      );
      if v_new_fee > v_order.fee_paise then
        v_terms_changed := true;
      else
        v_new_fee := least(v_new_fee, v_order.fee_paise);
      end if;
    end if;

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

  elsif p_action = 'cancel' then
    if v_order.status in ('Requested', 'NeedsConfirmation') then
      if not v_is_buyer and not v_is_shop then
        raise exception 'FORBIDDEN: Not permitted to cancel this order.';
      end if;
    elsif v_order.status in ('Accepted', 'Ready') then
      if not v_is_shop then
        raise exception 'FORBIDDEN: Ask the shop to cancel an already accepted order.';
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

-- Safe buyer-only helper exposing slot_date / slot_expired WITHOUT leaking private slot capacity or counts
create or replace function public.get_buyer_order_slot_states(p_order_ids uuid[])
returns table (
  order_id uuid,
  slot_date date,
  slot_expired boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    o.id,
    ds.slot_date,
    (ds.slot_date < private.business_date()) as slot_expired
  from public.orders o
  join public.delivery_slots ds on ds.id = o.slot_id
  where o.id = any(coalesce(p_order_ids, '{}'::uuid[]))
    and o.buyer_user_id = auth.uid()
    and o.fulfilment_mode = 'pool';
$$;

-- Narrow grants preserved / added
revoke all on function public.save_receipt_draft(uuid, uuid, integer, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, uuid[]) from public, anon;
revoke all on function public.confirm_delivery_receipt(uuid, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, boolean, boolean, boolean, uuid[], text, uuid, integer) from public, anon;
revoke all on function public.resolve_held_stock(uuid, bigint, text, text, text) from public, anon;
revoke all on function public.confirm_replacement_arrival(uuid, bigint, integer, text, text) from public, anon;
revoke all on function public.confirm_mixed_restock(uuid, bigint, text, text, integer, integer, integer, text, text) from public, anon;
revoke all on function public.create_delivery_slot(uuid, date, text, integer, integer, integer) from public, anon;
revoke all on function public.get_shop_quotes(jsonb, text) from public, anon;
revoke all on function public.place_order(uuid, jsonb, text, integer, text, text, uuid, text, jsonb) from public, anon;
revoke all on function public.transition_order(uuid, text, bigint, text, integer, text) from public, anon;
revoke all on function public.get_buyer_order_slot_states(uuid[]) from public, anon;

grant execute on function public.save_receipt_draft(uuid, uuid, integer, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, uuid[]) to authenticated;
grant execute on function public.confirm_delivery_receipt(uuid, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, boolean, boolean, boolean, uuid[], text, uuid, integer) to authenticated;
grant execute on function public.resolve_held_stock(uuid, bigint, text, text, text) to authenticated;
grant execute on function public.confirm_replacement_arrival(uuid, bigint, integer, text, text) to authenticated;
grant execute on function public.confirm_mixed_restock(uuid, bigint, text, text, integer, integer, integer, text, text) to authenticated;
grant execute on function public.create_delivery_slot(uuid, date, text, integer, integer, integer) to authenticated;
grant execute on function public.get_shop_quotes(jsonb, text) to authenticated;
grant execute on function public.place_order(uuid, jsonb, text, integer, text, text, uuid, text, jsonb) to authenticated;
grant execute on function public.transition_order(uuid, text, bigint, text, integer, text) to authenticated;
grant execute on function public.get_buyer_order_slot_states(uuid[]) to authenticated;

notify pgrst, 'reload schema';
