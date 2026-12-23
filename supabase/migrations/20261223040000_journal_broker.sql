-- Trade journal, manual entry (2026-12-23): which broker holds the trade. Free text, optional.
alter table public.portfolio_positions add column if not exists broker text;
