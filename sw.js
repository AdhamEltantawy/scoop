// Offline support: the app shell is cached; map tiles come from the network
// (the browser's normal HTTP cache keeps recently viewed tiles).
const CACHE = 'scoop-shell-v37';
const SHELL = [
  './',
  'index.html',
  'tokens.css',
  'style.css',
  'app.js',
  'celebrate.js',
  'cards.js',
  'config.js',
  'social-core.js',
  'areas.js',
  'districts.geojson',
  'social.js',
  'moderation.js',
  'places.js',
  'profile.js',
  'circles.js',
  'routes-core.js',
  'streets.js',
  'loop-worker.js',
  'home.js',
  'onboard.js',
  'explore.js',
  'update.js',
  'errors.js',
  'events.js',
  'gate.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'vendor/leaflet.js',
  'vendor/leaflet.css',
  'vendor/h3-js.umd.js',
  'vendor/capacitor.js',
  'vendor/supabase.js',
];

self.addEventListener('install', (event) => {
  // 'reload': straight from the server, never the browser's HTTP cache, so a
  // new version is never cached with a stale file from the last one.
  event.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first for our own files so updates show up, falling back to cache offline.
// 'no-cache' asks the server whether the file changed (cheap when it hasn't),
// instead of trusting the HTTP cache for 10 minutes: right after a deploy that
// could mix an old home.js with a new social.js. Page loads can't take options.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const fresh = event.request.mode === 'navigate' ? fetch(event.request) : fetch(event.request, { cache: 'no-cache' });
  event.respondWith(
    fresh
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(event.request, copy));
        return res;
      })
      .catch(() => caches.match(event.request).then((r) => r || caches.match('index.html')))
  );
});
