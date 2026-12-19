import { supabase, appUrl } from '../../core/supabase.js';
import { t, getLang } from '../../core/i18n.js';
import { esc, showMsg, busy } from '../../core/dom.js';
import { errorText } from '../../core/errors.js';

export const MIN_PASSWORD = 8;
/**
 * Temporary (Taras, 2026-12-19: «додай змогу для нових відвідувачів вчити слова без реєстрації,
 * це тимчасово поки не налаштуємо розсилку мейлів»): without custom SMTP Supabase sends no
 * confirmation e-mail to new addresses, so sign-up would be a dead end. While false, #register
 * shows «learn without an account» instead of the form and the sign-up links are hidden.
 * Sign-in for existing accounts is unchanged. Set to true once SMTP works.
 */
export const SIGNUP_OPEN = false;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function render({ root, navigate }) {
  if (!SIGNUP_OPEN) {
    root.innerHTML = `<div class="auth-wrap"><div class="card auth-card">
      <h1>${esc(t('auth.register.title'))}</h1>
      <p>${esc(t('auth.signupClosed'))}</p>
      <a class="btn primary big" href="#learn">▶ ${esc(t('nav.learn'))}</a>
      <div class="auth-links"><span>${esc(t('auth.register.haveAccount'))} <a href="#login">${esc(t('auth.login.link'))}</a></span></div>
    </div></div>`;
    return;
  }
  root.innerHTML = `
  <div class="auth-wrap">
    <form class="card auth-card" id="reg-form" novalidate>
      <h1>${esc(t('auth.register.title'))}</h1>
      <div class="msg" id="reg-msg" hidden></div>
      <label class="field">${esc(t('auth.displayName'))}
        <input type="text" name="display_name" maxlength="40" autocomplete="nickname">
        <span class="hint">${esc(t('auth.displayNameHint'))}</span>
      </label>
      <label class="field">${esc(t('auth.email'))}
        <input type="email" name="email" autocomplete="email" required inputmode="email">
      </label>
      <label class="field">${esc(t('auth.password'))}
        <input type="password" name="password" autocomplete="new-password" required minlength="${MIN_PASSWORD}">
        <span class="hint">${esc(t('auth.passwordHint', { n: MIN_PASSWORD }))}</span>
      </label>
      <label class="field">${esc(t('auth.passwordRepeat'))}
        <input type="password" name="password2" autocomplete="new-password" required>
      </label>
      <label class="check">
        <input type="checkbox" name="leaderboard_visible" checked>
        <span>${esc(t('auth.register.leaderboard'))}</span>
      </label>
      <p class="hint">${esc(t('auth.register.leaderboardHint'))}</p>
      <button class="btn primary big" type="submit">${esc(t('auth.register.submit'))}</button>
      <div class="auth-links">
        <span>${esc(t('auth.register.haveAccount'))} <a href="#login">${esc(t('auth.login.link'))}</a></span>
      </div>
    </form>
  </div>`;

  const form = root.querySelector('#reg-form');
  const msg = root.querySelector('#reg-msg');
  form.display_name.focus();

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const displayName = form.display_name.value.trim();
    const email = form.email.value.trim();
    const password = form.password.value;
    if (!EMAIL_RE.test(email)) { showMsg(msg, 'error', t('err.auth.email_address_invalid')); form.email.focus(); return; }
    if (password.length < MIN_PASSWORD) { showMsg(msg, 'error', t('auth.err.passwordShort', { n: MIN_PASSWORD })); form.password.focus(); return; }
    if (password !== form.password2.value) { showMsg(msg, 'error', t('auth.err.passwordMismatch')); form.password2.focus(); return; }

    await busy(form, async () => {
      const data = { leaderboard_visible: form.leaderboard_visible.checked, ui_language: getLang() };
      if (displayName) data.display_name = displayName;
      const { data: res, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: appUrl(), data } });
      if (error) { showMsg(msg, 'error', errorText(error)); return; }
      if (res.session) { navigate('#account', { replace: true }); return; }
      try { sessionStorage.setItem('dwl.pendingEmail', email); } catch (err) { /* ignore */ }
      navigate('#confirm', { replace: true });
    });
  });
}
