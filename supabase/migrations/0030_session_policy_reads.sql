-- Make the JWT itself the uncorrelated scalar subquery. Keep the JSON
-- extraction outside it so the request-level lookup is unambiguous.
do $$
declare t text;
begin
  for t in select tablename from pg_policies
    where schemaname='public' and policyname='permanent_workspace_members'
  loop
    execute format($policy$
      alter policy permanent_workspace_members on public.%I
      using (coalesce((select auth.jwt())->>'is_anonymous','false') <> 'true')
      with check (coalesce((select auth.jwt())->>'is_anonymous','false') <> 'true')
    $policy$,t);
  end loop;
  if exists(select from pg_policies where schemaname='realtime' and tablename='messages'
            and policyname='samatva_realtime_read_private') then
    -- Only canonical topics. Never cast a malformed channel name to a UUID.
    alter policy samatva_realtime_read_private on realtime.messages using (
      extension='broadcast' and (select auth.uid()) is not null and (
        (select realtime.topic())='catalog:public'
        or (select realtime.topic())='buyer:'||(select auth.uid())::text
        or case when (select realtime.topic()) ~ '^(shop|supplier):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          and coalesce((select auth.jwt())->>'is_anonymous','false') <> 'true'
        then case split_part((select realtime.topic()),':',1)
          when 'shop' then private.is_shop_member(split_part((select realtime.topic()),':',2)::uuid)
          when 'supplier' then private.is_supplier_member(split_part((select realtime.topic()),':',2)::uuid)
        end else false end
      )
    );
  end if;
end $$;

alter policy permanent_supplier_documents on storage.objects
  using (bucket_id <> 'supplier-docs' or coalesce((select auth.jwt())->>'is_anonymous','false') <> 'true')
  with check (bucket_id <> 'supplier-docs' or coalesce((select auth.jwt())->>'is_anonymous','false') <> 'true');
