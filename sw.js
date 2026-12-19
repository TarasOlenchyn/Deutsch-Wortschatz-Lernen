/* Офлайн-режим: спершу мережа, якщо її немає — збережена копія.
   Модулі з jsDelivr мають закріплені версії, тому для них — спершу кеш.
   Запити до Supabase (API, Auth) ніколи не кешуються. */
const CACHE = 'wortschatz-v16';
const SHELL = [
  './', 'index.html', 'css/style.css?v=9', 'js/forms.js?v=3', 'js/main.js?v=12', 'js/admin/nav.js',
  'js/admin/users.js', 'js/admin/vocab.js', 'js/admin/common.js', 'js/admin/user.js', 'js/admin/audit.js',
  'js/admin/analytics.js', 'js/admin/tags.js', 'js/config.js', 'js/core/auth.js',
  'js/core/db.js', 'js/core/dom.js', 'js/core/errors.js', 'js/core/i18n.js', 'js/core/router.js',
  'js/core/settings.js', 'js/core/speech.js', 'js/core/supabase.js', 'js/data/migrate.js',
  'js/data/progress.js', 'js/data/tags.js', 'js/data/vocab.js', 'js/data/words.js', 'js/learn/fsrs.js', 'js/learn/normalize.js',
  'js/learn/queue.js', 'js/learn/recall.js', 'js/learn/voice.js', 'js/views/account.js', 'js/views/add.js',
  'js/views/auth/confirm.js', 'js/views/auth/forgot.js', 'js/views/auth/login.js',
  'js/views/auth/register.js', 'js/views/auth/reset.js', 'js/views/home.js', 'js/views/leaderboard.js', 'js/views/migrate-dialog.js',
  'js/views/progress.js', 'js/views/charts.js', 'js/views/practice/cards.js', 'js/views/practice/common.js', 'js/views/practice/quiz.js',
  'js/views/practice/test.js', 'js/views/settings.js', 'js/views/stats.js', 'js/views/ui.js',
  'js/views/vocab.js', 'js/views/word-detail.js', 'js/views/words.js', 'supabase/functions/_shared/cards.js',
  'supabase/functions/_shared/fsrs-params.js', 'i18n/uk.json?v=7', 'i18n/en.json?v=7',
  'data/vocab-snapshot.json?v=2', 'data/candidates.json?v=3', 'icons/icon.svg', 'manifest.webmanifest',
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
  // Revalidate with the server (ETag → 304 is cheap): modules are imported without ?v=,
  // so the browser's HTTP cache (10 min on GitHub Pages) could mix old and new files.
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
