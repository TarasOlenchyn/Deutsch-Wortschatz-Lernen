// #settings: device settings. Learning settings here apply to the anonymous mode; signed-in
// users have them in their account (profiles). Backup = all local data of this device.
import { t, getLang, setLang } from '../core/i18n.js';
import { esc, toast, download } from '../core/dom.js';
import { readSettings, setSetting, saveJson } from '../core/settings.js';
import { getState, updateProfile } from '../core/auth.js';
import { supabase } from '../core/supabase.js';
import * as db from '../core/db.js';
import { backupJson } from '../data/migrate.js';
import * as progress from '../data/progress.js';
import { opts, today } from './ui.js';

const CORPORA = [5000, 7000, 10000, 15000, 20000];

async function corpusCounts() {
  if (navigator.onLine === false) return null;
  const { data, error } = await supabase.rpc('get_corpus_counts');
  return error ? null : data;
}

export function corpusLabel(n, counts) {
  const row = counts && counts.find(r => (r.corpus_size ?? null) === (n ?? null));
  const name = n ? t('corpus.top', { n: n.toLocaleString() }) : t('corpus.all');
  return row ? name + ' — ' + t('corpus.words', { n: row.total.toLocaleString() }) : name;
}

export async function render({ root }) {
  const s = readSettings();
  const signedIn = !!getState().session;
  const counts = signedIn ? null : await corpusCounts();
  const el = document.createElement('div');
  const corpusVal = s.corpus === null || s.corpus === 'all' ? 'all' : String(s.corpus);
  el.innerHTML = `
  <div class="page-head"><div><h1>${esc(t('settings.title'))}</h1></div></div>
  ${signedIn ? '' : `<div class="card settings-signin"><h2>${esc(t('settings.anonTitle'))}</h2>
    <p class="muted">${esc(t('settings.anonText'))}</p>
    <div class="row"><a class="btn primary" href="#login">${esc(t('nav.login'))}</a><a class="btn" href="#register">${esc(t('auth.register.link'))}</a></div></div>`}
  <div class="grid grid-2">
    <div class="card"><h2>${esc(t('settings.learning'))}</h2>
      ${signedIn ? `<p class="muted">${esc(t('settings.learningInAccount'))}</p><a class="btn" href="#account">${esc(t('nav.account'))}</a>` : `
      <p class="muted small">${esc(t('settings.learningAnon'))}</p>
      <div class="form-grid">
        <label class="field span2">${esc(t('account.dailyNew'))}<input type="number" min="5" max="50" id="s-newPerDay" value="${esc(progress.newLimit())}"></label>
        <label class="field span2">${esc(t('account.dailyGoal'))}<input type="number" min="5" max="500" id="s-dailyGoal" value="${esc(progress.dailyGoal())}"></label>
        <label class="field span4">${esc(t('corpus.label'))}<select id="s-corpus">${opts(CORPORA.map(n => [String(n), corpusLabel(n, counts)]).concat([['all', corpusLabel(null, counts)]]), corpusVal)}</select>
          <span class="hint">${esc(t('corpus.hint'))}</span></label>
        <label class="field span4">${esc(t('account.translationLanguage'))}<select id="s-trLang">${opts([['uk', t('account.tr.uk')], ['en', t('account.tr.en')], ['both', t('account.tr.both')]], s.trLang)}</select></label>
      </div>`}
    </div>
    <div class="card"><h2>${esc(t('settings.look'))}</h2><div class="form-grid">
      <label class="field span4">${esc(t('account.uiLanguage'))}<select id="s-uiLang">${opts([['uk', 'Українська'], ['en', 'English']], getLang())}</select>
        <span class="hint">${esc(t(signedIn ? 'settings.uiLangSignedIn' : 'settings.uiLangAnon'))}</span></label>
      <label class="field span2">${esc(t('settings.theme'))}<select id="s-theme">${opts([['auto', t('settings.theme.auto')], ['light', t('settings.theme.light')], ['dark', t('settings.theme.dark')]], s.theme)}</select></label>
      <label class="field span2">${esc(t('settings.audio'))}<select id="s-audio">${opts([['auto', t('settings.audio.auto')], ['browser', t('settings.audio.browser')]], s.audio)}</select></label>
      <label class="field span2">${esc(t('settings.rate'))}<select id="s-rate">${opts([[0.6, t('settings.rate.slow')], [0.9, t('settings.rate.normal')], [1.1, t('settings.rate.fast')]], s.rate)}</select></label>
      <div class="span4 row"><button class="btn small" type="button" data-speak="Guten Tag! Wie geht es dir?">🔊 ${esc(t('settings.audioTest'))}</button></div>
    </div></div>
    <div class="card"><h2>${esc(t('settings.backup'))}</h2>
      <p class="muted">${esc(t(signedIn ? 'settings.backupSignedIn' : 'settings.backupAnon'))}</p>
      <div class="row"><button class="btn primary" id="s-export">⬇ ${esc(t('settings.export'))}</button>
        <label class="btn">⬆ ${esc(t('settings.import'))}<input type="file" id="s-import" accept=".json,application/json" hidden></label></div>
      <p class="muted small">${esc(t('settings.importHint'))}</p>
    </div>
  </div>`;
  root.innerHTML = '';
  root.appendChild(el);

  const num = (id, key, min, max) => {
    const inp = el.querySelector('#' + id);
    if (inp) inp.addEventListener('change', () => {
      const v = Math.round(Number(inp.value));
      if (!Number.isFinite(v) || v < min || v > max) { toast(t('settings.range', { min, max })); inp.value = readSettings()[key]; return; }
      setSetting(key, v); toast(t('account.saved'));
    });
  };
  num('s-newPerDay', 'newPerDay', 5, 50);
  num('s-dailyGoal', 'dailyGoal', 5, 500);
  const corpus = el.querySelector('#s-corpus');
  if (corpus) corpus.addEventListener('change', () => { setSetting('corpus', corpus.value === 'all' ? 'all' : +corpus.value); toast(t('account.saved')); });
  const tr = el.querySelector('#s-trLang');
  if (tr) tr.addEventListener('change', () => setSetting('trLang', tr.value));
  el.querySelector('#s-uiLang').addEventListener('change', async e => {
    const l = e.target.value;
    const st = getState();
    if (st.session && st.profile && st.profile.ui_language !== l) {
      try { await updateProfile({ ui_language: l }); } catch (err) { console.warn(err); }
    }
    await setLang(l); // re-renders this page
  });
  ['theme', 'audio'].forEach(k => el.querySelector('#s-' + k).addEventListener('change', e => setSetting(k, e.target.value)));
  el.querySelector('#s-rate').addEventListener('change', e => setSetting('rate', +e.target.value));

  el.querySelector('#s-export').addEventListener('click', async () => {
    download('wortschatz-backup-' + today() + '.json', await backupJson(), 'application/json');
  });
  el.querySelector('#s-import').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    let d;
    try {
      d = JSON.parse(await file.text());
      if (d.app !== 'deutsch-wortschatz-lernen') throw new Error('format');
    } catch (err) { toast(t('settings.importBad')); return; }
    if (!confirm(t('settings.importConfirm', { date: String(d.exported || '').slice(0, 10) }))) return;
    // Never lose data: the current state is downloaded first.
    download('wortschatz-backup-before-restore-' + today() + '.json', await backupJson(), 'application/json');
    const map = { progress: 'dwl.progress', custom: 'dwl.custom', overrides: 'dwl.overrides', settings: 'dwl.settings', log: 'dwl.log', tests: 'dwl.tests', quiz: 'dwl.quiz' };
    for (const [k, key] of Object.entries(map)) if (d[k] != null) saveJson(key, d[k]);
    if (Array.isArray(d.fsrs_cards)) { await db.clearStore('cards'); await db.putMany('cards', d.fsrs_cards.filter(c => c && c.vocab_id).map(c => [c.vocab_id, c]), { withKeys: true }); }
    if (Array.isArray(d.fsrs_log)) { await db.clearStore('log'); await db.putMany('log', d.fsrs_log.map(({ seq, ...x }) => x)); }
    if (!Array.isArray(d.fsrs_cards)) localStorage.removeItem('dwl.leitnerConverted'); // old backup: convert its Leitner stages again
    location.reload();
  });
}
