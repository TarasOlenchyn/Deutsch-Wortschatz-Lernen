// Shared parts of the practice modes (Cards, Test, Quiz). Practice never changes FSRS
// cards or points (ADR 0006 #4): results stay in this browser (dwl.tests, dwl.quiz).
import { S } from '../../data/words.js';
import * as progress from '../../data/progress.js';
import { t } from '../../core/i18n.js';
import { esc, headHtml, shuffle, statusOf, isDue, lapses } from '../ui.js';

// A word list handed over from another page (e.g. "practise this list" on #words).
let handover = null;
export function startList(nrs, title) { handover = { nrs: nrs.slice(), title }; }
export function takeList() { const h = handover; handover = null; return h; }

/** Practice sets, based on the FSRS status of each word. */
export function setOptions() {
  return [
    ['due', t('practice.set.due')], ['new', t('practice.set.new')], ['learning', t('practice.set.learning')],
    ['hard', t('practice.set.hard')], ['known', t('practice.set.learned')], ['studied', t('practice.set.studied')],
    ['all', t('practice.set.all')], ['mine', t('practice.set.mine')],
  ];
}

export function inSet(w, set) {
  const st = statusOf(w.n);
  if (set === 'due') return isDue(w.n);
  if (set === 'new') return st === 'new' && !w.custom;
  if (set === 'learning') return st === 'learning';
  if (set === 'hard') return lapses(w.n) >= 2;
  if (set === 'known') return st === 'learned';
  if (set === 'studied' || set === 'learned') return st !== 'new';
  if (set === 'mine') return !!w.custom;
  return true;
}

export function words() { return S.words; }
export function wordByNr(n) { return S.byNr.get(+n); }
export function ensureProgress() { return progress.ensure(); }

// ---- Question builder (Test and Quiz) -------------------------------------------------

export function normDe(s) {
  return String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[.,!?;:"«»„“]/g, ' ').replace(/\s+/g, ' ').trim();
}
function normTr(s) {
  return String(s || '').toLowerCase().replace(/[’'ʼ`]/g, '')
    .replace(/[.,!?;:"«»„“]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(to|a|an|the) /, '');
}
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const m = a.length, n = b.length, d = [];
  for (let i = 0; i <= m; i++) { d[i] = [i]; }
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}
function trVariants(s) {
  const noPar = String(s || '').replace(/\([^)]*\)/g, ' ');
  return noPar.split(/[;,/]/).map(normTr).filter(Boolean).concat([normTr(s)]);
}
export function checkTr(ans, expected) {
  const a = normTr(ans);
  if (!a) return false;
  return trVariants(expected).some(v => v === a || (a.length >= 5 && lev(a, v) <= 1));
}
function deVariants(w) { return String(w.w).split(',').map(x => window.Forms.lookupWord(x)).filter(Boolean); }
function stripSich(s) { return String(s || '').replace(/\(sich\)|\bsich\b/g, ' ').replace(/\s+/g, ' ').trim(); }

export function makeQuestion(w, mode, pool) {
  const q = { n: w.n, mode };
  if (mode === 'de-uk' || mode === 'de-en') {
    q.prompt = headHtml(w); q.hint = w.t + ' · ' + (w.l || '');
    q.answer = mode === 'de-en' ? w.en : w.uk;
    q.check = a => checkTr(a, q.answer);
  } else if (mode === 'uk-de') {
    q.prompt = esc(w.uk); q.hint = esc(w.t) + (w.t === 'Substantiv' ? ' — ' + esc(t('practice.hint.article')) : '');
    const vars = deVariants(w);
    q.answer = (w.a ? w.a + ' ' : '') + vars[0];
    q.check = a => {
      const x = normDe(a);
      if (w.a) return vars.some(v => x === normDe(w.a + ' ' + v));
      return vars.some(v => x === normDe(v)) || normDe(w.w) === x;
    };
  } else if (mode === 'mc' || mode === 'mc-de' || mode === 'mc-en') {
    const tr = mode === 'mc-en' ? 'en' : 'uk';
    const same = pool.filter(x => x.t === w.t && x.n !== w.n && x[tr] && x[tr] !== w[tr] && x.w !== w.w);
    const others = shuffle(same.slice()).slice(0, 3);
    const all = shuffle([w].concat(others));
    q.prompt = mode === 'mc-de' ? esc(w.uk) : headHtml(w); q.hint = w.t;
    q.choices = all.map(x => ({ n: x.n, html: mode === 'mc-de' ? headHtml(x) : esc(x[tr]) }));
    q.answer = mode === 'mc-de' ? (w.a ? w.a + ' ' : '') + w.w : w[tr];
    q.check = a => +a === w.n;
  } else if (mode === 'art') {
    q.prompt = esc(String(w.w).split(',')[0]); q.hint = esc(w.uk);
    q.choices = ['der', 'die', 'das'].map(x => ({ n: x, html: '<span class="' + x + '">' + x + '</span>' }));
    q.answer = w.a; q.check = a => a === w.a;
  } else if (mode === 'plural') {
    q.prompt = headHtml(w); q.hint = esc(w.uk) + ' — ' + esc(t('practice.hint.plural'));
    const vars = String(w.p).replace(/^\(|\)$/g, '').split(/\s*\/\s*|,\s*/).map(v => v.startsWith('-') ? String(w.w).split(',')[0] + v.slice(1) : v)
      .map(v => v.replace(/\((\w+)\)/, '$1'));
    q.answer = 'die ' + w.p;
    q.check = a => { const x = normDe(a).replace(/^die /, ''); return vars.some(v => normDe(v) === x); };
  } else if (mode === 'praet') {
    q.prompt = esc(w.w); q.hint = esc(w.uk) + ' — ' + esc(t('practice.hint.praet'));
    const vars = stripSich(w.prt).split('/').map(normDe);
    q.answer = w.prt;
    q.check = a => vars.includes(normDe(stripSich(a).replace(/^(er|sie|es) /i, '')));
  } else if (mode === 'perfekt') {
    q.prompt = esc(w.w); q.hint = esc(w.uk) + ' — ' + esc(t('practice.hint.perfekt'));
    const parts0 = stripSich(w.prf).split(' ');
    const aux = parts0[0].split('/'), parts = parts0.slice(1).join(' ').split('/').map(x => normDe(x));
    q.answer = w.prf;
    q.check = a => { const x = normDe(stripSich(a).replace(/^(er|sie|es) /i, '')).split(' '); return aux.includes(x[0]) && parts.includes(x.slice(1).join(' ')); };
  }
  return q;
}

/** Keyboard listener registered by a practice view; removed again in destroy(). */
export function keys(handler) {
  const fn = e => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (document.getElementById('modal') && !document.getElementById('modal').hidden) return;
    handler(e);
  };
  document.addEventListener('keydown', fn);
  return () => document.removeEventListener('keydown', fn);
}
