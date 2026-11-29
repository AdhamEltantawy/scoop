import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const routes = require('../routes-core.js');
const h3 = require('../vendor/h3-js.umd.js');

const DAY = 86400000;
const N = 12; // a 12 × 12 street grid
const STEP = 80; // metres between streets
const ORIGIN = { lat: 30.06, lng: 31.215 };
const dLat = STEP / 111320;
const dLng = STEP / (111320 * Math.cos(ORIGIN.lat * Math.PI / 180));
const at = (r, c) => ({ lat: ORIGIN.lat + r * dLat, lng: ORIGIN.lng + c * dLng });
const id = (r, c) => r * N + c + 1;
const CENTER = at(5, 5);
const FRAGMENT = { lat: CENTER.lat + 0.00003, lng: CENTER.lng + 0.00003 }; // 4 m from the centre

/** Overpass-shaped ways: rows and columns of residential streets, the top row a primary road,
 *  the left column a footway, plus a stray two-point footway right next to the centre. */
function gridWays() {
  const ways = [];
  const way = (wid, ids, points, highway) => ways.push({
    type: 'way', id: wid, nodes: ids, geometry: points.map((p) => ({ lat: p.lat, lon: p.lng })), tags: { highway },
  });
  for (let r = 0; r < N; r++) {
    const cs = [...Array(N).keys()];
    way(1000 + r, cs.map((c) => id(r, c)), cs.map((c) => at(r, c)), r === N - 1 ? 'primary' : 'residential');
  }
  for (let c = 0; c < N; c++) {
    const rs = [...Array(N).keys()];
    way(2000 + c, rs.map((r) => id(r, c)), rs.map((r) => at(r, c)), c === 0 ? 'footway' : 'residential');
  }
  way(9000, [90001, 90002], [FRAGMENT, { lat: FRAGMENT.lat + 0.0001, lng: FRAGMENT.lng }], 'footway');
  return ways;
}

const graph = routes.buildGraph(gridWays(), h3);
const eastOfCentre = (cell) => h3.cellToLatLng(cell)[1] > CENTER.lng + 150 / 96000;
const allNew = () => 'new';

function connected(path, from, to) {
  let here = from;
  for (const e of path) {
    assert.ok(e.a === here || e.b === here, 'each step starts where the last one ended');
    here = e.a === here ? e.b : e.a;
  }
  assert.equal(here, to);
}

test('hex states follow the home card: 30–60 days is cooling', () => {
  const now = Date.UTC(2026, 10, 28);
  assert.equal(routes.cellStatus(undefined, now), 'new');
  assert.equal(routes.cellStatus(now - 2 * DAY, now), 'warm');
  assert.equal(routes.cellStatus(now - 29.9 * DAY, now), 'warm');
  assert.equal(routes.cellStatus(now - 30 * DAY, now), 'cooling');
  assert.equal(routes.cellStatus(now - 60 * DAY, now), 'cooling');
  assert.equal(routes.cellStatus(now - 61 * DAY, now), 'faded');
});

test('street tiles are fixed 0.01° squares that never name the exact spot', () => {
  const tiles = routes.streetTiles({ lat: 30.0625, lng: 31.2205 }, 800);
  assert.ok(tiles.includes('30.06,31.22'));
  assert.ok(tiles.length >= 4 && tiles.length <= 9, `got ${tiles.length}`);
  for (const t of tiles) assert.match(t, /^\d+\.\d{2},\d+\.\d{2}$/);
  // Two different spots in the same tile ask for exactly the same thing.
  assert.deepEqual(routes.streetTiles({ lat: 30.0650, lng: 31.2250 }, 100), ['30.06,31.22']);
  assert.deepEqual(routes.streetTiles({ lat: 30.0635, lng: 31.2268 }, 100), ['30.06,31.22']);
  // Near an edge, the neighbouring tile comes too.
  assert.deepEqual(routes.streetTiles({ lat: 30.0601, lng: 31.2250 }, 50), ['30.05,31.22', '30.06,31.22']);
});

test('the Overpass query asks for walkable streets in one tile, bridges included', () => {
  const q = routes.overpassQuery('30.06,31.22');
  assert.ok(q.includes('(30.06,31.22,30.07,31.23)'));
  assert.ok(q.includes('trunk'), "Cairo's bridges are trunk roads");
  assert.ok(q.includes('footway') && q.includes('residential'));
  assert.ok(q.includes('["foot"!~"^(no|private)$"]'));
  assert.ok(q.endsWith('out geom qt;'), 'geometry included, quickest sort order');
});

test('the graph links every street segment and knows the hexes each one crosses', () => {
  assert.equal(graph.nodes.size, N * N + 2);
  assert.equal(graph.edges.length, 2 * N * (N - 1) + 1);
  for (const e of graph.edges) {
    assert.ok(e.cells.length >= 1);
    for (const c of e.cells) assert.equal(h3.getResolution(c), 10);
  }
  assert.deepEqual([...graph.pieceSize.values()].sort((a, b) => a - b), [2, N * N]);
  // Footways are cheaper to walk than primary roads of the same length.
  const foot = graph.edges.find((e) => e.highway === 'footway' && e.len > 50);
  const primary = graph.edges.find((e) => e.highway === 'primary');
  assert.ok(foot.cost / foot.len < primary.cost / primary.len);
});

test('the same way from two tiles counts once, and areas are skipped', () => {
  const ways = gridWays();
  const square = { type: 'way', id: 7000, nodes: [1, 2, 1], geometry: [ways[0].geometry[0], ways[0].geometry[1], ways[0].geometry[0]], tags: { highway: 'pedestrian', area: 'yes' } };
  const g = routes.buildGraph([...ways, ...ways, square], h3);
  assert.equal(g.edges.length, graph.edges.length);
});

test('the start snaps to the street network, not a stray fragment next to it', () => {
  const n = routes.nearestNode(graph, FRAGMENT);
  assert.equal(n.id, id(5, 5));
  assert.equal(routes.nearestNode(routes.buildGraph(gridWays().slice(-1), h3), FRAGMENT), null);
});

test('shortest paths are connected and avoid busy roads when a quiet one is close', () => {
  const corner = routes.shortestPath(graph, id(0, 0), id(N - 1, N - 1));
  connected(corner, id(0, 0), id(N - 1, N - 1));
  const len = corner.reduce((m, e) => m + e.len, 0);
  assert.ok(Math.abs(len - 2 * (N - 1) * STEP) < 5, `grid distance, got ${len}`);

  // Along the top edge, the parallel quiet street beats the primary road.
  const top = routes.shortestPath(graph, id(N - 1, 0), id(N - 1, N - 1));
  connected(top, id(N - 1, 0), id(N - 1, N - 1));
  assert.ok(top.filter((e) => e.highway === 'primary').length === 0);

  assert.deepEqual(routes.shortestPath(graph, id(3, 3), id(3, 3)), []);
  assert.equal(routes.shortestPath(graph, id(3, 3), 90001), null, 'no path to a separate piece');
});

test('a penalty steers the next leg off streets already walked', () => {
  const first = routes.shortestPath(graph, id(2, 2), id(2, 8));
  const penalty = new Map(first.map((e) => [e.i, 5]));
  const second = routes.shortestPath(graph, id(2, 2), id(2, 8), penalty);
  connected(second, id(2, 2), id(2, 8));
  const reused = second.filter((e) => penalty.has(e.i)).length;
  assert.ok(reused < first.length / 2, `reused ${reused} of ${first.length}`);
});

test('reach stops at the distance asked', () => {
  const near = routes.reach(graph, id(5, 5), 2 * STEP + 1);
  assert.equal(near.get(id(5, 5)), 0);
  assert.ok(near.has(id(5, 7)) && near.has(id(6, 6)));
  assert.ok(!near.has(id(5, 8)));
  for (const d of near.values()) assert.ok(d <= 2 * STEP + 1);
});

test('loops start and end where you are, fit the time and differ from each other', () => {
  const loops = routes.suggestLoops(graph, CENTER, allNew, { minutes: 15, seed: 3 });
  assert.ok(loops.length >= 2 && loops.length <= 3, `got ${loops.length}`);
  const start = graph.nodes.get(id(5, 5));
  for (const l of loops) {
    assert.deepEqual(l.points[0], [start.lat, start.lng]);
    assert.deepEqual(l.points[l.points.length - 1], [start.lat, start.lng]);
    assert.ok(l.length >= 15 * routes.WALK_M_PER_MIN * 0.88 && l.length <= 15 * routes.WALK_M_PER_MIN * 1.1, `length ${l.length}`);
    assert.ok(Math.abs(l.minutes - l.length / routes.WALK_M_PER_MIN) < 1e-9);
    assert.ok(l.overlap < 0.25, `overlap ${l.overlap}`);
    assert.equal(l.counts.new, l.cells.length);
  }
  for (let i = 0; i < loops.length; i++) {
    assert.ok(i === 0 || loops[i - 1].score >= loops[i].score, 'best first');
    for (let j = i + 1; j < loops.length; j++) {
      const a = new Set(loops[i].cells), b = new Set(loops[j].cells);
      const inter = [...a].filter((c) => b.has(c)).length;
      assert.ok(inter / (a.size + b.size - inter) < 0.45, 'loops are not near-copies');
    }
  }
});

test('the same seed gives the same loops', () => {
  const a = routes.suggestLoops(graph, CENTER, allNew, { minutes: 15, seed: 7 });
  const b = routes.suggestLoops(graph, CENTER, allNew, { minutes: 15, seed: 7 });
  assert.deepEqual(a, b);
});

test('the best loop goes where your hexes are cooling', () => {
  const status = (cell) => (eastOfCentre(cell) ? 'cooling' : 'warm');
  const [best] = routes.suggestLoops(graph, CENTER, status, { minutes: 15, seed: 5 });
  assert.ok(best.counts.cooling > best.counts.warm, `cooling ${best.counts.cooling}, warm ${best.counts.warm}`);
});

test('hexes in a privacy zone are never counted or returned', () => {
  const loops = routes.suggestLoops(graph, CENTER, allNew, { minutes: 15, seed: 3, hidden: eastOfCentre });
  assert.ok(loops.length > 0);
  for (const l of loops) {
    assert.ok(l.cells.every((c) => !eastOfCentre(c)));
    assert.equal(l.counts.new, l.cells.length);
  }
});

test('loops lean towards landmarks nearby and say which ones they pass', () => {
  // Two landmarks on street corners a few blocks out, on opposite sides.
  const marks = [at(8, 3), at(2, 8)].map((p) => h3.latLngToCell(p.lat, p.lng, 10));
  const without = routes.suggestLoops(graph, CENTER, allNew, { minutes: 15, seed: 3 });
  const withMarks = routes.suggestLoops(graph, CENTER, allNew, { minutes: 15, seed: 3, landmarks: marks });
  const passed = (loops) => loops.reduce((n, l) => n + l.cells.filter((c) => marks.includes(c)).length, 0);
  assert.ok(withMarks[0].landmarks.length > 0, 'the best loop passes a landmark');
  assert.ok(passed(withMarks) >= passed(without));
  for (const l of withMarks) {
    assert.deepEqual(l.landmarks, l.cells.filter((c) => marks.includes(c)), 'in walking order, only the ones on the way');
  }
  assert.deepEqual(without[0].landmarks, []);
  // A landmark in a privacy zone is never aimed for or named.
  const hiddenMark = routes.suggestLoops(graph, CENTER, allNew, { minutes: 15, seed: 3, landmarks: marks, hidden: (c) => c === marks[0] });
  for (const l of hiddenMark) assert.ok(!l.landmarks.includes(marks[0]));
});

test('no loops when the time asked does not fit the streets around you', () => {
  assert.deepEqual(routes.suggestLoops(graph, CENTER, allNew, { minutes: 200 }), []);
  const fragmentOnly = routes.buildGraph(gridWays().slice(-1), h3);
  assert.deepEqual(routes.suggestLoops(fragmentOnly, FRAGMENT, allNew), []);
});

test('missing tiles are fetched in one request and split back into tiles', () => {
  const q = routes.overpassQuery(['30.05,31.21', '30.06,31.22']);
  assert.ok(q.includes('(30.05,31.21,30.07,31.23)'), 'one box around both tiles');
  assert.equal(routes.tileOf(30.0625, 31.2205), '30.06,31.22');
  assert.equal(routes.tileOf(30.0699, 31.2299), '30.06,31.22');
  assert.equal(routes.tileOf(30.07, 31.23), '30.07,31.23');
  const way = (id, pts) => ({ type: 'way', id, nodes: pts.map((_, i) => id * 10 + i), geometry: pts.map(([lat, lon]) => ({ lat, lon })), tags: { highway: 'residential' } });
  const inOne = way(1, [[30.061, 31.221], [30.062, 31.222]]);
  const across = way(2, [[30.069, 31.225], [30.071, 31.225]]); // crosses into the tile to the north
  const outside = way(3, [[30.081, 31.241], [30.082, 31.242]]);
  const byTile = routes.waysByTile([inOne, across, outside], ['30.06,31.22', '30.07,31.22', '30.05,31.21']);
  assert.deepEqual(byTile.get('30.06,31.22').map((w) => w.id), [1, 2]);
  assert.deepEqual(byTile.get('30.07,31.22').map((w) => w.id), [2]);
  assert.deepEqual(byTile.get('30.05,31.21'), [], 'a tile with no streets is kept as empty, not missing');
  assert.equal(byTile.size, 3);
});
