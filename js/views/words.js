// #words and #word/:id (from js/app.js): the word list with progress filters. Progress
// status comes from FSRS cards (js/data/progress.js), not from the old Leitner stages.
import { S, themes } from '../data/words.js';
import * as progress from '../data/progress.js';
import { t } from '../core/i18n.js';
import { toast } from '../core/dom.js';
import { setSetting, loadJson, saveJson } from '../core/settings.js';
import { getState } from '../core/auth.js';
import { openWord, onWordsChanged } from './word-detail.js';
import { startList } from './practice/common.js';
import {
  esc, opts, fold, headHtml, trHtml, trLang, lvlChip, stars, speakBtn, speakText, dotHtml,
  LEVELS, TYPES, posName, LVL_ORDER, collator, statusOf, STATUS_ORDER, isDue, lapses,
} from './ui.js';

const FILTER_KEY = 'dwl.filter';
let el = null;
let f = null;
let shown = 100;
let listCache = null;
let moreObserver = null;
let cleanup = [];

function dirLabel() { return f.dir > 0 ? t('words.dirAsc') : t('words.dirDesc'); }

function filteredWords() {
  if (listCache) return listCache;
  const q = fold(f.q.trim());
  const qNum = /^\d+$/.test(f.q.trim()) ? +f.q.trim() : null;
  let list = S.words.filter(w => {
    if (f.lvl && w.l !== f.lvl) return false;
    if (f.type && w.t !== f.type) return false;
    if (f.theme && !String(w.th || '').split(/\s*,\s*/).includes(f.theme)) return false;
    if (f.status) {
      const st = statusOf(w.n);
      if (['new', 'learning', 'review', 'learned'].includes(f.status) && st !== f.status) return false;
      if (f.status === 'due' && !isDue(w.n)) return false;
      if (f.status === 'hard' && lapses(w.n) < 2) return false;
      if (f.status === 'mine' && !w.custom) return false;
      if (f.status === 'edited' && !w.edited) return false;
    }
    if (q) {
      if (qNum !== null) return w.n === qNum || w._s.includes(q);
      return w._s.includes(q);
    }
    return true;
  });
  const cmp = {
    nr: (a, b) => a.n - b.n,
    alpha: (a, b) => collator.compare(a._k, b._k) || a.n - b.n,
    level: (a, b) => (LVL_ORDER[a.l] || 9) - (LVL_ORDER[b.l] || 9) || a.n - b.n,
    freq: (a, b) => b.h - a.h || a.n - b.n,
    rank: (a, b) => (a.fr || 1e9) - (b.fr || 1e9) || a.n - b.n,
    errors: (a, b) => lapses(b.n) - lapses(a.n) || a.n - b.n,
    stage: (a, b) => STATUS_ORDER[statusOf(b.n)] - STATUS_ORDER[statusOf(a.n)] || a.n - b.n,
  }[f.sort] || ((a, b) => a.n - b.n);
  list.sort(cmp);
  if (f.dir < 0) list.reverse();
  if (q && f.sort === 'nr') {
    const exact = list.filter(w => fold(w._k) === q);
    if (exact.length) list = exact.concat(list.filter(w => fold(w._k) !== q));
  }
  listCache = list;
  return list;
}

function rowHtml(w) {
  return '<div class="wrow" data-n="' + w.n + '">' +
    '<div class="nr">' + dotHtml(w.n) + w.n + '</div>' +
    '<div class="w">' + headHtml(w) + (w.t === 'Substantiv' && w.p && w.p !== '-' ? '<span class="pl">Pl. ' + esc(w.p) + '</span>' :
      (w.t === 'Verb' && w.prf ? '<span class="pl">' + esc(w.prt) + ' · ' + esc(w.prf) + '</span>' : '')) + '</div>' +
    '<div class="tr">' + trHtml(w) + '</div>' +
    '<div class="meta"><span class="chip">' + esc(w.t) + '</span></div>' +
    '<div class="meta">' + lvlChip(w.l) + (w.custom ? '<span class="chip mine">' + esc(t('words.mine')) + '</span>' : '') + '<span class="freq">' + stars(w.h) + '</span></div>' +
    speakBtn(speakText(w)) +
    '</div>';
}

function renderList() {
  const list = filteredWords();
  const box = el && el.querySelector('#wlist');
  if (!box) return;
  el.querySelector('#count').textContent = (list.length !== S.words.length ? t('words.foundOf', { n: list.length, total: S.words.length }) : t('words.found', { n: list.length }));
  if (!list.length) { box.innerHTML = '<div class="empty">' + esc(t('words.none')) + ' <a href="#add">' + esc(t('words.addNew')) + '</a></div>'; return; }
  box.innerHTML = list.slice(0, shown).map(rowHtml).join('') +
    (list.length > shown ? '<div class="more" id="more"><button class="btn">' + esc(t('words.more', { n: list.length - shown })) + '</button></div>' : '');
  const more = el.querySelector('#more');
  if (moreObserver) moreObserver.disconnect();
  if (more) {
    more.querySelector('button').addEventListener('click', showMore);
    moreObserver = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) showMore(); }, { rootMargin: '400px' });
    moreObserver.observe(more);
  }
}

function showMore() {
  const list = filteredWords();
  const box = el && el.querySelector('#wlist');
  const more = el && el.querySelector('#more');
  if (!box || !more) return;
  const from = shown; shown += 200;
  more.insertAdjacentHTML('beforebegin', list.slice(from, shown).map(rowHtml).join(''));
  if (list.length <= shown) { if (moreObserver) moreObserver.disconnect(); more.remove(); }
  else more.querySelector('button').textContent = t('words.more', { n: list.length - shown });
}

export async function render({ root, arg, navigate }) {
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  await Promise.all([import('../data/words.js').then(m => m.ready()), progress.ensure()]);
  f = Object.assign({ q: '', lvl: '', type: '', status: '', theme: '', sort: 'nr', dir: 1 }, loadJson(FILTER_KEY, {}));
  if (!['', 'new', 'learning', 'review', 'learned', 'due', 'hard', 'mine', 'edited'].includes(f.status)) f.status = '';
  shown = 100; listCache = null;
  el = document.createElement('div');
  root.innerHTML = '';
  root.appendChild(el);
  const tl = trLang();
  const signedIn = !!getState().session;
  el.innerHTML = '' +
    '<div class="page-head"><div><h1>' + esc(t('words.title')) + '</h1><div class="muted">' + esc(t('words.subtitle')) + '</div></div>' +
      '<a class="btn" href="#vocab">🔎 ' + esc(t('nav.vocab')) + '</a></div>' +
    '<div class="toolbar">' +
      '<div class="search-box"><input type="search" id="f-q" placeholder="' + esc(t('words.search')) + '" aria-label="' + esc(t('words.searchLabel')) + '" value="' + esc(f.q) + '"></div>' +
      '<select id="f-lvl" title="' + esc(t('words.level')) + '" aria-label="' + esc(t('words.level')) + '">' + opts([['', t('words.allLevels')]].concat(LEVELS), f.lvl) + '</select>' +
      '<select id="f-type" title="' + esc(t('words.pos')) + '" aria-label="' + esc(t('words.pos')) + '">' + opts([['', t('words.allPos')]].concat(TYPES.map(x => [x, x + ' — ' + posName(x)])), f.type) + '</select>' +
      '<select id="f-status" title="' + esc(t('words.statusFilter')) + '" aria-label="' + esc(t('words.statusFilter')) + '">' + opts([['', t('words.status.all')], ['new', t('status.new')], ['learning', t('status.learning')],
        ['review', t('status.review')], ['learned', t('status.learned')], ['due', t('words.status.due')], ['hard', t('words.status.hard')],
        ['mine', t('practice.set.mine')], ['edited', t('words.edited')]], f.status) + '</select>' +
      '<select id="f-theme" title="' + esc(t('words.theme')) + '" aria-label="' + esc(t('words.theme')) + '">' + opts([['', t('words.allThemes')]].concat(themes(collator)), f.theme) + '</select>' +
      '<select id="f-sort" title="' + esc(t('words.sort')) + '" aria-label="' + esc(t('words.sort')) + '">' + opts([['nr', t('words.sort.nr')], ['alpha', t('words.sort.alpha')], ['level', t('words.sort.level')], ['freq', t('words.sort.freq')], ['rank', t('words.sort.rank')],
        ['stage', t('words.sort.status')], ['errors', t('words.sort.lapses')]], f.sort) + '</select>' +
      '<button class="btn" id="f-dir" title="' + esc(t('words.sortDir')) + '" aria-label="' + esc(t('words.sortDir')) + '">' + esc(dirLabel()) + '</button>' +
    '</div>' +
    '<div class="list-meta"><span class="muted" id="count"></span>' +
      '<div class="row">' + (signedIn ? '' : '<span class="muted small">' + esc(t('words.translation')) + '</span><div class="seg" id="tr-seg" role="group" aria-label="' + esc(t('words.translation')) + '">' +
        [['uk', 'UK'], ['en', 'EN'], ['both', 'UK + EN']].map(x => '<button data-v="' + x[0] + '" aria-pressed="' + (tl === x[0]) + '" class="' + (tl === x[0] ? 'on' : '') + '">' + x[1] + '</button>').join('') +
      '</div>') + '<button class="btn small" id="f-cards" title="' + esc(t('words.practiceList')) + '">🃏 ' + esc(t('words.practiceList')) + '</button>' +
      '<button class="btn small ghost" id="f-reset">' + esc(t('words.reset')) + '</button></div></div>' +
    '<div class="wlist" id="wlist"></div>';

  const upd = () => { saveJson(FILTER_KEY, f); listCache = null; shown = 100; renderList(); };
  let tq;
  el.querySelector('#f-q').addEventListener('input', e => { clearTimeout(tq); tq = setTimeout(() => { f.q = e.target.value; upd(); }, 140); });
  ['lvl', 'type', 'status', 'theme', 'sort'].forEach(k => el.querySelector('#f-' + k).addEventListener('change', e => { f[k] = e.target.value; upd(); }));
  el.querySelector('#f-dir').addEventListener('click', e => { f.dir = -f.dir; e.target.textContent = dirLabel(); upd(); });
  el.querySelector('#f-reset').addEventListener('click', () => { Object.assign(f, { q: '', lvl: '', type: '', status: '', theme: '', sort: 'nr', dir: 1 }); saveJson(FILTER_KEY, f); render({ root, arg: '', navigate }); });
  const seg = el.querySelector('#tr-seg');
  if (seg) seg.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    setSetting('trLang', b.getAttribute('data-v'));
    seg.querySelectorAll('button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
    renderList();
  });
  el.querySelector('#f-cards').addEventListener('click', () => {
    const list = filteredWords().map(w => w.n);
    if (!list.length) { toast(t('words.empty')); return; }
    startList(list.slice(0, 50), t('words.currentList', { n: Math.min(50, list.length) }));
    navigate('#practice/cards');
  });
  el.addEventListener('click', e => {
    if (e.target.closest('[data-speak]')) return;
    const r = e.target.closest('.wrow');
    if (r) openWord(+r.getAttribute('data-n'), filteredWords().map(w => w.n));
  });
  renderList();

  const onKey = e => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.key === '/') { e.preventDefault(); const q = el.querySelector('#f-q'); if (q) q.focus(); }
  };
  document.addEventListener('keydown', onKey);
  const offProgress = progress.onChange(() => { listCache = null; renderList(); });
  const offWords = onWordsChanged(() => { listCache = null; renderList(); });
  cleanup = [() => document.removeEventListener('keydown', onKey), offProgress, offWords];

  if (arg) openWord(+arg, filteredWords().map(w => w.n));
}

export function destroy() {
  cleanup.forEach(fn => fn());
  cleanup = [];
  if (moreObserver) moreObserver.disconnect();
  el = null;
}
