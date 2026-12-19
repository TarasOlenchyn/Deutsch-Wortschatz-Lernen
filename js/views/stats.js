// «Я → Прогрес» (#stats anonymous, #progress signed in). Session 11b simplification
// (Taras: «платформу має розуміти навіть дитина»): three numbers — learned, learning,
// not started yet — one bar, the same split per level, and activity of the last 14 days.
// Statuses are the ones of «Слова» (progress.status: learned = review with stability ≥ 21 days).
import * as vocab from '../data/vocab.js';
import * as progress from '../data/progress.js';
import { supabase } from '../core/supabase.js';
import { getState } from '../core/auth.js';
import { t } from '../core/i18n.js';
import { localDate, addDaysStr } from '../../supabase/functions/_shared/cards.js';
import { esc, fmtDate, LEVELS, locale, meTabs } from './ui.js';

const COLORS = { learned: 'var(--st-kann)', learning: 'var(--st-lerne)', left: 'var(--st-neu)' };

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

function split(words) {
  const c = { learned: 0, learning: 0, left: 0, total: words.length };
  for (const w of words) {
    const s = progress.status(w.id);
    if (s === 'learned') c.learned++;
    else if (s === 'new') c.left++;
    else c.learning++;
  }
  return c;
}

function bar(c, h = 14) {
  const n = c.total || 1;
  return `<div class="stack" style="height:${h}px">${['learned', 'learning', 'left'].map(k =>
    `<i style="width:${(100 * c[k]) / n}%;background:${COLORS[k]}" title="${esc(t('me.' + k))}: ${c[k]}"></i>`).join('')}</div>`;
}

export async function render({ root }) {
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  await Promise.all([vocab.load(), progress.ensure()]);
  const days = await activity(14);
  const all = vocab.list();
  const num = n => Number(n || 0).toLocaleString(locale());
  const c = split(all);
  const maxD = Math.max(1, ...days.map(d => d[1]));
  const wd = d => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short' });
  const levels = LEVELS.map(l => ({ l, c: split(all.filter(w => w.level === l)) })).filter(x => x.c.total);
  const tile = (k, href) => `<a class="tile me-tile" href="${href}"><b>${num(c[k])}</b><span><i class="dot" style="background:${COLORS[k]}"></i> ${esc(t('me.' + k))}</span></a>`;
  root.innerHTML = `
  ${meTabs('progress')}
  <div class="page-head"><div><h1>${esc(t('stats.title'))}</h1>
    <div class="muted">${esc(t('me.ofAll', { n: num(c.learned), total: num(c.total) }))}</div></div>
    <a class="btn primary" href="#learn">▶ ${esc(t('nav.learn'))}</a></div>
  ${getState().session ? '' : `<div class="msg msg-info" role="status">${esc(t('stats.note'))}</div>`}
  <div class="stat-tiles me-tiles">${tile('learned', '#vocab/learned')}${tile('learning', '#vocab/learning')}${tile('left', '#vocab')}</div>
  <div class="card">${bar(c, 18)}</div>
  <div class="grid grid-2">
    <div class="card"><h3>${esc(t('me.byLevel'))}</h3>
      ${levels.map(x => `<div class="me-level"><div class="row"><b>${esc(x.l)}</b><span class="spacer"></span>
        <span class="muted small">${esc(t('me.ofAll', { n: num(x.c.learned), total: num(x.c.total) }))}</span></div>${bar(x.c, 10)}</div>`).join('')}</div>
    <div class="card"><h3>${esc(t('stats.activity'))}</h3><div class="bars">${days.map(([d, n]) =>
      `<div class="b" title="${esc(fmtDate(d))}: ${n}"><em>${n || ''}</em><i style="height:${(100 * n) / maxD}%"></i><span>${esc(wd(d))} ${d.slice(8)}</span></div>`).join('')}</div></div>
  </div>`;
}
