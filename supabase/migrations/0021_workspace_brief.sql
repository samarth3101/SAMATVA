-- One revocable, time-limited connector per manager and organization.
create table private.brief_access (
  principal uuid not null references auth.users on delete cascade,
  org uuid not null references public.organizations on delete cascade,
  digest bytea not null unique,
  expires timestamptz not null,
  primary key (principal, org)
);
revoke all on private.brief_access from public, anon, authenticated;

create function public.manage_brief_access(p_org uuid,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  token text;
  expiry timestamptz;
begin
  if who is null or not private.has_org_role(p_org,array['owner','manager']::public.membership_role[])
    or coalesce(auth.jwt()->>'is_anonymous','false')='true' then
    raise exception 'Manager access required';
  end if;
  if p_action='issue' then
    token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    expiry:=now()+interval '7 days';
    insert into private.brief_access values(who,p_org,sha256(convert_to(token,'UTF8')),expiry)
    on conflict (principal,org) do update set digest=excluded.digest, expires=excluded.expires;
  elsif p_action='revoke' then
    delete from private.brief_access where principal=who and org=p_org;
  elsif p_action='status' then
    select expires into expiry from private.brief_access where principal=who and org=p_org and expires>now();
  else raise exception 'Unknown operation';
  end if;
  return jsonb_build_object('token',token,'expires',expiry);
end $$;
revoke all on function public.manage_brief_access(uuid,text) from public,anon;
grant execute on function public.manage_brief_access(uuid,text) to authenticated;

-- A connector can only read this projection. Resolve tenant from the key;
-- check current membership and expiry on every request. No names, prices,
-- customer IDs, notes or invoices are exposed to the remote agent.
create function public.workspace_brief(p_org uuid default null,p_token text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  target uuid:=p_org;
  wholesale boolean;
  demand jsonb;
begin
  if p_token is not null then
    if p_org is not null or length(p_token)<>64 then return null; end if;
    select principal,org into who,target from private.brief_access
      where digest=sha256(convert_to(p_token,'UTF8')) and expires>now();
  end if;
  select o.kind='supplier' into wholesale from public.organizations o
    join public.memberships m on m.organization_id=o.id
    where o.id=target and o.is_active and m.user_id=who and m.status='active'
    and m.role in ('owner','manager');
  if not found then return null; end if;

  if not wholesale then
    select coalesce(jsonb_agg(row_data),'[]'::jsonb) into demand from (
      select v.name_en as product, v.unit_label as pack, sum(e.requested_qty) as requested,
        greatest(0,coalesce(s.on_hand-s.reserved,0)) as available
      from public.availability_enquiries e
      join public.catalog_variants v on v.sku=e.sku
      left join public.stock_balances s on s.shop_org_id=target and s.sku=e.sku
      where e.shop_org_id=target and e.created_at>=now()-interval '7 days'
        and e.status in ('open','restocking','ready_to_offer')
      group by v.sku,s.on_hand,s.reserved
      having sum(e.requested_qty)>greatest(0,coalesce(s.on_hand-s.reserved,0))
      order by sum(e.requested_qty)-greatest(0,coalesce(s.on_hand-s.reserved,0)) desc,v.sku limit 5
    ) row_data;
  end if;
  return jsonb_build_object(
    'asOf',now(),'supplier',wholesale,
    'enquiries',case when wholesale then
      (select count(*) from public.procurement_requests where supplier_org_id=target and status='sent')
      else (select count(*) from public.availability_enquiries where shop_org_id=target and status in ('open','ready_to_offer')) end,
    'quotes',(select count(*) from public.supplier_quotes where status='sent' and expires_at>now()
      and (case when wholesale then supplier_org_id else retailer_org_id end)=target),
    'restocking', (select count(*) from public.procurement_requests where status in ('approved','po_created','partially_received')
      and (case when wholesale then supplier_org_id else retailer_org_id end)=target),
    'outstanding',(select coalesce(sum(outstanding_qty),0) from public.supplier_claims where status<>'closed'
      and (case when wholesale then supplier_org_id=target and shared_with_supplier else shop_org_id=target end)),
    'demand',coalesce(demand,'[]'::jsonb)
  );
end $$;
revoke all on function public.workspace_brief(uuid,text) from public;
grant execute on function public.workspace_brief(uuid,text) to anon, authenticated;
