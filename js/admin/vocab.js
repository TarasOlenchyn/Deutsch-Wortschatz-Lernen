// Admin → Vocabulary (#admin/vocab). Always reads the table directly (ADR 0001).
// Every write goes through admin_* RPCs that check is_admin() in the database and are
// recorded in vocabulary_audit_log by trigger; the route guard here is convenience only.
import { supabase } from '../core/supabase.js';
import { t, getLang } from '../core/i18n.js';
import { esc, toast, openDialog, download, showMsg, busy } from '../core/dom.js';
import { errorText } from '../core/errors.js';
import * as vocab from '../data/vocab.js';
import { POS, LEVELS, posLabel, lvlChip, headHtml, rankHtml } from '../views/vocab.js';
import { adminNav } from './nav.js';

const PAGE = 50;
const CHUNK = 500;
const FLAGS = ['uk', 'en', 'pos', 'level', 'article', 'plural', 'rank', 'ipa', 'example', 'forms'];
const VIEWS = ['all', 'proposed', 'incomplete', 'duplicates'];
const STATUSES = ['active', 'proposed', 'rejected', 'archived'];
const EXPORT_FIELDS = ['id', 'lemma', 'article', 'plural', 'pos', 'level', 'importance', 'uk', 'en', 'alt_uk', 'alt_en',
  'ipa', 'praeteritum', 'perfekt', 'steigerung', 'rektion', 'example_de', 'example_uk', 'notes', 'freq_rank',
  'freq_class', 'rank_source', 'unverified_fields', 'status', 'created_at', 'updated_at'];
// Accepted import headers (lower case) → column. Includes the short names of the old words.json
// and the columns of data/missing_top15000.tsv.
const HEADERS = {
  lemma: 'lemma', w: 'lemma', wort: 'lemma', word: 'lemma',
  article: 'article', a: 'article', artikel: 'article',
  plural: 'plural', p: 'plural',
  pos: 'pos', t: 'pos', wortart: 'pos',
  level: 'level', l: 'level', niveau: 'level',
  importance: 'importance', h: 'importance',
  uk: 'uk', en: 'en', alt_uk: 'alt_uk', alt_en: 'alt_en', ipa: 'ipa', aussprache: 'ipa',
  praeteritum: 'praeteritum', prt: 'praeteritum', perfekt: 'perfekt', prf: 'perfekt',
  steigerung: 'steigerung', stg: 'steigerung', rektion: 'rektion', rek: 'rektion',
  example_de: 'example_de', bde: 'example_de', example_uk: 'example_uk', buk: 'example_uk',
  notes: 'notes', no: 'notes', notiz: 'notes',
  freq_rank: 'freq_rank', fr: 'freq_rank', rank: 'freq_rank', freq_class: 'freq_class', fk: 'freq_class',
  rank_source: 'rank_source', unverified_fields: 'unverified_fields',
};

let S = null;

const loc = () => (getLang() === 'en' ? 'en-GB' : 'uk-UA');
const num = n => Number(n || 0).toLocaleString(loc());
function opt(v, label, sel) { return `<option value="${esc(v)}"${String(v) === String(sel ?? '') ? ' selected' : ''}>${esc(label)}</option>`; }
function errBox(e) { return `<div class="msg msg-error" role="alert">${esc(errorText(e))}</div>`; }

export async function render({ root }) {
  S = {
    root, page: 0, total: 0, rows: [], selected: new Set(),
    f: { q: '', view: 'all', status: '', pos: '', level: '', rmin: '', rmax: '', sort: 'rank' },
  };
  root.innerHTML = `
  ${adminNav('vocab')}
  <div class="page-head"><div><h1>${esc(t('av.title'))}</h1><div class="muted small" id="av-stats">${esc(t('common.loading'))}</div></div>
    <div class="row">
      <button class="btn primary" id="av-new" type="button">${esc(t('av.new'))}</button>
      <button class="btn" id="av-import" type="button">${esc(t('av.import'))}</button>
      <button class="btn" id="av-csv" type="button">${esc(t('av.exportCsv'))}</button>
      <button class="btn" id="av-json" type="button">${esc(t('av.exportJson'))}</button>
    </div></div>
  <div class="seg av-views" role="tablist">${VIEWS.map(v => `<button type="button" role="tab" data-view="${v}" class="${v === 'all' ? 'on' : ''}">${esc(t('av.view.' + v))}</button>`).join('')}</div>
  <form class="card toolbar av-toolbar" id="av-filter" role="search">
    <input type="search" id="av-q" placeholder="${esc(t('av.searchPh'))}" aria-label="${esc(t('vocab.search'))}" autocomplete="off">
    <select id="av-status" aria-label="${esc(t('av.col.status'))}">${opt('', t('av.anyStatus'), '')}${STATUSES.map(s => opt(s, t('av.status.' + s), '')).join('')}</select>
    <select id="av-pos" aria-label="${esc(t('vocab.pos'))}">${opt('', t('vocab.allPos'), '')}${POS.map(p => opt(p, posLabel(p), '')).join('')}</select>
    <select id="av-level" aria-label="${esc(t('vocab.level'))}">${opt('', t('vocab.allLevels'), '')}${LEVELS.map(l => opt(l, l, '')).join('')}</select>
    <input type="number" min="1" id="av-rmin" placeholder="${esc(t('vocab.rankFrom'))}" aria-label="${esc(t('vocab.rankFrom'))}">
    <input type="number" min="1" id="av-rmax" placeholder="${esc(t('vocab.rankTo'))}" aria-label="${esc(t('vocab.rankTo'))}">
    <select id="av-sort" aria-label="${esc(t('vocab.sort'))}">${opt('rank', t('vocab.sortRank'), 'rank')}${opt('lemma', t('vocab.sortAlpha'), '')}${opt('id', t('vocab.sortId'), '')}${opt('updated', t('av.sortUpdated'), '')}</select>
    <button class="btn" type="submit">${esc(t('av.apply'))}</button>
  </form>
  <div class="av-bulk card" id="av-bulk" hidden>
    <span id="av-sel"></span>
    <button class="btn small ok" type="button" data-bulk="active">${esc(t('av.approve'))}</button>
    <button class="btn small" type="button" data-bulk="rejected">${esc(t('av.reject'))}</button>
    <button class="btn small" type="button" data-bulk="archived">${esc(t('av.archive'))}</button>
    <button class="btn small" type="button" data-bulk="restore">${esc(t('av.restore'))}</button>
    <button class="btn small ghost" type="button" id="av-unsel">${esc(t('av.clearSel'))}</button>
  </div>
  <div id="av-table"><div class="loading">${esc(t('common.loading'))}</div></div>
  <div class="row av-pager" id="av-pager"></div>`;

  const $ = id => root.querySelector('#' + id);
  $('av-filter').addEventListener('submit', e => { e.preventDefault(); readFilter(); S.page = 0; loadPage(); });
  $('av-q').addEventListener('search', () => { readFilter(); S.page = 0; loadPage(); });
  ['av-status', 'av-pos', 'av-level', 'av-sort'].forEach(id => $(id).addEventListener('change', () => { readFilter(); S.page = 0; loadPage(); }));
  root.querySelectorAll('.av-views [data-view]').forEach(b => b.addEventListener('click', () => {
    root.querySelectorAll('.av-views [data-view]').forEach(x => x.classList.toggle('on', x === b));
    S.f.view = b.dataset.view; S.page = 0; S.selected.clear(); loadPage();
  }));
  $('av-new').addEventListener('click', () => editWord(null));
  $('av-import').addEventListener('click', importDialog);
  $('av-csv').addEventListener('click', () => exportRows('csv'));
  $('av-json').addEventListener('click', () => exportRows('json'));
  $('av-unsel').addEventListener('click', () => { S.selected.clear(); paintTable(); });
  root.querySelectorAll('[data-bulk]').forEach(b => b.addEventListener('click', () => bulk(b.dataset.bulk)));

  await Promise.all([loadStats(), loadPage()]);
}

function readFilter() {
  const $ = id => S.root.querySelector('#' + id);
  Object.assign(S.f, {
    q: $('av-q').value.trim(), status: $('av-status').value, pos: $('av-pos').value, level: $('av-level').value,
    rmin: $('av-rmin').value, rmax: $('av-rmax').value, sort: $('av-sort').value,
  });
}

async function loadStats() {
  const el = S.root.querySelector('#av-stats');
  const { data, error } = await supabase.rpc('admin_vocab_stats');
  if (!el) return;
  if (error) { el.innerHTML = errBox(error); return; }
  el.textContent = t('av.stats', {
    active: num(data.active), proposed: num(data.proposed), rejected: num(data.rejected),
    archived: num(data.archived), incomplete: num(data.incomplete),
  });
}

function searchQuery(f, opts) {
  const args = {
    p_q: f.q || null, p_view: f.view, p_status: f.status || null, p_pos: f.pos || null, p_level: f.level || null,
    p_rank_min: f.rmin ? +f.rmin : null, p_rank_max: f.rmax ? +f.rmax : null,
  };
  let q = supabase.rpc('admin_vocab_search', args, opts);
  if (f.sort === 'lemma') q = q.order('lemma').order('id');
  else if (f.sort === 'id') q = q.order('id');
  else if (f.sort === 'updated') q = q.order('updated_at', { ascending: false }).order('id', { ascending: false });
  else if (f.view === 'duplicates') q = q.order('lemma').order('id');
  else q = q.order('freq_rank', { ascending: true, nullsFirst: false }).order('id');
  return q;
}

async function loadPage() {
  const box = S.root.querySelector('#av-table');
  box.setAttribute('aria-busy', 'true');
  const from = S.page * PAGE;
  const { data, error, count } = await searchQuery(S.f, { count: 'exact' }).range(from, from + PAGE - 1);
  box.removeAttribute('aria-busy');
  if (!S || !S.root.isConnected) return;
  if (error) { box.innerHTML = errBox(error); S.root.querySelector('#av-pager').innerHTML = ''; return; }
  S.rows = data || [];
  S.total = count ?? S.rows.length;
  paintTable();
}

function flagsHtml(w) {
  return (w.unverified_fields || []).map(f => `<span class="chip unverified" title="${esc(t('vocab.unverifiedHint'))}">${esc(t('av.flag.' + f))}</span>`).join('');
}

function paintTable() {
  const box = S.root.querySelector('#av-table');
  const pager = S.root.querySelector('#av-pager');
  if (!S.rows.length) { box.innerHTML = `<div class="empty">${esc(t('vocab.empty'))}</div>`; pager.innerHTML = ''; updateBulk(); return; }
  const allOn = S.rows.every(r => S.selected.has(r.id));
  box.innerHTML = `<div class="card table-wrap"><table class="stats admin-table av-table">
    <thead><tr>
      <th><input type="checkbox" id="av-all" aria-label="${esc(t('av.selectPage'))}"${allOn ? ' checked' : ''}></th>
      <th>${esc(t('av.col.id'))}</th><th>${esc(t('av.col.word'))}</th><th>${esc(t('vocab.pos'))}</th><th>${esc(t('vocab.level'))}</th>
      <th>${esc(t('vocab.f.uk'))}</th><th>${esc(t('vocab.f.en'))}</th><th>${esc(t('vocab.f.rank'))}</th><th>${esc(t('av.col.status'))}</th>
    </tr></thead><tbody>
    ${S.rows.map(w => `<tr data-id="${w.id}">
      <td><input type="checkbox" data-sel="${w.id}" aria-label="${esc(t('av.select', { w: w.lemma }))}"${S.selected.has(w.id) ? ' checked' : ''}></td>
      <td class="muted">${w.id}</td>
      <td><button class="linkish" type="button" data-edit="${w.id}" lang="de">${headHtml(w)}</button></td>
      <td>${esc(w.pos ? posLabel(w.pos) : '—')}</td><td>${lvlChip(w.level) || '—'}</td>
      <td>${esc(w.uk) || '<span class="muted">—</span>'}</td><td>${esc(w.en || '') || '<span class="muted">—</span>'}</td>
      <td>${rankHtml(w)}</td>
      <td><span class="chip st-${esc(w.status)}">${esc(t('av.status.' + w.status))}</span>${flagsHtml(w)}</td>
    </tr>`).join('')}
    </tbody></table></div>`;
  box.querySelector('#av-all').addEventListener('change', e => {
    S.rows.forEach(r => (e.target.checked ? S.selected.add(r.id) : S.selected.delete(r.id)));
    paintTable();
  });
  box.querySelectorAll('[data-sel]').forEach(c => c.addEventListener('change', () => {
    const id = +c.dataset.sel;
    if (c.checked) S.selected.add(id); else S.selected.delete(id);
    updateBulk();
  }));
  box.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
    editWord(S.rows.find(r => r.id === +b.dataset.edit));
  }));

  const pages = Math.max(1, Math.ceil(S.total / PAGE));
  pager.innerHTML = `<button class="btn small" type="button" id="av-prev"${S.page ? '' : ' disabled'}>←</button>
    <span>${esc(t('av.page', { page: S.page + 1, pages: num(pages), total: num(S.total) }))}</span>
    <button class="btn small" type="button" id="av-next"${S.page + 1 < pages ? '' : ' disabled'}>→</button>`;
  pager.querySelector('#av-prev').addEventListener('click', () => { S.page--; loadPage(); });
  pager.querySelector('#av-next').addEventListener('click', () => { S.page++; loadPage(); });
  updateBulk();
}

function updateBulk() {
  const bar = S.root.querySelector('#av-bulk');
  bar.hidden = !S.selected.size;
  S.root.querySelector('#av-sel').textContent = t('av.selected', { n: num(S.selected.size) });
}

async function setStatus(ids, status) {
  if (status === 'restore') {
    // archived → active, rejected → proposed
    const r1 = await supabase.rpc('admin_vocab_set_status', { p_ids: ids, p_status: 'active' });
    if (r1.error) throw r1.error;
    const rest = ids.filter(id => !r1.data.includes(id));
    const r2 = rest.length ? await supabase.rpc('admin_vocab_set_status', { p_ids: rest, p_status: 'proposed' }) : { data: [] };
    if (r2.error) throw r2.error;
    return r1.data.concat(r2.data);
  }
  const { data, error } = await supabase.rpc('admin_vocab_set_status', { p_ids: ids, p_status: status });
  if (error) throw error;
  return data;
}

async function bulk(status) {
  const ids = [...S.selected];
  if (!ids.length) return;
  if (!confirm(t('av.confirmBulk', { action: t(status === 'active' ? 'av.approve' : status === 'restore' ? 'av.restore' : status === 'rejected' ? 'av.reject' : 'av.archive'), n: num(ids.length) }))) return;
  try {
    let changed = [];
    for (let i = 0; i < ids.length; i += 2000) changed = changed.concat(await setStatus(ids.slice(i, i + 2000), status));
    toast(t('av.bulkDone', { n: num(changed.length), total: num(ids.length) }));
    S.selected.clear();
    afterWrite();
  } catch (e) { toast(errorText(e)); }
}

function afterWrite() {
  loadStats(); loadPage();
  vocab.sync().catch(() => {}); // the admin's own cache picks up the change at once
}

// ---- Edit / create ---------------------------------------------------------------

function inp(name, label, value, { type = 'text', area = false, span = false, attrs = '' } = {}) {
  const v = value == null ? '' : value;
  const ctl = area
    ? `<textarea name="${name}" rows="2"${attrs}>${esc(v)}</textarea>`
    : `<input type="${type}" name="${name}" value="${esc(v)}"${attrs}>`;
  return `<label class="field${span ? ' span2' : ''}"><span>${esc(label)}</span>${ctl}</label>`;
}
function sel(name, label, value, options) {
  return `<label class="field"><span>${esc(label)}</span><select name="${name}">${options.map(([v, l]) => opt(v, l, value ?? '')).join('')}</select></label>`;
}

function editWord(w) {
  const isNew = !w;
  w = w || { status: 'active', alt_uk: [], alt_en: [], unverified_fields: [] };
  const u = new Set(w.unverified_fields || []);
  const actions = isNew ? [] : ({
    active: [['archived', 'av.archive']],
    proposed: [['active', 'av.approve'], ['rejected', 'av.reject'], ['archived', 'av.archive']],
    rejected: [['proposed', 'av.restore']],
    archived: [['active', 'av.restore']],
  }[w.status] || []);
  const dlg = openDialog(`
    <div class="wd-head"><div>
      <h2>${isNew ? esc(t('av.new')) : `<span lang="de">${headHtml(w)}</span>`}</h2>
      ${isNew ? '' : `<div class="wd-sub"><span class="chip st-${esc(w.status)}">${esc(t('av.status.' + w.status))}</span><span class="muted">№ ${w.id}</span></div>`}
    </div><button class="icon-btn wd-close" type="button" data-dlg-close aria-label="${esc(t('common.close'))}">✕</button></div>
    <form id="av-form" class="account-form" novalidate>
      <div class="msg" id="av-msg" hidden></div>
      <div class="form-grid">
        ${inp('lemma', t('av.f.lemma'), w.lemma, { attrs: ' required maxlength="120" lang="de"' })}
        ${sel('article', t('av.f.article'), w.article, [['', '—'], ['der', 'der'], ['die', 'die'], ['das', 'das']])}
        ${inp('plural', t('vocab.f.plural'), w.plural, { attrs: ' lang="de"' })}
        ${sel('pos', t('vocab.pos'), w.pos, [['', '—'], ...POS.map(p => [p, posLabel(p)])])}
        ${sel('level', t('vocab.level'), w.level, [['', '—'], ...LEVELS.map(l => [l, l])])}
        ${sel('importance', t('av.f.importance'), w.importance, [['', '—'], ...[1, 2, 3, 4, 5].map(n => [n, '★'.repeat(n)])])}
        ${inp('uk', t('vocab.f.uk'), w.uk, { area: true, span: true, attrs: ' maxlength="500"' })}
        ${inp('en', t('vocab.f.en'), w.en, { area: true, span: true, attrs: ' maxlength="500"' })}
        ${inp('alt_uk', t('vocab.f.altUk'), (w.alt_uk || []).join('; '), { span: true, attrs: ` placeholder="${esc(t('av.altHint'))}"` })}
        ${inp('alt_en', t('vocab.f.altEn'), (w.alt_en || []).join('; '), { span: true, attrs: ` placeholder="${esc(t('av.altHint'))}"` })}
        ${inp('ipa', t('vocab.f.ipa'), w.ipa)}
        ${inp('praeteritum', t('vocab.f.praeteritum'), w.praeteritum, { attrs: ' lang="de"' })}
        ${inp('perfekt', t('vocab.f.perfekt'), w.perfekt, { attrs: ' lang="de"' })}
        ${inp('steigerung', t('vocab.f.steigerung'), w.steigerung, { attrs: ' lang="de"' })}
        ${inp('rektion', t('vocab.f.rektion'), w.rektion, { span: true, attrs: ' lang="de"' })}
        ${inp('example_de', t('av.f.exampleDe'), w.example_de, { area: true, span: true, attrs: ' lang="de"' })}
        ${inp('example_uk', t('av.f.exampleUk'), w.example_uk, { area: true, span: true })}
        ${inp('freq_rank', t('vocab.f.rank'), w.freq_rank, { type: 'number', attrs: ' min="1"' })}
        ${inp('freq_class', t('av.f.freqClass'), w.freq_class, { type: 'number', attrs: ' min="0" max="40"' })}
        ${sel('rank_source', t('av.f.rankSource'), w.rank_source, [['', '—'], ['derewo', 'DeReWo'], ['derived', t('av.rank.derived')], ['manual', t('av.rank.manual')]])}
        ${inp('notes', t('vocab.f.notes'), w.notes, { area: true, span: true })}
      </div>
      <fieldset class="av-flags"><legend>${esc(t('av.f.unverified'))}</legend>
        ${FLAGS.map(f => `<label class="check"><input type="checkbox" name="flag" value="${f}"${u.has(f) ? ' checked' : ''}> ${esc(t('av.flag.' + f))}</label>`).join('')}
      </fieldset>
      <div class="row dlg-actions">
        <button class="btn primary" type="submit">${esc(t('common.save'))}</button>
        ${actions.map(([s, k]) => `<button class="btn${s === 'active' ? ' ok' : ''}" type="button" data-status="${s}">${esc(t(k))}</button>`).join('')}
        <span class="spacer"></span>
        <button class="btn ghost" type="button" data-dlg-close>${esc(t('common.cancel'))}</button>
      </div>
    </form>
    ${isNew ? '' : `<details class="av-history" id="av-hist"><summary>${esc(t('av.history'))}</summary><div class="loading">${esc(t('common.loading'))}</div></details>`}`,
  { wide: true, label: isNew ? t('av.new') : w.lemma });

  const form = dlg.querySelector('#av-form');
  const msg = dlg.querySelector('#av-msg');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(form);
    const p = {};
    for (const k of ['lemma', 'article', 'plural', 'pos', 'level', 'importance', 'uk', 'en', 'ipa', 'praeteritum',
      'perfekt', 'steigerung', 'rektion', 'example_de', 'example_uk', 'notes', 'freq_rank', 'freq_class', 'rank_source']) {
      const v = String(fd.get(k) ?? '').trim();
      p[k] = v === '' ? null : v;
    }
    p.alt_uk = String(fd.get('alt_uk') || '');
    p.alt_en = String(fd.get('alt_en') || '');
    p.unverified_fields = fd.getAll('flag');
    p.uk = p.uk || '';
    if (!p.lemma) { showMsg(msg, 'error', t('av.needLemma')); return; }
    if ((isNew || w.status === 'active') && (!p.uk || !p.pos || !p.level)) { showMsg(msg, 'error', t('av.needComplete')); return; }
    if (!isNew) p.id = w.id;
    await busy(form, async () => {
      const { data, error } = await supabase.rpc('admin_vocab_save', { p });
      if (error) { showMsg(msg, 'error', error.code === '23505' ? t('av.duplicate') : errorText(error)); return; }
      toast(t(isNew ? 'av.created' : 'av.saved', { id: data.id }));
      dlg.close();
      afterWrite();
    });
  });
  dlg.querySelectorAll('[data-status]').forEach(b => b.addEventListener('click', async () => {
    try {
      const changed = await setStatus([w.id], b.dataset.status);
      if (!changed.length) { showMsg(msg, 'error', t(b.dataset.status === 'active' ? 'av.cannotApprove' : 'av.cannotChange')); return; }
      toast(t('av.statusDone', { status: t('av.status.' + b.dataset.status) }));
      dlg.close();
      afterWrite();
    } catch (e) { showMsg(msg, 'error', errorText(e)); }
  }));
  const hist = dlg.querySelector('#av-hist');
  if (hist) hist.addEventListener('toggle', async () => {
    if (!hist.open || hist.dataset.loaded) return;
    hist.dataset.loaded = '1';
    const { data, error } = await supabase.rpc('admin_vocab_history', { p_id: w.id });
    const body = error ? errBox(error) : !data.length ? `<p class="muted">${esc(t('av.noHistory'))}</p>` :
      `<ul class="av-hist-list">${data.map(h => `<li><b>${esc(t('av.action.' + h.action))}</b>
        <span class="muted">${esc(new Date(h.at).toLocaleString(loc()))} · ${esc(h.actor || t('av.system'))} · ${esc(t('av.source.' + h.source))}</span>
        ${h.changed_fields ? `<div class="small">${h.changed_fields.map(f => `<code>${esc(f)}</code>: ${esc(fmtVal(h.old_row && h.old_row[f]))} → ${esc(fmtVal(h.new_row && h.new_row[f]))}`).join('<br>')}</div>` : ''}
      </li>`).join('')}</ul>`;
    hist.querySelector('.loading, .msg, ul, p')?.remove();
    hist.insertAdjacentHTML('beforeend', body);
  });
}

function fmtVal(v) {
  if (v == null || v === '') return '∅';
  if (Array.isArray(v)) return v.length ? v.join('; ') : '∅';
  const s = String(v);
  return s.length > 120 ? s.slice(0, 117) + '…' : s;
}

// ---- Import (CSV / TSV) -------------------------------------------------------------

/** RFC 4180-style parser (quotes, doubled quotes, CR/LF). */
export function parseDelimited(text, delim) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"' && field === '') q = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(x => x !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(x => x !== '')) rows.push(row);
  return rows;
}

function toImportRows(text) {
  text = text.replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const delim = first.includes('\t') ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ',');
  const table = parseDelimited(text, delim);
  if (table.length < 2) return { rows: [], ignored: [], error: 'av.imp.noRows' };
  const head = table[0].map(h => h.trim().toLowerCase().replace(/\s*\(.*\)$/, ''));
  const cols = head.map(h => HEADERS[h] || null);
  if (!cols.includes('lemma')) return { rows: [], ignored: [], error: 'av.imp.noLemma' };
  const ignored = head.filter((h, i) => !cols[i] && h);
  const rows = table.slice(1).map(r => {
    const o = {};
    cols.forEach((c, i) => { if (c && r[i] != null && r[i].trim() !== '') o[c] = r[i].trim(); });
    return o;
  });
  return { rows, ignored, delim };
}

function importDialog() {
  const dlg = openDialog(`
    <div class="wd-head"><h2>${esc(t('av.import'))}</h2>
      <button class="icon-btn wd-close" type="button" data-dlg-close aria-label="${esc(t('common.close'))}">✕</button></div>
    <p class="muted small">${esc(t('av.imp.help'))}</p>
    <form id="imp-form" class="account-form" novalidate>
      <div class="msg" id="imp-msg" hidden></div>
      <label class="field"><span>${esc(t('av.imp.file'))}</span><input type="file" id="imp-file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"></label>
      <label class="field"><span>${esc(t('av.imp.paste'))}</span><textarea id="imp-text" rows="4" placeholder="lemma&#9;article&#9;pos&#9;level&#9;uk&#9;en"></textarea></label>
      <label class="field"><span>${esc(t('av.imp.status'))}</span><select id="imp-status">
        ${opt('proposed', t('av.status.proposed'), 'proposed')}${opt('active', t('av.status.active'), '')}</select></label>
      <div class="row dlg-actions">
        <button class="btn" type="submit" id="imp-check">${esc(t('av.imp.check'))}</button>
        <button class="btn primary" type="button" id="imp-run" disabled>${esc(t('av.imp.run'))}</button>
      </div>
    </form>
    <div id="imp-preview"></div>`, { wide: true, label: t('av.import') });

  const form = dlg.querySelector('#imp-form');
  const msg = dlg.querySelector('#imp-msg');
  const preview = dlg.querySelector('#imp-preview');
  const runBtn = dlg.querySelector('#imp-run');
  let parsed = null, results = null;

  dlg.querySelector('#imp-file').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (file) dlg.querySelector('#imp-text').value = await file.text();
    runBtn.disabled = true;
  });
  dlg.querySelector('#imp-text').addEventListener('input', () => { runBtn.disabled = true; });
  dlg.querySelector('#imp-status').addEventListener('change', () => { runBtn.disabled = true; });

  async function runChunks(dry) {
    const status = dlg.querySelector('#imp-status').value;
    const out = [];
    for (let i = 0; i < parsed.rows.length; i += CHUNK) {
      const { data, error } = await supabase.rpc('admin_vocab_import', { p_rows: parsed.rows.slice(i, i + CHUNK), p_status: status, p_dry_run: dry });
      if (error) throw error;
      // rows are numbered per chunk; make them global, and catch duplicates across chunks
      data.forEach(r => out.push(Object.assign({}, r, { i: r.i + i })));
    }
    if (dry) {
      const seen = new Set();
      out.forEach(r => {
        const w = parsed.rows[r.i - 1];
        const k = [String(w.lemma || '').toLowerCase(), w.pos || '', w.article || ''].join('|');
        if (r.result === 'new' && seen.has(k)) { r.result = 'duplicate'; r.reason = 'file'; }
        seen.add(k);
      });
    }
    return out;
  }

  function paint(res, dry) {
    const c = { new: 0, duplicate: 0, invalid: 0 };
    res.forEach(r => { c[r.result]++; });
    const shown = res.slice(0, 300);
    preview.innerHTML = `
      <div class="msg msg-${dry ? 'info' : 'ok'}" role="status">${esc(t(dry ? 'av.imp.summaryDry' : 'av.imp.summary', { n: num(c.new), d: num(c.duplicate), x: num(c.invalid), total: num(res.length) }))}
        ${parsed.ignored.length ? '<br>' + esc(t('av.imp.ignored', { cols: parsed.ignored.join(', ') })) : ''}</div>
      <div class="table-wrap"><table class="stats admin-table">
        <thead><tr><th>#</th><th>${esc(t('av.col.word'))}</th><th>${esc(t('vocab.pos'))}</th><th>${esc(t('vocab.level'))}</th><th>${esc(t('vocab.f.uk'))}</th><th>${esc(t('av.imp.result'))}</th></tr></thead>
        <tbody>${shown.map(r => {
          const w = parsed.rows[r.i - 1] || {};
          const why = r.result === 'duplicate' ? (r.reason === 'file' ? t('av.imp.dupFile') : t('av.imp.dupDb', { id: r.id, status: t('av.status.' + r.status) }))
            : r.result === 'invalid' ? (r.reason === 'incomplete' ? t('av.imp.incomplete') : r.reason === 'lemma' ? t('av.needLemma') : r.reason || '') : (r.id ? '№ ' + r.id : '');
          return `<tr class="imp-${r.result}"><td>${r.i}</td><td lang="de">${esc((w.article ? w.article + ' ' : '') + (w.lemma || ''))}</td><td>${esc(w.pos || '')}</td><td>${esc(w.level || '')}</td><td>${esc(w.uk || '')}</td>
            <td><b>${esc(t('av.imp.r.' + r.result))}</b> <span class="muted small">${esc(why)}</span></td></tr>`;
        }).join('')}</tbody></table></div>
      ${res.length > shown.length ? `<p class="muted small">${esc(t('av.imp.more', { n: num(res.length - shown.length) }))}</p>` : ''}`;
    return c;
  }

  form.addEventListener('submit', async e => {
    e.preventDefault();
    showMsg(msg, null, '');
    parsed = toImportRows(dlg.querySelector('#imp-text').value);
    if (parsed.error) { showMsg(msg, 'error', t(parsed.error)); preview.innerHTML = ''; return; }
    await busy(form, async () => {
      try {
        results = await runChunks(true);
        const c = paint(results, true);
        runBtn.disabled = !c.new;
      } catch (err) { showMsg(msg, 'error', errorText(err)); }
    });
    runBtn.disabled = !(results && results.some(r => r.result === 'new'));
  });
  runBtn.addEventListener('click', async () => {
    const status = dlg.querySelector('#imp-status').value;
    const n = results.filter(r => r.result === 'new').length;
    if (!confirm(t('av.imp.confirm', { n: num(n), status: t('av.status.' + status) }))) return;
    const keep = new Set(results.filter(r => r.result === 'new').map(r => r.i));
    const all = parsed.rows;
    parsed.rows = all.filter((_, idx) => keep.has(idx + 1));
    await busy(form, async () => {
      try {
        const res = await runChunks(false);
        paint(res, false);
        afterWrite();
      } catch (err) { showMsg(msg, 'error', errorText(err)); }
    });
    runBtn.disabled = true;
  });
}

// ---- Export -------------------------------------------------------------------------

async function exportRows(kind) {
  const rows = [];
  try {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await searchQuery(S.f).range(from, from + 999);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) break;
    }
  } catch (e) { toast(errorText(e)); return; }
  const stamp = new Date().toISOString().slice(0, 10);
  if (kind === 'json') {
    download(`vocabulary-${stamp}.json`, JSON.stringify(rows.map(r => Object.fromEntries(EXPORT_FIELDS.map(f => [f, r[f]]))), null, 1), 'application/json');
  } else {
    const cell = v => {
      const s = v == null ? '' : Array.isArray(v) ? v.join('; ') : String(v);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const csv = '\uFEFF' + [EXPORT_FIELDS.join(','), ...rows.map(r => EXPORT_FIELDS.map(f => cell(r[f])).join(','))].join('\r\n') + '\r\n';
    download(`vocabulary-${stamp}.csv`, csv, 'text/csv');
  }
  toast(t('av.exported', { n: num(rows.length) }));
}

export function destroy() {
  document.querySelectorAll('dialog.shell-dialog').forEach(d => d.close());
  S = null;
}
