// Vocabulary page (#vocab): the shared word list from Supabase, read from the local cache
// (js/data/vocab.js), so search and filters work offline and stay fast with 12k+ rows.
// Long list → windowing: fixed row height, only the visible slice is in the DOM (ADR 0003).
import * as vocab from '../data/vocab.js';
import { t, getLang } from '../core/i18n.js';
import { esc, openDialog } from '../core/dom.js';
import { getState } from '../core/auth.js';

export const POS = ['Substantiv', 'Verb', 'Adjektiv', 'Adverb', 'Präposition', 'Pronomen', 'Konjunktion',
  'Interjektion', 'Numerale', 'Artikel', 'Partikel', 'Wendung'];
export const LEVELS = ['A1', 'A2', 'B1', 'B2', 'B2+', 'C1', 'C2'];
const CORPORA = [1000, 5000, 7000, 10000, 15000];
const ROW_H = 60;
const OVERSCAN = 12;
const LS_KEY = 'dwl.vocabFilter';

let cleanup = [];
let state = null;

function loadFilter() {
  const def = { q: '', pos: '', level: '', rmin: '', rmax: '', sort: 'rank' };
  try { return Object.assign(def, JSON.parse(localStorage.getItem(LS_KEY) || '{}')); } catch (e) { return def; }
}
function saveFilter(f) { try { localStorage.setItem(LS_KEY, JSON.stringify(f)); } catch (e) { /* ignore */ } }

/** Translation language: profile setting, else the legacy setting, else Ukrainian. */
export function trLang() {
  const p = getState().profile;
  if (p && p.translation_language) return p.translation_language;
  try { return JSON.parse(localStorage.getItem('dwl.settings') || '{}').trLang || 'uk'; } catch (e) { return 'uk'; }
}

export function posLabel(pos) { return pos ? t('pos.' + pos) : '—'; }
export function lvlChip(l) { return l ? `<span class="chip lvl-${esc(String(l).replace('+', ''))}">${esc(l)}</span>` : ''; }
export function headHtml(w) {
  return (w.article ? `<span class="art ${esc(w.article)}">${esc(w.article)}</span> ` : '') + esc(w.lemma);
}
export function rankHtml(w) {
  if (!w.freq_rank) return `<span class="muted" title="${esc(t('vocab.noRank'))}">—</span>`;
  const derived = w.rank_source === 'derived';
  return `<span class="rank${derived ? ' derived' : ''}" title="${esc(t(derived ? 'vocab.rankDerived' : 'vocab.rankTitle'))}">${derived ? '≈' : '#'}${w.freq_rank.toLocaleString(getLang() === 'en' ? 'en-GB' : 'uk-UA')}</span>`;
}
function trHtml(w, tl) {
  if (tl === 'en') return esc(w.en || w.uk);
  if (tl === 'both') return esc(w.uk) + (w.en ? `<span class="en">${esc(w.en)}</span>` : '');
  return esc(w.uk);
}

function applyFilter(all, f) {
  const q = vocab.fold(f.q.trim());
  const rmin = f.rmin === '' ? null : +f.rmin;
  const rmax = f.rmax === '' ? null : +f.rmax;
  let out = all.filter(w =>
    (!q || w._s.includes(q) || String(w.id) === q) &&
    (!f.pos || w.pos === f.pos) &&
    (!f.level || w.level === f.level) &&
    (rmin == null || (w.freq_rank && w.freq_rank >= rmin)) &&
    (rmax == null || (w.freq_rank && w.freq_rank <= rmax)));
  if (f.sort === 'rank') out.sort((a, b) => (a.freq_rank || Infinity) - (b.freq_rank || Infinity) || a.id - b.id);
  else if (f.sort === 'alpha') {
    const coll = new Intl.Collator('de', { sensitivity: 'base' });
    out.sort((a, b) => coll.compare(a.lemma, b.lemma) || a.id - b.id);
  } else if (f.sort === 'new') out.sort((a, b) => b.id - a.id);
  // 'id': already in id order
  return out;
}

function opt(v, label, sel) { return `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(label)}</option>`; }

export async function render({ root }) {
  root.innerHTML = `<div class="loading">${esc(t('vocab.loading'))}</div>`;
  let all;
  try { all = await vocab.load(); } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="msg msg-error" role="alert">${esc(t('vocab.loadFailed'))}</div>`;
    return;
  }
  const f = loadFilter();
  state = { root, all, f, rows: [], range: [-1, -1] };
  const corpusSel = CORPORA.includes(+f.rmax) && !f.rmin ? f.rmax : (f.rmin || f.rmax ? 'custom' : '');

  root.innerHTML = `
  <div class="page-head"><div>
    <h1>${esc(t('vocab.title'))}</h1>
    <div class="muted small" id="v-sync"></div>
  </div></div>
  <div class="card toolbar vocab-toolbar" role="search">
    <input type="search" id="v-q" value="${esc(f.q)}" placeholder="${esc(t('vocab.searchPh'))}" aria-label="${esc(t('vocab.search'))}" autocomplete="off">
    <select id="v-pos" aria-label="${esc(t('vocab.pos'))}">${opt('', t('vocab.allPos'), f.pos)}${POS.map(p => opt(p, posLabel(p), f.pos)).join('')}</select>
    <select id="v-level" aria-label="${esc(t('vocab.level'))}">${opt('', t('vocab.allLevels'), f.level)}${LEVELS.map(l => opt(l, l, f.level)).join('')}</select>
    <select id="v-corpus" aria-label="${esc(t('vocab.corpus'))}">${opt('', t('vocab.allRanks'), corpusSel)}${CORPORA.map(n => opt(n, t('vocab.top', { n: n.toLocaleString('uk-UA') }), corpusSel)).join('')}${opt('custom', t('vocab.rankCustom'), corpusSel)}</select>
    <span class="rank-range"${corpusSel === 'custom' ? '' : ' hidden'} id="v-range">
      <input type="number" min="1" id="v-rmin" value="${esc(f.rmin)}" placeholder="${esc(t('vocab.rankFrom'))}" aria-label="${esc(t('vocab.rankFrom'))}">
      <input type="number" min="1" id="v-rmax" value="${esc(f.rmax)}" placeholder="${esc(t('vocab.rankTo'))}" aria-label="${esc(t('vocab.rankTo'))}">
    </span>
    <select id="v-sort" aria-label="${esc(t('vocab.sort'))}">
      ${opt('rank', t('vocab.sortRank'), f.sort)}${opt('alpha', t('vocab.sortAlpha'), f.sort)}${opt('id', t('vocab.sortId'), f.sort)}${opt('new', t('vocab.sortNew'), f.sort)}
    </select>
  </div>
  <div class="list-meta"><span id="v-count" aria-live="polite"></span>
    <button class="btn small ghost" id="v-reset" type="button">${esc(t('vocab.reset'))}</button></div>
  <div class="vlist" id="v-list" role="list"></div>`;

  const $ = id => root.querySelector('#' + id);
  let timer;
  const update = (debounce) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      f.q = $('v-q').value; f.pos = $('v-pos').value; f.level = $('v-level').value; f.sort = $('v-sort').value;
      const c = $('v-corpus').value;
      $('v-range').hidden = c !== 'custom';
      if (c === 'custom') { f.rmin = $('v-rmin').value; f.rmax = $('v-rmax').value; } else { f.rmin = ''; f.rmax = c; }
      saveFilter(f);
      refilter();
    }, debounce ? 160 : 0);
  };
  $('v-q').addEventListener('input', () => update(true));
  ['v-pos', 'v-level', 'v-sort', 'v-corpus'].forEach(id => $(id).addEventListener('change', () => update(false)));
  ['v-rmin', 'v-rmax'].forEach(id => $(id).addEventListener('input', () => update(true)));
  $('v-reset').addEventListener('click', () => {
    Object.assign(f, { q: '', pos: '', level: '', rmin: '', rmax: '', sort: 'rank' });
    $('v-q').value = ''; $('v-pos').value = ''; $('v-level').value = ''; $('v-corpus').value = ''; $('v-sort').value = 'rank';
    $('v-rmin').value = ''; $('v-rmax').value = ''; $('v-range').hidden = true;
    saveFilter(f); refilter();
  });
  $('v-list').addEventListener('click', e => {
    const row = e.target.closest('[data-id]');
    if (row) openWord(+row.dataset.id);
  });
  $('v-list').addEventListener('keydown', e => {
    const row = e.target.closest('[data-id]');
    if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openWord(+row.dataset.id); }
  });

  let raf = 0;
  const onScroll = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  const offChange = vocab.onChange(() => { state.all = vocab.list(); refilter(true); });
  cleanup = [() => window.removeEventListener('scroll', onScroll), () => window.removeEventListener('resize', onScroll), offChange];

  refilter();
  vocab.sync().then(() => { if (state) syncLine(); }).catch(() => {});
}

function syncLine() {
  const el = state.root.querySelector('#v-sync');
  if (!el) return;
  const last = vocab.lastSync();
  el.textContent = t('vocab.total', { n: state.all.length.toLocaleString(getLang() === 'en' ? 'en-GB' : 'uk-UA') }) +
    (last ? ' · ' + t('vocab.synced', { time: new Date(last).toLocaleString(getLang() === 'en' ? 'en-GB' : 'uk-UA') }) : '');
}

function refilter(keepScroll) {
  state.rows = applyFilter(state.all, state.f);
  const list = state.root.querySelector('#v-list');
  const loc = getLang() === 'en' ? 'en-GB' : 'uk-UA';
  state.root.querySelector('#v-count').textContent = t('vocab.count', {
    n: state.rows.length.toLocaleString(loc), total: state.all.length.toLocaleString(loc) });
  list.style.height = (state.rows.length * ROW_H) + 'px';
  list.classList.toggle('is-empty', !state.rows.length);
  if (!state.rows.length) list.innerHTML = `<div class="empty">${esc(t('vocab.empty'))}</div>`;
  state.range = [-1, -1];
  if (!keepScroll) {
    const top = list.getBoundingClientRect().top + window.scrollY;
    if (window.scrollY > top) window.scrollTo(0, Math.max(0, top - 80));
  }
  syncLine();
  paint();
}

function paint() {
  if (!state || !state.rows.length) return;
  const list = state.root.querySelector('#v-list');
  if (!list) return;
  const top = list.getBoundingClientRect().top + window.scrollY;
  const from = Math.max(0, Math.floor((window.scrollY - top) / ROW_H) - OVERSCAN);
  const to = Math.min(state.rows.length, Math.ceil((window.scrollY + window.innerHeight - top) / ROW_H) + OVERSCAN);
  if (from === state.range[0] && to === state.range[1]) return;
  state.range = [from, to];
  const tl = trLang();
  let html = '';
  for (let i = from; i < to; i++) {
    const w = state.rows[i];
    html += `<div class="vrow" role="listitem" tabindex="0" data-id="${w.id}" style="top:${i * ROW_H}px">
      <div class="v-rank">${rankHtml(w)}</div>
      <div class="v-w"><b>${headHtml(w)}</b><span class="v-sub">${esc(posLabel(w.pos))}${w.plural && w.pos === 'Substantiv' ? ' · ' + esc(t('vocab.pl')) + ' ' + esc(w.plural) : ''}</span></div>
      <div class="v-tr">${trHtml(w, tl)}</div>
      <div class="v-lvl">${lvlChip(w.level)}</div>
    </div>`;
  }
  list.innerHTML = html;
}

function field(label, value, flag) {
  if (!value) return '';
  return `<dt>${esc(label)}</dt><dd>${value}${flag ? ` <span class="chip unverified" title="${esc(t('vocab.unverifiedHint'))}">${esc(t('vocab.unverified'))}</span>` : ''}</dd>`;
}

export function wordDetailsHtml(w) {
  const u = new Set(w.unverified_fields || []);
  return `<dl class="kv vocab-kv">
    ${field(t('vocab.f.uk'), esc(w.uk), u.has('uk'))}
    ${field(t('vocab.f.en'), esc(w.en), u.has('en'))}
    ${field(t('vocab.f.altUk'), esc(w.alt_uk.join('; ')))}
    ${field(t('vocab.f.altEn'), esc(w.alt_en.join('; ')))}
    ${field(t('vocab.f.plural'), esc(w.plural), u.has('plural'))}
    ${field(t('vocab.f.ipa'), esc(w.ipa), u.has('ipa'))}
    ${field(t('vocab.f.praeteritum'), esc(w.praeteritum), u.has('forms'))}
    ${field(t('vocab.f.perfekt'), esc(w.perfekt), u.has('forms'))}
    ${field(t('vocab.f.steigerung'), esc(w.steigerung))}
    ${field(t('vocab.f.rektion'), esc(w.rektion))}
    ${field(t('vocab.f.example'), w.example_de ? `<span lang="de">${esc(w.example_de)}</span>${w.example_uk ? `<br><span class="muted">${esc(w.example_uk)}</span>` : ''}` : '', u.has('example'))}
    ${field(t('vocab.f.rank'), w.freq_rank ? rankHtml(w) + (w.freq_class != null ? ` <span class="muted">${esc(t('vocab.freqClass', { n: w.freq_class }))}</span>` : '') : '', u.has('rank'))}
    ${field(t('vocab.f.notes'), esc(w.notes))}
  </dl>`;
}

function openWord(id) {
  const w = vocab.get(id);
  if (!w) return;
  openDialog(`
    <div class="wd-head"><div>
      <h2 class="wd-title" lang="de">${headHtml(w)}</h2>
      <div class="wd-sub"><span class="chip">${esc(posLabel(w.pos))}</span>${lvlChip(w.level)}<span class="muted">№ ${w.id}</span></div>
    </div><button class="icon-btn wd-close" type="button" data-dlg-close aria-label="${esc(t('common.close'))}">✕</button></div>
    ${wordDetailsHtml(w)}
    <div class="row dlg-actions"><a class="btn" href="#word/${w.id}" data-dlg-link>${esc(t('vocab.openLegacy'))}</a></div>`,
  { label: w.lemma });
  const dlg = document.querySelector('dialog.shell-dialog:last-of-type');
  if (dlg) dlg.querySelector('[data-dlg-link]').addEventListener('click', () => dlg.close());
}

export function destroy() {
  cleanup.forEach(fn => { try { fn(); } catch (e) { /* ignore */ } });
  cleanup = [];
  document.querySelectorAll('dialog.shell-dialog').forEach(d => d.close());
  state = null;
}
