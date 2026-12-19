/* Офлайн-режим: спершу мережа, якщо її немає — збережена копія.
   Модулі з jsDelivr мають закріплені версії, тому для них — спершу кеш.
   Запити до Supabase (API, Auth) ніколи не кешуються. */
const CACHE = 'wortschatz-v25';
// Admin pages and the leaderboard need the network anyway: they are not pre-cached (most
// visitors never open them); the fetch handler below caches them on first use.
const SHELL = [
  './', 'index.html', 'css/style.css?v=14', 'js/config.js?v=19', 'js/core/auth.js?v=19', 'js/core/db.js?v=19',
  'js/core/dom.js?v=19', 'js/core/errors.js?v=19', 'js/core/i18n.js?v=19', 'js/core/router.js?v=19',
  'js/core/settings.js?v=19', 'js/core/speech.js?v=19', 'js/core/supabase.js?v=19', 'js/data/lists.js?v=19',
  'js/data/migrate.js?v=19', 'js/data/progress.js?v=19', 'js/data/tags.js?v=19', 'js/data/vocab.js?v=19',
  'js/data/words.js?v=19', 'js/learn/fsrs.js?v=19', 'js/learn/normalize.js?v=19', 'js/learn/queue.js?v=19',
  'js/learn/recall.js?v=19', 'js/learn/voice.js?v=19', 'js/main.js?v=19', 'js/views/account.js?v=19',
  'js/views/add.js?v=19', 'js/views/auth/confirm.js?v=19', 'js/views/auth/forgot.js?v=19',
  'js/views/auth/login.js?v=19', 'js/views/auth/register.js?v=19', 'js/views/auth/reset.js?v=19',
  'js/views/charts.js?v=19', 'js/views/help.js?v=19', 'js/views/home.js?v=19', 'js/views/lists.js?v=19',
  'js/views/migrate-dialog.js?v=19', 'js/views/practice/cards.js?v=19', 'js/views/practice/common.js?v=19',
  'js/views/practice/quiz.js?v=19', 'js/views/practice/test.js?v=19', 'js/views/progress.js?v=19',
  'js/views/settings.js?v=19', 'js/views/stats.js?v=19', 'js/views/ui.js?v=19', 'js/views/vocab.js?v=19',
  'js/views/word-detail.js?v=19', 'supabase/functions/_shared/cards.js?v=19',
  'supabase/functions/_shared/fsrs-params.js?v=19', 'js/forms.js?v=5', 'i18n/uk.json?v=11',
  'i18n/en.json?v=11', 'data/vocab-snapshot.json?v=3', 'icons/icon.svg', 'manifest.webmanifest',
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
