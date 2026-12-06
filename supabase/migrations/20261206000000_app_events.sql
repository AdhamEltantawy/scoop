-- What people do in the app (events.js): opening it, which home card showed,
-- where a walk was started from, the first-open tour, tips and Explore. Signed
-- out walks never reach the server, so for those people this is the only view.
--
-- The app can only add events, through log_events(); nobody can read them from
-- the app. No places: props are short scalars, numbers that look like a
-- coordinate are dropped and strings have them stripped (here and in the app).
--
-- Limits: 50 events a call, 500 a day from one device or one account, 50,000 a
-- day from everyone. Events older than 180 days are deleted (each call clears
-- them), long enough to compare someone's first weeks.
--
-- Read them in the SQL editor:
--   -- latest
--   select created_at, platform, app_version, name, props, user_id is not null as signed_in, device
--   from public.app_events order by created_at desc limit 200;
--
--   -- do the home cards lead to walks? Sessions that showed a card, and how many
--   -- started a walk from it (guided = followed the card's loop)
--   select s.card, count(*) as sessions,
--          count(w.session) as walked, round(100.0 * count(w.session) / count(*)) as pct,
--          count(w.session) filter (where w.guided) as guided
--   from (select distinct session, props->>'card' as card from public.app_events
--         where name = 'card_shown' and at > now() - interval '30 days') s
--   left join (select distinct on (session, props->>'card') session, props->>'card' as card,
--                     (props->>'guided')::boolean as guided
--              from public.app_events where name = 'walk_start') w
--     on w.session = s.session and w.card = s.card
--   group by 1 order by 2 desc;
--
--   -- from install to a second walk, for installs in the last 60 days
--   with i as (select device, min(at) as installed from public.app_events
--              where name = 'install' and at > now() - interval '60 days' group by 1),
--        walks as (select device, at, row_number() over (partition by device order by at) as n
--                  from public.app_events where name = 'walk_end' and (props->>'saved')::boolean)
--   select count(*) as installs,
--          count(*) filter (where exists (select 1 from public.app_events e where e.device = i.device and e.name = 'tour_done')) as finished_tour,
--          count(*) filter (where exists (select 1 from public.app_events e where e.device = i.device and e.name = 'location' and (e.props->>'granted')::boolean)) as location_on,
--          count(*) filter (where exists (select 1 from public.app_events e where e.device = i.device and e.name = 'first_walk_plan')) as planned,
--          count(*) filter (where exists (select 1 from walks w where w.device = i.device and w.n = 1)) as first_walk,
--          count(*) filter (where exists (select 1 from walks w1 join walks w2 on w2.device = w1.device and w2.n = 2
--                                         where w1.device = i.device and w1.n = 1 and w2.at::date > w1.at::date)) as second_walk_another_day
--   from i;
--
--   -- tips: shown, and what people said
--   select props->>'tip' as tip, count(*) filter (where name = 'tip_shown') as shown,
--          count(*) filter (where name = 'tip_answer' and props->>'answer' = 'try') as tried,
--          count(*) filter (where name = 'tip_answer' and props->>'answer' = 'later') as later
--   from public.app_events where name in ('tip_shown', 'tip_answer') group by 1 order by 2 desc;
--
-- Safe to run again.

create table if not exists public.app_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  at timestamptz not null, -- when it happened on the phone (events wait there while offline)
  user_id uuid references auth.users (id) on delete cascade, -- null when signed out
  device text not null check (char_length(device) between 8 and 64),
  session text check (char_length(session) between 8 and 32),
  name text not null check (name ~ '^[a-z][a-z_]{1,39}$'),
  props jsonb not null default '{}' check (jsonb_typeof(props) = 'object' and octet_length(props::text) <= 1024),
  app_version text check (char_length(app_version) <= 40),
  platform text not null check (platform in ('android', 'web'))
);
create index if not exists app_events_created on public.app_events (created_at);
create index if not exists app_events_device on public.app_events (device, created_at);
create index if not exists app_events_user on public.app_events (user_id, created_at);
create index if not exists app_events_name on public.app_events (name, at);
create index if not exists app_events_session on public.app_events (session);

alter table public.app_events enable row level security;
revoke all on public.app_events from public, anon, authenticated;

-- An event's props, made safe: up to 12 keys of [a-z_], each a boolean, a
-- number (dropped if it has 4+ decimals, like a coordinate) or a string (cut to
-- 80 characters, coordinates stripped). Anything else is left out.
create or replace function public.clean_event_props(p jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb)
  from (
    select k,
      case jsonb_typeof(v)
        when 'string' then to_jsonb(left(strip_coords(v #>> '{}'), 80))
        else v
      end as v
    from jsonb_each(case when jsonb_typeof(p) = 'object' then p else '{}'::jsonb end) as e(k, v)
    where k ~ '^[a-z][a-z_]{0,29}$'
      and case jsonb_typeof(v)
        when 'boolean' then true
        when 'string' then true
        -- (a case, so only numbers are cast)
        when 'number' then (v #>> '{}') !~ '\.\d{4,}' and abs((v #>> '{}')::numeric) < 1e9
        else false
      end
    order by k
    limit 12
  ) x
$$;
revoke execute on function public.clean_event_props(jsonb) from public, anon, authenticated;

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
    case when log_events.platform = 'android' then 'android' else 'web' end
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
