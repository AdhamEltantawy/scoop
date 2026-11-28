-- More of Scoop's own districts (districts.geojson), where people already
-- walk outside the first 22:
--   Cairo: Wadi Degla (the protectorate valley east of Zahraa al-Maadi) and
--     Madinaty. Zamalek, Dokki, Nasr City and New Cairo were also widened to
--     the edges people walk (Gezira's east bank, the Nile by the Sheraton).
--   Red Sea: El Gouna and Hurghada.
--   Alexandria: the coast from Anfoushi to Montaza, in eight districts.
--
-- Names are set here only (sync_cells ignores names phones send for r9 ids).
-- Each district gets its governorate as borrowed parents, as Giza's did in
-- 20261127000000_giza_parents.sql: Egypt r1473947, with Cairo r4103336,
-- Red Sea r3061758 or Alexandria r3061846, all already in areas. A district's
-- own OSM answer still replaces them.
--
-- Hexes already uploaded there are re-tagged by the phones that walked them:
-- they re-upload any hex whose district changed.
--
-- Safe to run again.

insert into public.areas (id, kind, name, level) values
  ('r900000000023', 'district', 'Wadi Degla', 10),
  ('r900000000024', 'district', 'Madinaty', 10),
  ('r900000000025', 'district', 'El Gouna', 10),
  ('r900000000026', 'district', 'Hurghada', 10),
  ('r900000000027', 'district', 'Gomrok & Anfoushi', 10),
  ('r900000000028', 'district', 'Downtown Alexandria', 10),
  ('r900000000029', 'district', 'Shatby & Azarita', 10),
  ('r900000000030', 'district', 'Sidi Gaber', 10),
  ('r900000000031', 'district', 'Smouha', 10),
  ('r900000000032', 'district', 'Roushdy & Stanley', 10),
  ('r900000000033', 'district', 'Sidi Bishr & Miami', 10),
  ('r900000000034', 'district', 'Montaza', 10)
on conflict (id) do update set kind = excluded.kind, name = excluded.name, level = excluded.level;

insert into public.own_district_regions (district, region) values
  ('r900000000023', 'cairo'), ('r900000000024', 'cairo'),
  ('r900000000025', 'redsea'), ('r900000000026', 'redsea'),
  ('r900000000027', 'alexandria'), ('r900000000028', 'alexandria'), ('r900000000029', 'alexandria'),
  ('r900000000030', 'alexandria'), ('r900000000031', 'alexandria'), ('r900000000032', 'alexandria'),
  ('r900000000033', 'alexandria'), ('r900000000034', 'alexandria')
on conflict (district) do update set region = excluded.region;

insert into public.area_parents (district, country, city, borrowed)
select r.district, 'r1473947',
  case r.region when 'cairo' then 'r4103336' when 'redsea' then 'r3061758' when 'alexandria' then 'r3061846' end,
  true
from public.own_district_regions r
where r.district between 'r900000000023' and 'r900000000034'
on conflict (district) do nothing;

select public.apply_area_parents(array(
  select district from public.own_district_regions where district between 'r900000000023' and 'r900000000034'));
