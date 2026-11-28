/* Scoop streets: the walkable streets around you, for suggested loops (home.js).
 *
 * Streets come from OpenStreetMap through Overpass, in fixed ~1 km tiles
 * (routes-core.js: streetTiles), so a request names a rough area, never the
 * spot you're standing on. Each tile is kept on the phone for two weeks and
 * used even when stale if Overpass can't be reached. Servers are tried in turn:
 * the public ones are free and often busy.
 *
 *   const g = await ScoopStreets.graphNear({ lat, lng }, 1300);  // null if no streets could be had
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
  const REQUEST_GAP_MS = 1100; // be gentle with the free servers
  const TIMEOUT_MS = 45000;
  const RETRY_AFTER_MS = 10 * 60000; // after every server failed for a tile

  // ---------- storage: IndexedDB, else memory ----------

  const memory = new Map();
  let dbPromise = null;
  function db() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open('scoop-streets', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('tiles');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
    return dbPromise;
  }
  async function readTile(key) {
    if (memory.has(key)) return memory.get(key);
    const d = await db();
    if (!d) return null;
    return new Promise((resolve) => {
      try {
        const req = d.transaction('tiles').objectStore('tiles').get(key);
        req.onsuccess = () => { if (req.result) memory.set(key, req.result); resolve(req.result || null); };
        req.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  }
  async function writeTile(key, value) {
    memory.set(key, value);
    const d = await db();
    if (!d) return;
    try {
      const store = d.transaction('tiles', 'readwrite').objectStore('tiles');
      store.put(value, key);
      // Keep the newest few tiles; streets elsewhere can be fetched again.
      const all = store.getAll();
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        if (!all.result || keys.result.length <= KEEP_TILES) return;
        const order = keys.result.map((k, i) => [k, all.result[i].at]).sort((a, b) => a[1] - b[1]);
        for (const [k] of order.slice(0, order.length - KEEP_TILES)) { store.delete(k); memory.delete(k); }
      };
    } catch (e) {
      // Not stored: it's fetched again next time.
    }
  }

  // ---------- Overpass ----------

  /** Overpass ways -> a compact form: [id, highway, [node ids], [lat, lng, lat, lng…]] */
  const compact = (elements) => elements.filter((w) => w.type === 'way' && w.geometry && w.nodes).map((w) => [
    w.id, (w.tags && w.tags.highway) || '', w.nodes,
    w.geometry.flatMap((p) => (p ? [Math.round(p.lat * 1e6) / 1e6, Math.round(p.lon * 1e6) / 1e6] : [null, null])),
  ]);
  const expand = (ways) => ways.map(([id, highway, nodes, g]) => ({
    type: 'way', id, nodes, tags: { highway },
    geometry: nodes.map((_, i) => (g[2 * i] === null ? null : { lat: g[2 * i], lon: g[2 * i + 1] })),
  }));

  let lastRequest = 0;
  const failedAt = new Map();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function fetchTile(key) {
    for (const url of SERVERS) {
      const wait = lastRequest + REQUEST_GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      lastRequest = Date.now();
      const ctl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'data=' + encodeURIComponent(R.overpassQuery(key)),
          signal: ctl ? ctl.signal : undefined,
        });
        if (!res.ok) throw new Error(`Overpass ${res.status}`);
        const json = await res.json();
        if (!json || !Array.isArray(json.elements)) throw new Error('Overpass sent no streets');
        return compact(json.elements);
      } catch (err) {
        // Try the next server.
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  }

  /** One tile's ways, fresh if we can get them, stale if we can't, null if neither. */
  async function tile(key) {
    const kept = await readTile(key);
    if (kept && Date.now() - kept.at < FRESH_MS) return kept.ways;
    const online = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (online && !(Date.now() - (failedAt.get(key) || 0) < RETRY_AFTER_MS)) {
      const ways = await fetchTile(key);
      if (ways) {
        await writeTile(key, { at: Date.now(), ways });
        return ways;
      }
      failedAt.set(key, Date.now());
    }
    return kept ? kept.ways : null;
  }

  // ---------- the graph ----------

  let built = null; // { key, graph }
  let pending = null; // { key, promise }

  /**
   * The street graph covering `radius` metres around `p`, or null when some tile
   * near you couldn't be had at all. Built once per set of tiles.
   */
  async function graphNear(p, radius = 1300) {
    const keys = R.streetTiles(p, radius);
    const key = keys.join(' ');
    if (built && built.key === key) return built.graph;
    if (pending && pending.key === key) return pending.promise;
    const promise = (async () => {
      const ways = [];
      let missing = 0;
      for (const k of keys) {
        const t = await tile(k);
        if (t) ways.push(...t);
        else missing++;
      }
      if (!ways.length) return null;
      const graph = R.buildGraph(expand(ways), window.h3);
      // A tile that couldn't be had is tried again next time; the rest still make loops.
      if (!missing) built = { key, graph };
      return graph;
    })().finally(() => { if (pending && pending.key === key) pending = null; });
    pending = { key, promise };
    return promise;
  }

  window.ScoopStreets = { graphNear };
})();
