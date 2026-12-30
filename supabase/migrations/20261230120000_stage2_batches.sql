-- Nightly scan in batches (2026-12-30): one run could be cut at 150 s by the data provider's
-- per-minute limit. 22:00 and 22:04 do the work; 22:08 is spare and 22:12 closes the day with
-- whatever there is. Batches after the last index do nothing. sector-ranking runs at 22:15.
-- The last job reuses the first one's command, so the cron secret is never written here.
select cron.alter_job(jobid, schedule := '0,4,8 22 * * 1-5')
from cron.job where jobname = 'stage2-daily-scan-2200-utc';

select cron.schedule(
  'stage2-daily-last-2212-utc',
  '12 22 * * 1-5',
  replace(
    (select command from cron.job where jobname = 'stage2-daily-scan-2200-utc'),
    '''{}''::jsonb',
    '''{"last":true}''::jsonb'
  )
);

-- London's BA is BAE Systems; the provider labels it as Boeing
update public.stage2_snapshots set name = 'BAE Systems plc' where symbol = 'BA.L';
update public.track_signals    set name = 'BAE Systems plc' where symbol = 'BA.L';
update public.stock_pages      set name = 'BAE Systems plc' where symbol = 'BA.L';
update public.market_cache set payload = jsonb_set(payload, '{name}', '"BAE Systems plc"')
where key in ('n:BA@XLON', 'w:BA@XLON');
