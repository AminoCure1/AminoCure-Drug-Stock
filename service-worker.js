'use strict';
const CACHE = 'amino-drug-stock-v10';
const FILES = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './views.js',
  './database.js',
  './inventory.js',
  './reports.js',
  './guide.js',
  './sync.js',
  './staff.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './ameen.png',
  'barcode.js',
  'html5-qrcode.min.js',
  'mobile.css',
  'mobile.js'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const same = url.origin === self.location.origin;
  const lib = url.hostname === 'www.gstatic.com' && url.pathname.indexOf('/firebasejs/') === 0;
  // لا نتدخل في طلبات Firebase / Firestore / Auth، ونخزّن مكتباتها فقط
  if (!same && !lib) return;

  e.respondWith(
    caches.match(e.request).then(function (hit) {
      if (hit) return hit;
      return fetch(e.request).then(function (res) {
        const ok = res && (res.status === 200 || res.type === 'opaque') && (res.type === 'basic' || lib);
        if (ok) {
          const copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
        }
        return res;
      }).catch(function () {
        if (e.request.mode === 'navigate') return caches.match('./index.html');
      });
    })
  );
});
