/* Scoop streets: the walkable streets around you, for suggested loops (home.js).
 *
 * Streets come from OpenStreetMap through Overpass, in fixed ~1 km tiles
 * (routes-core.js: streetTiles), so a request names a rough area, never the
 * spot you're standing on. The tiles that are missing are fetched in one
 * request, then each is kept on the phone for two weeks and used even when
 * stale if Overpass can't be reached. Servers are tried in turn: the public
 * ones are free and often busy.
 *
 *   const near = await ScoopStreets.waysNear({ lat, lng }, 1000); // { key, ways } or null; ways go to loop-worker.js
 *   const g = await ScoopStreets.graphNear({ lat, lng }, 1000);   // or the graph, built here
 *   ScoopStreets.problem  // why the last try got nothing: 'offline' | 'unreachable' | null
 *   ScoopStreets.tried    // what each server said last time: ['overpass-api.de: busy', …]
 */
(() => {
  'use strict';

  const R = window.ScoopRoutes;
  if (!R || !window.h3) return;

  const cfg = window.SCOOP_CONFIG || {};
  const MAIN = 'https://overpass-api.de/api/interpreter';
  // Asked at the same time; the first good answer wins. The main server allows only
  // two queries at once per phone, and district lookups (areas.js) may hold them.
  const FIRST = [...new Set([cfg.overpassUrl, MAIN, 'https://overpass.private.coffee/api/interpreter'].filter(Boolean))];
  const BACKUP = ['https://overpass.kumi.systems/api/interpreter'];
  const FRESH_MS = 14 * 86400000;
  const KEEP_TILES = 24;
  const TIMEOUT_MS = 25000;          // per request; Overpass is told 25 s too
  const BUDGET_MS = 65000;           // all tries together
  const BUSY_WAIT_MS = 5000;         // after "too many requests", before asking the main server again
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

  const host = (url) => { try { return new URL(url).host; } catch (e) { return url; } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** One Overpass request. Resolves with the elements; rejects with a short reason a person can read. */
  async function ask(url, body, ms, aborts) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    if (ctl) aborts.push(ctl);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; if (ctl) ctl.abort(); }, ms);
    try {
      let res;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
          signal: ctl ? ctl.signal : undefined,
        });
      } catch (err) {
        throw new Error(timedOut ? 'timed out' : 'no answer');
      }
      if (res.status === 429) throw new Error('busy');
      if (!res.ok) throw new Error(`error ${res.status}`);
      let json;
      try { json = await res.json(); } catch (err) { throw new Error(timedOut ? 'timed out' : 'bad answer'); }
      // Overpass reports its own timeouts inside a 200 answer.
      if (json && json.remark && /timed out|runtime error|out of memory/i.test(json.remark)) throw new Error('timed out on the server');
      if (!json || !Array.isArray(json.elements)) throw new Error('bad answer');
      return json.elements;
    } finally {
      clearTimeout(timer);
    }
  }

  /** All the streets in these tiles; null if no server answered. Each server's reply goes in api.tried. */
  async function fetchTiles(keys) {
    const body = 'data=' + encodeURIComponent(R.overpassQuery(keys));
    const started = Date.now();
    const left = () => BUDGET_MS - (Date.now() - started);
    const tried = new Map();
    api.tried = [];
    const attempt = async (urls, ms) => {
      const aborts = [];
      try {
        return await Promise.any(urls.map((u) => ask(u, body, ms, aborts).catch((err) => {
          tried.set(host(u), err.message);
          throw err;
        })));
      } catch (err) {
        return null;
      } finally {
        for (const c of aborts) c.abort(); // the slower servers needn't keep working
      }
    };
    let elements = await attempt(FIRST, Math.min(TIMEOUT_MS, left()));
    // "Too many requests" clears once the phone's other queries finish: ask again.
    for (let i = 0; !elements && i < 2 && tried.get(host(MAIN)) === 'busy' && left() > BUSY_WAIT_MS + 8000; i++) {
      await sleep(BUSY_WAIT_MS);
      elements = await attempt([MAIN], Math.min(TIMEOUT_MS, left()));
    }
    if (!elements && left() > 8000) elements = await attempt(BACKUP, Math.min(TIMEOUT_MS, left()));
    api.tried = [...tried].map(([h, why]) => `${h}: ${why}`);
    return elements ? R.waysByTile(elements, keys) : null;
  }

  // ---------- the streets around you ----------

  let failedAt = 0;
  let kept = null; // { key, ways } with nothing missing
  let pending = null; // { key, promise }
  const api = { waysNear, graphNear, graphOf, hasFresh, problem: null, tried: [] };

  /**
   * The streets (compact ways) covering `radius` metres around `p`: { key, ways }, or
   * null when none could be had. `key` names the set of tiles. `retry` skips the wait
   * after a failed try; `download: false` only uses what's on the phone.
   */
  async function waysNear(p, radius = 1000, { retry = false, download = true } = {}) {
    const keys = R.streetTiles(p, radius);
    const key = keys.join(' ');
    if (kept && kept.key === key) return kept;
    if (pending && pending.key === key && download) return pending.promise;
    const promise = (async () => {
      const have = new Map();
      for (const k of keys) {
        const t = await readTile(k);
        if (t) have.set(k, t);
      }
      const now = Date.now();
      const need = keys.filter((k) => !have.has(k) || now - have.get(k).at >= FRESH_MS);
      let missing = need.length;
      api.problem = null;
      if (need.length && download) {
        const online = typeof navigator === 'undefined' || navigator.onLine !== false;
        if (!online) api.problem = 'offline';
        else if (!retry && now - failedAt < RETRY_AFTER_MS) api.problem = 'unreachable';
        else {
          const got = await fetchTiles(need);
          if (got) {
            const entries = [...got].map(([k, ways]) => [k, { at: Date.now(), ways: compact(ways) }]);
            await writeTiles(entries);
            for (const [k, v] of entries) have.set(k, v);
            missing = 0;
          } else {
            failedAt = Date.now();
            api.problem = 'unreachable';
          }
        }
      }
      const ways = [...have.values()].flatMap((t) => t.ways);
      if (!ways.length || (!download && missing)) return null;
      const out = { key, ways };
      // Stale or missing tiles are tried again next time; what we have still makes loops.
      if (!missing) kept = out;
      return out;
    })().finally(() => { if (pending && pending.key === key) pending = null; });
    if (download) pending = { key, promise };
    return promise;
  }

  /** True when every tile around `p` is on the phone and fresh: no download needed. */
  async function hasFresh(p, radius) {
    return !!(await waysNear(p, radius, { download: false }));
  }

  /** The street graph for what waysNear() gave, built here (when there's no worker). */
  let built = null;
  function graphOf(near) {
    if (built && built.key === near.key && built.ways === near.ways) return built.graph;
    const graph = R.buildGraph(expand(near.ways), window.h3);
    built = { key: near.key, ways: near.ways, graph };
    return graph;
  }
  async function graphNear(p, radius = 1000, opts = {}) {
    const near = await waysNear(p, radius, opts);
    return near ? graphOf(near) : null;
  }

  window.ScoopStreets = api;
})();
