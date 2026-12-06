/*
 * App events (supabase/migrations/20261206000000_app_events.sql): what people
 * do in the app, so we can tell whether the home cards lead to walks, how many
 * installs get to a second walk, and whether tips and Explore help.
 *
 *   scoopLog('walk_start', { from: 'card', card: 'loop' })   // any time
 *   scoopLog.once('location', { granted: true })              // once per install
 *
 * Events wait on the phone (walks are often offline) and go up in batches:
 * every 30 s, when 20 are waiting, and when the app goes to the background.
 * Each has a name, the time, this session, and a few short props; the batch
 * adds the install id, app version, platform and your account when signed in.
 * Never places: props are cleaned by ScoopCore.cleanEventProps (and again on
 * the server), and callers only pass counts, choices and durations.
 *
 * A session starts when the app opens, and again when it comes back after 30
 * minutes or more in the background ('scoop:session').
 *
 * Loaded after social-core.js, before app.js, so it hears everything after it.
 */
(function () {
  'use strict';
  const C = window.scoopClient;
  const core = window.ScoopCore;
  const noop = () => {};
  noop.once = noop;
  noop.session = () => null;
  window.scoopLog = noop;
  if (!C || !core) return;

  const QUEUE_KEY = 'scoop.events.v1';
  const ONCE_KEY = 'scoop.eventsOnce.v1';
  const SESSION_GAP_MS = 30 * 60000;
  const FLUSH_MS = 30000;
  const FLUSH_AT = 20;
  const BATCH = 50; // what log_events() takes in one call

  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* full or blocked */ } };

  const newId = () => {
    const b = new Uint8Array(8);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  };
  let session = newId();
  let seq = Date.now(); // tells queued events apart, to drop exactly the ones sent

  function log(name, props) {
    try {
      const before = load(QUEUE_KEY, []);
      const q = core.queueEvent(before, name, props, Date.now(), session);
      if (q === before) return;
      q[q.length - 1].k = ++seq;
      save(QUEUE_KEY, q);
      if (q.length >= FLUSH_AT) flush();
    } catch (e) {
      // Logging must never cause trouble of its own.
    }
  }

  /** Once per install, ever: firsts such as location turned on. */
  const onceDone = load(ONCE_KEY, {}); // read once: 'scoop:fix' asks every second while walking
  function once(name, props) {
    if (onceDone[name]) return;
    onceDone[name] = Date.now();
    save(ONCE_KEY, onceDone);
    log(name, props);
  }

  let sending = false;
  async function flush() {
    if (sending || !navigator.onLine) return;
    const batch = load(QUEUE_KEY, []).slice(0, BATCH);
    const device = C.device();
    if (!batch.length || !device) return;
    sending = true;
    let more = false;
    try {
      const res = await C.rpc('log_events', {
        events: batch.map(({ name, at, session: s, props }) => ({ name, at, session: s, props })),
        device, app_version: await C.version(), platform: C.platform,
      });
      // Stored, or refused as malformed (sending it again won't help). Anything else waits for next time.
      if (res.ok || res.status === 400) {
        const sent = new Set(batch.map((e) => e.k));
        const rest = load(QUEUE_KEY, []).filter((e) => !sent.has(e.k));
        save(QUEUE_KEY, rest);
        more = res.ok && rest.length > 0;
      }
    } catch (e) {
      // Offline or blocked: the queue keeps them (up to ScoopCore.EVENT_QUEUE_MAX).
    } finally {
      sending = false;
    }
    if (more) flush();
  }

  log.once = once;
  log.session = () => session;
  log.flush = flush;
  window.scoopLog = log;

  // ---------- sessions ----------

  const walking = () => !!(window.scoop && window.scoop.walking && window.scoop.walking());

  if (C.fresh) log('install', C.upgrade ? { upgrade: true } : {});
  log('app_open', { cold: true });

  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      flush();
      return;
    }
    if (hiddenAt && Date.now() - hiddenAt >= SESSION_GAP_MS) {
      session = newId();
      log('app_open', { cold: false, walking: walking() });
      document.dispatchEvent(new CustomEvent('scoop:session', { detail: { session } }));
    }
    hiddenAt = 0;
  });
  addEventListener('pagehide', () => flush());
  addEventListener('online', () => flush());
  setInterval(() => { if (load(QUEUE_KEY, []).length) flush(); }, FLUSH_MS);
  setTimeout(flush, 5000);

  // ---------- location ----------

  let deniedThisSession = null;
  document.addEventListener('scoop:fix', () => once('location', { granted: true }));
  document.addEventListener('scoop:location-denied', () => {
    if (deniedThisSession === session) return;
    deniedThisSession = session;
    log('location', { granted: false });
  });
})();
