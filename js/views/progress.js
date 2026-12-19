// #progress "My Progress" (session 5): numbers and series from get_my_stats() (server, RLS),
// links to the word list «Слова» by status (session 12: lists and the word card live there).
// Definitions (learned = Review and stability >= 21 days, …): docs/SCHEMA.md §5.
import { t } from '../core/i18n.js';
import { esc } from '../core/dom.js';
import { supabase } from '../core/supabase.js';
import * as vocab from '../data/vocab.js';
import * as progress from '../data/progress.js';
import { locale } from './ui.js';
import { columnChart, lineChart, calendar, stackBar, bindTips } from './charts.js';


let el = null;
let cleanup = [];
let ui = null;
let stats = null;

const num = n => Number(n || 0).toLocaleString(locale());
const pct = (a, b) => (b ? Math.round((100 * a) / b) : null);
const shortDate = d => d.slice(8, 10) + '.' + d.slice(5, 7);

function monthLabel(d) {
  return new Date(d + 'T12:00:00Z').toLocaleDateString(locale(), { month: 'short', timeZone: 'UTC' });
}
function longDate(d) {
  return new Date(d + 'T12:00:00Z').toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
function weekStart(d) {
  const x = new Date(d + 'T12:00:00Z');
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
}

// ---- Dashboard ------------------------------------------------------------------------------

function tile(value, label, hint = '', cls = '') {
  return `<div class="tile ${cls}"><b>${esc(value)}</b><span>${esc(label)}</span>${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</div>`;
}

function dashboardHtml() {
  const c = stats.corpus, due = stats.due, day = stats.day, tot = stats.totals, acc = stats.accuracy;
  const accAll = pct(acc.all_correct, acc.all_reviews);
  const accTyped = pct(acc.typed_correct, acc.typed_total);
  return `<div class="stat-tiles progress-tiles">
    ${tile(num(c.total), t('progress.tile.corpus'), corpusName())}
    ${tile(num(c.studied), t('progress.tile.studied'), t('progress.tile.ofCorpus', { p: pct(c.studied, c.total) ?? 0 }))}
    ${tile(num(c.learned), t('progress.tile.learned'), t('progress.tile.learnedHint'))}
    ${tile(num(c.learning + c.review), t('progress.tile.learning'), t('progress.tile.learningHint', { l: num(c.learning), r: num(c.review) }))}
    ${tile(num(c.unstudied), t('progress.tile.unstudied'))}
    ${tile(num(due.due_today), t('progress.tile.dueToday'), due.learning_now ? t('progress.tile.learningNow', { n: num(due.learning_now) }) : '')}
    ${tile(num(due.overdue), t('progress.tile.overdue'))}
    ${tile(accAll == null ? '—' : accAll + '%', t('progress.tile.accuracy'), accTyped == null ? t('progress.tile.accuracyHint') : t('progress.tile.typedAccuracy', { p: accTyped }))}
    ${tile(num(tot.reviews_total), t('progress.tile.reviews'), t('progress.tile.activeDays', { n: num(tot.active_days) }))}
    ${tile(num(tot.streak_current), t('progress.tile.streak'), t('progress.tile.streakBest', { n: num(tot.streak_best) }))}
    ${tile(num(day.reviews) + ' / ' + num(day.goal), t('progress.tile.today'), day.goal_reached ? t('progress.tile.goalReached') : t('progress.tile.goalLeft', { n: num(Math.max(0, day.goal - day.reviews)) }), day.goal_reached ? 'tile-ok' : '')}
  </div>`;
}

function corpusName() {
  const n = stats.corpus_size;
  return n ? t('corpus.top', { n: n.toLocaleString(locale()) }) : t('corpus.all');
}

function seg(name, value, options) {
  return `<div class="seg" role="group" data-seg="${name}">${options.map(([v, label]) =>
    `<button type="button" data-v="${v}" class="${String(v) === String(value) ? 'on' : ''}" aria-pressed="${String(v) === String(value)}">${esc(label)}</button>`).join('')}</div>`;
}

function tableView(head, rows) {
  return `<details class="viz-table"><summary>${esc(t('progress.table'))}</summary><div class="table-wrap"><table class="stats">
    <thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map(x => `<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
}

function legend(items) {
  return `<div class="viz-legend">${items.map(([cls, label]) => `<span><i class="viz-key ${cls}"></i>${esc(label)}</span>`).join('')}</div>`;
}

function dailyCard() {
  const days = stats.series.slice(-ui.period);
  const items = days.map(p => ({
    label: shortDate(p.d),
    values: [p.correct, p.again],
    tip: `${longDate(p.d)}: ${t('progress.tip.reviews', { n: p.reviews, c: p.correct, a: p.again })}${p.goal ? ' · ' + t('progress.goalMark') : ''}`,
  }));
  const chart = columnChart({
    items, series: [{ cls: 'viz-s1' }, { cls: 'viz-s2' }],
    ref: { value: stats.daily_goal, label: t('progress.goalLine', { n: stats.daily_goal }) },
    ariaLabel: t('progress.chart.daily'),
  });
  return `<div class="card viz-card"><div class="row viz-head"><h3>${esc(t('progress.chart.daily'))}</h3><span class="spacer"></span>
      ${seg('period', ui.period, [[30, t('progress.days', { n: 30 })], [90, t('progress.days', { n: 90 })]])}</div>
    ${legend([['viz-s1', t('progress.series.correct')], ['viz-s2', t('progress.series.again')]])}
    ${chart}
    ${tableView([t('progress.col.date'), t('progress.col.reviews'), t('progress.series.correct'), t('progress.series.again'), t('progress.col.new')],
      days.slice().reverse().map(p => [longDate(p.d), p.reviews, p.correct, p.again, p.new_cards]))}
  </div>`;
}

function grouped() {
  const map = new Map();
  for (const p of stats.series) {
    const key = ui.group === 'month' ? p.d.slice(0, 7) : weekStart(p.d);
    if (!map.has(key)) map.set(key, { key, reviews: 0, correct: 0, again: 0, days: 0, goals: 0 });
    const g = map.get(key);
    g.reviews += p.reviews; g.correct += p.correct; g.again += p.again;
    if (p.reviews) g.days++;
    if (p.goal) g.goals++;
  }
  const list = [...map.values()];
  return ui.group === 'month' ? list.slice(-12) : list.slice(-26);
}

function groupLabel(g) {
  if (ui.group === 'month') return monthLabel(g.key + '-15');
  return shortDate(g.key);
}
function groupLong(g) {
  if (ui.group === 'month') {
    return new Date(g.key + '-15T12:00:00Z').toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  return t('progress.weekOf', { d: longDate(g.key) });
}

function activityCards() {
  const gs = grouped();
  const act = columnChart({
    items: gs.map(g => ({ label: groupLabel(g), values: [g.reviews],
      tip: `${groupLong(g)}: ${t('progress.tip.activity', { n: g.reviews, d: g.days, g: g.goals })}` })),
    series: [{ cls: 'viz-s1' }], ariaLabel: t('progress.chart.activity'),
  });
  const accPts = gs.map(g => {
    const p = pct(g.correct, g.reviews);
    return { label: groupLabel(g), value: p,
      tip: `${groupLong(g)}: ${p == null ? t('progress.tip.noReviews') : t('progress.tip.accuracy', { p, c: g.correct, n: g.reviews })}` };
  });
  const acc = lineChart({ points: accPts, ariaLabel: t('progress.chart.accuracy') });
  const groupSeg = seg('group', ui.group, [['week', t('progress.weeks')], ['month', t('progress.months')]]);
  const rows = gs.slice().reverse().map(g => [groupLong(g), g.reviews, g.days, g.goals, pct(g.correct, g.reviews) == null ? '—' : pct(g.correct, g.reviews) + '%']);
  const head = [t('progress.col.period'), t('progress.col.reviews'), t('progress.col.activeDays'), t('progress.col.goals'), t('progress.tile.accuracy')];
  return `<div class="card viz-card"><div class="row viz-head"><h3>${esc(t('progress.chart.activity'))}</h3><span class="spacer"></span>${groupSeg}</div>
      ${act}${tableView(head, rows)}</div>
    <div class="card viz-card"><div class="row viz-head"><h3>${esc(t('progress.chart.accuracy'))}</h3></div>
      <p class="muted small">${esc(t('progress.accuracyDef'))}</p>
      ${acc}${tableView(head, rows)}</div>`;
}

function statesCard() {
  const c = stats.corpus;
  const parts = [
    { cls: 'viz-st-learning', key: 'learning', value: c.learning },
    { cls: 'viz-st-review', key: 'review', value: c.review },
    { cls: 'viz-st-learned', key: 'learned', value: c.learned },
    { cls: 'viz-st-new', key: 'unstudied', value: c.unstudied },
  ].map(p => ({ ...p, label: t('progress.state.' + p.key), p: pct(p.value, c.total) ?? 0 }));
  parts.forEach(p => { p.tip = `${p.label}: ${num(p.value)} (${p.p}%)`; });
  return `<div class="card viz-card"><div class="row viz-head"><h3>${esc(t('progress.chart.states'))}</h3><span class="spacer"></span>
      <span class="muted small">${esc(corpusName())} · ${esc(t('corpus.words', { n: num(c.total) }))}</span></div>
    ${stackBar({ parts, ariaLabel: t('progress.chart.states') })}
    <div class="viz-legend viz-legend-values">${parts.map(p => `<a href="#vocab/${{ learning: 'learning', review: 'learning', learned: 'learned', unstudied: 'new' }[p.key]}"><i class="viz-key ${p.cls}"></i>${esc(p.label)} <b>${num(p.value)}</b> <span class="muted">${p.p}%</span></a>`).join('')}</div>
    <p class="muted small">${esc(t('progress.statesDef'))}</p>
    ${tableView([t('progress.col.state'), t('progress.col.words'), '%'], parts.map(p => [p.label, p.value, p.p + '%']))}
  </div>`;
}

function calendarCard() {
  const goal = Math.max(1, stats.daily_goal);
  const level = v => (v <= 0 ? 0 : v < goal / 3 ? 1 : v < (2 * goal) / 3 ? 2 : v < goal ? 3 : 4);
  const days = stats.series.map(p => ({ d: p.d, level: level(p.reviews),
    tip: `${longDate(p.d)}: ${t('progress.tip.reviews', { n: p.reviews, c: p.correct, a: p.again })}${p.goal ? ' · ' + t('progress.goalMark') : ''}` }));
  const wd = [1, 2, 3, 4, 5, 6, 7].map(i => new Date(Date.UTC(2024, 0, i)).toLocaleDateString(locale(), { weekday: 'short', timeZone: 'UTC' }));
  const active = stats.series.filter(p => p.reviews > 0);
  return `<div class="card viz-card"><div class="row viz-head"><h3>${esc(t('progress.chart.calendar'))}</h3><span class="spacer"></span>
      <span class="muted small">${esc(t('progress.calendarSum', { d: active.length, g: stats.series.filter(p => p.goal).length }))}</span></div>
    <div class="viz-cal-wrap">${calendar({ days, monthLabel, dayLabels: wd, ariaLabel: t('progress.chart.calendar') })}</div>
    <div class="viz-legend"><span>${esc(t('progress.less'))}</span>${[0, 1, 2, 3, 4].map(l => `<i class="viz-key viz-cal-${l}"></i>`).join('')}<span>${esc(t('progress.moreGoal', { n: goal }))}</span></div>
    ${tableView([t('progress.col.date'), t('progress.col.reviews'), t('progress.col.goals')],
      active.slice().reverse().map(p => [longDate(p.d), p.reviews, p.goal ? '✓' : '']))}
  </div>`;
}

// ---- Page --------------------------------------------------------------------------------------

function draw() {
  el.innerHTML = `
  <div class="page-head"><div><h1>${esc(t('progress.title'))}</h1>
    <div class="muted">${esc(t('progress.subtitle', { corpus: corpusName(), tz: stats.tz.replace(/_/g, ' ') }))}</div></div>
    <a class="btn primary" href="#learn">▶ ${esc(t('home.continue'))}</a></div>
  ${dashboardHtml()}
  <div class="grid grid-2 viz-grid-2">${dailyCard()}${statesCard()}${activityCards()}</div>
  ${calendarCard()}
  <p class="muted small">${esc(t('progress.definitions'))}</p>`;
  if (ui.focus) { const f = el.querySelector(ui.focus); if (f) { f.focus(); if (f.setSelectionRange) f.setSelectionRange(f.value.length, f.value.length); } ui.focus = null; }
}

function bind() {
  el.addEventListener('click', e => {
    const s = e.target.closest('[data-seg] button');
    if (s) {
      const name = s.closest('[data-seg]').dataset.seg;
      ui[name] = name === 'period' ? +s.dataset.v : s.dataset.v;
      const y = window.scrollY;
      draw();
      window.scrollTo(0, y);
      return;
    }
  });
  cleanup.push(bindTips(el));
}

let renderSeq = 0;

export async function render({ root }) {
  const my = ++renderSeq;
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  await Promise.all([vocab.load(), progress.ensure()]);
  if (my !== renderSeq) return;
  const { data, error } = await supabase.rpc('get_my_stats', { p_days: 365 });
  if (my !== renderSeq) return;
  if (error) {
    console.warn('get_my_stats', error);
    root.innerHTML = `<div class="msg msg-error" role="alert">${esc(t(navigator.onLine === false ? 'progress.offline' : 'progress.loadFailed'))}</div>`;
    return;
  }
  stats = data;
  ui = { period: 30, group: 'week', focus: null };
  el = document.createElement('div');
  el.className = 'progress-page';
  root.innerHTML = '';
  root.appendChild(el);
  draw();
  bind();
}

export function destroy() {
  renderSeq++;
  cleanup.forEach(fn => { try { fn(); } catch (e) { /* ignore */ } });
  cleanup = [];
  el = null;
  ui = null;
  stats = null;
}

