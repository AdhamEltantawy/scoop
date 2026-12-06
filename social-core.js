/* Scoop: pure helpers shared by app.js, social.js and the unit tests
 * (tests/social-core.test.mjs). No DOM, no network.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScoopCore = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  // Keep in sync with checkin_points() in the Supabase migration.
  const CHECKIN_KINDS = {
    photo: { icon: '📷', label: 'Photo', points: 3 },
    coffee: { icon: '☕', label: 'Coffee', points: 2 },
    food: { icon: '🍽️', label: 'Food', points: 2 },
    meetup: { icon: '🤝', label: 'Meet a friend', points: 5 },
  };

  // Keep in sync with the landmarks.kind check in the Supabase migration.
  const LANDMARK_KINDS = {
    view: { icon: '🌅', label: 'Viewpoint' },
    history: { icon: '🏛️', label: 'History' },
    art: { icon: '🎨', label: 'Street art' },
    nature: { icon: '🌳', label: 'Nature' },
    food: { icon: '🥙', label: 'Food & drink' },
    gem: { icon: '💎', label: 'Hidden gem' },
  };

  // Keep in sync with landmark_reward() in the Supabase migration.
  const LANDMARK_POINTS = { left: 3, found: 2, wasFound: 1, upvoted: 1 };

  // Keep in sync with award_badges() in the Supabase migration.
  const BADGES = {
    first_walk: { icon: '👟', glyph: '1', label: 'First steps', desc: 'Record your first walk' },
    hex_100: { icon: '⬡', glyph: '100', label: 'Explorer', desc: '100 street hexes' },
    hex_1000: { icon: '🗺️', glyph: '1k', label: 'Cartographer', desc: '1,000 street hexes' },
    hex_10000: { icon: '🌍', glyph: '10k', label: 'Pathfinder', desc: '10,000 street hexes' },
    marathon: { icon: '🏅', glyph: '42', label: 'Marathon', desc: 'Walk 42.2 km in total' },
    km_500: { icon: '🚶', glyph: '500', label: 'Long haul', desc: 'Walk 500 km in total' },
    streak_7: { icon: '🔥', glyph: '7d', label: 'On a roll', desc: 'Walk 7 days in a row' },
    streak_30: { icon: '🌋', glyph: '30d', label: 'Unstoppable', desc: 'Walk 30 days in a row' },
    regular: { icon: '🏠', glyph: '×10', label: 'Regular', desc: 'Walk through one hex 10 times' },
    first_meetup: { icon: '🤝', glyph: 'Meet', label: 'Meet-up', desc: 'Check in with a friend' },
    coffee_10: { icon: '☕', glyph: '10c', label: 'Coffee crawl', desc: '10 coffee check-ins' },
    photo_10: { icon: '📷', glyph: '10p', label: 'Photographer', desc: '10 photo check-ins' },
  };

  const KUDOS = ['👏', '🔥', '❤️', '👣'];

  function checkinPoints(kind, verified) {
    if (kind === 'meetup') return verified ? CHECKIN_KINDS.meetup.points : 0;
    return CHECKIN_KINDS[kind] ? CHECKIN_KINDS[kind].points : 0;
  }

  /** Bonus for a hex you keep coming back to: 1 at 2 visits, 2 at 4, 3 at 8… */
  function regularBonus(visits) {
    return visits > 1 ? Math.floor(Math.log2(visits)) : 0;
  }

  // ---------- heat and hex scores ----------
  // Keep in sync with heat() and hex_value() in the Supabase migration.

  const DAY_MS = 86400000;
  const HALF_LIFE_DAYS = 30;

  /** How warm a hex is: 1 right after a visit, halving every 30 days. 0 if never visited. */
  function heat(lastVisit, now = Date.now()) {
    if (!lastVisit) return 0;
    return Math.pow(0.5, Math.max(0, now - lastVisit) / (HALF_LIFE_DAYS * DAY_MS));
  }

  /** What a fully warm hex is worth: 1, plus the regular bonus for repeat visits. */
  function hexValue(visits) {
    return visits >= 1 ? 1 + regularBonus(visits) : 0;
  }

  function hexScore(visits, lastVisit, now = Date.now()) {
    return hexValue(visits) * heat(lastVisit, now);
  }

  /**
   * Points for walking through a hex at `now`: it's back to full value, so you
   * earn whatever it had cooled off, plus any rise in its regular bonus.
   */
  function visitGain(oldVisits, oldLastVisit, newVisits, now) {
    return Math.max(0, hexValue(newVisits) - hexScore(oldVisits, oldLastVisit, now));
  }

  // ---------- edge band ----------

  // A GPS fix only unlocks a hex when it's inside the hex shrunk around its
  // centre to 90% of the area, so wobble along a street doesn't unlock the
  // hex next door.
  const CORE_SCALE = Math.sqrt(0.9);

  /** Ray casting on [x, y] points. */
  function inRing(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  /**
   * True when [lat, lng] is in the core of the hex with this centre and boundary
   * (both [lat, lng]). Uses a local flat projection, fine at hex scale.
   */
  function inCore(lat, lng, centre, boundary, scale = CORE_SCALE) {
    const k = Math.cos((centre[0] * Math.PI) / 180);
    const ring = boundary.map(([la, ln]) => [(ln - centre[1]) * k, la - centre[0]]);
    return inRing(((lng - centre[1]) * k) / scale, (lat - centre[0]) / scale, ring);
  }

  // ---------- official areas (OpenStreetMap admin boundaries) ----------

  const CITY_TAG = /^(city|town|municipality)$/;
  /**
   * Countries where the general rule picks the wrong level, keyed by the
   * country boundary's ISO 3166-1 code: the admin_level that is the city
   * there. Indonesia: 4 province, 5 regency / city (Gianyar, Denpasar),
   * 6 kecamatan (Ubud), 7 village. Without this, a Bali village became the
   * "city" and walking a few km changed it.
   */
  const CITY_LEVEL = { ID: 5 };

  /**
   * Pick country, city and district from the admin boundaries containing a
   * point (Overpass is_in results: [{ id, tags }]). Admin levels mean different
   * things per country, so:
   *  - country: admin_level 2
   *  - city: the country's own city level where CITY_LEVEL has one, else a
   *    level 4–8 boundary tagged as a city/town/municipality (deepest first),
   *    else level 8, else the deepest of levels 4–7
   *  - district: the first level below the city, down to level 10
   * Returns { country, city, district }, each { id: 'r123', name, level } or null.
   */
  function pickAreas(relations) {
    const admin = relations
      .filter((r) => r.tags && r.tags.boundary === 'administrative' && /^\d+$/.test(r.tags.admin_level || ''))
      .map((r) => ({ id: 'r' + r.id, name: r.tags['name:en'] || r.tags.name || `#${r.id}`, level: Number(r.tags.admin_level), tags: r.tags }));
    const pick = (r) => (r ? { id: r.id, name: r.name, level: r.level } : null);
    const country = admin.find((r) => r.level === 2);
    const cityish = admin.filter((r) => r.level >= 4 && r.level <= 8).sort((a, b) => b.level - a.level);
    const iso = country ? String(country.tags['ISO3166-1'] || country.tags['ISO3166-1:alpha2'] || '').toUpperCase() : '';
    const own = CITY_LEVEL[iso];
    const city = (own && cityish.find((r) => r.level === own)) ||
      cityish.find((r) => CITY_TAG.test(r.tags.place || '') || CITY_TAG.test(r.tags.border_type || '')) ||
      cityish.find((r) => r.level === 8) || cityish[0];
    const floor = city ? city.level : 2;
    const district = admin.filter((r) => r.level > floor && r.level <= 10).sort((a, b) => a.level - b.level)[0];
    return { country: pick(country), city: pick(city), district: pick(district) };
  }

  /** Douglas–Peucker on [lat, lng] points; keeps both ends. tol in degrees. */
  function simplifyLine(points, tol) {
    if (points.length <= 2) return points.slice();
    const keep = new Uint8Array(points.length);
    keep[0] = keep[points.length - 1] = 1;
    const stack = [[0, points.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const [ay, ax] = points[a];
      const [by, bx] = points[b];
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      let worst = -1;
      let at = -1;
      for (let i = a + 1; i < b; i++) {
        const [py, px] = points[i];
        let d;
        if (len2 === 0) d = (px - ax) ** 2 + (py - ay) ** 2;
        else {
          const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
          d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
        }
        if (d > worst) { worst = d; at = i; }
      }
      if (worst > tol * tol) {
        keep[at] = 1;
        stack.push([a, at], [at, b]);
      }
    }
    return points.filter((_, i) => keep[i]);
  }

  /**
   * Point in a boundary given as its member ways ([[lat, lng], …] each), in any
   * order. Even–odd crossings over all segments, so the ways don't need to be
   * stitched into rings, and holes and exclaves just work.
   */
  function inWays(lat, lng, ways) {
    let inside = false;
    for (const w of ways) {
      for (let i = 1; i < w.length; i++) {
        const [yi, xi] = w[i];
        const [yj, xj] = w[i - 1];
        if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
      }
    }
    return inside;
  }

  /** [south, west, north, east] around a boundary's ways. */
  function waysBox(ways) {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const w of ways) {
      for (const [lat, lng] of w) {
        if (lat < box[0]) box[0] = lat;
        if (lng < box[1]) box[1] = lng;
        if (lat > box[2]) box[2] = lat;
        if (lng > box[3]) box[3] = lng;
      }
    }
    return box;
  }

  /**
   * Scoop's own district outlines (districts.geojson), for cities where
   * OpenStreetMap has no admin boundaries below the city. Ids sit in a range
   * OSM relations won't reach (r900000000000+), so they fit the same columns.
   * Returns [{ id, name, box, ways, size }]; bad features are skipped.
   */
  function parseDistricts(geojson) {
    const out = [];
    for (const f of (geojson && geojson.features) || []) {
      const p = f.properties || {};
      const g = f.geometry || {};
      if (!/^r9\d{11}$/.test(p.id || '') || !p.name) continue;
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      const ways = polys.flat().filter((r) => Array.isArray(r) && r.length >= 4).map((r) => r.map(([lng, lat]) => [lat, lng]));
      if (!ways.length) continue;
      const box = waysBox(ways);
      out.push({ id: p.id, name: String(p.name).slice(0, 120), box, ways, size: (box[2] - box[0]) * (box[3] - box[1]) });
    }
    return out;
  }

  /** The smallest of these districts containing [lat, lng], or null. */
  function districtAt(lat, lng, districts) {
    let best = null;
    for (const d of districts) {
      const b = d.box;
      if (lat < b[0] || lat > b[2] || lng < b[1] || lng > b[3]) continue;
      if ((!best || d.size < best.size) && inWays(lat, lng, d.ways)) best = d;
    }
    return best;
  }

  // ---------- trends ----------

  /** Start (local time) of the day, week (Monday) or month containing t. */
  function periodStart(t, unit) {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    if (unit === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    if (unit === 'month') d.setDate(1);
    return d.getTime();
  }

  /**
   * Totals per day / week / month for the last `count` periods, oldest first.
   * events: [{ t, v }]. Returns [{ start, value }].
   */
  function trendBuckets(events, unit, count, now = Date.now()) {
    const starts = [];
    const d = new Date(periodStart(now, unit));
    for (let i = 0; i < count; i++) {
      starts.unshift(d.getTime());
      if (unit === 'day') d.setDate(d.getDate() - 1);
      else if (unit === 'week') d.setDate(d.getDate() - 7);
      else d.setMonth(d.getMonth() - 1);
    }
    const index = new Map(starts.map((s, i) => [s, i]));
    const out = starts.map((start) => ({ start, value: 0 }));
    for (const e of events) {
      const i = index.get(periodStart(e.t, unit));
      if (i !== undefined) out[i].value += e.v;
    }
    return out;
  }

  /** Current and longest run of consecutive local days with a walk. */
  function streaks(walkStarts, now = Date.now()) {
    const dayOf = (ms) => {
      const d = new Date(ms);
      return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
    };
    const days = [...new Set(walkStarts.map(dayOf))].sort((a, b) => a - b);
    let longest = 0;
    let run = 0;
    for (let i = 0; i < days.length; i++) {
      run = i > 0 && days[i] === days[i - 1] + 1 ? run + 1 : 1;
      longest = Math.max(longest, run);
    }
    // A streak is still alive if you walked today or yesterday.
    const today = dayOf(now);
    const last = days[days.length - 1];
    const current = last !== undefined && today - last <= 1 ? run : 0;
    return { current, longest };
  }

  /**
   * Badges your own walks already earn, worked out on the device (the server
   * awards the same ones, plus the check-in badges, once you sign in).
   * stats: { walks, hexes, km, longestStreak, maxVisits }
   */
  function localBadges(stats) {
    const out = new Set();
    if (stats.walks > 0) out.add('first_walk');
    if (stats.hexes >= 100) out.add('hex_100');
    if (stats.hexes >= 1000) out.add('hex_1000');
    if (stats.hexes >= 10000) out.add('hex_10000');
    if (stats.km >= 42.2) out.add('marathon');
    if (stats.km >= 500) out.add('km_500');
    if (stats.longestStreak >= 7) out.add('streak_7');
    if (stats.longestStreak >= 30) out.add('streak_30');
    if (stats.maxVisits >= 10) out.add('regular');
    return out;
  }

  /** Overlap between two sets of (display) cells. */
  function compare(mine, theirs) {
    let both = 0;
    for (const c of mine) if (theirs.has(c)) both++;
    return { both, onlyMine: mine.size - both, onlyTheirs: theirs.size - both };
  }

  /**
   * Returns cell => true when the cell's centre is inside a privacy zone.
   * zones: [{ lat, lng, r }] with r in metres.
   */
  function zoneFilter(zones, cellToLatLng, distance) {
    if (!zones || !zones.length) return () => false;
    return (cell) => {
      const [lat, lng] = cellToLatLng(cell);
      return zones.some((z) => distance({ lat, lng }, z) <= z.r);
    };
  }

  /** What was uploaded for a cell, to spot changes. */
  function cellSig(x) {
    return `${x.v}|${x.l}|${x.a ? x.a.join(',') : ''}`;
  }

  /**
   * Cells that changed since the last sync, in the shape sync_cells() takes:
   * { c, t: first visit, l: last visit, v: visits, a: [country, city, district] | undefined }.
   * synced: { cell: cellSig of what was uploaded }. areaOf(cell) returns the
   * area ids or null when not looked up yet.
   */
  function syncDelta(visited, visitCount, lastSeen, areaOf, synced, isHidden) {
    const out = [];
    for (const [c, t] of visited) {
      if (isHidden(c)) continue;
      const a = areaOf(c);
      const x = { c, t, l: lastSeen.get(c) || t, v: visitCount(c) };
      if (a) x.a = [a.country || '', a.city || '', a.district || ''];
      if (synced[c] !== cellSig(x)) out.push(x);
    }
    return out;
  }

  /**
   * Whether a hex from syncDelta() can be uploaded now. It needs its country
   * (so points land in the right areas), unless it's in one of Scoop's own
   * districts (the server fills in their country and city) or it has waited
   * long enough (last visit before `cutoff`).
   */
  function readyToUpload(x, cutoff) {
    if (x.a && (x.a[0] || OWN_DISTRICT.test(x.a[2] || ''))) return true;
    return x.l < cutoff;
  }
  const OWN_DISTRICT = /^r9\d{11}$/;

  /**
   * Merge your own hexes and walks from the server into this device's maps
   * (after a reinstall, on a second phone, or walks recorded on another device).
   * Never deletes or lowers anything: earliest first visit, latest last visit
   * and highest visit count win. Returns how many hexes are new, how many
   * existing ones changed (walked again elsewhere) and how many walks were added.
   * cellRows: [{ cell, first_visited, last_visited, visits }]
   * walkRows: [{ started_at, ended_at, km, new_cells }]
   */
  function mergeRemote(local, cellRows, walkRows, isValidCell = () => true) {
    const { visited, visits, lastSeen, walks } = local;
    let cells = 0;
    let warmed = 0;
    for (const r of cellRows || []) {
      const t = Date.parse(r.first_visited);
      if (!r.cell || !isValidCell(r.cell) || !Number.isFinite(t)) continue;
      const l = Math.max(t, Date.parse(r.last_visited) || t);
      const prev = visited.get(r.cell);
      let changed = false;
      if (prev === undefined) cells++;
      if (prev === undefined || t < prev) {
        visited.set(r.cell, prev === undefined ? t : Math.min(prev, t));
        changed = true;
      }
      const n = Math.max(1, r.visits | 0);
      if (n > (visits.get(r.cell) || 1)) {
        visits.set(r.cell, n);
        changed = true;
      }
      if (l > (lastSeen.get(r.cell) || 0)) {
        lastSeen.set(r.cell, l);
        changed = true;
      }
      if (changed && prev !== undefined) warmed++;
    }
    const known = new Set(walks.map((w) => w.start));
    let added = 0;
    for (const r of walkRows || []) {
      const start = Date.parse(r.started_at);
      const end = Date.parse(r.ended_at);
      if (!Number.isFinite(start) || !Number.isFinite(end) || known.has(start)) continue;
      walks.push({ start, end, km: Number(r.km) || 0, newCells: r.new_cells | 0 });
      known.add(start);
      added++;
    }
    if (added) walks.sort((a, b) => a.start - b.start);
    return { cells, warmed, walks: added };
  }

  /** Top x% from a rank among n people, counting from the middle of your place. */
  function topPercent(rank, total) {
    return total > 0 ? Math.round(((rank - 0.5) / total) * 1000) / 10 : 100;
  }

  function chunk(list, size) {
    const out = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  }

  function validUsername(name) {
    return /^[a-z0-9_]{3,20}$/.test(name);
  }

  function timeAgo(ms, now = Date.now()) {
    const s = Math.max(0, Math.round((now - ms) / 1000));
    if (s < 60) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} h ago`;
    const d = Math.round(h / 24);
    if (d < 7) return `${d} d ago`;
    return new Date(ms).toLocaleDateString();
  }

  // ---------- landmarks ----------

  /** Don't tell you about the same landmark again for this long. */
  const LANDMARK_QUIET_MS = 12 * 3600000;

  /**
   * The landmarks to tell you about in the hex you just entered (a hex can
   * hold several): someone else's, not found by you yet, and not ones you were
   * told about in the last `quietMs`. `alerted` maps landmark id → when you
   * were last told.
   */
  function landmarksToAlert(here, alerted, now = Date.now(), quietMs = LANDMARK_QUIET_MS) {
    return (here || []).filter((l) => !l.mine && !l.found_by_me && now - (alerted[l.id] || 0) >= quietMs);
  }

  /** "👍 4 · 👎 1", or null before anyone has voted. */
  function landmarkRating(l) {
    return l.ups || l.downs ? `👍 ${l.ups || 0} · 👎 ${l.downs || 0}` : null;
  }

  /** Forget alerts older than `quietMs`, so the record doesn't grow forever. */
  function pruneAlerted(alerted, now = Date.now(), quietMs = LANDMARK_QUIET_MS) {
    const out = {};
    for (const [id, t] of Object.entries(alerted || {})) if (now - t < quietMs) out[id] = t;
    return out;
  }

  /** "You're the 3rd explorer to find it" */
  function ordinal(n) {
    const v = n % 100;
    const suffix = v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
    return `${n}${suffix}`;
  }

  // ---------- belonging: neighbourhood firsts ----------

  /** The five firsts a newcomer works through, in order. Keep in sync with my_firsts(). */
  const FIRSTS = ['walked', 'found', 'met', 'coffee', 'left'];

  /** How many firsts are done. `state` maps each key in FIRSTS to true when done. */
  function firstsDone(state) {
    return FIRSTS.filter((k) => state && state[k]).length;
  }

  /** The first one not done yet, or null when you're a local. */
  function nextFirst(state) {
    return FIRSTS.find((k) => !(state && state[k])) || null;
  }

  /** A glyph and short name for each first, for the progress steps. */
  const FIRST_GLYPHS = {
    walked: { glyph: '🚶', label: 'First walk' },
    found: { glyph: '🔍', label: 'Found a landmark' },
    met: { glyph: '🤝', label: 'Walked with someone' },
    coffee: { glyph: '☕', label: 'Had a coffee' },
    left: { glyph: '⚑', label: 'Left a landmark' },
  };

  /**
   * Firsts done now that weren't in `seen` (the state last celebrated).
   * With no `seen` yet nothing is new: what you'd already done before
   * celebrations existed isn't celebrated out of the blue.
   */
  function newFirsts(seen, now) {
    if (!seen || !now) return [];
    return FIRSTS.filter((k) => now[k] && !seen[k]);
  }

  /**
   * The headline for a walk summary: the best true thing about it.
   * walk: { km, newCells, points }; past: earlier walks [{ km, newCells }];
   * streak: days in a row including this walk.
   * Returns { text, big } where big means it's worth a celebration.
   */
  function walkHeadline(walk, past = [], streak = 0) {
    const n = walk.newCells || 0;
    const hexes = `${n.toLocaleString()} new hex${n === 1 ? '' : 'es'}`;
    if (!past.length) return { text: n ? `Your first walk · ${hexes}` : 'Your first walk', big: true };
    const mostNew = Math.max(0, ...past.map((w) => w.newCells || 0));
    const longest = Math.max(0, ...past.map((w) => w.km || 0));
    if (n >= 5 && n > mostNew) return { text: `${hexes} · your most in one walk`, big: true };
    if (walk.km >= 0.5 && walk.km > longest) return { text: n ? `Your longest walk yet · ${hexes}` : 'Your longest walk yet', big: true };
    if (streak >= 2 && n) return { text: `${hexes} · ${streak} days in a row`, big: true };
    if (streak >= 2) return { text: `${streak} days in a row`, big: true };
    if (n) return { text: hexes, big: true };
    if (walk.points >= 1) return { text: 'Your map, warmed back up', big: true };
    return { text: 'Walk saved', big: false };
  }

  /**
   * The build number inside a release tag or version name: "v1.0.42" and
   * "1.0.42" are 42. CI numbers every build and names its release after it
   * (see .github/workflows/android.yml). Null when there isn't one, or it's 0
   * (a local build, which CI never produced).
   */
  function releaseNumber(name) {
    const m = /^v?\d+\.\d+\.(\d+)$/.exec(String(name || '').trim());
    const n = m ? Number(m[1]) : 0;
    return n > 0 ? n : null;
  }

  /** Whether the latest release is newer than the installed version. False when either is unknown. */
  function updateAvailable(installed, latestTag) {
    const a = releaseNumber(installed);
    const b = releaseNumber(latestTag);
    return a !== null && b !== null && b > a;
  }

  /** A SHA-256 digest as 64 upper-case hex digits, from "ab:cd:…" or "abcd…"; null if it isn't one. */
  function sha256Hex(s) {
    const hex = String(s || '').replace(/[\s:]/g, '').toUpperCase();
    return /^[0-9A-F]{64}$/.test(hex) ? hex : null;
  }

  /** The certificate a release's APK is signed with: CI writes it in the release notes. */
  function releaseSigner(notes) {
    const m = /Signing certificate SHA-256:\s*`?([0-9A-Fa-f:]+)`?/.exec(String(notes || ''));
    return m ? sha256Hex(m[1]) : null;
  }

  /**
   * Whether Android would refuse to install a release over this build, because
   * it's signed with another key. False when either certificate is unknown.
   */
  function signedByOtherKey(mySigner, notes) {
    const mine = sha256Hex(mySigner);
    const theirs = releaseSigner(notes);
    return mine !== null && theirs !== null && mine !== theirs;
  }

  /**
   * The H3 cells covering a lat/lng box at `res`. The points go in as
   * [lat, lng] with isGeoJson false: passing true reads them as [lng, lat]
   * and asks about the mirror-image place (Cairo becomes the sea off Alexandria).
   */
  function boxCells(h3, south, west, north, east, res) {
    return h3.polygonToCells([[south, west], [north, west], [north, east], [south, east]], res, false);
  }

  /** A district's weekly warmth goal, in %. Keep in sync with warmth_goal(). */
  const WARMTH_GOAL = 50;

  /** About five minutes on foot. */
  const NEAR_METERS = 400;

  /**
   * The landmark to point a newcomer to: someone else's that you haven't found.
   * A welcome (left for newcomers) within `welcomeReach` metres wins over the
   * rest; then the nearest, and the better rated of two equally near.
   * `dist(l)` is how far away it is in metres. Returns { l, m } or null.
   */
  function pickWelcome(marks, dist, welcomeReach = 2000) {
    const open = (marks || []).filter((l) => !l.mine && !l.found_by_me)
      .map((l) => ({ l, m: dist(l) }))
      .filter((x) => Number.isFinite(x.m));
    const near = (a, b) => a.m - b.m || (b.l.ups || 0) - (a.l.ups || 0);
    const welcomes = open.filter((x) => x.l.welcome && x.m <= welcomeReach).sort(near);
    if (welcomes.length) return welcomes[0];
    return open.sort(near)[0] || null;
  }

  /** "300 m", "1.2 km": rounded, as you'd say it. */
  function walkDistance(m) {
    if (m < 1000) return `${Math.max(50, Math.round(m / 50) * 50)} m`;
    return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
  }

  // ---------- belonging: circles ----------

  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  // Keep in sync with circle_check_in(): from half an hour before until two hours after.
  const CHECK_IN_BEFORE_MS = 30 * 60000;
  const CHECK_IN_AFTER_MS = 2 * 3600000;

  /** "Thursdays 18:00" */
  function circleSchedule(weekday, at) {
    return `${WEEKDAYS[weekday] || '?'}s ${at}`;
  }

  /** "Nour", "Nour and Omar", "Nour, Omar and Laila" */
  function nameList(names) {
    const n = (names || []).filter(Boolean);
    if (n.length <= 1) return n[0] || '';
    return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
  }

  /** The others coming on a walk ("in" or on their way), by first name. */
  function whoIsIn(people, meId) {
    return (people || []).filter((p) => p.id !== meId && (p.approved !== false) && (p.rsvp === 'in' || p.rsvp === 'omw' || p.checked_in))
      .map((p) => p.name);
  }

  /** When a walk is, said from now: "in 1 hour", "in 25 min", "now", "started 10 min ago", or null when further off. */
  function walkWhen(startsAt, now = Date.now()) {
    const d = startsAt - now;
    const min = Math.round(Math.abs(d) / 60000);
    if (d > 0) {
      if (min > 120) return null;
      if (min >= 55) return `in ${Math.round(min / 60)} hour${Math.round(min / 60) === 1 ? '' : 's'}`;
      return min <= 2 ? 'now' : `in ${min} min`;
    }
    if (min <= 2) return 'now';
    return min < 60 ? `started ${min} min ago` : `started ${Math.floor(min / 60)} h ago`;
  }

  /** Whether you can check in for a walk starting at `startsAt`. */
  function checkInOpen(startsAt, now = Date.now()) {
    return now >= startsAt - CHECK_IN_BEFORE_MS && now <= startsAt + CHECK_IN_AFTER_MS;
  }

  /** Hexes walked together: everyone's, each hex once. `byPerson` maps person → iterable of hex ids. */
  function togetherHexes(byPerson) {
    const all = new Set();
    for (const cells of Object.values(byPerson || {})) for (const c of cells) all.add(c);
    return all.size;
  }

  /** A circle invite code from a link (…?circle=7KQ2AB3C) or the code itself. */
  function parseCircleInvite(text) {
    const m = String(text || '').match(/(?:circle=)?([0-9a-f]{8})\b/i);
    return m ? m[1].toUpperCase() : null;
  }

  /** GPX imports: only walks from the last week, and each one only once. */
  const GPX_MAX_AGE_MS = 7 * DAY_MS;
  const GPX_FUTURE_SLACK_MS = 10 * 60000; // a phone clock a few minutes ahead is fine

  /**
   * Why a recorded track can't be imported, or null if it can.
   * points: [{time}] in order; walks: [{start}] already on this device
   * (including those restored from your account).
   */
  function gpxImportProblem(points, walks, now = Date.now()) {
    if (!points || !points.length) return 'no points in this track';
    const start = points[0].time;
    const end = points[points.length - 1].time;
    if (start < now - GPX_MAX_AGE_MS) return 'older than a week. Only walks from the last 7 days can be imported';
    if (end > now + GPX_FUTURE_SLACK_MS) return 'its times are in the future';
    if ((walks || []).some((w) => w.start === start)) return 'already imported';
    return null;
  }

  /** Pull an invite code out of a pasted link or code. */
  function parseInvite(text) {
    // A personal code ("ZAM-7KQ2-XM4P": one person, 7 days), or an old-style permanent one.
    const p = String(text || '').match(/(?:invite=|\b)([a-z]{3}-[a-z0-9]{4}-[a-z0-9]{4})\b/i);
    if (p) return p[1].toUpperCase();
    const m = String(text || '').match(/(?:invite=)?([0-9a-f]{8})\b/i);
    return m ? m[1].toUpperCase() : null;
  }



  /**
   * The alert when friends pass you on the friends board: `names` who passed
   * you (newest first), and your rank among `total` (you and your friends) now.
   */
  function rankPassMessage(names, rank, total) {
    const list = (names || []).filter(Boolean);
    const who = list.length > 3 ? `${list.slice(0, 2).join(', ')} and ${list.length - 2} others` : nameList(list);
    return {
      title: `${who || 'A friend'} passed you`,
      body: rank && total > 1 ? `You're #${rank} of ${total} friends now. A walk wins it back.` : 'A walk wins your place back.',
    };
  }

  // ---------- places you've explored ----------

  const placeRows = (rows) => (rows || []).filter((r) => r && r.id && r.kind !== 'none');

  /** How many countries, cities and districts my_places() rows cover. */
  function placeCounts(rows) {
    const out = { countries: 0, cities: 0, districts: 0 };
    for (const r of placeRows(rows)) {
      if (r.kind === 'country') out.countries++;
      else if (r.kind === 'city') out.cities++;
      else if (r.kind === 'district') out.districts++;
    }
    return out;
  }

  /** "3 countries · 7 cities · 19 districts" (zeros left out; '' for none). */
  function placesLine(counts) {
    const c = counts || {};
    return [[c.countries, 'country', 'countries'], [c.cities, 'city', 'cities'], [c.districts, 'district', 'districts']]
      .filter(([n]) => n > 0)
      .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
      .join(' · ');
  }

  /**
   * my_places() rows as a tree: countries → cities → districts, biggest first.
   * A district whose city isn't one of yours (or isn't known) goes in its
   * country's `other`; one with no country either, and cities with no
   * country, go in a country-less group with id null. `unplaced`: hexes with
   * no tags at all.
   */
  function placesTree(rows) {
    const node = (r) => ({ id: r.id, name: r.name || null, hexes: Number(r.hexes) || 0,
      first: r.first_visited || null, last: r.last_visited || null });
    const byHexes = (a, b) => b.hexes - a.hexes || String(a.id).localeCompare(String(b.id));
    const countries = new Map();
    const cities = new Map();
    const loose = { id: null, name: null, hexes: 0, first: null, last: null, cities: [], other: [] };
    const countryOf = (id) => (id && countries.get(id)) || loose;
    const unplaced = (rows || []).filter((r) => r && r.kind === 'none').reduce((n, r) => n + (Number(r.hexes) || 0), 0);
    const list = placeRows(rows);
    for (const r of list) if (r.kind === 'country') countries.set(r.id, Object.assign(node(r), { cities: [], other: [] }));
    for (const r of list) {
      if (r.kind !== 'city') continue;
      const c = Object.assign(node(r), { districts: [] });
      cities.set(r.id, c);
      countryOf(r.country).cities.push(c);
    }
    for (const r of list) {
      if (r.kind !== 'district') continue;
      const city = r.city && cities.get(r.city);
      if (city) city.districts.push(node(r));
      else countryOf(r.country).other.push(node(r));
    }
    const tidy = (c) => {
      c.cities.sort(byHexes);
      c.other.sort(byHexes);
      for (const ci of c.cities) ci.districts.sort(byHexes);
      return c;
    };
    const out = [...countries.values()].sort(byHexes).map(tidy);
    if (loose.cities.length || loose.other.length) out.push(tidy(loose));
    return { countries: out, unplaced };
  }

  // ---------- the home card: one thing, picked for the moment ----------

  const GREY_AFTER_DAYS = 60;      // a hex walked longer ago than this shows grey
  const FADE_SOON_DAYS = 3;        // "go grey in 2 days" counts hexes this close to it
  const FADE_MIN_HEXES = 3;        // fewer than this isn't worth a card
  const BACK_AFTER_DAYS = 5;       // no walk for this long: welcome back
  const JUST_WALKED_MS = 90 * 60000;
  const CIRCLE_CARD_AFTER_MS = 2 * 3600000; // the circle card stays until two hours after the start

  /**
   * Your hexes that turn grey within `soon` days. `entries` is [cell, lastSeen] pairs.
   * @returns {{ cells: string[], daysLeft: number }} daysLeft is the soonest, rounded up
   */
  function fadingSoon(entries, now, soon = FADE_SOON_DAYS) {
    const cells = [];
    let daysLeft = Infinity;
    for (const [cell, t] of entries) {
      const age = (now - t) / DAY_MS;
      if (age < GREY_AFTER_DAYS - soon || age > GREY_AFTER_DAYS) continue;
      cells.push(cell);
      daysLeft = Math.min(daysLeft, Math.max(0, Math.ceil(GREY_AFTER_DAYS - age)));
    }
    return { cells, daysLeft: cells.length ? daysLeft : 0 };
  }

  /** How many different days you've walked this week (from Monday, local time). */
  function weekWalkDays(starts, now) {
    const monday = new Date(now);
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const days = new Set();
    for (const s of starts) {
      if (s < monday.getTime() || s > now) continue;
      const d = new Date(s);
      days.add(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`);
    }
    return days.size;
  }

  const sameDay = (a, b) => {
    const x = new Date(a), y = new Date(b);
    return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
  };

  /**
   * Which card the home sheet shows. First match wins:
   * your circle walks today, you just finished a walk, your hexes fade within days,
   * you haven't walked for a while, otherwise a suggested loop.
   * @param s.circle      { session, starts, rsvp } for your next circle walk, or null
   * @param s.justWalked  { end } of the walk you just finished, or null
   * @param s.fadingCount hexes near you going grey soon
   * @param s.lastWalkStart start of your latest walk, or null if you've never walked
   * @param s.dismissed   Set of card keys you closed: 'circle:<session>', 'done:<end>', 'fading', 'back'
   * @returns {'circle' | 'done' | 'fading' | 'back' | 'loop'}
   */
  function pickHomeCard({ now, circle = null, justWalked = null, fadingCount = 0, lastWalkStart = null, dismissed = new Set() }) {
    if (circle && circle.rsvp !== 'out' && sameDay(circle.starts, now) && now < circle.starts + CIRCLE_CARD_AFTER_MS
      && !dismissed.has(`circle:${circle.session}`)) return 'circle';
    if (justWalked && now - justWalked.end < JUST_WALKED_MS && !dismissed.has(`done:${justWalked.end}`)) return 'done';
    if (fadingCount >= FADE_MIN_HEXES && !dismissed.has('fading')) return 'fading';
    if (lastWalkStart !== null && now - lastWalkStart >= BACK_AFTER_DAYS * DAY_MS && !dismissed.has('back')) return 'back';
    return 'loop';
  }

  /** "today", "tomorrow", "in 3 days" */
  function inDays(n) {
    if (n <= 0) return 'today';
    if (n === 1) return 'tomorrow';
    return `in ${n} days`;
  }

  // ---------- first open: planning the first walk ----------

  /** Calendar days from a to b (local time): 0 the same day, 1 the next, -1 the day before. */
  function daysBetween(a, b) {
    const x = new Date(a), y = new Date(b);
    const dx = Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
    const dy = Date.UTC(y.getFullYear(), y.getMonth(), y.getDate());
    return Math.round((dy - dx) / DAY_MS);
  }

  /**
   * When the first walk could be: right now, later today (6 pm, or a couple of
   * hours from now in the evening; tomorrow evening once it's late), tomorrow
   * morning at 8, and the weekend (the first Saturday at least two days away,
   * at 9). Times are local.
   * @returns {{ id: 'now'|'today'|'evening'|'tomorrow'|'weekend', at: number, next?: boolean }[]}
   */
  function firstWalkTimes(now) {
    const at = (days, h, m = 0) => {
      const d = new Date(now);
      d.setDate(d.getDate() + days);
      d.setHours(h, m, 0, 0);
      return d.getTime();
    };
    const out = [{ id: 'now', at: now }];
    let later = at(0, 18);
    if (later - now < 90 * 60000) {
      // Evening already: about two hours from now, on the half hour.
      const half = 30 * 60000;
      later = Math.ceil((now + 2 * 3600000) / half) * half;
    }
    if (later <= at(0, 21)) out.push({ id: 'today', at: later });
    else out.push({ id: 'evening', at: at(1, 18) });
    out.push({ id: 'tomorrow', at: at(1, 8) });
    const day = new Date(now).getDay();
    let toSat = (6 - day + 7) % 7;
    if (toSat < 2) toSat += 7;
    out.push({ id: 'weekend', at: at(toSat, 9), next: toSat >= 7 });
    return out;
  }

  /**
   * A calendar file (.ics) with one event and an alert when it starts. Made on the
   * phone and handed to the calendar app: nothing is sent anywhere.
   */
  function calendarEvent({ start, minutes = 15, title, description = '', url = '', uid, stamp = Date.now() }) {
    const fmt = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
    // Lines longer than 75 characters are folded onto the next, which starts with a space.
    const fold = (line) => {
      const parts = [];
      let rest = line;
      while (rest.length > 75) { parts.push(rest.slice(0, 75)); rest = ' ' + rest.slice(75); }
      parts.push(rest);
      return parts.join('\r\n');
    };
    const lines = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Scoop//First walk//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'BEGIN:VEVENT', `UID:${uid || `${start}@scoop`}`, `DTSTAMP:${fmt(stamp)}`, `DTSTART:${fmt(start)}`,
      `DTEND:${fmt(start + minutes * 60000)}`, `SUMMARY:${esc(title)}`,
      description ? `DESCRIPTION:${esc(description)}` : null, url ? `URL:${url}` : null,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`, 'TRIGGER:PT0M', 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR',
    ].filter(Boolean);
    return lines.map(fold).join('\r\n') + '\r\n';
  }

  // ---------- tips: one a day, about something you haven't tried ----------

  /** "Later" puts a tip off for 1, then 3, then 7 days; other tips can come in between. */
  const TIP_LATER_DAYS = [1, 3, 7];

  /**
   * The tip to show now, or null. `candidates` are tip keys in order of
   * preference, already narrowed to what fits (not tried, signed in where it
   * needs it). state: { off, lastShown, snoozed: { key: until } }
   */
  function pickTip(candidates, state, now) {
    const s = state || {};
    if (s.off) return null;
    if (s.lastShown && daysBetween(s.lastShown, now) === 0) return null;
    const snoozed = s.snoozed || {};
    return candidates.find((k) => !(snoozed[k] > now)) || null;
  }

  /** The state after "Later" on a tip: it waits a while, and no other tip comes today. */
  function tipLater(state, key, now) {
    const s = { ...(state || {}), lastShown: now, snoozed: { ...((state && state.snoozed) || {}) }, laters: { ...((state && state.laters) || {}) } };
    const n = s.laters[key] || 0;
    const days = TIP_LATER_DAYS[Math.min(n, TIP_LATER_DAYS.length - 1)];
    const until = new Date(now);
    until.setDate(until.getDate() + days);
    until.setHours(0, 0, 0, 0);
    s.snoozed[key] = until.getTime();
    s.laters[key] = n + 1;
    return s;
  }

  // ---------- app events (events.js; log_events() in the Supabase migration) ----------

  const EVENT_NAME = /^[a-z][a-z_]{1,39}$/;
  const EVENT_KEY = /^[a-z][a-z_]{0,29}$/;
  const EVENT_QUEUE_MAX = 200;

  /**
   * An event's props as log_events() keeps them: up to 12 keys of [a-z_], each
   * a boolean, a finite number (none with 4+ decimals, like a coordinate) or a
   * string (80 characters, coordinates stripped). Anything else is left out.
   */
  function cleanEventProps(props) {
    const out = {};
    if (!props || typeof props !== 'object' || Array.isArray(props)) return out;
    let n = 0;
    for (const k of Object.keys(props).sort()) {
      if (n >= 12) break;
      const v = props[k];
      if (!EVENT_KEY.test(k)) continue;
      if (typeof v === 'boolean') out[k] = v;
      else if (typeof v === 'number') {
        if (!Number.isFinite(v) || Math.abs(v) >= 1e9 || /\.\d{4,}/.test(String(v))) continue;
        out[k] = v;
      } else if (typeof v === 'string') out[k] = v.replace(/-?\d{1,3}\.\d{4,}/g, '…').slice(0, 80);
      else continue;
      n++;
    }
    return out;
  }

  /** The queue with this event added, or unchanged if the name isn't one log_events() takes. Oldest dropped past the cap. */
  function queueEvent(queue, name, props, at, session) {
    if (!EVENT_NAME.test(String(name || ''))) return queue;
    const ev = { name, at, props: cleanEventProps(props) };
    if (session) ev.session = session;
    const q = (Array.isArray(queue) ? queue : []).concat([ev]);
    return q.length > EVENT_QUEUE_MAX ? q.slice(q.length - EVENT_QUEUE_MAX) : q;
  }

  return {
    GREY_AFTER_DAYS, FADE_SOON_DAYS, FADE_MIN_HEXES, BACK_AFTER_DAYS, JUST_WALKED_MS,
    fadingSoon, weekWalkDays, pickHomeCard, inDays,
    daysBetween, firstWalkTimes, calendarEvent, TIP_LATER_DAYS, pickTip, tipLater,
    CHECKIN_KINDS, LANDMARK_KINDS, LANDMARK_POINTS, LANDMARK_QUIET_MS, BADGES, KUDOS, DAY_MS, HALF_LIFE_DAYS, CORE_SCALE,
    checkinPoints, regularBonus, heat, hexValue, hexScore, visitGain, inRing, inCore,
    pickAreas, simplifyLine, inWays, waysBox, parseDistricts, districtAt, periodStart, trendBuckets,
    streaks, localBadges, compare, zoneFilter, cellSig, syncDelta, readyToUpload, mergeRemote, topPercent, chunk, validUsername, timeAgo, parseInvite,
    landmarksToAlert, landmarkRating, pruneAlerted, ordinal,
    FIRSTS, FIRST_GLYPHS, newFirsts, walkHeadline, NEAR_METERS, WARMTH_GOAL, firstsDone, nextFirst, pickWelcome, walkDistance,
    WEEKDAYS, CHECK_IN_BEFORE_MS, CHECK_IN_AFTER_MS, circleSchedule, nameList, whoIsIn, walkWhen, checkInOpen, togetherHexes,
    parseCircleInvite, releaseNumber, updateAvailable, sha256Hex, releaseSigner, signedByOtherKey, boxCells, gpxImportProblem, GPX_MAX_AGE_MS,
    placeCounts, placesLine, placesTree, rankPassMessage,
    EVENT_QUEUE_MAX, cleanEventProps, queueEvent,
  };
});
