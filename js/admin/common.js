// Small helpers shared by the admin pages (session 7). Formatting only: every number shown
// here comes from an admin_* RPC that checks is_admin() in the database.
import { t, getLang } from '../core/i18n.js';
import { esc } from '../core/dom.js';
import { errorText } from '../core/errors.js';

export const loc = () => (getLang() === 'en' ? 'en-GB' : 'uk-UA');
export const num = n => (n == null ? '—' : Number(n).toLocaleString(loc()));
export const pctText = p => (p == null ? '—' : Number(p).toLocaleString(loc(), { maximumFractionDigits: 1 }) + '%');

export function dateText(iso) {
  if (!iso) return '—';
  const d = new Date(String(iso).length === 10 ? iso + 'T12:00:00' : iso);
  return d.toLocaleDateString(loc(), { day: '2-digit', month: '2-digit', year: 'numeric' });
}
export function dateTimeText(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(loc(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
/** "3 days ago" style text for a past time stamp. */
export function agoText(iso) {
  if (!iso) return t('au.never');
  const sec = (Date.now() - new Date(iso).getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(loc(), { numeric: 'auto' });
  if (sec < 3600) return rtf.format(-Math.max(0, Math.round(sec / 60)), 'minute');
  if (sec < 86400) return rtf.format(-Math.round(sec / 3600), 'hour');
  if (sec < 86400 * 60) return rtf.format(-Math.round(sec / 86400), 'day');
  return dateText(iso);
}

export function corpusText(c) {
  return c == null || c === 'all' ? t('au.corpus.all') : t('au.corpus.top', { n: num(Number(c)) });
}

export function roleChip(role) {
  return `<span class="chip au-role-${esc(role)}">${esc(t('admin.role.' + role))}</span>`;
}
export function statusChip(status) {
  return `<span class="chip au-st-${esc(status)}">${esc(t('admin.status.' + status))}</span>`;
}

export function tile(value, label, hint = '', cls = '') {
  return `<div class="tile ${cls}"><b>${esc(value)}</b><span>${esc(label)}</span>${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</div>`;
}

export function errBox(e) {
  return `<div class="msg msg-error" role="alert">${esc(errorText(e))}</div>`;
}

/** Pager: "1–50 of 230" with previous / next buttons (data-page="prev|next"). */
export function pagerHtml(offset, count, total) {
  if (!total) return '';
  const from = offset + 1, to = offset + count;
  return `<span class="muted">${esc(t('au.range', { from: num(from), to: num(to), total: num(total) }))}</span>
    <span class="spacer"></span>
    <button class="btn small" type="button" data-page="prev"${offset <= 0 ? ' disabled' : ''}>${esc(t('au.prev'))}</button>
    <button class="btn small" type="button" data-page="next"${to >= total ? ' disabled' : ''}>${esc(t('au.next'))}</button>`;
}

export function opt(v, label, sel) {
  return `<option value="${esc(v)}"${String(v) === String(sel ?? '') ? ' selected' : ''}>${esc(label)}</option>`;
}

/** Text of one audit row's change, e.g. "Status: active → deactivated". */
export function auditChange(a) {
  const d = a.details || {};
  if (a.action === 'set_status') {
    return t('au.audit.setStatus', { from: t('admin.status.' + d.from), to: t('admin.status.' + d.to) });
  }
  if (a.action === 'set_role') {
    return t('au.audit.setRole', { from: t('admin.role.' + d.from), to: t('admin.role.' + d.to) });
  }
  if (a.action === 'hide_list' || a.action === 'unhide_list') {
    return t('au.audit.' + a.action, { name: d.list_name || ('#' + d.list_id), reason: d.reason || '—' });
  }
  return a.action;
}
