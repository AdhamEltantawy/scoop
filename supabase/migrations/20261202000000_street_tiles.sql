-- Streets for suggested loops, kept once for everyone.
--
-- The app plans walking loops on OpenStreetMap streets (routes-core.js). It used to
-- ask the public Overpass servers directly, which are often overloaded (502s and
-- timeouts) and slow. The `streets` edge function now fetches each ~1 km tile once,
-- keeps it here for 30 days and serves it to everyone; it keeps retrying Overpass in
-- the background when the servers are struggling.
--
-- Only the edge function (service role) reads and writes this table: clients never
-- touch it directly. Tiles are fixed 0.01° squares named by their south-west corner,
-- so nothing here says where anyone was.

create table if not exists public.street_tiles (
  tile text primary key check (tile ~ '^-?[0-9]{1,2}\.[0-9]{2},-?[0-9]{1,3}\.[0-9]{2}$'),
  -- [[way id, highway, [node ids], [lat, lng, lat, lng, …]], …]
  ways jsonb,
  fetched_at timestamptz,
  -- Set while a fetch is under way, so two requests never fetch the same tile at once.
  fetching_since timestamptz
);

alter table public.street_tiles enable row level security;
revoke all on public.street_tiles from public, anon, authenticated;

-- Claim tiles for fetching: returns the ones nobody is fetching right now (or whose
-- fetch started over 3 minutes ago and so must have died).
create or replace function public.claim_street_tiles(want text[])
returns setof text
language sql security definer set search_path = public as $$
  insert into street_tiles (tile, fetching_since)
  select t, now() from unnest(want) t
  on conflict (tile) do update set fetching_since = now()
    where street_tiles.fetching_since is null or street_tiles.fetching_since < now() - interval '3 minutes'
  returning tile;
$$;

revoke execute on function public.claim_street_tiles(text[]) from public, anon, authenticated;
grant execute on function public.claim_street_tiles(text[]) to service_role;
