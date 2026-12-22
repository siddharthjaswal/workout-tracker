/* Offline shell. Each release is one complete, versioned set of files: bump CACHE on every deploy.
   Files are never refreshed one by one, so a page can't end up with new HTML and old scripts. */
const CACHE = 'wt-v22';
const CORE = ['./', './index.html', './app.css', './program.js', './bodymap.js', './app.js', './icons.svg', './fonts/archivo.woff2', './manifest.webmanifest', './icon.svg', './app-icon-192.png', './app-icon-512.png', './app-icon-maskable-512.png'];

self.addEventListener('install', e => {
  // cache:'reload' skips the HTTP cache, so a release never picks up a file from the previous one
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE.map(u => new Request(u, { cache:'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // YouTube and GitHub go straight to the network
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch:true })).then(hit => hit || fetch(e.request)));
});
