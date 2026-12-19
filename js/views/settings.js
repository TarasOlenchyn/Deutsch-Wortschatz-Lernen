// «Я → Налаштування» for learning without an account (session 11b simplification): sign in /
// register, new words per day and the translation language. Interface language and theme are
// the buttons in the header; everything else uses the defaults.
import { t } from '../core/i18n.js';
import { esc, toast } from '../core/dom.js';
import { readSettings, setSetting } from '../core/settings.js';
import { getState } from '../core/auth.js';
import * as progress from '../data/progress.js';
import { opts, meTabs } from './ui.js';
import { SIGNUP_OPEN } from './auth/register.js';

export async function render({ root, navigate }) {
  if (getState().session) { navigate('#account', { replace: true }); return; }
  const s = readSettings();
  const el = document.createElement('div');
  el.innerHTML = `
  ${meTabs('account')}
  <div class="page-head"><div><h1>${esc(t('settings.title'))}</h1></div></div>
  <div class="card settings-signin"><h2>${esc(t('settings.anonTitle'))}</h2>
    <p class="muted">${esc(t(SIGNUP_OPEN ? 'settings.anonText' : 'settings.anonTextClosed'))}</p>
    <div class="row"><a class="btn primary" href="#login">${esc(t('nav.login'))}</a>${SIGNUP_OPEN ? `<a class="btn" href="#register">${esc(t('auth.register.link'))}</a>` : ''}</div></div>
  <div class="card"><div class="form-grid">
    <label class="field span2">${esc(t('account.dailyNew'))}<input type="number" min="5" max="50" id="s-newPerDay" value="${esc(progress.newLimit())}"></label>
    <label class="field span2">${esc(t('account.translationLanguage'))}<select id="s-trLang">${opts([['uk', t('account.tr.uk')], ['en', t('account.tr.en')], ['both', t('account.tr.both')]], s.trLang)}</select></label>
  </div></div>`;
  root.innerHTML = '';
  root.appendChild(el);

  const inp = el.querySelector('#s-newPerDay');
  inp.addEventListener('change', () => {
    const v = Math.round(Number(inp.value));
    if (!Number.isFinite(v) || v < 5 || v > 50) { toast(t('settings.range', { min: 5, max: 50 })); inp.value = readSettings().newPerDay; return; }
    setSetting('newPerDay', v); toast(t('account.saved'));
  });
  el.querySelector('#s-trLang').addEventListener('change', e => { setSetting('trLang', e.target.value); toast(t('account.saved')); });
}
