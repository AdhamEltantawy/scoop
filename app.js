/* Scoop — explore your city on foot, one hexagon at a time.
 *
 * The map uses one hex size: H3 resolution 10 (street hexes, ~0.015 km²).
 * Explored hexes stay explored, but they cool down: a hex's heat halves every
 * 30 days since you last walked through it (see heat() in social-core.js).
 */
(() => {
  'use strict';

  const core = window.ScoopCore;
  const BASE_RES = 10;
  const STORAGE_KEY = 'scoop.v1';
  const SETTINGS_KEY = 'scoop.settings.v1';
  const MAX_VIEW_CELLS = 6000;      // skip grid / "% of view" beyond this
  const MAX_PATH_STEPS = 20;        // GPX import: fill gaps between points up to ~20 cells
  const MAX_LIVE_PATH_STEPS = 8;    // live walks: fill short GPS dropouts only
  const MIN_STEP_METERS = 5;        // ignore GPS jitter for distance
  const START_METERS = 100;         // a walk records hexes once you're this far from where it started

  // Walking-only detection. Speed comes from the GPS chip (Doppler) when it
  // reports one, otherwise from distance covered over the last ~20 s.
  const SPEED_LIMITS = { walk: 2.5, run: 4.5 }; // m/s: 9 km/h, 16 km/h
  const FAST_FIXES_TO_PAUSE = 3;    // consecutive too-fast fixes before pausing
  const SLOW_MS_TO_RESUME = 60000;  // must be at walking speed this long to resume
  const PENDING_MS = 30000;         // hold new cells this long before committing,
                                    // so a vehicle pulling away doesn't count
  const SPEED_WINDOW_MS = 20000;

  // Colours come from tokens.css so the map and the chrome share one palette.
  const rootStyle = getComputedStyle(document.documentElement);
  const tok = (name, fallback) => rootStyle.getPropertyValue(name).trim() || fallback;
  const COLORS = {
    walk: tok('--walk', '#19C29A'),
    accent: tok('--accent', '#D23F1C'),
    walkStroke: tok('--walk-stroke', '#053F33'),
    grid: tok('--grid', '#1A1A1A'),
    here: tok('--location', '#1E1A16'),
    hereWaiting: '#8A8178',
    friend: tok('--friend-overlay', '#3355E0'),
    privacy: tok('--privacy', '#5C6470'),
    privacyStroke: tok('--privacy-stroke', '#3A4048'),
  };

  // Explored hexes are drawn in heat bands, from just walked to long ago. Each
  // band has a darker stroke so even the coldest still reads as explored.
  // Heat halves every 30 days: 0.5 after a month, 0.25 after two, 0.1 after ~3.3.
  const HEAT_BANDS = [0.75, 0.5, 0.25, 0.1, 0].map((min, i) => ({
    min,
    color: tok(`--heat-${i}`, ['#E0301E', '#EE6B2F', '#F49E5E', '#EBC8A2', '#C9BCAE'][i]),
    stroke: tok(`--heat-${i}-stroke`, ['#9A1D0E', '#B0441A', '#B26D33', '#A68A6B', '#857868'][i]),
    fill: Number(tok(`--heat-${i}-opacity`, '')) || [0.72, 0.62, 0.55, 0.5, 0.48][i],
    name: ['Now', '1 mo', '2 mo', '3 mo', '100d+'][i],
  }));
  const heatBand = (h) => HEAT_BANDS.findIndex((b) => h >= b.min);
  // Other people's hexes on the community map: the same heat steps in violet,
  // so they never look like yours. No stroke; the last band takes everything older.
  const COMMUNITY_BANDS = [0.75, 0.5, 0.25, 0].map((min, i) => ({
    min,
    color: tok(`--community-${i}`, ['#6D28D9', '#8B5CF6', '#B39DF3', '#D9D0F0'][i]),
    fill: Number(tok(`--community-${i}-opacity`, '')) || [0.6, 0.5, 0.4, 0.3][i],
  }));

  // ---------- persistence ----------

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function saveJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      toast('Could not save — storage full or blocked. Export a backup!');
      return false;
    }
  }

  const stored = loadJSON(STORAGE_KEY, {});
  /** @type {Map<string, number>} cell -> first visited (ms epoch) */
  const visited = new Map(Object.entries(stored.cells || {}));
  /**
   * points: what the walk earned (heat restored plus bonuses). Walks from
   * before scores faded have none.
   * @type {{start:number,end:number,km:number,newCells:number,points?:number}[]}
   */
  const walks = Array.isArray(stored.walks) ? stored.walks : [];
  /** @type {Map<string, number>} cell -> number of walks through it (older data has none: counts as 1) */
  const visits = new Map(Object.entries(stored.visits || {}));
  const visitCount = (c) => visits.get(c) || (visited.has(c) ? 1 : 0);
  /** @type {Map<string, number>} cell -> last walked through (ms epoch). Older data starts at the first visit. */
  const lastSeen = new Map(Object.entries(stored.last || {}));
  for (const [c, t] of visited) if (!lastSeen.has(c)) lastSeen.set(c, t);

  const settings = Object.assign(
    { grid: true, accuracy: 40, basemap: 'osm', activity: 'walk', view: null },
    loadJSON(SETTINGS_KEY, {})
  );
  delete settings.res; // hex sizes were removed: everything is street-sized now

  let saveTimer = null;
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 1500);
  }
  function snapshot() {
    return {
      cells: Object.fromEntries(visited), visits: Object.fromEntries(visits), last: Object.fromEntries(lastSeen), walks,
    };
  }
  function saveNow() {
    clearTimeout(saveTimer);
    saveJSON(STORAGE_KEY, { version: 1, ...snapshot() });
    persistWalk();
  }
  function saveSettings() {
    saveJSON(SETTINGS_KEY, settings);
  }

  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
  }

  // ---------- helpers ----------

  const $ = (id) => document.getElementById(id);

  let toastTimer = null;
  function toast(msg, ms = 2600) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function haversine(a, b) {
    const R = 6371000;
    const toRad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * toRad;
    const dLng = (b.lng - a.lng) * toRad;
    const s = Math.sin(dLat / 2) ** 2 +
      Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  /** Cells from a to b inclusive, or just [b] when they're too far apart. */
  function pathBetween(a, b, maxSteps = MAX_PATH_STEPS) {
    if (!a || a === b) return [b];
    try {
      if (h3.gridDistance(a, b) <= maxSteps) return h3.gridPathCells(a, b);
    } catch (e) {
      // pentagons or very distant cells — fall through
    }
    return [b];
  }

  /** Heat of an explored hex; hexes on the walk in progress are at full heat. */
  function cellHeat(c, now = Date.now()) {
    if (walk && walk.cells.has(c)) return 1;
    return core.heat(lastSeen.get(c), now);
  }

  /** Current score of the hexes on this device (check-in points live on the server). */
  function hexScoreTotal(now = Date.now()) {
    let total = 0;
    for (const c of visited.keys()) total += core.hexValue(visitCount(c)) * cellHeat(c, now);
    return total;
  }

  function formatNum(n) {
    if (n >= 100) return Math.round(n).toLocaleString();
    if (n >= 10) return n.toFixed(1);
    return n.toFixed(2);
  }

  // ---------- marking ----------

  // { start, km, newCells:Set, cells:Map<cell, time>, lastCell, lastFix, history, pending,
  //   moving, fastCount, fastSince, slowSince, slowFixes, origin, armed, replay,
  //   warmLast, warmMeters, warmCells }
  let walk = null;

  /** Mark base-res cells as walked through at `time`. Returns how many were new. */
  function markCells(cells, time = Date.now()) {
    let added = 0;
    for (const c of cells) {
      if (walk) walk.cells.set(c, Math.max(walk.cells.get(c) || 0, time));
      if (!visited.has(c)) {
        visited.set(c, time);
        lastSeen.set(c, time);
        added++;
        if (walk) walk.newCells.add(c);
      }
    }
    if (added) {
      // Timers are throttled in the background, so save right away there.
      if (document.hidden) saveNow();
      else scheduleSave();
      scheduleRender();
    }
    return added;
  }


  // ---------- map ----------

  const map = L.map('map', {
    zoomControl: false,
    preferCanvas: true,
    attributionControl: true,
  });
  map.attributionControl.setPosition('bottomleft');

  // Basemaps that need no API key. Pick another in Settings if one stops working.
  const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
  const BASEMAPS = {
    osm: {
      label: 'OSM',
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      options: { maxZoom: 19, attribution: OSM_ATTR },
    },
    streets: {
      label: 'Esri',
      url: ESRI + '/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      options: { maxZoom: 19, attribution: 'Tiles &copy; Esri' },
    },
    hot: {
      label: 'Humanitarian',
      url: 'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
      options: { maxZoom: 19, subdomains: 'abc', attribution: OSM_ATTR + ', Humanitarian style by HOT' },
    },
    satellite: {
      label: 'Satellite',
      url: ESRI + '/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      options: { maxZoom: 19, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' },
    },
  };

  let baseLayer = null;
  function setBasemap(key) {
    const def = BASEMAPS[key] || BASEMAPS.osm;
    if (baseLayer) map.removeLayer(baseLayer);
    let loaded = 0;
    let failed = 0;
    baseLayer = L.tileLayer(def.url, Object.assign({ referrerPolicy: 'strict-origin-when-cross-origin' }, def.options))
      .on('tileload', () => { loaded++; })
      .on('tileerror', () => {
        if (++failed === 6 && loaded === 0) toast('Map not loading — try another map style in Settings', 5000);
      })
      .addTo(map);
  }
  setBasemap(settings.basemap);

  if (settings.view) {
    map.setView([settings.view.lat, settings.view.lng], settings.view.zoom);
  } else {
    map.setView([51.505, -0.09], 3);
  }

  // Separate panes so redrawn hexes never cover the location dot.
  ['grid', 'visited', 'walk', 'here'].forEach((name, i) => {
    map.createPane(name).style.zIndex = String(410 + i * 10);
  });
  const gridLayer = L.layerGroup([], { pane: 'grid' }).addTo(map);
  const visitedLayer = L.layerGroup([], { pane: 'visited' }).addTo(map);
  const walkLayer = L.layerGroup([], { pane: 'walk' }).addTo(map);
  const hereLayer = L.layerGroup([], { pane: 'here' }).addTo(map);

  const accuracyCircle = L.circle([0, 0], {
    pane: 'here', radius: 1, color: COLORS.here, weight: 1, opacity: 0.35,
    fillColor: COLORS.here, fillOpacity: 0.16, interactive: false,
  });
  const youMarker = L.circleMarker([0, 0], {
    pane: 'here', radius: 8, color: '#fff', weight: 3, fillColor: COLORS.here, fillOpacity: 1, interactive: false,
  });
  let hereHex = null;

  function viewPolygon(padRatio) {
    const b = map.getBounds().pad(padRatio);
    return [
      [b.getSouth(), b.getWest()],
      [b.getNorth(), b.getWest()],
      [b.getNorth(), b.getEast()],
      [b.getSouth(), b.getEast()],
    ];
  }

  function estimatedCellsInView(res, padRatio) {
    const b = map.getBounds().pad(padRatio);
    const sw = b.getSouthWest();
    const ne = b.getNorthEast();
    const h = haversine(sw, L.latLng(ne.lat, sw.lng)) / 1000;
    const midLat = (sw.lat + ne.lat) / 2;
    const w = haversine(L.latLng(midLat, sw.lng), L.latLng(midLat, ne.lng)) / 1000;
    return (h * w) / h3.getHexagonAreaAvg(res, h3.UNITS.km2);
  }

  let renderQueued = false;
  let lastRender = 0;
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    const wait = Math.max(0, 500 - (Date.now() - lastRender));
    setTimeout(() => {
      renderQueued = false;
      lastRender = Date.now();
      render();
    }, wait);
  }

  /**
   * Cells as one multi-polygon layer with one ring per hex, so every hex gets
   * its own stroke (merged outlines would hide the hex grid) while Leaflet
   * still draws a single layer.
   */
  function hexLayer(cells, options) {
    // Zoomed far out, hexes are a few pixels wide: merge them instead.
    if (map.getZoom() < 14 || cells.length > 8000) return L.polygon(h3.cellsToMultiPolygon(cells, false), options);
    return L.polygon(cells.map((c) => [h3.cellToBoundary(c)]), options);
  }

  /** Hexes drawn as "this walk" (committed plus still pending). */
  function walkDisplayCells() {
    const out = new Set();
    if (!walk) return out;
    for (const c of walk.newCells) out.add(c);
    for (const c of walk.cells.keys()) out.add(c);
    for (const p of walk.pending) for (const c of p.cells) out.add(c);
    return out;
  }

  function render() {
    const res = BASE_RES;
    const now = Date.now();
    const display = visited;
    const walkDisplay = walkDisplayCells();

    // Only draw what's near the viewport — keeps big histories fast.
    const bounds = map.getBounds().pad(0.5);
    const inView = (c) => {
      const [lat, lng] = h3.cellToLatLng(c);
      return bounds.contains([lat, lng]);
    };
    const bands = HEAT_BANDS.map(() => []);
    for (const c of visited.keys()) if (!walkDisplay.has(c) && inView(c)) bands[heatBand(cellHeat(c, now))].push(c);
    const drawWalk = [...walkDisplay].filter(inView);

    visitedLayer.clearLayers();
    // Coldest first, so warmer bands' strokes sit on top.
    for (let i = HEAT_BANDS.length - 1; i >= 0; i--) {
      if (!bands[i].length) continue;
      const b = HEAT_BANDS[i];
      hexLayer(bands[i], {
        pane: 'visited', color: b.stroke, weight: 1.3, opacity: 1,
        fillColor: b.color, fillOpacity: b.fill, interactive: false,
      }).addTo(visitedLayer);
    }

    walkLayer.clearLayers();
    if (drawWalk.length) {
      hexLayer(drawWalk, {
        pane: 'walk', color: COLORS.walkStroke, weight: 2.4, opacity: 1,
        fillColor: COLORS.walk, fillOpacity: 0.8, interactive: false,
      }).addTo(walkLayer);
    }
    // The first walk's first 100 m: the hexes it will credit, dashed, so the quiet start doesn't look broken.
    if (walk && !walk.armed && !walks.length && walk.warmCells.length) {
      const warmCells = [...new Set(walk.warmCells.map((w) => w.cell))].filter(inView);
      if (warmCells.length) {
        hexLayer(warmCells, {
          pane: 'walk', color: COLORS.accent, weight: 1.6, opacity: 1, dashArray: '3 3', fill: false, interactive: false,
        }).addTo(walkLayer);
      }
    }

    // Unexplored grid of the viewport: thin and dark on street maps, white on satellite.
    gridLayer.clearLayers();
    if (settings.grid && map.getZoom() >= 12 && estimatedCellsInView(res, 0.1) <= MAX_VIEW_CELLS) {
      let cells = [];
      try {
        cells = h3.polygonToCells(viewPolygon(0.1), res, false);
      } catch (e) {
        cells = [];
      }
      const rings = [];
      for (const c of cells) {
        if (display.has(c) || walkDisplay.has(c)) continue;
        const ring = h3.cellToBoundary(c);
        ring.push(ring[0]);
        rings.push(ring);
      }
      if (rings.length) {
        const sat = settings.basemap === 'satellite';
        L.polyline(rings, {
          pane: 'grid', color: sat ? '#FFFFFF' : COLORS.grid, weight: 0.8, opacity: sat ? 0.35 : 0.28, interactive: false,
        }).addTo(gridLayer);
      }
    }

    // Stats card
    let km2 = 0;
    const bandCount = HEAT_BANDS.map(() => 0);
    let heatSum = 0;
    for (const c of visited.keys()) {
      km2 += cellAreaCached(c);
      const h = cellHeat(c, now);
      heatSum += h;
      bandCount[heatBand(h)]++;
    }
    $('statCells').textContent = display.size.toLocaleString();
    $('statScore').textContent = Math.round(hexScoreTotal(now)).toLocaleString();
    $('statArea').textContent = km2 >= 10 ? Math.round(km2).toLocaleString() : km2.toFixed(1);
    const total = display.size || 1;
    $('warmthBar').replaceChildren(...bandCount.map((n, i) => {
      if (!n) return null;
      const seg = document.createElement('span');
      seg.style.background = HEAT_BANDS[i].color;
      seg.style.flex = String(n);
      return seg;
    }).filter(Boolean));
    // Average heat, so a hex that's half cooled counts half: the number drops
    // as soon as anything cools, not only once it's months old.
    $('warmthPct').textContent = `${Math.round((heatSum / total) * 100)}% warm`;
    if (walk) {
      const pendingKm = walk.pending.reduce((a, p) => a + p.km, 0);
      $('statWalkNew').textContent = '+' + walkNewCount().toLocaleString();
      $('statWalkDist').textContent = (walk.km + pendingKm).toFixed(2);
    }

    updateHereHex();
    updateCard();
    emit('render', { display, walking: walkDisplay });
  }

  /** New hexes on the walk so far (committed and pending). */
  function walkNewCount() {
    if (!walk) return 0;
    const n = new Set(walk.newCells);
    for (const p of walk.pending) for (const c of p.cells) if (!visited.has(c)) n.add(c);
    return n.size;
  }

  const areaCache = new Map();
  function cellAreaCached(c) {
    let a = areaCache.get(c);
    if (a === undefined) {
      a = h3.cellArea(c, h3.UNITS.km2);
      areaCache.set(c, a);
    }
    return a;
  }

  map.on('moveend', () => {
    const c = map.getCenter();
    settings.view = { lat: c.lat, lng: c.lng, zoom: map.getZoom() };
    saveSettings();
    scheduleRender();
  });

  // ---------- native (Android app) ----------

  // In the Android app (Capacitor), walks use a background-capable GPS watcher,
  // so tracking keeps going with the screen off. In a browser these are null.
  const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform());
  const plugin = (name) => (isNative ? window.capacitorExports.registerPlugin(name) : null);
  const BackgroundGeolocation = plugin('BackgroundGeolocation');
  const App = plugin('App');
  const Filesystem = plugin('Filesystem');
  const Share = plugin('Share');
  // Circle walk reminders, scheduled on the phone.
  const LocalNotifications = plugin('LocalNotifications');
  // Our own plugin (android/.../WalkReminderPlugin.java): notices walking, offers to start a walk.
  // Android only: on iOS registerPlugin still returns an object, but every call fails.
  const WalkReminder = isNative && window.Capacitor.getPlatform() === 'android' ? plugin('WalkReminder') : null;
  const tellReminder = (active) => { if (WalkReminder) WalkReminder.setWalking({ active }).catch(() => {}); };

  // ---------- location ----------

  let watchId = null;
  let nativeWatcherId = null;
  let lastPos = null;
  let follow = true;
  let pendingCenter = false;

  function ensureWatching() {
    if (watchId !== null) return true;
    if (!('geolocation' in navigator)) {
      toast('This browser has no location support');
      return false;
    }
    watchId = navigator.geolocation.watchPosition(onFix, onGeoError, {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 30000,
    });
    return true;
  }

  function stopWebWatch() {
    if (watchId === null) return;
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }

  function startNativeWatcher() {
    BackgroundGeolocation.addWatcher({
      backgroundTitle: 'Scoop is recording your walk',
      backgroundMessage: 'Tap to return to the map',
      requestPermissions: true,
      stale: false,
      distanceFilter: 0,
    }, (loc, err) => {
      if (err) {
        if (err.code === 'NOT_AUTHORIZED') {
          stopWalk();
          emit('location-denied', {});
        }
        return;
      }
      if (!loc) return;
      onFix({
        coords: { latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy, speed: loc.speed },
        timestamp: loc.time || Date.now(),
      });
    }).then((id) => {
      // The walk may have been stopped while permissions were being requested.
      if (walk) nativeWatcherId = id;
      else BackgroundGeolocation.removeWatcher({ id });
    });
  }

  function stopNativeWatcher() {
    if (nativeWatcherId === null) return;
    BackgroundGeolocation.removeWatcher({ id: nativeWatcherId });
    nativeWatcherId = null;
  }

  function onGeoError(err) {
    if (err.code === err.PERMISSION_DENIED) {
      if (walk && !isNative) stopWalk(true);
      stopWebWatch();
      emit('location-denied', {});
    } else if (walk && (!lastPos || Date.now() - lastPos.time > 15000)) {
      toast('Still looking for GPS…');
    }
  }

  function onFix(pos) {
    const { latitude: lat, longitude: lng, accuracy, speed } = pos.coords;
    const here = L.latLng(lat, lng);
    lastPos = { latlng: here, accuracy, time: pos.timestamp };
    document.body.classList.add('has-fix');

    accuracyCircle.setLatLng(here).setRadius(accuracy);
    youMarker.setLatLng(here);
    if (!hereLayer.hasLayer(youMarker)) {
      accuracyCircle.addTo(hereLayer);
      youMarker.addTo(hereLayer);
    }

    if (pendingCenter || (walk && follow)) {
      map.setView(here, pendingCenter ? Math.max(map.getZoom(), 16) : map.getZoom());
      pendingCenter = false;
    }
    updateHereHex();

    if (walk) {
      recordFix(here, accuracy, pos.timestamp, speed);
      // Fixes keep coming with the screen off, when timers don't.
      if (Date.now() - walkSavedAt >= WALK_SAVE_MS) persistWalk();
    } else {
      noticeWalking(here, accuracy, pos.timestamp, speed);
    }
    updateCard();
    // Landmarks (social.js) watch where you are, walk or not.
    emit('fix', { latlng: here, accuracy, time: pos.timestamp });
  }

  // ---------- "looks like you're walking" banner ----------

  // With the map open but no walk running, watch the GPS fixes we already get.
  // A minute or more at walking pace shows a banner offering to start a walk,
  // and that minute is credited to the walk.
  const NUDGE_WINDOW_MS = 90 * 1000;   // look at this much recent movement
  const NUDGE_MIN_MS = 60 * 1000;      // ...needing at least this long of it
  const NUDGE_MIN_METERS = 60;         // ...covering at least this far, as the crow flies
  const NUDGE_MIN_SPEED = 0.6;         // m/s: slower is standing about or GPS drift
  const NUDGE_SNOOZE_MS = 30 * 60 * 1000; // after "not now", or after a walk ends
  const NUDGE_HIDE_MS = 3 * 60 * 1000; // banner goes away on its own
  const NUDGE_SNOOZE_KEY = 'scoop.nudgeSnooze.v1';
  let nudgeFixes = [];
  let nudgeTimer = null;

  function nudgeSnoozedUntil() {
    try { return Number(localStorage.getItem(NUDGE_SNOOZE_KEY)) || 0; } catch (e) { return 0; }
  }
  function snoozeNudge() {
    try { localStorage.setItem(NUDGE_SNOOZE_KEY, String(Date.now() + NUDGE_SNOOZE_MS)); } catch (e) { /* fine */ }
  }

  function noticeWalking(here, accuracy, time, speed) {
    if (accuracy > Math.min(settings.accuracy, 40)) return;
    nudgeFixes.push({ latlng: here, accuracy, time, speed });
    while (nudgeFixes.length && time - nudgeFixes[0].time > NUDGE_WINDOW_MS) nudgeFixes.shift();
    if (!$('nudge').hidden || Date.now() < nudgeSnoozedUntil() || document.visibilityState !== 'visible') return;
    const first = nudgeFixes[0];
    const secs = (time - first.time) / 1000;
    if (secs * 1000 < NUDGE_MIN_MS) return;
    const meters = haversine(first.latlng, here);
    const pace = meters / secs;
    if (meters < NUDGE_MIN_METERS || pace < NUDGE_MIN_SPEED || pace > SPEED_LIMITS[settings.activity]) return;
    showNudge();
  }

  function showNudge() {
    $('nudge').hidden = false;
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(hideNudge, NUDGE_HIDE_MS);
  }

  function hideNudge() {
    clearTimeout(nudgeTimer);
    $('nudge').hidden = true;
  }

  $('btnNudgeStart').addEventListener('click', () => {
    const backfill = nudgeFixes.slice();
    hideNudge();
    if (!walk) startWalk({ backfill, from: 'nudge' });
  });
  $('btnNudgeClose').addEventListener('click', () => {
    snoozeNudge();
    hideNudge();
  });

  /** Best guess at current speed in m/s, or null if not enough data yet. */
  function currentSpeed(time, reported) {
    if (typeof reported === 'number' && Number.isFinite(reported) && reported >= 0) return reported;
    const h = walk.history;
    const old = h.find((f) => time - f.time <= SPEED_WINDOW_MS);
    if (!old || time - old.time < 8000) return null;
    return haversine(old.latlng, h[h.length - 1].latlng) / ((time - old.time) / 1000);
  }

  function setMoving(moving) {
    walk.moving = moving;
    if (!walk.replay && !moving) toast('Walking pace again · recording');
  }

  /** Commit pending cells recorded before `cutoff` (all of them by default). */
  function commitPending(cutoff = Infinity) {
    while (walk.pending.length && walk.pending[0].time <= cutoff) {
      const p = walk.pending.shift();
      walk.km += p.km;
      markCells(p.cells, p.time);
    }
  }

  let weakGpsToastAt = 0;
  function recordFix(here, accuracy, time, reportedSpeed) {
    walk.lastAcc = accuracy;
    if (accuracy > settings.accuracy) {
      if (!walk.armed) walk.gpsOk = false;
      else if (!walk.replay && Date.now() - weakGpsToastAt > 20000) {
        weakGpsToastAt = Date.now();
        toast(`Weak GPS (±${Math.round(accuracy)} m) · waiting`);
      }
      return;
    }
    if (!walk.gpsOk) {
      walk.gpsOk = true;
      // The first walk says so in its card already.
      if (!walk.replay && !walk.armed && walks.length) toast(`Hexes count once you've walked ${START_METERS} m`);
    }
    walk.history.push({ latlng: here, time });
    while (walk.history.length && time - walk.history[0].time > SPEED_WINDOW_MS * 2) walk.history.shift();

    const speed = currentSpeed(time, reportedSpeed);
    const tooFast = speed !== null && speed > SPEED_LIMITS[settings.activity];
    const cell = h3.latLngToCell(here.lat, here.lng, BASE_RES);

    if (walk.moving) {
      // In a vehicle: wait for a sustained stretch at walking speed, so red
      // lights and traffic jams don't count. Once confirmed, that stretch is
      // credited as walking.
      if (tooFast) {
        walk.slowSince = null;
        walk.slowFixes = [];
      } else {
        if (walk.slowSince === null) walk.slowSince = time;
        walk.slowFixes.push({ latlng: here, cell, time });
      }
      if (walk.slowSince !== null && time - walk.slowSince >= SLOW_MS_TO_RESUME) {
        setMoving(false);
        walk.fastCount = 0;
        walk.lastCell = null;
        walk.lastFix = null;
        for (const f of walk.slowFixes) addStep(f.latlng, f.cell, f.time);
        walk.slowFixes = [];
        commitPending(time - PENDING_MS);
        scheduleRender();
      }
      return;
    }

    if (tooFast) {
      if (walk.fastCount === 0) walk.fastSince = time;
      walk.fastCount++;
    } else {
      walk.fastCount = 0;
    }
    if (walk.fastCount >= FAST_FIXES_TO_PAUSE) {
      // Probably a car/bus/bike/train. Keep the walk up to shortly before the
      // speed rose, and drop the rest: that was the vehicle pulling away.
      commitPending(walk.fastSince - 10000);
      walk.pending = [];
      walk.lastCell = null;
      walk.lastFix = null;
      if (!walk.armed) walk.origin = null; // measure the first 100 m again once walking
      walk.slowSince = null;
      walk.slowFixes = [];
      setMoving(true);
      scheduleRender();
      return;
    }

    addStep(here, cell, time);
    commitPending(time - PENDING_MS);
    scheduleRender();
  }

  /** True when `here` is in the inner 90% of the hex (outside its edge band). */
  function inCoreOf(here, cell) {
    return core.inCore(here.lat, here.lng, h3.cellToLatLng(cell), h3.cellToBoundary(cell));
  }

  /** Queue the cells walked to reach `here`, plus the distance covered. */
  function addStep(here, cell, time) {
    // Warm-up: hexes only start counting once you've walked 100 m along your
    // route (not as the crow flies) from where the walk was switched on. Once
    // you have, the hexes walked so far, starting hex included, are credited,
    // and so is that distance.
    if (!walk.armed) {
      if (!walk.origin) {
        walk.origin = here;
        walk.warmLast = here;
        walk.warmMeters = 0;
        walk.warmCells = [];
      }
      const step = haversine(walk.warmLast, here);
      if (step >= MIN_STEP_METERS) {
        walk.warmMeters += step;
        walk.warmLast = here;
      }
      const last = walk.warmCells[walk.warmCells.length - 1];
      let warmCell = cell;
      if (last && warmCell !== last.cell && !inCoreOf(here, warmCell)) warmCell = last.cell;
      if (!last || warmCell !== last.cell) walk.warmCells.push({ cell: warmCell, time });
      if (walk.warmMeters < START_METERS) return;

      walk.armed = true;
      let prevCell = null;
      for (const w of walk.warmCells) {
        walk.pending.push({ time: w.time, cells: pathBetween(prevCell, w.cell, MAX_LIVE_PATH_STEPS), km: 0 });
        prevCell = w.cell;
      }
      walk.pending.push({ time, cells: [], km: walk.warmMeters / 1000 });
      walk.lastCell = prevCell;
      walk.lastFix = { latlng: walk.warmLast, time };
      walk.warmCells = [];
      if (!walk.replay) toast('Recording hexes');
      return;
    }
    // Edge band: GPS wobble near a hex's edge doesn't unlock it. Stay in the
    // hex you were in until the fix is well inside the new one.
    if (cell !== walk.lastCell && !inCoreOf(here, cell)) cell = walk.lastCell;

    const prev = walk.lastFix;
    if (prev && haversine(prev.latlng, here) < MIN_STEP_METERS) {
      if (cell && cell !== walk.lastCell) {
        walk.pending.push({ time, cells: [cell], km: 0 });
        walk.lastCell = cell;
      }
      return;
    }
    const km = prev ? haversine(prev.latlng, here) / 1000 : 0;
    walk.pending.push({ time, cells: cell ? pathBetween(walk.lastCell, cell, MAX_LIVE_PATH_STEPS) : [], km });
    if (cell) walk.lastCell = cell;
    walk.lastFix = { latlng: here, time };
  }

  /** While walking, the hex you're standing in gets a dashed outline. */
  function updateHereHex() {
    const waiting = walkPhase() === 'gps';
    youMarker.setStyle({ fillColor: waiting ? COLORS.hereWaiting : COLORS.here });
    if (!lastPos || !walk) {
      if (hereHex) { hereLayer.removeLayer(hereHex); hereHex = null; }
      return;
    }
    const cell = h3.latLngToCell(lastPos.latlng.lat, lastPos.latlng.lng, BASE_RES);
    if (hereHex && hereHex._cell === cell) return;
    if (hereHex) hereLayer.removeLayer(hereHex);
    hereHex = L.polygon(h3.cellToBoundary(cell), {
      pane: 'here', color: COLORS.here, weight: 1.6, dashArray: '4 3', fill: false, interactive: false,
    }).addTo(hereLayer);
    hereHex._cell = cell;
  }

  map.on('dragstart', () => { follow = false; });

  // ---------- walk phases and the stats card ----------

  /** idle | empty | gps | warm | rec | paused */
  function walkPhase() {
    if (!walk) return visited.size ? 'idle' : 'empty';
    if (walk.moving) return 'paused';
    if (walk.armed) return 'rec';
    return walk.gpsOk ? 'warm' : 'gps';
  }

  const clock = (ms) => {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = String(sec % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  };

  function updateCard() {
    const phase = walkPhase();
    document.body.dataset.phase = phase;
    // The first walk ever explains its warm-up (and draws its hexes dashed).
    document.body.classList.toggle('first-walk', !!walk && !walks.length);
    if (!walk) return;
    const now = Date.now();
    for (const el of document.querySelectorAll('[data-timer]')) el.textContent = clock(now - walk.start);
    if (phase === 'gps') {
      $('gpsAcc').textContent = walk.lastAcc ? `±${Math.round(walk.lastAcc)} m` : '±– m';
      $('gpsNeed').textContent = `needs ±${settings.accuracy} m`;
    } else if (phase === 'warm') {
      const done = walk.origin ? Math.min(START_METERS, walk.warmMeters) : 0;
      $('warmToGo').textContent = `${Math.max(0, Math.round(START_METERS - done))} m`;
      fillEl($('warmOf'), el('b', {}, String(Math.round(done))), ` / ${START_METERS} m`);
      $('warmBar').style.width = `${(done / START_METERS) * 100}%`;
    } else if (phase === 'paused') {
      const left = walk.slowSince === null ? SLOW_MS_TO_RESUME : SLOW_MS_TO_RESUME - (now - walk.slowSince);
      $('pauseLeft').textContent = clock(left);
      const n = walkNewCount();
      $('pauseNote').textContent = `Recording picks up again after a minute at walking speed. ` +
        (n ? `Your ${n.toLocaleString()} new hex${n === 1 ? ' is' : 'es are'} safe.` : 'Nothing you walked is lost.');
    }
  }

  let ticker = null;

  // ---------- wake lock ----------

  let wakeLock = null;
  async function requestWakeLock() {
    // The Android app tracks with the screen off, so it doesn't need this.
    if (isNative || !('wakeLock' in navigator) || !walk) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch (e) {
      wakeLock = null;
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (walk) requestWakeLock();
    } else {
      saveNow();
    }
  });
  window.addEventListener('pagehide', saveNow);

  // ---------- a walk survives the app being closed ----------

  // Phones that kill apps in the background (or a crash) would lose a walk kept
  // only in memory. Its state is saved every few seconds and whenever the app
  // goes to the background. Reopened within RESUME_MS, the walk carries on;
  // later, it's saved as it was when the app closed.
  const WALK_KEY = 'scoop.walk.v1';
  const WALK_SAVE_MS = 10000;
  const RESUME_MS = 15 * 60 * 1000;
  let walkSavedAt = 0;

  function persistWalk() {
    if (!walk || walk.replay) return;
    walkSavedAt = Date.now();
    const ll = (p) => (p ? { lat: p.lat, lng: p.lng } : null);
    saveJSON(WALK_KEY, {
      v: 1, savedAt: walkSavedAt, start: walk.start, km: walk.km,
      newCells: [...walk.newCells], cells: [...walk.cells], pending: walk.pending,
      moving: walk.moving, armed: walk.armed, origin: ll(walk.origin), warmLast: ll(walk.warmLast),
      warmMeters: walk.warmMeters, warmCells: walk.warmCells,
    });
  }

  function forgetSavedWalk() {
    walkSavedAt = 0;
    try { localStorage.removeItem(WALK_KEY); } catch (e) { /* nothing saved */ }
  }

  /** The walk saved before the app closed, rebuilt; null if there's none or it's unreadable. */
  function savedWalk() {
    const s = loadJSON(WALK_KEY, null);
    if (!s || s.v !== 1 || !Number.isFinite(s.start) || !Number.isFinite(s.savedAt) || !Array.isArray(s.cells)) return null;
    const w = newWalk(s.start);
    w.km = Number(s.km) || 0;
    w.newCells = new Set(Array.isArray(s.newCells) ? s.newCells : []);
    w.cells = new Map(s.cells);
    w.pending = Array.isArray(s.pending) ? s.pending : [];
    w.moving = !!s.moving;
    w.armed = !!s.armed;
    w.gpsOk = w.armed;
    if (!w.armed && s.origin && s.warmLast) {
      w.origin = L.latLng(s.origin.lat, s.origin.lng);
      w.warmLast = L.latLng(s.warmLast.lat, s.warmLast.lng);
      w.warmMeters = Number(s.warmMeters) || 0;
      w.warmCells = Array.isArray(s.warmCells) ? s.warmCells : [];
    }
    // lastCell and lastFix stay empty: nothing joins the hex you were in when
    // the app closed to the one you're in now, so the gap isn't credited.
    return { walk: w, savedAt: s.savedAt };
  }

  /** At start-up: carry on with a walk the app was closed in the middle of, or save it. */
  function restoreWalk() {
    const saved = savedWalk();
    if (!saved) { forgetSavedWalk(); return; }
    const away = Date.now() - saved.savedAt;
    walk = saved.walk;
    // The map is saved on its own timer: put back new hexes it hadn't saved yet.
    let missing = 0;
    for (const c of walk.newCells) {
      if (visited.has(c)) continue;
      const t = walk.cells.get(c) || saved.savedAt;
      visited.set(c, t);
      lastSeen.set(c, t);
      missing++;
    }
    if (missing) scheduleSave();
    if (away >= 0 && away < RESUME_MS) {
      beginWalk('resume');
      const mins = Math.max(1, Math.round(away / 60000));
      toast(`Walk resumed · Scoop was closed for ${mins} min`, 4000);
      persistWalk();
    } else {
      // Too long ago to be the same walk: keep what it recorded, ending when the app closed.
      stopWalk(true, { end: Math.max(saved.savedAt, walk.start), restoring: true });
      const last = walks[walks.length - 1];
      if (last && last.start === saved.walk.start) {
        toast(`Your last walk was saved when Scoop closed · ${last.km.toFixed(2)} km`, 4500);
      }
    }
  }

  // ---------- walk ----------

  function newWalk(start, replay = false) {
    return {
      start, km: 0, newCells: new Set(), cells: new Map(), lastCell: null, lastFix: null,
      history: [], pending: [], moving: false, fastCount: 0, fastSince: 0, slowSince: null, slowFixes: [],
      origin: null, armed: false, replay, gpsOk: replay, lastAcc: null,
      warmLast: null, warmMeters: 0, warmCells: [],
    };
  }

  /**
   * Finish a walk's hexes: one more visit each, warmed back to full heat.
   * Returns the points earned. With count = false (re-importing a walk that's
   * already in) only the last-visit times are brought up to date.
   */
  function countVisits(count = true) {
    let points = 0;
    for (const [c, t] of walk.cells) {
      const isNew = walk.newCells.has(c);
      const prevLast = isNew ? 0 : lastSeen.get(c);
      if (count) {
        const before = isNew ? 0 : visitCount(c);
        points += core.visitGain(before, prevLast, before + 1, t);
        visits.set(c, before + 1);
      }
      if (!prevLast || t > prevLast) lastSeen.set(c, t);
    }
    return Math.round(points * 100) / 100;
  }

  /** Tell other parts of the app (community sync) that walks were added or data changed. */
  function emit(name, detail) {
    document.dispatchEvent(new CustomEvent('scoop:' + name, { detail }));
  }

  /** Badges your walks earn on this device, plus any the server awarded. */
  let serverBadges = new Map();
  function earnedBadges() {
    let maxVisits = 0;
    for (const c of visited.keys()) maxVisits = Math.max(maxVisits, visitCount(c));
    const local = core.localBadges({
      walks: walks.length,
      hexes: visited.size,
      km: walks.reduce((a, w) => a + (w.km || 0), 0),
      longestStreak: core.streaks(walks.map((w) => w.start)).longest,
      maxVisits,
    });
    for (const k of serverBadges.keys()) local.add(k);
    return local;
  }

  /**
   * from: what started it, for app events: 'button' (the big button), 'card'
   * and 'own_way' (home.js), 'nudge', 'reminder', 'circle', 'checkin'.
   */
  function startWalk({ backfill = [], from = 'button' } = {}) {
    if (!isNative && !ensureWatching()) return;
    closeSheet();
    hideNudge();
    nudgeFixes = [];
    walk = newWalk(backfill.length ? backfill[0].time : Date.now());
    beginWalk(from);
    if (backfill.length) {
      // Started from the banner: the stretch you'd already walked counts.
      for (const f of backfill) recordFix(f.latlng, f.accuracy, f.time, f.speed);
    } else if (lastPos && Date.now() - lastPos.time < 30000) {
      recordFix(lastPos.latlng, lastPos.accuracy, Date.now(), null);
    }
    if (isNative) toast('Walk started · you can lock your phone');
    persistWalk();
  }

  /** Recording, the walking look and the GPS watcher, for a new walk or a resumed one ('resume'). */
  function beginWalk(from) {
    follow = true;
    pendingCenter = !lastPos;
    document.body.classList.add('walking');
    $('btnWalk').setAttribute('aria-pressed', 'true');
    $('walkLabel').textContent = 'Stop walk';
    requestWakeLock();
    if (isNative) {
      stopWebWatch();
      startNativeWatcher();
    } else {
      ensureWatching();
    }
    if (lastPos) map.setView(lastPos.latlng, Math.max(map.getZoom(), 16));
    emit('walk-start', { start: walk.start, from });
    tellReminder(true);
    clearInterval(ticker);
    ticker = setInterval(updateCard, 1000);
    scheduleRender();
    updateCard();
  }

  /**
   * end: when the walk ended (now, unless it's one saved when the app closed).
   * restoring: finishing such a walk at start-up, so leave the GPS alone.
   */
  function stopWalk(silent = false, { end = Date.now(), restoring = false } = {}) {
    if (!walk) return;
    if (!walk.moving) commitPending();
    const badgesBefore = earnedBadges();
    const summary = { start: walk.start, end, km: +walk.km.toFixed(3), newCells: walk.newCells.size };
    const warmed = [...walk.cells.keys()].filter((c) => !walk.newCells.has(c)).length;
    const walkCells = [...walk.cells.keys()];
    const newCellList = [...walk.newCells];
    summary.points = countVisits();
    const saved = summary.km > 0 || summary.newCells > 0 || summary.points > 0;
    const past = walks.slice();
    if (saved) walks.push(summary);
    walk = null;
    forgetSavedWalk();
    clearInterval(ticker);
    tellReminder(false);
    emit('walk-stop', { walk: summary, saved, cells: walkCells, restored: restoring });
    nudgeFixes = [];
    snoozeNudge(); // you're likely still on your feet; don't ask straight away
    saveNow();
    emit('changed', { walk: summary });
    document.body.classList.remove('walking');
    $('btnWalk').setAttribute('aria-pressed', 'false');
    $('walkLabel').textContent = 'Start walk';
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
    if (isNative && !restoring) {
      stopNativeWatcher();
      ensureWatching();
    }
    render();
    if (silent) return;
    if (!saved) {
      toast(`Nothing recorded · hexes count once you've walked ${START_METERS} m`, 3500);
      return;
    }
    const fresh = [...earnedBadges()].filter((k) => !badgesBefore.has(k));
    const streak = core.streaks(walks.map((x) => x.start)).current;
    showSummary(summary, warmed, fresh, { headline: core.walkHeadline(summary, past, streak), newCells: newCellList });
  }

  function showSummary(w, warmed, freshBadges, { headline = { text: 'Walk saved', big: false }, newCells = [] } = {}) {
    if (walks.length === 1) return showFirstSummary(w, freshBadges, { big: headline.big, newCells });
    const dur = clock(w.end - w.start);
    const when = new Date(w.end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const row = (sw, label, value) => el('div', { class: 'sum-row' }, el('span', {}, sw, label), value);
    const badge = freshBadges.length ? core.BADGES[freshBadges[0]] : null;
    const big = headline.big;
    const kmEl = el('span', {}, w.km.toFixed(2));
    const ptsEl = el('span', { class: 'pill' }, `+${Math.round(w.points).toLocaleString()} pts`);
    const newEl = el('b', {}, w.newCells.toLocaleString());
    const warmEl = el('b', {}, warmed.toLocaleString());
    const badgeEl = badge ? el('div', { class: big ? 'new-badge cel-later' : 'new-badge' },
          el('div', { class: 'hex-badge hot' }, badge.glyph),
          el('div', {}, el('b', {}, `New badge: ${badge.label}`), el('small', {}, badge.desc))) : null;
    fillEl($('summaryBody'),
      el('div', { class: 'stack' },
        el('div', { class: 'summary-top' },
          el('div', { class: 'stack tight', style: 'gap:2px' },
            el('span', { class: 'when' }, `Walk saved · ${when}`),
            big ? el('span', { class: 'summary-headline' }, headline.text) : null,
            el('span', { class: 'summary-km' }, kmEl, el('small', {}, 'km'))),
          ptsEl),
        el('div', { class: 'sum-rows' },
          row(el('span', { class: 'hex-sw', style: `background:${HEAT_BANDS[0].color}` }), 'New hexes', newEl),
          row(el('span', { class: 'hex-sw', style: `background:${HEAT_BANDS[2].color}` }), 'Warmed back up', warmEl),
          row(el('span', { class: 'ring-sw' }), 'Time', el('b', {}, dur))),
        badgeEl,
        // Filled by the community layer: the welcome to your neighbourhood after a first walk.
        el('div', { id: 'summaryExtra' }),
        reminderOffer(),
        el('button', { class: 'btn', id: 'summaryDone', onclick: closeSheet }, 'Done')));
    openSheet('summarySheet');
    emit('summary', { walk: w, first: walks.length === 1, big });
    if (big) celebrateWalk({ w, warmed, kmEl, ptsEl, newEl, warmEl, badgeEl, newCells });
  }

  /**
   * The first walk saved: what it did, the welcome to the neighbourhood
   * (social.js fills #summaryExtra), then a weekly aim and a time for the next
   * walk (home.js fills #summaryPlan), at the moment it feels best.
   */
  function showFirstSummary(w, freshBadges, { big, newCells }) {
    const mins = Math.max(1, Math.round((w.end - w.start) / 60000));
    const badge = freshBadges.length ? core.BADGES[freshBadges[0]] : null;
    const kmEl = el('span', {}, w.km.toFixed(1));
    const newEl = el('span', {}, w.newCells.toLocaleString());
    const tile = (num, label) => el('div', { class: 'tile' }, el('span', { class: 'tile-num' }, num), el('span', { class: 'tile-lbl' }, label));
    const badgeEl = badge ? el('span', { class: big ? 'badge-chip cel-later' : 'badge-chip' },
      el('span', { class: 'hex-badge hot', 'aria-hidden': 'true' }, badge.glyph), `Badge · ${badge.label}`) : null;
    fillEl($('summaryBody'),
      el('div', { class: 'stack first-summary' },
        el('div', { class: 'summary-head' }, el('span', { class: 'summary-title' }, 'Walk saved'), badgeEl),
        el('div', { class: 'tiles3' },
          tile([kmEl, ' km'], 'distance'),
          tile(newEl, w.newCells === 1 ? 'new hex' : 'new hexes'),
          tile(mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`, 'time')),
        el('div', { id: 'summaryExtra' }),
        el('div', { id: 'summaryPlan' }),
        el('button', { class: 'btn', id: 'summaryDone', onclick: closeSheet }, 'Done')));
    openSheet('summarySheet');
    emit('summary', { walk: w, first: true, big });
    if (big) celebrateWalk({ w, kmEl, newEl, badgeEl, newCells, kmDigits: 1 });
  }

  /** The summary's celebration: numbers count up, hexes burst, the new hexes flash on the map. */
  function celebrateWalk({ w, warmed, kmEl, ptsEl, newEl, warmEl, badgeEl, newCells, kmDigits = 2 }) {
    const C = window.scoopCelebrate;
    if (!C) return;
    const later = (ms, fn) => setTimeout(fn, C.reduced() ? 0 : ms);
    flashCells(newCells);
    later(300, () => {
      C.countUp(kmEl, w.km, { format: (v) => v.toFixed(kmDigits) });
      C.countUp(newEl, w.newCells);
      if (warmEl) C.countUp(warmEl, warmed);
      if (ptsEl) C.countUp(ptsEl, Math.round(w.points), { ms: 1100, format: (v) => `+${Math.round(v).toLocaleString()} pts` });
      const r = $('summarySheet').getBoundingClientRect();
      C.burst({ x: innerWidth / 2, y: r.top + 40, count: Math.min(90, 40 + w.newCells * 2) });
      C.buzz([30, 50, 30]);
    });
    if (ptsEl) later(1450, () => ptsEl.classList.add('cel-bump'));
    if (badgeEl) later(1650, () => { badgeEl.classList.remove('cel-later'); badgeEl.classList.add('cel-in'); C.buzz(40); });
  }

  /** The walk's new hexes glow once on the map, then settle into their heat colour. */
  let flashLayer = null;
  function flashCells(cells) {
    if (!cells.length || (window.scoopCelebrate && window.scoopCelebrate.reduced())) return;
    if (flashLayer) map.removeLayer(flashLayer);
    const poly = hexLayer(cells, { pane: 'walk', color: '#FFE3A3', weight: 3, opacity: 0, fillColor: '#FFE3A3', fillOpacity: 0, interactive: false });
    flashLayer = poly.addTo(map);
    const t0 = performance.now();
    const ms = 1800;
    const tick = (t) => {
      if (flashLayer !== poly) return;
      const k = Math.min(1, (t - t0) / ms);
      const a = Math.sin(k * Math.PI) * (k < 0.5 ? 1 : 1 - (k - 0.5) * 0.6);
      poly.setStyle({ opacity: a, fillOpacity: a * 0.75 });
      if (k < 1) requestAnimationFrame(tick);
      else { map.removeLayer(poly); flashLayer = null; }
    };
    requestAnimationFrame(tick);
  }

  // ---------- walk reminders (Android app) ----------

  // The phone notices you walking (activity recognition, not GPS) and, after a
  // few minutes without a walk running, offers one in a notification.
  const REMINDER_ASKED_KEY = 'scoop.reminderAsked.v1';
  let reminderOn = false;

  async function refreshReminder() {
    if (!WalkReminder) return;
    try {
      const s = await WalkReminder.getStatus();
      reminderOn = !!(s.enabled && s.activityAllowed && s.notificationsAllowed);
    } catch (e) {
      reminderOn = false;
    }
    $('btnReminder').setAttribute('aria-checked', String(reminderOn));
  }

  async function setReminder(on) {
    if (!WalkReminder) return;
    try {
      const s = on ? await WalkReminder.enable() : await WalkReminder.disable();
      reminderOn = !!(s.enabled && s.activityAllowed && s.notificationsAllowed);
      if (on && !reminderOn) {
        toast('Allow physical activity and notifications for Scoop in Android settings', 4000);
      } else if (on) {
        toast("We'll ask when you're out walking");
      }
    } catch (e) {
      toast("Couldn't change walk reminders");
    }
    $('btnReminder').setAttribute('aria-checked', String(reminderOn));
  }

  // A one-time offer on the walk summary, once you've seen what a walk is worth.
  function reminderOffer() {
    if (!WalkReminder || reminderOn || loadJSON(REMINDER_ASKED_KEY, false)) return null;
    saveJSON(REMINDER_ASKED_KEY, true);
    const box = el('div', { class: 'reminder-offer' },
      el('div', {}, el('b', {}, 'Forget to tap Start?'),
        el('small', {}, "Scoop can notice when you're walking and offer to start a walk.")),
      el('button', {
        class: 'btn sm',
        onclick: async () => { await setReminder(true); box.remove(); },
      }, 'Remind me'));
    return box;
  }

  function startWalkFromReminder() {
    if (walk) return;
    startWalk({ from: 'reminder' });
  }

  function locate() {
    follow = true;
    if (lastPos) {
      map.setView(lastPos.latlng, Math.max(map.getZoom(), 16));
    } else if (ensureWatching()) {
      pendingCenter = true;
      toast('Finding you…');
    }
  }

  $('btnWalk').addEventListener('click', () => (walk ? stopWalk() : startWalk()));
  $('btnLocate').addEventListener('click', locate);
  $('btnLocateWalk').addEventListener('click', locate);

  // ---------- small DOM helpers ----------

  /** Build an element. Children are appended as text unless they're nodes. */
  function el(tag, props, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k === 'class') node.className = v;
      else if (k in node && typeof v !== 'string') node[k] = v;
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid === null || kid === undefined || kid === false) continue;
      node.append(kid instanceof Node ? kid : String(kid));
    }
    return node;
  }

  function fillEl(node, ...kids) {
    node.replaceChildren(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
  }

  /** Segmented control: options are [value, label] pairs. */
  function segmented(node, options, value, onPick) {
    node.setAttribute('role', 'radiogroup');
    fillEl(node, options.map(([v, label]) => el('button', {
      type: 'button', role: 'radio', 'aria-checked': String(v === value),
      onclick: (e) => {
        for (const b of node.children) b.setAttribute('aria-checked', String(b === e.currentTarget));
        onPick(v);
      },
    }, label)));
    return node;
  }

  // ---------- sheets ----------

  let sheetTimer = null;
  let currentSheet = null;
  function openSheet(id) {
    clearTimeout(sheetTimer);
    for (const s of document.querySelectorAll('.sheet')) {
      if (s.id === id) continue;
      s.classList.remove('open');
      s.hidden = true;
    }
    const sheet = $(id);
    sheet.hidden = false;
    sheet.scrollTop = 0;
    void sheet.offsetHeight; // start the slide from below
    sheet.classList.add('open');
    document.body.classList.add('sheet-open');
    currentSheet = id;
  }
  function closeSheet() {
    const open = document.querySelectorAll('.sheet.open');
    if (!open.length) return;
    for (const s of open) s.classList.remove('open');
    document.body.classList.remove('sheet-open');
    currentSheet = null;
    clearTimeout(sheetTimer);
    sheetTimer = setTimeout(() => {
      for (const s of document.querySelectorAll('.sheet:not(.open)')) s.hidden = true;
    }, 360);
  }
  const anySheetOpen = () => !!currentSheet;
  $('scrim').addEventListener('click', closeSheet);
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) closeSheet();
  });

  // ---------- dialog (destructive actions) ----------

  let dialogDone = null;
  /**
   * Centred confirmation for destructive actions. Resolves 'confirm', 'extra'
   * (the optional safer action, e.g. export first) or null when cancelled.
   */
  function confirmDialog({ title, body, confirm, extra, tone = 'danger', cancel = 'Cancel' }) {
    if (dialogDone) dialogDone(null);
    $('dialogTitle').textContent = title;
    $('dialogBody').textContent = body;
    return new Promise((resolve) => {
      const finish = (v) => {
        dialogDone = null;
        $('dialog').hidden = true;
        resolve(v);
      };
      dialogDone = finish;
      fillEl($('dialogActions'),
        extra ? el('button', { class: 'btn outline', onclick: () => finish('extra') }, extra) : null,
        el('button', { class: `btn ${tone}`, onclick: () => finish('confirm') }, confirm),
        el('button', { class: 'btn ghost', onclick: () => finish(null) }, cancel));
      $('dialog').hidden = false;
      $('dialogActions').lastChild.focus();
    });
  }
  $('dialog').querySelector('[data-cancel]').addEventListener('click', () => dialogDone && dialogDone(null));

  // ---------- Me ----------

  const identity = { initial: '·', name: 'Your map', sub: '' };
  function setIdentity(next) {
    Object.assign(identity, next);
    $('meInitial').textContent = identity.initial;
    $('meAvatar').textContent = identity.initial;
    $('meName').textContent = identity.name;
    $('meSub').textContent = identity.sub;
  }
  setIdentity({});

  function renderBadges() {
    const earned = earnedBadges();
    const all = Object.entries(core.BADGES);
    $('badgeLabel').textContent = `Badges · ${earned.size} of ${all.length}`;
    fillEl($('badgeGrid'), all.map(([key, b]) => el('div', {
      class: earned.has(key) ? 'badge earned' : 'badge',
      title: `${b.label}: ${b.desc}` + (serverBadges.has(key) ? ` · earned ${new Date(serverBadges.get(key)).toLocaleDateString()}` : ''),
    }, el('div', { class: 'hex' }, b.glyph), el('span', { class: 'name' }, b.label))));
  }

  function openMe() {
    const streak = core.streaks(walks.map((w) => w.start));
    $('meScore').textContent = Math.round(hexScoreTotal()).toLocaleString();
    $('meStreak').textContent = String(streak.current);
    $('meBest').textContent = String(streak.longest);
    // Your own map's numbers (the home card shows your district instead, signed in).
    $('meHexes').textContent = $('statCells').textContent;
    $('meArea').textContent = $('statArea').textContent;
    $('meWarm').textContent = ($('warmthPct').textContent.match(/\d+%/) || ['0%'])[0];
    renderTrends();
    renderBadges();
    emit('me-open', {});
    openSheet('meSheet');
  }
  $('btnMe').addEventListener('click', openMe);
  $('btnSettings').addEventListener('click', () => openSettings());

  // ---------- trends (private: worked out on the device) ----------

  const TREND_UNITS = {
    day: { count: 14, now: 'Today', prev: 'yesterday', adj: 'daily', span: '14 days' },
    week: { count: 12, now: 'This week', prev: 'last week', adj: 'weekly', span: '12 weeks' },
    month: { count: 12, now: 'This month', prev: 'last month', adj: 'monthly', span: '12 months' },
  };
  const TREND_METRICS = {
    hexes: { title: 'New hexes', say: (n) => `${Math.round(n).toLocaleString()} new hex${Math.round(n) === 1 ? '' : 'es'}` },
    points: { title: 'Points', say: (n) => `${Math.round(n).toLocaleString()} pts` },
    km: { title: 'Distance', say: (n) => `${n.toFixed(n >= 10 ? 0 : 1)} km` },
  };
  const trendPrefs = Object.assign({ unit: 'week', metric: 'hexes' }, loadJSON('scoop.trends.v1', {}));

  function trendEvents(metric) {
    if (metric === 'hexes') return [...visited.values()].map((t) => ({ t, v: 1 }));
    if (metric === 'km') return walks.map((w) => ({ t: w.start, v: w.km || 0 }));
    return walks.filter((w) => typeof w.points === 'number').map((w) => ({ t: w.start, v: w.points }));
  }

  function periodName(start, unit, i, last) {
    const d = new Date(start);
    if (i === last) return TREND_UNITS[unit].now;
    if (unit === 'day') return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
    if (unit === 'week') return `Week of ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
    return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  }

  function renderTrends() {
    const { unit, metric } = trendPrefs;
    const fmt = TREND_METRICS[metric];
    const U = TREND_UNITS[unit];
    $('trendTitle').textContent = `${fmt.title} · ${U.adj}`;
    $('trendSpan').textContent = U.span;
    const buckets = core.trendBuckets(trendEvents(metric), unit, U.count);
    const last = buckets.length - 1;
    const max = Math.max(...buckets.map((b) => b.value), 0);
    const peak = buckets.findIndex((b) => b.value === max && max > 0);
    const readout = $('trendReadout');
    const chart = $('trendChart');
    const select = (i) => {
      [...chart.children].forEach((c, k) => c.setAttribute('aria-pressed', String(k === i)));
      readout.textContent = i === last
        ? `${U.now}: ${fmt.say(buckets[last].value)} · ${fmt.say(buckets[last - 1].value)} ${U.prev}`
        : `${periodName(buckets[i].start, unit, i, last)}: ${fmt.say(buckets[i].value)}`;
    };
    fillEl(chart, buckets.map((b, i) => el('button', {
      type: 'button',
      'aria-label': `${periodName(b.start, unit, i, last)}: ${fmt.say(b.value)}`,
      onclick: () => { select(i); emit('tried', { what: 'trends' }); },
    }, el('span', {
      class: b.value > 0 ? 'bar' : 'bar zero',
      style: b.value > 0 ? `height:${Math.max(4, (b.value / max) * 100)}%` : null,
    }))));
    select(last);

    const total = buckets.reduce((a, b) => a + b.value, 0);
    let summary = `Last ${U.span}: ${fmt.say(total)}`;
    if (peak >= 0) summary += ` · best: ${periodName(buckets[peak].start, unit, peak, -1)} (${fmt.say(max)})`;
    if (metric === 'points' && walks.some((w) => typeof w.points !== 'number')) {
      summary += '. Points are counted for walks recorded since scores started fading.';
    }
    $('trendSummary').textContent = summary;
  }

  function saveTrendPrefs() {
    saveJSON('scoop.trends.v1', trendPrefs);
    renderTrends();
    emit('tried', { what: 'trends' });
  }
  segmented($('segTrendMetric'), [['hexes', 'Hexes'], ['points', 'Points'], ['km', 'Km']], trendPrefs.metric,
    (v) => { trendPrefs.metric = v; saveTrendPrefs(); });
  segmented($('segTrendUnit'), [['day', 'Day'], ['week', 'Week'], ['month', 'Month']], trendPrefs.unit,
    (v) => { trendPrefs.unit = v; saveTrendPrefs(); });

  // ---------- settings ----------

  function openSettings() {
    emit('settings-open', {});
    refreshReminder();
    openSheet('settingsSheet');
  }

  fillEl($('heatLegend'), HEAT_BANDS.map((b) => el('div', {},
    el('div', { class: 'heat-hex', style: `background:${b.stroke}` }, el('i', { style: `background:${b.color}` })),
    b.name)));

  if (!BASEMAPS[settings.basemap]) settings.basemap = 'osm';
  segmented($('segBasemap'), Object.entries(BASEMAPS).map(([k, b]) => [k, b.label]), settings.basemap, (v) => {
    settings.basemap = v;
    saveSettings();
    setBasemap(v);
    render();
  });

  const gridBtn = $('btnGrid');
  gridBtn.setAttribute('aria-checked', String(!!settings.grid));
  gridBtn.addEventListener('click', () => {
    settings.grid = !settings.grid;
    gridBtn.setAttribute('aria-checked', String(settings.grid));
    saveSettings();
    render();
  });

  if (!SPEED_LIMITS[settings.activity]) settings.activity = 'walk';
  segmented($('segActivity'), [['walk', 'Walking · 9 km/h'], ['run', 'Walk + run · 16 km/h']], settings.activity, (v) => {
    settings.activity = v;
    saveSettings();
  });

  segmented($('segAccuracy'), [25, 40, 75, 150].map((m) => [m, `${m} m`]), Number(settings.accuracy), (v) => {
    settings.accuracy = v;
    saveSettings();
    updateCard();
  });

  // Backup
  async function exportBackup() {
    saveNow();
    const data = { app: 'scoop', version: 1, exported: new Date().toISOString(), baseRes: BASE_RES, ...snapshot() };
    const name = `scoop-backup-${new Date().toISOString().slice(0, 10)}.json`;
    if (isNative) {
      // The Android WebView can't download files, so hand it to the share sheet
      // (save to Drive, Files, email, …).
      try {
        const { uri } = await Filesystem.writeFile({
          path: name, data: JSON.stringify(data), directory: 'CACHE', encoding: 'utf8',
        });
        await Share.share({ title: 'Scoop backup', files: [uri] });
      } catch (err) {
        if (!/cancel/i.test(err.message || '')) toast('Could not export: ' + err.message, 4000);
      }
      return;
    }
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Backup saved to Downloads');
  }
  $('btnExport').addEventListener('click', exportBackup);

  $('btnImport').addEventListener('click', () => $('fileJson').click());
  $('fileJson').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data || typeof data.cells !== 'object') throw new Error('not a Scoop backup');
      let added = 0;
      for (const [c, ts] of Object.entries(data.cells)) {
        if (!h3.isValidCell(c) || h3.getResolution(c) !== BASE_RES) continue;
        const prev = visited.get(c);
        if (prev === undefined) added++;
        visited.set(c, prev === undefined ? ts : Math.min(prev, ts));
      }
      for (const [c, n] of Object.entries(data.visits || {})) {
        if (visited.has(c) && Number.isInteger(n) && n > visitCount(c)) visits.set(c, n);
      }
      for (const c of visited.keys()) {
        const t = Number((data.last || {})[c]) || data.cells[c];
        if (Number.isFinite(t) && t > (lastSeen.get(c) || 0)) lastSeen.set(c, t);
      }
      const knownStarts = new Set(walks.map((w) => w.start));
      for (const w of data.walks || []) if (!knownStarts.has(w.start)) walks.push(w);
      walks.sort((a, b) => a.start - b.start);
      saveNow();
      render();
      emit('changed', {});
      closeSheet();
      toast(`Restored · ${added.toLocaleString()} new hexes merged, nothing deleted`);
    } catch (err) {
      toast('Could not read that file: ' + err.message, 4000);
    }
  });

  /** Replay a recorded track through the same walking-only filter as a live walk. */
  function replayTrack(points) {
    walk = newWalk(points[0].time, true);
    for (const p of points) recordFix(L.latLng(p.lat, p.lng), 0, p.time, null);
    if (!walk.moving) commitPending();
    const result = { start: walk.start, end: points[points.length - 1].time, km: walk.km, newCells: walk.newCells.size };
    // Tracks already imported never get here (core.gpxImportProblem).
    result.points = countVisits();
    walk = null;
    return result;
  }

  // GPX import (tracks from Strava, Komoot, Garmin, etc.). Points need
  // timestamps so the walking-speed check can tell walks from drives. Only
  // walks from the last 7 days, and each only once: a track whose start is
  // already one of your walks (here or restored from your account) is
  // skipped, and so is a file imported before.
  const GPX_SEEN_KEY = 'scoop.gpxImported.v1';
  async function fileHash(text) {
    try {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch (e) {
      return null; // no WebCrypto (plain http): the per-track check still holds
    }
  }
  $('btnImportGpx').addEventListener('click', () => {
    if (walk) toast('Stop your walk before importing');
    else $('fileGpx').click();
  });
  $('fileGpx').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    let added = 0;
    let km = 0;
    let count = 0;
    const bounds = L.latLngBounds([]);
    const seen = loadJSON(GPX_SEEN_KEY, []);
    const seenFiles = new Set(Array.isArray(seen) ? seen : []);
    const now = Date.now();
    for (const file of files) {
      try {
        const text = await file.text();
        const hash = await fileHash(text);
        if (hash && seenFiles.has(hash)) throw new Error('already imported');
        const doc = new DOMParser().parseFromString(text, 'application/xml');
        if (doc.querySelector('parsererror')) throw new Error('invalid XML');
        const segments = [...doc.querySelectorAll('trkseg')];
        if (!segments.length) throw new Error('no recorded track in this file');
        let problem = null;
        let took = 0;
        for (const seg of segments) {
          const points = [];
          for (const pt of seg.querySelectorAll('trkpt')) {
            const lat = parseFloat(pt.getAttribute('lat'));
            const lng = parseFloat(pt.getAttribute('lon'));
            const time = Date.parse(pt.querySelector('time')?.textContent || '');
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
            if (!Number.isFinite(time)) throw new Error("no timestamps, so walking can't be verified");
            points.push({ lat, lng, time });
          }
          if (!points.length) continue;
          problem = core.gpxImportProblem(points, walks, now);
          if (problem) continue;
          for (const p of points) bounds.extend([p.lat, p.lng]);
          const result = replayTrack(points);
          took++;
          added += result.newCells;
          km += result.km;
          if (result.km > 0) {
            walks.push(result);
            count++;
          }
        }
        if (!took && problem) throw new Error(problem);
        if (took && hash) seenFiles.add(hash);
      } catch (err) {
        toast(`Skipped ${file.name}: ${err.message}`, 4000);
      }
    }
    if (seenFiles.size) saveJSON(GPX_SEEN_KEY, [...seenFiles].slice(-500));
    if (bounds.isValid()) {
      walks.sort((a, b) => a.start - b.start);
      saveNow();
      render();
      closeSheet();
      map.fitBounds(bounds, { padding: [40, 40] });
      emit('changed', {});
      toast(`Imported ${count} walk${count === 1 ? '' : 's'} · ${km.toFixed(1)} km · ${added.toLocaleString()} new hexes`, 4000);
      if (count) emit('tried', { what: 'import' });
    }
  });

  $('btnClear').addEventListener('click', async () => {
    const n = visited.size;
    const choice = await confirmDialog({
      title: 'Clear everything?',
      body: `This deletes your ${n.toLocaleString()} hex${n === 1 ? '' : 'es'}, walks, trends and privacy zones from this phone. It can't be undone.`,
      extra: 'Export a backup first',
      confirm: 'Clear everything',
    });
    if (choice === 'extra') return exportBackup();
    if (choice !== 'confirm') return;
    visited.clear();
    visits.clear();
    lastSeen.clear();
    walks.length = 0;
    if (walk) { walk.newCells.clear(); walk.cells.clear(); walk.pending = []; }
    saveNow();
    emit('cleared', {});
    render();
    closeSheet();
    toast('All cleared');
  });

  // ---------- location permission ----------

  // Ask for location (again): the first open's tour (onboard.js) and "Try again"
  // when it's off. Denied, 'scoop:location-denied' fires and onboard.js says how to turn it on.
  function requestLocation() {
    pendingCenter = true;
    stopWebWatch();
    ensureWatching();
  }

  // ---------- boot ----------

  render();

  // If permission was already granted, show where you are right away.
  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({ name: 'geolocation' }).then((p) => {
      if (p.state === 'granted') {
        pendingCenter = !settings.view;
        ensureWatching();
      }
    }).catch(() => {});
  }

  if (isNative) {
    $('walkTip').textContent = 'Walks keep recording with the screen off — look for the notification.';
  }

  if (WalkReminder) {
    $('btnReminder').hidden = false;
    $('reminderTip').hidden = false;
    $('btnReminder').addEventListener('click', () => setReminder(!reminderOn));
    refreshReminder();
    // Clear any walking flag left behind; a resumed walk sets it again.
    tellReminder(false);
    // Opened (or brought back) from the reminder's "Start walk".
    WalkReminder.addListener('startWalk', startWalkFromReminder);
    WalkReminder.takeStartRequest().then((r) => { if (r && r.start) startWalkFromReminder(); }).catch(() => {});
  }

  // A mode on the map (picking a circle's meeting point) can take back/Escape
  // for itself, to leave the mode.
  let backOverride = null;

  // Android back button: close whatever is open, otherwise send the app to the
  // background (instead of quitting) so a walk in progress keeps recording.
  if (App) {
    App.addListener('backButton', () => {
      if (window.scoopCelebrate && window.scoopCelebrate.closeMoment()) return;
      if (backOverride) backOverride();
      else if (dialogDone) dialogDone(null);
      else if (anySheetOpen()) closeSheet();
      else if (window.scoopOnboard && window.scoopOnboard.back()) { /* the tour went back a step */ }
      else App.minimizeApp();
    });
  }

  // Invite links (…/scoop/?invite=CODE, ?circle=CODE) open the Android app
  // when it's installed (App Links: the manifest, plus assetlinks.json at
  // https://adhameltantawy.github.io/.well-known/). social.js and circles.js
  // take the code from the 'scoop:link' event. A link already handled is
  // skipped: Android hands the same launch link back when the app is reopened
  // from recent apps.
  if (App) {
    const LINK_KEY = 'scoop.lastLink.v1';
    const openLink = (url) => {
      if (!url || url === localStorage.getItem(LINK_KEY)) return;
      let params;
      try { params = new URL(url).searchParams; } catch (e) { return; }
      try { localStorage.setItem(LINK_KEY, url); } catch (e) { /* handled again next time, harmlessly */ }
      document.dispatchEvent(new CustomEvent('scoop:link', { detail: { params } }));
    };
    App.addListener('appUrlOpen', (e) => openLink(e && e.url));
    // The link that started the app, once every script is listening.
    const launch = () => App.getLaunchUrl().then((r) => openLink(r && r.url)).catch(() => {});
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', launch);
    else setTimeout(launch, 0);
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (backOverride) backOverride();
    else if (dialogDone) dialogDone(null);
    else closeSheet();
  });

  if (!isNative && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // Used by social.js (community features) and handy for debugging from the console.
  window.scoop = {
    BASE_RES, COLORS, HEAT_BANDS, COMMUNITY_BANDS, map, visited, visits, visitCount, lastSeen, walks, settings, isNative, Filesystem, Share, App, WalkReminder,
    LocalNotifications,
    render, scheduleRender, toast, formatNum, cellAreaCached, haversine, openSheet, closeSheet, saveNow, emit,
    hexScoreTotal, hexLayer, confirmDialog, segmented, el, fill: fillEl, setIdentity, openMe, openSettings,
    startWalk, locate, earnedBadges, renderBadges, requestLocation, exportBackup,
    setServerBadges: (m) => { serverBadges = m; },
    position: () => lastPos,
    // Stop a walk from re-centring the map on you (until you tap locate).
    stopFollowing: () => { follow = false; },
    // fn handles back/Escape instead of the usual; null hands them back.
    onBack: (fn) => { backOverride = fn || null; },
    walking: () => !!walk,
    // The walk in progress: when it started, how far, and the hexes it has counted so far.
    walkStats: () => (walk ? { start: walk.start, km: walk.km, cells: [...walk.cells.keys()] } : null),
    updateCard: () => updateCard(),
    currentSheet: () => currentSheet,
  };
  emit('ready', window.scoop);

  // After 'ready', so the community features hear about a resumed walk.
  restoreWalk();
})();
