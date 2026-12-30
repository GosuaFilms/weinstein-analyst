-- Compass Group trades in US dollars on the LSE since 2026-04-01; the provider still labels it in pence.
-- Prices were already in dollars: only the label changes.
update public.stage2_snapshots set currency = 'USD' where symbol = 'CPG.L' and currency = 'GBp';
update public.track_signals    set currency = 'USD' where symbol = 'CPG.L' and currency = 'GBp';
update public.stock_pages      set currency = 'USD' where symbol = 'CPG.L' and currency = 'GBp';
update public.base_breakouts   set currency = 'USD' where symbol = 'CPG.L' and currency = 'GBp';
update public.market_cache set payload = jsonb_set(payload, '{currency}', '"USD"') where key = 'w:CPG@XLON';
