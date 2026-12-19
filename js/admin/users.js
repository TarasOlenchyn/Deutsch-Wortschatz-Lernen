// Admin → Users (#admin/users), session 7. Server-side search, filters, sort and paging
// through admin_list_users() (SECURITY DEFINER, checks is_admin() and raises 42501 for
// everybody else); the route guard is convenience only. A row opens #admin/user/<id>.
import { supabase } from '../core/supabase.js';
import { t } from '../core/i18n.js';
import { esc } from '../core/dom.js';
import { adminNav } from './nav.js';
import { num, pctText, dateText, agoText, corpusText, roleChip, statusChip, errBox, pagerHtml, opt } from './common.js';

const PAGE = 50;
const SORTS = ['created', 'last_sign_in', 'last_activity', 'name', 'email', 'studied', 'learned', 'reviews', 'points', 'streak'];
const CORPORA = ['5000', '7000', '10000', '15000', '20000', 'all'];
const ACTIVITY = ['active7', 'active30', 'inactive30', 'never'];
const DEFAULTS = { q: '', status: '', role: '', corpus: '', activity: '', from: '', to: '', sort: 'created', dir: 'desc' };

// Kept while the module stays loaded, so «back» from a user page restores the list.
let F = { ...DEFAULTS };
let offset = 0;
let root = null;
let seq = 0;

export async function render(ctx) {
  root = ctx.root;
  root.innerHTML = `
  ${adminNav('users')}
  <div class="page-head"><div><h1>${esc(t('admin.users.title'))}</h1>
    <div class="muted small" id="au-count">${esc(t('common.loading'))}</div></div></div>
  <form class="card toolbar au-toolbar" id="au-filter" role="search">
    <input type="search" name="q" value="${esc(F.q)}" placeholder="${esc(t('au.searchPh'))}" aria-label="${esc(t('au.search'))}" autocomplete="off" maxlength="100">
    <select name="status" aria-label="${esc(t('admin.col.status'))}">${opt('', t('au.anyStatus'), F.status)}${['active', 'deactivated'].map(s => opt(s, t('admin.status.' + s), F.status)).join('')}</select>
    <select name="role" aria-label="${esc(t('admin.col.role'))}">${opt('', t('au.anyRole'), F.role)}${['user', 'admin'].map(r => opt(r, t('admin.role.' + r), F.role)).join('')}</select>
    <select name="corpus" aria-label="${esc(t('au.col.corpus'))}">${opt('', t('au.anyCorpus'), F.corpus)}${CORPORA.map(c => opt(c, corpusText(c), F.corpus)).join('')}</select>
    <select name="activity" aria-label="${esc(t('au.activity'))}">${opt('', t('au.anyActivity'), F.activity)}${ACTIVITY.map(a => opt(a, t('au.actv.' + a), F.activity)).join('')}</select>
    <label class="au-date"><span>${esc(t('au.regFrom'))}</span><input type="date" name="from" value="${esc(F.from)}"></label>
    <label class="au-date"><span>${esc(t('au.regTo'))}</span><input type="date" name="to" value="${esc(F.to)}"></label>
    <select name="sort" aria-label="${esc(t('au.sort'))}">${SORTS.map(s => opt(s, t('au.sort.' + s), F.sort)).join('')}</select>
    <select name="dir" aria-label="${esc(t('au.dir'))}">${opt('desc', t('au.dir.desc'), F.dir)}${opt('asc', t('au.dir.asc'), F.dir)}</select>
    <div class="row"><button class="btn primary" type="submit">${esc(t('av.apply'))}</button>
      <button class="btn ghost" type="button" id="au-reset">${esc(t('au.reset'))}</button></div>
  </form>
  <div id="au-table"><div class="loading">${esc(t('common.loading'))}</div></div>
  <div class="row av-pager" id="au-pager"></div>`;

  const form = root.querySelector('#au-filter');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const fd = new FormData(form);
    F = { ...DEFAULTS };
    for (const k of Object.keys(DEFAULTS)) F[k] = String(fd.get(k) ?? DEFAULTS[k]).trim();
    offset = 0;
    load();
  });
  // Selects apply at once; text and dates on submit (Enter / button).
  form.querySelectorAll('select').forEach(s => s.addEventListener('change', () => form.requestSubmit()));
  root.querySelector('#au-reset').addEventListener('click', () => { F = { ...DEFAULTS }; offset = 0; render(ctx); });
  root.querySelector('#au-pager').addEventListener('click', e => {
    const b = e.target.closest('[data-page]');
    if (!b) return;
    offset = Math.max(0, offset + (b.dataset.page === 'next' ? PAGE : -PAGE));
    load();
  });
  await load();
}

async function load() {
  const my = ++seq;
  const box = root.querySelector('#au-table');
  box.setAttribute('aria-busy', 'true');
  const { data, error } = await supabase.rpc('admin_list_users', {
    p_search: F.q || null, p_status: F.status || null, p_role: F.role || null, p_corpus: F.corpus || null,
    p_from: F.from || null, p_to: F.to || null, p_activity: F.activity || null,
    p_sort: F.sort, p_dir: F.dir, p_limit: PAGE, p_offset: offset,
  });
  if (my !== seq || !root.isConnected) return;
  box.removeAttribute('aria-busy');
  const pager = root.querySelector('#au-pager');
  if (error) { box.innerHTML = errBox(error); pager.innerHTML = ''; return; }
  const rows = data.rows || [];
  if (!rows.length && offset > 0 && data.total > 0) { offset = 0; load(); return; }
  root.querySelector('#au-count').textContent = t('admin.users.count', { n: num(data.total) });
  pager.innerHTML = pagerHtml(offset, rows.length, data.total);
  if (!rows.length) { box.innerHTML = `<div class="card empty">${esc(t('au.empty'))}</div>`; return; }
  box.innerHTML = `<div class="card table-wrap"><table class="stats admin-table au-table">
    <thead><tr>
      <th>${esc(t('au.col.user'))}</th><th>${esc(t('admin.col.role'))} / ${esc(t('admin.col.status'))}</th>
      <th>${esc(t('admin.col.created'))}</th><th>${esc(t('au.col.lastLogin'))}</th><th>${esc(t('au.col.lastActivity'))}</th>
      <th>${esc(t('au.col.corpus'))}</th>
      <th class="num" title="${esc(t('au.col.cardsHint'))}">${esc(t('au.col.cards'))}</th>
      <th class="num">${esc(t('au.col.due'))}</th><th class="num">${esc(t('au.col.reviews'))}</th>
      <th class="num">${esc(t('au.col.accuracy'))}</th><th class="num">${esc(t('au.col.streak'))}</th>
      <th class="num">${esc(t('au.col.points'))}</th>
      <th class="num" title="${esc(t('au.col.posHint'))}">${esc(t('au.col.pos'))}</th>
    </tr></thead><tbody>${rows.map(rowHtml).join('')}</tbody></table></div>`;
}

const pos = p => (p == null ? '—' : '#' + num(p));

function rowHtml(u) {
  return `<tr>
    <td><a class="au-name" href="#admin/user/${esc(u.id)}">${esc(u.display_name)}</a>${u.is_self ? ` <span class="chip">${esc(t('au.you'))}</span>` : ''}
      <div class="muted small au-email">${esc(u.email || '—')}${u.confirmed ? '' : ` · ${esc(t('au.unconfirmed'))}`}${u.leaderboard_visible ? '' : ` · ${esc(t('au.hidden'))}`}</div></td>
    <td>${roleChip(u.role)} ${statusChip(u.status)}</td>
    <td>${esc(dateText(u.created_at))}</td>
    <td title="${esc(u.last_sign_in_at || '')}">${esc(agoText(u.last_sign_in_at))}</td>
    <td title="${esc(u.last_activity || '')}">${esc(agoText(u.last_activity))}</td>
    <td>${esc(corpusText(u.corpus_size))}</td>
    <td class="num">${esc(num(u.studied))} / ${esc(num(u.learned))} / ${esc(num(u.learning))}</td>
    <td class="num">${esc(num(u.due))}</td>
    <td class="num">${esc(num(u.reviews))}</td>
    <td class="num">${esc(pctText(u.accuracy))}</td>
    <td class="num">${esc(num(u.streak))}</td>
    <td class="num">${esc(num(u.points))}</td>
    <td class="num au-pos">${esc(pos(u.pos_week))} · ${esc(pos(u.pos_month))} · ${esc(pos(u.pos_all))}</td>
  </tr>`;
}
