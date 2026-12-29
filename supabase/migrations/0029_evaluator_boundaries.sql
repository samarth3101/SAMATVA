-- Keep the ledger trigger independent of the caller's search path.
alter function private.block_provider_event_mutation() set search_path = '';
revoke execute on function private.block_provider_event_mutation() from public, anon, authenticated;

-- Evaluate stable request identity once per statement. Preserve each owner/member boundary.
alter policy profiles_select_own on public.profiles using (id = (select auth.uid()));
alter policy profiles_update_own on public.profiles using (id = (select auth.uid()))
  with check (id = (select auth.uid()));
alter policy memberships_select_scoped on public.memberships using (
  user_id = (select auth.uid()) or private.has_org_role(organization_id,array['owner','manager']::public.membership_role[])
);
alter policy orders_select_scoped on public.orders using (
  buyer_user_id = (select auth.uid()) or private.is_shop_member(shop_org_id)
);
alter policy order_lines_select_scoped on public.order_lines using (
  exists (select from public.orders o where o.id=order_lines.order_id
    and (o.buyer_user_id=(select auth.uid()) or private.is_shop_member(o.shop_org_id)))
);
alter policy avail_enq_read on public.availability_enquiries using (
  buyer_user_id=(select auth.uid()) or private.is_shop_member(shop_org_id)
);
alter policy svc_enq_read on public.service_enquiries using (
  buyer_user_id=(select auth.uid()) or private.is_org_member(provider_org_id)
);
alter policy request_drafts_owner_select on public.request_drafts using (
  user_id=(select auth.uid()) and (workspace_org_id is null or private.is_org_member(workspace_org_id))
);

-- Guests have authenticated JWTs. Keep catalogue, personal draft and preference access.
-- Restrictive policies AND with the original workspace checks, never grant membership.
do $$
declare t text;
begin
  foreach t in array array[
    'audit_events','catalog_listing_drafts','claim_allocations','claim_audit_events',
    'delivery_slots','enquiry_procurement_links','held_stock_items','inventory_movements',
    'memberships','organizations','procurement_requests','purchase_order_lines','purchase_orders',
    'receipt_drafts','receipt_events','receipt_lines','shop_offers','shop_supplier_links','shops',
    'stock_balances','stock_reservations','supplier_claims','supplier_documents',
    'supplier_invoice_lines','supplier_invoices','supplier_quotes','suppliers','wholesale_offers'
  ] loop
    execute format($policy$
      create policy permanent_workspace_members on public.%I as restrictive for all to authenticated
      using (coalesce((select auth.jwt()->>'is_anonymous'),'false') <> 'true')
      with check (coalesce((select auth.jwt()->>'is_anonymous'),'false') <> 'true')
    $policy$, t);
  end loop;
end $$;

-- A definer RPC can bypass RLS. Enforce the guest boundary at the write itself,
-- including requests made directly through PostgREST. Existing histories remain readable.
create function private.require_permanent_buyer() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if auth.jwt()->>'is_anonymous'='true' then
    raise exception 'Sign in to submit orders or enquiries.' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function private.require_permanent_buyer() from public,anon,authenticated;
create trigger permanent_order before insert or update on public.orders
  for each row execute function private.require_permanent_buyer();
create trigger permanent_enquiry before insert or update on public.availability_enquiries
  for each row execute function private.require_permanent_buyer();
create trigger permanent_service_enquiry before insert or update on public.service_enquiries
  for each row execute function private.require_permanent_buyer();

-- The account activating a membership must also be a permanent account.
create function private.require_permanent_member() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='active' and exists(select from auth.users where id=new.user_id and is_anonymous) then
    raise exception 'Workspace membership requires a permanent account.' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function private.require_permanent_member() from public,anon,authenticated;
create trigger permanent_member before insert or update of user_id,status on public.memberships
  for each row execute function private.require_permanent_member();

-- Internal write helpers and trigger entry points are called by their owner or
-- by PostgreSQL. Keep the predicates that policies invoke as the caller.
do $$
declare fn regprocedure;
begin
  for fn in select oid::regprocedure from pg_proc
    where pronamespace='private'::regnamespace and
      (prorettype='trigger'::regtype or proname in
        ('check_idempotency','store_idempotency','emit_broadcast','sync_availability_projection',
         'validate_basket_catalog_items'))
  loop
    execute format('revoke execute on function %s from public, anon, authenticated',fn);
  end loop;
end $$;

-- Historical operator audit. It is not a customer or merchant action.
revoke execute on function public.audit_incomplete_closed_receipts(uuid) from public,anon,authenticated;

-- Storage is shared with the platform. Restrict only the supplier bucket.
create policy permanent_supplier_documents on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'supplier-docs' or coalesce((select auth.jwt()->>'is_anonymous'),'false') <> 'true')
  with check (bucket_id <> 'supplier-docs' or coalesce((select auth.jwt()->>'is_anonymous'),'false') <> 'true');
