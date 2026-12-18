// Shown after registration: "check your inbox", with a resend button.
import { supabase, appUrl } from '../../core/supabase.js';
import { t } from '../../core/i18n.js';
import { esc, showMsg } from '../../core/dom.js';
import { errorText } from '../../core/errors.js';

const COOLDOWN = 60;
let timer = null;

export function render({ root }) {
  let email = '';
  try { email = sessionStorage.getItem('dwl.pendingEmail') || ''; } catch (e) { /* ignore */ }
  root.innerHTML = `
  <div class="auth-wrap">
    <div class="card auth-card">
      <h1>${esc(t('auth.confirm.title'))}</h1>
      <p>${email ? esc(t('auth.confirm.sent', { email })) : esc(t('auth.confirm.sentNoEmail'))}</p>
      <p class="muted">${esc(t('auth.confirm.spam'))}</p>
      <div class="msg" id="cf-msg" hidden></div>
      ${email ? `<button class="btn" type="button" id="cf-resend">${esc(t('auth.resend'))}</button>` : ''}
      <div class="auth-links"><a href="#login">${esc(t('auth.login.link'))}</a></div>
    </div>
  </div>`;
  const btn = root.querySelector('#cf-resend');
  const msg = root.querySelector('#cf-msg');
  if (!btn) return;
  const label = btn.textContent;
  const cool = () => {
    let left = COOLDOWN;
    btn.disabled = true;
    clearInterval(timer);
    timer = setInterval(() => {
      left -= 1;
      btn.textContent = `${label} (${left})`;
      if (left <= 0) { clearInterval(timer); btn.disabled = false; btn.textContent = label; }
    }, 1000);
  };
  cool();
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    const { error } = await supabase.auth.resend({ type: 'signup', email, options: { emailRedirectTo: appUrl() } });
    showMsg(msg, error ? 'error' : 'ok', error ? errorText(error) : t('auth.resent', { email }));
    cool();
  });
}

export function destroy() { clearInterval(timer); }
