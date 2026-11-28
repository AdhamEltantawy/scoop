-- Profiles friends and other explorers can open.
--
-- Friends always see your profile. Anyone else sees it only if you turn on
-- Public profile (off by default), and then only your name, score, hexes,
-- best streak, badges, how many countries, cities and districts you've
-- explored and which countries: never your map, your walks, your districts or
-- your city names. A public profile also gives your name (instead of
-- "Explorer") on the area and Everyone boards, so people can open it.
--
-- Nobody sees the profile of someone they blocked or who blocked them, or of
-- a banned account; someone with enough open reports is held back from
-- people who aren't their friends until a moderator looks.
--
-- Safe to run again.

alter table public.profiles add column if not exists public_profile boolean not null default false;
grant select (public_profile), insert (public_profile), update (public_profile) on public.profiles to authenticated;

-- Banned by a moderator (moderation.resolve 'ban').
create or replace function public.user_banned(uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select u.banned_until > now() from auth.users u where u.id = uid), false)
$$;

-- Whether `viewer` may open `target`'s profile.
create or replace function public.profile_visible(viewer uuid, target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select viewer is not null and target is not null and exists (select 1 from profiles p where p.id = target) and (
    viewer = target or (
      not blocked_between(viewer, target) and not user_banned(target) and (
        are_friends(viewer, target)
        or (not person_held(target) and exists (select 1 from profiles p where p.id = target and p.public_profile)))))
$$;

-- Whether `target` shows by name on boards for `viewer` who isn't their
-- friend: a public profile they could open.
create or replace function public.shown_by_name(viewer uuid, target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles p where p.id = target and p.public_profile)
    and not blocked_between(viewer, target) and not user_banned(target) and not person_held(target)
$$;

-- How many countries, cities and districts someone has a hex in (the same
-- count as my_places() rows of each kind).
create or replace function public.place_counts(uid uuid)
returns table (countries bigint, cities bigint, districts bigint)
language sql stable security definer set search_path = public as $$
  select count(distinct c.country), count(distinct c.city), count(distinct c.district)
  from user_cells c where c.user_id = uid
$$;

-- Someone's profile, or no row if you can't see it (the same as for someone
-- who doesn't exist). km, walks and home district are for friends only.
create or replace function public.profile_of(target uuid)
returns table (user_id uuid, username text, display_name text, joined timestamptz,
  is_me boolean, is_friend boolean, public_profile boolean,
  score numeric, week numeric, hexes bigint, km numeric, walks bigint, best_streak int,
  district_name text, countries bigint, cities bigint, districts bigint,
  country_list jsonb, badges jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  mine boolean;
  friend boolean;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if not profile_visible(me, target) then return; end if;
  mine := me = target;
  friend := not mine and are_friends(me, target);
  return query
    select p.id, p.username, p.display_name, p.created_at, mine, friend, p.public_profile,
      round(score_now(p.id, null), 2),
      round(score_gained(p.id, period_start('week'), null, null), 2),
      (select count(*) from user_cells c where c.user_id = p.id),
      case when mine or friend then (select coalesce(sum(w.km), 0) from walks w where w.user_id = p.id) end,
      case when mine or friend then (select count(*) from walks w where w.user_id = p.id) end,
      longest_streak(p.id),
      case when mine or friend then (select a.name from areas a where a.id = home_area(p.id, 'district')) end,
      pc.countries, pc.cities, pc.districts,
      coalesce((select jsonb_agg(jsonb_build_object('id', x.country, 'name', a.name) order by x.n desc, x.country)
        from (select c.country, count(*) as n from user_cells c
          where c.user_id = p.id and c.country is not null group by c.country) x
        left join areas a on a.id = x.country), '[]'::jsonb),
      coalesce((select jsonb_agg(jsonb_build_object('key', b.badge_key, 'earned_at', b.earned_at) order by b.earned_at)
        from badges b where b.user_id = p.id), '[]'::jsonb)
    from profiles p
    cross join lateral place_counts(p.id) pc
    where p.id = target;
end $$;

-- Area and Everyone boards: as in 20261104000000, plus the names of people
-- with a public profile (unless blocked, banned or held).
create or replace function public.area_leaderboard(area text, period text default 'now')
returns table (rank bigint, value numeric, total bigint, is_me boolean, is_friend boolean,
  user_id uuid, username text, display_name text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Not signed in'; end if;
  if period not in ('now', 'week', 'month') then raise exception 'Bad leaderboard period'; end if;
  return query
    select r.rank, r.value, r.total, r.user_id = me, f.yes,
      case when n.named then r.user_id end,
      case when n.named then p.username end,
      case when n.named then p.display_name end
    from ranking(area, period_start(period), null) r
    join profiles p on p.id = r.user_id
    cross join lateral (select are_friends(me, r.user_id) as yes) f
    cross join lateral (select r.user_id = me or f.yes or (p.public_profile and shown_by_name(me, r.user_id)) as named) n
    where r.rank <= 50 or r.user_id = me
    order by r.rank, (r.user_id = me) desc;
end $$;

-- You can report someone whose public profile you can see, as well as people
-- you know through Scoop (20261121000000).
create or replace function public.knows(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from friendships f
      where (f.requester = a and f.addressee = b) or (f.requester = b and f.addressee = a))
    or exists (select 1 from circle_members x join circle_members y on y.circle_id = x.circle_id
      where x.user_id = a and y.user_id = b)
    or exists (select 1 from session_people p join session_people q on q.session_id = p.session_id
      where p.user_id = a and q.user_id = b)
    or exists (select 1 from session_people p join circle_sessions s on s.id = p.session_id
      join circle_members m on m.circle_id = s.circle_id
      where (p.user_id = b and m.user_id = a) or (p.user_id = a and m.user_id = b))
    or exists (select 1 from blocks x where x.blocker = a and x.blocked = b)
    or exists (select 1 from profiles p where p.id = b and p.public_profile)
$$;

-- ---------- privileges ----------

revoke execute on function public.user_banned(uuid), public.profile_visible(uuid, uuid),
  public.shown_by_name(uuid, uuid), public.place_counts(uuid), public.knows(uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.profile_of(uuid), public.area_leaderboard(text, text) from public, anon;
grant execute on function public.profile_of(uuid), public.area_leaderboard(text, text) to authenticated;
