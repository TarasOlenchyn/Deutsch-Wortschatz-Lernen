// Admin → one user (#admin/user/<id>), session 7: account, statistics, ranking, daily
// chart, cards, rating history and the admin audit history, plus the two actions
// (activate / deactivate, grant / revoke admin). Data: admin_user_detail(); actions:
// admin_set_status() / admin_set_role(). The database refuses actions on oneself (DW001)
// and anything that would leave no active admin (DW002); the UI only explains it.
import { supabase } from '../core/supabase.js';
import { t } from '../core/i18n.js';
import { esc, toast, openDialog, showMsg, busy } from '../core/dom.js';
import { errorText } from '../core/errors.js';
import { columnChart, bindTips } from '../views/charts.js';
import { adminNav } from './nav.js';
import { num, pctText, dateText, dateTimeText, agoText, corpusText, roleChip, statusChip, tile, errBox, auditChange } from './common.js';

const RATING_KEYS = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' };
const STATE_KEYS = { 0: 'new', 1: 'learning', 2: 'review', 3: 'relearning' };
const TABS = ['all', 'due', 'learning', 'review', 'learned'];

let S = null;

export async function render({ root, arg }) {
  const id = String(arg || '').split('/')[1] || '';
  S = { root, id, data: null, tab: 'all', period: 30 };
  root.innerHTML = `${adminNav('users')}<div id="ud-body"><div class="loading">${esc(t('common.loading'))}</div></div>`;
  await load();
}

async function load() {
  const my = S;
  const { data, error } = await supabase.rpc('admin_user_detail', { p_user: my.id, p_days: 90 });
  if (my !== S || !my.root.isConnected) return;
  const body = my.root.querySelector('#ud-body');
  if (error) { body.innerHTML = `<p><a href="#admin/users">← ${esc(t('au.back'))}</a></p>${errBox(error)}`; return; }
  my.data = data;
  paint();
}

function cardStatus(c) {
  if (c.state === 2) return c.stability >= 21 ? 'learned' : 'review';
  return c.state === 0 ? 'new' : 'learning';
}

function paint() {
  const { account: a, stats: s, ranking: rk } = S.data;
  const body = S.root.querySelector('#ud-body');
  body.innerHTML = `
  <p><a href="#admin/users">← ${esc(t('au.back'))}</a></p>
  <div class="page-head"><div>
    <h1>${esc(a.display_name)} ${a.is_self ? `<span class="chip">${esc(t('au.you'))}</span>` : ''}</h1>
    <div class="row au-head-chips">${roleChip(a.role)} ${statusChip(a.status)}
      <span class="muted">${esc(a.email || '—')}${a.confirmed ? '' : ' · ' + esc(t('au.unconfirmed'))}</span></div>
  </div></div>
  ${actionsCard(a)}
  <div class="card ud-account"><h3>${esc(t('au.d.account'))}</h3><dl class="ud-dl">
    ${dl(t('admin.col.created'), dateTimeText(a.created_at))}
    ${dl(t('au.col.lastLogin'), a.last_sign_in_at ? dateTimeText(a.last_sign_in_at) + ' (' + agoText(a.last_sign_in_at) + ')' : t('au.never'))}
    ${dl(t('au.col.lastActivity'), s.last_activity ? dateTimeText(s.last_activity) + ' (' + agoText(s.last_activity) + ')' : t('au.never'))}
    ${dl(t('au.col.corpus'), corpusText(a.corpus_size))}
    ${dl(t('au.d.limits'), t('au.d.limitsVal', { n: num(a.daily_new_limit), g: num(a.daily_goal) }))}
    ${dl(t('au.d.langs'), t('au.d.langsVal', { ui: a.ui_language, tr: a.translation_language }))}
    ${dl(t('au.d.tz'), a.tz)}
    ${dl(t('admin.col.board'), a.leaderboard_visible ? t('au.d.visible') : t('au.hidden'))}
    ${dl(t('au.d.migrated'), a.local_migrated_at ? dateTimeText(a.local_migrated_at) + ' · ' + t('au.d.migratedCards', { n: num(s.migrated) }) : '—')}
    ${dl('ID', a.id, 'mono')}
  </dl></div>
  <h2 class="ud-h2">${esc(t('au.d.stats'))}</h2>
  <div class="stat-tiles">
    ${tile(num(s.corpus_studied) + ' / ' + num(s.corpus_total), t('au.d.inCorpus'), t('au.d.inCorpusHint', { l: num(s.corpus_learned) }))}
    ${tile(num(s.studied), t('progress.tile.studied'), s.migrated ? t('au.d.migratedCards', { n: num(s.migrated) }) : '')}
    ${tile(num(s.learned), t('progress.tile.learned'), t('progress.tile.learnedHint'))}
    ${tile(num(s.learning + s.review), t('progress.tile.learning'), t('progress.tile.learningHint', { l: num(s.learning), r: num(s.review) }))}
    ${tile(num(s.due_today), t('progress.tile.dueToday'), s.learning_now ? t('progress.tile.learningNow', { n: num(s.learning_now) }) : '')}
    ${tile(num(s.overdue), t('progress.tile.overdue'))}
    ${tile(pctText(s.accuracy), t('progress.tile.accuracy'), s.typed_accuracy == null ? t('progress.tile.accuracyHint') : t('progress.tile.typedAccuracy', { p: s.typed_accuracy }))}
    ${tile(num(s.reviews_total), t('progress.tile.reviews'), t('progress.tile.activeDays', { n: num(s.active_days) }))}
    ${tile(num(s.streak), t('progress.tile.streak'), t('progress.tile.streakBest', { n: num(s.streak_best) }))}
    ${tile(num(s.today) + ' / ' + num(a.daily_goal), t('progress.tile.today'))}
  </div>
  <h2 class="ud-h2">${esc(t('au.d.ranking'))}</h2>
  <div class="stat-tiles ud-rank">
    ${['week', 'month', 'all'].map(p => tile(rk[p].pos == null ? '—' : '#' + num(rk[p].pos),
      t('lb.period.' + p), t('au.d.rankHint', { p: num(rk[p].points), n: num(rk[p].ranked) }))).join('')}
    ${tile(num(s.points), t('au.col.points'), t('au.d.pointsHint'))}
  </div>
  <p class="muted small">${esc(rankNote(a))}</p>
  <div id="ud-chart"></div>
  <div class="card"><div class="row viz-head"><h3>${esc(t('au.d.words'))}</h3><span class="spacer"></span>
    <div class="seg" id="ud-tabs">${TABS.map(k => `<button type="button" data-tab="${k}" class="${k === S.tab ? 'on' : ''}" aria-pressed="${k === S.tab}">${esc(t('au.tab.' + k))} (${num(tabRows(k).length)})</button>`).join('')}</div></div>
    <p class="muted small">${esc(t('au.d.wordsNote', { n: num(S.data.words.length), total: num(s.studied) }))}</p>
    <div id="ud-words"></div></div>
  <div class="card"><h3>${esc(t('au.d.history'))}</h3>
    <p class="muted small">${esc(t('au.d.historyNote', { n: num(S.data.history.length) }))}</p>${historyHtml()}</div>
  <div class="card"><h3>${esc(t('au.d.audit'))}</h3>${auditHtml()}</div>`;

  paintChart();
  paintWords();
  body.querySelector('#ud-tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    S.tab = b.dataset.tab;
    body.querySelectorAll('#ud-tabs button').forEach(x => { const on = x.dataset.tab === S.tab; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
    paintWords();
  });
  body.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => confirmAction(b.dataset.act)));
}

function dl(label, value, cls = '') {
  return `<div><dt>${esc(label)}</dt><dd class="${cls}">${esc(value)}</dd></div>`;
}

function rankNote(a) {
  if (a.status !== 'active') return t('au.d.rankDeactivated');
  if (!a.leaderboard_visible) return t('au.d.rankHidden');
  return t('au.d.rankDef');
}

function actionsCard(a) {
  const st = a.status === 'active'
    ? `<button class="btn bad" type="button" data-act="deactivate"${a.is_self ? ' disabled' : ''}>${esc(t('au.act.deactivate'))}</button>`
    : `<button class="btn ok" type="button" data-act="activate"${a.is_self ? ' disabled' : ''}>${esc(t('au.act.activate'))}</button>`;
  const rl = a.role === 'admin'
    ? `<button class="btn" type="button" data-act="revoke"${a.is_self ? ' disabled' : ''}>${esc(t('au.act.revoke'))}</button>`
    : `<button class="btn" type="button" data-act="grant"${a.is_self ? ' disabled' : ''}>${esc(t('au.act.grant'))}</button>`;
  return `<div class="card ud-actions"><h3>${esc(t('au.d.actions'))}</h3><div class="row">${st}${rl}</div>
    <p class="muted small">${esc(a.is_self ? t('au.d.selfNote') : t('au.d.actionsNote'))}</p></div>`;
}

const ACTIONS = {
  deactivate: { rpc: 'admin_set_status', args: { p_status: 'deactivated' }, cls: 'bad' },
  activate:   { rpc: 'admin_set_status', args: { p_status: 'active' }, cls: 'ok' },
  grant:      { rpc: 'admin_set_role', args: { p_role: 'admin' }, cls: 'primary' },
  revoke:     { rpc: 'admin_set_role', args: { p_role: 'user' }, cls: 'bad' },
};

function confirmAction(kind) {
  const act = ACTIONS[kind];
  const a = S.data.account;
  const dlg = openDialog(`
    <div class="wd-head"><div><h2>${esc(t('au.confirm.' + kind + '.title'))}</h2>
      <div class="muted">${esc(a.display_name)} · ${esc(a.email || '')}</div></div>
      <button class="icon-btn wd-close" type="button" data-dlg-close aria-label="${esc(t('common.close'))}">✕</button></div>
    <form id="ud-form" class="account-form" novalidate>
      <p>${esc(t('au.confirm.' + kind + '.text'))}</p>
      <label class="field"><span>${esc(t('au.confirm.reason'))}</span>
        <textarea name="reason" rows="2" maxlength="300"></textarea></label>
      <div class="msg" id="ud-msg" hidden></div>
      <div class="row"><button class="btn ${act.cls}" type="submit">${esc(t('au.confirm.' + kind + '.btn'))}</button>
        <button class="btn ghost" type="button" data-dlg-close>${esc(t('common.cancel'))}</button></div>
    </form>`, { label: t('au.confirm.' + kind + '.title') });
  const form = dlg.querySelector('#ud-form');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const reason = String(new FormData(form).get('reason') || '').trim();
    await busy(form, async () => {
      const { data, error } = await supabase.rpc(act.rpc, { p_user: a.id, ...act.args, p_reason: reason || null });
      if (error) { showMsg(dlg.querySelector('#ud-msg'), 'error', errorText(error)); return; }
      dlg.close();
      toast(data && data.changed ? t('au.done') : t('au.unchanged'));
      await load();
    });
  });
}

function paintChart() {
  const d = S.data;
  const byDate = new Map(d.daily.map(x => [x.date, x]));
  const days = [];
  const end = new Date(d.today + 'T12:00:00');
  for (let i = S.period - 1; i >= 0; i--) {
    const dt = new Date(end); dt.setDate(end.getDate() - i);
    const key = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
    const x = byDate.get(key) || { reviews: 0, correct: 0, again: 0, new_cards: 0, goal: false };
    days.push({ key, ...x });
  }
  const items = days.map(p => ({
    label: p.key.slice(8, 10) + '.' + p.key.slice(5, 7),
    values: [p.correct, p.again],
    tip: `${dateText(p.key)}: ${t('progress.tip.reviews', { n: p.reviews, c: p.correct, a: p.again })}${p.goal ? ' · ' + t('progress.goalMark') : ''}`,
  }));
  const box = S.root.querySelector('#ud-chart');
  box.innerHTML = `<div class="card viz-card"><div class="row viz-head"><h3>${esc(t('progress.chart.daily'))}</h3><span class="spacer"></span>
    <div class="seg" id="ud-period">${[30, 90].map(v => `<button type="button" data-v="${v}" class="${v === S.period ? 'on' : ''}" aria-pressed="${v === S.period}">${esc(t('progress.days', { n: v }))}</button>`).join('')}</div></div>
    <div class="viz-legend"><span><i class="viz-key viz-s1"></i>${esc(t('progress.series.correct'))}</span><span><i class="viz-key viz-s2"></i>${esc(t('progress.series.again'))}</span></div>
    ${columnChart({ items, series: [{ cls: 'viz-s1' }, { cls: 'viz-s2' }], ref: { value: d.account.daily_goal, label: t('progress.goalLine', { n: d.account.daily_goal }) }, ariaLabel: t('progress.chart.daily') })}
    <details class="viz-table"><summary>${esc(t('progress.table'))}</summary><div class="table-wrap"><table class="stats">
      <thead><tr><th>${esc(t('progress.col.date'))}</th><th>${esc(t('progress.col.reviews'))}</th><th>${esc(t('progress.series.correct'))}</th><th>${esc(t('progress.series.again'))}</th><th>${esc(t('progress.col.new'))}</th></tr></thead>
      <tbody>${days.slice().reverse().filter(p => p.reviews).map(p => `<tr><td>${esc(dateText(p.key))}</td><td>${p.reviews}</td><td>${p.correct}</td><td>${p.again}</td><td>${p.new_cards}</td></tr>`).join('') || `<tr><td colspan="5" class="muted">${esc(t('au.d.noActivity'))}</td></tr>`}</tbody></table></div></details>
  </div>`;
  bindTips(box);
  box.querySelector('#ud-period').addEventListener('click', e => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    S.period = Number(b.dataset.v);
    paintChart();
  });
}

function tabRows(k) {
  const words = S.data.words;
  const endOfDay = new Date(S.data.today + 'T23:59:59');
  if (k === 'all') return words;
  if (k === 'due') return words.filter(c => c.state === 2 && new Date(c.due) <= endOfDay);
  return words.filter(c => cardStatus(c) === k);
}

function wordText(c) {
  return (c.article ? c.article + ' ' : '') + (c.lemma || '№ ' + c.vocab_id);
}

function paintWords() {
  const rows = tabRows(S.tab);
  const box = S.root.querySelector('#ud-words');
  if (!rows.length) { box.innerHTML = `<div class="empty">${esc(t('au.d.noWords'))}</div>`; return; }
  box.innerHTML = `<div class="table-wrap"><table class="stats admin-table">
    <thead><tr><th>${esc(t('av.col.word'))}</th><th>${esc(t('vocab.f.uk'))}</th><th>${esc(t('progress.drawer.state'))}</th>
      <th class="num">${esc(t('au.d.stability'))}</th><th>${esc(t('au.d.due'))}</th><th class="num">${esc(t('au.d.reps'))}</th>
      <th class="num">${esc(t('au.d.lapses'))}</th><th>${esc(t('au.d.lastReview'))}</th></tr></thead>
    <tbody>${rows.map(c => `<tr>
      <td lang="de">${esc(wordText(c))}${c.source === 'migration' ? ` <span class="chip" title="${esc(t('au.d.migrated'))}">↥</span>` : ''}</td>
      <td>${esc(c.uk || '')}</td>
      <td>${esc(t('progress.state.' + cardStatus(c)))} <span class="muted small">(${esc(t('progress.fsrsState.' + STATE_KEYS[c.state]))})</span></td>
      <td class="num">${esc(num(c.stability))}</td><td>${esc(dateTimeText(c.due))}</td>
      <td class="num">${esc(num(c.reps))}</td><td class="num">${esc(num(c.lapses))}</td><td>${esc(dateTimeText(c.last_review))}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

function historyHtml() {
  const h = S.data.history;
  if (!h.length) return `<div class="empty">${esc(t('au.d.noActivity'))}</div>`;
  return `<div class="table-wrap"><table class="stats admin-table">
    <thead><tr><th>${esc(t('progress.col.date'))}</th><th>${esc(t('av.col.word'))}</th><th>${esc(t('au.d.rating'))}</th>
      <th>${esc(t('au.d.answer'))}</th><th>${esc(t('au.d.interval'))}</th><th>${esc(t('progress.drawer.state'))}</th></tr></thead>
    <tbody>${h.map(r => `<tr>
      <td>${esc(dateTimeText(r.reviewed_at))}</td>
      <td lang="de">${esc(wordText(r))}</td>
      <td><span class="rate-tag rate-${RATING_KEYS[r.rating]}">${esc(t('learn.rate.' + RATING_KEYS[r.rating]))}</span></td>
      <td>${r.typed_answer ? esc(r.typed_answer) + ' ' + (r.was_correct ? '✓' : '✗') : `<span class="muted">${esc(t('au.d.mode.' + r.answer_mode))}</span>`}</td>
      <td>${esc(t('au.d.days', { n: num(r.scheduled_days) }))}</td>
      <td class="muted small">${esc(t('progress.fsrsState.' + STATE_KEYS[r.state_before]))} → ${esc(t('progress.fsrsState.' + STATE_KEYS[r.state_after]))}${r.was_due || r.state_before === 0 ? '' : ' · ' + esc(t('progress.drawer.notDue'))}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

function auditHtml() {
  const rows = S.data.audit;
  if (!rows.length) return `<div class="empty">${esc(t('au.audit.none'))}</div>`;
  return `<div class="table-wrap"><table class="stats admin-table">
    <thead><tr><th>${esc(t('au.audit.at'))}</th><th>${esc(t('au.audit.change'))}</th><th>${esc(t('au.audit.actor'))}</th><th>${esc(t('au.confirm.reason'))}</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${esc(dateTimeText(r.at))}</td><td>${esc(auditChange(r))}</td>
      <td>${r.actor_id ? `<a href="#admin/user/${esc(r.actor_id)}">${esc(r.actor_name || '—')}</a>` : `<span class="muted">${esc(t('au.audit.deleted'))}</span>`}</td>
      <td>${esc((r.details && r.details.reason) || '—')}</td></tr>`).join('')}</tbody></table></div>`;
}
