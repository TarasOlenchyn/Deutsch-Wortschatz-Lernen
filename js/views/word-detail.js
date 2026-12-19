// The word card (session 12: the only one, opened from every list): translation, example,
// topic chips, own lists, generated forms, dictionary links, the FSRS state of the word and,
// signed in, its review history. Ratings happen only in Active Recall (#learn).
import { S, saveCustom, saveOver, prep } from '../data/words.js';
import * as progress from '../data/progress.js';
import { t, getLang } from '../core/i18n.js';
import { toast, openDialog } from '../core/dom.js';
import { getState } from '../core/auth.js';
import { supabase } from '../core/supabase.js';
import { errorText } from '../core/errors.js';
import * as vocab from '../data/vocab.js';
import * as lists from '../data/lists.js';
import { tagChipsHtml, createListDialog } from './vocab.js';
import {
  esc, headHtml, lvlChip, stars, pluralText, speakBtn, speakText, posName, DEREWO_URL,
  statusOf, statusLabel, STATUS_DOT, fmtDateTime,
} from './ui.js';

const EDITABLE = ['w', 'a', 'p', 't', 'l', 'h', 'uk', 'en', 'ipa', 'prt', 'prf', 'stg', 'rek', 'bde', 'buk', 'th', 'no'];
const $modal = document.getElementById('modal');
const $mbox = document.getElementById('modal-box');
let modalNr = null;
let modalList = [];
const changeListeners = new Set();

/** Called after a word was edited, deleted or reverted from the dialog. */
export function onWordsChanged(fn) { changeListeners.add(fn); return () => changeListeners.delete(fn); }
function changed() { changeListeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }

export function dictLinks(w) {
  const q = window.Forms.lookupWord(w.w);
  const e = encodeURIComponent(q);
  const L = [
    ['Duden', t('links.duden'), 'https://www.duden.de/suchen/dudenonline/' + e],
    ['DWDS', t('links.dwds'), 'https://www.dwds.de/wb/' + e],
    ['Google Translate', t('links.gt'), 'https://translate.google.com/?sl=de&tl=' + (getLang() === 'en' ? 'en' : 'uk') + '&text=' + encodeURIComponent(speakText(w)) + '&op=translate'],
    ['Wiktionary', t('links.wiktionary'), 'https://de.wiktionary.org/wiki/' + e],
  ];
  if (w.t === 'Verb') L.push(['Verbformen', t('links.conj'), 'https://www.verbformen.de/konjugation/?w=' + e]);
  else if (w.t === 'Substantiv') L.push(['Verbformen', t('links.decl'), 'https://www.verbformen.de/deklination/substantive/?w=' + e]);
  else if (w.t === 'Adjektiv') L.push(['Verbformen', t('links.declComp'), 'https://www.verbformen.de/deklination/adjektive/?w=' + e]);
  L.push(
    ['Glosbe', t('links.glosbe'), 'https://glosbe.com/de/uk/' + e],
    ['Reverso Context', t('links.reverso'), 'https://context.reverso.net/translation/german-english/' + e],
    ['Linguee', t('links.linguee'), 'https://www.linguee.com/german-english/search?query=' + e],
    ['Forvo', t('links.forvo'), 'https://forvo.com/word/' + e + '/#de'],
    ['Leipzig Corpora', t('links.leipzig'), 'https://corpora.uni-leipzig.de/de/res?corpusId=deu_news_2024&word=' + e],
    ['Google Images', t('links.images'), 'https://www.google.com/search?tbm=isch&q=' + e],
  );
  return '<div class="links">' + L.map(l => '<a href="' + l[2] + '" target="_blank" rel="noopener">' + esc(l[0]) + ' <b>' + esc(l[1]) + '</b></a>').join('') + '</div>';
}

function table(head, rows) {
  return '<table class="ftab">' + (head ? '<tr>' + head.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr>' : '') +
    rows.map(r => '<tr>' + r.map(c => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</table>';
}
function tabbed(id, items) {
  return '<div class="forms-tabs" data-tabs="' + id + '">' + items.map((it, i) =>
    '<button type="button" data-tab="' + i + '" class="' + (i ? '' : 'on') + '">' + esc(it.name) + '</button>').join('') + '</div>' +
    items.map((it, i) => '<div data-pane="' + id + '-' + i + '"' + (i ? ' hidden' : '') + '>' + it.html + '</div>').join('');
}

function formsHtml(w) {
  const F = window.Forms;
  const NOTE = '<div class="gen-note">' + esc(t('forms.note')) + '</div>';
  if (w.t === 'Substantiv') {
    const d = F.declineNoun(w);
    let h = '<div class="kv" style="margin-bottom:8px"><dt>' + esc(t('forms.singular')) + '</dt><dd>' + headHtml(w) + '</dd><dt>' + esc(t('forms.plural')) + '</dt><dd>' +
      (w.p && w.p !== '-' ? '<span class="art die">die</span> ' + esc(w.p) : '<span class="muted">' + esc(t('forms.noPlural')) + '</span>') + '</dd></div>';
    if (d) h += table([t('forms.case'), t('forms.singular'), t('forms.plural')], d.rows) +
      (d.type === 'weak' ? '<div class="gen-note">' + esc(t('forms.weak')) + '</div>' : '') +
      (d.type === 'adj' ? '<div class="gen-note">' + esc(t('forms.adjNoun', { form: 'ein ' + String(w.w).replace(/\(r\)$/, '') + (w.a === 'der' ? 'r' : '') })) + '</div>' : '') +
      (d.rare ? '<div class="gen-note">' + esc(t('forms.rarePlural')) + '</div>' : '') + NOTE;
    return h;
  }
  if (w.t === 'Verb') {
    const c = F.conjugate(w);
    let h = '<div class="kv" style="margin-bottom:8px"><dt>Infinitiv</dt><dd><b>' + esc(w.w) + '</b></dd>' +
      '<dt>Präteritum</dt><dd>' + esc(w.prt || '—') + '</dd><dt>Perfekt</dt><dd>' + esc(w.prf || '—') + '</dd>' +
      (c ? '<dt>Partizip I</dt><dd>' + esc(c.partizip1) + '</dd>' : '') + '</div>';
    if (c) h += tabbed('v' + w.n, c.tenses.map(x => ({ name: x.name, html: (x.auxAlt ? '<div class="gen-note">' + esc(t('forms.auxAlt', { aux: x.auxAlt })) + '</div>' : '') + table(null, x.rows) }))) + NOTE;
    return h;
  }
  if (w.t === 'Adjektiv') {
    const c = F.comparison(w);
    const d = F.declineAdj(w);
    let h = '';
    if (c) h += '<div class="kv" style="margin-bottom:8px"><dt>Positiv</dt><dd><b>' + esc(c.pos) + '</b></dd><dt>Komparativ</dt><dd>' + esc(c.comp) +
      '</dd><dt>Superlativ</dt><dd>' + esc(c.sup) + '</dd></div>' +
      (c.generated ? '<div class="gen-note">' + esc(t('forms.compGenerated')) + '</div>' : '');
    if (d) h += tabbed('a' + w.n, d.tables.map(x => ({ name: t('forms.adj.' + x.key), html: table(d.head, x.rows) }))) + NOTE;
    return h;
  }
  return '';
}

function progressHtml(w) {
  const c = progress.card(w.n);
  const st = statusOf(w.n);
  const note = w.custom ? t('word.progress.custom') : t('word.progress.note');
  if (!c) {
    return '<div class="srs-box"><div><b>' + esc(statusLabel('new')) + '</b><span>' + esc(t('word.progress.none')) + '</span></div></div>' +
      '<p class="muted small">' + esc(note) + ' <a href="#help/learning" data-close>' + esc(t('help.statusLink')) + '</a></p>';
  }
  return '<div class="srs-box">' +
    '<div><b><span class="dot st-' + STATUS_DOT[st] + '"></span> ' + esc(statusLabel(st)) + '</b><span>' + esc(t('word.progress.state')) + (c._pending ? ' · ' + esc(t('word.progress.pending')) : '') + '</span></div>' +
    '<div><b>' + esc(fmtDateTime(c.last_review)) + '</b><span>' + esc(t('word.progress.last')) + '</span></div>' +
    '<div><b>' + esc(fmtDateTime(c.due)) + '</b><span>' + esc(t('word.progress.due')) + '</span></div>' +
    '<div><b>' + esc(c.reps) + ' / ' + esc(c.lapses) + '</b><span>' + esc(t('word.progress.repsLapses')) + '</span></div>' +
    '<div><b>' + esc(t('word.progress.days', { n: (Math.round(c.stability * 10) / 10).toLocaleString() })) + '</b><span>' + esc(t('word.progress.stability')) + '</span></div>' +
    '</div><p class="muted small">' + esc(note) + ' <a href="#help/learning" data-close>' + esc(t('help.statusLink')) + '</a></p>' +
    (getState().session && !w.custom ? '<details class="wd-hist" data-hist="' + w.n + '"><summary>' + esc(t('progress.drawer.history')) + '</summary><div class="wd-hist-body"><div class="loading">' + esc(t('common.loading')) + '</div></div></details>' : '');
}

function listsHtml(w) {
  if (w.custom) return '';
  if (!getState().session) {
    return '<div class="wd-section"><h3>' + esc(t('lists.title')) + '</h3><p class="muted small">' + esc(t('lists.anonHint')) + ' <a href="#login" data-close>' + esc(t('nav.login')) + '</a></p></div>';
  }
  if (!lists.available()) return '';
  const mine = lists.listsOf(w.n);
  return '<div class="wd-section"><h3>' + esc(t('lists.title')) + '</h3><div class="tag-chips">' +
    mine.map(l => '<span class="chip tag-list">📁 <a href="#vocab/list/' + l.id + '" data-close>' + esc(l.name) + '</a>' +
      '<button type="button" class="chip-x" data-unlist="' + l.id + '" aria-label="' + esc(t('lists.removeFrom', { name: l.name })) + '">✕</button></span>').join('') +
    '<button type="button" class="btn small" data-act="addlist">＋ ' + esc(t('lists.addTo')) + '</button></div></div>';
}

const RATING_KEYS = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' };
const STATE_KEYS = { 0: 'new', 1: 'learning', 2: 'review', 3: 'relearning' };
function ivlText(ms) {
  const d = ms / 86400000;
  if (d < 1 / 24) return t('learn.ivl.min', { n: Math.max(1, Math.round(ms / 60000)) }).replace('≈', '');
  if (d < 1) return t('learn.ivl.hour', { n: Math.round(ms / 3600000) }).replace('≈', '');
  if (d < 31) return t('learn.ivl.day', { n: Math.round(d) }).replace('≈', '');
  if (d < 365) return t('learn.ivl.month', { n: Math.round(d / 30.4) }).replace('≈', '');
  return t('learn.ivl.year', { n: (Math.round(d / 36.5) / 10).toLocaleString() }).replace('≈', '');
}

/** Review history of the word (signed in; own rows by RLS), loaded when the section opens. */
async function loadHistory(box, id) {
  const c = progress.card(id);
  const { data, error } = await supabase.from('review_history')
    .select('reviewed_at, rating, typed_answer, was_correct, answer_mode, state_before, state_after, due_after')
    .eq('user_id', getState().user.id).eq('vocab_id', id).order('reviewed_at', { ascending: false }).limit(500);
  if (!box.isConnected) return;
  if (error) { box.innerHTML = '<div class="msg msg-error" role="alert">' + esc(t('progress.loadFailed')) + '</div>'; return; }
  if (!data.length) { box.innerHTML = '<p class="muted">' + esc(t(c && c.source === 'migration' ? 'progress.drawer.noHistoryMigrated' : 'progress.drawer.noHistory')) + '</p>'; return; }
  const mode = r => (r.answer_mode === 'voice' ? '🎤 ' : r.answer_mode === 'typed' ? '⌨ ' : '');
  const verdict = r => (r.was_correct === true ? '✓' : r.was_correct === false ? '✗' : r.typed_answer ? '≈' : '');
  box.innerHTML = '<div class="table-wrap"><table class="stats hist-table"><thead><tr><th>' + esc(t('progress.col.date')) + '</th><th>' + esc(t('progress.drawer.rating')) +
    '</th><th>' + esc(t('progress.drawer.answer')) + '</th><th>' + esc(t('progress.drawer.interval')) + '</th><th>' + esc(t('progress.drawer.change')) + '</th></tr></thead><tbody>' +
    data.map(r => '<tr><td>' + esc(fmtDateTime(r.reviewed_at)) + '</td><td><span class="rate-tag rate-' + RATING_KEYS[r.rating] + '">' + esc(t('learn.rate.' + RATING_KEYS[r.rating])) + '</span></td><td>' +
      (r.typed_answer ? mode(r) + esc(r.typed_answer) + ' <b>' + verdict(r) + '</b>' : '<span class="muted">' + esc(t('progress.drawer.noAnswer')) + '</span>') + '</td><td>' +
      esc(ivlText(Date.parse(r.due_after) - Date.parse(r.reviewed_at))) + '</td><td class="muted small">' + esc(t('progress.fsrsState.' + STATE_KEYS[r.state_before])) + ' → ' +
      esc(t('progress.fsrsState.' + STATE_KEYS[r.state_after])) + '</td></tr>').join('') + '</tbody></table></div><p class="muted small">' + esc(t('progress.drawer.count', { n: data.length })) + '</p>';
}

/** "Add to a list": tick the lists the word belongs to, or create a new one with it. */
function addToListDialog(id) {
  const html = '<form method="dialog" id="al-form"><h2>' + esc(t('lists.addTo')) + '</h2>' +
    (lists.all().length ? '<div class="al-lists">' + lists.all().map(l => '<label class="check"><input type="checkbox" data-l="' + l.id + '"' + (l.items.has(id) ? ' checked' : '') + '> 📁 ' +
      esc(l.name) + ' <span class="muted small">' + l.items.size + '</span></label>').join('') + '</div>' : '<p class="muted">' + esc(t('lists.noneYet')) + '</p>') +
    '<div class="row dlg-actions"><button type="button" class="btn" id="al-new">＋ ' + esc(t('lists.create')) + '</button><span class="spacer"></span>' +
    '<button type="button" class="btn primary" data-dlg-close>' + esc(t('common.close')) + '</button></div></form>';
  const dlg = openDialog(html, { label: t('lists.addTo') });
  dlg.addEventListener('change', async e => {
    const cb = e.target.closest('[data-l]');
    if (!cb) return;
    cb.disabled = true;
    try {
      if (cb.checked) await lists.add(+cb.dataset.l, [id]); else await lists.removeItem(+cb.dataset.l, id);
    } catch (err) { cb.checked = !cb.checked; toast(err && err.code === '54000' ? t('lists.limitItems', { n: lists.MAX_ITEMS }) : errorText(err)); }
    cb.disabled = false;
  });
  dlg.querySelector('#al-new').addEventListener('click', () => {
    dlg.close();
    createListDialog([id], { onDone: l => toast(t('lists.added', { name: l.name })) });
  });
}

function wordDetail(w) {
  const n = w.n;
  const forms = formsHtml(w);
  const idx = modalList.indexOf(n);
  const nav = modalList.length > 1 && idx >= 0 ?
    '<button class="btn small" data-act="prev" ' + (idx <= 0 ? 'disabled' : '') + ' title="' + esc(t('word.prev')) + '" aria-label="' + esc(t('word.prev')) + '">←</button>' +
    '<span class="muted small">' + (idx + 1) + ' / ' + modalList.length + '</span>' +
    '<button class="btn small" data-act="next" ' + (idx >= modalList.length - 1 ? 'disabled' : '') + ' title="' + esc(t('word.next')) + '" aria-label="' + esc(t('word.next')) + '">→</button>' : '';
  return '' +
    '<div class="wd-head">' +
      '<div style="min-width:0">' +
        '<div class="row"><h2 class="wd-title">' + headHtml(w) + '</h2>' + speakBtn(speakText(w)) + '</div>' +
        '<div class="wd-sub">' +
          '<span>№ ' + n + '</span>' + lvlChip(w.l) + '<span class="chip">' + esc(w.t) + (posName(w.t) !== w.t ? ' · ' + esc(posName(w.t)) : '') + '</span>' +
          (w.custom ? '<span class="chip mine">' + esc(t('word.mine')) + '</span>' : '') + (w.edited ? '<span class="chip mine">' + esc(t('word.edited')) + '</span>' : '') +
          (w.ipa ? '<span>' + esc(w.ipa) + '</span>' : '') +
          (w.h ? '<span class="freq" style="color:var(--accent)" title="' + esc(t('word.freq')) + '">' + stars(w.h) + '</span>' : '') +
          (w.fr ? '<a class="small" href="' + DEREWO_URL + '" target="_blank" rel="noopener" title="' + esc(t('word.derewoTitle', { k: w.fk })) + '">' + esc(t('word.derewo', { r: w.fr, k: w.fk })) + '</a>' : '') +
          (pluralText(w) ? '<span>' + esc(pluralText(w)) + '</span>' : '') +
        '</div>' +
      '</div>' +
      '<div class="row wd-close">' + nav + '<button class="btn small" data-close title="' + esc(t('word.close')) + '" aria-label="' + esc(t('word.close')) + '">✕</button></div>' +
    '</div>' +
    (w.custom ? '' : tagChipsHtml(vocab.get(n) || { pos: '' }, true)) +
    '<div class="wd-section"><h3>' + esc(t('word.translation')) + '</h3><div class="tr-grid">' +
      '<b>UK</b><div>' + esc(w.uk || '—') + '</div><b>EN</b><div>' + esc(w.en || '—') + '</div></div></div>' +
    (w.bde ? '<div class="wd-section"><h3>' + esc(t('word.example')) + '</h3><div class="example">' + speakBtn(w.bde) +
      '<div><div class="de">' + esc(w.bde) + '</div><div class="muted">' + esc(w.buk || '') + '</div></div></div></div>' : '') +
    (w.rek || w.th || w.no ? '<div class="wd-section"><dl class="kv">' +
      (w.rek ? '<dt>' + esc(t('word.rektion')) + '</dt><dd>' + esc(w.rek) + '</dd>' : '') +
      (w.th ? '<dt>' + esc(t('words.theme')) + '</dt><dd>' + esc(w.th) + '</dd>' : '') +
      (w.no ? '<dt>' + esc(t('word.note')) + '</dt><dd>' + esc(w.no) + '</dd>' : '') + '</dl></div>' : '') +
    listsHtml(w) +
    (forms ? '<div class="wd-section"><h3>' + esc(t('word.forms')) + '</h3>' + forms + '</div>' : '') +
    '<div class="wd-section"><h3>' + esc(t('word.links')) + '</h3>' + dictLinks(w) + '</div>' +
    '<div class="wd-section"><h3>' + esc(t('word.progress.title')) + '</h3>' + progressHtml(w) +
      '<div class="row">' +
        '<span class="spacer"></span>' +
        (w.custom ? '<a class="btn small" href="#add/' + n + '">✎ ' + esc(t('word.edit')) + '</a>' : '') +
        (w.custom ? '<button class="btn small" data-act="delete">🗑 ' + esc(t('word.delete')) + '</button>' : '') +
        (w.edited ? '<button class="btn small" data-act="revert">↺ ' + esc(t('word.revert')) + '</button>' : '') +
      '</div>' +
    '</div>';
}

export function openWord(n, list) {
  const w = S.byNr.get(+n);
  if (!w) return;
  if (list) modalList = list;
  if (modalNr !== w.n && getState().session) lists.load().catch(e => console.warn('lists', e));
  modalNr = w.n;
  $mbox.innerHTML = wordDetail(w);
  $modal.hidden = false;
  document.body.style.overflow = 'hidden';
  $modal.scrollTop = 0;
}
export function closeModal() {
  if ($modal.hidden) return;
  $modal.hidden = true; modalNr = null; document.body.style.overflow = '';
}
export function isOpen() { return !$modal.hidden; }
function stepModal(d) {
  const i = modalList.indexOf(modalNr);
  if (i < 0) return;
  const j = i + d;
  if (j >= 0 && j < modalList.length) openWord(modalList[j]);
}

function deleteCustom(n) {
  const w = S.byNr.get(n);
  if (!w || !w.custom || !confirm(t('word.deleteConfirm', { w: w.w }))) return;
  S.custom = S.custom.filter(c => c.n !== n); saveCustom();
  S.words = S.words.filter(x => x.n !== n); S.byNr.delete(n);
  closeModal(); changed(); toast(t('word.deleted'));
}
function revertWord(n) {
  const w = S.byNr.get(n), orig = S.base.get(n);
  if (!w || !orig || !confirm(t('word.revertConfirm'))) return;
  EDITABLE.forEach(k => { w[k] = orig[k]; }); w.edited = false; prep(w);
  delete S.over[n]; saveOver();
  openWord(n); changed(); toast(t('word.reverted'));
}

$modal.addEventListener('click', e => {
  if (e.target.closest('[data-close]')) { closeModal(); return; }
  const un = e.target.closest('[data-unlist]');
  if (un) { lists.removeItem(+un.dataset.unlist, modalNr).catch(err => toast(errorText(err))); return; }
  if (e.target.closest('a[href^="#add/"]')) { closeModal(); return; }
  const a = e.target.closest('[data-act]');
  if (!a) return;
  const act = a.getAttribute('data-act');
  if (act === 'prev') stepModal(-1);
  if (act === 'next') stepModal(1);
  if (act === 'delete') deleteCustom(modalNr);
  if (act === 'revert') revertWord(modalNr);
  if (act === 'addlist') addToListDialog(modalNr);
});

// Tabs inside the forms tables.
$modal.addEventListener('click', e => {
  const b = e.target.closest('.forms-tabs button');
  if (!b) return;
  const box = b.parentElement, id = box.getAttribute('data-tabs');
  box.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  box.parentElement.querySelectorAll('[data-pane^="' + id + '-"]').forEach(p => { p.hidden = p.getAttribute('data-pane') !== id + '-' + b.getAttribute('data-tab'); });
});

// Keys while the dialog is open (capture phase, before the views' own handlers).
document.addEventListener('keydown', e => {
  if ($modal.hidden) return;
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
  if (e.key === 'Escape') { closeModal(); e.stopPropagation(); }
  else if (!typing && e.key === 'ArrowLeft') { stepModal(-1); e.stopPropagation(); }
  else if (!typing && e.key === 'ArrowRight') { stepModal(1); e.stopPropagation(); }
  else if (!typing) e.stopPropagation(); // other shortcuts belong to the page behind the dialog
}, true);

// Close when the route changes; refresh when progress changes while open.
window.addEventListener('hashchange', () => { if (!/^#(word|vocab)\/\d+$/.test(location.hash)) closeModal(); });
// The history loads when its section is opened.
$modal.addEventListener('toggle', e => {
  const d = e.target.closest && e.target.closest('[data-hist]');
  if (d && d.open && !d.dataset.loaded) { d.dataset.loaded = '1'; loadHistory(d.querySelector('.wd-hist-body'), +d.dataset.hist); }
}, true);
lists.onChange(() => { if (modalNr != null && !$modal.hidden) { const y = $modal.scrollTop; openWord(modalNr); $modal.scrollTop = y; } });
progress.onChange(() => { if (modalNr != null && !$modal.hidden) { const y = $modal.scrollTop; openWord(modalNr); $modal.scrollTop = y; } });
