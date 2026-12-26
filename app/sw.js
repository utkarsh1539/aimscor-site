// The web app's service worker: hands out the pictures the app saved (web/shims/files.ts) and lets the app open without internet.
const FILES = 'aimscor-files', APP = 'aimscor-app';
const base = new URL(self.registration.scope).pathname;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(base)) return;
  const path = url.pathname.slice(base.length);
  if (path.startsWith('files/')) {
    e.respondWith(caches.open(FILES).then((c) => c.match(url.href)).then((r) => r || new Response('', { status: 404 })));
  } else if (e.request.mode === 'navigate') {
    // The newest version when online; the last one seen when not. Sign-in answers in the address are never kept.
    e.respondWith(fetch(e.request).then((r) => {
      if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(APP).then((c) => c.put(base, copy))); }
      return r;
    }, () => caches.open(APP).then((c) => c.match(base)).then((r) => r || Response.error())));
  } else if (path.startsWith('_expo/') || path.startsWith('assets/')) {
    // These names change with their content, so a kept one is never out of date.
    // shortcut: files of older versions are never cleared, clear them when the app updates more than about monthly.
    e.respondWith(caches.open(APP).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok) e.waitUntil(c.put(e.request, r.clone())); return r; })));
  }
});
