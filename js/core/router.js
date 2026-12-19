// Hash router with auth/admin guards (ADR 0003). Every page is a module with
// render(ctx) and an optional destroy(). Old routes redirect (def.redirect).
import { supabase } from './supabase.js';
import { getState } from './auth.js';
import { t } from './i18n.js';
import { esc } from './dom.js';

const routes = Object.create(null);
let current = null;
let seq = 0;
let started = false;

/** def: { load: (arg) => import(...), auth?: true, admin?: true, guest?: true } or { redirect: arg => '#…' } */
export const DEFAULT_ROUTE = '#learn';
export function route(name, def) { routes[name] = def; }
export function owns(name) { return name in routes; }

export function parse() {
  const h = decodeURIComponent(location.hash.slice(1));
  const i = h.indexOf('/');
  return i < 0 ? { name: h, arg: '' } : { name: h.slice(0, i), arg: h.slice(i + 1) };
}

export function navigate(hash, { replace = false } = {}) {
  if (!hash.startsWith('#')) hash = '#' + hash;
  // Before startRouter() only rewrite the URL: the first render happens once, in startRouter().
  if (!started) { history.replaceState(null, '', location.pathname + location.search + hash); return; }
  if (location.hash === hash) { refresh(); return; }
  if (replace) { history.replaceState(null, '', location.pathname + location.search + hash); refresh(); }
  else location.hash = hash;
}

function markNav(name, arg) {
  const full = arg ? name + '/' + arg : name;
  document.querySelectorAll('[data-shell-view]').forEach(a => {
    const v = a.dataset.shellView;
    // data-shell-view may list several route names separated by spaces ("stats progress").
    const on = v.split(' ').some(x => x === name || x === full || (x.includes('/') && full.startsWith(x)));
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

/** true / false from the database; null when the check itself failed twice. */
async function isAdmin() {
  // One retry after a short pause: a single failed request (network, token refresh)
  // must not show "no access" to an admin. The database still checks every admin RPC.
  for (let i = 0; i < 2; i++) {
    if (i) await new Promise(r => setTimeout(r, 400));
    const { data, error } = await supabase.rpc('is_admin');
    if (!error) return data === true;
    console.warn('is_admin', error);
  }
  return null;
}

export async function refresh() {
  const { name, arg } = parse();
  const def = routes[name];
  if (!def) { navigate(DEFAULT_ROUTE, { replace: true }); return; }
  if (def.redirect) {
    const to = def.redirect(arg); // null = no redirect, render def.load
    if (to) { navigate(to, { replace: true }); return; }
  }
  const token = ++seq;
  if (current && current.destroy) { try { current.destroy(); } catch (e) { console.error(e); } }
  current = null;
  markNav(name, arg);

  const root = document.getElementById('app');
  const st = getState();
  if (def.auth && !st.session) { navigate('#login/' + name + (arg ? '/' + arg : ''), { replace: true }); return; }
  if (def.guest && st.session) { navigate('#account', { replace: true }); return; }
  if (def.admin) {
    const ok = await isAdmin();
    if (token !== seq) return;
    if (ok === null) { root.innerHTML = `<div class="empty">${esc(t('err.loadView'))}</div>`; return; }
    if (!ok) {
      root.innerHTML = `<div class="auth-wrap"><div class="card"><h1>${esc(t('admin.forbiddenTitle'))}</h1><p class="muted">${esc(t('admin.forbidden'))}</p></div></div>`;
      return;
    }
  }

  let mod;
  try { mod = await def.load(arg); } catch (e) {
    console.error(e);
    if (token === seq) root.innerHTML = `<div class="empty">${esc(t('err.loadView'))}</div>`;
    return;
  }
  if (token !== seq) return;
  // Each render gets its own container: a view that is still awaiting data when the
  // user moves on writes into a detached element, never into the next page.
  const view = document.createElement('div');
  view.className = 'view';
  root.innerHTML = '';
  root.appendChild(view);
  current = mod;
  window.scrollTo(0, 0);
  try { await mod.render({ root: view, arg, navigate }); } catch (e) {
    console.error(e);
    if (token === seq) view.innerHTML = `<div class="empty">${esc(t('err.loadView'))}</div>`;
  }
}

/** Is the active hash one of ours? */
export function isShellRoute() { return owns(parse().name); }

export function startRouter() {
  if (started) return;
  started = true;
  window.addEventListener('hashchange', refresh);
  refresh();
}
