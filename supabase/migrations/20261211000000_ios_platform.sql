-- The iPhone app (docs/ios-plan.md, step 1.1). Until now every native build
-- said it was 'android'; the app now sends 'ios' from an iPhone.
--
-- app_gate gets its own settings for iOS, since iOS build numbers start again
-- from 1 and the update link goes to TestFlight or the App Store:
--
--   min_build_ios   iOS builds below this are asked to update.
--   update_url_ios  Where "Get the new version" goes on an iPhone. Empty: no button.
--
--   update public.app_gate set update_url_ios = 'https://testflight.apple.com/join/…';
--   update public.app_gate set min_build_ios = 12;     -- iOS builds before 12 must update
--
-- `off` applies to iOS as it does to Android. Error reports and app events
-- accept 'ios' as a platform.
--
-- Safe to run again.

-- ---------- the remote switch ----------

alter table public.app_gate
  add column if not exists min_build_ios int not null default 0 check (min_build_ios >= 0),
  add column if not exists update_url_ios text check (update_url_ios ~ '^https://');

-- Whether this copy of the app may run.
--   build     the build number (null in a browser)
--   platform  'android', 'ios' or 'web' (anything else counts as web)
-- state: 'ok', 'update' (this build is too old) or 'off'.
create or replace function public.app_gate(build int default null, platform text default 'web')
returns table (state text, message text, url text)
language sql stable security definer set search_path = public as $$
  select
    case
      when g.off and (app_gate.platform in ('android', 'ios') or g.off_web)
        and (auth.uid() is null or not auth.uid() = any (g.allowed)) then 'off'
      when app_gate.platform = 'android' and app_gate.build < g.min_build then 'update'
      when app_gate.platform = 'ios' and app_gate.build < g.min_build_ios then 'update'
      else 'ok'
    end,
    nullif(btrim(g.message), ''),
    case when app_gate.platform = 'ios' then g.update_url_ios else g.update_url end
  from app_gate g
$$;

revoke execute on function public.app_gate(int, text) from public;
grant execute on function public.app_gate(int, text) to anon, authenticated;

-- ---------- error reports ----------

alter table public.client_errors drop constraint if exists client_errors_platform_check;
alter table public.client_errors add constraint client_errors_platform_check
  check (platform in ('android', 'ios', 'web'));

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
    case when report_error.platform in ('android', 'ios') then report_error.platform else 'web' end
  );
end;
$$;

revoke execute on function public.report_error(text, text, text, text, text, text) from public;
grant execute on function public.report_error(text, text, text, text, text, text) to anon, authenticated;

-- ---------- app events ----------

alter table public.app_events drop constraint if exists app_events_platform_check;
alter table public.app_events add constraint app_events_platform_check
  check (platform in ('android', 'ios', 'web'));

-- events: [{ "name": "walk_start", "at": 1765000000000, "session": "…", "props": { … } }, …]
-- Returns how many were kept.
create or replace function public.log_events(
  events jsonb, device text, app_version text default null, platform text default 'web'
)
returns integer
language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  room integer;
  kept integer;
begin
  delete from app_events where created_at < now() - interval '180 days';

  if jsonb_typeof(log_events.events) is distinct from 'array'
    or char_length(coalesce(log_events.device, '')) not between 8 and 64 then
    return 0;
  end if;

  room := least(
    50,
    500 - (select count(*) from app_events a
           where a.created_at > now() - interval '1 day' and a.device = log_events.device),
    case when me is null then 500 else 500 - (select count(*) from app_events a
           where a.created_at > now() - interval '1 day' and a.user_id = me) end,
    50000 - (select count(*) from app_events a where a.created_at > now() - interval '1 day'));
  if room <= 0 then
    return 0;
  end if;

  insert into app_events (at, user_id, device, session, name, props, app_version, platform)
  select
    -- The phone's clock, unless it's off: from a week ago (offline) to five minutes ahead.
    case when e.ms is not null
      and to_timestamp(e.ms / 1000.0) between now() - interval '7 days' and now() + interval '5 minutes'
      then to_timestamp(e.ms / 1000.0) else now() end,
    me,
    log_events.device,
    case when char_length(e.session) between 8 and 32 then e.session end,
    e.name,
    clean_event_props(e.props),
    left(log_events.app_version, 40),
    case when log_events.platform in ('android', 'ios') then log_events.platform else 'web' end
  from (
    select x ->> 'name' as name, x -> 'props' as props, x ->> 'session' as session,
      case when jsonb_typeof(x -> 'at') = 'number' then (x ->> 'at')::numeric end as ms,
      ord
    from jsonb_array_elements(log_events.events) with ordinality as t(x, ord)
    where jsonb_typeof(x) = 'object'
  ) e
  where coalesce(e.name, '') ~ '^[a-z][a-z_]{1,39}$'
  order by e.ord
  limit room;

  get diagnostics kept = row_count;
  return kept;
end;
$$;

revoke execute on function public.log_events(jsonb, text, text, text) from public;
grant execute on function public.log_events(jsonb, text, text, text) to anon, authenticated;
