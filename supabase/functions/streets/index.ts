// Streets for suggested loops, fetched once and kept for everyone (see the
// street_tiles migration). POST { tiles: ["30.06,31.22", …] } (keys from
// routes-core.js streetTiles) -> { tiles: { key: compact ways }, pending: [keys] }.
//
// Tiles kept here come back at once. Missing ones are fetched from Overpass; if that
// takes longer than the answer can wait, they come back as `pending` and the fetch
// carries on in the background, so asking again a little later gets them.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
// Keep in sync with STREET_COST in routes-core.js.
const KINDS = 'pedestrian|footway|living_street|path|cycleway|track|corridor|residential|unclassified|service|'
  + 'tertiary|tertiary_link|steps|secondary|secondary_link|primary|primary_link|trunk|trunk_link';
const TILE = /^-?\d{1,2}\.\d{2},-?\d{1,3}\.\d{2}$/;
const TILE_DEG = 0.01;
const MAX_TILES = 16;
const MAX_SPAN_DEG = 0.055; // tiles asked together lie within a 6 × 6 tile square
const FRESH_MS = 30 * 86400000;
const ANSWER_WITHIN_MS = 20000;   // how long a request waits for a fetch before answering `pending`
const FETCH_FOR_MS = 120000;      // how long a fetch keeps trying the servers in the background
const RETRY_AFTER_MS = 8000;      // after every server failed, before trying again
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const snap = (v: number) => (Math.floor(v / TILE_DEG + 1e-9) * TILE_DEG).toFixed(2);
const tileOf = (lat: number, lng: number) => `${snap(lat)},${snap(lng)}`;

function query(tiles: string[]) {
  const list = tiles.map((t) => t.split(',').map(Number));
  const s = Math.min(...list.map((t) => t[0])), w = Math.min(...list.map((t) => t[1]));
  const n = Math.max(...list.map((t) => t[0])) + TILE_DEG, e = Math.max(...list.map((t) => t[1])) + TILE_DEG;
  const box = [s, w, n, e].map((v) => v.toFixed(2)).join(',');
  return `[out:json][timeout:90];way["highway"~"^(${KINDS})$"]["foot"!~"^(no|private)$"]["access"!~"^(no|private)$"](${box});out geom qt;`;
}

// deno-lint-ignore no-explicit-any
type Way = { type: string; id: number; nodes?: number[]; geometry?: ({ lat: number; lon: number } | null)[]; tags?: any };

/** Overpass ways -> [id, highway, [node ids], [lat, lng, …]] per tile they touch. */
function byTile(elements: Way[], tiles: string[]) {
  const out = new Map<string, unknown[]>(tiles.map((t) => [t, []]));
  for (const w of elements) {
    if (w.type !== 'way' || !w.geometry || !w.nodes) continue;
    const row = [w.id, (w.tags && w.tags.highway) || '', w.nodes,
      w.geometry.flatMap((p) => (p ? [Math.round(p.lat * 1e6) / 1e6, Math.round(p.lon * 1e6) / 1e6] : [null, null]))];
    const touched = new Set<string>();
    for (const p of w.geometry) if (p) touched.add(tileOf(p.lat, p.lon));
    for (const t of touched) out.get(t)?.push(row);
  }
  return out;
}

/** One Overpass request; the elements, or throws. */
async function ask(url: string, body: string, ms: number, aborts: AbortController[]) {
  const ctl = new AbortController();
  aborts.push(ctl);
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Scoop street tiles' },
      body,
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`${res.status}`);
    const data = await res.json();
    if (data && data.remark && /timed out|runtime error|out of memory/i.test(data.remark)) throw new Error('overpass timeout');
    if (!data || !Array.isArray(data.elements)) throw new Error('bad answer');
    return data.elements as Way[];
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch these tiles from whichever server answers first, retrying until FETCH_FOR_MS; then keep them. */
async function fetchTiles(tiles: string[]) {
  const body = 'data=' + encodeURIComponent(query(tiles));
  const deadline = Date.now() + FETCH_FOR_MS;
  let elements: Way[] | null = null;
  while (!elements && Date.now() < deadline - 5000) {
    const aborts: AbortController[] = [];
    try {
      elements = await Promise.any(SERVERS.map((u) => ask(u, body, Math.min(60000, deadline - Date.now()), aborts)));
    } catch (_) {
      await sleep(RETRY_AFTER_MS);
    } finally {
      for (const c of aborts) c.abort();
    }
  }
  if (!elements) {
    // Let the next request try again soon rather than in three minutes.
    await db.from('street_tiles').update({ fetching_since: new Date(Date.now() - 150000).toISOString() }).in('tile', tiles);
    console.error(`streets: no server answered for ${tiles.length} tiles`);
    return;
  }
  const now = new Date().toISOString();
  const rows = [...byTile(elements, tiles)].map(([tile, ways]) => ({ tile, ways, fetched_at: now, fetching_since: null }));
  const { error } = await db.from('street_tiles').upsert(rows, { onConflict: 'tile' });
  if (error) console.error('streets: could not keep tiles', error.message);
}

async function kept(tiles: string[]) {
  const { data, error } = await db.from('street_tiles').select('tile, ways, fetched_at').in('tile', tiles).not('ways', 'is', null);
  if (error) throw error;
  return new Map((data || []).map((r) => [r.tile as string, r]));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST { tiles: [...] }' }, 405);
  let tiles: string[];
  try {
    const body = await req.json();
    tiles = [...new Set<string>(body && Array.isArray(body.tiles) ? body.tiles : [])];
  } catch (_) {
    return json({ error: 'Send JSON: { tiles: ["30.06,31.22", ...] }' }, 400);
  }
  if (!tiles.length || tiles.length > MAX_TILES || !tiles.every((t) => typeof t === 'string' && TILE.test(t))) {
    return json({ error: `Between 1 and ${MAX_TILES} tiles like "30.06,31.22"` }, 400);
  }
  // Tiles are fetched as one box: keep it to the area around one person (about 6 × 6 km).
  const lats = tiles.map((t) => Number(t.split(',')[0])), lngs = tiles.map((t) => Number(t.split(',')[1]));
  if (Math.max(...lats) - Math.min(...lats) > MAX_SPAN_DEG || Math.max(...lngs) - Math.min(...lngs) > MAX_SPAN_DEG) {
    return json({ error: 'Tiles must be next to each other' }, 400);
  }
  try {
    let have = await kept(tiles);
    const stale = (t: string) => !have.has(t) || Date.now() - Date.parse(have.get(t)!.fetched_at) > FRESH_MS;
    const need = tiles.filter(stale);
    if (need.length) {
      const { data: claimed, error } = await db.rpc('claim_street_tiles', { want: need });
      if (error) throw error;
      const mine = (claimed || []) as string[];
      if (mine.length) {
        const job = fetchTiles(mine);
        // @ts-ignore EdgeRuntime is the Supabase runtime: the fetch carries on after we answer.
        EdgeRuntime.waitUntil(job);
        await Promise.race([job, sleep(ANSWER_WITHIN_MS)]);
      } else {
        // Someone else is fetching them: wait a little in case they land.
        await sleep(3000);
      }
      have = await kept(tiles);
    }
    const out: Record<string, unknown> = {};
    const pending: string[] = [];
    for (const t of tiles) {
      const row = have.get(t);
      if (row) out[t] = row.ways; // stale tiles still serve while a fresh copy is fetched
      else pending.push(t);
    }
    return json({ tiles: out, pending });
  } catch (err) {
    console.error('streets:', err instanceof Error ? err.message : err);
    return json({ error: 'Streets are unavailable right now' }, 503);
  }
});
