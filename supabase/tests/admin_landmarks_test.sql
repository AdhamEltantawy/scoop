-- Admins placing landmarks. Runs after app_gate_test.sql (scripts/test-db.sh),
-- with the test.ok / test.throws helpers from social_test.sql.
--   kim  an admin      lou  everyone else

\set ON_ERROR_STOP 1
set client_min_messages = warning;
\set kim 00000000-0000-0000-0000-0000000000a9
\set lou 00000000-0000-0000-0000-0000000000b9

reset role;
insert into auth.users (id, email) values (:'kim', 'kim@example.com'), (:'lou', 'lou@example.com');
-- The n-th of a run of hexes in one block (n from 0 to 255).
create function test.hex(n int) returns text language sql immutable as $$
  select '8a3e6281b' || lpad(to_hex(n), 2, '0') || 'ffff'
$$;
grant execute on function test.hex(int) to authenticated;

set role authenticated;
select set_config('request.jwt.claim.sub', :'kim', false);
insert into public.profiles (id, username) values (auth.uid(), 'kim');
select set_config('request.jwt.claim.sub', :'lou', false);
insert into public.profiles (id, username) values (auth.uid(), 'lou');

-- ---------- who is an admin ----------
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.throws($$ select public.am_i_admin() $$, 'signed out, you can''t ask');

set role authenticated;
select set_config('request.jwt.claim.sub', :'kim', false);
select test.ok(not public.am_i_admin(), 'nobody is an admin to begin with');
select test.throws($$ insert into public.admins (user_id) values (auth.uid()) $$, 'nobody can make themselves an admin');
select test.throws($$ select * from public.admins $$, 'or see who the admins are');
select test.throws($$ select public.is_admin(auth.uid()) $$, 'is_admin is internal');

reset role;
insert into public.admins (user_id) values (:'kim');
set role authenticated;
select set_config('request.jwt.claim.sub', :'kim', false);
select test.ok(public.am_i_admin(), 'added from the SQL editor, kim is an admin');
select set_config('request.jwt.claim.sub', :'lou', false);
select test.ok(not public.am_i_admin(), 'and lou isn''t');

-- ---------- everyone else keeps the limits ----------
select set_config('request.jwt.claim.sub', :'lou', false);
insert into public.landmarks (cell, kind, title) select test.hex(0), 'view', 'Lou ' || n from generate_series(1, 3) n;
select test.throws($$ insert into public.landmarks (cell, kind, title) values (test.hex(0), 'view', 'Lou 4') $$,
  'three on one hex for everyone else');
insert into public.landmarks (cell, kind, title) select test.hex(n), 'art', 'Lou ' || n from generate_series(1, 22) n;
select test.ok((select count(*) from public.my_landmarks()) = 25, 'lou has 25 out');
select test.throws($$ insert into public.landmarks (cell, kind, title) values (test.hex(99), 'view', 'Lou 26') $$,
  'and no more than 25');

-- ---------- admins don't ----------
select set_config('request.jwt.claim.sub', :'kim', false);
insert into public.landmarks (cell, kind, title, note)
  select test.hex(0), 'history', '  Kim ' || n || ' ', '  ' from generate_series(1, 5) n;
select test.ok((select count(*) from public.my_landmarks() where cell = test.hex(0)) = 5,
  'an admin can leave more than three on one hex');
insert into public.landmarks (cell, kind, title) select test.hex(n), 'gem', 'Kim ' || n from generate_series(1, 25) n;
select test.ok((select count(*) from public.my_landmarks()) = 30,
  'and more than 25 in total');
select test.ok((select title from public.my_landmarks() order by id limit 1) = 'Kim 1'
  and (select note from public.my_landmarks() order by id limit 1) is null,
  'titles and notes are still tidied');
select test.ok((select count(*) from public.my_landmarks()) = 30
  and (select sum(points) from public.my_landmarks()) = 30 * 3,
  'they''re the admin''s own landmarks, with the usual points for leaving them');

select set_config('request.jwt.claim.sub', :'lou', false);
select test.ok((select count(*) from public.landmarks_near(array[public.h3_to_parent(test.hex(0), 7)])
  where title like 'Kim %') = 30, 'and everyone else sees them');

-- ---------- removing an admin ----------
reset role;
delete from public.admins where user_id = :'kim';
set role authenticated;
select set_config('request.jwt.claim.sub', :'kim', false);
select test.ok(not public.am_i_admin(), 'removed, kim is no longer an admin');
select test.throws($$ insert into public.landmarks (cell, kind, title) values (test.hex(200), 'view', 'Kim again') $$,
  'and is held to the limits again');
select set_config('request.jwt.claim.sub', '', false);

\echo 'All admin landmark tests passed'
