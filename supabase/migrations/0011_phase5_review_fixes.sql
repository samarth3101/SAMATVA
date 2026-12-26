-- SAMATVA Phase 5 Independent Review Fixes (Forward Migration 0011)
-- Addresses:
--   1. Hybrid multi-capability org role helpers, link search, and RLS consistency
--   2. Quote award protection (single award per request, superseded retirement,
--      parent-first locking, persisted expiry status without rollback)
--   3. Strict fulfilment-mode preservation (reject unsupported pool enquiries;
--      never silently convert agreed fulfilment mode to pickup)
--   4. Scoped buyer broadcast when linked receipt makes an enquiry ready_to_offer
-- Preserves all Phase 3/4/5 data and existing migrations 0001-0010 untouched.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1 · Multi-capability membership helpers & link discovery
-- ─────────────────────────────────────────────────────────────────────────────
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
      join public.shops s on s.organization_id = o.id
      where m.organization_id = p_shop_org_id
        and m.user_id = auth.uid()
        and m.status = 'active'
        and o.is_active = true
        and (
          o.kind = 'shop'
          or 'sell_retail' = any(o.capabilities)
          or 'procure' = any(o.capabilities)
          or 'service_provider' = any(o.capabilities)
        )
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
      join public.suppliers s on s.organization_id = o.id
      where m.organization_id = p_supplier_org_id
        and m.user_id = auth.uid()
        and m.status = 'active'
        and o.is_active = true
        and (
          o.kind = 'supplier'
          or 'sell_wholesale' = any(o.capabilities)
        )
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
      join public.suppliers s on s.organization_id = o.id
      where l.shop_org_id = p_shop_org_id
        and l.status = 'active'
        and m.user_id = auth.uid()
        and m.status = 'active'
        and o.is_active = true
        and (
          o.kind = 'supplier'
          or 'sell_wholesale' = any(o.capabilities)
        )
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
      join public.shops s on s.organization_id = o.id
      where l.supplier_org_id = p_supplier_org_id
        and l.status = 'active'
        and m.user_id = auth.uid()
        and m.status = 'active'
        and o.is_active = true
        and (
          o.kind = 'shop'
          or 'sell_retail' = any(o.capabilities)
          or 'procure' = any(o.capabilities)
          or 'service_provider' = any(o.capabilities)
        )
    );
$$;

-- Allow hybrid organizations to be seen by linked counterparties regardless of primary kind
drop policy if exists organizations_select_scoped on public.organizations;
create policy organizations_select_scoped on public.organizations
  for select to authenticated
  using (
    private.is_org_member(id)
    or private.is_linked_supplier_for_shop(id)
    or private.is_linked_shop_for_supplier(id)
  );

-- Allow link discovery to match multi-capability organizations holding the matching role table row
create or replace function public.search_linkable_orgs(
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
    and o.is_active = true
    and (
      (
        p_kind = 'shop'
        and exists (select 1 from public.shops s where s.organization_id = o.id)
        and (
          o.kind = 'shop'
          or 'sell_retail' = any(o.capabilities)
          or 'procure' = any(o.capabilities)
          or 'service_provider' = any(o.capabilities)
        )
      )
      or (
        p_kind = 'supplier'
        and exists (select 1 from public.suppliers s where s.organization_id = o.id)
        and (
          o.kind = 'supplier'
          or 'sell_wholesale' = any(o.capabilities)
        )
      )
    )
    and (
      trim(coalesce(p_query, '')) = ''
      or o.name ilike '%' || trim(p_query) || '%'
      or o.slug ilike '%' || trim(p_query) || '%'
      or o.locality ilike '%' || trim(p_query) || '%'
    )
  order by o.name asc
  limit 25;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2 · Single-award quote protection, superseded retirement & persisted expiry
-- ─────────────────────────────────────────────────────────────────────────────
do $$
begin
  alter table public.supplier_quotes drop constraint if exists supplier_quotes_status_check;
  alter table public.supplier_quotes
    add constraint supplier_quotes_status_check
    check (status in ('sent','approved','declined','expired','withdrawn','superseded'));
end $$;

-- Hard DB invariant: at most one approved wholesale quote per procurement request.
create unique index if not exists supplier_quotes_one_approved_per_request_idx
  on public.supplier_quotes (procurement_request_id)
  where status = 'approved';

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
  if v_req.linked_po_id is not null or v_req.status not in ('sent','quoted','declined') then
    raise exception 'INVALID_TRANSITION: Cannot quote a request in status %.', v_req.status;
  end if;
  if exists (
    select 1 from public.supplier_quotes
    where procurement_request_id = v_req.id and status = 'approved'
  ) then
    raise exception 'INVALID_TRANSITION: This procurement request already has an approved quote.';
  end if;
  if p_cartons < 1 or p_units_per_carton < 1 or p_unit_price_paise <= 0 or p_delivery_fee_paise < 0 then
    raise exception 'INVALID_INPUT: Quote quantities and rates must be valid positive integers.';
  end if;
  if p_expires_at <= now() then
    raise exception 'INVALID_INPUT: Quote expiry must be in the future.';
  end if;

  -- Persist expiry on any overdue quotes, and supersede earlier open quotes cleanly.
  update public.supplier_quotes
  set status = case when expires_at <= now() then 'expired' else 'superseded' end,
      version = version + 1
  where procurement_request_id = v_req.id
    and status = 'sent';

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
  v_req_id uuid;
  v_req record;
  v_q record;
  v_sup_name text;
  v_po_number text;
  v_po_id uuid;
  v_hash text;
  v_cached jsonb;
  v_result jsonb;
  v_open_remaining integer;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED: Sign in required.'; end if;

  -- Lock parent request FIRST to prevent deadlocks and serialize competing quote replies.
  select procurement_request_id into v_req_id
  from public.supplier_quotes
  where id = p_quote_id;
  if v_req_id is null then raise exception 'NOT_FOUND: Supplier quote not found.'; end if;

  select * into v_req from public.procurement_requests where id = v_req_id for update;
  select * into v_q from public.supplier_quotes where id = p_quote_id for update;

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
  if v_req.linked_po_id is not null or v_req.status not in ('sent','quoted') then
    raise exception 'INVALID_TRANSITION: Parent request already has an approved order or is closed (%).', v_req.status;
  end if;

  if not p_approve then
    update public.supplier_quotes set status = 'declined', version = version + 1 where id = v_q.id;
    select count(*) into v_open_remaining
    from public.supplier_quotes
    where procurement_request_id = v_req.id and status = 'sent';
    if v_open_remaining = 0 then
      update public.procurement_requests set status = 'declined', version = version + 1 where id = v_req.id;
    end if;
    v_result := jsonb_build_object('quote_id', v_q.id, 'status', 'declined');
  else
    -- Persist 'expired' cleanly WITHOUT rolling back via RAISE EXCEPTION!
    -- API route inspects code = 'QUOTE_EXPIRED' and returns HTTP 409.
    if v_q.expires_at <= now() then
      update public.supplier_quotes set status = 'expired', version = version + 1 where id = v_q.id;
      select count(*) into v_open_remaining
      from public.supplier_quotes
      where procurement_request_id = v_req.id and status = 'sent';
      if v_open_remaining = 0 then
        update public.procurement_requests set status = 'sent', version = version + 1 where id = v_req.id;
      end if;
      v_result := jsonb_build_object(
        'quote_id', v_q.id,
        'status', 'expired',
        'code', 'QUOTE_EXPIRED',
        'error', 'This wholesale quote expired. Request a refreshed quote.'
      );
      perform private.store_idempotency(v_uid, v_q.retailer_org_id, 'respond_sup_quote', p_idempotency_key, v_hash, v_result);
      perform private.emit_broadcast('shop:' || v_q.retailer_org_id::text, 'shop_changed', jsonb_build_object('entity','supplier_quote','id',v_q.id));
      perform private.emit_broadcast('supplier:' || v_q.supplier_org_id::text, 'supplier_changed', jsonb_build_object('entity','supplier_quote','id',v_q.id));
      return v_result;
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
    -- Retire any competing/older open quotes so they can never mutate the approved parent.
    update public.supplier_quotes
    set status = 'superseded', version = version + 1
    where procurement_request_id = v_req.id
      and id <> v_q.id
      and status = 'sent';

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

-- ─────────────────────────────────────────────────────────────────────────────
-- 3 · Strict fulfilment-mode preservation on availability enquiries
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
  -- Availability enquiries support shop pickup ONLY until slot-bound delivery quotes are implemented.
  -- Reject unsupported modes explicitly instead of silently converting them to pickup.
  if p_fulfilment_mode <> 'pickup' then
    raise exception 'UNSUPPORTED_FULFILMENT: Availability enquiries currently support shop pickup only. Use /market for slot-based shared delivery.';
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
    left(trim(p_pickup_location), 120), 'pickup', left(trim(coalesce(p_buyer_note, '')), 240), 'open'
  )
  returning id, enquiry_number into v_id, v_num;

  v_result := jsonb_build_object('enquiry_id', v_id, 'enquiry_number', v_num, 'status', 'open', 'fulfilment_mode', 'pickup');
  if trim(coalesce(p_idempotency_key, '')) <> '' then
    perform private.store_idempotency(v_uid, p_shop_org_id, 'create_enquiry', p_idempotency_key, v_hash, v_result);
  end if;

  perform private.emit_broadcast('shop:' || p_shop_org_id::text, 'shop_changed', jsonb_build_object('entity','availability_enquiry','id',v_id));
  perform private.emit_broadcast('buyer:' || v_uid::text, 'buyer_changed', jsonb_build_object('entity','availability_enquiry','id',v_id));
  return v_result;
end;
$$;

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
    -- Never silently convert an existing non-pickup enquiry (e.g. legacy 'pool') into a pickup order.
    if v_e.fulfilment_mode <> 'pickup' then
      raise exception 'UNSUPPORTED_FULFILMENT: Agreed fulfilment mode (%) cannot be converted silently to pickup.', v_e.fulfilment_mode;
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
      v_uid, v_e.shop_org_id, v_e.fulfilment_mode, v_e.retail_offer_window, 'Requested',
      v_e.retail_offer_total_paise, 0, v_e.retail_offer_total_paise,
      left(v_e.buyer_note, 240), 'Confirmed from availability enquiry #' || v_e.enquiry_number::text
    )
    returning id, order_number into v_ord_id, v_ord_num;

    insert into public.order_lines (order_id, sku, pack_name_snapshot, unit_label_snapshot, unit_price_paise, quantity, line_total_paise)
    values (v_ord_id, v_e.sku, v_v.name_en, v_v.unit_label, v_e.retail_offer_unit_paise, v_e.requested_qty, v_e.retail_offer_total_paise);

    update public.availability_enquiries
    set status = 'customer_confirmed', linked_order_id = v_ord_id, version = version + 1
    where id = v_e.id;

    v_result := jsonb_build_object(
      'enquiry_id', v_e.id,
      'order_id', v_ord_id,
      'order_number', v_ord_num,
      'status', 'customer_confirmed',
      'fulfilment_mode', v_e.fulfilment_mode
    );
  end if;

  perform private.store_idempotency(v_uid, v_e.shop_org_id, 'resp_avail_enq', p_idempotency_key, v_hash, v_result);
  perform private.emit_broadcast('shop:' || v_e.shop_org_id::text, 'shop_changed', jsonb_build_object('entity','order','id',coalesce(v_ord_id, v_e.id)));
  perform private.emit_broadcast('buyer:' || v_uid::text, 'buyer_changed', jsonb_build_object('entity','availability_enquiry','id',v_e.id));
  return v_result;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4 · Emit buyer broadcast when physical receipt unlocks linked enquiry
-- ─────────────────────────────────────────────────────────────────────────────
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
  v_ready_enq record;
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

  -- Mark linked enquiries ready_to_offer ONLY when stock now covers them, and notify each buyer cleanly (no wholesale data!).
  for v_ready_enq in
    update public.availability_enquiries e
    set status = 'ready_to_offer', version = e.version + 1
    from public.enquiry_procurement_links l, public.stock_balances b
    where l.procurement_request_id = v_req.id
      and l.enquiry_id = e.id
      and b.shop_org_id = e.shop_org_id
      and b.sku = e.sku
      and e.status in ('open','restocking')
      and (b.on_hand - b.reserved - b.held) >= e.requested_qty
    returning e.id, e.buyer_user_id
  loop
    perform private.emit_broadcast(
      'buyer:' || v_ready_enq.buyer_user_id::text,
      'buyer_changed',
      jsonb_build_object('entity','availability_enquiry','id',v_ready_enq.id,'status','ready_to_offer')
    );
  end loop;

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

-- Re-verify narrow grants explicitly
revoke all on function public.search_linkable_orgs(public.org_kind, text) from public, anon;
revoke all on function public.submit_supplier_quote(uuid, integer, integer, integer, integer, text, timestamptz, text) from public, anon;
revoke all on function public.respond_supplier_quote(uuid, boolean, integer, text) from public, anon;
revoke all on function public.create_availability_enquiry(uuid, integer, integer, date, text, text, text, text) from public, anon;
revoke all on function public.respond_availability_enquiry(uuid, boolean, integer, text) from public, anon;
revoke all on function public.receive_procurement_delivery(uuid, text, integer, text, boolean, text) from public, anon;

grant execute on function public.search_linkable_orgs(public.org_kind, text) to authenticated;
grant execute on function public.submit_supplier_quote(uuid, integer, integer, integer, integer, text, timestamptz, text) to authenticated;
grant execute on function public.respond_supplier_quote(uuid, boolean, integer, text) to authenticated;
grant execute on function public.create_availability_enquiry(uuid, integer, integer, date, text, text, text, text) to authenticated;
grant execute on function public.respond_availability_enquiry(uuid, boolean, integer, text) to authenticated;
grant execute on function public.receive_procurement_delivery(uuid, text, integer, text, boolean, text) to authenticated;

notify pgrst, 'reload schema';
