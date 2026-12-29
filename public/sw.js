// Realm Wars push notifications only. No fetch handler and no asset caching.
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()); });

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  if (!data || typeof data !== 'object') data = {};
  const title = typeof data.title === 'string' && data.title ? data.title : 'Realm Wars';
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof data.body === 'string' ? data.body : '',
    icon: '/realm-wars/icon-192.png',
    badge: '/realm-wars/icon-192.png',
    tag: typeof data.tag === 'string' ? data.tag : 'realm-wars',
    data: { url: '/realm-wars/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL('/realm-wars/', self.location.origin).href;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const candidates = windows.filter((client) => {
      try {
        const u = new URL(client.url);
        return u.origin === self.location.origin && (u.pathname === '/realm-wars' || u.pathname.startsWith('/realm-wars/'));
      } catch { return false; }
    });
    candidates.sort((a, b) => Number(b.focused) - Number(a.focused));
    for (const client of candidates) {
      try { await client.focus(); return; } catch { /* try another window */ }
    }
    await self.clients.openWindow(target);
  })());
});
