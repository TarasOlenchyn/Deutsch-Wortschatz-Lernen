// #stats (from js/app.js): local statistics for anonymous learning. Signed-in users are
// redirected to #progress (views/progress.js, server data).
import * as progress from '../data/progress.js';
import { S } from '../data/words.js';
import { supabase } from '../core/supabase.js';
import { t } from '../core/i18n.js';
import { localDate, addDaysStr } from '../../supabase/functions/_shared/cards.js';
import { openWord } from './word-detail.js';
import { testHistoryHtml } from './practice/test.js';
import { esc, fmtDate, miniList, LEVELS, TYPES, statusOf, lapses, locale, posName } from './ui.js';

const BUCKETS = ['new', 'learning', 'review', 'learned'];
const COLORS = ['var(--st-neu)', 'var(--st-lerne)', 'var(--st-festigen)', 'var(--st-kann)'];

async function activity(days) {
  const tz = progress.tz();
  const end = localDate(new Date(), tz);
  const from = addDaysStr(end, -(days - 1));
  const counts = {};
  if (progress.getMode() === 'local') {
    for (const e of await progress.localLog()) if (e.local_date >= from) counts[e.local_date] = (counts[e.local_date] || 0) + 1;
  } else if (navigator.onLine !== false) {
    const { data } = await supabase.from('daily_activity').select('local_date, reviews')
      .eq('user_id', progress.userId()).gte('local_date', from);
    for (const r of data || []) counts[r.local_date] = r.reviews;
    const info = await progress.todayActivity();
    counts[end] = info.reviews;
  }
  const out = [];
  for (let i = days - 1; i >= 0; i--) { const d = addDaysStr(end, -i); out.push([d, counts[d] || 0]); }
  return out;
}

export async function render({ root }) {
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  await Promise.all([import('../data/words.js').then(m => m.ready()), progress.ensure()]);
  const days = await activity(14);
  const idx = st => BUCKETS.indexOf(st);
  const groups = (key, keys) => keys.map(k => {
    const ws = S.words.filter(w => w[key] === k);
    const c = [0, 0, 0, 0];
    ws.forEach(w => { c[idx(statusOf(w.n))]++; });
    return { k, c, total: ws.length };
  }).filter(g => g.total);
  const names = BUCKETS.map(b => t('status.' + b));
  const gTable = (title, gs, label = x => x) => '<div class="card"><h3>' + title + '</h3><table class="stats"><tr><th></th>' + names.map(n => '<th>' + esc(n) + '</th>').join('') +
    '<th>' + esc(t('stats.total')) + '</th><th>' + esc(t('status.learned')) + '</th><th></th></tr>' +
    gs.map(g => '<tr><td>' + esc(label(g.k)) + '</td>' + g.c.map(x => '<td>' + x + '</td>').join('') + '<td>' + g.total + '</td><td>' + (100 * g.c[3] / g.total).toFixed(1) + '%</td><td><div class="stack">' +
      g.c.map((x, i) => '<i style="width:' + (100 * x / g.total) + '%;background:' + COLORS[i] + '"></i>').join('') + '</div></td></tr>').join('') + '</table></div>';
  const tot = [0, 0, 0, 0];
  S.words.forEach(w => { tot[idx(statusOf(w.n))]++; });
  const N = S.words.length || 1;
  const maxD = Math.max(1, ...days.map(d => d[1]));
  const week = days.slice(-7).reduce((s, d) => s + d[1], 0);
  const hard = S.words.filter(w => lapses(w.n) > 0).sort((a, b) => lapses(b.n) - lapses(a.n)).slice(0, 10);
  let lapseTotal = 0;
  for (const c of progress.allCards().values()) lapseTotal += c.lapses || 0;
  const fill = (f, filter) => { const ws = S.words.filter(filter || (() => true)); return [ws.filter(w => w[f]).length, ws.length]; };
  const comp = [
    [t('stats.fill.ipa'), fill('ipa')], [t('stats.fill.examples'), fill('bde')], [t('stats.fill.en'), fill('en')],
    ['Präteritum / Perfekt', fill('prf', w => w.t === 'Verb')], ['Steigerung', fill('stg', w => w.t === 'Adjektiv')], ['Rektion', fill('rek')],
  ];
  const wd = d => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short' });
  const el = document.createElement('div');
  el.innerHTML = '' +
    '<div class="page-head"><div><h1>' + esc(t('stats.title')) + '</h1><div class="muted">' + esc(t('stats.note')) + '</div></div><div class="legend">' +
      names.map((l, i) => '<span><i class="dot" style="background:' + COLORS[i] + '"></i>' + esc(l) + '</span>').join('') + '</div></div>' +
    '<div class="stat-tiles">' +
      '<div class="tile"><b>' + S.words.length + '</b><span>' + esc(t('stats.allWords')) + '</span></div>' +
      '<div class="tile"><b>' + (100 * (N - tot[0]) / N).toFixed(1) + '%</b><span>' + esc(t('stats.started')) + '</span></div>' +
      '<div class="tile"><b>' + (100 * tot[3] / N).toFixed(1) + '%</b><span>' + esc(t('status.learned')) + '</span></div>' +
      '<div class="tile"><b>' + week + '</b><span>' + esc(t('stats.week')) + '</span></div>' +
      '<div class="tile"><b>' + lapseTotal + '</b><span>' + esc(t('stats.lapses')) + '</span></div>' +
    '</div>' +
    '<div class="card" style="margin-bottom:14px"><h3>' + esc(t('stats.overall')) + '</h3><div class="stack" style="height:16px">' +
      tot.map((x, i) => '<i style="width:' + (100 * x / N) + '%;background:' + COLORS[i] + '" title="' + x + '"></i>').join('') + '</div>' +
      '<div class="legend" style="margin-top:8px">' + names.map((l, i) => '<span>' + esc(l) + ': <b>' + tot[i] + '</b></span>').join('') + '</div></div>' +
    '<div class="grid grid-2">' +
      gTable(esc(t('stats.byLevel')), groups('l', LEVELS)) +
      gTable(esc(t('stats.byPos')), groups('t', TYPES), posName) +
      '<div class="card"><h3>' + esc(t('stats.activity')) + '</h3><div class="bars">' + days.map(([d, c]) =>
        '<div class="b" title="' + fmtDate(d) + ': ' + c + '"><em>' + (c || '') + '</em><i style="height:' + (100 * c / maxD) + '%"></i><span>' +
        esc(wd(d)) + ' ' + d.slice(8) + '</span></div>').join('') + '</div></div>' +
      '<div class="card"><h3>' + esc(t('stats.hardest')) + '</h3>' + (hard.length ? miniList(hard, w => '<span class="res-bad">' + lapses(w.n) + '</span>') : '<div class="empty">' + esc(t('stats.noLapses')) + '</div>') + '</div>' +
      '<div class="card"><h3>' + esc(t('stats.completeness')) + '</h3><table class="stats"><tr><th></th><th>' + esc(t('stats.filled')) + '</th><th>' + esc(t('stats.of')) + '</th><th>%</th></tr>' +
        comp.map(([l, [a, b]]) => '<tr><td>' + esc(l) + '</td><td>' + a + '</td><td>' + b + '</td><td>' + (b ? (100 * a / b).toFixed(1) : 0) + '%</td></tr>').join('') + '</table></div>' +
      '<div>' + (testHistoryHtml() || '<div class="card"><h3>' + esc(t('stats.tests')) + '</h3><div class="empty">' + esc(t('stats.noTests')) + ' <a href="#practice/test">' + esc(t('stats.takeTest')) + '</a></div></div>') + '</div>' +
    '</div>';
  el.addEventListener('click', e => {
    const li = e.target.closest('[data-open]');
    if (li && !e.target.closest('[data-speak]')) {
      const box = li.closest('[data-list]');
      openWord(+li.getAttribute('data-open'), box ? box.getAttribute('data-list').split(',').map(Number) : null);
    }
  });
  root.innerHTML = '';
  root.appendChild(el);
}
