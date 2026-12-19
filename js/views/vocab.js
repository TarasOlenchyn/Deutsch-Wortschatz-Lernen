// «Слова» (#vocab, session 12): the one word list of the platform. Status tabs (all /
// learning / learned / new / due today), search, topics, own lists («Мої добірки») and more
// filters; every row opens the same word card (word-detail.js). Read from the local
// vocabulary cache (js/data/vocab.js), so it works offline and stays fast with 12k+ rows.
// Long list → windowing: fixed row height, only the visible slice is in the DOM (ADR 0003).
// Routes: #vocab, #vocab/<status>, #vocab/list/<id>, #vocab/tag/<id>, #vocab/<word id>,
// #word/<word id> (old links), #words (old page, redirected here).
import * as vocab from '../data/vocab.js';
import * as tags from '../data/tags.js';
import * as progress from '../data/progress.js';
import * as lists from '../data/lists.js';
import { t, getLang } from '../core/i18n.js';
import { esc, openDialog, toast } from '../core/dom.js';
import { getState } from '../core/auth.js';
import { errorText } from '../core/errors.js';

export const POS = ['Substantiv', 'Verb', 'Adjektiv', 'Adverb', 'Präposition', 'Pronomen', 'Konjunktion',
  'Interjektion', 'Numerale', 'Artikel', 'Partikel', 'Wendung'];
export const LEVELS = ['A1', 'A2', 'B1', 'B2', 'B2+', 'C1', 'C2'];
export const STATUSES = ['all', 'learning', 'learned', 'new', 'due'];
const CORPORA = [1000, 5000, 7000, 10000, 15000, 20000];
const ROW_H = 60;
const OVERSCAN = 12;
const LS_KEY = 'dwl.vocabFilter';
const PRACTICE_MAX = 50;
const DEF = { q: '', pos: '', level: '', rmin: '', rmax: '', sort: 'rank', tags: [], status: 'all', list: null };

let cleanup = [];
let state = null;

function loadFilter() {
  try {
    const f = Object.assign({}, DEF, JSON.parse(localStorage.getItem(LS_KEY) || '{}'));
    f.tags = Array.isArray(f.tags) ? f.tags.map(Number).filter(Number.isInteger) : [];
    if (!STATUSES.includes(f.status)) f.status = 'all';
    f.list = Number.isInteger(f.list) ? f.list : null;
    return f;
  } catch (e) { return { ...DEF, tags: [] }; }
}
function saveFilter(f) { try { localStorage.setItem(LS_KEY, JSON.stringify(f)); } catch (e) { /* ignore */ } }

const loc = () => (getLang() === 'en' ? 'en-GB' : 'uk-UA');
const num = n => Number(n || 0).toLocaleString(loc());

/** Translation language: profile setting, else the legacy setting, else Ukrainian. */
export function trLang() {
  const p = getState().profile;
  if (p && p.translation_language) return p.translation_language;
  try { return JSON.parse(localStorage.getItem('dwl.settings') || '{}').trLang || 'uk'; } catch (e) { return 'uk'; }
}

export function posLabel(pos) { return pos ? t('pos.' + pos) : '—'; }
export function lvlChip(l) { return l ? `<span class="chip lvl-${esc(String(l).replace('+', ''))}">${esc(l)}</span>` : ''; }
export function headHtml(w) {
  const a = vocab.shownArticle(w.article, w.lemma);
  return (a ? `<span class="art ${esc(a)}">${esc(a)}</span> ` : '') + esc(w.lemma);
}
export function rankHtml(w) {
  if (!w.freq_rank) return `<span class="muted" title="${esc(t('vocab.noRank'))}">—</span>`;
  const derived = w.rank_source === 'derived';
  return `<span class="rank${derived ? ' derived' : ''}" title="${esc(t(derived ? 'vocab.rankDerived' : 'vocab.rankTitle'))}">${derived ? '≈' : '#'}${w.freq_rank.toLocaleString(loc())}</span>`;
}
function trHtml(w, tl) {
  if (tl === 'en') return esc(w.en || w.uk);
  if (tl === 'both') return esc(w.uk) + (w.en ? `<span class="en">${esc(w.en)}</span>` : '');
  return esc(w.uk);
}

// ---- Status (FSRS card of the word; the same rules as the word card and My Progress) -------

const DOT = { new: 0, learning: 1, review: 3, learned: 5 };
/** 'learning' tab = learning/relearning and review with stability < 21 days. */
function inStatus(w, s) {
  if (s === 'all') return true;
  const st = progress.status(w.id);
  if (s === 'learned') return st === 'learned';
  if (s === 'learning') return st === 'learning' || st === 'review';
  if (s === 'new') return st === 'new';
  if (s === 'due') return isDue(w.id);
  return true;
}
function isDue(id) {
  const c = progress.card(id);
  if (!c) return false;
  const due = Date.parse(c.due);
  if (c.state === 2) return due < progress.today().end.getTime();
  return (c.state === 1 || c.state === 3) && due <= Date.now() + 20 * 60000;
}

// ---- Filtering -------------------------------------------------------------------------------

/** Every filter except the status tab (so the tabs can show their counts). */
function baseFilter(all, f) {
  const q = vocab.fold(f.q.trim());
  const tagOk = tags.matcher(f.tags.filter(id => tags.get(id)));
  const list = f.list != null ? lists.get(f.list) : null;
  const rmin = f.rmin === '' ? null : +f.rmin;
  const rmax = f.rmax === '' ? null : +f.rmax;
  return all.filter(w =>
    (!q || w._s.includes(q) || String(w.id) === q) &&
    (!list || list.items.has(w.id)) &&
    (!f.pos || w.pos === f.pos) &&
    (!f.level || w.level === f.level) &&
    (rmin == null || (w.freq_rank && w.freq_rank >= rmin)) &&
    (rmax == null || (w.freq_rank && w.freq_rank <= rmax)) &&
    (!tagOk || tagOk(w)));
}

function sortRows(out, sort) {
  if (sort === 'rank') out.sort((a, b) => (a.freq_rank || Infinity) - (b.freq_rank || Infinity) || a.id - b.id);
  else if (sort === 'alpha') {
    const coll = new Intl.Collator('de', { sensitivity: 'base' });
    out.sort((a, b) => coll.compare(a.lemma, b.lemma) || a.id - b.id);
  } else if (sort === 'due') {
    const d = w => { const c = progress.card(w.id); return c ? Date.parse(c.due) : Infinity; };
    out.sort((a, b) => d(a) - d(b) || a.id - b.id);
  }
  return out;
}

function opt(v, label, sel) { return `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(label)}</option>`; }

/** #vocab/<arg>: a status, list/<id>, tag/<id> or a word id. Returns a word id to open. */
function applyArg(f, arg) {
  if (!arg) return null;
  if (STATUSES.includes(arg)) { f.status = arg; return null; }
  let m = /^list\/(\d+)$/.exec(arg);
  if (m) { Object.assign(f, { ...DEF, tags: [], list: +m[1] }); return null; }
  m = /^tag\/([0-9,]+)$/.exec(arg);
  if (m) { Object.assign(f, { ...DEF, tags: m[1].split(',').map(Number).filter(n => n > 0) }); return null; }
  if (/^\d+$/.test(arg)) return +arg;
  return null;
}

export async function render({ root, arg, navigate }) {
  root.innerHTML = `<div class="loading">${esc(t('vocab.loading'))}</div>`;
  let all;
  try {
    await Promise.all([vocab.load(), tags.load(), progress.ensure(), import('../data/words.js').then(m => m.ready())]);
    all = vocab.list(); // load() keeps its first result; words added by a later delta sync are only in list()
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="msg msg-error" role="alert">${esc(t('vocab.loadFailed'))}</div>`;
    return;
  }
  const signedIn = !!getState().session;
  if (signedIn) await lists.load().catch(e => console.warn('lists', e));
  const f = loadFilter();
  const openId = applyArg(f, arg);
  if (f.list != null && !lists.get(f.list)) f.list = null;
  saveFilter(f);
  state = { root, all, f, rows: [], base: [], range: [-1, -1], navigate };
  if (f.rmin || (f.rmax && !CORPORA.includes(+f.rmax))) { f.rmin = ''; f.rmax = ''; } // old custom ranges
  if (!['rank', 'alpha', 'due'].includes(f.sort)) f.sort = 'rank';
  const corpusSel = f.rmax;
  const more = !!(f.pos || f.level || f.rmin || f.rmax || f.sort !== 'rank');

  root.innerHTML = `
  <div class="page-head"><div>
    <h1>${esc(t('wl.title'))}</h1>
    <div class="muted small"><span id="v-sync"></span> · <a href="#help/words">${esc(t('help.link'))}</a></div>
  </div></div>
  <div class="status-tabs" role="group" aria-label="${esc(t('wl.statusLabel'))}" id="v-status">
    ${STATUSES.map(s => `<button type="button" data-status="${s}" aria-pressed="${s === f.status}" class="${s === f.status ? 'on' : ''}">
      ${s === 'all' ? '' : `<span class="dot st-${{ learning: 1, learned: 5, new: 0, due: 3 }[s]}" aria-hidden="true"></span>`}${esc(t('wl.status.' + s))} <span class="count" data-count="${s}"></span></button>`).join('')}
  </div>
  <div class="card toolbar wl-toolbar" role="search">
    <input type="search" id="v-q" value="${esc(f.q)}" placeholder="${esc(t('vocab.searchPh'))}" aria-label="${esc(t('vocab.search'))}" autocomplete="off">
    <button class="btn" id="v-tags-btn" type="button" aria-expanded="false" aria-controls="v-tagpanel">${esc(t('tags.filter'))}</button>
    <span id="v-list-wrap"></span>
    <details class="wl-more"${more ? ' open' : ''}><summary class="btn">${esc(t('wl.moreFilters'))}</summary>
      <div class="wl-more-body">
        <select id="v-pos" aria-label="${esc(t('vocab.pos'))}">${opt('', t('vocab.allPos'), f.pos)}${POS.map(p => opt(p, posLabel(p), f.pos)).join('')}</select>
        <select id="v-level" aria-label="${esc(t('vocab.level'))}">${opt('', t('vocab.allLevels'), f.level)}${LEVELS.map(l => opt(l, l, f.level)).join('')}</select>
        <select id="v-corpus" aria-label="${esc(t('vocab.corpus'))}">${opt('', t('vocab.allRanks'), corpusSel)}${CORPORA.map(n => opt(n, t('vocab.top', { n: n.toLocaleString(loc()) }), corpusSel)).join('')}</select>
        <select id="v-sort" aria-label="${esc(t('vocab.sort'))}">
          ${opt('rank', t('vocab.sortRank'), f.sort)}${opt('alpha', t('vocab.sortAlpha'), f.sort)}${opt('due', t('wl.sortDue'), f.sort)}
        </select>
      </div>
    </details>
  </div>
  <div class="card tag-panel" id="v-tagpanel" hidden></div>
  <div class="wl-active" id="v-active"></div>
  <div class="list-meta"><span id="v-count" aria-live="polite"></span>
    <div class="row">
      <button class="btn small" id="v-cards" type="button" title="${esc(t('wl.cardsHint'))}">🃏 ${esc(t('wl.cards'))}</button>
      <button class="btn small ghost" id="v-reset" type="button">${esc(t('vocab.reset'))}</button>
    </div></div>
  <div class="vlist" id="v-list" role="list"></div>`;

  const $ = id => root.querySelector('#' + id);
  let timer;
  const update = (debounce) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      f.q = $('v-q').value; f.pos = $('v-pos').value; f.level = $('v-level').value; f.sort = $('v-sort').value;
      f.rmin = ''; f.rmax = $('v-corpus').value;
      saveFilter(f);
      refilter();
    }, debounce ? 160 : 0);
  };
  $('v-q').addEventListener('input', () => update(true));
  ['v-pos', 'v-level', 'v-sort', 'v-corpus'].forEach(id => $(id).addEventListener('change', () => update(false)));
  $('v-status').addEventListener('click', e => {
    const b = e.target.closest('[data-status]');
    if (!b) return;
    f.status = b.dataset.status;
    $('v-status').querySelectorAll('[data-status]').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); });
    saveFilter(f); refilter();
  });
  $('v-reset').addEventListener('click', () => {
    Object.assign(f, { ...DEF, tags: [] });
    $('v-q').value = ''; $('v-pos').value = ''; $('v-level').value = ''; $('v-corpus').value = ''; $('v-sort').value = 'rank';
    $('v-status').querySelectorAll('[data-status]').forEach(x => { const on = x.dataset.status === 'all'; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); });
    saveFilter(f); refilter(); paintTags(); paintListSelect();
  });
  $('v-tags-btn').addEventListener('click', () => {
    const open = $('v-tagpanel').hidden;
    $('v-tagpanel').hidden = !open;
    $('v-tags-btn').setAttribute('aria-expanded', String(open));
    if (open) { paintTagPanel(); const s = $('v-tagq'); if (s) s.focus(); }
  });
  $('v-tagpanel').addEventListener('change', e => {
    const cb = e.target.closest('input[data-tag]');
    if (cb) setTag(+cb.dataset.tag, cb.checked, true);
  });
  $('v-tagpanel').addEventListener('input', e => { if (e.target.id === 'v-tagq') filterTagPanel(e.target.value); });
  $('v-list-wrap').addEventListener('change', e => {
    if (e.target.id !== 'v-listsel') return;
    const v = e.target.value;
    if (v === 'new') { e.target.value = f.list == null ? '' : String(f.list); createListDialog([]); return; }
    f.list = v ? +v : null;
    saveFilter(f); refilter(); paintTags();
  });
  $('v-active').addEventListener('click', e => {
    const x = e.target.closest('[data-untag]');
    if (x) setTag(+x.dataset.untag, false);
    if (e.target.closest('[data-unlist]')) { f.list = null; saveFilter(f); refilter(); paintTags(); paintListSelect(); }
    if (e.target.closest('#v-tags-clear')) { f.tags = []; saveFilter(f); refilter(); paintTags(); }
    if (e.target.closest('#v-save-list')) saveAsList();
    if (e.target.closest('#v-manage-list')) manageList(f.list);
  });
  $('v-cards').addEventListener('click', async () => {
    const ids = state.rows.map(w => w.id).slice(0, PRACTICE_MAX);
    if (!ids.length) { toast(t('words.empty')); return; }
    const { startList } = await import('./practice/common.js');
    startList(ids, t('words.currentList', { n: ids.length }));
    navigate('#practice/cards');
  });
  $('v-list').addEventListener('click', e => {
    const row = e.target.closest('[data-id]');
    if (row) openCard(+row.dataset.id);
  });
  $('v-list').addEventListener('keydown', e => {
    const row = e.target.closest('[data-id]');
    if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openCard(+row.dataset.id); }
  });

  let raf = 0;
  const onScroll = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  const offChange = vocab.onChange(() => { state.all = vocab.list(); state.tagCounts = null; refilter(true); syncLine(); });
  const offTags = tags.onChange(() => { if (!state) return; state.tagCounts = null; refilter(true); paintTags(); });
  const offProgress = progress.onChange(() => { if (state) refilter(true); });
  const offLists = lists.onChange(() => { if (!state) return; if (f.list != null && !lists.get(f.list)) { f.list = null; saveFilter(f); } paintListSelect(); refilter(true); paintTags(); });
  cleanup = [() => window.removeEventListener('scroll', onScroll), () => window.removeEventListener('resize', onScroll), offChange, offTags, offProgress, offLists];

  paintListSelect();
  refilter();
  paintTags();
  vocab.sync().then(() => { if (state) syncLine(); }).catch(() => {});
  if (openId) openCard(openId);
}

async function openCard(id) {
  const { openWord } = await import('./word-detail.js');
  openWord(id, state ? state.rows.map(w => w.id) : [id]);
}

function syncLine() {
  const el = state.root.querySelector('#v-sync');
  if (!el) return;
  el.textContent = t('wl.total', { n: num(state.all.length) });
}

function refilter(keepScroll) {
  const f = state.f;
  state.base = baseFilter(state.all, f);
  state.rows = sortRows(state.base.filter(w => inStatus(w, f.status)), f.sort);
  const list = state.root.querySelector('#v-list');
  state.root.querySelector('#v-count').textContent = t('vocab.count', { n: num(state.rows.length), total: num(state.all.length) });
  for (const x of state.root.querySelectorAll('[data-count]')) {
    const s = x.dataset.count;
    x.textContent = num(s === f.status ? state.rows.length : state.base.reduce((n, w) => n + (inStatus(w, s) ? 1 : 0), 0));
  }
  list.style.height = (state.rows.length * ROW_H) + 'px';
  list.classList.toggle('is-empty', !state.rows.length);
  if (!state.rows.length) list.innerHTML = emptyHtml();
  state.range = [-1, -1];
  if (!keepScroll) {
    const top = list.getBoundingClientRect().top + window.scrollY;
    if (window.scrollY > top) window.scrollTo(0, Math.max(0, top - 80));
  }
  syncLine();
  paint();
}

function emptyHtml() {
  const f = state.f;
  if (f.status !== 'all' && !f.q && !f.tags.length && f.list == null) {
    return `<div class="empty">${esc(t('wl.empty.' + f.status))} <a href="#learn">${esc(t('wl.startLearning'))}</a></div>`;
  }
  return `<div class="empty">${esc(t('vocab.empty'))}${f.q ? ` <a href="#add">${esc(t('wl.notFound'))}</a>` : ''}</div>`;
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
    const st = progress.status(w.id);
    html += `<div class="vrow" role="listitem" tabindex="0" data-id="${w.id}" style="top:${i * ROW_H}px">
      <div class="v-rank"><span class="dot st-${DOT[st]}" title="${esc(t('status.' + st))}"></span><span class="sr-only">${esc(t('status.' + st))}</span> ${rankHtml(w)}</div>
      <div class="v-w"><b lang="de">${headHtml(w)}</b><span class="v-sub">${esc(posLabel(w.pos))}${w.plural && w.pos === 'Substantiv' ? ' · ' + esc(t('vocab.pl')) + ' ' + esc(w.plural) : ''}${topicLine(w)}</span></div>
      <div class="v-tr">${trHtml(w, tl)}</div>
      <div class="v-lvl">${lvlChip(w.level)}</div>
    </div>`;
  }
  list.innerHTML = html;
}

// ---- Tags -------------------------------------------------------------------------------

/** "#Іменник #Чоловічий рід #Їжа": derived POS/gender first, then topics. clickable → link to the filtered list. */
export function tagChipsHtml(w, clickable = false) {
  const list = tags.forWord(w);
  if (!list.length) return w.pos ? `<div class="tag-chips"><span class="chip tag-pos">${esc('#' + posLabel(w.pos))}</span></div>` : '';
  return `<div class="tag-chips" aria-label="${esc(t('tags.title'))}">${list.map(tg => clickable && tg.type !== 'pos'
    ? `<a class="chip tag-${esc(tg.type)}" href="#vocab/tag/${tg.id}" data-close title="${esc(t('tags.showAll', { tag: tags.name(tg) }))}">#${esc(tags.name(tg))}</a>`
    : `<span class="chip tag-${esc(tg.type)}">#${esc(tags.name(tg))}</span>`).join('')}</div>`;
}

function topicLine(w) {
  const topics = tags.forWord(w).filter(tg => tg.type === 'topic' || tg.type === 'subtopic').slice(0, 2);
  return topics.length ? ' · ' + esc(topics.map(tags.name).join(', ')) : '';
}

function setTag(id, on, fromPanel = false) {
  const f = state.f;
  f.tags = f.tags.filter(x => x !== id);
  if (on) f.tags.push(id);
  saveFilter(f);
  refilter();
  paintTags(!fromPanel); // a click inside the panel keeps the panel (and the focus) as it is
}

function tagCounts() {
  if (!state.tagCounts) state.tagCounts = tags.counts(state.all);
  return state.tagCounts;
}

function checkRow(tg, n, sub) {
  const on = state.f.tags.includes(tg.id);
  const label = tags.name(tg);
  return `<label class="check tag-opt${sub ? ' sub' : ''}" data-name="${esc(vocab.fold(label + ' ' + tg.name_de + ' ' + tg.slug))}">
    <input type="checkbox" data-tag="${tg.id}"${on ? ' checked' : ''}> <span>${esc(label)}</span>${n != null ? ` <span class="muted small">${esc(num(n))}</span>` : ''}</label>`;
}

function paintTagPanel() {
  const panel = state.root.querySelector('#v-tagpanel');
  if (!panel || panel.hidden) return;
  const tree = tags.tree();
  if (!tags.all().length) { panel.innerHTML = `<div class="empty">${esc(t('tags.none'))}</div>`; return; }
  const cnt = tagCounts();
  const genders = tags.all().filter(tg => tg.type === 'gender');
  const gCount = a => state.all.filter(w => w.article === a).length;
  const grammar = tags.all().filter(tg => tg.type === 'grammar');
  const q = (panel.querySelector('#v-tagq') || {}).value || '';
  panel.innerHTML = `
    <div class="row"><input type="search" id="v-tagq" value="${esc(q)}" placeholder="${esc(t('tags.searchPh'))}" aria-label="${esc(t('tags.search'))}" autocomplete="off">
      <span class="muted small">${esc(t('tags.rule'))}</span></div>
    <fieldset class="tag-group tag-tree"><legend>${esc(t('tags.group.topic'))}</legend>
      ${tree.map(n => `<div class="tag-node">${checkRow(n.tag, cnt.get(n.tag.id) || 0)}${n.children.map(c => checkRow(c, cnt.get(c.id) || 0, true)).join('')}</div>`).join('')}
    </fieldset>
    <fieldset class="tag-group"><legend>${esc(t('tags.group.gender'))}</legend>
      ${genders.map(g => checkRow(g, gCount(g.rule_value))).join('')}</fieldset>
    ${grammar.length ? `<fieldset class="tag-group"><legend>${esc(t('tags.group.grammar'))}</legend>${grammar.map(g => checkRow(g, cnt.get(g.id) || 0)).join('')}</fieldset>` : ''}
    <p class="muted small">${esc(t('tags.coverage', { n: num(countTagged()), total: num(state.all.length) }))}</p>`;
  filterTagPanel(q);
}

function countTagged() {
  return state.all.filter(w => tags.forWord(w).some(tg => tg.type === 'topic' || tg.type === 'subtopic')).length;
}

function filterTagPanel(q) {
  const panel = state.root.querySelector('#v-tagpanel');
  const fq = vocab.fold((q || '').trim());
  panel.querySelectorAll('.tag-node').forEach(node => {
    let any = false;
    node.querySelectorAll('.tag-opt').forEach(l => { const hit = !fq || l.dataset.name.includes(fq); l.hidden = !hit; any = any || hit; });
    // a matching subtopic keeps its topic visible
    if (any) node.querySelector('.tag-opt').hidden = false;
    node.hidden = !any;
  });
}

/** Active topic/list chips with ✕ and the actions for the selection: learn, save as list. */
function paintTags(panel = true) {
  if (!state) return;
  const f = state.f;
  const box = state.root.querySelector('#v-active');
  const btn = state.root.querySelector('#v-tags-btn');
  const sel = f.tags.map(id => tags.get(id)).filter(Boolean);
  const list = f.list != null ? lists.get(f.list) : null;
  if (btn) btn.textContent = sel.length ? t('tags.filterN', { n: sel.length }) : t('tags.filter');
  const canSave = lists.available() && (sel.length || f.q || f.pos || f.level || f.rmax) && !list;
  let learn = '';
  if (list) learn = `<a class="btn small primary" href="#learn/list/${list.id}">▶ ${esc(t('lists.learn'))}</a>`;
  else if (sel.length) learn = `<a class="btn small primary" href="#learn/tags/${sel.map(tg => tg.id).join(',')}">▶ ${esc(t('tags.learn'))}</a>`;
  box.innerHTML = (sel.length || list) ? `
    ${list ? `<span class="chip tag-list tag-on">📁 ${esc(list.name)}
      <button type="button" class="chip-x" data-unlist aria-label="${esc(t('lists.unfilter', { name: list.name }))}">✕</button></span>` : ''}
    ${sel.map(tg => `<span class="chip tag-${esc(tg.type)} tag-on">#${esc(tags.name(tg))}
      <button type="button" class="chip-x" data-untag="${tg.id}" aria-label="${esc(t('tags.remove', { tag: tags.name(tg) }))}">✕</button></span>`).join('')}
    ${sel.length ? `<button type="button" class="btn small ghost" id="v-tags-clear">${esc(t('tags.clear'))}</button>` : ''}
    <span class="spacer"></span>
    ${list ? `<button type="button" class="btn small" id="v-manage-list">${esc(t('lists.manage'))}</button>` : ''}
    ${canSave ? `<button type="button" class="btn small" id="v-save-list">＋ ${esc(t('lists.saveAs'))}</button>` : ''}
    ${learn}` : '';
  box.hidden = !(sel.length || list);
  if (panel) paintTagPanel();
}

// ---- Own lists («Мої добірки») ------------------------------------------------------------------

function paintListSelect() {
  const wrap = state && state.root.querySelector('#v-list-wrap');
  if (!wrap) return;
  if (!getState().session) {
    wrap.innerHTML = `<a class="btn ghost" href="#help/lists" title="${esc(t('lists.anonHint'))}">📁 ${esc(t('lists.title'))}</a>`;
    return;
  }
  if (!lists.available()) { wrap.innerHTML = ''; return; }
  const f = state.f;
  wrap.innerHTML = `<select id="v-listsel" aria-label="${esc(t('lists.title'))}">
    ${opt('', t('lists.none'), f.list == null ? '' : f.list)}
    ${lists.all().map(l => opt(l.id, `📁 ${l.name} (${num(l.items.size)})`, f.list == null ? '' : f.list)).join('')}
    ${opt('new', '＋ ' + t('lists.create'), '')}
  </select>`;
}

/** Ask for a name and create a list with the given words. */
export function createListDialog(ids, { onDone, suggest = '' } = {}) {
  if (lists.all().length >= lists.MAX_LISTS) { toast(t('lists.limitLists', { n: lists.MAX_LISTS })); return; }
  const dlg = openDialog(`
    <form method="dialog" id="ld-form">
      <h2>${esc(t('lists.createTitle'))}</h2>
      <p class="muted small">${esc(ids.length ? t('lists.createWith', { n: num(Math.min(ids.length, lists.MAX_ITEMS)) }) : t('lists.createEmpty'))}</p>
      <label class="field">${esc(t('lists.name'))}<input type="text" id="ld-name" maxlength="60" required value="${esc(suggest)}" autocomplete="off"></label>
      ${ids.length > lists.MAX_ITEMS ? `<p class="msg msg-info small">${esc(t('lists.capped', { n: num(lists.MAX_ITEMS) }))}</p>` : ''}
      <div class="row dlg-actions"><span class="spacer"></span>
        <button type="button" class="btn" data-dlg-close>${esc(t('common.cancel'))}</button>
        <button type="submit" class="btn primary">${esc(t('lists.createBtn'))}</button></div>
    </form>`, { label: t('lists.createTitle') });
  const inp = dlg.querySelector('#ld-name');
  inp.focus(); inp.select();
  dlg.querySelector('#ld-form').addEventListener('submit', async e => {
    e.preventDefault();
    const name = inp.value.trim();
    if (!name) return;
    const btn = dlg.querySelector('[type="submit"]');
    btn.disabled = true;
    try {
      const l = await lists.create(name, ids.slice(0, lists.MAX_ITEMS));
      dlg.close();
      toast(t('lists.created', { name: l.name, n: num(l.items.size) }));
      if (onDone) onDone(l);
      else if (state) { state.f.list = l.id; saveFilter(state.f); paintListSelect(); refilter(); paintTags(); }
    } catch (err) {
      btn.disabled = false;
      toast(err && err.code === '54000' ? t('lists.limitLists', { n: lists.MAX_LISTS }) : errorText(err));
    }
  });
}

function saveAsList() {
  const f = state.f;
  const names = f.tags.map(id => tags.get(id)).filter(Boolean).map(tags.name);
  createListDialog(state.rows.map(w => w.id), { suggest: names.join(' + ') || f.q });
}

/** Session 13: publish an own list in «Добірки» (shown with the author's display name). */
function pubBlock(l) {
  if (!lists.publicAvailable()) return '';
  if (l.hidden_at) {
    return `<div id="lm-pub-box" class="msg msg-error small">${esc(t('pl.hiddenBy', { reason: l.hidden_reason || '—' }))}</div>`;
  }
  return `<div id="lm-pub-box" class="field">
    <label class="row"><input type="checkbox" id="lm-public"${l.is_public ? ' checked' : ''}> ${esc(t('pl.publish'))}</label>
    <span class="hint" id="lm-pub-hint">${pubHint(l)}</span></div>`;
}
function pubHint(l) {
  return esc(t('pl.publishNote')) + (l.is_public ? ` <a href="#lists/${l.id}">${esc(t('pl.openPublic'))}</a>` : '');
}

function manageList(id) {
  const l = lists.get(id);
  if (!l) return;
  const dlg = openDialog(`
    <form method="dialog" id="lm-form">
      <h2>📁 ${esc(l.name)}</h2>
      <p class="muted small">${esc(t('lists.size', { n: num(l.items.size) }))}</p>
      <label class="field">${esc(t('lists.name'))}<input type="text" id="lm-name" maxlength="60" required value="${esc(l.name)}" autocomplete="off"></label>
      ${pubBlock(l)}
      <div class="row dlg-actions">
        <button type="button" class="btn ghost danger" id="lm-del">🗑 ${esc(t('lists.delete'))}</button>
        <span class="spacer"></span>
        <button type="button" class="btn" data-dlg-close>${esc(t('common.cancel'))}</button>
        <button type="submit" class="btn primary">${esc(t('lists.rename'))}</button></div>
      <p class="muted small">${esc(t('lists.deleteNote'))}</p>
    </form>`, { label: l.name });
  dlg.querySelector('#lm-form').addEventListener('submit', async e => {
    e.preventDefault();
    const name = dlg.querySelector('#lm-name').value.trim();
    if (!name || name === l.name) { dlg.close(); return; }
    try { await lists.rename(l.id, name); dlg.close(); toast(t('lists.renamed')); } catch (err) { toast(errorText(err)); }
  });
  const pub = dlg.querySelector('#lm-public');
  if (pub) pub.addEventListener('change', async () => {
    pub.disabled = true;
    try {
      await lists.setPublic(l.id, pub.checked);
      toast(t(pub.checked ? 'pl.published' : 'pl.unpublished'));
      dlg.querySelector('#lm-pub-hint').innerHTML = pubHint(l);
    } catch (err) {
      pub.checked = !pub.checked;
      toast(err && err.code === '22023' ? t('pl.emptyNoPublish') : errorText(err));
    }
    pub.disabled = false;
  });
  dlg.querySelector('#lm-del').addEventListener('click', async () => {
    if (!confirm(t('lists.deleteConfirm', { name: l.name }))) return;
    try { await lists.remove(l.id); dlg.close(); toast(t('lists.deleted')); } catch (err) { toast(errorText(err)); }
  });
}

export function destroy() {
  cleanup.forEach(fn => { try { fn(); } catch (e) { /* ignore */ } });
  cleanup = [];
  document.querySelectorAll('dialog.shell-dialog').forEach(d => d.close());
  state = null;
}
