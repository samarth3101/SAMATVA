-- Run in a local disposable database after migration 0022. This measures
-- the inner lookup only, without RLS, HTTP, parent selection or concurrency.
\set ON_ERROR_STOP on
begin;
create temporary table sample_quotes (
  procurement_request_id uuid, created_at timestamptz, status text,
  expires_at timestamptz, delivered_total_paise integer
) on commit drop;
insert into sample_quotes
select md5(i::text)::uuid, now() - revision * interval '1 hour',
  case when revision = 0 then 'sent' else 'superseded' end,
  now() + interval '1 day', 41000
from generate_series(1,10000) i cross join generate_series(0,4) revision;
analyze sample_quotes;

-- Repeat exactly the same ordered lookup before and after copying the deployed index.
create temporary view inbox_quote_sample as
select i, q.* from generate_series(1,60) i
left join lateral (
  select expires_at, delivered_total_paise from sample_quotes
  where procurement_request_id = md5(i::text)::uuid and status = 'sent'
  order by created_at desc
) q on true;
explain (analyze, buffers, timing off) select * from inbox_quote_sample;
do $$
declare
  idx text := pg_get_indexdef('public.supplier_quotes_sent_request_idx'::regclass);
begin
  execute replace(idx, 'ON public.supplier_quotes ', 'ON pg_temp.sample_quotes ');
end $$;
explain (analyze, buffers, timing off) select * from inbox_quote_sample;
rollback;
