-- Trade journal (2026-12-23): a portfolio position can now be closed and keeps
-- where the idea came from, so results can be read per source.
--   exit_price / exit_date  set together when the trade is closed (null = open)
--   exit_reason             'stop' | 'target' | 'stage_change' | 'manual' | 'other'
--   source                  'alpha_stage' | 'dip_peak' | 'faro' | 'own' | 'other'
--   fees                    total commissions of the round trip, in the position's currency
-- Applied with `supabase db query --linked -f` (remote history only tracks 0001–0010).

alter table public.portfolio_positions
  add column if not exists exit_price  numeric(18,6),
  add column if not exists exit_date   date,
  add column if not exists exit_reason text,
  add column if not exists source      text,
  add column if not exists fees        numeric(18,6) not null default 0;

alter table public.portfolio_positions drop constraint if exists portfolio_exit_together;
alter table public.portfolio_positions add constraint portfolio_exit_together
  check ((exit_price is null) = (exit_date is null));
alter table public.portfolio_positions drop constraint if exists portfolio_exit_positive;
alter table public.portfolio_positions add constraint portfolio_exit_positive
  check (exit_price is null or exit_price > 0);
alter table public.portfolio_positions drop constraint if exists portfolio_fees_positive;
alter table public.portfolio_positions add constraint portfolio_fees_positive check (fees >= 0);

create index if not exists portfolio_positions_open_idx on public.portfolio_positions (user_id) where exit_date is null;
