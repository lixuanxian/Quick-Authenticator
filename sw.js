const BUILD_ASSETS = ["assets/_commonjsHelpers-Cpj98o6Y.js","assets/browser-YN6JNyvW.js","assets/index-Bg8Sfapd.js","assets/index-DP69ZRzB.css","assets/index-DrZ88_X-.js","assets/jsQR-BgiwlUYx.js","assets/tauri-backend-DYOuiTAE.js","assets/web-backend-6yA2ZUO_.js"];
const BUILD_ID = 'd03ae4b8b35b51ea';

// Derive base path from the SW's own location.
// e.g. /Quick-Authenticator/sw.js → BASE = /Quick-Authenticator/
//      /sw.js                     → BASE = /
const BASE = new URL('./', self.location).pathname;
const CACHE_PREFIX = `quick-auth-${encodeURIComponent(BASE)}-`;
const CACHE_NAME = CACHE_PREFIX + BUILD_ID;

const PRECACHE_URLS = [
  BASE,
  BASE + 'index.html',
  BASE + 'manifest.json',
  BASE + 'icons/192.png',
  BASE + 'icons/512.png',
  BASE + 'icons/icon.svg',
  BASE + 'fonts/fonts.css',
  BASE + 'fonts/inter-300.ttf',
  BASE + 'fonts/inter-400.ttf',
  BASE + 'fonts/inter-500.ttf',
  BASE + 'fonts/inter-600.ttf',
  BASE + 'fonts/jetbrains-mono-400.ttf',
  BASE + 'fonts/jetbrains-mono-600.ttf',
  BASE + 'fonts/jetbrains-mono-700.ttf',
  ...BUILD_ASSETS.map((asset) => BASE + asset),
];
const STATIC_URLS = new Set(PRECACHE_URLS);

// ── Lifecycle ────────────────────────────────────────────────────────────────

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
  // Do NOT skipWaiting — let the app decide when to activate the new version
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

// App sends 'skipWaiting' when user accepts the update
self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;

  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || !STATIC_URLS.has(url.pathname)) return;
  const asset = url.pathname;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    return await cache.match(asset) || fetch(e.request);
  })());
});

// ── Push Notifications ──────────────────────────────────────────────────────

self.addEventListener('push', (e) => {
  let data = { title: 'Quick Auth', body: 'New authentication request received' };
  if (e.data) {
    try { data = e.data.json(); } catch { data.body = e.data.text(); }
  }

  const options = {
    body: data.body || 'New authentication request received',
    icon: BASE + 'icons/192.png',
    badge: BASE + 'icons/192.png',
    tag: data.tag || 'push-' + Date.now(),
    data: data,
    actions: [
      { action: 'approve', title: 'Approve' },
      { action: 'deny', title: 'Deny' },
    ],
    requireInteraction: true,
  };

  e.waitUntil(self.registration.showNotification(data.title || 'Quick Auth', options));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();

  const action = e.action; // 'approve' | 'deny' | '' (clicked body)
  const data = e.notification.data || {};

  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        client.postMessage({
          type: 'push-action',
          action: action || 'open',
          data: data,
        });
      }
      if (clients.length > 0) {
        return clients[0].focus();
      }
      return self.clients.openWindow(BASE);
    })
  );
});
