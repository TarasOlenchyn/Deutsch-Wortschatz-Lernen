// "Import your offline progress into this account?" (ARCHITECTURE §2.6). Shown once after
// sign-in on a device with old local data. Local data is never deleted by the import.
import { getState, loadProfile } from '../core/auth.js';
import { t } from '../core/i18n.js';
import { esc, openDialog, download, showMsg } from '../core/dom.js';
import { errorText } from '../core/errors.js';
import { localSummary, migratedHere, markMigrated, runImport, proposeCustomWords, backupJson } from '../data/migrate.js';
import * as progress from '../data/progress.js';
import { today } from './ui.js';

const LATER = 'dwl.importLater';
let open = false;

export async function maybeOfferImport() {
  const st = getState();
  if (open || !st.session || !st.user || !st.profile || st.profile.status !== 'active') return;
  const uid = st.user.id;
  if (migratedHere(uid)) return;
  try { if (sessionStorage.getItem(LATER) === uid) return; } catch (e) { /* ignore */ }
  const sum = await localSummary();
  if (!sum.any) return;
  const already = !!st.profile.local_migrated_at;
  if (already && !sum.custom) { markMigrated(uid); return; }
  show(uid, sum, already);
}

function proposalsText(p) {
  if (!p) return '';
  let s = t('migrate.proposals', { sent: p.sent, exists: p.exists });
  if (p.limit) s += ' ' + t('migrate.proposalsLimit');
  if (p.failed) s += ' ' + t('migrate.proposalsFailed', { n: p.failed });
  return s;
}

function show(uid, sum, already) {
  open = true;
  const li = (n, key) => (n ? `<li>${esc(t(key, { n }))}</li>` : '');
  const dlg = openDialog(`
    <h2>${esc(t('migrate.title'))}</h2>
    <p>${esc(t(already ? 'migrate.introAlready' : 'migrate.intro'))}</p>
    <ul>
      ${already ? '' : li(sum.leitner, 'migrate.leitner')}
      ${already ? '' : li(sum.logWords, 'migrate.logWords')}
      ${li(sum.custom, 'migrate.custom')}
      ${li(sum.overrides, 'migrate.overrides')}
    </ul>
    <p class="muted small">${esc(t('migrate.noPoints'))} ${esc(t('migrate.keepLocal'))}</p>
    <div class="msg" id="mig-msg" hidden></div>
    <div class="dlg-actions">
      <button type="button" class="btn" id="mig-backup">⬇ ${esc(t('migrate.backup'))}</button>
      <span class="spacer"></span>
      <button type="button" class="btn ghost" id="mig-later">${esc(t('migrate.later'))}</button>
      <button type="button" class="btn primary" id="mig-go">${esc(t(already ? 'migrate.sendWords' : 'migrate.import'))}</button>
    </div>`, { label: t('migrate.title'), onClose: () => { open = false; } });

  const msg = dlg.querySelector('#mig-msg');
  const go = dlg.querySelector('#mig-go');
  const later = dlg.querySelector('#mig-later');
  dlg.querySelector('#mig-backup').addEventListener('click', async () => {
    download('wortschatz-backup-' + today() + '.json', await backupJson(), 'application/json');
  });
  later.addEventListener('click', () => {
    try { sessionStorage.setItem(LATER, uid); } catch (e) { /* ignore */ }
    dlg.close();
  });
  go.addEventListener('click', async () => {
    go.disabled = true; later.disabled = true;
    showMsg(msg, 'info', t('migrate.running'));
    try {
      let text;
      if (already) {
        const p = await proposeCustomWords();
        markMigrated(uid);
        text = proposalsText(p);
      } else {
        const res = await runImport(uid);
        text = res.status === 'already'
          ? t('migrate.alreadyDone')
          : t('migrate.done', { imported: res.result.imported, existing: res.result.existing });
        text += ' ' + proposalsText(res.proposals);
        await loadProfile();
        await progress.refreshRemote();
      }
      showMsg(msg, 'ok', text.trim());
      go.hidden = true;
      later.disabled = false;
      later.textContent = t('migrate.close');
      later.onclick = () => dlg.close();
    } catch (e) {
      console.error('import failed', e);
      const key = e.status === 404 ? 'migrate.err.notDeployed' : e.code === 'account_inactive' ? 'account.deactivated' : null;
      showMsg(msg, 'error', key ? t(key) : errorText(e));
      go.disabled = false; later.disabled = false;
    }
  });
}
