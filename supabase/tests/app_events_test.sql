-- App events. Runs after client_errors_test.sql (scripts/test-db.sh), with eve
-- and finn from moderation_test.sql, and the test.ok / test.throws helpers.

\set ON_ERROR_STOP 1
set client_min_messages = warning;
\set eve 00000000-0000-0000-0000-0000000000e1
\set finn 00000000-0000-0000-0000-0000000000f1

reset role;
delete from public.app_events;

-- ---------- the app can only add, never read ----------
set role anon;
select test.throws($$ select * from public.app_events $$, 'events can''t be read from the app');
select test.throws($$ insert into public.app_events (at, device, name, platform)
  values (now(), 'device-123', 'x_y', 'web') $$, 'or written straight into the table');
select test.throws($$ select public.clean_event_props('{}') $$, 'the helper isn''t callable from the app');

-- ---------- logging ----------
select test.ok(public.log_events(
  jsonb_build_array(
    jsonb_build_object('name', 'install', 'at', (extract(epoch from now() - interval '2 hours') * 1000)::bigint, 'session', 'sess-aaaa'),
    jsonb_build_object('name', 'card_shown', 'session', 'sess-aaaa', 'props', jsonb_build_object('card', 'loop'))),
  'device-aaaa', '1.0.150', 'android') = 2, 'a batch is stored, and the count returned');

set role authenticated;
select set_config('request.jwt.claim.sub', :'eve', false);
select public.log_events('[{"name": "walk_start", "session": "sess-bbbb", "props": {"from": "card", "card": "loop", "guided": true, "loop_min": 20}}]',
  'device-bbbb', '1.0.150', 'android');
select set_config('request.jwt.claim.sub', '', false);
reset role;

select test.ok((select user_id is null and platform = 'android' and app_version = '1.0.150' and session = 'sess-aaaa'
  from public.app_events where device = 'device-aaaa' and name = 'install'), 'signed out: no account, with platform, version and session');
set role anon;
select public.log_events('[{"name": "install"}]', 'device-iiii', '1.0.3', 'ios');
reset role;
select test.ok((select platform = 'ios' from public.app_events where device = 'device-iiii'), 'iPhone events say so');
select test.ok((select at between now() - interval '2 hours 1 minute' and now() - interval '119 minutes'
  from public.app_events where device = 'device-aaaa' and name = 'install'), 'the phone''s time is kept');
select test.ok((select at > now() - interval '1 minute' from public.app_events where name = 'card_shown'),
  'no time given: now');
select test.ok((select user_id = :'eve'::uuid and props = '{"from": "card", "card": "loop", "guided": true, "loop_min": 20}'::jsonb
  from public.app_events where device = 'device-bbbb'), 'signed in: the event says whose, props as sent');

-- ---------- props are cleaned ----------
set role anon;
select public.log_events(jsonb_build_array(jsonb_build_object('name', 'odd_props', 'props', jsonb_build_object(
  'lat', 30.0444123, 'km', 1.25, 'note', 'near 30.0444123, 31.2357456', 'long', repeat('x', 200),
  'nested', jsonb_build_object('a', 1), 'list', jsonb_build_array(1), 'BadKey', true, 'nothing', null,
  'huge', 1e12))), 'device-cccc');
reset role;
select test.ok((select props = jsonb_build_object('km', 1.25, 'note', 'near …, …', 'long', repeat('x', 80))
  from public.app_events where device = 'device-cccc'),
  'coordinates, nested values, nulls, odd keys and huge numbers are left out; strings cut and stripped');

set role anon;
select public.log_events(jsonb_build_array(jsonb_build_object('name', 'many_props', 'props',
  (select jsonb_object_agg('k' || chr(96 + i), i) from generate_series(1, 20) i))), 'device-cccc');
reset role;
select test.ok((select (select count(*) from jsonb_object_keys(props)) = 12 from public.app_events where name = 'many_props'),
  'at most 12 props');

-- ---------- what's ignored ----------
set role anon;
select test.ok(public.log_events('[{"name": "Bad Name"}, {"name": "x"}, {"props": {}}, "walk_start", {"name": "ok_one"}]', 'device-dddd') = 1,
  'bad names, missing names and non-objects are dropped');
select test.ok(public.log_events('{"name": "walk_start"}', 'device-dddd') = 0, 'events must be a list');
select test.ok(public.log_events('[{"name": "walk_start"}]', 'short') = 0, 'and come with a device');
select public.log_events('[{"name": "odd_platform"}]', 'device-eeee', repeat('v', 99), 'windows');
select public.log_events(jsonb_build_array(
  jsonb_build_object('name', 'old_clock', 'at', (extract(epoch from now() - interval '30 days') * 1000)::bigint),
  jsonb_build_object('name', 'future_clock', 'at', (extract(epoch from now() + interval '1 day') * 1000)::bigint),
  jsonb_build_object('name', 'odd_session', 'session', 'short')), 'device-eeee');
reset role;
select test.ok((select platform = 'web' and char_length(app_version) = 40 from public.app_events where name = 'odd_platform'),
  'an unknown platform counts as web; long versions are cut');
select test.ok((select bool_and(at > now() - interval '1 minute') from public.app_events where name in ('old_clock', 'future_clock')),
  'a phone clock that''s far off becomes now');
select test.ok((select session is null from public.app_events where name = 'odd_session'), 'a bad session is left out');

-- ---------- limits ----------
set role anon;
select test.ok(public.log_events((select jsonb_agg(jsonb_build_object('name', 'burst')) from generate_series(1, 80)), 'device-ffff') = 50,
  '50 a call');
select public.log_events((select jsonb_agg(jsonb_build_object('name', 'burst')) from generate_series(1, 50)), 'device-ffff')
  from generate_series(1, 11);
reset role;
select test.ok((select count(*) = 500 from public.app_events where device = 'device-ffff'), '500 a day from one device');

set role authenticated;
select set_config('request.jwt.claim.sub', :'finn', false);
select public.log_events((select jsonb_agg(jsonb_build_object('name', 'finn')) from generate_series(1, 50)), 'device-g' || lpad(i::text, 7, '0'))
  from generate_series(1, 12) i;
select set_config('request.jwt.claim.sub', '', false);
reset role;
select test.ok((select count(*) = 500 from public.app_events where user_id = :'finn'::uuid),
  '500 a day from one account, whatever the device');

-- ---------- old events go ----------
update public.app_events set created_at = now() - interval '181 days' where device = 'device-aaaa';
update public.app_events set created_at = now() - interval '2 days' where device = 'device-ffff';
set role anon;
select public.log_events('[{"name": "tidy_up"}]', 'device-hhhh');
reset role;
select test.ok(not exists (select 1 from public.app_events where device = 'device-aaaa'), 'events older than 180 days are deleted');
select test.ok((select count(*) = 500 from public.app_events where device = 'device-ffff'), 'newer ones stay');

set role anon;
select test.ok(public.log_events('[{"name": "new_day"}]', 'device-ffff') = 1, 'the daily limit is a rolling day');
reset role;

delete from public.app_events;
\echo 'All app event tests passed'
