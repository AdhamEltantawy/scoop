/* Scoop smart home: one card at the bottom of the map, picked for the moment.
 *
 * First match wins (social-core.js: pickHomeCard):
 *   1. your circle walks today      -> who's coming, I'm in / Can't make it
 *   2. you just finished a walk     -> what you changed, and a reminder for next time
 *   3. your hexes go grey in days   -> outlined on the map, with a loop through them
 *   4. no walk for five days        -> a short loop from right here
 *   5. otherwise                    -> a suggested loop (routes-core.js on OSM streets)
 * Every card but the loop can be closed, and the next match takes its place.
 *
 * When the card suggests a loop, Start walk says so ("Start this loop · 20 min")
 * and the loop stays on the map as a guide while you walk it. Loops lean towards
 * landmarks nearby (social.js) and the card names the ones on the way.
 *
 * The card can be pushed down (tap the handle, or swipe it down) to free the
 * map: only its top line stays. A different card comes back up in full.
 *
 * Signed in and in a known district, two pills replace the stats card at the
 * top: this week's district matchup and your own walking days. Signed out, the
 * stats card stays, your walking days sit under it, and the bottom card still
 * works from what's on this phone.
 *
 * Before the first walk (an empty map) the card is a first loop: 15 minutes,
 * every street new. After it, the next loop says it picks up from there.
 * The first walk's summary asks for a weekly aim and a time for the next walk;
 * the first open's plan (onboard.js) sets that time through window.scoopHome.
 */
(() => {
  'use strict';

  const S = window.scoop;
  const kit = window.scoopKit;
  const core = window.ScoopCore;
  const R = window.ScoopRoutes;
  if (!S || !kit || !core || !window.h3) return;

  const { sb, check, h, fill, avatar } = kit;
  const $ = (id) => document.getElementById(id);
  const DAY = 86400000;
  const KEY = {
    minutes: 'scoop.loopMinutes.v1',
    aim: 'scoop.weekAim.v1',
    dismissed: 'scoop.homeDismissed.v1',
    remind: 'scoop.walkRemind.v1',
    plans: 'scoop.loopPlans.v2',
  };
  const MINUTES = [15, 20, 30];
  const AIMS = [2, 3, 4, 5, 7];
  const WARMTH_REFRESH_MS = 5 * 60000;
  const FADE_NEAR_M = 1500;
  const REPLAN_AFTER_M = 150;
  const SLOW_PLAN_MS = 6000;
  const GIVE_UP_MS = 90000; // streets.js gives up within ~70 s; this is the backstop
  const REMIND_ID = 7999998;
  const LN = S.LocalNotifications;

  const load = (k, fallback) => {
    try { const raw = localStorage.getItem(k); return raw === null ? fallback : JSON.parse(raw); } catch (e) { return fallback; }
  };
  const save = (k, v) => {
    try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* fine */ }
  };
  save('scoop.loopPlans.v1', null); // kept loops from before landmarks: planned again
  const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const css = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  // Small stroke icons (static markup).
  const ICONS = {
    route: '<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3.5 3.5 0 000-7H9a3.5 3.5 0 010-7h6.5"/>',
    flame: '<path d="M12 21c-3.9 0-6.5-2.6-6.5-6.1 0-3.4 2.4-5.4 3.6-8.4.9 1.8 2 2.8 3.2 3.2-.3-2.4.5-4.6 2.2-6.7.6 3.6 4 5.9 4 10.6 0 4.3-2.8 7.4-6.5 7.4z"/>',
    hex: '<path d="M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z" stroke-dasharray="3 2.5"/>',
    clock: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    redo: '<path d="M20 11a8 8 0 00-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0014.3 4.9L20 16M20 20v-4h-4"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    free: '<path d="M13 4a1.6 1.6 0 110 .01M10 21l2-6 3 3v3M9.5 11l2.5-3 2.5 2.5L17 11M12 8l-1.5 7"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0113 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
    hexfill: '<path d="M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z" fill="currentColor" stroke="none"/>',
  };
  function icon(name) {
    const span = document.createElement('span');
    span.className = 'hs-icon';
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`;
    return span;
  }

  // ---------- state ----------

  /** district_warmth() and district_matchup() for the district you're in. */
  let warmth = null;
  let warmthAt = 0;
  let loadingWarmth = false;
  /** The planned loops: { key, mode, minutes, start, loops, idx, fading } */
  let plan = null;
  let planning = null; // key being planned
  let planFailedKey = null;
  let planStarted = 0;
  /** Why the last plan found nothing: 'offline' | 'unreachable' | 'slow' | 'none' */
  let planProblem = null;
  let retryNext = false;
  /** Quiet retries after a failure: the street server keeps fetching, so it usually lands. */
  const AUTO_RETRY_MS = [20000, 45000, 90000];
  let autoRetries = 0;
  let autoRetryAt = 0;
  function retryLater(key) {
    if (autoRetries >= AUTO_RETRY_MS.length || planProblem === 'none' || planProblem === 'offline') { autoRetryAt = 0; return; }
    const wait = AUTO_RETRY_MS[autoRetries++];
    autoRetryAt = Date.now() + wait;
    setTimeout(() => {
      if (planFailedKey !== key || S.walking()) return;
      planFailedKey = null;
      retryNext = true;
      render();
    }, wait);
  }
  let historyVersion = 0;
  let seedBump = 0;
  /** The walk you just finished, for the done card. */
  let justWalked = null;
  /** Warmth when the walk started, to say what it changed. */
  let warmthBefore = null;
  /** The loop you set off on: drawn as a guide while you walk. */
  let guide = null;
  /** Which walk this is (1 for your first), from its start, so walk_start and walk_end match. */
  let walkNth = null;
  /** Set by "Walk my own way" just before the walk starts. */
  let freeWalk = false;
  /** The card pushed down to its top line, and which card that was (a new one comes back up). */
  let collapsed = false;
  let collapsedCard = null;
  const fitted = new Set();

  const circles = () => (window.scoopCircles ? window.scoopCircles.circles : []);
  /** Loop length: what you picked, else 15 minutes for your first two walks and 20 after. */
  const minutesPref = () => {
    const fallback = S.walks.length < 2 ? 15 : 20;
    const m = load(KEY.minutes, fallback);
    return MINUTES.includes(m) ? m : fallback;
  };
  /** Walking days a week you aim for: 2 unless you picked another. A weekly aim, not a streak. */
  const aimPref = () => (AIMS.includes(load(KEY.aim, 2)) ? load(KEY.aim, 2) : 2);
  /** The map's home phases: nothing walked yet, or walked and not walking now. */
  const atHome = () => (document.body.dataset.phase === 'idle' || document.body.dataset.phase === 'empty') && !S.walking();
  const firstTime = () => !S.walks.length && !S.visited.size;

  // ---------- app events (events.js) ----------

  const log = (name, props) => { if (window.scoopLog) window.scoopLog(name, props); };
  /** A card's name in events: the kind, or 'first_loop' for the loop before any walk. */
  const cardName = (kind) => (kind === 'loop' && firstTime() ? 'first_loop' : kind);
  /** Cards shown this session, so each is logged once. */
  const shownCards = new Set();

  function dismissed() {
    const all = load(KEY.dismissed, {});
    const now = Date.now();
    let changed = false;
    for (const [k, until] of Object.entries(all)) if (until < now) { delete all[k]; changed = true; }
    if (changed) save(KEY.dismissed, all);
    return new Set(Object.keys(all));
  }
  function dismiss(key, forMs) {
    log('card_closed', { card: key.split(':')[0] });
    const all = load(KEY.dismissed, {});
    all[key] = Date.now() + forMs;
    save(KEY.dismissed, all);
    render();
  }
  const endOfToday = () => { const d = new Date(); d.setHours(23, 59, 59, 999); return d.getTime() - Date.now(); };

  // ---------- warmth and matchup ----------

  function currentDistrict() {
    const here = kit.place();
    return here && here.id && here.name ? { id: here.id, name: here.name, kind: here.kind } : null;
  }

  async function loadWarmth(force = false) {
    if (!kit.profile || loadingWarmth) return;
    const d = currentDistrict();
    if (!d) { warmth = null; render(); return; }
    if (!force && warmth && warmth.district.id === d.id && Date.now() - warmthAt < WARMTH_REFRESH_MS) { render(); return; }
    loadingWarmth = true;
    try {
      const [[r], matchup] = await Promise.all([
        sb.rpc('district_warmth', { district: d.id }).then(check),
        d.kind === 'city' ? null : sb.rpc('district_matchup', { district: d.id }).then(check).then((rows) => rows[0] || null).catch(() => null),
      ]);
      warmth = { ...r, district: d, matchup };
      ['hexes', 'warm', 'pct', 'mine_warm', 'mine_week', 'explorers'].forEach((k) => { warmth[k] = Number(warmth[k]) || 0; });
      warmthAt = Date.now();
    } catch (err) {
      // Offline: keep what we had.
    } finally {
      loadingWarmth = false;
    }
    render();
    const now = currentDistrict();
    if (now && now.id !== d.id) loadWarmth(true);
  }

  // ---------- what's around you ----------

  const here = () => { const p = S.position(); return p ? p.latlng : null; };

  /** Your hexes within reach that go grey in the next few days. */
  function fadingNear() {
    const pos = here();
    if (!pos) return { cells: [], daysLeft: 0 };
    const now = Date.now();
    const soon = [];
    for (const [cell, t] of S.lastSeen) {
      const age = (now - t) / DAY;
      if (age < core.GREY_AFTER_DAYS - core.FADE_SOON_DAYS || age > core.GREY_AFTER_DAYS) continue;
      if (kit.isHidden(cell)) continue;
      const [lat, lng] = h3.cellToLatLng(cell);
      if (kit.distance(pos, { lat, lng }) <= FADE_NEAR_M) soon.push([cell, t]);
    }
    return core.fadingSoon(soon, now);
  }

  /** Your next circle walk, as pickHomeCard wants it. */
  function nextCircle() {
    const list = circles().filter((c) => c.next).sort((a, b) => a.next.starts - b.next.starts);
    const c = list[0];
    if (!c) return null;
    const mine = (c.next.people || []).find((p) => p.id === kit.uid());
    return { c, session: c.next.id, starts: c.next.starts, rsvp: mine ? mine.rsvp : null };
  }

  function pick() {
    const now = Date.now();
    const circle = nextCircle();
    const fading = fadingNear();
    const lastWalk = S.walks.length ? S.walks[S.walks.length - 1] : null;
    const kind = core.pickHomeCard({
      now, circle, justWalked, fadingCount: fading.cells.length,
      lastWalkStart: lastWalk ? lastWalk.start : null, dismissed: dismissed(),
    });
    return { kind, circle, fading };
  }

  // ---------- landmarks on the way ----------

  /** Landmarks within a loop's reach (social.js), or null while they aren't known yet. */
  function landmarksNear(pos) {
    const all = kit.landmarks ? kit.landmarks() : null;
    if (!all) return null;
    return all.filter((l) => {
      if (!l.cell || kit.isHidden(l.cell)) return false;
      const [lat, lng] = h3.cellToLatLng(l.cell);
      return kit.distance(pos, { lat, lng }) <= MAX_RADIUS + 100;
    });
  }
  /** Their hexes, and a short mark of them: a plan is redone when it changes. */
  const landmarkCells = (list) => [...new Set((list || []).map((l) => l.cell))].sort();
  const landmarkMark = (cells) => cells.join(',');

  /** The landmarks a loop passes, in walking order, from what's known now. */
  function landmarksOn(l) {
    if (!l || !l.landmarks || !l.landmarks.length) return [];
    const all = (kit.landmarks && kit.landmarks()) || [];
    const byCell = new Map();
    for (const m of all) { if (!byCell.has(m.cell)) byCell.set(m.cell, []); byCell.get(m.cell).push(m); }
    return l.landmarks.flatMap((c) => byCell.get(c) || []);
  }

  // ---------- planning loops ----------

  const status = (cell) => R.cellStatus(S.lastSeen.get(cell), Date.now());
  const modeOf = (kind) => (kind === 'fading' ? 'fading' : kind === 'back' ? 'back' : 'loop');
  const minutesFor = (mode) => (mode === 'back' ? 15 : mode === 'fading' ? 30 : minutesPref());
  // How far around you streets are needed: loops reach about 0.45 of their length along streets.
  const radiusFor = (minutes) => minutes * R.WALK_M_PER_MIN * 0.42 + 150;
  const MAX_RADIUS = radiusFor(Math.max(...MINUTES));

  function planKey(mode, pos, lm) {
    return [mode, minutesFor(mode), seedBump, historyVersion, h3.latLngToCell(pos.lat, pos.lng, 9), lm].join('|');
  }

  /**
   * Plans loops in loop-worker.js, so the map never freezes; on the main thread when
   * there's no worker. plan() resolves with loops, or null when it couldn't.
   */
  const planner = (() => {
    let worker = null;
    let broken = typeof Worker !== 'function';
    let seq = 0;
    const waits = new Map(); // id or 'cells:key' -> resolve
    const hiddenByKey = new Map(); // street set -> hexes in privacy zones (asked once per set)
    const stop = () => {
      broken = true;
      if (worker) worker.terminate();
      worker = null;
      hiddenByKey.clear();
      for (const done of waits.values()) done(null);
      waits.clear();
    };
    function get() {
      if (worker || broken) return worker;
      try {
        worker = new Worker('loop-worker.js');
        worker.onmessage = (e) => {
          const m = e.data || {};
          const id = m.type === 'cells' ? `cells:${m.key}` : m.id;
          const done = waits.get(id);
          waits.delete(id);
          if (done) done(m);
        };
        worker.onerror = stop;
      } catch (err) {
        stop();
      }
      return worker;
    }
    const ask = (msg, id) => new Promise((resolve) => { waits.set(id, resolve); worker.postMessage(msg); });

    async function inWorker(near, start, minutes, seed, cooling, landmarks) {
      if (!get()) return undefined;
      let hidden = hiddenByKey.get(near.key);
      if (!hidden) {
        const reply = await ask({ type: 'graph', key: near.key, ways: near.ways }, `cells:${near.key}`);
        if (!reply) return undefined;
        hidden = reply.cells.filter((c) => kit.isHidden(c));
        hiddenByKey.set(near.key, hidden);
        while (hiddenByKey.size > 2) hiddenByKey.delete(hiddenByKey.keys().next().value);
      }
      const id = ++seq;
      const reply = await ask({
        type: 'plan', id, key: near.key, start, minutes, seed, tries: 300, now: Date.now(),
        lastSeen: [...S.lastSeen], cooling: [...cooling], hidden, landmarks,
      }, id);
      if (!reply) return undefined;
      if (reply.error === 'no graph') { hiddenByKey.delete(near.key); return undefined; }
      return reply.error ? null : reply.loops;
    }

    async function onMainThread(near, start, minutes, seed, cooling, landmarks) {
      await new Promise((r) => setTimeout(r, 30)); // let the "planning" card paint first
      const graph = window.ScoopStreets.graphOf(near);
      const st = cooling.size ? (c) => (cooling.has(c) ? 'cooling' : status(c)) : status;
      return R.suggestLoops(graph, start, st, { minutes, seed, tries: 300, hidden: (c) => kit.isHidden(c), landmarks });
    }

    return {
      get background() { return !broken; },
      async plan(near, start, minutes, seed, cooling = new Set(), landmarks = []) {
        const loops = await inWorker(near, start, minutes, seed, cooling, landmarks);
        return loops !== undefined ? loops : onMainThread(near, start, minutes, seed, cooling, landmarks);
      },
    };
  })();

  // Loops already planned are kept on the phone: opening the app where you were
  // shows them at once. They're dropped once you walk (or a day passes).
  const KEEP_PLANS_MS = DAY;
  const historyMark = () => {
    const last = S.walks[S.walks.length - 1];
    return `${S.walks.length}|${last ? last.end : 0}|${S.visited.size}`;
  };
  /** Kept loops for here: { loops, lm }. `lm` null takes them whatever landmarks they were planned with. */
  function savedLoops(mode, minutes, pos, lm = null) {
    const kept = load(KEY.plans, null);
    if (!kept || kept.mark !== historyMark() || Date.now() - kept.at > KEEP_PLANS_MS) return null;
    if (kit.distance(kept.start, pos) >= REPLAN_AFTER_M) return null;
    const got = kept.loops[`${mode}|${minutes}`];
    if (!got || !got.loops || !got.loops.length) return null;
    return lm === null || got.lm === lm ? got : null;
  }
  function saveLoops(mode, minutes, start, loops, lm) {
    let kept = load(KEY.plans, null);
    if (!kept || kept.mark !== historyMark() || kit.distance(kept.start, start) >= REPLAN_AFTER_M) {
      kept = { mark: historyMark(), at: Date.now(), start: { lat: start.lat, lng: start.lng }, loops: {} };
    }
    kept.loops[`${mode}|${minutes}`] = {
      lm,
      loops: loops.map((l) => ({
        ...l, points: l.points.map(([a, b]) => [Math.round(a * 1e6) / 1e6, Math.round(b * 1e6) / 1e6]),
      })),
    };
    save(KEY.plans, kept);
  }

  /** Make sure loops are planned (or being planned) for this card. `retry` asks the street servers again now. */
  function ensurePlan(kind, fading, retry = false) {
    if (!R || !window.ScoopStreets) return;
    const pos = here();
    if (!pos) return;
    const mode = modeOf(kind);
    const minutes = minutesFor(mode);
    // Landmarks not known yet (null): plan without them, and again once they are.
    const marks = landmarksNear(pos);
    const cellsLm = landmarkCells(marks);
    const lm = marks ? landmarkMark(cellsLm) : null;
    if (plan && plan.mode === mode && plan.minutes === minutes && plan.version === historyVersion
      && plan.seed === seedBump && kit.distance(plan.start, pos) < REPLAN_AFTER_M
      && (lm === null || plan.lm === lm)) return;
    const key = planKey(mode, pos, lm || '');
    // Planned before, here, since your last walk: show it now.
    const saved = seedBump === 0 && mode !== 'fading' && !retry ? savedLoops(mode, minutes, pos, lm) : null;
    if (saved) {
      plan = { key, mode, minutes, start: pos, loops: saved.loops, idx: 0, version: historyVersion, seed: 0, fading: [], lm: saved.lm };
      if (mode === 'loop') planAhead(pos);
      return;
    }
    if (planning === key || (planFailedKey === key && !retry)) return;
    planning = key;
    planFailedKey = null;
    planStarted = Date.now();
    planProblem = null;
    const cooling = new Set(mode === 'fading' ? fading.cells : []);
    // Say why it's taking a while: the first time, streets are downloaded.
    setTimeout(() => { if (planning === key) render(); }, SLOW_PLAN_MS + 50);
    // Never leave the card waiting: give up after a while and offer to try again.
    setTimeout(() => {
      if (planning !== key) return;
      planning = null;
      planFailedKey = key;
      planProblem = 'slow';
      retryLater(key);
      render();
    }, GIVE_UP_MS);
    (async () => {
      let loops = [];
      try {
        // Streets for every length are on the phone already? Use them all: one graph serves 15, 20 and 30 minutes.
        const radius = await window.ScoopStreets.hasFresh(pos, MAX_RADIUS) ? MAX_RADIUS : radiusFor(minutes);
        const near = await window.ScoopStreets.waysNear(pos, radius, { retry });
        if (!near) planProblem = window.ScoopStreets.problem || 'unreachable';
        if (near && planning === key) {
          loops = (await planner.plan(near, pos, minutes, 1 + seedBump, cooling, cellsLm)) || [];
          if (!loops.length) planProblem = 'none';
        }
      } catch (err) {
        loops = [];
        planProblem = 'unreachable';
      }
      if (planning !== key) return;
      planning = null;
      if (loops.length) {
        plan = { key, mode, minutes, start: pos, loops, idx: 0, version: historyVersion, seed: seedBump, fading: [...cooling], lm: lm || '' };
        planProblem = null;
        autoRetries = 0;
        autoRetryAt = 0;
        if (seedBump === 0 && mode !== 'fading') saveLoops(mode, minutes, pos, loops, lm || '');
        if (mode === 'loop') planAhead(pos);
      } else {
        planFailedKey = key;
        if (plan && plan.mode === mode) plan = null;
        retryLater(key);
      }
      render();
    })();
  }

  /**
   * Once a loop is showing, quietly plan the other lengths (fetching the extra streets
   * once), so switching 15 / 20 / 30 min is instant. Only with the worker: it never
   * holds up the map.
   */
  let aheadFor = null;
  function planAhead(pos) {
    if (!planner.background) return;
    const marks = landmarksNear(pos);
    if (!marks) return; // planned once the landmarks are known
    const cellsLm = landmarkCells(marks);
    const lm = landmarkMark(cellsLm);
    const mark = `${historyMark()}|${h3.latLngToCell(pos.lat, pos.lng, 9)}|${lm}`;
    if (aheadFor === mark) return;
    aheadFor = mark;
    setTimeout(async () => {
      try {
        const near = await window.ScoopStreets.waysNear(pos, MAX_RADIUS);
        if (!near) return;
        for (const m of MINUTES) {
          if (aheadFor !== mark || S.walking()) return;
          if (savedLoops('loop', m, pos, lm)) continue;
          const loops = await planner.plan(near, pos, m, 1, new Set(), cellsLm);
          if (loops && loops.length && aheadFor === mark) saveLoops('loop', m, pos, loops, lm);
        }
      } catch (err) {
        // Planned when asked instead.
      }
    }, 1500);
  }
  const planFailed = (kind) => !!planFailedKey && planFailedKey.startsWith(modeOf(kind) + '|');

  const planFor = (kind) => (plan && plan.mode === modeOf(kind) && plan.minutes === minutesFor(modeOf(kind)) ? plan : null);
  const loopOf = (kind) => { const p = planFor(kind); return p ? p.loops[p.idx] : null; };
  const loopLine = (l) => `${Math.round(l.minutes)} min · ${(l.length / 1000).toFixed(1)} km`;
  const isPlanning = (kind) => !!planning && planning.startsWith(modeOf(kind) + '|');

  /** How much of your district's warmth a loop could add: hexes in the district it would warm for you. */
  function districtGain(l) {
    if (!warmth || !warmth.hexes || !l || !kit.districtOf) return 0;
    let n = 0;
    for (const c of l.cells) {
      if (status(c) === 'warm') continue;
      const [lat, lng] = h3.cellToLatLng(c);
      const d = kit.districtOf({ lat, lng });
      if (d && d.id === warmth.district.id) n++;
    }
    return Math.round((n / warmth.hexes) * 100);
  }

  // ---------- map: the loop, fading hexes, meeting points ----------

  let planLayer = null;
  let meetLayer = null;
  function drawPlan(kind, fading) {
    if (!planLayer) planLayer = L.layerGroup([], { pane: 'walk' }).addTo(S.map);
    planLayer.clearLayers();
    const you = css('--you', '#2B62E8');
    const ember = css('--accent', '#D23F1C');
    const surface = css('--surface', '#FFFFFF');
    const line = (pts) => {
      L.polyline(pts, { pane: 'walk', color: surface, weight: 9, opacity: 0.95, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(planLayer);
      L.polyline(pts, { pane: 'walk', color: you, weight: 5, opacity: 0.95, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(planLayer);
    };
    if (S.walking()) {
      if (guide) line(guide);
      return;
    }
    if (!document.body.classList.contains('smart-on')) return;
    if (kind === 'fading' && fading.cells.length) {
      S.hexLayer(fading.cells, { pane: 'walk', color: ember, weight: 2.5, dashArray: '5 4', fill: false, interactive: false }).addTo(planLayer);
    }
    const l = loopOf(kind);
    if (!l || kind === 'circle' || kind === 'done') return;
    const fresh = l.cells.filter((c) => status(c) === 'new');
    const cooling = l.cells.filter((c) => status(c) === 'cooling');
    if (fresh.length) S.hexLayer(fresh, { pane: 'walk', color: you, weight: 1.5, dashArray: '3 3', fillColor: you, fillOpacity: 0.1, interactive: false }).addTo(planLayer);
    if (cooling.length) S.hexLayer(cooling, { pane: 'walk', color: ember, weight: 2.5, fill: false, interactive: false }).addTo(planLayer);
    line(l.points);
    // The landmarks on the way: a dot on the line, seen even when the map is too far out for their pins.
    for (const c of new Set(landmarksOn(l).map((m) => m.cell))) {
      L.circleMarker(h3.cellToLatLng(c), { pane: 'walk', radius: 7, color: you, weight: 3, fillColor: surface, fillOpacity: 1, interactive: false }).addTo(planLayer);
    }
  }

  function drawMeetingPoints() {
    if (!meetLayer) meetLayer = L.layerGroup().addTo(S.map);
    meetLayer.clearLayers();
    if (!kit.profile) return;
    const color = css('--friend', '#12805C');
    for (const c of circles()) {
      if (!c.meet_cell || kit.isHidden(c.meet_cell)) continue;
      L.polygon(h3.cellToBoundary(c.meet_cell), { weight: 3, color, fillColor: color, fillOpacity: 0.2, interactive: false })
        .bindTooltip(c.name || 'Circle', { permanent: true, direction: 'top', className: 'meet-tip' })
        .addTo(meetLayer);
    }
  }

  /** Fit the map to the loop (or the fading hexes), clear of the pills and the sheet. */
  function fitTo(points) {
    if (!points.length) return;
    const sheet = $('homeSheet');
    const bottom = sheet && !sheet.hidden ? sheet.getBoundingClientRect().height : 120;
    S.stopFollowing();
    S.map.fitBounds(L.latLngBounds(points), { paddingTopLeft: [28, 90], paddingBottomRight: [28, bottom + 28], maxZoom: 17 });
  }
  function fitCard(kind, fading) {
    const l = loopOf(kind);
    const pts = l ? l.points.slice() : [];
    if (kind === 'fading') for (const c of fading.cells) pts.push(h3.cellToLatLng(c));
    fitTo(pts);
  }

  // ---------- the walk you planned: one reminder (Android app) or a calendar event (web) ----------

  /** What the reminder says: a first loop from your door, or one next to your last walk. */
  function reminderBody(at, first) {
    const last = S.walks[S.walks.length - 1];
    if (first || !last) return 'A 15-minute loop from your door is ready.';
    const when = core.daysBetween(last.start, at) === 1 ? 'yesterday’s' : 'your last walk’s';
    return `A ${minutesPref()}-minute loop that starts next to ${when} hexes is ready.`;
  }

  /**
   * One reminder at `at`, replacing any other. Resolves true once it's set.
   * from: where it was set, for app events: 'tour' (first walk), 'card' (Same time again?) or 'summary'.
   */
  async function setReminder(at, label, { first = false, from = first ? 'tour' : 'card' } = {}) {
    if (!LN) return false;
    let ok = false;
    let why = null;
    try {
      let perm = await LN.checkPermissions();
      if (perm.display !== 'granted') perm = await LN.requestPermissions();
      if (perm.display !== 'granted') {
        S.toast('Allow notifications for Scoop in Android settings to get reminders', 4000);
        log('reminder_set', { how: 'notification', from, ok: false, why: 'no_permission' });
        return false;
      }
      await LN.schedule({ notifications: [{
        id: REMIND_ID, title: 'Your walk, as planned', body: reminderBody(at, first),
        schedule: { at: new Date(at), allowWhileIdle: true }, actionTypeId: 'walk-plan', extra: { kind: 'walk-remind' },
      }] });
      save(KEY.remind, { at, label });
      S.toast(`Reminder set · ${label}`);
      ok = true;
    } catch (err) {
      S.toast("Couldn't set the reminder");
      why = 'error';
    }
    log('reminder_set', { how: 'notification', from, ok, why, hours_ahead: Math.round((at - Date.now()) / 3600000) });
    render();
    return ok;
  }
  async function clearReminder() {
    save(KEY.remind, null);
    if (LN) await LN.cancel({ notifications: [{ id: REMIND_ID }] }).catch(() => {});
    render();
  }
  const liveReminder = () => { const r = load(KEY.remind, null); return r && r.at > Date.now() ? r : null; };

  /** Web: the walk as a calendar event, made on the phone and opened by your calendar. Nothing is sent to Scoop. */
  function addToCalendar(at, { first = false, from = first ? 'tour' : 'summary' } = {}) {
    log('reminder_set', { how: 'calendar', from, ok: true, hours_ahead: Math.round((at - Date.now()) / 3600000) });
    const minutes = first ? 15 : minutesPref();
    const ics = core.calendarEvent({
      start: at, minutes, title: 'Walk with Scoop', url: kit.PUBLIC_URL, uid: `walk-${at}@scoop`,
      description: first ? 'A 15-minute loop from your door. Open Scoop and tap Start this loop.'
        : `A ${minutes}-minute loop next to your last walk. Open Scoop and tap Start this loop.`,
    });
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    const a = h('a', { href: url, download: 'scoop-walk.ics', hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    S.toast('Open scoop-walk.ics to add it to your calendar', 4500);
    return true;
  }

  if (LN) {
    LN.registerActionTypes({
      types: [{ id: 'walk-plan', actions: [{ id: 'start', title: 'Start walk' }, { id: 'later', title: 'Not today' }] }],
    }).catch(() => {});
    LN.addListener('localNotificationActionPerformed', (e) => {
      const x = (e.notification && e.notification.extra) || {};
      if (x.kind !== 'walk-remind') return;
      save(KEY.remind, null);
      log('reminder_open', { action: e.actionId === 'start' ? 'start' : e.actionId === 'later' ? 'not_today' : 'tap' });
      // "Start walk" starts one; a tap opens the map with the loop on the card; "Not today" leaves it.
      if (e.actionId === 'start' && !S.walking()) S.startWalk({ from: 'reminder' });
      else render();
    }).catch(() => {});
  }

  // Settings: the walk you planned, and cancelling it.
  document.addEventListener('scoop:settings-open', () => {
    const box = $('settingsRemind');
    if (!box) return;
    const live = LN ? liveReminder() : null;
    fill(box, live ? h('div', { class: 'list-card' },
      h('button', {
        type: 'button', class: 'list-row',
        onclick: async () => { await clearReminder(); S.toast('Reminder cancelled'); fill(box); },
      }, h('span', { dir: 'auto' }, `Walk reminder · ${live.label}`), h('span', { class: 'row-val accent' }, 'Cancel'))) : null);
  });

  // ---------- the cards ----------

  function closeBtn(key, forMs) {
    return h('button', { type: 'button', class: 'hs-close', 'aria-label': 'Hide this card', onclick: () => dismiss(key, forMs) }, icon('close'));
  }

  function eyebrow(cls, ic, text, extra) {
    return h('div', { class: 'hs-top' }, h('span', { class: `hs-eyebrow ${cls}` }, ic ? icon(ic) : h('span', { class: 'hs-dot' }), h('span', { dir: 'auto' }, text)), extra || null);
  }

  function minutesSeg() {
    const m = minutesPref();
    return h('div', { class: 'hs-seg', role: 'group', 'aria-label': 'Time you have' },
      MINUTES.map((x) => h('button', {
        type: 'button', 'aria-pressed': String(x === m),
        onclick: () => { log('loop_length', { min: x }); save(KEY.minutes, x); seedBump = 0; fitted.delete('loop'); render(); },
      }, `${x} min`)));
  }

  function loopRows(l) {
    const rows = [];
    if (l.counts.cooling) rows.push(h('span', { class: 'hs-row' }, icon('flame'), `Rewarms ${plural(l.counts.cooling, 'cooling hex', 'cooling hexes')}`));
    if (l.counts.faded) rows.push(h('span', { class: 'hs-row' }, icon('flame'), `Brings back ${plural(l.counts.faded, 'grey hex', 'grey hexes')}`));
    if (l.counts.new) rows.push(h('span', { class: 'hs-row new' }, icon('hex'), `${plural(l.counts.new, 'hex', 'hexes')} you've never walked`));
    const mark = landmarkRow(l);
    if (!rows.length && !mark) rows.push(h('span', { class: 'hs-row' }, icon('route'), 'Streets you walked lately'));
    if (mark) rows.unshift(mark);
    return h('div', { class: 'hs-rows' }, rows);
  }

  /** "Passes 🌅 Nile view" / "Passes 3 landmarks · 1 to find": what's on the way. */
  function landmarkRow(l) {
    const on = landmarksOn(l);
    if (!on.length) return null;
    const secret = on.filter((m) => m.secret).length;
    let text;
    if (on.length === 1) {
      const m = on[0];
      text = m.secret ? "Passes a landmark you haven't found yet" : `Passes ${m.mine ? 'your landmark ' : ''}${m.icon} ${m.title || 'a landmark'}`;
    } else {
      text = `Passes ${on.length} landmarks ${on.slice(0, 5).map((m) => m.icon).join(' ')}${secret ? ` · ${secret} to find` : ''}`;
    }
    return h('span', { class: 'hs-row mark' }, icon('pin'), h('span', { dir: 'auto' }, text));
  }

  function gainBox(l) {
    const gain = districtGain(l);
    if (!warmth || gain < 1) return null;
    const base = Math.min(100, warmth.pct);
    return h('div', { class: 'hs-gain' },
      h('div', { class: 'hs-gain-top' }, h('span', { dir: 'auto' }, `This loop could take ${warmth.district.name}`),
        h('b', {}, `${base}% → `, h('span', { class: 'you' }, `up to ${Math.min(100, base + gain)}%`))),
      h('div', { class: 'hs-bar', role: 'img', 'aria-label': `${warmth.district.name} is ${base}% warm; this loop could add up to ${gain}%. Goal ${core.WARMTH_GOAL}%.` },
        h('span', { class: 'shared', style: `width:${base}%` }), h('span', { class: 'gain', style: `width:${Math.min(gain, 100 - base)}%` }),
        h('i', { class: 'goal', style: `left:${core.WARMTH_GOAL}%` })));
  }

  function anotherRoute(kind, label) {
    const p = planFor(kind);
    return h('button', {
      type: 'button', class: 'hs-link',
      onclick: () => {
        log('loop_another', { card: kind });
        if (p && p.idx < p.loops.length - 1) { p.idx++; render(); fitCard(kind, { cells: p.fading.length ? p.fading : [] }); return; }
        seedBump++; // plan a fresh set
        fitted.delete(kind);
        render();
      },
    }, icon('redo'), label || 'Another route', p ? h('span', { class: 'hs-count' }, `${p.idx + 1} of ${p.loops.length}`) : null);
  }

  /** Start a walk without the suggested loop: no guide on the map, go where you like. */
  function ownWay() {
    return h('button', {
      type: 'button', class: 'hs-link',
      onclick: () => { freeWalk = true; S.startWalk({ from: 'own_way' }); },
    }, icon('free'), 'Walk my own way');
  }

  function waiting(text) {
    return h('div', { class: 'hs-wait', role: 'status' }, h('span', { class: 'hs-spin', 'aria-hidden': 'true' }), text);
  }

  function planningText(what) {
    return Date.now() - planStarted > SLOW_PLAN_MS
      ? 'Downloading the streets around you. This happens once and can take up to a minute.'
      : what;
  }

  const PROBLEMS = {
    offline: "You're offline, and the streets around you aren't on this phone yet.",
    unreachable: "Couldn't get the streets around you right now.",
    slow: 'Getting the streets around you is taking longer than usual.',
    none: 'No loop of that length fits the streets around you. Try a shorter one.',
  };

  function planFailCard() {
    return [
      h('b', { class: 'hs-title' }, "Couldn't plan a loop"),
      h('p', { class: 'hs-sub' }, PROBLEMS[planProblem] || PROBLEMS.unreachable,
        autoRetryAt > Date.now() ? " We'll try again in a moment." : '', ' Your walks record as usual.'),
      h('div', { class: 'hs-actions' },
        h('button', { type: 'button', class: 'hs-link', onclick: () => { planFailedKey = null; retryNext = true; autoRetries = 0; render(); } },
          icon('redo'), 'Try again')),
    ];
  }

  /**
   * After one walk, a loop that runs next to it: "Picks up from yesterday". Null when the
   * loop doesn't touch your hexes or has nothing new on it, so the usual card says it plainly.
   */
  function pickUpLine(l) {
    if (S.walks.length !== 1 || !l || !l.counts.new) return null;
    if (!l.cells.some((c) => h3.gridDisk(c, 1).some((n) => S.visited.has(n)))) return null;
    return core.daysBetween(S.walks[0].start, Date.now()) === 1 ? 'Picks up from yesterday' : 'Picks up from your first walk';
  }

  function loopCard() {
    const l = loopOf('loop');
    const pickUp = pickUpLine(l);
    const mark = l && pickUp ? landmarkRow(l) : null;
    return h('div', { class: 'hs-card' },
      pickUp ? eyebrow('ember', 'hexfill', pickUp, minutesSeg()) : eyebrow('you', 'route', 'Suggested for you', minutesSeg()),
      l ? [
        h('div', { class: 'hs-title-row' },
          h('b', { class: 'hs-title' }, pickUp ? 'Next to your first walk' : `${Math.round(l.minutes)}-minute loop`),
          h('span', { class: 'hs-km' }, `${(l.length / 1000).toFixed(1)} km`)),
        pickUp
          ? [h('p', { class: 'hs-sub' }, `${plural(l.counts.new, 'hex', 'hexes')} you've never walked, all within ${Math.ceil(l.minutes / 10) * 5} minutes of here.`),
            mark ? h('div', { class: 'hs-rows' }, mark) : null]
          : loopRows(l),
        gainBox(l),
        h('div', { class: 'hs-actions spread' }, anotherRoute('loop'), ownWay()),
      ] : planFailed('loop') ? planFailCard() : waiting(planningText('Planning loops on the streets around you…')));
  }

  /** Before the first walk: a short loop from here, so nobody has to decide where to go. */
  function firstLoopCard() {
    const l = loopOf('loop');
    const m = minutesPref();
    const failed = !l && planFailed('loop');
    return h('div', { class: 'hs-card first-loop' },
      eyebrow('ember', 'hexfill', 'Your first loop'),
      l ? [
        h('div', { class: 'hs-title-row' }, h('b', { class: 'hs-title' }, `${m} minutes from here`), h('span', { class: 'hs-km' }, `${(l.length / 1000).toFixed(1)} km`)),
        h('p', { class: 'hs-sub' }, 'Every street on it is new to your map. No need to follow it exactly: any walk counts.'),
      ] : failed ? planFailCard() : waiting(planningText(`Planning a ${m}-minute loop on the streets around you…`)),
      // The lengths stay while a new one is planned or if it fails, so a change of mind is one tap.
      S.segmented(h('div', { class: 'seg tall', 'aria-label': 'Loop length' }), MINUTES.map((x) => [x, `${x} min`]), m,
        (x) => { log('loop_length', { min: x }); save(KEY.minutes, x); seedBump = 0; fitted.delete('loop'); render(); }),
      h('button', { type: 'button', class: 'btn outline', onclick: () => { freeWalk = true; S.startWalk({ from: 'own_way' }); } }, 'Walk my own way'));
  }

  function backCard() {
    const l = loopOf('back');
    const now = Date.now();
    let warm = 0;
    for (const t of S.lastSeen.values()) if (now - t < 30 * DAY) warm++;
    const kept = warm ? `Your map kept everything: ${plural(warm, 'hex is', 'hexes are')} still warm.` : `Your map kept all ${plural(S.visited.size, 'hex', 'hexes')}.`;
    return h('div', { class: 'hs-card' },
      eyebrow('you', null, 'Welcome back', closeBtn('back', endOfToday())),
      h('b', { class: 'hs-title' }, 'A short loop from right here'),
      h('p', { class: 'hs-sub' }, l ? `${Math.round(l.minutes)} minutes, ${(l.length / 1000).toFixed(1)} km${l.counts.new ? `, ${plural(l.counts.new, 'hex', 'hexes')} you've never walked` : ''}. ${kept}` : kept),
      l && landmarkRow(l) ? h('div', { class: 'hs-rows' }, landmarkRow(l)) : null,
      l ? h('div', { class: 'hs-actions spread' }, anotherRoute('back', 'Other routes'), ownWay()) : isPlanning('back') ? waiting(planningText('Planning a short loop…')) : null);
  }

  function fadingCard(fading) {
    const l = loopOf('fading');
    const n = fading.cells.length;
    const when = core.inDays(fading.daysLeft);
    return h('div', { class: 'hs-card' },
      eyebrow('ember', 'clock', `Going grey ${when}`, closeBtn('fading', 7 * DAY)),
      h('b', { class: 'hs-title' }, `${plural(n, 'of your hexes goes', 'of your hexes go')} grey ${when}`),
      h('p', { class: 'hs-sub' }, `You last walked ${n === 1 ? 'it' : 'them'} about 8 weeks ago. ${n === 1 ? "It's" : "They're"} outlined on the map.`
        + (l && l.counts.cooling ? ` This ${Math.round(l.minutes)}-minute loop rewarms ${l.counts.cooling >= n ? (n === 1 ? 'it' : `all ${n}`) : l.counts.cooling}.` : '')),
      l && landmarkRow(l) ? h('div', { class: 'hs-rows' }, landmarkRow(l)) : null,
      h('div', { class: 'hs-actions' },
        h('button', { type: 'button', class: 'hs-link', onclick: () => fitCard('fading', fading) }, icon('eye'), 'Show on the map'),
        l ? ownWay() : null,
        l ? null : isPlanning('fading') ? waiting(planningText('Planning a loop through them…')) : null));
  }

  function doneCard() {
    const w = justWalked;
    const mins = Math.max(1, Math.round((w.end - w.start) / 60000));
    const after = warmth && w.districtId === warmth.district.id ? warmth.pct : null;
    const changed = w.before !== null && after !== null && after > w.before;
    const title = changed ? `You warmed ${w.districtName} from ${w.before}% to ${after}%`
      : `You warmed ${plural(w.newCells + w.warmed, 'hex', 'hexes')} on ${w.km.toFixed(1)} km`;
    const reminder = load(KEY.remind, null);
    const live = reminder && reminder.at > Date.now() ? reminder : null;
    const start = new Date(w.start);
    const at = (days) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(start.getHours(), start.getMinutes(), 0, 0); return d.getTime(); };
    const chips = [
      { at: at(1), label: `Tomorrow, ${time(at(1))}` },
      { at: at(2), label: `${new Date(at(2)).toLocaleDateString([], { weekday: 'short' })}, ${time(at(2))}` },
    ];
    return h('div', { class: 'hs-card' },
      eyebrow('pine', 'check', `Walk done · ${mins} min · ${w.km.toFixed(1)} km`, closeBtn(`done:${w.end}`, DAY)),
      h('b', { class: 'hs-title', dir: 'auto' }, title),
      changed ? h('div', { class: 'hs-bar', role: 'img', 'aria-label': `${w.districtName} went from ${w.before}% to ${after}% warm. Goal ${core.WARMTH_GOAL}%.` },
        h('span', { class: 'shared', style: `width:${Math.min(100, w.before)}%` }), h('span', { class: 'you', style: `width:${Math.min(100 - w.before, after - w.before)}%` }),
        h('i', { class: 'goal', style: `left:${core.WARMTH_GOAL}%` })) : null,
      h('div', { class: 'hs-tiles' },
        h('div', { class: 'hs-tile you' }, h('b', {}, `+${w.newCells.toLocaleString()}`), h('span', {}, 'new hexes')),
        h('div', { class: 'hs-tile ember' }, h('b', {}, w.warmed.toLocaleString()), h('span', {}, 'warmed back up')),
        h('div', { class: 'hs-tile' }, h('b', {}, `+${Math.round(w.points || 0).toLocaleString()}`), h('span', {}, 'points'))),
      LN ? h('div', { class: 'hs-remind' },
        h('span', { class: 'hs-remind-title' }, live ? 'Reminder set. One nudge, then we leave it.' : 'Same time again?'),
        h('div', { class: 'hs-chips' }, chips.map((c) => {
          const on = !!live && Math.abs(live.at - c.at) < 60000;
          return h('button', { type: 'button', class: 'hs-chip', 'aria-pressed': String(on), onclick: () => (on ? clearReminder() : setReminder(c.at, c.label)) },
            on ? icon('check') : null, c.label);
        }))) : null);
  }

  async function rsvp(c, answer) {
    try {
      check(await sb.rpc('rsvp', { session: c.next.id, answer }));
      if (window.scoopCircles) await window.scoopCircles.reload();
      if (answer === 'out') S.toast(`Told ${c.name} you can't make it`);
    } catch (err) {
      kit.fail(err);
    }
  }

  function circleCard(info) {
    const c = info.c;
    const others = core.whoIsIn(c.next.people, kit.uid());
    const inIt = info.rsvp === 'in' || info.rsvp === 'omw';
    const who = others.length ? `${core.nameList(others)} ${others.length === 1 ? 'is' : 'are'} in` : 'Nobody has said yet';
    const pct = Math.min(100, (c.week_km / c.goal_km) * 100);
    return h('div', { class: 'hs-card' },
      eyebrow('pine', null, 'Your circle walks today', closeBtn(`circle:${info.session}`, endOfToday())),
      h('div', { class: 'hs-head' },
        h('b', { class: 'hs-title', dir: 'auto' }, `${c.name} · ${time(c.next.starts)}`),
        h('p', { class: 'hs-sub', dir: 'auto' }, `Meet at ${c.meet_label || c.district_name || 'the meeting point'}`)),
      h('div', { class: 'hs-people' },
        h('span', { class: 'avatars' }, c.members.slice(0, 5).map((m) => avatar(m.name, m.me ? 'me sm' : 'friend sm'))),
        h('span', { dir: 'auto' }, inIt ? (others.length ? `You, ${core.nameList(others)} are in` : "You're in") : who)),
      h('div', { class: 'hs-progress' },
        h('div', { class: 'hs-bar', role: 'img', 'aria-label': `${Math.round(pct)}% of the weekly goal` }, h('span', { class: 'together', style: `width:${pct}%` })),
        h('div', { class: 'hs-line' }, h('span', {}, h('b', {}, `${Math.round(c.week_km * 10) / 10}`), ` of ${c.goal_km} km together`),
          c.streak ? h('span', {}, `${c.streak}-week streak`) : null)),
      h('div', { class: 'hs-actions' },
        inIt
          ? h('button', { type: 'button', class: 'btn sm friend', onclick: () => window.scoopCircles && window.scoopCircles.openIntro() }, 'Open circle')
          : h('button', { type: 'button', class: 'btn sm friend', onclick: () => rsvp(c, 'in') }, "I'm in"),
        inIt ? null : h('button', { type: 'button', class: 'btn sm ghost', onclick: () => rsvp(c, 'out') }, "Can't make it")));
  }

  // ---------- the first walk saved: a weekly aim, and the next walk ----------

  /** Your walking days this week as dots: filled for days walked, out of your aim. */
  function weekDots(days, aim) {
    return h('span', { class: 'hs-week', 'aria-hidden': 'true' }, Array.from({ length: aim }, (_, i) => h('i', { class: i < days ? 'on' : '' })));
  }

  /** Tomorrow and the day after, at the time the walk started: "Tomorrow, 8:00", "Thursday, 8:00". */
  function nextTimes(w) {
    const start = new Date(w.start);
    const at = (days) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(start.getHours(), start.getMinutes(), 0, 0); return d.getTime(); };
    return [
      { at: at(1), label: `Tomorrow, ${time(at(1))}` },
      { at: at(2), label: `${new Date(at(2)).toLocaleDateString([], { weekday: 'long' })}, ${time(at(2))}` },
    ];
  }

  let calendarPicked = null; // web: the time you added to your calendar, this session
  function renderSummaryPlan(box, w) {
    const aim = aimPref();
    const days = core.weekWalkDays(S.walks.map((x) => x.start), Date.now());
    const dotsBox = h('span', { 'aria-hidden': 'true' }, weekDots(days, aim));
    const aimLine = h('span', { class: 'sr-only' }, `${days} of ${aim} days this week`);
    const live = LN ? liveReminder() : null;
    const times = nextTimes(w);
    const chosen = LN ? (live ? live.at : null) : calendarPicked;
    const isOn = (t) => chosen !== null && Math.abs(chosen - t.at) < 60000;
    const pickTime = async (t) => {
      if (LN) { if (isOn(t)) await clearReminder(); else await setReminder(t.at, t.label, { from: 'summary' }); }
      else if (addToCalendar(t.at)) calendarPicked = t.at;
      renderSummaryPlan(box, w);
    };
    const notNow = async () => {
      if (LN && live) await clearReminder();
      calendarPicked = null;
      box.dataset.declined = '1';
      renderSummaryPlan(box, w);
    };
    fill(box, h('div', { class: 'sum-plan' },
      h('div', { class: 'sum-plan-block' },
        h('div', { class: 'sum-plan-head' }, h('h2', {}, 'How many days a week?'), dotsBox, aimLine),
        S.segmented(h('div', { class: 'seg', 'aria-label': 'Walking days a week' }), AIMS.map((n) => [n, `${n} days`]), aim, (n) => {
          save(KEY.aim, n);
          fill(dotsBox, weekDots(days, n));
          aimLine.textContent = `${days} of ${n} days this week`;
          render();
        }),
        h('span', { class: 'fine' }, 'A weekly aim, not a streak. Miss a day and nothing is lost.')),
      h('div', { class: 'sum-plan-block' },
        h('h2', {}, 'Same time tomorrow?'),
        h('div', { class: 'hs-chips' },
          times.map((t) => h('button', { type: 'button', class: 'hs-chip', 'aria-pressed': String(isOn(t)), onclick: () => pickTime(t) },
            isOn(t) ? icon('check') : null, t.label)),
          h('button', { type: 'button', class: 'hs-chip', 'aria-pressed': String(chosen === null && box.dataset.declined === '1'), onclick: notNow }, 'Not now')),
        h('span', { class: 'fine' }, LN ? 'One reminder on this phone, nothing more.' : 'Adds it to your calendar. Nothing is sent to Scoop.'))));
  }

  document.addEventListener('scoop:summary', (e) => {
    if (!e.detail || !e.detail.first) return;
    const box = $('summaryPlan');
    if (box) renderSummaryPlan(box, e.detail.walk);
  });

  // ---------- top pills ----------

  function pills() {
    const out = [];
    if (warmth) {
      const mu = warmth.matchup;
      const pct = mu && Number.isFinite(Number(mu.pct)) ? Number(mu.pct) : warmth.pct;
      const name = warmth.district.name;
      out.push(mu && mu.rival
        ? h('span', { class: 'hs-pill', role: 'img', 'aria-label': `This week's matchup: ${name} ${pct}% warm, ${mu.rival_name || 'rival'} ${mu.rival_pct}%` },
          h('span', { class: 'hs-dot ember' }), h('span', { class: 'nm', dir: 'auto' }, name), h('b', { class: 'us' }, String(pct)),
          h('span', { 'aria-hidden': 'true' }, '–'), h('b', {}, String(mu.rival_pct)), h('span', { class: 'nm', dir: 'auto' }, mu.rival_name || 'Rival'))
        : h('span', { class: 'hs-pill', role: 'img', 'aria-label': `${name} is ${pct}% warm; the goal is ${core.WARMTH_GOAL}% by Sunday` },
          h('span', { class: 'hs-dot ember' }), h('span', { class: 'nm', dir: 'auto' }, name), h('b', { class: 'us' }, `${pct}%`),
          h('span', {}, `· goal ${core.WARMTH_GOAL}%`)));
    }
    out.push(weekPill(false));
    return h('div', { class: 'hs-pills' }, out);
  }

  /** Your walking days this week against your aim; a tap changes the aim. */
  function weekPill(long) {
    const aim = aimPref();
    const days = core.weekWalkDays(S.walks.map((w) => w.start), Date.now());
    return h('button', {
      type: 'button', class: 'hs-pill week',
      'aria-label': `You walked ${days} of your ${aim} days this week. Tap to change your aim.`,
      onclick: () => {
        const next = AIMS[(AIMS.indexOf(aim) + 1) % AIMS.length];
        save(KEY.aim, next);
        S.toast(`Aim: ${next} walking days a week`);
        render();
      },
    }, weekDots(days, aim), long ? `${days} of ${aim} days this week` : `${days} of ${aim} days`);
  }

  // ---------- Start walk's caption ----------

  function caption(kind) {
    const l = loopOf(kind);
    if (!l) return null;
    if (kind === 'loop' || kind === 'back') return { label: 'Start this loop', sub: loopLine(l) };
    if (kind === 'fading') return { label: 'Walk them back', sub: loopLine(l) };
    return null;
  }
  function setCaption(cap) {
    const btn = $('btnWalk');
    if (!btn) return;
    btn.classList.toggle('has-plan', !!cap);
    $('walkPlanLabel').textContent = cap ? cap.label : '';
    $('walkPlanSub').textContent = cap ? cap.sub : '';
  }

  // ---------- render ----------

  function render() {
    const panel = $('homePanel');
    const sheet = $('homeSheet');
    if (!panel || !sheet) return;
    const idle = atHome();

    // Top: pills in place of the stats card, signed in and in a known district.
    const pillsOn = !!(warmth && kit.profile);
    document.body.classList.toggle('home-on', pillsOn);
    if (pillsOn) fill(panel, pills());
    else fill(panel);
    // Otherwise your walking days sit under the stats card, once you've walked (signed out too).
    const week = $('weekFloat');
    const weekOn = !pillsOn && S.walks.length > 0 && document.body.dataset.phase === 'idle' && !S.walking();
    document.body.classList.toggle('week-on', weekOn);
    if (week) {
      week.hidden = !weekOn;
      const pill = weekOn ? weekPill(true) : null;
      // Only when it changes: the stats card is a live region.
      if (!pill) fill(week);
      else if (week.textContent !== pill.textContent || !week.firstChild) fill(week, pill);
    }

    if (!idle) {
      document.body.classList.remove('smart-on');
      sheet.hidden = true;
      setCaption(null);
      drawPlan(null, { cells: [] });
      drawMeetingPoints();
      return;
    }

    const { kind, circle, fading } = pick();
    if (kind === 'loop' || kind === 'back' || kind === 'fading') ensurePlan(kind, fading, retryNext);
    retryNext = false;
    let card = null;
    if (kind === 'circle') card = circleCard(circle);
    else if (kind === 'done') card = doneCard();
    else if (kind === 'fading') card = fadingCard(fading);
    else if (kind === 'back') card = backCard();
    else if (here() && (loopOf('loop') || isPlanning('loop') || planFailed('loop'))) card = firstTime() ? firstLoopCard() : loopCard();

    const on = !!card;
    document.body.classList.toggle('smart-on', on);
    sheet.hidden = !on;
    if (on) {
      // A different card than the one pushed down comes back up in full.
      const cardId = kind === 'done' && justWalked ? `done:${justWalked.end}` : kind === 'circle' && circle ? `circle:${circle.session}` : kind;
      if (collapsed && collapsedCard !== cardId) collapsed = false;
      collapsedCard = cardId;
      fill(sheet, h('button', {
        type: 'button', class: 'hs-handle', 'aria-expanded': String(!collapsed),
        'aria-label': collapsed ? 'Show the whole card' : 'Push the card down',
        onclick: () => setCollapsed(!collapsed),
      }, h('span', { class: 'hs-grip' })), card);
      sheet.classList.toggle('collapsed', collapsed);
      sheet.dataset.kind = kind;
      // Once it can be seen: not under the first-open tour (rendered again when that ends).
      const name = cardName(kind);
      const tour = $('onboard');
      if (!shownCards.has(name) && !(tour && !tour.hidden)) { shownCards.add(name); log('card_shown', { card: name }); }
    }
    setCaption(on ? caption(kind) : null);
    drawPlan(on ? kind : null, fading);
    drawMeetingPoints();
    // The first time a loop shows this session, bring it into view.
    if (on && loopOf(kind) && !fitted.has(kind) && (kind === 'loop' || kind === 'back' || kind === 'fading')) {
      fitted.add(kind);
      requestAnimationFrame(() => fitCard(kind, fading));
    }
  }

  function setCollapsed(down) {
    if (collapsed === down) return;
    collapsed = down;
    render();
  }

  // Keep the map's buttons and banners clear of the sheet.
  const sheetEl = $('homeSheet');
  // Swipe the card down to push it out of the way, up to bring it back; tap its top line when it's down.
  if (sheetEl) {
    let drag = null;
    let swallowClick = false;
    const grabbable = (t) => t.closest('.hs-handle') || (t.closest('.hs-top') && !t.closest('button'));
    sheetEl.addEventListener('pointerdown', (e) => {
      if (!grabbable(e.target)) return;
      drag = { y: e.clientY, id: e.pointerId, dy: 0 };
    });
    sheetEl.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag.dy = e.clientY - drag.y;
      if (Math.abs(drag.dy) < 6) return;
      if (!sheetEl.hasPointerCapture(e.pointerId)) sheetEl.setPointerCapture(e.pointerId);
      // Follow the finger the way it can go; a little give the other way.
      const dy = collapsed ? Math.max(drag.dy, -60) : Math.max(drag.dy, 0);
      sheetEl.style.transition = 'none';
      sheetEl.style.transform = `translateY(${collapsed ? Math.min(dy, 12) : dy}px)`;
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { dy } = drag;
      drag = null;
      sheetEl.style.transition = '';
      sheetEl.style.transform = '';
      if (Math.abs(dy) < 6) return; // a tap: the click handles it
      swallowClick = true;
      setTimeout(() => { swallowClick = false; }, 0);
      if (!collapsed && dy > 50) setCollapsed(true);
      else if (collapsed && dy < -30) setCollapsed(false);
    };
    sheetEl.addEventListener('pointerup', end);
    sheetEl.addEventListener('pointercancel', end);
    sheetEl.addEventListener('click', (e) => {
      if (swallowClick) { e.stopPropagation(); e.preventDefault(); swallowClick = false; return; }
      if (collapsed && !e.target.closest('.hs-handle') && e.target.closest('.hs-card')) {
        e.stopPropagation();
        e.preventDefault();
        setCollapsed(false);
      }
    }, true);
  }
  if (sheetEl && typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      const hgt = sheetEl.hidden ? 0 : Math.round(sheetEl.getBoundingClientRect().height);
      document.documentElement.style.setProperty('--home-sheet-h', `${hgt}px`);
    }).observe(sheetEl);
  }

  // While you walk a loop: one tap hides it and the walk carries on, your own way.
  const guidePill = h('button', {
    type: 'button', class: 'guide-pill', id: 'guidePill', hidden: true,
    onclick: () => { guide = null; showGuidePill(); render(); S.toast('Loop hidden · walk your own way'); },
  }, icon('close'), 'Hide loop');
  document.body.append(guidePill);
  function showGuidePill() { guidePill.hidden = !(guide && S.walking()); }

  // ---------- events ----------

  document.addEventListener('scoop:profile', (e) => {
    if (!e.detail.profile) { warmth = null; render(); return; }
    setTimeout(() => loadWarmth(true), 1500); // after the district you're in is known
  });
  document.addEventListener('scoop:circles', render);
  // Landmarks loaded or changed: loops are planned again only if the ones within reach changed.
  document.addEventListener('scoop:landmarks', () => { if (!S.walking()) render(); });
  document.addEventListener('scoop:hood', () => loadWarmth(false));
  document.addEventListener('scoop:render', () => {
    // The phase (idle, walking…) is set on every render; follow it without redrawing every frame.
    const idle = atHome();
    const showing = document.body.classList.contains('smart-on');
    if (idle !== showing || (idle && $('homeSheet').hidden)) render();
  });
  document.addEventListener('scoop:walk-start', (e) => {
    const from = (e.detail && e.detail.from) || 'button';
    const kind = $('homeSheet').dataset.kind;
    const carded = document.body.classList.contains('smart-on') && kind;
    const l = carded ? loopOf(kind) : null;
    guide = l && !freeWalk && (kind === 'loop' || kind === 'back' || kind === 'fading') ? l.points : null;
    freeWalk = false;
    // The card showing when it started, and whether it follows that card's loop.
    // A resumed walk was already counted when it started (and isn't in S.walks yet).
    walkNth = S.walks.length + 1;
    if (from !== 'resume') {
      log('walk_start', {
        from, card: carded ? cardName(kind) : 'none', guided: !!guide,
        loop_min: guide && l ? Math.round(l.minutes) : null, nth: walkNth,
      });
    }
    showGuidePill();
    if (guide) S.emit('tried', { what: 'loop' });
    warmthBefore = warmth ? { id: warmth.district.id, name: warmth.district.name, pct: warmth.pct, rival: !!(warmth.matchup && warmth.matchup.rival) } : null;
    render();
  });
  document.addEventListener('scoop:walk-stop', (e) => {
    const { walk, saved, cells, restored } = e.detail || {};
    if (walk) {
      log('walk_end', {
        // The same number as its walk_start, saved or not.
        saved: !!saved, restored: !!restored, guided: !!guide,
        nth: walkNth || (saved ? S.walks.length : S.walks.length + 1),
        minutes: Math.round((walk.end - walk.start) / 60000), km: Math.round(walk.km * 100) / 100,
        new_hexes: walk.newCells || 0, warmed_hexes: Math.max(0, (cells || []).length - (walk.newCells || 0)),
      });
    }
    guide = null;
    walkNth = null;
    showGuidePill();
    historyVersion++;
    // A walk in a district with a rival this week counts towards the matchup.
    if (saved && warmthBefore && warmthBefore.rival) S.emit('tried', { what: 'matchup' });
    if (saved && walk) {
      justWalked = {
        ...walk, warmed: Math.max(0, (cells || []).length - (walk.newCells || 0)),
        before: warmthBefore ? warmthBefore.pct : null,
        districtId: warmthBefore ? warmthBefore.id : null, districtName: warmthBefore ? warmthBefore.name : null,
      };
    }
    warmthBefore = null;
    render();
    setTimeout(() => loadWarmth(true), 5000);
  });
  document.addEventListener('scoop:changed', () => { historyVersion++; });
  // A new session (back after a while): the cards it shows count again.
  document.addEventListener('scoop:session', () => { shownCards.clear(); if (atHome()) render(); });
  document.addEventListener('scoop:onboarded', () => { if (atHome()) render(); });
  let lastFixLook = 0;
  document.addEventListener('scoop:fix', () => {
    if (Date.now() - lastFixLook < 60000) return;
    lastFixLook = Date.now();
    loadWarmth(false);
    render(); // replans if you've moved
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadWarmth(false); render(); } });
  setInterval(() => { if (!document.hidden) loadWarmth(false); }, WARMTH_REFRESH_MS);
  setInterval(() => { if (!document.hidden && !S.walking()) render(); }, 60000);
  if (kit.profile) loadWarmth(true);
  render();

  // For the first open's plan (onboard.js).
  window.scoopHome = {
    canRemind: () => !!LN,
    remind: (at, label, opts) => setReminder(at, label, opts),
    addToCalendar,
  };
})();
