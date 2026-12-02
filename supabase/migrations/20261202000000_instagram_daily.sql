-- Daily Instagram carousel (2026-12-02). instagram-daily (weekdays 06:30 UTC,
-- after the night scan) builds the post from the scan, renders its slides through
-- /api/ig-slide (Vercel), stores the JPEGs in the public bucket ig-posts and, when
-- the Instagram token is configured, publishes the carousel.
-- Applied with `supabase db query --linked -f` (remote history only tracks 0001–0010).

create table if not exists public.ig_posts (
  post_date    date primary key,           -- the morning it goes out
  scan_date    date not null,              -- the close it describes
  spec         jsonb not null,             -- everything the slides draw (public content)
  caption      text not null,
  slides       int not null default 0,
  status       text not null default 'prepared' check (status in ('prepared', 'rendered', 'published', 'failed')),
  media_id     text,
  permalink    text,
  error        text,
  updated_at   timestamptz not null default now()
);
alter table public.ig_posts enable row level security;
-- The slide renderer reads the spec with the anon key; it is the post's own public content
revoke all on public.ig_posts from anon, authenticated;
grant select (post_date, scan_date, spec, slides) on public.ig_posts to anon, authenticated;
drop policy if exists ig_posts_public_read on public.ig_posts;
create policy ig_posts_public_read on public.ig_posts for select using (true);

-- Long-lived Instagram token, refreshed by the function (service role only)
create table if not exists public.ig_auth (
  id            int primary key default 1 check (id = 1),
  access_token  text not null,
  refreshed_at  timestamptz not null default now()
);
alter table public.ig_auth enable row level security;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ig-posts', 'ig-posts', true, 8388608, array['image/jpeg'])
on conflict (id) do nothing;

select cron.unschedule('instagram-daily-0630-utc') where exists (select 1 from cron.job where jobname = 'instagram-daily-0630-utc');
select cron.schedule(
  'instagram-daily-0630-utc',
  '30 6 * * 1-5',
  replace(
    (select command from cron.job where jobname = 'stage2-daily-scan-2200-utc'),
    '/functions/v1/stage2-daily',
    '/functions/v1/instagram-daily'
  )
);
