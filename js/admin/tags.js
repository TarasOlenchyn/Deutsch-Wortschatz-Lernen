// Admin → Classification Manager (#admin/tags), session 8. Lazy-loaded like the other admin
// pages. Every read and write goes through admin_* RPCs that check is_admin() in the database
// (42501 otherwise); every change to an assignment is logged in classification_log by trigger.
//   Review     words with needs_review tags: accept ✓ / reject ✕ per tag or per word
//              (keys: J/K or ↓/↑ move, A accept the row, R reject the row)
//   Words      untagged / pending / by tag / all; bulk tag, bulk untag, mark for
//              reclassification, CSV export
//   Taxonomy   the tag tree with usage; create, edit, delete (with reassignment)
//   Log        classification_log
// There is no AI call from the browser: classification runs offline (tools/classification)
// and is imported with tools/classification/import.py. "Reclassify" marks words as pending.
import { supabase } from '../core/supabase.js';
import { t } from '../core/i18n.js';
import { esc, toast, openDialog, download, showMsg, busy } from '../core/dom.js';
import { errorText } from '../core/errors.js';
import * as tagsData from '../data/tags.js';
import { headHtml, posLabel, lvlChip } from '../views/vocab.js';
import { adminNav } from './nav.js';
import { num, pctText, dateTimeText, tile, errBox, pagerHtml, opt } from './common.js';

const PAGE = 50;
const TABS = ['review', 'words', 'taxonomy', 'log'];
const WORD_VIEWS = ['untagged', 'pending', 'tag', 'all'];
const EDIT_TYPES = ['topic', 'subtopic', 'grammar'];

let S = null;

const tagName = tg => (tg ? tagsData.name(tg) : '?');
const confText = c => (c == null ? '' : pctText(Number(c) * 100));

export async function render({ root, arg }) {
  const tab = TABS.includes((arg || '').split('/')[1]) ? arg.split('/')[1] : 'review';
  S = { root, tab, stats: null, view: 'untagged', tagId: '', q: '', offset: 0, rows: [], total: 0,
    selected: new Set(), focus: 0, logVocab: '', logBatch: '', seq: 0 };
  root.innerHTML = `${adminNav('tags')}
  <div class="page-head"><div><h1>${esc(t('ac.title'))}</h1><div class="muted small">${esc(t('ac.note'))}</div></div></div>
  <div id="ac-stats"><div class="loading">${esc(t('common.loading'))}</div></div>
  <nav class="seg" id="ac-tabs" aria-label="${esc(t('ac.title'))}">${TABS.map(x =>
    `<a href="#admin/tags/${x}" class="${x === tab ? 'on' : ''}"${x === tab ? ' aria-current="page"' : ''}>${esc(t('ac.tab.' + x))}</a>`).join('')}</nav>
  <div id="ac-body"></div>`;
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('keydown', onKey);
  await loadStats();
  paintTab();
}

export function destroy() {
  if (S) {
    S.root.removeEventListener('click', onClick);
    S.root.removeEventListener('change', onChange);
    S.root.removeEventListener('keydown', onKey);
  }
  document.querySelectorAll('dialog.shell-dialog').forEach(d => d.close());
  S = null;
}

const $ = sel => S.root.querySelector(sel);
const tagById = id => (S.stats ? S.stats.tags.find(x => x.id === +id) : null);
const editable = () => (S.stats ? S.stats.tags.filter(x => EDIT_TYPES.includes(x.type)) : []);

/** Topics with their subtopics, in tree order (for selects): [{tag, depth}]. */
function treeOrder() {
  const list = editable();
  const out = [];
  const sort = (a, b) => a.sort_order - b.sort_order || tagName(a).localeCompare(tagName(b));
  for (const top of list.filter(x => x.type === 'topic').sort(sort)) {
    out.push({ tag: top, depth: 0 });
    for (const sub of list.filter(x => x.parent_id === top.id || (x.extra_parents || []).includes(top.id)).sort(sort)) out.push({ tag: sub, depth: 1 });
  }
  for (const g of list.filter(x => x.type === 'grammar').sort(sort)) out.push({ tag: g, depth: 0 });
  return out;
}
function tagOptions(sel, emptyLabel) {
  return (emptyLabel != null ? opt('', emptyLabel, sel) : '') +
    treeOrder().map(({ tag, depth }) => opt(tag.id, (depth ? '— ' : '') + tagName(tag) + ` (${tag.slug})`, sel)).join('');
}

// ---- Stats ------------------------------------------------------------------------------

async function loadStats() {
  const my = S;
  const { data, error } = await supabase.rpc('admin_tag_stats');
  if (my !== S) return;
  const box = $('#ac-stats');
  if (error) { box.innerHTML = errBox(error); return; }
  S.stats = data;
  const a = data.assignments;
  box.innerHTML = `<div class="stat-tiles">
    ${tile(num(data.words), t('ac.st.words'))}
    ${tile(num(data.classified), t('ac.st.classified'), t('ac.st.pending', { n: num(data.pending) }))}
    ${tile(num(data.tagged), t('ac.st.tagged'), t('ac.st.untagged', { n: num(data.untagged) }))}
    ${tile(num(data.words_needs_review), t('ac.st.review'), t('ac.st.reviewHint', { n: num(a.needs_review) }))}
    ${tile(num(a.total), t('ac.st.assignments'), t('ac.st.assignHint', { auto: num(a.auto), ver: num(a.verified) }))}
    ${tile(num(data.batches.length), t('ac.st.batches'), data.batches.length ? data.batches[0].batch_id + ' … ' + data.batches[data.batches.length - 1].batch_id : '')}
  </div>`;
}

async function afterWrite(msg) {
  if (msg) toast(msg);
  tagsData.refresh(); // learners' cache in this browser
  await loadStats();
  await paintTab(true);
}

// ---- Tabs -------------------------------------------------------------------------------

function paintTab(keep) {
  if (!S) return;
  if (!keep) { S.offset = 0; S.selected.clear(); S.focus = 0; }
  if (S.tab === 'review') return paintList('review');
  if (S.tab === 'words') return paintList('words');
  if (S.tab === 'taxonomy') return paintTaxonomy();
  return paintLog();
}

function toolbar(kind) {
  const views = kind === 'words'
    ? `<select id="ac-view" aria-label="${esc(t('ac.view'))}">${WORD_VIEWS.map(v => opt(v, t('ac.view.' + v), S.view)).join('')}</select>` : '';
  return `<div class="card toolbar" role="search">
    <input type="search" id="ac-q" value="${esc(S.q)}" placeholder="${esc(t('ac.searchPh'))}" aria-label="${esc(t('ac.search'))}" autocomplete="off">
    ${views}
    <select id="ac-tag" aria-label="${esc(t('ac.tag'))}">${tagOptions(S.tagId, t('ac.anyTag'))}</select>
    <button class="btn" type="button" data-act="search">${esc(t('ac.find'))}</button>
  </div>`;
}

async function paintList(kind) {
  const body = $('#ac-body');
  if (!body.querySelector('#ac-list') || body.dataset.kind !== kind) {
    body.dataset.kind = kind;
    body.innerHTML = `${toolbar(kind)}
      ${kind === 'review'
        ? `<div class="row ac-bulk"><span class="muted small">${esc(t('ac.keys'))}</span><span class="spacer"></span>
            <button class="btn small" type="button" data-act="accept-page">${esc(t('ac.acceptPage'))}</button></div>`
        : `<div class="row ac-bulk" id="ac-bulk"></div>`}
      <div class="row pager" id="ac-pager"></div>
      <div id="ac-list"><div class="loading">${esc(t('common.loading'))}</div></div>`;
  }
  const view = kind === 'review' ? 'review' : S.view;
  if (view === 'tag' && !S.tagId) {
    $('#ac-list').innerHTML = `<div class="empty">${esc(t('ac.pickTag'))}</div>`;
    $('#ac-pager').innerHTML = '';
    paintBulk();
    return;
  }
  const my = ++S.seq;
  const { data, error } = await supabase.rpc('admin_tag_words', {
    p_view: view, p_tag_id: S.tagId ? +S.tagId : null, p_q: S.q || null, p_limit: PAGE, p_offset: S.offset });
  if (!S || my !== S.seq) return;
  if (error) { $('#ac-list').innerHTML = errBox(error); return; }
  S.rows = data.rows; S.total = data.total;
  if (S.offset && !S.rows.length && S.total) { S.offset = Math.max(0, S.offset - PAGE); return paintList(kind); }
  $('#ac-pager').innerHTML = pagerHtml(S.offset, S.rows.length, S.total);
  if (!S.rows.length) {
    $('#ac-list').innerHTML = `<div class="empty">${esc(t(kind === 'review' ? 'ac.noReview' : 'ac.noWords'))}</div>`;
  } else {
    const allOn = kind === 'words' && S.rows.every(r => S.selected.has(r.id));
    $('#ac-list').innerHTML = `<div class="table-wrap"><table class="stats admin-table ac-table">
      <thead><tr>${kind === 'words' ? `<th><input type="checkbox" id="ac-all" aria-label="${esc(t('av.selectPage'))}"${allOn ? ' checked' : ''}></th>` : ''}
        <th>${esc(t('av.col.word'))}</th><th>${esc(t('vocab.f.uk'))}</th><th>${esc(t('ac.col.tags'))}</th>${kind === 'review' ? '<th></th>' : ''}</tr></thead>
      <tbody>${S.rows.map((w, i) => rowHtml(w, i, kind)).join('')}</tbody></table></div>`;
    if (kind === 'review') focusRow(Math.min(S.focus, S.rows.length - 1), false);
  }
  paintBulk();
}

function chipHtml(w, a, kind) {
  const tg = tagById(a.tag_id) || { slug: a.slug, name_uk: a.slug, name_en: a.slug };
  const review = a.status === 'needs_review';
  const title = `${t('ac.status.' + a.status)} · ${t('ac.source.' + a.source)}${a.confidence != null ? ' · ' + confText(a.confidence) : ''}${a.batch_id ? ' · ' + a.batch_id : ''}`;
  const btns = kind === 'review' && review
    ? `<button type="button" class="chip-x ok" data-act="accept" data-v="${w.id}" data-t="${a.tag_id}" aria-label="${esc(t('ac.accept', { tag: tagName(tg) }))}">✓</button>
       <button type="button" class="chip-x" data-act="reject" data-v="${w.id}" data-t="${a.tag_id}" aria-label="${esc(t('ac.reject', { tag: tagName(tg) }))}">✕</button>`
    : '';
  return `<span class="chip tag-${esc(tg.type || 'topic')} ac-st-${esc(a.status)}" title="${esc(title)}">#${esc(tagName(tg))}${a.confidence != null ? ` <small>${esc(confText(a.confidence))}</small>` : ''}${btns}</span>`;
}

function rowHtml(w, i, kind) {
  const chips = w.tags.length ? w.tags.map(a => chipHtml(w, a, kind)).join(' ') : `<span class="muted small">${esc(t('ac.noTags'))}</span>`;
  return `<tr data-row="${i}" data-id="${w.id}"${kind === 'review' ? ' tabindex="0"' : ''}>
    ${kind === 'words' ? `<td><input type="checkbox" data-sel="${w.id}" aria-label="${esc(t('av.select', { w: w.lemma }))}"${S.selected.has(w.id) ? ' checked' : ''}></td>` : ''}
    <td><b lang="de">${headHtml(w)}</b><div class="muted small">${esc(posLabel(w.pos))} ${lvlChip(w.level)} № ${w.id}${w.needs_classification ? ` · <span class="chip">${esc(t('ac.pendingChip'))}</span>` : ''}</div>
      ${w.example_de ? `<div class="small" lang="de">${esc(w.example_de)}</div>` : ''}</td>
    <td>${esc(w.uk || '')}${w.en ? `<div class="muted small">${esc(w.en)}</div>` : ''}</td>
    <td class="ac-tags">${chips}</td>
    ${kind === 'review' ? `<td class="nowrap"><button type="button" class="btn small" data-act="accept-row" data-v="${w.id}">${esc(t('ac.acceptRow'))}</button>
      <button type="button" class="btn small ghost" data-act="reject-row" data-v="${w.id}">${esc(t('ac.rejectRow'))}</button></td>` : ''}
  </tr>`;
}

function paintBulk() {
  const box = $('#ac-bulk');
  if (!box) return;
  const n = S.selected.size;
  box.innerHTML = `<span class="muted small">${esc(t('ac.selected', { n: num(n) }))}</span>
    <select id="ac-bulk-tag" aria-label="${esc(t('ac.bulkTag'))}">${tagOptions('', t('ac.bulkTag'))}</select>
    <button class="btn small" type="button" data-act="bulk-add"${n ? '' : ' disabled'}>${esc(t('ac.bulkAdd'))}</button>
    <button class="btn small ghost" type="button" data-act="bulk-remove"${n ? '' : ' disabled'}>${esc(t('ac.bulkRemove'))}</button>
    <button class="btn small ghost" type="button" data-act="mark-pending"${n ? '' : ' disabled'} title="${esc(t('ac.reclassifyHint'))}">${esc(t('ac.reclassify'))}</button>
    <span class="spacer"></span>
    <button class="btn small" type="button" data-act="export">${esc(t('ac.exportCsv'))}</button>`;
}

// ---- Review actions ---------------------------------------------------------------------

async function review(items) {
  if (!items.length) return;
  const { data, error } = await supabase.rpc('admin_tag_review', { p_items: items });
  if (error) { toast(errorText(error)); return; }
  await afterWrite(t('ac.reviewed', { a: num(data.accepted), r: num(data.rejected) }));
}
function rowItems(vid, action) {
  const w = S.rows.find(r => r.id === +vid);
  return w ? w.tags.filter(a => a.status === 'needs_review').map(a => ({ vocab_id: w.id, tag_id: a.tag_id, action })) : [];
}
function focusRow(i, scroll = true) {
  const rows = S.root.querySelectorAll('#ac-list tr[data-row]');
  if (!rows.length) return;
  S.focus = Math.max(0, Math.min(rows.length - 1, i));
  rows.forEach(r => r.classList.toggle('focus', +r.dataset.row === S.focus));
  if (scroll) rows[S.focus].focus();
}

function onKey(e) {
  if (!S || S.tab !== 'review' || e.ctrlKey || e.metaKey || e.altKey) return;
  const row = e.target.closest && e.target.closest('tr[data-row]');
  if (!row) { if (e.target.id === 'ac-q' && e.key === 'Enter') { S.q = e.target.value.trim(); paintTab(); } return; }
  const k = e.key.toLowerCase();
  if (k === 'j' || e.key === 'ArrowDown') { e.preventDefault(); focusRow(+row.dataset.row + 1); }
  else if (k === 'k' || e.key === 'ArrowUp') { e.preventDefault(); focusRow(+row.dataset.row - 1); }
  else if (k === 'a') { e.preventDefault(); S.focus = +row.dataset.row; review(rowItems(row.dataset.id, 'accept')).then(() => focusRow(S.focus)); }
  else if (k === 'r') { e.preventDefault(); S.focus = +row.dataset.row; review(rowItems(row.dataset.id, 'reject')).then(() => focusRow(S.focus)); }
}

// ---- Events -----------------------------------------------------------------------------

async function onClick(e) {
  if (!S) return;
  const pg = e.target.closest('[data-page]');
  if (pg && S.root.querySelector('#ac-pager, #ac-log-pager')?.contains(pg)) {
    S.offset = Math.max(0, S.offset + (pg.dataset.page === 'next' ? PAGE : -PAGE));
    S.focus = 0;
    return S.tab === 'log' ? paintLog(true) : paintList(S.tab);
  }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'search') { readToolbar(); return paintTab(); }
  if (act === 'accept' || act === 'reject') return review([{ vocab_id: +b.dataset.v, tag_id: +b.dataset.t, action: act }]);
  if (act === 'accept-row') return review(rowItems(b.dataset.v, 'accept'));
  if (act === 'reject-row') return review(rowItems(b.dataset.v, 'reject'));
  if (act === 'accept-page') return review(S.rows.flatMap(w => rowItems(w.id, 'accept')));
  if (act === 'bulk-add' || act === 'bulk-remove') return bulkAssign(act === 'bulk-remove');
  if (act === 'mark-pending') return markPending();
  if (act === 'export') return exportCsv(b);
  if (act === 'new-tag') return editTag(null);
  if (act === 'edit-tag') return editTag(tagById(b.dataset.id));
  if (act === 'delete-tag') return deleteTag(tagById(b.dataset.id));
  if (act === 'log-search') {
    S.logVocab = ($('#ac-log-v').value || '').trim(); S.logBatch = ($('#ac-log-b').value || '').trim();
    return paintLog();
  }
}

function readToolbar() {
  const q = $('#ac-q'), v = $('#ac-view'), tg = $('#ac-tag');
  if (q) S.q = q.value.trim();
  if (v) S.view = v.value;
  if (tg) S.tagId = tg.value;
}

function onChange(e) {
  if (!S) return;
  if (e.target.id === 'ac-view' || e.target.id === 'ac-tag') { readToolbar(); return paintTab(); }
  if (e.target.id === 'ac-all') {
    S.rows.forEach(r => (e.target.checked ? S.selected.add(r.id) : S.selected.delete(r.id)));
    S.root.querySelectorAll('[data-sel]').forEach(cb => { cb.checked = e.target.checked; });
    return paintBulk();
  }
  const sel = e.target.closest('[data-sel]');
  if (sel) { if (sel.checked) S.selected.add(+sel.dataset.sel); else S.selected.delete(+sel.dataset.sel); paintBulk(); }
}

async function bulkAssign(remove) {
  const tid = +($('#ac-bulk-tag') || {}).value;
  if (!tid) { toast(t('ac.pickTag')); return; }
  const ids = [...S.selected];
  if (remove && !confirm(t('ac.confirmRemove', { tag: tagName(tagById(tid)), n: num(ids.length) }))) return;
  const { data, error } = await supabase.rpc('admin_tag_assign', { p_vocab_ids: ids, p_tag_ids: [tid], p_remove: remove });
  if (error) { toast(errorText(error)); return; }
  S.selected.clear();
  await afterWrite(t(remove ? 'ac.removed' : 'ac.added', { n: num(data.changed) }));
}

async function markPending() {
  const ids = [...S.selected];
  if (!confirm(t('ac.confirmPending', { n: num(ids.length) }))) return;
  const { data, error } = await supabase.rpc('admin_tag_mark_pending', { p_vocab_ids: ids });
  if (error) { toast(errorText(error)); return; }
  S.selected.clear();
  await afterWrite(t('ac.markedPending', { n: num(data) }));
}

async function exportCsv(btn) {
  btn.disabled = true;
  try {
    const rows = [];
    for (let off = 0; off < 20000; off += 1000) {
      const { data, error } = await supabase.rpc('admin_tag_words', {
        p_view: S.tab === 'review' ? 'review' : S.view, p_tag_id: S.tagId ? +S.tagId : null, p_q: S.q || null, p_limit: 1000, p_offset: off });
      if (error) throw error;
      rows.push(...data.rows);
      if (rows.length >= data.total || !data.rows.length) break;
    }
    const cell = v => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const head = ['id', 'article', 'lemma', 'pos', 'uk', 'en', 'tags', 'statuses', 'confidence', 'needs_classification'];
    const lines = rows.map(w => [w.id, w.article, w.lemma, w.pos, w.uk, w.en,
      w.tags.map(a => a.slug).join(' '), w.tags.map(a => a.status).join(' '),
      w.tags.map(a => a.confidence ?? '').join(' '), w.needs_classification].map(cell).join(','));
    download(`classification-${new Date().toISOString().slice(0, 10)}.csv`, '\uFEFF' + [head.join(','), ...lines].join('\r\n') + '\r\n', 'text/csv');
    toast(t('av.exported', { n: num(rows.length) }));
  } catch (e) {
    toast(errorText(e));
  } finally {
    btn.disabled = false;
  }
}

// ---- Taxonomy ---------------------------------------------------------------------------

function paintTaxonomy() {
  const body = $('#ac-body');
  body.dataset.kind = 'taxonomy';
  if (!S.stats) { body.innerHTML = ''; return; }
  const fixed = S.stats.tags.filter(x => x.type === 'pos' || x.type === 'gender');
  const row = (tg, depth) => `<tr>
    <td>${depth ? '<span class="muted">└ </span>' : ''}<b>${esc(tagName(tg))}</b> <span class="muted small" lang="de">${esc(tg.name_de)}</span>
      <div class="muted small">${esc(tg.slug)} · ${esc(t('ac.type.' + tg.type))}${(tg.extra_parents || []).length ? ' · ' + esc(t('ac.alsoUnder', { tags: tg.extra_parents.map(id => tagName(tagById(id))).join(', ') })) : ''}</div></td>
    <td class="num">${esc(num(tg.usage))}</td>
    <td class="num">${tg.type === 'pos' || tg.type === 'gender' ? '—' : esc(num(tg.needs_review))}</td>
    <td class="num">${tg.type === 'pos' || tg.type === 'gender' ? '—' : esc(num(tg.verified))}</td>
    <td class="nowrap"><button class="btn small" type="button" data-act="edit-tag" data-id="${tg.id}">${esc(t('ac.edit'))}</button>
      ${tg.type === 'pos' || tg.type === 'gender' ? '' : `<button class="btn small ghost" type="button" data-act="delete-tag" data-id="${tg.id}">${esc(t('ac.delete'))}</button>`}</td>
  </tr>`;
  body.innerHTML = `<div class="row"><span class="muted small">${esc(t('ac.taxNote'))}</span><span class="spacer"></span>
      <button class="btn primary" type="button" data-act="new-tag">${esc(t('ac.newTag'))}</button></div>
    <div class="card"><div class="table-wrap"><table class="stats admin-table">
      <thead><tr><th>${esc(t('ac.col.tag'))}</th><th class="num">${esc(t('ac.col.words'))}</th><th class="num">${esc(t('ac.col.review'))}</th>
        <th class="num">${esc(t('ac.col.verified'))}</th><th></th></tr></thead>
      <tbody>${treeOrder().map(({ tag, depth }) => row(tag, depth)).join('')}
        ${fixed.map(tg => row(tg, 0)).join('')}</tbody></table></div></div>`;
}

function editTag(tg) {
  const fixed = tg && (tg.type === 'pos' || tg.type === 'gender');
  const type = tg ? tg.type : 'topic';
  const parents = editable().filter(x => x.type === 'topic' && (!tg || x.id !== tg.id));
  const extra = new Set((tg && tg.extra_parents) || []);
  const dlg = openDialog(`<form class="form" id="ac-tag-form" novalidate>
    <h2>${esc(t(tg ? 'ac.editTag' : 'ac.newTag'))}</h2>
    <div class="msg" hidden></div>
    <label class="field"><span>${esc(t('ac.f.slug'))}</span><input name="slug" required pattern="[a-z0-9-]+" maxlength="60" value="${esc(tg ? tg.slug : '')}"${fixed ? ' disabled' : ''}>
      <span class="hint">${esc(t('ac.f.slugHint'))}</span></label>
    <label class="field"><span>${esc(t('ac.f.type'))}</span><select name="type"${fixed ? ' disabled' : ''}>
      ${(fixed ? [type] : EDIT_TYPES).map(x => opt(x, t('ac.type.' + x), type)).join('')}</select></label>
    <label class="field"><span>${esc(t('ac.f.nameDe'))}</span><input name="name_de" required maxlength="80" lang="de" value="${esc(tg ? tg.name_de : '')}"></label>
    <label class="field"><span>${esc(t('ac.f.nameUk'))}</span><input name="name_uk" required maxlength="80" value="${esc(tg ? tg.name_uk : '')}"></label>
    <label class="field"><span>${esc(t('ac.f.nameEn'))}</span><input name="name_en" required maxlength="80" value="${esc(tg ? tg.name_en : '')}"></label>
    <label class="field"><span>${esc(t('ac.f.description'))}</span><input name="description" maxlength="300" value="${esc(tg && tg.description ? tg.description : '')}"></label>
    ${fixed ? '' : `<div class="ac-parent">
      <label class="field"><span>${esc(t('ac.f.parent'))}</span><select name="parent_id">${opt('', '—', tg ? tg.parent_id : '')}${parents.map(p => opt(p.id, tagName(p), tg ? tg.parent_id : '')).join('')}</select>
        <span class="hint">${esc(t('ac.f.parentHint'))}</span></label>
      <fieldset class="field"><legend>${esc(t('ac.f.extra'))}</legend><div class="check-grid">
        ${parents.map(p => `<label class="check"><input type="checkbox" name="extra" value="${p.id}"${extra.has(p.id) ? ' checked' : ''}> ${esc(tagName(p))}</label>`).join('')}</div></fieldset></div>`}
    <label class="field"><span>${esc(t('ac.f.sort'))}</span><input name="sort_order" type="number" min="0" max="10000" value="${esc(tg ? tg.sort_order : 100)}"></label>
    <div class="row dlg-actions"><button class="btn primary" type="submit">${esc(t('common.save'))}</button>
      <button class="btn ghost" type="button" data-dlg-close>${esc(t('common.cancel'))}</button></div>
  </form>`, { label: t(tg ? 'ac.editTag' : 'ac.newTag') });
  const form = dlg.querySelector('form');
  const syncParent = () => {
    const box = form.querySelector('.ac-parent');
    if (box) box.hidden = form.type.value !== 'subtopic';
  };
  if (!fixed) { form.type.addEventListener('change', syncParent); syncParent(); }
  form.addEventListener('submit', e => {
    e.preventDefault();
    busy(form, async () => {
      const msg = form.querySelector('.msg');
      const p = { name_de: form.name_de.value.trim(), name_uk: form.name_uk.value.trim(), name_en: form.name_en.value.trim(),
        description: form.description.value.trim() || null, sort_order: +form.sort_order.value || 0 };
      if (tg) p.id = tg.id;
      if (!fixed) {
        p.slug = form.slug.value.trim(); p.type = form.type.value;
        p.parent_id = p.type === 'subtopic' ? (form.parent_id.value || null) : null;
        p.extra_parents = p.type === 'subtopic' ? [...form.querySelectorAll('[name=extra]:checked')].map(x => +x.value) : [];
        if (!/^[a-z0-9-]+$/.test(p.slug)) { showMsg(msg, 'error', t('ac.f.slugHint')); return; }
        if (p.type === 'subtopic' && !p.parent_id) { showMsg(msg, 'error', t('ac.f.parentHint')); return; }
      }
      if (!p.name_de || !p.name_uk || !p.name_en) { showMsg(msg, 'error', t('ac.f.namesRequired')); return; }
      const { error } = await supabase.rpc('admin_tag_save', { p });
      if (error) { showMsg(msg, 'error', errorText(error)); return; }
      dlg.close();
      await afterWrite(t('ac.saved'));
    });
  });
}

function deleteTag(tg) {
  if (!tg) return;
  const targets = editable().filter(x => x.id !== tg.id);
  const dlg = openDialog(`<form class="form" novalidate>
    <h2>${esc(t('ac.deleteTitle', { tag: tagName(tg) }))}</h2>
    <div class="msg" hidden></div>
    <p>${esc(tg.usage ? t('ac.deleteUsed', { n: num(tg.usage) }) : t('ac.deleteUnused'))}</p>
    ${tg.usage ? `<label class="field"><span>${esc(t('ac.reassign'))}</span><select name="target">${opt('', '—', '')}${targets.map(x => opt(x.id, tagName(x) + ` (${x.slug})`, '')).join('')}</select></label>` : ''}
    <div class="row dlg-actions"><button class="btn primary" type="submit">${esc(t('ac.delete'))}</button>
      <button class="btn ghost" type="button" data-dlg-close>${esc(t('common.cancel'))}</button></div></form>`, { label: tagName(tg) });
  const form = dlg.querySelector('form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    busy(form, async () => {
      const target = form.target ? +form.target.value || null : null;
      const { data, error } = await supabase.rpc('admin_tag_delete', { p_tag_id: tg.id, p_reassign_to: target });
      if (error) { showMsg(form.querySelector('.msg'), 'error', errorText(error)); return; }
      dlg.close();
      await afterWrite(t('ac.deleted', { n: num(data.moved) }));
    });
  });
}

// ---- Log --------------------------------------------------------------------------------

/** {status, confidence, source} of a log row → "Needs review 60% (AI)". */
function stateText(x) {
  if (!x || typeof x !== 'object') return '';
  return [x.status ? t('ac.status.' + x.status) : '', x.confidence != null ? confText(x.confidence) : '',
    x.source ? '(' + t('ac.source.' + x.source) + ')' : ''].filter(Boolean).join(' ');
}

async function paintLog(keep) {
  const body = $('#ac-body');
  if (!keep) S.offset = 0;
  if (body.dataset.kind !== 'log') {
    body.dataset.kind = 'log';
    body.innerHTML = `<div class="card toolbar">
      <input type="number" id="ac-log-v" min="1" value="${esc(S.logVocab)}" placeholder="${esc(t('ac.log.word'))}" aria-label="${esc(t('ac.log.word'))}">
      <input type="text" id="ac-log-b" value="${esc(S.logBatch)}" placeholder="${esc(t('ac.log.batch'))}" aria-label="${esc(t('ac.log.batch'))}">
      <button class="btn" type="button" data-act="log-search">${esc(t('ac.find'))}</button></div>
      <div class="row pager" id="ac-log-pager"></div><div id="ac-log"><div class="loading">${esc(t('common.loading'))}</div></div>`;
  }
  const my = ++S.seq;
  const { data, error } = await supabase.rpc('admin_classification_log_list', {
    p_vocab_id: S.logVocab ? +S.logVocab : null, p_batch: S.logBatch || null, p_limit: PAGE, p_offset: S.offset });
  if (!S || my !== S.seq) return;
  if (error) { $('#ac-log').innerHTML = errBox(error); return; }
  $('#ac-log-pager').innerHTML = pagerHtml(S.offset, data.rows.length, data.total);
  $('#ac-log').innerHTML = data.rows.length ? `<div class="table-wrap"><table class="stats admin-table">
    <thead><tr><th>${esc(t('ac.log.at'))}</th><th>${esc(t('av.col.word'))}</th><th>${esc(t('ac.col.tag'))}</th><th>${esc(t('ac.log.action'))}</th>
      <th>${esc(t('ac.log.change'))}</th><th>${esc(t('ac.log.by'))}</th></tr></thead>
    <tbody>${data.rows.map(r => `<tr><td class="nowrap">${esc(dateTimeText(r.at))}</td>
      <td><span lang="de">${esc(r.lemma)}</span> <span class="muted small">№ ${r.vocab_id}</span></td>
      <td>${esc(r.slug ? tagName(tagById(r.tag_id) || { name_uk: r.slug, name_en: r.slug }) : '—')}</td>
      <td>${esc(t('ac.action.' + r.action))}</td>
      <td class="small">${esc([r.old, r.new].filter(Boolean).map(stateText).join(' → '))}</td>
      <td class="small">${esc(r.actor || (r.source === 'ai' ? t('ac.source.ai') : '—'))}${r.batch_id ? ` <span class="muted">${esc(r.batch_id)}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>`
    : `<div class="empty">${esc(t('ac.log.empty'))}</div>`;
}
