// #add and #add/:id: «Своє слово» — a word the learner keeps on this device only (session 12
// simplified it: no DeReWo suggestions, no local edits of shared words; the word base is
// platform content, ROADMAP session 11). When an anonymous learner signs in, the import
// dialog sends their own words to the server as proposals (propose_word, ARCHITECTURE §2.6).
import { S, prep, saveCustom, addCustomWord, themes } from '../data/words.js';
import { t } from '../core/i18n.js';
import { toast } from '../core/dom.js';
import { speak, speakBtn, speakText } from '../core/speech.js';
import { openWord, dictLinks } from './word-detail.js';
import { startList } from './practice/common.js';
import { esc, opts, miniList, LEVELS, TYPES, collator } from './ui.js';

const FIELDS = ['w', 'a', 'p', 't', 'l', 'h', 'uk', 'en', 'ipa', 'prt', 'prf', 'stg', 'rek', 'bde', 'buk', 'th', 'no'];
let el = null;
let nav = null;

function renderAdd(editNr) {
  const found = editNr ? S.byNr.get(+editNr) : null;
  const w = found && found.custom ? found : null; // shared words are platform content
  const v = w || { t: 'Substantiv', l: 'A1', h: 3 };
  const f = (id, label, cls, extra) => '<label class="field ' + (cls || '') + '">' + label + '<input type="text" id="a-' + id + '" value="' + esc(v[id] || '') + '"' + (extra || '') + '></label>';
  const mine = S.words.filter(x => x.custom);
  el.innerHTML = '' +
    '<div class="page-head"><div><h1>' + esc(w ? t('add.editTitle', { n: w.n }) : t('add.title')) + '</h1><div class="muted">' +
      esc(t('add.newNote')) + ' <a href="#help/source">' + esc(t('help.link')) + '</a></div></div>' +
      (w ? '<a class="btn" href="#add">+ ' + esc(t('add.newWord')) + '</a>' : '') + '</div>' +
    '<form class="card" id="add-form" autocomplete="off"><div class="form-grid">' +
      f('w', esc(t('add.f.w')), 'span2', ' required placeholder="' + esc(t('add.ph.w')) + '"') +
      '<label class="field">' + esc(t('add.f.a')) + '<select id="a-a">' + opts([['', '—'], 'der', 'die', 'das'], v.a || '') + '</select></label>' +
      f('p', esc(t('add.f.p')), '', ' placeholder="' + esc(t('add.ph.p')) + '"') +
      '<label class="field">' + esc(t('add.f.t')) + '<select id="a-t">' + opts(TYPES, v.t) + '</select></label>' +
      '<label class="field">' + esc(t('words.level')) + '<select id="a-l">' + opts(LEVELS, v.l || 'A1') + '</select></label>' +

      f('ipa', esc(t('stats.fill.ipa')), '', ' placeholder="[hʊnt]"') +
      f('uk', esc(t('add.f.uk')), 'span2', ' required') +
      f('en', esc(t('add.f.en')), 'span2') +
      f('prt', 'Präteritum (er/sie/es)', '', ' placeholder="ging / machte auf"') +
      f('prf', 'Perfekt', '', ' placeholder="ist gegangen"') +
      f('stg', 'Steigerung', '', ' placeholder="schöner – am schönsten"') +
      f('rek', esc(t('word.rektion')), '', ' placeholder="auf + Akk."') +
      f('bde', esc(t('add.f.bde')), 'span2') + f('buk', esc(t('add.f.buk')), 'span2') +
      '<label class="field span2">' + esc(t('words.theme')) + '<input type="text" id="a-th" list="themes" value="' + esc(v.th || '') + '" placeholder="' + esc(t('add.ph.th')) + '"><datalist id="themes">' + themes(collator).map(x => '<option value="' + esc(x) + '">').join('') + '</datalist></label>' +
      f('no', esc(t('word.note')), 'span2') +
      '<div class="span4" id="a-dup"></div>' +
      '<div class="span4 row"><span class="muted small">' + esc(t('add.lookUp')) + '</span>' +
        ['Duden', 'DWDS', 'Google Translate', 'Wiktionary', 'Verbformen'].map(x => '<button type="button" class="btn small" data-look="' + x + '">' + x + '</button>').join('') +
        '<button type="button" class="btn small" id="a-auto" title="' + esc(t('add.autoTitle')) + '">⚡ ' + esc(t('add.auto')) + '</button>' +
        '<button type="button" class="btn small" id="a-say" aria-label="' + esc(t('add.say')) + '">🔊</button></div>' +
    '</div><div class="row" style="margin-top:14px"><span class="spacer"></span>' +
      (w ? '<button type="button" class="btn" id="a-cancel">' + esc(t('common.cancel')) + '</button>' : '') +
      '<button class="btn primary big">' + esc(w ? '💾 ' + t('add.saveChanges') : '➕ ' + t('add.addWord')) + '</button></div></form>' +
    '<div class="card" style="margin-top:14px"><div class="row"><h2 style="margin:0">' + esc(t('add.mine', { n: mine.length })) + '</h2><span class="spacer"></span>' +
      (mine.length ? '<button class="btn small" id="a-cards">🃏 ' + esc(t('add.learnCards')) + '</button>' : '') + '</div>' +
      (mine.length ? miniList(mine.slice().reverse(), x => '<a class="btn small" href="#add/' + x.n + '" aria-label="' + esc(t('word.edit')) + '">✎</a>') : '<div class="empty">' + esc(t('add.noMine')) + '</div>') + '</div>' +
''

  const val = id => el.querySelector('#a-' + id).value.trim();
  const dupCheck = () => {
    const k = window.Forms.lookupWord(val('w')).toLowerCase();
    const d = k ? S.words.filter(x => x._k === k && (!w || x.n !== w.n)) : [];
    el.querySelector('#a-dup').innerHTML = d.length ? '<div class="warn">⚠ ' + esc(t('add.dup')) + ' ' + d.map(x =>
      '<a href="#" data-open="' + x.n + '">№ ' + x.n + ' ' + esc(x.w) + ' (' + esc(x.t) + ')</a>').join(', ') + '. ' + esc(t('add.dupHint')) + '</div>' : '';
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
      toast(t('add.autoVerb'));
    } else if (tp === 'Adjektiv' && word) {
      const c = window.Forms.comparison({ w: word });
      if (c && !val('stg')) el.querySelector('#a-stg').value = c.comp + ' – ' + c.sup;
      toast(t('add.autoAdj'));
    } else toast(t('add.autoNone'));
  });
  const cancel = el.querySelector('#a-cancel');
  if (cancel) cancel.addEventListener('click', () => history.back());
  const cards = el.querySelector('#a-cards');
  if (cards) cards.addEventListener('click', () => { startList(mine.map(x => x.n), t('practice.set.mine')); nav('#practice/cards'); });

  el.querySelector('#add-form').addEventListener('submit', e => {
    e.preventDefault();
    const data = {};
    FIELDS.forEach(k => { data[k] = k === 'h' ? (w && +w.h) || 3 : val(k); });
    if (!data.w || !data.uk) { toast(t('add.required')); return; }
    if (data.t !== 'Substantiv') data.a = data.a || '';
    if (w && w.custom) {
      Object.assign(w, data); prep(w);
      S.custom = S.custom.map(c => c.n === w.n ? Object.assign({}, c, data) : c);
      saveCustom();
      toast(t('add.saved'));
    } else {
      const obj = addCustomWord(data);
      toast(t('add.added', { n: obj.n }));
      renderAdd();
      openWord(obj.n, [obj.n]);
      return;
    }
    openWord(w.n);
    renderAdd(w.n);
  });
}

export async function render({ root, arg, navigate }) {
  nav = navigate;
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  await import('../data/words.js').then(m => m.ready());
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
