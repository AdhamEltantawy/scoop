/*
 * Error reports (supabase/migrations/20261204000000_client_errors.sql).
 * Script errors and unhandled promise rejections anywhere in the app, and
 * failed syncs (social.js calls window.scoopReportError), go to the server so
 * problems on testers' phones get noticed. Each report has the message, the
 * stack, the app version and platform, a random id for this install, and your
 * account when signed in. Never coordinates: numbers that look like one are
 * stripped here and again on the server.
 *
 * Loaded right after config.js, so it hears about errors in every later script.
 */
(function () {
  'use strict';
  const cfg = window.SCOOP_CONFIG || {};
  window.scoopReportError = () => {};
  window.scoopClient = null;
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey || !window.fetch) return;

  const DEVICE_KEY = 'scoop.device.v1';
  const MAX_PER_SESSION = 10; // the server also allows 20 a day per device or account
  const base = cfg.supabaseUrl.replace(/\/+$/, '');
  const cap = window.Capacitor;
  const isNative = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
  const platform = !isNative ? 'web' : (cap.getPlatform && cap.getPlatform() === 'ios' ? 'ios' : 'android');

  // No id yet: a new install, or an update from before ids (other Scoop data
  // already here). events.js logs it as 'install'.
  let fresh = false;
  let upgrade = false;
  /** A random id for this install, so reports from one phone can be told apart. */
  function device() {
    try {
      let id = localStorage.getItem(DEVICE_KEY);
      if (!id) {
        const bytes = new Uint8Array(12);
        crypto.getRandomValues(bytes);
        id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        upgrade = Object.keys(localStorage).some((k) => k.startsWith('scoop.'));
        localStorage.setItem(DEVICE_KEY, id);
        fresh = true;
      }
      return id;
    } catch (e) {
      return null;
    }
  }
  device();

  // "1.0.131" in the Android or iPhone app; the web app is always the latest.
  let versionP = null;
  function version() {
    if (!isNative) return Promise.resolve('web');
    versionP = versionP || cap.nativePromise('App', 'getInfo', {})
      .then((info) => (info && info.version) || null)
      .catch(() => null);
    return versionP;
  }

  // Signed in: your token, so the report says whose it is (as gate.js does).
  function token() {
    try {
      const ref = new URL(base).hostname.split('.')[0];
      const s = JSON.parse(localStorage.getItem(`sb-${ref}-auth-token`));
      return s && s.access_token && s.expires_at * 1000 > Date.now() ? s.access_token : null;
    } catch (e) {
      return null;
    }
  }

  /** POST to one of Scoop's database functions, as you when signed in (and as nobody if that token's refused). */
  async function rpc(name, payload) {
    const body = JSON.stringify(payload);
    const call = (bearer) => fetch(`${base}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: cfg.supabaseAnonKey, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    });
    const t = token();
    const res = await call(t || cfg.supabaseAnonKey);
    return res.status === 401 && t ? call(cfg.supabaseAnonKey) : res;
  }

  // Shared with events.js.
  window.scoopClient = { platform, isNative, device, version, rpc, get fresh() { return fresh; }, get upgrade() { return upgrade; } };

  const stripCoords = (t) => String(t || '').replace(/-?\d{1,3}\.\d{4,}/g, '…');

  const seen = new Set();
  let sent = 0;

  async function report(kind, message, stack) {
    try {
      message = stripCoords(message).trim().slice(0, 500);
      if (!message || sent >= MAX_PER_SESSION || !navigator.onLine) return;
      const key = `${kind}|${message}`;
      if (seen.has(key)) return; // once per session is enough
      seen.add(key);
      sent++;
      const id = device();
      if (!id) return;
      await rpc('report_error', {
        kind, message, device: id,
        stack: stack ? stripCoords(stack).slice(0, 4000) : null,
        app_version: await version(),
        platform,
      });
    } catch (e) {
      // Reporting must never cause trouble of its own.
    }
  }

  const describe = (err) => {
    if (err instanceof Error) return { message: `${err.name}: ${err.message}`, stack: err.stack };
    // Supabase's errors are plain objects: keep their code (a Postgres or HTTP one).
    if (err && typeof err === 'object' && err.message) {
      return { message: (err.code ? `${err.code}: ` : '') + String(err.message), stack: null };
    }
    return { message: String(err), stack: null };
  };

  window.addEventListener('error', (e) => {
    // A failed image or script load fires here too, on the element: not a script error.
    if (e.target && e.target !== window) return;
    // Cross-origin scripts report only "Script error." with nothing to go on.
    if (!e.error && /^script error\.?$/i.test(e.message || '')) return;
    const d = e.error ? describe(e.error) : { message: e.message, stack: null };
    report('error', d.message, d.stack || (e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : null));
  });

  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    // A request given up on (timeouts, leaving a screen) isn't a fault.
    if (r && r.name === 'AbortError') return;
    const d = describe(r);
    report('rejection', d.message, d.stack);
  });

  /** For problems the app catches itself, such as a failed sync. */
  window.scoopReportError = (kind, err) => {
    const d = describe(err);
    report(kind, d.message, d.stack);
  };
})();
