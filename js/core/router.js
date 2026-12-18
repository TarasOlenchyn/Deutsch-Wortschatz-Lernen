// Hash router for the new modules, with auth/admin guards.
// Routes not registered here belong to the legacy js/app.js, which keeps
// its own hashchange handler and asks window.DWLRouter.owns(name) first.
import { supabase } from './supabase.js';
import { getState } from './auth.js';
import { t } from './i18n.js';
import { esc } from './dom.js';

const routes = Object.create(null);
let current = null;
let seq = 0;
let started = false;

/** def: { load: (arg) => import(...), auth?: true, admin?: true, guest?: true } */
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

function markNav(name) {
  document.querySelectorAll('[data-shell-view]').forEach(a => a.classList.toggle('active', a.dataset.shellView === name));
  if (owns(name)) document.querySelectorAll('#tabs a[data-view]').forEach(a => a.classList.remove('active'));
}

async function isAdmin() {
  const { data, error } = await supabase.rpc('is_admin');
  return !error && data === true;
}

export async function refresh() {
  const { name, arg } = parse();
  const def = routes[name];
  const token = ++seq;
  if (current && current.destroy) { try { current.destroy(); } catch (e) { console.error(e); } }
  current = null;
  markNav(name);
  if (!def) return; // legacy view

  const root = document.getElementById('app');
  const st = getState();
  if (def.auth && !st.session) { navigate('#login/' + name + (arg ? '/' + arg : ''), { replace: true }); return; }
  if (def.guest && st.session) { navigate('#account', { replace: true }); return; }
  if (def.admin && !(await isAdmin())) {
    if (token !== seq) return;
    root.innerHTML = `<div class="auth-wrap"><div class="card"><h1>${esc(t('admin.forbiddenTitle'))}</h1><p class="muted">${esc(t('admin.forbidden'))}</p></div></div>`;
    return;
  }

  let mod;
  try { mod = await def.load(arg); } catch (e) {
    console.error(e);
    if (token === seq) root.innerHTML = `<div class="empty">${esc(t('err.loadView'))}</div>`;
    return;
  }
  if (token !== seq) return;
  root.innerHTML = '';
  current = mod;
  window.scrollTo(0, 0);
  try { await mod.render({ root, arg, navigate }); } catch (e) {
    console.error(e);
    if (token === seq) root.innerHTML = `<div class="empty">${esc(t('err.loadView'))}</div>`;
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

window.DWLRouter = { owns };
