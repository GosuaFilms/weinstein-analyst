-- 2027 rules for the automatic signals.
-- market_ok: the region's index (S&P 500 or STOXX 600) closed the week above a rising
--            MM30; null = could not be checked, so no signal is opened.
-- signal_type: what the stock was showing: a breakout with volume (≥2×), a breakout
--              without it, or just being in Stage 2. Signals before this date stay null.
alter table public.stage2_snapshots add column if not exists market_ok boolean;
alter table public.stage2_snapshots add column if not exists signal_type text
  check (signal_type in ('breakout_volume', 'breakout', 'stage2'));
alter table public.track_signals add column if not exists market_ok boolean;
alter table public.track_signals add column if not exists signal_type text
  check (signal_type in ('breakout_volume', 'breakout', 'stage2'));
