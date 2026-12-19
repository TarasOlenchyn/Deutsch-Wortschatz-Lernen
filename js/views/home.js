// Sync status line shared by «Вчити» and «Слова». The old #home page is gone since session 11b
// (simplification): #home redirects to #learn, which shows «Вивчено X з N» and the first-visit help.
import * as progress from '../data/progress.js';
import { t } from '../core/i18n.js';
import { esc } from '../core/dom.js';

export function syncLine() {
  const s = progress.syncInfo();
  if (progress.getMode() !== 'remote') return '';
  if (s.status === 'inactive') return `<div class="msg msg-error" role="alert">${esc(t('sync.inactive'))}</div>`;
  if (!s.pending) return s.error === 'not_migrated' ? `<div class="msg msg-error" role="alert">${esc(t('sync.notMigrated'))}</div>` : '';
  const key = s.status === 'offline' ? 'sync.offline' : s.error === 'not_deployed' ? 'sync.notDeployed' : s.status === 'error' ? 'sync.error' : 'sync.pending';
  return `<div class="msg ${s.status === 'error' ? 'msg-error' : 'msg-info'}" role="status">${esc(t(key, { n: s.pending }))}</div>`;
}
