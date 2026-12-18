// Admin → users (read-only list in session 2; actions arrive in session 7).
// Access: route guard calls is_admin(); RLS lets only admins read other profiles.
import { supabase } from '../core/supabase.js';
import { t, getLang } from '../core/i18n.js';
import { esc } from '../core/dom.js';
import { errorText } from '../core/errors.js';
import { adminNav } from './nav.js';

export async function render({ root }) {
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  const { data, error, count } = await supabase
    .from('profiles')
    .select('display_name, role, status, ui_language, leaderboard_visible, created_at', { count: 'exact' })
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) { root.innerHTML = `<div class="msg msg-error" role="alert">${esc(errorText(error))}</div>`; return; }
  const loc = getLang() === 'en' ? 'en-GB' : 'uk-UA';
  const rows = data.map(p => `<tr>
      <td>${esc(p.display_name)}</td>
      <td>${esc(t('admin.role.' + p.role))}</td>
      <td>${esc(t('admin.status.' + p.status))}</td>
      <td>${esc(p.ui_language)}</td>
      <td>${p.leaderboard_visible ? '✓' : '—'}</td>
      <td>${esc(new Date(p.created_at).toLocaleDateString(loc))}</td>
    </tr>`).join('');
  root.innerHTML = `
  ${adminNav('users')}
  <div class="page-head"><div><h1>${esc(t('admin.users.title'))}</h1>
    <div class="muted">${esc(t('admin.users.count', { n: count ?? data.length }))}</div></div></div>
  <div class="card table-wrap"><table class="stats admin-table">
    <thead><tr><th>${esc(t('auth.displayName'))}</th><th>${esc(t('admin.col.role'))}</th><th>${esc(t('admin.col.status'))}</th>
      <th>${esc(t('admin.col.lang'))}</th><th>${esc(t('admin.col.board'))}</th><th>${esc(t('admin.col.created'))}</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}
