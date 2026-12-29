import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('../social-core.js');
const h3 = require('../vendor/h3-js.umd.js');

const DAY = 86400000;

test('check-in points match the server', () => {
  assert.equal(core.checkinPoints('photo'), 3);
  assert.equal(core.checkinPoints('coffee'), 2);
  assert.equal(core.checkinPoints('meetup', false), 0);
  assert.equal(core.checkinPoints('meetup', true), 5);
  assert.equal(core.checkinPoints('nope'), 0);
});

test('regular bonus grows with log2 of visits', () => {
  assert.deepEqual([1, 2, 3, 4, 8, 10].map(core.regularBonus), [0, 1, 1, 2, 3, 3]);
});

test('streaks count consecutive days and expire after a missed day', () => {
  const now = new Date(2026, 9, 26, 12).getTime();
  const starts = [now - 5 * DAY, now - 2 * DAY, now - DAY, now - DAY + 3600000, now];
  assert.deepEqual(core.streaks(starts, now), { current: 3, longest: 3 });
  assert.deepEqual(core.streaks(starts, now + 2 * DAY), { current: 0, longest: 3 });
  assert.deepEqual(core.streaks([], now), { current: 0, longest: 0 });
});

test('compare counts overlap', () => {
  assert.deepEqual(core.compare(new Set(['a', 'b', 'c']), new Set(['b', 'c', 'd', 'e'])),
    { both: 2, onlyMine: 1, onlyTheirs: 2 });
});

test('privacy zones hide cells near home', () => {
  const home = { lat: 52.52, lng: 13.405 };
  const near = h3.latLngToCell(home.lat, home.lng, 10);
  const far = h3.latLngToCell(52.53, 13.405, 10); // ~1.1 km north
  const dist = (a, b) => h3.greatCircleDistance([a.lat, a.lng], [b.lat, b.lng], 'm');
  const hidden = core.zoneFilter([{ ...home, r: 300 }], h3.cellToLatLng, dist);
  assert.equal(hidden(near), true);
  assert.equal(hidden(far), false);
  assert.equal(core.zoneFilter([], h3.cellToLatLng, dist)(near), false);
});

test('sync delta sends new, revisited and newly tagged cells only', () => {
  const visited = new Map([['a', 1], ['b', 2], ['c', 3], ['d', 4], ['home', 5]]);
  const counts = { a: 1, b: 3, c: 1, d: 1, home: 1 };
  const last = new Map([['a', 1], ['b', 20], ['c', 3], ['d', 4]]);
  const areas = { d: { country: 'r1', city: null, district: 'r9' } };
  const synced = { a: '1|1|', b: '2|2|', d: '1|4|' };
  const delta = core.syncDelta(visited, (c) => counts[c], last, (c) => areas[c] || null, synced, (c) => c === 'home');
  assert.deepEqual(delta, [
    { c: 'b', t: 2, l: 20, v: 3 },
    { c: 'c', t: 3, l: 3, v: 1 },
    { c: 'd', t: 4, l: 4, v: 1, a: ['r1', '', 'r9'] },
  ]);
  assert.equal(core.cellSig(delta[2]), '1|4|r1,,r9');
});

test('top percent counts from the middle of your place', () => {
  assert.equal(core.topPercent(6, 500), 1.1);
  assert.equal(core.topPercent(3, 4), 62.5);
  assert.equal(core.topPercent(1, 1), 50);
  assert.equal(core.topPercent(1, 0), 100);
});

test('chunk, usernames and invites', () => {
  assert.deepEqual(core.chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.equal(core.validUsername('walker_42'), true);
  assert.equal(core.validUsername('No Caps'), false);
  assert.equal(core.parseInvite('https://x.github.io/scoop/?invite=ab12cd34'), 'AB12CD34');
  assert.equal(core.parseInvite(' 0f0f0f0f '), '0F0F0F0F');
  assert.equal(core.parseInvite('hello'), null);
});

test('heat halves every 30 days', () => {
  const t0 = Date.UTC(2026, 0, 1);
  assert.equal(core.heat(t0, t0), 1);
  assert.equal(core.heat(t0, t0 + 30 * DAY), 0.5);
  assert.equal(core.heat(t0, t0 + 60 * DAY), 0.25);
  assert.equal(core.heat(t0 + DAY, t0), 1, 'a visit in the future counts as just now');
  assert.equal(core.heat(0, t0), 0, 'never visited');
});

test('hex value and score: 1 per hex plus the regular bonus, faded by heat', () => {
  assert.deepEqual([0, 1, 2, 4, 8].map(core.hexValue), [0, 1, 2, 3, 4]);
  const t0 = Date.UTC(2026, 0, 1);
  assert.equal(core.hexScore(4, t0, t0 + 30 * DAY), 1.5);
});

test('walking through a hex earns back what it cooled off', () => {
  const t0 = Date.UTC(2026, 0, 1);
  assert.equal(core.visitGain(0, 0, 1, t0), 1, 'new hex');
  assert.equal(core.visitGain(1, t0, 2, t0), 1, 'same day: only the regular bonus');
  assert.equal(core.visitGain(2, t0, 3, t0 + 30 * DAY), 1, 'cooled to half of 2, back to 2');
  assert.equal(core.visitGain(3, t0, 4, t0 + 30 * DAY), 2, 'and the bonus rises at 4 visits');
});

test('edge band: only the inner 90% of a hex unlocks it', () => {
  const cell = h3.latLngToCell(52.52, 13.405, 10);
  const centre = h3.cellToLatLng(cell);
  const boundary = h3.cellToBoundary(cell);
  const toward = (f) => [centre[0] + (boundary[0][0] - centre[0]) * f, centre[1] + (boundary[0][1] - centre[1]) * f];
  assert.equal(core.inCore(...centre, centre, boundary), true, 'centre');
  assert.equal(core.inCore(...toward(0.9), centre, boundary), true, '90% of the way to a corner');
  assert.equal(core.inCore(...toward(0.97), centre, boundary), false, 'right by the corner');
  // The band covers about 10% of the hex's area.
  let inside = 0;
  let total = 0;
  for (let i = -40; i <= 40; i++) {
    for (let j = -40; j <= 40; j++) {
      const lat = centre[0] + (i / 40) * 0.0012;
      const lng = centre[1] + (j / 40) * 0.0018;
      if (h3.latLngToCell(lat, lng, 10) !== cell) continue;
      total++;
      if (core.inCore(lat, lng, centre, boundary)) inside++;
    }
  }
  assert.ok(Math.abs(inside / total - 0.9) < 0.02, `core share ${inside / total}`);
});

const rel = (id, level, extra = {}) => ({ id, tags: { boundary: 'administrative', admin_level: String(level), name: `L${level}`, ...extra } });

test('areas: city is the tagged city, district the next level down', () => {
  // Berlin-like: state that is a city, boroughs at 9, localities at 10.
  const berlin = core.pickAreas([rel(1, 2), rel(2, 4, { place: 'city' }), rel(3, 9), rel(4, 10)]);
  assert.deepEqual([berlin.country.id, berlin.city.id, berlin.district.id], ['r1', 'r2', 'r3']);
  // No city tags: level 8 is the city.
  const plain = core.pickAreas([rel(1, 2), rel(5, 4), rel(6, 6), rel(7, 8), rel(8, 10)]);
  assert.deepEqual([plain.city.id, plain.district.id], ['r7', 'r8']);
  // No level 8: the deepest of 4–7.
  const shallow = core.pickAreas([rel(1, 2), rel(5, 4), rel(6, 6), rel(9, 7)]);
  assert.deepEqual([shallow.city.id, shallow.district], ['r9', null]);
  // Indonesia: the regency is the city and the kecamatan the district, even
  // where a village is tagged as a town.
  const bali = core.pickAreas([rel(1, 2, { 'ISO3166-1': 'ID' }), rel(20, 4), rel(21, 5), rel(22, 6), rel(23, 7, { place: 'town' })]);
  assert.deepEqual([bali.city.id, bali.district.id], ['r21', 'r22']);
  // A country without its own rule keeps the general one.
  const egypt = core.pickAreas([rel(1, 2, { 'ISO3166-1': 'EG' }), rel(30, 4)]);
  assert.deepEqual([egypt.city.id, egypt.district], ['r30', null]);
  // Not administrative, or no levels at all.
  assert.deepEqual(core.pickAreas([{ id: 3, tags: { boundary: 'postal_code', admin_level: '8' } }]),
    { country: null, city: null, district: null });
  assert.equal(core.pickAreas([rel(1, 2, { 'name:en': 'Egypt', name: 'مصر' })]).country.name, 'Egypt');
});

test('areas: point in a boundary made of unordered ways, with a hole', () => {
  // A 2×2 square split into two ways in reverse order, with a small square hole.
  const outer = [[[0, 0], [0, 2], [2, 2]], [[0, 0], [2, 0], [2, 2]]];
  const hole = [[[0.9, 0.9], [0.9, 1.1], [1.1, 1.1], [1.1, 0.9], [0.9, 0.9]]];
  const ways = [...outer, ...hole];
  assert.equal(core.inWays(0.5, 0.5, ways), true);
  assert.equal(core.inWays(1, 1, ways), false, 'in the hole');
  assert.equal(core.inWays(3, 1, ways), false, 'outside');
  assert.deepEqual(core.waysBox(ways), [0, 0, 2, 2]);
});

test('areas: simplify drops points within tolerance and keeps the ends', () => {
  const line = [[0, 0], [0.00001, 1], [0, 2], [1, 3], [0, 4]];
  assert.deepEqual(core.simplifyLine(line, 0.001), [[0, 0], [0, 2], [1, 3], [0, 4]]);
  assert.deepEqual(core.simplifyLine([[0, 0], [1, 1]], 1), [[0, 0], [1, 1]]);
});

test('trend buckets by day, week (from Monday) and month', () => {
  const now = new Date(2026, 9, 29, 15).getTime(); // Thursday 29 Oct 2026
  const at = (m, d, h = 12) => new Date(2026, m, d, h).getTime();
  const events = [
    { t: at(9, 29), v: 2 }, { t: at(9, 29, 1), v: 1 }, // today
    { t: at(9, 26), v: 5 },                         // Monday this week
    { t: at(9, 25), v: 7 },                         // Sunday last week
    { t: at(8, 30), v: 4 },                         // September
    { t: at(0, 1), v: 100 },                        // too old for any view
  ];
  const days = core.trendBuckets(events, 'day', 7, now);
  assert.deepEqual(days.map((b) => b.value), [0, 0, 7, 5, 0, 0, 3]);
  assert.equal(days[6].start, new Date(2026, 9, 29).getTime());
  const weeks = core.trendBuckets(events, 'week', 3, now);
  assert.deepEqual(weeks.map((b) => b.value), [0, 7, 8]);
  assert.equal(weeks[2].start, new Date(2026, 9, 26).getTime());
  const months = core.trendBuckets(events, 'month', 3, now);
  assert.deepEqual(months.map((b) => b.value), [0, 4, 15]);
  assert.equal(months[0].start, new Date(2026, 7, 1).getTime());
});

test('local badges follow walks, hexes, distance, streaks and repeat visits', () => {
  const none = { walks: 0, hexes: 0, km: 0, longestStreak: 0, maxVisits: 0 };
  assert.deepEqual([...core.localBadges(none)], []);
  const some = core.localBadges({ walks: 3, hexes: 150, km: 50, longestStreak: 7, maxVisits: 10 });
  assert.deepEqual([...some].sort(), ['first_walk', 'hex_100', 'marathon', 'regular', 'streak_7']);
  for (const key of some) assert.ok(core.BADGES[key].glyph, key);
});

test('districts: smallest containing district wins, bad features are skipped', () => {
  const sq = (id, name, s, w, n, e) => ({ type: 'Feature', properties: { id, name },
    geometry: { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] } });
  const ds = core.parseDistricts({ type: 'FeatureCollection', features: [
    sq('r900000000001', 'Big', 0, 0, 10, 10),
    sq('r900000000002', 'Small', 2, 2, 4, 4),
    sq('r123', 'Not ours', 0, 0, 10, 10),
    sq('r900000000003', '', 0, 0, 10, 10),
    { type: 'Feature', properties: { id: 'r900000000004', name: 'No shape' }, geometry: null },
  ] });
  assert.deepEqual(ds.map((d) => d.name), ['Big', 'Small']);
  assert.equal(core.districtAt(3, 3, ds).name, 'Small');
  assert.equal(core.districtAt(8, 8, ds).name, 'Big');
  assert.equal(core.districtAt(11, 8, ds), null);
  assert.deepEqual(core.parseDistricts(null), []);
});

test('districts: Cairo landmarks land in the right district', async () => {
  const { readFileSync } = await import('node:fs');
  const ds = core.parseDistricts(JSON.parse(readFileSync(new URL('../districts.geojson', import.meta.url), 'utf8')));
  const ids = ds.map((d) => d.id);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  const at = (lat, lng) => (core.districtAt(lat, lng, ds) || {}).name;
  const places = [
    [30.0626, 31.2197, 'Zamalek'],         // Mohamed Mazhar St
    [28.4935, 34.5136, 'Dahab'],           // Lighthouse
    [28.5720, 34.5370, 'Dahab'],           // Blue Hole
    [27.9120, 34.3300, 'Sharm El Sheikh'], // Naama Bay
    [28.9700, 34.6530, 'Nuweiba'],
    [28.5560, 33.9760, 'Saint Catherine'], // the monastery
    [30.0459, 31.2243, 'Zamalek'],         // Cairo Tower (Gezira)
    [30.0444, 31.2357, 'Downtown'],        // Tahrir Square
    [30.0389, 31.2325, 'Garden City'],     // US Embassy
    [30.0273, 31.2297, 'Manial'],          // Manial Palace
    [29.9598, 31.2581, 'Maadi'],           // Maadi metro
    [29.9600, 31.3082, 'Zahraa al-Maadi'], // Zahraa al-Maadi Area 3
    [29.9769, 31.3185, 'New Maadi'],
    [30.0866, 31.3302, 'Heliopolis'],      // Baron Palace
    [30.0730, 31.3460, 'Nasr City'],       // City Stars
    [30.0630, 31.4940, 'Rehab'],           // inside New Cairo, smaller wins
    [30.0300, 31.4700, 'New Cairo'],
    [30.0720, 31.2840, 'Abbasiya'],        // Abbasiya Square
    [30.0384, 31.2120, 'Dokki'],           // Dokki metro
    [30.0560, 31.2010, 'Mohandessin'],     // Gameat el Dewal
    [29.9792, 31.1342, 'Giza / Haram'],    // Pyramids
    [30.0070, 30.9730, '6th of October'],  // Mall of Arabia
    // Edges people walk, once just outside every district.
    [30.0430, 31.2280, 'Zamalek'],         // Andalusian Garden, Gezira's east bank
    [30.0390, 31.2212, 'Dokki'],           // by the Sheraton, on the Nile
    [30.0370, 31.3327, 'Nasr City'],       // just above Mokattam
    [30.0410, 31.5510, 'New Cairo'],       // its eastern edge
    [29.9550, 31.3600, 'Wadi Degla'],      // the protectorate valley
    [30.1060, 31.6380, 'Madinaty'],
    // Red Sea and Alexandria.
    [27.4050, 33.6750, 'El Gouna'],        // Abu Tig Marina
    [27.2260, 33.8400, 'Hurghada'],        // the marina
    [31.2140, 29.8856, 'Gomrok & Anfoushi'], // Qaitbay Citadel
    [31.2015, 29.9010, 'Downtown Alexandria'], // Raml Station
    [31.2089, 29.9092, 'Shatby & Azarita'],  // Bibliotheca Alexandrina
    [31.2187, 29.9415, 'Sidi Gaber'],      // Sidi Gaber station
    [31.2457, 29.9663, 'Roushdy & Stanley'], // San Stefano
    [31.2700, 29.9980, 'Sidi Bishr & Miami'], // Miami
    [31.2886, 30.0159, 'Montaza'],         // Montaza Palace
  ];
  for (const [lat, lng, name] of places) assert.equal(at(lat, lng), name, `${lat},${lng}`);
  assert.equal(at(31.1310, 29.7800), undefined, 'outside the outlines (Agami): the city is used');
});

test('districts: names in districts.geojson match the ones migrations seed', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const seeded = {};
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(new URL(f, dir), 'utf8');
    for (const [, id, name] of sql.matchAll(/\('(r9\d{11})', 'district', '((?:[^']|'')*)'/g)) seeded[id] = name.replace(/''/g, "'");
  }
  const geo = JSON.parse(readFileSync(new URL('../districts.geojson', import.meta.url), 'utf8'));
  const own = Object.fromEntries(geo.features.map((f) => [f.properties.id, f.properties.name]));
  assert.deepEqual(own, seeded, 'add a migration that upserts new or renamed districts');
});

test('mergeRemote restores hexes and walks without losing local data', () => {
  const local = {
    visited: new Map([['a', 5000]]),
    visits: new Map([['a', 3]]),
    lastSeen: new Map([['a', 9000]]),
    walks: [{ start: 5000, end: 6000, km: 1, newCells: 1, points: 2 }],
  };
  const iso = (ms) => new Date(ms).toISOString();
  const got = core.mergeRemote(local, [
    { cell: 'a', first_visited: iso(1000), last_visited: iso(2000), visits: 2 },
    { cell: 'b', first_visited: iso(3000), last_visited: iso(8000), visits: 4 },
    { cell: 'bad', first_visited: iso(3000), last_visited: iso(3000), visits: 1 },
  ], [
    { started_at: iso(5000), ended_at: iso(6000), km: '1.000', new_cells: 1 },
    { started_at: iso(1000), ended_at: iso(2000), km: '2.500', new_cells: 7 },
  ], (c) => c !== 'bad');
  assert.deepEqual(got, { cells: 1, warmed: 1, walks: 1 }); // 'a' got an earlier first visit
  assert.equal(local.visited.get('a'), 1000);  // earliest first visit wins
  assert.equal(local.visits.get('a'), 3);      // local count was higher
  assert.equal(local.lastSeen.get('a'), 9000); // local last visit was later
  assert.equal(local.visited.get('b'), 3000);
  assert.equal(local.visits.get('b'), 4);
  assert.equal(local.lastSeen.get('b'), 8000);
  assert.ok(!local.visited.has('bad'));
  assert.deepEqual(local.walks.map((w) => [w.start, w.km, w.newCells]), [[1000, 2.5, 7], [5000, 1, 1]]);
  assert.equal(local.walks[1].points, 2);
});

test('readyToUpload: hexes in own districts do not wait for OSM', () => {
  const cutoff = 1000;
  assert.equal(core.readyToUpload({ l: 5000, a: ['r1', 'r2', 'r3'] }, cutoff), true);           // fully tagged
  assert.equal(core.readyToUpload({ l: 5000, a: ['', '', 'r900000000012'] }, cutoff), true);    // own district only
  assert.equal(core.readyToUpload({ l: 5000, a: ['', '', 'r123'] }, cutoff), false);            // OSM district, no country
  assert.equal(core.readyToUpload({ l: 5000 }, cutoff), false);                                 // nothing known, recent
  assert.equal(core.readyToUpload({ l: 500 }, cutoff), true);                                   // waited long enough
});

test('mergeRemote picks up hexes walked again on another device', () => {
  const iso = (ms) => new Date(ms).toISOString();
  const local = {
    visited: new Map([['a', 1000], ['b', 1000]]),
    visits: new Map([['a', 1], ['b', 2]]),
    lastSeen: new Map([['a', 1000], ['b', 5000]]),
    walks: [],
  };
  const got = core.mergeRemote(local, [
    { cell: 'a', first_visited: iso(1000), last_visited: iso(7000), visits: 2 }, // walked again on the phone
    { cell: 'b', first_visited: iso(1000), last_visited: iso(5000), visits: 2 }, // unchanged
  ], []);
  assert.deepEqual(got, { cells: 0, warmed: 1, walks: 0 });
  assert.equal(local.visits.get('a'), 2);
  assert.equal(local.lastSeen.get('a'), 7000);
});

test('landmarksToAlert: someone else\'s, not found yet, not told recently', () => {
  const H = 3600000;
  const now = 100 * H;
  const mine = { id: 1, mine: true };
  const found = { id: 2, found_by_me: true };
  const toldEarlier = { id: 3 };
  const fresh = { id: 4 };
  const fresh2 = { id: 5 };
  assert.deepEqual(core.landmarksToAlert([mine, found, toldEarlier, fresh], { 3: now - H }, now), [fresh]);
  assert.deepEqual(core.landmarksToAlert([fresh, toldEarlier, fresh2], { 3: now - H }, now), [fresh, fresh2], 'all new ones in the hex at once');
  assert.deepEqual(core.landmarksToAlert([mine, found, toldEarlier], { 3: now - H }, now), []);
  assert.deepEqual(core.landmarksToAlert([toldEarlier], { 3: now - 13 * H }, now), [toldEarlier], 'told again after 12 h');
  assert.deepEqual(core.landmarksToAlert(undefined, {}, now), []);
});

test('landmarkRating', () => {
  assert.equal(core.landmarkRating({ ups: 0, downs: 0 }), null);
  assert.equal(core.landmarkRating({ ups: 4, downs: 1 }), '👍 4 · 👎 1');
  assert.equal(core.landmarkRating({ ups: 0, downs: 2 }), '👍 0 · 👎 2');
});

test('pruneAlerted forgets old alerts', () => {
  const H = 3600000;
  assert.deepEqual(core.pruneAlerted({ 1: 100 * H - H, 2: 100 * H - 13 * H }, 100 * H), { 1: 99 * H });
});

test('ordinal', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(core.ordinal),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st', '111th']);
});

test('landmark points match the server', () => {
  // landmark_reward() in supabase/migrations/20261108000000_landmark_points_votes.sql
  assert.deepEqual(core.LANDMARK_POINTS, { left: 3, found: 2, wasFound: 1, upvoted: 1 });
});

test('neighbourhood firsts: counted and taken in order', () => {
  assert.equal(core.FIRSTS.length, 5);
  assert.equal(core.firstsDone(null), 0);
  assert.equal(core.nextFirst(null), 'walked');
  const s = { walked: true, found: false, met: false, coffee: true, left: false };
  assert.equal(core.firstsDone(s), 2);
  assert.equal(core.nextFirst(s), 'found');
  assert.equal(core.nextFirst(Object.fromEntries(core.FIRSTS.map((k) => [k, true]))), null);
});

test('a newcomer is pointed to a nearby welcome first, then the nearest landmark', () => {
  const dist = (l) => l.m;
  const marks = [
    { id: 1, m: 120, ups: 3 },
    { id: 2, m: 300, ups: 22, welcome: true },
    { id: 3, m: 90, mine: true, welcome: true },
    { id: 4, m: 80, found_by_me: true, welcome: true },
    { id: 5, m: 2500, welcome: true },
  ];
  assert.equal(core.pickWelcome(marks, dist).l.id, 2, 'the welcome nearby, even if another is nearer');
  assert.equal(core.pickWelcome(marks.filter((l) => l.id !== 2), dist).l.id, 1, 'too far for a welcome: the nearest');
  assert.equal(core.pickWelcome([{ id: 6, m: 100, ups: 1 }, { id: 7, m: 100, ups: 9 }], dist).l.id, 7, 'equally near: better rated');
  assert.equal(core.pickWelcome([{ id: 8, m: 50, mine: true }], dist), null, 'never your own');
  assert.equal(core.pickWelcome([{ id: 9, m: NaN }], dist), null, 'nowhere to measure from');
  assert.equal(core.pickWelcome(undefined, dist), null);
});

test('walking distances read like you would say them', () => {
  assert.equal(core.walkDistance(12), '50 m');
  assert.equal(core.walkDistance(287), '300 m');
  assert.equal(core.walkDistance(1240), '1.2 km');
  assert.equal(core.walkDistance(12400), '12 km');
});

test('circles: schedules and who is coming read naturally', () => {
  assert.equal(core.circleSchedule(4, '18:00'), 'Thursdays 18:00');
  assert.equal(core.nameList([]), '');
  assert.equal(core.nameList(['Nour']), 'Nour');
  assert.equal(core.nameList(['Nour', 'Omar']), 'Nour and Omar');
  assert.equal(core.nameList(['Nour', 'Omar', 'Laila']), 'Nour, Omar and Laila');
  const people = [
    { id: 'me', name: 'Sam', rsvp: 'in' },
    { id: 'n', name: 'Nour', rsvp: 'in' },
    { id: 'o', name: 'Omar', rsvp: 'omw' },
    { id: 'b', name: 'Bea', rsvp: 'out' },
    { id: 'g', name: 'Gus', rsvp: 'in', approved: false },
    { id: 'c', name: 'Cy', checked_in: true },
  ];
  assert.deepEqual(core.whoIsIn(people, 'me'), ['Nour', 'Omar', 'Cy'], 'not you, not out, not unapproved guests');
});

test('circles: when a walk is, and when you can check in', () => {
  const now = Date.UTC(2026, 10, 20, 15, 0);
  const min = 60000;
  assert.equal(core.walkWhen(now + 60 * min, now), 'in 1 hour');
  assert.equal(core.walkWhen(now + 25 * min, now), 'in 25 min');
  assert.equal(core.walkWhen(now + 1 * min, now), 'now');
  assert.equal(core.walkWhen(now - 10 * min, now), 'started 10 min ago');
  assert.equal(core.walkWhen(now - 90 * min, now), 'started 1 h ago');
  assert.equal(core.walkWhen(now + 5 * 60 * min, now), null, 'further off: say the date instead');
  assert.equal(core.checkInOpen(now + 31 * min, now), false);
  assert.equal(core.checkInOpen(now + 30 * min, now), true);
  assert.equal(core.checkInOpen(now - 120 * min, now), true);
  assert.equal(core.checkInOpen(now - 121 * min, now), false);
});

test('circles: hexes walked together count once', () => {
  assert.equal(core.togetherHexes({}), 0);
  assert.equal(core.togetherHexes({ a: ['x', 'y'], b: new Set(['y', 'z']) }), 3);
});

test('circle invite codes come out of links', () => {
  assert.equal(core.parseCircleInvite('https://example.org/scoop/?circle=7e2a9b3c'), '7E2A9B3C');
  assert.equal(core.parseCircleInvite('7E2A9B3C'), '7E2A9B3C');
  assert.equal(core.parseCircleInvite('nope'), null);
});

test('personal invite codes come out of links too', () => {
  assert.equal(core.parseInvite('https://x.github.io/scoop/?invite=zam-7kq2-xm4p'), 'ZAM-7KQ2-XM4P');
  assert.equal(core.parseInvite(' ZAM-7KQ2-XM4P '), 'ZAM-7KQ2-XM4P');
  assert.equal(core.parseInvite('Come and walk Zamalek with me on Scoop. My code: ZAM-7KQ2-XM4P'), 'ZAM-7KQ2-XM4P');
  assert.equal(core.parseInvite('AB12CD34'), 'AB12CD34', 'old-style codes still work');
  assert.equal(core.parseInvite('ZAMA-7KQ2-XM4P'), null);
  assert.equal(core.parseInvite('ZAM-7KQ2'), null, 'short codes are gone');
});

test('new firsts: only what changed since the last celebration', () => {
  const seen = { walked: true, found: false, met: false, coffee: false, left: false };
  assert.deepEqual(core.newFirsts(seen, { ...seen, left: true }), ['left']);
  assert.deepEqual(core.newFirsts(seen, seen), []);
  // Nothing seen yet (first run of celebrations): nothing is celebrated.
  assert.deepEqual(core.newFirsts(null, { ...seen, left: true }), []);
  for (const k of core.FIRSTS) assert.ok(core.FIRST_GLYPHS[k], k);
});

test('walk headline picks the best true thing', () => {
  const past = [{ km: 3, newCells: 20 }, { km: 1, newCells: 4 }];
  assert.equal(core.walkHeadline({ km: 1, newCells: 3, points: 3 }, []).text, 'Your first walk · 3 new hexes');
  assert.equal(core.walkHeadline({ km: 1, newCells: 31, points: 40 }, past).text, '31 new hexes · your most in one walk');
  assert.equal(core.walkHeadline({ km: 4.2, newCells: 2, points: 9 }, past).text, 'Your longest walk yet · 2 new hexes');
  assert.equal(core.walkHeadline({ km: 1, newCells: 1, points: 2 }, past, 3).text, '1 new hex · 3 days in a row');
  assert.equal(core.walkHeadline({ km: 1, newCells: 6, points: 7 }, past).text, '6 new hexes');
  assert.equal(core.walkHeadline({ km: 1, newCells: 0, points: 2 }, past).text, 'Your map, warmed back up');
  const quiet = core.walkHeadline({ km: 0.2, newCells: 0, points: 0 }, past);
  assert.deepEqual(quiet, { text: 'Walk saved', big: false });
});

test('the community map asks about the blocks you are looking at', () => {
  const [lat, lng] = [30.06, 31.33]; // Nasr City
  const cells = core.boxCells(h3, lat - 0.01, lng - 0.01, lat + 0.01, lng + 0.01, 8);
  assert.ok(cells.length > 0);
  assert.ok(cells.includes(h3.latLngToCell(lat, lng, 8)), 'covers the middle of the view');
  for (const c of cells) {
    const [clat, clng] = h3.cellToLatLng(c);
    assert.ok(Math.abs(clat - lat) < 0.02 && Math.abs(clng - lng) < 0.02, 'nowhere else');
  }
});

// ---------- places you've explored ----------

const PLACES = [
  { kind: 'country', id: 'r1', name: 'Egypt', hexes: 9 },
  { kind: 'country', id: 'r5', name: 'Greece', hexes: 2 },
  { kind: 'city', id: 'r2', name: 'Cairo', country: 'r1', hexes: 6 },
  { kind: 'city', id: 'r3', name: 'Giza', country: 'r1', hexes: 2 },
  { kind: 'city', id: 'r6', name: 'Athens', country: 'r9', hexes: 1 },
  { kind: 'district', id: 'r10', name: 'Zamalek', country: 'r1', city: 'r2', hexes: 2 },
  { kind: 'district', id: 'r20', name: 'Maadi', country: 'r1', city: 'r2', hexes: 4 },
  { kind: 'district', id: 'r30', name: null, country: 'r1', city: 'r77', hexes: 1 },
  { kind: 'district', id: 'r40', name: 'Plaka', country: null, city: null, hexes: 1 },
  { kind: 'none', id: null, name: null, hexes: 3 },
];

test('place counts leave out unplaced hexes', () => {
  assert.deepEqual(core.placeCounts(PLACES), { countries: 2, cities: 3, districts: 4 });
  assert.deepEqual(core.placeCounts([]), { countries: 0, cities: 0, districts: 0 });
  assert.deepEqual(core.placeCounts(null), { countries: 0, cities: 0, districts: 0 });
});

test('places line reads naturally', () => {
  assert.equal(core.placesLine({ countries: 3, cities: 7, districts: 19 }), '3 countries · 7 cities · 19 districts');
  assert.equal(core.placesLine({ countries: 1, cities: 1, districts: 1 }), '1 country · 1 city · 1 district');
  assert.equal(core.placesLine({ countries: 1, cities: 0, districts: 2 }), '1 country · 2 districts');
  assert.equal(core.placesLine({ countries: 0, cities: 0, districts: 0 }), '');
});

test('places tree nests districts in cities in countries, biggest first', () => {
  const { countries, unplaced } = core.placesTree(PLACES);
  assert.equal(unplaced, 3);
  assert.deepEqual(countries.map((c) => c.id), ['r1', 'r5', null]);
  const egypt = countries[0];
  assert.deepEqual(egypt.cities.map((c) => c.id), ['r2', 'r3']);
  assert.deepEqual(egypt.cities[0].districts.map((d) => d.id), ['r20', 'r10']);
  assert.deepEqual(egypt.other.map((d) => d.id), ['r30'], 'a district whose city you have no row for');
  assert.deepEqual(countries[1].cities, []);
  const loose = countries[2];
  assert.deepEqual(loose.cities.map((c) => c.id), ['r6'], 'a city whose country you have no row for');
  assert.deepEqual(loose.other.map((d) => d.id), ['r40']);
});

test('places tree with nothing walked', () => {
  assert.deepEqual(core.placesTree([]), { countries: [], unplaced: 0 });
});

// ---------- friends passing you ----------

test('rank pass message names who passed you and where you are now', () => {
  assert.deepEqual(core.rankPassMessage(['Sara'], 3, 6),
    { title: 'Sara passed you', body: "You're #3 of 6 friends now. A walk wins it back." });
  assert.equal(core.rankPassMessage(['Sara', 'Omar'], 2, 4).title, 'Sara and Omar passed you');
  assert.equal(core.rankPassMessage(['A', 'B', 'C', 'D', 'E'], 6, 6).title, 'A, B and 3 others passed you');
  assert.deepEqual(core.rankPassMessage([], null, 0), { title: 'A friend passed you', body: 'A walk wins your place back.' });
});

test('GPX imports: last 7 days only, each walk once', () => {
  const now = Date.UTC(2026, 10, 28, 12);
  const track = (start, mins = 30) => [{ time: start }, { time: start + mins * 60000 }];
  assert.equal(core.gpxImportProblem(track(now - 2 * DAY), [], now), null);
  assert.equal(core.gpxImportProblem(track(now - 7 * DAY + 60000), [], now), null);
  assert.match(core.gpxImportProblem(track(now - 8 * DAY), [], now), /older than a week/);
  assert.match(core.gpxImportProblem(track(now + 3600000), [], now), /future/);
  assert.equal(core.gpxImportProblem(track(now - 5 * 60000, 10), [], now), null); // ends 5 min ahead: clock slack
  assert.match(core.gpxImportProblem(track(now - DAY), [{ start: now - DAY }], now), /already imported/);
  assert.match(core.gpxImportProblem([], [], now), /no points/);
});

// ---------- the home card ----------

test('hexes going grey within three days are found, with the soonest day', () => {
  const now = Date.UTC(2026, 10, 28, 12);
  const entries = [
    ['a', now - 58.5 * DAY], // grey in 1.5 days -> 2
    ['b', now - 59.6 * DAY], // grey in 0.4 days -> 1
    ['c', now - 56 * DAY], // not yet
    ['d', now - 61 * DAY], // already grey
    ['e', now - 10 * DAY],
  ];
  assert.deepEqual(core.fadingSoon(entries, now), { cells: ['a', 'b'], daysLeft: 1 });
  assert.deepEqual(core.fadingSoon([], now), { cells: [], daysLeft: 0 });
  assert.equal(core.inDays(0), 'today');
  assert.equal(core.inDays(1), 'tomorrow');
  assert.equal(core.inDays(3), 'in 3 days');
});

test('walking days this week count each day once, from Monday', () => {
  const thu = new Date(2026, 10, 26, 18).getTime(); // Thursday
  const at = (d, h) => new Date(2026, 10, d, h).getTime();
  const starts = [at(22, 9), at(23, 8), at(23, 19), at(25, 7), at(26, 7), at(27, 7)];
  // Sunday 22nd is last week; Mon 23rd twice; Wed 25th; Thu 26th; Fri 27th is in the future.
  assert.equal(core.weekWalkDays(starts, thu), 3);
  assert.equal(core.weekWalkDays([], thu), 0);
});

test('the home card: circle today, then just walked, fading, welcome back, else a loop', () => {
  const now = new Date(2026, 10, 26, 15).getTime();
  const circle = { session: 9, starts: new Date(2026, 10, 26, 19).getTime(), rsvp: null };
  const base = { now, lastWalkStart: now - DAY };
  assert.equal(core.pickHomeCard({ ...base, circle, justWalked: { end: now - 600000 }, fadingCount: 9 }), 'circle');
  assert.equal(core.pickHomeCard({ ...base, circle: { ...circle, rsvp: 'out' }, justWalked: { end: now - 600000 } }), 'done');
  assert.equal(core.pickHomeCard({ ...base, circle: { ...circle, starts: circle.starts + DAY } }), 'loop', 'only on the day');
  assert.equal(core.pickHomeCard({ ...base, circle: { ...circle, starts: now - 3 * 3600000 } }), 'loop', 'gone two hours after');
  assert.equal(core.pickHomeCard({ ...base, circle, dismissed: new Set(['circle:9']) }), 'loop');
  assert.equal(core.pickHomeCard({ ...base, justWalked: { end: now - 2 * 3600000 }, fadingCount: 3 }), 'fading');
  assert.equal(core.pickHomeCard({ ...base, fadingCount: 2 }), 'loop', 'two hexes is not worth a card');
  assert.equal(core.pickHomeCard({ ...base, fadingCount: 5, dismissed: new Set(['fading']) }), 'loop');
  assert.equal(core.pickHomeCard({ now, lastWalkStart: now - 6 * DAY }), 'back');
  assert.equal(core.pickHomeCard({ now, lastWalkStart: now - 6 * DAY, dismissed: new Set(['back']) }), 'loop');
  assert.equal(core.pickHomeCard({ now, lastWalkStart: null }), 'loop');
  assert.equal(core.pickHomeCard({ ...base, justWalked: { end: now - 60000 }, dismissed: new Set([`done:${now - 60000}`]) }), 'loop');
});

test('calendar days between two times', () => {
  const at = (d, h) => new Date(2026, 11, d, h).getTime();
  assert.equal(core.daysBetween(at(4, 1), at(4, 23)), 0);
  assert.equal(core.daysBetween(at(4, 23), at(5, 1)), 1, 'a couple of hours, but the next day');
  assert.equal(core.daysBetween(at(5, 9), at(4, 9)), -1);
  assert.equal(core.daysBetween(new Date(2026, 11, 31, 20).getTime(), new Date(2027, 0, 2, 8).getTime()), 2, 'across a new year');
});

test('first walk times: now, later today, tomorrow morning, the weekend', () => {
  const t = (ms) => { const d = new Date(ms); return [d.getDate(), d.getHours(), d.getMinutes()]; };
  // Friday 4 December 2026, 10:00.
  let now = new Date(2026, 11, 4, 10).getTime();
  let got = core.firstWalkTimes(now);
  assert.deepEqual(got.map((o) => o.id), ['now', 'today', 'tomorrow', 'weekend']);
  assert.equal(got[0].at, now);
  assert.deepEqual(t(got[1].at), [4, 18, 0], '6 pm today');
  assert.deepEqual(t(got[2].at), [5, 8, 0], '8 am tomorrow');
  assert.deepEqual(t(got[3].at), [12, 9, 0], 'Saturday is tomorrow, so the one after');
  assert.equal(got[3].next, true);
  // Wednesday 2 December, 17:10: 6 pm is too close, so about two hours on, on the half hour.
  now = new Date(2026, 11, 2, 17, 10).getTime();
  got = core.firstWalkTimes(now);
  assert.deepEqual(t(got[1].at), [2, 19, 30]);
  assert.deepEqual(t(got[3].at), [5, 9, 0], 'this Saturday');
  assert.equal(got[3].next, false);
  // Late in the evening: tomorrow evening instead.
  now = new Date(2026, 11, 2, 20, 0).getTime();
  got = core.firstWalkTimes(now);
  assert.equal(got[1].id, 'evening');
  assert.deepEqual(t(got[1].at), [3, 18, 0]);
  // From Saturday, next Saturday.
  got = core.firstWalkTimes(new Date(2026, 11, 5, 9).getTime());
  assert.deepEqual(t(got[3].at), [12, 9, 0]);
  assert.equal(got[3].next, true);
});

test('a calendar file for the first walk', () => {
  const start = Date.UTC(2026, 11, 5, 6, 0);
  const ics = core.calendarEvent({
    start, minutes: 15, title: 'Walk with Scoop', uid: 'x@scoop', stamp: Date.UTC(2026, 11, 4, 10),
    description: 'A 15-minute loop from your door; open Scoop, then tap Start this loop. It lights up every street on the way.',
  });
  const lines = ics.split('\r\n');
  assert.equal(lines[0], 'BEGIN:VCALENDAR');
  assert.ok(lines.includes('DTSTART:20261205T060000Z'));
  assert.ok(lines.includes('DTEND:20261205T061500Z'));
  assert.ok(lines.includes('SUMMARY:Walk with Scoop'));
  assert.ok(lines.includes('TRIGGER:PT0M'), 'an alert when it starts');
  assert.ok(ics.replace(/\r\n /g, '').includes('door\\; open'), 'semicolons escaped');
  assert.ok(lines.every((l) => l.length <= 75), 'long lines folded');
  assert.ok(lines.some((l) => l.startsWith(' ')), 'the description was folded');
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
});

test('tips: one a day, Later waits longer each time', () => {
  const now = new Date(2026, 11, 4, 18).getTime();
  const tips = ['left', 'share', 'zone'];
  assert.equal(core.pickTip(tips, {}, now), 'left');
  assert.equal(core.pickTip(tips, { off: true }, now), null, 'turned off in Settings');
  assert.equal(core.pickTip(tips, { lastShown: now - 3600000 }, now), null, 'one a day');
  assert.equal(core.pickTip(tips, { lastShown: now - DAY }, now), 'left', 'a new day');
  assert.equal(core.pickTip([], {}, now), null);
  let s = core.tipLater({}, 'left', now);
  assert.equal(core.pickTip(tips, s, now), null, 'nothing else today');
  assert.equal(core.pickTip(tips, s, now + DAY), 'left', 'back the next day');
  s = core.tipLater(s, 'left', now + DAY);
  assert.equal(core.pickTip(tips, s, now + 2 * DAY), 'share', 'the next tip while the first waits');
  assert.equal(core.pickTip(tips, s, now + 4 * DAY), 'left', 'three days after the second Later');
  s = core.tipLater(core.tipLater(s, 'left', now + 4 * DAY), 'left', now + 11 * DAY);
  assert.equal(s.laters.left, 4);
  assert.equal(core.pickTip(['left'], s, now + 17 * DAY), null, 'a week at most');
  assert.equal(core.pickTip(['left'], s, now + 18 * DAY), 'left');
});

test('event props: short scalars only, never a coordinate', () => {
  assert.deepEqual(core.cleanEventProps({
    card: 'loop', guided: true, km: 1.25, minutes: 18,
    lat: 30.0444123, note: 'near 30.0444123, 31.2357456', long: 'x'.repeat(200),
    nested: { a: 1 }, list: [1], BadKey: true, nothing: null, gone: undefined, huge: 1e12, inf: Infinity,
  }), { card: 'loop', guided: true, km: 1.25, minutes: 18, note: 'near …, …', long: 'x'.repeat(80) });
  assert.deepEqual(core.cleanEventProps(null), {});
  assert.deepEqual(core.cleanEventProps([1, 2]), {});
  const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${String.fromCharCode(97 + i)}`, i]));
  assert.equal(Object.keys(core.cleanEventProps(many)).length, 12);
});

test('event queue: names checked, props cleaned, oldest dropped past the cap', () => {
  let q = [];
  q = core.queueEvent(q, 'walk_start', { from: 'card', lat: 30.04441 }, 1000, 'sess-aaaa');
  assert.deepEqual(q, [{ name: 'walk_start', at: 1000, props: { from: 'card' }, session: 'sess-aaaa' }]);
  assert.equal(core.queueEvent(q, 'Bad Name', {}, 2000), q, 'a bad name leaves the queue as it was');
  assert.equal(core.queueEvent(q, 'x', {}, 2000), q, 'too short');
  assert.deepEqual(core.queueEvent(null, 'app_open', undefined, 5), [{ name: 'app_open', at: 5, props: {} }]);
  for (let i = 0; i < core.EVENT_QUEUE_MAX + 10; i++) q = core.queueEvent(q, 'burst', { i }, i);
  assert.equal(q.length, core.EVENT_QUEUE_MAX);
  assert.equal(q[q.length - 1].props.i, core.EVENT_QUEUE_MAX + 9);
  assert.equal(q[0].props.i, 10);
});
