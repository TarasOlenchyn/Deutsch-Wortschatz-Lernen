// Account page: profile settings stored in public.profiles.
import { getState, loadProfile, updateProfile, signOut } from '../core/auth.js';
import { t, setLang, getLang } from '../core/i18n.js';
import { esc, showMsg, busy, toast } from '../core/dom.js';
import { errorText } from '../core/errors.js';
import { supabase } from '../core/supabase.js';
import { corpusLabel } from './settings.js';

const CORPORA = [5000, 7000, 10000, 15000, 20000];

async function corpusCounts() {
  if (navigator.onLine === false) return null;
  const { data, error } = await supabase.rpc('get_corpus_counts');
  if (error) { console.warn('get_corpus_counts', error); return null; }
  return data;
}

function corpusTable(counts) {
  if (!counts || !counts.length) return '';
  const fmt = n => Number(n || 0).toLocaleString();
  const rows = counts.map(r => `<tr><td>${esc(r.corpus_size ? t('corpus.top', { n: r.corpus_size.toLocaleString() }) : t('corpus.all'))}</td>
    <td>${fmt(r.total)}</td><td>${fmt(r.studied)}</td><td>${fmt(r.learning)}</td><td>${fmt(r.learned)}</td><td>${fmt(r.unstudied)}</td></tr>`).join('');
  return `<div class="table-wrap"><table class="stats corpus-table"><thead><tr><th>${esc(t('corpus.label'))}</th>
    <th>${esc(t('corpus.col.total'))}</th><th>${esc(t('corpus.col.studied'))}</th><th>${esc(t('corpus.col.learning'))}</th>
    <th>${esc(t('corpus.col.learned'))}</th><th>${esc(t('corpus.col.unstudied'))}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function timeZones(current) {
  let list = [];
  try { list = Intl.supportedValuesOf('timeZone'); } catch (e) { /* older browser */ }
  const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (const z of [current, browser, 'Europe/Berlin', 'Europe/Kyiv', 'UTC']) if (z && !list.includes(z)) list.push(z);
  return list.sort();
}

function opt(value, label, selected) {
  return `<option value="${esc(value)}"${String(value) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`;
}

export async function render({ root, navigate }) {
  const st = getState();
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  const [p, counts] = await Promise.all([loadProfile(), corpusCounts()]);
  if (!p) {
    root.innerHTML = `<div class="auth-wrap"><div class="card auth-card"><h1>${esc(t('account.title'))}</h1>
      <div class="msg msg-error" role="alert">${esc(t('account.noProfile'))} ${esc(st.profileError ? errorText(st.profileError) : '')}</div>
      <button class="btn" id="acc-logout">${esc(t('auth.logout'))}</button></div></div>`;
    root.querySelector('#acc-logout').addEventListener('click', async () => { await signOut(); navigate('#login', { replace: true }); });
    return;
  }

  const created = new Date(p.created_at).toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'uk-UA');
  root.innerHTML = `
  <div class="page-head"><div>
    <h1>${esc(t('account.title'))}</h1>
    <div class="muted">${esc(st.user.email || '')} · ${esc(t('account.since', { date: created }))}${p.role === 'admin' ? ' · ' + esc(t('account.roleAdmin')) : ''}</div>
  </div><div class="row"><a class="btn" href="#settings">⚙️ ${esc(t('account.deviceSettings'))}</a>
    <button class="btn" id="acc-logout">${esc(t('auth.logout'))}</button></div></div>
  ${p.status !== 'active' ? `<div class="msg msg-error" role="alert">${esc(t('account.deactivated'))}</div>` : ''}
  <form class="card account-form" id="acc-form" novalidate>
    <div class="msg" id="acc-msg" hidden></div>
    <div class="form-grid">
      <label class="field span2">${esc(t('auth.displayName'))}
        <input type="text" name="display_name" maxlength="40" required value="${esc(p.display_name)}">
        <span class="hint">${esc(t('account.displayNameHint'))}</span>
      </label>
      <label class="field">${esc(t('account.uiLanguage'))}
        <select name="ui_language">${opt('uk', 'Українська', p.ui_language)}${opt('en', 'English', p.ui_language)}</select>
      </label>
      <label class="field">${esc(t('account.translationLanguage'))}
        <select name="translation_language">
          ${opt('uk', t('account.tr.uk'), p.translation_language)}${opt('en', t('account.tr.en'), p.translation_language)}${opt('both', t('account.tr.both'), p.translation_language)}
        </select>
      </label>
      <label class="field">${esc(t('account.dailyNew'))}
        <input type="number" name="daily_new_limit" min="5" max="50" step="1" required value="${esc(p.daily_new_limit)}">
        <span class="hint">${esc(t('account.dailyNewHint'))}</span>
      </label>
      <label class="field">${esc(t('account.dailyGoal'))}
        <input type="number" name="daily_goal" min="5" max="500" step="1" required value="${esc(p.daily_goal)}">
        <span class="hint">${esc(t('account.dailyGoalHint'))}</span>
      </label>
      <label class="field span2">${esc(t('corpus.label'))}
        <select name="corpus_size">${CORPORA.map(n => opt(n, corpusLabel(n, counts), p.corpus_size)).join('')}${opt('all', corpusLabel(null, counts), p.corpus_size == null ? 'all' : '')}</select>
        <span class="hint">${esc(t('corpus.hint'))}</span>
      </label>
      <label class="field span2">${esc(t('account.tz'))}
        <select name="tz">${timeZones(p.tz).map(z => opt(z, z.replace(/_/g, ' '), p.tz)).join('')}</select>
        <span class="hint">${esc(t('account.tzHint'))}</span>
      </label>
      <div class="span4">
        <label class="check"><input type="checkbox" name="leaderboard_visible"${p.leaderboard_visible ? ' checked' : ''}>
          <span>${esc(t('auth.register.leaderboard'))}</span></label>
        <p class="hint">${esc(t('auth.register.leaderboardHint'))}</p>
      </div>
    </div>
    <div class="row"><button class="btn primary" type="submit">${esc(t('common.save'))}</button></div>
  </form>
  ${counts ? `<div class="card"><h2>${esc(t('corpus.tableTitle'))}</h2>${corpusTable(counts)}</div>` : ''}`;

  root.querySelector('#acc-logout').addEventListener('click', async () => {
    await signOut();
    toast(t('auth.logout.done'));
    navigate('#login', { replace: true });
  });

  const form = root.querySelector('#acc-form');
  const msg = root.querySelector('#acc-msg');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const displayName = form.display_name.value.trim();
    const dailyNew = Number(form.daily_new_limit.value);
    const dailyGoal = Number(form.daily_goal.value);
    if (!displayName || displayName.length > 40) { showMsg(msg, 'error', t('account.err.displayName')); form.display_name.focus(); return; }
    if (!Number.isInteger(dailyNew) || dailyNew < 5 || dailyNew > 50) { showMsg(msg, 'error', t('account.err.dailyNew')); form.daily_new_limit.focus(); return; }
    if (!Number.isInteger(dailyGoal) || dailyGoal < 5 || dailyGoal > 500) { showMsg(msg, 'error', t('account.err.dailyGoal')); form.daily_goal.focus(); return; }
    const patch = {
      display_name: displayName,
      ui_language: form.ui_language.value,
      translation_language: form.translation_language.value,
      daily_new_limit: dailyNew,
      daily_goal: dailyGoal,
      tz: form.tz.value,
      corpus_size: form.corpus_size.value === 'all' ? null : Number(form.corpus_size.value),
      leaderboard_visible: form.leaderboard_visible.checked,
    };
    await busy(form, async () => {
      try {
        const saved = await updateProfile(patch);
        if (saved.ui_language !== getLang()) {
          await setLang(saved.ui_language); // re-renders this page in the new language
          toast(t('account.saved'));
          return;
        }
        showMsg(msg, 'ok', t('account.saved'));
      } catch (err) {
        showMsg(msg, 'error', errorText(err));
      }
    });
  });
}
