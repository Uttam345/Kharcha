/* Kharcha service worker: cache the app shell so it opens offline. Version is the content hash from build.mjs. */
const V = 'kharcha-881f41aa19';
const SHELL = [
 "./",
 "index.html",
 "manifest.webmanifest",
 "icon-192.png",
 "icon-512.png",
 "icon-maskable-512.png",
 "apple-touch-icon.png",
 "fonts/inter-latin-400-normal.woff2",
 "fonts/inter-latin-500-normal.woff2",
 "fonts/inter-latin-600-normal.woff2",
 "fonts/inter-latin-ext-400-normal.woff2",
 "fonts/inter-latin-ext-500-normal.woff2",
 "fonts/inter-latin-ext-600-normal.woff2",
 "fonts/plus-jakarta-sans-latin-600-normal.woff2",
 "fonts/plus-jakarta-sans-latin-700-normal.woff2",
 "fonts/plus-jakarta-sans-latin-800-normal.woff2",
 "fonts/plus-jakarta-sans-latin-ext-600-normal.woff2",
 "fonts/plus-jakarta-sans-latin-ext-700-normal.woff2",
 "fonts/plus-jakarta-sans-latin-ext-800-normal.woff2"
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('kharcha-') && k !== V).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith(caches.match(r, {ignoreSearch: true}).then(hit => hit || fetch(r).catch(() => r.mode === 'navigate' ? caches.match('index.html') : Response.error())));
});
