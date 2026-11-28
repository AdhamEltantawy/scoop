-- Admins: place landmarks by hand.
--
-- An admin can turn on Admin mode in the app's Settings and tap anywhere on
-- the map to leave a landmark on that hex, without standing in it (the
-- stand-in-the-hex check is the app's; the server has accepted any hex since
-- 20261116120000_landmarks_anywhere). Their landmarks are ordinary landmarks
-- from their own account: friends see their name, and they earn the usual
-- points. The only difference: admins aren't held to landmark_limit() or
-- landmark_per_hex_limit().
--
-- Admins are added and removed from the SQL editor (nobody can from the app):
--   insert into public.admins (user_id) select id from auth.users where email = 'you@example.com';
--   delete from public.admins where user_id = (select id from auth.users where email = 'you@example.com');
--
-- Safe to run again.

create table if not exists public.admins (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  added_at timestamptz not null default now()
);

alter table public.admins enable row level security;
-- No policies: only the functions below read it.
revoke all on public.admins from public, anon, authenticated;

create or replace function public.is_admin(uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select uid is not null and exists (select 1 from admins a where a.user_id = uid)
$$;

-- Whether you're an admin: the app shows Admin mode in Settings if so.
create or replace function public.am_i_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select is_admin(auth.uid())
$$;

-- As in 20261116120000_landmarks_anywhere, but admins skip the limits.
create or replace function public.landmarks_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now();
  new.title := btrim(new.title);
  new.note := nullif(btrim(new.note), '');
  if is_admin(new.user_id) then
    return new;
  end if;
  if (select count(*) from landmarks where user_id = new.user_id) >= landmark_limit() then
    raise exception 'You have % landmarks out already. Remove one to leave another', landmark_limit() using errcode = 'P0001';
  end if;
  if (select count(*) from landmarks where user_id = new.user_id and cell = new.cell) >= landmark_per_hex_limit() then
    raise exception 'You have % landmarks on this hex already', landmark_per_hex_limit() using errcode = 'P0001';
  end if;
  return new;
end $$;

revoke execute on function public.is_admin(uuid) from public, anon, authenticated;
revoke execute on function public.am_i_admin() from public, anon;
grant execute on function public.am_i_admin() to authenticated;
