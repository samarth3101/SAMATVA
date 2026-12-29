-- One bounded text campaign, separate from private media and voice trials.
create table private.sam_text_campaign (
  id boolean primary key default true check (id),
  proof_hash text not null check (length(proof_hash)=64),
  expires_at timestamptz not null
);
create table private.sam_text_usage (
  slot integer primary key check (slot between 1 and 100),
  buyer uuid not null,
  network text not null,
  created_at timestamptz not null default now()
);
alter table private.sam_text_campaign enable row level security;
alter table private.sam_text_usage enable row level security;
revoke all on private.sam_text_campaign, private.sam_text_usage from public, anon, authenticated;

create function public.reserve_sam_text(p_proof text, p_network text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  used integer;
begin
  if caller is null or length(p_proof) is distinct from 64 or length(p_network) is distinct from 64 then return false; end if;
  perform 1 from private.sam_text_campaign where id and expires_at > clock_timestamp()
    and proof_hash = encode(extensions.digest(p_proof,'sha256'),'hex') for update;
  if not found then return false; end if;
  select count(*) into used from private.sam_text_usage;
  if used >= 100 or
     (select count(*) from private.sam_text_usage where buyer=caller) >= 3 or
     (select count(*) from private.sam_text_usage where network=p_network and created_at > now()-interval '1 hour') >= 10 or
     (select count(*) from private.sam_text_usage where created_at > now()-interval '1 minute') >= 10
  then return false; end if;
  insert into private.sam_text_usage(slot,buyer,network) values(used+1,caller,p_network);
  return true;
end;
$$;
revoke all on function public.reserve_sam_text(text,text) from public, anon;
grant execute on function public.reserve_sam_text(text,text) to authenticated;
