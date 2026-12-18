import { supabase, appUrl } from '../../core/supabase.js';
import { t } from '../../core/i18n.js';
import { esc, showMsg, busy, takeFlash } from '../../core/dom.js';
import { errorText } from '../../core/errors.js';

export function render({ root }) {
  root.innerHTML = `
  <div class="auth-wrap">
    <form class="card auth-card" id="fg-form" novalidate>
      <h1>${esc(t('auth.forgot.title'))}</h1>
      <p class="muted">${esc(t('auth.forgot.intro'))}</p>
      <div class="msg" id="fg-msg" hidden></div>
      <label class="field">${esc(t('auth.email'))}
        <input type="email" name="email" autocomplete="email" required inputmode="email">
      </label>
      <button class="btn primary big" type="submit">${esc(t('auth.forgot.submit'))}</button>
      <div class="auth-links"><a href="#login">${esc(t('auth.login.link'))}</a></div>
    </form>
  </div>`;
  const form = root.querySelector('#fg-form');
  const msg = root.querySelector('#fg-msg');
  const flash = takeFlash();
  if (flash) showMsg(msg, flash.kind, flash.text);
  form.email.focus();
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const email = form.email.value.trim();
    if (!email) { showMsg(msg, 'error', t('auth.err.fillAll')); return; }
    await busy(form, async () => {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: appUrl() });
      // Same answer whether or not the address exists (no account enumeration).
      showMsg(msg, error ? 'error' : 'ok', error ? errorText(error) : t('auth.forgot.sent', { email }));
    });
  });
}
