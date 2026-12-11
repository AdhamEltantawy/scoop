-- Error reports. Runs after moderation_test.sql (scripts/test-db.sh), with eve
-- and finn from there, and the test.ok / test.throws helpers.

\set ON_ERROR_STOP 1
set client_min_messages = warning;
\set eve 00000000-0000-0000-0000-0000000000e1
\set finn 00000000-0000-0000-0000-0000000000f1

reset role;
delete from public.client_errors;

-- ---------- the app can only add, never read ----------
set role anon;
select test.throws($$ select * from public.client_errors $$, 'reports can''t be read from the app');
select test.throws($$ insert into public.client_errors (device, kind, message, platform)
  values ('device-123', 'error', 'x', 'web') $$, 'or written straight into the table');
select test.throws($$ select public.strip_coords('1.23456') $$, 'the helper isn''t callable from the app');

-- ---------- reporting ----------
select public.report_error('error', 'TypeError: x is undefined', 'device-aaaa', 'at app.js:10', '1.0.131', 'android');
set role authenticated;
select set_config('request.jwt.claim.sub', :'eve', false);
select public.report_error('sync', 'Sync failed near 30.0444123, 31.2357456', 'device-bbbb', null, '1.0.131', 'android');
select set_config('request.jwt.claim.sub', '', false);
reset role;

select test.ok((select user_id is null and platform = 'android' and app_version = '1.0.131'
  from public.client_errors where device = 'device-aaaa'), 'signed out: no account, with platform and version');
set role anon;
select public.report_error('error', 'from an iPhone', 'device-iiii', null, '1.0.3', 'ios');
reset role;
select test.ok((select platform = 'ios' from public.client_errors where device = 'device-iiii'), 'iPhone reports say so');
select test.ok((select user_id = :'eve'::uuid from public.client_errors where device = 'device-bbbb'),
  'signed in: the report says whose');
select test.ok((select message = 'Sync failed near …, …' from public.client_errors where device = 'device-bbbb'),
  'coordinates are stripped');

-- ---------- what's ignored ----------
set role anon;
select public.report_error('crash', 'unknown kind', 'device-cccc');
select public.report_error('error', '   ', 'device-cccc');
select public.report_error('error', 'no device', 'short');
select public.report_error('error', 'odd platform', 'device-dddd', null, null, 'windows');
reset role;
select test.ok(not exists (select 1 from public.client_errors where device in ('device-cccc', 'short')),
  'unknown kinds, empty messages and missing devices are dropped');
select test.ok((select platform = 'web' from public.client_errors where device = 'device-dddd'),
  'an unknown platform counts as web');

set role anon;
select public.report_error('error', repeat('m', 900), 'device-eeee', repeat('s', 9000), repeat('v', 99));
reset role;
select test.ok((select char_length(message) = 500 and char_length(stack) = 4000 and char_length(app_version) = 40
  from public.client_errors where device = 'device-eeee'), 'long fields are cut short, not refused');

-- ---------- limits ----------
set role anon;
select public.report_error('error', 'again ' || i, 'device-ffff') from generate_series(1, 25) i;
reset role;
select test.ok((select count(*) = 20 from public.client_errors where device = 'device-ffff'), '20 a day from one device');

set role authenticated;
select set_config('request.jwt.claim.sub', :'finn', false);
select public.report_error('error', 'finn ' || i, 'device-g' || lpad(i::text, 7, '0')) from generate_series(1, 25) i;
select set_config('request.jwt.claim.sub', '', false);
reset role;
select test.ok((select count(*) = 20 from public.client_errors where user_id = :'finn'::uuid),
  '20 a day from one account, whatever the device');

-- ---------- old reports go ----------
update public.client_errors set created_at = now() - interval '31 days' where device = 'device-aaaa';
update public.client_errors set created_at = now() - interval '2 days' where device = 'device-ffff';
set role anon;
select public.report_error('error', 'tidy up', 'device-hhhh');
reset role;
select test.ok(not exists (select 1 from public.client_errors where device = 'device-aaaa'), 'reports older than 30 days are deleted');
select test.ok((select count(*) = 20 from public.client_errors where device = 'device-ffff'), 'newer ones stay');

set role anon;
select public.report_error('error', 'a new day', 'device-ffff');
reset role;
select test.ok((select count(*) = 21 from public.client_errors where device = 'device-ffff'), 'the daily limit is a rolling day');

delete from public.client_errors;
\echo 'All client error tests passed'
