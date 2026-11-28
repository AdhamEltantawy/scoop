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
-- From a profile you can see you can send a friend request (add_friend), as
-- with an invite code; they accept or decline it in their Friends tab.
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
-- request: 'sent' or 'received' while a friend request between you is open.
drop function if exists public.profile_of(uuid);
create function public.profile_of(target uuid)
returns table (user_id uuid, username text, display_name text, joined timestamptz,
  is_me boolean, is_friend boolean, public_profile boolean, request text,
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
      (select case when f.requester = me then 'sent' else 'received' end from friendships f
        where f.status = 'pending'
          and ((f.requester = me and f.addressee = p.id) or (f.requester = p.id and f.addressee = me))),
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

-- ---------- friend requests ----------

-- Asks `other` to be `me`'s friend: what send_friend_request did with the
-- person an invite code named. If they already asked you, you're now
-- friends; if you were friends and it lapsed (or is about to), this renews.
-- Returns 'pending', 'accepted' or 'renewing'.
create or replace function public.befriend(me uuid, other uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  f friendships;
  has_row boolean;
begin
  select * into f from friendships x
    where (x.requester = me and x.addressee = other) or (x.requester = other and x.addressee = me);
  has_row := found;
  if has_row and f.status = 'accepted' and f.expires_at < now() - interval '30 days' then
    -- Lapsed too long ago: start over.
    delete from friendships x where x.requester = f.requester and x.addressee = f.addressee;
    has_row := false;
  end if;
  if not has_row then
    insert into friendships (requester, addressee) values (me, other);
    return 'pending';
  elsif f.status = 'pending' and f.requester = other then
    update friendships x set status = 'accepted', expires_at = now() + interval '30 days'
      where x.requester = other and x.addressee = me;
    return 'accepted';
  elsif f.status = 'pending' then
    return 'pending';
  elsif f.expires_at > now() + interval '7 days' then
    return 'accepted';
  end if;
  return case when (select r.renewed from renew_friendship(other) r) then 'accepted' else 'renewing' end;
end $$;

-- As in 20261031000000, by way of befriend().
create or replace function public.send_friend_request(code text)
returns table (id uuid, username text, display_name text, status text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  other uuid;
  st text;
begin
  if me is null then raise exception 'Not signed in'; end if;
  select p.id into other from profiles p where p.invite_code = upper(trim(code));
  if other is null then raise exception 'No one has that invite code' using errcode = 'P0001'; end if;
  if other = me then raise exception 'That''s your own code' using errcode = 'P0001'; end if;
  st := befriend(me, other);
  return query select p.id, p.username, p.display_name, st from profiles p where p.id = other;
end $$;

-- Add someone whose profile you can see. At most 10 requests of yours can
-- be waiting at once, so a public profile isn't a way to spam everyone.
create or replace function public.add_friend(target uuid)
returns table (id uuid, username text, display_name text, status text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  st text;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if target = me then raise exception 'That''s you' using errcode = 'P0001'; end if;
  if not profile_visible(me, target) then
    raise exception 'You can only add people whose profile you can see' using errcode = 'P0001';
  end if;
  if not exists (select 1 from friendships f
      where (f.requester = me and f.addressee = target) or (f.requester = target and f.addressee = me))
    and (select count(*) from friendships f where f.requester = me and f.status = 'pending') >= 10 then
    raise exception 'You have 10 friend requests waiting. Wait for some answers first' using errcode = 'P0001';
  end if;
  st := befriend(me, target);
  return query select p.id, p.username, p.display_name, st from profiles p where p.id = target;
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
  public.shown_by_name(uuid, uuid), public.place_counts(uuid), public.knows(uuid, uuid),
  public.befriend(uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.profile_of(uuid), public.area_leaderboard(text, text),
  public.send_friend_request(text), public.add_friend(uuid) from public, anon;
grant execute on function public.profile_of(uuid), public.area_leaderboard(text, text),
  public.send_friend_request(text), public.add_friend(uuid) to authenticated;
