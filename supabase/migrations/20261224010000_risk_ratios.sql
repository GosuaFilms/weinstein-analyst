-- Early-warning ratios on the risk thermometer (2026-12-24): credit (HYG/IEF) and
-- cyclicals vs defensives (XLY/XLP). They live in risk_gauge next to the four
-- shelter assets, told apart by `kind`. For a ratio, `signal` is healthy / weak /
-- neutral and `refuge` is always false, so they never count towards the regime.
-- Applied with `supabase db query --linked -f`.

alter table public.risk_gauge add column if not exists kind text not null default 'asset';
alter table public.risk_gauge add column if not exists signal text;
alter table public.risk_gauge drop constraint if exists risk_gauge_kind_check;
alter table public.risk_gauge add constraint risk_gauge_kind_check check (kind in ('asset', 'ratio'));
