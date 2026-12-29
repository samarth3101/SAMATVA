-- Operator opt-in on a database with pg_cron installed. The named schedule
-- updates in place. Only run as the database operator, never via the app.
select cron.schedule('samatva-market', '10 seconds', $job$select private.market_tick(100)$job$);
-- To pause, run select cron.unschedule('samatva-market');
