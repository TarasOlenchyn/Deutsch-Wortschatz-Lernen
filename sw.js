/* Офлайн-режим: спершу мережа, якщо її немає — збережена копія.
   Модулі з jsDelivr мають закріплені версії, тому для них — спершу кеш.
   Запити до Supabase (API, Auth) ніколи не кешуються. */
const CACHE = 'wortschatz-v28';
// Admin pages and the leaderboard need the network anyway: they are not pre-cached (most
// visitors never open them); the fetch handler below caches them on first use.
const SHELL = [
  './', 'index.html', 'css/style.css?v=15', 'js/config.js?v=22', 'js/core/auth.js?v=22', 'js/core/db.js?v=22',
  'js/core/dom.js?v=22', 'js/core/errors.js?v=22', 'js/core/i18n.js?v=22', 'js/core/router.js?v=22',
  'js/core/settings.js?v=22', 'js/core/speech.js?v=22', 'js/core/supabase.js?v=22', 'js/data/lists.js?v=22',
  'js/data/migrate.js?v=22', 'js/data/progress.js?v=22', 'js/data/tags.js?v=22', 'js/data/vocab.js?v=22',
  'js/data/words.js?v=22', 'js/learn/fsrs.js?v=22', 'js/learn/normalize.js?v=22', 'js/learn/queue.js?v=22',
  'js/learn/recall.js?v=22', 'js/learn/voice.js?v=22', 'js/main.js?v=22', 'js/views/account.js?v=22',
  'js/views/add.js?v=22', 'js/views/auth/confirm.js?v=22', 'js/views/auth/forgot.js?v=22',
  'js/views/auth/login.js?v=22', 'js/views/auth/register.js?v=22', 'js/views/auth/reset.js?v=22',
  'js/views/charts.js?v=22', 'js/views/help.js?v=22', 'js/views/home.js?v=22', 'js/views/lists.js?v=22',
  'js/views/migrate-dialog.js?v=22', 'js/views/settings.js?v=22', 'js/views/stats.js?v=22',
  'js/views/ui.js?v=22', 'js/views/vocab.js?v=22', 'js/views/word-detail.js?v=22',
  'supabase/functions/_shared/cards.js?v=22', 'supabase/functions/_shared/fsrs-params.js?v=22',
  'js/forms.js?v=5', 'i18n/uk.json?v=13', 'i18n/en.json?v=13', 'data/vocab-snapshot.json?v=4',
  'icons/icon.svg', 'manifest.webmanifest',
];
const CDN = 'https://cdn.jsdelivr.net';
// Pinned CDN modules for offline learning; best effort (install must not fail on them).
const CDN_PRECACHE = [
  CDN + '/npm/ts-fsrs@5.4.2/+esm',
  CDN + '/npm/@supabase/supabase-js@2.120.1/+esm',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(SHELL).then(() => Promise.all(CDN_PRECACHE.map(u => c.add(u).catch(() => {})))))
    .then(() => self.skipWaiting()));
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
  // Revalidate with the server (ETag → 304 is cheap): index.html (with the import map that
  // versions every module, tools/version_assets.py) must never come from a stale cache.
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
