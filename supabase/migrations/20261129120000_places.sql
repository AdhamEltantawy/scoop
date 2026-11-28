-- Places you've explored: every country, city and district you have a hex in.
--
-- Each hex already carries its country, city and district (user_cells), but
-- clients can't read those columns. my_places() returns one row per area with
-- how many of your hexes are in it and when you first and last walked there,
-- plus each city's country and each district's city and country so the app
-- can draw a tree. Hexes nobody has placed yet (no tags at all) come back as
-- a single 'none' row.
--
-- Only ever your own: what friends and other explorers see of this is counts
-- and countries (profile_of, later).
--
-- Safe to run again.

create or replace function public.my_places()
returns table (kind text, id text, name text, country text, city text,
  hexes bigint, first_visited timestamptz, last_visited timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Not signed in'; end if;
  return query
    with mine as (
      select c.country, c.city, c.district, c.first_visited, c.last_visited
      from user_cells c
      where c.user_id = me
    ), places as (
      select 'country'::text as k, m.country as i, null::text as co, null::text as ci,
        count(*) as n, min(m.first_visited) as fv, max(m.last_visited) as lv
      from mine m where m.country is not null
      group by m.country
      union all
      select 'city', m.city, mode() within group (order by m.country), null,
        count(*), min(m.first_visited), max(m.last_visited)
      from mine m where m.city is not null
      group by m.city
      union all
      select 'district', m.district,
        coalesce(min(ap.country), mode() within group (order by m.country)),
        coalesce(min(ap.city), mode() within group (order by m.city)),
        count(*), min(m.first_visited), max(m.last_visited)
      from mine m
      left join area_parents ap on ap.district = m.district
      where m.district is not null
      group by m.district
      union all
      select 'none', null, null, null, count(*), min(m.first_visited), max(m.last_visited)
      from mine m where m.country is null and m.city is null and m.district is null
      having count(*) > 0
    )
    select p.k, p.i, a.name, p.co, p.ci, p.n, p.fv, p.lv
    from places p
    left join areas a on a.id = p.i
    order by array_position(array['country', 'city', 'district', 'none'], p.k), p.n desc, p.i;
end $$;

revoke execute on function public.my_places() from public, anon;
grant execute on function public.my_places() to authenticated;
