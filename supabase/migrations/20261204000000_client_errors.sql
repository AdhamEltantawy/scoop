-- Error reports from the app: script errors, unhandled promise rejections and
-- failed syncs, so problems on testers' phones reach you.
--
-- The app can only add reports, through report_error(); nobody can read them
-- from the app. Never coordinates: the app strips anything that looks like
-- one, and so does report_error().
--
-- Limits: 20 reports a day from one device or one account, 2,000 a day from
-- everyone. Reports older than 30 days are deleted (each report clears them).
--
-- Read them in the SQL editor:
--   select created_at, platform, app_version, kind, message, user_id, device
--   from public.client_errors order by created_at desc limit 100;
--   -- the commonest in the last week
--   select kind, message, count(*), count(distinct device) as devices, max(created_at) as last
--   from public.client_errors where created_at > now() - interval '7 days'
--   group by 1, 2 order by 3 desc;
--
-- Safe to run again.

create table if not exists public.client_errors (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid references auth.users (id) on delete cascade, -- null when signed out
  device text not null check (char_length(device) between 8 and 64),
  kind text not null check (kind in ('error', 'rejection', 'sync')),
  message text not null check (char_length(message) <= 500),
  stack text check (char_length(stack) <= 4000),
  app_version text check (char_length(app_version) <= 40),
  platform text not null check (platform in ('android', 'web'))
);
create index if not exists client_errors_created on public.client_errors (created_at);
create index if not exists client_errors_device on public.client_errors (device, created_at);
create index if not exists client_errors_user on public.client_errors (user_id, created_at);

alter table public.client_errors enable row level security;
revoke all on public.client_errors from public, anon, authenticated;

-- Numbers with 4 or more decimals (latitudes and longitudes) become "…".
create or replace function public.strip_coords(t text)
returns text language sql immutable set search_path = public as $$
  select regexp_replace(t, '-?\d{1,3}\.\d{4,}', '…', 'g')
$$;
revoke execute on function public.strip_coords(text) from public, anon, authenticated;

create or replace function public.report_error(
  kind text, message text, device text,
  stack text default null, app_version text default null, platform text default 'web'
)
returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := auth.uid();
begin
  delete from client_errors where created_at < now() - interval '30 days';

  if report_error.kind not in ('error', 'rejection', 'sync')
    or coalesce(btrim(report_error.message), '') = ''
    or char_length(coalesce(report_error.device, '')) not between 8 and 64 then
    return;
  end if;

  if (select count(*) from client_errors c
      where c.created_at > now() - interval '1 day'
        and (c.device = report_error.device or (me is not null and c.user_id = me))) >= 20
    or (select count(*) from client_errors c where c.created_at > now() - interval '1 day') >= 2000 then
    return;
  end if;

  insert into client_errors (user_id, device, kind, message, stack, app_version, platform)
  values (
    me,
    report_error.device,
    report_error.kind,
    left(strip_coords(btrim(report_error.message)), 500),
    left(strip_coords(report_error.stack), 4000),
    left(report_error.app_version, 40),
    case when report_error.platform = 'android' then 'android' else 'web' end
  );
end;
$$;

revoke execute on function public.report_error(text, text, text, text, text, text) from public;
grant execute on function public.report_error(text, text, text, text, text, text) to anon, authenticated;
