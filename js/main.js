// Bootstrap: i18n → email link → auth session → learning progress → router.
// Every view is an ES module (render/destroy); js/app.js is gone since session 4.
import { initI18n, t, setLang, getLang, onLangChange } from './core/i18n.js';
import { consumeAuthLink, consumeHashError, hashLinkType } from './core/supabase.js';
import { initAuth, getState, onAuthChange, updateProfile, isAdminHint } from './core/auth.js';
import { route, startRouter, refresh, navigate, isShellRoute } from './core/router.js';
import { toast, setFlash } from './core/dom.js';
import { supabase } from './core/supabase.js';
import { errorText } from './core/errors.js';
import { initTheme } from './core/settings.js';
import './core/speech.js'; // global [data-speak] buttons
import * as progress from './data/progress.js';
import { maybeOfferImport } from './views/migrate-dialog.js';
import './data/vocab.js';

route('login',    { load: () => import('./views/auth/login.js'), guest: true });
route('register', { load: () => import('./views/auth/register.js'), guest: true });
route('confirm',  { load: () => import('./views/auth/confirm.js') });
route('forgot',   { load: () => import('./views/auth/forgot.js') });
route('reset',    { load: () => import('./views/auth/reset.js') });
route('account',  { load: () => import('./views/account.js'), auth: true });
route('vocab',    { load: () => import('./views/vocab.js') });
route('home',     { load: () => import('./views/home.js') });
route('learn',    { load: () => import('./learn/recall.js') });
route('help',     { load: () => import('./views/help.js') });
// Session 13: «Добірки», the public lists of users (browse also without an account).
route('lists',    { load: () => import('./views/lists.js') });
// Session 12: one word list. The old «Мої слова й прогрес» (#words) redirects to it;
// #word/<id> opens the word card on top of the list.
route('words',    { redirect: () => '#vocab' });
route('word',     { load: () => import('./views/vocab.js') });
route('practice', { load: arg => {
  const kind = arg.split('/')[0];
  if (kind === 'test') return import('./views/practice/test.js');
  if (kind === 'quiz') return import('./views/practice/quiz.js');
  return import('./views/practice/cards.js');
} });
// Signed in: "My Progress" from the server; anonymous: the local statistics page.
route('stats',    { load: () => import('./views/stats.js'), redirect: () => (getState().session ? '#progress' : null) });
route('progress', { load: () => import('./views/progress.js'), auth: true });
route('leaderboard', { load: () => import('./views/leaderboard.js') });
route('add',      { load: () => import('./views/add.js') });
route('settings', { load: () => import('./views/settings.js') });
// Old routes of the legacy app (bookmarks keep working).
route('today',    { redirect: () => '#home' });
route('cards',    { redirect: () => '#practice/cards' });
route('test',     { redirect: () => '#practice/test' });
route('quiz',     { redirect: () => '#practice/quiz' });
// Admin pages are lazy-loaded (ADR 0003); every admin RPC checks is_admin() itself.
const ADMIN_PAGES = {
  vocab: () => import('./admin/vocab.js'),
  user: () => import('./admin/user.js'),
  audit: () => import('./admin/audit.js'),
  analytics: () => import('./admin/analytics.js'),
  tags: () => import('./admin/tags.js'),
};
route('admin',    { load: arg => (ADMIN_PAGES[arg.split('/')[0]] || (() => import('./admin/users.js')))(), auth: true, admin: true });

// Main navigation (index.html #mainnav): Home, Learn, Words, Lists, Progress,
// Leaderboard, My account and — only when the database says is_admin() — Administration.
let adminFor = null;   // user id the admin check ran for
let adminOk = false;
async function checkAdmin(uid) {
  adminFor = uid;
  adminOk = false;
  // The role in the own profile is only a hint that saves the RPC for everyone else;
  // the link appears only when is_admin() itself returns true (and each admin RPC checks again).
  if (!uid || !isAdminHint()) return;
  const { data, error } = await supabase.rpc('is_admin');
  if (adminFor !== uid) return;
  adminOk = !error && data === true;
  updateNav();
}

function updateNav() {
  const st = getState();
  const uid = st.user ? st.user.id : null;
  if (uid !== adminFor) checkAdmin(uid).catch(e => console.warn('is_admin', e));
  const acc = document.getElementById('nav-account');
  if (acc) {
    // Signed in: the profile page; anonymous: device settings with sign-in / register.
    acc.setAttribute('href', st.session ? '#account' : '#settings');
    const name = st.session ? ((st.profile && st.profile.display_name) || st.user.email || '') : '';
    acc.title = name ? t('nav.accountOf', { name }) : t('nav.account');
  }
  const adm = document.getElementById('nav-admin');
  if (adm) adm.hidden = !(st.session && adminOk);
  const lang = document.getElementById('lang-toggle');
  if (lang) {
    const other = getLang() === 'uk' ? 'en' : 'uk';
    lang.textContent = other.toUpperCase();
    lang.setAttribute('lang', other);
    lang.setAttribute('aria-label', t('nav.languageTo', { lang: other === 'en' ? 'English' : 'Українська' }));
  }
}

function initLangToggle() {
  // "Skip to content": the hash router owns location.hash, so focus <main> without navigating.
  const skip = document.querySelector('.skip-link');
  if (skip) skip.addEventListener('click', e => { e.preventDefault(); document.getElementById('app').focus(); });
  const btn = document.getElementById('lang-toggle');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    const other = getLang() === 'uk' ? 'en' : 'uk';
    // Signed in: the choice is stored in the profile (ui_language) first, so a re-rendered
    // account page shows the new value; anonymous: localStorage (dwl.uiLang, in setLang).
    const s = getState();
    if (s.session && s.profile && s.profile.ui_language !== other) {
      try { await updateProfile({ ui_language: other }); } catch (e) { console.warn(e); }
    }
    await setLang(other);
  });
}

async function boot() {
  await initI18n();
  initTheme();
  initLangToggle();
  updateNav();

  // 1. Email links (?token_hash=…&type=…) are consumed before the router starts.
  const link = await consumeAuthLink();
  const hashError = consumeHashError();

  // 2. Restore the session (localStorage) and load the own profile.
  await initAuth({ onRecovery: () => navigate('#reset') });
  const st = getState();
  const hashType = hashLinkType();
  if (st.profile && st.profile.ui_language !== getLang()) await setLang(st.profile.ui_language);
  updateNav(); // the restored session: account link and the admin check

  onAuthChange(async ({ userChanged }) => {
    updateNav();
    if (userChanged) {
      // After sign-in the interface follows the language stored in the profile.
      const pr = getState().profile;
      const switchLang = !!(pr && pr.ui_language && pr.ui_language !== getLang());
      progress.ensure().catch(e => console.warn('progress', e));
      if (switchLang) await setLang(pr.ui_language); // onLangChange refreshes the view
      else if (isShellRoute()) refresh();
      offerImportSoon();
    }
  });
  onLangChange(() => {
    updateNav();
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
  progress.ensure().catch(e => console.warn('progress', e));
  startRouter();
  offerImportSoon();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

// After sign-in: offer once to move this browser's local progress to the account.
let offerTimer = null;
function offerImportSoon() {
  clearTimeout(offerTimer);
  offerTimer = setTimeout(() => {
    if (getState().session) maybeOfferImport().catch(e => console.warn('import dialog', e));
  }, 800);
}

boot().catch(err => {
  console.error('shell boot failed', err);
});
