-- Friends passing you (20261201000000_rank_passes.sql). Runs after
-- profile_test.sql (scripts/test-db.sh), with its own people, and the
-- test.ok / test.throws / test.as_ / test.id / test.ms helpers from the
-- earlier files (test.as_ and test.id read this file's `who`).
--   ray  walks and passes people     sue, uma, vic  ray's friends
--   tom  not ray's friend            (uma has no points)

\set ON_ERROR_STOP 1
set client_min_messages = warning;

reset role;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000002a1', 'ray@example.com'),
  ('00000000-0000-0000-0000-0000000002a2', 'sue@example.com'),
  ('00000000-0000-0000-0000-0000000002a3', 'tom@example.com'),
  ('00000000-0000-0000-0000-0000000002a4', 'uma@example.com'),
  ('00000000-0000-0000-0000-0000000002a5', 'vic@example.com');
create temp table who (name text primary key, id uuid);
insert into who select split_part(email, '@', 1), id from auth.users where id::text like '00000000-0000-0000-0000-0000000002a%';
grant select on who to authenticated;
insert into public.profiles (id, username, display_name) select id, name, initcap(name) from who;
insert into public.friendships (requester, addressee, status, expires_at)
  select test.id('ray'), id, 'accepted', now() + interval '30 days' from who where name in ('sue', 'uma', 'vic');

-- Street hexes around Zamalek; each visited once just now is worth 1 point.
create temp table hexes (n int primary key, cell text);
insert into hexes values
  (1, '8a3e6281ba1ffff'), (2, '8a3e6281ba17fff'), (3, '8a3e6281baaffff'), (4, '8a3e6281baf7fff'),
  (5, '8a3e6281bae7fff'), (6, '8a3e6281ba0ffff'), (7, '8a3e6281ba07fff'), (8, '8a3e6281ba37fff'),
  (9, '8a3e6281bb8ffff'), (10, '8a3e6281baa7fff');
grant select on hexes to authenticated;
create function test.give(person text, k int) returns void language sql as $$
  insert into public.user_cells (user_id, cell, first_visited, last_visited, visits)
  select test.id(person), h.cell, now(), now(), 1 from hexes h where h.n <= k
  on conflict (user_id, cell) do nothing
$$;
create function test.walk(lo int, hi int) returns int language sql as $$
  select public.sync_cells(jsonb_agg(jsonb_build_object('c', h.cell, 't', test.ms(), 'a', '["r1","r2","r10"]'::jsonb)))
  from hexes h where h.n between lo and hi
$$;
grant execute on function test.walk(int, int) to authenticated;
create function test.passes(person text) returns bigint language sql stable as $$
  select count(*) from public.rank_passes where user_id = test.id(person)
$$;

select test.give('sue', 3);
select test.give('tom', 3);
select test.give('vic', 10);

-- ---------- passing on an upload ----------
set role authenticated;
select test.as_('ray');
select test.walk(1, 2);
reset role;
select test.ok(not exists (select 1 from public.rank_passes), 'still behind: nobody passed');

set role authenticated;
select test.as_('ray');
select test.walk(3, 4);
reset role;
select test.ok(test.passes('sue') = 1 and (select by_user = test.id('ray') and score = 3 and by_score = 4
    from public.rank_passes where user_id = test.id('sue')), 'passing a friend is noted');
select test.ok(test.passes('tom') = 0, 'not someone who isn''t a friend');
select test.ok(test.passes('uma') = 0, 'nor a friend with no points');
select test.ok(test.passes('vic') = 0, 'nor a friend still ahead');

-- Sue pulls ahead again and Ray passes her again the same day: one alert.
select test.give('sue', 6);
set role authenticated;
select test.as_('ray');
select test.walk(5, 7);
reset role;
select test.ok(test.passes('sue') = 1, 'at most one alert per pair every 12 hours');

set role authenticated;
select test.as_('ray');
select test.walk(1, 1);
reset role;
select test.ok((select count(*) from public.rank_passes) = 1, 'an upload with no new points passes nobody');

-- ---------- passing with a check-in ----------
-- Ray has 7; Vic drops to 8; a coffee (2 points) takes Ray to 9.
delete from public.user_cells where user_id = test.id('vic') and cell in (select cell from hexes where n > 8);
set role authenticated;
select test.as_('ray');
insert into public.checkins (cell, kind) values ('8a3e6281ba1ffff', 'coffee');
reset role;
select test.ok(test.passes('vic') = 1, 'a check-in that passes a friend is noted');

-- ---------- reading them ----------
set role authenticated;
select test.as_('sue');
select test.ok((select count(*) = 1 and bool_and(by_user = test.id('ray') and username = 'ray' and not seen)
    from public.my_rank_passes(now() + interval '1 minute')), 'you see who passed you');
select public.mark_rank_passes_seen((select max(id) from public.my_rank_passes(now() + interval '1 minute')));
select test.ok((select bool_and(seen) from public.my_rank_passes(now() + interval '1 minute')), 'and can mark them seen');
select test.ok(not exists (select 1 from public.my_rank_passes(now() - interval '1 hour')), 'paged by time');
select test.as_('ray');
select test.ok(not exists (select 1 from public.my_rank_passes(now() + interval '1 minute')), 'not other people''s');
select public.mark_rank_passes_seen(999999999);
reset role;
select test.ok((select seen_at is null from public.rank_passes where user_id = test.id('vic')), 'nor mark theirs seen');
set role authenticated;
select test.throws($$ select * from public.rank_passes $$, 'the table isn''t readable');
select test.throws($$ select public.note_rank_passes(auth.uid(), 0) $$, 'nor can anyone note a pass');

reset role;
delete from public.friendships where (requester = test.id('ray') and addressee = test.id('sue'));
set role authenticated;
select test.as_('sue');
select test.ok(not exists (select 1 from public.my_rank_passes(now() + interval '1 minute')),
  'once you''re not friends, their passes are gone');

reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.throws($$ select * from public.my_rank_passes(now()) $$, 'anon has no passes');
reset role;

\echo 'All rank pass tests passed'
