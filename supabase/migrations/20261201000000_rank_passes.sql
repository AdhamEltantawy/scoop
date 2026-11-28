-- Friends passing you: the server notices when someone overtakes a friend on
-- the friends board (score right now), and the friend's phone picks it up
-- (my_rank_passes) the next time it syncs, to show a notification and a feed
-- item. No push service: a phone that isn't open or walking hears about it
-- the next time the app opens.
--
-- A pass is recorded only when the one passing scores: an upload of hexes
-- (sync_cells), leaving or finding a landmark, or a check-in. Passes that
-- only happen because someone's points faded aren't recorded. One per pair
-- every 12 hours at most, kept for 30 days.
--
-- Safe to run again.

create table if not exists public.rank_passes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade, -- who dropped a place
  by_user uuid not null references public.profiles (id) on delete cascade, -- who passed them
  score numeric not null,     -- theirs, then
  by_score numeric not null,  -- the passer's, just after
  created_at timestamptz not null default now(),
  seen_at timestamptz
);
create index if not exists rank_passes_user on public.rank_passes (user_id, created_at desc);
create index if not exists rank_passes_pair on public.rank_passes (by_user, user_id, created_at desc);
alter table public.rank_passes enable row level security;
-- No policies: only the functions below read or write it.
revoke all on public.rank_passes from public, anon, authenticated;

-- Whether you have any friend right now (accepted and not lapsed).
create or replace function public.has_friends(uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from friendships f
    where (f.requester = uid or f.addressee = uid) and f.status = 'accepted' and f.expires_at > now())
$$;

-- `uid` just scored, from `before` to their score now: note each friend they
-- passed (level or ahead before, behind now). A friend with no points isn't
-- "passed". Also tidies up the passer's rows older than 30 days.
create or replace function public.note_rank_passes(uid uuid, before numeric)
returns void language plpgsql security definer set search_path = public as $$
declare
  was numeric := round(before, 2);
  now_score numeric := round(score_now(uid, null), 2);
begin
  if now_score <= was then return; end if;
  insert into rank_passes (user_id, by_user, score, by_score)
  select f.id, uid, f.s, now_score
  from (
    select x.id, round(score_now(x.id, null), 2) as s
    from (
      select case when fr.requester = uid then fr.addressee else fr.requester end as id
      from friendships fr
      where (fr.requester = uid or fr.addressee = uid) and fr.status = 'accepted' and fr.expires_at > now()
    ) x
  ) f
  where f.s > 0 and f.s >= was and f.s < now_score
    and not blocked_between(uid, f.id)
    and not exists (select 1 from rank_passes r
      where r.by_user = uid and r.user_id = f.id and r.created_at > now() - interval '12 hours');
  delete from rank_passes r where r.by_user = uid and r.created_at < now() - interval '30 days';
end $$;

-- As in 20261105000000, plus noting whose place you took.
create or replace function public.sync_cells(cells jsonb, areas jsonb default '[]'::jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  n int;
  changed text[];
  before numeric;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if jsonb_array_length(cells) > 1000 then raise exception 'At most 1000 cells per call'; end if;
  if jsonb_array_length(areas) > 200 then raise exception 'At most 200 areas per call'; end if;
  -- Your score before this upload, to see whose place you took (only if you have friends).
  if has_friends(me) then before := score_now(me, null); end if;

  insert into public.areas (id, kind, name, level)
  select x ->> 'id', x ->> 'kind', left(x ->> 'name', 120), (x ->> 'level')::int
  from jsonb_array_elements(areas) as x
  where x ->> 'id' !~ '^r9[0-9]{11}$' -- Scoop's own districts are named by migrations only
  on conflict (id) do nothing;

  changed := learn_area_parents(coalesce((
    select jsonb_agg(jsonb_build_object('district', x -> 'a' ->> 2, 'country', x -> 'a' ->> 0, 'city', x -> 'a' ->> 1))
    from jsonb_array_elements(cells) as x
    where x -> 'a' ->> 2 ~ '^r9[0-9]{11}$' and coalesce(x -> 'a' ->> 0, '') <> '' and coalesce(x -> 'a' ->> 1, '') <> ''
  ), '[]'::jsonb));
  if changed is not null then perform apply_area_parents(changed); end if;

  insert into score_events as e (user_id, day, country, city, district, points)
  select me, (i.lv at time zone 'utc')::date,
    coalesce(i.country, u.country, ''), coalesce(i.city, u.city, ''), coalesce(i.district, u.district, ''),
    sum(case
      when u.cell is null then hex_value(i.v)
      when i.lv > u.last_visited
        then greatest(0, hex_value(greatest(i.v, u.visits)) - hex_value(u.visits) * heat(u.last_visited, i.lv))
      else greatest(0, hex_value(i.v) - hex_value(u.visits))
    end)
  from parse_cells(cells) i
  left join user_cells u on u.user_id = me and u.cell = i.cell
  group by 2, 3, 4, 5
  having sum(case
      when u.cell is null then hex_value(i.v)
      when i.lv > u.last_visited
        then greatest(0, hex_value(greatest(i.v, u.visits)) - hex_value(u.visits) * heat(u.last_visited, i.lv))
      else greatest(0, hex_value(i.v) - hex_value(u.visits))
    end) > 0
  on conflict (user_id, day, country, city, district) do update set points = e.points + excluded.points;

  insert into user_cells (user_id, cell, first_visited, last_visited, visits, country, city, district)
  select me, i.cell, i.fv, i.lv, i.v, i.country, i.city, i.district from parse_cells(cells) i
  on conflict (user_id, cell) do update set
    first_visited = least(user_cells.first_visited, excluded.first_visited),
    last_visited = greatest(user_cells.last_visited, excluded.last_visited),
    visits = greatest(user_cells.visits, excluded.visits),
    country = coalesce(excluded.country, user_cells.country),
    city = coalesce(excluded.city, user_cells.city),
    district = coalesce(excluded.district, user_cells.district);
  get diagnostics n = row_count;
  perform award_badges(me);
  if before is not null then perform note_rank_passes(me, before); end if;
  return n;
end $$;

-- Landmark points you earn yourself (leaving one, finding one). Points made
-- at this moment count in full (heat is 1), so your score just before is
-- your score now minus them. Points for your landmark being found or upvoted
-- come from someone else's doing, so they don't count as passing anyone.
create or replace function public.landmark_points_rank()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if has_friends(new.user_id) then
    perform note_rank_passes(new.user_id, score_now(new.user_id, null) - new.points);
  end if;
  return null;
end $$;
drop trigger if exists landmark_points_rank on public.landmark_points;
create trigger landmark_points_rank after insert on public.landmark_points
  for each row when (new.reason in ('left', 'found')) execute function public.landmark_points_rank();

create or replace function public.checkins_rank()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  pts int := checkin_points(new.kind, new.met_with);
begin
  if pts > 0 and has_friends(new.user_id) then
    perform note_rank_passes(new.user_id, score_now(new.user_id, null) - pts);
  end if;
  return null;
end $$;
drop trigger if exists checkins_rank on public.checkins;
create trigger checkins_rank after insert on public.checkins
  for each row execute function public.checkins_rank();

-- ---------- reading them ----------

-- Friends who passed you, newest first, before `before`. Only people who are
-- still your friends (not blocked, not banned).
create or replace function public.my_rank_passes(before timestamptz, lim int default 20)
returns table (id bigint, by_user uuid, username text, display_name text, created_at timestamptz, seen boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Not signed in'; end if;
  return query
    select r.id, r.by_user, p.username, p.display_name, r.created_at, r.seen_at is not null
    from rank_passes r
    join profiles p on p.id = r.by_user
    where r.user_id = me and r.created_at < before
      and are_friends(me, r.by_user) and not blocked_between(me, r.by_user) and not user_banned(r.by_user)
    order by r.created_at desc, r.id desc
    limit least(greatest(coalesce(lim, 20), 1), 50);
end $$;

-- Marks your passes up to `upto` as seen (notified).
create or replace function public.mark_rank_passes_seen(upto bigint)
returns void language sql security definer set search_path = public as $$
  update rank_passes set seen_at = now()
  where user_id = auth.uid() and id <= upto and seen_at is null
$$;

-- ---------- privileges ----------

revoke execute on function public.has_friends(uuid), public.note_rank_passes(uuid, numeric),
  public.landmark_points_rank(), public.checkins_rank()
  from public, anon, authenticated;
revoke execute on function public.sync_cells(jsonb, jsonb), public.my_rank_passes(timestamptz, int),
  public.mark_rank_passes_seen(bigint) from public, anon;
grant execute on function public.sync_cells(jsonb, jsonb), public.my_rank_passes(timestamptz, int),
  public.mark_rank_passes_seen(bigint) to authenticated;
