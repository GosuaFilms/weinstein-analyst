-- Plan limits enforced in the database, and alert checks around the clock.
-- Like 20261013000000_security_hardening.sql, apply by hand in the SQL Editor
-- (remote history only tracks 0001–0010). Safe to run more than once.

-- 1. The number of alerts per plan (1 / 20 / 100) and "saved portfolios need a
--    paid plan" were only checked in the browser: anyone could insert rows
--    straight through the API with their own session. Keep the numbers in sync
--    with PLAN_LIMITS in src/hooks/usePlan.ts.
--    Runs with the caller's rights: a user can read their own profile and count
--    their own rows. Edge functions (service_role) are not limited.
create or replace function public.enforce_plan_limits()
returns trigger
language plpgsql
as $$
declare
  v_plan  text;
  v_max   int;
  v_count int;
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  select plan into v_plan from public.profiles where id = new.user_id;
  v_plan := coalesce(v_plan, 'free');

  -- One insert at a time per user, so two simultaneous requests can't both fit
  perform pg_advisory_xact_lock(hashtext(tg_table_name || ':' || new.user_id::text));

  if tg_table_name = 'alerts' then
    v_max := case v_plan when 'elite' then 100 when 'pro' then 20 else 1 end;
    select count(*) into v_count from public.alerts where user_id = new.user_id;
    if v_count >= v_max then
      raise exception 'Has alcanzado el máximo de alertas de tu plan (%).', v_max using errcode = 'P0001';
    end if;
  elsif tg_table_name = 'virtual_portfolios' then
    if v_plan = 'free' then
      raise exception 'Guardar carteras requiere un plan de pago.' using errcode = 'P0001';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_plan_limits on public.alerts;
create trigger enforce_plan_limits
  before insert on public.alerts
  for each row execute function public.enforce_plan_limits();

drop trigger if exists enforce_plan_limits on public.virtual_portfolios;
create trigger enforce_plan_limits
  before insert on public.virtual_portfolios
  for each row execute function public.enforce_plan_limits();

-- 2. check-alerts now decides per ticker whether its market is open (Madrid in
--    the morning, New York in the afternoon, Tokyo at night), so the job has to
--    run in every hour of the trading week, not only 07–21 UTC. Outside any
--    session the function answers "market closed" without calling the data provider.
select cron.alter_job(
  (select jobid from cron.job where jobname = 'check-alerts-every-5min'),
  schedule := '*/15 * * * 1-5'
)
where exists (select 1 from cron.job where jobname = 'check-alerts-every-5min');
