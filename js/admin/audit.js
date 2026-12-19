// Admin → audit log (#admin/audit), session 7: every role / status change with time,
// actor, target, old → new value and reason. Read through admin_audit_list(); the table
// itself is append-only and written only by admin_set_status() / admin_set_role().
import { supabase } from '../core/supabase.js';
import { t } from '../core/i18n.js';
import { esc } from '../core/dom.js';
import { adminNav } from './nav.js';
import { num, dateTimeText, errBox, pagerHtml, opt, auditChange } from './common.js';

const PAGE = 50;
let S = null;

export async function render({ root }) {
  S = { root, action: '', offset: 0, seq: 0 };
  root.innerHTML = `
  ${adminNav('audit')}
  <div class="page-head"><div><h1>${esc(t('au.audit.title'))}</h1>
    <div class="muted small" id="aa-count">${esc(t('common.loading'))}</div></div>
    <select id="aa-action" aria-label="${esc(t('au.audit.change'))}">${opt('', t('au.audit.any'), '')}${opt('set_status', t('au.audit.kind.set_status'), '')}${opt('set_role', t('au.audit.kind.set_role'), '')}${opt('hide_list', t('au.audit.kind.hide_list'), '')}${opt('unhide_list', t('au.audit.kind.unhide_list'), '')}</select>
  </div>
  <p class="muted small">${esc(t('au.audit.note'))}</p>
  <div id="aa-table"><div class="loading">${esc(t('common.loading'))}</div></div>
  <div class="row av-pager" id="aa-pager"></div>`;
  root.querySelector('#aa-action').addEventListener('change', e => { S.action = e.target.value; S.offset = 0; load(); });
  root.querySelector('#aa-pager').addEventListener('click', e => {
    const b = e.target.closest('[data-page]');
    if (!b) return;
    S.offset = Math.max(0, S.offset + (b.dataset.page === 'next' ? PAGE : -PAGE));
    load();
  });
  await load();
}

async function load() {
  const my = ++S.seq, st = S;
  const { data, error } = await supabase.rpc('admin_audit_list', { p_action: st.action || null, p_limit: PAGE, p_offset: st.offset });
  if (st !== S || my !== st.seq || !st.root.isConnected) return;
  const box = st.root.querySelector('#aa-table');
  const pager = st.root.querySelector('#aa-pager');
  if (error) { box.innerHTML = errBox(error); pager.innerHTML = ''; return; }
  const rows = data.rows || [];
  st.root.querySelector('#aa-count').textContent = t('admin.users.count', { n: num(data.total) });
  pager.innerHTML = pagerHtml(st.offset, rows.length, data.total);
  if (!rows.length) { box.innerHTML = `<div class="card empty">${esc(t('au.audit.none'))}</div>`; return; }
  const who = (id, name, fallback) => (id
    ? `<a href="#admin/user/${esc(id)}">${esc(name || '—')}</a>`
    : `<span class="muted">${esc(fallback || t('au.audit.deleted'))}</span>`);
  box.innerHTML = `<div class="card table-wrap"><table class="stats admin-table">
    <thead><tr><th>${esc(t('au.audit.at'))}</th><th>${esc(t('au.audit.target'))}</th><th>${esc(t('au.audit.change'))}</th>
      <th>${esc(t('au.audit.actor'))}</th><th>${esc(t('au.confirm.reason'))}</th></tr></thead>
    <tbody>${rows.map(r => `<tr>
      <td>${esc(dateTimeText(r.at))}</td>
      <td>${who(r.target_user_id, r.target_name, r.details && r.details.display_name ? r.details.display_name + ' (' + t('au.audit.deleted') + ')' : '')}</td>
      <td>${esc(auditChange(r))}</td>
      <td>${who(r.actor_id, r.actor_name)}</td>
      <td>${esc((r.details && r.details.reason) || '—')}</td>
    </tr>`).join('')}</tbody></table></div>`;
}
