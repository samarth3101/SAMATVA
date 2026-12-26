-- SAMATVA Phase 4 Pilot Forward Migration (0007)
-- 1. Switches private.business_date() atomically to Pune pilot timezone Asia/Kolkata.
-- 2. Adds public.get_business_date() helper so UI/API read the exact DB business date.
-- 3. Expands supplier_documents provenance safely (adds 'simulated_provider', explicit
--    supplier_org_id, origin_label, original_filename, mime_type — never inferred from location).
-- 4. Persists per-sheet origin/status metadata on receipt_drafts so reloads never hide provenance.
-- Preserves all existing records, ledgers, memberships, and IDs.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Pune pilot business timezone: Asia/Kolkata (4C)
--    All existing RPCs (create_delivery_slot, get_shop_quotes, place_order,
--    transition_order, get_buyer_order_slot_states) already call private.business_date().
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function private.business_date()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'Asia/Kolkata')::date;
$$;

grant execute on function private.business_date() to authenticated;

create or replace function public.get_business_date()
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select private.business_date();
$$;

revoke all on function public.get_business_date() from public, anon;
grant execute on function public.get_business_date() to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Document provenance metadata on supplier_documents (4B)
-- ─────────────────────────────────────────────────────────────────────────────
do $$
declare
  v_con text;
begin
  select c.conname into v_con
  from pg_constraint c
  where c.conrelid = 'public.supplier_documents'::regclass
    and c.contype = 'c'
    and pg_get_constraintdef(c.oid) like '%sarvam_extract%';
  if v_con is not null then
    execute format('alter table public.supplier_documents drop constraint %I', v_con);
  end if;

  alter table public.supplier_documents
    add constraint supplier_documents_source_origin_check
    check (source_origin in ('sample_fixture', 'manual', 'simulated_provider', 'sarvam_extract'));
end $$;

alter table public.supplier_documents
  add column if not exists supplier_org_id uuid references public.suppliers(organization_id),
  add column if not exists origin_label text not null default 'merchant_confirmed'
    check (char_length(origin_label) <= 80),
  add column if not exists original_filename text
    check (original_filename is null or char_length(original_filename) <= 120),
  add column if not exists mime_type text
    check (mime_type is null or mime_type in ('image/png', 'image/jpeg'));

drop function if exists public.save_supplier_document_draft(uuid, text, text, text, jsonb, text);

create or replace function public.save_supplier_document_draft(
  p_shop_org_id uuid,
  p_doc_kind text,
  p_language text,
  p_source_origin text,
  p_extracted_draft jsonb,
  p_storage_path text default null,
  p_supplier_org_id uuid default null,
  p_origin_label text default null,
  p_original_filename text default null,
  p_mime_type text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc_id uuid;
begin
  if auth.uid() is null then
    raise exception 'UNAUTHENTICATED: Sign in required.';
  end if;
  if not private.is_shop_member(p_shop_org_id) then
    raise exception 'FORBIDDEN: Only shop members can save document drafts.';
  end if;
  if p_doc_kind not in ('purchase_order', 'invoice') then
    raise exception 'INVALID_INPUT: Invalid document kind.';
  end if;
  if p_source_origin not in ('sample_fixture', 'manual', 'simulated_provider', 'sarvam_extract') then
    raise exception 'INVALID_INPUT: Invalid source origin.';
  end if;
  if p_storage_path is not null and (
    split_part(p_storage_path, '/', 1) <> p_shop_org_id::text
    or p_storage_path like '%..%'
  ) then
    raise exception 'FORBIDDEN: Storage path must remain scoped to this shop.';
  end if;
  if p_supplier_org_id is not null and not exists (
    select 1 from public.suppliers s where s.organization_id = p_supplier_org_id
  ) then
    raise exception 'NOT_FOUND: Selected supplier does not exist.';
  end if;
  if p_mime_type is not null and p_mime_type not in ('image/png', 'image/jpeg') then
    raise exception 'INVALID_INPUT: Only JPEG and PNG document images are allowed.';
  end if;

  insert into public.supplier_documents (
    shop_org_id, supplier_org_id, doc_kind, language, source_origin,
    origin_label, original_filename, mime_type,
    storage_path, extracted_draft, uploaded_by
  )
  values (
    p_shop_org_id, p_supplier_org_id, p_doc_kind, p_language, p_source_origin,
    left(coalesce(nullif(trim(p_origin_label), ''), p_source_origin), 80),
    case when p_original_filename is null then null else left(trim(p_original_filename), 120) end,
    p_mime_type,
    p_storage_path, p_extracted_draft, auth.uid()
  )
  returning id into v_doc_id;

  return jsonb_build_object(
    'document_id', v_doc_id,
    'review_status', 'pending_review',
    'source_origin', p_source_origin,
    'storage_path', p_storage_path
  );
end;
$$;

revoke all on function public.save_supplier_document_draft(uuid, text, text, text, jsonb, text, uuid, text, text, text) from public, anon;
grant execute on function public.save_supplier_document_draft(uuid, text, text, text, jsonb, text, uuid, text, text, text) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Persist per-sheet provenance labels on receipt_drafts across reloads (4B)
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.receipt_drafts
  add column if not exists order_page_origin text not null default 'manual'
    check (order_page_origin in ('sample_fixture', 'manual', 'simulated_provider', 'sarvam_extract')),
  add column if not exists invoice_page_origin text not null default 'manual'
    check (invoice_page_origin in ('sample_fixture', 'manual', 'simulated_provider', 'sarvam_extract')),
  add column if not exists order_page_status text not null default 'Manual entry'
    check (char_length(order_page_status) <= 80),
  add column if not exists invoice_page_status text not null default 'Manual entry'
    check (char_length(invoice_page_status) <= 80);

drop function if exists public.save_receipt_draft(uuid, uuid, integer, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, uuid[]);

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
  p_invoice_page_status text default 'Manual entry'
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
      counts, document_ids, order_page_origin, invoice_page_origin,
      order_page_status, invoice_page_status, revision, status, created_by, updated_by
    )
    values (
      p_shop_org_id, p_supplier_org_id, left(trim(coalesce(p_supplier_name, '')), 120),
      left(trim(coalesce(p_po_number, '')), 96), left(trim(coalesce(p_invoice_number, '')), 96),
      p_order_total_paise, p_invoice_total_paise,
      coalesce(p_order_lines, '[]'::jsonb), coalesce(p_invoice_lines, '[]'::jsonb),
      coalesce(p_counts, '[]'::jsonb), coalesce(p_document_ids, '{}'::uuid[]),
      v_ord_origin, v_inv_origin,
      left(coalesce(nullif(trim(p_order_page_status), ''), 'Manual entry'), 80),
      left(coalesce(nullif(trim(p_invoice_page_status), ''), 'Manual entry'), 80),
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
        order_page_origin = v_ord_origin,
        invoice_page_origin = v_inv_origin,
        order_page_status = left(coalesce(nullif(trim(p_order_page_status), ''), 'Manual entry'), 80),
        invoice_page_status = left(coalesce(nullif(trim(p_invoice_page_status), ''), 'Manual entry'), 80),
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

revoke all on function public.save_receipt_draft(uuid, uuid, integer, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, uuid[], text, text, text, text) from public, anon;
grant execute on function public.save_receipt_draft(uuid, uuid, integer, uuid, text, text, text, integer, integer, jsonb, jsonb, jsonb, uuid[], text, text, text, text) to authenticated;

notify pgrst, 'reload schema';
