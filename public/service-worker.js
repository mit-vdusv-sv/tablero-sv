// Service worker: (1) caché mínima del "cascarón" para abrir offline, (2) notificaciones push. Nunca cachea datos del API.
const VERSION = 'v22-stable-mobile-dock';
const SHELL = ['./', './index.html', './config.js', './assets/styles.css', './assets/liquid.css', './js/app.js', './js/logic.js', './js/api.js', './js/importaciones.js', './manifest.webmanifest', './assets/icon-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open('shell-' + VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== 'shell-' + VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return; // API y push: siempre red
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open('shell-' + VERSION).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { /* carga no JSON */ }
  const title = typeof d.title === 'string' ? d.title : 'Pizarra VDU';
  e.waitUntil(self.registration.showNotification(title, { body: typeof d.body === 'string' ? d.body : 'Tiene avisos nuevos', tag: d.tag || 'pizarra', renotify: false,
    icon: new URL('assets/icon-192.png', self.registration.scope).href, badge: new URL('assets/icon-192.png', self.registration.scope).href, data: { url: typeof d.url === 'string' && d.url.startsWith('#/') ? d.url : '#/avisos' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || '#/avisos', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if (c.url.startsWith(self.registration.scope)) { c.postMessage({ tipo: 'abrir', hash: new URL(target).hash }); return c.focus(); }
    return self.clients.openWindow(target);
  }));
});
