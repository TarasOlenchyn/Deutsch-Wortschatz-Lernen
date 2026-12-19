// Sub-navigation shared by the admin pages.
import { t } from '../core/i18n.js';
import { esc } from '../core/dom.js';

const PAGES = [['users', 'admin.nav.users'], ['analytics', 'admin.nav.analytics'], ['audit', 'admin.nav.audit'], ['vocab', 'admin.nav.vocab'], ['tags', 'admin.nav.tags']];

export function adminNav(active) {
  return `<nav class="seg admin-nav" aria-label="${esc(t('nav.admin'))}">${PAGES.map(([p, k]) =>
    `<a href="#admin/${p}" class="${p === active ? 'on' : ''}"${p === active ? ' aria-current="page"' : ''}>${esc(t(k))}</a>`).join('')}</nav>`;
}
