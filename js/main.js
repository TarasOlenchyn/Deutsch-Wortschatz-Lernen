// Bootstrap of the new module shell: i18n → email link → auth session → router.
// The legacy js/app.js (classic script) keeps rendering its own routes.
import { initI18n, t, setLang, getLang, onLangChange } from './core/i18n.js';
import { consumeAuthLink, consumeHashError, hashLinkType } from './core/supabase.js';
import { initAuth, getState, onAuthChange, updateProfile, isAdminHint } from './core/auth.js';
import { route, startRouter, refresh, navigate, isShellRoute, parse } from './core/router.js';
import { esc, toast, setFlash } from './core/dom.js';
import { errorText } from './core/errors.js';
import './data/vocab.js'; // also loaded on its own by index.html; same module instance

route('login',    { load: () => import('./views/auth/login.js'), guest: true });
route('register', { load: () => import('./views/auth/register.js'), guest: true });
route('confirm',  { load: () => import('./views/auth/confirm.js') });
route('forgot',   { load: () => import('./views/auth/forgot.js') });
route('reset',    { load: () => import('./views/auth/reset.js') });
route('account',  { load: () => import('./views/account.js'), auth: true });
route('vocab',    { load: () => import('./views/vocab.js') });
route('admin',    { load: arg => (arg.split('/')[0] === 'vocab' ? import('./admin/vocab.js') : import('./admin/users.js')), auth: true, admin: true });

function renderAuthBar() {
  const bar = document.getElementById('authbar');
  if (!bar) return;
  const st = getState();
  const other = getLang() === 'uk' ? 'en' : 'uk';
  const langBtn = `<button class="icon-btn lang-btn" id="lang-toggle" type="button" title="${esc(t('nav.language'))}" aria-label="${esc(t('nav.language'))}">${other.toUpperCase()}</button>`;
  let links;
  if (st.session) {
    const name = (st.profile && st.profile.display_name) || st.user.email || '';
    links = (isAdminHint() ? `<a href="#admin/users" data-shell-view="admin" class="nav-link">${esc(t('nav.admin'))}</a>` : '') +
      `<a href="#account" data-shell-view="account" class="nav-link" title="${esc(t('nav.account'))}"><span class="ico" aria-hidden="true">👤</span><span class="nav-name">${esc(name)}</span></a>`;
  } else {
    links = `<a href="#login" data-shell-view="login" class="nav-link"><span class="ico" aria-hidden="true">👤</span><span>${esc(t('nav.login'))}</span></a>`;
  }
  bar.innerHTML = langBtn + links;
  const { name } = parse();
  bar.querySelectorAll('[data-shell-view]').forEach(a => a.classList.toggle('active', a.dataset.shellView === name));
  bar.querySelector('#lang-toggle').addEventListener('click', async () => {
    // Save to the profile first, so a re-rendered account page shows the new value.
    const s = getState();
    if (s.session && s.profile && s.profile.ui_language !== other) {
      try { await updateProfile({ ui_language: other }); } catch (e) { console.warn(e); }
    }
    await setLang(other);
  });
}

async function boot() {
  await initI18n();
  renderAuthBar();

  // 1. Email links (?token_hash=…&type=…) are consumed before the router starts.
  const link = await consumeAuthLink();
  const hashError = consumeHashError();

  // 2. Restore the session (localStorage) and load the own profile.
  await initAuth({ onRecovery: () => navigate('#reset') });
  const st = getState();
  const hashType = hashLinkType();
  if (st.profile && st.profile.ui_language !== getLang()) await setLang(st.profile.ui_language);

  onAuthChange(({ userChanged }) => {
    renderAuthBar();
    if (userChanged && isShellRoute()) refresh();
  });
  onLangChange(() => {
    renderAuthBar();
    if (isShellRoute()) refresh();
  });

  // 3. Route.
  if (link) {
    if (link.error) {
      setFlash('error', errorText(link.error));
      navigate(link.type === 'recovery' ? '#forgot' : '#login', { replace: true });
    } else if (link.type === 'recovery') {
      navigate('#reset', { replace: true });
    } else {
      toast(t(link.type === 'email_change' ? 'auth.emailChanged' : 'auth.confirmed'));
      navigate('#account', { replace: true });
    }
  } else if (hashType && st.session) {
    if (hashType === 'recovery') navigate('#reset', { replace: true });
    else { toast(t('auth.confirmed')); navigate('#account', { replace: true }); }
  } else if (hashError) {
    setFlash('error', errorText({ code: hashError.code, message: hashError.message }));
    navigate('#login', { replace: true });
  }
  startRouter();
}

boot().catch(err => {
  console.error('shell boot failed', err);
});
