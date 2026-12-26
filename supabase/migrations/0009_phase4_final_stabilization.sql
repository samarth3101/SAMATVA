-- SAMATVA Phase 4 Final Stabilization Forward Migration (0009)
-- Addresses Independent Phase 4 Stabilization Recheck Findings 1 and 3:
--   1. Strict single active draft owner per supplier_document (`owner_draft_id`),
--      locked in deterministic UUID order across save, replace, discard and confirm.
--   2. Exact draft attachment equality on finalize, rejection of unowned/other-draft
--      attachments when confirming with or without draftId, and max 1 doc per doc_kind
--      (including on legacy documentIds-only calls).
--   3. Safe `update_supplier_document_draft` RPC so extraction retries reuse the stored
--      private image without uploading duplicate objects.
-- Preserves all existing development records, ledgers, memberships, and IDs.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Single active draft owner column + backfill + open-draft partial unique indexes
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.supplier_documents
  add column if not exists owner_draft_id uuid references public.receipt_drafts(id);

create index if not exists idx_supplier_documents_owner_draft
  on public.supplier_documents (owner_draft_id)
  where owner_draft_id is not null;

-- Backfill deterministically for existing open drafts (most recently updated draft wins)
do $$
declare
  v_draft record;
  v_did uuid;
begin
  for v_draft in
    select id, shop_org_id, document_ids, order_document_id, invoice_document_id
    from public.receipt_drafts
    where status = 'draft'
    order by updated_at desc, id desc
  loop
    for v_did in
      select distinct x
      from unnest(
        coalesce(v_draft.document_ids, '{}'::uuid[])
        || array[v_draft.order_document_id, v_draft.invoice_document_id]
      ) x
      where x is not null
      order by x
    loop
      update public.supplier_documents
      set owner_draft_id = v_draft.id
      where id = v_did
        and shop_org_id = v_draft.shop_org_id
        and review_status = 'pending_review'
        and po_id is null
        and owner_draft_id is null;
    end loop;
  end loop;

  -- On pre-0009 databases that already accumulated duplicate open-draft references,
  -- keep the reference strictly on the winning owner_draft_id (most recently updated)
  -- and detach it from losing open drafts so the partial unique indexes apply safely.
  update public.receipt_drafts rd
  set order_document_id = null,
      document_ids = array_remove(rd.document_ids, rd.order_document_id)
  where rd.status = 'draft'
    and rd.order_document_id is not null
    and exists (
      select 1 from public.supplier_documents sd
      where sd.id = rd.order_document_id
        and sd.owner_draft_id is distinct from rd.id
    );

  update public.receipt_drafts rd
  set invoice_document_id = null,
      document_ids = array_remove(rd.document_ids, rd.invoice_document_id)
  where rd.status = 'draft'
    and rd.invoice_document_id is not null
    and exists (
      select 1 from public.supplier_documents sd
      where sd.id = rd.invoice_document_id
        and sd.owner_draft_id is distinct from rd.id
    );
end $$;

create unique index if not exists uq_open_draft_order_doc
  on public.receipt_drafts (order_document_id)
  where status = 'draft' and order_document_id is not null;

create unique index if not exists uq_open_draft_invoice_doc
  on public.receipt_drafts (invoice_document_id)
  where status = 'draft' and invoice_document_id is not null;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Update an existing pending document draft on extraction retry (Finding 3)
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.update_supplier_document_draft(
  p_shop_org_id uuid,
  p_document_id uuid,
  p_language text,
  p_source_origin text,
  p_extracted_draft jsonb,
  p_origin_label text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc record;
begin
  if auth.uid() is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if not private.is_shop_member(p_shop_org_id) then
    raise exception 'FORBIDDEN: Only shop members can update document drafts.';
  end if;
  if p_source_origin not in ('sample_fixture', 'manual', 'simulated_provider', 'sarvam_extract') then
    raise exception 'INVALID_INPUT: Invalid source origin.';
  end if;

  select * into v_doc
  from public.supplier_documents
  where id = p_document_id
  for update;

  if not found or v_doc.shop_org_id <> p_shop_org_id then
    raise exception 'FORBIDDEN: Document does not belong to this shop.';
  end if;
  if v_doc.review_status <> 'pending_review' or v_doc.po_id is not null then
    raise exception 'STALE_DOCUMENT: Document is already % and cannot be updated.', v_doc.review_status;
  end if;

  update public.supplier_documents
  set language = left(coalesce(nullif(trim(p_language), ''), language), 16),
      source_origin = p_source_origin,
      origin_label = left(coalesce(nullif(trim(p_origin_label), ''), origin_label), 80),
      extracted_draft = coalesce(p_extracted_draft, '{}'::jsonb)
  where id = p_document_id
  returning * into v_doc;

  return jsonb_build_object(
    'document_id', v_doc.id,
    'doc_kind', v_doc.doc_kind,
    'source_origin', v_doc.source_origin,
    'review_status', v_doc.review_status,
    'storage_path', v_doc.storage_path,
    'origin_label', v_doc.origin_label
  );
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. save_receipt_draft with single active owner lock & max-1-per-kind check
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
  p_document_ids uuid[] default '{}',
  p_order_page_origin text default 'manual',
  p_invoice_page_origin text default 'manual',
  p_order_page_status text default 'Manual entry',
  p_invoice_page_status text default 'Manual entry',
  p_order_document_id uuid default null,
  p_invoice_document_id uuid default null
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
  v_ord_origin text := coalesce(nullif(trim(p_order_page_origin), ''), 'manual');
  v_inv_origin text := coalesce(nullif(trim(p_invoice_page_origin), ''), 'manual');
  v_slot_docs uuid[];
  v_doc_ids uuid[];
  v_prev_docs uuid[] := '{}'::uuid[];
  v_lock_docs uuid[] := '{}'::uuid[];
  v_ord_doc_id uuid := p_order_document_id;
  v_inv_doc_id uuid := p_invoice_document_id;
  v_seen_po boolean := false;
  v_seen_inv boolean := false;
  v_doc record;
  v_did uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if not private.is_shop_member(p_shop_org_id) then
    raise exception 'FORBIDDEN: Only shop members can save receipt drafts.';
  end if;
  if v_ord_origin not in ('sample_fixture', 'manual', 'simulated_provider', 'sarvam_extract')
     or v_inv_origin not in ('sample_fixture', 'manual', 'simulated_provider', 'sarvam_extract') then
    raise exception 'INVALID_INPUT: Invalid document source origin.';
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

  if p_order_document_id is not null or p_invoice_document_id is not null then
    select coalesce(array_agg(distinct x order by x), '{}'::uuid[]) into v_slot_docs
    from unnest(array[p_order_document_id, p_invoice_document_id]) x
    where x is not null;

    if p_document_ids is not null and cardinality(p_document_ids) > 0 and exists (
      select 1 from unnest(p_document_ids) x where x is not null and not (x = any(v_slot_docs))
    ) then
      raise exception 'INVALID_INPUT: Document list does not match order/invoice document slots.';
    end if;
    v_doc_ids := v_slot_docs;
  else
    select coalesce(array_agg(distinct x order by x), '{}'::uuid[]) into v_doc_ids
    from unnest(coalesce(p_document_ids, '{}'::uuid[])) x
    where x is not null;
  end if;

  if p_draft_id is not null then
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

    select coalesce(array_agg(distinct x order by x), '{}'::uuid[]) into v_prev_docs
    from (
      select unnest(
        coalesce(v_existing.document_ids, '{}'::uuid[])
        || array[v_existing.order_document_id, v_existing.invoice_document_id]
      ) as x
      union
      select id as x from public.supplier_documents where owner_draft_id = p_draft_id
    ) s
    where x is not null;
  end if;

  -- Lock every referenced or previously owned document in sorted UUID order to prevent deadlocks
  select coalesce(array_agg(distinct x order by x), '{}'::uuid[]) into v_lock_docs
  from unnest(v_prev_docs || v_doc_ids) x
  where x is not null;

  for v_did in select unnest(v_lock_docs)
  loop
    select * into v_doc
    from public.supplier_documents
    where id = v_did
    for update;

    if v_did = any(v_doc_ids) then
      if not found or v_doc.shop_org_id <> p_shop_org_id then
        raise exception 'FORBIDDEN: Document does not belong to this shop.';
      end if;
      if v_doc.review_status <> 'pending_review' or v_doc.po_id is not null then
        raise exception 'STALE_DOCUMENT: Document % is already % and cannot be attached to a draft.', v_did, v_doc.review_status;
      end if;
      if v_doc.supplier_org_id is not null and p_supplier_org_id is distinct from v_doc.supplier_org_id then
        raise exception 'FORBIDDEN: Attached document belongs to a different supplier.';
      end if;
      if v_doc.owner_draft_id is not null and (p_draft_id is null or v_doc.owner_draft_id <> p_draft_id) then
        raise exception 'STALE_DOCUMENT: Document % is already attached to another open draft.', v_did;
      end if;
      if v_doc.doc_kind = 'purchase_order' then
        if v_seen_po then
          raise exception 'INVALID_INPUT: Only one purchase order document may be attached per draft.';
        end if;
        v_seen_po := true;
        if p_invoice_document_id = v_did then
          raise exception 'INVALID_INPUT: Invoice document slot must reference an invoice document.';
        end if;
        v_ord_doc_id := v_did;
      elsif v_doc.doc_kind = 'invoice' then
        if v_seen_inv then
          raise exception 'INVALID_INPUT: Only one invoice document may be attached per draft.';
        end if;
        v_seen_inv := true;
        if p_order_document_id = v_did then
          raise exception 'INVALID_INPUT: Order document slot must reference a purchase_order document.';
        end if;
        v_inv_doc_id := v_did;
      end if;
    end if;
  end loop;

  if p_draft_id is null then
    insert into public.receipt_drafts (
      shop_org_id, supplier_org_id, supplier_name, po_number, invoice_number,
      order_total_paise, invoice_total_paise, order_lines, invoice_lines,
      counts, document_ids, order_document_id, invoice_document_id,
      order_page_origin, invoice_page_origin,
      order_page_status, invoice_page_status, revision, status, created_by, updated_by
    )
    values (
      p_shop_org_id, p_supplier_org_id, left(trim(coalesce(p_supplier_name, '')), 120),
      left(trim(coalesce(p_po_number, '')), 96), left(trim(coalesce(p_invoice_number, '')), 96),
      p_order_total_paise, p_invoice_total_paise,
      coalesce(p_order_lines, '[]'::jsonb), coalesce(p_invoice_lines, '[]'::jsonb),
      coalesce(p_counts, '[]'::jsonb), v_doc_ids, v_ord_doc_id, v_inv_doc_id,
      v_ord_origin, v_inv_origin,
      left(coalesce(nullif(trim(p_order_page_status), ''), 'Manual entry'), 80),
      left(coalesce(nullif(trim(p_invoice_page_status), ''), 'Manual entry'), 80),
      1, 'draft', v_uid, v_uid
    )
    returning id, revision into v_id, v_rev;
  else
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
        document_ids = v_doc_ids,
        order_document_id = v_ord_doc_id,
        invoice_document_id = v_inv_doc_id,
        order_page_origin = v_ord_origin,
        invoice_page_origin = v_inv_origin,
        order_page_status = left(coalesce(nullif(trim(p_order_page_status), ''), 'Manual entry'), 80),
        invoice_page_status = left(coalesce(nullif(trim(p_invoice_page_status), ''), 'Manual entry'), 80),
        revision = revision + 1,
        updated_by = v_uid
    where id = p_draft_id
    returning id, revision into v_id, v_rev;
  end if;

  -- Release any documents detached during replacement (only if still owned by this draft)
  if cardinality(v_prev_docs) > 0 then
    update public.supplier_documents
    set owner_draft_id = null
    where id = any(v_prev_docs)
      and owner_draft_id = v_id
      and not (id = any(v_doc_ids));
  end if;

  -- Assign ownership of current attachments to this draft
  if cardinality(v_doc_ids) > 0 then
    update public.supplier_documents
    set owner_draft_id = v_id
    where id = any(v_doc_ids)
      and shop_org_id = p_shop_org_id
      and review_status = 'pending_review'
      and po_id is null;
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
-- 4. discard_receipt_draft locks owned docs in sorted order & discards strictly owned ones
-- ─────────────────────────────────────────────────────────────────────────────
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
  v_all_docs uuid[] := '{}'::uuid[];
  v_discarded_ids uuid[] := '{}'::uuid[];
  v_did uuid;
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

  select coalesce(array_agg(distinct x order by x), '{}'::uuid[]) into v_all_docs
  from (
    select id as x from public.supplier_documents where owner_draft_id = p_draft_id
    union
    select unnest(
      coalesce(v_existing.document_ids, '{}'::uuid[])
      || array[v_existing.order_document_id, v_existing.invoice_document_id]
    ) as x
  ) s
  where x is not null;

  for v_did in select unnest(v_all_docs)
  loop
    perform 1 from public.supplier_documents where id = v_did for update;
  end loop;

  if cardinality(v_all_docs) > 0 then
    with upd as (
      update public.supplier_documents
      set review_status = 'discarded',
          owner_draft_id = null
      where id = any(v_all_docs)
        and shop_org_id = v_existing.shop_org_id
        and review_status = 'pending_review'
        and po_id is null
        and (owner_draft_id = p_draft_id or owner_draft_id is null)
      returning id
    )
    select coalesce(array_agg(id order by id), '{}'::uuid[]) into v_discarded_ids from upd;
  end if;

  update public.receipt_drafts
  set status = 'discarded', revision = revision + 1, updated_by = auth.uid()
  where id = p_draft_id
  returning revision into v_rev;

  perform private.emit_broadcast(
    'shop:' || v_existing.shop_org_id::text,
    'shop_changed',
    jsonb_build_object('entity', 'receipt_draft', 'id', p_draft_id, 'version', v_rev)
  );
  return jsonb_build_object(
    'draft_id', p_draft_id,
    'revision', v_rev,
    'status', 'discarded',
    'discarded_document_ids', to_jsonb(v_discarded_ids)
  );
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. confirm_delivery_receipt: strict draft ownership, exact attachments & max 1 per kind
-- ─────────────────────────────────────────────────────────────────────────────
drop function if exists public.confirm_delivery_receipt(
  uuid, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, boolean, boolean, boolean, uuid[], text, uuid, integer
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
  p_expected_draft_revision integer default null,
  p_order_document_id uuid default null,
  p_invoice_document_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_slot_docs uuid[];
  v_sorted_docs uuid[];
  v_allowed_docs uuid[];
  v_doc record;
  v_did uuid;
  v_seen_po boolean := false;
  v_seen_inv boolean := false;
  v_updated_docs integer := 0;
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

  if p_order_document_id is not null or p_invoice_document_id is not null then
    select coalesce(array_agg(distinct x order by x), '{}'::uuid[]) into v_slot_docs
    from unnest(array[p_order_document_id, p_invoice_document_id]) x
    where x is not null;

    if p_document_ids is not null and cardinality(p_document_ids) > 0 and exists (
      select 1 from unnest(p_document_ids) x where x is not null and not (x = any(v_slot_docs))
    ) then
      raise exception 'INVALID_INPUT: Document list does not match order/invoice document slots.';
    end if;
    v_sorted_docs := v_slot_docs;
  else
    select coalesce(array_agg(distinct x order by x), '{}'::uuid[]) into v_sorted_docs
    from unnest(coalesce(p_document_ids, '{}'::uuid[])) x
    where x is not null;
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
    select coalesce(array_agg(distinct x order by x), '{}'::uuid[]) into v_allowed_docs
    from (
      select unnest(
        coalesce(v_draft.document_ids, '{}'::uuid[])
        || array[v_draft.order_document_id, v_draft.invoice_document_id]
      ) as x
      union
      select id as x from public.supplier_documents where owner_draft_id = p_draft_id
    ) s
    where x is not null;

    if v_sorted_docs is distinct from v_allowed_docs then
      raise exception 'STALE_DOCUMENT: Attached documents do not match this saved draft revision. Save the edited draft before confirming.';
    end if;
  end if;

  -- Lock and strictly validate EVERY attached document BEFORE any writes
  for v_did in select unnest(v_sorted_docs)
  loop
    select * into v_doc
    from public.supplier_documents
    where id = v_did
    for update;
    if not found or v_doc.shop_org_id <> p_shop_org_id then
      raise exception 'FORBIDDEN: One or more document IDs do not belong to this shop.';
    end if;
    if v_doc.review_status <> 'pending_review' or v_doc.po_id is not null then
      raise exception 'STALE_DOCUMENT: Document % is already % and cannot be attached to this receipt.', v_did, v_doc.review_status;
    end if;
    if v_doc.supplier_org_id is not null and p_supplier_org_id is distinct from v_doc.supplier_org_id then
      raise exception 'FORBIDDEN: Attached document belongs to a different supplier.';
    end if;
    if p_draft_id is null and v_doc.owner_draft_id is not null then
      raise exception 'STALE_DOCUMENT: Document % is currently attached to an open draft. Resume and finalize that draft instead.', v_did;
    end if;
    if p_draft_id is not null and v_doc.owner_draft_id is distinct from p_draft_id then
      raise exception 'STALE_DOCUMENT: Document % is not owned by the draft being finalized.', v_did;
    end if;
    if v_doc.doc_kind = 'purchase_order' then
      if v_seen_po then
        raise exception 'INVALID_INPUT: Only one purchase order image may be attached per receipt.';
      end if;
      v_seen_po := true;
      if p_invoice_document_id = v_did then
        raise exception 'INVALID_INPUT: Invoice document slot must reference an invoice document.';
      end if;
    elsif v_doc.doc_kind = 'invoice' then
      if v_seen_inv then
        raise exception 'INVALID_INPUT: Only one invoice image may be attached per receipt.';
      end if;
      v_seen_inv := true;
      if p_order_document_id = v_did then
        raise exception 'INVALID_INPUT: Order document slot must reference a purchase_order document.';
      end if;
    end if;
  end loop;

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
    set review_status = 'approved',
        po_id = v_po_id,
        owner_draft_id = null
    where id = any(v_sorted_docs)
      and shop_org_id = p_shop_org_id
      and review_status = 'pending_review'
      and po_id is null
      and (
        (p_draft_id is null and owner_draft_id is null)
        or (p_draft_id is not null and owner_draft_id = p_draft_id)
      );
    get diagnostics v_updated_docs = row_count;
    if v_updated_docs <> cardinality(v_sorted_docs) then
      raise exception 'STALE_DOCUMENT: One or more attached documents changed state concurrently.';
    end if;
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

revoke all on function public.update_supplier_document_draft(uuid, uuid, text, text, jsonb, text) from public, anon;
revoke all on function public.save_receipt_draft(uuid, uuid, integer, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, uuid[], text, text, text, text, uuid, uuid) from public, anon;
revoke all on function public.discard_receipt_draft(uuid, integer) from public, anon;
revoke all on function public.confirm_delivery_receipt(uuid, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, boolean, boolean, boolean, uuid[], text, uuid, integer, uuid, uuid) from public, anon;

grant execute on function public.update_supplier_document_draft(uuid, uuid, text, text, jsonb, text) to authenticated;
grant execute on function public.save_receipt_draft(uuid, uuid, integer, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, uuid[], text, text, text, text, uuid, uuid) to authenticated;
grant execute on function public.discard_receipt_draft(uuid, integer) to authenticated;
grant execute on function public.confirm_delivery_receipt(uuid, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, boolean, boolean, boolean, uuid[], text, uuid, integer, uuid, uuid) to authenticated;

-- Allow shop members to clean up ONLY unreferenced orphaned uploads in `supplier-docs`
-- (e.g. when DB save fails after upload). Saved/pending/approved evidence stays immutable.
drop policy if exists supplier_docs_delete_orphan_shop on storage.objects;
create policy supplier_docs_delete_orphan_shop
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'supplier-docs'
    and split_part(name, '/', 1) ~ '^[0-9a-f-]{36}$'
    and private.is_shop_member((split_part(name, '/', 1))::uuid)
    and not exists (
      select 1 from public.supplier_documents sd
      where sd.storage_path = storage.objects.name
    )
  );

notify pgrst, 'reload schema';
