// Offline support: the app shell is cached; map tiles come from the network
// (the browser's normal HTTP cache keeps recently viewed tiles).
const CACHE = 'scoop-shell-v23';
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
  'home.js',
  'update.js',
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
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first for our own files so updates show up, falling back to cache offline.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(event.request, copy));
        return res;
      })
      .catch(() => caches.match(event.request).then((r) => r || caches.match('index.html')))
  );
});
