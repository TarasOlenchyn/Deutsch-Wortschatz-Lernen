/* Офлайн-режим: спершу мережа, якщо її немає — збережена копія.
   Модулі з jsDelivr мають закріплені версії, тому для них — спершу кеш.
   Запити до Supabase (API, Auth) ніколи не кешуються. */
const CACHE = 'wortschatz-v7';
const SHELL = [
  './', 'index.html', 'css/style.css?v=4', 'js/forms.js?v=3', 'js/app.js?v=4', 'js/main.js?v=5',
  'js/config.js', 'js/core/i18n.js', 'js/core/supabase.js', 'js/core/auth.js', 'js/core/router.js',
  'js/core/dom.js', 'js/core/errors.js', 'js/data/vocab.js',
  'js/views/account.js', 'js/views/vocab.js', 'js/views/auth/login.js', 'js/views/auth/register.js',
  'js/views/auth/confirm.js', 'js/views/auth/forgot.js', 'js/views/auth/reset.js',
  'i18n/uk.json?v=2', 'i18n/en.json?v=2',
  'data/vocab-snapshot.json?v=1', 'data/candidates.json?v=3', 'icons/icon.svg', 'manifest.webmanifest',
];
const CDN = 'https://cdn.jsdelivr.net';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin === CDN && url.pathname.startsWith('/npm/')) {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    })));
    return;
  }
  if (url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
