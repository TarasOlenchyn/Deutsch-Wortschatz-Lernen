// #leaderboard (session 6): boards from leaderboard() and the caller's own row from
// my_leaderboard_position(). Points are awarded only by the database (apply_review,
// ADR 0004); this page only reads. Formula: docs/SCORING.md, shown at the bottom.
import { t } from '../core/i18n.js';
import { esc } from '../core/dom.js';
import { supabase } from '../core/supabase.js';
import { getState } from '../core/auth.js';
import { locale, meTabs } from './ui.js';

const PERIODS = ['week', 'month', 'all'];
const LIMIT = 100;

let el = null;
let period = 'week';
let seq = 0;

const num = n => Number(n || 0).toLocaleString(locale());

function periodSeg() {
  return `<div class="seg" role="group" aria-label="${esc(t('lb.periodLabel'))}">${PERIODS.map(p =>
    `<button type="button" data-period="${p}" class="${p === period ? 'on' : ''}" aria-pressed="${p === period}">${esc(t('lb.period.' + p))}</button>`).join('')}</div>`;
}

function meCard(me) {
  const st = getState();
  if (!st.session) {
    return `<div class="card lb-me"><p>${esc(t('lb.anon'))}</p>
      <a class="btn primary" href="#login/leaderboard">${esc(t('nav.login'))}</a></div>`;
  }
  if (!me) return `<div class="card lb-me"><p class="muted">${esc(t('lb.meFailed'))}</p></div>`;
  const pos = me.pos ? `#${num(me.pos)}` : '—';
  const posHint = me.pos ? t('lb.me.of', { n: num(me.ranked) }) : '';
  let note = '';
  if (!me.active) note = `<p class="msg msg-error">${esc(t('lb.me.deactivated'))}</p>`;
  else if (!me.visible) note = `<p class="msg msg-info">${esc(t('lb.me.hidden'))} <a href="#account">${esc(t('lb.me.hiddenLink'))}</a></p>`;
  else if (!me.points) note = `<p class="muted">${esc(t('lb.me.noPoints'))}</p>`;
  return `<div class="card lb-me"><h2>${esc(t('lb.me.title'))}</h2>
    <div class="stat-tiles lb-tiles">
      <div class="tile"><b>${esc(pos)}</b><span>${esc(t('lb.col.pos'))}</span>${posHint ? `<span class="hint">${esc(posHint)}</span>` : ''}</div>
      <div class="tile"><b>${esc(num(me.points))}</b><span>${esc(t('lb.col.points'))}</span></div>
      <div class="tile"><b>${esc(num(me.learned))}</b><span>${esc(t('lb.col.learned'))}</span></div>
      <div class="tile"><b>${esc(num(me.streak))}</b><span>${esc(t('lb.col.streak'))}</span></div>
      <div class="tile"><b>${esc(num(me.active_days))}</b><span>${esc(t('lb.col.days'))}</span></div>
    </div>${note}</div>`;
}

function boardCard(rows) {
  if (!rows.length) return `<div class="card"><p class="muted">${esc(t('lb.empty'))}</p></div>`;
  const body = rows.map(r => `<tr class="${r.is_me ? 'lb-mine' : ''}"${r.is_me ? ' aria-current="true"' : ''}>
      <td class="lb-pos">${esc(num(r.pos))}</td>
      <td class="lb-name">${esc(r.display_name)}${r.is_me ? ` <span class="chip">${esc(t('lb.you'))}</span>` : ''}</td>
      <td><b>${esc(num(r.points))}</b></td><td>${esc(num(r.learned))}</td>
      <td>${esc(num(r.streak))}</td><td>${esc(num(r.active_days))}</td></tr>`).join('');
  return `<div class="card"><div class="table-wrap"><table class="stats lb-table">
    <caption class="sr-only">${esc(t('lb.caption.' + period))}</caption>
    <thead><tr><th scope="col">${esc(t('lb.col.pos'))}</th><th scope="col">${esc(t('lb.col.name'))}</th>
      <th scope="col">${esc(t('lb.col.points'))}</th><th scope="col">${esc(t('lb.col.learned'))}</th>
      <th scope="col">${esc(t('lb.col.streak'))}</th><th scope="col">${esc(t('lb.col.days'))}</th></tr></thead>
    <tbody>${body}</tbody></table></div>
    ${rows.length >= LIMIT ? `<p class="muted small">${esc(t('lb.top', { n: LIMIT }))}</p>` : ''}</div>`;
}

function rulesCard() {
  const p = getState().profile;
  const goal = p && p.daily_goal ? t('lb.rules.goalN', { n: p.daily_goal }) : t('lb.rules.goalAny');
  const rule = (pts, text) => `<tr><td class="lb-pts">+${pts}</td><td>${esc(text)}</td></tr>`;
  return `<div class="card lb-rules"><h2 class="h3">${esc(t('lb.rules.title'))}</h2>
    <table class="ftab"><tbody>
      ${rule(10, t('lb.rules.learned'))}
      ${rule(2, t('lb.rules.review'))}
      ${rule(20, t('lb.rules.goal', { goal }))}
      ${rule(50, t('lb.rules.streak'))}
    </tbody></table>
    <details><summary>${esc(t('help.card.more'))}</summary>
      <p>${esc(t('lb.rules.none'))}</p>
      <p>${esc(t('lb.rules.periods'))}</p>
      <p>${esc(t('lb.rules.columns'))}</p>
      <p class="muted small">${esc(t('lb.rules.start'))}</p></details></div>`;
}

async function load() {
  const my = ++seq;
  const box = el.querySelector('#lb-data');
  box.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  const signedIn = !!getState().session;
  const [board, mine] = await Promise.all([
    supabase.rpc('leaderboard', { p_period: period, p_limit: LIMIT }),
    signedIn ? supabase.rpc('my_leaderboard_position', { p_period: period }) : Promise.resolve({ data: null, error: null }),
  ]);
  if (my !== seq || !el) return;
  if (board.error) {
    console.warn('leaderboard', board.error);
    box.innerHTML = `<div class="msg msg-error" role="alert">${esc(t(navigator.onLine === false ? 'lb.offline' : 'lb.loadFailed'))}</div>`;
    return;
  }
  if (mine.error) console.warn('my_leaderboard_position', mine.error);
  const me = mine.data && mine.data.length ? mine.data[0] : null;
  box.innerHTML = meCard(me) + boardCard(board.data || []);
}

function draw() {
  el.innerHTML = `${meTabs('leaderboard')}<div class="page-head"><div><h1>${esc(t('lb.title'))}</h1>
      <div class="muted" id="lb-sub">${esc(t('lb.sub.' + period))}</div></div>${periodSeg()}</div>
    <div id="lb-data" aria-live="polite"></div>
    ${rulesCard()}`;
}

export async function render({ root }) {
  el = document.createElement('div');
  el.className = 'lb-page';
  root.innerHTML = '';
  root.appendChild(el);
  draw();
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-period]');
    if (!b || b.dataset.period === period) return;
    period = b.dataset.period;
    el.querySelectorAll('[data-period]').forEach(x => {
      const on = x.dataset.period === period;
      x.classList.toggle('on', on);
      x.setAttribute('aria-pressed', String(on));
    });
    el.querySelector('#lb-sub').textContent = t('lb.sub.' + period);
    load();
  });
  await load();
}

export function destroy() {
  seq++;
  el = null;
}
