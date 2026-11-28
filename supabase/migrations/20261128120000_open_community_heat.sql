-- The community map for people who haven't signed in yet.
--
-- Someone can take their first walk before making an account, and should see
-- how warm the streets around them already are. Signed out, community_heat()
-- answers with the hex, its heat and how many explorers walked it: never
-- `mine` (always false) and never a username. Signed in, nothing changes.
--
-- Safe to run again.

create or replace function public.community_heat(cells8 text[])
returns table (cell text, heat float8, explorers bigint, mine boolean, first_username text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
begin
  if cells8 is null or cardinality(cells8) > 60 then raise exception 'Zoom in to see the community map'; end if;
  return query
    select c.cell,
      round(hex_heat(max(c.last_visited))::numeric, 2)::float8,
      count(*),
      case when me is null then false else coalesce(bool_or(c.user_id = me), false) end,
      case when me is null then null::text else
        (array_agg(p.username order by c.first_visited) filter (where c.user_id = me or are_friends(me, c.user_id)))[1]
      end
    from user_cells c join profiles p on p.id = c.user_id
    where c.cell8 = any (cells8)
    group by c.cell;
end $$;

revoke execute on function public.community_heat(text[]) from public;
grant execute on function public.community_heat(text[]) to anon, authenticated;
