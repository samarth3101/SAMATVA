-- Only an invoker wrapper is exposed through PostgREST. The private implementation
-- authenticates every guest and scopes orders and reports by the verified subject.
alter function public.sample_activity(text,uuid,jsonb,text,int) set schema private;
alter table private.sample_orders enable row level security;
alter table private.sample_holds enable row level security;
alter table private.sample_plans enable row level security;
create function public.sample_activity(p_action text,p_draft uuid default null,p_items jsonb default null,
  p_method text default null,p_revision int default null) returns jsonb
language sql security invoker set search_path='' as $$
  select private.sample_activity(p_action,p_draft,p_items,p_method,p_revision);
$$;
revoke all on function public.sample_activity(text,uuid,jsonb,text,int) from public,anon,authenticated;
grant execute on function public.sample_activity(text,uuid,jsonb,text,int) to authenticated;
