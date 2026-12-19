import { supabase, appUrl } from '../../core/supabase.js';
import { t } from '../../core/i18n.js';
import { esc, showMsg, busy, takeFlash, toast } from '../../core/dom.js';
import { errorText } from '../../core/errors.js';
import { SIGNUP_OPEN } from './register.js';

export function render({ root, arg, navigate }) {
  root.innerHTML = `
  <div class="auth-wrap">
    <form class="card auth-card" id="login-form" novalidate>
      <h1>${esc(t('auth.login.title'))}</h1>
      <div class="msg" id="login-msg" hidden></div>
      <label class="field">${esc(t('auth.email'))}
        <input type="email" name="email" autocomplete="email" required inputmode="email">
      </label>
      <label class="field">${esc(t('auth.password'))}
        <input type="password" name="password" autocomplete="current-password" required>
      </label>
      <button class="btn primary big" type="submit">${esc(t('auth.login.submit'))}</button>
      <button class="btn" type="button" id="login-resend" hidden>${esc(t('auth.resend'))}</button>
      <div class="auth-links">
        <a href="#forgot">${esc(t('auth.login.forgot'))}</a>
        ${SIGNUP_OPEN ? `<span>${esc(t('auth.login.noAccount'))} <a href="#register">${esc(t('auth.register.link'))}</a></span>` : `<a href="#learn">${esc(t('auth.learnWithout'))}</a>`}
      </div>
    </form>
  </div>`;

  const form = root.querySelector('#login-form');
  const msg = root.querySelector('#login-msg');
  const resend = root.querySelector('#login-resend');
  const flash = takeFlash();
  if (flash) showMsg(msg, flash.kind, flash.text);
  form.email.focus();

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const email = form.email.value.trim();
    const password = form.password.value;
    resend.hidden = true;
    if (!email || !password) { showMsg(msg, 'error', t('auth.err.fillAll')); return; }
    await busy(form, async () => {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        showMsg(msg, 'error', errorText(error));
        if (error.code === 'email_not_confirmed' || /not confirmed/i.test(error.message || '')) resend.hidden = false;
        return;
      }
      showMsg(msg);
      toast(t('auth.login.done'));
      navigate('#' + (arg || 'account'), { replace: true });
    });
  });

  resend.addEventListener('click', async () => {
    const email = form.email.value.trim();
    if (!email) return;
    await busy(form, async () => {
      const { error } = await supabase.auth.resend({ type: 'signup', email, options: { emailRedirectTo: appUrl() } });
      showMsg(msg, error ? 'error' : 'ok', error ? errorText(error) : t('auth.resent', { email }));
      if (!error) resend.hidden = true;
    });
  });
}
