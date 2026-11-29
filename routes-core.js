/* Scoop: suggested walking loops, planned on OpenStreetMap streets and scored by
 * the hexes they warm. Pure functions shared by the app and the unit tests
 * (tests/routes-core.test.mjs). No DOM, no network: the caller fetches streets
 * with overpassQuery() and passes in the h3 library.
 *
 *   const g = ScoopRoutes.buildGraph(overpassJson.elements, h3);
 *   const loops = ScoopRoutes.suggestLoops(g, here, (cell) => ScoopRoutes.cellStatus(lastSeen.get(cell), now));
 *
 * How a loop is planned: try a few hundred loops from the start through two or
 * three waypoints and back, each leg a shortest path that avoids streets already
 * used; score each by the hexes it crosses (cooling first, then never walked);
 * keep the best few that differ from each other. Landmarks nearby (their hexes)
 * pull waypoints towards them and add to a loop's score when it passes one.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScoopRoutes = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  const WALK_M_PER_MIN = 80; // about 4.8 km/h
  const DAY_MS = 86400000;
  const RES = 10; // the map's hex size

  // What a metre of each street type costs to walk. Busy roads are allowed (Cairo
  // rarely tags sidewalks) but discouraged; footways and quiet streets are preferred.
  // Cairo's bridges are often trunk roads: walkable, but only worth it to cross.
  const STREET_COST = {
    pedestrian: 0.85, footway: 0.9, living_street: 0.9, path: 0.95, cycleway: 1, track: 1, corridor: 1,
    residential: 1, unclassified: 1, service: 1.05, tertiary: 1.1, tertiary_link: 1.1,
    steps: 1.3, secondary: 1.3, secondary_link: 1.3, primary: 1.6, primary_link: 1.6,
    trunk: 2.2, trunk_link: 2.2,
  };
  const MIN_COST = Math.min(...Object.values(STREET_COST));
  const OTHER_COST = 1.2;
  const BUSY = /^(primary|secondary|trunk)/;

  // What a hex is worth to walk, by its state in your history.
  const VALUE = { cooling: 3, new: 2, faded: 1.5, warm: 0.3 };
  // A landmark on the way is worth a few new hexes: a reason to walk that street.
  const LANDMARK_VALUE = 6;

  /** A hex's state, the same rule as the home card: walked 30–60 days ago is cooling. */
  function cellStatus(lastSeen, now) {
    if (!lastSeen) return 'new';
    const days = (now - lastSeen) / DAY_MS;
    if (days < 30) return 'warm';
    return days <= 60 ? 'cooling' : 'faded';
  }

  // ---------- fetching streets ----------

  // Streets are fetched in fixed tiles (0.01° ≈ 1 km) so a request names a
  // rough area, never where you are standing, and tiles can be cached.
  const TILE_DEG = 0.01;

  /** The tiles (south-west corners, as "lat,lng" keys) that cover `radius` metres around a point. */
  function streetTiles(p, radius) {
    const dLat = radius / 111320;
    const dLng = radius / (111320 * Math.cos(p.lat * Math.PI / 180));
    const snap = (v) => Math.floor(v / TILE_DEG + 1e-9);
    const out = [];
    for (let i = snap(p.lat - dLat); i <= snap(p.lat + dLat); i++) {
      for (let j = snap(p.lng - dLng); j <= snap(p.lng + dLng); j++) {
        out.push(`${(i * TILE_DEG).toFixed(2)},${(j * TILE_DEG).toFixed(2)}`);
      }
    }
    return out;
  }

  /** The tile key a point falls in. */
  function tileOf(lat, lng) {
    const snap = (v) => (Math.floor(v / TILE_DEG + 1e-9) * TILE_DEG).toFixed(2);
    return `${snap(lat)},${snap(lng)}`;
  }

  /**
   * Overpass QL for the walkable streets in one or more tile keys from streetTiles(),
   * as one request for the box around them all.
   */
  function overpassQuery(tiles) {
    const list = (Array.isArray(tiles) ? tiles : [tiles]).map((t) => t.split(',').map(Number));
    const s = Math.min(...list.map((t) => t[0])), w = Math.min(...list.map((t) => t[1]));
    const n = Math.max(...list.map((t) => t[0])) + TILE_DEG, e = Math.max(...list.map((t) => t[1])) + TILE_DEG;
    const box = [s, w, n, e].map((v) => v.toFixed(2)).join(',');
    const kinds = Object.keys(STREET_COST).join('|');
    return `[out:json][timeout:25];way["highway"~"^(${kinds})$"]["foot"!~"^(no|private)$"]["access"!~"^(no|private)$"](${box});out geom qt;`;
  }

  /**
   * Overpass ways -> the tiles they touch, for keeping each tile on its own.
   * Only the tiles in `keys` are returned, each with a list (empty if no street).
   */
  function waysByTile(elements, keys) {
    const out = new Map(keys.map((k) => [k, []]));
    for (const w of elements) {
      if (w.type !== 'way' || !w.geometry) continue;
      const touched = new Set();
      for (const p of w.geometry) if (p) touched.add(tileOf(p.lat, p.lon));
      for (const k of touched) if (out.has(k)) out.get(k).push(w);
    }
    return out;
  }

  // ---------- the street graph ----------

  function distance(a, b) {
    const R = 6371000, r = Math.PI / 180;
    const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  /**
   * Overpass `out geom` ways (from one or more tiles; repeats are fine) -> a graph whose
   * edges know their length, walking cost and the hexes they cross.
   */
  function buildGraph(elements, h3, res = RES) {
    const nodes = new Map();
    const edges = [];
    const seenWays = new Set();
    for (const w of elements) {
      if (w.type !== 'way' || !w.geometry || !w.nodes || seenWays.has(w.id)) continue;
      seenWays.add(w.id);
      const tags = w.tags || {};
      if (tags.area === 'yes') continue;
      const mult = STREET_COST[tags.highway] ?? OTHER_COST;
      w.nodes.forEach((id, i) => {
        const at = w.geometry[i];
        if (at && !nodes.has(id)) nodes.set(id, { id, lat: at.lat, lng: at.lon, adj: [], comp: 0 });
      });
      for (let i = 1; i < w.nodes.length; i++) {
        const a = nodes.get(w.nodes[i - 1]), b = nodes.get(w.nodes[i]);
        if (!a || !b || a === b) continue;
        const len = distance(a, b);
        const cells = new Set();
        const steps = Math.max(1, Math.ceil(len / 8));
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          cells.add(h3.latLngToCell(a.lat + (b.lat - a.lat) * t, a.lng + (b.lng - a.lng) * t, res));
        }
        const e = { i: edges.length, a: a.id, b: b.id, len, cost: len * mult, cells: [...cells], highway: tags.highway };
        edges.push(e);
        a.adj.push(e);
        b.adj.push(e);
      }
    }
    // Label connected pieces. Nothing is dropped: an island whose bridges are missing
    // from the data (Zamalek!) is still a fine place to walk.
    const pieceSize = new Map();
    let piece = 0;
    for (const n of nodes.values()) {
      if (n.comp) continue;
      piece++;
      let size = 0;
      const stack = [n];
      n.comp = piece;
      while (stack.length) {
        const u = stack.pop();
        size++;
        for (const e of u.adj) {
          const v = nodes.get(e.a === u.id ? e.b : e.a);
          if (!v.comp) { v.comp = piece; stack.push(v); }
        }
      }
      pieceSize.set(piece, size);
    }
    return { nodes, edges, pieceSize };
  }

  /** The closest street point to `p` on a real street network, skipping stray fragments. */
  function nearestNode(g, p, minPiece = 100) {
    let best = null, bd = Infinity;
    for (const n of g.nodes.values()) {
      if (g.pieceSize.get(n.comp) < minPiece) continue;
      const d = distance(n, p);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  class Heap {
    constructor() { this.a = []; }
    get size() { return this.a.length; }
    push(v, p) {
      const a = this.a;
      a.push([p, v]);
      for (let i = a.length - 1; i > 0;) {
        const j = (i - 1) >> 1;
        if (a[j][0] <= a[i][0]) break;
        [a[i], a[j]] = [a[j], a[i]];
        i = j;
      }
    }
    pop() {
      const a = this.a, top = a[0], last = a.pop();
      if (a.length) {
        a[0] = last;
        for (let i = 0; ;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < a.length && a[l][0] < a[m][0]) m = l;
          if (r < a.length && a[r][0] < a[m][0]) m = r;
          if (m === i) break;
          [a[i], a[m]] = [a[m], a[i]];
          i = m;
        }
      }
      return top[1];
    }
  }

  const other = (e, id) => (e.a === id ? e.b : e.a);

  /** Walking distance in metres from node `from` to every node within `maxLen`. */
  function reach(g, from, maxLen) {
    const dist = new Map([[from, 0]]);
    const heap = new Heap();
    const done = new Set();
    heap.push(from, 0);
    while (heap.size) {
      const u = heap.pop();
      if (done.has(u)) continue;
      done.add(u);
      const du = dist.get(u);
      for (const e of g.nodes.get(u).adj) {
        const v = other(e, u), d = du + e.len;
        if (d <= maxLen && d < (dist.get(v) ?? Infinity)) { dist.set(v, d); heap.push(v, d); }
      }
    }
    return dist;
  }

  /** The cheapest path (A*) between two nodes, with edges made dearer by `penalty` (edge index -> factor). */
  function shortestPath(g, from, to, penalty = new Map()) {
    if (from === to) return [];
    const goal = g.nodes.get(to);
    if (!goal) return null;
    const h = (id) => distance(g.nodes.get(id), goal) * MIN_COST;
    const cost = new Map([[from, 0]]);
    const prev = new Map();
    const heap = new Heap();
    const done = new Set();
    heap.push(from, h(from));
    while (heap.size) {
      const u = heap.pop();
      if (u === to) break;
      if (done.has(u)) continue;
      done.add(u);
      const cu = cost.get(u);
      for (const e of g.nodes.get(u).adj) {
        const v = other(e, u);
        if (done.has(v)) continue;
        const c = cu + e.cost * (penalty.get(e.i) || 1);
        if (c < (cost.get(v) ?? Infinity)) { cost.set(v, c); prev.set(v, e); heap.push(v, c + h(v)); }
      }
    }
    if (!prev.has(to)) return null;
    const path = [];
    for (let v = to; v !== from;) {
      const e = prev.get(v);
      path.push(e);
      v = other(e, v);
    }
    return path.reverse();
  }

  // ---------- loops ----------

  function random(seed) {
    let t = seed >>> 0;
    return () => {
      t += 0x6d2b79f5;
      let x = Math.imul(t ^ (t >>> 15), 1 | t);
      x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }

  const bearing = (a, b) => Math.atan2(b.lng - a.lng, b.lat - a.lat);

  function jaccard(a, b) {
    let inter = 0;
    for (const x of a) if (b.has(x)) inter++;
    return inter / (a.size + b.size - inter);
  }

  /**
   * Suggest walking loops from `start` ({lat, lng}).
   * @param status  (cell) => 'new' | 'cooling' | 'faded' | 'warm'
   * @param opts.minutes  time you have (default 20)
   * @param opts.count    loops to return (default 3)
   * @param opts.tries    loops to try (default 400)
   * @param opts.seed     same seed, same loops ("Another route" can bump it)
   * @param opts.hidden   (cell) => true for hexes in a privacy zone: never counted or returned
   * @param opts.landmarks hexes with a landmark on them: loops try to pass them
   * @returns best first: { points: [[lat, lng]…], length, minutes, cells, counts, landmarks, overlap, busy, score }
   *          (`landmarks`: the landmark hexes the loop passes, in walking order)
   */
  function suggestLoops(g, start, status, opts = {}) {
    const { minutes = 20, count = 3, tries = 400, seed = 1, hidden = () => false } = opts;
    const marks = new Set((opts.landmarks || []).filter((c) => !hidden(c)));
    const target = minutes * WALK_M_PER_MIN;
    const s = nearestNode(g, start);
    if (!s) return [];
    const valueOf = (cell) => (hidden(cell) ? 0 : (marks.has(cell) ? LANDMARK_VALUE : 0) + (VALUE[status(cell)] || 0));

    // Waypoints a sensible distance away, more likely where the hexes are worth walking.
    const pool = [];
    for (const [id, d] of reach(g, s.id, target * 0.5)) {
      if (d < target * 0.12 || d > target * 0.45) continue;
      let v = 0;
      for (const e of g.nodes.get(id).adj) for (const c of e.cells) v = Math.max(v, valueOf(c));
      pool.push({ id, w: 0.2 + v });
    }
    if (!pool.length) return [];
    const total = pool.reduce((t, p) => t + p.w, 0);
    const rand = random(seed);
    const pick = () => {
      let x = rand() * total;
      for (const p of pool) { x -= p.w; if (x <= 0) return p.id; }
      return pool[pool.length - 1].id;
    };

    const candidates = [];
    for (let t = 0; t < tries; t++) {
      const k = Math.min(pool.length, rand() < 0.5 ? 2 : 3);
      const ws = [];
      while (ws.length < k) {
        const id = pick();
        if (!ws.includes(id)) ws.push(id);
      }
      // Visit the waypoints in order around the start, so the walk goes round, not back and forth.
      const from = rand() * Math.PI * 2;
      const turn = (id) => (bearing(s, g.nodes.get(id)) - from + 4 * Math.PI) % (2 * Math.PI);
      ws.sort((x, y) => turn(x) - turn(y));
      const stops = [s.id, ...ws, s.id];
      const penalty = new Map();
      const route = [];
      let ok = true;
      for (let i = 1; i < stops.length && ok; i++) {
        const leg = shortestPath(g, stops[i - 1], stops[i], penalty);
        if (!leg) ok = false;
        else for (const e of leg) { route.push(e); penalty.set(e.i, 5); }
      }
      if (!ok || !route.length) continue;
      const length = route.reduce((m, e) => m + e.len, 0);
      if (length < target * 0.88 || length > target * 1.1) continue;
      candidates.push(scoreLoop(g, s.id, route, length, target, status, hidden, marks));
    }

    candidates.sort((a, b) => b.score - a.score);
    const chosen = [];
    for (const c of candidates) {
      if (chosen.every((o) => jaccard(o.cellSet, c.cellSet) < 0.45)) chosen.push(c);
      if (chosen.length === count) break;
    }
    return chosen.map(({ cellSet, ...loop }) => loop);
  }

  function scoreLoop(g, startId, route, length, target, status, hidden, marks = new Set()) {
    const used = new Set();
    const cellSet = new Set();
    let repeated = 0, busy = 0;
    for (const e of route) {
      if (used.has(e.i)) repeated += e.len;
      used.add(e.i);
      if (BUSY.test(e.highway || '')) busy += e.len;
      for (const c of e.cells) if (!hidden(c)) cellSet.add(c);
    }
    const counts = { new: 0, cooling: 0, faded: 0, warm: 0 };
    for (const c of cellSet) counts[status(c)]++;
    // A Set keeps first-seen order, so these come in the order you walk past them.
    const landmarks = marks.size ? [...cellSet].filter((c) => marks.has(c)) : [];
    const value = counts.cooling * VALUE.cooling + counts.new * VALUE.new + counts.faded * VALUE.faded + counts.warm * VALUE.warm
      + landmarks.length * LANDMARK_VALUE;
    const overlap = repeated / length;
    busy /= length;
    const points = [[g.nodes.get(startId).lat, g.nodes.get(startId).lng]];
    let at = startId;
    for (const e of route) {
      at = other(e, at);
      const n = g.nodes.get(at);
      points.push([n.lat, n.lng]);
    }
    return {
      points, length, minutes: length / WALK_M_PER_MIN, cells: [...cellSet], cellSet, counts, landmarks, overlap, busy,
      // Hex value, less any street walked twice or busy road, closer to the time asked is better.
      score: value * (1 - overlap) ** 2 * (1 - 0.7 * busy) * (1 - Math.abs(length - target) / target),
    };
  }

  return {
    WALK_M_PER_MIN, STREET_COST, VALUE, LANDMARK_VALUE, TILE_DEG,
    cellStatus, streetTiles, tileOf, overpassQuery, waysByTile, distance, buildGraph, nearestNode, reach, shortestPath, suggestLoops,
  };
});
