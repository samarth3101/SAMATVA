-- Activity embeds the current supplier response for each visible restock.
-- Superseded revisions and closed quotes need no entry in this lookup.
create index if not exists supplier_quotes_sent_request_idx
  on public.supplier_quotes (procurement_request_id, created_at desc)
  where status = 'sent';
