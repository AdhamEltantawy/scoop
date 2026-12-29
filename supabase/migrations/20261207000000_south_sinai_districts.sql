-- Scoop's own districts in South Sinai, where OSM has nothing below the
-- governorate (Dahab showed only as "South Sinai"): the towns along the two
-- gulfs, and Saint Catherine.
--
-- As in 20261128000000_more_districts.sql: names are set here only, and each
-- district borrows Egypt r1473947 and South Sinai r3060793 as parents until
-- its own OSM answer replaces them. Phones re-upload any hex whose district
-- changed.
--
-- Safe to run again.

insert into public.areas (id, kind, name, level) values
  ('r3060793', 'city', 'South Sinai', 4)
on conflict (id) do nothing;

insert into public.areas (id, kind, name, level) values
  ('r900000000035', 'district', 'Sharm El Sheikh', 10),
  ('r900000000036', 'district', 'Dahab', 10),
  ('r900000000037', 'district', 'Nuweiba', 10),
  ('r900000000038', 'district', 'Taba', 10),
  ('r900000000039', 'district', 'Saint Catherine', 10),
  ('r900000000040', 'district', 'El Tor', 10),
  ('r900000000041', 'district', 'Abu Rudeis', 10),
  ('r900000000042', 'district', 'Abu Zenima', 10),
  ('r900000000043', 'district', 'Ras Sedr', 10)
on conflict (id) do update set kind = excluded.kind, name = excluded.name, level = excluded.level;

insert into public.own_district_regions (district, region) values
  ('r900000000035', 'southsinai'), ('r900000000036', 'southsinai'), ('r900000000037', 'southsinai'),
  ('r900000000038', 'southsinai'), ('r900000000039', 'southsinai'), ('r900000000040', 'southsinai'),
  ('r900000000041', 'southsinai'), ('r900000000042', 'southsinai'), ('r900000000043', 'southsinai')
on conflict (district) do update set region = excluded.region;

insert into public.area_parents (district, country, city, borrowed)
select r.district, 'r1473947', 'r3060793', true
from public.own_district_regions r
where r.region = 'southsinai'
on conflict (district) do nothing;

select public.apply_area_parents(array(
  select district from public.own_district_regions where region = 'southsinai'));
