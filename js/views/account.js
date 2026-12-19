// «Я → Акаунт»: profile settings stored in public.profiles. Session 11b simplification: name,
// new words per day, translation language and leaderboard visibility. Interface language and
// theme are the header buttons; daily goal, time zone and corpus keep their stored values
// (time zone is set from the browser at sign-up, the corpus is always «Усі слова»).
import { getState, loadProfile, updateProfile, signOut } from '../core/auth.js';
import { t, getLang } from '../core/i18n.js';
import { esc, showMsg, busy, toast } from '../core/dom.js';
import { errorText } from '../core/errors.js';
import { meTabs } from './ui.js';

function opt(value, label, selected) {
  return `<option value="${esc(value)}"${String(value) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`;
}

export async function render({ root, navigate }) {
  const st = getState();
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  const p = await loadProfile();
  if (!p) {
    root.innerHTML = `<div class="auth-wrap"><div class="card auth-card"><h1>${esc(t('account.title'))}</h1>
      <div class="msg msg-error" role="alert">${esc(t('account.noProfile'))} ${esc(st.profileError ? errorText(st.profileError) : '')}</div>
      <button class="btn" id="acc-logout">${esc(t('auth.logout'))}</button></div></div>`;
    root.querySelector('#acc-logout').addEventListener('click', async () => { await signOut(); navigate('#login', { replace: true }); });
    return;
  }

  const created = new Date(p.created_at).toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'uk-UA');
  root.innerHTML = `
  ${meTabs('account')}
  <div class="page-head"><div>
    <h1>${esc(t('account.title'))}</h1>
    <div class="muted">${esc(st.user.email || '')} · ${esc(t('account.since', { date: created }))}${p.role === 'admin' ? ' · ' + esc(t('account.roleAdmin')) : ''}</div>
  </div><div class="row"><button class="btn" id="acc-logout">${esc(t('auth.logout'))}</button></div></div>
  ${p.status !== 'active' ? `<div class="msg msg-error" role="alert">${esc(t('account.deactivated'))}</div>` : ''}
  <form class="card account-form" id="acc-form" novalidate>
    <div class="msg" id="acc-msg" hidden></div>
    <div class="form-grid">
      <label class="field span2">${esc(t('auth.displayName'))}
        <input type="text" name="display_name" maxlength="40" required value="${esc(p.display_name)}">
        <span class="hint">${esc(t('account.displayNameHint'))}</span>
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
      <div class="span4">
        <label class="check"><input type="checkbox" name="leaderboard_visible"${p.leaderboard_visible ? ' checked' : ''}>
          <span>${esc(t('auth.register.leaderboard'))}</span></label>
        <p class="hint">${esc(t('auth.register.leaderboardHint'))}</p>
      </div>
    </div>
    <div class="row"><button class="btn primary" type="submit">${esc(t('common.save'))}</button></div>
  </form>`;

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
    if (!displayName || displayName.length > 40) { showMsg(msg, 'error', t('account.err.displayName')); form.display_name.focus(); return; }
    if (!Number.isInteger(dailyNew) || dailyNew < 5 || dailyNew > 50) { showMsg(msg, 'error', t('account.err.dailyNew')); form.daily_new_limit.focus(); return; }
    const patch = {
      display_name: displayName,
      translation_language: form.translation_language.value,
      daily_new_limit: dailyNew,
      leaderboard_visible: form.leaderboard_visible.checked,
    };
    await busy(form, async () => {
      try {
        await updateProfile(patch);
        showMsg(msg, 'ok', t('account.saved'));
      } catch (err) {
        showMsg(msg, 'error', errorText(err));
      }
    });
  });
}
