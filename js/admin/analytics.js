// Admin → corpus analytics (#admin/analytics), session 7: accounts, ratings, users and
// average progress per corpus (5k/7k/10k/15k/all), a 30-day series and the words with the
// most "Again" ratings. Everything is computed in admin_corpus_stats() on the server.
import { supabase } from '../core/supabase.js';
import { t } from '../core/i18n.js';
import { esc } from '../core/dom.js';
import { columnChart, bindTips } from '../views/charts.js';
import { adminNav } from './nav.js';
import { num, pctText, dateText, corpusText, tile, errBox } from './common.js';

let S = null;

export async function render({ root }) {
  S = { root };
  root.innerHTML = `${adminNav('analytics')}
  <div class="page-head"><div><h1>${esc(t('au.an.title'))}</h1><div class="muted small">${esc(t('au.an.note'))}</div></div></div>
  <div id="an-body"><div class="loading">${esc(t('common.loading'))}</div></div>`;
  const my = S;
  const { data, error } = await supabase.rpc('admin_corpus_stats');
  if (my !== S || !root.isConnected) return;
  const body = root.querySelector('#an-body');
  if (error) { body.innerHTML = errBox(error); return; }
  const u = data.users, r = data.reviews;
  const items = data.series.map(p => ({
    label: p.date.slice(8, 10) + '.' + p.date.slice(5, 7),
    values: [p.reviews],
    tip: `${dateText(p.date)}: ${t('au.an.tip', { r: num(p.reviews), s: num(p.signups) })}`,
  }));
  body.innerHTML = `
  <div class="stat-tiles">
    ${tile(num(u.total), t('au.an.users'), t('au.an.usersHint', { a: num(u.active), d: num(u.deactivated) }))}
    ${tile(num(u.admins), t('au.an.admins'))}
    ${tile(num(u.new7) + ' / ' + num(u.new30), t('au.an.new'), t('au.an.newHint'))}
    ${tile(num(u.active7) + ' / ' + num(u.active30), t('au.an.activeUsers'), t('au.an.activeHint'))}
    ${tile(num(u.with_progress), t('au.an.withProgress'), t('au.an.hidden', { n: num(u.hidden) }))}
    ${tile(num(r.total), t('au.an.reviews'), t('au.an.reviewsHint', { w: num(r.last7), m: num(r.last30) }))}
    ${tile(pctText(r.accuracy), t('progress.tile.accuracy'), t('progress.tile.accuracyHint'))}
  </div>
  <div class="card"><h3>${esc(t('au.an.corpora'))}</h3>
    <div class="table-wrap"><table class="stats admin-table">
      <thead><tr><th>${esc(t('au.col.corpus'))}</th><th class="num">${esc(t('au.an.words'))}</th>
        <th class="num">${esc(t('au.an.cUsers'))}</th><th class="num">${esc(t('au.an.cActive30'))}</th>
        <th class="num">${esc(t('au.an.avgStudied'))}</th><th class="num">${esc(t('au.an.avgLearned'))}</th>
        <th class="num">${esc(t('au.an.avgPct'))}</th><th class="num" title="${esc(t('au.an.anyHint'))}">${esc(t('au.an.studiedAny'))}</th>
        <th class="num" title="${esc(t('au.an.anyHint'))}">${esc(t('au.an.learnedAny'))}</th></tr></thead>
      <tbody>${data.corpora.map(c => `<tr>
        <td>${esc(corpusText(c.corpus))}</td><td class="num">${esc(num(c.words))}</td>
        <td class="num">${esc(num(c.users))}${c.users !== c.users_active ? ` <span class="muted small">(${esc(t('au.an.activeN', { n: num(c.users_active) }))})</span>` : ''}</td>
        <td class="num">${esc(num(c.active30))}</td>
        <td class="num">${c.users ? esc(num(c.avg_studied)) : '—'}</td><td class="num">${c.users ? esc(num(c.avg_learned)) : '—'}</td>
        <td class="num">${c.users ? esc(pctText(c.avg_learned_pct)) : '—'}</td>
        <td class="num">${esc(num(c.studied_any))}</td><td class="num">${esc(num(c.learned_any))}</td>
      </tr>`).join('')}</tbody></table></div>
    <p class="muted small">${esc(t('au.an.corporaDef'))}</p></div>
  <div class="card viz-card"><div class="row viz-head"><h3>${esc(t('au.an.series'))}</h3></div>
    ${columnChart({ items, series: [{ cls: 'viz-s1' }], ariaLabel: t('au.an.series') })}
    <details class="viz-table"><summary>${esc(t('progress.table'))}</summary><div class="table-wrap"><table class="stats">
      <thead><tr><th>${esc(t('progress.col.date'))}</th><th>${esc(t('progress.col.reviews'))}</th><th>${esc(t('au.an.signups'))}</th></tr></thead>
      <tbody>${data.series.slice().reverse().map(p => `<tr><td>${esc(dateText(p.date))}</td><td>${esc(num(p.reviews))}</td><td>${esc(num(p.signups))}</td></tr>`).join('')}</tbody></table></div></details>
  </div>
  <div class="card"><h3>${esc(t('au.an.hard'))}</h3>
    ${data.hard_words.length ? `<div class="table-wrap"><table class="stats admin-table">
      <thead><tr><th>${esc(t('av.col.word'))}</th><th>${esc(t('vocab.f.uk'))}</th><th class="num">${esc(t('learn.rate.again'))}</th>
        <th class="num">${esc(t('progress.col.reviews'))}</th><th class="num">${esc(t('au.an.cUsers'))}</th></tr></thead>
      <tbody>${data.hard_words.map(w => `<tr><td lang="de">${esc((w.article ? w.article + ' ' : '') + w.lemma)}</td><td>${esc(w.uk || '')}</td>
        <td class="num">${esc(num(w.again))}</td><td class="num">${esc(num(w.reviews))}</td><td class="num">${esc(num(w.users))}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="empty">${esc(t('au.an.noHard'))}</div>`}
  </div>`;
  bindTips(body);
}
