-- Risk thermometer (2026-12-23): gold, long Treasuries, dollar and volatility,
-- each read like any stock (weekly close vs its 30-week MA). `refuge` is true
-- when the asset closes above a rising MM30. Written by sector-ranking (weekdays
-- 22:15 UTC); shown on /mercado. Replaces the macro reading of Signal Engine.
-- Applied with `supabase db query --linked -f` (remote history only tracks 0001–0010).

create table if not exists public.risk_gauge (
  scan_date   date    not null,
  symbol      text    not null,
  name_es     text    not null,
  name_en     text    not null,
  stage       text,
  dist_pct    numeric,
  sma_trend   text,
  price       numeric,
  refuge      boolean not null,
  created_at  timestamptz not null default now(),
  primary key (scan_date, symbol)
);
create index if not exists risk_gauge_date on public.risk_gauge (scan_date desc);
alter table public.risk_gauge enable row level security;
drop policy if exists risk_gauge_public_read on public.risk_gauge;
create policy risk_gauge_public_read on public.risk_gauge for select using (true);
grant select on public.risk_gauge to anon, authenticated;
