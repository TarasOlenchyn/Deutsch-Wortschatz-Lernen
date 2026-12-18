// #progress "My Progress" (session 5): numbers and series from get_my_stats() (server, RLS),
// word lists from the user's server cards, word drawer with the full review history.
// Definitions (learned = Review and stability >= 21 days, …): docs/SCHEMA.md §5.
import { t } from '../core/i18n.js';
import { esc } from '../core/dom.js';
import { supabase } from '../core/supabase.js';
import { getState } from '../core/auth.js';
import * as vocab from '../data/vocab.js';
import * as progress from '../data/progress.js';
import { speakBtn, speakText } from '../core/speech.js';
import { headHtml, lvlChip, posLabel, POS, LEVELS } from './vocab.js';
import { trLang, fmtDateTime, locale } from './ui.js';
import { columnChart, lineChart, calendar, stackBar, bindTips } from './charts.js';

const LEARNED_STABILITY = 21;
const PAGE = 100;
const RATING_KEYS = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' };
const STATE_KEYS = { 0: 'new', 1: 'learning', 2: 'review', 3: 'relearning' };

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

/** Card status for lists: learning (1/3), review (2, < 21 d), learned (2, >= 21 d). */
function cardStatus(c) {
  if (!c || c.state === 0) return 'new';
  if (c.state === 2) return c.stability >= LEARNED_STABILITY ? 'learned' : 'review';
  return 'learning';
}

function inCorpus(w) {
  const n = stats ? stats.corpus_size : progress.corpusSize();
  return n == null || (w.freq_rank != null && w.freq_rank <= n);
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
    <div class="viz-legend viz-legend-values">${parts.map(p => `<span><i class="viz-key ${p.cls}"></i>${esc(p.label)} <b>${num(p.value)}</b> <span class="muted">${p.p}%</span></span>`).join('')}</div>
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

// ---- Word lists ------------------------------------------------------------------------------

function listWords(tab = ui.tab) {
  const cards = progress.allCards();
  const q = vocab.fold(ui.q.trim());
  const now = Date.now();
  const dayEnd = progress.today().end.getTime();
  const out = [];
  const take = (w, c) => {
    if (ui.level && w.level !== ui.level) return;
    if (ui.pos && w.pos !== ui.pos) return;
    if (q && !(vocab.fold(w.lemma).includes(q) || vocab.fold(w.uk || '').includes(q) || vocab.fold(w.en || '').includes(q))) return;
    out.push({ w, c });
  };
  if (tab === 'unstudied') {
    for (const w of vocab.list()) if (!cards.has(w.id) && inCorpus(w)) take(w, null);
  } else {
    for (const c of cards.values()) {
      const w = vocab.get(c.vocab_id);
      if (!w) continue;
      const st = cardStatus(c);
      const due = Date.parse(c.due);
      if (tab === 'learned' && st !== 'learned') continue;
      if (tab === 'learning' && st !== 'learning' && st !== 'review') continue;
      if (tab === 'due' && !((c.state === 2 && due < dayEnd) || ((c.state === 1 || c.state === 3) && due <= now))) continue;
      take(w, c);
    }
  }
  const rank = x => (x.w.freq_rank == null ? Infinity : x.w.freq_rank);
  const coll = new Intl.Collator('de', { sensitivity: 'base' });
  const sorters = {
    rank: (a, b) => rank(a) - rank(b) || a.w.id - b.w.id,
    due: (a, b) => (a.c ? Date.parse(a.c.due) : Infinity) - (b.c ? Date.parse(b.c.due) : Infinity) || rank(a) - rank(b),
    alpha: (a, b) => coll.compare(a.w.lemma, b.w.lemma),
    lapses: (a, b) => ((b.c && b.c.lapses) || 0) - ((a.c && a.c.lapses) || 0) || rank(a) - rank(b),
    recent: (a, b) => (b.c ? Date.parse(b.c.last_review || 0) : 0) - (a.c ? Date.parse(a.c.last_review || 0) : 0),
  };
  out.sort(sorters[ui.sort] || sorters.rank);
  return out;
}

function trText(w) {
  const tl = trLang();
  if (tl === 'en') return w.en || w.uk || '';
  if (tl === 'both') return [w.uk, w.en].filter(Boolean).join(' · ');
  return w.uk || '';
}

function rowHtml({ w, c }) {
  const st = cardStatus(c);
  let meta = '';
  if (c) {
    meta = ui.tab === 'learned' && c.learned_at
      ? t('progress.list.learnedAt', { d: fmtDateTime(c.learned_at) })
      : t('progress.list.dueAt', { d: fmtDateTime(c.due) });
    if (c.lapses) meta += ' · ' + t('practice.lapses', { n: c.lapses });
  } else if (w.freq_rank) {
    meta = '#' + num(w.freq_rank);
  }
  return `<button type="button" class="prow" data-id="${w.id}">
    <span class="dot st-${{ new: 0, learning: 1, review: 3, learned: 5 }[st]}" aria-hidden="true"></span>
    <span class="prow-main"><span class="prow-de" lang="de">${headHtml(w)}</span><span class="prow-tr">${esc(trText(w))}</span></span>
    <span class="prow-meta">${lvlChip(w.level)}<span class="muted small">${esc(meta)}</span></span>
  </button>`;
}

function listCard() {
  const tabs = [['due', t('progress.list.due')], ['learning', t('progress.list.learning')], ['learned', t('progress.list.learned')], ['unstudied', t('progress.list.unstudied')]];
  const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`;
  return `<div class="card" id="p-lists"><div class="row viz-head"><h2>${esc(t('progress.lists'))}</h2></div>
    <div class="tabs-row" role="tablist">${tabs.map(([v, l]) => `<button type="button" role="tab" data-tab="${v}" aria-selected="${v === ui.tab}" class="${v === ui.tab ? 'on' : ''}">${esc(l)} <span class="count" data-count="${v}"></span></button>`).join('')}</div>
    <div class="toolbar">
      <input type="search" id="p-q" placeholder="${esc(t('progress.list.search'))}" aria-label="${esc(t('progress.list.search'))}" value="${esc(ui.q)}">
      <select id="p-sort" aria-label="${esc(t('progress.list.sort'))}">
        ${opt('rank', t('progress.sort.rank'), ui.sort)}${opt('due', t('progress.sort.due'), ui.sort)}${opt('alpha', t('progress.sort.alpha'), ui.sort)}${opt('lapses', t('progress.sort.lapses'), ui.sort)}${opt('recent', t('progress.sort.recent'), ui.sort)}
      </select>
      <select id="p-level" aria-label="${esc(t('progress.list.level'))}">${opt('', t('progress.list.allLevels'), ui.level)}${LEVELS.map(l => opt(l, l, ui.level)).join('')}</select>
      <select id="p-pos" aria-label="${esc(t('progress.list.pos'))}">${opt('', t('progress.list.allPos'), ui.pos)}${POS.map(p => opt(p, posLabel(p), ui.pos)).join('')}</select>
    </div>
    <div id="p-list" class="plist"></div></div>`;
}

function drawList() {
  const box = el && el.querySelector('#p-list');
  if (!box) return;
  const list = listWords();
  ui.lastList = list;
  const shown = list.slice(0, ui.limit);
  box.innerHTML = list.length
    ? `<div class="muted small plist-count">${esc(t('progress.list.count', { n: num(list.length) }))}</div>${shown.map(rowHtml).join('')}
       ${list.length > shown.length ? `<button type="button" class="btn small" id="p-more">${esc(t('progress.list.more', { n: num(Math.min(PAGE, list.length - shown.length)) }))}</button>` : ''}`
    : `<div class="empty">${esc(t(ui.q || ui.level || ui.pos ? 'progress.list.noMatch' : 'progress.list.empty.' + ui.tab))}</div>`;
  // Counts on every tab (same filters), so the user sees where the words are.
  for (const x of el.querySelectorAll('[data-count]')) {
    x.textContent = num(x.dataset.count === ui.tab ? list.length : listWords(x.dataset.count).length);
  }
}

// ---- Drawer ----------------------------------------------------------------------------------

function ivlText(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return t('learn.ivl.min', { n: Math.max(1, m) }).replace('≈', '');
  const h = Math.round(m / 60);
  if (h < 24) return t('learn.ivl.hour', { n: h }).replace('≈', '');
  const d = Math.round(h / 24);
  if (d < 31) return t('learn.ivl.day', { n: d }).replace('≈', '');
  const mo = Math.round(d / 30.4);
  if (mo < 12) return t('learn.ivl.month', { n: mo }).replace('≈', '');
  return t('learn.ivl.year', { n: (Math.round(d / 36.5) / 10).toLocaleString(locale()) }).replace('≈', '');
}

async function openDrawer(id) {
  const w = vocab.get(id);
  if (!w) return;
  closeDrawer();
  const c = progress.card(id);
  const prev = document.activeElement;
  const wrap = document.createElement('div');
  wrap.className = 'drawer-wrap';
  wrap.innerHTML = `<div class="drawer-backdrop" data-close></div>
    <aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="dr-title" tabindex="-1">
      <div class="row"><h2 id="dr-title" lang="de">${headHtml(w)}</h2>${speakBtn(speakText(w))}<span class="spacer"></span>
        <button type="button" class="icon-btn" data-close aria-label="${esc(t('progress.drawer.close'))}">✕</button></div>
      <div class="muted">${esc(trText(w))}</div>
      <div class="row drawer-chips">${lvlChip(w.level)}<span class="chip">${esc(posLabel(w.pos))}</span>${w.freq_rank ? `<span class="chip">#${esc(num(w.freq_rank))}</span>` : ''}</div>
      <h3>${esc(t('progress.drawer.fsrs'))}</h3>
      ${c ? `<div class="srs-box drawer-srs">
        <div><b>${esc(t('progress.state.' + cardStatus(c)))}</b><span>${esc(t('progress.drawer.state'))} (${esc(t('progress.fsrsState.' + STATE_KEYS[c.state]))})</span></div>
        <div><b>${esc(t('word.progress.days', { n: (Math.round(c.stability * 10) / 10).toLocaleString(locale()) }))}</b><span>${esc(t('word.progress.stability'))}</span></div>
        <div><b>${esc((Math.round(c.difficulty * 100) / 100).toLocaleString(locale()))}</b><span>${esc(t('progress.drawer.difficulty'))}</span></div>
        <div><b>${esc(c.reps)} / ${esc(c.lapses)}</b><span>${esc(t('word.progress.repsLapses'))}</span></div>
        <div><b>${esc(fmtDateTime(c.due))}</b><span>${esc(t('word.progress.due'))}</span></div>
        <div><b>${esc(c.last_review ? fmtDateTime(c.last_review) : '—')}</b><span>${esc(t('word.progress.last'))}</span></div>
        <div><b>${esc(c.first_reviewed_at ? fmtDateTime(c.first_reviewed_at) : '—')}</b><span>${esc(t('progress.drawer.first'))}</span></div>
        <div><b>${esc(c.learned_at ? fmtDateTime(c.learned_at) : '—')}</b><span>${esc(t('progress.drawer.learnedAt'))}</span></div>
      </div>${c.source === 'migration' ? `<p class="muted small">${esc(t('progress.drawer.migrated'))}</p>` : ''}${c._pending ? `<p class="muted small">${esc(t('word.progress.pending'))}</p>` : ''}`
        : `<p class="muted">${esc(t('word.progress.none'))}</p>`}
      <h3>${esc(t('progress.drawer.history'))}</h3>
      <div id="dr-hist"><div class="loading">${esc(t('common.loading'))}</div></div>
      ${c ? '' : `<a class="btn primary" href="#learn">${esc(t('home.continue'))}</a>`}
    </aside>`;
  document.body.appendChild(wrap);
  const aside = wrap.querySelector('.drawer');
  aside.focus();
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey, true); if (prev && prev.focus) prev.focus(); ui.drawerClose = null; };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  wrap.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));
  ui.drawerClose = close;

  const hist = wrap.querySelector('#dr-hist');
  const { data, error } = await supabase.from('review_history')
    .select('reviewed_at, rating, typed_answer, was_correct, answer_mode, state_before, state_after, due_after, was_due')
    .eq('user_id', getState().user.id).eq('vocab_id', id).order('reviewed_at', { ascending: false }).limit(500);
  if (!hist.isConnected) return;
  if (error) { hist.innerHTML = `<div class="msg msg-error" role="alert">${esc(t('progress.loadFailed'))}</div>`; return; }
  if (!data.length) { hist.innerHTML = `<p class="muted">${esc(t(c && c.source === 'migration' ? 'progress.drawer.noHistoryMigrated' : 'progress.drawer.noHistory'))}</p>`; return; }
  const mode = r => (r.answer_mode === 'voice' ? '🎤 ' : r.answer_mode === 'typed' ? '⌨ ' : '');
  const verdict = r => (r.was_correct === true ? '✓' : r.was_correct === false ? '✗' : r.typed_answer ? '≈' : '');
  hist.innerHTML = `<div class="table-wrap"><table class="stats hist-table"><thead><tr>
      <th>${esc(t('progress.col.date'))}</th><th>${esc(t('progress.drawer.rating'))}</th><th>${esc(t('progress.drawer.answer'))}</th>
      <th>${esc(t('progress.drawer.interval'))}</th><th>${esc(t('progress.drawer.change'))}</th></tr></thead><tbody>
    ${data.map(r => `<tr><td>${esc(fmtDateTime(r.reviewed_at))}</td>
      <td><span class="rate-tag rate-${RATING_KEYS[r.rating]}">${esc(t('learn.rate.' + RATING_KEYS[r.rating]))}</span></td>
      <td>${r.typed_answer ? `${mode(r)}${esc(r.typed_answer)} <b>${verdict(r)}</b>` : `<span class="muted">${esc(t('progress.drawer.noAnswer'))}</span>`}</td>
      <td>${esc(ivlText(Date.parse(r.due_after) - Date.parse(r.reviewed_at)))}</td>
      <td class="muted small">${esc(t('progress.fsrsState.' + STATE_KEYS[r.state_before]))} → ${esc(t('progress.fsrsState.' + STATE_KEYS[r.state_after]))}${r.was_due || r.state_before === 0 ? '' : ' · ' + esc(t('progress.drawer.notDue'))}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="muted small">${esc(t('progress.drawer.count', { n: num(data.length) }))}</p>`;
}

function closeDrawer() { if (ui && ui.drawerClose) ui.drawerClose(); }

// ---- Page --------------------------------------------------------------------------------------

function draw() {
  el.innerHTML = `
  <div class="page-head"><div><h1>${esc(t('progress.title'))}</h1>
    <div class="muted">${esc(t('progress.subtitle', { corpus: corpusName(), tz: stats.tz.replace(/_/g, ' ') }))}</div></div>
    <a class="btn primary" href="#learn">▶ ${esc(t('home.continue'))}</a></div>
  ${dashboardHtml()}
  <div class="grid grid-2 viz-grid-2">${dailyCard()}${statesCard()}${activityCards()}</div>
  ${calendarCard()}
  ${listCard()}
  <p class="muted small">${esc(t('progress.definitions'))}</p>`;
  drawList();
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
    const tab = e.target.closest('[data-tab]');
    if (tab) {
      ui.tab = tab.dataset.tab; ui.limit = PAGE;
      el.querySelectorAll('[data-tab]').forEach(b => { const on = b.dataset.tab === ui.tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
      drawList();
      return;
    }
    if (e.target.closest('#p-more')) { ui.limit += PAGE; drawList(); return; }
    const row = e.target.closest('.prow');
    if (row) openDrawer(+row.dataset.id);
  });
  let timer = null;
  el.addEventListener('input', e => {
    if (e.target.id !== 'p-q') return;
    clearTimeout(timer);
    timer = setTimeout(() => { ui.q = e.target.value; ui.limit = PAGE; drawList(); }, 150);
  });
  el.addEventListener('change', e => {
    const map = { 'p-sort': 'sort', 'p-level': 'level', 'p-pos': 'pos' };
    if (!map[e.target.id]) return;
    ui[map[e.target.id]] = e.target.value; ui.limit = PAGE;
    drawList();
  });
  cleanup.push(() => clearTimeout(timer));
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
  ui = { period: 30, group: 'week', tab: 'due', q: '', sort: 'rank', level: '', pos: '', limit: PAGE, drawerClose: null, focus: null };
  el = document.createElement('div');
  el.className = 'progress-page';
  root.innerHTML = '';
  root.appendChild(el);
  draw();
  bind();
  // A new rating on this device (e.g. in another tab) refreshes the lists.
  cleanup.push(progress.onChange(() => { if (el) drawList(); }));
}

export function destroy() {
  renderSeq++;
  closeDrawer();
  cleanup.forEach(fn => { try { fn(); } catch (e) { /* ignore */ } });
  cleanup = [];
  el = null;
  ui = null;
  stats = null;
}

