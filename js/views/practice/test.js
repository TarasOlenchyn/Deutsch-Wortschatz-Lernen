// #practice/test (was #test): written answers, multiple choice, articles, plural, verb forms.
// Results are kept in this browser (dwl.tests); no FSRS effect.
import { t } from '../../core/i18n.js';
import { toast } from '../../core/dom.js';
import { loadJson, saveJson } from '../../core/settings.js';
import { speak, speakText } from '../../core/speech.js';
import { openWord } from '../word-detail.js';
import { esc, opts, shuffle, fmtDate, today, LEVELS } from '../ui.js';
import { words, wordByNr, ensureProgress, makeQuestion, inSet, startList, keys } from './common.js';

const TEST_MODES = () => [
  ['de-uk', t('test.mode.de-uk')], ['uk-de', t('test.mode.uk-de')], ['de-en', t('test.mode.de-en')],
  ['mc', t('test.mode.mc')], ['mc-de', t('test.mode.mc-de')], ['art', t('test.mode.art')],
  ['plural', t('test.mode.plural')], ['praet', t('test.mode.praet')], ['perfekt', t('test.mode.perfekt')],
];

let el = null;
let cfg = null;
let T = null;
let nav = null;
let cleanup = [];

export function testHistoryHtml() {
  const tests = loadJson('dwl.tests', []);
  if (!tests.length) return '';
  return '<div class="card" style="margin-top:14px"><h3>' + esc(t('test.recent')) + '</h3><table class="stats"><tr><th>' + esc(t('test.date')) + '</th><th>' + esc(t('test.modeCol')) + '</th><th>' + esc(t('test.result')) + '</th></tr>' +
    tests.slice(-10).reverse().map(x => '<tr><td>' + fmtDate(x.d) + '</td><td>' + esc((TEST_MODES().find(m => m[0] === x.m) || [0, x.m])[1]) + '</td><td>' +
      x.s + ' / ' + x.t + ' (' + Math.round(100 * x.s / x.t) + '%)</td></tr>').join('') + '</table></div>';
}

function pool() {
  const c = cfg;
  return words().filter(w => {
    if (c.lvl && w.l !== c.lvl) return false;
    if (c.set !== 'all' && !inSet(w, c.set)) return false;
    if (c.mode === 'art' || c.mode === 'plural') {
      if (w.t !== 'Substantiv' || !w.a || /,/.test(w.w)) return false;
      if (c.mode === 'plural' && (!w.p || w.p === '-' || /^\(/.test(w.p))) return false;
    }
    if ((c.mode === 'praet' || c.mode === 'perfekt') && (w.t !== 'Verb' || !w.prf)) return false;
    if (c.mode === 'de-en' && !w.en) return false;
    return !!w.uk;
  });
}

function renderTest() {
  if (!T) return renderSetup();
  if (T.i >= T.qs.length) return renderResult();
  const q = T.qs[T.i];
  const fb = T.fb;
  el.innerHTML = '' +
    '<div class="flash-wrap">' +
      '<div class="row"><b>' + esc(TEST_MODES().find(m => m[0] === T.mode)[1]) + '</b><span class="spacer"></span>' +
        '<span class="muted">' + esc(t('test.question')) + '' + (T.i + 1) + ' / ' + T.qs.length + ' · ✓ ' + T.score + '</span><button class="btn small ghost" id="t-stop">' + esc(t('cards.end')) + '</button></div>' +
      '<div class="progress"><i style="width:' + (100 * T.i / T.qs.length) + '%"></i></div>' +
      '<div class="card">' +
        '<div class="test-q">' + q.prompt + '</div><div class="test-hint">' + esc(q.hint).replace(/&lt;|&gt;/g, '') + '</div>' +
        (q.choices
          ? '<div class="choices' + (q.mode === 'art' ? ' art3' : '') + '">' + q.choices.map((c, i) => '<button class="btn" data-ch="' + esc(c.n) + '"' + (fb ? ' disabled' : '') + '>' +
            (q.mode !== 'art' ? '<span class="kbd">' + (i + 1) + '</span> ' : '') + c.html + '</button>').join('') + '</div>'
          : '<form class="test-input" id="t-form" autocomplete="off"><input type="text" id="t-ans" autocapitalize="off" spellcheck="false" placeholder="' + esc(t('test.placeholder')) + '"' +
            (fb ? ' disabled value="' + esc(fb.given) + '"' : '') + '><button class="btn primary"' + (fb ? ' disabled' : '') + '>' + esc(t('test.check')) + '</button></form>' +
            (!fb && /de|praet|perfekt|plural/.test(q.mode) ? '<div class="row" style="margin-top:6px">' + ['ä', 'ö', 'ü', 'ß', 'Ä', 'Ö', 'Ü'].map(c => '<button class="btn small" data-ins="' + c + '">' + c + '</button>').join('') + '</div>' : '')) +
        (fb ? '<div class="feedback ' + (fb.ok ? 'ok' : 'bad') + '">' + (fb.ok ? t('test.correct') : t('test.wrong')) + '' + esc(t('test.answer')) + '<b>' + esc(q.answer) + '</b></div>' +
          '<div class="row" style="margin-top:12px"><button class="btn small ghost" data-open="' + q.n + '">' + esc(t('test.aboutWord')) + '</button><span class="spacer"></span>' +
          (!fb.ok && !q.choices ? '<button class="btn small" id="t-accept">' + esc(t('test.accept')) + '</button>' : '') +
          '<button class="btn primary" id="t-next">' + esc(t('test.next')) + ' <span class="kbd">Enter</span></button></div>' : '') +
      '</div>' +
    '</div>';
  const inp = el.querySelector('#t-ans');
  if (inp && !fb) inp.focus();
  const form = el.querySelector('#t-form');
  if (form) form.addEventListener('submit', e => { e.preventDefault(); answer(inp.value); });
  el.querySelectorAll('[data-ins]').forEach(b => b.addEventListener('click', () => {
    const c = b.getAttribute('data-ins'); const s = inp.selectionStart; inp.value = inp.value.slice(0, s) + c + inp.value.slice(inp.selectionEnd);
    inp.focus(); inp.setSelectionRange(s + 1, s + 1);
  }));
  el.querySelectorAll('[data-ch]').forEach(b => b.addEventListener('click', () => answer(b.getAttribute('data-ch'))));
  const nx = el.querySelector('#t-next');
  if (nx) { nx.addEventListener('click', nextQ); nx.focus(); }
  const ac = el.querySelector('#t-accept');
  if (ac) ac.addEventListener('click', () => { T.fb.ok = true; T.results[T.i].ok = true; T.score++; nextQ(); });
  el.querySelector('#t-stop').addEventListener('click', () => { T.qs = T.qs.slice(0, T.i + (fb ? 1 : 0)); T.i = T.qs.length; renderTest(); });
}

function answer(a) {
  const q = T.qs[T.i];
  const ok = !!q.check(a);
  let given = a;
  if (q.choices) { const c = q.choices.find(x => String(x.n) === String(a)); given = c ? c.html.replace(/<[^>]+>/g, '') : a; }
  T.fb = { ok, given };
  if (ok) T.score++;
  T.results[T.i] = { n: q.n, given, ok, answer: q.answer, prompt: q.prompt };
  renderTest();
  if (q.mode === 'art' || q.mode === 'uk-de' || q.mode === 'mc-de') speak(speakText(wordByNr(q.n)));
}
function nextQ() { T.i++; T.fb = null; renderTest(); }

function renderSetup() {
  el.innerHTML = '' +
    '<div class="page-head"><div><h1>' + esc(t('test.title')) + '</h1><div class="muted">' + esc(t('test.subtitle')) + '</div></div></div>' +
    '<p class="muted">' + esc(t('practice.noEffectLong')) + '</p>' +
    '<div class="card"><div class="form-grid">' +
      '<label class="field span2">' + esc(t('test.modeCol')) + '<select id="t-mode">' + opts(TEST_MODES(), cfg.mode) + '</select></label>' +
      '<label class="field">' + esc(t('words.level')) + '<select id="t-lvl">' + opts([['', t('cards.all')]].concat(LEVELS), cfg.lvl) + '</select></label>' +
      '<label class="field">' + esc(t('test.count')) + '<select id="t-count">' + opts([[10, '10'], [20, '20'], [30, '30'], [50, '50']], cfg.count) + '</select></label>' +
      '<label class="field span2">' + esc(t('test.words')) + '<select id="t-set">' + opts([['all', t('practice.set.all')], ['studied', t('practice.set.studied')], ['new', t('practice.set.new')], ['hard', t('practice.set.hard')]], cfg.set) + '</select></label>' +
      '<div class="field span2" style="justify-content:flex-end"><span class="muted" id="t-avail"></span></div>' +
    '</div><div class="row" style="margin-top:14px"><span class="spacer"></span><button class="btn primary big" id="t-start">' + esc(t('test.start')) + '</button></div></div>' +
    testHistoryHtml();
  const avail = () => { el.querySelector('#t-avail').textContent = t('test.avail') + pool().length; };
  ['mode', 'lvl', 'count', 'set'].forEach(k => el.querySelector('#t-' + k).addEventListener('change', e => {
    cfg[k] = k === 'count' ? +e.target.value : e.target.value; saveJson('dwl.testcfg', cfg); avail();
  }));
  avail();
  el.querySelector('#t-start').addEventListener('click', () => {
    const p = pool();
    if (p.length < 4) { toast(t('test.tooFew')); return; }
    const qs = shuffle(p.slice()).slice(0, cfg.count).map(w => makeQuestion(w, cfg.mode, p));
    T = { mode: cfg.mode, qs, i: 0, score: 0, results: [], fb: null };
    renderTest();
  });
}

function renderResult() {
  const total = T.results.length;
  if (!T.saved && total) {
    const tests = loadJson('dwl.tests', []);
    tests.push({ d: today(), m: T.mode, s: T.score, t: total });
    saveJson('dwl.tests', tests.slice(-50));
    T.saved = true;
  }
  const wrong = T.results.filter(r => !r.ok);
  el.innerHTML = '' +
    '<div class="page-head"><div><h1>' + esc(t('test.resultTitle')) + '' + T.score + ' / ' + total + (total ? ' (' + Math.round(100 * T.score / total) + '%)' : '') + '</h1>' +
      '<div class="muted">' + esc(TEST_MODES().find(m => m[0] === T.mode)[1]) + '</div></div>' +
      '<div class="row">' + (wrong.length ? '<button class="btn" id="t-learn">' + esc(t('practice.mistakesAsCards')) + '</button>' : '') +
      '<button class="btn primary" id="t-again">' + esc(t('test.again')) + '</button></div></div>' +
    '<div class="card"><table class="res-table"><tr><th>#</th><th>' + esc(t('test.questionCol')) + '</th><th>' + esc(t('test.yourAnswer')) + '</th><th>' + esc(t('test.rightCol')) + '</th><th></th></tr>' +
      T.results.map((r, i) => '<tr><td>' + (i + 1) + '</td><td>' + r.prompt + '</td><td>' + esc(r.given || '—') + '</td><td>' + esc(r.answer) + '</td><td class="' +
        (r.ok ? 'res-ok">✓' : 'res-bad">✗') + '</td></tr>').join('') + '</table></div>';
  el.querySelector('#t-again').addEventListener('click', () => { T = null; renderTest(); });
  const ln = el.querySelector('#t-learn');
  if (ln) ln.addEventListener('click', () => { startList(wrong.map(r => r.n), t('practice.mistakesTest')); T = null; nav('#practice/cards'); });
}

export async function render({ root, navigate }) {
  nav = navigate;
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  await Promise.all([import('../../data/words.js').then(m => m.ready()), ensureProgress()]);
  cfg = Object.assign({ mode: 'de-uk', lvl: '', set: 'all', count: 20 }, loadJson('dwl.testcfg', {}));
  if (cfg.set === 'learned') cfg.set = 'studied';
  el = document.createElement('div');
  root.innerHTML = '';
  root.appendChild(el);
  el.addEventListener('click', e => {
    const li = e.target.closest('[data-open]');
    if (li) openWord(+li.getAttribute('data-open'));
  });
  if (T && T.i >= T.qs.length) T = null;
  renderTest();
  cleanup = [keys(e => {
    if (!T || T.i >= T.qs.length) return;
    const q = T.qs[T.i];
    if (T.fb && e.key === 'Enter') { e.preventDefault(); nextQ(); }
    else if (!T.fb && q.choices) {
      const i = +e.key - 1;
      if (Number.isInteger(i) && i >= 0 && i < q.choices.length) answer(q.choices[i].n);
    }
  })];
}

export function destroy() { cleanup.forEach(fn => fn()); cleanup = []; el = null; }
