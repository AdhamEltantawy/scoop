-- Profiles. Runs after moderation_test.sql (scripts/test-db.sh), with its own
-- people, and the test.ok / test.throws / test.as_ / test.id helpers from the
-- earlier files (test.as_ and test.id read this file's `who`).
--   kim  the profile           lea  kim's friend
--   max  a stranger            ned  blocks kim
--   oli, pam, quin  report kim

\set ON_ERROR_STOP 1
set client_min_messages = warning;

reset role;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000001a1', 'kim@example.com'),
  ('00000000-0000-0000-0000-0000000001a2', 'lea@example.com'),
  ('00000000-0000-0000-0000-0000000001a3', 'max@example.com'),
  ('00000000-0000-0000-0000-0000000001a4', 'ned@example.com'),
  ('00000000-0000-0000-0000-0000000001a5', 'oli@example.com'),
  ('00000000-0000-0000-0000-0000000001a6', 'pam@example.com'),
  ('00000000-0000-0000-0000-0000000001a7', 'quin@example.com');
create temp table who (name text primary key, id uuid);
insert into who select split_part(email, '@', 1), id from auth.users where id::text like '00000000-0000-0000-0000-0000000001a%';
grant select on who to authenticated;
insert into public.profiles (id, username, display_name) select id, name, initcap(name) from who;

-- Kim: two hexes in Zamalek, one in Maadi (Egypt, Cairo), a walk and a badge.
insert into public.user_cells (user_id, cell, first_visited, last_visited, visits, country, city, district) values
  (test.id('kim'), '8a3e6281ba1ffff', now() - interval '20 days', now(), 4, 'r1', 'r2', 'r10'),
  (test.id('kim'), '8a3e6281ba17fff', now() - interval '20 days', now(), 4, 'r1', 'r2', 'r10'),
  (test.id('kim'), '8a3e628c24cffff', now() - interval '5 days', now() - interval '5 days', 1, 'r1', 'r2', 'r20');
insert into public.walks (user_id, started_at, ended_at, km, new_cells) values
  (test.id('kim'), now() - interval '2 hours', now() - interval '1 hour', 2.5, 3);
insert into public.badges (user_id, badge_key) values (test.id('kim'), 'first_walk') on conflict do nothing;
insert into public.friendships (requester, addressee, status, expires_at)
  values (test.id('kim'), test.id('lea'), 'accepted', now() + interval '30 days');

set role authenticated;

-- ---------- private (the default) ----------
select test.as_('lea');
create temp table seen as select * from public.profile_of(test.id('kim'));
select test.ok((select count(*) from seen) = 1, 'a friend sees the profile');
select test.ok((select is_friend and not is_me and not public_profile and username = 'kim' from seen), 'as a friend');
select test.ok((select district_name = 'Zamalek' and km = 2.5 and walks = 1 and hexes = 3 and best_streak = 1 from seen),
  'with home district, km and walks');
select test.ok((select countries = 1 and cities = 1 and districts = 2 from seen), 'and place counts');
select test.ok((select country_list = '[{"id": "r1", "name": "Egypt"}]'::jsonb from seen), 'and which countries');
select test.ok((select badges -> 0 ->> 'key' = 'first_walk' and jsonb_array_length(badges) = 1 from seen), 'and badges');
drop table seen;

select test.as_('max');
select test.ok(not exists (select 1 from public.profile_of(test.id('kim'))), 'a private profile shows nothing to a stranger');
select test.ok(not exists (select 1 from public.profile_of('00000000-0000-0000-0000-0000000009ff')),
  'the same as someone who doesn''t exist');
update public.profiles set public_profile = true where id = test.id('kim');
reset role;
select test.ok(not (select public_profile from public.profiles where id = test.id('kim')), 'nobody else can make it public');
set role authenticated;
select test.as_('max');
select test.ok(not exists (select 1 from public.area_leaderboard('r10') where username = 'kim')
    and exists (select 1 from public.area_leaderboard('r10') where user_id is null),
  'a private profile is an Explorer on area boards');
select test.throws($$ select public.report_person(test.id('kim'), 'name') $$, 'nor can a stranger report a private profile');
select test.throws($$ select * from public.add_friend(test.id('kim')) $$, 'nor add a private profile as a friend');

-- ---------- public ----------
select test.as_('kim');
update public.profiles set public_profile = true where id = auth.uid();
select test.ok((select public_profile from public.profiles where id = auth.uid()), 'you can make your own profile public');
create temp table own as select * from public.profile_of(auth.uid());
create temp table own_places as select * from public.my_places();
select test.ok((select is_me and not is_friend and district_name = 'Zamalek' from own), 'you see your own profile in full');
select test.ok((select countries from own) = (select count(*) from own_places where kind = 'country')
    and (select cities from own) = (select count(*) from own_places where kind = 'city')
    and (select districts from own) = (select count(*) from own_places where kind = 'district'),
  'its counts match your places');
drop table own;
drop table own_places;

select test.as_('max');
create temp table seen as select * from public.profile_of(test.id('kim'));
select test.ok((select count(*) from seen) = 1, 'a public profile shows to a stranger');
select test.ok((select not is_friend and public_profile and hexes = 3 and best_streak = 1 and score > 0 from seen),
  'with score, hexes and best streak');
select test.ok((select district_name is null and km is null and walks is null from seen),
  'but not their district, km or walks');
select test.ok((select countries = 1 and districts = 2 and country_list -> 0 ->> 'name' = 'Egypt'
    and jsonb_array_length(badges) = 1 from seen), 'counts, countries and badges');
drop table seen;
select test.ok((select user_id = test.id('kim') from public.area_leaderboard('r10') where username = 'kim'),
  'a public profile has a name on area boards');
select test.ok((select count(*) from public.area_leaderboard(null) where username = 'kim') = 1, 'and the Everyone board');

-- ---------- adding a friend from a profile ----------
select test.ok((select request is null from public.profile_of(test.id('kim'))), 'no request yet');
select test.ok((select status = 'pending' and username = 'kim' from public.add_friend(test.id('kim'))),
  'a stranger can ask to be friends with a public profile');
select test.ok((select request = 'sent' and not is_friend from public.profile_of(test.id('kim'))), 'and sees the request is sent');
select test.ok((select status = 'pending' from public.add_friend(test.id('kim'))), 'asking again changes nothing');
reset role;
select test.ok((select count(*) from public.friendships where requester = test.id('max') and addressee = test.id('kim')
    and status = 'pending') = 1, 'one request');
set role authenticated;
select test.as_('kim');
select test.throws($$ select * from public.add_friend(auth.uid()) $$, 'not yourself');
select public.respond_friend_request(test.id('max'), false);
select test.as_('max');
select test.ok((select request is null and not is_friend from public.profile_of(test.id('kim'))), 'a declined request is gone');
reset role;
insert into public.friendships (requester, addressee)
  select test.id('max'), p.id from public.profiles p
  where p.id not in (test.id('max'), test.id('kim')) order by p.username limit 10;
select test.ok((select count(*) from public.friendships where requester = test.id('max')) = 10, '(ten requests waiting)');
set role authenticated;
select test.as_('max');
select test.throws($$ select * from public.add_friend(test.id('kim')) $$, 'at most 10 requests waiting at once');
reset role;
delete from public.friendships where requester = test.id('max');
set role authenticated;
select test.as_('max');

-- ---------- blocks ----------
select test.as_('ned');
update public.profiles set public_profile = true where id = auth.uid();
select test.as_('kim');
select test.ok(exists (select 1 from public.profile_of(test.id('ned'))), 'before a block, public profiles show');
select test.as_('ned');
select public.block_person(test.id('kim'));
select test.ok(not exists (select 1 from public.profile_of(test.id('kim'))), 'the blocker can''t see the blocked');
select test.ok(not exists (select 1 from public.area_leaderboard('r10') where username = 'kim'),
  'nor see their name on the boards');
select test.as_('kim');
select test.ok(not exists (select 1 from public.profile_of(test.id('ned'))), 'nor the other way round');

-- ---------- held back after reports ----------
reset role;
insert into public.reports (reporter, kind, subject, reason, content)
  select id, 'person', test.id('kim'), 'name', '@kim' from who where name in ('oli', 'pam', 'quin');
set role authenticated;
select test.as_('max');
select test.ok(not exists (select 1 from public.profile_of(test.id('kim'))), 'a held profile hides from strangers');
select test.ok(not exists (select 1 from public.area_leaderboard('r10') where username = 'kim'), 'and from the boards');
select test.as_('lea');
select test.ok(exists (select 1 from public.profile_of(test.id('kim'))), 'but not from friends');
reset role;
update public.reports set status = 'kept', resolved_at = now() where subject = test.id('kim');
set role authenticated;
select test.as_('max');
select test.ok(exists (select 1 from public.profile_of(test.id('kim'))), 'it shows again once the reports are closed');
select test.ok(public.report_person(test.id('kim'), 'name'), 'a stranger can report a public profile');

-- ---------- banned ----------
reset role;
update auth.users set banned_until = 'infinity' where id = test.id('kim');
set role authenticated;
select test.as_('lea');
select test.ok(not exists (select 1 from public.profile_of(test.id('kim'))), 'a banned profile hides even from friends');
select test.as_('max');
select test.ok(not exists (select 1 from public.area_leaderboard('r10') where username = 'kim'), 'and from the boards');
reset role;
update auth.users set banned_until = null where id = test.id('kim');

-- ---------- private again, and anon ----------
set role authenticated;
select test.as_('kim');
update public.profiles set public_profile = false where id = auth.uid();
select test.as_('max');
select test.ok(not exists (select 1 from public.profile_of(test.id('kim'))), 'turning it off hides it again');
select test.throws($$ select public.place_counts(test.id('kim')) $$, 'place counts are internal');
select test.throws($$ select public.profile_visible(auth.uid(), test.id('kim')) $$, 'so is visibility');

reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.throws($$ select * from public.profile_of('00000000-0000-0000-0000-0000000001a1') $$, 'anon can''t open profiles');
reset role;

\echo 'All profile tests passed'
