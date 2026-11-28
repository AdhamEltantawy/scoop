/* Scoop streets: the walkable streets around you, for suggested loops (home.js).
 *
 * Streets come from OpenStreetMap through Overpass, in fixed ~1 km tiles
 * (routes-core.js: streetTiles), so a request names a rough area, never the
 * spot you're standing on. The tiles that are missing are fetched in one
 * request, then each is kept on the phone for two weeks and used even when
 * stale if Overpass can't be reached. Servers are tried in turn: the public
 * ones are free and often busy.
 *
 *   const g = await ScoopStreets.graphNear({ lat, lng }, 1000);  // null if no streets could be had
 *   ScoopStreets.problem  // why the last try got nothing: 'offline' | 'unreachable' | null
 */
(() => {
  'use strict';

  const R = window.ScoopRoutes;
  if (!R || !window.h3) return;

  const cfg = window.SCOOP_CONFIG || {};
  const SERVERS = [...new Set([
    cfg.overpassUrl,
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ].filter(Boolean))];
  const FRESH_MS = 14 * 86400000;
  const KEEP_TILES = 24;
  const TIMEOUT_MS = 25000;          // per server; Overpass is told 25 s too
  const STORAGE_TIMEOUT_MS = 3000;   // a stuck IndexedDB never holds up a loop
  const RETRY_AFTER_MS = 5 * 60000;  // after every server failed, unless asked to retry

  const withTimeout = (promise, ms, fallback) => Promise.race([promise, new Promise((r) => setTimeout(() => r(fallback), ms))]);

  // ---------- storage: IndexedDB, else memory ----------

  const memory = new Map();
  let dbPromise = null;
  function db() {
    if (dbPromise) return dbPromise;
    dbPromise = withTimeout(new Promise((resolve) => {
      try {
        const req = indexedDB.open('scoop-streets', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('tiles');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    }), STORAGE_TIMEOUT_MS, null);
    return dbPromise;
  }
  async function readTile(key) {
    if (memory.has(key)) return memory.get(key);
    const d = await db();
    if (!d) return null;
    return withTimeout(new Promise((resolve) => {
      try {
        const req = d.transaction('tiles').objectStore('tiles').get(key);
        req.onsuccess = () => { if (req.result) memory.set(key, req.result); resolve(req.result || null); };
        req.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    }), STORAGE_TIMEOUT_MS, null);
  }
  async function writeTiles(entries) {
    for (const [k, v] of entries) memory.set(k, v);
    const d = await db();
    if (!d) return;
    try {
      const store = d.transaction('tiles', 'readwrite').objectStore('tiles');
      for (const [k, v] of entries) store.put(v, k);
      // Keep the newest few tiles; streets elsewhere can be fetched again.
      const all = store.getAll();
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        if (!all.result || keys.result.length <= KEEP_TILES) return;
        const order = keys.result.map((k, i) => [k, all.result[i].at]).sort((a, b) => a[1] - b[1]);
        for (const [k] of order.slice(0, order.length - KEEP_TILES)) { store.delete(k); memory.delete(k); }
      };
    } catch (e) {
      // Not stored: fetched again next time.
    }
  }

  // ---------- Overpass ----------

  /** Overpass ways -> a compact form: [id, highway, [node ids], [lat, lng, lat, lng…]] */
  const compact = (ways) => ways.filter((w) => w.nodes).map((w) => [
    w.id, (w.tags && w.tags.highway) || '', w.nodes,
    w.geometry.flatMap((p) => (p ? [Math.round(p.lat * 1e6) / 1e6, Math.round(p.lon * 1e6) / 1e6] : [null, null])),
  ]);
  const expand = (ways) => ways.map(([id, highway, nodes, g]) => ({
    type: 'way', id, nodes, tags: { highway },
    geometry: nodes.map((_, i) => (g[2 * i] === null ? null : { lat: g[2 * i], lon: g[2 * i + 1] })),
  }));

  /** All the streets in these tiles, in one request; null if no server answered. */
  async function fetchTiles(keys) {
    const body = 'data=' + encodeURIComponent(R.overpassQuery(keys));
    for (const url of SERVERS) {
      const ctl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
          signal: ctl ? ctl.signal : undefined,
        });
        if (!res.ok) throw new Error(`Overpass ${res.status}`);
        const json = await res.json();
        // Overpass reports its own timeouts inside a 200 answer.
        if (!json || !Array.isArray(json.elements) || (json.remark && /timed out|runtime error/i.test(json.remark))) {
          throw new Error('Overpass sent no streets');
        }
        return R.waysByTile(json.elements, keys);
      } catch (err) {
        // Try the next server.
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  }

  // ---------- the graph ----------

  let failedAt = 0;
  let built = null; // { key, graph }
  let pending = null; // { key, promise }
  const api = { graphNear, problem: null };

  /**
   * The street graph covering `radius` metres around `p`, or null when no streets
   * could be had. `retry` skips the wait after a failed try.
   */
  async function graphNear(p, radius = 1000, { retry = false } = {}) {
    const keys = R.streetTiles(p, radius);
    const key = keys.join(' ');
    if (built && built.key === key) return built.graph;
    if (pending && pending.key === key) return pending.promise;
    const promise = (async () => {
      const kept = new Map();
      for (const k of keys) {
        const t = await readTile(k);
        if (t) kept.set(k, t);
      }
      const now = Date.now();
      const need = keys.filter((k) => !kept.has(k) || now - kept.get(k).at >= FRESH_MS);
      let missing = need.length;
      api.problem = null;
      if (need.length) {
        const online = typeof navigator === 'undefined' || navigator.onLine !== false;
        if (!online) api.problem = 'offline';
        else if (!retry && now - failedAt < RETRY_AFTER_MS) api.problem = 'unreachable';
        else {
          const got = await fetchTiles(need);
          if (got) {
            const entries = [...got].map(([k, ways]) => [k, { at: Date.now(), ways: compact(ways) }]);
            await writeTiles(entries);
            for (const [k, v] of entries) kept.set(k, v);
            missing = 0;
          } else {
            failedAt = Date.now();
            api.problem = 'unreachable';
          }
        }
      }
      const ways = [...kept.values()].flatMap((t) => t.ways);
      if (!ways.length) return null;
      const graph = R.buildGraph(expand(ways), window.h3);
      // Stale or missing tiles are tried again next time; what we have still makes loops.
      if (!missing) built = { key, graph };
      return graph;
    })().finally(() => { if (pending && pending.key === key) pending = null; });
    pending = { key, promise };
    return promise;
  }

  window.ScoopStreets = api;
})();
