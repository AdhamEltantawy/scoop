-- Scoop's six Giza districts (Dokki, Mohandessin, Agouza, Giza / Haram,
-- Sheikh Zayed, 6th of October) had no country or city on the server: those
-- are learned from the first upload in a Giza district that comes with OSM's
-- answer, and none had. Until then their hexes counted towards no city or
-- country board, and the city fallback had nothing to go on.
--
-- Seed them with what OSM already told us about Giza (Egypt r1473947, Giza
-- governorate r3824206, both already in areas). They're marked borrowed, so
-- the district's own OSM answer still replaces them when it arrives.
--
-- Safe to run again.

insert into public.area_parents (district, country, city, borrowed)
select r.district, 'r1473947', 'r3824206', true
from public.own_district_regions r
where r.region = 'giza'
on conflict (district) do nothing;

select public.apply_area_parents(array(select district from public.own_district_regions where region = 'giza'));
