-- Owner's morning brief (2026-12-23): private Telegram message Tue–Sat 07:30 UTC,
-- after the weekday night jobs. Reuses the Stage 2 job's command so the cron
-- secret is never written here.
select cron.unschedule('owner-brief-0730-utc')
where exists (select 1 from cron.job where jobname = 'owner-brief-0730-utc');
select cron.schedule(
  'owner-brief-0730-utc',
  '30 7 * * 2-6',
  replace(
    (select command from cron.job where jobname = 'stage2-daily-scan-2200-utc'),
    '/functions/v1/stage2-daily',
    '/functions/v1/owner-brief'
  )
);
