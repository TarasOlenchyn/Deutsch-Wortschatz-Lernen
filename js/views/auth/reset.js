// New password after a recovery link (?token_hash=…&type=recovery → verifyOtp → session).
import { supabase } from '../../core/supabase.js';
import { getState } from '../../core/auth.js';
import { t } from '../../core/i18n.js';
import { esc, showMsg, busy, toast } from '../../core/dom.js';
import { errorText } from '../../core/errors.js';
import { MIN_PASSWORD } from './register.js';

export function render({ root, navigate }) {
  if (!getState().session) {
    root.innerHTML = `
    <div class="auth-wrap"><div class="card auth-card">
      <h1>${esc(t('auth.reset.title'))}</h1>
      <p>${esc(t('auth.reset.noSession'))}</p>
      <a class="btn primary" href="#forgot">${esc(t('auth.forgot.title'))}</a>
    </div></div>`;
    return;
  }
  root.innerHTML = `
  <div class="auth-wrap">
    <form class="card auth-card" id="rs-form" novalidate>
      <h1>${esc(t('auth.reset.title'))}</h1>
      <p class="muted">${esc(t('auth.reset.intro', { email: getState().user.email || '' }))}</p>
      <div class="msg" id="rs-msg" hidden></div>
      <label class="field">${esc(t('auth.newPassword'))}
        <input type="password" name="password" autocomplete="new-password" required minlength="${MIN_PASSWORD}">
        <span class="hint">${esc(t('auth.passwordHint', { n: MIN_PASSWORD }))}</span>
      </label>
      <label class="field">${esc(t('auth.passwordRepeat'))}
        <input type="password" name="password2" autocomplete="new-password" required>
      </label>
      <button class="btn primary big" type="submit">${esc(t('auth.reset.submit'))}</button>
    </form>
  </div>`;
  const form = root.querySelector('#rs-form');
  const msg = root.querySelector('#rs-msg');
  form.password.focus();
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const password = form.password.value;
    if (password.length < MIN_PASSWORD) { showMsg(msg, 'error', t('auth.err.passwordShort', { n: MIN_PASSWORD })); return; }
    if (password !== form.password2.value) { showMsg(msg, 'error', t('auth.err.passwordMismatch')); return; }
    await busy(form, async () => {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) { showMsg(msg, 'error', errorText(error)); return; }
      toast(t('auth.reset.done'));
      navigate('#account', { replace: true });
    });
  });
}
