// #add and #add/:id (from js/app.js): local custom words and local edits of shared words,
// plus DeReWo suggestions. Custom words stay on this device; on the account import they
// are sent as proposals (ARCHITECTURE §2.6).
import { S, prep, saveCustom, saveOver, addCustomWord, themes } from '../data/words.js';
import { t } from '../core/i18n.js';
import { toast } from '../core/dom.js';
import { loadJson, saveJson } from '../core/settings.js';
import { speak, speakBtn, speakText } from '../core/speech.js';
import { getState } from '../core/auth.js';
import { openWord, dictLinks } from './word-detail.js';
import { startList } from './practice/common.js';
import { esc, opts, headHtml, lvlChip, miniList, LEVELS, TYPES, DEREWO_URL, collator } from './ui.js';

const FIELDS = ['w', 'a', 'p', 't', 'l', 'h', 'uk', 'en', 'ipa', 'prt', 'prf', 'stg', 'rek', 'bde', 'buk', 'th', 'no'];
let el = null;
let nav = null;
let CANDS = null;
let candHidden = [];
const candCfg = { lvl: '', type: '', show: 30 };

function renderAdd(editNr) {
  const w = editNr ? S.byNr.get(+editNr) : null;
  const v = w || { t: 'Substantiv', l: 'A1', h: 3 };
  const f = (id, label, cls, extra) => '<label class="field ' + (cls || '') + '">' + label + '<input type="text" id="a-' + id + '" value="' + esc(v[id] || '') + '"' + (extra || '') + '></label>';
  const mine = S.words.filter(x => x.custom);
  el.innerHTML = '' +
    '<div class="page-head"><div><h1>' + (w ? 'Редагувати слово № ' + w.n : 'Додати нове слово') + '</h1><div class="muted">' +
      (w && !w.custom ? 'Зміни зберігаються у вашому браузері поверх спільного словника; оригінал можна повернути.' : 'Нові слова отримують власний номер і з\'являються в усіх розділах.') + '</div></div>' +
      (w ? '<a class="btn" href="#add">+ Нове слово</a>' : '') + '</div>' +
    '<p class="muted small">' + esc(t(getState().session ? 'add.localNoteSignedIn' : 'add.localNote')) + '</p>' +
    '<form class="card" id="add-form" autocomplete="off"><div class="form-grid">' +
      f('w', 'Слово (Wort) *', 'span2', ' required placeholder="напр. Hund / gehen / schön"') +
      '<label class="field">Артикль<select id="a-a">' + opts([['', '—'], 'der', 'die', 'das'], v.a || '') + '</select></label>' +
      f('p', 'Множина (Plural)', '', ' placeholder="Hunde, - (немає), -en"') +
      '<label class="field">Частина мови *<select id="a-t">' + opts(TYPES, v.t) + '</select></label>' +
      '<label class="field">Рівень<select id="a-l">' + opts(LEVELS, v.l || 'A1') + '</select></label>' +
      '<label class="field">Частотність (1–5)<select id="a-h">' + opts([1, 2, 3, 4, 5], v.h || 3) + '</select></label>' +
      f('ipa', 'Вимова (IPA)', '', ' placeholder="[hʊnt]"') +
      f('uk', 'Переклад українською *', 'span2', ' required') +
      f('en', 'Переклад англійською', 'span2') +
      f('prt', 'Präteritum (er/sie/es)', '', ' placeholder="ging / machte auf"') +
      f('prf', 'Perfekt', '', ' placeholder="ist gegangen"') +
      f('stg', 'Steigerung', '', ' placeholder="schöner – am schönsten"') +
      f('rek', 'Керування (Rektion)', '', ' placeholder="auf + Akk."') +
      f('bde', 'Приклад (DE)', 'span2') + f('buk', 'Приклад (UK)', 'span2') +
      '<label class="field span2">Тема<input type="text" id="a-th" list="themes" value="' + esc(v.th || '') + '" placeholder="напр. Їжа, Робота"><datalist id="themes">' + themes(collator).map(x => '<option value="' + esc(x) + '">').join('') + '</datalist></label>' +
      f('no', 'Нотатка', 'span2') +
      '<div class="span4" id="a-dup"></div>' +
      '<div class="span4 row"><span class="muted small">Підглянути у словниках:</span>' +
        ['Duden', 'DWDS', 'Google Translate', 'Wiktionary', 'Verbformen'].map(x => '<button type="button" class="btn small" data-look="' + x + '">' + x + '</button>').join('') +
        '<button type="button" class="btn small" id="a-auto" title="Заповнити Präteritum/Perfekt для слабкого дієслова або Steigerung">⚡ Автоформи</button>' +
        '<button type="button" class="btn small" id="a-say">🔊</button></div>' +
    '</div><div class="row" style="margin-top:14px"><span class="spacer"></span>' +
      (w ? '<button type="button" class="btn" id="a-cancel">Скасувати</button>' : '') +
      '<button class="btn primary big">' + (w ? '💾 Зберегти зміни' : '➕ Додати слово') + '</button></div></form>' +
    '<div class="card" style="margin-top:14px"><div class="row"><h2 style="margin:0">Мої слова (' + mine.length + ')</h2><span class="spacer"></span>' +
      (mine.length ? '<button class="btn small" id="a-cards">🃏 Вчити картками</button>' : '') + '</div>' +
      (mine.length ? miniList(mine.slice().reverse(), x => '<a class="btn small" href="#add/' + x.n + '">✎</a>') : '<div class="empty">Ви ще не додали власних слів.</div>') + '</div>' +
    (w ? '' : '<div class="card" style="margin-top:14px" id="cand-box"><div class="empty">Завантаження пропозицій…</div></div>');

  const val = id => el.querySelector('#a-' + id).value.trim();
  const dupCheck = () => {
    const k = window.Forms.lookupWord(val('w')).toLowerCase();
    const d = k ? S.words.filter(x => x._k === k && (!w || x.n !== w.n)) : [];
    el.querySelector('#a-dup').innerHTML = d.length ? '<div class="warn">⚠ Таке слово вже є: ' + d.map(x =>
      '<a href="#" data-open="' + x.n + '">№ ' + x.n + ' ' + esc(x.w) + ' (' + esc(x.t) + ')</a>').join(', ') + '. Можна все одно додати (наприклад, інше значення).</div>' : '';
  };
  el.querySelector('#a-w').addEventListener('input', dupCheck); dupCheck();
  el.querySelectorAll('[data-look]').forEach(b => b.addEventListener('click', () => {
    const tmp = { w: val('w') || 'Wort', a: val('a'), t: val('t') };
    const div = document.createElement('div'); div.innerHTML = dictLinks(tmp);
    const a = [...div.querySelectorAll('a')].find(x => x.textContent.startsWith(b.getAttribute('data-look')));
    if (a) window.open(a.href, '_blank', 'noopener');
  }));
  el.querySelector('#a-say').addEventListener('click', () => speak((val('a') ? val('a') + ' ' : '') + val('w')));
  el.querySelector('#a-auto').addEventListener('click', () => {
    const tp = val('t'), word = val('w').replace(/^sich\s+/, '');
    if (tp === 'Verb' && word) {
      const stem = word.replace(/e?n$/, '');
      const insep = /^(be|ge|er|ver|zer|ent|emp|miss)/.test(word) || /ieren$/.test(word);
      const e = /[dt]$/.test(stem) || /[^aeiouäöülrh][mn]$/.test(stem) ? 'e' : '';
      if (!val('prt')) el.querySelector('#a-prt').value = stem + e + 'te';
      if (!val('prf')) el.querySelector('#a-prf').value = 'hat ' + (insep ? '' : 'ge') + stem + e + 't';
      toast('Заповнено як для слабкого дієслова — перевірте!');
    } else if (tp === 'Adjektiv' && word) {
      const c = window.Forms.comparison({ w: word });
      if (c && !val('stg')) el.querySelector('#a-stg').value = c.comp + ' – ' + c.sup;
      toast('Ступені порівняння згенеровано — перевірте умлаут');
    } else toast('Автоформи доступні для дієслів і прикметників');
  });
  const cancel = el.querySelector('#a-cancel');
  if (cancel) cancel.addEventListener('click', () => history.back());
  if (!w) renderCandidates();
  const cards = el.querySelector('#a-cards');
  if (cards) cards.addEventListener('click', () => { startList(mine.map(x => x.n), 'Мої слова'); nav('#practice/cards'); });

  el.querySelector('#add-form').addEventListener('submit', e => {
    e.preventDefault();
    const data = {};
    FIELDS.forEach(k => { data[k] = k === 'h' ? +val(k) : val(k); });
    if (!data.w || !data.uk) { toast('Заповніть слово і переклад'); return; }
    if (data.t !== 'Substantiv') data.a = data.a || '';
    if (w && w.custom) {
      Object.assign(w, data); prep(w);
      S.custom = S.custom.map(c => c.n === w.n ? Object.assign({}, c, data) : c);
      saveCustom();
      toast('Зміни збережено');
    } else if (w) {
      const orig = S.base.get(w.n), diff = {};
      FIELDS.forEach(k => { if (String(orig[k] == null ? '' : orig[k]) !== String(data[k])) diff[k] = data[k]; });
      Object.assign(w, orig, diff, { edited: Object.keys(diff).length > 0 }); prep(w);
      if (Object.keys(diff).length) S.over[w.n] = diff; else delete S.over[w.n];
      saveOver();
      toast('Зміни збережено');
    } else {
      const obj = addCustomWord(data);
      toast('Слово № ' + obj.n + ' додано');
      renderAdd();
      openWord(obj.n, [obj.n]);
      return;
    }
    openWord(w.n);
    renderAdd(w.n);
  });
}

function candToWord(c) {
  const d = {};
  FIELDS.forEach(k => { d[k] = c[k] == null ? '' : c[k]; });
  d.h = +c.h || 3; d.fr = c.fr; d.fk = c.fk;
  d.no = 'Додано з частотного списку DeReWo';
  return d;
}

async function renderCandidates() {
  const box = el && el.querySelector('#cand-box');
  if (!box) return;
  if (!CANDS) {
    try { CANDS = await fetch('data/candidates.json?v=3').then(r => r.json()); }
    catch (e) { box.innerHTML = '<div class="empty">Не вдалося завантажити пропозиції</div>'; return; }
  }
  if (!el || !el.contains(box)) return;
  const have = new Set(S.words.map(w => w._k));
  const all = CANDS.filter(c => !have.has(window.Forms.lookupWord(c.w).toLowerCase()) && !candHidden.includes(c.w));
  const list = all.filter(c => (!candCfg.lvl || c.l === candCfg.lvl) && (!candCfg.type || c.t === candCfg.type));
  const part = list.slice(0, candCfg.show);
  box.innerHTML = '' +
    '<div class="row" style="margin-bottom:6px"><h2 style="margin:0">💡 Пропозиції: частотні слова, яких немає у словнику (' + all.length + ')</h2></div>' +
    '<p class="muted small" style="margin:0 0 10px">Ваш словник зіставлено з частотним списком <a href="' + DEREWO_URL + '" target="_blank" rel="noopener">DeReWo</a> ' +
      '(Institut für Deutsche Sprache, Mannheim; CC BY-NC 3.0): для ' + S.words.filter(w => w.fr).length + ' слів визначено ранг. ' +
      'Нижче — загальновживані слова з першої ~8000 лем, яких бракує. Переклади, рівні й форми підготовлені автоматично (Claude) — перегляньте перед додаванням. ' +
      'Додані слова потрапляють у «Мої слова».</p>' +
    '<div class="row" style="margin-bottom:8px">' +
      '<select id="cd-lvl">' + opts([['', 'Усі рівні']].concat(LEVELS), candCfg.lvl) + '</select>' +
      '<select id="cd-type">' + opts([['', 'Усі частини мови'], 'Substantiv', 'Verb', 'Adjektiv', 'Adverb', 'Präposition', 'Konjunktion', 'Pronomen'], candCfg.type) + '</select>' +
      '<span class="spacer"></span>' +
      (part.length ? '<button class="btn small primary" id="cd-all">➕ Додати всі показані (' + part.length + ')</button>' : '') +
      (candHidden.length ? '<button class="btn small ghost" id="cd-unhide">Повернути приховані (' + candHidden.length + ')</button>' : '') +
    '</div>' +
    (part.length ? '<table class="res-table"><tr><th>DeReWo</th><th>Слово</th><th>Переклад</th><th></th></tr>' + part.map(c =>
      '<tr><td class="muted">№ ' + c.fr + '</td>' +
      '<td><b>' + headHtml(c) + '</b>' + (c.p && c.p !== '-' ? '<div class="muted small">Pl. ' + esc(c.p) + '</div>' : '') +
        (c.prf ? '<div class="muted small">' + esc(c.prt) + ' · ' + esc(c.prf) + '</div>' : '') +
        '<div class="row" style="gap:4px;margin-top:2px"><span class="chip">' + esc(c.t) + '</span>' + lvlChip(c.l) + '</div></td>' +
      '<td>' + esc(c.uk) + '<div class="muted small">' + esc(c.en) + '</div></td>' +
      '<td style="white-space:nowrap">' + speakBtn(speakText(c)) +
        ' <a class="btn small ghost" href="https://www.duden.de/suchen/dudenonline/' + encodeURIComponent(c.w) + '" target="_blank" rel="noopener" title="Перевірити в Duden">Duden</a>' +
        ' <button class="btn small" data-cadd="' + esc(c.w) + '">➕</button>' +
        ' <button class="btn small ghost" data-chide="' + esc(c.w) + '" title="Приховати">✕</button></td></tr>').join('') + '</table>'
      : '<div class="empty">Немає пропозицій з такими фільтрами.</div>') +
    (list.length > part.length ? '<div class="more"><button class="btn" id="cd-more">Показати ще (' + (list.length - part.length) + ')</button></div>' : '');

  const re = () => renderCandidates();
  box.querySelector('#cd-lvl').addEventListener('change', e => { candCfg.lvl = e.target.value; candCfg.show = 30; re(); });
  box.querySelector('#cd-type').addEventListener('change', e => { candCfg.type = e.target.value; candCfg.show = 30; re(); });
  const more = box.querySelector('#cd-more'); if (more) more.addEventListener('click', () => { candCfg.show += 50; re(); });
  const un = box.querySelector('#cd-unhide'); if (un) un.addEventListener('click', () => { candHidden = []; saveJson('dwl.candHidden', candHidden); re(); });
  const addAll = box.querySelector('#cd-all');
  if (addAll) addAll.addEventListener('click', () => {
    if (!confirm('Додати ' + part.length + ' слів до «Мої слова»?')) return;
    part.forEach(c => addCustomWord(candToWord(c)));
    toast('Додано слів: ' + part.length); renderAdd();
  });
  box.querySelectorAll('[data-cadd]').forEach(b => b.addEventListener('click', () => {
    const c = CANDS.find(x => x.w === b.getAttribute('data-cadd'));
    const o = addCustomWord(candToWord(c));
    toast('Слово № ' + o.n + ' «' + o.w + '» додано'); renderAdd();
  }));
  box.querySelectorAll('[data-chide]').forEach(b => b.addEventListener('click', () => {
    candHidden.push(b.getAttribute('data-chide')); saveJson('dwl.candHidden', candHidden); re();
  }));
}

export async function render({ root, arg, navigate }) {
  nav = navigate;
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  await import('../data/words.js').then(m => m.ready());
  candHidden = loadJson('dwl.candHidden', []);
  el = document.createElement('div');
  root.innerHTML = '';
  root.appendChild(el);
  el.addEventListener('click', e => {
    const li = e.target.closest('[data-open]');
    if (li && !e.target.closest('[data-speak]')) {
      e.preventDefault();
      const box = li.closest('[data-list]');
      openWord(+li.getAttribute('data-open'), box ? box.getAttribute('data-list').split(',').map(Number) : null);
    }
  });
  renderAdd(arg || null);
}

export function destroy() { el = null; }
