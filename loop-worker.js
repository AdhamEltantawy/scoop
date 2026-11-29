/* Scoop loop worker: builds the street graph and plans loops off the main thread,
 * so the map never freezes and other loop lengths can be planned ahead (home.js).
 *
 * Messages in:
 *   { type: 'graph', key, ways }   compact ways from streets.js; replies { type: 'cells', key, cells }
 *   { type: 'plan', id, key, start, minutes, seed, tries, now, lastSeen, cooling, hidden, landmarks }
 *                                  replies { type: 'loops', id, loops } or { type: 'loops', id, error }
 * `lastSeen` is [cell, time] pairs, `cooling` hexes to treat as cooling (fading ones),
 * `hidden` hexes in privacy zones (never counted or returned), `landmarks` hexes
 * with a landmark on them (loops try to pass them).
 */
/* global importScripts, ScoopRoutes, h3 */
importScripts('vendor/h3-js.umd.js', 'routes-core.js');

const graphs = new Map(); // key -> graph; the last two
const expand = (ways) => ways.map(([id, highway, nodes, g]) => ({
  type: 'way', id, nodes, tags: { highway },
  geometry: nodes.map((_, i) => (g[2 * i] === null ? null : { lat: g[2 * i], lon: g[2 * i + 1] })),
}));

self.onmessage = (e) => {
  const m = e.data || {};
  if (m.type === 'graph') {
    if (!graphs.has(m.key)) {
      graphs.set(m.key, ScoopRoutes.buildGraph(expand(m.ways), h3));
      while (graphs.size > 2) graphs.delete(graphs.keys().next().value);
    }
    const cells = new Set();
    for (const edge of graphs.get(m.key).edges) for (const c of edge.cells) cells.add(c);
    self.postMessage({ type: 'cells', key: m.key, cells: [...cells] });
    return;
  }
  if (m.type === 'plan') {
    const g = graphs.get(m.key);
    if (!g) { self.postMessage({ type: 'loops', id: m.id, error: 'no graph' }); return; }
    const seen = new Map(m.lastSeen || []);
    const cooling = new Set(m.cooling || []);
    const hidden = new Set(m.hidden || []);
    const status = (c) => (cooling.has(c) ? 'cooling' : ScoopRoutes.cellStatus(seen.get(c), m.now));
    try {
      const loops = ScoopRoutes.suggestLoops(g, m.start, status, {
        minutes: m.minutes, seed: m.seed, tries: m.tries, hidden: (c) => hidden.has(c), landmarks: m.landmarks || [],
      });
      self.postMessage({ type: 'loops', id: m.id, loops });
    } catch (err) {
      self.postMessage({ type: 'loops', id: m.id, error: String(err && err.message || err) });
    }
  }
};
